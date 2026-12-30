import { createContext, useContext } from 'react';
import { LogoMark } from '@/components/Logo';
import { Minus, Plus } from 'lucide-react';


/** The title already shown in the bar at the top of the phone screen. */
export const PageTitle = createContext('');
const firstWord = (t: string) => t.toLowerCase().split(/[\s,]/)[0];

/** Title, one line of help and the page's main action. On phones the bar at the
 * top already carries the title, so it is not written twice. */
/** What the frame of the app places under the title of a page (the observatory of the team). */
export const UnderHeader = createContext<React.ReactNode>(null);
export function PageHeader({ title, subtitle, action }: { title: string; subtitle: string; action?: React.ReactNode }) {
  const bar = useContext(PageTitle), under = useContext(UnderHeader);
  const twice = firstWord(bar) === firstWord(title);
  return (<>
    <div className="mb-5 flex flex-col justify-between gap-3 sm:mb-6 sm:flex-row sm:items-end sm:gap-6">
      <div className="min-w-0">
        <h2 data-page-title="" className={`font-display text-[22px] font-semibold leading-tight tracking-[-0.03em] text-[#0F172A] sm:block sm:text-[28px] ${twice ? 'hidden' : ''}`}>{title}</h2>
        <p className={`max-w-2xl text-sm text-[#475569] sm:mt-1 ${twice ? '' : 'mt-1'}`}>{subtitle}</p>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
    {under}
  </>);
}

export function Card({ children, className = '', style }: { children: React.ReactNode; className?: string; style?: React.CSSProperties }) {
  return <div data-card="" style={style} className={`rounded-2xl border border-[#ECE8DD] bg-white shadow-[0_4px_18px_rgba(15,23,42,0.04)] ${className}`}>{children}</div>;
}

/** An amount: the figure first, the currency small beside it. */
export function Price({ text, light = false, className = '' }: { text: string; light?: boolean; className?: string }) {
  const m = /^([+\u2212-]?[\d\s.,\u00a0\u202f]*\d)\s*(\D+)$/.exec(text);
  return (
    <span translate="no" className={`inline-block whitespace-nowrap font-bold leading-tight tabular-nums ${light ? '' : 'text-[13px] text-[#0F172A]'} ${className}`}>
      {m ? <>{m[1]}<span className={`ml-1 text-[11px] font-medium ${light ? 'opacity-85' : 'text-[#5B6B82]'}`}>{m[2].trim()}</span></> : text}
    </span>
  );
}

export function SectionHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: React.ReactNode }) {
  return (
    <div className="mbx-section-header flex flex-wrap items-center justify-between gap-3 border-b border-[#F1EEE5] px-5 py-4 sm:px-6">
      <div className="min-w-[160px] flex-1">
        <h3 className="font-display text-base font-semibold">{title}</h3>
        {subtitle && <p className="mt-0.5 text-xs text-[#5B6B82]">{subtitle}</p>}
      </div>
      {action && <div className="max-w-full [&>button]:whitespace-nowrap">{action}</div>}
    </div>
  );
}

export function EmptyState({ icon, title, subtitle }: { icon: React.ReactNode; title: string; subtitle: string }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
      <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-b from-white to-[#F6F3EA] text-[#A8861B] shadow-[0_0_0_1px_#ECE8DD]">{icon}</div>
      <p className="text-sm font-semibold text-[#334155]">{title}</p>
      <p className="mt-1 text-xs text-[#5B6B82]">{subtitle}</p>
    </div>
  );
}

export function Spinner() {
  return (
    <div className="flex items-center justify-center py-20">
      <LogoMark size={48} mode="loop" title="Loading" />
    </div>
  );
}

/**
 * One counter for every "fewer / more" choice (passengers, luggage, hours,
 * seats). Large touch targets, keyboard friendly, announces the new value.
 */
