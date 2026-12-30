// Team: people asking for help now, who to call, and the police stations of each city.
import { useCallback, useEffect, useState } from 'react';
import { ChevronRight, Loader2, MapPin, Phone, Plus, ShieldCheck, Siren, Trash2 } from 'lucide-react';
import { AdminTripEnds } from '@/components/AdminTripEnds';
import { CaseDesk, useCase } from '@/components/CaseFile';
import { Drawer } from '@/components/Drawer';
import { between, lasting } from '@/lib/case';
import { Card, EmptyState, PageHeader, Spinner } from '@/components/ui';
import { translate } from '@/i18n';
import { supabase } from '@/lib/supabase';
import { plainError } from '@/lib/jobs';
import { formatRelative } from '@/lib/utils';

interface Who { name: string; phone: string | null }
interface Alert { id: string; at: string; status: 'active' | 'dispatched' | 'resolved'; safe_at: string | null; note: string | null; name: string; role: string | null; phone: string | null; lat: number | null; lng: number | null; position_at: string | null; handler: string | null;
  contacts: Who[]; texts: { name: string; ok: boolean }[]; police: (Who & { km: number })[];
  ride: { pickup: string; destination: string; status: string; driver: string | null; driver_phone: string | null; vehicle: string | null; plate: string | null; passenger: string | null; passenger_phone: string | null } | null }
type Post = Record<string, string | number | boolean | null>;
interface Data { alerts: Alert[]; posts: Post[]; countries: { code: string; name: string }[] }
const field = 'mt-1 min-h-[46px] w-full rounded-xl border border-[#E2E8F0] bg-white px-3 text-sm outline-none focus:border-[#047857]';
const REASONS = ['I called: the person is safe', 'Pressed by mistake', 'Test, no danger', 'The police took over', 'The family is with the person'];
const lab = 'block text-[12px] font-semibold text-[#475569]';

function Call({ who, phone, name, strong }: { who: string; phone: string | null; name: string | null; strong?: boolean }) {
  if (!name && !phone) return null;
  return <li className="flex min-h-[52px] items-center gap-3"><span className="min-w-0 flex-1"><span className="block text-xs text-[#5B6B82]">{who}</span><span translate="no" className="block truncate text-sm font-semibold">{name}</span></span>
    {phone ? <a href={`tel:${phone.replace(/ /g, '')}`} translate="no" className={`flex min-h-[44px] items-center gap-2 rounded-xl px-3.5 text-sm font-semibold ${strong ? 'bg-[#B91C1C] text-white' : 'border border-[#E2E8F0] text-[#0F172A]'}`}><Phone size={15} />{phone}</a> : <span className="text-xs text-[#5B6B82]">No number</span>}</li>;
}

