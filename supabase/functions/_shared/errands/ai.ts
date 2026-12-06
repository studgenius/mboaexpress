// AI help for errands. Each part works without the AI where it can:
//  - parseList:      a shopping list (typed text, or a photo of a handwritten
//                    list) -> items { name, qty, unit }. Text has a rules
//                    fallback; a photo needs ANTHROPIC_API_KEY.
//  - transcribe:     a voice note -> text, through any OpenAI-compatible
//                    speech-to-text API (STT_API_KEY, STT_BASE_URL, STT_MODEL).
//                    Without a key it says so and the user types instead.
//  - movingEstimate: still images taken from a short video of each room ->
//                    furniture list and volume. Without the AI, a volume from
//                    the number of rooms.

import type { Env, FetchLike } from '../payments/types.ts';

export interface ListItem { name: string; qty: number; unit: string; note?: string }
export type ListHint = 'market' | 'gas' | 'water';
export interface ParsedList { items: ListItem[]; hint: ListHint; source: 'ai' | 'rules'; language: 'fr' | 'en' }
export interface MovingItem { name: string; qty: number; volume_m3: number }
export interface MovingEstimate { items: MovingItem[]; volume_m3: number; helpers: number; summary: string; source: 'ai' | 'rooms' }

const UNITS: Record<string, string> = {
  kg: 'kg', kilo: 'kg', kilos: 'kg', g: 'g', gr: 'g', grammes: 'g', l: 'litre', litre: 'litre', litres: 'litre', liter: 'litre', liters: 'litre',
  tas: 'tas', paquet: 'paquet', paquets: 'paquet', pack: 'pack', packs: 'pack', sac: 'sac', sacs: 'sac', bag: 'sac', bags: 'sac',
  bouteille: 'bouteille', bouteilles: 'bouteille', bottle: 'bouteille', bottles: 'bouteille', piece: 'pièce', pieces: 'pièce', 'pièce': 'pièce', 'pièces': 'pièce',
  boite: 'boîte', 'boîte': 'boîte', boites: 'boîte', 'boîtes': 'boîte', can: 'boîte', cans: 'boîte', regime: 'régime', 'régime': 'régime', regimes: 'régime',
  botte: 'botte', bottes: 'botte', bunch: 'botte', x: '',
};
const NUMBER_WORDS: Record<string, number> = {
  un: 1, une: 1, one: 1, a: 1, deux: 2, two: 2, trois: 3, three: 3, quatre: 4, four: 4, cinq: 5, five: 5, six: 6, sept: 7, seven: 7, huit: 8, eight: 8, dix: 10, ten: 10, douze: 12,
  demi: 0.5, half: 0.5,
};
const FR = /\b(de|des|du|la|le|et|kilo|tas|paquet|bouteille|huile|riz|tomates?|oignons?|pain|sucre|gaz|eau)\b/i;

export function listHint(text: string): ListHint {
  const t = text.toLowerCase();
  if (/\b(gaz|gas|bouteille de gaz|recharge)\b/.test(t)) return 'gas';
  if (/^\s*(eau|water)\b/.test(t) || /\b(eau minerale|eau minérale|bidon d'eau|pack d'eau|drinking water)\b/.test(t)) return 'water';
  return 'market';
}

