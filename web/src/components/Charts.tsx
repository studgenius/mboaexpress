// Small dependency-free SVG charts for the admin dashboard.
// One series per chart, one axis, thin marks, recessive grid, hover tooltip.
import { useMemo, useRef, useState } from 'react';

const INK = '#0F172A';
const MUTED = '#94A3B8';
const GRID = '#EEF2F6';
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
    <div className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-lg bg-[#0F172A] px-2.5 py-1.5 text-[11px] font-medium text-white shadow-lg" style={{ left, top: y - 8 }}>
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
        {ticks.map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke={GRID} /><text x={L - 6} y={y(t) + 3} textAnchor="end" fontSize="10" fill={MUTED}>{format(t)}</text></g>)}
        {data.map((d, i) => (i % step === 0 || i === data.length - 1) && <text key={i} x={x(i)} y={H - 6} textAnchor="middle" fontSize="10" fill={MUTED}>{d.label}</text>)}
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
        {[0, 0.5, 1].map((f) => <g key={f}><line x1={L} x2={W - R} y1={y(f * max)} y2={y(f * max)} stroke={GRID} /><text x={L - 5} y={y(f * max) + 3} textAnchor="end" fontSize="10" fill={MUTED}>{format(f * max)}</text></g>)}
        {data.map((d, i) => {
          const h = Math.max(0, y(0) - y(d.value));
          const x0 = L + i * slot + 1;
          const strong = hover === i || (highlightMax && d.value === top && top > 0);
          return (
            <g key={i} onMouseEnter={() => setHover(i)}>
              <rect x={L + i * slot} y={T} width={slot} height={H - T - B} fill="transparent" />
              {h > 0 && <path d={`M${x0},${y(0)} V${y(d.value) + Math.min(4, h)} q0,-${Math.min(4, h)} ${Math.min(4, bw / 2)},-${Math.min(4, h)} H${x0 + bw - Math.min(4, bw / 2)} q${Math.min(4, bw / 2)},0 ${Math.min(4, bw / 2)},${Math.min(4, h)} V${y(0)} Z`} fill={SERIES} opacity={strong ? 1 : 0.55} />}
              {(i % step === 0) && <text x={x0 + bw / 2} y={H - 6} textAnchor="middle" fontSize="10" fill={MUTED}>{d.label}</text>}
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
            <span className="min-w-0 truncate font-semibold" style={{ color: INK }}>{r.label}{r.sub && <span className="ml-1.5 font-normal text-[#64748B]">{r.sub}</span>}</span>
            <span className="shrink-0 text-[#334155]">{format(r.value)}{sum > 0 && <span className="ml-1 text-[#94A3B8]">· {Math.round((r.value / sum) * 100)}%</span>}</span>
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
          {[0, 0.5, 1].map((f) => <g key={f}><line x1={L} x2={W - R} y1={y(f * max)} y2={y(f * max)} stroke={GRID} /><text x={L - 5} y={y(f * max) + 3} textAnchor="end" fontSize="10" fill={MUTED}>{compact(f * max)}</text></g>)}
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
                {i % step === 0 && <text x={x0 + bw / 2} y={H - 6} textAnchor="middle" fontSize="10" fill={MUTED}>{d.label}</text>}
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
      <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-[#475569]">{keys.map((k) => <span key={k.key} className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: k.color }} />{k.label}</span>)}</div>
    </div>
  );
}
