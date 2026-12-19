// Device registration for the Security Center, designed to protect privacy:
// - a random install ID made on this device (never a hardware ID, IMEI or
//   advertising ID); the server only keeps its hash;
// - coarse details only: platform, browser, phone/tablet/computer, installed app;
// - location rounded to 0.1° (about 11 km), and only if the user has already
//   allowed location for MboaExpress: this never asks for permission.
import { supabase } from '@/lib/supabase';

const KEY = 'mboa_install_id'; // not "mbx:": it survives sign-out (it identifies the device, not the person)

export function installId(): string {
  try {
    let id = localStorage.getItem(KEY);
    if (!id || id.length < 16) {
      id = (crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`);
      localStorage.setItem(KEY, id);
    }
    return id;
  } catch {
    return `session-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  }
}

export interface DeviceInfo { platform: string; browser: string; form_factor: string; installed: boolean; app_version: string; label: string }

export function deviceInfo(): DeviceInfo {
  const ua = navigator.userAgent;
  const touchMac = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
  const platform = /Android/i.test(ua) ? 'android' : /iPhone|iPad|iPod/.test(ua) || touchMac ? 'ios' : /Windows/.test(ua) ? 'windows' : /Mac OS X/.test(ua) ? 'macos' : /Linux/.test(ua) ? 'linux' : 'other';
  const m = ua.match(/(Edg|OPR|SamsungBrowser|Firefox|Chrome|CriOS|FxiOS|Version)\/(\d+)/);
  const names: Record<string, string> = { Edg: 'Edge', OPR: 'Opera', SamsungBrowser: 'Samsung Internet', Firefox: 'Firefox', FxiOS: 'Firefox', Chrome: 'Chrome', CriOS: 'Chrome', Version: 'Safari' };
  const browser = m ? `${names[m[1]] ?? m[1]} ${m[2]}` : 'Browser';
  const form_factor = /iPad|Tablet/i.test(ua) || touchMac || (platform === 'android' && !/Mobile/i.test(ua)) ? 'tablet'
    : /Mobi|iPhone|Android/i.test(ua) ? 'phone' : 'computer';
  const installed = window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  const OS: Record<string, string> = { android: 'Android', ios: 'iPhone/iPad', windows: 'Windows', macos: 'Mac', linux: 'Linux', other: 'Device' };
  const os = OS[platform] ?? 'Device';
  const label = `${os} ${form_factor === 'computer' ? 'computer' : form_factor === 'tablet' ? 'tablet' : 'phone'} · ${installed ? 'MboaExpress app' : browser}`;
  return { platform, browser, form_factor, installed, app_version: String(import.meta.env.VITE_APP_VERSION ?? 'web'), label };
}

/** Rounded position, only when location is already allowed. */
async function coarsePosition(): Promise<{ lat: number; lng: number } | null> {
  try {
    const perm = await navigator.permissions?.query({ name: 'geolocation' as PermissionName });
    if (!perm || perm.state !== 'granted') return null;
    return await new Promise((resolve) => navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: Math.round(p.coords.latitude * 10) / 10, lng: Math.round(p.coords.longitude * 10) / 10 }),
      () => resolve(null), { enableHighAccuracy: false, maximumAge: 600_000, timeout: 8000 }));
  } catch { return null; }
}

/** Tells the server which device this session runs on. 'blocked' means sign out. */
export async function registerDevice(): Promise<'active' | 'blocked' | null> {
  const pos = await coarsePosition();
  const { data, error } = await supabase.rpc('register_device', { p_device: installId(), p_info: { ...deviceInfo(), ...(pos ?? {}) } });
  if (error) return null;
  return (data as { status: 'active' | 'blocked' }).status;
}

// Approximate area for display: nearest known city to a rounded position.
const CITIES: [string, number, number][] = [
  ['Douala', 4.05, 9.7], ['Yaoundé', 3.87, 11.52], ['Bafoussam', 5.48, 10.42], ['Bamenda', 5.96, 10.15], ['Garoua', 9.3, 13.4], ['Maroua', 10.59, 14.32],
  ['Kribi', 2.94, 9.91], ['Limbe', 4.02, 9.2], ['Buea', 4.16, 9.24], ['Ngaoundéré', 7.32, 13.58], ['Bertoua', 4.58, 13.68], ['Ebolowa', 2.9, 11.15],
  ['Libreville', 0.39, 9.45], ['Port-Gentil', -0.72, 8.78], ['Brazzaville', -4.27, 15.28], ['Pointe-Noire', -4.78, 11.86], ['Abidjan', 5.36, -4.01],
  ['Dakar', 14.72, -17.47], ['Malabo', 3.75, 8.78], ['N’Djamena', 12.13, 15.05], ['Lagos', 6.52, 3.38], ['Paris', 48.86, 2.35], ['Brussels', 50.85, 4.35],
  ['London', 51.51, -0.13], ['Berlin', 52.52, 13.4], ['Montréal', 45.5, -73.57], ['Washington', 38.9, -77.04],
];
export function approxArea(lat: number | null, lng: number | null): string | null {
  if (lat == null || lng == null) return null;
  let best: [string, number] | null = null;
  for (const [name, la, lo] of CITIES) {
    const d = Math.hypot(la - lat, (lo - lng) * Math.cos((lat * Math.PI) / 180)) * 111;
    if (!best || d < best[1]) best = [name, d];
  }
  return best && best[1] < 60 ? `near ${best[0]}` : `${lat.toFixed(1)}, ${lng.toFixed(1)} (±10 km)`;
}
