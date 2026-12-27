// Trip receipts and driver statements: the fare breakdown lines, printable
// receipts and statements (Save as PDF), and CSV for an accountant.
// No app imports, so it is unit-tested in tests/server/finance.test.ts.

import { currency, formatMoney, toMajor } from './money';

export interface TripReceipt {
  ride_id: string; receipt_no: string; issued_at: string; service_type: string | null; payment_method: string | null;
  distance_km: number | null; duration_min: number | null; base_fare: number; per_km_rate: number; per_minute_rate: number; min_fare: number;
  distance_amount: number; time_amount: number; minimum_topup: number; adjustment: number; fare: number;
  commission_pct: number; commission: number; pass_applied: boolean; driver_earning: number; estimated: boolean;
  busy_pct?: number; busy_amount?: number; loyalty_tier?: string | null; tax_withheld?: number;
  /** Part of the fare paid by MboaExpress (discount code). */
  promo_amount?: number;
}
export interface Line { label: string; detail?: string; amount: number; kind: 'add' | 'sub' | 'total' | 'grand' }

const n = (v: unknown) => Number(v ?? 0);
/** Accounts name the currency by its code (XAF); elsewhere its sign is enough. */
export const xaf = (v: number) => formatMoney(v).replace('FCFA', currency().code);

const pctOf = (a: number, b: number) => (b > 0 ? Math.round((1000 * a) / b) / 10 : 0);

/** City fares are rounded up to 50 FCFA: a coin people have. */
export const isRounding = (v: unknown) => n(v) > 0 && n(v) < 50;

/** How the fare was made, then what the driver keeps. Lines always add up. */
export function breakdownLines(r: TripReceipt, tip = 0): Line[] {
  const lines: Line[] = [];
  const rebuilt = n(r.distance_amount) + n(r.time_amount) + n(r.base_fare) > 0;
  if (rebuilt) {
    // By the hour there is no distance: the time booked, then the minutes added.
    const hour = !n(r.distance_amount) && !n(r.per_km_rate) && n(r.per_minute_rate) > 0;
    lines.push({ label: hour ? 'Time booked' : 'Base fare', amount: n(r.base_fare), kind: 'add' });
    if (!hour) lines.push({ label: 'Distance', detail: `${n(r.distance_km).toFixed(1)} km × ${xaf(n(r.per_km_rate))}`, amount: n(r.distance_amount), kind: 'add' });
    if (hour) { if (n(r.time_amount)) lines.push({ label: 'Extra time', detail: `total ${Math.round(n(r.duration_min))} min`, amount: n(r.time_amount), kind: 'add' }); }
    else if (n(r.time_amount) || n(r.per_minute_rate)) lines.push({ label: 'Time', detail: `${Math.round(n(r.duration_min))} min × ${xaf(n(r.per_minute_rate))}`, amount: n(r.time_amount), kind: 'add' });
    if (n(r.minimum_topup)) lines.push({ label: 'Minimum fare top-up', detail: `minimum ${xaf(n(r.min_fare))}`, amount: n(r.minimum_topup), kind: 'add' });
    if (n(r.busy_amount)) lines.push({ label: 'Busy time', detail: `+${Math.round(n(r.busy_pct))}%`, amount: n(r.busy_amount), kind: 'add' });
    if (isRounding(r.adjustment)) lines.push({ label: 'Rounded up to the next 50 FCFA', amount: n(r.adjustment), kind: 'add' });
    else if (n(r.adjustment)) lines.push({ label: n(r.adjustment) < 0 ? 'Discount, official fare limit, shared seat or rounding' : 'Other charges (waiting, hourly)', amount: n(r.adjustment), kind: n(r.adjustment) < 0 ? 'sub' : 'add' });
  } else {
    lines.push({ label: 'Trip fare', detail: 'distance not recorded for this trip', amount: n(r.fare), kind: 'add' });
  }
  lines.push(n(r.promo_amount) ? { label: 'Fare', detail: `passenger ${xaf(n(r.fare) - n(r.promo_amount))}, MboaExpress ${xaf(n(r.promo_amount))}`, amount: n(r.fare), kind: 'total' } : { label: 'Fare paid by the passenger', amount: n(r.fare), kind: 'total' });
  lines.push({ label: 'MboaExpress commission', detail: `${n(r.commission_pct)}%${r.pass_applied ? ' (driver pass)' : r.loyalty_tier ? ` (${r.loyalty_tier[0].toUpperCase()}${r.loyalty_tier.slice(1)} driver)` : ''}`, amount: -n(r.commission), kind: 'sub' });
  if (n(r.tax_withheld)) lines.push({ label: 'Driver tax, paid to the tax office for you', detail: `${pctOf(n(r.tax_withheld), n(r.fare))}% of the fare`, amount: -n(r.tax_withheld), kind: 'sub' });
  lines.push({ label: 'Your earning', amount: n(r.driver_earning), kind: 'total' });
  if (tip) lines.push({ label: 'Tip (no commission)', amount: tip, kind: 'add' });
  lines.push({ label: 'Total income from this trip', amount: n(r.driver_earning) + tip, kind: 'grand' });
  return lines;
}

