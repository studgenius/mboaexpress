// WhatsApp booking webhook (Meta Cloud API, or Wati with WHATSAPP_PROVIDER=wati).
// GET  ?hub.mode=subscribe&hub.verify_token=…&hub.challenge=…  (Meta's handshake)
// POST signed message notifications -> conversation -> reply on WhatsApp.
// Voice notes are transcribed (STT_API_KEY) and photos of shopping lists read
// by the AI (ANTHROPIC_API_KEY) before they reach the conversation.
// Deploy with --no-verify-jwt: Meta calls it, not a signed-in user.

import { env, keyOk, text } from '../_shared/channels/http.ts';
import { fetchMedia, parseMessages, sendWhatsApp, toBase64, verifyHandshake, verifySignature, type WaMessage } from '../_shared/channels/whatsapp.ts';
import { flushOutbox, handleMessage } from '../_shared/channels/backend.ts';
import { parseList, sttConfigured, transcribe } from '../_shared/errands/ai.ts';
import { parseWati, usesWati } from '../_shared/channels/wati.ts';
import type { ErrandItem } from '../_shared/channels/conversation.ts';

/** Turns a voice note or a photo into text or items; or a reply when it cannot. */
async function mediaInput(m: WaMessage): Promise<{ text?: string; items?: ErrandItem[]; reply?: string }> {
  if (m.audio) {
    if (!sttConfigured(env)) return { reply: 'Les notes vocales ne sont pas encore disponibles : écrivez votre liste, s’il vous plaît. / Voice notes are not available yet: please type your list.' };
    const file = await fetchMedia(env, m.audio.id);
    if (!file) return { reply: 'Note vocale illisible, réessayez ou écrivez la liste. / Could not open the voice note; please type the list.' };
    const said = await transcribe(env, file.bytes, file.mime).catch(() => null);
    return said ? { text: said } : { reply: 'Je n’ai pas compris la note vocale ; écrivez la liste, s’il vous plaît. / I could not understand the voice note; please type the list.' };
  }
  if (m.image) {
    const file = await fetchMedia(env, m.image.id, fetch, 5 * 1024 * 1024);
    if (!file || !/^image\/(jpeg|png|webp)$/.test(file.mime)) return { reply: 'Photo illisible ; écrivez la liste, s’il vous plaît. / Could not open the photo; please type the list.' };
    try {
      const r = await parseList(env, { text: m.image.caption, image: { base64: toBase64(file.bytes), mediaType: file.mime } });
      return r.items.length ? { items: r.items.map((i) => ({ ...i })) } : { reply: 'Je ne vois pas de liste sur cette photo. / I cannot see a list in this photo.' };
    } catch {
      return { reply: 'Je ne peux pas lire la photo pour le moment ; écrivez la liste, s’il vous plaît. / I cannot read photos right now; please type the list.' };
    }
  }
  return { text: m.text };
}

Deno.serve(async (request: Request) => {
  const url = new URL(request.url);
  const wati = usesWati(env);
  if (request.method === 'GET') {
    if (wati) return keyOk(url) ? text('ok') : text('Forbidden', 403);
    const challenge = verifyHandshake(url, env);
    return challenge === null ? text('Forbidden', 403) : text(challenge);
  }
  if (request.method !== 'POST') return text('Method not allowed', 405);
  const raw = await request.text();
  if (wati ? !keyOk(url) : !(await verifySignature(raw, request.headers.get('x-hub-signature-256'), env))) return text('Bad signature', 401);
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return text('Bad JSON', 400); }
  // Answer the operator at once, then work: a slow answer is sent again.
  const work = (async () => {
    for (const m of wati ? parseWati(body) : parseMessages(body)) {
      try {
        const media = m.audio || m.image ? await mediaInput(m) : { text: m.text };
        if (media.reply) { await sendWhatsApp(env, m.from, media.reply); continue; }
        const reply = await handleMessage(env, 'whatsapp', m.from, { text: media.text, location: m.location, items: media.items }, { messageId: m.id, inbox: wati });
        if (reply) await sendWhatsApp(env, m.from, reply.text);
      } catch (e) {
        console.error('whatsapp message failed', e);
      }
    }
    await flushOutbox(env).catch((e) => console.error('outbox', e));
  })();
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime;
  if (runtime) runtime.waitUntil(work); else await work;
  return text('ok'); // always 200 quickly, or Meta retries
});
