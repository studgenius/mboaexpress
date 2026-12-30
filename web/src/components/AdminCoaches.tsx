// Team: intercity bus companies, their stations, departures and prices.
import { DepartureBoard } from '@/components/AdminScenes';
import { useCallback, useEffect, useState } from 'react';
import { BusFront, Loader2, MapPin, Plus, Trash2, X } from 'lucide-react';
import { Card, EmptyState, PageHeader, Spinner } from '@/components/ui';
import { Drawer } from '@/components/Drawer';
import { LiveMap } from '@/components/LiveMap';
import { MoneyInput } from '@/components/MoneyInput';
import { supabase } from '@/lib/supabase';
import { parseTimes } from '@/lib/coach-times';
import type { CoachCompany, CoachStation } from '@/lib/coaches';

const field = 'mt-1 w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2.5 text-sm outline-none focus:border-[#047857]';
const lab = 'text-[12px] font-semibold text-[#475569]';
interface Service { from: string; to: string; class: string; price: string; return_price: string; duration_min: string; times: string }
type Draft = Omit<CoachCompany, 'services'> & { services: Service[] };
interface Country { code: string; name: string; currency_code: string }
const key = () => Math.random().toString(36).slice(2, 10);

export function AdminCoaches() {
  const [list, setList] = useState<CoachCompany[] | null>(null);
  const [countries, setCountries] = useState<Country[]>([]);
  const [open, setOpen] = useState<Draft | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    const [n, c] = await Promise.all([supabase.rpc('coach_network', { p_all: true }), supabase.from('countries').select('code, name, currency_code').order('name')]);
    setError(n.error ? 'Could not load the bus companies.' : '');
    setList((n.data as CoachCompany[] | null) ?? []); setCountries((c.data as Country[] | null) ?? []);
  }, []);
  useEffect(() => { void load(); }, [load]);
  const edit = (c: CoachCompany) => setOpen({ ...c, services: c.services.map((s) => ({ from: s.from, to: s.to, class: s.class, price: String(s.price ?? ''), return_price: String(s.return_price ?? ''), duration_min: String(s.duration_min ?? ''), times: s.departures.join(' ') })) });
  const add = () => {
    const c = countries.find((x) => x.code === 'CM') ?? countries[0];
    if (c) setOpen({ id: '', country: c.code, country_name: c.name, currency: c.currency_code, name: '', phone: '', website: '', source: '', checked_on: new Date().toISOString().slice(0, 10), status: 'draft', stations: [], services: [] });
  };
  if (!list) return <Spinner />;
  return (
    <>
      <PageHeader title="Intercity buses" subtitle="Companies, stations, departures and prices. Check them with the company before publishing."
        action={<button onClick={add} className="flex min-h-[44px] items-center gap-2 rounded-xl bg-[#0F172A] px-4 text-sm font-semibold text-white"><Plus size={16} /> Add a company</button>} />
      {error && <p role="alert" className="mb-4 rounded-xl bg-[#FEF2F2] px-4 py-3 text-sm font-semibold text-[#B91C1C]">{error}</p>}
      <DepartureBoard list={list} onOpen={edit} />
      {list.length === 0 ? <Card><EmptyState icon={<BusFront size={22} />} title="No bus company yet" subtitle="Add the first company with its stations and prices." /></Card> : (
        <Card className="divide-y divide-[#F1F5F9]">
          {list.map((c) => (
            <button key={c.id} onClick={() => edit(c)} className="flex w-full items-center gap-3.5 px-4 py-3.5 text-left hover:bg-[#F8FAFC] sm:px-5">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#047857]"><BusFront size={20} /></span>
              <span className="min-w-0 flex-1"><span translate="no" className="block text-sm font-semibold">{c.name}</span><span className="block text-xs text-[#5B6B82]"><span translate="no">{c.country_name}</span> · <span>{`${c.stations.length} stations, ${c.services.length} routes`}</span></span></span>
              <span className={`shrink-0 rounded-full px-2.5 py-1 text-[12px] font-bold ${c.status === 'published' ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#F1F5F9] text-[#475569]'}`}>{c.status === 'published' ? 'Published' : 'Draft'}</span>
            </button>
          ))}
        </Card>
      )}
      {open && <Editor start={open} countries={countries} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); void load(); }} />}
    </>
  );
}

const why = (m: string) => (m.includes('SERVICE_NEEDED') ? 'Add at least one route before publishing.' : m.includes('duplicate') ? 'This name already exists.' : m.includes('UNPUBLISH') ? 'Set the company to Draft and save before deleting it.'
  : m.includes('website') ? 'The website must start with https://' : m.includes('phone') ? 'Check the phone number.' : m.includes('check constraint') || m.includes('null value') ? 'Check the names, stations and routes.' : 'Could not save. Try again.');