/** "2 kg de riz, 1 L huile\n3 tas de tomates, pain" -> items. */
export function parseListRules(text: string): ListItem[] {
  const parts = text
    .replace(/\r/g, '')
    .split(/\n|,|;|\+|•|\s-\s|\s+et\s+|\s+and\s+/i)
    .map((s) => s.replace(/^[\s*–•-]+/, '').trim())
    .filter((s) => s.length >= 2);
  const items: ListItem[] = [];
  for (const raw of parts) {
    let s = raw.replace(/^\d+[.)]\s+/, '').trim(); // "1. riz" numbered lines
    let qty = 1, unit = '';
    // Leading quantity: "2", "2,5", "deux", "1/2"
    const lead = s.match(/^(\d+(?:[.,]\d+)?|\d+\/\d+|[a-zé]+)\s*(?:x\s*)?(.*)$/i);
    if (lead) {
      const n = lead[1].includes('/') ? Number(lead[1].split('/')[0]) / Number(lead[1].split('/')[1]) : Number(lead[1].replace(',', '.'));
      const word = NUMBER_WORDS[lead[1].toLowerCase()];
      if (Number.isFinite(n) && n > 0) { qty = n; s = lead[2]; } else if (word) { qty = word; s = lead[2]; }
    }
    // Unit right after the number: "2 kg de riz", "3 tas tomates"
    const u = s.match(/^([a-zéèêîû]+)\.?\s+(?:(?:de|d'|of)\s*)?(.+)$/i);
    if (u && UNITS[u[1].toLowerCase()] !== undefined) { unit = UNITS[u[1].toLowerCase()]; s = u[2]; }
    // Trailing quantity: "riz 2kg", "tomates x3"
    const trail = s.match(/^(.+?)\s+(?:x\s*)?(\d+(?:[.,]\d+)?)\s*([a-zé]+)?$/i);
    if (trail && qty === 1) {
      const n = Number(trail[2].replace(',', '.'));
      if (n > 0 && (!trail[3] || UNITS[trail[3].toLowerCase()] !== undefined)) { qty = n; unit = trail[3] ? UNITS[trail[3].toLowerCase()] : unit; s = trail[1]; }
    }
    s = s.replace(/^(de|d'|des|du|of)\s+/i, '').replace(/[.!?]+$/, '').trim();
    if (s.length < 2 || /^\d+$/.test(s)) continue;
    items.push({ name: s.charAt(0).toUpperCase() + s.slice(1, 80), qty: Math.min(Math.round(qty * 100) / 100, 999), unit });
    if (items.length >= 40) break;
  }
  return items;
}

const LIST_SYSTEM = `You read shopping lists for MboaExpress errands in Cameroon (markets, shops). The list may be typed, a transcribed voice note, or a photo of a handwritten list, in French, English, Pidgin or Camfranglais.
Return JSON only: {"items":[{"name":"…","qty":1,"unit":"…","note":"…"}],"hint":"market"|"gas"|"water","language":"fr"|"en"}.
- name: the product as a shopper would ask for it, in the list's language, capitalised, without the quantity (e.g. "Riz", "Huile Diamaor", "Tomates", "Cube Maggi").
- qty: a number (default 1). unit: kg, g, litre, tas, paquet, sac, bouteille, pièce, boîte, régime, botte, or "" if none.
- note: brand, size or preference only if written (e.g. "bien mûres", "petit format"); otherwise omit.
- hint: "gas" if it is a cooking-gas refill, "water" if it is only drinking water, else "market".
Ignore greetings, prices, phone numbers and anything that is not a product. At most 40 items. Never invent items that are not in the list.`;

function extractText(body: unknown): string {
  const content = (body as { content?: { type: string; text?: string }[] })?.content ?? [];
  return content.filter((x) => x.type === 'text').map((x) => x.text ?? '').join('\n');
}

export function cleanItems(raw: unknown): ListItem[] {
  if (!Array.isArray(raw)) return [];
  const out: ListItem[] = [];
  for (const r of raw.slice(0, 40)) {
    const name = String((r as ListItem)?.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (name.length < 2) continue;
    const qty = Number((r as ListItem)?.qty);
    const unitRaw = String((r as ListItem)?.unit ?? '').toLowerCase().trim();
    const note = String((r as ListItem)?.note ?? '').trim().slice(0, 120);
    out.push({ name, qty: Number.isFinite(qty) && qty > 0 ? Math.min(qty, 999) : 1, unit: UNITS[unitRaw] ?? unitRaw.slice(0, 20), ...(note ? { note } : {}) });
  }
  return out;
}

export function parseListJson(text: string): Omit<ParsedList, 'source'> | null {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const r = JSON.parse(m[0]);
    const items = cleanItems(r.items);
    const hint: ListHint = r.hint === 'gas' || r.hint === 'water' ? r.hint : 'market';
    return { items, hint, language: r.language === 'en' ? 'en' : 'fr' };
  } catch { return null; }
}

export async function parseList(env: Env, input: { text?: string; image?: { base64: string; mediaType: string } }, doFetch: FetchLike = fetch): Promise<ParsedList> {
  const text = (input.text ?? '').slice(0, 3000);
  const rules = (): ParsedList => ({ items: parseListRules(text), hint: listHint(text), source: 'rules', language: FR.test(text) || !text ? 'fr' : 'en' });
  const key = env('ANTHROPIC_API_KEY');
  if (!key) {
    if (input.image) throw new Error('AI_REQUIRED: reading a photo needs the AI; please type the list');
    return rules();
  }
  const content: unknown[] = [];
  if (input.image) content.push({ type: 'image', source: { type: 'base64', media_type: input.image.mediaType, data: input.image.base64 } });
  content.push({ type: 'text', text: input.image ? `Read this shopping list.${text ? ` The customer adds: ${text}` : ''}` : `Shopping list:\n${text}` });
  try {
    const res = await doFetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: env('ANTHROPIC_MODEL') || 'claude-sonnet-5-5', max_tokens: 1500, system: LIST_SYSTEM, messages: [{ role: 'user', content }] }),
    });
    if (!res.ok) throw new Error(`AI HTTP ${res.status}`);
    const parsed = parseListJson(extractText(await res.json()));
    if (parsed && parsed.items.length) return { ...parsed, source: 'ai' };
    if (input.image) return { items: [], hint: 'market', source: 'ai', language: 'fr' };
    return rules();
  } catch (e) {
    console.error('list AI failed', e);
    if (input.image) throw new Error('AI_UNAVAILABLE: could not read the photo; please type the list');
    return rules();
  }
}

