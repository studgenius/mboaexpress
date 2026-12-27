// "Taxi en course": the same sum as the server (course_blocks, course_bill), second by second.
export interface CourseStop { id: string; label: string; lat: number | null; lng: number | null; done: boolean }
export interface Course {
  status: string; now: string; started_at: string | null; hours: number; base_fare: number; half: number; blocks: number; until: string | null; grace: number; total: number;
  going_on: boolean; last: boolean; driver_stops: boolean; paid: boolean; closed_at: string | null; wallet_short: boolean; stops: CourseStop[];
}
const MIN = 60_000;
export function courseLive(c: Course, now: number): { blocks: number; total: number; until: number; nextAt: number; over: number } {
  if (!c.started_at) return { blocks: 0, total: c.total, until: 0, nextAt: 0, over: 0 };
  const start = Date.parse(c.started_at), at = c.closed_at ? Math.min(now, Date.parse(c.closed_at)) : now;
  const most = Math.floor((720 - c.hours * 60) / 30);
  const n = c.paid || c.last ? c.blocks : Math.min(most, Math.max(c.blocks, Math.ceil(((at - start) / MIN - c.hours * 60 - c.grace) / 30)));
  const until = start + (c.hours * 60 + n * 30) * MIN;
  return { blocks: n, total: c.paid || c.last ? c.total : c.base_fare + n * c.half, until, nextAt: until + c.grace * MIN, over: at - start - c.hours * 60 * MIN };
}
export const courseTotal = (c: Course, now: number) => courseLive(c, now).total;
