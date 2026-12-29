// Stops on the way of an ordinary trip, and what is left to drive with them.
import { useCallback, useEffect, useState } from 'react';
import { haversineKm, type LatLng } from '@/lib/geo';
import { pollMs } from '@/lib/connectivity';
import { supabase } from '@/lib/supabase';

export interface TripStop { id: string; label: string; lat: number | null; lng: number | null; done: boolean; /** The car is there. */ there?: boolean; /** The driver's question, not answered yet. */ asked?: boolean; mine?: boolean; extra?: number; km?: number; minutes?: number }
export interface TripStops { fare: number; paid: boolean; wait_min: number; can_add: boolean; stops: TripStop[] }

export function useTripStops(rideId: string | undefined, on: boolean) {
  const [state, setState] = useState<TripStops | null>(null);
  const load = useCallback(async () => {
    if (!rideId || !on) return;
    const { data, error } = await supabase.rpc('trip_stops', { p_ride: rideId });
    if (!error) setState(data as TripStops | null);
  }, [rideId, on]);
  useEffect(() => {
    setState(null);
    if (!rideId || !on) return;
    void load();
    const again = () => { if (document.visibilityState === 'visible') void load(); };
    const t = window.setInterval(again, pollMs(5000)); window.addEventListener('focus', again);
    return () => { window.clearInterval(t); window.removeEventListener('focus', again); };
  }, [load, rideId, on]);
  return { state, take: setState, load };
}

type Place = { id?: string; label: string; lat: number | null; lng: number | null; done: boolean; there?: boolean; asked?: boolean };
/** Agreed, still to be made, in order. */
export const stopsAhead = <T extends Place>(list: T[] | undefined) => (list ?? []).filter((s) => !s.done && !s.asked);
export const pointOf = (s: Place | null | undefined): LatLng | null => (s?.lat != null && s.lng != null ? { lat: s.lat, lng: s.lng } : null);

/** The whole way still to go: to the next stop, then from one to the next, with the time spent at each. */
export function wholeWay(nextKm: number, ahead: Place[], end: LatLng | null, waitMin = 5): { km: number; minutes: number } {
  const points = [...ahead.map(pointOf), end].filter((p): p is LatLng => Boolean(p));
  let km = nextKm;
  for (let i = 1; i < points.length; i++) km += haversineKm(points[i - 1], points[i]) * 1.35;
  return { km, minutes: Math.max(1, Math.round(km / 0.33)) + ahead.length * waitMin };
}
