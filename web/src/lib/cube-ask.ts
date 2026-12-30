// "Lost requests in Akwa by hour last week": the question becomes the filters and the charts of the page.
// Worked out on the phone, in French and in English; nothing is sent.
import { translate } from '../i18n';
import { groups, NOTHING, type Cell, type Cube, type Picks, type Reader } from './cube';
import { say, SETS } from './cube-sets';

export interface Asked { picks: Picks; measure?: string; by?: string; days?: number; read: { label: string; name?: boolean }[] }
const flat = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’']/g, ' ').replace(/[^a-z0-9%+ -]/g, ' ').replace(/\s+/g, ' ').trim();
const has = (text: string, word: string) => word.length > 1 && new RegExp(`(^| )${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(s|x|es)?( |$)`).test(text);
const BY: Record<string, string[]> = { hour: ['hour', 'heure'], dow: ['weekday', 'jour de la semaine', 'day of the week'], day: ['day', 'jour', 'over time', 'evolution'] };
const WEEKDAYS = [['monday', 'lundi'], ['tuesday', 'mardi'], ['wednesday', 'mercredi'], ['thursday', 'jeudi'], ['friday', 'vendredi'], ['saturday', 'samedi'], ['sunday', 'dimanche']];

export function ask(question: string, cube: Cube, r: Reader): Asked | null {
  const t = flat(question), s = SETS[cube.set], by: Record<string, Cell[]> = {}, read: Asked['read'] = [];
  if (t.length < 2) return null;
  const add = (d: string, v: Cell, label: string, name = false) => { (by[d] ??= []).push(v); read.push({ label, name }); };
  // The values of the data themselves: "Akwa", "moto", "especes".
  for (const d of cube.dims) {
    if (d === 'day' || d === 'hour' || (d === 'to' && cube.dims.includes('from') && !/(^| )(to|vers|jusqu a|for) /.test(t))) continue;
    for (const g of groups(cube, r, NOTHING, d)) { if (g.key === null) continue; const w = say(d, g.key); if ([String(g.key), w, translate(w)].some((x) => has(t, flat(x)) && (d !== 'from' || !new RegExp(`(^| )(to|vers) ${flat(x)}( |$)`).test(t)) && (d !== 'to' || new RegExp(`(^| )(to|vers) ${flat(x)}( |$)`).test(t)))) add(d, g.key, w, Boolean(s.names?.includes(d))); }
  }
  WEEKDAYS.forEach((w, i) => { if (r.timed && w.some((x) => has(t, x))) add('dow', i + 1, say('dow', i + 1)); });
  if (r.timed && (has(t, 'weekend') || has(t, 'week-end'))) { add('dow', 6, 'Sat'); add('dow', 7, 'Sun'); }
  if (cube.dims.includes('hour')) {
    const span = /(\d{1,2}) ?(?:h|am|pm)?(?: ?(?:-|a|to|et|and) ?)(\d{1,2}) ?(?:h|am|pm)/.exec(t), one = /(?:^| )(\d{1,2}) ?h(?: |$)/.exec(t);
    const part = has(t, 'morning') || has(t, 'matin') ? [6, 11] : has(t, 'evening') || has(t, 'soir') ? [18, 22] : has(t, 'night') || has(t, 'nuit') ? [22, 4] : has(t, 'afternoon') || has(t, 'apres-midi') ? [12, 17] : null;
    const [a, b] = span ? [Number(span[1]), Number(span[2])] : one ? [Number(one[1]), Number(one[1])] : part ?? [-1, -1];
    if (a >= 0 && a < 24 && b < 24) { by.hour = []; for (let h = a; ; h = (h + 1) % 24) { by.hour.push(h); if (h === b) break; } read.push({ label: a === b ? `${a} h` : `${a} h – ${b} h`, name: true }); }
  }
  let days: number | undefined, range: [number, number] | null = null;
  const nDays = /(\d{1,3}) (?:days?|jours?)/.exec(t);
  if (nDays) days = [7, 30, 90, 365].find((x) => x >= Number(nDays[1])) ?? 365; else if (has(t, 'year') || has(t, 'annee')) days = 365; else if (has(t, 'month') || has(t, 'mois')) days = 30; else if (/(last|this) week|semaine (derniere|passee)|cette semaine/.test(t)) days = 7;
  if (r.timed && /(yesterday|hier)/.test(t)) { range = [cube.days - 2, cube.days - 2]; read.push({ label: 'Yesterday' }); } else if (r.timed && /(today|aujourd)/.test(t)) { range = [cube.days - 1, cube.days - 1]; read.push({ label: 'Today' }); }
  if (days) read.push({ label: `${days} days` });
  const m = s.measures.map((x) => { const hits = [flat(x.label), flat(translate(x.label)), ...x.words.split(' ')].filter((w) => has(t, w)).length; return { x, n: hits ? hits * 2 + (x.needs ? 3 : x.kind === 'count' ? 0 : 1) : 0 }; }).sort((a, b) => b.n - a.n)[0];
  if (m?.n) read.unshift({ label: m.x.label });
  let cut: string | undefined; const after = /(?:^| )(?:by|per|par|selon) (.+)/.exec(t)?.[1] ?? '';
  if (after) { for (const d of [...cube.dims, 'dow']) if ([flat(s.dims[d] ?? d), flat(translate(s.dims[d] ?? d)), ...(BY[d] ?? []), d].some((w) => after.startsWith(w) || has(after, w))) { cut = d; break; } }
  if (cut) { delete by[cut]; read.push({ label: s.dims[cut] }); }
  return read.length ? { picks: { days: range, by }, measure: m?.n ? m.x.key : undefined, by: cut, days, read } : null;
}
