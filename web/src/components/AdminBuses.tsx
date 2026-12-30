// Team: bus lines, their stops and fares, who may drive them, and a test bus.
import { LinePlan } from '@/components/AdminScenes';
import { useCallback, useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, BusFront, Loader2, MapPin, Plus, Trash2, X } from 'lucide-react';
import { Card, EmptyState, PageHeader, Spinner } from '@/components/ui';
import { Drawer } from '@/components/Drawer';
import { LiveMap } from '@/components/LiveMap';
import { MoneyInput } from '@/components/MoneyInput';
import { supabase } from '@/lib/supabase';
import { currencyOf } from '@/lib/money';
import type { BusLine } from '@/lib/bus';

const field = 'mt-1 w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2.5 text-sm outline-none focus:border-[#1D4ED8]';
const lab = 'text-[12px] font-semibold text-[#475569]';
interface Stop { name: string; lat: number; lng: number; fare: string }
type Draft = Omit<BusLine, 'stops' | 'holiday_extra' | 'every_min' | 'id'> & { id: string; stops: Stop[]; holiday_extra: string; every_min: string };
interface Country { code: string; name: string; currency_code: string }

export function AdminBuses() {
  const [lines, setLines] = useState<BusLine[] | null>(null);
  const [countries, setCountries] = useState<Country[]>([]);
  const [open, setOpen] = useState<Draft | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    const [n, c] = await Promise.all([supabase.rpc('bus_network', { p_all: true }), supabase.from('countries').select('code, name, currency_code').order('name')]);
    if (n.error) setError('Could not load the bus lines.'); else setError('');
    setLines((n.data as BusLine[] | null) ?? []); setCountries((c.data as Country[] | null) ?? []);
  }, []);
  useEffect(() => { void load(); }, [load]);
  const edit = (l: BusLine) => setOpen({ ...l, holiday_extra: String(l.holiday_extra || ''), every_min: String(l.every_min ?? ''), stops: l.stops.map((s) => ({ ...s, fare: s.fare === null ? '' : String(s.fare) })) });
  const add = () => {
    const c = countries.find((x) => x.code === (lines?.[0]?.country ?? 'GD')) ?? countries[0];
    if (c) setOpen({ id: '', country: c.code, country_name: c.name, currency: c.currency_code, code: '', name: '', zone: '', first_bus: null, last_bus: null, every_min: '', holiday_extra: '', fares_from: null, fares_until: null, fares_ok: true, status: 'draft', stops: [] });
  };
  if (!lines) return <Spinner />;
  const old = lines.filter((l) => !l.fares_ok || l.stops.every((s) => s.fare === null)).length;
  return (
    <>
      <PageHeader title="Bus lines" subtitle="Lines, stops and fares per country, and the drivers allowed on each line."
        action={<button onClick={add} className="flex min-h-[44px] items-center gap-2 rounded-xl bg-[#0F172A] px-4 text-sm font-semibold text-white"><Plus size={16} /> Add a line</button>} />
      {error && <p role="alert" className="mb-4 rounded-xl bg-[#FEF2F2] px-4 py-3 text-sm font-semibold text-[#B91C1C]">{error}</p>}
      {old > 0 && <p className="mb-4 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3 text-xs font-semibold text-[#B45309]">{`${old} lines have no confirmed fare today. Passengers are told to ask the driver.`}</p>}
      <LinePlan lines={lines} onOpen={edit} />
      {lines.length === 0 ? <Card><EmptyState icon={<BusFront size={22} />} title="No bus lines yet" subtitle="Add the first line with its stops and fares." /></Card> : (
        lines.some((l) => l.stops.length < 2) && <Card className="divide-y divide-[#F1F5F9]">
          {lines.filter((l) => l.stops.length < 2).map((l) => (
            <button key={l.id} onClick={() => edit(l)} className="flex w-full items-center gap-3.5 px-4 py-3.5 text-left hover:bg-[#F8FAFC] sm:px-5">
              <span translate="no" className="flex h-11 min-w-11 items-center justify-center rounded-xl bg-[#1D4ED8] px-1.5 font-display text-lg font-bold text-white">{l.code}</span>
              <span className="min-w-0 flex-1"><span translate="no" className="block text-sm font-semibold">{l.name}</span><span className="block text-xs text-[#5B6B82]"><span translate="no">{l.country_name}</span> · <span>{`${l.stops.length} stops`}</span></span></span>
              <span className={`shrink-0 rounded-full px-2.5 py-1 text-[12px] font-bold ${l.status === 'published' ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#F1F5F9] text-[#475569]'}`}>{l.status === 'published' ? 'Published' : 'Draft'}</span>
            </button>
          ))}
        </Card>
      )}
      {open && <LineEditor start={open} countries={countries} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); void load(); }} />}
    </>
  );
}

