// The file of a page that failed: since when, on what, and the steps that led to it.
import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { green, Part, plain, SideWindow, when } from '@/components/CaseFile';
import { job } from '@/lib/jobs';
import { lasting } from '@/lib/case';

interface Crumb { k: 'page' | 'tap' | 'net' | 'server'; v: string; s: number }
interface Fault { ref: string; message: string; page: string; stack: string | null; times: number; people: number; first_at: string; last_at: string; version: string | null; phones: Record<string, number>; roles: Record<string, number>; solved_at: string | null; days: [string, number][]; versions: Record<string, number>; nets: Record<string, number>; moments: { id: number; at: string; version: string; phone: string; net: string; crumbs: Crumb[] }[] }
const STEP = { page: 'Page opened', tap: 'Touched', net: 'Network', server: 'The server said no' }, HUE = { page: '#4B8BF4', tap: '#9B73F0', net: '#C98A12', server: '#E0603F' };
const Split = ({ title, of }: { title: string; of: Record<string, number> }) => { const all = Object.values(of).reduce((a, b) => a + b, 0); return all ? <div><p className="text-xs font-semibold text-[#5B6B82]">{title}</p>{Object.entries(of).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, n]) => <p key={k} className="mt-1.5 flex items-center gap-2 text-[13px]"><span className="w-24 shrink-0 truncate font-semibold">{k}</span><span className="h-2 flex-1 overflow-hidden rounded-full bg-[#F1EEE5]"><span className="block h-full rounded-full bg-[#19A97B]" style={{ width: `${(n / all) * 100}%` }} /></span><span className="w-10 text-right tabular-nums text-[#5B6B82]">{Math.round((n / all) * 100)}%</span></p>)}</div> : null; };

export function FaultFile({ hash, onClose, onSolved }: { hash: string; onClose: () => void; onSolved: () => Promise<unknown> }) {
  const [f, setF] = useState<Fault | null>(null), [i, setI] = useState(0), [bad, setBad] = useState('');
  useEffect(() => { job<Fault>('admin_fault', { p_hash: hash }).then(setF, (e: Error) => setBad(e.message)); }, [hash]);
  if (!f) return <SideWindow title="Incident file" onClose={onClose} head={<div className="flex h-32 items-center justify-center">{bad ? <p role="alert">{bad}</p> : <Loader2 className="animate-spin" aria-label="Loading" />}</div>}>{null}</SideWindow>;
  const top = Math.max(1, ...f.days.map((d) => d[1])), m = f.moments[i];
  return (
    <SideWindow title={f.ref} onClose={onClose} footer={<div className="flex gap-2"><button onClick={onClose} className={`${plain} flex-1`}>Close</button>{!f.solved_at && <button onClick={() => void onSolved().then(onClose, (e: Error) => setBad(e.message))} className={`${green} flex-1`}>Mark as repaired</button>}</div>}
      head={<><p translate="no" className="pr-12 text-xs font-semibold text-[#C7D6CE]">{f.ref} · {f.page}</p><h2 translate="no" className="mt-2 break-words pr-8 text-lg font-semibold leading-snug">{f.message}</h2>
        <dl className="mt-3 grid grid-cols-3 gap-2">{([['Times', f.times], ['People', f.people], ['Last seen', when(f.last_at)]] as const).map(([l, v]) => <div key={l} className="obs-glass rounded-xl px-3 py-2"><dt className="text-[11px] text-[#9FB5AB]">{l}</dt><dd className="mt-0.5 text-sm font-semibold tabular-nums">{v}</dd></div>)}</dl>
        <div className="mt-4 flex h-16 items-end gap-[3px]" role="img" aria-label={`${f.times} times`}>{f.days.map(([d, n]) => <span key={d} title={`${d}: ${n}`} className="flex-1 rounded-t" style={{ height: `${n ? Math.max(8, (n / top) * 100) : 4}%`, background: n ? '#F0845C' : 'rgba(255,255,255,.12)' }} />)}</div><div className="mt-1 flex justify-between text-[11px] text-[#9FB5AB]"><span>30 days ago</span><span>Today</span></div></>}>
      {bad && <p role="alert" className="text-sm font-semibold text-[#B91C1C]">{bad}</p>}
      <Part title="The steps before the fault" note="Pages and kinds of buttons only: never a word that was typed or shown.">{!m ? <p className="text-sm text-[#5B6B82]">No step was recorded yet. The next time it happens, they will be here.</p> : <>
        {f.moments.length > 1 && <div className="mb-2 flex gap-2 overflow-x-auto pb-1">{f.moments.map((x, n) => <button key={x.id} onClick={() => setI(n)} aria-pressed={n === i} className={`min-h-[40px] shrink-0 rounded-full border px-3 text-xs font-semibold ${n === i ? 'border-[#0B1A15] bg-[#0B1A15] text-white' : 'border-[#E4DFD0] bg-white text-[#475569]'}`}>{when(x.at)}</button>)}</div>}
        <ol className="ml-[7px] border-l border-[#E4DFD0]">{m.crumbs.slice().reverse().map((c, n) => <li key={n} className="relative flex items-baseline gap-3 py-2 pl-5"><span className="absolute -left-[5px] top-[14px] h-[9px] w-[9px] rounded-full ring-[3px] ring-[#FDFBF4]" style={{ background: HUE[c.k] }} /><span className="min-w-0 flex-1 text-sm"><b className="font-semibold">{STEP[c.k]}</b> <span translate="no" className="text-[#5B6B82]">{c.v}</span></span><span className="text-xs tabular-nums text-[#5B6B82]">−{c.s < 60 ? `${c.s} s` : lasting(c.s / 60)}</span></li>)}<li className="relative py-2 pl-5"><span className="absolute -left-[7px] top-[12px] h-[13px] w-[13px] rounded-full bg-[#C2492A] ring-[3px] ring-[#FDFBF4]" /><b className="text-sm text-[#A33A1B]">The page failed</b><span className="ml-2 text-xs text-[#5B6B82]">{when(m.at, true)}</span></li></ol></>}</Part>
      <Part title="Who meets it"><div className="grid gap-5 sm:grid-cols-2"><Split title="Phone" of={f.phones} /><Split title="Account" of={f.roles} /><Split title="Version" of={f.versions} /><Split title="Network" of={f.nets} /></div></Part>
      {f.stack && <Part title="For the developer"><pre translate="no" className="max-h-56 overflow-auto whitespace-pre-wrap break-all rounded-xl bg-[#0B1A15] p-3 text-[11px] leading-relaxed text-[#C7D6CE]">{f.stack}</pre></Part>}
    </SideWindow>
  );
}
