// Team: the hotels and restaurants shown in Pro mode, by country and city.
import { useCallback, useEffect, useState } from 'react';
import { Building2, Loader2, Plus, Trash2 } from 'lucide-react';
import { Drawer } from '@/components/Drawer';
import { Card, EmptyState } from '@/components/ui';
import { supabase } from '@/lib/supabase';

interface Row { id: string; country_code: string; city: string; kind: string; name: string; area: string; lat: string; lng: string; source: string; position: string; status: string }
const field = 'mt-1 min-h-[46px] w-full rounded-xl border border-[#E2E8F0] bg-white px-3 text-sm outline-none focus:border-[#047857]';
const lab = 'block text-[12px] font-semibold text-[#475569]';
const text = (r: Record<string, unknown>) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v == null ? '' : String(v)])) as unknown as Row;

export function AdminFinePlaces({ only, countries }: { only: string; countries: { code: string; name: string; flag: string | null }[] }) {
  const [list, setList] = useState<Row[]>([]);
  const [f, setF] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const load = useCallback(async () => { const { data } = await supabase.from('fine_places').select('id, country_code, city, kind, name, area, lat, lng, source, position, status').order('country_code').order('position').limit(500); if (data) setList((data as Record<string, unknown>[]).map(text)); }, []);
  useEffect(() => { void load(); }, [load]);
  const set = (p: Partial<Row>) => setF((x) => x && { ...x, ...p });
  const done = (bad: boolean) => { setBusy(false); if (bad) { setMsg('Could not save. Check that every box is filled in.'); return; } setF(null); void load(); };
  const save = async () => {
    if (!f) return; setBusy(true); setMsg('');
    const num = (v: string) => (v.trim() === '' ? null : Number(v.replace(',', '.')));
    const row = { country_code: f.country_code, city: f.city.trim(), kind: f.kind, name: f.name.trim(), area: f.area.trim() || null, lat: num(f.lat), lng: num(f.lng), source: f.source.trim() || null, position: Number(f.position) || 10, status: f.status };
    const { error } = f.id ? await supabase.from('fine_places').update(row).eq('id', f.id) : await supabase.from('fine_places').insert(row);
    done(Boolean(error));
  };
  const remove = async () => { if (!f?.id) return; setBusy(true); const { error } = await supabase.from('fine_places').delete().eq('id', f.id); done(Boolean(error)); };
  const shown = list.filter((r) => !only || r.country_code === only);
  return (
    <section className="mt-6">
      <div className="mb-2 flex items-center justify-between px-1"><h2 className="text-sm font-semibold">Hotels and restaurants (Pro)</h2><button onClick={() => { setMsg(''); setF({ id: '', country_code: only || 'CM', city: '', kind: 'hotel', name: '', area: '', lat: '', lng: '', source: '', position: '10', status: 'published' }); }} className="flex min-h-[44px] items-center gap-1 text-[13px] font-semibold text-[#047857]"><Plus size={16} /> Add</button></div>
      <Card className="divide-y divide-[#F1F5F9]">{shown.length === 0 ? <EmptyState icon={<Building2 size={20} />} title="No place yet" subtitle="Add the first hotel or restaurant." /> : shown.map((r) => (
        <button key={r.id} onClick={() => { setMsg(''); setF(r); }} className="flex min-h-[54px] w-full items-center gap-3 px-4 py-2 text-left"><span translate="no" className="w-8 shrink-0 text-center text-xl">{countries.find((c) => c.code === r.country_code)?.flag ?? r.country_code}</span><span className="min-w-0 flex-1"><span translate="no" className="block truncate text-sm font-semibold">{r.name}</span><span className="block text-xs text-[#5B6B82]"><span>{r.kind === 'hotel' ? 'Hotel' : 'Restaurant'}</span> · <span translate="no">{r.city}</span></span></span><span className={`text-xs font-semibold ${r.lat ? 'text-[#047857]' : 'text-[#5B6B82]'}`}>{r.status === 'draft' ? 'Draft' : r.lat ? 'Exact position' : 'Position from the map'}</span></button>))}</Card>
      <Drawer open={Boolean(f)} onClose={() => setF(null)} title="Hotel or restaurant" footer={<div>{msg && <p role="alert" className="mb-2 text-xs font-semibold text-[#B91C1C]">{msg}</p>}<div className="flex gap-2">{f?.id && <button onClick={() => void remove()} disabled={busy} aria-label="Delete" className="flex min-h-[48px] w-12 items-center justify-center rounded-xl border border-[#FECACA] text-[#B91C1C]"><Trash2 size={17} /></button>}<button onClick={() => void save()} disabled={busy} className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#047857] text-sm font-semibold text-white disabled:opacity-60">{busy && <Loader2 size={15} className="animate-spin" />} Save</button></div></div>}>
        {f && <div className="space-y-3">
          <label className={lab}><span>Country</span><select className={field} value={f.country_code} onChange={(e) => set({ country_code: e.target.value })}>{countries.map((c) => <option key={c.code} value={c.code} translate="no">{c.name}</option>)}</select></label>
          <div className="grid grid-cols-2 gap-3"><label className={lab}><span>Kind</span><select className={field} value={f.kind} onChange={(e) => set({ kind: e.target.value })}><option value="hotel">Hotel</option><option value="restaurant">Restaurant</option></select></label>
            <label className={lab}><span>Status</span><select className={field} value={f.status} onChange={(e) => set({ status: e.target.value })}><option value="draft">Draft</option><option value="published">Published</option></select></label></div>
          {([['name', 'Name'], ['city', 'City'], ['area', 'Area or street'], ['lat', 'Latitude'], ['lng', 'Longitude'], ['position', 'Order'], ['source', 'Source (web address)']] as const).map(([k, l]) => <label key={k} className={lab}><span>{l}</span><input className={field} maxLength={k === 'source' ? 300 : 90} value={f[k]} onChange={(e) => set({ [k]: e.target.value })} /></label>)}
        </div>}
      </Drawer>
    </section>
  );
}
