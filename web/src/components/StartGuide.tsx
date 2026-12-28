// Right after the account is created: what is needed for this kind of account,
// in order, each paper sent from here. Stops and resumes at any time.
import { workMode } from '@/lib/mode';
import { useCreditClosed } from '@/lib/europe';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, Camera, Check, ChevronRight, Clock, FileText, Gift, IdCard, Loader2, Map as MapIcon, ShieldCheck, Upload, Wallet, LayoutGrid } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { sendPaper, sendPortrait } from '@/lib/photo';
import { Card, PageHeader, Spinner } from '@/components/ui';
import { DriverFace } from '@/components/DriverFace';
import { countryName, say } from '@/lib/place';
import { plainError } from '@/lib/jobs';

type State = 'missing' | 'sent' | 'approved' | 'rejected' | 'expired';
type Txt = { en: string; fr: string };
interface Paper { key: string; text?: { title: Txt; hint: Txt; number: Txt | null; expiry: 'no' | 'maybe' | 'yes' } | null; optional: boolean; open?: boolean; status: State; number: string | null; expiry: string | null; note: string | null }
export interface Start { role: string; country?: { code: string; ready: boolean; motos: boolean; authority: string | null; note: Txt | null; choices: { code: string; name: string; flag: string | null }[] }; provider_status: string; locked: boolean; documents: Paper[]; photo: { status: State; note: string | null }; details: boolean; vehicle: boolean; business: boolean; work?: { from: string; missing: string[]; blocked: boolean } | null }

export const PAPER: Record<string, { title: string; hint: string; number?: string; expiry?: boolean; noEnd?: boolean }> = {
  identity_document: { title: 'National ID card or passport', hint: 'The side with your photo', number: 'Number on the card' },
  driving_licence: { title: 'Driving licence', hint: 'Both sides on one photo if you can', number: 'Licence number', expiry: true },
  vehicle_registration: { title: 'Vehicle registration (carte grise)', hint: 'The plate must be readable', number: 'Number plate' },
  insurance: { title: 'Insurance certificate', hint: 'Valid today', number: 'Policy number', expiry: true },
  transport_authorization: { title: 'Transport licence', hint: 'From the Ministry of Transport', number: 'Licence number', expiry: true },
  blue_card: { title: 'Blue card (carte bleue)', hint: 'The transport card of the vehicle', number: 'Card number', expiry: true, noEnd: true },
  technical_inspection: { title: 'Technical inspection (visite technique)', hint: 'The latest certificate', number: 'Certificate number', expiry: true },
  capacity_certificate: { title: 'Capacity certificate', hint: 'Category T for a taxi, MT for a moto-taxi', number: 'Certificate number', expiry: true, noEnd: true },
  psv_licence: { title: 'Public service vehicle driver’s licence and badge', hint: '', number: 'Number', expiry: true },
  transport_card: { title: 'Transport card of the vehicle', hint: '', number: 'Card number', expiry: true, noEnd: true },
  road_tax: { title: 'Road tax', hint: '', expiry: true },
  police_certificate: { title: 'Police certificate of character', hint: '', number: 'Reference', expiry: true, noEnd: true },
  medical_certificate: { title: 'Medical certificate', hint: '', expiry: true, noEnd: true },
  trade_register: { title: 'Trade register (RCCM)', hint: 'The extract with your number', number: 'RCCM number' },
  tax_card: { title: 'Taxpayer card (NIU)', hint: 'From the tax office', number: 'NIU' },
  business_licence: { title: 'Licence for your activity', hint: 'Pharmacy, drinks, restaurant, freight… if your activity needs one', number: 'Reference' },
};

/** The words of a paper: those of the country when it has its own list. */
export const paperText = (d: Pick<Paper, 'key' | 'text'>): { title: string; hint: string; number?: string; expiry?: boolean; noEnd?: boolean } => (d.text
  ? { title: say(d.text.title), hint: say(d.text.hint), number: d.text.number ? say(d.text.number) : undefined, expiry: d.text.expiry !== 'no', noEnd: d.text.expiry === 'maybe' }
  : PAPER[d.key] ?? { title: d.key, hint: '' });
