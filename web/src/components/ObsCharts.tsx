// The instruments of the observatory. One hand is enough: tap a value, slide over the days or around the clock,
// and every other instrument answers. Green is the measure, gold is what was chosen, the thin line is the past.
import { useMemo, useRef, useState, type ReactNode } from 'react';
import type { Cell, Group } from '@/lib/cube';

export const HUES = ['#19A97B', '#C98A12', '#4B8BF4', '#E0603F', '#9B73F0', '#2FA3B5'];
const G = '#19A97B', GOLD = '#E9C46A', MUTE = '#8FA79C', LINE = 'rgba(255,255,255,.09)';
export interface Mark { key: Cell; label: string; name?: boolean; now: number | null; before: number | null; size: number; raw: Group }
type Fmt = (v: number | null) => string;
const top = (v: (number | null)[]) => Math.max(1e-9, ...v.map((x) => x ?? 0));
const Say = ({ m }: { m: { label: string; name?: boolean } }) => (m.name ? <span translate="no">{m.label}</span> : <span>{m.label}</span>);


/** The days: slide to keep a period, the past runs behind as a thin line. */
export function River({ now, before, date, fmt, picked, onPick }: { now: (number | null)[]; before: (number | null)[]; date: (i: number) => Date; fmt: Fmt; picked: [number, number] | null; onPick: (v: [number, number] | null) => void }) {
  const box = useRef<HTMLDivElement>(null), from = useRef<number | null>(null);
  const [at, setAt] = useState<number | null>(null), [draft, setDraft] = useState<[number, number] | null>(null);
  const n = now.length, W = 1000, H = 200, max = top([...now, ...before]) * 1.12, x = (i: number) => (n <= 1 ? W / 2 : (i / (n - 1)) * W), y = (v: number | null) => H - ((v ?? 0) / max) * H;
  const path = (v: (number | null)[]) => v.map((q, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(q).toFixed(1)}`).join('');
  const where = (e: React.PointerEvent) => { const b = box.current!.getBoundingClientRect(); return Math.max(0, Math.min(n - 1, Math.round(((e.clientX - b.left) / b.width) * (n - 1)))); };
  const span = draft ?? picked, day = (i: number) => date(i).toLocaleDateString([], { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const total = (a: number, b: number) => now.slice(a, b + 1);
  return (
    <div>
      <div ref={box} className="relative h-[190px] cursor-crosshair select-none lg:h-[250px]" style={{ touchAction: 'pan-y' }}
        onPointerDown={(e) => { from.current = where(e); setDraft(null); setAt(where(e)); try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* not held */ } }}
        onPointerMove={(e) => { const i = where(e); setAt(i); if (from.current !== null && i !== from.current) setDraft([Math.min(from.current, i), Math.max(from.current, i)]); }}
        onPointerUp={() => { if (draft) onPick(draft); else if (from.current !== null && picked) onPick(null); from.current = null; setDraft(null); }} onPointerCancel={() => { from.current = null; setDraft(null); }} onPointerLeave={() => { if (from.current === null) setAt(null); }}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-full w-full overflow-visible" role="img" aria-label="Over time">
          <defs><linearGradient id="obs-river" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={G} stopOpacity=".5" /><stop offset="1" stopColor={G} stopOpacity="0" /></linearGradient></defs>
          {[0.25, 0.5, 0.75].map((k) => <line key={k} x1="0" x2={W} y1={H * k} y2={H * k} stroke={LINE} vectorEffect="non-scaling-stroke" />)}
          {span && <rect x={x(span[0])} width={Math.max(3, x(span[1]) - x(span[0]))} y="0" height={H} fill={GOLD} opacity=".13" />}
          <path d={`${path(now)}L${x(n - 1)} ${H}L${x(0)} ${H}Z`} fill="url(#obs-river)" className="obs-rise" />
          <path d={path(before)} fill="none" stroke={MUTE} strokeWidth="1.4" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" opacity=".8" />
          <path d={path(now)} fill="none" stroke="#34D399" strokeWidth="2.4" strokeLinejoin="round" vectorEffect="non-scaling-stroke" pathLength={1} className="obs-draw" />
          {span && [span[0], span[1]].map((i, k) => <line key={k} x1={x(i)} x2={x(i)} y1="0" y2={H} stroke={GOLD} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />)}
          {at !== null && <line x1={x(at)} x2={x(at)} y1="0" y2={H} stroke="#fff" opacity=".4" vectorEffect="non-scaling-stroke" />}
        </svg>
        {at !== null && <span className="pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_0_0_5px_rgba(52,211,153,.3)]" style={{ left: `${n <= 1 ? 50 : (at / (n - 1)) * 100}%`, top: `${(y(now[at]) / H) * 100}%` }} />}
      </div>
      <div className="mt-2 flex items-center justify-between gap-3 text-[11px] text-[#8FA79C]"><span translate="no">{day(0)}</span>
        <span className="min-h-[18px] text-center text-xs text-white">{draft ? <span translate="no">{day(draft[0])} – {day(draft[1])}</span> : at !== null ? <span translate="no">{date(at).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })} · <b>{fmt(now[at])}</b> <i className="not-italic text-[#8FA79C]">({fmt(before[at])})</i></span> : picked ? <span translate="no" className="text-[#E9C46A]">{day(picked[0])} – {day(picked[1])}</span> : <span className="text-[#8FA79C]">Slide to keep a period</span>}</span>
        <span translate="no">{day(n - 1)}</span></div>
      <span className="sr-only">{total(0, n - 1).map((v, i) => `${day(i)}: ${fmt(v)}`).join('; ')}</span>
    </div>
  );
}

/** Around the clock: midnight on top. Tap an hour, or slide over several. */
export function Dial({ now, before, fmt, picked, onPick, nowHour }: { now: (number | null)[]; before: (number | null)[]; fmt: Fmt; picked: number[]; onPick: (h: number[]) => void; nowHour?: number }) {
  const ref = useRef<SVGSVGElement>(null), from = useRef<number | null>(null), [draft, setDraft] = useState<number[] | null>(null), [at, setAt] = useState<number | null>(null);
  const max = top([...now, ...before]), R0 = 46, R1 = 128, arc = (h: number, r: number, pad = 0.018) => { const a = (h / 24) * 2 * Math.PI - Math.PI / 2 + pad, b = ((h + 1) / 24) * 2 * Math.PI - Math.PI / 2 - pad; return `M${Math.cos(a) * R0} ${Math.sin(a) * R0}L${Math.cos(a) * r} ${Math.sin(a) * r}A${r} ${r} 0 0 1 ${Math.cos(b) * r} ${Math.sin(b) * r}L${Math.cos(b) * R0} ${Math.sin(b) * R0}A${R0} ${R0} 0 0 0 ${Math.cos(a) * R0} ${Math.sin(a) * R0}Z`; };
  const r = (v: number | null) => R0 + 3 + Math.sqrt(Math.max(0, v ?? 0) / max) * (R1 - R0 - 3);
  const hour = (e: React.PointerEvent) => { const b = ref.current!.getBoundingClientRect(), a = Math.atan2(e.clientY - b.top - b.height / 2, e.clientX - b.left - b.width / 2) + Math.PI / 2; return Math.floor((((a / (2 * Math.PI)) * 24) + 24) % 24); };
  const between = (a: number, b: number) => { const f = (b - a + 24) % 24, out: number[] = []; if (f <= 12) for (let i = 0; i <= f; i++) out.push((a + i) % 24); else for (let i = 0; i <= 24 - f; i++) out.push((b + i) % 24); return out; };
  const on = draft ?? picked, shown = at ?? (on.length === 1 ? on[0] : null);
  return (
    <div className="mx-auto max-w-[290px]">
      <svg ref={ref} viewBox="-150 -150 300 300" className="w-full cursor-pointer select-none" style={{ touchAction: 'pan-y' }} role="img" aria-label="Around the clock"
        onPointerDown={(e) => { from.current = hour(e); setAt(hour(e)); setDraft([hour(e)]); try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* not held */ } }} onPointerMove={(e) => { const h = hour(e); setAt(h); if (from.current !== null) setDraft(between(from.current, h)); }}
        onPointerUp={() => { if (draft) onPick(draft.length === picked.length && draft.every((h) => picked.includes(h)) ? [] : draft); from.current = null; setDraft(null); }} onPointerCancel={() => { from.current = null; setDraft(null); }} onPointerLeave={() => { if (from.current === null) setAt(null); }}>
        <circle r={R1} fill="none" stroke={LINE} /><circle r={(R0 + R1) / 2} fill="none" stroke={LINE} />
        {Array.from({ length: 24 }, (_, h) => <path key={h} d={arc(h, r(now[h]))} fill={on.includes(h) ? GOLD : G} opacity={on.length && !on.includes(h) ? 0.25 : at === h ? 1 : 0.55 + 0.45 * ((now[h] ?? 0) / max)} className="obs-petal" style={{ animationDelay: `${h * 14}ms` }} />)}
        <path d={`${Array.from({ length: 24 }, (_, h) => { const a = ((h + 0.5) / 24) * 2 * Math.PI - Math.PI / 2, q = r(before[h]); return `${h ? 'L' : 'M'}${Math.cos(a) * q} ${Math.sin(a) * q}`; }).join('')}Z`} fill="none" stroke={MUTE} strokeDasharray="2 3" strokeWidth="1.2" />
        {nowHour !== undefined && <line x1="0" y1={-R0} x2="0" y2={-R1 - 6} stroke="#fff" strokeWidth="1.6" transform={`rotate(${(nowHour / 24) * 360})`} />}
        {[0, 6, 12, 18].map((h) => { const a = (h / 24) * 2 * Math.PI - Math.PI / 2; return <text key={h} x={Math.cos(a) * 141} y={Math.sin(a) * 141 + 4} textAnchor="middle" fontSize="11" fill={MUTE}>{h}</text>; })}
        <text y={shown === null ? 4 : -4} textAnchor="middle" fontSize={shown === null ? 11 : 17} fontWeight="700" fill={shown === null ? MUTE : '#fff'}>{shown === null ? '24 h' : `${shown} h`}</text>
        {shown !== null && <text y="14" textAnchor="middle" fontSize="11" fill="#6EE7B7">{fmt(now[shown])}</text>}
      </svg>
      <p className="text-center text-[11px] text-[#8FA79C]">Tap an hour or slide over several</p>
    </div>
  );
}

/** Seven days by twenty-four hours: the shape of a week. */
export function Week({ at, max, fmt, picked, onPick }: { at: (dow: number, h: number) => number | null; max: number; fmt: Fmt; picked: { dow: Cell[]; hour: Cell[] }; onPick: (dow: number, h: number) => void }) {
  const [o, setO] = useState<[number, number] | null>(null), days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], some = picked.dow.length > 0 || picked.hour.length > 0;
  return (
    <div>
      <div className="grid gap-[3px]" style={{ gridTemplateColumns: '30px repeat(24, minmax(0, 1fr))' }} onMouseLeave={() => setO(null)}>
        {days.map((d, i) => [<span key={d} className="self-center text-[11px] text-[#8FA79C]">{d}</span>, ...Array.from({ length: 24 }, (_, h) => {
          const v = at(i + 1, h) ?? 0, on = some && (!picked.dow.length || picked.dow.includes(i + 1)) && (!picked.hour.length || picked.hour.includes(h));
          return <button key={`${d}${h}`} type="button" tabIndex={-1} aria-label={`${h} h: ${fmt(v)}`} onMouseEnter={() => setO([i, h])} onClick={() => { setO([i, h]); onPick(i + 1, h); }} className="h-5 min-w-0 rounded-[4px] transition-transform hover:scale-125 sm:h-6" style={{ background: on ? GOLD : `rgba(52,211,153,${v ? 0.12 + 0.88 * (v / max) : 0.05})`, opacity: some && !on ? 0.35 : 1 }} />;
        })])}
        <span />{Array.from({ length: 24 }, (_, h) => <span key={h} translate="no" className="text-center text-[11px] text-[#8FA79C]">{h % 6 === 0 ? h : ''}</span>)}
      </div>
      <p className="mt-1 min-h-[18px] text-center text-xs text-white">{o ? <><span>{days[o[0]]}</span> <span translate="no">{o[1]} h · <b>{fmt(at(o[0] + 1, o[1]))}</b></span></> : <span className="text-[#8FA79C]">Tap a square to keep this hour of this day</span>}</p>
    </div>
  );
}

const Move = ({ now, before, low }: { now: number | null; before: number | null; low?: boolean }) => { if (!before || now === null) return null; const d = Math.round(((now - before) / Math.abs(before)) * 100); if (!d || Math.abs(d) > 999) return null; return <span translate="no" className={`w-11 shrink-0 text-right text-[11px] font-semibold ${(d > 0) !== Boolean(low) ? 'text-[#6EE7B7]' : 'text-[#FDA58A]'}`}>{d > 0 ? '+' : '−'}{Math.abs(d)}%</span>; };
/** A ranking: tap to keep, tap again to let go. */
export function Bars({ marks, fmt, picked, onPick, low }: { marks: Mark[]; fmt: Fmt; picked: Cell[]; onPick: (k: Cell) => void; low?: boolean }) {
  const [all, setAll] = useState(false), max = top(marks.map((m) => m.now)), list = all ? marks : marks.slice(0, 7);
  return (
    <div className="space-y-1">{list.map((m) => { const on = picked.includes(m.key);
      return <button key={String(m.key)} type="button" onClick={() => onPick(m.key)} aria-pressed={on} className={`group block min-h-[44px] w-full rounded-xl px-2 py-1 text-left transition hover:bg-white/5 ${picked.length && !on ? 'opacity-40' : ''}`}>
        <span className="flex items-baseline justify-between gap-2 text-[13px]"><span className="min-w-0 truncate text-[#E4EDE8]"><Say m={m} /></span><span className="flex shrink-0 items-baseline gap-1"><b translate="no" className="tabular-nums text-white">{fmt(m.now)}</b><Move now={m.now} before={m.before} low={low} /></span></span>
        <span className="relative mt-1 block h-2 overflow-hidden rounded-full bg-white/10"><i className="obs-grow absolute inset-y-0 left-0 rounded-full" style={{ width: `${Math.max(1.5, ((m.now ?? 0) / max) * 100)}%`, background: on ? GOLD : G }} />{m.before ? <i className="absolute inset-y-0 w-[2px] bg-white/70" style={{ left: `${Math.min(99, (m.before / max) * 100)}%` }} /> : null}</span>
      </button>; })}
      {marks.length > 7 && <button type="button" onClick={() => setAll(!all)} className="min-h-[44px] px-2 text-xs font-semibold text-[#6EE7B7]">{all ? 'Show less' : `Show all ${marks.length}`}</button>}
    </div>
  );
}

/** Shares of a whole. */
export function Ring({ marks, fmt, picked, onPick }: { marks: Mark[]; fmt: Fmt; picked: Cell[]; onPick: (k: Cell) => void }) {
  const five = marks.filter((m) => (m.now ?? 0) > 0), list = five.slice(0, 5), rest = five.slice(5).reduce((s, m) => s + (m.now ?? 0), 0), sum = five.reduce((s, m) => s + (m.now ?? 0), 0) || 1, R = 52, C = 2 * Math.PI * R; let go = 0;
  const main = picked.length === 1 ? list.find((m) => m.key === picked[0]) : list[0];
  return (
    <div className="flex items-center gap-4">
      <svg viewBox="-70 -70 140 140" className="w-[128px] shrink-0" role="img" aria-label="Shares">
        {[...list.map((m, i) => ({ v: m.now ?? 0, c: HUES[i], m })), ...(rest ? [{ v: rest, c: '#5C7268', m: null }] : [])].map((s, i) => { const len = (s.v / sum) * C, el = <circle key={i} r={R} fill="none" stroke={s.m && picked.includes(s.m.key) ? GOLD : s.c} strokeWidth="17" strokeDasharray={`${Math.max(0.1, len - 2.5)} ${C}`} strokeDashoffset={-go} transform="rotate(-90)" opacity={picked.length && !(s.m && picked.includes(s.m.key)) ? 0.3 : 1} className="cursor-pointer transition-opacity" onClick={() => s.m && onPick(s.m.key)} />; go += len; return el; })}
        <text textAnchor="middle" y="3" fontSize="19" fontWeight="700" fill="#fff">{main ? `${Math.round(((main.now ?? 0) / sum) * 100)}%` : '–'}</text>
      </svg>
      <div className="min-w-0 flex-1">{list.map((m, i) => <button key={String(m.key)} type="button" onClick={() => onPick(m.key)} aria-pressed={picked.includes(m.key)} className={`flex min-h-[36px] w-full items-center gap-2 rounded-lg px-1.5 text-left text-[13px] hover:bg-white/5 ${picked.length && !picked.includes(m.key) ? 'opacity-40' : ''}`}><i className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: picked.includes(m.key) ? GOLD : HUES[i] }} /><span className="min-w-0 flex-1 truncate text-[#E4EDE8]"><Say m={m} /></span><span translate="no" className="shrink-0 text-xs font-semibold tabular-nums text-white">{fmt(m.now)}</span></button>)}{rest > 0 && <p className="px-1.5 text-xs text-[#8FA79C]"><span>Others</span> <span translate="no">{fmt(rest)}</span></p>}</div>
    </div>
  );
}

/** Rivers between two columns: from where to where, who sends to whom. */
export function Flow({ links, sayA, sayB, fmt, pickedA, pickedB, onA, onB }: { links: { a: Cell; b: Cell; v: number }[]; sayA: (c: Cell) => { label: string; name?: boolean }; sayB: (c: Cell) => { label: string; name?: boolean }; fmt: Fmt; pickedA: Cell[]; pickedB: Cell[]; onA: (c: Cell) => void; onB: (c: Cell) => void }) {
  const [hot, setHot] = useState<string | null>(null);
  const plan = useMemo(() => {
    const side = (k: 'a' | 'b') => { const m = new Map<Cell, number>(); links.forEach((l) => m.set(l[k], (m.get(l[k]) ?? 0) + l.v)); return [...m.entries()].sort((x, y) => y[1] - x[1]).slice(0, 7); };
    const A = side('a'), B = side('b'), H = 360, gap = 6, keep = links.filter((l) => A.some(([k]) => k === l.a) && B.some(([k]) => k === l.b));
    const lay = (list: [Cell, number][], k: 'a' | 'b') => { const sums = list.map(([c]) => keep.filter((l) => l[k] === c).reduce((s, l) => s + l.v, 0)), all = sums.reduce((s, v) => s + v, 0) || 1, least = 20, room = H - gap * (list.length - 1) - least * list.length; let y = 0; return new Map(list.map(([c], i) => { const h = least + (sums[i] / all) * room, o = { y, h, used: 0, v: sums[i], k: h / (sums[i] || 1) }; y += h + gap; return [c, o]; })); };
    const a = lay(A, 'a'), b = lay(B, 'b');
    const order = [...keep].sort((x, y) => (a.get(x.a)!.y - a.get(y.a)!.y) || (b.get(x.b)!.y - b.get(y.b)!.y));
    const bands = order.map((l) => { const s = a.get(l.a)!, t = b.get(l.b)!, h1 = l.v * s.k, h2 = l.v * t.k, y1 = s.y + s.used, y2 = t.y + t.used; s.used += h1; t.used += h2; return { ...l, d: `M0 ${y1}C100 ${y1} 100 ${y2} 200 ${y2}L200 ${y2 + h2}C100 ${y2 + h2} 100 ${y1 + h1} 0 ${y1 + h1}Z`, i: A.findIndex(([k]) => k === l.a) }; });
    return { a, b, bands, H };
  }, [links]);
  const lit = (l: { a: Cell; b: Cell }) => (hot ? hot === `a${l.a}` || hot === `b${l.b}` || hot === `${l.a}>${l.b}` : (!pickedA.length || pickedA.includes(l.a)) && (!pickedB.length || pickedB.includes(l.b)));
  const col = (m: typeof plan.a, right: boolean, picked: Cell[], say: typeof sayA, on: (c: Cell) => void) => <div className="relative w-[92px] shrink-0 sm:w-[132px]" style={{ height: plan.H }}>{[...m.entries()].map(([c, o]) => <button key={String(c)} type="button" onClick={() => on(c)} onMouseEnter={() => setHot(`${right ? 'b' : 'a'}${c}`)} onMouseLeave={() => setHot(null)} aria-pressed={picked.includes(c)} style={{ top: o.y + o.h / 2 }} className={`absolute ${right ? 'left-0 text-left' : 'right-0 text-right'} w-full -translate-y-1/2 rounded-md px-1.5 py-1 text-xs leading-tight hover:bg-white/10 ${picked.includes(c) ? 'text-[#E9C46A]' : 'text-[#E4EDE8]'}`}><span className="block truncate"><Say m={say(c)} /></span>{o.h > 26 && <span translate="no" className="block text-[11px] text-[#8FA79C]">{fmt(o.v)}</span>}</button>)}</div>;
  if (!plan.bands.length) return <p className="py-10 text-center text-sm text-[#8FA79C]">Nothing in this selection.</p>;
  return (
    <div className="flex items-stretch gap-2">{col(plan.a, false, pickedA, sayA, onA)}
      <svg viewBox={`0 0 200 ${plan.H}`} preserveAspectRatio="none" className="min-w-0 flex-1" style={{ height: plan.H }} role="img" aria-label="From where to where">{plan.bands.map((l) => <path key={`${l.a}>${l.b}`} d={l.d} fill={HUES[l.i % 6]} opacity={lit(l) ? 0.62 : 0.08} className="obs-band cursor-pointer" onMouseEnter={() => setHot(`${l.a}>${l.b}`)} onMouseLeave={() => setHot(null)} onClick={() => { onA(l.a); }} />)}</svg>
      {col(plan.b, true, pickedB, sayB, onB)}</div>
  );
}

/** Two measures at once: far right is big, high is good. The outliers show themselves. */
export function Sky({ marks, x, y, fx, fy, nameX, nameY, low, picked, onPick }: { marks: Mark[]; x: (m: Mark) => number | null; y: (m: Mark) => number | null; fx: Fmt; fy: Fmt; nameX: string; nameY: string; low?: boolean; picked: Cell[]; onPick: (k: Cell) => void }) {
  const [at, setAt] = useState<Cell | undefined>(undefined);
  const p = marks.map((m) => ({ m, a: x(m), b: y(m) })).filter((q) => q.a !== null && q.b !== null && (q.a as number) > 0) as { m: Mark; a: number; b: number }[];
  p.sort((q, z) => z.a - q.a); const some = p[0]?.a ?? 0; for (let i = p.length - 1; i > 1; i--) if (p[i].a < some * 0.02) p.splice(i, 1); // too few to say anything
  if (p.length < 2) return <p className="py-10 text-center text-sm text-[#8FA79C]">Two values are needed to compare.</p>;
  const ax = top(p.map((q) => q.a)), lo = Math.min(...p.map((q) => q.b)), hi = Math.max(...p.map((q) => q.b)), pad = (hi - lo || Math.abs(hi) || 1) * 0.22, w = p.reduce((s, q) => s + q.a, 0), mean = p.reduce((s, q) => s + q.b * q.a, 0) / w;
  const X = (v: number) => 34 + Math.sqrt(v / ax) * 250, Y = (v: number) => { const k = (v - lo + pad) / (hi - lo + 2 * pad); return 14 + (low ? k : 1 - k) * 176; }, seen = p.find((q) => q.m.key === at) ?? (picked.length === 1 ? p.find((q) => q.m.key === picked[0]) : undefined);
  // A name is written where it covers no other: beside its bubble, or a little above or below.
  const put: [number, number, number, number][] = p.map((q) => [X(q.a) - 6 - Math.sqrt(q.a / ax) * 15, Y(q.b) - 8, 12 + Math.sqrt(q.a / ax) * 30, 16]), names = p.map((q) => { const t = q.m.label.length > 17 ? `${q.m.label.slice(0, 16)}…` : q.m.label, w = t.length * 6, r = 6 + Math.sqrt(q.a / ax) * 15; for (const [dx, dy, end] of [[r + 4, 4, 0], [-r - 4, 4, 1], [r - 2, -r, 0], [r - 2, r + 10, 0], [-r + 2, -r, 1], [-r + 2, r + 10, 1], [r + 4, -r - 14, 0], [r + 4, r + 24, 0]] as const) { const x0 = X(q.a) + dx - (end ? w : 0), y0 = Y(q.b) + dy - 9; if (x0 < 26 || x0 + w > 314 || y0 < 4 || y0 > 180 || put.some(([a, b, c, d], i) => p[i]?.m.key !== q.m.key && x0 < a + c && x0 + w > a && y0 < b + d && y0 + 12 > b)) continue; put.push([x0, y0, w, 12]); return { t, x: X(q.a) + dx, y: Y(q.b) + dy, end }; } return null; });
  return (
    <div>
      <svg viewBox="0 0 320 212" className="w-full overflow-visible" role="img" aria-label={`${nameX}, ${nameY}`} onMouseLeave={() => setAt(undefined)}>
        <rect x="24" y="4" width="290" height="188" rx="12" fill="rgba(255,255,255,.03)" />
        <line x1="24" x2="314" y1={Y(mean)} y2={Y(mean)} stroke={MUTE} strokeDasharray="3 4" /><text x="310" y={Y(mean) - 4} textAnchor="end" fontSize="11" fill={MUTE}>{fy(mean)}</text>
        {p.map((q, i) => { const on = picked.includes(q.m.key), bad = low ? q.b > mean * 1.15 : q.b < mean * 0.85, r = 6 + Math.sqrt(q.a / ax) * 15; return <g key={String(q.m.key)} className="cursor-pointer" onMouseEnter={() => setAt(q.m.key)} onClick={() => { setAt(q.m.key); onPick(q.m.key); }} opacity={picked.length && !on ? 0.3 : 1}>
          <circle cx={X(q.a)} cy={Y(q.b)} r={r + 7} fill={on ? GOLD : bad ? '#E0603F' : G} opacity=".14" className="obs-breathe" style={{ animationDelay: `${i * 230}ms` }} /><circle cx={X(q.a)} cy={Y(q.b)} r={r} fill={on ? GOLD : bad ? '#E0603F' : G} stroke="#0B1A15" strokeWidth="2" />
          {names[i] && <text x={names[i]!.x} y={names[i]!.y} textAnchor={names[i]!.end ? 'end' : 'start'} fontSize="11" fill="#E4EDE8">{names[i]!.t}</text>}</g>; })}
        <text x="314" y="207" textAnchor="end" fontSize="11" fill={MUTE}>{`${nameX} →`}</text><text x="24" y="207" fontSize="11" fill={MUTE}>{`↑ ${nameY.length > 24 ? `${nameY.slice(0, 23)}…` : nameY}`}</text>
      </svg>
      <p className="mt-1 min-h-[18px] text-center text-xs text-white">{seen ? <><b><Say m={seen.m} /></b> <span translate="no">· {fx(seen.a)} · {fy(seen.b)}</span></> : <span className="text-[#8FA79C]">Higher is better. Orange: worse than the average</span>}</p>
    </div>
  );
}

/** Any two dimensions: the square darkens with the measure. */
export function Squares({ rows, cols, at, max, fmt, sayR, sayC, onPick }: { rows: Cell[]; cols: Cell[]; at: (r: Cell, c: Cell) => number | null; max: number; fmt: Fmt; sayR: (c: Cell) => { label: string; name?: boolean }; sayC: (c: Cell) => { label: string; name?: boolean }; onPick: (r: Cell, c: Cell) => void }) {
  return (
    <div className="overflow-x-auto"><table className="w-full border-separate border-spacing-[3px] text-xs"><thead><tr><th />{cols.map((c) => <th key={String(c)} className="max-w-[90px] truncate px-1 pb-1 font-normal text-[#8FA79C]"><Say m={sayC(c)} /></th>)}</tr></thead>
      <tbody>{rows.map((r) => <tr key={String(r)}><th className="max-w-[120px] truncate pr-2 text-left font-normal text-[#E4EDE8]"><Say m={sayR(r)} /></th>{cols.map((c) => { const v = at(r, c); return <td key={String(c)} className="p-0"><button type="button" onClick={() => onPick(r, c)} translate="no" className="h-10 w-full min-w-[46px] rounded-lg px-1 text-[11px] font-semibold tabular-nums transition hover:ring-2 hover:ring-[#E9C46A]" style={{ background: `rgba(52,211,153,${v ? 0.1 + 0.9 * (v / max) : 0.04})`, color: v && v / max > 0.55 ? '#06140F' : '#E4EDE8' }}>{v === null ? '' : fmt(v)}</button></td>; })}</tr>)}</tbody></table></div>
  );
}

