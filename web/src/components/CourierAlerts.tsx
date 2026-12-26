// New rides, parcels and deliveries, on every page: a card with a sound and a
// vibration, to accept or pass. Also the switch for phone notifications.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, BellRing, Bike, Briefcase, CalendarDays, CarFront, Hourglass, MapPin, Package, Store, X } from 'lucide-react';
import { ActionButton } from '@/components/ActionButton';
import { Price } from '@/components/ui';
import { language } from '@/i18n';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { pollMs } from '@/lib/connectivity';
import { KIND_LABEL, rpc, xaf, type ErrandKind } from '@/lib/errands';
import { clock } from '@/components/OrderTracker';
import { bagsText, job, paxText, type JobOffer } from '@/lib/jobs';
import { rideTypeLabel } from '@/lib/utils';
import { disablePush, enablePush, pushState, type PushState } from '@/lib/push';

interface Offer {
  id: string; code: string; kind: ErrandKind; from: string | null; to: string; distance_m: number | null; trip_km: number | null;
  pay: number; bonus: number; cash: boolean; goods: number | null; ready: boolean | null; hold_until: string | null; offered_at: string;
}

// Browsers allow sound only after a first tap on the page.
let audio: AudioContext | null = null;
function unlockAudio() {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    audio ??= new Ctx();
    if (audio.state === 'suspended') void audio.resume();
  } catch { /* no sound on this phone */ }
}
function ring() {
  navigator.vibrate?.([300, 120, 300, 120, 300]);
  if (!audio || audio.state !== 'running') return;
  for (let i = 0; i < 4; i++) {
    const at = audio.currentTime + i * 0.32, osc = audio.createOscillator(), gain = audio.createGain();
    osc.frequency.value = i % 2 ? 1175 : 880;
    gain.gain.setValueAtTime(0.0001, at); gain.gain.exponentialRampToValueAtTime(0.4, at + 0.02); gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.28);
    osc.connect(gain).connect(audio.destination); osc.start(at); osc.stop(at + 0.3);
  }
}

type Any = { key: string; at: string; errand?: Offer; job?: JobOffer };

