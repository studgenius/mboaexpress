// The last page of a trip, one thing only: the credit received; or else, after a good ride, one offer
// with true figures, once in two weeks at most.
import { useEffect, useState } from 'react';
import { ChevronRight, Undo2 } from 'lucide-react';
import { DeluxeSameTrip } from '@/components/DeluxeSameTrip';
import { supabase } from '@/lib/supabase';
import { formatXaf } from '@/lib/utils';

interface TripClub { got?: number; would?: number; month?: number; price?: number; from?: number }
const KEY = 'mbx:club-shown';
export function TripEndLine({ rideId, happy, onOpen }: { rideId: string; happy: boolean; onOpen?: (view: 'deluxe' | 'club') => void }) {
  const [c, setC] = useState<TripClub | null | undefined>(undefined);
  const [noDeluxe, setNoDeluxe] = useState(false), [show, setShow] = useState(false);
  useEffect(() => { let live = true; void supabase.rpc('trip_club', { p_ride: rideId }).then(({ data }) => { if (live) setC((data as TripClub | null) ?? null); }); return () => { live = false; }; }, [rideId]);
  useEffect(() => {
    if (!noDeluxe || !c?.would) return;
    try { if (Date.now() - Number(localStorage.getItem(KEY) ?? 0) < 14 * 86400_000) return; localStorage.setItem(KEY, String(Date.now())); setShow(true); } catch { /* storage unavailable: no offer */ }
  }, [noDeluxe, c]);
  if (c === undefined) return null;
  if (c?.got) return <p role="status" className="mt-4 flex items-center justify-center gap-2 rounded-2xl bg-[#ECFDF5] px-4 py-3 text-sm font-semibold text-[#047857]"><Undo2 size={17} className="shrink-0" /> <span>{`Mboa Club: ${formatXaf(c.got)} back in your wallet`}</span></p>;
  if (!happy || !onOpen) return null;
  if (!show || !c?.would) return <DeluxeSameTrip rideId={rideId} onOpen={() => onOpen('deluxe')} onNone={() => setNoDeluxe(true)} />;
  const worth = (c.month ?? 0) > (c.price ?? 0);
  return (
    <button onClick={() => onOpen('club')} className="mt-4 flex w-full items-center gap-3 rounded-2xl border border-[#E9DDB4] bg-[#FDFBF4] px-4 py-3 text-left">
      <Undo2 size={20} className="shrink-0 text-[#A8861B]" />
      <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-[#0F172A]">{worth ? `With Mboa Club, ${formatXaf(c.month!)} would have come back to you in 30 days` : `With Mboa Club, ${formatXaf(c.would)} of this ride would have come back to you`}</span>
        <span className="mt-0.5 block text-xs text-[#5B6B82]">{worth ? `It costs ${formatXaf(c.price!)} a month, no automatic renewal.` : `${formatXaf(c.price!)} a month: worth it from ${formatXaf(c.from!)} of rides.`}</span></span>
      <ChevronRight size={17} className="shrink-0 text-[#A8861B]" />
    </button>
  );
}
