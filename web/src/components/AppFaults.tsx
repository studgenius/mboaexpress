// Team: pages that failed on somebody's phone. The message only: never a name, a number or a position.
import { useEffect, useState } from 'react';
import { Bug, Check, ChevronRight } from 'lucide-react';
import { FaultFile } from '@/components/FaultFile';
import { Card } from '@/components/ui';
import { job } from '@/lib/jobs';
import { formatRelative } from '@/lib/utils';

interface Fault { hash: string; message: string; page: string; stack: string | null; times: number; first_at: string; last_at: string; version: string | null; phones: Record<string, number>; roles: Record<string, number>; solved_at: string | null; people: number }
interface Faults { week: number; people: number; daily: { day: string; n: number }[]; list: Fault[] }

export function AppFaults() {
  const [f, setF] = useState<Faults | null>(null), [open, setOpen] = useState('');
  useEffect(() => { job<Faults>('admin_app_errors').then(setF, () => setF(null)); }, []);
  if (!f) return null;
  const waiting = f.list.filter((x) => !x.solved_at), top = Math.max(1, ...f.daily.map((d) => d.n));
  return (
    <Card className="mb-5 p-5">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0"><p className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]"><Bug size={16} className={waiting.length ? 'text-[#B91C1C]' : 'text-[#047857]'} /> Pages that failed</p>
          <p className="mt-0.5 text-xs text-[#5B6B82]">{f.week === 0 ? 'None in the last 7 days.' : `${f.week} in the last 7 days, for ${f.people} ${f.people === 1 ? 'person' : 'people'}.`}</p></div>
        <div className="flex h-9 shrink-0 items-end gap-[3px]" aria-hidden="true">{f.daily.map((d) => <span key={d.day} title={d.day} className={`w-1.5 rounded-sm ${d.n ? 'bg-[#B4532A]' : 'bg-[#ECE8DD]'}`} style={{ height: `${Math.max(8, (d.n / top) * 100)}%` }} />)}</div>
      </div>
      {f.list.length > 0 && <ul className="mt-3 divide-y divide-[#F1EEE5]">{f.list.slice(0, 12).map((x) => (
        <li key={x.hash} className={x.solved_at ? 'opacity-60' : ''}>
          <button onClick={() => setOpen(x.hash)} className="flex min-h-[52px] w-full items-center gap-3 py-2 text-left">
            <span className="min-w-0 flex-1"><span translate="no" className="block truncate text-[13px] font-semibold text-[#0F172A]">{x.message}</span><span className="block text-xs text-[#5B6B82]"><span translate="no">{x.page}</span> · <span>{`${x.people} ${x.people === 1 ? 'person' : 'people'}`}</span> · <span>{formatRelative(x.last_at)}</span></span></span>
            {x.solved_at && <Check size={16} className="shrink-0 text-[#047857]" />}<ChevronRight size={16} className="shrink-0 text-[#5B6B82]" />
          </button>
        </li>))}</ul>}
      {open && <FaultFile hash={open} onClose={() => setOpen('')} onSolved={() => job<Faults>('admin_solve_error', { p_hash: open }).then(setF)} />}
    </Card>
  );
}
