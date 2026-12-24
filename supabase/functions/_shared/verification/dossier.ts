// The dossier sent to the transport authority, and how it is sent.
// AUTHORITY_CHANNEL=email with RESEND_API_KEY, AUTHORITY_EMAIL and MAIL_FROM
// emails it (files as 14-day private links). Otherwise ("log", the default)
// nothing is sent: the team is told the dossier is ready to deliver by hand.
// AUTHORITY_EMAIL is the Cameroonian authority. Another country uses its own
// address (AUTHORITY_EMAIL_GD, AUTHORITY_EMAIL_BB…), never this one.

import type { Env, FetchLike } from '../payments/types.ts';
import { PHOTO_LABELS } from './inspect.ts';

export interface DossierFile { photo_type: string; url: string | null }

const esc = (v: unknown) => String(v ?? '—').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c] as string));

export function buildDossierEmail(caseId: string, authority: string, dossier: Record<string, any>, files: DossierFile[], aiSummary?: string | null) {
  const d = dossier?.driver ?? {}, l = dossier?.licence ?? {}, v = dossier?.vehicle ?? {}, ins = dossier?.insurance ?? {};
  const ref = `MBX-${caseId.slice(0, 8).toUpperCase()}`;
  const subject = `Demande de vérification chauffeur / Driver verification request ${ref} — ${d.name ?? ''} — ${v.plate ?? ''}`.trim();
  const rows: [string, unknown][] = [
    ['Nom / Name', d.name], ['Téléphone / Phone', d.phone], ['Date de naissance / Date of birth', d.date_of_birth],
    ['Adresse / Address', d.address], ['Pièce d’identité / ID', [d.id_type, d.id_number].filter(Boolean).join(' ')],
    ['Permis / Licence', [l.number, l.category && `cat. ${l.category}`, l.expiry && `exp. ${l.expiry}`].filter(Boolean).join(', ')],
    ['Autorisation de transport', l.transport_authorization], ['Véhicule / Vehicle', [v.type, v.make, v.model, v.year, v.color].filter(Boolean).join(' ')],
    ['Immatriculation / Plate', v.plate ?? v.registration_number], ['Châssis / VIN', v.vin], ['Assurance / Insurance', ins.provider],
  ];
  const fileLines = files.map((f) => `- ${PHOTO_LABELS[f.photo_type] ?? f.photo_type}: ${f.url ?? '(unavailable)'}`);
  const text = [
    `${authority},`, '',
    `MboaExpress soumet le dossier ${ref} pour vérification. / MboaExpress submits dossier ${ref} for verification.`, '',
    ...rows.map(([k, val]) => `${k}: ${val || '—'}`), '',
    'Pièces jointes (liens valables 14 jours) / Files (links valid 14 days):', ...fileLines, '',
    aiSummary ? `Contrôle préalable / Pre-check: ${aiSummary}` : '',
    `Merci de répondre avec votre décision et votre numéro de référence. / Please reply with your decision and reference number, quoting ${ref}.`,
    '', 'MboaExpress — Conformité / Compliance',
  ].join('\n');
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#0F172A">
<p>${esc(authority)},</p><p>MboaExpress soumet le dossier <b>${ref}</b> pour vérification.<br><i>MboaExpress submits dossier ${ref} for verification.</i></p>
<table cellpadding="6" style="border-collapse:collapse">${rows.map(([k, val]) => `<tr><td style="color:#64748B">${esc(k)}</td><td><b>${esc(val || '—')}</b></td></tr>`).join('')}</table>
<p><b>Pièces / Files</b> (liens valables 14 jours / links valid 14 days):</p><ul>${files.map((f) => `<li>${esc(PHOTO_LABELS[f.photo_type] ?? f.photo_type)}: ${f.url ? `<a href="${esc(f.url)}">ouvrir / open</a>` : 'indisponible'}</li>`).join('')}</ul>
${aiSummary ? `<p style="color:#475569">Contrôle préalable / Pre-check: ${esc(aiSummary)}</p>` : ''}
<p>Merci de répondre avec votre décision et votre numéro de référence, en citant ${ref}.</p><p>MboaExpress — Conformité / Compliance</p></div>`;
  return { ref, subject, text, html };
}

export async function sendDossier(env: Env, email: { subject: string; text: string; html: string }, doFetch: FetchLike = fetch, country = 'CM'): Promise<{ ok: boolean; channel: string; detail: string }> {
  const channel = (env('AUTHORITY_CHANNEL') ?? 'log').toLowerCase();
  const to = country === 'CM' ? env('AUTHORITY_EMAIL') : env(`AUTHORITY_EMAIL_${country}`);
  if (channel !== 'email' || !env('RESEND_API_KEY') || !to || !env('MAIL_FROM')) {
    console.log(`[authority:log] ${email.subject}\n${email.text}`);
    return { ok: false, channel: 'log', detail: 'Dossier ready. No mail provider is configured: download it and deliver it to the authority, then mark it as sent.' };
  }
  const res = await doFetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env('RESEND_API_KEY')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env('MAIL_FROM'), to: [to], subject: email.subject, text: email.text, html: email.html, reply_to: env('MAIL_REPLY_TO') || undefined }),
  });
  return res.ok
    ? { ok: true, channel: 'email', detail: `Emailed to ${to}.` }
    : { ok: false, channel: 'email', detail: `The email could not be sent (HTTP ${res.status}). Try again or deliver it by hand.` };
}
