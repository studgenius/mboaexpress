// Team: how long drivers wait, and what a passenger who does not come pays.
import { MoneyInput } from '@/components/MoneyInput';
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { job } from '@/lib/jobs';
import { formatXaf } from '@/lib/utils';

type Key = 'moto_min' | 'city_min' | 'long_min' | 'airport_min' | 'cancel_free_min' | 'pct' | 'min_fee' | 'max_fee' | 'cash_limit' | WayKey;
type WayKey = 'way_free_min' | 'way_base' | 'way_km' | 'way_pct' | 'way_max' | 'late_min' | 'driver_free_min' | 'driver_pct' | 'driver_min' | 'driver_max' | 'excuses';
export type NoShow = Record<Key, number> & { enabled: boolean; cash_blocked_until?: string | null };
const WAIT: [Key, string][] = [['moto_min', 'Moto'], ['city_min', 'Car in town'], ['long_min', 'Intercity, private driver, Deluxe'], ['airport_min', 'Airport pickup, after landing']];
const FEE: [Key, string][] = [['pct', 'Part of the fare (%)'], ['min_fee', 'At least (FCFA)'], ['max_fee', 'At most (FCFA)'], ['cancel_free_min', 'Free cancellation after arrival (minutes)'], ['cash_limit', 'Missed rides before cash is refused']];
const WAY: [Key, string][] = [['way_free_min', 'Free after acceptance (minutes)'], ['late_min', 'Driver late after (minutes)'], ['way_base', 'Fee at least (FCFA)'], ['way_km', 'Per km already driven (FCFA)'], ['way_pct', 'At most, part of the fare (%)'], ['way_max', 'At most (FCFA)']];
const DRIVER: [Key, string][] = [['driver_free_min', 'Free after acceptance (minutes)'], ['driver_pct', 'Part of the fare (%)'], ['driver_min', 'At least (FCFA)'], ['driver_max', 'At most (FCFA)'], ['excuses', 'Good reasons believed in 30 days']];
const field = 'w-full min-w-0 rounded-xl border border-[#E2E8F0] bg-white px-3 py-2.5 text-sm outline-none focus:border-[#047857]';

export const feeFor = (n: NoShow, fare: number) => (n.enabled && fare > 0 ? Math.min(fare, n.max_fee, Math.max(n.min_fee, Math.round((fare * n.pct) / 100 / 50) * 50)) : 0);
export async function loadNoShow(): Promise<NoShow | null> { const { data } = await supabase.rpc('no_show_rules'); return (data as NoShow | null) ?? null; }

export function NoShowRules({ run }: { run: (fn: () => Promise<unknown>, ok: string) => void }) {
  const [n, setN] = useState<NoShow | null>(null);
  useEffect(() => { void loadNoShow().then(setN); }, []);
  if (!n) return null;
  const input = ([k, t]: [Key, string]) => <label key={k} className="flex flex-col justify-end"><span className="mb-1 block text-xs font-semibold text-[#5B6B82]">{t}</span>{t.includes('(FCFA)') ? <MoneyInput value={n[k]} onValue={(v) => setN({ ...n, [k]: Number(v) })} className={field} /> : <input type="number" min={0} value={n[k]} onChange={(e) => setN({ ...n, [k]: Number(e.target.value) })} className={field} />}</label>;
  return (
    <div className="mt-4 space-y-5">
      <div><p className="mb-2 text-sm font-semibold">Free waiting time (minutes)</p><div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{WAIT.map(input)}</div></div>
      <div className="rounded-2xl bg-[#F8FAFC] p-4">
        <label className="flex min-h-[44px] items-center gap-3 text-sm font-semibold"><input type="checkbox" checked={n.enabled} onChange={(e) => setN({ ...n, enabled: e.target.checked })} className="h-5 w-5 accent-[#047857]" /> <span>Charge waiting and cancellation fees, for passengers and drivers</span></label>
        <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-5">{FEE.map(input)}</div>
        <p className="mt-3 text-xs text-[#5B6B82]">{`Example: a ride of ${formatXaf(2000)} paid in advance costs ${formatXaf(feeFor({ ...n, enabled: true }, 2000))}. The driver receives all of it.`}</p>
        <p className="mt-1 text-xs text-[#5B6B82]">A ride in cash cannot be charged: after the number of missed rides above, the passenger pays in advance for 30 days.</p>
      </div>
      {n.way_free_min !== undefined && <div className="rounded-2xl bg-[#F8FAFC] p-4">
        <p className="mb-2 text-sm font-semibold">The passenger cancels while the driver is coming</p><div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{WAY.map(input)}</div>
        <p className="mt-2 text-xs text-[#5B6B82]">Free if the driver is late, does not move, or asked for it. The fee goes to the driver.</p>
        <p className="mb-2 mt-5 text-sm font-semibold">The driver gives the trip back</p><div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{DRIVER.map(input)}</div>
        <p className="mt-2 text-xs text-[#5B6B82]">Free for a breakdown, an accident, safety, luggage that does not fit, or if the passenger asked. The fee goes to the passenger.</p>
      </div>}
      <button onClick={() => run(() => job('admin_set_no_show', { p: n }), 'Waiting rules saved.')} className="min-h-[44px] rounded-xl bg-[#0F172A] px-6 text-sm font-semibold text-white">Save</button>
    </div>
  );
}
