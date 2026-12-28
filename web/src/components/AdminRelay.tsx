// Border relay, for the team: which crossing is open, the meeting points, the drivers of each side, the last trips.
import { useCallback, useEffect, useState } from 'react';
import { ArrowLeftRight, X } from 'lucide-react';
import { Card } from '@/components/ui';
import { supabase } from '@/lib/supabase';
import { job } from '@/lib/jobs';
import { showTripTime } from '@/lib/abroad';

interface D { id: string; name: string; side: 'near' | 'far'; country: string }
interface C { id: string; near: string; far: string; far_name: string; far_country: string; relay: 'off' | 'test' | 'open'; state: string; post: string; partner: string | null; near_meet: string | null; far_meet: string | null; drivers: D[] }
interface T { id: string; from: string; to: string; leave: string; one: string; two: string; name1: string | null; name2: string | null; crossing: string | null; refused: string | null; alert: string | null }
interface Board { test_project: boolean; crossings: C[]; choice: { id: string; name: string; country: string; city: string | null }[]; trips: T[] }
const field = 'mt-1 min-h-[44px] w-full rounded-xl border border-[#E2E8F0] bg-white px-3 text-sm outline-none focus:border-[#047857]';
const lab = 'text-[12px] font-semibold text-[#475569]';
const STATUS: Record<string, string> = { searching: 'No driver yet', accepted: 'Accepted', arrived: 'At the pickup', in_progress: 'On the road', completed: 'Done', cancelled: 'Cancelled' };

export function AdminRelay() {
  const [b, setB] = useState<Board | null>(null), [msg, setMsg] = useState('');
  const load = useCallback(async () => { const { data } = await supabase.rpc('admin_relays'); if (data) setB(data as Board); }, []);
  useEffect(() => { void load(); }, [load]);
  if (!b) return null;
  const run = async (fn: string, args: Record<string, unknown>) => { setMsg(''); try { await job(fn, args); setMsg('Saved.'); } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); } await load(); };
  return (
    <Card className="p-5">
      <p className="flex items-center gap-2 font-semibold"><ArrowLeftRight size={18} className="shrink-0 text-[#047857]" /> <span>Border relay: two drivers, one trip</span></p>
      <p className="mt-1 text-xs text-[#5B6B82]">Open to the public only with a confirmed post, a licensed partner on the other side, both meeting points and a driver on each side.</p>
      {b.crossings.map((c) => <Crossing key={c.id} c={c} b={b} run={run} />)}
      {b.trips.length > 0 && <><p className="mt-5 text-sm font-semibold">Last border trips</p>
        <ul className="divide-y divide-[#F1EEE5]">{b.trips.map((t) => <li key={t.id} className="py-3 text-[13px]"><p className="flex justify-between gap-3"><b translate="no">{t.from} → {t.to}</b><span translate="no" className="shrink-0 text-[#5B6B82]">{showTripTime(t.leave)}</span></p>
          <p className="mt-0.5 text-xs text-[#475569]"><span>1:</span> <span translate="no">{t.name1 ?? '—'}</span> · <span>{STATUS[t.one] ?? t.one}</span> &nbsp; <span>2:</span> <span translate="no">{t.name2 ?? '—'}</span> · <span>{STATUS[t.two] ?? t.two}</span></p>
          {t.refused ? <p className="text-xs font-semibold text-[#B45309]">Refused at the border</p> : t.alert && <p className="text-xs font-semibold text-[#B91C1C]">Needs a call from the team</p>}</li>)}</ul></>}
      {msg && <p role="status" className="mt-3 text-sm text-[#475569]">{msg}</p>}
    </Card>
  );
}

function Crossing({ c, b, run }: { c: C; b: Board; run: (fn: string, args: Record<string, unknown>) => Promise<void> }) {
  const [mode, setMode] = useState(c.relay), [near, setNear] = useState(c.near_meet ?? ''), [far, setFar] = useState(c.far_meet ?? '');
  const side = (s: 'near' | 'far', name: string) => (
    <div className="min-w-0"><p className={lab}>{name}</p>
      <ul className="mt-1.5 space-y-1.5">{c.drivers.filter((d) => d.side === s).map((d) => <li key={d.id} className="flex items-center justify-between gap-2 rounded-xl border border-[#ECE8DD] bg-white pl-3 text-[13px]"><span translate="no" className="min-w-0 truncate">{d.name} · {d.country}</span><button onClick={() => void run('admin_relay_driver', { p_crossing: c.id, p_driver: d.id, p_side: null })} aria-label={`Take ${d.name} off`} className="flex h-11 w-11 shrink-0 items-center justify-center text-[#B91C1C]"><X size={15} /></button></li>)}</ul>
      <select value="" aria-label="Add a driver" onChange={(e) => { if (e.target.value) void run('admin_relay_driver', { p_crossing: c.id, p_driver: e.target.value, p_side: s }); }} className={field}><option value="">Add a driver</option>{b.choice.filter((x) => !c.drivers.some((d) => d.id === x.id) && (b.test_project || x.country === (s === 'near' ? 'CM' : c.far_country))).map((x) => <option key={x.id} value={x.id}>{x.name} · {x.country}</option>)}</select></div>);
  return (
    <div className="mt-4 rounded-2xl bg-[#FBF9F2] p-4">
      <p className="text-sm font-semibold" translate="no">{c.near.split(',')[0]} ↔ {c.far.split(',')[0]}</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="sm:col-span-2"><span className={lab}>Relay</span><select value={mode} onChange={(e) => setMode(e.target.value as C['relay'])} className={field}><option value="off">Closed</option>{b.test_project && <option value="test">Test accounts only on the test project</option>}<option value="open">Open to the public</option></select></label>
        <label><span className={lab}>Meeting point, Cameroon side</span><input value={near} onChange={(e) => setNear(e.target.value)} className={field} /></label>
        <label><span className={lab}>Meeting point, other side</span><input value={far} onChange={(e) => setFar(e.target.value)} className={field} /></label>
        <button onClick={() => void run('admin_relay_set', { p_crossing: c.id, p_mode: mode, p_near_meet: near, p_far_meet: far })} className="min-h-[46px] rounded-xl bg-[#0F172A] px-4 text-sm font-semibold text-white sm:col-span-2">Save the relay</button>
        {side('near', 'Drivers, Cameroon side')}{side('far', 'Drivers, other side')}
      </div>
    </div>
  );
}
