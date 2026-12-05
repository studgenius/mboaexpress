// Timeline of a driver's verification, step by step.
import { AlertTriangle, BadgeCheck, Bot, Building2, Check, Clock, FileCheck2, Landmark, Loader2, Send, X } from 'lucide-react';
import { STEP_LABELS, type VerificationCase, type VerificationStep } from '@/lib/verification';

const ICONS: Record<string, React.ReactNode> = {
  submitted: <FileCheck2 size={16} />, ai_check: <Bot size={16} />, platform_review: <Building2 size={16} />,
  sent_to_authority: <Send size={16} />, authority_review: <Landmark size={16} />, approved: <BadgeCheck size={16} />,
};

const when = (s: string | null) => (s ? new Date(s).toLocaleString([], { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');

export function overallLabel(c: VerificationCase): { text: string; cls: string } {
  if (c.status === 'approved') return { text: 'Approved', cls: 'bg-[#D1FAE5] text-[#065F46]' };
  if (c.status === 'rejected') return { text: 'Not approved', cls: 'bg-[#FEE2E2] text-[#991B1B]' };
  if (c.status === 'changes_requested') return { text: 'Changes requested', cls: 'bg-[#FFF7ED] text-[#C2410C]' };
  return { text: `In progress · ${STEP_LABELS[c.current_step]?.title ?? c.current_step}`, cls: 'bg-[#FEF3C7] text-[#92400E]' };
}

export function VerificationTracker({ vcase, steps }: { vcase: VerificationCase; steps: VerificationStep[] }) {
  const done = steps.filter((s) => s.status === 'done' || s.status === 'attention').length;
  const pct = steps.length ? Math.round((done / steps.length) * 100) : 0;
  const o = overallLabel(vcase);
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={`rounded-full px-3 py-1 text-xs font-semibold ${o.cls}`}>{o.text}</span>
        <span className="text-xs font-semibold text-[#64748B]">{done} of {steps.length} steps · {pct}%</span>
      </div>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-[#F1F5F9]">
        <div className={`h-full rounded-full transition-all duration-700 ${vcase.status === 'rejected' ? 'bg-[#DC2626]' : 'bg-gradient-to-r from-[#047857] to-[#10B981]'}`} style={{ width: `${pct}%` }} />
      </div>
      <ol className="mt-5 space-y-0">
        {steps.map((s, i) => {
          const meta = STEP_LABELS[s.step] ?? { title: s.step, who: '' };
          const tone = s.status === 'done' ? 'bg-[#047857] text-white'
            : s.status === 'attention' ? 'bg-[#F59E0B] text-white'
            : s.status === 'failed' ? 'bg-[#DC2626] text-white'
            : s.status === 'in_progress' ? 'bg-[#FACC15] text-[#0F172A] ring-4 ring-[#FACC15]/30'
            : 'bg-[#F1F5F9] text-[#94A3B8]';
          const icon = s.status === 'done' ? <Check size={16} /> : s.status === 'failed' ? <X size={16} /> : s.status === 'attention' ? <AlertTriangle size={15} /> : s.status === 'in_progress' ? <Loader2 size={16} className="animate-spin" /> : ICONS[s.step] ?? <Clock size={16} />;
          return (
            <li key={s.step} className="relative flex gap-4 pb-5 last:pb-0">
              {i < steps.length - 1 && <span className={`absolute left-[17px] top-9 h-[calc(100%-28px)] w-0.5 ${s.status === 'done' || s.status === 'attention' ? 'bg-[#10B981]' : 'bg-[#E2E8F0]'}`} aria-hidden="true" />}
              <span className={`relative z-10 flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${tone}`}>{icon}</span>
              <div className="min-w-0 flex-1 pt-1">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <p className={`text-sm font-semibold ${s.status === 'pending' ? 'text-[#94A3B8]' : 'text-[#0F172A]'}`}>{meta.title}</p>
                  <span className="text-[11px] text-[#94A3B8]">{when(s.completed_at ?? s.started_at)}</span>
                </div>
                <p className="text-[11px] font-medium uppercase tracking-wider text-[#94A3B8]">{meta.who}</p>
                {s.note && s.status !== 'pending' && <p className={`mt-1 text-xs ${s.status === 'failed' ? 'text-[#B91C1C]' : s.status === 'attention' ? 'text-[#B45309]' : 'text-[#475569]'}`}>{s.note}</p>}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
