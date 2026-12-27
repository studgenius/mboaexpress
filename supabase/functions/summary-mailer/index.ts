// POST /functions/v1/summary-mailer
//  - Every minute, called by the database itself (timer mboa-send), or with
//    ?key=CHANNEL_WEBHOOK_SECRET or the service role key: sends the queued emails (order confirmations, trips
//    completed, errands delivered) and the waiting SMS / WhatsApp messages.
//  - From the app with the user's JWT and { kind: 'trip' | 'errand', id }:
//    "Email it to me" queues that summary and sends right away.
//  - From the app with { kind: 'rate', what: 'ride' | 'errand', id }: "Rate later" sends the questions as a link.
// Emails go through Resend (RESEND_API_KEY, MAIL_FROM); MAIL_PROVIDER=log
// prints them in the terminal for local development.

import { loadCurrency } from '../_shared/money.ts';
import { database, DbError } from '../_shared/payments/db.ts';
import { corsHeaders, appUrl } from '../_shared/http/cors.ts';
import { sameSecret } from '../_shared/http/same.ts';
import { internalCall } from '../_shared/http/internal.ts';
import { keyOk } from '../_shared/channels/http.ts';
import { flushOutbox } from '../_shared/channels/backend.ts';
import { confirmationEmail, mailConfigured, ratingEmail, sendMail, summaryEmail, type ConfirmationRow, type OutboxRow, type RatingRow } from '../_shared/summaries/email.ts';

const env = (name: string) => Deno.env.get(name);

async function flushEmails(limit = 20) {
  const db = database(env);
  await loadCurrency(db);
  if (!mailConfigured(env)) return { sent: 0, failed: 0, configured: false };
  const rows = (await db.rpcService('email_outbox_take', { p_limit: limit })) as (OutboxRow | ConfirmationRow | RatingRow)[];
  let sent = 0, failed = 0;
  for (const row of rows ?? []) {
    const base = (row.app_url || env('PUBLIC_APP_URL') || appUrl(env('APP_ORIGIN')) || '').replace(/\/$/, '');
    try {
      const type = 'type' in row ? row.type : 'summary';
      const r = await sendMail(env, row.to, type === 'confirmation' ? confirmationEmail(row as ConfirmationRow, base) : type === 'rating' ? ratingEmail(row as RatingRow, base) : summaryEmail(row as OutboxRow, base));
      await db.rpcService('email_outbox_done', { p_id: row.id, p_ok: r.ok, p_error: r.error ?? null, p_provider_id: r.id ?? null });
      if (r.ok) sent++; else failed++;
    } catch (e) {
      failed++;
      await db.rpcService('email_outbox_done', { p_id: row.id, p_ok: false, p_error: String(e).slice(0, 200), p_provider_id: null }).catch(() => null);
    }
  }
  return { sent, failed, configured: true };
}

Deno.serve(async (request: Request) => {
  const cors = corsHeaders(request, env('APP_ORIGIN'));
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const bearer = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  const service = env('SUPABASE_SERVICE_ROLE_KEY');

  // Scheduled run.
  if (keyOk(new URL(request.url)) || sameSecret(bearer, service) || (await internalCall(request, database(env)))) {
    try {
      const emails = await flushEmails(50);
      const messages = await flushOutbox(env).catch((e) => { console.error('outbox', e); return { sent: 0, failed: 0 }; });
      return json({ emails, messages });
    } catch (e) {
      console.error('summary-mailer failed', e);
      return json({ error: 'failed' }, 500);
    }
  }

  // "Email it to me" from the app.
  if (!bearer) return json({ error: 'Sign in first.' }, 401);
  const body = await request.json().catch(() => ({}));
  if (body.kind === 'rate') {
    if (!['ride', 'errand'].includes(body.what) || typeof body.id !== 'string') return json({ error: 'what and id required' }, 400);
    // No email service: say so, so that the app promises nothing.
    if (!mailConfigured(env)) return json({ queued: false });
    try {
      const r = await database(env).rpcAsUser('rate_later', { p_kind: body.what, p_id: body.id }, bearer) as { queued: boolean; email?: string };
      if (r.queued) await flushEmails(10).catch((e) => console.error('rate later', e));
      return json(r);
    } catch (e) { return json({ queued: false }, e instanceof DbError ? (e.status === 401 ? 401 : 400) : 500); }
  }
  if (!['trip', 'errand'].includes(body.kind) || typeof body.id !== 'string') return json({ error: 'kind and id required' }, 400);
  if (!mailConfigured(env)) return json({ error: 'Email is not set up yet on this server (RESEND_API_KEY, MAIL_FROM).' }, 503);
  try {
    const r = await database(env).rpcAsUser('request_summary_email', { p_kind: body.kind, p_id: body.id }, bearer) as { queued: boolean; email: string };
    const out = await flushEmails(10);
    return json({ ...r, sent: out.sent > 0 });
  } catch (e) {
    if (e instanceof DbError) {
      const m = e.message;
      const msg = m.startsWith('NO_EMAIL') ? 'Add an email address to your account first (Profile).'
        : m.startsWith('RATE_LIMITED') ? 'Too many emails asked for. Try again later.'
        : m.includes('NOT_ALLOWED') ? 'This is not your trip or order.' : m;
      return json({ error: msg }, e.status === 401 ? 401 : 400);
    }
    console.error('summary-mailer request failed', e);
    return json({ error: 'Could not send the email right now.' }, 500);
  }
});
