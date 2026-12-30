// What the figures say, worked out on the phone from the rows on the screen: what changed, where it hurts,
// what to try. Every finding opens its proof: one tap applies the filter that shows it.
import { dateAt, groups, total, type Cell, type Cube, type Picks, type Reader } from './cube';
import { translate } from '../i18n';
import { isName, say, SETS, type Measure } from './cube-sets';

export interface Finding { id: string; tone: 'good' | 'watch' | 'risk'; title: string; detail: string; action: string; weight: number; show?: { days?: [number, number]; dim?: string; value?: Cell; measure?: string }; name?: string }
const pct = (a: number, b: number) => (b > 0 ? Math.round(((a - b) / b) * 100) : null);
const r1 = (v: number) => (Math.abs(v) >= 10 ? Math.round(v) : Math.round(v * 10) / 10);

// What to try, by subject and by what is wrong.
const TRY: Record<string, string> = {
  'trips.lost': 'Ask more drivers to be online there and at that time, or offer them a guaranteed minimum.', 'trips.wait': 'Send drivers to this place before the rush: a message 30 minutes earlier is enough.', 'trips.rate': 'Listen to five passengers who gave up, then fix the first reason they give.',
  'money.failed': 'Put another way to pay first when this one fails, and tell the operator with the hours.', 'money.ok': 'Offer the wallet to those whose payment failed.', 'people.back': 'Write to people after their first trip: points for a second one within 7 days.',
  'payouts.wait': 'Answer payouts twice a day at fixed hours. Drivers stay when money is on time.', 'training.avg': 'Make this lesson shorter and add the video.', 'errands.lost': 'Check the stock before accepting, and offer a replacement by photo.', 'errands.time': 'Group the orders of the same market and warn the shop earlier.',
  'shops.lost': 'Call this shop: opening hours and stock are often the reason.', 'offers.cost': 'Lower the maximum of this offer, or keep it for quiet hours.', 'surveys.nps': 'Read the comments of the critics first, and answer them.', 'reviews.avg': 'Talk with the drivers concerned and offer the welcome lesson.', 'reviews.vehicle_note': 'Propose a partner car wash and a checklist before going online.',
  'complaints.wait': 'Give this subject to one person, with an answer within 24 hours.', 'complaints.open': 'Start the day with these files.', 'coaches.avg': 'Show the cheaper departures of the same day.', 'coaches.time': 'Tell passengers the true duration before they book.', 'security.open': 'Close or explain each one today.',
};
const GROW: Record<string, string> = { trips: 'Keep enough drivers for this growth: invite the best ones to bring a colleague.', errands: 'Add shoppers at the busy hours.', shops: 'Show these shops higher on the home page.', people: 'Find out where they come from, and do more of it.', money: 'Check the limits agreed with the operators.', offers: 'Look at the monthly budget: it goes faster.' };
const FALL: Record<string, string> = { trips: 'Look at the places and hours below: the fall is rarely everywhere.', errands: 'Send a reminder to those who ordered last month.', shops: 'Call the shops whose sales fall most.', people: 'Start the invitations again, and post twice this week.', money: 'Compare with the trips: fewer trips, or payments that fail?', offers: 'Remind passengers that the offer exists.' };
const RUSH: Record<string, string> = { trips: 'Ask drivers to be online 30 minutes before.', errands: 'Open a courier shift for this hour.', shops: 'Warn the shops to prepare before this hour.', people: 'Post and advertise just before this hour.', payouts: 'Have someone ready to pay at this hour.', complaints: 'Keep one person free at this hour.', security: 'Watch this hour: nobody of the team should be alone on it.', coaches: 'Plan the rides to the station before this hour.', buses: 'Compare with the hours when people ask for a ride.', money: 'Avoid any change on the payments at this hour.', reviews: 'Ask for the rating at this hour: people answer.' };