interface Past { id: string; created_at: string; user_name: string | null; note: string | null; handled_at: string | null; closed_at: string | null; safe_at: string | null; ride_id: string | null }
/** Closed alerts stay here: a tap tells the whole story. */
function PastAlerts({ turn }: { turn: number }) {
  const open = useCase(), [list, setList] = useState<Past[]>([]), [find, setFind] = useState(''), [many, setMany] = useState(8);
  useEffect(() => { void supabase.from('sos_alerts').select('id,created_at,user_name,note,handled_at,closed_at,safe_at,ride_id').eq('status', 'resolved').order('created_at', { ascending: false }).limit(200).then(({ data }) => setList((data as Past[]) ?? [])); }, [turn]);
  if (!list.length) return null;
  const quick = list.filter((a) => a.handled_at).map((a) => between(a.created_at, a.handled_at!)).sort((a, b) => a - b), mid = quick.length ? quick[Math.floor(quick.length / 2)] : null;
  const shown = list.filter((a) => `${a.user_name ?? ''} ${a.note ?? ''}`.toLowerCase().includes(find.toLowerCase()));
  return <section className="mt-6"><div className="mb-2 flex flex-wrap items-end justify-between gap-2 px-1"><div><h2 className="text-[15px] font-semibold">Closed alerts</h2><p className="text-xs text-[#5B6B82]"><span>{`${list.length} kept here.`}</span>{mid !== null && <> <span>{`Half are taken in less than ${lasting(mid)}.`}</span></>}</p></div>{list.length > 8 && <input aria-label="Search" placeholder="Search" value={find} onChange={(e) => setFind(e.target.value)} className={`${field} !mt-0 sm:w-56`} />}</div>
    <Card className="divide-y divide-[#F1EEE5] overflow-hidden">{shown.slice(0, many).map((a) => <button key={a.id} onClick={() => open('sos', a.id)} className="flex min-h-[64px] w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-[#FDFBF4]"><span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#ECFDF5] text-[#047857]"><ShieldCheck size={18} /></span><span className="min-w-0 flex-1"><b translate="no" className="block truncate text-sm font-semibold">{a.user_name}</b><span className="block truncate text-[13px] text-[#475569]">{a.note}</span></span><span className="shrink-0 text-right text-xs text-[#5B6B82]"><span className="block">{formatRelative(a.created_at)}</span>{a.handled_at && <span className="block">{`Taken in ${lasting(between(a.created_at, a.handled_at))}`}</span>}</span><ChevronRight size={16} className="shrink-0 text-[#94A3B8]" /></button>)}</Card>{shown.length > many && <button onClick={() => setMany(many + 20)} className="mt-1 min-h-[44px] px-1 text-[13px] font-semibold text-[#047857]">Show more</button>}</section>;
}

export function AdminSos() { return <CaseDesk><SosPage /></CaseDesk>; }

function SosPage() {
  const openCase = useCase();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [notes, setNotes] = useState<Record<string, string>>({});
  /** What went wrong, under the alert concerned. */
  const [wrong, setWrong] = useState<Record<string, string>>({});
  const [post, setPost] = useState<Post | null>(null);
  const load = useCallback(async () => { const { data: d, error: e } = await supabase.rpc('admin_sos'); if (d) { setData(d as Data); setError(''); } else if (e) setError('Could not load the alerts. Check your connection.'); }, []);
  useEffect(() => { void load(); const t = window.setInterval(() => void load(), 12_000); return () => window.clearInterval(t); }, [load]);
  if (!data) return error ? <p role="alert" className="text-sm font-semibold text-[#B91C1C]">{error}</p> : <Spinner />;
  const act = async (id: string, action: 'take' | 'close') => {
    // A report in one tap or a few words: it is kept with the alert.
    if (action === 'close' && (notes[id] ?? '').trim().length < 5) { setWrong((w) => ({ ...w, [id]: 'First choose or write what happened.' })); return; }
    setBusy(true); setWrong((w) => ({ ...w, [id]: '' }));
    const { error: e } = await supabase.rpc('admin_sos_act', { p_alert: id, p_action: action, p_note: notes[id] ?? null });
    if (e) setWrong((w) => ({ ...w, [id]: plainError(e.message) })); else await load();
    setBusy(false);
  };
  const open = data.alerts.filter((a) => a.status !== 'resolved'), closed = data.alerts.filter((a) => a.status === 'resolved');
  const set = (k: string, v: string | boolean) => setPost((p) => p && { ...p, [k]: v });
  const save = async () => {
    if (!post) return; setBusy(true); setError('');
    const num = (v: unknown) => (String(v ?? '').trim() === '' ? NaN : Number(String(v).replace(',', '.')));
    const row = { country_code: post.country_code, city: String(post.city ?? '').trim(), name: String(post.name ?? '').trim(), phone: String(post.phone ?? '').trim() || null, lat: num(post.lat), lng: num(post.lng), agreed: Boolean(post.agreed), agreed_ref: String(post.agreed_ref ?? '').trim() || null };
    const bad = !row.city || !row.name || !Number.isFinite(row.lat) || !Number.isFinite(row.lng) || (row.agreed && (!row.phone || !row.agreed_ref));
    const { error: e } = bad ? { error: true } : post.id ? await supabase.from('police_posts').update(row).eq('id', String(post.id)) : await supabase.from('police_posts').insert(row);
    setBusy(false); if (e) { setError('Could not save. Check that every box is filled in.'); return; } setPost(null); void load();
  };
  const remove = async () => { if (!post?.id) return; setBusy(true); await supabase.from('police_posts').delete().eq('id', String(post.id)); setBusy(false); setPost(null); void load(); };
  return (
    <>
      <PageHeader title="SOS alerts" subtitle="Call the person first, then the police, then the family." />
      <AdminTripEnds />
      {error && !post && <p role="alert" className="mb-3 text-sm font-semibold text-[#B91C1C]">{error}</p>}
      {open.length === 0 && <Card className="mb-5"><EmptyState icon={<ShieldCheck size={24} />} title="No open alert" subtitle="This page refreshes by itself." /></Card>}
      <div className="mb-5 grid gap-4 lg:grid-cols-2">{open.map((a) => (
        <Card key={a.id} className="overflow-hidden">
          <div className={`flex items-center gap-3 px-4 py-3 text-white ${a.safe_at ? 'bg-[#92400E]' : 'bg-[#B91C1C]'}`}><Siren size={20} className="shrink-0" /><div className="min-w-0 flex-1"><p translate="no" className="truncate font-semibold">{a.name}</p><p className="text-xs">{formatRelative(a.at)}</p></div>{a.handler && <span translate="no" className="max-w-[40%] truncate rounded-full bg-white/20 px-2.5 py-1 text-xs font-semibold">{a.handler}</span>}</div>
          <div className="p-4">
            {a.safe_at && <p className="mb-2 rounded-xl bg-[#FFFBEB] p-3 text-sm font-semibold text-[#92400E]">“I am safe” was pressed. Call to check: someone else may hold the phone.</p>}
            <ul className="divide-y divide-[#F1EEE5]">
              <Call who={a.role === 'driver' ? 'Driver asking for help' : 'Person asking for help'} name={a.name} phone={a.phone} strong />
              {a.police.map((p) => <Call key={p.name} who="Police station near" name={`${p.name} · ${p.km} km`} phone={p.phone} strong />)}
              {a.contacts.map((c) => <Call key={`${c.name}${c.phone}`} who="Trusted contact" name={c.name} phone={c.phone} />)}
              {a.ride && (a.role === 'driver' ? <Call who="Passenger" name={a.ride.passenger} phone={a.ride.passenger_phone} /> : <Call who="Driver" name={[a.ride.driver, a.ride.vehicle, a.ride.plate].filter(Boolean).join(' · ')} phone={a.ride.driver_phone} />)}
            </ul>
            {a.ride && <p translate="no" className="mt-3 text-sm text-[#334155]">{a.ride.pickup} → {a.ride.destination}</p>}
            {a.lat != null && a.lng != null ? <a href={`https://www.google.com/maps/search/?api=1&query=${a.lat},${a.lng}`} target="_blank" rel="noreferrer" className="mt-3 flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-[#CBD5E1] text-sm font-semibold"><MapPin size={16} className="text-[#B91C1C]" /> <span>See the position</span>{a.position_at && <span className="text-xs font-normal text-[#5B6B82]">{formatRelative(a.position_at)}</span>}</a> : <p className="mt-3 text-sm font-semibold text-[#B45309]">No position: ask where the person is.</p>}
            {a.texts.length > 0 && <p className="mt-3 text-xs text-[#5B6B82]">{a.texts.map((t) => <span key={t.name} className="mr-3 inline-block"><span translate="no">{t.name}</span> : <span className={t.ok ? 'text-[#047857]' : 'text-[#B91C1C]'}>{t.ok ? 'text sent' : 'text not sent'}</span></span>)}</p>}
            <button onClick={() => openCase('sos', a.id)} className="mt-3 min-h-[48px] w-full rounded-xl border border-[#CBD5E1] text-sm font-semibold">What happened before the alert</button>
            {!a.handler && <button disabled={busy} onClick={() => void act(a.id, 'take')} className="mt-3 min-h-[48px] w-full rounded-xl bg-[#0F172A] text-sm font-semibold text-white disabled:opacity-60">I take this alert</button>}
            <p id={`sos-${a.id}`} className={`${lab} mt-4`}>What happened?</p>
            <div role="group" aria-labelledby={`sos-${a.id}`} className="mt-1.5 flex flex-wrap gap-1.5">{REASONS.map((t) => { const words = translate(t), on = notes[a.id] === words; return <button key={t} type="button" aria-pressed={on} onClick={() => { setNotes((n) => ({ ...n, [a.id]: on ? '' : words })); setWrong((w) => ({ ...w, [a.id]: '' })); }} className={`min-h-[44px] rounded-full border px-3.5 text-[13px] font-semibold ${on ? 'border-[#047857] bg-[#ECFDF5] text-[#047857]' : 'border-[#E2E8F0] text-[#334155]'}`}>{t}</button>; })}</div>
            <input aria-label="Or in your own words" placeholder="Or in your own words" className={`${field} !mt-2`} maxLength={500} value={notes[a.id] ?? ''} onChange={(e) => { setNotes((n) => ({ ...n, [a.id]: e.target.value })); setWrong((w) => ({ ...w, [a.id]: '' })); }} />
            {wrong[a.id] && <p role="alert" className="mt-2 text-[13px] font-semibold text-[#B91C1C]">{wrong[a.id]}</p>}
            <button disabled={busy} onClick={() => void act(a.id, 'close')} className="mt-2 min-h-[48px] w-full rounded-xl bg-[#047857] text-sm font-semibold text-white disabled:opacity-60">Close the alert</button>
          </div>
        </Card>))}</div>

      <div className="mb-2 flex items-center justify-between px-1"><h2 className="text-sm font-semibold">Police stations</h2><button onClick={() => { setError(''); setPost({ country_code: 'CM', agreed: false }); }} className="flex min-h-[44px] items-center gap-1 text-[13px] font-semibold text-[#047857]"><Plus size={16} /> Add</button></div>
      <Card className="mb-5 divide-y divide-[#F1EEE5]">{data.posts.length === 0 ? <EmptyState icon={<ShieldCheck size={20} />} title="No station yet" subtitle="A station gets a text only once it has agreed in writing." /> : data.posts.map((p) => (
        <button key={String(p.id)} onClick={() => { setError(''); setPost(p); }} className="flex min-h-[56px] w-full items-center gap-3 px-4 py-2 text-left"><span className="min-w-0 flex-1"><span translate="no" className="block truncate text-sm font-semibold">{p.name}</span><span translate="no" className="block text-xs text-[#5B6B82]">{[p.city, p.phone].filter(Boolean).join(' · ')}</span></span><span className={`text-xs font-semibold ${p.agreed ? 'text-[#047857]' : 'text-[#5B6B82]'}`}>{p.agreed ? 'Gets our alerts' : 'Shown only'}</span></button>))}</Card>

      <PastAlerts turn={closed.length} />

      <Drawer open={Boolean(post)} onClose={() => setPost(null)} title="Police station" footer={<div>{error && <p role="alert" className="mb-2 text-xs font-semibold text-[#B91C1C]">{error}</p>}<div className="flex gap-2">{Boolean(post?.id) && <button onClick={() => void remove()} disabled={busy} aria-label="Delete" className="flex min-h-[48px] w-12 items-center justify-center rounded-xl border border-[#FECACA] text-[#B91C1C]"><Trash2 size={17} /></button>}<button onClick={() => void save()} disabled={busy} className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#047857] text-sm font-semibold text-white disabled:opacity-60">{busy && <Loader2 size={15} className="animate-spin" />} Save</button></div></div>}>
        {post && <div className="space-y-3">
          <label className={lab}><span>Country</span><select className={field} value={String(post.country_code)} onChange={(e) => set('country_code', e.target.value)}>{data.countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select></label>
          {([['name', 'Name of the station'], ['city', 'City'], ['phone', 'Phone'], ['lat', 'Latitude'], ['lng', 'Longitude']] as const).map(([k, l]) => <label key={k} className={lab}><span>{l}</span><input className={field} inputMode={k === 'phone' ? 'tel' : undefined} value={String(post[k] ?? '')} onChange={(e) => set(k, e.target.value)} /></label>)}
          <label className="flex min-h-[46px] items-center gap-3 text-sm font-semibold"><input type="checkbox" checked={Boolean(post.agreed)} onChange={(e) => set('agreed', e.target.checked)} className="h-5 w-5 accent-[#047857]" /> <span>This station agreed in writing to get our alerts</span></label>
          {Boolean(post.agreed) && <label className={lab}><span>Reference of the agreement</span><input className={field} maxLength={200} value={String(post.agreed_ref ?? '')} onChange={(e) => set('agreed_ref', e.target.value)} /></label>}
        </div>}
      </Drawer>
    </>
  );
}
