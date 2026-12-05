// WhatsApp booking webhook (Meta Cloud API).
// GET  ?hub.mode=subscribe&hub.verify_token=…&hub.challenge=…  (Meta's handshake)
// POST signed message notifications -> conversation -> reply on WhatsApp.
// Deploy with --no-verify-jwt: Meta calls it, not a signed-in user.

import { env, text } from '../_shared/channels/http.ts';
import { parseMessages, sendWhatsApp, verifyHandshake, verifySignature } from '../_shared/channels/whatsapp.ts';
import { flushOutbox, handleMessage } from '../_shared/channels/backend.ts';

Deno.serve(async (request: Request) => {
  const url = new URL(request.url);
  if (request.method === 'GET') {
    const challenge = verifyHandshake(url, env);
    return challenge === null ? text('Forbidden', 403) : text(challenge);
  }
  if (request.method !== 'POST') return text('Method not allowed', 405);
  const raw = await request.text();
  if (!(await verifySignature(raw, request.headers.get('x-hub-signature-256'), env))) return text('Bad signature', 401);
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return text('Bad JSON', 400); }
  for (const m of parseMessages(body)) {
    try {
      const reply = await handleMessage(env, 'whatsapp', m.from, { text: m.text, location: m.location }, { messageId: m.id });
      if (reply) await sendWhatsApp(env, m.from, reply.text);
    } catch (e) {
      console.error('whatsapp message failed', e);
    }
  }
  flushOutbox(env).catch((e) => console.error('outbox', e));
  return text('ok'); // always 200 quickly, or Meta retries
});
