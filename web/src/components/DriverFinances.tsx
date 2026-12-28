// Driver › Finances: income by period for tax, every trip receipt with its
// breakdown, statements with a verification code for the tax office (DGI),
// and CSV for an accountant.
import { CashDues } from '@/components/CashDues';
import { PayGuarantee } from '@/components/PayGuarantee';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { BadgeCheck, Calculator, Copy, Download, FileSpreadsheet, FileText, Landmark, Loader2, Mail, MessageCircle, Receipt, Save, ShieldCheck, TrendingUp, Wallet } from 'lucide-react';
import { CancelMoney } from '@/components/CancelFee';
import { supabase } from '@/lib/supabase';
import { SIZES, type VehicleSize } from '@/lib/vehicle-size';
import { useAuth } from '@/lib/auth';
import { formatXaf } from '@/lib/utils';
import { PageHeader, Card, EmptyState, Spinner, StatCard, Price } from '@/components/ui';
import { BarChart } from '@/components/Charts';
import { Drawer } from '@/components/Drawer';
import { breakdownLines, printStatement, printTripReceipt, receiptsCsv, taxPercent, totalIncome, untaxedIncome, type Finances, type TripReceipt } from '@/lib/finance';
import { copyText } from '@/lib/clipboard';

type Period = 'this_month' | 'last_month' | 'this_quarter' | 'this_year' | 'last_year';
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function range(p: Period): [string, string, string] {
  const now = new Date(); const y = now.getFullYear(); const m = now.getMonth();
  switch (p) {
    case 'this_month': return [iso(new Date(y, m, 1)), iso(now), now.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })];
    case 'last_month': return [iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0)), new Date(y, m - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })];
    case 'this_quarter': { const q = Math.floor(m / 3); return [iso(new Date(y, q * 3, 1)), iso(now), `Q${q + 1} ${y}`]; }
    case 'this_year': return [iso(new Date(y, 0, 1)), iso(now), `${y} so far`];
    case 'last_year': return [iso(new Date(y - 1, 0, 1)), iso(new Date(y - 1, 11, 31)), String(y - 1)];
  }
}
type Row = TripReceipt & { pickup?: string; destination?: string; tip?: number };

