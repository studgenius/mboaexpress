// The observatory: one subject, one screen, everything linked. Choose a measure, tap a value, slide over time,
// ask in your own words, build your own chart, read what to improve, take the figures away.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowDownRight, ArrowUpRight, ChevronDown, Download, FlaskConical, Lightbulb, Loader2, RotateCcw, Search, SlidersHorizontal, Sparkles, X } from 'lucide-react';
import { Bars, Dial, Flow, Ring, River, Sky, Squares, Week, type Mark } from '@/components/ObsCharts';
import { cross, dateAt, exampleCube, groups, kept, NOTHING, reader, saveFile, toAi, toCsv, total, type Cell, type Cube, type Picks } from '@/lib/cube';
import { brief, findings, type Finding } from '@/lib/cube-advice';
import { ask, type Asked } from '@/lib/cube-ask';
import { isName, say, SETS, type ChartSpec, type Measure, type SetKey } from '@/lib/cube-sets';
import { language, translate } from '@/i18n';
import { currency, formatShort } from '@/lib/money';
import { supabase } from '@/lib/supabase';

async function loadCube(set: SetKey, days: number): Promise<Cube> {
  const { data, error } = await supabase.rpc('admin_cube', { p_set: set, p_days: days });
  if (error) throw error;
  return data as Cube;
}

const num = (v: number, d = 1) => v.toLocaleString(language() === 'fr' ? 'fr-FR' : 'en-US', { maximumFractionDigits: Math.abs(v) >= 100 ? 0 : d });
export const show = (m: Measure, v: number | null): string => (v === null ? '–' : m.kind === 'money' ? `${formatShort(v)} ${currency().symbol}` : m.kind === 'pct' ? `${num(v)}%` : m.kind === 'min' ? `${num(v)} min` : m.kind === 'hours' ? `${num(v)} h` : num(v));
const CUTS = [7, 30, 90, 365];
const glass = 'obs-glass rounded-3xl p-4 sm:p-5';

