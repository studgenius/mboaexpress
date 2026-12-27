// Admin: the discounts the app gives by itself, who gets them, and the monthly budget.
import { useCallback, useEffect, useState } from 'react';
import { Card } from '@/components/ui';
import { ActionButton } from '@/components/ActionButton';
import { job } from '@/lib/jobs';
import { formatXaf } from '@/lib/utils';

type Key = 'first' | 'back' | 'regular' | 'quiet';
interface Rule { on: boolean; pct: number; max: number }
interface Settings { enabled: boolean; month_budget: number; rules: Record<Key, Rule & Record<string, unknown>>; spent: number; points?: { enabled: boolean; per_100: number; max_pct: number; max_use: number; waiting: number; used: number }; uses: Partial<Record<Key, { n: number; amount: number }>> }
const TEXT: Record<Key, [string, string]> = {
  first: ['First trip', 'Someone who has never travelled with us. Once per person and per phone.'],
  back: ['Back after a month', 'A passenger with no trip for 30 days.'],
  regular: ['Every tenth trip', 'Thanks to passengers who come back often.'],
  quiet: ['Quiet hours', 'Monday to Friday, 10:00 to 15:00, once a day. Fills the empty hours of the drivers.'],
};
const box = 'mt-1 h-11 w-full rounded-xl border border-[#E2E8F0] bg-white px-3 text-sm outline-none focus:border-[#047857]';

export function AdminDiscounts() {
  const [s, setS] = useState<Settings | null>(null);
  const [phase, setPhase] = useState<'idle' | 'busy' | 'done'>('idle');
  const [error, setError] = useState('');
  const load = useCallback(async () => { try { setS(await job<Settings>('admin_discounts')); } catch { setS(null); } }, []);
  useEffect(() => { void load(); }, [load]);
  if (!s) return null;
  const rule = (k: Key, p: Partial<Rule>) => { setPhase('idle'); setS({ ...s, rules: { ...s.rules, [k]: { ...s.rules[k], ...p } } }); };
  const save = async () => {
    setPhase('busy'); setError('');
    try { await job('admin_set_discounts', { p_enabled: s.enabled, p_month_budget: s.month_budget, p_rules: s.rules }); await load(); setPhase('done'); window.setTimeout(() => setPhase('idle'), 1800); } catch (e) { setError(e instanceof Error ? e.message : String(e)); setPhase('idle'); }
  };
  return (
    <Card className="mb-5 p-5">
      <label className="flex min-h-[44px] items-center justify-between gap-3"><span><span className="block text-sm font-semibold text-[#0F172A]">Discounts given by the app</span><span className="block text-xs text-[#5B6B82]">Shown on the price of the car and the moto. One at a time, never added to a code. MboaExpress pays, the driver earns the full fare.</span></span>
        <input type="checkbox" checked={s.enabled} onChange={(e) => { setPhase('idle'); setS({ ...s, enabled: e.target.checked }); }} className="h-5 w-5 shrink-0 accent-[#047857]" /></label>
      <ul className={`mt-2 divide-y divide-[#F1EEE5] ${s.enabled ? '' : 'opacity-60'}`}>
        {(Object.keys(TEXT) as Key[]).map((k) => (
          <li key={k} className="flex flex-wrap items-end gap-3 py-3">
            <label className="flex min-w-[200px] flex-1 items-start gap-3 self-center"><input type="checkbox" checked={s.rules[k].on} onChange={(e) => rule(k, { on: e.target.checked })} className="mt-0.5 h-5 w-5 shrink-0 accent-[#047857]" /><span><span className="block text-sm font-semibold text-[#0F172A]">{TEXT[k][0]}</span><span className="block text-xs text-[#5B6B82]">{TEXT[k][1]}</span>{s.uses[k] && s.uses[k]!.n > 0 && <span className="block text-xs font-semibold text-[#7A5F0B]"><span>This month:</span> <span translate="no">{s.uses[k]!.n} · {formatXaf(s.uses[k]!.amount)}</span></span>}</span></label>
            <label className="w-20 text-xs font-semibold text-[#475569]"><span>Discount %</span><input type="number" min={1} max={50} value={s.rules[k].pct} onChange={(e) => rule(k, { pct: Number(e.target.value) })} className={box} /></label>
            <label className="w-28 text-xs font-semibold text-[#475569]"><span>At most (FCFA)</span><input type="number" min={50} max={5000} step={50} value={s.rules[k].max} onChange={(e) => rule(k, { max: Number(e.target.value) })} className={box} /></label>
          </li>
        ))}
      </ul>
      <div className="mt-2 flex flex-wrap items-end gap-3">
        <label className="w-44 text-xs font-semibold text-[#475569]"><span>Budget for a month (FCFA)</span><input type="number" min={0} step={10000} value={s.month_budget} onChange={(e) => { setPhase('idle'); setS({ ...s, month_budget: Number(e.target.value) }); }} className={box} /></label>
        <p className="min-w-0 flex-1 pb-2 text-xs text-[#5B6B82]"><span>Used this month:</span> <b translate="no" className="text-[#0F172A]">{formatXaf(s.spent)}</b>. <span>At the limit, the discounts stop by themselves until the next month.</span></p>
        <ActionButton onClick={() => void save()} phase={phase} doneLabel="Saved">Save</ActionButton>
      </div>
      {s.points && <AdminPoints start={s.points} />}
      {error && <p role="alert" className="mt-2 text-xs font-semibold text-[#B91C1C]">{error}</p>}
    </Card>
  );
}

