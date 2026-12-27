// Trips booked ahead, for the passenger and for the driver who took them.
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { supabase } from '@/lib/supabase';
import { language } from '@/i18n';
import { TRIP_ZONE, showTripTime } from '@/lib/abroad';
import { pollMs } from '@/lib/connectivity';

export interface Planned {
  id: string; at: string; status: 'searching' | 'accepted'; pickup: string; destination: string; service: string | null; vehicle: string; fare: number; value: number; payment: string | null; mine: boolean;
  passenger: string | null; driver: { id: string; name: string; plate: string | null; vehicle: string | null; rating: number | null; trips: number | null } | null;
  city?: import('@/components/CityRoute').CityTrip | null;
}
/** More than an hour away: nothing to follow on the map yet. */
export const isAhead = (at: string | null | undefined, minutes = 60) => Boolean(at) && new Date(at!).getTime() - Date.now() > minutes * 60_000;
export const RIDE_CHANGED = 'mbx:ride-changed';

export function usePlannedTrips(userId: string | undefined) {
  const [list, setList] = useState<Planned[]>([]);
  const [ready, setReady] = useState(false);
  const load = useCallback(async () => { const { data, error } = await supabase.rpc('planned_trips'); if (!error) setList((data as Planned[]) ?? []); setReady(true); }, []);
  useEffect(() => {
    if (!userId) return;
    const ask = () => { if (document.visibilityState === 'visible') void load(); };
    void load();
    const t = window.setInterval(ask, pollMs(30_000));
    window.addEventListener('focus', ask); window.addEventListener(RIDE_CHANGED, ask);
    return () => { window.clearInterval(t); window.removeEventListener('focus', ask); window.removeEventListener(RIDE_CHANGED, ask); };
  }, [userId, load]);
  return { list, ready, reload: load };
}

const dayOf = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: TRIP_ZONE }).format(d);
/** "Tomorrow, 08:15", in the time of the trip. */
export function whenText(iso: string): string {
  const at = new Date(iso), fr = language() === 'fr';
  const n = Math.round((Date.parse(dayOf(at)) - Date.parse(dayOf(new Date()))) / 86400_000);
  const clock = showTripTime(at, { hour: '2-digit', minute: '2-digit' });
  return n === 0 ? `${fr ? 'Aujourd’hui' : 'Today'}, ${clock}` : n === 1 ? `${fr ? 'Demain' : 'Tomorrow'}, ${clock}` : showTripTime(at);
}

/** The trip page is called by what it shows: the ride under way, or the list. */
let live = false;
const seen = new Set<() => void>();
export const setLiveTrip = (on: boolean) => { if (on === live) return; live = on; seen.forEach((f) => f()); };
export const useLiveTrip = () => useSyncExternalStore((f) => { seen.add(f); return () => { seen.delete(f); }; }, () => live);
