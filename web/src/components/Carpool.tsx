// Seats in cars that already go to the other city: how many, from which price, and when.
// The booking itself stays on the carpool page, opened on the departure chosen here.
import { useEffect, useMemo, useState } from 'react';
import { ChevronRight, Users } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { showTripTime } from '@/lib/abroad';
import { CITIES, fold } from '@/lib/trip-shape';
import { useKnownPlaces } from '@/lib/places-search';
import { Price } from '@/components/ui';
import type { CoRide } from '@/lib/types';

const KEY = 'mbx:coride';
export interface PoolIntent { pickup: string; destination: string; id?: string; seats?: number }
export const setPoolIntent = (x: PoolIntent) => { try { sessionStorage.setItem(KEY, JSON.stringify(x)); } catch { /* storage unavailable */ } };
export const takePoolIntent = (): PoolIntent | null => { try { const v = sessionStorage.getItem(KEY); sessionStorage.removeItem(KEY); return v ? JSON.parse(v) as PoolIntent : null; } catch { return null; } };

/** "Akwa, Douala" is in Douala, and so is "Bonapriso" alone. */
export const cityOf = (address: string, places: { name: string; city: string }[] = []) => CITIES.find((c) => fold(address).split(/[^a-z]+/).includes(fold(c)))
  ?? places.find((p) => fold(p.name) === fold(address.split(',')[0]))?.city ?? address.split(',').pop()!.trim();

export function usePool(pickup: string, destination: string, people: number, on: boolean) {
  const places = useKnownPlaces();
  const from = on ? cityOf(pickup, places) : '', to = on ? cityOf(destination, places) : '';
  const [all, setAll] = useState<CoRide[] | null>(null);
  useEffect(() => {
    if (!on) return;
    let live = true;
    void supabase.from('corides').select('*').eq('status', 'open').gt('departure_time', new Date().toISOString()).order('departure_time').limit(300).then(({ data }) => { if (live) setAll((data as CoRide[]) ?? []); });
    return () => { live = false; };
  }, [on]);
  const rides = useMemo(() => (all ?? []).filter((r) => r.available_seats >= people && fold(cityOf(r.pickup, places)) === fold(from) && fold(cityOf(r.destination, places)) === fold(to)), [all, people, places, from, to]);
  return { rides, from, to, loading: Boolean(from && to) && all === null, count: rides.length, price: rides.length ? Math.min(...rides.map((r) => r.price_per_seat)) : null };
}

export function PoolList({ pool, people, formatCurrency, onOpen }: { pool: ReturnType<typeof usePool>; people: number; formatCurrency: (n: number) => string; onOpen: (x: PoolIntent) => void }) {
  if (pool.loading) return null;
  const go = (r?: CoRide) => onOpen({ pickup: pool.from, destination: pool.to, id: r?.id, seats: people });
  if (pool.rides.length === 0) return (
    <div className="rounded-xl border border-[#ECE8DD] bg-[#FDFBF4] p-3.5 text-[13px] text-[#475569]">
      <p className="font-semibold text-[#0F172A]">No car offers seats on this road yet</p>
      <p className="mt-0.5 text-xs">Look again later, or take the bus: it is cheaper than a private car.</p>
    </div>
  );
  return (
    <div className="overflow-hidden rounded-xl border border-[#ECE8DD]">
      <p className="bg-[#FDFBF4] px-3.5 py-2 text-xs font-semibold text-[#475569]">Choose a departure</p>
      <ul className="divide-y divide-[#F1EEE5]">
        {pool.rides.slice(0, 4).map((r) => (
          <li key={r.id}><button onClick={() => go(r)} className="flex min-h-[54px] w-full items-center gap-3 px-3.5 py-2 text-left hover:bg-[#FDFBF4]">
            <span className="min-w-0 flex-1"><span translate="no" className="block text-[13px] font-semibold text-[#0F172A]">{showTripTime(r.departure_time)}</span>
              <span className="mt-0.5 flex items-center gap-1 text-xs text-[#5B6B82]"><Users size={12} className="shrink-0" /><span className="shrink-0">{r.available_seats === 1 ? '1 seat left' : `${r.available_seats} seats left`}</span><span aria-hidden="true">·</span><span translate="no" className="truncate">{(r.owner_name ?? '').split(' ')[0]}</span></span></span>
            <Price text={formatCurrency(r.price_per_seat)} /><ChevronRight size={16} className="shrink-0 text-[#A8861B]" />
          </button></li>
        ))}
      </ul>
      {pool.rides.length > 4 && <button onClick={() => go()} className="min-h-[44px] w-full border-t border-[#F1EEE5] text-[13px] font-semibold text-[#047857]">See all departures</button>}
    </div>
  );
}

/** The number and plate of the driver (for a passenger) or of the passenger (for the driver), by booking. */
export function useCoRidePeople(key: string): Record<string, { phone: string | null; plate: string | null }> {
  const [list, setList] = useState<Record<string, { phone: string | null; plate: string | null }>>({});
  useEffect(() => {
    if (!key) return;
    let live = true;
    void supabase.rpc('coride_people').then(({ data }) => { if (live) setList(Object.fromEntries(((data ?? []) as { booking: string; phone: string | null; plate: string | null }[]).map((x) => [x.booking, { phone: x.phone, plate: x.plate }]))); });
    return () => { live = false; };
  }, [key]);
  return list;
}

/** Cars going from one city to another. '' = any city, any day. In the order they leave. */
export function findPool(list: CoRide[], q: { from: string; to: string; day: string; seats: number }, places: { name: string; city: string }[], dayOf: (iso: string) => string): CoRide[] {
  return list.filter((r) => r.status === 'open' && r.available_seats >= q.seats
    && (!q.from || fold(cityOf(r.pickup, places)) === fold(q.from)) && (!q.to || fold(cityOf(r.destination, places)) === fold(q.to))
    && (!q.day || dayOf(r.departure_time) === q.day)).sort((a, b) => a.departure_time.localeCompare(b.departure_time));
}