/** One missing item, as told by the server, in words. */
export function missingItem(m: string, start: Start | null, words: Record<string, string>): string {
  const d = m.startsWith('document:') ? start?.documents.find((x) => x.key === m.slice(9)) : undefined;
  return d?.text ? say(d.text.title) : words[m] ?? m;
}
export function useStart(on = true) {
  const { user } = useAuth();
  const [start, setStart] = useState<Start | null>(null);
  const reload = useCallback(async () => { const { data } = await supabase.rpc('my_start'); if (data) setStart(data as Start); }, []);
  useEffect(() => { if (on && user) void reload(); }, [on, user?.id, reload]);
  return { start, reload };
}
const done = (s: State) => s === 'sent' || s === 'approved';
const left = (s: Start) => s.documents.filter((d) => !d.optional && !done(d.status)).length + (done(s.photo.status) ? 0 : 1);

const BADGE: Record<State, [string, string]> = {
  missing: ['To send', 'bg-[#F1F5F9] text-[#475569]'], sent: ['Received', 'bg-[#F1F5F9] text-[#0F172A]'],
  approved: ['Approved', 'bg-[#D1FAE5] text-[#065F46]'], rejected: ['To send again', 'bg-[#FEF2F2] text-[#B91C1C]'], expired: ['Expired', 'bg-[#FEF2F2] text-[#B91C1C]'],
};
const Badge = ({ s }: { s: State }) => <span className={`shrink-0 rounded-full px-2.5 py-1 text-[12px] font-semibold ${BADGE[s][1]}`}>{BADGE[s][0]}</span>;
const field = 'w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-3 text-sm outline-none focus:border-[#047857] focus:ring-4 focus:ring-[#047857]/10';

/** The driver's portrait: taken now with the front camera, or chosen. */
export function PortraitCard({ status, note, onSent }: { status: State; note?: string | null; onSent: () => void }) {
  const { user, profile } = useAuth();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [version, setVersion] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const send = async (f?: File) => {
    if (!f || !user) return;
    setBusy(true); setMsg('');
    try { await sendPortrait(user.id, f); setVersion((v) => v + 1); onSent(); } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
    setBusy(false);
    if (input.current) input.current.value = '';
  };
  return (
    <Card className="p-5">
      <div className="flex items-center gap-4">
        <DriverFace driverId={status === 'missing' ? null : user?.id} name={profile?.full_name} size={76} version={version} />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2"><p className="text-sm font-semibold">Your photo</p><Badge s={status} /></div>
          <p className="mt-1 text-xs text-[#5B6B82]">Face clearly visible, no sunglasses or helmet, plain background. Passengers see it when you pick them up.</p>
        </div>
      </div>
      {note && <p className="mt-3 rounded-xl bg-[#FEF2F2] p-3 text-xs font-semibold text-[#B91C1C]" translate="no">{note}</p>}
      <input ref={input} type="file" accept="image/*" capture="user" className="hidden" aria-label="Your photo" onChange={(e) => void send(e.target.files?.[0])} />
      <button onClick={() => input.current?.click()} disabled={busy} className={`mt-4 flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl text-sm font-semibold disabled:opacity-60 ${done(status) ? 'border border-[#E2E8F0] text-[#334155]' : 'bg-[#047857] text-white'}`}>
        {busy ? <Loader2 size={16} className="animate-spin" /> : <Camera size={16} />} {busy ? 'Sending…' : done(status) ? 'Change my photo' : 'Take my photo'}
      </button>
      {msg && <p role="alert" className="mt-3 text-xs font-semibold text-[#B91C1C]">{msg}</p>}
    </Card>
  );
}

