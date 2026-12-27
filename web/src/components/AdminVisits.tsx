// Team: the agencies with their licence, the visits they sell, and each departure.
import { useCallback, useEffect, useState } from 'react';
import { Building2, Loader2, Map, Plus } from 'lucide-react';
import { Drawer } from '@/components/Drawer';
import { Card, EmptyState, PageHeader, Spinner } from '@/components/ui';
import { SCENE_NAMES } from '@/components/Scenes';
import { supabase } from '@/lib/supabase';
import { say } from '@/lib/place';
import { showTripTime, toTripInput, tripIso } from '@/lib/abroad';
import { formatXaf } from '@/lib/utils';
import { plainError } from '@/lib/jobs';

type Row = Record<string, string | number | boolean | null>;
interface Dep { id: string; title: { en: string; fr: string }; kind: 'private' | 'open'; at: string; status: string; why: string | null; people: number; min: number; covered: number; paid: number; agency_due: number | null; agency_paid_at: string | null; boarded: number }
interface Data { agencies: Row[]; visits: Row[]; countries: { code: string; name: string }[]; departures: Dep[] }
const field = 'mt-1 min-h-[46px] w-full rounded-xl border border-[#E2E8F0] bg-white px-3 text-sm outline-none focus:border-[#047857]';
const small = 'min-h-[44px] rounded-xl border border-[#E2E8F0] px-3.5 text-[13px] font-semibold text-[#0F172A]';
const STATUS: Record<string, string> = { open: 'Waiting', confirmed: 'Confirmed', cancelled: 'Cancelled', review: 'To check', done: 'Finished' };
type F = [key: string, label: string, type?: 'date' | 'number' | 'long' | 'check'];
const AGENCY: F[] = [['name', 'Name of the agency'], ['licence_no', 'Licence number'], ['licence_until', 'Licence valid until', 'date'], ['insurance_until', 'Insurance valid until', 'date'], ['guide_name', 'Name of the guide'], ['guide_approval', 'Approval number of the guide'], ['phone', 'Phone'], ['active', 'Papers checked, may sell', 'check']];
const VISIT: F[] = [['title_en', 'Title (English)'], ['title_fr', 'Title (French)'], ['body_en', 'Text (English)', 'long'], ['body_fr', 'Text (French)', 'long'], ['stops_en', 'Stops, one per line (English)', 'long'], ['stops_fr', 'Stops, one per line (French)', 'long'], ['city', 'City'], ['meet', 'Meeting point'], ['minutes', 'Length in minutes', 'number'], ['price', 'Price per person (FCFA)', 'number'], ['min_people', 'Minimum number of people', 'number'], ['guide_max', 'Largest group for the guide', 'number'], ['car_pay', 'Paid to each driver (FCFA)', 'number']];

