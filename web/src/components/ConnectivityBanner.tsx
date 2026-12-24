// Shown at the top of the app when the connection drops (power cut, no
// network) or is weak: what still works, what was saved for later, and the
// way back when the network returns.
import { useEffect, useState } from 'react';
import { WifiOff, Wifi, Phone, MessageSquareText, Hash, KeyRound, ShieldAlert, X, Leaf, CloudUpload, AlertTriangle } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { useCountry } from '@/lib/country-config';
import { contactsFor } from '@/lib/emergency-contacts';
import { currentPlace } from '@/lib/place';
import { useConnectivity, useDataSaver } from '@/lib/connectivity';
import { flushOutbox, readOffline, saveOffline, useOffline, useOutbox, type OfflineChannels, type OfflineCircle, type OfflineCode, type OfflineTrip } from '@/lib/offline';
import { smsLink, sosSmsBody } from '@/lib/offline-core';

export function ConnectivityBanner() {
  const { user, profile } = useAuth();
  const uid = user?.id;
  const { country } = useCountry();
  const net = useConnectivity();
  const saver = useDataSaver(net);
  const { pending, failed, dismissFailures } = useOutbox(uid);
  const [open, setOpen] = useState(false);
  const [back, setBack] = useState<string | null>(null);
  const [wasOffline, setWasOffline] = useState(false);

  // Keep the booking channels for offline use.
  useEffect(() => {
    if (net.online && uid && country.channels) saveOffline<OfflineChannels>(uid, 'channels', country.channels as OfflineChannels, 72);
  }, [net.online, uid, country.channels]);

  // Back online: send what was saved, then say so for a few seconds.
  useEffect(() => {
    if (!net.online) { setWasOffline(true); return; }
    if (!uid) return;
    let alive = true;
    flushOutbox(uid).then((n) => {
      if (!alive || (!wasOffline && n === 0)) return;
      setBack(n > 0 ? `Back online · ${n} saved action${n > 1 ? 's' : ''} sent.` : 'Back online.');
      setWasOffline(false);
      window.setTimeout(() => setBack(null), 6000);
    });
    return () => { alive = false; };
  }, [net.online, uid]);

  if (!profile) return null;
  return (
    <>
      {!net.online ? (
        <div role="status" className="sticky top-0 z-40 flex flex-wrap items-center justify-between gap-2 bg-[#B45309] px-4 py-2.5 text-sm text-white shadow">
          <span className="flex items-center gap-2 font-semibold"><WifiOff size={16} /> No connection{pending.length ? ` · ${pending.length} action${pending.length > 1 ? 's' : ''} saved, sent when the network returns` : ''}</span>
          <button onClick={() => setOpen(true)} className="rounded-lg bg-white/15 px-3 py-1 text-xs font-bold hover:bg-white/25">What still works</button>
        </div>
      ) : back ? (
        <div role="status" className="sticky top-0 z-40 flex items-center gap-2 bg-[#047857] px-4 py-2 text-sm font-semibold text-white"><Wifi size={16} /> {back}</div>
      ) : saver.on ? (
        <div className="flex items-center gap-2 bg-[#ECFDF5] px-4 py-1.5 text-[11px] font-semibold text-[#065F46]"><Leaf size={13} /> Data saver on ({saver.reason}): fewer refreshes, smaller photos.</div>
      ) : null}
      {failed.length > 0 && net.online && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 bg-[#FEF2F2] px-4 py-2 text-xs text-[#991B1B]">
          <span className="flex items-center gap-2"><AlertTriangle size={14} /> {failed.length} action{failed.length > 1 ? 's' : ''} recorded offline could not be completed: {failed.map((f) => `${f.label} (${f.error})`).join('; ')}. Contact support from Help.</span>
          <button onClick={dismissFailures} className="font-bold underline">Dismiss</button>
        </div>
      )}
      {open && <OfflineSheet onClose={() => setOpen(false)} countryCode={country.code} emergency={country.emergency} countryName={country.name} />}
    </>
  );
}