function PaperRow({ d, locked, onSent }: { d: Paper; locked: boolean; onSent: () => void }) {
  const { user } = useAuth();
  const t = paperText(d);
  const [open, setOpen] = useState(false);
  const [number, setNumber] = useState(d.number ?? '');
  const [expiry, setExpiry] = useState(d.expiry ?? '');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const send = async () => {
    if (!file || !user) return;
    setBusy(true); setMsg('');
    try { await sendPaper(user.id, d.key, file, number, expiry); setFile(null); setOpen(false); onSent(); } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
    setBusy(false);
  };
  return (
    <li>
      <button onClick={() => setOpen(!open)} disabled={locked} aria-expanded={open} className="flex w-full items-center gap-3 px-5 py-4 text-left disabled:cursor-default">
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${done(d.status) ? 'bg-[#047857] text-white' : 'bg-[#F1F5F9] text-[#475569]'}`}>{done(d.status) ? <Check size={16} /> : <FileText size={16} />}</span>
        <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{t.title}</span><span className="block text-xs text-[#5B6B82]">{t.hint}</span></span>
        {d.optional && d.status === 'missing' ? <span className="shrink-0 text-[12px] font-semibold text-[#5B6B82]">Optional</span> : <Badge s={d.status} />}
      </button>
      {d.note && d.status === 'rejected' && <p className="mx-5 mb-4 rounded-xl bg-[#FEF2F2] p-3 text-xs font-semibold text-[#B91C1C]" translate="no">{d.note}</p>}
      {open && !locked && (
        <div className="space-y-3 bg-[#F8FAFC] px-5 py-4">
          <label className="flex min-h-[52px] cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed border-[#CBD5E1] bg-white px-3 text-sm font-semibold text-[#334155]">
            <Upload size={16} className="shrink-0 text-[#047857]" /> <span className="truncate">{file ? file.name : 'Take a photo or choose a file'}</span>
            <input type="file" accept="image/*,application/pdf" className="hidden" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setMsg(''); }} />
          </label>
          <div className={`grid gap-3 ${t.expiry ? 'sm:grid-cols-2' : ''}`}>
            {t.number && <label><span className="mb-1 block text-xs font-semibold text-[#475569]">{t.number}</span><input value={number} onChange={(e) => setNumber(e.target.value.slice(0, 60))} autoComplete="off" className={field} /></label>}
            {t.expiry && <label><span className="mb-1 block text-xs font-semibold text-[#475569]">{t.noEnd ? 'Valid until (if written on it)' : 'Valid until'}</span><input type="date" value={expiry} min={new Date().toISOString().slice(0, 10)} onChange={(e) => setExpiry(e.target.value)} className={field} /></label>}
          </div>
          {msg && <p role="alert" className="text-xs font-semibold text-[#B91C1C]">{msg}</p>}
          <button onClick={send} disabled={busy || !file || (t.expiry && !t.noEnd && !expiry)} className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#047857] text-sm font-semibold text-white disabled:opacity-50">{busy && <Loader2 size={16} className="animate-spin" />} {busy ? 'Sending…' : 'Send'}</button>
        </div>
      )}
    </li>
  );
}

export function Papers({ start, onSent, title = 'Your papers' }: { start: Start; onSent: () => void; title?: string }) {
  return (
    <Card className="overflow-hidden">
      <div className="border-b border-[#F1F5F9] px-5 py-4"><p className="text-sm font-semibold">{title}</p><p className="mt-0.5 text-xs text-[#5B6B82]">Only our verification team{start.role === 'driver' ? ' and the transport authority' : ''} can open them.</p></div>
      <ul className="divide-y divide-[#F1F5F9]">{start.documents.map((d) => <PaperRow key={`${d.key}-${d.status}`} d={d} locked={(d.open === undefined ? start.locked : !d.open) || (start.role === 'owner' && start.provider_status === 'under_review')} onSent={onSent} />)}</ul>
    </Card>
  );
}

/** Papers, terms and rules follow this country. Fixed once the file is sent. */
function CountryOfFile({ start, onChanged }: { start: Start; onChanged: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const c = start.country;
  if (!c || (c.choices.length < 2 && c.ready)) return null;
  const fixed = start.locked || start.business || ['approved', 'active', 'under_review'].includes(start.provider_status);
  const change = async (code: string) => {
    setBusy(true); setMsg('');
    const { error } = await supabase.rpc('set_my_country', { p_country: code });
    if (error) setMsg(plainError(error.message)); else await onChanged();
    setBusy(false);
  };
  return (
    <Card className="p-5">
      <label className="block"><span className="text-sm font-semibold">{start.role === 'partner' ? 'Country of your business' : 'Country where you drive'}</span>
        <span className="mt-0.5 block text-xs text-[#5B6B82]">The papers asked for depend on it.</span>
        <select value={c.code} disabled={busy || fixed} onChange={(e) => void change(e.target.value)} className={`${field} mt-3 min-h-[48px] text-base font-semibold disabled:bg-[#F8FAFC] sm:text-sm`}>
          {c.choices.map((k) => <option key={k.code} value={k.code} translate="no">{k.flag} {countryName(k)}</option>)}
        </select></label>
      {c.note && start.role !== 'partner' && <p translate="no" className="mt-3 rounded-xl bg-[#F1F5F9] p-3 text-xs text-[#334155]">{say(c.note)}</p>}
      {!c.ready && <p className="mt-3 rounded-xl bg-[#FFFBEB] p-3 text-xs font-semibold text-[#854D0E]">Our team is still confirming this list with the authority. You can prepare your papers now and send your file once it is confirmed.</p>}
      {msg && <p role="alert" className="mt-3 text-xs font-semibold text-[#B91C1C]">{msg}</p>}
    </Card>
  );
}

function Next({ n, title, sub, ok, onClick }: { n: number; title: string; sub: string; ok: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex w-full items-center gap-3 px-5 py-4 text-left hover:bg-[#F8FAFC]">
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold ${ok ? 'bg-[#047857] text-white' : 'bg-[#F1F5F9] text-[#475569]'}`}>{ok ? <Check size={16} /> : n}</span>
      <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{title}</span><span className="block text-xs text-[#5B6B82]">{sub}</span></span>
      <ChevronRight size={18} className="shrink-0 text-[#5B6B82]" />
    </button>
  );
}

export function StartGuide({ onNavigate }: { onNavigate: (v: string) => void }) {
  const { profile, refreshProfile } = useAuth();
  const { start, reload } = useStart();
  const europe = useCreditClosed();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  if (!start) return <Spinner />;
  const first = profile?.full_name?.split(' ')[0] ?? '';
  const role = start.role;

  if (role === 'customer') return (
    <>
      <PageHeader title={`Welcome, ${first}`} subtitle="Your account is ready. No papers are needed to travel." />
      <div className="mx-auto max-w-2xl space-y-3">
        {([
          ['book', MapIcon, 'Book a ride', 'For you, or for someone else: on the booking page tap “For me”, then choose who travels.'],
          ['wallet', Wallet, 'Add money to your wallet', 'By mobile money or bank card, from any country. You can also pay in cash.'],
          ['services', LayoutGrid, 'See all the services', 'Market, gas, meals, parcels, moving, other cities.'],
          ['wallet', Gift, 'Send credit to a loved one', 'They use it for rides, errands and shops.'],
          ['safety', ShieldCheck, 'Choose your trusted contacts', 'They can follow your trips and are told if you press SOS.'],
        ] as const).filter(([view, , title]) => (view !== 'wallet' || !europe) && !(workMode() && title === 'Send credit to a loved one')).map(([view, Icon, title, sub]) => (
          <button key={title} onClick={() => onNavigate(view)} className="flex w-full items-center gap-4 rounded-2xl border border-[#E2E8F0] bg-white p-4 text-left shadow-card hover:bg-[#F8FAFC]">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#047857]"><Icon size={20} /></span>
            <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{title}</span><span className="block text-xs text-[#5B6B82]">{sub}</span></span>
            <ChevronRight size={18} className="shrink-0 text-[#5B6B82]" />
          </button>
        ))}
        <button onClick={() => onNavigate('home')} className="w-full py-3 text-sm font-semibold text-[#047857]">Go to the home page</button>
      </div>
    </>
  );

  const todo = left(start);
  const total = start.documents.filter((d) => !d.optional).length + 1;
  const active = ['approved', 'active'].includes(start.provider_status);

  if (role === 'partner') return (
    <>
      <PageHeader title={`Welcome, ${first}`} subtitle="Two things open your shop: tell us about it, and send its papers." />
      <div className="mx-auto max-w-2xl space-y-4">
        <Card className="overflow-hidden"><Next n={1} ok={start.business} title="Describe your business" sub={start.business ? 'Done. Follow your contract in My business.' : 'Name, address, opening hours. About 3 minutes.'} onClick={() => onNavigate('home')} /></Card>
        <CountryOfFile start={start} onChanged={() => Promise.all([reload(), refreshProfile()])} />
        <Papers start={start} onSent={reload} title="Papers of the business" />
        <p className="text-xs text-[#5B6B82]">You can describe your business first and send the papers later. We need them before the contract is signed.</p>
      </div>
    </>
  );

  const review = role === 'owner' && start.provider_status === 'under_review';
  const submitOwner = async () => {
    setBusy(true); setMsg('');
    const { data, error } = await supabase.rpc('submit_owner_file');
    setBusy(false);
    if (error || !(data as { ok: boolean }).ok) { setMsg('Some papers are still missing.'); void reload(); return; }
    await Promise.all([reload(), refreshProfile()]);
  };
  return (
    <>
      <PageHeader title={active ? 'Your file' : `Welcome, ${first}`} subtitle={active ? 'Your photo and your papers.' : role === 'owner' ? 'Send your photo and your papers. Once approved, you can share your seats.' : 'Your photo and papers first, then your vehicle. You can stop and come back at any time.'} />
      <div className="mx-auto max-w-2xl space-y-4">
        {review ? (
          <div className="flex items-start gap-3 rounded-2xl border border-[#CBD5E1] bg-[#F1F5F9] p-4"><Clock size={20} className="mt-0.5 shrink-0 text-[#0F172A]" /><div><p className="text-sm font-semibold text-[#334155]">Your file is being checked</p><p className="mt-0.5 text-xs text-[#1E293B]">We tell you here as soon as it is approved.</p></div></div>
        ) : !active && (
          <div className="rounded-2xl bg-[#0F172A] p-4 text-white">
            <div className="flex items-center justify-between text-sm font-semibold"><span className="flex items-center gap-2"><IdCard size={17} className="text-[#FACC15]" /> {todo === 0 ? 'Photo and papers received' : 'Photo and papers'}</span><span>{total - todo}/{total}</span></div>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/15"><div className="h-full rounded-full bg-[#FACC15] transition-all" style={{ width: `${(100 * (total - todo)) / total}%` }} /></div>
          </div>
        )}
        {start.work && start.work.missing.length > 0 && <WorkNotice work={start.work} documents={start.documents} />}
        <CountryOfFile start={start} onChanged={() => Promise.all([reload(), refreshProfile()])} />
        <PortraitCard status={start.photo.status} note={start.photo.note} onSent={reload} />
        <Papers start={start} onSent={reload} />
        {role === 'driver' && !active && (
          <Card className="divide-y divide-[#F1F5F9] overflow-hidden">
            <Next n={2} ok={start.details} title="Your details and services" sub="Address, licence and safety rules" onClick={() => onNavigate('onboarding')} />
            <Next n={3} ok={start.vehicle} title="Your vehicle" sub="Four photos of the vehicle: inside, front, back, side" onClick={() => onNavigate('application')} />
          </Card>
        )}
        {role === 'driver' && !active && <p className="text-xs text-[#5B6B82]">When everything is there, send your file from the Verification page. Our team checks it, then the transport authority. You can go online once it is approved.</p>}
        {role === 'owner' && !active && !review && <button onClick={submitOwner} disabled={busy || todo > 0} className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-[#047857] text-sm font-semibold text-white disabled:opacity-50">{busy ? <Loader2 size={16} className="animate-spin" /> : <ArrowRight size={16} />} Send my file</button>}
        {msg && <p role="alert" className="text-center text-sm font-semibold text-[#B91C1C]">{msg}</p>}
        <button onClick={() => onNavigate('home')} className="w-full py-3 text-sm font-semibold text-[#047857]">{active || review ? 'Back' : 'Continue later'}</button>
      </div>
    </>
  );
}

/** Transport papers an approved driver still owes, and what happens without them. */
export function WorkNotice({ work, documents, onOpen }: { work: NonNullable<Start['work']>; documents: Paper[]; onOpen?: () => void }) {
  const day = new Date(`${work.from}T12:00:00`).toLocaleDateString('fr-FR');
  return (
    <div role="alert" className={`mb-5 rounded-2xl border p-4 ${work.blocked ? 'border-[#FECACA] bg-[#FEF2F2]' : 'border-[#FDE68A] bg-[#FFFBEB]'}`}>
      <p className={`text-sm font-semibold ${work.blocked ? 'text-[#B91C1C]' : 'text-[#854D0E]'}`}>{work.blocked ? 'You cannot go online yet' : `Transport papers needed before ${day}`}</p>
      <p className="mt-1 text-xs text-[#475569]">{work.blocked ? 'The law asks for these papers. Send them: you can go online once our team has approved them.' : 'After this date, you cannot go online without them.'}</p>
      <ul className="mt-2 list-disc pl-5 text-sm">{work.missing.map((k) => <li key={k}><span>{paperText(documents.find((d) => d.key === k) ?? { key: k }).title}</span>{documents.some((d) => d.key === k && d.status === 'sent') && <span className="ml-1.5 text-xs font-semibold text-[#0F172A]">Being checked</span>}</li>)}</ul>
      {onOpen && <button onClick={onOpen} className="mt-3 min-h-[44px] w-full rounded-xl bg-[#0F172A] px-4 text-sm font-semibold text-white sm:w-auto">Open my file</button>}
    </div>
  );
}

/** On the home page until the file is complete. */
export function StartReminder({ onNavigate }: { onNavigate: (v: string) => void }) {
  const { profile } = useAuth();
  const { start } = useStart(profile?.role === 'driver' || profile?.role === 'owner' || profile?.role === 'partner');
  if (!start || start.role === 'customer') return null;
  const active = ['approved', 'active'].includes(start.provider_status);
  if (start.work && start.work.missing.length > 0) return <WorkNotice work={start.work} documents={start.documents} onOpen={() => onNavigate('start')} />;
  const n = start.role === 'partner' ? start.documents.filter((d) => !d.optional && !done(d.status)).length : active ? (done(start.photo.status) ? 0 : 1) : left(start);
  if (n === 0 && !(start.role === 'owner' && !active && start.provider_status !== 'under_review')) return null;
  return (
    <button onClick={() => onNavigate('start')} className="mb-5 flex w-full items-center gap-3 rounded-2xl border border-[#FDE68A] bg-[#FFFBEB] p-4 text-left">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#FACC15] text-[#0F172A]">{active ? <Camera size={19} /> : <IdCard size={19} />}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-[#0F172A]">{active ? 'Add your photo' : n === 0 ? 'Send your file' : `${n} item${n === 1 ? '' : 's'} left in your file`}</span>
        <span className="block text-xs text-[#854D0E]">{active ? 'Passengers feel safer when they recognise their driver.' : start.role === 'partner' ? 'The papers of your business are needed before the contract.' : 'Your photo and papers, sent from your phone.'}</span>
      </span>
      <ChevronRight size={18} className="shrink-0 text-[#B45309]" />
    </button>
  );
}
