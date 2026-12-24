// Driver verification: the latest case and its steps, and the printable
// dossier / certificate the driver can download (Save as PDF).
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { legalFor } from '@/lib/legal-countries';

export type StepStatus = 'pending' | 'in_progress' | 'done' | 'attention' | 'failed';
export interface VerificationStep { case_id: string; step: string; position: number; status: StepStatus; note: string | null; started_at: string | null; completed_at: string | null }
export interface VerificationCase {
  id: string; driver_id: string; application_id: string | null;
  status: 'in_progress' | 'changes_requested' | 'approved' | 'rejected';
  current_step: string; authority_name: string | null; authority_reference: string | null; dispatch_channel: string | null;
  dossier: Record<string, any>; ai_report: { overall?: string; summary?: string; model?: string } | null;
  certificate_number: string | null; approved_at: string | null; valid_until: string | null;
  change_request: string | null; change_requested_at: string | null; created_at: string; updated_at: string;
}

export const STEP_LABELS: Record<string, { title: string; who: string }> = {
  submitted: { title: 'Application submitted', who: 'You' },
  ai_check: { title: 'Photo & document check', who: 'AI assistant' },
  platform_review: { title: 'Compliance review', who: 'MboaExpress team' },
  sent_to_authority: { title: 'Sent to the transport authority', who: 'Automatic' },
  authority_review: { title: 'Authority review', who: 'Transport authority' },
  approved: { title: 'Approved & activated', who: 'MboaExpress' },
};

export const PHOTO_LABELS: Record<string, string> = {
  inside: 'Interior', outside_front: 'Front', outside_back: 'Rear (plate visible)', outside_side: 'Side',
  license_document: 'Driving licence', insurance_document: 'Insurance certificate',
};

export function useVerification(driverId?: string) {
  const { user } = useAuth();
  const id = driverId ?? user?.id;
  const [vcase, setCase] = useState<VerificationCase | null>(null);
  const [steps, setSteps] = useState<VerificationStep[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!id) return;
    const { data } = await supabase.from('verification_cases').select('*').eq('driver_id', id).order('created_at', { ascending: false }).limit(1).maybeSingle();
    const c = (data as VerificationCase | null) ?? null;
    setCase(c);
    if (c) {
      const { data: st } = await supabase.from('verification_steps').select('*').eq('case_id', c.id).order('position');
      setSteps((st as VerificationStep[]) ?? []);
    } else setSteps([]);
    setLoading(false);
  }, [id]);

  useEffect(() => {
    load();
    const t = window.setInterval(load, 15000);
    return () => window.clearInterval(t);
  }, [load]);

  const locked = Boolean(vcase && (vcase.status === 'in_progress' || vcase.status === 'approved'));
  return { vcase, steps, loading, locked, reload: load };
}

