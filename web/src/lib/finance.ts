// Trip receipts and driver statements: the fare breakdown lines, printable
// receipts and statements (Save as PDF), and CSV for an accountant.
// No app imports, so it is unit-tested in tests/server/finance.test.ts.

export interface TripReceipt {
  ride_id: string; receipt_no: string; issued_at: string; service_type: string | null; payment_method: string | null;
  distance_km: number | null; duration_min: number | null; base_fare: number; per_km_rate: number; per_minute_rate: number; min_fare: number;
  distance_amount: number; time_amount: number; minimum_topup: number; adjustment: number; fare: number;
  commission_pct: number; commission: number; pass_applied: boolean; driver_earning: number; estimated: boolean;
  busy_pct?: number; busy_amount?: number; loyalty_tier?: string | null;
}
export interface Line { label: string; detail?: string; amount: number; kind: 'add' | 'sub' | 'total' | 'grand' }

const n = (v: unknown) => Number(v ?? 0);
export const xaf = (v: number) => `${Math.round(v).toLocaleString('fr-FR').replace(/ | /g, ' ')} XAF`;

/** How the fare was made, then what the driver keeps. Lines always add up. */
export function breakdownLines(r: TripReceipt, tip = 0): Line[] {
  const lines: Line[] = [];
  const rebuilt = n(r.distance_amount) + n(r.time_amount) + n(r.base_fare) > 0;
  if (rebuilt) {
    lines.push({ label: 'Base fare', amount: n(r.base_fare), kind: 'add' });
    lines.push({ label: 'Distance', detail: `${n(r.distance_km).toFixed(1)} km × ${n(r.per_km_rate)} XAF`, amount: n(r.distance_amount), kind: 'add' });
    if (n(r.time_amount) || n(r.per_minute_rate)) lines.push({ label: 'Time', detail: `${Math.round(n(r.duration_min))} min × ${n(r.per_minute_rate)} XAF`, amount: n(r.time_amount), kind: 'add' });
    if (n(r.minimum_topup)) lines.push({ label: 'Minimum fare top-up', detail: `minimum ${xaf(n(r.min_fare))}`, amount: n(r.minimum_topup), kind: 'add' });
    if (n(r.busy_amount)) lines.push({ label: 'Busy time', detail: `+${Math.round(n(r.busy_pct))}%`, amount: n(r.busy_amount), kind: 'add' });
    if (n(r.adjustment)) lines.push({ label: n(r.adjustment) < 0 ? 'Discount, shared seat or rounding' : 'Other charges (waiting, hourly, rounding)', amount: n(r.adjustment), kind: n(r.adjustment) < 0 ? 'sub' : 'add' });
  } else {
    lines.push({ label: 'Trip fare', detail: 'distance not recorded for this trip', amount: n(r.fare), kind: 'add' });
  }
  lines.push({ label: 'Fare paid by the passenger', amount: n(r.fare), kind: 'total' });
  lines.push({ label: 'MboaExpress commission', detail: `${n(r.commission_pct)}%${r.pass_applied ? ' (driver pass)' : r.loyalty_tier ? ` (${r.loyalty_tier[0].toUpperCase()}${r.loyalty_tier.slice(1)} driver)` : ''}`, amount: -n(r.commission), kind: 'sub' });
  lines.push({ label: 'Your earning', amount: n(r.driver_earning), kind: 'total' });
  if (tip) lines.push({ label: 'Tip (no commission)', amount: tip, kind: 'add' });
  lines.push({ label: 'Total income from this trip', amount: n(r.driver_earning) + tip, kind: 'grand' });
  return lines;
}

