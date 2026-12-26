// The weather of a city from MET Norway (free, also for commercial use, CC BY 4.0).
// Their rules: say who we are, ask from a server that keeps the answer (3 hours at least
// outside the Nordic countries), 4 decimals at most. Only the city's own point is sent.
import type { FetchLike } from '../payments/types.ts';

export interface Hour { t: string; c: number; mm: number; storm: boolean; sky: 'clear' | 'cloud' | 'rain' }
export const MET = 'https://api.met.no/weatherapi/locationforecast/2.0/compact';
const AGENT = 'MboaExpress/1.0 https://mboaexpress.vercel.app contact.mboaexpress@gmail.com';

/** The next 24 hours, one line per hour. */
export function readMet(body: unknown, now = Date.now()): Hour[] {
  const series = (body as { properties?: { timeseries?: unknown[] } })?.properties?.timeseries;
  if (!Array.isArray(series)) return [];
  const out: Hour[] = [];
  for (const x of series as { time?: string; data?: { instant?: { details?: { air_temperature?: number } }; next_1_hours?: { summary?: { symbol_code?: string }; details?: { precipitation_amount?: number } } } }[]) {
    const at = Date.parse(x?.time ?? ''), next = x?.data?.next_1_hours, c = x?.data?.instant?.details?.air_temperature;
    if (!Number.isFinite(at) || at < now - 3600_000 || at > now + 24 * 3600_000 || !next || typeof c !== 'number') continue;
    const symbol = String(next.summary?.symbol_code ?? ''), mm = Math.max(0, Number(next.details?.precipitation_amount ?? 0) || 0);
    out.push({ t: new Date(at).toISOString(), c: Math.round(c), mm: Math.round(mm * 10) / 10, storm: symbol.includes('thunder'), sky: mm >= .2 || /rain|sleet|snow/.test(symbol) ? 'rain' : /^(clearsky|fair)/.test(symbol) ? 'clear' : 'cloud' });
  }
  return out;
}
export async function askMet(lat: number, lng: number, doFetch: FetchLike = fetch): Promise<{ hours: Hour[]; expires: string } | null> {
  const res = await doFetch(`${MET}?lat=${lat.toFixed(3)}&lon=${lng.toFixed(3)}`, { headers: { 'User-Agent': AGENT, Accept: 'application/json' } });
  if (!res.ok) return null;
  const hours = readMet(await res.json());
  const until = Date.parse(res.headers.get('expires') ?? '');
  return hours.length ? { hours, expires: new Date(Number.isFinite(until) ? Math.min(until, Date.now() + 12 * 3600_000) : Date.now()).toISOString() } : null;
}