/** The selection, for a list under the charts. */
export interface Seen { from: string | null; to: string | null; by: Picks['by'] }
export function Observatory({ sets, compact = false, onPicks }: { sets: SetKey[]; /** Closed at first: the main figures and one recommendation. */ compact?: boolean; onPicks?: (s: Seen) => void }) {
  const [set, setSet] = useState<SetKey>(sets[0]), s = SETS[set];
  const [days, setDays] = useState(s.days ?? 30), [real, setReal] = useState<Cube | null>(null), [example, setExample] = useState(false), [failed, setFailed] = useState(false), [busy, setBusy] = useState(true);
  const [picks, setPicks] = useState<Picks>(NOTHING), [measure, setMeasure] = useState(s.measures[0].key);
  const [text, setText] = useState(''), [heard, setHeard] = useState<Asked | null>(null), [deaf, setDeaf] = useState(false), [files, setFiles] = useState(false), [open, setOpen] = useState(!compact);
  const load = useCallback(async () => { setBusy(true); setFailed(false); try { setReal(await loadCube(set, days)); } catch { setReal(null); setFailed(true); } setBusy(false); }, [set, days]);
  useEffect(() => { void load(); }, [load]);
  const change = (k: SetKey) => { setSet(k); setPicks(NOTHING); setMeasure(SETS[k].measures[0].key); setDays(SETS[k].days ?? 30); setReal(null); setHeard(null); };

  const cube = useMemo(() => (example ? exampleCube(set, days) : real), [example, real, set, days]);
  const r = useMemo(() => (cube ? reader(cube) : null), [cube]);
  const m = s.measures.find((x) => x.key === measure) ?? s.measures[0], base = s.measures.find((x) => x.kind === 'count') ?? m;
  const all = useMemo(() => (cube && r ? total(cube, r, picks) : null), [cube, r, picks]);
  const found = useMemo(() => (cube && r ? findings(cube, r, picks) : []), [cube, r, picks]);
  const tap = (dim: string, v: Cell) => setPicks((p) => { const l = p.by[dim] ?? [], n = l.includes(v) ? l.filter((x) => x !== v) : [...l, v]; return { ...p, by: { ...p.by, [dim]: n } }; });
  const mark = (dim: string, v: Cell) => ({ label: say(dim, v), name: v !== null && v !== 'Elsewhere' && v !== 'Not known' && isName(set, dim) });
  const chips = [...(picks.days && cube ? [{ k: 'days', label: `${dateAt(cube, picks.days[0]).toLocaleDateString([], { day: 'numeric', month: 'short', timeZone: 'UTC' })} – ${dateAt(cube, picks.days[1]).toLocaleDateString([], { day: 'numeric', month: 'short', timeZone: 'UTC' })}`, name: true, off: () => setPicks({ ...picks, days: null }) }] : []),
    ...Object.entries(picks.by).flatMap(([d, l]) => (d === 'hour' && l.length > 2 ? [{ k: 'hour', label: `${l[0]} h – ${l[l.length - 1]} h`, name: true, off: () => setPicks({ ...picks, by: { ...picks.by, hour: [] } }) }] : l.map((v) => ({ k: `${d}${v}`, ...mark(d, v), off: () => tap(d, v) }))))];
  const question = () => {
    if (!cube || !r) return; const a = ask(text, cube, r); setHeard(a); setDeaf(!a); if (!a) return;
    if (a.days && a.days !== days) setDays(a.days); setPicks(a.picks); if (a.measure) setMeasure(a.measure);
  };
  const few = !example && real !== null && !busy && real.rows.length < 25;
  const file = (kind: 'csv' | 'json' | 'ai') => {
    if (!cube || !r) return; const rows = kept(cube, r, picks), name = `mboaexpress-${set}${example ? '-example' : ''}-${new Date().toISOString().slice(0, 10)}`;
    if (kind === 'csv') saveFile(`${name}.csv`, toCsv(rows), 'text/csv;charset=utf-8'); else if (kind === 'json') saveFile(`${name}.json`, JSON.stringify({ subject: set, example, days: cube.days, measures: s.about, rows }, null, 1), 'application/json'); else saveFile(`${name}-ai.jsonl`, toAi(cube, rows, found.map((f) => ({ title: `${f.name ? `${translate(f.name)}. ` : ''}${translate(f.title)}`, detail: translate(f.detail), action: translate(f.action) }))), 'application/x-ndjson');
    setFiles(false);
  };

  useEffect(() => { onPicks?.({ from: cube && !example && picks.days ? dateAt(cube, picks.days[0]).toISOString().slice(0, 10) : null, to: cube && !example && picks.days ? dateAt(cube, picks.days[1]).toISOString().slice(0, 10) : null, by: example ? {} : picks.by }); }, [picks, cube, example, onPicks]);
  if (!open) return (
    <button type="button" onClick={() => setOpen(true)} aria-expanded={false} className="obs mb-6 block w-full overflow-hidden rounded-[28px] p-4 text-left sm:p-5">
      <span className="flex items-center gap-2.5"><Sparkles size={18} className="shrink-0 text-[#E9C46A]" /><span className="min-w-0 flex-1 text-[15px] font-semibold">Explore the figures</span><ChevronDown size={20} className="shrink-0 text-[#A9BDB3]" /></span>
      {all && <span className="mt-3 flex gap-5 overflow-hidden">{s.measures.slice(0, 4).map((x) => <span key={x.key} className="shrink-0"><span className="block text-[11px] text-[#A9BDB3]">{x.label}</span><span translate="no" className="block whitespace-nowrap font-display text-lg font-bold tabular-nums">{show(x, x.of(all.now))}</span></span>)}</span>}
      {found[0] && <span className="mt-3 flex items-start gap-2 border-t border-white/10 pt-3 text-[13px]"><Lightbulb size={15} className="mt-0.5 shrink-0 text-[#E9C46A]" /><span className="min-w-0">{found[0].name && <b translate="no" className="mr-1.5 text-[#E9C46A]">{found[0].name}</b>}<b>{found[0].title}</b> <span className="text-[#C9D8D0]">{found[0].action}</span></span></span>}
    </button>
  );
  return (
    <section className="obs relative mb-6 overflow-hidden rounded-[28px] p-3 sm:p-5" aria-label="Explore the figures">
      <div className="flex flex-wrap items-center gap-2">
        {sets.length > 1 ? <div className="no-scrollbar -mx-1 flex max-w-full gap-1 overflow-x-auto px-1">{sets.map((k) => <button key={k} type="button" onClick={() => change(k)} aria-pressed={k === set} className={`min-h-[40px] shrink-0 whitespace-nowrap rounded-full px-3.5 text-[13px] font-semibold transition ${k === set ? 'bg-[#E9C46A] text-[#0B1A15]' : 'bg-white/10 text-white hover:bg-white/15'}`}>{SETS[k].title}</button>)}</div> : <p className="px-1 font-display text-lg font-semibold">{s.title}</p>}
        <div className="ml-auto flex items-center gap-1.5">
          <div className="flex rounded-full bg-white/10 p-0.5">{CUTS.map((d) => <button key={d} type="button" onClick={() => { setDays(d); setPicks({ ...picks, days: null }); }} aria-pressed={d === days} className={`min-h-[40px] rounded-full px-2 text-xs font-semibold sm:px-2.5 ${d === days ? 'bg-white text-[#0B1A15]' : 'text-white'}`}>{d === 365 ? <span>1 year</span> : <span>{`${d} d`}</span>}</button>)}</div>
          <div className="relative"><button type="button" onClick={() => setFiles(!files)} aria-expanded={files} aria-label="Take the figures away" className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 hover:bg-white/15"><Download size={17} /></button>
            {files && <div className="absolute right-0 top-12 z-20 w-64 rounded-2xl bg-[#12271F] p-1.5 shadow-2xl ring-1 ring-white/15">{([['csv', 'Table (CSV)', 'Opens in Excel'], ['json', 'Data (JSON)', 'For another program'], ['ai', 'File for an AI (JSONL)', 'With the meaning of each column']] as const).map(([k, a, b]) => <button key={k} type="button" onClick={() => file(k)} className="block min-h-[48px] w-full rounded-xl px-3 py-1.5 text-left hover:bg-white/10"><span className="block text-[13px] font-semibold">{a}</span><span className="block text-xs text-[#A9BDB3]">{b}</span></button>)}<p className="px-3 py-2 text-[11px] text-[#A9BDB3]">The selection on the screen, already counted: no name, no number, no position.</p></div>}</div>
          {compact && <button type="button" onClick={() => setOpen(false)} aria-label="Close the figures" className="shrink-0 flex h-10 w-10 items-center justify-center rounded-full bg-white/10"><ChevronDown size={18} className="rotate-180" /></button>}
        </div>
      </div>

      <form onSubmit={(e) => { e.preventDefault(); question(); }} className="mt-3 flex items-center gap-2 rounded-full bg-white/10 pl-4 pr-1.5 ring-1 ring-white/10 focus-within:ring-[#E9C46A]"><Search size={17} className="shrink-0 text-[#A9BDB3]" /><input value={text} onChange={(e) => { setText(e.target.value); setDeaf(false); }} aria-label="Ask the figures" placeholder={EXAMPLES[set] ?? 'Ask the figures: by hour, last week…'} className="min-h-[46px] min-w-0 flex-1 bg-transparent text-sm text-white outline-none placeholder:text-[#8FA79C]" /><button type="submit" className="min-h-[40px] shrink-0 rounded-full bg-[#047857] px-4 text-[13px] font-semibold text-white">Ask</button></form>
      {heard && <p className="mt-2 flex flex-wrap items-center gap-1.5 px-1 text-xs text-[#A9BDB3]"><span>Understood:</span>{heard.read.map((x, i) => <b key={i} translate={x.name ? 'no' : undefined} className="rounded-full bg-white/10 px-2 py-0.5 font-semibold text-white">{x.label}</b>)}</p>}
      {deaf && <p role="status" className="mt-2 px-1 text-xs text-[#F6C9A0]">I did not find these words in the figures. Try a place, a service, an hour or “by hour”.</p>}

      {(chips.length > 0 || example) && <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {example && <span className="flex min-h-[36px] items-center gap-1.5 rounded-full bg-[#E0603F]/25 pl-3 pr-1 text-xs font-semibold text-[#FFD2C2]"><FlaskConical size={14} /> <span>Made-up example, not your figures</span><button type="button" onClick={() => { setExample(false); setPicks(NOTHING); }} aria-label="Close the example" className="flex h-8 w-8 items-center justify-center"><X size={14} /></button></span>}
        {chips.map((c) => <button key={c.k} type="button" onClick={c.off} className="flex min-h-[36px] items-center gap-1.5 rounded-full bg-[#E9C46A] px-3 text-xs font-semibold text-[#0B1A15]"><span translate={c.name ? 'no' : undefined}>{c.label}</span><X size={13} /></button>)}
        {chips.length > 0 && <button type="button" onClick={() => { setPicks(NOTHING); setHeard(null); }} className="flex min-h-[36px] items-center gap-1.5 px-2 text-xs font-semibold text-[#A9BDB3]"><RotateCcw size={13} /> <span>Clear all</span></button>}
      </div>}

      {busy && !cube ? <div className="flex h-60 items-center justify-center"><Loader2 className="animate-spin text-[#34D399]" /></div>
        : failed && !cube ? <div className="py-14 text-center"><p className="text-sm">These figures did not arrive.</p><button type="button" onClick={() => void load()} className="mt-3 min-h-[44px] rounded-full bg-white/10 px-5 text-sm font-semibold">Try again</button></div>
        : cube && r && all && <>
          {few && <div className="mt-3 flex flex-wrap items-center gap-3 rounded-2xl bg-[#E9C46A]/15 px-4 py-3 text-[13px] ring-1 ring-[#E9C46A]/30"><FlaskConical size={17} className="shrink-0 text-[#E9C46A]" /><span className="min-w-0 flex-1">{real!.rows.length === 0 ? 'Nothing here yet for this period.' : 'Few figures for now: read them with care.'}</span><button type="button" onClick={() => { setExample(true); setPicks(NOTHING); }} className="min-h-[40px] rounded-full bg-[#E9C46A] px-4 text-[13px] font-semibold text-[#0B1A15]">See an example</button></div>}
          <div className="no-scrollbar -mx-1 mt-2 flex gap-2 overflow-x-auto px-1 pb-1 pt-1">{s.measures.map((x) => { const v = x.of(all.now), b = r.timed ? x.of(all.before) : null, d = v !== null && b ? Math.round(((v - b) / Math.abs(b)) * 100) : null, on = x.key === m.key; return (
            <button key={x.key} type="button" onClick={() => setMeasure(x.key)} aria-pressed={on} className={`min-w-[132px] flex-1 shrink-0 rounded-2xl px-4 py-3 text-left transition ${on ? 'bg-[#19A97B]/30 ring-2 ring-[#34D399]' : 'obs-glass hover:bg-white/10'}`}>
              <span className="block truncate text-xs text-[#B9CBC2]">{x.label}</span><span translate="no" className="mt-0.5 block whitespace-nowrap font-display text-lg font-bold tabular-nums sm:text-xl">{show(x, v)}</span>
              <span className="flex min-h-[16px] items-center gap-0.5 text-[11px] font-semibold">{d !== null && d !== 0 && Math.abs(d) < 1000 && <span className={`flex items-center ${(d > 0) !== Boolean(x.low) ? 'text-[#6EE7B7]' : 'text-[#FDA58A]'}`}>{d > 0 ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}<span translate="no">{Math.abs(d)}%</span></span>}</span></button>); })}</div>

          <Advice key={`${set}${example}`} list={found} cube={cube} make={() => brief(cube, r, picks, show)} onShow={(f) => { const w = f.show; if (!w) return; if (w.measure) setMeasure(w.measure); setPicks({ days: w.days ?? null, by: w.dim ? { ...picks.by, [w.dim]: [w.value ?? null] } : picks.by }); }} />

          <div className="mt-3 grid gap-3 lg:grid-cols-2 xl:grid-cols-6">
            {s.charts.map((c, i, all) => { const el = <Instrument key={`${c.kind}${c.dim}`} c={c} cube={cube} picks={picks} m={m} base={base} set={set} tap={tap} setPicks={setPicks} mark={mark} />; const w = (x: ChartSpec) => (x.wide || x.kind === 'river' ? 4 : 2), wide = w(c) === 4; let row = 0; all.slice(0, i).forEach((x) => { row = row + w(x) > 6 ? w(x) : row + w(x); }); /* The last one fills its line. */ const left = i === all.length - 1 ? 6 - (row + w(c) > 6 ? w(c) : row + w(c)) : 0; return <div key={`${set}${c.kind}${c.dim ?? ''}`} className={`obs-in ${glass} ${wide ? 'lg:col-span-2' : ''} ${w(c) + left === 6 ? 'xl:col-span-6' : w(c) + left === 4 ? 'xl:col-span-4' : 'xl:col-span-2'}`} style={{ animationDelay: `${i * 60}ms` }}><p className="mb-3 flex items-baseline justify-between gap-2 text-sm font-semibold"><span>{c.title}</span><span className="text-[11px] font-normal text-[#8FA79C]">{c.kind === 'map' ? null : m.label}</span></p>{el}</div>; })}
          </div>
          <Builder cube={cube} picks={picks} set={set} m={m} tap={tap} first={heard?.by} />
          {cube.cut && <p className="mt-2 px-1 text-xs text-[#F6C9A0]">Very large period: only a part is shown. Choose a shorter one.</p>}
        </>}
    </section>
  );
}
const EXAMPLES: Partial<Record<SetKey, string>> = { trips: 'Lost requests in Akwa by hour', money: 'Failed Orange Money payments by hour', people: 'Sign-ups in the evening', errands: 'Market baskets on Saturday', shops: 'Sales by shop last week', complaints: 'Payment complaints by priority', payouts: 'Hours to pay by operator', offers: 'Cost of the offers by service' };

