// Team: invitations, what they cost and what they bring. Counts only.
import { useEffect, useState } from 'react';
import { ActionButton } from '@/components/ActionButton';
import { Card } from '@/components/ui';
import { job } from '@/lib/jobs';
import { formatXaf } from '@/lib/utils';

const KEYS = ['inviter', 'friend', 'min_fare', 'per_month', 'days', 'month_budget'] as const;
type Key = (typeof KEYS)[number];
type Settings = Record<Key, number> & { on: boolean; stats: { codes: number; joined: number; paid: number; refused: number; spent: number } };
const LABEL: Record<Key, string> = { inviter: 'Points for the inviter', friend: 'Points for the friend', min_fare: 'First ride, at least (FCFA)', per_month: 'Friends paid a month', days: 'Days to take the first ride', month_budget: 'Budget for a month (FCFA)' };

export function AdminInvites() {
  const [s, setS] = useState<Settings | null>(null), [phase, setPhase] = useState<'idle' | 'busy' | 'done'>('idle'), [error, setError] = useState('');
  useEffect(() => { job<Settings>('admin_invites').then(setS, () => setS(null)); }, []);
  if (!s) return null;
  const set = (p: Partial<Settings>) => { setPhase('idle'); setS({ ...s, ...p }); };
  const save = async () => {
    setPhase('busy'); setError('');
    try { setS(await job<Settings>('admin_set_invites', { p: { on: s.on, ...Object.fromEntries(KEYS.map((k) => [k, s[k]])) } })); setPhase('done'); window.setTimeout(() => setPhase('idle'), 1800); } catch (e) { setError(e instanceof Error ? e.message : String(e)); setPhase('idle'); }
  };
  return (
    <Card className="mb-5 p-5">
      <label className="flex min-h-[44px] items-center justify-between gap-3"><span><span className="block text-sm font-semibold text-[#0F172A]">Invite a friend</span><span className="block text-xs text-[#5B6B82]">Points for both, after the friend’s first paid ride. Never on the same phone. 1 point = 1 FCFA on a trip.</span></span>
        <input type="checkbox" checked={s.on} onChange={(e) => set({ on: e.target.checked })} className="h-5 w-5 shrink-0 accent-[#047857]" /></label>
      <dl className="mt-3 grid grid-cols-2 gap-3 text-xs text-[#5B6B82] sm:grid-cols-4">
        {([['People with a code', String(s.stats.codes)], ['Friends signed up', String(s.stats.joined)], ['First ride paid', String(s.stats.paid)], ['Spent this month', formatXaf(s.stats.spent)]] as const).map(([k, v]) => <div key={k}><dt>{k}</dt><dd translate="no" className="mt-0.5 text-sm font-semibold text-[#0F172A]">{v}</dd></div>)}
      </dl>
      <div className="mt-3 grid grid-cols-2 items-end gap-2.5 lg:grid-cols-4">{KEYS.map((k) => <label key={k}><span className="mb-1 block text-[12px] font-semibold text-[#475569]">{LABEL[k]}</span><input type="number" min={0} value={s[k]} onChange={(e) => set({ [k]: Number(e.target.value) })} className="h-11 w-full rounded-xl border border-[#E2E8F0] bg-white px-3 text-sm outline-none focus:border-[#047857]" /></label>)}</div>
      {error && <p role="alert" className="mt-2 text-xs font-semibold text-[#B91C1C]">{error}</p>}
      <div className="mt-4"><ActionButton onClick={() => void save()} phase={phase} doneLabel="Saved">Save</ActionButton></div>
    </Card>
  );
}