// ---------------------------------------------------------------------------
// Voice notes
// ---------------------------------------------------------------------------
export function sttConfigured(env: Env): boolean { return Boolean(env('STT_API_KEY')); }

export async function transcribe(env: Env, audio: Uint8Array, mime: string, doFetch: FetchLike = fetch): Promise<string | null> {
  const key = env('STT_API_KEY');
  if (!key) return null;
  const base = (env('STT_BASE_URL') || 'https://api.openai.com/v1').replace(/\/$/, '');
  const ext = /ogg|opus/.test(mime) ? 'ogg' : /webm/.test(mime) ? 'webm' : /mp4|m4a|aac/.test(mime) ? 'm4a' : /mpeg|mp3/.test(mime) ? 'mp3' : /wav/.test(mime) ? 'wav' : 'ogg';
  const form = new FormData();
  form.append('file', new Blob([audio as Uint8Array<ArrayBuffer>], { type: mime || 'audio/ogg' }), `note.${ext}`);
  form.append('model', env('STT_MODEL') || 'whisper-1');
  if (env('STT_LANGUAGE')) form.append('language', env('STT_LANGUAGE')!);
  form.append('prompt', 'Liste de courses au Cameroun : riz, huile, tomates, plantain, cube Maggi, gaz, eau. Shopping list, Douala market.');
  const res = await doFetch(`${base}/audio/transcriptions`, { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form });
  if (!res.ok) throw new Error(`STT HTTP ${res.status}`);
  const body = await res.json().catch(() => null);
  const text = String(body?.text ?? '').trim();
  return text ? text.slice(0, 3000) : null;
}

