import { LogoMark } from '@/components/Logo';
import { ArrowUpRight, ArrowDownRight } from 'lucide-react';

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

export function PageHeader({ title, subtitle, action }: { title: string; subtitle: string; action?: React.ReactNode }) {
  return (
    <div className="mb-7 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
      <div>
        <h2 className="font-display text-3xl font-semibold tracking-[-0.04em] sm:text-[34px]">{title}</h2>
        <p className="mt-1 text-sm text-[#64748B]">{subtitle}</p>
      </div>
      {action}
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
