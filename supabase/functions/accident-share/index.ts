// POST /functions/v1/accident-share  { report_id, target: 'insurer' | 'phone' | 'email', phone?, email? }
// (the driver's JWT). Sends the accident report link by SMS and/or email to
// the insurer's claims contact, or to a number/address the driver types
// (a police station, the other driver). Every send is recorded on the report.

import { database, DbError } from '../_shared/payments/db.ts';
import { sendSms } from '../_shared/sms/sms.ts';
import { accidentEmail, accidentSms, reportLink, type ShareInfo } from '../_shared/accident/share.ts';
import { corsHeaders, linkOrigin } from '../_shared/http/cors.ts';

const env = (name: string) => Deno.env.get(name);
let cors: Record<string, string> = {};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

async function sendEmail(to: string, mail: { subject: string; text: string; html: string }) {
  if (!env('RESEND_API_KEY') || !env('MAIL_FROM')) { console.log(`[accident:email:log] to ${to}: ${mail.subject}`); return { ok: false, detail: 'no mail provider configured' }; }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env('RESEND_API_KEY')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env('MAIL_FROM'), to: [to], subject: mail.subject, text: mail.text, html: mail.html, reply_to: env('MAIL_REPLY_TO') || undefined }),
  });
  return { ok: res.ok, detail: res.ok ? 'sent' : `HTTP ${res.status}` };
}

Deno.serve(async (request: Request) => {
  cors = corsHeaders(request, env('APP_ORIGIN'));
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const jwt = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!jwt) return json({ error: 'Sign in first.' }, 401);
  const body = await request.json().catch(() => ({}));
  const db = database(env);
  try {
    const info = await db.rpcAsUser('accident_share_info', { p_id: body.report_id }, jwt) as (ShareInfo & { claims_phone: string | null; claims_email: string | null; sent_today?: number }) | null;
    if (!info?.token) return json({ error: 'Report not found or its link has expired.' }, 404);
    if ((info.sent_today ?? 0) >= 10) return json({ error: 'You have sent this report many times today. Copy the link and send it yourself.' }, 429);
    const origin = linkOrigin(request.headers.get('origin'), env('PUBLIC_APP_URL'), env('APP_ORIGIN'));
    if (!/^https?:\/\//.test(origin)) return json({ error: 'PUBLIC_APP_URL is not set.' }, 500);
    const link = reportLink(origin, info.token);
    const phone = body.target === 'insurer' ? info.claims_phone : body.target === 'phone' ? String(body.phone ?? '') : null;
    const email = body.target === 'insurer' ? info.claims_email : body.target === 'email' ? String(body.email ?? '') : null;
    if (!phone && !email) return json({ error: body.target === 'insurer' ? 'We have no claims contact for your insurer yet. Send the link yourself or call them.' : 'Enter a phone number or an email.' }, 400);
    const results: { channel: string; ok: boolean; detail?: string }[] = [];
    if (phone) { const r = await sendSms(env, phone, accidentSms(info, link)); results.push({ channel: 'sms', ok: r.ok, detail: r.error }); }
    if (email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { const r = await sendEmail(email, accidentEmail(info, link)); results.push({ channel: 'email', ok: r.ok, detail: r.detail }); }
    for (const r of results.filter((x) => x.ok)) await db.rpcAsUser('record_accident_share', { p_id: body.report_id, p_to: body.target, p_channel: r.channel }, jwt);
    return json({ link, results, ok: results.some((r) => r.ok) });
  } catch (error) {
    if (error instanceof DbError && error.status === 401) return json({ error: 'Sign in first.' }, 401);
    console.error('accident-share failed', error);
    return json({ error: 'Could not send the report right now.' }, 500);
  }
});
