// The figures of one subject, already counted by day, hour, place, kind... (admin_cube on the server: no name,
// no number, no identifier). Every chart of the page reads the same rows, so that one tap filters them all.
import { SETS, type SetKey } from './cube-sets';
import { currency } from './money';

export type Cell = string | number | null;
export interface Cube { set: SetKey; days: number; /** First day of the previous period (yyyy-mm-dd). */ start: string; dims: string[]; meas: string[]; rows: Cell[][]; cut?: boolean; example?: boolean }
/** What was tapped. Days are counted inside the period shown: 0 is its first day. */
export interface Picks { days: [number, number] | null; by: Record<string, Cell[]> }
export const NOTHING: Picks = { days: null, by: {} };
export type Sums = Record<string, number>;
export interface Group { key: Cell; now: Sums; before: Sums }

const dayOf = (cube: Cube, d: number) => { const x = new Date(`${cube.start}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + d); return x; };
/** The date of a day of the period shown. */
export const dateAt = (cube: Cube, i: number) => dayOf(cube, cube.days + i);
const isoDay = (x: Date) => ((x.getUTCDay() + 6) % 7) + 1;

export interface Reader { at: (row: Cell[], dim: string) => Cell; timed: boolean }
/** Reads a dimension, also the ones worked out here: the day of the week. */
export function reader(cube: Cube): Reader {
  const pos = Object.fromEntries(cube.dims.map((d, i) => [d, i])), week = new Map<number, number>();
  return {
    timed: 'day' in pos,
    at: (row, dim) => {
      if (dim !== 'dow') return dim in pos ? row[pos[dim]] : null;
      const d = row[pos.day] as number | null; if (d === null || d === undefined) return null;
      let w = week.get(d); if (w === undefined) { w = isoDay(dayOf(cube, d)); week.set(d, w); } return w;
    },
  };
}
const zero = (cube: Cube): Sums => Object.fromEntries(cube.meas.map((m) => [m, 0]));

/** Does this row pass what was tapped? `but`: the chart that asks keeps all its own values. */
function passes(row: Cell[], r: Reader, p: Picks, but?: string): boolean {
  for (const d in p.by) if (d !== but && p.by[d].length && !p.by[d].includes(r.at(row, d))) return false;
  return true;
}
const inDays = (cube: Cube, d: number, p: Picks, shift: number) => { const [a, b] = p.days ?? [0, cube.days - 1]; return d >= shift + a && d <= shift + b; };

/** Counted by one dimension, now and in the period before. */
export function groups(cube: Cube, r: Reader, p: Picks, dim: string, but: string | undefined = dim): Group[] {
  const m = new Map<Cell, Group>(), first = cube.dims.length, dayAt = cube.dims.indexOf('day');
  for (const row of cube.rows) {
    const d = dayAt < 0 ? null : (row[dayAt] as number | null);
    const now = d === null ? !(p.days && dayAt >= 0) : inDays(cube, d, but === 'day' ? NOTHING : p, cube.days);
    const before = d !== null && inDays(cube, d, but === 'day' ? NOTHING : p, 0);
    if ((!now && !before) || !passes(row, r, p, but)) continue;
    const key = dim === 'day' && d !== null ? d % cube.days : r.at(row, dim);
    let g = m.get(key); if (!g) { g = { key, now: zero(cube), before: zero(cube) }; m.set(key, g); }
    const to = now ? g.now : g.before;
    cube.meas.forEach((k, i) => { to[k] += Number(row[first + i] ?? 0); });
  }
  return [...m.values()];
}
export function total(cube: Cube, r: Reader, p: Picks): Group {
  const all: Group = { key: null, now: zero(cube), before: zero(cube) };
  for (const g of groups(cube, r, p, '\u0000all', '\u0000')) for (const k of cube.meas) { all.now[k] += g.now[k]; all.before[k] += g.before[k]; }
  return all;
}
/** Two dimensions at once, for the squares, the streams and the builder. */
export function cross(cube: Cube, r: Reader, p: Picks, a: string, b: string, but: string[] = []): Map<string, { a: Cell; b: Cell; now: Sums }> {
  const m = new Map<string, { a: Cell; b: Cell; now: Sums }>(), first = cube.dims.length, dayAt = cube.dims.indexOf('day');
  const q: Picks = { days: p.days, by: Object.fromEntries(Object.entries(p.by).filter(([k]) => !but.includes(k))) };
  for (const row of cube.rows) {
    const d = dayAt < 0 ? null : (row[dayAt] as number | null);
    if (d === null ? Boolean(q.days && dayAt >= 0) : !inDays(cube, d, q, cube.days)) continue;
    if (!passes(row, r, q)) continue;
    const x = a === 'day' && d !== null ? d - cube.days : r.at(row, a), y = b === 'day' && d !== null ? d - cube.days : r.at(row, b), key = `${x}\u0001${y}`;
    let g = m.get(key); if (!g) { g = { a: x, b: y, now: zero(cube) }; m.set(key, g); }
    cube.meas.forEach((k, i) => { g!.now[k] += Number(row[first + i] ?? 0); });
  }
  return m;
}
/** The rows behind the screen, as they are filtered: for the files. */
export function kept(cube: Cube, r: Reader, p: Picks): Record<string, Cell>[] {
  const dayAt = cube.dims.indexOf('day'), out: Record<string, Cell>[] = [];
  for (const row of cube.rows) {
    const d = dayAt < 0 ? null : (row[dayAt] as number | null);
    if (d === null ? Boolean(p.days && dayAt >= 0) : !inDays(cube, d, p, cube.days)) continue;
    if (!passes(row, r, p)) continue;
    const o: Record<string, Cell> = {};
    cube.dims.forEach((k, i) => { o[k] = k === 'day' ? (d === null ? null : dayOf(cube, d).toISOString().slice(0, 10)) : row[i]; });
    cube.meas.forEach((k, i) => { o[k] = row[cube.dims.length + i]; });
    out.push(o);
  }
  return out;
}

// ----- Files -----
const csvCell = (v: Cell) => { let s = v === null ? '' : String(v); if (/^[=+\-@\t]/.test(s) && Number.isNaN(Number(s))) s = `'${s}`; return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export const toCsv = (rows: Record<string, Cell>[]) => { if (!rows.length) return ''; const k = Object.keys(rows[0]); return `\ufeff${[k.join(';'), ...rows.map((r) => k.map((x) => csvCell(r[x])).join(';'))].join('\r\n')}`; };
/** One line per fact, with a first line that explains the columns: what an AI needs to learn from the file. */
export function toAi(cube: Cube, rows: Record<string, Cell>[], findings: { title: string; detail: string; action: string }[]): string {
  const s = SETS[cube.set];
  const head = { type: 'description', subject: cube.set, title: s.title, example_data: Boolean(cube.example), period_days: cube.days, currency: currency().code, personal_data: 'none: counted figures only',
    dimensions: Object.fromEntries(cube.dims.map((d) => [d, s.dims[d] ?? d])), measures: Object.fromEntries(cube.meas.map((m) => [m, s.about[m] ?? m])), rates: s.measures.filter((m) => m.needs).map((m) => ({ name: m.label, computed_from: m.needs })) };
  return [head, ...findings.map((f) => ({ type: 'finding', ...f })), ...rows.map((r) => ({ type: 'fact', dimensions: Object.fromEntries(cube.dims.map((d) => [d, r[d]])), measures: Object.fromEntries(cube.meas.map((m) => [m, r[m]])) }))].map((x) => JSON.stringify(x)).join('\n');
}
export function saveFile(name: string, text: string, type: string): void {
  const u = URL.createObjectURL(new Blob([text], { type })), a = document.createElement('a');
  a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); window.setTimeout(() => URL.revokeObjectURL(u), 4000);
}

// ----- Example figures: a young city made up by a formula, always the same, never sent anywhere. -----
function dice(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const HOURS = [2, 1, 1, 1, 2, 5, 11, 17, 15, 9, 7, 8, 11, 10, 8, 9, 13, 18, 19, 15, 11, 8, 6, 4];
export function exampleCube(set: SetKey, days: number, today = new Date()): Cube {
  const s = SETS[set], rnd = dice(set.length * 7919 + days), dims = Object.keys(s.sample), start = new Date(today); start.setUTCDate(start.getUTCDate() - (2 * days - 1));
  const draw = (list: [Cell, number][]) => { let x = rnd() * list.reduce((n, [, w]) => n + w, 0); for (const [v, w] of list) { x -= w; if (x <= 0) return v; } return list[0][0]; };
  const hours = HOURS.map((w, h) => [h, w] as [Cell, number]), rows: Cell[][] = [], count = s.sample.day ? Math.min(5200, Math.max(700, days * 34)) : s.sampleRows ?? 220;
  for (let i = 0; i < count; i++) {
    const o: Record<string, Cell> = {};
    for (const d of dims) o[d] = d === 'day' ? Math.floor((rnd() ** 0.8) * 2 * days) : d === 'hour' ? draw(hours) : draw(s.sample[d] as [Cell, number][]);
    const m = s.make(o, rnd);
    rows.push([...dims.map((d) => o[d]), ...Object.values(m)]);
  }
  return { set, days, start: start.toISOString().slice(0, 10), dims, meas: Object.keys(s.make(Object.fromEntries(dims.map((d) => [d, null])), rnd)), rows, example: true };
}
