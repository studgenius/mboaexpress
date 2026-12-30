// Team: suggestions and answers per country, city and kind of person, in both languages.
import { Scene, SCENE_NAMES } from '@/components/Scenes';
import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, Loader2, Megaphone, Plus, Trash2 } from 'lucide-react';
import { Card, EmptyState, PageHeader, Spinner } from '@/components/ui';
import { Drawer } from '@/components/Drawer';
import { AdminFinePlaces } from '@/components/AdminFinePlaces';
import { language } from '@/i18n';
import { countryName } from '@/lib/place';
import { supabase } from '@/lib/supabase';

interface Item { id: string; kind: 'card' | 'faq' | 'place' | 'event'; line_en?: string | null; line_fr?: string | null; art?: string | null; dest?: string | null; season_from?: string | null; season_to?: string | null; source?: string | null; countries: string[]; city: string | null; role: 'customer' | 'driver' | 'partner'; audience: 'all' | 'new' | 'local' | 'abroad'; title_en: string; title_fr: string; body_en: string; body_fr: string; action: string | null; position: number; starts_on: string | null; ends_on: string | null; status: 'draft' | 'published' }
interface Country { code: string; name: string; flag: string | null }
const field = 'mt-1 w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2.5 text-sm outline-none focus:border-[#047857]';
const lab = 'text-[12px] font-semibold text-[#475569]';
const ACTIONS: [string, string][] = [['book', 'Book a ride'], ['coaches', 'Intercity buses'], ['buses', 'Buses'], ['coride', 'Carpool'], ['services', 'Services'], ['market', 'Market basket'], ['essentials', 'Gas and water'], ['moving', 'Moving'], ['meals', 'Meals'], ['send', 'Parcel in the city'], ['errands', 'My orders'], ['shops', 'Shops'], ['parcels', 'Parcels from abroad'], ['wallet', 'Wallet'], ['channels', 'WhatsApp / SMS'], ['borders', 'Neighbouring countries'], ['safety', 'Safety'], ['support', 'Help & support']];
const AUDIENCE = { all: 'Everyone', new: 'New accounts (14 days)', local: 'People in the country', abroad: 'Family abroad' } as const;

const KINDS: [Item['kind'], string][] = [['card', 'Suggestions'], ['faq', 'Answers'], ['place', 'Places'], ['event', 'Festivities']];

