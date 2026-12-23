// Where a bus is along its line, and when it could reach a stop. No app
// imports: also used by the tests. Always an estimate: buses here have no
// timetable and wait to fill up.
interface P { lat: number; lng: number }
const km = (a: P, b: P) => Math.hypot((b.lat - a.lat) * 111, (b.lng - a.lng) * 111 * Math.cos((a.lat * Math.PI) / 180));

/** Distance of each stop from the first one, in km as the crow flies. */
export function stopDistances(stops: P[]): number[] {
  let d = 0;
  return stops.map((s, i) => { if (i > 0) d += km(stops[i - 1], s); return d; });
}
/** How far along the line a point is (nearest place on it), in km. */
export function alongLine(stops: P[], p: P): number {
  const at = stopDistances(stops);
  let best = Infinity, along = 0;
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1], b = stops[i], cos = Math.cos((a.lat * Math.PI) / 180);
    const bx = (b.lng - a.lng) * cos, by = b.lat - a.lat, px = (p.lng - a.lng) * cos, py = p.lat - a.lat;
    const t = Math.max(0, Math.min(1, (px * bx + py * by) / (bx * bx + by * by || 1)));
    const off = km(p, { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t });
    if (off < best) { best = off; along = at[i - 1] + (at[i] - at[i - 1]) * t; }
  }
  return along;
}
const ROAD = 1.4;   // roads are longer than a straight line
const SPEED = 24;   // km/h, stops included
const AT_STOP = 0.15;
/** Minutes until the bus reaches the stop; 0 when it is there; null once it has passed. */
export function minutesToStop(stops: P[], bus: P & { direction: number }, stop: number): number | null {
  if (!stops[stop] || stops.length < 2) return null;
  const left = (stopDistances(stops)[stop] - alongLine(stops, bus)) * (bus.direction === 1 ? -1 : 1);
  if (left < -AT_STOP) return null;
  return left <= AT_STOP ? 0 : Math.max(1, Math.round((left * ROAD * 60) / SPEED));
}
/** The next bus with a seat for a stop, else the next full one. */
export function nextBus<B extends P & { direction: number; seats: string }>(stops: P[], buses: B[], stop: number, direction: number): { bus: B; minutes: number } | null {
  const coming = buses.filter((b) => b.direction === direction)
    .map((bus) => ({ bus, minutes: minutesToStop(stops, bus, stop) }))
    .filter((x): x is { bus: B; minutes: number } => x.minutes !== null)
    .sort((a, b) => Number(a.bus.seats === 'full') - Number(b.bus.seats === 'full') || a.minutes - b.minutes);
  return coming[0] ?? null;
}
export function nearestStop(stops: P[], p: P): { index: number; km: number } | null {
  return stops.reduce<{ index: number; km: number } | null>((best, s, index) => { const d = km(s, p); return !best || d < best.km ? { index, km: d } : best; }, null);
}