const esc = (v: unknown) => String(v ?? '—').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c] as string));
const date = (s: string | null | undefined) => (s ? new Date(s).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

function openPrintable(title: string, body: string) {
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
body{font-family:Arial,Helvetica,sans-serif;color:#0F172A;margin:32px;font-size:13px}
h1{font-size:22px;margin:0}h2{font-size:14px;margin:22px 0 8px;text-transform:uppercase;letter-spacing:.08em;color:#047857}
.muted{color:#64748B}.head{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #047857;padding-bottom:12px}
table{width:100%;border-collapse:collapse}td{padding:6px 8px;border-bottom:1px solid #E2E8F0;vertical-align:top}td:first-child{color:#64748B;width:38%}
.badge{display:inline-block;padding:3px 10px;border-radius:99px;font-weight:bold;font-size:11px}
.ok{background:#D1FAE5;color:#065F46}.wait{background:#FEF3C7;color:#92400E}.bad{background:#FEE2E2;color:#991B1B}
.cert{border:4px double #047857;padding:28px;text-align:center;margin-top:24px}.cert h1{font-size:28px;color:#047857}
.big{font-size:20px;font-weight:bold;letter-spacing:.06em}.foot{margin-top:28px;font-size:11px;color:#64748B}
@media print{body{margin:14mm}}</style></head><body>${body}
<script>window.onload=()=>setTimeout(()=>window.print(),300)</script></body></html>`;
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  window.open(url, '_blank');
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

const statusBadge = (s: string) => {
  const cls = s === 'done' || s === 'approved' ? 'ok' : s === 'failed' || s === 'rejected' ? 'bad' : 'wait';
  const label = ({ done: 'Done', in_progress: 'In progress', attention: 'Needs attention', failed: 'Not passed', pending: 'Waiting', approved: 'Approved', rejected: 'Rejected', changes_requested: 'Changes requested' } as Record<string, string>)[s] ?? s;
  return `<span class="badge ${cls}">${esc(label)}</span>`;
};

export function printDossier(c: VerificationCase, steps: VerificationStep[], photos: { photo_type: string; review_status: string; ai_notes: string }[]) {
  const d = c.dossier ?? {};
  const drv = d.driver ?? {}, lic = d.licence ?? {}, veh = d.vehicle ?? {}, ins = d.insurance ?? {};
  const row = (k: string, v: unknown) => `<tr><td>${esc(k)}</td><td><b>${esc(v || '—')}</b></td></tr>`;
  const body = `
<div class="head"><div><h1>MboaExpress — Driver verification dossier</h1><div class="muted">Dossier MBX-${esc(c.id.slice(0, 8).toUpperCase())} · submitted ${date(c.created_at)}</div></div>${statusBadge(c.status)}</div>
<h2>Driver</h2><table>${row('Name', drv.name)}${row('Phone', drv.phone)}${row('Date of birth', drv.date_of_birth)}${row('Address', drv.address)}${row('Identity document', [drv.id_type, drv.id_number].filter(Boolean).join(' '))}</table>
<h2>Licence & authorisations</h2><table>${row('Driving licence', lic.number)}${row('Category', lic.category)}${row('Expiry', lic.expiry)}${row('Transport authorisation', lic.transport_authorization)}${row('Certificate of capacity', lic.capacity_certificate)}</table>
<h2>Vehicle</h2><table>${row('Vehicle', [veh.type, veh.make, veh.model, veh.year, veh.color].filter(Boolean).join(' '))}${row('Number plate', veh.plate ?? veh.registration_number)}${row('Chassis / VIN', veh.vin)}${row('Seats', veh.seat_count)}${row('Insurance', ins.provider)}</table>
<h2>Photos & documents</h2><table>${photos.map((p) => `<tr><td>${esc(PHOTO_LABELS[p.photo_type] ?? p.photo_type)}</td><td>${statusBadge(p.review_status === 'passed' ? 'done' : p.review_status === 'needs_review' ? 'attention' : 'pending')} <span class="muted">${esc(p.ai_notes)}</span></td></tr>`).join('')}</table>
<h2>Verification steps</h2><table>${steps.map((s) => `<tr><td>${esc(STEP_LABELS[s.step]?.title ?? s.step)}<br><span class="muted">${esc(STEP_LABELS[s.step]?.who ?? '')}</span></td><td>${statusBadge(s.status)} ${s.completed_at ? `<span class="muted">${date(s.completed_at)}</span>` : ''}<br>${esc(s.note ?? '')}</td></tr>`).join('')}</table>
<h2>Authority</h2><table>${row('Authority', c.authority_name)}${row('Reference', c.authority_reference)}${row('Certificate', c.certificate_number)}${row('Valid until', date(c.valid_until))}</table>
<p class="foot">Generated by MboaExpress on ${date(new Date().toISOString())}. Personal data processed under the law of the country: ${esc(legalFor(d.country).legal.law.en)}. Keep this document private.</p>`;
  openPrintable(`MboaExpress dossier ${c.id.slice(0, 8)}`, body);
}

export function printCertificate(c: VerificationCase) {
  if (c.status !== 'approved' || !c.certificate_number) return;
  const d = c.dossier ?? {};
  const veh = d.vehicle ?? {};
  const body = `
<div class="cert">
<div class="muted">MboaExpress — Transport partner</div>
<h1>Certificate of verification</h1>
<p>This certifies that</p><p class="big">${esc(d.driver?.name)}</p>
<p>has been verified by MboaExpress and approved by<br><b>${esc(c.authority_name)}</b> (ref. ${esc(c.authority_reference)})</p>
<p>to provide passenger transport with the vehicle</p>
<p class="big">${esc([veh.make, veh.model].filter(Boolean).join(' ') || veh.model)} · ${esc(veh.plate ?? veh.registration_number)}</p>
<table style="max-width:420px;margin:18px auto 0"><tr><td>Certificate no.</td><td><b>${esc(c.certificate_number)}</b></td></tr><tr><td>Approved on</td><td><b>${date(c.approved_at)}</b></td></tr><tr><td>Valid until</td><td><b>${date(c.valid_until)}</b></td></tr></table>
</div>
<p class="foot">Show this certificate on request. It is valid only with a valid driving licence, insurance and the vehicle named above. Verify at MboaExpress support with the certificate number.</p>`;
  openPrintable(`MboaExpress certificate ${c.certificate_number}`, body);
}

export async function openOriginal(path: string) {
  const { data } = await supabase.storage.from('driver-documents').createSignedUrl(path, 300);
  if (data?.signedUrl) window.open(data.signedUrl, '_blank', 'noopener');
}
