// The rules of the shared taxi, as numbers the team can change the day the ministry
// answers: price per seat, when a trip counts as two fares, how long a detour may be.
import { useCallback, useEffect, useState } from 'react';
import { CarFront, Plus, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { job } from '@/lib/jobs';
import { formatXaf } from '@/lib/utils';
import { Card } from '@/components/ui';

interface Route { a: string; b: string; city: string; fares: number }
interface Rules { day: number; night: number; night_from: string; night_to: string; km_per_fare: number; max_fares: number; seats: number; max_detour_min: number; max_wait_min: number; free_wait_min: number; routes: Route[] }
interface Loaded { rules: Rules; open: boolean; places: string[]; running: number; seats_30d: number }

const field = 'min-h-[44px] w-full rounded-xl border border-[#E2E8F0] bg-white px-3 text-sm outline-none focus:border-[#047857]';
const lab = 'mb-1 block text-[12px] font-semibold text-[#475569]';
const NUMBERS: [keyof Rules, string][] = [['day', 'One fare by day (FCFA)'], ['night', 'One fare by night (FCFA)'], ['km_per_fare', 'Kilometres for one fare'], ['max_fares', 'Most fares for one trip'],
  ['max_detour_min', 'Longest detour (minutes)'], ['max_wait_min', 'Longest wait for a seat (minutes)'], ['free_wait_min', 'Wait at the pickup (minutes)']];

export function AdminSharedTaxi() {
  const [d, setD] = useState<Loaded | null>(null);
  const [km, setKm] = useState(8);
  const [add, setAdd] = useState({ a: '', b: '', fares: 2 });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(async () => { const { data } = await supabase.rpc('admin_shared_taxi'); if (data) setD(data as Loaded); }, []);
  useEffect(() => { void load(); }, [load]);
  if (!d) return null;
  const r = d.rules, set = (p: Partial<Rules>) => setD({ ...d, rules: { ...r, ...p } });
  const fares = Math.min(Math.max(Math.ceil(km / Math.max(r.km_per_fare, 1)), 1), r.max_fares);
  const save = async (next: Rules) => {
    setBusy(true); setMsg(null);
    try { await job('admin_set_shared_taxi', { p: next }); setMsg({ ok: true, text: 'Saved. The next bookings use these rules.' }); setAdd({ a: '', b: '', fares: 2 }); await load(); }
    catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); }
    setBusy(false);
  };
  const town = add.a.split(', ')[1];
  const place = (key: 'a' | 'b', label: string, list: string[]) => (
    <label className="min-w-0"><span className={lab}>{label}</span><select value={add[key]} onChange={(e) => setAdd({ ...add, [key]: e.target.value, ...(key === 'a' ? { b: '' } : {}) })} className={field}><option value="">Choose</option>{list.map((x) => <option key={x} value={x} translate="no">{x}</option>)}</select></label>
  );
  return (
    <Card className="mb-6 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1"><p className="flex items-center gap-2 text-sm font-semibold"><CarFront size={17} className="text-[#A8861B]" /> Shared taxi: price per person</p>
          <p className="mt-1 text-xs text-[#5B6B82]">A long trip counts as several fares. No official text says from which distance: these numbers are ours until the ministry answers.</p></div>
        <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${d.open ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#FFFBEB] text-[#854D0E]'}`}>{d.open ? 'Open here' : 'Closed: waiting for the ministry'}</span>
      </div>
      <p className="mt-2 text-xs text-[#5B6B82]">{`Now: ${d.running} shared taxis on the road. Last 30 days: ${d.seats_30d} seats.`}</p>
      {msg && <p role="status" className={`mt-3 rounded-xl px-4 py-3 text-sm font-semibold ${msg.ok ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#FEF2F2] text-[#B91C1C]'}`}>{msg.text}</p>}
      <div className="mt-4 grid grid-cols-2 items-end gap-3 lg:grid-cols-4">
        {NUMBERS.map(([k, t]) => <label key={k}><span className={lab}>{t}</span><input type="number" min={1} value={r[k] as number} onChange={(e) => set({ [k]: Number(e.target.value) })} className={field} /></label>)}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl bg-[#FDFBF4] p-3 text-sm"><span>Example:</span><input aria-label="Kilometres" type="number" min={1} max={60} value={km} onChange={(e) => setKm(Math.max(1, Number(e.target.value) || 1))} className="min-h-[44px] w-20 rounded-lg border border-[#E2E8F0] px-2 text-sm" /><span>km</span>
        <b>{fares === 1 ? `1 fare, ${formatXaf(r.day)} per person` : `${fares} fares, ${formatXaf(r.day * fares)} per person`}</b><span className="text-xs text-[#5B6B82]">{`Full taxi: ${formatXaf(r.day * fares * r.seats)}`}</span></div>

      <p className="mt-5 text-sm font-semibold">Routes with their own number of fares</p>
      <p className="text-xs text-[#5B6B82]">They come before the distance, in both directions.</p>
      <ul className="mt-2 divide-y divide-[#F1EEE5]">{r.routes.map((x, i) => (
        <li key={`${x.a}${x.b}`} className="flex min-h-[48px] items-center gap-3 text-sm"><span translate="no" className="min-w-0 flex-1 truncate font-semibold">{x.a} ↔ {x.b} <span className="font-normal text-[#5B6B82]">{x.city}</span></span><span>{x.fares === 1 ? '1 fare' : `${x.fares} fares`}</span>
          <button aria-label="Remove" onClick={() => set({ routes: r.routes.filter((_, j) => j !== i) })} className="flex h-11 w-11 items-center justify-center text-[#5B6B82]"><X size={16} /></button></li>
      ))}</ul>
      <div className="mt-2 grid grid-cols-2 items-end gap-3 sm:grid-cols-[1fr_1fr_90px_auto]">
        {place('a', 'From', d.places)}{place('b', 'To', d.places.filter((x) => town && x.endsWith(`, ${town}`) && x !== add.a))}
        <label><span className={lab}>Fares</span><input type="number" min={1} max={6} value={add.fares} onChange={(e) => setAdd({ ...add, fares: Number(e.target.value) })} className={field} /></label>
        <button disabled={!add.a || !add.b} onClick={() => { set({ routes: [...r.routes, { a: add.a.split(', ')[0], b: add.b.split(', ')[0], city: town, fares: add.fares }] }); setAdd({ a: '', b: '', fares: 2 }); }} className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[#E2E8F0] px-3 text-sm font-semibold disabled:opacity-50"><Plus size={15} /> Add</button>
      </div>
      <button disabled={busy} onClick={() => void save(r)} className="mt-4 min-h-[46px] rounded-xl bg-[#047857] px-6 text-sm font-semibold text-white disabled:opacity-50">Save</button>
    </Card>
  );
}