export function AdminContent() {
  const [data, setData] = useState<{ items: Item[]; countries: Country[] } | null>(null);
  const [error, setError] = useState('');
  const [only, setOnly] = useState('');
  const [open, setOpen] = useState<Item | null>(null);
  const [shelf, setShelf] = useState<string | null>(null);
  const load = useCallback(async () => { const { data: d, error: e } = await supabase.rpc('admin_content'); setError(e ? 'Could not load the content.' : ''); if (d) setData(d as { items: Item[]; countries: Country[] }); }, []);
  useEffect(() => { void load(); }, [load]);
  if (!data) return error ? <p role="alert" className="text-sm font-semibold text-[#B91C1C]">{error}</p> : <Spinner />;
  return (
    <>
      <PageHeader title="Content by country" subtitle="Suggestions on the home page and answers in Help & support, for the right country and the right people."
        action={<button onClick={() => setOpen({ id: '', kind: 'faq', countries: only ? [only] : [], city: '', role: 'customer', audience: 'all', title_en: '', title_fr: '', body_en: '', body_fr: '', action: '', position: 10, starts_on: null, ends_on: null, status: 'draft' })} className="flex min-h-[44px] items-center gap-2 rounded-xl bg-[#0F172A] px-4 text-sm font-semibold text-white"><Plus size={16} /> Add content</button>} />
      {(() => {
        // One country, one drawer: what is published, what waits, what is missing in a language.
        const every = data.items.filter((i) => i.countries.length === 0), shelves = [{ code: '', name: 'Everywhere', flag: '🌍' }, ...data.countries.map((c) => ({ ...c, name: countryName(c) }))].map((c) => ({ ...c, items: c.code ? data.items.filter((i) => i.countries.includes(c.code)) : every })).filter((c) => c.items.length).sort((x, y) => y.items.length - x.items.length);
        const bare = data.countries.filter((c) => !data.items.some((i) => i.countries.includes(c.code)));
        if (!shelves.length) return <Card><EmptyState icon={<Megaphone size={22} />} title="No content yet" subtitle="Add the first suggestion or answer for this country." /></Card>;
        return <div className="space-y-3">{shelves.map((c) => { const on = shelf === c.code, live = c.items.filter((i) => i.status === 'published').length, part = Math.round((live / c.items.length) * 100); return (
          <Card key={c.code || 'all'} className="overflow-hidden">
            <button type="button" onClick={() => { setShelf(on ? null : c.code); setOnly(on ? '' : c.code); }} aria-expanded={on} className="flex min-h-[72px] w-full items-center gap-3.5 px-4 py-3 text-left hover:bg-[#F8FAFC] sm:px-5">
              <span translate="no" className="text-[28px] leading-none">{c.flag}</span><span className="min-w-0 flex-1"><span translate={c.code ? 'no' : undefined} className="block truncate text-[15px] font-semibold text-[#0F172A]">{c.name}</span><span className="mt-1.5 block h-1.5 max-w-[220px] overflow-hidden rounded-full bg-[#F1EEE5]"><i className="block h-full rounded-full bg-[#047857]" style={{ width: `${part}%` }} /></span><span className="mt-1 block text-xs text-[#5B6B82]">{`${live} published, ${c.items.length - live} drafts`}</span></span>
              <ChevronDown size={18} className={`shrink-0 text-[#5B6B82] transition ${on ? 'rotate-180' : ''}`} /></button>
            {on && KINDS.map(([k, label]) => { const l = c.items.filter((i) => i.kind === k); return l.length > 0 && <div key={k} className="border-t border-[#F1F5F9]"><p className="flex items-center gap-2 bg-[#F8FAFC] px-4 py-2 text-xs font-semibold text-[#475569] sm:px-5"><span>{label}</span><span translate="no" className="text-[#5B6B82]">{l.length}</span></p>
              <div className="divide-y divide-[#F1F5F9]">{l.map((i) => <button key={i.id} onClick={() => setOpen(i)} className="flex min-h-[56px] w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-[#F8FAFC] sm:px-5"><span className="min-w-0 flex-1"><span translate="no" className="block text-sm font-semibold text-[#0F172A]">{language() === 'fr' ? i.title_fr || i.title_en : i.title_en || i.title_fr}</span><span className="block text-xs text-[#5B6B82]"><span>{i.role === 'driver' ? 'Drivers' : i.role === 'partner' ? 'Businesses' : AUDIENCE[i.audience]}</span>{(!i.title_en || !i.title_fr) && <> · <span className="font-semibold text-[#B45309]">{i.title_en ? 'French is missing' : 'English is missing'}</span></>}</span></span><span className={`shrink-0 rounded-full px-2.5 py-1 text-[12px] font-bold ${i.status === 'published' ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#F1F5F9] text-[#475569]'}`}>{i.status === 'published' ? 'Published' : 'Draft'}</span></button>)}</div></div>; })}
          </Card>); })}
          {bare.length > 0 && <p className="px-1 text-xs text-[#5B6B82]"><span>Nothing yet for:</span> <span translate="no">{bare.map((c) => `${c.flag ?? ''} ${countryName(c)}`).join(' · ')}</span></p>}</div>;
      })()}
      {open && <Editor start={open} countries={data.countries} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); void load(); }} />}
      <AdminFinePlaces only={only} countries={data.countries} />
    </>
  );
}

