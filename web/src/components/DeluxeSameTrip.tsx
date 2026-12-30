// After a private car, airport or intercity trip: what the same way costs in a Deluxe car. The true
// price, once in two weeks at most, never during a ride nor after a bad one.
import { useEffect, useState } from 'react';
import { ChevronRight, Crown } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { formatXaf } from '@/lib/utils';

const KEY = 'mbx:deluxe-shown';
export function DeluxeSameTrip({ rideId, onOpen, onNone }: { rideId: string; onOpen: () => void; /** Nothing to say here. */ onNone: () => void }) {
  const [d, setD] = useState<{ price: number; month: number } | null>(null);
  useEffect(() => {
    try { if (Date.now() - Number(localStorage.getItem(KEY) ?? 0) < 14 * 86400_000) { onNone(); return; } } catch { onNone(); return; }
    let live = true;
    void supabase.rpc('deluxe_same_trip', { p_ride: rideId }).then(({ data }) => { if (live && !data) onNone(); if (live && data) { setD(data as { price: number; month: number }); try { localStorage.setItem(KEY, String(Date.now())); } catch { /* storage unavailable */ } } });
    return () => { live = false; };
  }, [rideId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!d) return null;
  return (
    <button onClick={onOpen} className="mt-4 flex w-full items-center gap-3 rounded-2xl border border-[#E9DDB4] bg-[#FDFBF4] px-4 py-3 text-left">
      <Crown size={20} strokeWidth={1.8} className="shrink-0 text-[#A8861B]" />
      <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-[#0F172A]">{`The same trip in a Deluxe car: ${formatXaf(d.price)}`}</span>
        <span className="mt-0.5 block text-xs text-[#5B6B82]">{`Luxury car and chauffeur, booked ahead. For members: ${formatXaf(d.month)} for a month, no automatic renewal.`}</span></span>
      <ChevronRight size={17} className="shrink-0 text-[#A8861B]" />
    </button>
  );
}
