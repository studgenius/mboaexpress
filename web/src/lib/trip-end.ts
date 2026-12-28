// A trip that ends before its destination: what the passenger's phone must ask, and until when SOS stays.
import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { pollMs } from '@/lib/connectivity';
import { RIDE_CHANGED } from '@/lib/planned';

export type EndReason = 'passenger' | 'breakdown' | 'blocked' | 'no_network' | 'danger' | 'unseen';
export interface TripEndNow { ride: string; reason: EndReason; driver: string; place: string; fare: number; full: number; refunded: number; ask: boolean; said_no: boolean; sos: boolean }
export interface TripEndInfo { reason: EndReason; asked: boolean; fare: number; full: number; refunded: number }

/** Asked once at the start, then only during a trip and the quarter of an hour after it. */
export function useTripEnd(userId: string | undefined, role: string | undefined, onTrip: boolean) {
  const [end, setEnd] = useState<TripEndNow | null>(null);
  const last = useRef(0);
  if (onTrip) last.current = Date.now();
  const load = useCallback(async () => {
    if (!userId || role !== 'customer') return;
    const { data, error } = await supabase.rpc('my_trip_end');
    if (!error) { setEnd((data as TripEndNow | null) ?? null); if (data) last.current = Date.now(); }
  }, [userId, role]);
  useEffect(() => { void load(); }, [load, onTrip]);
  useEffect(() => {
    const look = () => { if (document.visibilityState === 'visible' && Date.now() - last.current < 15 * 60_000) void load(); };
    const focus = () => { if (document.visibilityState === 'visible') void load(); };
    const t = window.setInterval(look, pollMs(8000));
    window.addEventListener('focus', focus); window.addEventListener(RIDE_CHANGED, look);
    return () => { window.clearInterval(t); window.removeEventListener('focus', focus); window.removeEventListener(RIDE_CHANGED, look); };
  }, [load]);
  return { end, reload: load };
}

/** For the summary of a finished trip. */
export function useTripEndInfo(rideId: string | undefined, over: boolean) {
  const [info, setInfo] = useState<TripEndInfo | null>(null);
  useEffect(() => {
    if (!rideId || !over) { setInfo(null); return; }
    let alive = true;
    void supabase.rpc('trip_end_info', { p_ride: rideId }).then(({ data }) => { if (alive) setInfo((data as TripEndInfo | null) ?? null); });
    return () => { alive = false; };
  }, [rideId, over]);
  return info;
}

/** "I get out here": told to both phones. */
export function useGetOut(rideId: string | undefined, on: boolean) {
  const [asked, setAsked] = useState(false);
  const load = useCallback(async () => { if (!rideId || !on) { setAsked(false); return; } const { data, error } = await supabase.rpc('get_out_asked', { p_ride: rideId }); if (!error) setAsked(Boolean(data)); }, [rideId, on]);
  useEffect(() => {
    void load();
    if (!on) return;
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, pollMs(6000));
    return () => window.clearInterval(t);
  }, [load, on]);
  return { asked, setAsked };
}
