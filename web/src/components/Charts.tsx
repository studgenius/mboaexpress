// Small dependency-free SVG charts for the admin dashboard.
// One series per chart, one axis, thin marks, recessive grid, hover tooltip.
import { useMemo, useRef, useState } from 'react';

// They follow the night colours (index.css).
const INK = 'var(--mbx-ink, #0F172A)';
const MUTED = '#94A3B8';
const GRID = 'var(--mbx-grid, #EEF2F6)';
const SERIES = '#047857';

const compact = (v: number) => (Math.abs(v) >= 1_000_000 ? `${(v / 1_000_000).toFixed(1)}M` : Math.abs(v) >= 1000 ? `${Math.round(v / 1000)}k` : String(Math.round(v)));
function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= v) ?? v;
}

interface Point { label: string; value: number; hint?: string }

function Tooltip({ x, y, width, children }: { x: number; y: number; width: number; children: React.ReactNode }) {
  const left = Math.min(Math.max(x, 70), width - 70);
  return (
    <div className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-lg bg-[#0F172A] px-2.5 py-1.5 text-[12px] font-medium text-white shadow-lg" style={{ left, top: y - 8 }}>
      {children}
    </div>
  );
}

/** Line with a soft area, for a measure over days. */
export function LineChart({ data, format = compact, height = 200, label }: { data: Point[]; format?: (v: number) => string; height?: number; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const W = 640, H = height, L = 40, R = 8, T = 10, B = 24;
  const max = niceMax(Math.max(0, ...data.map((d) => d.value)));
  const x = (i: number) => L + (data.length <= 1 ? 0 : (i / (data.length - 1)) * (W - L - R));
  const y = (v: number) => T + (1 - v / max) * (H - T - B);
  const path = data.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(d.value).toFixed(1)}`).join(' ');
  const area = data.length ? `${path} L${x(data.length - 1)},${y(0)} L${x(0)},${y(0)} Z` : '';
  const ticks = [0, 0.5, 1].map((f) => f * max);
  const step = Math.max(1, Math.ceil(data.length / 6));

  const onMove = (e: React.MouseEvent) => {
    const box = ref.current?.getBoundingClientRect();
    if (!box || data.length === 0) return;
    const px = ((e.clientX - box.left) / box.width) * W;
    const i = Math.round(((px - L) / (W - L - R)) * (data.length - 1));
    setHover(Math.max(0, Math.min(data.length - 1, i)));
  };
  const box = ref.current?.getBoundingClientRect();
  const scale = box ? box.width / W : 1;

  return (
    <div ref={ref} className="relative" onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={label}>
        {ticks.map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke={GRID} /><text x={L - 6} y={y(t) + 3} textAnchor="end" fontSize="11" fill={MUTED}>{format(t)}</text></g>)}
        {data.map((d, i) => (i % step === 0 || i === data.length - 1) && <text key={i} x={x(i)} y={H - 6} textAnchor="middle" fontSize="11" fill={MUTED}>{d.label}</text>)}
        <path d={area} fill={SERIES} opacity="0.08" />
        <path d={path} fill="none" stroke={SERIES} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
        {hover !== null && data[hover] && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} stroke={MUTED} strokeDasharray="3 3" />
            <circle cx={x(hover)} cy={y(data[hover].value)} r="4.5" fill={SERIES} stroke="#fff" strokeWidth="2" />
          </g>
        )}
      </svg>
      {hover !== null && data[hover] && (
        <Tooltip x={x(hover) * scale} y={y(data[hover].value) * scale} width={box?.width ?? W}>
          <span className="block text-[#CBD5E1]">{data[hover].hint ?? data[hover].label}</span>{format(data[hover].value)}
        </Tooltip>
      )}
    </div>
  );
}

/** Vertical bars, for counts per day or per hour. */
export function BarChart({ data, format = compact, height = 180, label, highlightMax = false }: { data: Point[]; format?: (v: number) => string; height?: number; label: string; highlightMax?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const W = 640, H = height, L = 32, R = 4, T = 10, B = 22;
  const max = niceMax(Math.max(0, ...data.map((d) => d.value)));
  const slot = (W - L - R) / Math.max(1, data.length);
  const bw = Math.max(2, slot - 2);
  const y = (v: number) => T + (1 - v / max) * (H - T - B);
  const top = useMemo(() => Math.max(...data.map((d) => d.value)), [data]);
  const step = Math.max(1, Math.ceil(data.length / 8));
  const box = ref.current?.getBoundingClientRect();
  const scale = box ? box.width / W : 1;

  return (
    <div ref={ref} className="relative" onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={label}>
        {[0, 0.5, 1].map((f) => <g key={f}><line x1={L} x2={W - R} y1={y(f * max)} y2={y(f * max)} stroke={GRID} /><text x={L - 5} y={y(f * max) + 3} textAnchor="end" fontSize="11" fill={MUTED}>{format(f * max)}</text></g>)}
        {data.map((d, i) => {
          const h = Math.max(0, y(0) - y(d.value));
          const x0 = L + i * slot + 1;
          const strong = hover === i || (highlightMax && d.value === top && top > 0);
          return (
            <g key={i} onMouseEnter={() => setHover(i)}>
              <rect x={L + i * slot} y={T} width={slot} height={H - T - B} fill="transparent" />
              {h > 0 && <path d={`M${x0},${y(0)} V${y(d.value) + Math.min(4, h)} q0,-${Math.min(4, h)} ${Math.min(4, bw / 2)},-${Math.min(4, h)} H${x0 + bw - Math.min(4, bw / 2)} q${Math.min(4, bw / 2)},0 ${Math.min(4, bw / 2)},${Math.min(4, h)} V${y(0)} Z`} fill={SERIES} opacity={strong ? 1 : 0.55} />}
              {(i % step === 0) && <text x={x0 + bw / 2} y={H - 6} textAnchor="middle" fontSize="11" fill={MUTED}>{d.label}</text>}
            </g>
          );
        })}
      </svg>
      {hover !== null && data[hover] && (
        <Tooltip x={(L + hover * slot + slot / 2) * scale} y={y(data[hover].value) * scale} width={box?.width ?? W}>
          <span className="block text-[#CBD5E1]">{data[hover].hint ?? data[hover].label}</span>{format(data[hover].value)}
        </Tooltip>
      )}
    </div>
  );
}

/** Ranked horizontal bars with labels and values: shares of a whole. */
export function RankBars({ rows, format = compact, total }: { rows: { label: string; value: number; sub?: string }[]; format?: (v: number) => string; total?: number }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  const sum = total ?? rows.reduce((s, r) => s + r.value, 0);
  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={r.label} title={`${r.label}: ${format(r.value)}`}>
          <div className="flex items-baseline justify-between gap-3 text-xs">
            <span className="min-w-0 truncate font-semibold" style={{ color: INK }}>{r.label}{r.sub && <span className="ml-1.5 font-normal text-[#5B6B82]">{r.sub}</span>}</span>
            <span className="shrink-0 text-[#334155]">{format(r.value)}{sum > 0 && <span className="ml-1 text-[#5B6B82]">· {Math.round((r.value / sum) * 100)}%</span>}</span>
          </div>
          <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-[#F1F5F9]"><div className="h-full rounded-full" style={{ width: `${(r.value / max) * 100}%`, background: SERIES }} /></div>
        </li>
      ))}
    </ul>
  );
}

/** Stacked bars (e.g. security events per day by severity). Segments are
 *  separated by a 2px gap; a legend names each colour; hover shows the split. */
export function StackedBars({ data, keys, height = 190, label }: {
  data: { label: string; hint?: string; values: Record<string, number> }[];
  keys: { key: string; label: string; color: string }[];
  height?: number; label: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const W = 640, H = height, L = 28, R = 4, T = 10, B = 22;
  const totals = data.map((d) => keys.reduce((s, k) => s + (d.values[k.key] ?? 0), 0));
  const max = niceMax(Math.max(1, ...totals));
  const slot = (W - L - R) / Math.max(1, data.length);
  const bw = Math.max(3, Math.min(28, slot - 4));
  const y = (v: number) => T + (1 - v / max) * (H - T - B);
  const step = Math.max(1, Math.ceil(data.length / 8));
  const box = ref.current?.getBoundingClientRect();
  const scale = box ? box.width / W : 1;

  return (
    <div>
      <div ref={ref} className="relative" onMouseLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={label}>
          {[0, 0.5, 1].map((f) => <g key={f}><line x1={L} x2={W - R} y1={y(f * max)} y2={y(f * max)} stroke={GRID} /><text x={L - 5} y={y(f * max) + 3} textAnchor="end" fontSize="11" fill={MUTED}>{compact(f * max)}</text></g>)}
          {data.map((d, i) => {
            const x0 = L + i * slot + (slot - bw) / 2;
            let acc = 0;
            const segs = keys.map((k) => {
              const v = d.values[k.key] ?? 0;
              if (!v) return null;
              const yTop = y(acc + v), yBot = y(acc);
              acc += v;
              const h = Math.max(1, yBot - yTop - 2);
              return <rect key={k.key} x={x0} y={yTop} width={bw} height={h} rx={acc === totals[i] ? 3 : 0} fill={k.color} opacity={hover === null || hover === i ? 1 : 0.45} />;
            });
            return (
              <g key={i} onMouseEnter={() => setHover(i)}>
                <rect x={L + i * slot} y={T} width={slot} height={H - T - B} fill="transparent" />
                {segs}
                {i % step === 0 && <text x={x0 + bw / 2} y={H - 6} textAnchor="middle" fontSize="11" fill={MUTED}>{d.label}</text>}
              </g>
            );
          })}
        </svg>
        {hover !== null && data[hover] && (
          <Tooltip x={(L + hover * slot + slot / 2) * scale} y={y(totals[hover]) * scale} width={box?.width ?? W}>
            <span className="block text-[#CBD5E1]">{data[hover].hint ?? data[hover].label} · {totals[hover]}</span>
            {keys.filter((k) => data[hover].values[k.key]).map((k) => <span key={k.key} className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm" style={{ background: k.color }} />{k.label} {data[hover].values[k.key]}</span>)}
          </Tooltip>
        )}
      </div>
      <div className="mt-2 flex flex-wrap gap-3 text-[12px] text-[#475569]">{keys.map((k) => <span key={k.key} className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: k.color }} />{k.label}</span>)}</div>
    </div>
  );
}

// Categorical slots in fixed order (validated: adjacent CVD ΔE ≥ 11.8, normal
// vision ≥ 20.5). Four sit below 3:1 on white, so every ring always shows its
// legend with the exact figures, and offers a table view.
export const CATEGORICAL = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17'];
const OTHER = '#94A3B8';

export interface Slice { key: string; label: string; value: number; hint?: string }

/** A ring for one whole split into a few parts (≤ 6; the rest folds into "Other").
 *  Colours follow each part's position in the list it is given (never its rank),
 *  so a part keeps its colour from one period to the next. */
export function DonutChart({ slices, format = compact, centerLabel, label, empty = 'Nothing in this period' }: {
  slices: Slice[]; format?: (v: number) => string; centerLabel: string; label: string; empty?: string;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const [table, setTable] = useState(false);
  const parts = useMemo(() => {
    const list = slices.map((s, i) => ({ ...s, color: CATEGORICAL[i % CATEGORICAL.length] })).filter((s) => s.value > 0);
    if (list.length <= 6) return list;
    const keep = [...list].sort((a, b) => b.value - a.value).slice(0, 5).map((s) => s.key);
    const kept = list.filter((s) => keep.includes(s.key));
    const rest = list.filter((s) => !keep.includes(s.key));
    return [...kept, { key: 'other', label: `Other (${rest.length})`, value: rest.reduce((t, s) => t + s.value, 0), color: OTHER, hint: rest.map((s) => s.label).join(', ') }];
  }, [slices]);
  const total = parts.reduce((t, s) => t + s.value, 0);
  const pct = (v: number) => (total ? Math.round((v / total) * 1000) / 10 : 0);
  const active = parts.find((p) => p.key === hover) ?? null;

  if (!total) return <div className="flex h-40 items-center justify-center rounded-xl bg-[#F8FAFC] text-xs text-[#5B6B82]">{empty}</div>;

  const R = 62, W = 18, C = 80;
  const gap = parts.length > 1 ? 2 / R : 0; // 2px surface gap between segments
  let a0 = -Math.PI / 2;
  const arcs = parts.map((p) => {
    const sweep = (p.value / total) * Math.PI * 2;
    const s = a0 + gap / 2, e = a0 + sweep - gap / 2;
    a0 += sweep;
    if (parts.length === 1) return { p, d: '' };
    const large = e - s > Math.PI ? 1 : 0;
    const pt = (r: number, a: number) => `${(C + r * Math.cos(a)).toFixed(2)},${(C + r * Math.sin(a)).toFixed(2)}`;
    const ro = R + W / 2, ri = R - W / 2;
    return { p, d: `M${pt(ro, s)} A${ro},${ro} 0 ${large} 1 ${pt(ro, e)} L${pt(ri, e)} A${ri},${ri} 0 ${large} 0 ${pt(ri, s)} Z` };
  });

  return (
    <div>
      <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
        <svg viewBox="0 0 160 160" className="h-40 w-40 shrink-0" role="img" aria-label={`${label}: ${parts.map((p) => `${p.label} ${format(p.value)} (${pct(p.value)}%)`).join(', ')}`}>
          {parts.length === 1
            ? <circle cx={C} cy={C} r={R} fill="none" stroke={parts[0].color} strokeWidth={W} />
            : arcs.map(({ p, d }) => <path key={p.key} d={d} fill={p.color} opacity={hover === null || hover === p.key ? 1 : 0.35} onMouseEnter={() => setHover(p.key)} onMouseLeave={() => setHover(null)} className="cursor-pointer transition-opacity" />)}
          <text x={C} y={C - 4} textAnchor="middle" fontSize="15" fontWeight="700" fill={INK}>{format(active ? active.value : total)}</text>
          <text x={C} y={C + 13} textAnchor="middle" fontSize="11" fill={MUTED}>{active ? `${pct(active.value)}% · ${active.label.length > 18 ? `${active.label.slice(0, 17)}…` : active.label}` : centerLabel}</text>
        </svg>
        <ul className="w-full min-w-0 flex-1 space-y-1.5">
          {parts.map((p) => (
            <li key={p.key} onMouseEnter={() => setHover(p.key)} onMouseLeave={() => setHover(null)} title={p.hint}
              className={`flex items-center gap-2 rounded-lg px-1.5 py-1 text-xs transition ${hover === p.key ? 'bg-[#F1F5F9]' : ''}`}>
              <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: p.color }} />
              <span className="min-w-0 flex-1 truncate text-[#334155]">{p.label}</span>
              <span className="shrink-0 font-semibold text-[#0F172A]">{format(p.value)}</span>
              <span className="w-11 shrink-0 text-right text-[#5B6B82]">{pct(p.value)}%</span>
            </li>
          ))}
        </ul>
      </div>
      <button onClick={() => setTable((v) => !v)} className="mt-2 text-[12px] font-semibold text-[#047857] hover:underline">{table ? 'Hide table' : 'Show as table'}</button>
      {table && (
        <table className="mt-1 w-full text-xs">
          <thead className="text-left text-[11px] uppercase tracking-wider text-[#5B6B82]"><tr><th className="py-1">Part</th><th className="text-right">Amount</th><th className="text-right">Share</th></tr></thead>
          <tbody className="divide-y divide-[#F1F5F9]">
            {parts.map((p) => <tr key={p.key}><td className="py-1">{p.label}</td><td className="text-right">{format(p.value)}</td><td className="text-right">{pct(p.value)}%</td></tr>)}
            <tr className="font-semibold"><td className="py-1">Total</td><td className="text-right">{format(total)}</td><td className="text-right">100%</td></tr>
          </tbody>
        </table>
      )}
    </div>
  );
}
