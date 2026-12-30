// Team: the birthday gift, its own limit, and what is coming. Counts only, never a name or a date.
import { useEffect, useState } from 'react';
import { ActionButton } from '@/components/ActionButton';
import { Card } from '@/components/ui';
import { job } from '@/lib/jobs';
import { formatXaf } from '@/lib/utils';

const KEYS = ['pct', 'max', 'min_rides', 'free_max', 'free_rides', 'days', 'wait_days', 'month_budget'] as const;
type Key = (typeof KEYS)[number];
type Settings = Record<Key, number> & { on: boolean; stats: { dates: number; spent: number; used: number; coming: number; most: number } };
const LABEL: Record<Key, string> = { pct: 'Discount %', max: 'At most (FCFA)', min_rides: 'Rides paid before', free_max: 'Free ride, at most (FCFA)', free_rides: 'Free from (rides a year)', days: 'Days after the birthday', wait_days: 'Date given (days before)', month_budget: 'Budget for a month (FCFA)' };

export function AdminBirthday() {
  const [s, setS] = useState<Settings | null>(null), [phase, setPhase] = useState<'idle' | 'busy' | 'done'>('idle'), [error, setError] = useState('');
  useEffect(() => { job<Settings>('admin_birthday').then(setS, () => setS(null)); }, []);
  if (!s) return null;
  const set = (p: Partial<Settings>) => { setPhase('idle'); setS({ ...s, ...p }); };
  const save = async () => {
    setPhase('busy'); setError('');
    try { setS(await job<Settings>('admin_set_birthday', { p: { on: s.on, ...Object.fromEntries(KEYS.map((k) => [k, s[k]])) } })); setPhase('done'); window.setTimeout(() => setPhase('idle'), 1800); } catch (e) { setError(e instanceof Error ? e.message : String(e)); setPhase('idle'); }
  };
  const short = s.on && s.stats.spent + s.stats.most > s.month_budget;
  return (
    <Card className="mb-5 p-5">
      <label className="flex min-h-[44px] items-center justify-between gap-3"><span><span className="block text-sm font-semibold text-[#0F172A]">Birthday gift</span><span className="block text-xs text-[#5B6B82]">Half price, or a free ride for loyal passengers and members. Once a year, per person and per phone. MboaExpress pays, the driver earns the full fare.</span></span>
        <input type="checkbox" checked={s.on} onChange={(e) => set({ on: e.target.checked })} className="h-5 w-5 shrink-0 accent-[#047857]" /></label>
      <dl className="mt-3 grid grid-cols-2 gap-3 text-xs text-[#5B6B82] sm:grid-cols-4">
        {([['Dates given', String(s.stats.dates)], ['Used this month', `${s.stats.used} · ${formatXaf(s.stats.spent)}`], ['Gifts in the next 30 days', String(s.stats.coming)], ['They can cost at most', formatXaf(s.stats.most)]] as const).map(([k, v]) => <div key={k}><dt>{k}</dt><dd translate="no" className="mt-0.5 text-sm font-semibold text-[#0F172A]">{v}</dd></div>)}
      </dl>
      {short && <p role="status" className="mt-3 rounded-xl bg-[#FFFBEB] px-3.5 py-2.5 text-xs font-semibold text-[#92400E]">The budget may run out: some passengers would get no gift. Raise it, or lower the limits.</p>}
      <div className="mt-3 grid grid-cols-2 items-end gap-2.5 lg:grid-cols-4">{KEYS.map((k) => <label key={k}><span className="mb-1 block text-[12px] font-semibold text-[#475569]">{LABEL[k]}</span><input type="number" min={0} value={s[k]} onChange={(e) => set({ [k]: Number(e.target.value) })} className="h-11 w-full rounded-xl border border-[#E2E8F0] bg-white px-3 text-sm outline-none focus:border-[#047857]" /></label>)}</div>
      {error && <p role="alert" className="mt-2 text-xs font-semibold text-[#B91C1C]">{error}</p>}
      <div className="mt-4"><ActionButton onClick={() => void save()} phase={phase} doneLabel="Saved">Save</ActionButton></div>
    </Card>
  );
}
