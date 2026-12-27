// POST /functions/v1/sos-notify  { alert_id }   (the alert owner's JWT)
// Texts the person's Ubuntu Circle (up to 5 contacts), and the nearest police stations
// that agreed to it in writing, once per SOS alert.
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
    const police = ctx.police ?? [];
    if (ctx.contacts.length === 0 && police.length === 0) return json({ sent: 0, contacts: 0, police: 0, reason: 'NO_CONTACTS' });

    const home = await db.rpcService('home_country', {}).catch(() => null) as { emergency?: unknown; timezone?: string } | null;
    const token = await db.rpcService('sos_link', { p_alert: alert_id }).catch(() => null) as string | null;
    const link = token ? `${(env('APP_ORIGIN') || 'https://mboaexpress.vercel.app').split(',')[0].trim().replace(/\/$/, '')}/?track=${token}` : null;
    const number = env('SOS_EMERGENCY_NUMBER') || policeNumber(helpNumbers(home?.emergency));
    // "log" writes the text in a journal and sends nothing: never say that someone was told.
    const send = async (phone: string, text: string) => { const r = await sendSms(env, phone, text); return { provider: r.provider, ok: r.ok && r.provider !== 'log', error: r.provider === 'log' ? 'No SMS service connected' : r.error ?? null }; };
    const text = buildSosMessage(ctx, number, home?.timezone, link);
    const forPolice = buildSosMessage(ctx, number, home?.timezone, link, true);
    const [family, stations] = await Promise.all([
      Promise.all(ctx.contacts.map(async (c) => ({ contact_id: c.id, contact_name: c.name, ...await send(c.phone, text) }))),
      Promise.all(police.map(async (p) => ({ name: p.name, ...await send(p.phone, forPolice) }))),
    ]);
    if (family.length) await db.rpcService('record_sos_notifications', { p_alert: alert_id, p_results: family });
    if (stations.length) await db.rpcService('record_sos_police', { p_alert: alert_id, p_results: stations });
    return json({ sent: family.filter((r) => r.ok).length, contacts: family.length, police: stations.filter((r) => r.ok).length });
  } catch (error) {
    console.error('sos-notify failed', error);
    return json({ error: 'Could not send the texts.' }, 500);
  }
});