/** Values that have an order of their own. */
const ORDER: Record<string, string[]> = { rides: ['0', '1', '2-5', '6-20', '20+'], stars: ['5', '4', '3', '2', '1'], expiry: ['Expired', 'Within 30 days', 'Within 90 days', 'Later', 'No date'], delay: ['Waiting', 'Under 4 hours', 'Same day', 'More than a day'], seen: ['This week', 'This month', 'Asleep', 'Never travelled'], priority: ['urgent', 'high', 'normal', 'low', 'Not sorted'], severity: ['critical', 'high', 'medium', 'low'] };

function Instrument({ c, cube, picks, m, base, set, tap, setPicks, mark }: { c: ChartSpec; cube: Cube; picks: Picks; m: Measure; base: Measure; set: SetKey; tap: (d: string, v: Cell) => void; setPicks: (f: (p: Picks) => Picks) => void; mark: (d: string, v: Cell) => { label: string; name?: boolean } }): ReactNode {
  const r = useMemo(() => reader(cube), [cube]), fmt = (v: number | null) => show(m, v), full = (v: number | null) => show(m, v);
  const dim = c.kind === 'river' ? 'day' : c.kind === 'dial' ? 'hour' : c.dim ?? '';
  const list = useMemo(() => (c.kind === 'week' || c.kind === 'flow' ? [] : groups(cube, r, picks, dim)), [cube, r, picks, dim, c.kind]);
  const pair = useMemo(() => (c.kind === 'week' ? cross(cube, r, picks, 'dow', 'hour', ['dow', 'hour']) : c.kind === 'flow' ? cross(cube, r, picks, c.dim!, c.to!, [c.dim!, c.to!]) : null), [cube, r, picks, c]);
  if (c.kind === 'river') {
    const now = Array<number | null>(cube.days).fill(null), before = [...now]; for (const g of list) if (g.key !== null) { now[Number(g.key)] = m.of(g.now); before[Number(g.key)] = m.of(g.before); }
    return <River now={now.map((v) => (v === null && !m.needs ? 0 : v))} before={before} date={(i) => dateAt(cube, i)} fmt={full} picked={picks.days} onPick={(v) => setPicks((p) => ({ ...p, days: v }))} />;
  }
  if (c.kind === 'dial') { const at = (k: 'now' | 'before') => { const a = Array<number | null>(24).fill(0); list.forEach((g) => { if (g.key !== null) a[Number(g.key)] = m.of(g[k]); }); return a; }; return <Dial now={at('now')} before={at('before')} fmt={fmt} picked={(picks.by.hour ?? []) as number[]} onPick={(h) => setPicks((p) => ({ ...p, by: { ...p.by, hour: h } }))} nowHour={new Date().getHours() + new Date().getMinutes() / 60} />; }
  if (c.kind === 'week') { const max = Math.max(1e-9, ...[...pair!.values()].map((x) => m.of(x.now) ?? 0)); return <Week at={(d, h) => { const x = pair!.get(`${d}\u0001${h}`); return x ? m.of(x.now) : null; }} max={max} fmt={fmt} picked={{ dow: picks.by.dow ?? [], hour: picks.by.hour ?? [] }} onPick={(d, h) => setPicks((p) => { const same = p.by.dow?.length === 1 && p.by.dow[0] === d && p.by.hour?.length === 1 && p.by.hour[0] === h; return { ...p, by: { ...p.by, dow: same ? [] : [d], hour: same ? [] : [h] } }; })} />; }
  if (c.kind === 'flow') { const use = m.needs ? base : m; return <Flow links={[...pair!.values()].map((x) => ({ a: x.a, b: x.b, v: use.of(x.now) ?? 0 })).filter((x) => x.v > 0)} sayA={(v) => mark(c.dim!, v)} sayB={(v) => mark(c.to!, v)} fmt={(v) => show(use, v)} pickedA={picks.by[c.dim!] ?? []} pickedB={picks.by[c.to!] ?? []} onA={(v) => tap(c.dim!, v)} onB={(v) => tap(c.to!, v)} />; }
  const order = ORDER[dim], marks: Mark[] = list.filter((g) => (base.of(g.now) ?? 0) > 0 || (m.of(g.now) ?? 0) > 0).filter((g) => !(g.key === null && ['reason', 'failure'].includes(dim))).map((g) => ({ key: g.key, ...mark(dim, g.key), now: m.of(g.now), before: m.of(g.before), size: base.of(g.now) ?? 0, raw: g })).sort((a, b) => (order ? order.indexOf(String(a.key)) - order.indexOf(String(b.key)) : (b.now ?? -1) - (a.now ?? -1)));
  if (!marks.length) return <p className="py-10 text-center text-sm text-[#8FA79C]">Nothing in this selection.</p>;
  if (c.kind === 'ring') return <Ring marks={m.needs ? marks.map((x) => ({ ...x, now: x.size })) : marks} fmt={(v) => show(m.needs ? base : m, v).replace(` ${currency().symbol}`, '')} picked={picks.by[dim] ?? []} onPick={(v) => tap(dim, v)} />;
  if (c.kind === 'map') { const rate = m.needs ? m : SETS[set].measures.find((x) => x.needs && x.key !== 'avg') ?? SETS[set].measures.find((x) => x.needs) ?? m; return <Sky marks={marks} x={(q) => base.of(q.raw.now)} y={(q) => rate.of(q.raw.now)} fx={(v) => show(base, v)} fy={(v) => show(rate, v)} nameX={translate(base.label)} nameY={translate(rate.label)} low={rate.low} picked={picks.by[dim] ?? []} onPick={(v) => tap(dim, v)} />; }
  return <Bars marks={marks} fmt={fmt} picked={picks.by[dim] ?? []} onPick={(v) => tap(dim, v)} low={m.low} />;
}