export function NumberStepper({ label, value, min, max, onChange, step = 1, icon, unit, hint, compact = false, inline = false }: {
  label: string; value: number; min: number; max: number; onChange: (n: number) => void;
  step?: number; icon?: React.ReactNode; unit?: (n: number) => string; hint?: string;
  compact?: boolean;   // no card border
  inline?: boolean;    // label and buttons on one line (only where there is room)
}) {
  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  const set = (n: number) => { const c = clamp(n); if (c !== value) onChange(c); };
  const btn = 'mbx-strong flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#E2E8F0] bg-white text-[#0F172A] transition hover:border-[#047857] hover:bg-[#ECFDF5] active:scale-95 disabled:cursor-not-allowed disabled:border-[#F1F5F9] disabled:bg-[#F8FAFC] disabled:text-[#CBD5E1] disabled:hover:bg-[#F8FAFC]';
  const title = (
    <span className="flex min-w-0 items-center gap-2 text-sm font-semibold text-[#334155]">
      {icon && <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#F1F5F9] text-[#475569]">{icon}</span>}
      <span className="truncate">{label}</span>
    </span>
  );
  const controls = (
    <div
      role="group"
      aria-label={label}
      className={`flex items-center gap-2 ${inline ? 'shrink-0' : 'w-full justify-between'}`}
      onKeyDown={(e) => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { e.preventDefault(); set(value + step); }
        if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { e.preventDefault(); set(value - step); }
      }}
    >
      <button type="button" className={btn} onClick={() => set(value - step)} disabled={value <= min} aria-label={`Decrease ${label.toLowerCase()}`}><Minus size={16} /></button>
      <output aria-live="polite" className={`text-center font-display text-lg font-bold tabular-nums text-[#0F172A] ${inline ? 'min-w-[44px]' : 'min-w-0 flex-1 truncate'}`}>
        {unit ? unit(value) : value}
      </output>
      <button type="button" className={btn} onClick={() => set(value + step)} disabled={value >= max} aria-label={`Increase ${label.toLowerCase()}`}><Plus size={16} /></button>
    </div>
  );
  return (
    <div className={compact ? '' : 'rounded-2xl border border-[#E2E8F0] bg-white p-3'}>
      {inline
        ? <div className="flex items-center justify-between gap-3">{title}{controls}</div>
        : <div className="space-y-2.5">{title}{controls}</div>}
      {hint && <p className="mt-2 text-[12px] text-[#5B6B82]">{hint}</p>}
    </div>
  );
}

// A key figure: soft tinted icon, label, big value and a short note.
const STAT_TONES = {
  emerald: { icon: 'text-[#047857]', value: 'text-[#065F46]', bar: 'bg-[#10B981]' },
  amber: { icon: 'text-[#A8861B]', value: 'text-[#0F172A]', bar: 'bg-[#F59E0B]' },
  sky: { icon: 'text-[#A8861B]', value: 'text-[#0F172A]', bar: 'bg-[#0F172A]' },
  violet: { icon: 'text-[#047857]', value: 'text-[#0F172A]', bar: 'bg-[#047857]' },
  rose: { icon: 'text-[#BE123C]', value: 'text-[#0F172A]', bar: 'bg-[#F43F5E]' },
  slate: { icon: 'text-[#334155]', value: 'text-[#0F172A]', bar: 'bg-[#64748B]' },
} as const;
export type StatTone = keyof typeof STAT_TONES;

export function StatCard({ label, value, sub, icon, tone = 'slate', progress, trend, small }: {
  /** Tighter, for pages with many figures. */ small?: boolean;
  label: string; value: React.ReactNode; sub?: React.ReactNode; icon?: React.ReactNode; tone?: StatTone;
  /** 0-100: a thin bar under the value */ progress?: number;
  /** a signed change shown as ▲/▼ */ trend?: { value: string; up: boolean };
}) {
  const t = STAT_TONES[tone];
  return (
    <div className={`relative overflow-hidden rounded-2xl border border-[#ECE8DD] bg-white shadow-[0_4px_18px_rgba(15,23,42,0.04)] ${small ? 'p-3.5' : 'p-4 sm:p-5'}`}>
      <div className="relative flex items-start justify-between gap-3">
        <p className="text-[12px] font-semibold text-[#5B6B82]">{label}</p>
        {icon && !small && <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-white to-[#F6F3EA] shadow-[0_0_0_1px_#ECE8DD] ${t.icon}`}>{icon}</span>}
      </div>
      <p className={`relative mt-1 font-display font-bold leading-tight tracking-tight ${small ? 'text-[15px]' : 'text-lg sm:text-xl'} ${t.value}`}>{typeof value === 'string' && /\d.*(FCFA|XAF)$/.test(value) ? <Price text={value} light className="!text-inherit" /> : value}</p>
      {progress != null && <div className="relative mt-2 h-1.5 overflow-hidden rounded-full bg-[#F1F5F9]"><div className={`h-full rounded-full ${t.bar}`} style={{ width: `${Math.max(0, Math.min(100, progress))}%` }} /></div>}
      {(sub || trend) && (
        <p className="relative mt-1.5 flex flex-wrap items-center gap-1.5 text-[12px] text-[#5B6B82]">
          {trend && <span className={`rounded-full px-1.5 py-0.5 text-[11px] font-bold ${trend.up ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#FEF2F2] text-[#B91C1C]'}`}>{trend.up ? '▲' : '▼'} {trend.value}</span>}
          {sub}
        </p>
      )}
    </div>
  );
}