export function findings(cube: Cube, r: Reader, p: Picks): Finding[] {
  const s = SETS[cube.set], out: Finding[] = [], all = total(cube, r, p), base = s.measures.find((m) => m.kind === 'count') ?? s.measures[0], n = base.of(all.now) ?? 0;
  const word = (dim: string, v: Cell) => (isName(cube.set, dim) ? say(dim, v) : say(dim, v));
  if (n <= 0) return out;
  // 0. Papers: what stops a driver from working.
  if (cube.set === 'papers') for (const [k, tone, action] of [['Expired', 'risk', 'Call these drivers today: without this paper they cannot drive.'], ['Within 30 days', 'watch', 'Send a reminder now: renewing takes weeks.']] as const) { const v = groups(cube, r, p, 'expiry').filter((g) => g.key === k).reduce((x, g) => x + g.now.n, 0); if (v) out.push({ id: `paper-${k}`, tone, name: k, title: v === 1 ? '1 paper' : `${v} papers`, detail: `${Math.max(1, Math.round((v / n) * 100))}% of the total`, action, weight: tone === 'risk' ? 95 : 90, show: { dim: 'expiry', value: k } }); }
  // 1. The trend, on the main measure of the subject.
  const main = s.measures[0], a = main.of(all.now) ?? 0, b = main.of(all.before) ?? 0, d = main.needs || ['papers', 'content', 'training'].includes(cube.set) ? null : pct(a, b);
  if (d !== null && Math.abs(d) >= 5 && (base.of(all.before) ?? 0) >= 5) out.push({ id: 'trend', tone: d > 0 ? 'good' : 'risk', title: d > 0 ? `${translate(main.label)}: up ${d}%` : `${translate(main.label)}: down ${-d}%`, detail: `Compared with the ${cube.days} days before.`, action: (d > 0 ? GROW : FALL)[cube.set] ?? (d > 0 ? 'Keep what works, and watch the quality.' : 'Look at what changed since the period before.'), weight: 60 + Math.min(30, Math.abs(d) / 3), show: { measure: main.key } });
  // 2. For each rate, the place, hour or kind that is clearly worse than the rest.
  const cuts = [...new Set(s.charts.map((c) => c.dim).filter(Boolean) as string[]), ...(r.timed && cube.dims.includes('hour') ? ['hour'] : [])].filter((x) => !['status', 'reason', 'failure', 'state', 'group', 'stars', 'delay', 'seen'].includes(x) && !(p.by[x]?.length === 1));
  for (const m of s.measures.filter((x) => x.needs && TRY[`${cube.set}.${x.key}`])) {
    const mean = m.of(all.now); if (mean === null || mean === 0) continue;
    let worst: { dim: string; key: Cell; v: number; gap: number; part: number } | null = null;
    for (const dim of cuts) for (const g of groups(cube, r, p, dim)) {
      const v = m.of(g.now), k = base.of(g.now) ?? 0; if (v === null || g.key === null || k < Math.max(8, n * 0.02) || k > n * 0.85) continue;
      const gap = (m.low ? v - mean : mean - v) / Math.abs(mean), part = k / n, force = gap * Math.sqrt(k);
      if (gap >= 0.18 && (!worst || force > worst.gap * Math.sqrt(worst.part * n))) worst = { dim, key: g.key, v, gap, part };
    }
    if (worst) { const u = m.kind === 'pct' ? '%' : m.kind === 'min' ? ' min' : m.kind === 'hours' ? ' h' : ''; const f = (v: number) => `${r1(v).toLocaleString('fr-FR')}${u}`;
      out.push({ id: `worst-${m.key}`, tone: worst.gap > 0.5 ? 'risk' : 'watch', name: word(worst.dim, worst.key), title: `${translate(m.label)}: ${f(worst.v)}`, detail: `${translate(s.dims[worst.dim])}. Average: ${f(mean)}. ${Math.max(1, Math.round(worst.part * 100))}% of the volume.`, action: TRY[`${cube.set}.${m.key}`] ?? 'Open the detail and compare with the best one.', weight: 40 + Math.min(45, worst.gap * 30 + worst.part * 60), show: { dim: worst.dim, value: worst.key, measure: m.key } }); }
  }
  // 3. The rush.
  if (cube.dims.includes('hour')) {
    const h = groups(cube, r, p, 'hour').filter((g) => g.key !== null).map((g) => [Number(g.key), base.of(g.now) ?? 0] as const), top = h.reduce((x, y) => (y[1] > x[1] ? y : x), [0, 0] as readonly [number, number]);
    if (top[1] >= 5 && h.length > 3) out.push({ id: 'rush', tone: 'watch', title: `The rush is at ${top[0]} h`, detail: `${Math.round((top[1] / Math.max(1, h.reduce((x, y) => x + y[1], 0))) * 100)}% of the day in one hour.`, action: RUSH[cube.set] ?? 'Prepare the team for this hour.', weight: 34, show: { dim: 'hour', value: top[0] } });
  }
  // 4. Everything on one card: a danger for the business.
  for (const c of ['content', 'papers', 'training', 'security', 'surveys', 'reviews'].includes(cube.set) ? [] : s.charts) {
    if (!c.dim || ['status', 'reason', 'failure', 'country', 'group', 'stars', 'sentiment', 'words', 'state'].includes(c.dim)) continue;
    const g = groups(cube, r, p, c.dim).map((x) => [x.key, main.needs ? base.of(x.now) ?? 0 : main.of(x.now) ?? 0] as const).sort((x, y) => y[1] - x[1]), sum = g.reduce((x, y) => x + y[1], 0);
    if (g.length >= 3 && sum > 0 && g[0][1] / sum >= 0.5 && g[0][0] !== null) { out.push({ id: `one-${c.dim}`, tone: 'watch', name: word(c.dim, g[0][0]), title: `${Math.round((g[0][1] / sum) * 100)}% of the total`, detail: `${translate(s.dims[c.dim])}. The next one brings ${Math.round((g[1][1] / sum) * 100)}%.`, action: 'Protect this one, and help the second to grow.', weight: 30, show: { dim: c.dim, value: g[0][0] } }); break; }
  }
  // 5. A day out of the ordinary.
  if (r.timed && cube.days >= 14) {
    const by = new Map(groups(cube, r, p, 'day').map((g) => [Number(g.key), base.of(g.now) ?? 0])), v = Array.from({ length: cube.days }, (_, i) => by.get(i) ?? 0), m = v.reduce((x, y) => x + y, 0) / v.length, sd = Math.sqrt(v.reduce((x, y) => x + (y - m) ** 2, 0) / v.length);
    const i = v.reduce((x, y, k) => (Math.abs(y - m) > Math.abs(v[x] - m) ? k : x), 0);
    if (sd > 0 && m >= 3 && Math.abs(v[i] - m) > 2.6 * sd) out.push({ id: 'odd', tone: v[i] > m ? 'good' : 'watch', name: dateAt(cube, i).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }), title: v[i] > m ? `${Math.round(v[i] / Math.max(1, m))} times a usual day` : 'Far below a usual day', detail: `${v[i]} instead of ${Math.round(m)}.`, action: v[i] > m ? 'Rain, a match, an event? Note it, and be ready next time.' : 'Power cut, network, strike? Check the log of that day.', weight: 38, show: { days: [Math.max(0, i - 1), Math.min(cube.days - 1, i + 1)] } });
  }
  // The same place or hour is told once, by its strongest finding.
  const told = new Set<string>();
  return out.sort((x, y) => y.weight - x.weight).filter((f) => { const k = f.show?.dim ? `${f.show.dim}|${f.show.value}` : f.id; return !told.has(k) && Boolean(told.add(k)); }).slice(0, 6);
}
/** What the AI receives: totals and the main cuts, never the rows. */
export function brief(cube: Cube, r: Reader, p: Picks, show: (m: Measure, v: number | null) => string) {
  const s = SETS[cube.set], all = total(cube, r, p), line = (x: Record<string, number>) => Object.fromEntries(s.measures.map((m) => [m.label, show(m, m.of(x))]));
  const cuts = [...new Set(s.charts.map((c) => c.dim).filter(Boolean) as string[])].slice(0, 6);
  return { subject: s.title, period_days: cube.days, filters: Object.fromEntries(Object.entries(p.by).filter(([, v]) => v.length).map(([k, v]) => [s.dims[k] ?? k, v.map((x) => say(k, x))])), now: line(all.now), before: line(all.before),
    cuts: Object.fromEntries(cuts.map((d) => [s.dims[d], groups(cube, r, p, d).sort((x, y) => (y.now[cube.meas[0]] ?? 0) - (x.now[cube.meas[0]] ?? 0)).slice(0, 8).map((g) => ({ value: say(d, g.key), ...line(g.now) }))])), hours: cube.dims.includes('hour') ? groups(cube, r, p, 'hour').filter((g) => g.key !== null).sort((x, y) => Number(x.key) - Number(y.key)).map((g) => [g.key, g.now[cube.meas[0]]]) : undefined, already_found: findings(cube, r, p).map((f) => `${f.name ? `${f.name}. ` : ''}${f.title}`) };
}