const esc = (v: unknown) => String(v ?? '—').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c] as string));
const CSS = `body{font-family:Arial,Helvetica,sans-serif;color:#0F172A;margin:32px;font-size:13px;max-width:640px}h1{font-size:20px;margin:0}.muted{color:#64748B}
.head{display:flex;justify-content:space-between;border-bottom:3px solid #047857;padding-bottom:10px;margin-bottom:14px}table{width:100%;border-collapse:collapse;margin-top:8px}
td,th{padding:7px 4px;border-bottom:1px solid #E2E8F0;text-align:left}th{font-size:11px;color:#64748B;text-transform:uppercase}td.r,th.r{text-align:right}td.r{white-space:nowrap}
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
<div class="box">${n(r.tax_withheld) ? `Tax withheld by MboaExpress / Impôt retenu par MboaExpress : <b>${esc(xaf(n(r.tax_withheld)))}</b> (${TAX_LAW}).` : 'Tax withheld by MboaExpress: <b>${esc(xaf(0))}</b>. This income is declared by the driver.'}</div>
<p class="foot">MboaExpress, Douala, Cameroon. Keep this receipt with your accounts. Figures in ${currency().code}.</p>
<script>window.onload=()=>setTimeout(()=>window.print(),300)</script></body></html>`);
}

export const TAX_LAW = 'CGI art. 56 (2) g, 58, 69 (3)';
export interface TaxMonth { month: string; fares: number; tax: number; due: number; paid_on: string | null; reference: string | null; attestation: string | null }
export interface Finances {
  from: string; to: string; trips: number; gross_fares: number; commission: number; net_earnings: number; tips: number; passes: number;
  cash_fares: number; digital_fares: number; distance_km: number; paid_out: number; tax_withheld: number;
  monthly: { month: string; trips: number; gross: number; commission: number; net: number; tax?: number; errands?: number; errand_net?: number }[];
  /** Errands delivered in the period (older frozen statements do not have them). */
  errands?: number; errand_fees?: number; errand_commission?: number; errand_earnings?: number; errand_tips?: number;
  /** Group visits: counted with the errands, their tax apart. */
  visits?: number; visit_pay?: number; visit_tax?: number;
  by_method?: Record<string, number>;
  /** Since the tax is withheld (December 2026). */
  taxed_fares?: number; other_ride_net?: number; tax_months?: TaxMonth[]; tax_rule?: { enabled: boolean; rate: number; base: number; cac?: number; law: string; pay_day?: number };
  driver: { name: string | null; phone: string | null; tax_id: string | null };
}