const why = (m: string) => (m.includes('TWO_STOPS') ? 'A published line needs at least two stops.' : m.includes('duplicate') ? 'This line already exists.' : m.includes('UNPUBLISH') ? 'Set the line to Draft and save before deleting it.' : m.includes('check constraint') || m.includes('null value') ? 'Check the line number, the name and each stop.' : 'Could not save. Try again.');

function LineEditor({ start, countries, onClose, onSaved }: { start: Draft; countries: Country[]; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState(start);
  const [sel, setSel] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const set = (p: Partial<Draft>) => setF((x) => ({ ...x, ...p }));
  const setStop = (i: number, p: Partial<Stop>) => setF((x) => ({ ...x, stops: x.stops.map((s, k) => (k === i ? { ...s, ...p } : s)) }));
  const move = (i: number, by: number) => { const s = [...f.stops]; const [x] = s.splice(i, 1); s.splice(i + by, 0, x); set({ stops: s }); setSel(i + by); };
  const pick = (p: { lat: number; lng: number }) => {
    const at = { lat: Number(p.lat.toFixed(5)), lng: Number(p.lng.toFixed(5)) };
    if (sel !== null && f.stops[sel]) { setStop(sel, at); return; }
    set({ stops: [...f.stops, { name: '', fare: '', ...at }] }); setSel(f.stops.length);
  };
  const save = async () => {
    if (!f.code.trim() || f.name.trim().length < 2 || f.stops.some((s) => s.name.trim().length < 2)) { setMsg('Check the line number, the name and each stop.'); return; }
    setBusy(true); setMsg('');
    const { error } = await supabase.rpc('admin_save_bus_line', { p_line: f });
    setBusy(false);
    if (error) setMsg(why(error.message)); else onSaved();
  };
  const remove = async () => {
    setBusy(true); setMsg('');
    const { error } = await supabase.rpc('admin_delete_bus_line', { p_line: f.id });
    setBusy(false);
    if (error) setMsg(why(error.message)); else onSaved();
  };
  return (
    <Drawer open wide onClose={onClose} title={f.id ? 'Bus line' : 'Add a line'} subtitle="Passengers see it once it is published and the country is open."
      footer={<div className="space-y-2">
        {msg && <p role="alert" className="text-xs font-semibold text-[#B91C1C]">{msg}</p>}
        <div className="flex gap-2">
          {f.id && start.status === 'draft' && <button onClick={remove} disabled={busy} aria-label="Delete the line" className="flex min-h-[48px] w-12 items-center justify-center rounded-xl border border-[#FECACA] text-[#B91C1C]"><Trash2 size={17} /></button>}
          <button onClick={save} disabled={busy} className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#1D4ED8] text-sm font-semibold text-white disabled:opacity-60">{busy && <Loader2 size={15} className="animate-spin" />} Save the line</button>
        </div>
      </div>}>
      <div className="grid grid-cols-2 gap-3">
        <label><span className={lab}>Line number</span><input className={field} maxLength={8} value={f.code} onChange={(e) => set({ code: e.target.value })} /></label>
        <label><span className={lab}>Country</span><select className={field} disabled={Boolean(f.id)} value={f.country} onChange={(e) => { const c = countries.find((x) => x.code === e.target.value); if (c) set({ country: c.code, country_name: c.name, currency: c.currency_code }); }}>{countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select></label>
        <label className="col-span-2"><span className={lab}>Name</span><input className={field} maxLength={80} value={f.name} onChange={(e) => set({ name: e.target.value })} /></label>
        <label><span className={lab}>Zone</span><input className={field} maxLength={40} value={f.zone ?? ''} onChange={(e) => set({ zone: e.target.value })} /></label>
        <label><span className={lab}>Status</span><select className={field} value={f.status} onChange={(e) => set({ status: e.target.value as Draft['status'] })}><option value="draft">Draft</option><option value="published">Published</option></select></label>
        <label><span className={lab}>First bus</span><input type="time" className={field} value={f.first_bus ?? ''} onChange={(e) => set({ first_bus: e.target.value || null })} /></label>
        <label><span className={lab}>Last bus</span><input type="time" className={field} value={f.last_bus ?? ''} onChange={(e) => set({ last_bus: e.target.value || null })} /></label>
        <label><span className={lab}>Every … minutes</span><input inputMode="numeric" className={field} value={f.every_min} onChange={(e) => set({ every_min: e.target.value.replace(/\D/g, '').slice(0, 3) })} /></label>
        <label><span className={lab}>Extra on Sundays and holidays</span><MoneyInput code={f.currency} className={field} value={f.holiday_extra} onValue={(v) => set({ holiday_extra: v })} /></label>
        <label><span className={lab}>Fares valid from</span><input type="date" className={field} value={f.fares_from ?? ''} onChange={(e) => set({ fares_from: e.target.value || null })} /></label>
        <label><span className={lab}>Fares valid until</span><input type="date" className={field} value={f.fares_until ?? ''} onChange={(e) => set({ fares_until: e.target.value || null })} /></label>
      </div>

      <h3 className="mb-1 mt-6 text-sm font-semibold">Stops</h3>
      <p className="mb-3 text-xs text-[#5B6B82]">{sel === null ? 'Tap the map to add a stop, or choose one to move it.' : 'Tap the map to move the chosen stop.'}</p>
      <div className="mb-3 h-[260px] overflow-hidden rounded-2xl border border-[#E2E8F0]"><LiveMap stops={f.stops.length ? f.stops : GRENADA} chosenStop={sel} onStop={setSel} onPick={pick} /></div>
      <ol className="space-y-2">
        {f.stops.map((s, i) => (
          <li key={i} className={`flex items-center gap-1.5 rounded-xl border p-2 ${sel === i ? 'border-[#F97316] bg-[#FFF7ED]' : 'border-[#E2E8F0]'}`}>
            <button onClick={() => setSel(sel === i ? null : i)} aria-pressed={sel === i} aria-label={`Move stop ${i + 1} on the map`} className="flex h-10 w-9 shrink-0 items-center justify-center rounded-lg text-xs font-bold text-[#1D4ED8]"><MapPin size={15} />{i + 1}</button>
            <input aria-label="Name of the stop" value={s.name} maxLength={80} onChange={(e) => setStop(i, { name: e.target.value })} placeholder="Name of the stop" className="min-w-0 flex-1 rounded-lg border border-[#E2E8F0] px-2 py-2 text-sm" />
            <MoneyInput code={f.currency} aria-label="Fare" placeholder={currencyOf(f.currency).symbol} value={s.fare} onValue={(v) => setStop(i, { fare: v })} className="w-16 rounded-lg border border-[#E2E8F0] px-2 py-2 text-right text-sm" />
            <span className="flex shrink-0 flex-col">
              <button disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up" className="px-1.5 py-1 text-[#475569] disabled:opacity-25"><ArrowUp size={13} /></button>
              <button disabled={i === f.stops.length - 1} onClick={() => move(i, 1)} aria-label="Move down" className="px-1.5 py-1 text-[#475569] disabled:opacity-25"><ArrowDown size={13} /></button>
            </span>
            <button onClick={() => { set({ stops: f.stops.filter((_, k) => k !== i) }); setSel(null); }} aria-label="Remove the stop" className="p-2 text-[#5B6B82] hover:text-[#B91C1C]"><X size={15} /></button>
          </li>
        ))}
      </ol>
      <p className="mt-2 text-[12px] text-[#5B6B82]">Fares are counted from the first stop. Leave one empty when it is not known.</p>
      {f.id && <Team line={f.id} published={start.status === 'published'} />}
    </Drawer>
  );
}
// Where the map opens for a first line.
const GRENADA = [{ name: 'Grenada', lat: 12.11, lng: -61.68 }];

interface TeamData { drivers: Array<{ id: string; name: string; running: boolean }>; demo: boolean }
function Team({ line, published }: { line: string; published: boolean }) {
  const [t, setT] = useState<TeamData | null>(null);
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Array<{ id: string; name: string }> | null>(null);
  const [msg, setMsg] = useState('');
  const load = useCallback(async () => { const { data } = await supabase.rpc('admin_bus_team', { p_line: line }); if (data) setT(data as TeamData); }, [line]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (q.trim().length < 2) { setFound(null); return; }
    const timer = window.setTimeout(async () => { const { data } = await supabase.rpc('admin_find_bus_driver', { p_search: q }); setFound((data as Array<{ id: string; name: string }> | null) ?? []); }, 350);
    return () => window.clearTimeout(timer);
  }, [q]);
  const act = async (fn: string, args: Record<string, unknown>) => {
    setMsg('');
    const { error } = await supabase.rpc(fn, { p_line: line, ...args });
    if (error) setMsg(error.message.includes('TEST_PROJECT') ? 'Test buses only run in the test project.' : 'Could not save. Try again.');
    await load();
  };
  if (!t) return null;
  return (
    <div className="mt-6 border-t border-[#F1F5F9] pt-5">
      <h3 className="mb-2 text-sm font-semibold">Drivers of this line</h3>
      {t.drivers.length === 0 && <p className="mb-2 text-xs text-[#5B6B82]">Nobody yet. Only approved drivers can be added.</p>}
      <ul className="mb-3 space-y-1.5">{t.drivers.map((d) => (
        <li key={d.id} className="flex min-h-[44px] items-center justify-between gap-2 rounded-xl border border-[#E2E8F0] px-3 text-sm"><span className="min-w-0"><span translate="no">{d.name}</span>{d.running && <span className="ml-2 text-xs font-semibold text-[#047857]">On the road</span>}</span>
          <button onClick={() => act('admin_set_bus_driver', { p_driver: d.id, p_on: false })} aria-label="Remove the driver" className="p-2 text-[#5B6B82] hover:text-[#B91C1C]"><X size={15} /></button></li>
      ))}</ul>
      <input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Add a driver by name" placeholder="Add a driver by name" className={field} />
      {found && <ul className="mt-1.5 space-y-1">{found.length === 0 ? <li className="px-1 text-xs text-[#5B6B82]">No approved driver with this name.</li> : found.map((d) => <li key={d.id}><button onClick={() => { setQ(''); void act('admin_set_bus_driver', { p_driver: d.id, p_on: true }); }} className="flex min-h-[44px] w-full items-center gap-2 rounded-xl px-3 text-left text-sm hover:bg-[#F8FAFC]"><Plus size={14} /> <span translate="no">{d.name}</span></button></li>)}</ul>}
      <div className="mt-5 rounded-2xl bg-[#F5F3FF] p-4">
        <p className="text-sm font-semibold text-[#4C1D95]">Test bus</p>
        <p className="mt-0.5 text-xs text-[#5B21B6]">Moves along the line by itself for 2 hours, to show how it works. Passengers see that it is not a real one.</p>
        <button disabled={!published} onClick={() => act('admin_bus_demo', { p_on: !t.demo })} className="mt-3 min-h-[44px] rounded-xl bg-[#6D28D9] px-4 text-sm font-semibold text-white disabled:opacity-50">{t.demo ? 'Stop the test bus' : 'Start a test bus'}</button>
      </div>
      {msg && <p role="alert" className="mt-2 text-xs font-semibold text-[#B91C1C]">{msg}</p>}
    </div>
  );
}