const esc = (v: unknown) => String(v ?? '—').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c] as string));
const CSS = `body{font-family:Arial,Helvetica,sans-serif;color:#0F172A;margin:32px;font-size:13px;max-width:640px}h1{font-size:20px;margin:0}.muted{color:#64748B}
.head{display:flex;justify-content:space-between;border-bottom:3px solid #047857;padding-bottom:10px;margin-bottom:14px}table{width:100%;border-collapse:collapse;margin-top:8px}
td,th{padding:7px 4px;border-bottom:1px solid #E2E8F0;text-align:left}th{font-size:11px;color:#64748B;text-transform:uppercase}td.r,th.r{text-align:right}
h2{font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:#047857;margin:18px 0 4px}.tot td{font-weight:bold}.grand td{font-weight:bold;font-size:15px;border-top:2px solid #0F172A}
.foot{margin-top:24px;font-size:11px;color:#64748B}.box{border:1px solid #E2E8F0;border-radius:8px;padding:10px 12px;margin-top:12px}@media print{body{margin:14mm}}`;

function open(html: string) {
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  window.open(url, '_blank');
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function printTripReceipt(r: TripReceipt, x: { pickup: string; destination: string; driver: string; taxId?: string | null; plate?: string | null; passenger?: string; tip?: number }) {
  const lines = breakdownLines(r, x.tip ?? 0);
  const rows = lines.map((l) => `<tr class="${l.kind === 'total' ? 'tot' : l.kind === 'grand' ? 'grand' : ''}"><td>${esc(l.label)}${l.detail ? ` <span class="muted">· ${esc(l.detail)}</span>` : ''}</td><td class="r">${l.amount < 0 ? '− ' : ''}${esc(xaf(Math.abs(l.amount)))}</td></tr>`).join('');
  open(`<!doctype html><html><head><meta charset="utf-8"><title>Receipt ${esc(r.receipt_no)}</title><style>${CSS}</style></head><body>
<div class="head"><div><h1>MboaExpress</h1><div class="muted">Trip receipt and earning statement</div></div><div style="text-align:right"><b>${esc(r.receipt_no)}</b><div class="muted">${esc(new Date(r.issued_at).toLocaleString('fr-FR'))}</div></div></div>
<table><tr><td>Driver</td><td class="r">${esc(x.driver)}${x.plate ? ` · ${esc(x.plate)}` : ''}</td></tr><tr><td>Taxpayer number (NIU)</td><td class="r">${esc(x.taxId || 'not provided')}</td></tr>
<tr><td>From</td><td class="r">${esc(x.pickup)}</td></tr><tr><td>To</td><td class="r">${esc(x.destination)}</td></tr><tr><td>Payment</td><td class="r">${esc(r.payment_method)}</td></tr></table>
<h2>How the amount was calculated</h2><table>${rows}</table>
${r.estimated ? '<p class="muted">Distance and time worked out from the map (not recorded with the booking).</p>' : ''}
<div class="box">Tax withheld by MboaExpress: <b>0 XAF</b>. This income is declared by the driver.</div>
<p class="foot">MboaExpress, Douala, Cameroon. Keep this receipt with your accounts. Figures in CFA francs (XAF).</p>
<script>window.onload=()=>setTimeout(()=>window.print(),300)</script></body></html>`);
}

export interface Finances {
  from: string; to: string; trips: number; gross_fares: number; commission: number; net_earnings: number; tips: number; passes: number;
  cash_fares: number; digital_fares: number; distance_km: number; paid_out: number; tax_withheld: number;
  monthly: { month: string; trips: number; gross: number; commission: number; net: number; errands?: number; errand_net?: number }[];
  /** Errands delivered in the period (older frozen statements do not have them). */
  errands?: number; errand_fees?: number; errand_commission?: number; errand_earnings?: number; errand_tips?: number;
  by_method?: Record<string, number>;
  driver: { name: string | null; phone: string | null; tax_id: string | null };
}

export const totalIncome = (f: Finances) => f.net_earnings + f.tips + (f.errand_earnings ?? 0) + (f.errand_tips ?? 0);

export function printStatement(f: Finances, verify?: { code: string; link: string }) {
  const month = (m: string) => new Date(`${m}-01T12:00:00`).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
  const row = (k: string, v: number, cls = '') => `<tr class="${cls}"><td>${esc(k)}</td><td class="r">${esc(xaf(v))}</td></tr>`;
  open(`<!doctype html><html><head><meta charset="utf-8"><title>Statement ${esc(f.from)} to ${esc(f.to)}</title><style>${CSS}</style></head><body>
<div class="head"><div><h1>MboaExpress</h1><div class="muted">Driver income statement</div></div><div style="text-align:right"><b>${esc(new Date(f.from).toLocaleDateString('fr-FR'))} – ${esc(new Date(f.to).toLocaleDateString('fr-FR'))}</b><div class="muted">Issued ${esc(new Date().toLocaleDateString('fr-FR'))}</div></div></div>
<table><tr><td>Driver</td><td class="r">${esc(f.driver.name)}</td></tr><tr><td>Phone</td><td class="r">${esc(f.driver.phone)}</td></tr><tr><td>Taxpayer number (NIU)</td><td class="r">${esc(f.driver.tax_id || 'not provided')}</td></tr></table>
<h2>Summary</h2><table>${row(`Fares paid by passengers (${f.trips} trips)`, f.gross_fares)}${row('MboaExpress commission', -f.commission)}${row('Net earnings from trips', f.net_earnings, 'tot')}${row('Tips on trips', f.tips)}${f.errands ? `${row(`Delivery fees on errands (${f.errands} errands)`, f.errand_fees ?? 0)}${row('MboaExpress commission on errands', -(f.errand_commission ?? 0))}${row('Net earnings from errands', f.errand_earnings ?? 0, 'tot')}${row('Tips on errands', f.errand_tips ?? 0)}` : ''}${row('Total income', totalIncome(f), 'grand')}</table>
<table>${row('of which paid in cash', f.cash_fares)}${row('of which paid digitally', f.digital_fares)}${row('Driver passes bought (business expense)', f.passes)}${row('Paid out to mobile money', f.paid_out)}${row('Tax withheld by MboaExpress', f.tax_withheld)}</table>
<h2>By month</h2><table><tr><th>Month</th><th class="r">Trips</th><th class="r">Fares</th><th class="r">Commission</th><th class="r">Net (trips)</th><th class="r">Errands</th><th class="r">Net (errands)</th></tr>
${f.monthly.map((m) => `<tr><td>${esc(month(m.month))}</td><td class="r">${m.trips}</td><td class="r">${esc(xaf(m.gross))}</td><td class="r">${esc(xaf(m.commission))}</td><td class="r">${esc(xaf(m.net))}</td><td class="r">${m.errands ?? 0}</td><td class="r">${esc(xaf(m.errand_net ?? 0))}</td></tr>`).join('')}</table>
${verify ? `<div class="box">Verification code <b>${esc(verify.code)}</b>. The tax office can check these figures at ${esc(verify.link)}</div>` : '<div class="box">Create a verifiable statement in the app to add a verification code for the tax office.</div>'}
<p class="foot">Figures from MboaExpress trip and errand records, in CFA francs (XAF). Taxes are declared by the driver; MboaExpress has withheld none in this period.</p>
<script>window.onload=()=>setTimeout(()=>window.print(),300)</script></body></html>`);
}

/** One line per trip, for an accountant (opens in Excel, French or English). */
export function receiptsCsv(rows: (TripReceipt & { tip?: number; pickup?: string; destination?: string })[]): string {
  const head = ['Receipt', 'Date', 'From', 'To', 'Payment', 'Distance km', 'Fare XAF', 'Commission %', 'Commission XAF', 'Net earning XAF', 'Tip XAF', 'Total income XAF'];
  const q = (v: unknown) => { const s = String(v ?? ''); return /[;"\n,]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const lines = rows.map((r) => [r.receipt_no, new Date(r.issued_at).toISOString().slice(0, 10), r.pickup ?? '', r.destination ?? '', r.payment_method ?? '', r.distance_km ?? '', r.fare, r.commission_pct, r.commission, r.driver_earning, r.tip ?? 0, r.driver_earning + (r.tip ?? 0)].map(q).join(';'));
  return `﻿${head.join(';')}\n${lines.join('\n')}\n`;
}
