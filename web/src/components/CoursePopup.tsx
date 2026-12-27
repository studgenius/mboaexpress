// The hour is over and the trip goes on: a timer and the price going up, seen by the
// passenger and the driver at the same moment. It opens by itself once, then stays as a
// small pill on the trip page.
import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Timer } from 'lucide-react';
import { courseLive, type Course } from '@/lib/course';
import { showTripTime } from '@/lib/abroad';
import { formatXaf } from '@/lib/utils';

const two = (n: number) => String(n).padStart(2, '0');
/** 3 750 is reached by counting, not by a jump. */
export function RisingPrice({ value, className = '' }: { value: number; className?: string }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const a = from.current, b = value; from.current = b;
    if (a === b || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setShown(b); return; }
    const t0 = performance.now(); let f = 0;
    const step = (t: number) => { const k = Math.min(1, (t - t0) / 1400); setShown(Math.round(a + (b - a) * (1 - (1 - k) ** 3))); if (k < 1) f = requestAnimationFrame(step); };
    f = requestAnimationFrame(step);
    // A phone in the background draws nothing: the right sum all the same.
    const end = window.setTimeout(() => setShown(b), 1700);
    return () => { cancelAnimationFrame(f); window.clearTimeout(end); };
  }, [value]);
  return <span translate="no" className={`tabular-nums ${className}`}>{formatXaf(shown)}</span>;
}

export function CoursePopup({ rideId, role, course: c, now, busy, onAct }: { rideId: string; role: 'passenger' | 'driver'; course: Course; now: number; busy: boolean; onAct: (a: 'end' | 'cannot' | 'can') => void }) {
  const live = courseLive(c, now);
  const key = `mbx:over-${rideId}`;
  const [open, setOpen] = useState(() => { try { return sessionStorage.getItem(key) !== '1'; } catch { return true; } });
  const close = () => { setOpen(false); try { sessionStorage.setItem(key, '1'); } catch { /* storage unavailable */ } };
  if (c.status !== 'in_progress' || c.closed_at || live.over <= 0) return null;
  const s = Math.floor(live.over / 1000), h = Math.floor(s / 3600);
  const time = `${h ? `${h}:` : ''}${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
  const wait = Math.max(0, Math.floor((live.nextAt - now) / 1000));
  const clock = showTripTime(new Date(live.nextAt), { hour: '2-digit', minute: '2-digit' });
  const line = c.last ? <p className="text-sm font-semibold text-[#B45309]">{now < live.until ? `The trip ends at ${showTripTime(new Date(live.until), { hour: '2-digit', minute: '2-digit' })}: nothing more is added.` : 'Nothing more is added. The trip ends now.'}</p>
    : <p className="text-sm text-[#475569]"><span>{`Next: +${formatXaf(c.half)} at ${clock}`}</span> <b translate="no" className="ml-1 tabular-nums text-[#0F172A]">{Math.floor(wait / 60)}:{two(wait % 60)}</b></p>;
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
          <p translate="no" className="mt-1 text-xs text-[#D1FAE5]">{c.hours} h = {formatXaf(c.base_fare)}{live.blocks > 0 && <> · {live.blocks} × 30 min = {formatXaf(live.blocks * c.half)}</>}</p></div>
        <div className="mt-3" aria-live="polite">{line}</div>
        {role === 'passenger'
          ? <div className="mt-4 grid grid-cols-2 gap-2"><button disabled={busy} onClick={() => { close(); onAct('end'); }} className="min-h-[50px] rounded-xl border border-[#CBD5E1] px-2 text-sm font-semibold text-[#0F172A] disabled:opacity-60">End here</button><button onClick={close} className="min-h-[50px] rounded-xl bg-[#047857] px-2 text-sm font-semibold text-white">Continue</button></div>
          : <div className="mt-4 grid grid-cols-2 gap-2">{!c.last ? <button disabled={busy} onClick={() => { close(); onAct('cannot'); }} className="min-h-[50px] rounded-xl border border-[#CBD5E1] px-2 text-sm font-semibold text-[#0F172A] disabled:opacity-60">I cannot continue</button> : <span />}<button onClick={close} className="min-h-[50px] rounded-xl bg-[#047857] px-2 text-sm font-semibold text-white">I continue</button></div>}
      </div>
    </div>
  );
}
