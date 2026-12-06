// USSD booking (Africa's Talking USSD callback, e.g. *384*123#).
// POST form: sessionId, serviceCode, phoneNumber, text ("1*Akwa*2", cumulative).
// URL: …/channel-ussd?key=CHANNEL_WEBHOOK_SECRET. Answer "CON …" to continue, "END …" to close.

import { env, formBody, keyOk, text } from '../_shared/channels/http.ts';
import { handleMessage } from '../_shared/channels/backend.ts';
import { ussdLatest, ussdScreen } from '../_shared/channels/conversation.ts';

Deno.serve(async (request: Request) => {
  if (request.method !== 'POST') return text('Method not allowed', 405);
  if (!keyOk(new URL(request.url))) return text('Forbidden', 403);
  const f = await formBody(request);
  if (!f.phoneNumber) return text('END Missing phone number');
  const typed = f.text ?? '';
  try {
    // A new session (empty text) starts at the menu.
    const reply = await handleMessage(env, 'ussd', f.phoneNumber, { text: ussdLatest(typed) }, { reset: typed === '' });
    return text(reply ? ussdScreen(reply) : 'END MboaExpress');
  } catch (e) {
    console.error('ussd failed', e);
    return text('END MboaExpress is unavailable. Please try again later.');
  }
});
