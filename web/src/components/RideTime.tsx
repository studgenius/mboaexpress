// A ride booked for later: when it is, and a way to move it (late bus, late
// plane) without cancelling. The server decides which times are allowed.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarClock, Loader2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { showTripTime } from '@/lib/abroad';

interface Plan { time: string; moves_left: number; from: string; until: string }
const STEP = 15 * 60_000;
const why = (m: string) => (m.includes('MOVED_TWICE') ? 'The time was already changed twice.' : m.includes('TOO_LATE') ? 'Your driver is already there: write to them instead.' : m.includes('TIME_NOT') ? 'This time is no longer possible. Choose another one.' : 'No connection, try again');

export function RideTime({ rideId, time, onMoved }: { rideId: string; time: string; onMoved: () => void }) {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const load = useCallback(async () => { const { data } = await supabase.rpc('ride_plan', { p_ride: rideId }); setPlan(data as Plan | null); }, [rideId]);
  useEffect(() => { void load(); }, [load, time]);
  const times = useMemo(() => {
    if (!plan || !open) return [];
    const out: string[] = [], now = new Date(time).getTime();
    for (let t = Math.ceil(new Date(plan.from).getTime() / STEP) * STEP; t <= new Date(plan.until).getTime(); t += STEP) if (Math.abs(t - now) > 60_000) out.push(new Date(t).toISOString());
    return out;
  }, [plan, open, time]);
  const save = async () => {
    if (!pick || busy) return;
    setBusy(true); setMsg('');
    const { error } = await supabase.rpc('move_ride_time', { p_ride: rideId, p_time: pick });
    setBusy(false);
    if (error) { setMsg(why(error.message)); void load(); return; }
    setOpen(false); setPick(''); onMoved();
  };
  return (
    <div className="mb-4 rounded-2xl border border-[#BFDBFE] bg-[#EFF6FF] p-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#1D4ED8] text-white"><CalendarClock size={19} /></span>
        <p className="min-w-[150px] flex-1"><span className="block text-xs text-[#1E3A8A]">Pickup planned</span><b translate="no" className="block text-sm text-[#0F172A]">{showTripTime(time)}</b></p>
        {plan && plan.moves_left > 0 && !open && <button onClick={() => setOpen(true)} className="min-h-[44px] grow rounded-xl border border-[#93C5FD] bg-white px-3.5 text-xs font-semibold text-[#1D4ED8]">Change the time</button>}
      </div>
      {open && (
        <div className="mt-3">
          <p className="text-xs text-[#334155]">Bus or plane late? Same price, up to 3 hours earlier or later, twice at most. Your driver is told.</p>
          <div className="mt-2 flex gap-2">
            <select aria-label="New pickup time" value={pick} onChange={(e) => setPick(e.target.value)} className="min-h-[48px] min-w-0 flex-1 rounded-xl border border-[#BFDBFE] bg-white px-3 text-base font-semibold sm:text-sm">
              <option value="">New pickup time</option>
              {times.map((t) => <option key={t} value={t} translate="no">{showTripTime(t)}</option>)}
            </select>
            <button onClick={save} disabled={!pick || busy} className="flex min-h-[48px] items-center gap-2 rounded-xl bg-[#1D4ED8] px-5 text-sm font-semibold text-white disabled:opacity-50">{busy && <Loader2 size={15} className="animate-spin" />} OK</button>
          </div>
          <button onClick={() => { setOpen(false); setMsg(''); }} className="mt-1 min-h-[40px] text-xs font-semibold text-[#475569]">Keep the time</button>
        </div>
      )}
      {msg && <p role="alert" className="mt-2 text-xs font-semibold text-[#B91C1C]">{msg}</p>}
    </div>
  );
}
