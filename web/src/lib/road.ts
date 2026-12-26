// Following a road: where a position falls on the line, and how to move along it.
export interface P { lat: number; lng: number }
export interface Road { pts: P[]; /** Metres from the start, for each point. */ at: number[] }
const RAD = Math.PI / 180;
export function metres(a: P, b: P): number {
  const x = (b.lng - a.lng) * Math.cos(((a.lat + b.lat) / 2) * RAD), y = b.lat - a.lat;
  return Math.hypot(x, y) * 111_195;
}
const turn = (a: P, b: P) => (Math.atan2((b.lng - a.lng) * Math.cos(a.lat * RAD), b.lat - a.lat) / RAD + 360) % 360;
export function road(points: Array<[number, number]>): Road {
  const pts = points.map(([lat, lng]) => ({ lat, lng })), at = [0];
  for (let i = 1; i < pts.length; i++) at.push(at[i - 1] + metres(pts[i - 1], pts[i]));
  return { pts, at };
}
export const length = (r: Road) => r.at[r.at.length - 1] ?? 0;
/** The nearest place on the road: metres from its start, and metres away from it. */
export function snap(p: P, r: Road): { d: number; off: number } {
  let best = { d: 0, off: Infinity };
  const k = Math.cos(p.lat * RAD);
  for (let i = 1; i < r.pts.length; i++) {
    const a = r.pts[i - 1], b = r.pts[i];
    const bx = (b.lng - a.lng) * k, by = b.lat - a.lat, px = (p.lng - a.lng) * k, py = p.lat - a.lat;
    const l2 = bx * bx + by * by, t = l2 ? Math.max(0, Math.min(1, (px * bx + py * by) / l2)) : 0;
    const off = Math.hypot(px - bx * t, py - by * t) * 111_195;
    if (off < best.off) best = { d: r.at[i - 1] + (r.at[i] - r.at[i - 1]) * t, off };
  }
  return best;
}
export function place(r: Road, d: number): P & { heading: number; i: number } {
  const x = Math.max(0, Math.min(length(r), d));
  let i = 1;
  while (i < r.at.length - 1 && r.at[i] < x) i++;
  const a = r.pts[i - 1], b = r.pts[i], s = r.at[i] - r.at[i - 1], t = s ? (x - r.at[i - 1]) / s : 0;
  return { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t, heading: turn(a, b), i };
}
/** What is still to drive, from this distance on. */
export function ahead(r: Road, d: number): P[] { const p = place(r, d); return [{ lat: p.lat, lng: p.lng }, ...r.pts.slice(p.i)]; }

/** Beyond this the driver is not on this road any more. */
export const OFF_ROAD = 150;
export interface Spot extends P { heading: number; /** On the road: metres from its start. */ d: number | null }
export function spot(p: P & { heading?: number | null }, r: Road | null): Spot {
  if (r && r.pts.length > 1) { const s = snap(p, r); if (s.off <= OFF_ROAD) return { ...place(r, s.d), d: s.d }; }
  return { lat: p.lat, lng: p.lng, heading: p.heading ?? 0, d: null };
}
/** From one position to the next, along the road when both are on it. t from 0 to 1. */
export function glide(from: Spot, to: Spot, r: Road | null): (t: number) => Spot {
  if (r && from.d !== null && to.d !== null) {
    // The GPS trembles: a small step back is not a U-turn.
    const end = to.d < from.d && from.d - to.d < 60 ? from.d : to.d, start = from.d;
    return (t) => { const d = start + (end - start) * Math.min(1, t), p = place(r, d); return { lat: p.lat, lng: p.lng, heading: p.heading, d }; };
  }
  const heading = metres(from, to) > 8 ? turn(from, to) : to.heading;
  return (t) => (t >= 1 ? { ...to, heading: to.d === null ? heading : to.heading } : { lat: from.lat + (to.lat - from.lat) * t, lng: from.lng + (to.lng - from.lng) * t, heading, d: null });
}
