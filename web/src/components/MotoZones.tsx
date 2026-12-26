// Districts where motorcycle taxis are banned, all day or at some hours.
// Riders see them; the team edits them (Rules page). The database refuses the
// booking, whatever the phone sends (moto_closed).
import { useCallback, useEffect, useState } from 'react';
import { Bike } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { useCountry } from '@/lib/country-config';
import { Card } from '@/components/ui';

interface Zone { id: string; name: string; lat: number; lng: number; radius_m: number; from_time: string | null; to_time: string | null; reference: string | null; is_active: boolean }
type Run = (fn: () => Promise<unknown>, ok: string) => Promise<void>;

function useZones() {
  const [zones, setZones] = useState<Zone[]>([]);
  const load = useCallback(() => { void supabase.from('moto_zones').select('*').order('name').then(({ data }) => setZones((data as Zone[]) ?? [])); }, []);
  useEffect(load, [load]);
  return { zones, load };
}
const hours = (z: Zone) => (z.from_time && z.to_time ? `from ${z.from_time.slice(0, 5)} to ${z.to_time.slice(0, 5)}` : 'all day');

export function MotoZoneNotice() {
  const { profile } = useAuth();
  const { zones } = useZones();
  const active = zones.filter((z) => z.is_active);
  if (!/moto/i.test(profile?.vehicle_type ?? '') || active.length === 0) return null;
  return (
    <Card className="mb-5 p-4">
      <p className="flex items-center gap-2 text-sm font-semibold"><Bike size={17} className="text-[#B45309]" /> Districts closed to motos</p>
      <ul className="mt-2 space-y-1 text-sm text-[#475569]">{active.map((z) => <li key={z.id} className="flex justify-between gap-3"><span translate="no">{z.name}</span><span className="font-semibold">{hours(z)}</span></li>)}</ul>
      <p className="mt-2 text-xs text-[#5B6B82]">We send you no trip there at these hours. Riding there can cost you your motorcycle.</p>
    </Card>
  );
}

const field = 'w-full min-w-0 rounded-xl border border-[#E2E8F0] bg-white px-3 py-2.5 text-sm outline-none focus:border-[#047857]';
const lab = 'mb-1 block text-xs font-semibold text-[#5B6B82]';
const EMPTY = { name: '', lat: '', lng: '', radius: '600', from: '', to: '', reference: '' };

