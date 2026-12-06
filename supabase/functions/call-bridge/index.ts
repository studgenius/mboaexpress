// POST /functions/v1/call-bridge  { ride_id }   (passenger's or driver's JWT)
//   -> { mode: 'direct', phone }   open the dialler (no voice provider yet)
//   -> { mode: 'bridge' }          the provider is calling the user now
// POST /functions/v1/call-bridge?callback=<secret>   (Africa's Talking)
//   -> voice XML that dials the other person for that session.
// The database decides who may call whom (call_context: active trips only).
// Deploy with --no-verify-jwt (the provider's callback has no JWT).

import { database, DbError } from '../_shared/payments/db.ts';
import { bridgeXml, placeBridgedCall, voiceMode } from '../_shared/voice/voice.ts';

const env = (name: string) => Deno.env.get(name);
const cors = {
  'Access-Control-Allow-Origin': env('APP_ORIGIN') ?? '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const xml = (body: string) => new Response(body, { headers: { 'Content-Type': 'application/xml' } });

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const url = new URL(request.url);
  const db = database(env);

  // Provider callback: the user answered, tell the provider whom to dial.
  if (url.searchParams.has('callback')) {
    const secret = env('VOICE_CALLBACK_SECRET');
    if (!secret || url.searchParams.get('callback') !== secret) return new Response('Forbidden', { status: 403 });
    const form = new URLSearchParams(await request.text());
    if (form.get('isActive') !== '1') return xml('<?xml version="1.0" encoding="UTF-8"?><Response/>');
    const session = form.get('clientRequestId') ?? '';
    if (!/^[0-9a-f-]{36}$/i.test(session)) return xml(bridgeXml(null));
    const number = await db.rpcService('call_session_number', { p_session: session }).catch(() => null) as string | null;
    return xml(bridgeXml(number));
  }

  const userJwt = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!userJwt) return json({ error: 'Sign in first.' }, 401);
  const { ride_id } = await request.json().catch(() => ({}));
  if (typeof ride_id !== 'string') return json({ error: 'ride_id required' }, 400);

  const mode = voiceMode(env);
  try {
    const ctx = await db.rpcAsUser('start_call_session', { p_ride: ride_id, p_provider: mode }, userJwt) as
      { session_id: string; caller_phone: string; callee_phone: string; callee_name: string };
    if (mode === 'direct') return json({ mode: 'direct', phone: ctx.callee_phone, name: ctx.callee_name });
    const placed = await placeBridgedCall(env, ctx.caller_phone, ctx.session_id);
    // Provider down: fall back to the dialler rather than leave the user stuck.
    if (!placed.ok) return json({ mode: 'direct', phone: ctx.callee_phone, name: ctx.callee_name, note: 'Masked calling is unavailable right now.' });
    return json({ mode: 'bridge', name: ctx.callee_name });
  } catch (error) {
    const msg = error instanceof DbError ? error.message : '';
    if (msg.includes('CALL_CLOSED')) return json({ error: 'Calls are only possible during the trip.' }, 409);
    if (msg.includes('RATE_LIMITED')) return json({ error: 'Too many calls. Please wait a few minutes.' }, 429);
    if (msg.includes('NO_PHONE')) return json({ error: 'No phone number on file for this trip.' }, 409);
    if (msg.includes('NOT_ALLOWED')) return json({ error: 'Not your trip.' }, 403);
    console.error('call-bridge failed', error);
    return json({ error: 'Could not start the call.' }, 500);
  }
});
