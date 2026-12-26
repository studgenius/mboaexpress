// A company account: its details, the contract read and signed here, then the code for the
// staff and the monthly statement of their work trips.
import { useEffect, useMemo, useState } from 'react';
import { BadgeCheck, Building2, Clock, Copy, Download, FileSignature, RefreshCw, Users, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { useBusiness, type Business, type BusinessAccount, type BusinessContract } from '@/lib/business';
import { job, plainError } from '@/lib/jobs';
import { language, translate } from '@/i18n';
import { formatXaf } from '@/lib/utils';
import { contractBlocks } from '@/lib/partners';
import { showTripTime } from '@/lib/abroad';
import { Card, PageHeader, Spinner } from '@/components/ui';
import { ActionButton } from '@/components/ActionButton';

interface Line { id: string; at: string; who: string; from: string; to: string; vehicle: string; fare: number; payment: string; paid: boolean }

const field = 'mt-1 min-h-[48px] w-full rounded-xl border border-[#E2E8F0] bg-white px-3 text-base outline-none focus:border-[#047857] sm:text-sm';
const lab = 'text-[12px] font-semibold text-[#475569]';
const dateOf = (iso: string | null, lang: string) => (iso ? new Date(iso).toLocaleString(lang === 'en' ? 'en-GB' : 'fr-FR', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Douala' }) : '');

/** The text and both signatures; prints as a document of its own. */
export function BusinessContractText({ c }: { c: BusinessContract }) {
  const fr = c.language !== 'en';
  const sign = (who: string, name: string | null, title: string | null, at: string | null, written?: string | null) => (
    <div className="rounded-xl border border-[#ECE8DD] p-3.5">
      <p className="text-[12px] font-semibold text-[#5B6B82]">{who}</p>
      {at ? <>{written && <p className="mt-1 font-serif text-2xl italic text-[#0F172A]">{written}</p>}<p className="mt-1 text-sm font-semibold text-[#0F172A]">{name}</p><p className="text-xs text-[#5B6B82]">{title}</p>
        <p className="mt-1.5 flex items-center gap-1.5 text-xs font-semibold text-[#047857]"><BadgeCheck size={14} /> {dateOf(at, c.language)}</p></>
        : <p className="mt-2 flex items-center gap-1.5 text-xs text-[#B45309]"><Clock size={14} /> {fr ? 'En attente de signature' : 'Awaiting signature'}</p>}
    </div>
  );
  return (
    <article translate="no" lang={c.language} className="mbx-print text-[#1E293B]">
      <div className="space-y-2.5 text-[14px] leading-relaxed">
        {contractBlocks(c.body).map((b, i) => {
          const parts = b.parts.map((p, k) => (p.bold ? <strong key={k} className="text-[#0F172A]">{p.text}</strong> : <span key={k}>{p.text}</span>));
          return b.kind === 'h1' ? <h2 key={i} className="font-display text-xl font-semibold text-[#0F172A]">{parts}</h2> : b.kind === 'h2' ? <h3 key={i} className="pt-2 text-[15px] font-semibold text-[#0F172A]">{parts}</h3> : <p key={i}>{parts}</p>;
        })}
      </div>
      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        {sign(fr ? 'Pour l’Entreprise' : 'For the Company', c.sign_name, c.sign_title, c.signed_at, c.signature)}
        {sign(fr ? 'Pour MboaExpress' : 'For MboaExpress', c.counter_name, c.counter_title, c.status === 'declined' ? null : c.counter_at)}
      </div>
      <p className="mt-3 break-all text-[11px] text-[#5B6B82]">{fr ? 'Empreinte numérique du texte (SHA-256) :' : 'Digital fingerprint of the text (SHA-256):'} {c.body_hash}</p>
    </article>
  );
}

const EMPTY = { name: '', rccm: '', niu: '', address: '', city: '', contact_name: '', contact_title: '', email: '', phone: '', staff: '5' };
function Details({ from, onSaved, onCancel }: { from?: BusinessAccount; onSaved: (b: Business) => void; onCancel?: () => void }) {
  const { profile } = useAuth();
  const [f, setF] = useState(() => (from ? { ...EMPTY, ...Object.fromEntries(Object.keys(EMPTY).map((k) => [k, String(from[k as keyof BusinessAccount] ?? '')])) } as typeof EMPTY : { ...EMPTY, contact_name: profile?.full_name ?? '', phone: profile?.phone ?? '' }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = (k: keyof typeof EMPTY, text: string, o: React.InputHTMLAttributes<HTMLInputElement> = {}, wide = false) => (
    <label className={`block min-w-0 ${wide ? 'col-span-2' : ''}`}><span className={lab}>{text}</span><input value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} className={field} {...o} /></label>
  );
  const save = async () => {
    setBusy(true); setError('');
    const { data, error: e } = await supabase.rpc('business_save', { p: { ...f, language: language() === 'en' ? 'en' : 'fr' } });
    setBusy(false);
    if (e) setError(plainError(e.message)); else onSaved(data as Business);
  };
  return (
    <Card className="p-4 sm:p-6">
      <h3 className="text-base font-semibold text-[#0F172A]">Your company</h3>
      <p className="mt-0.5 text-xs text-[#5B6B82]">These details go into the contract.</p>
      <div className="mt-3 grid grid-cols-2 items-end gap-3">
        {input('name', 'Company name', { autoComplete: 'organization', maxLength: 80 }, true)}
        {input('rccm', 'RCCM (if you have it)', { maxLength: 40 })}{input('niu', 'NIU (if you have it)', { maxLength: 40 })}
        {input('address', 'Address', { maxLength: 120 })}{input('city', 'City', { maxLength: 60 })}
        {input('contact_name', 'Person who signs', { autoComplete: 'name', maxLength: 80 })}{input('contact_title', 'Position', { placeholder: translate('Manager'), maxLength: 80 })}
        {input('email', 'Email', { type: 'email', autoComplete: 'email', maxLength: 120 })}{input('phone', 'Phone', { type: 'tel', autoComplete: 'tel', maxLength: 24 })}
        {input('staff', 'How many people will travel?', { type: 'number', min: 1, inputMode: 'numeric' }, true)}
      </div>
      {error && <p role="alert" className="mt-3 text-sm font-semibold text-[#B91C1C]">{error}</p>}
      <ActionButton onClick={() => void save()} phase={busy ? 'busy' : 'idle'} className="mt-4 w-full">Read the contract</ActionButton>
      {onCancel && <button onClick={onCancel} className="mt-1 min-h-[44px] w-full text-[13px] font-semibold text-[#475569]">Cancel</button>}
    </Card>
  );
}

function Sign({ c, account, onDone, onEdit }: { c: BusinessContract; account: BusinessAccount; onDone: (b: Business) => void; onEdit: () => void }) {
  const [name, setName] = useState(account.contact_name), [title, setTitle] = useState(account.contact_title), [mark, setMark] = useState('');
  const [agree, setAgree] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const ok = agree && name.trim().length > 2 && title.trim().length > 1 && mark.trim().toLowerCase() === name.trim().toLowerCase();
  const sign = async () => {
    setBusy(true); setError('');
    const { data, error: e } = await supabase.rpc('business_sign', { p_contract: c.id, p_hash: c.body_hash, p_name: name, p_title: title, p_signature: mark, p_agree: agree });
    setBusy(false);
    if (e) setError(plainError(e.message)); else onDone(data as Business);
  };
  return (
    <Card className="p-4 sm:p-6">
      <h3 className="flex items-center gap-2 text-base font-semibold text-[#0F172A]"><FileSignature size={18} className="text-[#A8861B]" /> <span>Sign for the company</span></h3>
      <div className="mt-3 grid grid-cols-2 items-end gap-3">
        <label className="min-w-0"><span className={lab}>Full name</span><input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} className={field} /></label>
        <label className="min-w-0"><span className={lab}>Position</span><input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} className={field} /></label>
        <label className="col-span-2"><span className={lab}>Signature: write your full name again</span><input value={mark} onChange={(e) => setMark(e.target.value)} maxLength={80} autoComplete="off" className={`${field} !text-xl font-serif italic`} /></label>
      </div>
      <label className="mt-3 flex min-h-[44px] items-start gap-3 text-[13px] text-[#0F172A]"><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-[#047857]" /> <span>I have read the contract and I have the power to sign it for the company.</span></label>
      {error && <p role="alert" className="mt-2 text-sm font-semibold text-[#B91C1C]">{error}</p>}
      <ActionButton onClick={() => void sign()} disabled={!ok} phase={busy ? 'busy' : 'idle'} className="mt-3 w-full">Sign the contract</ActionButton>
      <button onClick={onEdit} className="mt-1 min-h-[44px] w-full text-[13px] font-semibold text-[#475569]">Correct the company details</button>
    </Card>
  );
}

function Statement({ name }: { name: string }) {
  const months = useMemo(() => Array.from({ length: 6 }, (_, i) => { const d = new Date(); return new Date(Date.UTC(d.getFullYear(), d.getMonth() - i, 1)).toISOString().slice(0, 10); }), []);
  const [month, setMonth] = useState(months[0]);
  const [lines, setLines] = useState<Line[] | null>(null);
  useEffect(() => { let live = true; setLines(null); void supabase.rpc('business_statement', { p_month: month }).then(({ data }) => { if (live) setLines((data as Line[]) ?? []); }); return () => { live = false; }; }, [month]);
  const total = (lines ?? []).reduce((s, l) => s + l.fare, 0);
  const label = (m: string) => new Date(`${m}T12:00:00Z`).toLocaleDateString(language() === 'fr' ? 'fr-FR' : 'en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const save = () => {
    // A cell that starts like a formula is written as text.
    const cell = (v: string | number) => { const t = String(v); return `"${(/^[=+\-@\t\r]/.test(t) ? `'${t}` : t).replace(/"/g, '""')}"`; };
    const head = ['Date', 'Person', 'From', 'To', 'Vehicle', 'Price', 'Payment', 'Trip no.'].map((x) => translate(x));
    const csv = [head, ...(lines ?? []).map((l) => [showTripTime(l.at), l.who, l.from, l.to, translate(l.vehicle), l.fare, translate(l.payment), l.id.toUpperCase()])].map((r) => r.map(cell).join(';')).join('\n');
    const url = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' })), a = document.createElement('a');
    a.href = url; a.download = `${name.replace(/[^\p{L}\p{N}]+/gu, '-')}-${month.slice(0, 7)}.csv`; a.click(); window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  };
  return (
    <Card className="p-4 sm:p-5">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-base font-semibold text-[#0F172A]">Work trips</h3>
        <select aria-label="Month" value={month} onChange={(e) => setMonth(e.target.value)} translate="no" className="min-h-[44px] rounded-xl border border-[#E2E8F0] bg-white px-3 text-sm font-semibold">{months.map((m) => <option key={m} value={m}>{label(m)}</option>)}</select>
      </div>
      {lines === null ? <Spinner /> : lines.length === 0 ? <p className="mt-3 text-sm text-[#5B6B82]">No work trip this month. A trip appears here when a member of staff books it “For work”.</p> : <>
        <p className="mt-2 text-sm text-[#475569]"><b translate="no" className="text-[#0F172A]">{formatXaf(total)}</b> · <span>{lines.length === 1 ? '1 trip' : `${lines.length} trips`}</span></p>
        <ul className="mt-2 divide-y divide-[#F1EEE5]">{lines.map((l) => <li key={l.id} className="flex items-start justify-between gap-3 py-2.5 text-[13px]"><span className="min-w-0" translate="no"><span className="block truncate font-semibold text-[#0F172A]">{l.from} → {l.to}</span><span className="block truncate text-xs text-[#5B6B82]">{l.who} · {showTripTime(l.at)}</span></span><b translate="no" className="shrink-0">{formatXaf(l.fare)}</b></li>)}</ul>
        <ActionButton look="line" onClick={save} icon={<Download size={16} />} className="mt-3 w-full">Download for the accounts (CSV)</ActionButton>
      </>}
    </Card>
  );
}

function Staff({ b, set }: { b: Business; set: (b: Business) => void }) {
  const [copied, setCopied] = useState(false), [busy, setBusy] = useState('');
  const act = async (key: string, f: string, a: Record<string, unknown> = {}) => { setBusy(key); try { set(await job(f, a) as Business); } catch { /* shown again unchanged */ } setBusy(''); };
  const code = b.account.code ?? '';
  return (
    <Card className="p-4 sm:p-5">
      <h3 className="text-base font-semibold text-[#0F172A]">Code for your staff</h3>
      <p className="mt-0.5 text-xs text-[#5B6B82]">On the booking page they tap Personal, then For work, and enter this code once.</p>
      <div className="mt-3 flex items-center gap-2">
        <p translate="no" className="flex min-h-[52px] min-w-0 flex-1 items-center justify-center rounded-xl border border-[#C9A227] bg-[#FDFBF4] font-display text-xl font-bold tracking-[0.12em] text-[#0F172A]">{code.slice(0, 5)}-{code.slice(5)}</p>
        <button onClick={() => { void navigator.clipboard?.writeText(code).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1800); }); }} className="mbx-line flex min-h-[52px] items-center gap-1.5 rounded-xl px-3.5 text-[13px] font-semibold text-[#047857]"><Copy size={16} /> <span>{copied ? 'Copied' : 'Copy'}</span></button>
      </div>
      <button onClick={() => { if (window.confirm(translate('Change the code? The old one stops working. People already in stay.'))) void act('code', 'business_change_code'); }} disabled={busy === 'code'} className="mt-1 flex min-h-[44px] items-center gap-1.5 text-[13px] font-semibold text-[#047857]"><RefreshCw size={14} /> <span>Change the code</span></button>
      <h4 className="mt-2 flex items-center gap-2 border-t border-[#F1EEE5] pt-3 text-sm font-semibold"><Users size={16} className="text-[#047857]" /> <span>{(b.members ?? []).length === 1 ? '1 person' : `${(b.members ?? []).length} people`}</span></h4>
      <ul className="mt-1 divide-y divide-[#F1EEE5]">
        {(b.members ?? []).map((m) => <li key={m.id} className="flex min-h-[48px] items-center justify-between gap-3 text-sm"><span className="min-w-0 truncate"><span translate="no">{m.name}</span>{m.me && <span className="text-xs text-[#5B6B82]"> (you)</span>}</span>{!m.me && <button onClick={() => void act(m.id, 'business_leave', { p_user: m.id })} disabled={busy === m.id} aria-label={`Remove ${m.name}`} className="flex h-11 w-11 items-center justify-center text-[#5B6B82]"><X size={17} /></button>}</li>)}
      </ul>
    </Card>
  );
}

export function CompanyPage({ onNavigate }: { onNavigate: (v: string) => void }) {
  const { business: b, set, load } = useBusiness();
  const [editing, setEditing] = useState(false), [open, setOpen] = useState(false);
  if (b === undefined) return <Spinner />;
  const a = b?.account, c = b?.contract;
  const reading = c && (a?.status === 'offered' || open);
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <PageHeader title="Company account" subtitle="One contract, your staff’s work trips on one monthly statement." />
      {b?.role === 'member' && a && (
        <Card className="p-5"><p className="flex items-center gap-2 text-base font-semibold"><Building2 size={18} className="text-[#047857]" /> <span translate="no">{a.name}</span></p>
          <p className="mt-1 text-sm text-[#475569]">You travel for this company. It sees only the trips you book “For work”: date, districts and price.</p>
          <button onClick={() => { if (window.confirm(translate('Leave this company account?'))) void job('business_leave').then(() => load()); }} className="mt-2 min-h-[44px] text-[13px] font-semibold text-[#B91C1C]">Leave this company account</button></Card>
      )}
      {!b && !editing && (
        <Card className="p-5">
          <ul className="space-y-3 text-sm text-[#334155]">
            {['Read and sign the contract here, on your phone.', 'We check your company and countersign.', 'Your staff enter your code once and book “For work”.', 'Each month you download the list of trips for your accounts.'].map((t, i) => <li key={t} className="flex items-start gap-3"><span translate="no" className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[#C9A227] text-xs font-semibold text-[#7A5F0B]">{i + 1}</span><span>{t}</span></li>)}
          </ul>
          <p className="mt-4 rounded-xl bg-[#FDFBF4] p-3 text-xs text-[#475569]">The account is free. Each trip is paid when it is taken; paying by monthly invoice will come later.</p>
          <ActionButton onClick={() => setEditing(true)} className="mt-4 w-full">Open a company account</ActionButton>
        </Card>
      )}
      {((!b && editing) || (b?.role === 'owner' && (editing || a?.status === 'closed'))) && <Details from={a} onCancel={() => setEditing(false)} onSaved={(x) => { set(x); setEditing(false); window.scrollTo({ top: 0 }); }} />}
      {b?.role === 'owner' && a && c && !editing && <>
        {a.status === 'signed' && <Card className="flex items-start gap-3 p-4"><Clock size={20} className="mt-0.5 shrink-0 text-[#A8861B]" /><p className="text-sm text-[#475569]"><b className="block text-[#0F172A]">Signed. Our team is checking your company.</b>You get a message when the account is open.</p></Card>}
        {a.status === 'declined' && <Card className="p-4"><p className="text-sm font-semibold text-[#0F172A]">We could not open this account</p><p translate="no" className="mt-1 text-sm text-[#475569]">{c.answer}</p><ActionButton look="line" onClick={() => setEditing(true)} className="mt-3 w-full">Correct and sign again</ActionButton></Card>}
        {a.status === 'active' && <><Staff b={b} set={set} /><Statement name={a.name} /></>}
        {a.status !== 'offered' && a.status !== 'closed' && <button onClick={() => setOpen(!open)} aria-expanded={open} className="mbx-line flex min-h-[48px] w-full items-center justify-between rounded-2xl px-4 text-sm font-semibold text-[#0F172A]"><span>Contract</span><span translate="no" className="text-xs font-medium text-[#5B6B82]">{c.reference}</span></button>}
        {reading && <Card className="p-4 sm:p-6"><BusinessContractText c={c} /><ActionButton look="line" onClick={() => window.print()} icon={<Download size={16} />} className="mbx-noprint mt-4 w-full">Print or save as PDF</ActionButton></Card>}
        {a.status === 'offered' && <Sign key={c.id} c={c} account={a} onDone={(x) => { set(x); window.scrollTo({ top: 0 }); }} onEdit={() => setEditing(true)} />}
      </>}
      {!b && !editing && <button onClick={() => onNavigate('support')} className="min-h-[44px] w-full text-[13px] font-semibold text-[#047857] underline underline-offset-2">A question before you sign? Write to us</button>}
    </div>
  );
}