export function CourierAlerts({ onOpen }: { onOpen: (view: string) => void }) {
  const { profile } = useAuth();
  const active = profile?.role === 'driver' && ['active', 'approved'].includes(profile.provider_status ?? '');
  const [offers, setOffers] = useState<Any[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const heard = useRef(new Set<string>());

  const load = useCallback(async () => {
    const [{ data: e }, { data: j }] = await Promise.all([supabase.rpc('my_courier_offers'), supabase.rpc('my_job_offers')]);
    const list: Any[] = [
      ...((e as Offer[] | null) ?? []).map((o) => ({ key: `${o.id}:${o.bonus}`, at: o.offered_at, errand: o })),
      ...((j as JobOffer[] | null) ?? []).map((o) => ({ key: o.id, at: o.offered_at, job: o })),
    ].sort((a, b) => b.at.localeCompare(a.at));
    setOffers(list);
    // A raised bonus rings again.
    const fresh = list.filter((o) => !heard.current.has(o.key));
    fresh.forEach((o) => heard.current.add(o.key));
    if (fresh.length) ring();
  }, []);

  useEffect(() => {
    if (!active || !profile) { setOffers([]); return; }
    window.addEventListener('pointerdown', unlockAudio);
    load();
    const mine = { event: '*', schema: 'public', filter: `driver_id=eq.${profile.id}` } as const;
    const ch = supabase.channel(`offers-${profile.id}`)
      .on('postgres_changes', { ...mine, table: 'courier_offers' }, () => load())
      .on('postgres_changes', { ...mine, table: 'job_offers' }, () => load()).subscribe();
    const t = window.setInterval(load, pollMs(20_000));
    const seen = () => { if (!document.hidden) load(); };
    document.addEventListener('visibilitychange', seen);
    return () => { window.removeEventListener('pointerdown', unlockAudio); document.removeEventListener('visibilitychange', seen); supabase.removeChannel(ch); window.clearInterval(t); };
  }, [active, profile?.id, load]);

  const top = offers[0];
  if (!active || !top) return null;
  const o = top.errand, j = top.job;
  const accept = async () => {
    setBusy(true); setError('');
    try {
      if (o) await rpc('accept_errand', { p_errand: o.id });
      else if (j) await job(j.job === 'ride' ? 'accept_ride' : 'accept_parcel', j.job === 'ride' ? { p_ride: j.id } : { p_shipment: j.id });
      setOffers([]); onOpen(j?.job === 'ride' ? 'navigation' : 'derrands');
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); await load(); }
    finally { setBusy(false); }
  };
  const pass = async () => {
    setOffers((l) => l.slice(1)); setError('');
    await (o ? rpc('decline_courier_offer', { p_errand: o.id }) : job('decline_job_offer', { p_kind: j!.job, p_job: j!.id })).catch(() => null);
  };
  const ride = j?.job === 'ride';
  const from = o ? o.from : j!.from, to = o ? o.to : j!.to, away = (o ?? j!).distance_m, trip = (o ?? j!).trip_km;
  const row = 'flex items-center gap-2';
  return (
    <div role="alertdialog" aria-labelledby="offer-title" className="fixed inset-x-0 bottom-0 z-[1900] p-3 sm:left-auto sm:right-4 sm:w-[400px]" style={{ paddingBottom: 'calc(0.75rem + env(safe-area-inset-bottom))' }}>
      <div className="rounded-3xl border border-[#ECE8DD] bg-white p-5 shadow-[0_12px_40px_-8px_rgba(15,23,42,0.28)]">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p id="offer-title" className="flex items-center gap-2 text-xs font-bold text-[#047857]"><BellRing size={15} /> {ride ? 'New ride' : j ? 'New parcel' : 'New delivery'}{offers.length > 1 ? ` · ${offers.length - 1} more waiting` : ''}</p>
            <p className="mt-1.5"><Price text={xaf((o ?? j!).pay)} className="!text-[22px]" /></p>
            <p className="text-xs text-[#5B6B82]">{ride ? <><span>Fare</span> · <span>{j!.payment}</span></> : `You earn${o && o.bonus > 0 ? `, including a ${xaf(o.bonus)} bonus` : ''}${o?.cash ? ' · customer pays cash' : ''}`}</p>
          </div>
          <button onClick={pass} aria-label="Not for me" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#F1F5F9] text-[#475569]"><X size={18} /></button>
        </div>
        <ul className="mt-3 space-y-2 text-sm text-[#0F172A]">
          {from && <li className={row}>{ride ? <MapPin size={16} className="shrink-0 text-[#047857]" /> : <Store size={16} className="shrink-0 text-[#047857]" />}<span className="min-w-0 truncate"><strong>{from}</strong>{away != null ? ` · ${(away / 1000).toFixed(1)} km from you` : ''}</span></li>}
          <li className={row}><MapPin size={16} className="shrink-0 text-[#F97316]" /><span className="min-w-0 truncate"><strong>{to}</strong>{trip != null ? ` · ${trip} km trip` : ''}</span></li>
          {o && <li className={`${row} text-xs text-[#475569]`}><Bike size={15} className="shrink-0" /> {KIND_LABEL[o.kind]}{o.goods ? ` · you advance about ${xaf(o.goods)}, paid back at delivery` : ''}</li>}
          {ride && <li className={`${row} text-xs text-[#475569]`}><CarFront size={15} className="shrink-0" /> {rideTypeLabel(j!.service, j!.service)} · {paxText(j!.passengers ?? 1)}</li>}
          {ride && Boolean(j!.luggage) && <li className={`${row} text-xs font-semibold text-[#0F172A]`}><Briefcase size={15} className="shrink-0" /> {bagsText(j!.luggage!)} for the boot</li>}
          {ride && j!.scheduled && <li className={`${row} text-xs font-semibold text-[#92400E]`}><CalendarDays size={15} className="shrink-0" /> Pick-up {new Date(j!.scheduled).toLocaleString(language() === 'fr' ? 'fr-FR' : 'en-GB', { timeZone: 'Africa/Douala', weekday: 'short', hour: '2-digit', minute: '2-digit' })}</li>}
          {j && !ride && <li className={`${row} text-xs text-[#475569]`}><Package size={15} className="shrink-0" /> {j.weight} kg · {j.pieces} piece{j.pieces === 1 ? '' : 's'}</li>}
          {o?.ready && o.hold_until && <li className={`${row} text-xs font-semibold text-[#92400E]`}><Hourglass size={15} className="shrink-0" /> Ready now. Collect before {clock(o.hold_until)}</li>}
        </ul>
        {error && <p role="alert" className="mt-3 rounded-xl bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#B91C1C]">{error}</p>}
        <div className="mt-4 flex gap-2">
          <button onClick={pass} className="mbx-line min-h-[48px] shrink-0 whitespace-nowrap rounded-2xl px-4 text-sm font-semibold text-[#334155]">Not for me</button>
          <ActionButton onClick={() => void accept()} phase={busy ? 'busy' : 'idle'} className="flex-[2]">Accept</ActionButton>
        </div>
      </div>
    </div>
  );
}

