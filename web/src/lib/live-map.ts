// Live positions for the maps. See supabase/migrations/*_live_map.sql:
// nearby vehicles are approximate (about 100 m) and anonymous; the exact
// position is only available for the driver assigned to your own trip.
import { useEffect, useRef, useState } from 'react';
import { supabase, SUPABASE_KEY } from '@/lib/supabase';
import type { LatLng } from '@/lib/geo';
import { length, road, snap, OFF_ROAD, type Road } from '@/lib/road';
import { isDataSaver } from '@/lib/connectivity';
import { translate } from '@/i18n';
import { isNative, nativePost, startNativeLocation } from '@/lib/native';

/** private: a black car with its driver, checked for the private and Deluxe trips. */
export type VehicleKind = 'car' | 'private' | 'moto' | 'bus';
/** Minutes to come, at about 20 km/h in town. */
export const minutesAway = (km: number) => Math.max(2, Math.round(km / 0.33) + 1);
/** The vehicles that can take this kind of trip, nearest first. */
export const fitting = (list: MapVehicle[], service: string) => list.filter((v) => (service.startsWith('moto') ? v.kind === 'moto' : service.startsWith('deluxe') ? v.kind === 'private' : v.kind === 'car' || v.kind === 'private'))
  .sort((a, b) => (a.distanceKm ?? 99) - (b.distanceKm ?? 99));

export interface MapVehicle extends LatLng {
  kind: VehicleKind;
  heading?: number | null;
  distanceKm?: number;
  assigned?: boolean;
  /** Test project: a test driver whose position is made up along the road. */
  simulated?: boolean;
  /** Buses: no seat left; a test bus moving by itself. */
  full?: boolean;
  demo?: boolean;
}

export const DOUALA_CENTER: LatLng = { lat: 4.0511, lng: 9.7679 };

// Cameroon, roughly: positions outside it are not shared (e.g. testing from abroad).
export function inServiceArea(p: LatLng): boolean {
  return p.lat > 1.6 && p.lat < 13.1 && p.lng > 8.4 && p.lng < 16.2;
}

