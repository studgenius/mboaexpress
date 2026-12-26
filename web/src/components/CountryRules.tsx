// The rules of a country: what people see in Help & support, what the team
// checks before opening, and the right to change one's mind in Europe.
import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ExternalLink, Loader2, RotateCcw, Scale, ShieldCheck } from 'lucide-react';
import { Card, SectionHeader } from '@/components/ui';
import { language, translate } from '@/i18n';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { job } from '@/lib/jobs';
import { isAbroad } from '@/lib/abroad';
import { countryName, say, type Content } from '@/lib/place';

type Status = 'in_force' | 'announced' | 'draft' | 'to_confirm' | 'ended';
const STATUS: Record<Status, [string, string]> = {
  in_force: ['In force', 'bg-[#ECFDF5] text-[#047857]'], announced: ['Announced', 'bg-[#EFF6FF] text-[#1D4ED8]'],
  draft: ['Not in force yet', 'bg-[#F1F5F9] text-[#475569]'], to_confirm: ['To confirm', 'bg-[#FFFBEB] text-[#B45309]'], ended: ['No longer applies', 'bg-[#F1F5F9] text-[#475569]'],
};
const AREA: Record<string, string> = { licence: 'Licences', driver: 'Drivers', vehicle: 'Vehicles', fares: 'Prices and pay', tax: 'Taxes', data: 'Personal data', consumer: 'Your rights', safety: 'Safety', work: 'Work' };
const Source = ({ text, url }: { text: string; url: string | null }) => url
  ? <a href={url} target="_blank" rel="noreferrer" className="inline-flex min-h-[32px] items-center gap-1 text-[12px] font-semibold text-[#047857] hover:underline"><span>{text}</span> <ExternalLink size={12} className="shrink-0" /></a>
  : <span className="block text-[12px] text-[#5B6B82]">{text}</span>;

