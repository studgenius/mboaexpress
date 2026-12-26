// Database side of the channel conversations (service role only), plus
// account creation for new numbers and the outbox sender.

import { helpNumbers } from '../emergency.ts';
import { sendTemplate } from './templates.ts';
import { useCurrency } from '../money.ts';
import type { Env, FetchLike } from '../payments/types.ts';
import { database } from '../payments/db.ts';
import { sendSms } from '../sms/sms.ts';
import { sendWhatsApp } from './whatsapp.ts';
import { converse, type Backend, type Channel, type ErrandBackend, type ErrandItem, type Place, type State, type Status, type VoiceBackend } from './conversation.ts';
import { parseList } from '../errands/ai.ts';

const PRIVACY_NOTICE_VERSION = '2026-12-6'; // keep in step with web/src/lib/auth.tsx

export interface Session { state: State; user_id: string | null; name: string | null; cities?: string | null; currency?: unknown; emergency?: unknown }

export function channelData(env: Env, channel: Channel, phone: string, doFetch: FetchLike = fetch) {
  const db = database(env, doFetch);
  const rpc = (fn: string, args: Record<string, unknown>) => db.rpcService(fn, args);

  const geocode = async (text: string): Promise<Place[]> => {
    const key = env('GOOGLE_MAPS_API_KEY');
    if (!key) return [];
    try {
      const country = env('CHANNEL_COUNTRY') || 'CM';
      const res = await doFetch(`https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(text)}&components=country:${country}&key=${key}`);
      const body = await res.json();
      return (body?.results ?? []).slice(0, 3).map((r: { formatted_address: string; geometry: { location: { lat: number; lng: number } } }) => ({
        name: r.formatted_address.split(',').slice(0, 2).join(','), lat: r.geometry.location.lat, lng: r.geometry.location.lng,
      }));
    } catch { return []; }
  };

  const backend: Backend & VoiceBackend & { session(): Promise<Session>; save(state: State): Promise<void> } = {
    session: async () => (await rpc('channel_session', { p_channel: channel, p_phone: phone })) as Session,
    save: async (state) => { await rpc('channel_save_session', { p_channel: channel, p_phone: phone, p_state: state }); },
    findPlaces: async (text) => {
      const rows = (await rpc('channel_find_place', { p_text: text, p_city: null })) as { name: string; city: string; lat: number; lng: number }[];
      if (rows?.length) return rows.map((r) => ({ name: `${r.name}, ${r.city}`, lat: r.lat, lng: r.lng }));
      return geocode(text);
    },
    quote: async (from, to) => (await rpc('channel_quote', { p_from_lat: from.lat, p_from_lng: from.lng, p_to_lat: to.lat, p_to_lng: to.lng })) as { distance_km: number; prices: Record<string, number>; busy_pct?: number },
    book: async (service, from, to) => (await rpc('channel_book', {
      p_channel: channel, p_phone: phone, p_service: service,
      p_pickup: from.name, p_pickup_lat: from.lat, p_pickup_lng: from.lng,
      p_destination: to.name, p_dest_lat: to.lat, p_dest_lng: to.lng, p_note: null,
    })) as { fare: number; pin: string | null },
    status: async () => (await rpc('channel_ride_status', { p_phone: phone })) as Status | null,
    cancel: async () => (await rpc('channel_cancel', { p_phone: phone })) as { cancelled: boolean; fee?: number },
    rebook: async () => (await rpc('channel_rebook', { p_phone: phone, p_channel: channel })) as { fare: number; pin: string | null; pickup: string; destination: string } | null,
    register: async (name, lang) => { await registerUser(env, phone, name, doFetch); await rpc('channel_set_language', { p_phone: phone, p_lang: lang }).catch(() => null); },
    callBack: async () => (await rpc('channel_call_back', { p_channel: channel, p_phone: phone })) === true,
    termsUrl: `${(env('PUBLIC_APP_URL') || 'https://mboaexpress.vercel.app').replace(/\/+$/, '')}/terms`,
    errands: errandBackend(),
  };
  return backend;

  function errandBackend(): ErrandBackend {
    return {
      parseList: async (text) => {
        const r = await parseList(env, { text }, doFetch);
        return { items: r.items, hint: r.hint };
      },
      catalog: async (kind) => (await rpc('channel_catalog', { p_kind: kind })) as { id: string; name: string; unit: string; price: number }[],
      quote: async (p) => (await rpc('channel_errand_quote', { p_phone: phone, p })) as Awaited<ReturnType<ErrandBackend['quote']>>,
      create: async (p) => (await rpc('channel_errand_create', { p_phone: phone, p_channel: channel, p })) as Awaited<ReturnType<ErrandBackend['create']>>,
      status: async () => (await rpc('channel_errand_status', { p_phone: phone })) as Awaited<ReturnType<ErrandBackend['status']>>,
      approve: async () => (await rpc('channel_errand_approve', { p_phone: phone })) as Awaited<ReturnType<ErrandBackend['approve']>>,
    };
  }
}

