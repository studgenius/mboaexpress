// Which city of the team is nearest. No app imports: also used by the tests.
export type PlaceRow = [country: string, city: string, lat: number, lng: number];
/** Within 25 km: the city. Within 150 km: the country only. Further: unknown. */
export function nearestPlace(rows: PlaceRow[], p: { lat: number; lng: number }): { country: string; city: string | null } | null {
  let best: { row: PlaceRow; km: number } | null = null;
  for (const row of rows) {
    const km = Math.hypot((row[2] - p.lat) * 111, (row[3] - p.lng) * 111 * Math.cos((p.lat * Math.PI) / 180));
    if (!best || km < best.km) best = { row, km };
  }
  return best && best.km <= 150 ? { country: best.row[0], city: best.km <= 25 ? best.row[1] : null } : null;
}
