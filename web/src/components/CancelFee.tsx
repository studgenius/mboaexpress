// Cancelling once a driver is on the way: the server decides on facts who pays, and the
// person reads the amount before confirming. See *_cancellation_fees.sql.
import { useEffect, useState } from 'react';
import { HandCoins } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { formatXaf } from '@/lib/utils';
import { ActionButton } from '@/components/ActionButton';
import { Card } from '@/components/ui';

export interface CancelCall { why: string; fee: number; km?: number; until?: string; paid?: boolean; counts?: boolean; limit?: number }
/** null: the answer did not come; the server still applies the same rule. */
export async function cancelCall(rideId: string, reason: string): Promise<CancelCall | null> { const { data } = await supabase.rpc('cancel_preview', { p_ride: rideId, p_reason: reason }); return (data as CancelCall | null) ?? null; }
/** Does the person have to read something before cancelling? */
export const mustAsk = (c: CancelCall | null) => Boolean(c && (c.fee > 0 || c.counts));

const passenger = (c: CancelCall) => (c.why === 'waiting' ? 'Your driver is there and has waited past the free time.' : `Your driver has already driven ${String(c.km ?? 0).replace('.', ',')} km to come to you.`);
export function CancelAsk({ call, busy, driver = false, onKeep, onGo }: { call: CancelCall; busy: boolean; driver?: boolean; onKeep: () => void; onGo: () => void }) {
  return (
    <div role="alertdialog" aria-label="Cancellation fee" className="mt-3 rounded-2xl border border-[#E9DDB4] bg-[#FDFBF4] p-4">
      <p className="flex items-start gap-2 text-sm font-semibold text-[#0F172A]"><HandCoins size={18} className="mt-0.5 shrink-0 text-[#A8861B]" /><span>{driver ? 'The passenger is counting on you.' : passenger(call)}</span></p>
      <p className="mt-1.5 text-[13px] text-[#475569]">{driver ? `Giving this trip back now costs you ${formatXaf(call.fee)}. It goes to the passenger.`
        : call.fee > 0 ? `Cancelling now costs ${formatXaf(call.fee)}. All of it goes to the driver; the rest returns to your wallet.`
          : `You pay nothing this time, because the ride is in cash. After ${call.limit ?? 2} cancellations like this in 30 days, you pay your rides in advance.`}</p>
      <div className="mt-3 grid grid-cols-2 gap-2"><ActionButton onClick={onKeep} className="!px-2">Keep the trip</ActionButton><button disabled={busy} onClick={onGo} className="min-h-[48px] rounded-2xl border border-[#FECACA] bg-white px-2 text-sm font-semibold text-[#B91C1C] disabled:opacity-60">{driver ? 'Give it back' : 'Cancel the trip'}</button></div>
    </div>
  );
}

/** Finances of the driver: fees received and paid, apart from the fares. */
export function CancelMoney({ from, to }: { from: string; to: string }) {
  const [m, setM] = useState({ got: 0, paid: 0 });
  useEffect(() => {
    let live = true;
    void supabase.from('wallet_transactions').select('direction, amount').in('method', ['No-show fee', 'Cancellation fee']).eq('status', 'completed').gte('created_at', from).lt('created_at', `${to}T23:59:59.999`).limit(1000).then(({ data }) => {
      if (!live) return;
      const sum = (d: string) => ((data ?? []) as { direction: string; amount: number }[]).filter((x) => x.direction === d).reduce((n, x) => n + x.amount, 0);
      setM({ got: sum('credit'), paid: sum('debit') });
    });
    return () => { live = false; };
  }, [from, to]);
  if (!m.got && !m.paid) return null;
  return (
    <Card className="p-5">
      <p className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]"><HandCoins size={17} className="text-[#A8861B]" /> <span>Waiting and cancellation fees</span></p>
      <dl className="mt-2 grid grid-cols-2 gap-3 text-[13px]"><div><dt className="text-[#5B6B82]">Received from passengers</dt><dd translate="no" className="font-semibold text-[#047857]">{formatXaf(m.got)}</dd></div><div><dt className="text-[#5B6B82]">Paid to passengers</dt><dd translate="no" className="font-semibold text-[#0F172A]">{formatXaf(m.paid)}</dd></div></dl>
      <p className="mt-2 text-xs text-[#5B6B82]">Not a fare: no commission, and not in the totals above. Mention them when you declare your income.</p>
    </Card>
  );
}

/** Complaints, for the team: the trip given back by its driver, and the fee. */
export function DriverCancels({ rideId }: { rideId: string }) {
  const [rows, setRows] = useState<{ id: string; why: string; reason: string | null; fee: number; waived_at: string | null }[]>([]);
  const [error, setError] = useState('');
  const load = () => { void supabase.from('driver_cancels').select('id, why, reason, fee, waived_at').eq('ride_id', rideId).then(({ data }) => setRows((data as typeof rows) ?? [])); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [rideId]);
  const waive = async (id: string) => {
    const note = window.prompt('Why cancel this fee? The driver gets it back; the passenger keeps the credit.');
    if (!note) return;
    const { error: e } = await supabase.rpc('admin_waive_driver_cancel', { p_id: id, p_note: note });
    setError(e?.message ?? ''); load();
  };
  return <>{rows.map((r) => (
    <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#FFFBEB] p-3 text-xs text-[#854D0E]">
      <span><span className="font-semibold">Given back by the driver</span>{r.reason && <> · <span>{r.reason}</span></>} · <span>{r.fee > 0 ? `fee ${formatXaf(r.fee)}` : 'no fee'}</span></span>
      {r.waived_at ? <span className="font-semibold text-[#047857]">Cancelled by the team</span> : r.fee > 0 && <button onClick={() => void waive(r.id)} className="min-h-[44px] px-2 font-semibold underline">Cancel the fee</button>}
    </div>
  ))}{error && <p role="alert" className="text-xs text-[#B91C1C]">{error}</p>}</>;
}
