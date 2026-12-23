// WhatsApp through Wati (https://docs.wati.io), instead of Meta directly.
// Wati gives the team a shared inbox; the booking conversation stays ours.
//   WHATSAPP_PROVIDER=wati
//   WATI_API_URL    host of the Wati workspace, default https://live-mt-server.wati.io
//   WATI_API_TOKEN  token with the scope conversationsv3:*
// Webhook in Wati ("Message Received"):
//   https://<project>.supabase.co/functions/v1/channel-whatsapp?key=<CHANNEL_WEBHOOK_SECRET>
// Wati does not document a signature, so the address carries a secret.

import type { Env, FetchLike } from '../payments/types.ts';
import type { WaMessage } from './whatsapp.ts';

export const usesWati = (env: Env) => (env('WHATSAPP_PROVIDER') ?? '').toLowerCase() === 'wati';
const base = (env: Env) => (env('WATI_API_URL') || 'https://live-mt-server.wati.io').replace(/\/+$/, '');
const digits = (s: string) => s.replace(/\D/g, '');

const asObject = (v: unknown): Record<string, unknown> | null => {
  if (v && typeof v === 'object') return v as Record<string, unknown>;
  if (typeof v === 'string' && v.trim().startsWith('{')) { try { return JSON.parse(v) as Record<string, unknown>; } catch { return null; } }
  return null;
};
const num = (v: unknown): number | null => { const n = typeof v === 'string' ? Number(v) : v; return typeof n === 'number' && Number.isFinite(n) ? n : null; };

/** Wati documents the text message only; the other kinds are read with care. */
export function parseWati(body: unknown): WaMessage[] {
  const b = asObject(body);
  if (!b || b.eventType !== 'message' || b.owner === true) return [];
  const from = digits(String(b.waId ?? '')), id = String(b.whatsappMessageId ?? b.id ?? '');
  if (from.length < 8 || !id) return [];
  const type = String(b.type ?? 'text'), data = asObject(b.data), text = String(b.text ?? '').slice(0, 1000);
  if (type === 'location') {
    const src = data ?? asObject(b.text) ?? {}, inner = asObject(src.location) ?? src;
    let lat = num(inner.latitude ?? inner.lat), lng = num(inner.longitude ?? inner.lng ?? inner.lon);
    const pair = /(-?\d{1,3}\.\d+)\s*[,;]\s*(-?\d{1,3}\.\d+)/.exec(text);
    if ((lat === null || lng === null) && pair) { lat = Number(pair[1]); lng = Number(pair[2]); }
    if (lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return [{ id, from, location: { lat, lng, name: inner.name ? String(inner.name).slice(0, 80) : undefined } }];
    console.warn('wati location without coordinates; keys:', Object.keys(src).join(','));
    return [{ id, from, text: '' }];
  }
  if (type === 'voice' || type === 'audio') return [{ id, from, audio: { id: String(b.id ?? id), mime: String(data?.mimeType ?? data?.mime_type ?? 'audio/ogg') } }];
  if (type === 'image') return [{ id, from, image: { id: String(b.id ?? id), mime: String(data?.mimeType ?? data?.mime_type ?? 'image/jpeg'), caption: text || undefined } }];
  const reply = asObject(b.interactiveButtonReply) ?? asObject(b.buttonReply) ?? asObject(b.listReply);
  if (reply) return [{ id, from, text: String(reply.title ?? reply.text ?? reply.id ?? text).slice(0, 1000) }];
  return [{ id, from, text: type === 'text' || type === 'button' || type === 'interactive' ? text : '' }];
}

export async function sendWati(env: Env, to: string, text: string, doFetch: FetchLike = fetch): Promise<{ ok: boolean; error?: string }> {
  const token = env('WATI_API_TOKEN');
  if (!token) return { ok: false, error: 'WATI_API_TOKEN is not set' };
  const res = await doFetch(`${base(env)}/api/ext/v3/conversations/messages/text`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token.replace(/^Bearer\s+/i, '')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ target: digits(to), text: text.slice(0, 4000) }),
  });
  if (res.ok) return { ok: true };
  const err = await res.json().catch(() => null);
  return { ok: false, error: `Wati ${res.status}: ${String(err?.message ?? err?.error ?? '')}`.slice(0, 200) };
}

export async function fetchWatiMedia(env: Env, messageId: string, doFetch: FetchLike = fetch, maxBytes = 10 * 1024 * 1024): Promise<{ bytes: Uint8Array; mime: string } | null> {
  const token = env('WATI_API_TOKEN');
  if (!token) return null;
  const res = await doFetch(`${base(env)}/api/ext/v3/conversations/messages/file/${encodeURIComponent(messageId)}`, { headers: { Authorization: `Bearer ${token.replace(/^Bearer\s+/i, '')}` } });
  if (!res.ok || Number(res.headers.get('content-length') ?? 0) > maxBytes) return null;
  const bytes = new Uint8Array(await res.arrayBuffer());
  return bytes.byteLength > maxBytes ? null : { bytes, mime: (res.headers.get('content-type') ?? 'application/octet-stream').split(';')[0] };
}