export function DriverFinances() {
  const { profile } = useAuth();
  const [period, setPeriod] = useState<Period>('this_month');
  const [f, setF] = useState<Finances | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState('');
  const [taxId, setTaxId] = useState('');
  const [taxMsg, setTaxMsg] = useState('');
  const [open, setOpen] = useState<Row | null>(null);
  const [stmt, setStmt] = useState<{ code: string; link: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [from, to, label] = useMemo(() => range(period), [period]);

  const load = useCallback(async () => {
    setF(null); setStmt(null);
    const [{ data, error: e }, { data: rc }] = await Promise.all([
      supabase.rpc('driver_finances', { p_from: from, p_to: to }),
      supabase.from('trip_receipts').select('*').gte('issued_at', from).lt('issued_at', `${to}T23:59:59.999`).order('issued_at', { ascending: false }).limit(1000),
    ]);
    if (e) { setError('Could not load your finances. Run “MboaExpress: Update”.'); return; }
    const fin = data as Finances;
    setF(fin);
    setTaxId((t) => t || fin.driver.tax_id || '');
    const list = (rc as Row[]) ?? [];
    const ids = list.map((r) => r.ride_id);
    if (ids.length) {
      const [{ data: rides }, { data: tips }] = await Promise.all([
        supabase.from('ride_requests').select('id, pickup, destination').in('id', ids),
        supabase.from('ride_tips').select('ride_id, amount, status').in('ride_id', ids),
      ]);
      const rm = Object.fromEntries(((rides ?? []) as { id: string; pickup: string; destination: string }[]).map((r) => [r.id, r]));
      const tm = Object.fromEntries(((tips ?? []) as { ride_id: string; amount: number; status: string }[]).filter((t) => t.status !== 'pledged').map((t) => [t.ride_id, t.amount]));
      setRows(list.map((r) => ({ ...r, pickup: rm[r.ride_id]?.pickup, destination: rm[r.ride_id]?.destination, tip: tm[r.ride_id] ?? 0 })));
    } else setRows([]);
  }, [from, to]);
  useEffect(() => { load(); }, [load]);

  const saveTaxId = async () => {
    setTaxMsg('');
    const v = taxId.trim().toUpperCase();
    if (v && !/^[A-Z0-9-]{6,30}$/.test(v)) { setTaxMsg('Use letters and digits only (6 to 30).'); return; }
    const { error: e } = await supabase.from('profiles').update({ tax_id: v || null }).eq('id', profile!.id);
    setTaxMsg(e ? 'Could not save.' : 'Saved. It appears on your receipts and statements.');
    if (!e) load();
  };

  const createStatement = async () => {
    setBusy(true);
    const { data, error: e } = await supabase.rpc('create_tax_statement', { p_from: from, p_to: to });
    setBusy(false);
    if (e || !data) { setError('Could not create the statement.'); return; }
    const d = data as { verify_code: string; token: string };
    setStmt({ code: d.verify_code, link: `${window.location.origin}/?statement=${d.token}` });
  };

  const csv = () => {
    const blob = new Blob([receiptsCsv(rows)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `mboaexpress-receipts-${from}-to-${to}.csv`; a.click();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  };

  if (error) return <><PageHeader title="Finances" subtitle="Income, receipts and statements for tax." /><Card className="p-6 text-sm text-[#B91C1C]">{error}</Card></>;

  return (
    <>
      <PageHeader title="Finances & tax" subtitle="Your income, the tax already paid for you, and a statement the tax office can verify."
        action={<select value={period} onChange={(e) => setPeriod(e.target.value as Period)} className="rounded-xl border border-[#E2E8F0] bg-white px-3 py-2.5 text-sm font-semibold">
          <option value="this_month">This month</option><option value="last_month">Last month</option><option value="this_quarter">This quarter</option><option value="this_year">This year</option><option value="last_year">Last year</option>
        </select>} />
      {!f ? <Spinner /> : (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="Fares collected" tone="sky" icon={<Receipt size={17} />} value={formatXaf(f.gross_fares)} sub={`${f.trips} trip${f.trips === 1 ? '' : 's'} · ${label}`} />
            <StatCard label="Commission" tone="rose" icon={<Calculator size={17} />} value={formatXaf(f.commission)} sub={f.gross_fares ? `${Math.round((f.commission / f.gross_fares) * 1000) / 10}% of fares` : 'MboaExpress share'} />
            <StatCard label="Net earnings" tone="emerald" icon={<TrendingUp size={17} />} value={formatXaf(f.net_earnings + (f.errand_earnings ?? 0))} sub={`trips ${formatXaf(f.net_earnings)} · other jobs ${formatXaf(f.errand_earnings ?? 0)} (${f.errands ?? 0})`} />
            <StatCard label="Total income" tone="violet" icon={<Wallet size={17} />} value={formatXaf(totalIncome(f))} sub={`earnings + ${formatXaf(f.tips + (f.errand_tips ?? 0))} tips`} />
          </div>

          <TaxCard f={f} />
          <RatesCard />
          <CashDues compact={false} />
          <CancelMoney from={from} to={to} />
          <PayGuarantee />

          <div className="grid grid-cols-[minmax(0,1fr)] gap-5 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            <Card className="p-5">
              <div className="flex items-baseline justify-between"><p className="text-sm font-semibold">Net earnings by month</p><p className="text-[12px] text-[#5B6B82]">{label}</p></div>
              {f.monthly.length === 0 ? <p className="mt-4 text-sm text-[#5B6B82]">No trips or errands in this period.</p> : (
                <>
                  <div className="mt-3"><BarChart data={f.monthly.map((m) => ({ label: new Date(`${m.month}-01T12:00:00`).toLocaleDateString('en-GB', { month: 'short' }), hint: `${new Date(`${m.month}-01T12:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })} · ${m.trips} trips${m.errands ? `, ${m.errands} errands` : ''}`, value: m.net + (m.errand_net ?? 0) }))} label="Net earnings by month" height={150} highlightMax /></div>
                  <div className="-mx-5 overflow-x-auto px-5"><table className="mt-3 w-full min-w-[560px] whitespace-nowrap text-xs">
                    <thead><tr className="text-left text-[11px] uppercase tracking-wider text-[#5B6B82]"><th className="py-1.5">Month</th><th className="text-right">Trips</th><th className="text-right">Fares</th><th className="text-right">Commission</th><th className="text-right">Tax</th><th className="text-right">Net (trips + errands)</th></tr></thead>
                    <tbody className="divide-y divide-[#F1EEE5]">{f.monthly.map((m) => <tr key={m.month}><td className="py-2 font-semibold">{new Date(`${m.month}-01T12:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</td><td className="text-right">{m.trips}</td><td className="text-right">{formatXaf(m.gross)}</td><td className="text-right text-[#B91C1C]">−{formatXaf(m.commission)}</td><td className="text-right text-[#B91C1C]">−{formatXaf(m.tax ?? 0)}</td><td className="text-right font-semibold text-[#047857]">{formatXaf(m.net + (m.errand_net ?? 0))}{m.errands ? <span className="block text-[11px] font-normal text-[#5B6B82]">incl. {m.errands} errand{m.errands > 1 ? 's' : ''}</span> : null}</td></tr>)}</tbody>
                  </table></div>
                </>
              )}
              <div className="mt-4 grid grid-cols-2 gap-2 text-[12px] text-[#475569] sm:grid-cols-4">
                <p className="rounded-xl bg-[#F8FAFC] p-2.5">Cash fares<br /><b className="text-sm text-[#0F172A]">{formatXaf(f.cash_fares)}</b></p>
                <p className="rounded-xl bg-[#F8FAFC] p-2.5">Digital fares<br /><b className="text-sm text-[#0F172A]">{formatXaf(f.digital_fares)}</b></p>
                <p className="rounded-xl bg-[#F8FAFC] p-2.5">Passes bought<br /><b className="text-sm text-[#0F172A]">{formatXaf(f.passes)}</b></p>
                <p className="rounded-xl bg-[#F8FAFC] p-2.5">Paid out<br /><b className="text-sm text-[#0F172A]">{formatXaf(f.paid_out)}</b></p>
              </div>
            </Card>

            <div className="space-y-5">
              <Card className="overflow-hidden">
                <div className="bg-gradient-to-r from-[#F1F5F9] to-[#F0FDFA] px-5 py-4"><p className="flex items-center gap-2 text-sm font-semibold"><Landmark size={16} className="text-[#0F172A]" /> For the tax office (DGI)</p><p className="mt-0.5 text-[12px] text-[#475569]">A statement of {label}, with a code the tax office can check online.</p></div>
                <div className="space-y-3 p-5">
                  <label className="block"><span className="mb-1 block text-[12px] font-semibold text-[#475569]">Your taxpayer number (NIU)</span>
                    <div className="flex gap-2"><input value={taxId} onChange={(e) => setTaxId(e.target.value)} placeholder="e.g. M0123456789012X" className="min-w-0 flex-1 rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm uppercase outline-none focus:border-[#047857]" /><button onClick={saveTaxId} className="flex items-center gap-1 rounded-xl bg-[#F1F5F9] px-3 text-xs font-semibold"><Save size={13} /> Save</button></div>
                    {!f.driver.tax_id && <span className="mt-1.5 block text-xs font-semibold text-[#B45309]">Add it now: without it, the tax paid for you cannot be put in your name.</span>}
                    {taxMsg && <span className="mt-1 block text-[12px] text-[#047857]">{taxMsg}</span>}
                  </label>
                  <button onClick={createStatement} disabled={busy || (f.trips === 0 && !f.errands)} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#0F172A] py-2.5 text-sm font-semibold text-white disabled:opacity-50">{busy ? <Loader2 size={15} className="animate-spin" /> : <BadgeCheck size={15} />} Create a verifiable statement</button>
                  {stmt && (
                    <div className="rounded-2xl bg-[#ECFDF5] p-3 ring-1 ring-[#A7F3D0]">
                      <p className="text-[12px] text-[#047857]">Verification code</p>
                      <p className="font-mono text-lg font-bold tracking-wider text-[#065F46]">{stmt.code}</p>
                      <div className="mt-2 grid grid-cols-2 gap-2">
                        <button onClick={() => printStatement(f, stmt)} className="flex items-center justify-center gap-1.5 rounded-lg bg-white py-2 text-xs font-semibold ring-1 ring-[#A7F3D0]"><FileText size={13} /> PDF</button>
                        <button onClick={() => void copyText(stmt.link)} className="flex items-center justify-center gap-1.5 rounded-lg bg-white py-2 text-xs font-semibold ring-1 ring-[#A7F3D0]"><Copy size={13} /> Copy link</button>
                        <a href={`mailto:?subject=${encodeURIComponent(`Income statement ${label} - ${f.driver.name ?? ''}`)}&body=${encodeURIComponent(`Income statement (${label}) from MboaExpress.\nVerification code: ${stmt.code}\nCheck it here: ${stmt.link}`)}`} className="flex items-center justify-center gap-1.5 rounded-lg bg-white py-2 text-xs font-semibold ring-1 ring-[#A7F3D0]"><Mail size={13} /> Email</a>
                        <a href={`https://wa.me/?text=${encodeURIComponent(`MboaExpress income statement ${label}. Code ${stmt.code}: ${stmt.link}`)}`} target="_blank" rel="noreferrer" className="flex items-center justify-center gap-1.5 rounded-lg bg-white py-2 text-xs font-semibold ring-1 ring-[#A7F3D0]"><MessageCircle size={13} /> WhatsApp</a>
                      </div>
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-2">
                    <button onClick={() => printStatement(f)} disabled={f.trips === 0 && !f.errands} className="flex items-center justify-center gap-1.5 rounded-xl border border-[#E2E8F0] py-2 text-xs font-semibold disabled:opacity-50"><Download size={13} /> Statement PDF</button>
                    <button onClick={csv} disabled={rows.length === 0} className="flex items-center justify-center gap-1.5 rounded-xl border border-[#E2E8F0] py-2 text-xs font-semibold disabled:opacity-50"><FileSpreadsheet size={13} /> Receipts CSV</button>
                  </div>
                  <p className="text-[12px] leading-relaxed text-[#5B6B82]">This statement does not replace the official withholding attestation, which comes from the tax office's own system. Its number appears above once we have it.</p>
                </div>
              </Card>
            </div>
          </div>

          <Card className="p-0">
            <div className="flex items-center justify-between border-b border-[#F1EEE5] px-5 py-3"><p className="text-sm font-semibold">Receipts <span className="font-normal text-[#5B6B82]">({rows.length})</span></p><p className="flex items-center gap-1 text-[12px] text-[#5B6B82]"><ShieldCheck size={12} /> One numbered receipt per completed trip</p></div>
            {rows.length === 0 ? <div className="p-6"><EmptyState icon={<Receipt size={22} />} title="No receipts in this period" subtitle="A receipt is created automatically when a trip is completed." /></div> : (
              <ul className="max-h-[480px] divide-y divide-[#F1EEE5] overflow-y-auto">
                {rows.map((r) => (
                  <li key={r.ride_id}><button onClick={() => setOpen(r)} className="flex w-full items-center gap-3 px-5 py-3 text-left hover:bg-[#F8FAFC]">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#F1F5F9] text-[#334155]"><Receipt size={16} /></span>
                    <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{r.receipt_no} · {(r.pickup ?? '').split(',')[0]} → {(r.destination ?? '').split(',')[0]}</span><span className="text-[12px] text-[#5B6B82]">{new Date(r.issued_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} · {r.payment_method} · {`fare ${formatXaf(r.fare)}`} · {`commission ${r.commission_pct}%`}{r.tax_withheld ? <> · {`tax ${formatXaf(r.tax_withheld)}`}</> : null}</span></span>
                    <span className="shrink-0 text-right"><span className="block text-sm font-semibold text-[#047857]">{formatXaf(r.driver_earning + (r.tip ?? 0))}</span><span className="text-[11px] text-[#5B6B82]">income</span></span>
                  </button></li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
      {open && (
        <Drawer open onClose={() => setOpen(null)} title={`Receipt ${open.receipt_no}`} subtitle={`${(open.pickup ?? '').split(',')[0]} → ${(open.destination ?? '').split(',')[0]} · ${new Date(open.issued_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`}
          footer={<button onClick={() => printTripReceipt(open, { pickup: open.pickup ?? '', destination: open.destination ?? '', driver: profile?.full_name ?? '', plate: profile?.vehicle_plate, taxId: f?.driver.tax_id, tip: open.tip })} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#0F172A] py-3 text-sm font-semibold text-white"><Download size={15} /> Download receipt (PDF)</button>}>
          <ul className="space-y-2 text-sm">
            {breakdownLines(open, open.tip ?? 0).map((l, i) => (
              <li key={i} className={`flex items-baseline justify-between gap-3 ${l.kind === 'total' ? 'border-t border-[#E2E8F0] pt-2 font-semibold' : l.kind === 'grand' ? 'border-t-2 border-[#0F172A] pt-2 font-display text-lg font-bold' : ''}`}>
                <span>{l.label}{l.detail && <span className="block text-[12px] font-normal text-[#5B6B82]">{l.detail}</span>}</span>
                <span className={`shrink-0 tabular-nums ${l.amount < 0 ? 'text-[#B91C1C]' : ''}`}>{l.amount < 0 ? '− ' : ''}{formatXaf(Math.abs(l.amount))}</span>
              </li>
            ))}
          </ul>
          {open.estimated && <p className="mt-3 text-[12px] text-[#5B6B82]">Distance and time worked out from the map for this trip.</p>}
          <p className="mt-4 rounded-xl bg-[#F8FAFC] p-3 text-[12px] text-[#475569]">Prices: base {formatXaf(open.base_fare)}, {formatXaf(open.per_km_rate)}/km{open.per_minute_rate ? `, ${formatXaf(open.per_minute_rate)}/min` : ''}, minimum {formatXaf(open.min_fare)}. {open.tax_withheld ? null : 'No tax was withheld on this ride.'}</p>
        </Drawer>
      )}
    </>
  );
}

const monthName = (m: string) => new Date(`${m}-01T12:00:00`).toLocaleDateString(document.documentElement.lang === 'fr' ? 'fr-FR' : 'en-GB', { month: 'long', year: 'numeric' });

interface Rate { service: string; base: number; km: number; min: number; least: number; normal: number; yours: number; example: number; tax_pct: number }
const RATE_NAME: Record<string, string> = { moto: 'Moto', standard: 'Taxi', delivery: 'Small delivery' };

/** Prices, commission and tax of today, with what is left on a 5 km trip. */
function RatesCard() {
  const [rates, setRates] = useState<Rate[]>([]);
  const [sizes, setSizes] = useState<{ size: VehicleSize; seats: number; bags: number; pct: number }[]>([]);
  useEffect(() => { void supabase.rpc('vehicle_sizes').then(({ data }) => setSizes((data as typeof sizes) ?? [])); }, []);
  useEffect(() => { void supabase.rpc('driver_rates').then(({ data }) => setRates((data as Rate[]) ?? [])); }, []);
  if (!rates.length) return null;
  return (
    <Card className="p-5">
      <p className="font-semibold">Prices and commission today</p>
      <p className="mt-0.5 text-xs text-[#5B6B82]">Example: a trip of 5 km in 14 minutes. Past receipts keep the prices of the day of booking.</p>
      <div className="mt-4 grid gap-3 md:grid-cols-3">
        {rates.map((r) => {
          const fee = Math.round((r.example * r.yours) / 100), tax = Math.round((r.example * r.tax_pct) / 100);
          const row = (label: string, v: string, strong = false) => <div className={`flex justify-between gap-3 py-1 ${strong ? 'border-t border-[#E2E8F0] pt-2 font-semibold text-[#0F172A]' : ''}`}><span>{label}</span><span className="tabular-nums">{v}</span></div>;
          return (
            <div key={r.service} className="rounded-xl bg-[#F8FAFC] p-3.5 text-xs text-[#475569]">
              <p className="text-sm font-semibold text-[#0F172A]">{RATE_NAME[r.service] ?? r.service}</p>
              <p className="mb-2 mt-0.5">{`${formatXaf(r.base)} + ${formatXaf(r.km)}/km + ${formatXaf(r.min)}/min, minimum ${formatXaf(r.least)}`}</p>
              {row('Fare', formatXaf(r.example))}
              {row(`Commission ${r.yours}%`, `−${formatXaf(fee)}`)}
              {r.tax_pct > 0 ? row(`Tax ${r.tax_pct}%`, `−${formatXaf(tax)}`) : row('Tax: you declare it', formatXaf(0))}
              {row('You keep', formatXaf(r.example - fee - tax), true)}
            </div>
          );
        })}
      </div>
      {sizes.some((x) => x.pct > 0) && <div className="mt-4 rounded-xl border border-[#E9DDB4] bg-[#FDFBF4] p-3.5">
        <p className="text-sm font-semibold text-[#0F172A]">Bigger vehicles earn more</p>
        <ul className="mt-1.5 divide-y divide-[#F1EEE5] text-[13px] text-[#475569]">{sizes.filter((x) => x.pct > 0).map((x) => <li key={x.size} className="flex min-h-[36px] items-center justify-between gap-3"><span><b className="font-semibold text-[#0F172A]">{SIZES[x.size].name}</b> · <span>{`up to ${x.seats} people, ${x.bags} suitcases`}</span></span><b translate="no" className="shrink-0 font-semibold text-[#047857]">+{x.pct} %</b></li>)}</ul>
        <p className="mt-1.5 text-xs text-[#5B6B82]">Added to the fare when the group needs this size. Commission and tax keep the same percentage, on the whole fare.</p>
      </div>}
    </Card>
  );
}

/** How the driver tax is worked out, where it stands, and what is left to declare. */
function TaxCard({ f }: { f: Finances }) {
  const t = f.tax_rule;
  if (!t) return null;
  const fares = f.taxed_fares ?? 0;
  const line = (label: React.ReactNode, value: string, strong = false) => <div className={`flex items-baseline justify-between gap-4 py-2.5 text-sm ${strong ? 'font-semibold' : 'text-[#475569]'}`}><span>{label}</span><span className="shrink-0 tabular-nums text-[#0F172A]">{value}</span></div>;
  return (
    <Card className="overflow-hidden">
      <div className="flex items-start gap-3 border-b border-[#F1EEE5] p-5">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#F1F5F9] text-[#0F172A]"><Landmark size={19} /></span>
        <div className="min-w-0 flex-1"><p className="font-semibold">Driver tax on your rides</p>
          <p className="mt-0.5 text-xs text-[#5B6B82]">{t.enabled ? `The law taxes ${t.base}% of each fare at ${t.rate}%${t.cac ? `, plus ${t.cac}% for the council` : ''}: ${taxPercent(t)}% of the fare. We keep it from your earnings and pay it to the tax office.` : 'No tax is kept from your earnings at the moment.'}</p></div>
        <div className="shrink-0 text-right"><p className="font-display text-xl font-bold tabular-nums"><Price text={formatXaf(f.tax_withheld)} light /></p><p className="text-[12px] text-[#5B6B82]">Tax withheld</p></div>
      </div>
      <div className="grid gap-x-8 px-5 py-3 md:grid-cols-2">
        <div className="divide-y divide-[#F1EEE5]">
          {line('Fares subject to the tax', formatXaf(fares))}
          {line(<>Taxable part <span className="text-[#5B6B82]">{`(${t.base}%)`}</span></>, formatXaf(Math.round((fares * t.base) / 100)))}
          {line(<>Tax <span className="text-[#5B6B82]">{`(${t.rate}%${t.cac ? ` + ${t.cac}%` : ''})`}</span></>, formatXaf(f.tax_withheld), true)}
          {Math.round((fares * taxPercent(t)) / 100) !== f.tax_withheld && fares > 0 && <p className="py-2.5 text-xs text-[#5B6B82]">Rounded to the franc on each ride.</p>}
          <p className="py-2.5 text-xs text-[#5B6B82]">For these rides the tax is final. <span translate="no">{t.law}</span></p>
        </div>
        <div className="divide-y divide-[#F1EEE5] border-t border-[#F1EEE5] md:border-t-0">
          {line('Income without tax withheld', formatXaf(untaxedIncome(f)), true)}
          <p className="py-2.5 text-xs text-[#5B6B82]">Errands, parcels, tips and rides made before the tax was withheld. You declare this income yourself: ask the tax office how.</p>
        </div>
      </div>
      {(f.tax_months ?? []).length > 0 && (
        <ul className="divide-y divide-[#F1EEE5] border-t border-[#F1EEE5]">{f.tax_months!.map((m) => (
          <li key={m.month} className="flex items-center justify-between gap-3 px-5 py-3 text-sm">
            <span className="min-w-0"><span className="block font-semibold first-letter:uppercase" translate="no">{monthName(m.month)}</span>
              <span className="block text-xs text-[#5B6B82]">{m.paid_on ? <><span>Paid to the tax office on</span> <span translate="no">{new Date(m.paid_on).toLocaleDateString('fr-FR')} · {m.reference}</span></> : <span>{`Paid to the tax office by the ${t.pay_day ?? 15}th of the next month`}</span>}</span>
              {m.attestation && <span className="block text-xs font-semibold text-[#047857]"><span>Official attestation</span> <span translate="no">{m.attestation}</span></span>}
              {m.due > 0 && <span className="block text-xs text-[#B45309]">{`${formatXaf(m.due)} on cash rides will be taken from your wallet.`}</span>}</span>
            <span className="shrink-0 font-semibold tabular-nums">{formatXaf(m.tax)}</span>
          </li>
        ))}</ul>
      )}
    </Card>
  );
}

// --- Public verification page (?statement=token, or a 12-character code) ---
export function StatementVerify({ token }: { token: string }) {
  const [r, setR] = useState<{ verify_code: string; issued_at: string; from: string; to: string; figures: Finances } | null | undefined>(undefined);
  useEffect(() => { supabase.rpc('verify_tax_statement', { p_token: token }).then(({ data }) => setR((data as typeof r) ?? null)); }, [token]);
  if (r === undefined) return <div className="flex min-h-screen items-center justify-center"><Loader2 className="animate-spin text-[#5B6B82]" /></div>;
  if (r === null) return <div className="flex min-h-screen items-center justify-center p-6 text-center"><div><p className="font-display text-xl font-semibold">Statement not found</p><p className="mt-1 text-sm text-[#5B6B82]">Check the code or link.</p></div></div>;
  const f = r.figures;
  const kv = (k: string, v: string, strong = false) => <div className={`flex justify-between gap-4 border-b border-[#F1EEE5] py-2 text-sm ${strong ? 'font-bold' : ''}`}><span className="text-[#5B6B82]">{k}</span><span className="text-right">{v}</span></div>;
  return (
    <div className="min-h-screen bg-[#F8FAFC] px-4 py-8">
      <div className="mx-auto max-w-xl rounded-3xl bg-white p-6 shadow-sm ring-1 ring-[#E2E8F0] sm:p-8">
        <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#047857]"><BadgeCheck size={15} /> Verified MboaExpress statement</p>
        <h1 className="mt-1 font-display text-2xl font-bold">Code {r.verify_code}</h1>
        <p className="text-sm text-[#5B6B82]">Period {new Date(r.from).toLocaleDateString('fr-FR')} – {new Date(r.to).toLocaleDateString('fr-FR')} · issued {new Date(r.issued_at).toLocaleDateString('fr-FR')}</p>
        <div className="mt-5">
          {kv('Driver / Chauffeur', f.driver.name ?? '—')}{kv('NIU', f.driver.tax_id ?? 'not provided')}
          {kv(`Fares / Courses (${f.trips})`, formatXaf(f.gross_fares))}{kv('Commission MboaExpress', `− ${formatXaf(f.commission)}`)}
          {kv('Tax withheld / Impôt retenu', `− ${formatXaf(f.tax_withheld)}`)}{kv('Net earnings / Gains nets', formatXaf(f.net_earnings))}{kv('Tips / Pourboires', formatXaf(f.tips))}
          {f.errands ? <>{kv(`Errands, visits / Services et visites (${f.errands})`, formatXaf(f.errand_fees ?? 0))}{kv('Net earnings, errands / Gains nets, courses', formatXaf(f.errand_earnings ?? 0))}{kv('Tips, errands / Pourboires, courses', formatXaf(f.errand_tips ?? 0))}</> : null}
          {kv('Total income / Revenu total', formatXaf(totalIncome(f)), true)}{f.taxed_fares !== undefined && <>{kv('Fares subject to the tax / Courses soumises à la retenue', formatXaf(f.taxed_fares))}{kv('Income without tax withheld / Revenus sans retenue', formatXaf(untaxedIncome(f)))}</>}
          {(f.tax_months ?? []).map((m) => <div key={m.month}>{kv(`Tax / Impôt ${m.month}`, `${formatXaf(m.tax)} · ${m.paid_on ? `paid / reversé ${new Date(m.paid_on).toLocaleDateString('fr-FR')}, ${m.reference}` : 'not paid yet / à reverser'}`)}</div>)}
        </div>
        <p className="mt-5 text-[12px] text-[#5B6B82]">These figures were frozen when the statement was issued and come from MboaExpress trip and errand records. Ces montants proviennent des enregistrements de courses et de commissions MboaExpress.</p>
      </div>
    </div>
  );
}