/** Creates a passenger account for a number that accepted the terms in the chat. */
export async function registerUser(env: Env, phone: string, name: string, doFetch: FetchLike = fetch) {
  const url = (env('SUPABASE_URL') ?? '').replace(/\/$/, '');
  const service = env('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const digits = phone.replace(/\D/g, '');
  const meta = { full_name: name, phone: `+${digits}`, role: 'customer', accepted_terms_version: PRIVACY_NOTICE_VERSION, signup_channel: 'messaging' };
  const create = (body: Record<string, unknown>) => doFetch(`${url}/auth/v1/admin/users`, {
    method: 'POST',
    headers: { apikey: service, Authorization: `Bearer ${service}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, user_metadata: meta }),
  });
  // The operator has already proven the number, so it is confirmed.
  let res = await create({ phone: `+${digits}`, phone_confirm: true });
  // Projects without phone sign-in: a placeholder address the user never sees.
  if (!res.ok) res = await create({ email: `p${digits}@phone.mboaexpress.invalid`, email_confirm: true });
  if (!res.ok) throw new Error(`REGISTER_FAILED ${res.status}`);
}

/** Sends waiting status messages (driver coming, arrived, finished...). */
export async function flushOutbox(env: Env, doFetch: FetchLike = fetch, limit = 50): Promise<{ sent: number; failed: number }> {
  const db = database(env, doFetch);
  const rows = (await db.rpcService('channel_outbox_take', { p_limit: limit })) as { id: number; channel: string; phone: string; body: string; late?: boolean }[];
  let sent = 0, failed = 0;
  for (const r of rows ?? []) {
    // A WhatsApp customer silent for a day: an approved template, else SMS.
    const viaTemplate = r.late ? await sendTemplate(env, r.phone, r.body, doFetch) : null;
    let result: { ok: boolean; error?: string } = viaTemplate?.ok ? viaTemplate : r.channel === 'whatsapp' ? await sendWhatsApp(env, r.phone, r.body, doFetch) : await sendSms(env, `+${r.phone.replace(/\D/g, '')}`, r.body, doFetch);
    // WhatsApp refuses free text a day after the customer's last message: a
    // PIN must still arrive, so it goes by SMS when a provider is connected.
    if (!result.ok && r.channel === 'whatsapp' && /orange|twilio|africastalking|\bat\b/i.test(env('SMS_PROVIDER') ?? '')) {
      const sms = await sendSms(env, `+${r.phone.replace(/\D/g, '')}`, r.body, doFetch);
      if (sms.ok) result = { ok: true };
    }
    if (result.ok) sent++; else failed++;
    await db.rpcService('channel_outbox_done', { p_id: r.id, p_ok: result.ok, p_error: result.ok ? null : (result as { error?: string }).error ?? 'failed' });
  }
  return { sent, failed };
}

/** One message in, one reply out, with the conversation state kept between messages. */
export async function handleMessage(env: Env, channel: Channel, phone: string, input: { text?: string; location?: { lat: number; lng: number; name?: string }; items?: ErrandItem[] }, opts: { messageId?: string; inbox?: boolean; reset?: boolean; doFetch?: FetchLike } = {}) {
  const data = channelData(env, channel, phone, opts.doFetch);
  const session = await data.session();
  useCurrency(session.currency);
  const state = (opts.reset ? {} : session.state ?? {}) as State & { lastId?: string };
  if (opts.messageId && state.lastId === opts.messageId) return null; // operator retry: already answered
  // A person of the team is answering in the shared inbox: the robot keeps quiet.
  if (opts.inbox && state.human && !/^(menu|robot|bot)$/i.test((input.text ?? '').trim())) { await data.save({ ...state, ...(opts.messageId ? { lastId: opts.messageId } : {}) } as State); return null; }
  const reply = await converse({ channel, registered: Boolean(session.user_id), name: session.name, state, input, backend: data, inbox: opts.inbox, emergency: session.emergency ? helpNumbers(session.emergency) : undefined, cities: session.cities });
  await data.save({ ...(reply.end ? { lang: reply.state.lang } : reply.state), ...(opts.messageId ? { lastId: opts.messageId } : {}) } as State);
  return reply;
}
