// Bus lines (supabase/migrations/*_bus_lines.sql): the network, the buses on
// the map, and the driver's own bus. Passengers never learn who drives.
import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase, SUPABASE_KEY } from '@/lib/supabase';
import { isDataSaver, pollMs } from '@/lib/connectivity';
import { isNative, nativePost, startNativeLocation } from '@/lib/native';
import { useBackgroundLocationChoice } from '@/lib/live-map';
import { translate } from '@/i18n';
import type { UserRole } from '@/lib/types';

export interface BusStop { name: string; lat: number; lng: number; fare: number | null }
export interface BusLine {
  id: string; country: string; country_name: string; currency: string; code: string; name: string; zone: string | null;
  first_bus: string | null; last_bus: string | null; every_min: number | null; holiday_extra: number;
  fares_from: string | null; fares_until: string | null; fares_ok: boolean; status: 'draft' | 'published'; stops: BusStop[];
}
export type Seats = 'free' | 'few' | 'full';
export interface LiveBus { id: string; line_id: string; direction: 0 | 1; seats: Seats; lat: number; lng: number; heading: number | null; demo: boolean; age: number }
export interface MyBus {
  lines: Array<{ id: string; code: string; name: string; from: string; to: string }>;
  run: { id: string; line_id: string; direction: 0 | 1; seats: Seats; started_at: string; updated_at: string | null } | null;
}

// The last network is kept on the phone, so lines and fares open without internet.
const KEPT = 'mbx:buses';
const kept = (): BusLine[] | null => { try { return JSON.parse(localStorage.getItem(KEPT) ?? 'null') as BusLine[] | null; } catch { return null; } };
async function loadNetwork(): Promise<BusLine[] | null> {
  const { data, error } = await supabase.rpc('bus_network', { p_all: false });
  if (error || !Array.isArray(data)) return null;
  try { localStorage.setItem(KEPT, JSON.stringify(data)); } catch { /* storage full */ }
  return data as BusLine[];
}
export function useBusNetwork() {
  const [lines, setLines] = useState<BusLine[] | null>(kept);
  const [offline, setOffline] = useState(false);
  const load = useCallback(async () => {
    const fresh = await loadNetwork();
    setOffline(!fresh);
    setLines((old) => fresh ?? old ?? []);
  }, []);
  useEffect(() => { void load(); }, [load]);
  return { lines, offline, reload: load };
}

/** Are there buses for this person? Passengers: lines in their country. Drivers: a line of their own. */
export function useBusAccess(role: UserRole, userId: string | undefined): boolean {
  const [yes, setYes] = useState(() => role === 'customer' && (kept()?.length ?? 0) > 0);
  useEffect(() => {
    if (!userId || (role !== 'customer' && role !== 'driver')) { setYes(false); return; }
    let alive = true;
    void (async () => {
      if (role === 'customer') { const n = await loadNetwork(); if (alive && n) setYes(n.length > 0); return; }
      const { data } = await supabase.rpc('my_bus');
      if (alive && data) setYes((data as MyBus).lines.length > 0 || Boolean((data as MyBus).run));
    })();
    return () => { alive = false; };
  }, [role, userId]);
  return yes;
}