export function AdminVisits() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [edit, setEdit] = useState<{ kind: 'agency' | 'visit'; row: Row } | null>(null);
  const [busy, setBusy] = useState(false);
  const [at, setAt] = useState<Record<string, string>>({});
  const load = useCallback(async () => { const { data: d, error: e } = await supabase.rpc('admin_visits'); if (d) setData(d as Data); else if (e) setError('Could not load the visits.'); }, []);
  useEffect(() => { void load(); }, [load]);
  if (!data) return error ? <p role="alert" className="text-sm font-semibold text-[#B91C1C]">{error}</p> : <Spinner />;
  const act = async (p: Record<string, unknown>) => { setBusy(true); setError(''); const { error: e } = await supabase.rpc('admin_visit_departure', p); setBusy(false); if (e) setError(plainError(e.message)); void load(); };
  const save = async () => {
    if (!edit) return; setBusy(true); setError('');
    const { error: e } = await supabase.rpc(edit.kind === 'agency' ? 'admin_save_agency' : 'admin_save_visit', { p: edit.row });
    setBusy(false); if (e) { setError(plainError(e.message, 'Could not save. Check that every box is filled in.')); return; } setEdit(null); void load();
  };
  const set = (k: string, v: string | number | boolean) => setEdit((x) => x && { ...x, row: { ...x.row, [k]: v } });
  const input = ([k, l, t]: F) => t === 'check' ? <label key={k} className="flex min-h-[46px] items-center gap-3 text-sm font-semibold"><input type="checkbox" checked={Boolean(edit!.row[k])} onChange={(e) => set(k, e.target.checked)} className="h-5 w-5 accent-[#047857]" /> <span>{l}</span></label>
    : <label key={k} className="block text-[12px] font-semibold text-[#475569]"><span>{l}</span>{t === 'long' ? <textarea rows={3} value={String(edit!.row[k] ?? '')} onChange={(e) => set(k, e.target.value)} className={`${field} py-2.5`} /> : <input type={t ?? 'text'} value={String(edit!.row[k] ?? '')} onChange={(e) => set(k, e.target.value)} className={field} />}</label>;
  return (
    <>
      <PageHeader title="Guided visits" subtitle="A visit goes on sale only with an agency whose licence, insurance and guide are valid." />
      {error && !edit && <p role="alert" className="mb-3 text-sm font-semibold text-[#B91C1C]">{error}</p>}
      <div className="mb-2 flex items-center justify-between px-1"><h2 className="text-sm font-semibold">Agencies</h2><button onClick={() => { setError(''); setEdit({ kind: 'agency', row: { active: false } }); }} className={`${small} flex items-center gap-1.5`}><Plus size={15} /> <span>Add</span></button></div>
      <Card className="mb-5 divide-y divide-[#F1EEE5]">{data.agencies.length === 0 ? <EmptyState icon={<Building2 size={20} />} title="No agency yet" subtitle="Add the first licensed agency." /> : data.agencies.map((a) => <button key={String(a.id)} onClick={() => { setError(''); setEdit({ kind: 'agency', row: a }); }} className="flex min-h-[56px] w-full items-center gap-3 px-4 py-2.5 text-left"><span className="min-w-0 flex-1"><span translate="no" className="block text-sm font-semibold">{a.name}</span><span className="block text-xs text-[#5B6B82]"><span>Agency licence</span> <span translate="no">{a.licence_no} · {a.licence_until}</span></span></span><span className="shrink-0 text-xs font-semibold text-[#5B6B82]">{a.demo ? 'Sample' : a.active ? 'Active' : 'Not active'}</span></button>)}</Card>
      <div className="mb-2 flex items-center justify-between px-1"><h2 className="text-sm font-semibold">Visits</h2><button onClick={() => { setError(''); setEdit({ kind: 'visit', row: { country_code: 'CM', minutes: 240, min_people: 4, guide_max: 20, art: 'city', status: 'draft' } }); }} className={`${small} flex items-center gap-1.5`}><Plus size={15} /> <span>Add</span></button></div>
      <Card className="mb-5 divide-y divide-[#F1EEE5]">{data.visits.length === 0 ? <EmptyState icon={<Map size={20} />} title="No visit yet" subtitle="Add the first visit." /> : data.visits.map((v) => { const id = String(v.id); return (
        <div key={id} className="px-4 py-3"><button onClick={() => { setError(''); setEdit({ kind: 'visit', row: v }); }} className="flex min-h-[44px] w-full items-center gap-3 text-left"><span className="min-w-0 flex-1"><span translate="no" className="block text-sm font-semibold">{say({ en: String(v.title_en), fr: String(v.title_fr) })}</span><span className="block text-xs text-[#5B6B82]"><span translate="no">{formatXaf(Number(v.price))}</span> <span>per person</span></span></span><span className={`shrink-0 text-xs font-semibold ${v.sellable ? 'text-[#047857]' : 'text-[#B45309]'}`}>{v.sellable ? 'On sale' : 'Not on sale'}</span></button>
          {Boolean(v.sellable) && <div className="mt-2 flex gap-2"><input type="datetime-local" aria-label="Date of the open departure" min={toTripInput(new Date(Date.now() + 73 * 3600_000))} value={at[id] ?? ''} onChange={(e) => setAt((x) => ({ ...x, [id]: e.target.value }))} className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-[#E2E8F0] px-3 text-sm" /><button disabled={busy || !at[id]} onClick={() => { void act({ p_action: 'add', p_id: id, p_at: tripIso(at[id]) }); setAt((x) => ({ ...x, [id]: '' })); }} className={`${small} disabled:opacity-50`}>Open this date</button></div>}</div>); })}</Card>
      <h2 className="mb-2 px-1 text-sm font-semibold">Departures</h2>
      <div className="space-y-2.5">{data.departures.length === 0 && <Card className="p-5 text-center text-sm text-[#5B6B82]">No departure yet.</Card>}{data.departures.map((d) => (
        <Card key={d.id} className="p-4"><div className="flex items-start gap-3"><div className="min-w-0 flex-1"><p translate="no" className="text-sm font-semibold">{showTripTime(d.at)} · {say(d.title)}</p><p className="mt-0.5 text-xs text-[#5B6B82]">{d.kind === 'private' ? 'Private group' : 'Open departure'} · <span>{`${d.people} people, ${d.covered} seats accepted, ${d.boarded} bookings checked in`}</span></p><p className="mt-0.5 text-xs text-[#5B6B82]"><span>Paid by visitors:</span> <b translate="no">{formatXaf(d.paid)}</b>{d.agency_due != null && <> · <span>To the agency:</span> <b translate="no">{formatXaf(d.agency_due)}</b></>}</p>{d.why && <p className="mt-0.5 text-xs font-semibold text-[#B45309]">{d.why}</p>}</div><span className="shrink-0 rounded-full border border-[#E9DDB4] px-2.5 py-1 text-[11px] font-semibold text-[#7A5F0B]">{STATUS[d.status] ?? d.status}</span></div>
          <div className="mt-2 flex flex-wrap gap-2">{d.status === 'review' && <button disabled={busy} onClick={() => void act({ p_action: 'pay', p_id: d.id })} className={small}>It took place: pay the drivers</button>}
            {['open', 'confirmed', 'review'].includes(d.status) && <button disabled={busy} onClick={() => { if (at[d.id] === 'sure') { void act({ p_action: 'cancel', p_id: d.id }); setAt((x) => ({ ...x, [d.id]: '' })); } else setAt((x) => ({ ...x, [d.id]: 'sure' })); }} className={`${small} !text-[#B91C1C]`}>{at[d.id] === 'sure' ? 'Yes, cancel and refund everybody' : 'Cancel'}</button>}
            {d.status === 'done' && (d.agency_paid_at ? <span className="text-xs font-semibold text-[#047857]">Agency paid</span> : <button disabled={busy} onClick={() => void act({ p_action: 'agency_paid', p_id: d.id })} className={small}>The agency has been paid</button>)}</div></Card>))}</div>
      <Drawer open={Boolean(edit)} onClose={() => setEdit(null)} title={edit?.kind === 'agency' ? 'Agency' : 'Visit'} footer={<button onClick={() => void save()} disabled={busy} className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#047857] text-sm font-semibold text-white disabled:opacity-60">{busy && <Loader2 size={15} className="animate-spin" />} <span>Save</span></button>}>
        {edit && <div className="space-y-3">{(edit.kind === 'agency' ? AGENCY : VISIT).map(input)}
          {edit.kind === 'visit' && <>
            <label className="block text-[12px] font-semibold text-[#475569]"><span>Country</span><select value={String(edit.row.country_code ?? '')} onChange={(e) => set('country_code', e.target.value)} className={field}>{data.countries.map((c) => <option key={c.code} value={c.code} translate="no">{c.name}</option>)}</select></label>
            <label className="block text-[12px] font-semibold text-[#475569]"><span>Drawing</span><select value={String(edit.row.art ?? 'city')} onChange={(e) => set('art', e.target.value)} className={field}>{SCENE_NAMES.map((n) => <option key={n} value={n} translate="no">{n}</option>)}</select></label>
            <label className="block text-[12px] font-semibold text-[#475569]"><span>Agency</span><select value={String(edit.row.agency_id ?? '')} onChange={(e) => set('agency_id', e.target.value)} className={field}><option value="">None</option>{data.agencies.map((a) => <option key={String(a.id)} value={String(a.id)} translate="no">{a.name}</option>)}</select></label>
            <label className="block text-[12px] font-semibold text-[#475569]"><span>Status</span><select value={String(edit.row.status)} onChange={(e) => set('status', e.target.value)} className={field}><option value="draft">Draft</option><option value="published">Published</option></select></label></>}
          {error && <p role="alert" className="text-sm font-semibold text-[#B91C1C]">{error}</p>}</div>}
      </Drawer>
    </>
  );
}
