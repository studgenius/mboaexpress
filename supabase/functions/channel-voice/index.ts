// Phone line (Africa's Talking voice callback): keypad menu.
// 1 trip status · 2 book the last trip again · 3 cancel · 0 talk to the team · 9 emergency numbers.
// POST form: isActive, sessionId, callerNumber, dtmfDigits. URL: …/channel-voice?key=CHANNEL_WEBHOOK_SECRET
//   SUPPORT_PHONE_NUMBER  where 0 transfers the call (international format)

import { env, formBody, keyOk, text } from '../_shared/channels/http.ts';
import { channelData } from '../_shared/channels/backend.ts';
import { voiceMenu, voiceXml } from '../_shared/channels/conversation.ts';

Deno.serve(async (request: Request) => {
  if (request.method !== 'POST') return text('Method not allowed', 405);
  const url = new URL(request.url);
  if (!keyOk(url)) return text('Forbidden', 403);
  const f = await formBody(request);
  if (f.isActive === '0') return text('ok'); // end-of-call notification
  const caller = f.callerNumber ?? '';
  try {
    const data = channelData(env, 'voice', caller);
    const session = await data.session();
    const action = await voiceMenu(f.dtmfDigits || undefined, Boolean(session.user_id), data, env('SUPPORT_PHONE_NUMBER'));
    return text(voiceXml(action, url.toString()), 200, 'application/xml');
  } catch (e) {
    console.error('voice failed', e);
    return text(voiceXml({ say: 'Sorry, MboaExpress is unavailable. Please try again later.', hangup: true }, url.toString()), 200, 'application/xml');
  }
});
