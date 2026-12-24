// Clock times of intercity buses, as plain local text ("2026-12-24T18:00"):
// a departure belongs to the city it leaves from, whatever the phone's zone.
// No app imports: also used by the tests.
const at = (local: string) => Date.UTC(+local.slice(0, 4), +local.slice(5, 7) - 1, +local.slice(8, 10), +local.slice(11, 13), +local.slice(14, 16));
export const addMinutes = (local: string, min: number) => new Date(at(local) + min * 60_000).toISOString().slice(0, 16);
export const addDays = (day: string, n: number) => addMinutes(`${day}T00:00`, n * 1440).slice(0, 10);

export const BOARDING = 30; // companies ask passengers to be there 30 min before
export const CITY_RIDE = 60; // a cautious ride across town in traffic

/** When to be picked up at home for a departure; null when it is too late to plan it (ride now). */
export function pickupFor(departure: string, now: string): string | null {
  const t = addMinutes(departure, -(BOARDING + CITY_RIDE));
  return at(t) - at(now) >= 30 * 60_000 ? t : null;
}
/** Can someone still reach the station and board? */
export const stillPossible = (departure: string, now: string) => at(departure) - at(now) >= BOARDING * 60_000;

export interface Trip<S> { service: S; time: string | null }
/** One row per departure of the day that can still be caught, then the services without known times. */
export function dayTrips<S extends { departures: string[] }>(services: S[], day: string, now: string): Trip<S>[] {
  const timed = services.flatMap((service) => service.departures.map((d) => ({ service, time: `${day}T${d}` as string | null })))
    .filter((t) => stillPossible(t.time!, now)).sort((a, b) => (a.time! < b.time! ? -1 : a.time! > b.time! ? 1 : 0));
  return [...timed, ...services.filter((s) => s.departures.length === 0).map((service) => ({ service, time: null }))];
}
/** "6h30, 14:00 18.45" → ["06:30", "14:00", "18:45"]; null when something is not a time. */
export function parseTimes(text: string): string[] | null {
  const out: string[] = [];
  for (const w of text.split(/[\s,;]+/).filter(Boolean)) {
    const m = /^(\d{1,2})(?:[:h.](\d{2})?)?$/i.exec(w);
    if (!m || +m[1] > 23 || +(m[2] ?? 0) > 59) return null;
    out.push(`${m[1].padStart(2, '0')}:${m[2] ?? '00'}`);
  }
  return [...new Set(out)].sort();
}
