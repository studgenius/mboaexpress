// The driver's loyalty tier: what it saves, and what the next one asks for.
import { useEffect, useState } from 'react';
import { Award, Check } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { Card } from '@/components/ui';

export interface Tier { key: string; jobs: number; points: number }
interface Loyalty {
  enabled: boolean; tier: string; points: number; until: string | null; jobs: number; rating: number | null; cancel_pct: number; incidents: number;
  min_rating: number; max_cancel_pct: number; tiers: Tier[]; rates: Record<string, { normal: number; yours: number }>;
}
export const TIER_NAME: Record<string, string> = { bronze: 'Bronze', silver: 'Silver', gold: 'Gold', platinum: 'Platinum' };
const TINT: Record<string, string> = { bronze: 'bg-[#FFEDD5] text-[#9A3412]', silver: 'bg-[#E2E8F0] text-[#334155]', gold: 'bg-[#FEF3C7] text-[#92400E]', platinum: 'bg-[#0F172A] text-[#FACC15]' };

export function LoyaltyCard() {
  const [l, setL] = useState<Loyalty | null>(null);
  useEffect(() => { supabase.rpc('my_loyalty').then(({ data }) => setL((data as Loyalty | null) ?? null)); }, []);
  if (!l?.enabled) return null;
  const at = l.tiers.findIndex((t) => t.key === l.tier);
  const next = l.tiers[at + 1];
  const rules: [string, boolean][] = [
    [`Rating of ${l.min_rating} or more${l.rating ? ` (yours: ${l.rating})` : ''}`, (l.rating ?? 5) >= l.min_rating],
    [`${l.max_cancel_pct}% of trips cancelled by you at most (yours: ${l.cancel_pct}%)`, l.cancel_pct <= l.max_cancel_pct],
    ['No serious safety incident in 90 days', l.incidents === 0],
  ];
  const r = l.rates?.standard ?? l.rates?.moto;
  return (
    <Card className="p-5">
      <div className="flex items-center gap-3">
        <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${TINT[l.tier]}`}><Award size={23} /></span>
        <div className="min-w-0 flex-1">
          <p className="text-xs text-[#64748B]">Your loyalty tier</p>
          <p className="font-display text-lg font-semibold">{TIER_NAME[l.tier]}</p>
        </div>
        {r && <div className="text-right"><p className="font-display text-2xl font-bold text-[#047857]">{r.yours}%</p><p className="text-[11px] text-[#64748B]">{r.yours < r.normal ? `instead of ${r.normal}%` : 'commission'}</p></div>}
      </div>
      {next ? (
        <div className="mt-4">
          <div className="flex justify-between gap-3 text-xs font-semibold"><span>{`${l.jobs} of ${next.jobs} trips and deliveries in 30 days`}</span><span className="shrink-0 text-[#047857]">{`${TIER_NAME[next.key]}: -${next.points} points`}</span></div>
          <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-[#F1F5F9]"><div className="h-full rounded-full bg-[#047857]" style={{ width: `${Math.min(100, (100 * l.jobs) / next.jobs)}%` }} /></div>
        </div>
      ) : <p className="mt-4 text-sm font-semibold text-[#047857]">You are at the highest tier. Thank you!</p>}
      <ul className="mt-4 space-y-1.5 text-xs">{rules.map(([t, ok]) => <li key={t} className={`flex items-center gap-2 ${ok ? 'text-[#475569]' : 'font-semibold text-[#B45309]'}`}><Check size={14} className={ok ? 'text-[#047857]' : 'opacity-0'} />{t}</li>)}</ul>
      <p className="mt-3 text-xs text-[#64748B]">{l.until ? `Your tier is kept until ${new Date(l.until).toLocaleDateString([], { day: 'numeric', month: 'long' })} at least, even after a quiet month.` : 'Rides, errands and parcels all count.'}</p>
    </Card>
  );
}