function Editor({ start, countries, onClose, onSaved }: { start: Draft; countries: Country[]; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState(start);
  const [sel, setSel] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const set = (p: Partial<Draft>) => setF((x) => ({ ...x, ...p }));
  const station = (i: number, p: Partial<CoachStation>) => setF((x) => ({ ...x, stations: x.stations.map((s, k) => (k === i ? { ...s, ...p } : s)) }));
  const service = (i: number, p: Partial<Service>) => setF((x) => ({ ...x, services: x.services.map((s, k) => (k === i ? { ...s, ...p } : s)) }));
  const addStation = async () => {
    const { data } = await supabase.rpc('city_centres', { p_country: f.country });
    const c = (data as { name: string; lat: number; lng: number }[] | null)?.find((x) => !f.stations.some((s) => s.city === x.name));
    set({ stations: [...f.stations, { id: key(), city: c?.name ?? '', name: '', hint: '', lat: c?.lat ?? 4.05, lng: c?.lng ?? 9.7, exact: false }] }); setSel(f.stations.length);
  };
  const done = (error: { message: string } | null) => { setBusy(false); if (error) setMsg(why(error.message)); else onSaved(); };
  const save = async () => {
    if (f.name.trim().length < 2 || f.stations.some((s) => s.name.trim().length < 2 || s.city.trim().length < 2) || f.services.some((s) => s.class.trim().length < 2 || s.from === s.to)) { setMsg('Check the names, stations and routes.'); return; }
    const services = f.services.map(({ times, ...s }) => ({ ...s, departures: parseTimes(times) }));
    if (services.some((s) => !s.departures)) { setMsg('Write the times like 06:30 14:00 18:45.'); return; }
    setBusy(true); setMsg('');
    done((await supabase.rpc('admin_save_coach', { p: { ...f, services } })).error);
  };
  const remove = async () => { setBusy(true); setMsg(''); done((await supabase.rpc('admin_delete_coach', { p_company: f.id })).error); };
  const names = f.stations.map((s) => <option key={s.id} value={s.id}>{s.city} · {s.name}</option>);
  return (
    <Drawer open wide onClose={onClose} title={f.id ? 'Bus company' : 'Add a company'} subtitle="Passengers see it once it is published and the country is open."
      footer={<div className="space-y-2">
        {msg && <p role="alert" className="text-xs font-semibold text-[#B91C1C]">{msg}</p>}
        <div className="flex gap-2">
          {f.id && start.status === 'draft' && <button onClick={remove} disabled={busy} aria-label="Delete the company" className="flex min-h-[48px] w-12 items-center justify-center rounded-xl border border-[#FECACA] text-[#B91C1C]"><Trash2 size={17} /></button>}
          <button onClick={save} disabled={busy} className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#047857] text-sm font-semibold text-white disabled:opacity-60">{busy && <Loader2 size={15} className="animate-spin" />} Save the company</button>
        </div>
      </div>}>
      <div className="grid grid-cols-2 gap-3">
        <label className="col-span-2"><span className={lab}>Name</span><input className={field} maxLength={80} value={f.name} onChange={(e) => set({ name: e.target.value })} /></label>
        <label><span className={lab}>Country</span><select className={field} disabled={Boolean(f.id)} value={f.country} onChange={(e) => { const c = countries.find((x) => x.code === e.target.value); if (c) set({ country: c.code, country_name: c.name, currency: c.currency_code }); }}>{countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select></label>
        <label><span className={lab}>Status</span><select className={field} value={f.status} onChange={(e) => set({ status: e.target.value as Draft['status'] })}><option value="draft">Draft</option><option value="published">Published</option></select></label>
        <label><span className={lab}>Phone</span><input type="tel" className={field} maxLength={20} value={f.phone ?? ''} onChange={(e) => set({ phone: e.target.value })} /></label>
        <label><span className={lab}>Checked on</span><input type="date" className={field} value={f.checked_on ?? ''} onChange={(e) => set({ checked_on: e.target.value })} /></label>
        <label className="col-span-2"><span className={lab}>Website</span><input type="url" className={field} maxLength={200} placeholder="https://" value={f.website ?? ''} onChange={(e) => set({ website: e.target.value })} /></label>
        <label className="col-span-2"><span className={lab}>Source and notes (team only)</span><textarea rows={2} className={field} maxLength={300} value={f.source ?? ''} onChange={(e) => set({ source: e.target.value })} /></label>
      </div>

      <div className="mb-2 mt-6 flex items-center justify-between"><h3 className="text-sm font-semibold">Stations</h3><button onClick={addStation} className="flex min-h-[40px] items-center gap-1.5 text-xs font-semibold text-[#047857]"><Plus size={14} /> Add a station</button></div>
      {sel !== null && f.stations[sel] && <><p className="mb-2 text-xs text-[#5B6B82]">Tap the map to place the station.</p><div className="mb-3 h-[240px] overflow-hidden rounded-2xl border border-[#E2E8F0]"><LiveMap key={f.stations[sel].id} pickup={f.stations[sel]} onPick={(p) => station(sel, { lat: Number(p.lat.toFixed(5)), lng: Number(p.lng.toFixed(5)), exact: true })} /></div></>}
      <ul className="space-y-2">{f.stations.map((s, i) => (
        <li key={s.id} className={`rounded-xl border p-2.5 ${sel === i ? 'border-[#047857] bg-[#F0FDF4]' : 'border-[#E2E8F0]'}`}>
          <div className="flex items-center gap-1.5">
            <input aria-label="City" placeholder="City" maxLength={60} value={s.city} onChange={(e) => station(i, { city: e.target.value })} className="min-w-0 flex-1 rounded-lg border border-[#E2E8F0] px-2 py-2 text-sm" />
            <input aria-label="Station or neighbourhood" placeholder="Station or neighbourhood" maxLength={80} value={s.name} onChange={(e) => station(i, { name: e.target.value })} className="min-w-0 flex-1 rounded-lg border border-[#E2E8F0] px-2 py-2 text-sm" />
            <button onClick={() => { set({ stations: f.stations.filter((_, k) => k !== i), services: f.services.filter((v) => v.from !== s.id && v.to !== s.id) }); setSel(null); }} aria-label="Remove the station" className="p-2 text-[#5B6B82] hover:text-[#B91C1C]"><X size={15} /></button>
          </div>
          <div className="mt-1.5 flex items-center gap-1.5">
            <input aria-label="Landmark" placeholder="Landmark" maxLength={120} value={s.hint ?? ''} onChange={(e) => station(i, { hint: e.target.value })} className="min-w-0 flex-1 rounded-lg border border-[#E2E8F0] px-2 py-2 text-sm" />
            <button onClick={() => setSel(sel === i ? null : i)} aria-pressed={sel === i} className={`flex min-h-[40px] items-center gap-1 rounded-lg px-2 text-xs font-semibold ${s.exact ? 'text-[#047857]' : 'text-[#B45309]'}`}><MapPin size={14} /> {s.exact ? 'Placed' : 'To place'}</button>
          </div>
        </li>
      ))}</ul>

      <div className="mb-2 mt-6 flex items-center justify-between"><h3 className="text-sm font-semibold">Routes and prices</h3><button disabled={f.stations.length < 2} onClick={() => set({ services: [...f.services, { from: f.stations[0].id, to: f.stations[1].id, class: 'Standard', price: '', return_price: '', duration_min: '', times: '' }] })} className="flex min-h-[40px] items-center gap-1.5 text-xs font-semibold text-[#047857] disabled:opacity-40"><Plus size={14} /> Add a route</button></div>
      <ul className="space-y-2.5">{f.services.map((s, i) => (
        <li key={i} className="rounded-xl border border-[#E2E8F0] p-3">
          <div className="grid grid-cols-2 gap-2">
            <label><span className={lab}>From</span><select className={field} value={s.from} onChange={(e) => service(i, { from: e.target.value })}>{names}</select></label>
            <label><span className={lab}>To</span><select className={field} value={s.to} onChange={(e) => service(i, { to: e.target.value })}>{names}</select></label>
            <label><span className={lab}>Class</span><input className={field} maxLength={40} value={s.class} onChange={(e) => service(i, { class: e.target.value })} /></label>
            <label><span className={lab}>Minutes of road</span><input inputMode="numeric" className={field} value={s.duration_min} onChange={(e) => service(i, { duration_min: e.target.value.replace(/\D/g, '').slice(0, 4) })} /></label>
            <label><span className={lab}>Price</span><MoneyInput code={f.currency} className={field} value={s.price} onValue={(v) => service(i, { price: v })} /></label>
            <label><span className={lab}>Return ticket</span><MoneyInput code={f.currency} className={field} value={s.return_price} onValue={(v) => service(i, { return_price: v })} /></label>
            <label className="col-span-2"><span className={lab}>Departure times</span><input className={field} placeholder="06:30 14:00 18:45" value={s.times} onChange={(e) => service(i, { times: e.target.value })} /></label>
          </div>
          <button onClick={() => set({ services: f.services.filter((_, k) => k !== i) })} className="mt-2 min-h-[36px] text-xs font-semibold text-[#B91C1C]">Remove the route</button>
        </li>
      ))}</ul>
    </Drawer>
  );
}
