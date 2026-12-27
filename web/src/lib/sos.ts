// SOS: one for the whole app. It shows during a trip and goes away when it is over; an alert
// already sent stays on screen.
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { supabase } from '@/lib/supabase';
import { pollMs } from '@/lib/connectivity';
import { RIDE_CHANGED, isAhead, useLiveTrip } from '@/lib/planned';

export const SOS_CHANGED = 'mbx:sos';
export interface SosAlertNow { id: string; at: string; seen: boolean; texted: number; police: number; /** The trip during which it was sent has ended. */ trip_over?: boolean }
interface State { open: boolean; alert: SosAlertNow | null }
let state: State = { open: false, alert: null };
const heard = new Set<() => void>();
const put = (s: Partial<State>) => { state = { ...state, ...s }; heard.forEach((f) => f()); };
export const useSos = () => useSyncExternalStore((f) => { heard.add(f); return () => { heard.delete(f); }; }, () => state);
export const openSos = () => put({ open: true });
export const closeSos = () => put({ open: false });
export const setSosAlert = (alert: SosAlertNow | null) => { put({ alert }); window.dispatchEvent(new Event(SOS_CHANGED)); };

const KEY = 'mbx:riding';
type Row = { id: string; status: string; service_type: string | null; scheduled_time: string | null; rider_name: string | null };
/** Is this person on a trip now? Kept on the phone, so that a network cut does not hide the button. */
export function useOnTrip(userId: string | undefined, role: string | undefined): boolean {
  const [on, setOn] = useState(() => { try { const [who, at] = (localStorage.getItem(KEY) ?? '').split('|'); return Boolean(who) && who === userId && Date.now() - Number(at) < 6 * 3600_000; } catch { return false; } });
  const page = useLiveTrip();
  const ask = useCallback(async () => {
    if (!userId || (role !== 'customer' && role !== 'driver')) return;
    const { data, error } = await supabase.from('ride_requests').select('id, status, service_type, scheduled_time, rider_name')
      .eq(role === 'driver' ? 'driver_id' : 'user_id', userId).in('status', ['accepted', 'arrived', 'in_progress']).limit(20);
    if (error) return;
    // Not for a parcel sent, nor for a ride booked for someone else: this phone is not in the car.
    const yes = ((data as Row[]) ?? []).some((r) => (role === 'driver' || (r.service_type !== 'delivery' && !r.rider_name)) && !(r.status === 'accepted' && isAhead(r.scheduled_time)));
    setOn(yes);
    try { if (yes) localStorage.setItem(KEY, `${userId}|${Date.now()}`); else localStorage.removeItem(KEY); } catch { /* storage unavailable */ }
  }, [userId, role]);
  useEffect(() => {
    void ask();
    const again = () => { if (document.visibilityState === 'visible') void ask(); };
    const t = window.setInterval(again, pollMs(15_000));
    window.addEventListener('focus', again); window.addEventListener(RIDE_CHANGED, again);
    return () => { window.clearInterval(t); window.removeEventListener('focus', again); window.removeEventListener(RIDE_CHANGED, again); };
  }, [ask, page]);
  return on;
}

/** While an alert is open, the team follows the phone. */
export function useSosFollow(userId: string | undefined) {
  const id = useSos().alert?.id;
  useEffect(() => {
    if (!userId) return;
    const ask = () => void supabase.rpc('my_sos').then(({ data, error }) => { if (!error && JSON.stringify(data ?? null) !== JSON.stringify(state.alert)) setSosAlert((data as SosAlertNow | null) ?? null); });
    ask();
    if (!id) return;
    const t = window.setInterval(ask, 8000);
    window.addEventListener(RIDE_CHANGED, ask);
    return () => { window.clearInterval(t); window.removeEventListener(RIDE_CHANGED, ask); };
  }, [userId, id]);
  useEffect(() => {
    if (!id || !('geolocation' in navigator)) return;
    let last = 0;
    const w = navigator.geolocation.watchPosition((p) => {
      if (Date.now() - last < 12_000) return; last = Date.now();
      void supabase.rpc('sos_move', { p_alert: id, p_lat: p.coords.latitude, p_lng: p.coords.longitude }).then(() => null);
    }, () => null, { enableHighAccuracy: true, maximumAge: 10_000 });
    return () => navigator.geolocation.clearWatch(w);
  }, [id]);
}

const HELP = 'mbx:sos-help';
/** After the trip the person said that they still need help: the button stays for this alert. */
export const stillNeedsHelp = (id: string) => { try { return localStorage.getItem(HELP) === id; } catch { return false; } };
export function needHelpStill(id: string) { try { localStorage.setItem(HELP, id); } catch { /* storage unavailable */ } put({ alert: state.alert ? { ...state.alert } : null, open: true }); }
export interface Station { name: string; phone: string | null; lat: number; lng: number; km: number }
/** Police stations around: those the team checked, then the map's. */
export async function stationsNear(at: { lat: number; lng: number }, country: string, km: (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => number): Promise<Station[]> {
  const map = async (again: boolean): Promise<Station[]> => {
    const { data } = await supabase.functions.invoke('place-search', { body: { q: `police ${at.lat.toFixed(1)} ${at.lng.toFixed(1)}`, country } }).catch(() => ({ data: null }));
    const r = data as { places?: { name: string; lat: number; lng: number }[]; later?: boolean } | null;
    if (r?.later && again) { await new Promise((ok) => window.setTimeout(ok, 1200)); return map(false); }
    return (r?.places ?? []).map((p) => ({ name: p.name, phone: null, lat: p.lat, lng: p.lng, km: km(at, p) }));
  };
  const [own, found] = await Promise.all([supabase.rpc('police_near', { p_lat: at.lat, p_lng: at.lng }).then(({ data }) => (data as Station[] | null) ?? []), map(true)]);
  return [...own, ...found.filter((f) => f.km <= 25 && !own.some((o) => km(o, f) < 0.3))].sort((a, b) => a.km - b.km).slice(0, 3);
}
