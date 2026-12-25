// The driver is at the pickup: the same countdown for both people, set by the server.
import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Clock, Loader2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { formatXaf } from '@/lib/utils';
import { onMessagesChanged } from '@/lib/messages';

export interface Wait { now: string; start: string; until: string; minutes: number; cancel_free_until: string; prepaid: boolean; fee: number; contacted: boolean }
export async function loadWait(rideId: string): Promise<Wait | null> {
  const { data } = await supabase.rpc('trip_wait', { p_ride: rideId });
  return (data as Wait | null) ?? null;
}
const clock = (ms: number) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const at = (d: string) => new Date(d).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export function WaitClock({ rideId, role, onNoShow, busy = false }: { rideId: string; role: 'driver' | 'passenger'; onNoShow?: () => void; busy?: boolean }) {
  const [w, setW] = useState<Wait | null>(null);
  const [skew, setSkew] = useState(0);
  const [tick, setTick] = useState(Date.now());
  const load = useCallback(() => { void loadWait(rideId).then((x) => { setW(x); if (x) setSkew(new Date(x.now).getTime() - Date.now()); }); }, [rideId]);
  useEffect(() => {
    load();
    const off = onMessagesChanged(load);
    const a = window.setInterval(load, 20_000), b = window.setInterval(() => setTick(Date.now()), 1000);
    return () => { off(); window.clearInterval(a); window.clearInterval(b); };
  }, [load]);
  if (!w) return null;
  // The phone's clock may be wrong: the server's time counts.
  const now = tick + skew;
  const early = now < new Date(w.start).getTime();
  const left = new Date(w.until).getTime() - now;
  const over = left <= 0;
  const soon = !over && left < 3 * 60_000;

  if (role === 'passenger') return (
    <div className={`mt-3 rounded-xl p-3.5 ${over || soon ? 'bg-[#FFFBEB] text-[#854D0E]' : 'bg-[#F8FAFC] text-[#334155]'}`}>
      <div className="flex items-center gap-3">
        <Clock size={18} className="shrink-0" />
        <p className="flex-1 text-sm font-semibold">{over ? 'Your driver may leave at any moment' : `Your driver waits for you until ${at(w.until)}`}</p>
        {!over && !early && <span role="timer" translate="no" className="text-lg font-bold tabular-nums">{clock(left)}</span>}
      </div>
      {w.fee > 0 && <p className="mt-1.5 text-xs">{now < new Date(w.cancel_free_until).getTime() ? `If you do not come, ${formatXaf(w.fee)} goes to the driver and the rest back to your wallet. Cancelling is free until ${at(w.cancel_free_until)}.` : `If you do not come or cancel now, ${formatXaf(w.fee)} goes to the driver and the rest back to your wallet.`}</p>}
    </div>
  );
  return (
    <div className="mt-4 rounded-2xl border border-[#E2E8F0] p-4">
      <div className="flex items-center gap-3">
        <Clock size={18} className={`shrink-0 ${over ? 'text-[#B45309]' : 'text-[#047857]'}`} />
        <div className="min-w-0 flex-1"><p className="text-sm font-semibold">{over ? 'Waiting time is over' : 'Waiting for the passenger'}</p>
          <p className="text-xs text-[#5B6B82]">{early ? `The time counts from ${at(w.start)}.` : over ? 'You may leave if nobody comes.' : `You can leave at ${at(w.until)}.`}</p></div>
        {!over && !early && <span role="timer" translate="no" className="text-xl font-bold tabular-nums">{clock(left)}</span>}
      </div>
      <p className={`mt-2 flex items-center gap-1.5 text-xs font-semibold ${w.contacted ? 'text-[#047857]' : 'text-[#B45309]'}`}>{w.contacted && <CheckCircle2 size={14} />} <span>{w.contacted ? 'You called or wrote to the passenger' : 'Call or write to the passenger before leaving'}</span></p>
      {over && <button onClick={onNoShow} disabled={busy || !w.contacted} className="mt-3 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#FECACA] bg-[#FEF2F2] text-sm font-semibold text-[#B91C1C] disabled:opacity-50">{busy && <Loader2 size={15} className="animate-spin" />} The passenger did not come</button>}
      {over && w.fee > 0 && <p className="mt-2 text-xs text-[#5B6B82]">{`You receive ${formatXaf(w.fee)} for the wait.`}</p>}
    </div>
  );
}