/** Nearby available drivers, refreshed every 20 seconds. */
export function useNearbyDrivers(center: LatLng | null): { vehicles: MapVehicle[]; loading: boolean } {
  const [vehicles, setVehicles] = useState<MapVehicle[]>([]);
  const [loading, setLoading] = useState(true);
  const lat = center?.lat;
  const lng = center?.lng;

  useEffect(() => {
    if (lat == null || lng == null) return;
    let alive = true;
    const load = async () => {
      const { data } = await supabase.rpc('nearby_drivers', { p_lat: lat, p_lng: lng });
      if (!alive) return;
      setVehicles(((data ?? []) as Array<{ lat: number; lng: number; kind: VehicleKind; heading: number | null; distance_km: number }>)
        .map((d) => ({ lat: d.lat, lng: d.lng, kind: d.kind, heading: d.heading, distanceKm: d.distance_km })));
      setLoading(false);
    };
    load();
    const timer = window.setInterval(load, 20_000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [lat, lng]);

  return { vehicles, loading };
}

/** The assigned driver's position for the customer's own ride (every 5 s). */
export function useAssignedDriver(rideId: string | null | undefined, active: boolean): MapVehicle | null {
  const [vehicle, setVehicle] = useState<MapVehicle | null>(null);
  useEffect(() => {
    if (!rideId || !active) { setVehicle(null); return; }
    let alive = true;
    const load = async () => {
      const { data } = await supabase.rpc('trip_driver_position', { p_ride: rideId });
      const row = (data as Array<{ lat: number; lng: number; heading: number | null; kind: VehicleKind; simulated?: boolean }> | null)?.[0];
      // Test project: the simulated car also arrives, by the same rules as a real one.
      if (row?.simulated) supabase.rpc('simulated_step', { p_ride: rideId }).then(() => {}, () => {}); // sent only once awaited
      if (alive) setVehicle(row ? { lat: row.lat, lng: row.lng, heading: row.heading, kind: row.kind ?? 'car', assigned: true, simulated: Boolean(row.simulated) } : null);
    };
    load();
    const timer = window.setInterval(load, 5_000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [rideId, active]);
  return vehicle;
}

// The driver is told, and agrees, before the position is used with the app closed.
const CHOICE = 'mbx:background-location';
const CHOSEN = 'mbx:background-location-chosen';
type Choice = 'yes' | 'no' | null;
const readChoice = (): Choice => { try { return localStorage.getItem(CHOICE) as Choice; } catch { return null; } };
export function chooseBackgroundLocation(c: 'yes' | 'no') {
  try { localStorage.setItem(CHOICE, c); } catch { /* storage unavailable */ }
  window.dispatchEvent(new CustomEvent(CHOSEN, { detail: c }));
}
export function useBackgroundLocationChoice(): Choice {
  const [c, setC] = useState<Choice>(readChoice);
  useEffect(() => { const on = (e: Event) => setC((e as CustomEvent).detail as Choice); window.addEventListener(CHOSEN, on); return () => window.removeEventListener(CHOSEN, on); }, []);
  return c;
}

async function sendPosition(row: Record<string, unknown>) {
  try {
    const { data } = await supabase.auth.getSession();
    if (!data.session) return;
    const status = await nativePost(`${import.meta.env.VITE_SUPABASE_URL}/rest/v1/user_locations?on_conflict=user_id`, {
      apikey: SUPABASE_KEY ?? '', Authorization: `Bearer ${data.session.access_token}`, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal',
    }, row);
    if (status >= 400) console.warn('position not saved', status);
  } catch (e) { console.warn('position not sent', e); }
}

/**
 * Shares the driver's GPS position while online (at most every 10 s).
 * Positions outside the service area are ignored.
 */
export function useShareDriverLocation(userId: string | undefined, online: boolean): string | null {
  const [problem, setProblem] = useState<string | null>(null);
  const lastSent = useRef(0);
  const agreed = useBackgroundLocationChoice() === 'yes';
  // Store app: the position also goes out with the screen off, while online.
  useEffect(() => {
    if (!userId || !online || !isNative() || !agreed) return;
    setProblem(null);
    return startNativeLocation(translate('You are online'), translate('Your position is shared with your customers. Go offline to stop.'), (fix) => {
      const point = { lat: fix.latitude, lng: fix.longitude };
      if (!inServiceArea(point)) { setProblem('Your position is outside Cameroon, so it is not shared. Ride requests still arrive as normal.'); return; }
      if (Date.now() - lastSent.current < (isDataSaver() ? 20_000 : 10_000)) return;
      lastSent.current = Date.now();
      setProblem(null);
      void sendPosition({ user_id: userId, latitude: point.lat, longitude: point.lng, heading: Number.isFinite(fix.bearing ?? NaN) ? fix.bearing : null, updated_at: new Date().toISOString() });
    }, () => setProblem('Location is off: customers cannot see where you are.'));
  }, [userId, online, agreed]);
  useEffect(() => {
    if (!userId || !online || (isNative() && agreed) || !('geolocation' in navigator)) return;
    const watch = navigator.geolocation.watchPosition(
      async (pos) => {
        const point = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        if (!inServiceArea(point)) {
          // Testing from abroad: the sample Douala position stays on the map.
          setProblem(import.meta.env.DEV
            ? 'Test mode: you are outside Cameroon, so the map keeps your sample Douala position. Ride requests still arrive as normal.'
            : 'Your position is outside Cameroon, so it is not shared. Ride requests still arrive as normal.');
          return;
        }
        // Every 10 s, or 20 s under data saver / low battery (still enough for dispatch).
        if (Date.now() - lastSent.current < (isDataSaver() ? 20_000 : 10_000)) return;
        lastSent.current = Date.now();
        setProblem(null);
        await supabase.from('user_locations').upsert({
          user_id: userId, latitude: point.lat, longitude: point.lng,
          heading: Number.isFinite(pos.coords.heading ?? NaN) ? pos.coords.heading : null,
          updated_at: new Date().toISOString(),
        }, { onConflict: 'user_id' });
      },
      () => setProblem('Location is off: customers cannot see where you are.'),
      { enableHighAccuracy: true, maximumAge: 5_000, timeout: 20_000 },
    );
    return () => navigator.geolocation.clearWatch(watch);
  }, [userId, online, agreed]);
  return problem;
}

/**
 * Local testing only (never in a production build): moves the driver's map
 * position from where it is toward the pickup, then toward the destination
 * once the trip has started, so both apps can be tested from outside Cameroon.
 */
export const TEST_DRIVE_AVAILABLE = import.meta.env.DEV;

export function useTestDrive(
  userId: string | undefined,
  ride: { status: string; pickup_lat?: number | null; pickup_lng?: number | null; destination_lat?: number | null; destination_lng?: number | null } | null,
  enabled: boolean,
): LatLng | null {
  const [pos, setPos] = useState<LatLng | null>(null);
  const status = ride?.status;
  const target = !ride ? null
    : status === 'in_progress' ? (ride.destination_lat != null && ride.destination_lng != null ? { lat: ride.destination_lat, lng: ride.destination_lng } : null)
    : status === 'accepted' ? (ride.pickup_lat != null && ride.pickup_lng != null ? { lat: ride.pickup_lat, lng: ride.pickup_lng } : null)
    : null;
  const tLat = target?.lat;
  const tLng = target?.lng;

  useEffect(() => {
    if (!TEST_DRIVE_AVAILABLE || !enabled || !userId) return;
    let alive = true;
    let here: LatLng | null = null;
    const STEP_KM = 0.12; // about 140 km/h of simulated time: fast enough to watch
    const tick = async () => {
      if (!here) {
        const { data } = await supabase.from('user_locations').select('latitude, longitude').eq('user_id', userId).maybeSingle();
        here = data ? { lat: Number(data.latitude), lng: Number(data.longitude) } : (tLat != null && tLng != null ? { lat: tLat + 0.01, lng: tLng - 0.01 } : DOUALA_CENTER);
      }
      if (!alive) return;
      let heading: number | null = null;
      if (tLat != null && tLng != null) {
        const dLat = tLat - here.lat;
        const dLng = (tLng - here.lng) * Math.cos((here.lat * Math.PI) / 180);
        const km = Math.hypot(dLat, dLng) * 111;
        if (km > 0.01) {
          heading = (Math.atan2(dLng, dLat) * 180) / Math.PI;
          const f = Math.min(1, STEP_KM / km);
          here = { lat: here.lat + (tLat - here.lat) * f, lng: here.lng + (tLng - here.lng) * f };
        }
      }
      setPos(here);
      await supabase.from('user_locations').upsert({
        user_id: userId, latitude: here.lat, longitude: here.lng,
        heading: heading == null ? null : (heading + 360) % 360, updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id' });
    };
    tick();
    const timer = window.setInterval(tick, 3_000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [userId, enabled, tLat, tLng]);

  return enabled && TEST_DRIVE_AVAILABLE ? pos : null;
}

/** While a driver is looked for: the circle where drivers are asked, and how many were. */
export function useRideSearch(rideId: string | undefined, active: boolean): { km: number; asked: number } | null {
  const [s, setS] = useState<{ km: number; asked: number } | null>(null);
  useEffect(() => {
    if (!rideId || !active) { setS(null); return; }
    let alive = true;
    const load = () => supabase.rpc('ride_search', { p_ride: rideId }).then(({ data }) => { if (alive && data) setS({ km: Number((data as { km: number }).km), asked: Number((data as { asked: number }).asked) }); });
    void load();
    const t = window.setInterval(load, 10_000);
    return () => { alive = false; window.clearInterval(t); };
  }, [rideId, active]);
  return s;
}

/**
 * The road of the current part of the trip: driver to pickup, then pickup to destination.
 * Asked once; asked again only when the driver has really left it.
 */
export function useTripRoad(rideId: string | null | undefined, status: string | undefined, at: LatLng | null, /** The next stop, if any: another goal, another road. */ goal = ''): Road | null {
  const leg = status === 'in_progress' ? 'trip' : status === 'accepted' || status === 'arrived' ? 'approach' : null;
  const [kept, setKept] = useState<{ key: string; road: Road } | null>(null);
  const key = rideId && leg ? `${rideId}-${leg}${leg === 'trip' ? goal : ''}` : '';
  const known = Boolean(at);
  const lost = useRef(0);
  const asking = useRef(false);
  const ask = useRef(async (_off: boolean): Promise<boolean> => false);
  ask.current = async (off: boolean) => {
    if (!rideId || !key || asking.current) return false;
    asking.current = true;
    const { data } = await supabase.functions.invoke('trip-route', { body: { ride_id: rideId, off } }).catch(() => ({ data: null }));
    asking.current = false;
    const r = data as { leg: string | null; points: Array<[number, number]> | null } | null;
    if (!r?.points || r.leg !== leg) return false;
    setKept({ key, road: road(r.points) });
    return true;
  };
  useEffect(() => {
    if (!key || !known) return;
    let alive = true, tries = 0, t = 0;
    const go = async () => { if (!alive) return; const ok = await ask.current(false); if (!ok && alive && ++tries < 6) t = window.setTimeout(go, tries < 3 ? 3000 : 31_000); };
    void go();
    return () => { alive = false; window.clearTimeout(t); };
  }, [key, known]);
  const mine = kept?.key === key ? kept.road : null;
  useEffect(() => {
    if (!mine || !at) return;
    lost.current = snap(at, mine).off > OFF_ROAD ? lost.current + 1 : 0;
    // Three positions in a row away from the road: about fifteen seconds.
    if (lost.current >= 3) { lost.current = -10; void ask.current(true); }
  }, [at?.lat, at?.lng, mine]);
  return mine;
}

/** How much of the current part is done, from the street route or, without it, in a straight line. */
export interface LegProgress { at: number; leftKm: number }
export function useLegProgress(rideId: string | undefined, leg: 'approach' | 'trip' | null, from: LatLng | null, street: Road | null, start: LatLng | null, goal: LatLng | null, part = ''): LegProgress | null {
  const seen = useRef<{ key: string; total: number; best: number }>({ key: '', total: 0, best: 0 });
  if (!rideId || !leg || !from || !goal) return null;
  const km = (a: LatLng, b: LatLng) => Math.hypot((b.lng - a.lng) * Math.cos((a.lat * Math.PI) / 180), b.lat - a.lat) * 111.2 * 1.35;
  const s = street ? snap(from, street) : null;
  const onRoad = Boolean(s && s.off <= OFF_ROAD);
  const leftKm = onRoad ? (length(street!) - s!.d) / 1000 : km(from, goal);
  const key = `${rideId}-${leg}${leg === 'trip' ? part : ''}`;
  if (seen.current.key !== key) seen.current = { key, total: 0, best: 0 };
  const k = seen.current;
  // The whole way: the longest seen, so that a new road on the way does not start again from zero.
  k.total = Math.max(k.total, leftKm, onRoad ? length(street!) / 1000 : 0, leg === 'trip' && !part && start && !street ? km(start, goal) : 0);
  // Never backwards for a detour; within forty metres the vehicle is there.
  k.best = Math.max(k.best, leftKm < .04 ? 1 : k.total > 0 ? 1 - leftKm / k.total : 0);
  return { at: Math.min(1, k.best), leftKm };
}
