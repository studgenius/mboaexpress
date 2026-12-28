// Team: what the law asks of MboaExpress. Our licences, the papers of drivers,
// the driver tax to pay every month, and which border posts are open.
import { AdminRelay } from '@/components/AdminRelay';
import { currency, toMajor } from '@/lib/money';
import { MoneyInput } from '@/components/MoneyInput';
import { useCallback, useEffect, useState } from 'react';
import { Clock, BadgeCheck, Download, FileCheck2, Landmark, Loader2, MapPin } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { NoShowRules } from '@/components/NoShowRules';
import { MotoZonesAdmin } from '@/components/MotoZones';
import { job } from '@/lib/jobs';
import { formatXaf } from '@/lib/utils';
import { taxPercent } from '@/lib/finance';
import { Card, PageHeader, Spinner } from '@/components/ui';
import { PostStatus, type Post, type PostState } from '@/components/Borders';

interface Licence { number: string; authority: string; issued_on: string; valid_until: string }
interface Month { month: string; rides: number; drivers: number; fares: number; tax: number; collected: number; pay_by: string; paid_on: string | null; reference: string | null; paid: number | null }
interface Crossing extends Post { note: string | null; source: string | null; contact: string | null; vehicle_papers: string[] }
interface Tax { enabled: boolean; rate: number; base: number; cac: number; law: string }
interface Rules { licences: Partial<Record<Kind, Licence>>; papers: { from: string; drivers: number; missing: number }; tax: Tax; months: Month[]; crossings: Crossing[]; demand: Record<string, number> }
interface TaxRow { driver: string; name: string; tax_id: string | null; attestation: string | null; rides: number; fares: number; tax: number }
type Kind = 's10_licence' | 'platform_authorisation';
type Run = (fn: () => Promise<unknown>, ok: string) => Promise<void>;

const KINDS: [Kind, string, string][] = [
  ['s10_licence', 'Special transport licence S10', 'Compulsory for taxis booked through an app (decree 2022/8801/PM).'],
  ['platform_authorisation', 'Authorisation to operate the platform', 'Issued by the central services of the Ministry of Transport.'],
];
const field = 'w-full min-w-0 rounded-xl border border-[#E2E8F0] bg-white px-3 py-2.5 text-sm outline-none focus:border-[#047857]';
const lab = 'mb-1 block text-xs font-semibold text-[#5B6B82]';
const dark = 'flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#0F172A] px-4 text-sm font-semibold text-white disabled:opacity-50';
const light = 'min-h-[40px] rounded-xl border border-[#E2E8F0] px-3 text-xs font-semibold';
const day = (d: string) => new Date(d).toLocaleDateString('fr-FR');
const daysLeft = (d: string) => Math.ceil((new Date(d).getTime() - Date.now()) / 86400_000);
const today = () => new Date().toISOString().slice(0, 10);

function LicenceRow({ kind, title, hint, l, run }: { kind: Kind; title: string; hint: string; l?: Licence; run: Run }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ number: l?.number ?? '', authority: l?.authority ?? '', issued: l?.issued_on ?? '', until: l?.valid_until ?? '' });
  const left = l ? daysLeft(l.valid_until) : null;
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <li className="py-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0"><p className="text-sm font-semibold">{title}</p><p className="text-xs text-[#5B6B82]">{hint}</p>
          {l ? <p className={`mt-1 text-xs font-semibold ${left! < 90 ? 'text-[#B91C1C]' : 'text-[#047857]'}`} translate="no">{l.number} · {l.authority} · → {day(l.valid_until)}</p> : <p className="mt-1 text-xs font-semibold text-[#B91C1C]">Not recorded yet</p>}
          {left !== null && left < 90 && <p className="text-xs font-semibold text-[#B91C1C]">{left < 0 ? 'Expired: renew it now.' : `${left} days left: start the renewal.`}</p>}</div>
        <button onClick={() => setOpen(!open)} className={light}>{l ? 'Change' : 'Record'}</button>
      </div>
      {open && (
        <div className="mt-3 grid gap-3 rounded-2xl bg-[#F8FAFC] p-4 sm:grid-cols-2">
          <label><span className={lab}>Number</span><input value={f.number} onChange={set('number')} className={field} /></label>
          <label><span className={lab}>Issued by</span><input value={f.authority} onChange={set('authority')} className={field} /></label>
          <label><span className={lab}>Issued on</span><input type="date" value={f.issued} max={today()} onChange={set('issued')} className={field} /></label>
          <label><span className={lab}>Valid until</span><input type="date" value={f.until} onChange={set('until')} className={field} /></label>
          <button onClick={() => run(async () => { await job('admin_save_licence', { p_kind: kind, p_number: f.number, p_authority: f.authority, p_issued: f.issued || null, p_until: f.until || null }); setOpen(false); }, 'Licence saved.')} className={`${dark} sm:col-span-2`}>Save</button>
        </div>
      )}
    </li>
  );
}

