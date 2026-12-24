// WhatsApp Business (Meta Cloud API): webhook verification, signature check,
// reading incoming messages, sending text replies.
//   WHATSAPP_TOKEN            permanent access token of the system user
//   WHATSAPP_PHONE_NUMBER_ID  the business number's id
//   WHATSAPP_APP_SECRET       app secret, to check X-Hub-Signature-256
//   WHATSAPP_VERIFY_TOKEN     any secret string, typed again in Meta's webhook settings
//   WHATSAPP_API_VERSION      optional, default in templates.ts

import type { Env, FetchLike } from '../payments/types.ts';
import { verifyHmacHex } from '../payments/crypto.ts';
import { GRAPH_VERSION } from './templates.ts';
import { fetchWatiMedia, sendWati, usesWati } from './wati.ts';

export interface WaMedia { id: string; mime: string; caption?: string }
export interface WaMessage { id: string; from: string; text?: string; location?: { lat: number; lng: number; name?: string }; audio?: WaMedia; image?: WaMedia }

/** GET handshake: returns the challenge to echo, or null to refuse. */
export function verifyHandshake(url: URL, env: Env): string | null {
  const ok = url.searchParams.get('hub.mode') === 'subscribe' && Boolean(env('WHATSAPP_VERIFY_TOKEN'))
    && url.searchParams.get('hub.verify_token') === env('WHATSAPP_VERIFY_TOKEN');
  return ok ? url.searchParams.get('hub.challenge') ?? '' : null;
}

/** POST: the body must be signed with the app secret ("sha256=<hex>"). */
export async function verifySignature(rawBody: string, header: string | null, env: Env): Promise<boolean> {
  const secret = env('WHATSAPP_APP_SECRET');
  if (!secret || !header?.startsWith('sha256=')) return false;
  return verifyHmacHex(rawBody, header.slice(7), secret);
}

export function parseMessages(body: unknown): WaMessage[] {
  const out: WaMessage[] = [];
  const entries = (body as { entry?: { changes?: { value?: { messages?: Record<string, unknown>[] } }[] }[] })?.entry ?? [];
  for (const e of entries) for (const c of e.changes ?? []) for (const m of c.value?.messages ?? []) {
    const from = String(m.from ?? ''), id = String(m.id ?? '');
    if (!from || !id) continue;
    if (m.type === 'text') out.push({ id, from, text: String((m.text as { body?: string })?.body ?? '').slice(0, 1000) });
    else if (m.type === 'location') {
      const l = m.location as { latitude?: number; longitude?: number; name?: string; address?: string };
      if (typeof l?.latitude === 'number' && typeof l?.longitude === 'number') out.push({ id, from, location: { lat: l.latitude, lng: l.longitude, name: l.name || l.address } });
    } else if (m.type === 'interactive') {
      const i = m.interactive as { button_reply?: { id?: string }; list_reply?: { id?: string } };
      out.push({ id, from, text: String(i?.button_reply?.id ?? i?.list_reply?.id ?? '') });
    } else if (m.type === 'audio') {
      const a = m.audio as { id?: string; mime_type?: string };
      out.push(a?.id ? { id, from, audio: { id: String(a.id), mime: String(a.mime_type ?? 'audio/ogg') } } : { id, from, text: '' });
    } else if (m.type === 'image') {
      const im = m.image as { id?: string; mime_type?: string; caption?: string };
      out.push(im?.id ? { id, from, image: { id: String(im.id), mime: String(im.mime_type ?? 'image/jpeg'), caption: im.caption ? String(im.caption).slice(0, 500) : undefined } } : { id, from, text: '' });
    } else out.push({ id, from, text: '' }); // stickers, documents…: answered with the menu
  }
  return out;
}

export async function sendWhatsApp(env: Env, to: string, text: string, doFetch: FetchLike = fetch): Promise<{ ok: boolean; error?: string }> {
  if (usesWati(env)) return await sendWati(env, to, text, doFetch);
  const token = env('WHATSAPP_TOKEN'), phoneId = env('WHATSAPP_PHONE_NUMBER_ID');
  if (!token || !phoneId) { console.log(`[whatsapp:log] to ${to.slice(0, 6)}•••• : ${text}`); return { ok: true }; }
  const res = await doFetch(`https://graph.facebook.com/${env('WHATSAPP_API_VERSION') || GRAPH_VERSION}/${phoneId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', to: to.replace(/\D/g, ''), type: 'text', text: { body: text.slice(0, 4000), preview_url: false } }),
  });
  if (res.ok) return { ok: true };
  const err = await res.json().catch(() => null);
  return { ok: false, error: String(err?.error?.message ?? `HTTP ${res.status}`).slice(0, 200) };
}

/** Downloads a voice note or photo the customer sent (two calls: media URL, then the file). */
export async function fetchMedia(env: Env, mediaId: string, doFetch: FetchLike = fetch, maxBytes = 10 * 1024 * 1024): Promise<{ bytes: Uint8Array; mime: string } | null> {
  if (usesWati(env)) return await fetchWatiMedia(env, mediaId, doFetch, maxBytes);
  const token = env('WHATSAPP_TOKEN');
  if (!token) return null;
  const meta = await doFetch(`https://graph.facebook.com/${env('WHATSAPP_API_VERSION') || GRAPH_VERSION}/${encodeURIComponent(mediaId)}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!meta.ok) return null;
  const info = await meta.json().catch(() => null) as { url?: string; mime_type?: string; file_size?: number } | null;
  if (!info?.url || (info.file_size ?? 0) > maxBytes || !/^https:\/\/[^/]*(fbcdn|facebook|whatsapp)\.(net|com)\//.test(info.url)) return null;
  const file = await doFetch(info.url, { headers: { Authorization: `Bearer ${token}` } });
  if (!file.ok) return null;
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.byteLength > maxBytes) return null;
  return { bytes, mime: info.mime_type ?? 'application/octet-stream' };
}

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