/** Points of the passengers: how many are given, how many are waiting, what they cost. */
function AdminPoints({ start }: { start: NonNullable<Settings['points']> }) {
  const [p, setP] = useState(start);
  const [phase, setPhase] = useState<'idle' | 'busy' | 'done'>('idle');
  const [error, setError] = useState('');
  const set = (x: Partial<typeof p>) => { setPhase('idle'); setP({ ...p, ...x }); };
  const save = async () => {
    setPhase('busy'); setError('');
    try { await job('admin_set_points', { p_enabled: p.enabled, p_per_100: p.per_100, p_max_pct: p.max_pct, p_max_use: p.max_use }); setPhase('done'); window.setTimeout(() => setPhase('idle'), 1800); } catch (e) { setError(e instanceof Error ? e.message : String(e)); setPhase('idle'); }
  };
  return (
    <div className="mt-5 border-t border-[#E9DDB4] pt-4">
      <label className="flex min-h-[44px] items-center justify-between gap-3"><span><span className="block text-sm font-semibold text-[#0F172A]">Points for passengers</span><span className="block text-xs text-[#5B6B82]">Earned on trips paid, used to pay the next ones. 1 point = 1 FCFA. MboaExpress pays, the driver earns the full fare.</span></span>
        <input type="checkbox" checked={p.enabled} onChange={(e) => set({ enabled: e.target.checked })} className="h-5 w-5 shrink-0 accent-[#047857]" /></label>
      <div className="mt-2 flex flex-wrap items-end gap-3">
        <label className="w-32 text-xs font-semibold text-[#475569]"><span>Points for 100 FCFA</span><input type="number" min={0.5} max={5} step={0.5} value={p.per_100} onChange={(e) => set({ per_100: Number(e.target.value) })} className={box} /></label>
        <label className="w-32 text-xs font-semibold text-[#475569]"><span>Share of a trip, %</span><input type="number" min={5} max={100} step={5} value={p.max_pct} onChange={(e) => set({ max_pct: Number(e.target.value) })} className={box} /></label>
        <label className="w-32 text-xs font-semibold text-[#475569]"><span>Most points on a trip</span><input type="number" min={100} max={10000} step={100} value={p.max_use} onChange={(e) => set({ max_use: Number(e.target.value) })} className={box} /></label>
        <ActionButton onClick={() => void save()} phase={phase} doneLabel="Saved">Save</ActionButton>
      </div>
      <p className="mt-2 text-xs text-[#5B6B82]"><span>Waiting to be used:</span> <b translate="no" className="text-[#0F172A]">{formatXaf(p.waiting)}</b> · <span>Used this month:</span> <b translate="no" className="text-[#0F172A]">{formatXaf(p.used)}</b></p>
      {error && <p role="alert" className="mt-2 text-xs font-semibold text-[#B91C1C]">{error}</p>}
    </div>
  );
}
