import { Sparkles, Route as RouteIcon, Gauge, Leaf, Clock, Lightbulb } from 'lucide-react';
import type { JourneyInsights } from '@/lib/predictions';

const TRAFFIC_COLOR: Record<string, string> = {
  light: 'text-[#16A34A]',
  moderate: 'text-[#D97706]',
  heavy: 'text-[#DC2626]',
};
const TRAFFIC_DOT: Record<string, string> = {
  light: 'bg-[#16A34A]',
  moderate: 'bg-[#D97706]',
  heavy: 'bg-[#DC2626]',
};

export function JourneyInsightsPanel({ insights, audience }: { insights: JourneyInsights; audience: 'customer' | 'driver' }) {
  const tips = audience === 'driver' ? insights.driverTips : insights.customerTips;
  const title = audience === 'driver' ? 'AI Trip Guidance' : 'AI Journey Insights';

  return (
    <div className="overflow-hidden rounded-2xl border border-[#EFF6FF] bg-gradient-to-br from-[#EFF6FF] to-[#EFF6FF]">
      <div className="flex items-center gap-2.5 bg-[#EFF6FF] px-4 py-2.5">
        <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#2563EB] text-white"><Sparkles size={15} /></div>
        <p className="text-xs font-bold uppercase tracking-wider text-[#2563EB]">{title}</p>
        <span className="ml-auto flex items-center gap-1 rounded-full bg-white px-2 py-0.5 text-[10px] font-bold text-[#334155]"><Clock size={11} /> ~{insights.durationMin} min</span>
      </div>
      <div className="space-y-3 p-4">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <div className="rounded-xl bg-white p-3">
            <div className="mb-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[#94A3B8]"><Gauge size={12} /> Traffic</div>
            <p className={`flex items-center gap-1.5 text-sm font-semibold ${TRAFFIC_COLOR[insights.traffic.level]}`}>
              <span className={`h-2 w-2 rounded-full ${TRAFFIC_DOT[insights.traffic.level]}`} />{insights.traffic.label}
            </p>
            <p className="mt-0.5 text-[10px] text-[#64748B]">+{insights.traffic.delayMin} min on direct roads</p>
          </div>
          <div className="rounded-xl bg-white p-3">
            <div className="mb-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[#94A3B8]"><RouteIcon size={12} /> Best route</div>
            <p className="text-sm font-semibold text-[#0F172A]">{insights.route.name}</p>
            <p className="mt-0.5 text-[10px] text-[#64748B]">{insights.route.note}</p>
          </div>
          <div className="rounded-xl bg-white p-3">
            <div className="mb-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[#94A3B8]"><Leaf size={12} /> Emissions</div>
            <p className="flex items-center gap-1.5 text-sm font-semibold text-[#047857]"><Leaf size={13} />{insights.emissions.kg} kg CO2{insights.emissions.savedPct > 0 && <span className="rounded-full bg-[#ECFDF5] px-1.5 py-0.5 text-[9px] font-bold text-[#047857]">−{insights.emissions.savedPct}%</span>}</p>
            <p className="mt-0.5 text-[10px] text-[#64748B]">{insights.emissions.equivalent}</p>
          </div>
        </div>
        <div className="space-y-1.5 rounded-xl bg-[#ECFDF5] p-3">
          {tips.map((tip, i) => (
            <div key={i} className="flex items-start gap-2 text-[11px] leading-relaxed text-[#064E3B]"><Lightbulb size={13} className="mt-0.5 shrink-0 text-[#047857]" /><span>{tip}</span></div>
          ))}
        </div>
      </div>
    </div>
  );
}
