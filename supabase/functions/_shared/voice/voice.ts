// Calls between passenger and driver. Web APIs only (Edge Functions + Node tests).
//
// VOICE_PROVIDER chooses how calls are made:
//   direct          (default) the app opens the phone's dialler with the other
//                   person's number. Works today, but numbers are visible.
//   africastalking  masked call through a local virtual number: Africa's
//                   Talking calls the user, then dials the other person, so
//                   neither sees the other's number. Needs AT_USERNAME,
//                   AT_API_KEY, AT_VOICE_NUMBER (+237...), and the number's
//                   callback URL set in the Africa's Talking dashboard to
//                   https://<project>.supabase.co/functions/v1/call-bridge?callback=<VOICE_CALLBACK_SECRET>
//                   (AT_ENV=sandbox uses the sandbox API).

import type { Env, FetchLike } from '../payments/types.ts';

export type VoiceMode = 'direct' | 'africastalking';

export function voiceMode(env: Env): VoiceMode {
  if ((env('VOICE_PROVIDER') ?? '').toLowerCase() !== 'africastalking') return 'direct';
  return env('AT_USERNAME') && env('AT_API_KEY') && env('AT_VOICE_NUMBER') && env('VOICE_CALLBACK_SECRET') ? 'africastalking' : 'direct';
}

/** Asks Africa's Talking to call `caller`; the session id comes back in the callback. */
export async function placeBridgedCall(env: Env, caller: string, sessionId: string, doFetch: FetchLike = fetch): Promise<{ ok: boolean; error?: string }> {
  const host = env('AT_ENV') === 'sandbox' ? 'https://voice.sandbox.africastalking.com' : 'https://voice.africastalking.com';
  const res = await doFetch(`${host}/call`, {
    method: 'POST',
    headers: { apiKey: env('AT_API_KEY') ?? '', Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ username: env('AT_USERNAME') ?? '', from: env('AT_VOICE_NUMBER') ?? '', to: caller, clientRequestId: sessionId }).toString(),
  });
  if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
  const data = await res.json().catch(() => ({}));
  const entry = (data?.entries ?? [])[0];
  if (data?.errorMessage && data.errorMessage !== 'None') return { ok: false, error: String(data.errorMessage) };
  if (entry && entry.status && !/queued/i.test(entry.status)) return { ok: false, error: String(entry.status) };
  return { ok: true };
}

const xmlEscape = (s: string) => s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c] as string));

/** Africa's Talking voice XML: a short message, then connect to the other person. */
export function bridgeXml(callee: string | null, calleeRole: 'driver' | 'passenger' | null = null): string {
  if (!callee) return '<?xml version="1.0" encoding="UTF-8"?><Response><Say>Sorry, this call is no longer available.</Say></Response>';
  const who = calleeRole === 'passenger' ? 'your passenger' : 'your driver';
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Say>MboaExpress. Connecting you to ${who}.</Say><Dial phoneNumbers="${xmlEscape(callee)}" record="false" sequential="true"/></Response>`;
}
