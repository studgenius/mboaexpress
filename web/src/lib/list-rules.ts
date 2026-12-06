// Reads a typed shopping list in the browser ("2 kg de riz, 1 L huile").
// Same rules as supabase/functions/_shared/errands/ai.ts (keep in step):
// used when the assistant cannot be reached, so typed lists always work.

export interface ListItem { name: string; qty: number; unit: string; note?: string }
export type ListHint = 'market' | 'gas' | 'water';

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

