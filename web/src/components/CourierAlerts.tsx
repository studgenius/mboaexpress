// New deliveries for couriers, on every page: a card with a sound and a
// vibration, to accept or pass. Also the switch for phone notifications.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, BellRing, Bike, CheckCircle2, Hourglass, MapPin, Store, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { pollMs } from '@/lib/connectivity';
import { KIND_LABEL, rpc, xaf, type ErrandKind } from '@/lib/errands';
import { clock } from '@/components/OrderTracker';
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

export function CourierAlerts({ onOpen }: { onOpen: () => void }) {
  const { profile } = useAuth();
  const active = profile?.role === 'driver' && Boolean(profile.errands_enabled);
  const [offers, setOffers] = useState<Offer[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const heard = useRef(new Set<string>());

  const load = useCallback(async () => {
    const { data } = await supabase.rpc('my_courier_offers');
    const list = (data as Offer[] | null) ?? [];
    setOffers(list);
    // A raised bonus rings again.
    const fresh = list.filter((o) => !heard.current.has(`${o.id}:${o.bonus}`));
    fresh.forEach((o) => heard.current.add(`${o.id}:${o.bonus}`));
    if (fresh.length) ring();
  }, []);

  useEffect(() => {
    if (!active || !profile) { setOffers([]); return; }
    window.addEventListener('pointerdown', unlockAudio);
    load();
    const ch = supabase.channel(`offers-${profile.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'courier_offers', filter: `driver_id=eq.${profile.id}` }, () => load()).subscribe();
    const t = window.setInterval(load, pollMs(20_000));
    const seen = () => { if (!document.hidden) load(); };
    document.addEventListener('visibilitychange', seen);
    return () => { window.removeEventListener('pointerdown', unlockAudio); document.removeEventListener('visibilitychange', seen); supabase.removeChannel(ch); window.clearInterval(t); };
  }, [active, profile?.id, load]);

  const o = offers[0];
  if (!active || !o) return null;
  const accept = async () => {
    setBusy(true); setError('');
    try { await rpc('accept_errand', { p_errand: o.id }); setOffers([]); onOpen(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); await load(); }
    finally { setBusy(false); }
  };
  const pass = async () => { setOffers((l) => l.slice(1)); setError(''); await rpc('decline_courier_offer', { p_errand: o.id }).catch(() => null); };
  return (
    <div role="alertdialog" aria-labelledby="offer-title" className="fixed inset-x-0 bottom-0 z-[1900] p-3 sm:left-auto sm:right-4 sm:w-[400px]" style={{ paddingBottom: 'calc(0.75rem + env(safe-area-inset-bottom))' }}>
      <div className="rounded-3xl border border-[#E2E8F0] bg-white p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p id="offer-title" className="flex items-center gap-2 text-xs font-bold text-[#047857]"><BellRing size={15} /> New delivery{offers.length > 1 ? ` · ${offers.length - 1} more waiting` : ''}</p>
            <p className="mt-1 font-display text-3xl font-bold text-[#0F172A]">{xaf(o.pay)}</p>
            <p className="text-xs text-[#64748B]">You earn{o.bonus > 0 ? `, including a ${xaf(o.bonus)} bonus` : ''}{o.cash ? ' · customer pays cash' : ''}</p>
          </div>
          <button onClick={pass} aria-label="Not for me" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#F1F5F9] text-[#475569]"><X size={18} /></button>
        </div>
        <ul className="mt-3 space-y-2 text-sm text-[#0F172A]">
          {o.from && <li className="flex items-center gap-2"><Store size={16} className="shrink-0 text-[#047857]" /><span className="min-w-0 truncate"><strong>{o.from}</strong>{o.distance_m != null ? ` · ${(o.distance_m / 1000).toFixed(1)} km from you` : ''}</span></li>}
          <li className="flex items-center gap-2"><MapPin size={16} className="shrink-0 text-[#F97316]" /><span className="min-w-0 truncate"><strong>{o.to}</strong>{o.trip_km != null ? ` · ${o.trip_km} km trip` : ''}</span></li>
          <li className="flex items-center gap-2 text-xs text-[#475569]"><Bike size={15} className="shrink-0" /> {KIND_LABEL[o.kind]}{o.goods ? ` · you advance about ${xaf(o.goods)}, paid back at delivery` : ''}</li>
          {o.ready && o.hold_until && <li className="flex items-center gap-2 text-xs font-semibold text-[#92400E]"><Hourglass size={15} className="shrink-0" /> Ready now. Collect before {clock(o.hold_until)}</li>}
        </ul>
        {error && <p role="alert" className="mt-3 rounded-xl bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#B91C1C]">{error}</p>}
        <div className="mt-4 flex gap-2">
          <button onClick={pass} className="flex-1 rounded-xl border border-[#E2E8F0] py-3 text-sm font-semibold text-[#334155]">Not for me</button>
          <button onClick={accept} disabled={busy} className="flex flex-[2] items-center justify-center gap-2 rounded-xl bg-[#047857] py-3 text-sm font-semibold text-white disabled:opacity-50"><CheckCircle2 size={16} /> Accept</button>
        </div>
      </div>
    </div>
  );
}

/** Switch for notifications on this phone. */
export function PushSwitch({ why }: { why: string }) {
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
  return (
    <div className={`mb-5 rounded-2xl border p-4 ${state === 'on' ? 'border-[#E2E8F0] bg-white' : 'border-[#FDE68A] bg-[#FFFBEB]'}`}>
      <div className="flex flex-wrap items-center gap-3">
        <Bell size={18} className={state === 'on' ? 'text-[#047857]' : 'text-[#92400E]'} />
        <p className="min-w-[200px] flex-1 text-sm text-[#334155]">
          {state === 'on' ? <><strong>Notifications are on</strong> on this phone.</>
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
