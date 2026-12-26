// POST /functions/v1/sos-notify  { alert_id }   (the alert owner's JWT)
// Texts the person's Ubuntu Circle (up to 5 contacts) once per SOS alert.
// The database checks ownership and rate limits (claim_sos_alert).

import { database } from '../_shared/payments/db.ts';
import { buildSosMessage, sendSms, type SosContext } from '../_shared/sms/sms.ts';
import { corsHeaders } from '../_shared/http/cors.ts';
import { helpNumbers, policeNumber } from '../_shared/emergency.ts';

const env = (name: string) => Deno.env.get(name);
let cors: Record<string, string> = {};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (request: Request) => {
  cors = corsHeaders(request, env('APP_ORIGIN'));
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const userJwt = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!userJwt) return json({ error: 'Sign in first.' }, 401);
  const { alert_id } = await request.json().catch(() => ({}));
  if (typeof alert_id !== 'string') return json({ error: 'alert_id required' }, 400);

  const db = database(env);
  try {
    const claim = await db.rpcAsUser('claim_sos_alert', { p_alert: alert_id }, userJwt) as { ok: boolean; reason?: string };
    if (!claim?.ok) return json({ sent: 0, reason: claim?.reason ?? 'NOT_ALLOWED' }, claim?.reason === 'RATE_LIMITED' ? 429 : 409);

    const ctx = await db.rpcService('sos_notify_context', { p_alert: alert_id }) as SosContext | null;
    if (!ctx) return json({ sent: 0, reason: 'NOT_FOUND' }, 404);
    if (ctx.contacts.length === 0) return json({ sent: 0, contacts: 0, reason: 'NO_CONTACTS' });

    const home = await db.rpcService('home_country', {}).catch(() => null) as { emergency?: unknown; timezone?: string } | null;
    const text = buildSosMessage(ctx, env('SOS_EMERGENCY_NUMBER') || policeNumber(helpNumbers(home?.emergency)), home?.timezone);
    const results = await Promise.all(ctx.contacts.map(async (c) => {
      const r = await sendSms(env, c.phone, text);
      return { contact_id: c.id, contact_name: c.name, provider: r.provider, ok: r.ok, error: r.error ?? null };
    }));
    await db.rpcService('record_sos_notifications', { p_alert: alert_id, p_results: results });
    const sent = results.filter((r) => r.ok).length;
    return json({ sent, failed: results.length - sent, contacts: results.length, provider: results[0]?.provider });
  } catch (error) {
    console.error('sos-notify failed', error);
    return json({ error: 'Could not send the texts.' }, 500);
  }
});
