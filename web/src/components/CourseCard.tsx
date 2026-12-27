// "Taxi en course": the clock, the total so far and the stops, the same for the passenger
// and the driver. The server counts; the phone only shows it.
import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Clock, Loader2, Navigation, Plus, X } from 'lucide-react';
import { Card } from '@/components/ui';
import { LocationAutocomplete } from '@/components/LocationAutocomplete';
import { ActionButton } from '@/components/ActionButton';
import { geocodeAddress } from '@/lib/geo';
import { plainError } from '@/lib/jobs';
import { currentPlace } from '@/lib/place';
import { showTripTime } from '@/lib/abroad';
import { CoursePopup, RisingPrice } from '@/components/CoursePopup';
import { courseLive, hms, type Course, type CourseStop } from '@/lib/course';
import { supabase } from '@/lib/supabase';
import { formatXaf } from '@/lib/utils';

const clock = (iso: string | number) => showTripTime(new Date(iso), { hour: '2-digit', minute: '2-digit' });
export const nextStop = (c: Course | null) => c?.stops.find((s) => !s.done) ?? null;
export const stopLink = (s: CourseStop) => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(s.lat != null && s.lng != null ? `${s.lat},${s.lng}` : s.label)}`;

export function useCourse(rideId: string | undefined, on: boolean) {
  const [course, setCourse] = useState<Course | null>(null);
  const gap = useRef(0);
  const take = useCallback((c: Course | null) => { if (c) gap.current = Date.parse(c.now) - Date.now(); setCourse(c); }, []);
  const load = useCallback(async () => { if (!rideId || !on) return; const { data, error } = await supabase.rpc('course_state', { p_ride: rideId }); if (!error) take(data as Course | null); }, [rideId, on, take]);
  useEffect(() => {
    if (!on) { setCourse(null); return; }
    void load();
    const again = () => { if (document.visibilityState === 'visible') void load(); };
    const t = window.setInterval(again, 8000); window.addEventListener('focus', again);
    return () => { window.clearInterval(t); window.removeEventListener('focus', again); };
  }, [load, on]);
  return { course, take, load, gap };
}

export function CourseCard({ rideId, role, state, onEnd, ending = false }: { rideId: string; role: 'passenger' | 'driver'; state: ReturnType<typeof useCourse>; onEnd?: () => void; ending?: boolean }) {
  const { course: c, take, load, gap } = state;
  const [, tick] = useState(0);
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [ask, setAsk] = useState(false);
  useEffect(() => { const t = window.setInterval(() => tick((n) => n + 1), 1000); return () => window.clearInterval(t); }, []);
  if (!c) return null;
  const half = Math.round(c.hour_rate / 2);
  const driver = role === 'driver', running = c.status === 'in_progress' && Boolean(c.until);
  const now = Date.now() + gap.current, live = courseLive(c, now), extra = running && live.over > 0 && !c.closed_at;
  const left = running ? live.until - now : 0;
  const mins = Math.max(0, Math.ceil(left / 60_000)), over = running && left <= 0, soon = running && left < 10 * 60_000;
  const whole = c.hours * 3_600_000;
  const next = nextStop(c), done = c.stops.filter((s) => s.done);
  const call = async (what: string, fn: string, args: Record<string, unknown>) => {
    setBusy(what); setError('');
    const { data, error: e } = await supabase.rpc(fn, args);
    setBusy('');
    if (e) { setError(plainError(e.message)); void load(); return false; }
    take(data as Course); return true;
  };
  const act = (a: string) => call(a, 'course_act', { p_ride: rideId, p_action: a });
  const add = async () => {
    const label = text.trim(); if (label.length < 3) return;
    setBusy('add');
    const at = await geocodeAddress(label, currentPlace()?.code ?? 'CM').catch(() => null);
    if (await call('add', 'course_add_stop', { p_ride: rideId, p_label: label, ...(at ? { p_lat: at.lat, p_lng: at.lng } : {}) })) { setText(''); setAdding(false); }
  };
  const small = 'flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-[#E6E1D3] bg-white px-3 text-sm font-semibold text-[#0F172A] disabled:opacity-50';
  return (<>
    <CoursePopup rideId={rideId} role={role} course={c} now={now} busy={Boolean(busy)} onAct={(a) => void act(a)} onEnd={onEnd} />
    <Card className="overflow-hidden">
      <div className="bg-gradient-to-br from-[#065F46] to-[#053B2E] px-5 py-4 text-white">
        <div className="flex items-end justify-between gap-3">
          <div className="min-w-0"><p className="flex items-center gap-1.5 text-xs text-[#D1FAE5]"><Clock size={14} /> <span>{!running ? 'The clock starts with the PIN' : c.closed_at ? 'Time stopped' : extra ? 'Extra time' : over ? 'Time counted is over' : 'Time left'}</span></p>
            <p translate="no" className={`font-display text-3xl font-semibold tabular-nums ${(soon || extra) && !c.closed_at ? 'text-[#FACC15]' : ''}`}>{extra ? `+${hms(live.over)}` : !running ? `${c.hours} h` : left < 10 * 60_000 ? hms(left) : mins >= 60 ? `${Math.floor(mins / 60)} h ${String(mins % 60).padStart(2, '0')}` : `${mins} min`}</p></div>
          <div className="text-right"><p className="text-xs text-[#D1FAE5]">Total so far</p><RisingPrice value={live.total} className="font-display text-2xl font-semibold" /></div>
        </div>
        {running && <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/20" aria-hidden="true"><span className="block h-full rounded-full bg-[#FACC15]" style={{ width: `${Math.min(100, Math.max(0, 100 - (left / whole) * 100))}%` }} /></div>}
        {running && <p className="mt-2 text-xs text-[#D1FAE5]"><span>Time booked until</span> <b translate="no" className="text-white">{clock(live.until)}</b>{live.minutes > 0 && <span translate="no"> · {c.hours} h + {live.minutes} min</span>}</p>}
      </div>

      <div className="p-5">
        {driver && c.closed_at && running && (
          <div role="alert" className="mb-4 rounded-2xl border border-[#E9DDB4] bg-[#FDFBF4] p-4"><p className="text-sm font-semibold text-[#0F172A]">{`Your passenger ended the trip at ${clock(c.closed_at)}. Is it right?`}</p><p className="mt-0.5 text-xs text-[#5B6B82]">Without an answer it ends by itself after 10 minutes.</p>
            <div className="mt-3 grid grid-cols-2 gap-2"><button disabled={Boolean(busy)} onClick={() => void act('still')} className={small}>Still driving</button><ActionButton onClick={() => onEnd?.()} phase={ending ? 'busy' : 'idle'}>End the trip</ActionButton></div></div>)}
        {!driver && c.closed_at && running && <p role="status" className="mb-4 rounded-2xl bg-[#F0FDF4] p-3.5 text-sm font-semibold text-[#065F46]">The time is stopped. Your driver confirms the end, then you pay the total.</p>}
        {!c.closed_at && <p className="mb-4 text-[13px] leading-relaxed text-[#475569]">
          {!running ? <span>{`${c.hours} h for ${formatXaf(c.base_fare)}, then each minute counts: ${formatXaf(half)} for 30 minutes. The total is paid at the last stop.`}</span>
            : c.driver_stops ? <span className="font-semibold text-[#B45309]">{driver ? 'You said that you cannot continue: nothing more is added after this time.' : 'Your driver cannot continue after this time. Nothing more is added.'}</span>
            : c.last ? <span className="font-semibold text-[#B45309]">No more time can be added. The trip ends at this time.</span>
            : c.going_on ? <span className="font-semibold text-[#047857]">{driver ? 'Your passenger continues after this time.' : 'Your driver knows that you continue.'}</span>
            : <span>{`After this time each minute counts: ${formatXaf(half)} for 30 minutes.`}</span>}
        </p>}
        {!driver && c.wallet_short && <p className="mb-4 rounded-xl bg-[#FFFBEB] p-3 text-xs font-semibold text-[#92400E]">Your wallet will soon be too low for the total. Top it up, or pay the driver in cash at the end.</p>}

        {driver && c.next_at && !c.last && <p className="mb-4 rounded-xl bg-[#FFFBEB] p-3 text-xs font-semibold text-[#92400E]">{`Your next trip is at ${clock(c.next_at)}. Tap “I cannot continue” if you would be late.`}</p>}
        <h3 className="text-sm font-semibold text-[#0F172A]">Stops</h3>
        {c.stops.length === 0 && <p className="mt-1 text-xs text-[#5B6B82]">{driver ? 'No stop yet. Your passenger adds them, or tells you and you write them here.' : 'Add each place when you want, or tell your driver.'}</p>}
        <ol className="mt-2 space-y-1">
          {[...done, ...c.stops.filter((s) => !s.done)].map((s, i) => (
            <li key={s.id} className={`flex min-h-[48px] items-center gap-3 rounded-xl px-2 ${s.id === next?.id ? 'bg-[#FDFBF4] shadow-[inset_0_0_0_1px_#E9DDB4]' : ''}`}>
              {s.done ? <CheckCircle2 size={22} className="shrink-0 text-[#047857]" /> : <span translate="no" className={`flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full text-xs font-bold ${s.id === next?.id ? 'bg-[#FACC15] text-[#0F172A]' : 'bg-[#F1EEE5] text-[#5B6B82]'}`}>{i + 1}</span>}
              <span translate="no" className={`min-w-0 flex-1 truncate text-sm ${s.done ? 'text-[#5B6B82]' : 'font-semibold text-[#0F172A]'}`}>{s.label}</span>
              {!s.done && s.id !== next?.id && <button disabled={Boolean(busy)} onClick={() => void call('stop', 'course_stop', { p_stop: s.id, p_action: 'remove' })} aria-label="Remove this stop" className="flex h-11 w-11 items-center justify-center text-[#5B6B82]"><X size={17} /></button>}
              {s.id === next?.id && !(driver && running) && <button disabled={Boolean(busy)} onClick={() => void call('stop', 'course_stop', { p_stop: s.id, p_action: 'remove' })} aria-label="Remove this stop" className="flex h-11 w-11 items-center justify-center text-[#5B6B82]"><X size={17} /></button>}
            </li>))}
        </ol>
        {driver && running && next && <div className="mt-2 grid grid-cols-2 gap-2"><a href={stopLink(next)} target="_blank" rel="noreferrer" className={small}><Navigation size={16} className="text-[#047857]" /> <span>Directions</span></a><button disabled={Boolean(busy)} onClick={() => void call('stop', 'course_stop', { p_stop: next.id, p_action: 'done' })} className={small}><CheckCircle2 size={16} className="text-[#047857]" /> <span>Stop reached</span></button></div>}
        {!c.closed_at && (adding ? (
          <form onSubmit={(e) => { e.preventDefault(); void add(); }} className="mt-3"><LocationAutocomplete label="Next stop" value={text} onChange={setText} placeholder="District, street or landmark" />
            <div className="mt-2 grid grid-cols-2 gap-2"><button type="button" onClick={() => { setAdding(false); setText(''); }} className={small}>Cancel</button><button disabled={busy === 'add' || text.trim().length < 3} className="flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-[#047857] text-sm font-semibold text-white disabled:opacity-50">{busy === 'add' && <Loader2 size={15} className="animate-spin" />}<span>Add this stop</span></button></div></form>
        ) : <button onClick={() => setAdding(true)} className="mt-2 flex min-h-[46px] items-center gap-2 text-sm font-semibold text-[#047857]"><Plus size={17} /> <span>Add a stop</span></button>)}

        {running && !c.closed_at && !driver && <div className="mt-3 border-t border-[#F1EEE5] pt-4">
          {soon && !extra && !c.last && !c.going_on && <button disabled={Boolean(busy)} onClick={() => void act('continue')} className="mb-2 flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-[#0F172A] text-sm font-semibold text-white disabled:opacity-60">Continue after this time</button>}
          {ask ? <div className="rounded-2xl bg-[#F8FAFC] p-3"><p className="text-sm text-[#475569]">{`End the trip here? You pay ${formatXaf(live.total)}.`}</p><div className="mt-2 grid grid-cols-2 gap-2"><button onClick={() => setAsk(false)} className={small}>Not yet</button><button disabled={Boolean(busy)} onClick={() => { void act('end').then(() => setAsk(false)); }} className="min-h-[46px] rounded-xl bg-[#047857] text-sm font-semibold text-white disabled:opacity-60">Yes, end here</button></div></div>
            : <button onClick={() => setAsk(true)} className={`${small} w-full`}>This is my last stop</button>}
        </div>}
        {running && !c.closed_at && driver && !c.paid && !extra && <button disabled={Boolean(busy)} onClick={() => void act(c.driver_stops ? 'can' : 'cannot')} className={`${small} mt-3 w-full`}>{c.driver_stops ? 'I can continue after all' : `I cannot continue after ${clock(live.until)}`}</button>}
        {error && <p role="alert" className="mt-3 text-xs font-semibold text-[#B91C1C]">{error}</p>}
      </div>
    </Card>
  </>);
}
