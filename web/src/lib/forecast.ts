// What is worth saying about the next hours, and when: before the morning and the evening
// trips, or as soon as rain is near. Everything else stays off the screen.
export interface Hour { t: string; c: number; mm: number; storm: boolean; sky: 'clear' | 'cloud' | 'rain' }
export interface Forecast { city: string; timezone: string; hours: Hour[]; at: string | null; roads: Record<string, number> }
export type Moment = 'morning' | 'evening' | 'soon';
export interface Outlook {
  moment: Moment; key: string; /** From our own trips, or the usual hours. */ measured: boolean;
  weather: { temp: number; kind: 'clear' | 'cloud' | 'rain' | 'storm'; /** "17:00", when it starts later. */ at: string | null; now: boolean } | null;
  roads: { level: 'light' | 'busy'; from: string; to: string; now: boolean } | null;
}
const local = (at: number, tz: string) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at).map((x) => [x.type, x.value]));
  return { h: Number(p.hour), m: Number(p.minute), day: `${p.month}-${p.day}`, weekend: p.weekday === 'Sat' || p.weekday === 'Sun' };
};
/** Usual rush hours of a big city, on working days. */
const usual = (h: number, weekend: boolean) => !weekend && ((h >= 7 && h < 10) || (h >= 16 && h < 20));
export function outlook(f: Pick<Forecast, 'timezone' | 'hours' | 'roads'>, now = Date.now()): Outlook | null {
  const tz = f.timezone || 'Africa/Douala', n = local(now, tz), clock = n.h + n.m / 60;
  const ahead = f.hours.map((h) => ({ ...h, at: Date.parse(h.t) })).filter((h) => h.at > now - 3600_000 && h.at <= now + 4 * 3600_000).sort((a, b) => a.at - b.at);
  const wet = ahead.find((h) => h.storm || h.mm >= .5);
  const near = wet && wet.at <= now + 2 * 3600_000 && clock >= 5 && clock < 23;
  const moment: Moment | null = clock >= 5.5 && clock < 9.5 ? 'morning' : clock >= 15.5 && clock < 19.5 ? 'evening' : near ? 'soon' : null;
  if (!moment) return null;
  const hh = (h: number) => `${String(h % 24).padStart(2, '0')}:00`;
  const factor = (h: number) => f.roads[`${n.weekend ? 'w' : 'd'}${h}`];
  const busy = (h: number) => (factor(h) !== undefined ? factor(h) >= 1.25 : usual(h, n.weekend));
  let roads: Outlook['roads'] = null;
  for (let h = n.h; h <= n.h + 3 && h < 24; h++) if (busy(h)) { let to = h + 1; while (to < 24 && busy(to)) to++; roads = { level: 'busy', from: hh(h), to: hh(to), now: h === n.h }; break; }
  if (!roads && moment !== 'soon') roads = { level: 'light', from: '', to: '', now: true };
  const first = ahead[0];
  const wetNow = Boolean(wet && wet.at <= now);
  return {
    moment, key: `${n.day}-${moment}`, measured: factor(n.h) !== undefined,
    weather: first ? { temp: Math.max(...ahead.map((h) => h.c)), kind: wet ? (wet.storm ? 'storm' : 'rain') : first.sky === 'clear' ? 'clear' : 'cloud', at: wet && !wetNow ? hh(local(wet.at, tz).h) : null, now: wetNow } : null, roads,
  };
}
