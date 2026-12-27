// Text messages for SOS alerts. Web APIs only, so this runs in Edge
// Functions (Deno) and in Node tests.
//
// SMS_PROVIDER chooses how texts are sent; a comma list ("orange,twilio")
// tries each in order until one succeeds (Orange notes delivery issues to
// MTN numbers, so a second provider is a sensible fallback):
//   orange  Orange Developer "SMS" API (OAuth client credentials).
//           ORANGE_SMS_CLIENT_ID, ORANGE_SMS_CLIENT_SECRET,
//           ORANGE_SMS_SENDER (default tel:+2370000, Orange's Cameroon
//           sender address), optional ORANGE_SMS_SENDER_NAME (approved by
//           Orange, 11 characters max).
//   twilio  TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM.
//   africastalking  AT_USERNAME, AT_API_KEY, optional AT_SMS_SENDER (an
//           approved sender ID or short code); AT_ENV=sandbox for tests.
//   log     (default) nothing is sent; the message is written to the
//           function log. For local testing.

import type { Env, FetchLike } from '../payments/types.ts';

export interface SmsResult { ok: boolean; provider: string; error?: string }

export interface SosContext {
  user_name: string;
  latitude: number | null;
  longitude: number | null;
  created_at: string;
  contacts: { id: string; name: string; phone: string }[];
  user_phone?: string | null; language?: string; police?: { name: string; phone: string }[];
  ride: { pickup: string; destination: string; status: string; driver_name: string | null; vehicle: string | null; plate: string | null } | null;
}

/** Cameroon numbers to +237XXXXXXXXX; other international numbers kept; null if unusable. */
export function normalisePhone(raw: string, defaultCountry = '237'): string | null {
  const s = (raw ?? '').replace(/[\s.\-()]/g, '');
  if (/^\+\d{8,15}$/.test(s)) return s;
  if (/^00\d{8,15}$/.test(s)) return `+${s.slice(2)}`;
  if (defaultCountry === '237') {
    if (/^237[26]\d{8}$/.test(s)) return `+${s}`;
    if (/^[26]\d{8}$/.test(s)) return `+237${s}`;
  }
  return null;
}

const place = (a: string) => (a ?? '').split(',')[0].trim();

/** One text, kept under 300 characters (two SMS at most). The links are never cut:
 *  the details of the trip go first when it is too long. */
export function buildSosMessage(ctx: SosContext, emergencyNumber = '117', timezone = 'Africa/Douala', link: string | null = null, forPolice = false): string {
  const fr = ctx.language === 'fr';
  const name = forPolice ? ctx.user_name : (ctx.user_name ?? (fr ? 'Votre contact' : 'Your contact')).split(' ')[0];
  const time = new Date(ctx.created_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: timezone });
  const head = fr ? `MboaExpress SOS : ${name} a besoin d'aide (${time}).` : `MboaExpress SOS: ${name} needs help (${time}).`;
  const where = ctx.latitude != null && ctx.longitude != null ? `${fr ? 'Position :' : 'Location:'} https://maps.google.com/?q=${ctx.latitude},${ctx.longitude}` : fr ? 'Position inconnue.' : 'Location not shared.';
  const live = link ? `${fr ? 'En direct :' : 'Live:'} ${link}` : '';
  let trip = '';
  if (ctx.ride) {
    const vehicle = [ctx.ride.vehicle, ctx.ride.plate].filter(Boolean).join(' ');
    trip = `${fr ? 'Trajet' : 'Trip'} ${place(ctx.ride.pickup)} > ${place(ctx.ride.destination)}${vehicle ? `, ${vehicle}` : ''}${ctx.ride.driver_name ? `, ${fr ? 'chauffeur' : 'driver'} ${ctx.ride.driver_name.split(' ')[0]}` : ''}.`;
  }
  const end = forPolice ? (ctx.user_phone ? `Tel ${ctx.user_phone}.` : '')
    : fr ? (emergencyNumber ? `Appelez ${name}. Pas de réponse ? Police ${emergencyNumber}.` : `Appelez ${name}. Pas de réponse ? Appelez la police.`)
    : emergencyNumber ? `Call ${name}. No answer? Police ${emergencyNumber}.` : `Call ${name}. No answer? Call the police.`;
  const all = (t: string) => [head, where, live, t, end].filter(Boolean).join(' ');
  const room = 300 - all('').length - 1;
  if (trip.length > room) trip = room > 25 ? `${trip.slice(0, room - 3)}...` : '';
  return all(trip);
}

