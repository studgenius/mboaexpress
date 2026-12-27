// The SOS button of the top bar and its sheet. A tap opens the sheet and the alert leaves by
// itself after five seconds: a mistake can be stopped, and a phone that is dropped still calls.
import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Loader2, MapPin, MessageSquareText, Navigation, Phone, Siren, X } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { useCountry } from '@/lib/country-config';
import { contactsFor } from '@/lib/emergency-contacts';
import { haversineKm } from '@/lib/geo';
import { readOffline, saveOffline } from '@/lib/offline';
import { smsLink, sosSmsBody } from '@/lib/offline-core';
import { useContent } from '@/lib/place';
import { closeSos, needHelpStill, openSos, setSosAlert, stillNeedsHelp, stationsNear, useSos, type Station } from '@/lib/sos';
import { supabase } from '@/lib/supabase';

type Person = { name: string; phone: string };
const WAIT = 5;

export function SosPill() {
  const { alert } = useSos();
  // Slim to look at, 44 px to touch.
  return (
    <button onClick={openSos} aria-label={alert ? 'SOS sent: open it' : 'SOS: ask for help'} className="group flex h-11 min-w-[60px] shrink-0 items-center justify-center outline-none">
      <span className={`flex h-[30px] items-center gap-1.5 rounded-full px-3 transition duration-200 group-focus-visible:ring-2 group-focus-visible:ring-[#DC2626] group-focus-visible:ring-offset-2 group-active:scale-95 ${alert ? 'bg-white text-[#B91C1C] shadow-[0_0_0_1.5px_#DC2626]' : 'bg-gradient-to-b from-[#DC2626] to-[#B91C1C] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_1px_3px_rgba(153,27,27,0.35)]'}`}>
        <span aria-hidden="true" className="relative flex h-[7px] w-[7px]"><span className={`absolute inset-0 rounded-full opacity-70 motion-safe:animate-ping ${alert ? 'bg-[#DC2626]' : 'hidden'}`} /><span className={`relative h-full w-full rounded-full ${alert ? 'bg-[#DC2626]' : 'bg-white'}`} /></span>
        <span translate="no" className="text-[12px] font-bold leading-none tracking-[0.12em]">SOS</span>
      </span>
    </button>
  );
}

function Line({ ok, busy, children }: { ok: boolean; busy?: boolean; children: React.ReactNode }) {
  return <li className="flex items-start gap-2.5 text-left text-sm text-[#334155]">{busy ? <Loader2 size={18} className="mt-px shrink-0 animate-spin text-[#5B6B82]" /> : ok ? <CheckCircle2 size={18} className="mt-px shrink-0 text-[#047857]" /> : <X size={18} className="mt-px shrink-0 text-[#B91C1C]" />}<span>{children}</span></li>;
}

