// One colour per bus company, to find it at a glance. These are our own colours, not the
// brands of the companies; the name is always written next to it.
export interface CompanyColor { deep: string; pale: string; line: string }
export const COMPANY_COLORS: CompanyColor[] = [
  { deep: '#1D4ED8', pale: '#EFF4FF', line: '#C7D7FE' }, // blue
  { deep: '#B4532A', pale: '#FDF3EC', line: '#F3CDB8' }, // terracotta
  { deep: '#6D28D9', pale: '#F6F1FF', line: '#DDD0FA' }, // violet
  { deep: '#0F766E', pale: '#EDFAF8', line: '#B5E4DE' }, // teal
  { deep: '#BE185D', pale: '#FEF1F6', line: '#F8CADC' }, // raspberry
  { deep: '#8A6100', pale: '#FDF7E4', line: '#EBD9A0' }, // ochre
  { deep: '#0369A1', pale: '#EEF8FE', line: '#BDE1F5' }, // sky
  { deep: '#475569', pale: '#F3F5F8', line: '#D3DAE3' }, // slate
];
/** The colour follows the company, never its place in the list; two companies share one only past eight. */
export function companyColors(names: string[]): Map<string, CompanyColor> {
  const out = new Map<string, CompanyColor>(), used = new Set<number>(), n = COMPANY_COLORS.length;
  for (const name of [...new Set(names)].sort()) {
    let i = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % n;
    if (used.size < n) while (used.has(i)) i = (i + 1) % n;
    used.add(i); out.set(name, COMPANY_COLORS[i]);
  }
  return out;
}
/** "Touristique Express" → "TE". */
export const initials = (name: string) => name.split(/[\s-]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
