// A trip booked ahead: its day and time. While no driver has accepted, the passenger changes
// them as needed; once accepted the trip is confirmed and can only be cancelled.
import { useCallback, useEffect, useState } from 'react';
import { BadgeCheck, CalendarClock, Hourglass } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { plainError } from '@/lib/jobs';
import { formatXaf } from '@/lib/utils';
import { isAbroad, showTripTime, toTripInput, tripIso } from '@/lib/abroad';
import { ActionButton } from '@/components/ActionButton';
import { WhenSheet } from '@/components/BookingSheets';

const why = (m: string) => (/^(ACCEPTED|PRICE_PAID)/.test(m) ? plainError(m) : m.includes('MOVED') ? 'You have changed the time five times. Cancel and book again.' : m.includes('TOO_LATE') ? 'This trip can no longer be changed.' : m.includes('TIME_NOT') ? 'This time is no longer possible. Choose another one.' : m.includes('MOTO_ZONE') ? 'Motos are not allowed in this district at this time.' : 'No connection, try again');

export function RideTime({ rideId, time, accepted, onMoved }: { rideId: string; time: string; accepted: boolean; onMoved: () => void }) {
  const [left, setLeft] = useState(0);
  const [open, setOpen] = useState(false);
  const [ask, setAsk] = useState<{ at: string; fare: number; was: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const load = useCallback(async () => { const { data } = await supabase.rpc('ride_plan', { p_ride: rideId }); setLeft((data as { moves_left: number } | null)?.moves_left ?? 0); }, [rideId]);
  useEffect(() => { void load(); }, [load, time, accepted]);
  // Accepted while the sheet was open: nothing left to choose.
  useEffect(() => { if (accepted) { setOpen(false); setAsk(null); } }, [accepted]);
  const save = async (at: string, fare: number) => {
    setBusy(true); setMsg('');
    const { error } = await supabase.rpc('change_trip_time', { p_ride: rideId, p_time: at, p_fare: fare });
    setBusy(false); setAsk(null);
    if (error) { setMsg(why(error.message)); void load(); onMoved(); return; }
    onMoved();
  };
  const choose = async (local: string) => {
    setOpen(false); setMsg('');
    const at = tripIso(local);
    if (!at || Math.abs(new Date(at).getTime() - new Date(time).getTime()) < 60_000) return;
    setBusy(true);
    const { data, error } = await supabase.rpc('trip_time_price', { p_ride: rideId, p_time: at });
    setBusy(false);
    const p = data as { fare: number; was: number; can: boolean } | null;
    if (error || !p) { setMsg(why(error?.message ?? '')); return; }
    if (!p.can) { setMsg('The price is different at that time. Cancel, you get your money back, and book again.'); return; }
    if (p.fare !== p.was) { setAsk({ at, fare: p.fare, was: p.was }); return; }
    await save(at, p.fare);
  };
  return (
    <div className={`mb-4 rounded-2xl border p-4 ${accepted ? 'border-[#A7F3D0] bg-[#F0FDF4]' : 'border-[#E9DDB4] bg-[#FDFBF4]'}`}>
      <div className="flex items-start gap-3">
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white shadow-[0_0_0_1px_#ECE8DD] ${accepted ? 'text-[#047857]' : 'text-[#A8861B]'}`}><CalendarClock size={19} /></span>
        <p className="min-w-0 flex-1"><b translate="no" className="block text-[15px] text-[#0F172A]">{showTripTime(time)}</b>
          <span className={`mt-0.5 flex items-center gap-1.5 text-[13px] font-semibold ${accepted ? 'text-[#047857]' : 'text-[#7A5F0B]'}`}>{accepted ? <BadgeCheck size={15} /> : <Hourglass size={14} />}<span>{accepted ? 'Confirmed by your driver' : 'Waiting for a driver, not confirmed yet'}</span></span></p>
      </div>
      <p className="mt-2 text-xs text-[#475569]">{accepted ? 'The day and the time are now fixed. If they no longer suit you, cancel the trip and book again.' : left > 0 ? 'You can change the day and the time until a driver accepts.' : 'You can still cancel and book again.'}</p>
      {!accepted && left > 0 && !ask && <ActionButton look="line" onClick={() => { setMsg(''); setOpen(true); }} phase={busy ? 'busy' : 'idle'} className="mt-3 w-full">Change the day or the time</ActionButton>}
      {ask && (
        <div className="mt-3 rounded-xl border border-[#C9A227] bg-white p-3.5">
          <p className="text-[13px] text-[#475569]"><b translate="no" className="block text-sm text-[#0F172A]">{showTripTime(ask.at)}</b><span>{`At this time the price is ${formatXaf(ask.fare)} instead of ${formatXaf(ask.was)}.`}</span></p>
          <div className="mt-3 grid grid-cols-2 gap-2"><button onClick={() => setAsk(null)} className="mbx-line min-h-[48px] rounded-2xl text-[13px] font-semibold text-[#0F172A]">Keep the time</button><ActionButton onClick={() => void save(ask.at, ask.fare)} phase={busy ? 'busy' : 'idle'} className="!px-2">Accept</ActionButton></div>
        </div>
      )}
      {msg && <p role="alert" className="mt-2 text-xs font-semibold text-[#B91C1C]">{msg}</p>}
      {open && <WhenSheet value={toTripInput(new Date(time))} later only abroad={isAbroad()} onClose={() => setOpen(false)} onDone={(at) => void choose(at)} />}
    </div>
  );
}