/** Switch for notifications on this phone. */
export function PushSwitch({ why, quiet = false }: { why: string; quiet?: boolean }) {
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { pushState().then(setState).catch(() => setState('unsupported')); }, []);
  if (!state || state === 'unsupported') return null;
  const flip = async () => {
    setBusy(true); setError('');
    try { if (state === 'on') await disablePush(); else await enablePush(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setState(await pushState().catch(() => 'off' as const)); setBusy(false);
  };
  // Already on: one quiet line, or nothing where the page has something better to say.
  if (state === 'on' && !error) return quiet ? null : (
    <p className="mb-5 flex items-center gap-2 px-1 text-xs text-[#5B6B82]"><Bell size={14} className="shrink-0 text-[#047857]" /> <span>Notifications are on</span> <button onClick={flip} disabled={busy} className="px-1 font-semibold text-[#475569] underline underline-offset-2 disabled:opacity-50">Turn off</button></p>
  );
  return (
    <div className={`mb-5 rounded-2xl border p-4 ${state === 'on' ? 'border-[#E2E8F0] bg-white' : 'border-[#FDE68A] bg-[#FFFBEB]'}`}>
      <div className="flex flex-wrap items-center gap-3">
        <Bell size={18} className={state === 'on' ? 'text-[#047857]' : 'text-[#92400E]'} />
        <p className="min-w-[200px] flex-1 text-sm text-[#334155]">
          {state === 'on' ? <><strong>Notifications are on</strong></>
            : state === 'install' ? <><strong>Get notified on iPhone:</strong> in Safari, tap Share, then Add to Home Screen. Open MboaExpress from its icon and come back to this page.</>
            : state === 'blocked' ? <><strong>Notifications are blocked.</strong> Allow them for this site in your phone or browser settings, then reload.</>
            : <><strong>Turn on notifications.</strong> {why}</>}
        </p>
        {(state === 'on' || state === 'off') && <button onClick={flip} disabled={busy} className={`rounded-xl px-4 py-2.5 text-sm font-semibold disabled:opacity-50 ${state === 'on' ? 'border border-[#E2E8F0] text-[#334155]' : 'bg-[#047857] text-white'}`}>{state === 'on' ? 'Turn off' : 'Turn on'}</button>}
      </div>
      {error && <p role="alert" className="mt-2 text-xs font-medium text-[#B91C1C]">{error}</p>}
    </div>
  );
}
