// When to leave for each meeting of a day. No screen, no network: tested on its own.
import { toTripInput, tripTime } from './abroad';

export interface Meeting { id: string; /** Clock time in the city of the trip: "2026-12-29T10:00". */ at: string; place: string; what: string }
export interface Step extends Meeting { from: string | null; /** When to leave, same clock. */ leave: string; minutes: number; /** Worked out from the two places, not a usual time. */ known: boolean }

/** Busy roads: from 7 to 9 and from 16 to 20. */
export const busyHour = (local: string): boolean => { const h = Number(local.slice(11, 13)); return (h >= 7 && h < 10) || (h >= 16 && h < 20); };
/** Road, traffic, and ten minutes to find the door. Without a known place: 45 minutes. */
export const minutesBefore = (road: number | null, at: string): number => (road === null ? 45 : Math.ceil((road * (busyHour(at) ? 1.5 : 1.15) + 10) / 5) * 5);
/** The meetings of a day in order; each one starts where the one before took place. */
export function dayPlan(list: Meeting[], start: string | null, road: (from: string, to: string) => number | null): Step[] {
  let before: Meeting | null = null;
  return [...list].sort((a, b) => a.at.localeCompare(b.at)).map((m) => {
    const from: string | null = before && before.at.slice(0, 10) === m.at.slice(0, 10) ? before.place : start;
    before = m;
    const r = from ? road(from, m.place) : null, minutes = minutesBefore(r, m.at), t = tripTime(m.at);
    return { ...m, from, minutes, known: r !== null, leave: t ? toTripInput(new Date(t.getTime() - minutes * 60_000)) : m.at };
  });
}
