// Night colours. "At night" follows the sun where the phone is: after sunset in Paris, Douala
// or Bridgetown, back at sunrise. Worked out on the phone; the place is never sent for this.
import { useEffect, useState } from 'react';

export type ThemeChoice = 'auto' | 'light' | 'dark';
const CHOICE = 'mbx:theme', PLACE = 'mbx:sky', LAST = 'mbx:night', CHANGED = 'mbx:theme-changed';
const get = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } };
export const themeChoice = (): ThemeChoice => { const c = get(CHOICE); return c === 'light' || c === 'dark' ? c : 'auto'; };

/** Height of the sun above the horizon, in degrees (good to about half a degree). */
export function sunHeight(at: Date, lat: number, lng: number): number {
  const rad = Math.PI / 180, d = at.getTime() / 86_400_000 + 2440587.5 - 2451545;
  const g = (357.529 + 0.98560028 * d) * rad, q = 280.459 + 0.98564736 * d;
  const l = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * rad, e = 23.439 * rad;
  const ra = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l)), dec = Math.asin(Math.sin(e) * Math.sin(l));
  const hour = ((280.46061837 + 360.98564736629 * d + lng) * rad) - ra;
  return Math.asin(Math.sin(lat * rad) * Math.sin(dec) + Math.cos(lat * rad) * Math.cos(dec) * Math.cos(hour)) / rad;
}
export const isNight = (at: Date, lat: number, lng: number): boolean => sunHeight(at, lat, lng) < -0.8;

// Without the position: a town of the time zone of the phone, near enough for the sun.
const ZONES: Record<string, [number, number]> = {
  'Africa/Douala': [4.05, 9.7], 'Africa/Libreville': [0.4, 9.45], 'Africa/Brazzaville': [-4.27, 15.27], 'Africa/Malabo': [3.75, 8.78], 'Africa/Bangui': [4.37, 18.56], 'Africa/Ndjamena': [12.1, 15.04], 'Africa/Lagos': [6.5, 3.4], 'Africa/Kinshasa': [-4.32, 15.31],
  'Africa/Abidjan': [5.35, -4], 'Africa/Dakar': [14.7, -17.45], 'Africa/Ouagadougou': [12.37, -1.53], 'Africa/Accra': [5.6, -0.2], 'Africa/Lome': [6.13, 1.22], 'Africa/Porto-Novo': [6.4, 2.6], 'Africa/Bamako': [12.65, -8], 'Africa/Casablanca': [33.6, -7.6], 'Africa/Nairobi': [-1.29, 36.8], 'Africa/Johannesburg': [-26.2, 28],
  'America/Barbados': [13.1, -59.6], 'America/Grenada': [12.05, -61.75], 'America/Port_of_Spain': [10.65, -61.5], 'America/Martinique': [14.6, -61], 'America/Guadeloupe': [16.2, -61.5], 'America/Jamaica': [18, -76.8], 'America/Port-au-Prince': [18.5, -72.3], 'America/Santo_Domingo': [18.5, -69.9], 'America/Cayenne': [4.9, -52.3],
  'America/New_York': [40.7, -74], 'America/Toronto': [43.7, -79.4], 'America/Montreal': [45.5, -73.6], 'America/Chicago': [41.9, -87.6], 'America/Denver': [39.7, -105], 'America/Los_Angeles': [34, -118.2], 'America/Sao_Paulo': [-23.5, -46.6],
  'Europe/Paris': [48.85, 2.35], 'Europe/Brussels': [50.85, 4.35], 'Europe/London': [51.5, -0.1], 'Europe/Berlin': [52.5, 13.4], 'Europe/Madrid': [40.4, -3.7], 'Europe/Lisbon': [38.7, -9.1], 'Europe/Rome': [41.9, 12.5], 'Europe/Zurich': [47.4, 8.5], 'Europe/Amsterdam': [52.4, 4.9], 'Europe/Luxembourg': [49.6, 6.1],
};
/** Any other zone: its longitude from the clock (without summer time), a middle latitude. */
export function skyOf(zone: string, at = new Date()): [number, number] {
  if (ZONES[zone]) return ZONES[zone];
  const winter = Math.max(new Date(at.getFullYear(), 0, 1).getTimezoneOffset(), new Date(at.getFullYear(), 6, 1).getTimezoneOffset());
  return [zone.startsWith('Europe') ? 48 : zone.startsWith('America') ? 25 : 8, -winter / 4];
}
const zoneNow = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return ''; } };
/** The place kept on the phone, rounded to about 50 km; another time zone means a journey: start again. */
function place(): [number, number] {
  try { const p = JSON.parse(get(PLACE) ?? 'null') as { z: string; p: [number, number] } | null; if (p && p.z === zoneNow() && p.p.every(Number.isFinite)) return p.p; } catch { /* unreadable */ }
  return skyOf(zoneNow());
}
/** Only when the person already allowed the position: this never asks for it. */
async function lookWhere() {
  try {
    if (!navigator.permissions || (await navigator.permissions.query({ name: 'geolocation' })).state !== 'granted') return;
    navigator.geolocation.getCurrentPosition((p) => { set(PLACE, JSON.stringify({ z: zoneNow(), p: [Math.round(p.coords.latitude * 2) / 2, Math.round(p.coords.longitude * 2) / 2] })); apply(); }, () => undefined, { maximumAge: 6 * 3600_000, timeout: 10_000, enableHighAccuracy: false });
  } catch { /* the time zone is enough */ }
}

export const nightNow = (): boolean => { const c = themeChoice(); return c === 'auto' ? isNight(new Date(), ...place()) : c === 'dark'; };
let printing = false;
function apply() {
  const on = nightNow() && !printing, html = document.documentElement;
  if (!printing) set(LAST, on ? '1' : '0');
  if (html.classList.contains('dark') === on) return;
  html.classList.toggle('dark', on);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', on ? '#0D1422' : '#FFFFFF');
  window.dispatchEvent(new Event(CHANGED));
}
export function startTheme() {
  apply(); void lookWhere();
  window.setInterval(apply, 60_000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { apply(); void lookWhere(); } });
  window.addEventListener('storage', (e) => { if (e.key === CHOICE) apply(); });
  // Paper is white.
  window.addEventListener('beforeprint', () => { printing = true; apply(); });
  window.addEventListener('afterprint', () => { printing = false; apply(); });
}
export function useTheme() {
  const [choice, setChoice] = useState<ThemeChoice>(themeChoice), [dark, setDark] = useState(nightNow);
  useEffect(() => { const look = () => { setChoice(themeChoice()); setDark(document.documentElement.classList.contains('dark')); }; look(); window.addEventListener(CHANGED, look); return () => window.removeEventListener(CHANGED, look); }, []);
  return { choice, dark, pick: (c: ThemeChoice) => { set(CHOICE, c); setChoice(c); apply(); } };
}
