import { useEffect, useState } from 'react';
import { usualTraffic, type TrafficLevel } from '@/lib/predictions';

const DOT: Record<TrafficLevel, string> = { light: 'bg-[#16A34A]', moderate: 'bg-[#D97706]', heavy: 'bg-[#DC2626]' };

/** Usual traffic at this hour (header, wide screens). */
export function WeatherTrafficChip() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = window.setInterval(() => setNow(new Date()), 10 * 60 * 1000); return () => window.clearInterval(t); }, []);
  const t = usualTraffic(now);
  return (
    <span title={t.hint} className="hidden items-center gap-2 rounded-xl border border-[#E2E8F0] bg-white/70 px-3 py-2 text-xs font-semibold text-[#334155] md:flex">
      <span className={`h-2 w-2 rounded-full ${DOT[t.level]}`} /> Roads: {t.label.toLowerCase()}
    </span>
  );
}
