// The road between two points, from any OSRM server. Default: the FOSSGIS server for
// OpenStreetMap (one question a second, name of the app, credit on the map; fine while
// testing). Before the opening: a paid or own server in ROUTING_URL, same answers.
import type { Env, FetchLike } from '../payments/types.ts';

export const DEFAULT_ROUTING = 'https://routing.openstreetmap.de/routed-car';
const AGENT = 'MboaExpress/1.0 https://mboaexpress.vercel.app contact.mboaexpress@gmail.com';
export type Point = [number, number];
export interface Road { points: Point[]; km: number; minutes: number }

export function readOsrm(body: unknown): Road | null {
  const r = (body as { code?: string; routes?: { distance?: number; duration?: number; geometry?: { coordinates?: unknown[] } }[] })?.routes?.[0];
  const c = r?.geometry?.coordinates;
  if (!r || !Array.isArray(c) || !Number.isFinite(r.distance)) return null;
  let points = c.filter((p): p is Point => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])).map(([lng, lat]): Point => [Math.round(lat * 1e5) / 1e5, Math.round(lng * 1e5) / 1e5]);
  if (points.length > 1500) { const step = Math.ceil(points.length / 1500), last = points[points.length - 1]; points = points.filter((_, i) => i % step === 0); points.push(last); }
  return points.length < 2 ? null : { points, km: Math.round(r.distance! / 10) / 100, minutes: Math.round((r.duration ?? 0) / 6) / 10 };
}
export async function askRoad(env: Env, from: Point, to: Point, doFetch: FetchLike = fetch): Promise<Road | null> {
  const base = (env('ROUTING_URL') || DEFAULT_ROUTING).replace(/\/$/, '');
  const far = Math.hypot(from[0] - to[0], from[1] - to[1]) > .3;
  const res = await doFetch(`${base}/route/v1/driving/${from[1]},${from[0]};${to[1]},${to[0]}?overview=${far ? 'simplified' : 'full'}&geometries=geojson&steps=false`,
    { headers: { 'User-Agent': AGENT, Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  return res.ok ? readOsrm(await res.json()) : null;
}
