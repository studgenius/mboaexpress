import { Clock, Gauge, Leaf, Lightbulb, Route as RouteIcon } from 'lucide-react';
import type { JourneyInsights } from '@/lib/predictions';

const DOT: Record<string, string> = { light: 'bg-[#16A34A]', moderate: 'bg-[#D97706]', heavy: 'bg-[#DC2626]' };

/** Distance, time, usual traffic and CO2 of a trip. Estimates, said as such. */
export function JourneyInsightsPanel({ insights: i, audience }: { insights: JourneyInsights; audience: 'customer' | 'driver' }) {
  const tips = audience === 'driver' ? i.driverTips : i.customerTips;
  const time = i.durationMin >= 60 ? `${Math.floor(i.durationMin / 60)} h ${String(i.durationMin % 60).padStart(2, '0')}` : `${i.durationMin} min`;
  return (
    <div className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
      <div className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-4 xl:grid-cols-2">
        <p className="flex items-center gap-2 font-semibold"><RouteIcon size={15} className="shrink-0 text-[#047857]" /> ~{i.distanceKm} km</p>
        <p className="flex items-center gap-2 font-semibold"><Clock size={15} className="shrink-0 text-[#047857]" /> ~{time}</p>
        <p className="flex items-center gap-2 text-[#475569]"><Gauge size={15} className="shrink-0" /><span className={`h-2 w-2 shrink-0 rounded-full ${DOT[i.traffic.level]}`} /> {i.traffic.label}</p>
        <p className="flex items-center gap-2 text-[#475569]"><Leaf size={15} className="shrink-0" /> {i.emissions.kg} kg CO₂{i.emissions.savedPct > 0 ? ` (−${i.emissions.savedPct}%)` : ''}</p>
      </div>
      {tips.map((tip) => <p key={tip} className="mt-3 flex items-start gap-2 text-xs text-[#475569]"><Lightbulb size={14} className="mt-0.5 shrink-0 text-[#B45309]" /> {tip}</p>)}
    </div>
  );
}
