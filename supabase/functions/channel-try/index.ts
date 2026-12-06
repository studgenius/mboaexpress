// POST /functions/v1/channel-try  { text?, location? }   (a signed-in user's JWT)
// The in-app preview of the WhatsApp/SMS conversation, for the user's own
// phone number. Same logic and same prices as the real channels; the reply
// comes back here instead of by message.

import { database, DbError } from '../_shared/payments/db.ts';
import { handleMessage } from '../_shared/channels/backend.ts';

const env = (name: string) => Deno.env.get(name);
const cors = {
  'Access-Control-Allow-Origin': env('APP_ORIGIN') ?? '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const jwt = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!jwt) return json({ error: 'Sign in first.' }, 401);
  const body = await request.json().catch(() => ({}));
  try {
    const phone = await database(env).rpcAsUser('my_channel_phone', {}, jwt) as string | null;
    if (!phone) return json({ error: 'Add your phone number in your profile first.' }, 400);
    const loc = body.location && typeof body.location.lat === 'number' && typeof body.location.lng === 'number' ? { lat: body.location.lat, lng: body.location.lng, name: String(body.location.name ?? '').slice(0, 80) || undefined } : undefined;
    const reply = await handleMessage(env, 'sms', phone, { text: typeof body.text === 'string' ? body.text.slice(0, 500) : '', location: loc }, { reset: body.reset === true });
    return json({ text: reply?.text ?? '', end: reply?.end ?? false });
  } catch (error) {
    if (error instanceof DbError && error.status === 401) return json({ error: 'Sign in first.' }, 401);
    console.error('channel-try failed', error);
    return json({ error: 'The booking assistant is unavailable right now.' }, 500);
  }
});
