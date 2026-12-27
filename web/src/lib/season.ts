// When a festivity comes: on now, soon (30 days), or later in the year.
export type Season = 'now' | 'soon' | null;
const day = (md: string, year: number) => Date.UTC(year, Number(md.slice(0, 2)) - 1, Number(md.slice(3)));
export function season(from: string | null | undefined, to: string | null | undefined, at = new Date()): Season {
  if (!from) return null;
  const today = Date.UTC(at.getFullYear(), at.getMonth(), at.getDate()), last = to ?? from;
  for (const y of [at.getFullYear() - 1, at.getFullYear(), at.getFullYear() + 1]) {
    // From December to January: the end is in the next year.
    const a = day(from, y), b = day(last, last < from ? y + 1 : y);
    if (today >= a && today <= b) return 'now';
    if (today < a && a - today <= 30 * 86400_000) return 'soon';
  }
  return null;
}
