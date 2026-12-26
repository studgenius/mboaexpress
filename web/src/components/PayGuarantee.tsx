// Minimum income of the month, in the countries where the law sets one (France):
// hours of activity, income after the commission, and what the app adds.
import { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { Card } from '@/components/ui';
import { supabase } from '@/lib/supabase';
import { formatXaf } from '@/lib/utils';
import { language } from '@/i18n';

interface Month { month: string; rides: number; ride_min: number; approach_min: number; revenue: number; ride_gap: number; hour_gap: number }
interface Data { rule: { per_ride: number; per_km: number; per_hour: number }; now: Month | null; months: Month[] }
const hours = (min: number) => `${Math.floor(min / 60)} h ${String(Math.round(min % 60)).padStart(2, '0')}`;
const name = (m: string) => new Date(`${m}T12:00:00`).toLocaleDateString(language() === 'fr' ? 'fr-FR' : 'en-GB', { month: 'long', year: 'numeric' });

export function PayGuarantee() {
  const [d, setD] = useState<Data | null>(null);
  useEffect(() => { void supabase.rpc('my_pay_guarantee').then(({ data }) => setD((data as Data) ?? null)); }, []);
  if (!d) return null;
  const row = (m: Month, running: boolean) => (
    <li key={m.month + running} className="py-3">
      <div className="flex items-baseline justify-between gap-3"><span className="text-sm font-semibold"><span translate="no" className="capitalize">{name(m.month)}</span>{running && <span className="ml-2 text-xs font-normal text-[#5B6B82]">so far</span>}</span>
        <span className="shrink-0 text-sm font-bold tabular-nums">{formatXaf(m.revenue)}</span></div>
      <p className="mt-0.5 text-xs text-[#5B6B82]">{`Rides: ${hours(m.ride_min)} · on the way to passengers: ${hours(m.approach_min)}`}</p>
      {m.ride_gap + m.hour_gap > 0 && <p className={`mt-1 text-xs font-semibold ${running ? 'text-[#B45309]' : 'text-[#047857]'}`}>{running ? `Top-up expected: ${formatXaf(m.ride_gap + m.hour_gap)}` : `Top-up paid to your wallet: ${formatXaf(m.ride_gap + m.hour_gap)}`}</p>}
    </li>
  );
  return (
    <Card className="p-5">
      <p className="flex items-center gap-2 font-semibold"><ShieldCheck size={18} className="text-[#047857]" /> Your minimum income</p>
      <p className="mt-1 text-xs text-[#5B6B82]">{`After the commission: at least ${formatXaf(d.rule.per_ride)} a ride, ${formatXaf(d.rule.per_km)} a kilometre and ${formatXaf(d.rule.per_hour)} an hour of activity. Tips are not counted. The difference is paid the month after.`}</p>
      <ul className="mt-2 divide-y divide-[#F1F5F9]">{d.now && row(d.now, true)}{d.months.map((m) => row(m, false))}</ul>
    </Card>
  );
}
