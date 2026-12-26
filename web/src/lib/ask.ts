// Opens the chat with Awa from anywhere, and answers from the help articles on the
// phone itself: for visitors, and when the network is down.
import type { Faq } from '@/lib/faqs';

export const OPEN_ASK = 'mbx:ask';
export const openAsk = () => window.dispatchEvent(new Event(OPEN_ASK));

const words = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[a-z0-9]{3,}/g) ?? [];
// Words people use for the same thing, in both languages.
const SAME: [RegExp, string][] = [[/^(voiture|vehicule|taxi|auto|vehicle|cars?)$/, 'vehicle'], [/^(oubli|perdu|perte|laisse|lost|left|forgot)/, 'lost'], [/^(sac|valise|telephone|objet|affaires|chose|quelque|something|item|bag|phone)s?$/, 'thing'], [/^(prix|tarif|cout|coute|combien|price|fare|cost|argent|money)s?$/, 'price'], [/^(rembours|refund)/, 'refund'], [/^(annul|cancel)/, 'cancel'], [/^(colis|paquet|parcel|package)s?$/, 'parcel'], [/^(chauffeur|conducteur|driver)s?$/, 'driver'], [/^(envo[iy]|send|expedi)/, 'send'], [/^(pay|paie|regle)/, 'pay']];
const one = (w: string) => SAME.find(([r]) => r.test(w))?.[1] ?? w;
const STOP = new Set(['the', 'and', 'for', 'you', 'your', 'how', 'what', 'can', 'does', 'with', 'this', 'that', 'have', 'from', 'are', 'why', 'when', 'who', 'not', 'les', 'des', 'est', 'pour', 'une', 'que', 'qui', 'mon', 'mes', 'comment', 'dans', 'pas', 'puis', 'fait', 'faire', 'vous', 'nous', 'sur', 'avec', 'son', 'ses', 'suis', 'quand', 'quoi', 'pourquoi']);
const URGENT = /danger|attack|agress|weapon|\barmes?\b|kidnap|enlev|stolen|threat|menac|\bsos\b|help me|aidez|bless|injur|\bhurt|accident|\bkill|\bgun\b|knife|couteau|pistolet|\btuer\b|\bviol(e|ee|er|ence)?\b|peligro|perigo|socorro|auxilio|ay[uú]dame|\bmurder/i;
export const isUrgent = (q: string) => URGENT.test(q);

/** The article that shares the most meaningful words with the question, if any does. */
export function closest(question: string, faqs: Faq[]): Faq | null {
  const q = [...new Set(words(question).filter((w) => !STOP.has(w)).map(one))];
  const near = (a: string, b: string) => a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b.slice(0, 5)) || b.startsWith(a.slice(0, 5))));
  let best: Faq | null = null, top = 1;
  for (const f of faqs) {
    const inQ = words(f.q).map(one), inA = words(f.a).map(one);
    const score = q.reduce((n, w) => n + (inQ.some((x) => near(x, w)) ? 2 : inA.some((x) => near(x, w)) ? 1 : 0), 0);
    if (score > top) { best = f; top = score; }
  }
  return best;
}
/** The most useful articles first: the server reads the first 30. */
export function byInterest(question: string, faqs: Faq[]): Faq[] {
  const first = closest(question, faqs);
  return first ? [first, ...faqs.filter((f) => f !== first)] : faqs;
}
