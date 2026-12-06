// POST /functions/v1/errand-assist   (a signed-in user's JWT)
//   { action: "parse", text?, image?: { base64, mediaType } }   -> { items, hint, source }
//   { action: "transcribe", audio: { base64, mediaType } }       -> { text } | { error, needsKey: true }
//   { action: "moving", frames: [{ base64, mediaType }], bedrooms?, notes? } -> MovingEstimate
// The AI only reads and suggests: prices, holds and charges are set by the database.

import { database, DbError } from '../_shared/payments/db.ts';
import { movingEstimate, parseList, roomsVolume, sttConfigured, transcribe } from '../_shared/errands/ai.ts';

const env = (name: string) => Deno.env.get(name);
// APP_ORIGIN may list several addresses, comma-separated
// (e.g. "https://mboaexpress.vercel.app,http://localhost:5173").
const ORIGINS = (env('APP_ORIGIN') ?? '*').split(',').map((o) => o.trim().replace(/\/$/, '')).filter(Boolean);
let cors: Record<string, string> = {};
const corsFor = (request: Request) => {
  const origin = request.headers.get('origin') ?? '';
  return {
    'Access-Control-Allow-Origin': ORIGINS.includes('*') ? '*' : ORIGINS.includes(origin) ? origin : ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const IMAGE = /^image\/(jpeg|png|webp|gif)$/;
const AUDIO = /^audio\/(ogg|webm|mp4|mpeg|mp3|wav|x-m4a|aac)(;.*)?$/;
const fromBase64 = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const b64Bytes = (b64: string) => Math.floor((b64.length * 3) / 4);

Deno.serve(async (request: Request) => {
  cors = corsFor(request);
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const jwt = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!jwt) return json({ error: 'Sign in first.' }, 401);
  const body = await request.json().catch(() => ({}));
  try {
    // A valid session is required (this also rejects the anon key).
    await database(env).rpcAsUser('errand_public_settings', {}, jwt);
  } catch (e) {
    return json({ error: e instanceof DbError ? 'Sign in first.' : 'Unavailable' }, 401);
  }

  try {
    if (body.action === 'parse') {
      const image = body.image && typeof body.image.base64 === 'string' && IMAGE.test(String(body.image.mediaType)) ? body.image : undefined;
      if (image && b64Bytes(image.base64) > 5 * 1024 * 1024) return json({ error: 'Photo too large (5 MB max).' }, 413);
      const text = typeof body.text === 'string' ? body.text : '';
      if (!image && !text.trim()) return json({ error: 'Type a list or add a photo.' }, 400);
      return json(await parseList(env, { text, image }));
    }
    if (body.action === 'transcribe') {
      if (!sttConfigured(env)) return json({ error: 'Voice notes are not switched on yet. Please type your list.', needsKey: true }, 501);
      const a = body.audio;
      if (!a || typeof a.base64 !== 'string' || !AUDIO.test(String(a.mediaType))) return json({ error: 'Unsupported audio.' }, 400);
      if (b64Bytes(a.base64) > 10 * 1024 * 1024) return json({ error: 'Voice note too long.' }, 413);
      const text = await transcribe(env, fromBase64(a.base64), String(a.mediaType).split(';')[0]);
      return text ? json({ text }) : json({ error: 'We could not hear the list. Please try again or type it.' }, 422);
    }
    if (body.action === 'moving') {
      const frames = (Array.isArray(body.frames) ? body.frames : [])
        .filter((f: { base64?: unknown; mediaType?: unknown }) => typeof f?.base64 === 'string' && IMAGE.test(String(f.mediaType)) && b64Bytes(f.base64 as string) <= 1.5 * 1024 * 1024)
        .slice(0, 12);
      const bedrooms = Number.isFinite(Number(body.bedrooms)) ? Number(body.bedrooms) : undefined;
      if (!frames.length) return json(roomsVolume(bedrooms ?? 1));
      return json(await movingEstimate(env, { frames, bedrooms, notes: typeof body.notes === 'string' ? body.notes : undefined }));
    }
    return json({ error: 'Unknown action' }, 400);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/^AI_(REQUIRED|UNAVAILABLE)/.test(msg)) return json({ error: msg.split(': ')[1] ?? 'Please type the list.' }, 422);
    console.error('errand-assist failed', e);
    return json({ error: 'Something went wrong. Please try again.' }, 500);
  }
});
