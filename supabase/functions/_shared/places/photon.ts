// Places by name, from any Photon server (OpenStreetMap data). Default: the public server
// of komoot, for testing and light use only. Before the opening: a paid or own server in
// PLACES_URL, same answers.
import type { Env, FetchLike } from '../payments/types.ts';

export const DEFAULT_PLACES = 'https://photon.komoot.io';
const AGENT = 'MboaExpress/1.0 https://mboaexpress.vercel.app contact.mboaexpress@gmail.com';
export interface Found { name: string; area: string; lat: number; lng: number }

/** Around the middle of each country, so that the right one answers first. */
const BOX: Record<string, string> = { CM: '8.3,1.6,16.3,13.1' };
const text = (v: unknown) => (typeof v === 'string' ? v.replace(/[<>\p{Cc}]/gu, '').replace(/,/g, ' ').trim().slice(0, 70) : '');

export function readPhoton(body: unknown, country: string): Found[] {
  const list = (body as { features?: { properties?: Record<string, unknown>; geometry?: { coordinates?: unknown[] } }[] })?.features;
  if (!Array.isArray(list)) return [];
  const out: Found[] = [];
  for (const f of list) {
    const p = f?.properties ?? {}, [lng, lat] = (f?.geometry?.coordinates ?? []) as number[];
    if (String(p.countrycode ?? '').toUpperCase() !== country || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const street = [text(p.housenumber), text(p.street)].filter(Boolean).join(' ');
    const name = text(p.name) || street;
    const area = text(p.city) || text(p.county) || text(p.state);
    if (!name || !area) continue;
    const label = [text(p.district), area].find((x) => x && x !== name) ?? area;
    // The same street comes back in pieces: one line is enough.
    if (out.some((o) => o.name === name && Math.hypot(o.lat - lat, o.lng - lng) < 0.02)) continue;
    out.push({ name, area: label === area || area === name ? label : `${label}, ${area}`, lat: Math.round(lat * 1e5) / 1e5, lng: Math.round(lng * 1e5) / 1e5 });
    if (out.length === 7) break;
  }
  return out;
}
export async function askPlaces(env: Env, q: string, country: string, doFetch: FetchLike = fetch): Promise<Found[] | null> {
  const base = (env('PLACES_URL') || DEFAULT_PLACES).replace(/\/$/, '');
  const url = `${base}/api/?q=${encodeURIComponent(q)}&limit=12&lang=fr${BOX[country] ? `&bbox=${BOX[country]}` : ''}`;
  const res = await doFetch(url, { headers: { 'User-Agent': AGENT, Accept: 'application/json' }, signal: AbortSignal.timeout(5000) });
  return res.ok ? readPhoton(await res.json(), country) : null;
}

/** Police stations around a point (about 10 km precise: the map service never gets where the person is). */
export const POLICE = /^police (-?\d{1,2}\.\d) (-?\d{1,3}\.\d)$/;
export async function askPolice(env: Env, q: string, country: string, doFetch: FetchLike = fetch): Promise<Found[] | null> {
  const m = POLICE.exec(q); if (!m) return null;
  const base = (env('PLACES_URL') || DEFAULT_PLACES).replace(/\/$/, '');
  const res = await doFetch(`${base}/api/?q=police&lat=${m[1]}&lon=${m[2]}&osm_tag=amenity:police&limit=20&lang=fr`, { headers: { 'User-Agent': AGENT, Accept: 'application/json' }, signal: AbortSignal.timeout(5000) });
  return res.ok ? readPhoton(await res.json(), country) : null;
}