export function SosSheet({ onCircle }: { onCircle: () => void }) {
  const { user, profile } = useAuth();
  const { country } = useCountry();
  const place = useContent(user?.id)?.country;
  const { open, alert } = useSos();
  const dial = (place ? contactsFor(place.code, place.emergency, place.name) : contactsFor(country.code, country.emergency, country.name)).contacts.filter((c) => c.kind === 'police' || c.kind === 'gendarmerie' || c.kind === 'fire');
  const police = dial[0]?.number;
  const [left, setLeft] = useState(WAIT);
  const [step, setStep] = useState<'wait' | 'busy' | 'done' | 'failed'>('wait');
  const [family, setFamily] = useState<{ asked: number; sent: number } | null>(null);
  const [near, setNear] = useState<Station[]>([]);
  const [at, setAt] = useState<{ lat: number; lng: number; accuracy?: number } | null>(null);
  const [circle, setCircle] = useState<Person[]>([]);
  const [sure, setSure] = useState(false);
  const going = useRef(false);

  const send = useCallback(async () => {
    if (going.current || !user) return;
    going.current = true; setStep('busy');
    const pos = await new Promise<GeolocationPosition | null>((ok) => {
      if (!('geolocation' in navigator)) { ok(null); return; }
      // The browser's own limit does not run while it asks for permission.
      const t = window.setTimeout(() => ok(null), 7000);
      navigator.geolocation.getCurrentPosition((p) => { window.clearTimeout(t); ok(p); }, () => { window.clearTimeout(t); ok(null); }, { enableHighAccuracy: true, timeout: 6000, maximumAge: 30_000 });
    });
    const here = pos ? { lat: Number(pos.coords.latitude.toFixed(5)), lng: Number(pos.coords.longitude.toFixed(5)), accuracy: pos.coords.accuracy } : null;
    setAt(here);
    const { data, error } = navigator.onLine ? await supabase.from('sos_alerts').insert({
      user_id: user.id, user_name: profile?.full_name ?? 'User', latitude: here?.lat ?? null, longitude: here?.lng ?? null,
      location_name: here ? `GPS ${here.lat}, ${here.lng} (±${Math.round(here.accuracy)} m)` : 'Location not shared', status: 'active', notified_stations: 'MboaExpress safety team',
    }).select('id, created_at').single() : { data: null, error: true };
    if (error || !data) { setStep('failed'); going.current = false; return; }
    const row = data as { id: string; created_at: string };
    setSosAlert({ id: row.id, at: row.created_at, seen: false, texted: 0, police: 0 }); setStep('done');
    if (here) void stationsNear(here, place?.code ?? country.code, haversineKm).then(setNear).catch(() => null);
    const { data: sms } = await supabase.functions.invoke('sos-notify', { body: { alert_id: row.id } }).catch(() => ({ data: null }));
    const answer = sms as { sent?: number; contacts?: number; police?: number; provider?: string } | null;
    // "log": no SMS service is connected, nothing left.
    const r = answer?.provider === 'log' ? { ...answer, sent: 0 } : answer;
    setFamily({ asked: r?.contacts ?? 1, sent: r?.sent ?? 0 });
    setSosAlert({ id: row.id, at: row.created_at, seen: false, texted: r?.sent ?? 0, police: r?.police ?? 0 });
    going.current = false;
  }, [user, profile?.full_name, place?.code, country.code]);

  // Opened: the family's numbers, also from the phone when there is no internet.
  useEffect(() => {
    if (!open || !user) return;
    setSure(false);
    setCircle(readOffline<Person[]>(user.id, 'circle') ?? []);
    void supabase.from('emergency_contacts').select('name, phone').eq('user_id', user.id).then(({ data, error }) => {
      if (error) return;
      const list = ((data as { name: string; phone: string | null }[]) ?? []).filter((c): c is Person => Boolean(c.phone));
      setCircle(list); saveOffline<Person[]>(user.id, 'circle', list, 72 * 7);
    });
  }, [open, user]);
  const fresh = open && !alert && step === 'wait';
  useEffect(() => { if (open && !alert) { setStep((s) => (s === 'busy' ? s : 'wait')); setLeft(WAIT); setFamily(null); setNear([]); setAt(null); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!fresh) return;
    if (left <= 0) { void send(); return; }
    const t = window.setTimeout(() => setLeft((n) => n - 1), 1000);
    return () => window.clearTimeout(t);
  }, [fresh, left, send]);

  if (!open) return null;
  const sent = Boolean(alert) || step === 'done';
  const text = smsLink(circle.map((c) => c.phone), sosSmsBody(profile?.full_name ?? '', at, new Date(), place || country ? police ?? '' : undefined));
  const told = family?.sent || alert?.texted || 0;
  const safe = async () => { if (!alert) return; const { error } = await supabase.rpc('sos_safe', { p_alert: alert.id }); if (!error) { setSosAlert(null); setStep('wait'); setSure(false); closeSos(); } };
  return (
    <div className="fixed inset-0 z-[1400] flex items-end justify-center bg-[#0F172A]/70 sm:items-center sm:p-5" role="alertdialog" aria-modal="true" aria-label="SOS">
      <div className="max-h-[94dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white px-5 pt-5 shadow-2xl sm:rounded-3xl" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 20px)' }}>
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#DC2626] text-white"><Siren size={22} /></span>
          <h2 role="status" aria-live="assertive" className="min-w-0 flex-1 font-display text-lg font-semibold leading-tight text-[#0F172A]">{sent ? 'Your alert is sent' : step === 'busy' ? 'Sending your alert…' : step === 'failed' ? 'No connection: text and call' : 'Your alert is about to leave'}</h2>
          {(sent || step === 'failed') && <button onClick={() => { closeSos(); if (!alert) setStep('wait'); }} aria-label="Close" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#F1F5F9] text-[#475569]"><X size={18} /></button>}
        </div>

        {police && <a href={`tel:${dial[0].dial}`} onClick={() => { if (!sent && step === 'wait') void send(); }} className="mt-4 flex min-h-[58px] items-center justify-center gap-2.5 rounded-2xl bg-[#DC2626] text-lg font-bold text-white active:bg-[#991B1B]"><Phone size={20} /> <span>Call the police</span> <span translate="no">{police}</span></a>}
        {dial.length > 1 && <div className="mt-2 grid grid-cols-2 gap-2">{dial.slice(1, 3).map((c) => <a key={c.id} href={`tel:${c.dial}`} className="flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-[#FECACA] px-2 text-sm font-semibold text-[#B91C1C]"><span>{c.label.split(' (')[0]}</span> <span translate="no">{c.number}</span></a>)}</div>}
        {!police && <p className="mt-4 rounded-xl bg-[#FEF2F2] p-3 text-sm font-semibold text-[#B91C1C]">Call the emergency number of the country where you are.</p>}

        {!sent && step === 'wait' && <>
          <p className="mt-4 text-center text-sm text-[#475569]">Your position goes to our safety team and to your trusted contacts.</p>
          <p className="my-2 text-center font-display text-5xl font-semibold text-[#DC2626]" translate="no" aria-hidden="true">{left}</p>
          <div className="grid grid-cols-2 gap-2"><button onClick={closeSos} className="min-h-[52px] rounded-xl border border-[#CBD5E1] text-sm font-semibold text-[#0F172A]">It is a mistake</button><button onClick={() => void send()} className="min-h-[52px] rounded-xl bg-[#0F172A] text-sm font-semibold text-white">Send now</button></div>
        </>}
        {!sent && step === 'busy' && <p className="mt-5 flex items-center justify-center gap-2 text-sm text-[#475569]"><MapPin size={16} className="animate-pulse text-[#B45309]" /> <span>Finding where you are…</span></p>}
        {step === 'failed' && !sent && <><p className="mt-4 text-sm text-[#475569]">The alert could not reach MboaExpress. A call and a text work without internet.</p><button onClick={() => { setStep('busy'); void send(); }} className="mt-3 min-h-[46px] w-full rounded-xl border border-[#CBD5E1] text-sm font-semibold text-[#0F172A]">Try again</button></>}

        {sent && <ul className="mt-4 space-y-2.5">
          <Line ok>{alert?.seen ? 'A person of our team is on your alert.' : 'Our safety team is alerted and follows your position.'}</Line>
          {told > 0 ? <Line ok>{told === 1 ? '1 trusted contact got a text with your position.' : `${told} trusted contacts got a text with your position.`}</Line>
            : circle.length === 0 ? <Line ok={false}>You have no trusted contact yet.</Line>
            : family || step !== 'done' ? <Line ok={false}>Your trusted contacts did not get a text from us: send it from your phone.</Line> : <Line ok={false} busy>Texting your trusted contacts…</Line>}
          {Boolean(alert?.police) && <Line ok>{alert!.police === 1 ? 'A police station near you got your alert.' : `${alert!.police} police stations near you got your alert.`}</Line>}
        </ul>}
        {circle.length > 0 && told === 0 && (step === 'failed' || (sent && (family || step !== 'done'))) && <a href={text} className="mt-3 flex min-h-[52px] items-center justify-center gap-2 rounded-xl bg-[#0F172A] text-sm font-bold text-white"><MessageSquareText size={17} /> <span>Text my trusted contacts</span></a>}
        {circle.length === 0 && sent && <button onClick={() => { closeSos(); onCircle(); }} className="mt-3 min-h-[48px] w-full rounded-xl border border-[#CBD5E1] text-sm font-semibold text-[#0F172A]">Add a trusted contact</button>}

        {sent && near.length > 0 && <div className="mt-4"><h3 className="text-[13px] font-semibold text-[#0F172A]">Police stations around you</h3><ul className="mt-1 divide-y divide-[#F1EEE5]">{near.map((s) => (
          <li key={`${s.lat}${s.lng}`} className="flex min-h-[52px] items-center gap-2"><span className="min-w-0 flex-1"><span translate="no" className="block truncate text-sm font-semibold text-[#334155]">{s.name}</span><span translate="no" className="block text-xs text-[#5B6B82]">{s.km.toFixed(1)} km</span></span>
            {s.phone && <a href={`tel:${s.phone.replace(/ /g, '')}`} aria-label="Call" className="flex h-11 w-11 items-center justify-center rounded-full bg-[#FEF2F2] text-[#B91C1C]"><Phone size={17} /></a>}
            <a href={`https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lng}`} target="_blank" rel="noreferrer" aria-label="Directions" className="flex h-11 w-11 items-center justify-center rounded-full bg-[#F6F3EA] text-[#0F172A]"><Navigation size={17} /></a></li>))}</ul></div>}
        {alert && (sure ? <div className="mt-4 rounded-2xl bg-[#F8FAFC] p-3"><p className="text-sm text-[#475569]">We stop following your position. Our team still calls you to check.</p><div className="mt-2 grid grid-cols-2 gap-2"><button onClick={() => setSure(false)} className="min-h-[46px] rounded-xl border border-[#CBD5E1] text-sm font-semibold">Not yet</button><button onClick={() => void safe()} className="min-h-[46px] rounded-xl bg-[#047857] text-sm font-semibold text-white">I am safe</button></div></div>
          : <button onClick={() => setSure(true)} className="mt-4 min-h-[46px] w-full text-sm font-semibold text-[#047857]">I am safe now</button>)}
      </div>
    </div>
  );
}