// ---------------------------------------------------------------------------
// Moving
// ---------------------------------------------------------------------------
/** Typical volumes when no images can be read: studio 8 m³ … 4+ bedrooms 45 m³. */
export function roomsVolume(bedrooms: number, livingRooms = 1): MovingEstimate {
  const b = Math.max(0, Math.min(Math.round(bedrooms), 8));
  const volume = Math.round((b === 0 ? 8 : 6 + b * 9) + Math.max(0, livingRooms - 1) * 6);
  return { items: [], volume_m3: volume, helpers: volume <= 10 ? 2 : volume <= 25 ? 3 : 4, summary: `${b === 0 ? 'Studio' : `${b} bedroom${b > 1 ? 's' : ''}`}: about ${volume} m³ (typical volume, no photo check).`, source: 'rooms' };
}

const MOVING_SYSTEM = `You estimate house moves for MboaExpress in Cameroon from still images taken from a customer's video of each room.
List the furniture and boxes you can actually see (do not count the same item twice across images), with a typical volume in cubic metres for each, then the total.
Typical volumes: double bed 1.5, single bed 1.0, wardrobe 1.5–2.5, sofa 3-seat 2.0, armchair 0.8, dining table 1.0, chair 0.2, fridge 1.0, freezer 1.0, cooker 0.6, TV 0.3, washing machine 0.6, box 0.1, mattress 0.5.
Return JSON only: {"items":[{"name":"…","qty":1,"volume_m3":1.5}],"volume_m3":12.5,"helpers":2,"summary":"one sentence in the customer's language"}.
helpers: 2 up to 10 m³, 3 up to 25 m³, 4 above. Be conservative; never invent rooms you cannot see.`;

export function parseMovingJson(text: string): MovingEstimate | null {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const r = JSON.parse(m[0]);
    const items: MovingItem[] = (Array.isArray(r.items) ? r.items : []).slice(0, 60).map((x: MovingItem) => ({
      name: String(x?.name ?? '').trim().slice(0, 60), qty: Math.max(1, Math.min(Number(x?.qty) || 1, 99)), volume_m3: Math.max(0, Math.min(Number(x?.volume_m3) || 0, 20)),
    })).filter((x: MovingItem) => x.name);
    const summed = Math.round(items.reduce((s, x) => s + x.qty * x.volume_m3, 0) * 10) / 10;
    const volume = Math.max(0.5, Math.min(Number(r.volume_m3) || summed || 0.5, 80));
    const helpers = Math.max(1, Math.min(Number(r.helpers) || (volume <= 10 ? 2 : volume <= 25 ? 3 : 4), 8));
    return { items, volume_m3: Math.round(volume * 10) / 10, helpers, summary: String(r.summary ?? '').slice(0, 300), source: 'ai' };
  } catch { return null; }
}

export async function movingEstimate(env: Env, input: { frames: { base64: string; mediaType: string }[]; bedrooms?: number; notes?: string }, doFetch: FetchLike = fetch): Promise<MovingEstimate> {
  const fallback = () => roomsVolume(input.bedrooms ?? 1);
  const key = env('ANTHROPIC_API_KEY');
  const frames = input.frames.slice(0, 12);
  if (!key || frames.length === 0) return fallback();
  const content: unknown[] = frames.map((f) => ({ type: 'image', source: { type: 'base64', media_type: f.mediaType, data: f.base64 } }));
  content.push({ type: 'text', text: `${frames.length} images from the customer's video.${input.bedrooms != null ? ` They say: ${input.bedrooms} bedroom(s).` : ''}${input.notes ? ` Notes: ${input.notes.slice(0, 300)}` : ''}` });
  try {
    const res = await doFetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: env('ANTHROPIC_MODEL') || 'claude-sonnet-5-5', max_tokens: 1500, system: MOVING_SYSTEM, messages: [{ role: 'user', content }] }),
    });
    if (!res.ok) throw new Error(`AI HTTP ${res.status}`);
    return parseMovingJson(extractText(await res.json())) ?? fallback();
  } catch (e) {
    console.error('moving AI failed', e);
    return fallback();
  }
}