/** One's own chart: rows, columns, measure. */
function Builder({ cube, picks, set, m, tap, first }: { cube: Cube; picks: Picks; set: SetKey; m: Measure; tap: (d: string, v: Cell) => void; first?: string }) {
  const s = SETS[set], r = useMemo(() => reader(cube), [cube]), dims = [...cube.dims.filter((d) => d !== 'day'), ...(r.timed ? ['dow'] : [])], pick = s.charts.map((c) => c.dim).filter(Boolean) as string[];
  const [a, setA] = useState(pick[0] ?? dims[0]), [b, setB] = useState(dims.includes('hour') ? 'dow' : pick[1] ?? dims[1]), [open, setOpen] = useState(false);
  useEffect(() => { if (first && first !== 'day') { setA((x) => (x === first ? dims.find((d) => d !== first && d !== 'hour') ?? x : x)); setB(first); setOpen(true); } /* only a new question */ // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first]);
  const by = dims.includes(b) ? b : dims.find((d) => d !== a) ?? a, data = useMemo(() => (open ? cross(cube, r, picks, a, by) : null), [open, cube, r, picks, a, by]);
  const tops = (k: 'a' | 'b', dim: string, n: number) => { const t = new Map<Cell, number>(); data?.forEach((x) => t.set(x[k], (t.get(x[k]) ?? 0) + (x.now[cube.meas[0]] ?? 0))); const l = [...t.entries()].filter(([v]) => v !== null).sort((x, y) => y[1] - x[1]).slice(0, n).map(([v]) => v); return ['hour', 'dow', 'stars'].includes(dim) ? l.sort((x, y) => Number(x) - Number(y)) : l; };
  const box = (label: string, v: string, set2: (x: string) => void, other: string) => <label className="min-w-0 flex-1"><span className="mb-1 block text-xs text-[#A9BDB3]">{label}</span><select value={v} onChange={(e) => set2(e.target.value)} className="min-h-[44px] w-full rounded-xl bg-white/10 px-3 text-sm font-semibold text-white outline-none [&>option]:bg-[#12271F]">{dims.filter((d) => d !== other).map((d) => <option key={d} value={d}>{s.dims[d] ?? d}</option>)}</select></label>;
  const name = (d: string) => (v: Cell) => ({ label: say(d, v), name: v !== 'Elsewhere' && v !== 'Not known' && isName(set, d) });
  return (
    <div className={`mt-3 ${glass}`}>
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex min-h-[44px] w-full items-center gap-2.5 text-left"><SlidersHorizontal size={17} className="shrink-0 text-[#E9C46A]" /><span className="min-w-0 flex-1"><span className="block text-sm font-semibold">Build your own table</span><span className="block text-xs text-[#A9BDB3]">Cross two things, tap a square to go deeper</span></span><ChevronDown size={18} className={`shrink-0 transition ${open ? 'rotate-180' : ''}`} /></button>
      {open && data && <><div className="my-3 flex gap-2.5">{box('Rows', a, setA, by)}{box('Columns', by, setB, a)}</div>
        <Squares rows={tops('a', a, 12)} cols={tops('b', by, by === 'hour' ? 24 : 8)} at={(x, y) => { const g = data.get(`${x}\u0001${y}`); return g ? m.of(g.now) : null; }} max={Math.max(1e-9, ...[...data.values()].map((x) => m.of(x.now) ?? 0))} fmt={(v) => show(m, v).replace(` ${currency().symbol}`, '')} sayR={name(a)} sayC={name(by)} onPick={(x, y) => { tap(a, x); tap(by, y); }} /></>}
    </div>
  );
}

interface AiInsight { title: string; detail: string; action: string; tone: 'good' | 'watch' | 'risk' }
const DOT = { good: 'bg-[#34D399]', watch: 'bg-[#E9C46A]', risk: 'bg-[#F0845C]' };
/** What to improve. The rules work alone; the AI, when its key is set, reads the same totals. */
function Advice({ list, cube, make, onShow }: { list: Finding[]; cube: Cube; make: () => unknown; onShow: (f: Finding) => void }) {
  const [ai, setAi] = useState<{ insights: AiInsight[]; model: string } | null>(null), [busy, setBusy] = useState(false);
  const go = async () => { setBusy(true); const { data, error } = await supabase.functions.invoke('admin-insights', { body: { summary: make(), lang: language() } }); setBusy(false); setAi(error || !data ? { insights: [], model: 'none' } : (data as { insights: AiInsight[]; model: string })); };
  return (
    <div className={`mt-3 ${glass}`}>
      <div className="flex items-center gap-2.5"><Lightbulb size={18} className="shrink-0 text-[#E9C46A]" /><p className="min-w-0 flex-1 text-sm font-semibold">What to improve</p>
        <button type="button" onClick={() => void go()} disabled={busy || cube.rows.length === 0} className="flex min-h-[40px] items-center gap-1.5 rounded-full bg-white/10 px-3.5 text-xs font-semibold hover:bg-white/15 disabled:opacity-50">{busy ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} className="text-[#E9C46A]" />}<span>Ask the AI</span></button></div>
      {list.length === 0 && <p className="mt-2 text-[13px] text-[#A9BDB3]">Nothing stands out in this selection.</p>}
      <ul className="no-scrollbar -mx-4 mt-2 flex snap-x scroll-px-4 gap-2.5 overflow-x-auto px-4 pb-1 pt-1 sm:-mx-5 sm:px-5">{list.map((f) => (
        <li key={f.id} className="w-[258px] shrink-0 snap-start"><button type="button" onClick={() => onShow(f)} className="flex h-full w-full flex-col rounded-2xl bg-white/[0.06] p-3.5 text-left ring-1 ring-white/10 transition hover:bg-white/10">
          <span className="flex items-start gap-2"><i className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${DOT[f.tone]}`} /><span className="min-w-0">{f.name && <span className="block truncate text-xs font-semibold text-[#E9C46A]">{f.name}</span>}<span className="block text-sm font-semibold leading-snug">{f.title}</span></span></span>
          <span className="mt-1.5 block text-xs text-[#A9BDB3]">{f.detail}</span><span className="mt-2 block text-[13px] leading-snug text-[#D5E5DD]">{f.action}</span><span className="mt-auto block pt-2.5 text-xs font-semibold text-[#6EE7B7]">Show me</span></button></li>))}</ul>
      {ai && <div className="mt-3 border-t border-white/10 pt-3">{ai.model === 'rules' || ai.model === 'none' ? <p className="text-xs text-[#F6C9A0]">{ai.model === 'none' ? 'The AI did not answer. The recommendations above do not need it.' : 'The AI is not connected yet: it needs its key in Supabase. The recommendations above are worked out by the app.'}</p>
        : <ul className="grid gap-2.5 md:grid-cols-2">{ai.insights.map((i) => <li key={i.title} className="rounded-2xl bg-[#19A97B]/15 p-3.5 ring-1 ring-[#34D399]/30"><p className="flex items-start gap-2 text-sm font-semibold"><i className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${DOT[i.tone]}`} /><span translate="no">{i.title}</span></p><p translate="no" className="mt-1 text-xs text-[#A9BDB3]">{i.detail}</p><p translate="no" className="mt-1.5 text-[13px] text-[#D5E5DD]">{i.action}</p></li>)}<li className="self-end text-[11px] text-[#8FA79C]">{`Written by AI (${ai.model}). Check before acting.`}</li></ul>}</div>}
    </div>
  );
}