/** Income on which no tax was withheld: errands, parcels, tips, older rides. */
export const untaxedIncome = (f: Finances) => (f.taxed_fares === undefined ? f.net_earnings : f.other_ride_net ?? 0) + f.tips + (f.errand_earnings ?? 0) + (f.errand_tips ?? 0) - (f.visit_tax ? (f.visit_pay ?? 0) - f.visit_tax : 0);
/** 20 % of the fare is taxed at 5 %: 1 % of the fare, plus the council surcharge if there is one. */
export const taxPercent = (t: { rate: number; base: number; cac?: number }) => Math.round(t.rate * t.base * (1 + (t.cac ?? 0) / 100)) / 100;

export const totalIncome = (f: Finances) => f.net_earnings + f.tips + (f.errand_earnings ?? 0) + (f.errand_tips ?? 0);

/** For the tax office: French first, English second. */
export function printStatement(f: Finances, verify?: { code: string; link: string }) {
  const month = (m: string) => new Date(`${m}-01T12:00:00`).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
  const day = (d: string | Date) => esc(new Date(d).toLocaleDateString('fr-FR'));
  const two = (fr: string, en: string) => `${esc(fr)} <span class="muted">/ ${esc(en)}</span>`;
  const row = (fr: string, en: string, v: number, cls = '') => `<tr class="${cls}"><td>${two(fr, en)}</td><td class="r">${esc(xaf(v))}</td></tr>`;
  const t = f.tax_rule;
  const taxed = f.taxed_fares ?? 0;
  open(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Relevé ${esc(f.from)} - ${esc(f.to)}</title><style>${CSS}</style></head><body>
<div class="head"><div><h1>MboaExpress</h1><div class="muted">Relevé de revenus du chauffeur / Driver income statement</div></div><div style="text-align:right"><b>${day(f.from)} – ${day(f.to)}</b><div class="muted">Établi le ${day(new Date())}</div></div></div>
<table><tr><td>${two('Chauffeur', 'Driver')}</td><td class="r">${esc(f.driver.name)}</td></tr><tr><td>${two('Téléphone', 'Phone')}</td><td class="r">${esc(f.driver.phone)}</td></tr><tr><td>${two('Numéro d’identifiant unique (NIU)', 'Taxpayer number')}</td><td class="r">${esc(f.driver.tax_id || 'non fourni / not provided')}</td></tr></table>
<h2>1. Revenus / Income</h2><table>${row(`Courses payées par les passagers (${f.trips})`, 'Fares paid by passengers', f.gross_fares)}${row('Commission MboaExpress', 'MboaExpress commission', -f.commission)}${f.tax_withheld - (f.visit_tax ?? 0) > 0 ? row('Impôt retenu', 'Tax withheld', -(f.tax_withheld - (f.visit_tax ?? 0))) : ''}${row('Gains nets des courses', 'Net earnings from trips', f.net_earnings, 'tot')}${row('Pourboires sur les courses', 'Tips on trips', f.tips)}${f.errands ? `${row(`Services, colis et visites (${f.errands})`, 'Errands, parcels and visits', f.errand_fees ?? 0)}${row('Commission MboaExpress', 'MboaExpress commission', -(f.errand_commission ?? 0))}${f.visit_tax ? row('Impôt retenu sur les visites', 'Tax withheld on visits', -f.visit_tax) : ''}${row('Gains nets des services', 'Net earnings from errands and visits', f.errand_earnings ?? 0, 'tot')}${row('Pourboires sur les livraisons', 'Tips on errands', f.errand_tips ?? 0)}` : ''}${row('Revenu total', 'Total income', totalIncome(f), 'grand')}</table>
<table>${row('dont courses payées en espèces', 'of which paid in cash', f.cash_fares)}${row('dont courses payées par voie électronique', 'of which paid digitally', f.digital_fares)}${row('Forfaits chauffeur achetés (charge)', 'Driver passes bought (expense)', f.passes)}${row('Versé sur mobile money', 'Paid out to mobile money', f.paid_out)}</table>
<h2>2. Impôt retenu à la source / Tax withheld</h2>
${t && f.tax_withheld ? `<table>${row('Courses soumises à la retenue', 'Fares subject to the tax', taxed)}${row(`Base imposable : ${t.base} % du prix des courses`, 'Taxable part', Math.round((taxed * t.base) / 100))}${row(`Impôt retenu : ${t.rate} %${t.cac ? ` + ${t.cac} % de CAC` : ''}`, 'Tax withheld', f.tax_withheld, 'grand')}</table>
<table><tr><th>Mois</th><th class="r">Courses</th><th class="r">Impôt</th><th class="r">Reversé le</th><th class="r">Quittance</th><th class="r">Attestation</th></tr>${(f.tax_months ?? []).map((m) => `<tr><td>${esc(month(m.month))}</td><td class="r">${esc(xaf(m.fares))}</td><td class="r">${esc(xaf(m.tax))}</td><td class="r">${m.paid_on ? day(m.paid_on) : 'à reverser'}</td><td class="r">${esc(m.reference ?? '—')}</td><td class="r">${esc(m.attestation ?? '—')}</td></tr>`).join('')}</table>
<p class="muted">Retenue libératoire pour ces courses : ${esc(t.law)}. Final tax for these rides.</p>` : '<p>Aucun impôt retenu sur la période. No tax was withheld in this period.</p>'}
<h2>3. Autres revenus, sans retenue / Other income, no tax withheld</h2><table>${row('À déclarer par le chauffeur (livraisons, pourboires, courses sans retenue)', 'For the driver to declare', untaxedIncome(f), 'tot')}</table>
<h2>4. Par mois / By month</h2><table><tr><th>Mois</th><th class="r">Courses</th><th class="r">Montant</th><th class="r">Commission</th><th class="r">Impôt</th><th class="r">Net courses</th><th class="r">Net livraisons</th></tr>
${f.monthly.map((m) => `<tr><td>${esc(month(m.month))}</td><td class="r">${m.trips}</td><td class="r">${esc(xaf(m.gross))}</td><td class="r">${esc(xaf(m.commission))}</td><td class="r">${esc(xaf(m.tax ?? 0))}</td><td class="r">${esc(xaf(m.net))}</td><td class="r">${esc(xaf(m.errand_net ?? 0))}</td></tr>`).join('')}</table>
${verify ? `<div class="box">Code de vérification <b>${esc(verify.code)}</b>. L’administration fiscale peut vérifier ces montants : ${esc(verify.link)}</div>` : '<div class="box">Créez un relevé vérifiable dans l’application pour ajouter un code de vérification.</div>'}
<p class="foot">Montants issus des enregistrements MboaExpress, en ${currency().code}. Ce relevé ne remplace pas l’attestation de retenue à la source, délivrée par le système informatique de l’administration fiscale. This statement does not replace the official withholding attestation.</p>
<script>window.onload=()=>setTimeout(()=>window.print(),300)</script></body></html>`);
}

/** One line per trip, for an accountant (opens in Excel, French or English). */
export function receiptsCsv(rows: (TripReceipt & { tip?: number; pickup?: string; destination?: string })[]): string {
  const head = ['Receipt', 'Date', 'From', 'To', 'Payment', 'Distance km', 'Fare XAF', 'Commission %', 'Commission XAF', 'Tax withheld XAF', 'Net earning XAF', 'Tip XAF', 'Total income XAF'].map((h) => h.replace('XAF', currency().code));
  const q = (v: unknown) => { const s = String(v ?? ''); return /[;"\n,]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const lines = rows.map((r) => [r.receipt_no, new Date(r.issued_at).toISOString().slice(0, 10), r.pickup ?? '', r.destination ?? '', r.payment_method ?? '', r.distance_km ?? '', toMajor(r.fare), r.commission_pct, toMajor(r.commission), toMajor(r.tax_withheld ?? 0), toMajor(r.driver_earning), toMajor(r.tip ?? 0), toMajor(r.driver_earning + (r.tip ?? 0))].map(q).join(';'));
  return `﻿${head.join(';')}\n${lines.join('\n')}\n`;
}
