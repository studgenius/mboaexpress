// "Taxi en course": the same sum as the server (course_minutes, course_sum), second by second.
export interface CourseStop { id: string; label: string; lat: number | null; lng: number | null; done: boolean }
export interface Course {
  status: string; now: string; started_at: string | null; hours: number; base_fare: number; hour_rate: number; /** The total goes up by this: 25 francs. */ step: number; minutes: number; until: string | null; total: number;
  going_on: boolean; last: boolean; driver_stops: boolean; paid: boolean; closed_at: string | null; wallet_short: boolean; stops: CourseStop[];
}
const MIN = 60_000;
export function courseLive(c: Course, now: number): { minutes: number; total: number; until: number; over: number } {
  if (!c.started_at) return { minutes: 0, total: c.total, until: 0, over: 0 };
  const start = Date.parse(c.started_at), at = c.closed_at ? Math.min(now, Date.parse(c.closed_at)) : now, booked = c.hours * 60;
  const n = c.paid || c.last ? c.minutes : Math.min(720 - booked, Math.max(c.minutes, 0, Math.floor((at - start) / MIN - booked)));
  return { minutes: n, total: c.paid || c.last ? c.total : c.base_fare + Math.floor((n * c.hour_rate) / 60 / c.step + 1e-9) * c.step, until: start + booked * MIN, over: at - start - booked * MIN };
}
export const courseTotal = (c: Course, now: number) => courseLive(c, now).total;
const two = (n: number) => String(n).padStart(2, '0');
/** 7:05, or 1:07:05. */
export const hms = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600); return `${h ? `${h}:${two(Math.floor(s / 60) % 60)}` : Math.floor(s / 60)}:${two(s % 60)}`; };