export function CountryRules({ c }: { c: Content }) {
  const list = c.rules ?? [];
  const [all, setAll] = useState(false);
  if (list.length === 0) return null;
  return (
    <Card>
      <SectionHeader title="Rules that protect you" subtitle="What the law asks here, and what the app does" />
      <p className="border-t border-[#F1F5F9] px-5 py-3 text-[13px] font-semibold text-[#475569] sm:px-6" translate="no">{c.country.flag} {countryName(c.country)}</p>
      <ul className="divide-y divide-[#F1F5F9] border-t border-[#F1F5F9]">{(all ? list : list.slice(0, 4)).map((r, i) => (
        <li key={i} className="px-5 py-4 sm:px-6">
          <div className="flex flex-wrap items-center gap-2"><span className="text-[12px] font-bold uppercase tracking-wide text-[#5B6B82]">{AREA[r.area] ?? r.area}</span>
            {r.status === 'announced' && <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${STATUS.announced[1]}`}>Announced</span>}
            {r.app && <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-2 py-0.5 text-[11px] font-bold text-[#047857]"><ShieldCheck size={12} /> Applied by the app</span>}</div>
          <p translate="no" className="mt-1.5 text-sm leading-relaxed text-[#334155]">{say(r.body)}</p>
          <Source text={r.source} url={r.url} />
        </li>
      ))}</ul>
      {list.length > 4 && <button onClick={() => setAll(!all)} className="min-h-[48px] w-full border-t border-[#F1F5F9] text-sm font-semibold text-[#047857]">{all ? 'Show less' : `Show all the rules (${list.length})`}</button>}
    </Card>
  );
}

const WHAT = ['A wallet top-up or a gift of credit', 'A parcel I booked', 'A shop order', 'Something else'] as const;
/** Online withdrawal, asked by European law since 19 June 2026. */
export function Withdrawal({ c, onNavigate }: { c: Content | null; onNavigate?: (v: string) => void }) {
  const { user, profile } = useAuth();
  const [step, setStep] = useState<'closed' | 'form' | 'check' | 'done'>('closed');
  const [f, setF] = useState({ what: WHAT[0] as string, when: '', ref: '', name: profile?.full_name ?? '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState<{ id: string; at: string } | null>(null);
  if (!(isAbroad() || c?.country.code === 'FR') || !user) return null;
  const box = 'mt-1 w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-3 text-base outline-none focus:border-[#047857] sm:text-sm';
  const lines = () => ([['Your purchase', translate(f.what)], ['Date of the purchase', f.when], ['Reference, if you have it', f.ref.trim() || '-'], ['Your name', f.name.trim()]] as const).map(([k, v]) => `${translate(k)}: ${v}`);
  const send = async () => {
    setBusy(true); setErr('');
    const { data, error } = await supabase.from('complaints').insert({ user_id: user.id, user_name: f.name.trim(), category: 'payment', subject: `${translate('Withdrawal from a contract')} · ${translate(f.what)}`,
      description: [translate('I withdraw from this contract.'), ...lines()].join('\n') }).select('id, created_at').single();
    setBusy(false);
    if (error || !data) { setErr('Could not send it. Check the network and try again.'); return; }
    const d = data as { id: string; created_at: string };
    setDone({ id: d.id.slice(0, 8).toUpperCase(), at: d.created_at }); setStep('done');
    supabase.functions.invoke('complaint-triage', { body: { complaint_id: d.id, lang: language() } }).catch(() => null);
  };
  const receipt = () => {
    if (!done) return;
    const when = new Date(done.at).toLocaleString(language() === 'fr' ? 'fr-FR' : 'en-GB', { dateStyle: 'long', timeStyle: 'short' });
    const text = ['MboaExpress', translate('Receipt of your withdrawal'), '', `${translate('Number')}: ${done.id}`, `${translate('Received on')}: ${when}`, ...lines(), ''].join('\r\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff', text], { type: 'text/plain;charset=utf-8' })); a.download = `mboaexpress-${done.id}.txt`; a.click(); window.setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  };
  return (
    <Card className="p-5 sm:p-6">
      <p className="flex items-center gap-2 text-sm font-semibold"><RotateCcw size={17} className="shrink-0 text-[#047857]" /> You bought from Europe and changed your mind?</p>
      <p className="mt-1.5 text-[13px] leading-relaxed text-[#475569]">For many online purchases you have 14 days, free of charge and without a reason. A ride at a set time, fresh food and services already done are usually not covered.</p>
      {step === 'closed' && <button onClick={() => setStep('form')} className="mt-3 min-h-[48px] w-full rounded-xl border border-[#0F172A] bg-white px-4 text-sm font-semibold text-[#0F172A]">Withdraw from the contract here</button>}
      {step === 'form' && (
        <form className="mt-4 space-y-3" onSubmit={(e) => { e.preventDefault(); setStep('check'); }}>
          <label className="block text-[12px] font-semibold text-[#475569]"><span>Your purchase</span><select className={box} value={f.what} onChange={(e) => setF({ ...f, what: e.target.value })}>{WHAT.map((w) => <option key={w}>{w}</option>)}</select></label>
          <label className="block text-[12px] font-semibold text-[#475569]"><span>Date of the purchase</span><input type="date" required max={new Date().toISOString().slice(0, 10)} className={box} value={f.when} onChange={(e) => setF({ ...f, when: e.target.value })} /></label>
          <label className="block text-[12px] font-semibold text-[#475569]"><span>Reference, if you have it</span><input className={box} maxLength={60} value={f.ref} onChange={(e) => setF({ ...f, ref: e.target.value })} /></label>
          <label className="block text-[12px] font-semibold text-[#475569]"><span>Your name</span><input required minLength={2} maxLength={80} className={box} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <button className="min-h-[48px] w-full rounded-xl bg-[#0F172A] text-sm font-semibold text-white">Continue</button>
        </form>
      )}
      {(step === 'check' || step === 'done') && <p className="mt-4 rounded-xl bg-[#F8FAFC] px-4 py-3 text-sm font-semibold">{f.what}</p>}
      {step === 'check' && <div className="mt-3 grid gap-2"><button onClick={send} disabled={busy} className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#0F172A] text-sm font-semibold text-white disabled:opacity-60">{busy && <Loader2 size={15} className="animate-spin" />} Confirm my withdrawal</button><button onClick={() => setStep('form')} className="min-h-[44px] text-sm font-semibold text-[#475569]">Back</button></div>}
      {err && <p role="alert" className="mt-2 text-xs font-semibold text-[#B91C1C]">{err}</p>}
      {step === 'done' && done && <div role="status" className="mt-3 rounded-xl bg-[#ECFDF5] p-4 text-sm text-[#065F46]"><p className="font-semibold">{`Received. Number ${done.id}`}</p><p className="mt-1">Our team answers in Complaints. Keep the receipt.</p>
        <div className="mt-3 flex flex-wrap gap-2"><button onClick={receipt} className="min-h-[44px] rounded-xl bg-[#047857] px-4 text-sm font-semibold text-white">Download the receipt</button>{onNavigate && <button onClick={() => onNavigate('complaints')} className="min-h-[44px] rounded-xl border border-[#A7F3D0] bg-white px-4 text-sm font-semibold">Open Complaints</button>}</div></div>}
    </Card>
  );
}

interface Rule { id: string; slug: string; area: string; who: string; status: Status; how: 'app' | 'team' | 'info'; blocking: boolean; key: string | null; body_en: string; body_fr: string; source: string; url: string | null; checked_on: string | null; confirmed_on: string | null; confirmed_ref: string | null }
const HOW = { app: 'Applied by the app', team: 'For the team to do', info: 'For information' } as const;
const day = (d: string) => new Date(d).toLocaleDateString(language() === 'fr' ? 'fr-FR' : 'en-GB');

/** Admin › Countries › a country › Rules. */
export function CountryRulesAdmin({ code }: { code: string }) {
  const [rows, setRows] = useState<Rule[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(() => job<Rule[]>('admin_market_rules', { p_country: code }).then((r) => setRows(r ?? [])).catch(() => setRows([])), [code]);
  useEffect(() => { void load(); }, [load]);
  if (!rows) return <Loader2 className="mx-auto animate-spin text-[#5B6B82]" />;
  if (!rows.length) return <p className="text-sm text-[#5B6B82]">No rule recorded for this country yet.</p>;
  const wait = rows.filter((r) => r.blocking && !r.confirmed_on && r.status !== 'ended').length;
  return (
    <div>
      <p className={`mb-3 flex items-start gap-2 rounded-xl px-3.5 py-3 text-[13px] font-semibold ${wait ? 'bg-[#FFFBEB] text-[#854D0E]' : 'bg-[#ECFDF5] text-[#047857]'}`}><Scale size={16} className="mt-0.5 shrink-0" /> {wait ? `Written answers missing before opening: ${wait}` : 'Every blocking rule has its written answer.'}</p>
      <p className="mb-3 text-xs text-[#5B6B82]">This is research, not legal advice. A lawyer of the country must confirm it.</p>
      <ul className="space-y-2">{rows.map((r) => <RuleRow key={r.id} r={r} open={open === r.id} onOpen={() => setOpen(open === r.id ? null : r.id)} onSaved={() => { setOpen(null); void load(); }} />)}</ul>
    </div>
  );
}

function RuleRow({ r, open, onOpen, onSaved }: { r: Rule; open: boolean; onOpen: () => void; onSaved: () => void }) {
  const [status, setStatus] = useState(r.status);
  const [ref, setRef] = useState(r.confirmed_ref ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const old = !r.checked_on || Date.now() - new Date(r.checked_on).getTime() > 90 * 86400_000;
  const save = async () => { setBusy(true); setMsg(''); try { await job('admin_set_market_rule', { p_id: r.id, p_status: status, p_reference: ref }); onSaved(); } catch (e) { setMsg((e as Error).message); } setBusy(false); };
  const field = 'mt-1 w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2.5 text-sm outline-none focus:border-[#047857]';
  return (
    <li className="rounded-xl border border-[#E2E8F0]">
      <button onClick={onOpen} aria-expanded={open} className="flex w-full items-start gap-3 px-3.5 py-3 text-left">
        <span className="min-w-0 flex-1"><span className="flex flex-wrap items-center gap-1.5"><span className="text-[12px] font-bold text-[#475569]">{AREA[r.area]}</span><span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${STATUS[r.status][1]}`}>{STATUS[r.status][0]}</span>{r.blocking && !r.confirmed_on && <span className="rounded-full bg-[#FEF2F2] px-2 py-0.5 text-[11px] font-bold text-[#B91C1C]">Blocks the opening</span>}</span>
          <span translate="no" className="mt-1 block text-[13px] leading-relaxed text-[#0F172A]">{say({ en: r.body_en, fr: r.body_fr })}</span></span>
        <ChevronDown size={16} className={`mt-1 shrink-0 text-[#5B6B82] transition ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="space-y-3 border-t border-[#F1F5F9] p-3.5">
          <div><p className="text-[12px] font-semibold text-[#475569]">{HOW[r.how]}</p><Source text={r.source} url={r.url} />
            <p className={`text-[12px] ${old ? 'font-semibold text-[#B45309]' : 'text-[#5B6B82]'}`}>{r.checked_on ? `Checked on ${day(r.checked_on)}` : 'Not read again recently: check the text'}</p>
            {r.confirmed_on && <p className="text-[12px] font-semibold text-[#047857]"><span>{`Answer recorded on ${day(r.confirmed_on)}`}</span> · <span translate="no">{r.confirmed_ref}</span></p>}</div>
          <label className="block text-[12px] font-semibold text-[#475569]"><span>Status</span><select className={field} value={status} onChange={(e) => setStatus(e.target.value as Status)}>{(Object.keys(STATUS) as Status[]).map((s) => <option key={s} value={s}>{STATUS[s][0]}</option>)}</select></label>
          <label className="block text-[12px] font-semibold text-[#475569]"><span>Written answer: who, reference, date</span><input className={field} maxLength={200} value={ref} onChange={(e) => setRef(e.target.value)} /></label>
          {msg && <p role="alert" className="text-xs font-semibold text-[#B91C1C]">{msg}</p>}
          <button onClick={save} disabled={busy} className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#047857] text-sm font-semibold text-white disabled:opacity-60">{busy && <Loader2 size={15} className="animate-spin" />} Save</button>
        </div>
      )}
    </li>
  );
}