/** The trip is over and the alert still open: one question, and the button goes with the answer. */
export function SosAfterTrip({ onTrip }: { onTrip: boolean }) {
  const { alert, open } = useSos();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  if (!alert?.trip_over || onTrip || open || stillNeedsHelp(alert.id)) return null;
  const safe = async () => {
    setBusy(true); setError(false);
    const { error: e } = await supabase.rpc('sos_safe', { p_alert: alert.id });
    setBusy(false); if (e) setError(true); else setSosAlert(null);
  };
  return (
    <div className="fixed inset-0 z-[1390] flex items-end justify-center bg-[#0F172A]/60 sm:items-center sm:p-5" role="alertdialog" aria-modal="true" aria-label="Are you safe now?">
      <div className="w-full max-w-md rounded-t-3xl bg-white px-5 pt-6 text-center shadow-2xl sm:rounded-3xl" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 20px)' }}>
        <h2 className="font-display text-xl font-semibold text-[#0F172A]">Are you safe now?</h2>
        <p className="mt-2 text-sm leading-relaxed text-[#475569]">Your SOS alert is still open, and our team still follows your position.</p>
        {error && <p role="alert" className="mt-3 text-sm font-semibold text-[#B91C1C]">Could not send your answer. Check your connection and try again.</p>}
        <button onClick={() => void safe()} disabled={busy} className="mt-5 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-[#047857] text-[15px] font-semibold text-white disabled:opacity-60">{busy && <Loader2 size={16} className="animate-spin" />}<span>Yes, I am safe</span></button>
        <button onClick={() => needHelpStill(alert.id)} className="mt-2 min-h-[52px] w-full rounded-xl border border-[#FECACA] text-[15px] font-semibold text-[#B91C1C]">No, I still need help</button>
      </div>
    </div>
  );
}