function Editor({ start, countries, onClose, onSaved }: { start: Item; countries: Country[]; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState(start);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const set = (p: Partial<Item>) => setF((x) => ({ ...x, ...p }));
  const save = async () => {
    if ([f.title_en, f.title_fr, f.body_en, f.body_fr].some((t) => t.trim().length < 3)) { setMsg('Write the title and the text in both languages.'); return; }
    setBusy(true); setMsg('');
    const { error } = await supabase.rpc('admin_save_content', { p: f });
    setBusy(false);
    if (error) setMsg('Could not save. Try again.'); else onSaved();
  };
  const remove = async () => { setBusy(true); const { error } = await supabase.rpc('admin_delete_content', { p_id: f.id }); setBusy(false); if (error) setMsg('Could not save. Try again.'); else onSaved(); };
  return (
    <Drawer open wide onClose={onClose} title={f.id ? 'Content' : 'Add content'} subtitle="Without a country, it is shown everywhere."
      footer={<div className="space-y-2">{msg && <p role="alert" className="text-xs font-semibold text-[#B91C1C]">{msg}</p>}<div className="flex gap-2">
        {f.id && <button onClick={remove} disabled={busy} aria-label="Delete the content" className="flex min-h-[48px] w-12 items-center justify-center rounded-xl border border-[#FECACA] text-[#B91C1C]"><Trash2 size={17} /></button>}
        <button onClick={save} disabled={busy} className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#047857] text-sm font-semibold text-white disabled:opacity-60">{busy && <Loader2 size={15} className="animate-spin" />} Save the content</button></div></div>}>
      <div className="grid grid-cols-2 gap-3">
        <label><span className={lab}>Kind</span><select className={field} value={f.kind} onChange={(e) => set({ kind: e.target.value as Item['kind'] })}><option value="card">Suggestion</option><option value="faq">Answer</option><option value="place">Place</option><option value="event">Festivity</option></select></label>
        <label><span className={lab}>Status</span><select className={field} value={f.status} onChange={(e) => set({ status: e.target.value as Item['status'] })}><option value="draft">Draft</option><option value="published">Published</option></select></label>
        <fieldset className="col-span-2"><legend className={lab}>Countries</legend><div className="mt-1 flex flex-wrap gap-1.5">{countries.map((c) => { const on = f.countries.includes(c.code); return <button key={c.code} type="button" aria-pressed={on} onClick={() => set({ countries: on ? f.countries.filter((x) => x !== c.code) : [...f.countries, c.code] })} className={`min-h-[40px] rounded-full border px-3 text-xs font-semibold ${on ? 'border-[#047857] bg-[#ECFDF5] text-[#047857]' : 'border-[#E2E8F0] text-[#475569]'}`} translate="no">{c.flag} {c.name}</button>; })}</div></fieldset>
        <label><span className={lab}>City (optional)</span><input className={field} maxLength={60} value={f.city ?? ''} onChange={(e) => set({ city: e.target.value })} /></label>
        <label><span className={lab}>For whom</span><select className={field} value={f.audience} onChange={(e) => set({ audience: e.target.value as Item['audience'] })}>{Object.entries(AUDIENCE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        {f.kind === 'faq' && <label><span className={lab}>Account</span><select className={field} value={f.role} onChange={(e) => set({ role: e.target.value as Item['role'] })}><option value="customer">Passengers</option><option value="driver">Drivers</option><option value="partner">Businesses</option></select></label>}
        <label><span className={lab}>Opens the page</span><select className={field} value={f.action ?? ''} onChange={(e) => set({ action: e.target.value })}><option value="">None</option>{ACTIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label><span className={lab}>Order</span><input inputMode="numeric" className={field} value={f.position || ''} onChange={(e) => set({ position: Number(e.target.value.replace(/\D/g, '').slice(0, 2)) })} /></label>
        <label><span className={lab}>From</span><input type="date" className={field} value={f.starts_on ?? ''} onChange={(e) => set({ starts_on: e.target.value || null })} /></label>
        <label><span className={lab}>Until</span><input type="date" className={field} value={f.ends_on ?? ''} onChange={(e) => set({ ends_on: e.target.value || null })} /></label>
        {(f.kind === 'place' || f.kind === 'event') && <>
          <div className="col-span-2 h-32 overflow-hidden rounded-xl"><Scene name={f.art} /></div>
          <label><span className={lab}>Picture</span><select className={field} value={f.art ?? 'city'} onChange={(e) => set({ art: e.target.value })}>{SCENE_NAMES.map((n) => <option key={n} value={n} translate="no">{n}</option>)}</select></label>
          <label><span className={lab}>Address for “Go there”</span><input className={field} maxLength={120} value={f.dest ?? ''} onChange={(e) => set({ dest: e.target.value })} /></label>
          {f.kind === 'event' && <><label><span className={lab}>Every year from (month-day)</span><input className={field} placeholder="12-01" maxLength={5} value={f.season_from ?? ''} onChange={(e) => set({ season_from: e.target.value })} /></label>
            <label><span className={lab}>Every year until (month-day)</span><input className={field} placeholder="12-10" maxLength={5} value={f.season_to ?? ''} onChange={(e) => set({ season_to: e.target.value })} /></label></>}
          <label><span className={lab}>Short line in English</span><input className={field} maxLength={120} value={f.line_en ?? ''} onChange={(e) => set({ line_en: e.target.value })} /></label>
          <label><span className={lab}>Short line in French</span><input className={field} maxLength={120} value={f.line_fr ?? ''} onChange={(e) => set({ line_fr: e.target.value })} /></label>
          <label className="col-span-2"><span className={lab}>Source (web address)</span><input type="url" className={field} maxLength={300} placeholder="https://" value={f.source ?? ''} onChange={(e) => set({ source: e.target.value })} /></label>
        </>}
        <label className="col-span-2"><span className={lab}>Title in English</span><input className={field} maxLength={120} value={f.title_en} onChange={(e) => set({ title_en: e.target.value })} /></label>
        <label className="col-span-2"><span className={lab}>Text in English</span><textarea rows={3} className={field} maxLength={900} value={f.body_en} onChange={(e) => set({ body_en: e.target.value })} /></label>
        <label className="col-span-2"><span className={lab}>Title in French</span><input className={field} maxLength={120} value={f.title_fr} onChange={(e) => set({ title_fr: e.target.value })} /></label>
        <label className="col-span-2"><span className={lab}>Text in French</span><textarea rows={3} className={field} maxLength={900} value={f.body_fr} onChange={(e) => set({ body_fr: e.target.value })} /></label>
      </div>
    </Drawer>
  );
}