/** Buses on the map, every 10 seconds while the page is visible. */
export function useLiveBuses(): { buses: LiveBus[]; failed: boolean } {
  const [state, setState] = useState<{ buses: LiveBus[]; failed: boolean }>({ buses: [], failed: false });
  useEffect(() => {
    let alive = true, misses = 0;
    const load = async () => {
      if (document.hidden) return;
      const { data, error } = await supabase.rpc('live_buses');
      if (!alive) return;
      if (!error && Array.isArray(data)) { misses = 0; setState({ buses: data as LiveBus[], failed: false }); return; }
      // One missed answer keeps the buses; after three, an old position would mislead.
      misses += 1;
      if (misses >= 3) setState({ buses: [], failed: true });
    };
    void load();
    const timer = window.setInterval(load, pollMs(10_000));
    document.addEventListener('visibilitychange', load);
    return () => { alive = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', load); };
  }, []);
  return state;
}

// ---- The driver's bus -------------------------------------------------------
const RUN = 'mbx:bus-run';
export const announceBusRun = (on: boolean) => window.dispatchEvent(new CustomEvent(RUN, { detail: on }));
export type BusShare = 'waiting' | 'ok' | 'far' | 'off' | 'offline';
const SHARE = 'mbx:bus-share';
export function useBusShare(): BusShare {
  const [s, setS] = useState<BusShare>(last);
  useEffect(() => { const on = () => setS(last); on(); window.addEventListener(SHARE, on); return () => window.removeEventListener(SHARE, on); }, []);
  return s;
}
let last: BusShare = 'waiting';
const tell = (s: BusShare) => { last = s; window.dispatchEvent(new Event(SHARE)); };

/** On every page of the app: sends the bus position while a line is being driven. Returns whether one is. */
export function useShareBusPosition(userId: string | undefined, driver: boolean, online: boolean): boolean {
  const [running, setRunning] = useState(false);
  const agreed = useBackgroundLocationChoice() === 'yes';
  const sent = useRef(0);
  useEffect(() => {
    if (!userId || !driver) { setRunning(false); return; }
    let alive = true;
    void supabase.rpc('my_bus').then(({ data }) => { if (alive && data) setRunning(Boolean((data as MyBus).run)); });
    const on = (e: Event) => setRunning((e as CustomEvent).detail as boolean);
    window.addEventListener(RUN, on);
    return () => { alive = false; window.removeEventListener(RUN, on); };
  }, [userId, driver]);

  // Going online for rides ends the run on the server.
  const active = running && !online;
  useEffect(() => { if (online) setRunning(false); }, [online]);
  const native = isNative() && agreed;
  useEffect(() => {
    if (!active) return;
    let alive = true;
    let fix: { p_lat: number; p_lng: number; p_heading: number | null; at: number } | null = null;
    tell('waiting');
    const answer = (code: string | null) => {
      if (!alive) return;
      if (code === null) { tell('ok'); return; }
      if (code.includes('FAR_FROM_LINE')) tell('far');
      else if (code.includes('NO_RUN') || code.includes('NOT_YOUR_LINE')) setRunning(false);
      else tell('offline');
    };
    const send = async () => {
      if (!fix || Date.now() - sent.current < (isDataSaver() ? 20_000 : 10_000)) return;
      sent.current = Date.now();
      const { at: _at, ...body } = fix;
      try {
        if (native) {
          const { data } = await supabase.auth.getSession();
          if (!data.session) return;
          const status = await nativePost(`${import.meta.env.VITE_SUPABASE_URL}/rest/v1/rpc/bus_ping`, { apikey: SUPABASE_KEY ?? '', Authorization: `Bearer ${data.session.access_token}`, 'Content-Type': 'application/json' }, body);
          if (status < 400) { answer(null); return; }
          if (status >= 500) { answer('SERVER'); return; }
        }
        // In a browser; and in the app after a refusal, to know the reason.
        const { error } = await supabase.rpc('bus_ping', body);
        answer(error ? error.message || 'NETWORK' : null);
      } catch { answer('NETWORK'); }
    };
    const got = (lat: number, lng: number, heading: number | null) => {
      fix = { p_lat: lat, p_lng: lng, p_heading: heading != null && Number.isFinite(heading) ? heading : null, at: Date.now() };
      void send();
    };
    let stop = () => { /* no position on this device */ };
    if (native) stop = startNativeLocation(translate('Your bus is on the map'), translate('Passengers see where the bus is, not who drives. End the line to stop.'), (f) => got(f.latitude, f.longitude, f.bearing), () => tell('off'));
    else if ('geolocation' in navigator) {
      const id = navigator.geolocation.watchPosition((p) => got(p.coords.latitude, p.coords.longitude, p.coords.heading), () => tell('off'), { enableHighAccuracy: true, maximumAge: 5_000, timeout: 20_000 });
      stop = () => navigator.geolocation.clearWatch(id);
    } else tell('off');
    // A bus waiting at a stop does not move, and must stay on the map.
    const beat = window.setInterval(() => { if (fix && Date.now() - fix.at < 180_000) void send(); }, 40_000);
    return () => { alive = false; stop(); window.clearInterval(beat); };
  }, [active, native]);
  return active;
}
