// Team: what each size of vehicle carries, and how much more it costs than a car.
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { job } from '@/lib/jobs';
import { formatXaf } from '@/lib/utils';
import { Card } from '@/components/ui';
import { ServiceArt } from '@/components/ServiceArt';
import { SIZES, sized, type VehicleSize } from '@/lib/vehicle-size';

interface Row { size: VehicleSize; seats: number; bags: number; pct: number; example: number; vehicles: number; trips_30d: number }
const field = 'min-h-[44px] w-full rounded-xl border border-[#E2E8F0] bg-white px-3 text-sm outline-none focus:border-[#047857]';
const lab = 'mb-1 block text-[12px] font-semibold text-[#475569]';

export function AdminVehicleSizes() {
  const [rows, setRows] = useState<Row[]>([]), [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { void supabase.rpc('admin_vehicle_sizes').then(({ data }) => setRows((data as Row[]) ?? [])); }, []);
  if (!rows.length) return null;
  const base = rows[0].example;
  const set = (size: VehicleSize, k: 'seats' | 'bags' | 'pct', v: number) => setRows(rows.map((r) => (r.size === size ? { ...r, [k]: v } : r)));
  const save = async () => {
    setBusy(true); setMsg(null);
    try { setRows(await job<Row[]>('admin_set_vehicle_sizes', { p: Object.fromEntries(rows.map((r) => [r.size, { seats: r.seats, bags: r.bags, pct: r.pct }])) }) ?? rows); setMsg({ ok: true, text: 'Saved. The next bookings use these rules.' }); }
    catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); }
    setBusy(false);
  };
  return (
    <Card className="mb-6 p-5">
      <p className="text-sm font-semibold">Vehicle sizes: people, suitcases and price</p>
      <p className="mt-1 text-xs text-[#5B6B82]">The app takes the smallest size that carries the group. The supplement is added to the fare of a car: trips, airport, other cities, by the hour and border relay. Commission and tax are counted on the whole fare.</p>
      <ul className="mt-3 divide-y divide-[#F1EEE5]">{rows.map((r) => (
        <li key={r.size} className="py-3.5">
          <div className="flex items-center gap-3"><span className="flex w-[48px] shrink-0 justify-center"><ServiceArt name={SIZES[r.size].art} width={44} /></span>
            <p className="min-w-0 flex-1 text-sm font-semibold"><span>{r.size === 'car' ? 'Car' : SIZES[r.size].name}</span><span className="block text-xs font-normal text-[#5B6B82]"><span>{`${r.vehicles} vehicles`}</span> · <span>{`${r.trips_30d} trips in 30 days`}</span></span></p>
            <p className="shrink-0 text-right text-sm font-semibold"><span translate="no">{formatXaf(sized(base, r.pct))}</span><span className="block text-xs font-normal text-[#5B6B82]">for 10 km</span></p></div>
          <div className="mt-2 grid grid-cols-3 gap-2.5">
            <label><span className={lab}>People</span><input type="number" min={1} max={30} value={r.seats} onChange={(e) => set(r.size, 'seats', Number(e.target.value))} className={field} /></label>
            <label><span className={lab}>Suitcases</span><input type="number" min={0} max={20} value={r.bags} onChange={(e) => set(r.size, 'bags', Number(e.target.value))} className={field} /></label>
            <label><span className={lab}>Supplement (%)</span><input type="number" min={0} max={300} disabled={r.size === 'car'} value={r.pct} onChange={(e) => set(r.size, 'pct', Number(e.target.value))} className={`${field} disabled:bg-[#F8FAFC]`} /></label>
          </div>
        </li>))}</ul>
      {msg && <p role="status" className={`mt-2 rounded-xl px-4 py-3 text-sm font-semibold ${msg.ok ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#FEF2F2] text-[#B91C1C]'}`}>{msg.text}</p>}
      <button onClick={() => void save()} disabled={busy} className="mt-3 min-h-[44px] rounded-xl bg-[#047857] px-6 text-sm font-semibold text-white disabled:opacity-50">Save</button>
    </Card>
  );
}