function MonthRow({ m, run }: { m: Month; run: Run }) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<TaxRow[] | null>(null);
  const [f, setF] = useState({ amount: String(m.paid ?? m.tax), on: m.paid_on ?? today(), ref: m.reference ?? '' });
  const [att, setAtt] = useState<Record<string, string>>({});
  const finished = m.month.slice(0, 7) < today().slice(0, 7);
  const late = finished && !m.paid_on && daysLeft(m.pay_by) < 0;
  const load = async () => { const { data } = await supabase.rpc('admin_tax_rows', { p_month: m.month }); setRows((data as TaxRow[]) ?? []); };
  const toggle = () => { setOpen(!open); if (!open && !rows) void load(); };
  const csv = () => {
    const q = (v: unknown) => { const s = String(v ?? ''); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : /^[=+@-]/.test(s) ? `'${s}` : s; };
    const text = `\uFEFF${['Nom', 'NIU', 'Courses', `Montant des courses ${currency().code}`, `Impot retenu ${currency().code}`, 'Attestation'].join(';')}\n${(rows ?? []).map((r) => [r.name, r.tax_id, r.rides, toMajor(r.fares), toMajor(r.tax), r.attestation].map(q).join(';')).join('\n')}\n`;
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' })); a.download = `mboaexpress-impot-chauffeurs-${m.month.slice(0, 7)}.csv`; a.click();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  };
  return (
    <li>
      <button onClick={toggle} aria-expanded={open} className="flex w-full items-center justify-between gap-3 py-3.5 text-left text-sm">
        <span><span className="block font-semibold" translate="no">{new Date(`${m.month.slice(0, 7)}-01T12:00:00`).toLocaleDateString(document.documentElement.lang === 'fr' ? 'fr-FR' : 'en-GB', { month: 'long', year: 'numeric' })}</span>
          <span className="block text-xs text-[#5B6B82]">{`Drivers: ${m.drivers} · rides: ${m.rides} · ${formatXaf(m.fares)}`}</span>
          <span className={`block text-xs font-semibold ${m.paid_on ? 'text-[#047857]' : late ? 'text-[#B91C1C]' : 'text-[#B45309]'}`}>{m.paid_on ? `Paid on ${day(m.paid_on)}` : late ? `Late: it was due on ${day(m.pay_by)}` : `To pay by ${day(m.pay_by)}`}</span></span>
        <span className="shrink-0 text-right font-semibold tabular-nums">{formatXaf(m.tax)}{m.collected < m.tax && <span className="block text-xs font-normal text-[#5B6B82]">{`${formatXaf(m.tax - m.collected)} still with drivers`}</span>}</span>
      </button>
      {open && (
        <div className="mb-4 space-y-4 rounded-2xl bg-[#F8FAFC] p-4">
          {!rows ? <Loader2 size={18} className="animate-spin text-[#5B6B82]" /> : (
            <>
              <ul className="divide-y divide-[#E2E8F0]">{rows.map((r) => (
                <li key={r.driver} className="py-2.5 text-sm">
                  <div className="flex items-start justify-between gap-3"><span className="min-w-0"><span className="block font-semibold" translate="no">{r.name}</span><span className={`block text-xs ${r.tax_id ? 'text-[#5B6B82]' : 'font-semibold text-[#B91C1C]'}`}>{r.tax_id ? <span translate="no">NIU {r.tax_id}</span> : 'No taxpayer number (NIU)'}</span></span><span className="shrink-0 font-semibold tabular-nums">{formatXaf(r.tax)}</span></div>
                  {m.paid_on && <div className="mt-2 flex gap-2"><input value={att[r.driver] ?? r.attestation ?? ''} onChange={(e) => setAtt({ ...att, [r.driver]: e.target.value.slice(0, 80) })} placeholder="Attestation number" aria-label="Attestation number" className={field} /><button onClick={() => run(async () => { await job('admin_save_attestation', { p_driver: r.driver, p_month: m.month, p_number: att[r.driver] ?? '' }); await load(); }, 'Attestation saved.')} disabled={!att[r.driver]} className={`${light} bg-white disabled:opacity-50`}>Save</button></div>}
                </li>
              ))}</ul>
              <button onClick={csv} className={`${light} flex items-center gap-2 bg-white`}><Download size={14} /> List for the tax office (CSV)</button>
            </>
          )}
          {finished && (
            <div className="grid gap-3 sm:grid-cols-3">
              <label><span className={lab}>Amount paid (FCFA)</span><MoneyInput value={f.amount} onValue={(v) => setF({ ...f, amount: v })} className={field} /></label>
              <label><span className={lab}>Paid on</span><input type="date" max={today()} value={f.on} onChange={(e) => setF({ ...f, on: e.target.value })} className={field} /></label>
              <label><span className={lab}>Tax receipt number</span><input value={f.ref} onChange={(e) => setF({ ...f, ref: e.target.value })} className={field} /></label>
              <button onClick={() => run(() => job('admin_record_tax_payment', { p_month: m.month, p_amount: Number(f.amount), p_paid_on: f.on || null, p_reference: f.ref }), 'Payment recorded.')} className={`${dark} sm:col-span-3`}>Record the payment</button>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

function CrossingRow({ c, asked, run }: { c: Crossing; asked: number; run: Run }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ status: c.state as PostState, source: '', note: c.note ?? '', contact: c.contact ?? '', partner: c.partner ?? '' });
  const set = (k: 'source' | 'note' | 'contact' | 'partner') => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <li className="py-3.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0"><p className="text-sm font-semibold"><span translate="no">{c.place.split(',').pop()} → {c.far_town}</span> <span className="font-normal text-[#5B6B82]">(<span>{c.far_name}</span>)</span></p>
          <PostStatus state={c.state} on={c.checked_on} />
          {(c.source || c.note) && <p className="text-xs text-[#5B6B82]" translate="no">{[c.note, c.source].filter(Boolean).join(' · ')}</p>}
          {asked > 0 && <p className="text-xs text-[#5B6B82]">{`Country asked for ${asked} times in 30 days`}</p>}</div>
        <button onClick={() => setOpen(!open)} className={light}>Check</button>
      </div>
      {open && (
        <div className="mt-3 grid gap-3 rounded-2xl bg-[#F8FAFC] p-4 sm:grid-cols-2">
          <label><span className={lab}>Today it is</span><select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as PostState })} className={field}><option value="open">Confirmed open</option><option value="closed">Not offered</option><option value="unknown">Not known</option></select></label>
          <label><span className={lab}>Who confirmed it</span><input value={f.source} onChange={set('source')} placeholder="Border police, by phone" className={field} /></label>
          <label><span className={lab}>Note for the team</span><input value={f.note} onChange={set('note')} className={field} /></label>
          <label><span className={lab}>Contact at the post</span><input value={f.contact} onChange={set('contact')} className={field} /></label>
          <label className="sm:col-span-2"><span className={lab}>Licensed partner on the other side (empty: none)</span><input value={f.partner} onChange={set('partner')} className={field} /></label>
          <p className="text-xs text-[#5B6B82] sm:col-span-2"><span>Papers of the vehicle there:</span> {c.vehicle_papers.map((x, i) => <span key={x}>{i > 0 && ', '}<span>{x}</span></span>)}</p>
          <button onClick={() => run(async () => { await job('admin_check_crossing', { p_id: c.id, p_status: f.status, p_source: f.source, p_note: f.note, p_contact: f.contact, p_partner: f.partner }); setOpen(false); }, 'Border post updated.')} className={`${dark} sm:col-span-2`}>Save the check</button>
        </div>
      )}
    </li>
  );
}

