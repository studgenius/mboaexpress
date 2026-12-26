// What is drawn on the maps, apart from the map itself: vehicles seen from above, facing
// north, and the radar around the pickup.
import type { MapVehicle } from '@/lib/live-map';

const CAR = (body: string, edge: string, roof: string) => `
<svg viewBox="0 0 24 40" width="21" height="35" aria-hidden="true">
  <rect x="2" y="1" width="20" height="38" rx="7" fill="${body}" stroke="${edge}" stroke-width="1.5"/>
  <path d="M5 11 Q12 7 19 11 L18 16 H6 Z" fill="#CFE8F5"/><path d="M6 29 H18 L19 33 Q12 36 5 33 Z" fill="#CFE8F5" opacity=".85"/>
  <rect x="6" y="17" width="12" height="11" rx="2.4" fill="${roof}"/>
  <rect x="3.4" y="3" width="3" height="2" rx="1" fill="#FFFBEB"/><rect x="17.6" y="3" width="3" height="2" rx="1" fill="#FFFBEB"/>
</svg>`;
const MOTO = (body: string) => `
<svg viewBox="0 0 16 36" width="15" height="34" aria-hidden="true">
  <rect x="6" y="0.5" width="4" height="7" rx="2" fill="#1E293B"/><rect x="6" y="28.5" width="4" height="7" rx="2" fill="#1E293B"/>
  <rect x="1" y="8" width="14" height="2.4" rx="1.2" fill="#334155"/>
  <path d="M4 10 Q8 6 12 10 L11.5 27 Q8 30 4.5 27 Z" fill="${body}" stroke="#ffffff" stroke-width="1.4"/>
  <circle cx="8" cy="15.5" r="3.6" fill="#FACC15" stroke="#ffffff" stroke-width="1"/>
</svg>`;
const BUS = (body: string) => `
<svg viewBox="0 0 24 44" width="22" height="40" aria-hidden="true">
  <rect x="2" y="1" width="20" height="42" rx="4.5" fill="${body}" stroke="#ffffff" stroke-width="1.6"/>
  <rect x="5" y="4" width="14" height="6" rx="2" fill="#BAE6FD"/>
  <rect x="6" y="14" width="12" height="4" rx="1.5" fill="#ffffff" opacity=".85"/><rect x="6" y="21" width="12" height="4" rx="1.5" fill="#ffffff" opacity=".85"/><rect x="6" y="28" width="12" height="4" rx="1.5" fill="#ffffff" opacity=".85"/>
  <rect x="6" y="37" width="12" height="3" rx="1.5" fill="#BAE6FD" opacity=".8"/>
</svg>`;
/** Yellow taxi, black private car with a gold line, green moto; the driver of the trip is green. */
const art = (v: MapVehicle) => v.kind === 'bus' ? BUS(v.full ? '#B91C1C' : v.demo ? '#7C3AED' : '#1D4ED8')
  : v.kind === 'moto' ? MOTO('#047857')
  : v.assigned ? CAR('#047857', '#FFFFFF', '#FACC15') : v.kind === 'private' ? CAR('#111827', '#C9A227', '#1F2937') : CAR('#FACC15', '#3F3A1E', '#FDE68A');

/** One turn of the radar, in milliseconds. */
export const TURN = 4200;
type Point = { lat: number; lng: number };
const bearing = (a: Point, b: Point) => (Math.atan2((b.lng - a.lng) * Math.cos((a.lat * Math.PI) / 180), b.lat - a.lat) * 180 / Math.PI + 360) % 360;
/** Everything turns on the same clock, so a vehicle lights up when the beam passes over it. */
const phase = (now: number) => now % TURN;
export function vehicleHtml(v: MapVehicle, radarAt?: Point | null, now = Date.now()): string {
  const beam = radarAt ? ` class="mbx-blip" style="animation-delay:${Math.round((bearing(radarAt, v) / 360) * TURN - phase(now) - TURN)}ms"` : '';
  return `${v.assigned ? '<span class="mbx-pulse"></span>' : ''}<div${beam}><div data-turn style="transform: rotate(${Math.round(v.heading ?? 0)}deg)">${art(v)}</div></div>`;
}
export const radarHtml = (now = Date.now()) => `<div class="mbx-radar"><i class="mbx-ring" style="inset:0"></i><i class="mbx-ring" style="inset:16.6%"></i><i class="mbx-ring" style="inset:33.3%"></i><i class="mbx-beam" style="animation-delay:-${phase(now)}ms"></i></div>`;
/** Width in pixels of a circle of this radius, at this zoom. */
export const radarSize = (km: number, lat: number, zoom: number) => Math.round((2000 * km) / ((156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom));
