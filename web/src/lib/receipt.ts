// Printable trip receipt (opens a page; the browser's Save as PDF downloads it).
import { formatMoney } from './money';
const esc = (v: unknown) => String(v ?? '—').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c] as string));
const xaf = formatMoney;

export interface ReceiptData {
  id: string; date: string; pickup: string; destination: string; service: string; distanceKm: number | null; durationMin: number | null;
  passenger: string; driver: string; plate: string | null; fare: number; commission: number; commissionPct: number; earning: number; tip: number;
  paymentMethod: string; paymentStatus: string;
}

export function printDriverReceipt(r: ReceiptData) {
  const row = (k: string, v: string, strong = false) => `<tr><td>${esc(k)}</td><td style="text-align:right;${strong ? 'font-weight:bold;font-size:15px' : ''}">${esc(v)}</td></tr>`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Receipt ${esc(r.id.slice(0, 8).toUpperCase())}</title><style>
body{font-family:Arial,Helvetica,sans-serif;color:#0F172A;margin:32px;font-size:13px;max-width:560px}
h1{font-size:20px;margin:0}.muted{color:#64748B}.head{display:flex;justify-content:space-between;border-bottom:3px solid #047857;padding-bottom:10px;margin-bottom:14px}
table{width:100%;border-collapse:collapse;margin-top:8px}td{padding:7px 4px;border-bottom:1px solid #E2E8F0}h2{font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:#047857;margin:18px 0 4px}
.foot{margin-top:24px;font-size:11px;color:#64748B}@media print{body{margin:14mm}}</style></head><body>
<div class="head"><div><h1>MboaExpress</h1><div class="muted">Driver trip statement</div></div><div style="text-align:right"><b>No. ${esc(r.id.slice(0, 8).toUpperCase())}</b><div class="muted">${esc(r.date)}</div></div></div>
<h2>Trip</h2><table>${row('From', r.pickup)}${row('To', r.destination)}${row('Service', r.service)}${row('Distance (estimated)', r.distanceKm ? `${r.distanceKm.toFixed(1)} km` : '—')}${row('Duration', r.durationMin ? `${r.durationMin} min` : '—')}${row('Passenger', r.passenger)}${row('Driver', `${r.driver}${r.plate ? ` · ${r.plate}` : ''}`)}</table>
<h2>Amounts</h2><table>${row('Fare paid by the passenger', xaf(r.fare))}${row(`MboaExpress commission (${r.commissionPct}%)`, `− ${xaf(r.commission)}`)}${row('Your earning', xaf(r.earning))}${row('Tip (100% to you)', xaf(r.tip))}${row('Total for you', xaf(r.earning + r.tip), true)}</table>
<h2>Payment</h2><table>${row('Method', r.paymentMethod)}${row('Status', r.paymentStatus)}</table>
<p class="foot">Statement for your records. MboaExpress, Douala, Cameroon. Keep it with your tax and activity documents.</p>
<script>window.onload=()=>setTimeout(()=>window.print(),300)</script></body></html>`;
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  window.open(url, '_blank');
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export interface PassengerReceipt { company?: string;
  id: string; date: string; pickup: string; destination: string; service: string; driver: string | null; plate: string | null;
  fare: number; tip: number; paymentMethod: string; paymentStatus: string; passenger: string;
}

export function printPassengerReceipt(r: PassengerReceipt) {
  const row = (k: string, v: string, strong = false) => `<tr><td>${esc(k)}</td><td style="text-align:right;${strong ? 'font-weight:bold;font-size:15px' : ''}">${esc(v)}</td></tr>`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>Receipt ${esc(r.id.slice(0, 8).toUpperCase())}</title><style>
body{font-family:Arial,Helvetica,sans-serif;color:#0F172A;margin:32px;font-size:13px;max-width:560px}h1{font-size:20px;margin:0}.muted{color:#64748B}
.head{display:flex;justify-content:space-between;border-bottom:3px solid #047857;padding-bottom:10px;margin-bottom:14px}table{width:100%;border-collapse:collapse;margin-top:8px}
td{padding:7px 4px;border-bottom:1px solid #E2E8F0}h2{font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:#047857;margin:18px 0 4px}.foot{margin-top:24px;font-size:11px;color:#64748B}
@media print{body{margin:14mm}}</style></head><body>
<div class="head"><div><h1>MboaExpress</h1><div class="muted">Trip receipt</div></div><div style="text-align:right"><b>No. ${esc(r.id.slice(0, 8).toUpperCase())}</b><div class="muted">${esc(r.date)}</div></div></div>
<h2>Trip</h2><table>${row('Passenger', r.passenger)}${r.company ? row('Company', r.company) : ''}${row('From', r.pickup)}${row('To', r.destination)}${row('Service', r.service)}${row('Driver', r.driver ? `${r.driver}${r.plate ? ` · ${r.plate}` : ''}` : '—')}</table>
<h2>Payment</h2><table>${row('Fare', xaf(r.fare))}${row('Tip', xaf(r.tip))}${row('Total', xaf(r.fare + r.tip), true)}${row('Method', r.paymentMethod)}${row('Status', r.paymentStatus)}</table>
<p class="foot">MboaExpress, Douala, Cameroon. Keep this receipt for your expense claims.</p>
<script>window.onload=()=>setTimeout(()=>window.print(),300)</script></body></html>`;
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  window.open(url, '_blank');
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