export function MotoZonesAdmin({ run }: { run: Run }) {
  const { zones, load } = useZones();
  const [edit, setEdit] = useState<string | null>(null);
  const [f, setF] = useState(EMPTY);
  const set = (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const start = (z?: Zone) => { setEdit(z?.id ?? 'new'); setF(z ? { name: z.name, lat: String(z.lat), lng: String(z.lng), radius: String(z.radius_m), from: z.from_time?.slice(0, 5) ?? '', to: z.to_time?.slice(0, 5) ?? '', reference: z.reference ?? '' } : EMPTY); };
  const ok = f.name.trim().length > 1 && f.lat !== '' && f.lng !== '' && Number(f.radius) >= 100 && Number(f.radius) <= 5000 && Boolean(f.from) === Boolean(f.to);
  const write = (fn: () => PromiseLike<{ error: { message: string } | null }>, msg: string) => run(async () => { const { error } = await fn(); if (error) throw new Error('Could not save. Check the figures.'); setEdit(null); load(); }, msg);
  const save = () => {
    const row = { name: f.name.trim(), lat: Number(f.lat), lng: Number(f.lng), radius_m: Math.round(Number(f.radius)), from_time: f.from || null, to_time: f.to || null, reference: f.reference.trim() || null, updated_at: new Date().toISOString() };
    void write(() => (edit === 'new' ? supabase.from('moto_zones').insert(row) : supabase.from('moto_zones').update(row).eq('id', edit)), 'District saved.');
  };
  return (
    <Card className="p-5">
      <div className="flex items-start justify-between gap-3">
        <div><p className="flex items-center gap-2 font-semibold"><Bike size={18} className="text-[#B45309]" /> Districts closed to motos</p><p className="mt-0.5 text-xs text-[#5B6B82]">No moto ride or delivery starts or ends inside these circles. Check them on site: the edges are approximate.</p></div>
        <button onClick={() => start()} className="min-h-[40px] shrink-0 rounded-xl border border-[#E2E8F0] px-3 text-xs font-semibold">Add</button>
      </div>
      <ul className="mt-3 divide-y divide-[#F1F5F9]">
        {zones.map((z) => (
          <li key={z.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
            <span className="min-w-0"><span className="font-semibold" translate="no">{z.name}</span> <span className={z.is_active ? 'text-[#475569]' : 'text-[#5B6B82] line-through'}>{hours(z)}</span><span className="block text-xs text-[#5B6B82]" translate="no">{z.radius_m} m · {z.reference}</span></span>
            <span className="flex gap-2">
              <button onClick={() => start(z)} className="min-h-[40px] rounded-xl border border-[#E2E8F0] px-3 text-xs font-semibold">Change</button>
              <button onClick={() => void write(() => supabase.from('moto_zones').update({ is_active: !z.is_active }).eq('id', z.id), 'District saved.')} className="min-h-[40px] rounded-xl border border-[#E2E8F0] px-3 text-xs font-semibold">{z.is_active ? 'Switch off' : 'Switch on'}</button>
            </span>
          </li>
        ))}
      </ul>
      <MotoPeople run={run} />
      {edit && (
        <div className="mt-3 grid grid-cols-2 gap-3 rounded-2xl bg-[#F8FAFC] p-4">
          <label className="col-span-2"><span className={lab}>District</span><input value={f.name} onChange={set('name')} className={field} /></label>
          <label><span className={lab}>Latitude</span><input inputMode="decimal" value={f.lat} onChange={set('lat')} className={field} /></label>
          <label><span className={lab}>Longitude</span><input inputMode="decimal" value={f.lng} onChange={set('lng')} className={field} /></label>
          <label className="col-span-2"><span className={lab}>Radius in metres</span><input type="number" min={100} max={5000} value={f.radius} onChange={set('radius')} className={field} /></label>
          <label><span className={lab}>Closed from</span><input type="time" value={f.from} onChange={set('from')} className={field} /></label>
          <label><span className={lab}>Closed until</span><input type="time" value={f.to} onChange={set('to')} className={field} /></label>
          <p className="col-span-2 text-xs text-[#5B6B82]">Leave both hours empty for a ban all day.</p>
          <label className="col-span-2"><span className={lab}>Order or decision</span><input value={f.reference} onChange={set('reference')} className={field} /></label>
          <button onClick={() => setEdit(null)} className="min-h-[44px] rounded-xl border border-[#E2E8F0] bg-white text-sm font-semibold">Cancel</button>
          <button onClick={save} disabled={!ok} className="min-h-[44px] rounded-xl bg-[#0F172A] text-sm font-semibold text-white disabled:opacity-50">Save</button>
        </div>
      )}
    </Card>
  );
}

/** One passenger, or two where the authority allows it. */
function MotoPeople({ run }: { run: Run }) {
  const { country } = useCountry();
  const [n, setN] = useState<number | null>(null);
  const [pct, setPct] = useState<number | null>(null);
  useEffect(() => { void supabase.rpc('moto_second_pct').then(({ data }) => setPct(data as number | null)); }, []);
  const load = useCallback(() => { void supabase.rpc('moto_people', { p_country: country.code }).then(({ data }) => setN((data as number | null) ?? 1)); }, [country.code]);
  useEffect(load, [load]);
  if (n === null) return null;
  return (
    <div className="mt-3 rounded-2xl border border-[#E9DDB4] bg-[#FDFBF4] p-4">
      <p className="text-sm font-semibold">Passengers on a moto <span translate="no">({country.name})</span></p>
      <p className="mt-0.5 text-xs text-[#475569]">In Cameroon, article 13 of decree 2008/3447/PM asks for a seat for two, driver included, and two helmets. Choose 2 only with a written answer from the ministry and the insurer.</p>
      <div role="radiogroup" aria-label="Passengers on a moto" className="mt-3 flex gap-2">
        {[1, 2].map((k) => <button key={k} role="radio" aria-checked={n === k} onClick={() => { if (n !== k) void run(async () => { const { error } = await supabase.rpc('admin_set_moto_people', { p_country: country.code, p_people: k }); if (error) throw new Error('Could not save. Try again.'); load(); }, 'Saved.'); }} className={`min-h-[44px] flex-1 rounded-xl text-sm font-semibold ${n === k ? 'bg-[#0F172A] text-white' : 'mbx-line'}`}>{k}</button>)}
      </div>
      {n === 2 && pct !== null && (
        <label className="mt-3 flex items-center justify-between gap-3 text-sm"><span><span className="block font-semibold">Second passenger</span><span className="block text-xs text-[#475569]">Added to the price of the trip</span></span>
          <select value={pct} onChange={(e) => { const v = Number(e.target.value); void run(async () => { const { error } = await supabase.rpc('admin_set_moto_second', { p_pct: v }); if (error) throw new Error('Could not save. Try again.'); setPct(v); }, 'Saved.'); }} translate="no" className="min-h-[44px] rounded-xl border border-[#E2E8F0] bg-white px-3 font-semibold">{[...new Set([0, 25, 50, 75, 100, pct])].sort((a, b) => a - b).map((v) => <option key={v} value={v}>+{v} %</option>)}</select>
        </label>
      )}
    </div>
  );
}