async function orange(env: Env, to: string, text: string, doFetch: FetchLike): Promise<SmsResult> {
  const id = env('ORANGE_SMS_CLIENT_ID');
  const secret = env('ORANGE_SMS_CLIENT_SECRET');
  const sender = env('ORANGE_SMS_SENDER') || 'tel:+2370000';
  if (!id || !secret) return { ok: false, provider: 'orange', error: 'Orange SMS is not configured' };
  const tokenRes = await doFetch('https://api.orange.com/oauth/v3/token', {
    method: 'POST',
    headers: { Authorization: `Basic ${btoa(`${id}:${secret}`)}`, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: 'grant_type=client_credentials',
  });
  if (!tokenRes.ok) return { ok: false, provider: 'orange', error: `token HTTP ${tokenRes.status}` };
  const { access_token } = await tokenRes.json();
  const senderAddress = sender.startsWith('tel:') ? sender : `tel:${sender}`;
  const body: Record<string, unknown> = {
    address: `tel:${to}`,
    senderAddress,
    outboundSMSTextMessage: { message: text },
  };
  const senderName = env('ORANGE_SMS_SENDER_NAME');
  if (senderName) body.senderName = senderName;
  const res = await doFetch(`https://api.orange.com/smsmessaging/v1/outbound/${encodeURIComponent(senderAddress)}/requests`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${access_token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ outboundSMSMessageRequest: body }),
  });
  return res.ok ? { ok: true, provider: 'orange' } : { ok: false, provider: 'orange', error: `send HTTP ${res.status}` };
}

async function twilio(env: Env, to: string, text: string, doFetch: FetchLike): Promise<SmsResult> {
  const sid = env('TWILIO_ACCOUNT_SID');
  const token = env('TWILIO_AUTH_TOKEN');
  const from = env('TWILIO_FROM');
  if (!sid || !token || !from) return { ok: false, provider: 'twilio', error: 'Twilio is not configured' };
  const res = await doFetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
    method: 'POST',
    headers: { Authorization: `Basic ${btoa(`${sid}:${token}`)}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ To: to, From: from, Body: text }).toString(),
  });
  return res.ok ? { ok: true, provider: 'twilio' } : { ok: false, provider: 'twilio', error: `send HTTP ${res.status}` };
}

async function africasTalking(env: Env, to: string, text: string, doFetch: FetchLike): Promise<SmsResult> {
  const username = env('AT_USERNAME'), apiKey = env('AT_API_KEY');
  if (!username || !apiKey) return { ok: false, provider: 'africastalking', error: 'not configured' };
  const host = env('AT_ENV') === 'sandbox' ? 'https://api.sandbox.africastalking.com' : 'https://api.africastalking.com';
  const form = new URLSearchParams({ username, to, message: text });
  const sender = env('AT_SMS_SENDER');
  if (sender) form.set('from', sender);
  const res = await doFetch(`${host}/version1/messaging`, {
    method: 'POST',
    headers: { apiKey, Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  });
  if (!res.ok) return { ok: false, provider: 'africastalking', error: `send HTTP ${res.status}` };
  const body = await res.json().catch(() => null);
  const status = body?.SMSMessageData?.Recipients?.[0]?.status;
  return status && !/success|sent|queued/i.test(String(status)) ? { ok: false, provider: 'africastalking', error: String(status).slice(0, 100) } : { ok: true, provider: 'africastalking' };
}

async function sendWith(provider: string, env: Env, to: string, text: string, doFetch: FetchLike): Promise<SmsResult> {
  try {
    if (provider === 'orange') return await orange(env, to, text, doFetch);
    if (provider === 'twilio') return await twilio(env, to, text, doFetch);
    if (provider === 'africastalking' || provider === 'at') return await africasTalking(env, to, text, doFetch);
    console.log(`[sms:log] to ${to.slice(0, 7)}•••• : ${text}`);
    return { ok: true, provider: 'log' };
  } catch (error) {
    return { ok: false, provider, error: error instanceof Error ? error.message.slice(0, 200) : 'send failed' };
  }
}

export async function sendSms(env: Env, rawTo: string, text: string, doFetch: FetchLike = fetch): Promise<SmsResult> {
  const providers = (env('SMS_PROVIDER') || 'log').toLowerCase().split(',').map((p) => p.trim()).filter(Boolean);
  const to = normalisePhone(rawTo);
  if (!to) return { ok: false, provider: providers[0], error: 'invalid phone number' };
  let last: SmsResult = { ok: false, provider: providers[0], error: 'no provider' };
  for (const provider of providers) {
    last = await sendWith(provider, env, to, text, doFetch);
    if (last.ok) return last;
  }
  return last;
}