function OfflineSheet({ onClose, countryCode, emergency, countryName }: { onClose: () => void; countryCode: string; emergency?: { label: string; number: string }[]; countryName?: string }) {
  const { user, profile } = useAuth();
  const uid = user?.id;
  const trip = useOffline<OfflineTrip>(uid, 'trip');
  const codes = useOffline<OfflineCode[]>(uid, 'codes') ?? [];
  const circle = useOffline<OfflineCircle[]>(uid, 'circle') ?? [];
  const channels = useOffline<OfflineChannels>(uid, 'channels');
  const contacts = (currentPlace() ? contactsFor(currentPlace()!.code, currentPlace()!.emergency, currentPlace()!.name) : contactsFor(countryCode, emergency, countryName)).contacts.filter((c) => ['police', 'gendarmerie', 'fire', 'medical'].includes(c.kind)).slice(0, 4);
  const [sosHref, setSosHref] = useState<string | null>(null);

  const prepareSos = () => {
    const done = (pos: { lat: number; lng: number; accuracy?: number } | null) => setSosHref(smsLink(circle.map((c) => c.phone), sosSmsBody(profile?.full_name ?? '', pos, new Date(), currentPlace() ? currentPlace()!.emergency.find((e) => /police/i.test(e.label))?.number ?? '' : undefined)));
    if (!('geolocation' in navigator)) { done(null); return; }
    navigator.geolocation.getCurrentPosition((p) => done({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }), () => done(null), { enableHighAccuracy: true, timeout: 8000, maximumAge: 60_000 });
  };

  const block = (icon: React.ReactNode, title: string, children: React.ReactNode) => (
    <div className="rounded-2xl border border-[#E2E8F0] p-4"><p className="mb-2 flex items-center gap-2 text-sm font-semibold text-[#0F172A]">{icon} {title}</p>{children}</div>
  );
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" role="dialog" aria-modal="true" aria-label="What still works without connection">
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-white p-5 sm:rounded-3xl">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div><h2 className="font-display text-lg font-bold">Without connection</h2><p className="text-xs text-[#64748B]">These work with no mobile data, as long as your phone has a signal or battery.</p></div>
          <button onClick={onClose} aria-label="Close" className="rounded-full p-1.5 hover:bg-[#F1F5F9]"><X size={18} /></button>
        </div>
        <div className="space-y-3">
          {block(<ShieldAlert size={16} className="text-[#B91C1C]" />, 'Emergency', (
            <>
              <div className="grid grid-cols-2 gap-2">
                {contacts.map((c) => <a key={c.id} href={`tel:${c.dial}`} className="flex items-center justify-center gap-1.5 rounded-xl bg-[#FEF2F2] py-2.5 text-sm font-bold text-[#B91C1C]"><Phone size={14} /> {c.label} {c.number}</a>)}
              </div>
              {circle.length > 0 ? (
                sosHref
                  ? <a href={sosHref} className="mt-2 flex items-center justify-center gap-2 rounded-xl bg-[#B91C1C] py-3 text-sm font-bold text-white"><MessageSquareText size={16} /> Send SOS by SMS to {circle.length} trusted contact{circle.length > 1 ? 's' : ''}</a>
                  : <button onClick={prepareSos} className="mt-2 w-full rounded-xl border border-[#FECACA] py-2.5 text-sm font-semibold text-[#B91C1C]">Prepare an SOS text with my position</button>
              ) : <p className="mt-2 text-[11px] text-[#64748B]">Add trusted contacts in Safety › Ubuntu Circle (while online) to text them an SOS without internet.</p>}
            </>
          ))}
          {trip && block(<KeyRound size={16} className="text-[#047857]" />, 'Your current trip', (
            <div className="text-sm">
              {trip.pin && trip.status !== 'in_progress' && <p className="mb-1">Trip PIN: <span className="font-mono text-2xl font-bold tracking-[0.3em] text-[#0F172A]">{trip.pin}</span></p>}
              <p className="text-xs text-[#475569]">{trip.driver ?? 'Driver'}{trip.vehicle ? ` · ${trip.vehicle}` : ''}{trip.plate ? ` · ${trip.plate}` : ''}</p>
              <p className="text-xs text-[#475569]">{trip.pickup} → {trip.destination}</p>
              <p className="mt-1 text-[11px] text-[#94A3B8]">Check the plate before you get in. The PIN was also sent to you by SMS.</p>
            </div>
          ))}
          {codes.length > 0 && block(<KeyRound size={16} className="text-[#7C3AED]" />, 'Delivery codes', (
            <ul className="space-y-1.5 text-sm">{codes.map((c) => <li key={c.errandId} className="flex items-center justify-between"><span className="text-xs text-[#475569]">{c.ref} · {c.address.split(',')[0]}</span><span className="font-mono text-lg font-bold tracking-[0.25em]">{c.code}</span></li>)}</ul>
          ))}
          {channels && (channels.sms || channels.ussd) && block(<Hash size={16} className="text-[#B45309]" />, 'Book without internet', (
            <div className="grid grid-cols-2 gap-2 text-sm">
              {channels.ussd && <a href={`tel:${encodeURIComponent(channels.ussd)}`} className="rounded-xl bg-[#FFFBEB] px-3 py-2.5 text-center font-semibold text-[#92400E]">USSD {channels.ussd}</a>}
              {channels.sms && <a href={`sms:${channels.sms}?&body=${encodeURIComponent('Hi')}`} className="rounded-xl bg-[#EFF6FF] px-3 py-2.5 text-center font-semibold text-[#1D4ED8]">SMS {channels.sms}</a>}
            </div>
          ))}
          {(readOffline<unknown[]>(uid, 'outbox')?.length ?? 0) > 0 && block(<CloudUpload size={16} className="text-[#047857]" />, 'Saved for later', (
            <p className="text-xs text-[#475569]">Trips or deliveries you completed are saved on this phone and sent as soon as the network returns, with the time they really happened.</p>
          ))}
        </div>
      </div>
    </div>
  );
}
