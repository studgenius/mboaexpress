// People abroad book for relatives in Cameroon: times are always the local time
// of the trip, never the clock of the phone that books.

const phoneZone = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; } })();
/** From the phone's clock settings only: no location is read or sent. */
export const isAbroad = (): boolean => phoneZone !== '' && !phoneZone.startsWith('Africa/') && phoneZone !== 'UTC';

// Clocks of the Caribbean and of its coasts: at home there, not abroad.
const CARIBBEAN = new Set(['Anguilla', 'Antigua', 'Aruba', 'Barbados', 'Belize', 'Blanc-Sablon', 'Cayenne', 'Cayman', 'Curacao', 'Dominica', 'Grand_Turk', 'Grenada', 'Guadeloupe', 'Guyana', 'Havana', 'Jamaica', 'Kralendijk', 'Lower_Princes', 'Marigot', 'Martinique', 'Montserrat', 'Nassau', 'Paramaribo', 'Port-au-Prince', 'Port_of_Spain', 'Puerto_Rico', 'Santo_Domingo', 'St_Barthelemy', 'St_Kitts', 'St_Lucia', 'St_Thomas', 'St_Vincent', 'Tortola']);
/** Far from home: neither in Africa nor in the Caribbean. */
export const inDiaspora = (zone = phoneZone): boolean => zone !== '' && zone !== 'UTC' && !/^(Africa|Etc)\//.test(zone) && !['Indian/Antananarivo', 'Indian/Comoro', 'Indian/Mauritius', 'Indian/Mahe', 'Atlantic/Cape_Verde', 'Atlantic/St_Helena'].includes(zone) && !CARIBBEAN.has(zone.replace('America/', ''));

export const TRIP_ZONE = 'Africa/Douala';

/** Minutes a time zone is ahead of UTC at a given moment. */
function offset(at: Date, zone: string): number {
  const p: Record<string, number> = {};
  for (const x of new Intl.DateTimeFormat('en-GB', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(at)) p[x.type] = Number(x.value);
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(at.getTime() / 60000) * 60000) / 60000);
}

/** "2026-12-24T08:00" on a clock in Douala → the exact moment. */
export function tripTime(local: string, zone = TRIP_ZONE): Date | null {
  const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/.exec(local);
  if (!m) return null;
  const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  return new Date(wall - offset(new Date(wall), zone) * 60000);
}
export const tripIso = (local: string): string | null => tripTime(local)?.toISOString() ?? null;

/** The moment as a datetime-local value on a clock in Douala. */
export function toTripInput(at: Date, zone = TRIP_ZONE): string {
  return new Date(at.getTime() + offset(at, zone) * 60000).toISOString().slice(0, 16);
}
export const showTripTime = (at: Date | string, o: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }): string =>
  new Date(at).toLocaleString([], { ...o, timeZone: TRIP_ZONE });

export { abroadAmount as euros } from './money';

/** Links that keep their meaning through sign-up: the ride someone asks me to pay. */
const KEY = 'mbx:payfor';
// Kept two days: the confirmation email may open another tab.
export const keepPayLink = (t: string) => { try { localStorage.setItem(KEY, JSON.stringify([t, Date.now()])); } catch { /* storage unavailable */ } };
export const pendingPayLink = (): string | null => { try { const [t, at] = JSON.parse(localStorage.getItem(KEY) ?? '[]') as [string?, number?]; return t && at && Date.now() - at < 48 * 3600_000 ? t : null; } catch { return null; } };
export const dropPayLink = () => { try { localStorage.removeItem(KEY); } catch { /* storage unavailable */ } };