export function AdminRules() {
  const [r, setR] = useState<Rules | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [from, setFrom] = useState('');
  const [tax, setTax] = useState<Tax | null>(null);
  const load = useCallback(async () => { const { data } = await supabase.rpc('admin_rules'); if (data) { setR(data as Rules); setFrom((data as Rules).papers.from); } }, []);
  useEffect(() => { void load(); }, [load]);
  if (!r) return <Spinner />;
  const run: Run = async (fn, ok) => { setMsg(null); try { await fn(); setMsg({ ok: true, text: ok }); await load(); } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); } };
  const title = (Icon: typeof Landmark, text: string, sub: string) => <><p className="flex items-center gap-2 font-semibold"><Icon size={18} className="shrink-0 text-[#047857]" /> <span>{text}</span></p><p className="mt-1 text-xs text-[#5B6B82]">{sub}</p></>;
  return (
    <>
      <PageHeader title="Rules & licences" subtitle="What the law asks of MboaExpress and its drivers." />
      {msg && <p role="status" className={`mb-4 rounded-xl px-4 py-3 text-sm font-semibold ${msg.ok ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#FEF2F2] text-[#B91C1C]'}`}>{msg.text}</p>}
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 xl:grid-cols-2">
        <Card className="p-5">
          {title(BadgeCheck, 'Licences of MboaExpress', 'Needed before the first paid ride.')}
          <ul className="mt-2 divide-y divide-[#F1F5F9]">{KINDS.map(([k, t, h]) => <LicenceRow key={k} kind={k} title={t} hint={h} l={r.licences[k]} run={run} />)}</ul>
        </Card>
        <Card className="p-5">
          {title(FileCheck2, 'Papers of the drivers', 'In Cameroon: transport licence, blue card, technical inspection and capacity certificate. For the other countries, see Countries & rollout › Driver papers.')}
          <p className={`mt-3 text-sm font-semibold ${r.papers.missing ? 'text-[#B45309]' : 'text-[#047857]'}`}>{`${r.papers.missing} of ${r.papers.drivers} approved drivers still owe a paper`}</p>
          <label className="mt-3 block"><span className={lab}>Drivers without these papers cannot go online from</span><span className="flex gap-2"><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={field} /><button disabled={from === r.papers.from} onClick={() => run(() => job('admin_set_papers_date', { p_from: from || null }), 'Date saved.')} className={dark}>Save</button></span></label>
          <p className="mt-3 text-xs text-[#5B6B82]">Papers sent by drivers wait for you in Driver verification.</p>
        </Card>
        <Card className="p-5">
          <div className="flex items-start justify-between gap-3"><div>{title(Landmark, 'Driver tax', r.tax.enabled ? `${taxPercent(r.tax)}% of each passenger ride, to pay by the 15th of the next month.` : 'Switched off.')}</div><button onClick={() => setTax(tax ? null : r.tax)} className={light}>Change</button></div>
          {tax && (
            <div className="mt-3 grid grid-cols-3 gap-3 rounded-2xl bg-[#F8FAFC] p-4">
              <label><span className={lab}>Taxable part (%)</span><input type="number" value={tax.base} onChange={(e) => setTax({ ...tax, base: Number(e.target.value) })} className={field} /></label>
              <label><span className={lab}>Rate (%)</span><input type="number" value={tax.rate} onChange={(e) => setTax({ ...tax, rate: Number(e.target.value) })} className={field} /></label>
              <label><span className={lab}>Council (%)</span><input type="number" value={tax.cac} onChange={(e) => setTax({ ...tax, cac: Number(e.target.value) })} className={field} /></label>
              <label className="col-span-3"><span className={lab}>Article of the law</span><input value={tax.law} onChange={(e) => setTax({ ...tax, law: e.target.value })} className={field} /></label>
              <label className="col-span-3 flex min-h-[44px] items-center gap-3 text-sm font-semibold"><input type="checkbox" checked={tax.enabled} onChange={(e) => setTax({ ...tax, enabled: e.target.checked })} className="h-5 w-5 accent-[#047857]" /> <span>Keep the tax from driver earnings</span></label>
              <button onClick={() => run(async () => { await job('admin_set_driver_tax', { p_enabled: tax.enabled, p_rate: tax.rate, p_base: tax.base, p_cac: tax.cac, p_law: tax.law }); setTax(null); }, 'Tax settings saved.')} className={`${dark} col-span-3`}>Save</button>
            </div>
          )}
          {r.months.length === 0 ? <p className="mt-4 text-sm text-[#5B6B82]">The first ride completed from now on starts the first month.</p> : <ul className="mt-2 divide-y divide-[#F1F5F9]">{r.months.map((m) => <MonthRow key={`${m.month}-${m.paid_on}`} m={m} run={run} />)}</ul>}
        </Card>
        <div className="xl:col-span-2"><MotoZonesAdmin run={run} /></div>
        <Card className="p-5 xl:col-span-2">
          {title(Clock, 'Waiting at the pickup and missed rides', 'The driver and the passenger see the same countdown. The driver must call or write before leaving.')}
          <NoShowRules run={run} />
        </Card>
        <AdminRelay />
        <Card className="p-5 xl:col-span-2">
          {title(MapPin, 'Border posts', 'Passengers can book the ride to a post only if it was confirmed open in the last 30 days.')}
          <ul className="mt-2 grid gap-x-8 xl:grid-cols-2">{r.crossings.map((c) => <CrossingRow key={`${c.id}-${c.checked_on}-${c.state}`} c={c} asked={r.demand[c.far_country] ?? 0} run={run} />)}</ul>
        </Card>
      </div>
    </>
  );
}
