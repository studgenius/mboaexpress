// Sends waiting trip messages from channel_outbox (driver coming, arrived,
// trip finished) by WhatsApp or SMS. Run every minute with Supabase Cron, or
// call it after deploys. POST with the service role key, or ?key=CHANNEL_WEBHOOK_SECRET.

import { env, keyOk, text } from '../_shared/channels/http.ts';
import { flushOutbox } from '../_shared/channels/backend.ts';
import { database } from '../_shared/payments/db.ts';
import { sameSecret } from '../_shared/http/same.ts';
import { internalCall } from '../_shared/http/internal.ts';

Deno.serve(async (request: Request) => {
  const auth = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!keyOk(new URL(request.url)) && !sameSecret(auth, env('SUPABASE_SERVICE_ROLE_KEY')) && !(await internalCall(request, database(env)))) return text('Forbidden', 403);
  try {
    const r = await flushOutbox(env);
    return new Response(JSON.stringify(r), { headers: { 'Content-Type': 'application/json' } });
  } catch (e) {
    console.error('channel-notify failed', e);
    return text('error', 500);
  }
});
