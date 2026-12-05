import { LogoMark } from '@/components/Logo';
import { ArrowUpRight, ArrowDownRight, Minus, Plus } from 'lucide-react';

export function StatCard({ label, value, suffix, change, trend, icon, tint }: { label: string; value: string; suffix?: string; change: string; trend: 'up' | 'down'; icon: React.ReactNode; tint: string }) {
  const colors: Record<string, string> = { lime: 'bg-[#FEF9C3] text-[#854D0E]', teal: 'bg-[#D1FAE5] text-[#047857]', orange: 'bg-[#FFF7ED] text-[#C2410C]', blue: 'bg-[#EFF6FF] text-[#047857]' };
  return (
    <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-[0_3px_14px_rgba(20,60,65,0.03)]">
      <div className="flex items-start justify-between">
        <span className="text-xs font-medium text-[#64748B]">{label}</span>
        <span className={`flex h-8 w-8 items-center justify-center rounded-lg ${colors[tint]}`}>{icon}</span>
      </div>
      <div className="mt-4 flex items-baseline gap-1">
        <span className="font-display text-[27px] font-semibold tracking-tight">{value}</span>
        {suffix && <span className="text-[11px] font-semibold text-[#64748B]">{suffix}</span>}
      </div>
      <div className="mt-2 flex items-center gap-1 text-[11px] font-semibold">
        <span className="text-[#10B981]">{trend === 'up' ? <ArrowUpRight size={13} className="inline" /> : <ArrowDownRight size={13} className="inline" />}{change}</span>
        <span className="font-normal text-[#94A3B8]">vs last week</span>
      </div>
    </div>
  );
}

// Light, friendly header card at the top of every page. Each page gets its
// own soft colour (picked from the title, so it stays the same), or a `tone`.
const HEADER_TONES = {
  emerald: { bg: 'from-[#ECFDF5] via-[#F0FDF9] to-white', ring: 'ring-[#D1FAE5]', blob1: 'bg-[#A7F3D0]', blob2: 'bg-[#FDE68A]', bar: 'bg-[#10B981]' },
  sky: { bg: 'from-[#EFF6FF] via-[#F0F9FF] to-white', ring: 'ring-[#DBEAFE]', blob1: 'bg-[#BFDBFE]', blob2: 'bg-[#A5F3FC]', bar: 'bg-[#3B82F6]' },
  amber: { bg: 'from-[#FFFBEB] via-[#FEFCE8] to-white', ring: 'ring-[#FEF3C7]', blob1: 'bg-[#FDE68A]', blob2: 'bg-[#FED7AA]', bar: 'bg-[#F59E0B]' },
  violet: { bg: 'from-[#F5F3FF] via-[#FAF5FF] to-white', ring: 'ring-[#EDE9FE]', blob1: 'bg-[#DDD6FE]', blob2: 'bg-[#FBCFE8]', bar: 'bg-[#8B5CF6]' },
  rose: { bg: 'from-[#FFF1F2] via-[#FFF7F7] to-white', ring: 'ring-[#FFE4E6]', blob1: 'bg-[#FECDD3]', blob2: 'bg-[#FDE68A]', bar: 'bg-[#F43F5E]' },
  teal: { bg: 'from-[#F0FDFA] via-[#ECFEFF] to-white', ring: 'ring-[#CCFBF1]', blob1: 'bg-[#99F6E4]', blob2: 'bg-[#BAE6FD]', bar: 'bg-[#14B8A6]' },
  lime: { bg: 'from-[#F7FEE7] via-[#FEFCE8] to-white', ring: 'ring-[#ECFCCB]', blob1: 'bg-[#D9F99D]', blob2: 'bg-[#A7F3D0]', bar: 'bg-[#84CC16]' },
} as const;
export type HeaderTone = keyof typeof HEADER_TONES;
const TONE_KEYS = Object.keys(HEADER_TONES) as HeaderTone[];
const toneFor = (title: string): HeaderTone => TONE_KEYS[[...title].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % TONE_KEYS.length];

export function PageHeader({ title, subtitle, action, tone }: { title: string; subtitle: string; action?: React.ReactNode; tone?: HeaderTone }) {
  const t = HEADER_TONES[tone ?? toneFor(title)];
  return (
    <div className={`relative mb-7 overflow-hidden rounded-3xl bg-gradient-to-br ${t.bg} px-5 py-5 ring-1 ${t.ring} sm:px-7 sm:py-6`}>
      <div className={`pointer-events-none absolute -right-10 -top-14 h-44 w-44 rounded-full ${t.blob1} opacity-40 blur-2xl`} aria-hidden="true" />
      <div className={`pointer-events-none absolute -bottom-16 right-28 h-36 w-36 rounded-full ${t.blob2} opacity-30 blur-2xl`} aria-hidden="true" />
      <div className="relative flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div className="min-w-0">
          <span className={`mb-3 block h-1 w-10 rounded-full ${t.bar}`} aria-hidden="true" />
          <h2 className="font-display text-[26px] font-semibold leading-tight tracking-[-0.04em] text-[#0F172A] sm:text-[32px]">{title}</h2>
          <p className="mt-1.5 max-w-2xl text-sm text-[#475569]">{subtitle}</p>
        </div>
        {action && <div className="relative shrink-0">{action}</div>}
      </div>
    </div>
  );
}

export function Card({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <div className={`rounded-2xl border border-[#E2E8F0] bg-white ${className}`}>{children}</div>;
}

export function SectionHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between border-b border-[#F1F5F9] px-5 py-4 sm:px-6">
      <div>
        <h3 className="font-display text-base font-semibold">{title}</h3>
        {subtitle && <p className="mt-0.5 text-xs text-[#64748B]">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

export function EmptyState({ icon, title, subtitle }: { icon: React.ReactNode; title: string; subtitle: string }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
      <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#F8FAFC] text-[#94A3B8]">{icon}</div>
      <p className="text-sm font-semibold text-[#334155]">{title}</p>
      <p className="mt-1 text-xs text-[#94A3B8]">{subtitle}</p>
    </div>
  );
}

export function Spinner() {
  return (
    <div className="flex items-center justify-center py-20">
      <LogoMark size={48} mode="loop" tone="light" title="Loading" />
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
      {hint && <p className="mt-2 text-[11px] text-[#64748B]">{hint}</p>}
    </div>
  );
}
