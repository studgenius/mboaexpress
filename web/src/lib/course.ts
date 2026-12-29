// "Taxi en course": the same sum as the server (course_minutes, course_sum), second by second.
export interface CourseStop { id: string; label: string; lat: number | null; lng: number | null; done: boolean; /** The car is there. */ there?: boolean }
export interface Course {
  status: string; now: string; started_at: string | null; hours: number; base_fare: number; hour_rate: number; /** The total goes up by this: 25 francs. */ step: number; minutes: number; until: string | null; total: number;
  going_on: boolean; last: boolean; driver_stops: boolean; paid: boolean; closed_at: string | null; wallet_short: boolean; next_at?: string | null; stops: CourseStop[];
}
const MIN = 60_000;
export function courseLive(c: Course, now: number): { minutes: number; total: number; until: number; over: number } {
  if (!c.started_at) return { minutes: 0, total: c.total, until: 0, over: 0 };
  const start = Date.parse(c.started_at), at = c.closed_at ? Math.min(now, Date.parse(c.closed_at)) : now, booked = c.hours * 60;
  const n = c.paid || c.last ? c.minutes : Math.min(720 - booked, Math.max(c.minutes, 0, Math.floor((at - start) / MIN - booked)));
  return { minutes: n, total: c.paid || c.last ? c.total : c.base_fare + Math.floor((n * c.hour_rate) / 60 / c.step + 1e-9) * c.step, until: start + booked * MIN, over: at - start - booked * MIN };
}
export const courseTotal = (c: Course, now: number) => courseLive(c, now).total;
/** Ended by the driver before the hour and without the passenger: the minutes used, half an hour at least. */
export function courseEarly(c: Course, now: number): number | null {
  if (!c.started_at || c.closed_at || c.paid) return null;
  const booked = c.hours * 60, used = Math.max(30, Math.ceil((now - Date.parse(c.started_at)) / MIN));
  return used < booked - 5 ? Math.floor((c.base_fare * used) / booked / c.step + 1e-9) * c.step : null;
}
const two = (n: number) => String(n).padStart(2, '0');
/** 7:05, or 1:07:05. */
export const hms = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600); return `${h ? `${h}:${two(Math.floor(s / 60) % 60)}` : Math.floor(s / 60)}:${two(s % 60)}`; };
