// SMS booking webhook (Africa's Talking "incoming messages" callback).
// POST form: from, to, text, id, date. URL: …/channel-sms?key=CHANNEL_WEBHOOK_SECRET
// The reply goes back by SMS (SMS_PROVIDER, e.g. africastalking).

import { env, formBody, keyOk, text } from '../_shared/channels/http.ts';
import { flushOutbox, handleMessage } from '../_shared/channels/backend.ts';
import { sendSms } from '../_shared/sms/sms.ts';

Deno.serve(async (request: Request) => {
  if (request.method !== 'POST') return text('Method not allowed', 405);
  if (!keyOk(new URL(request.url))) return text('Forbidden', 403);
  const f = await formBody(request);
  if (!f.from) return text('Missing sender', 400);
  try {
    const reply = await handleMessage(env, 'sms', f.from, { text: f.text ?? '' }, { messageId: f.id });
    if (reply) await sendSms(env, f.from, reply.text);
  } catch (e) {
    console.error('sms message failed', e);
  }
  flushOutbox(env).catch((e) => console.error('outbox', e));
  return text('ok');
});
