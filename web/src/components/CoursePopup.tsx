// The hour is over and the trip goes on: a timer and the price going up minute by minute,
// the same on both phones. It opens by itself once, then stays as a small pill.
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Timer } from 'lucide-react';
import { courseLive, hms, type Course } from '@/lib/course';
import { formatXaf } from '@/lib/utils';

/** The new total is reached by counting, not by a jump. */
export function RisingPrice({ value, className = '' }: { value: number; className?: string }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const a = from.current, b = value; from.current = b;
    if (a === b || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setShown(b); return; }
    const t0 = performance.now(); let f = 0;
    const step = (t: number) => { const k = Math.max(0, Math.min(1, (t - t0) / 700)); setShown(Math.round(a + (b - a) * (1 - (1 - k) ** 3))); if (k < 1) f = requestAnimationFrame(step); };
    f = requestAnimationFrame(step);
    // A phone in the background draws nothing: the right sum all the same.
    const end = window.setTimeout(() => setShown(b), 900);
    return () => { cancelAnimationFrame(f); window.clearTimeout(end); };
  }, [value]);
  return <span translate="no" className={`tabular-nums ${className}`}>{formatXaf(shown)}</span>;
}

export function CoursePopup({ rideId, role, course: c, now, busy, onAct, onEnd }: { rideId: string; role: 'passenger' | 'driver'; course: Course; now: number; busy: boolean; onAct: (a: 'end') => void; onEnd?: () => void }) {
  const live = courseLive(c, now);
  const key = `mbx:over-${rideId}`;
  const [open, setOpen] = useState(() => { try { return sessionStorage.getItem(key) !== '1'; } catch { return true; } });
  const [sure, setSure] = useState(false);
  const close = () => { setOpen(false); setSure(false); try { sessionStorage.setItem(key, '1'); } catch { /* storage unavailable */ } };
  if (c.status !== 'in_progress' || c.closed_at || live.over <= 0) return null;
  const time = hms(live.over), added = live.total - c.base_fare;
  if (!open) return (
    <button onClick={() => setOpen(true)} aria-label="Extra time: open the timer" className="fixed left-4 z-[1040] flex min-h-[48px] items-center gap-2.5 rounded-full bg-[#0F172A] py-2 pl-3.5 pr-4 text-white shadow-[0_6px_20px_rgba(15,23,42,0.35)] lg:bottom-6 lg:left-[272px]" style={{ bottom: 'calc(env(safe-area-inset-bottom) + 78px)' }}>
      <Timer size={18} className="text-[#FACC15]" /><span translate="no" className="text-sm font-semibold tabular-nums text-[#FACC15]">+{time}</span><RisingPrice value={live.total} className="text-sm font-bold" />
    </button>
  );
  return (
    <div className="fixed inset-0 z-[1200] flex items-end justify-center bg-[#0F172A]/55 sm:items-center sm:p-5" role="dialog" aria-modal="true" aria-label="Extra time" onClick={close}>
      <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md rounded-t-3xl bg-white px-5 pt-4 text-center shadow-2xl sm:rounded-3xl" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 20px)' }}>
        <div className="flex items-center justify-between"><span className="w-11" /><h2 className="font-display text-lg font-semibold text-[#0F172A]">{`Time booked is over: ${c.hours} h`}</h2><button onClick={close} aria-label="Reduce" className="flex h-11 w-11 items-center justify-center rounded-full text-[#5B6B82]"><ChevronDown size={22} /></button></div>
        <p className="mt-3 text-xs font-semibold text-[#5B6B82]">Extra time</p>
        <p translate="no" role="timer" className="font-display text-5xl font-semibold tabular-nums text-[#B45309]">+{time}</p>
        <div className="mt-4 rounded-2xl bg-gradient-to-br from-[#065F46] to-[#053B2E] px-4 py-4 text-white"><p className="text-xs text-[#D1FAE5]">Total so far</p><RisingPrice value={live.total} className="font-display text-4xl font-semibold" />
          <p translate="no" className="mt-1 text-xs tabular-nums text-[#D1FAE5]">{c.hours} h = {formatXaf(c.base_fare)} · {live.minutes} min = {formatXaf(added)}</p></div>
        {c.last ? <p className="mt-3 text-sm font-semibold text-[#B45309]">Nothing more is added. The trip ends now.</p>
          : <p className="mt-3 text-sm text-[#475569]">{`Each minute counts: ${formatXaf(Math.round(c.hour_rate / 2))} for 30 minutes`}</p>}
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button disabled={busy} onClick={() => { if (!sure) { setSure(true); return; } close(); if (role === 'passenger') onAct('end'); else onEnd?.(); }} className={`min-h-[50px] rounded-xl border px-2 text-sm font-semibold disabled:opacity-60 ${sure ? 'border-[#B45309] bg-[#FFFBEB] text-[#92400E]' : 'border-[#CBD5E1] text-[#0F172A]'}`}>{sure ? 'Yes, end here' : 'End here'}</button>
          <button onClick={close} className="min-h-[50px] rounded-xl bg-[#047857] px-2 text-sm font-semibold text-white">Continue</button></div>
      </div>
    </div>
  );
}
