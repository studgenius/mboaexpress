// Two small assistants, each Claude when ANTHROPIC_API_KEY is set and rules
// otherwise:
//  - supportAnswer: the "Chat with us" robot. Answers from the help articles;
//    hands over to a person when it cannot help or the matter is serious.
//  - assessSurveys: turns survey aggregates into findings and actions.

import type { Env, FetchLike } from '../payments/types.ts';
import { inLanguage } from './language.ts';
import { CAMEROON, helpLine, type HelpNumber } from '../emergency.ts';

export interface Faq { q: string; a: string }
export interface ChatTurn { from: 'me' | 'bot'; text: string }
export interface SupportReply { answer: string; handoff: boolean; source: 'ai' | 'faq' | 'none'; urgent: boolean }

const maskNumbers = (s: string) => s.replace(/\+?\d[\d\s.-]{7,}\d/g, '[number]');
const words = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').match(/[a-z0-9]{3,}/g) ?? [];
// Words people use for the same thing, in both languages.
const SAME: [RegExp, string][] = [[/^(voiture|vehicule|taxi|auto|vehicle|cars?)$/, 'vehicle'], [/^(oubli|perdu|perte|laisse|lost|left|forgot)/, 'lost'], [/^(sac|valise|telephone|objet|affaires|chose|quelque|something|item|bag|phone)s?$/, 'thing'], [/^(prix|tarif|cout|coute|combien|price|fare|cost|argent|money)s?$/, 'price'], [/^(rembours|refund)/, 'refund'], [/^(annul|cancel)/, 'cancel'], [/^(colis|paquet|parcel|package)s?$/, 'parcel'], [/^(chauffeur|conducteur|driver)s?$/, 'driver'], [/^(envo[iy]|send|expedi)/, 'send'], [/^(pay|paie|regle)/, 'pay']];
const one = (w: string) => SAME.find(([r]) => r.test(w))?.[1] ?? w;
const STOP = new Set(['the', 'and', 'for', 'you', 'your', 'how', 'what', 'can', 'does', 'with', 'this', 'that', 'les', 'des', 'est', 'pour', 'une', 'que', 'qui', 'mon', 'mes', 'comment', 'dans', 'pas', 'have', 'from', 'are', 'why', 'when', 'who', 'not', 'puis', 'fait', 'faire', 'vous', 'nous', 'sur', 'avec', 'son', 'ses', 'suis', 'quand', 'quoi', 'pourquoi']);
const URGENT = ['danger', 'attack', 'agress', 'weapon', 'arme', 'police', 'accident', 'kidnap', 'enlev', 'vol ', 'stolen', 'threat', 'menac', 'sos', 'help me', 'aidez', 'bless', 'injur', 'hurt', ' kill', ' gun ', 'knife', 'couteau', 'pistolet', ' tuer ', ' violé', ' violer', 'peligro', 'perigo', 'socorro', 'auxilio', 'ayudame', 'ayúdame'];
const HUMAN = ['agent', 'human', 'person', 'humain', 'quelqu', 'someone', 'conseiller', 'operator', 'speak to', 'parler'];

/** Picks the help article that shares the most meaningful words with the question. */
export function matchFaq(question: string, faqs: Faq[]): { faq: Faq; score: number } | null {
  const q = new Set(words(question).filter((w) => !STOP.has(w)).map(one));
  if (q.size === 0) return null;
  let best: { faq: Faq; score: number } | null = null;
  for (const f of faqs) {
    const qw = new Set(words(f.q).filter((w) => !STOP.has(w)).map(one));
    const aw = new Set(words(f.a).filter((w) => !STOP.has(w)).map(one));
    let score = 0;
    for (const w of q) {
      // Prefix match so "payment" meets "pay", "paid", "payer".
      const hit = (set: Set<string>) => [...set].some((x) => x === w || (w.length >= 4 && x.length >= 4 && (x.startsWith(w.slice(0, 4)) || w.startsWith(x.slice(0, 4)))));
      if (hit(qw)) score += 2; else if (hit(aw)) score += 1;
    }
    if (!best || score > best.score) best = { faq: f, score };
  }
  return best && best.score >= 2 ? best : null;
}

export function rulesSupport(question: string, faqs: Faq[], emergency: HelpNumber[] = CAMEROON): SupportReply {
  const low = ` ${question.toLowerCase()} `;
  if (URGENT.some((k) => low.includes(k))) {
    return { answer: `If you are in danger, call for help now${emergency.length ? ` (${helpLine(emergency)})` : ''}, then press SOS in the Safety center so our safety team gets your location. I am also passing this to a person on our team.`, handoff: true, source: 'faq', urgent: true };
  }
  if (HUMAN.some((k) => low.includes(k))) {
    return { answer: 'Of course. Tap “Talk to a person” and our team will reply in your Complaints page.', handoff: true, source: 'none', urgent: false };
  }
  const m = matchFaq(question, faqs);
  if (m) return { answer: m.faq.a, handoff: false, source: 'faq', urgent: false };
  return { answer: 'I am not sure I understood. Could you say it another way, with a word like “payment”, “driver”, “lost item” or “safety”? You can also talk to a person.', handoff: true, source: 'none', urgent: false };
}

export type GuideName = 'awa' | 'bato';
/** Awa (a woman) or Bato (a man), as the person chose. */
export const supportSystem = (guide: GuideName = 'awa') => `You are ${guide === 'bato' ? 'Bato, a man' : 'Awa, a woman'} (in French, agree words about yourself accordingly), the guide and support assistant of MboaExpress, an app for rides, deliveries, errands, shops, buses and parcels from abroad.
Answer in the language of the user's LAST message, whatever the language of the help articles or of earlier messages: French, English, Cameroonian Pidgin, Haitian or Antillean Creole, Spanish, Portuguese or any other language you write well. If you do not write it well, use simple French or English, whichever is closer. Use 1 to 4 short sentences, warm and plain. Never comment on the user's language or accent.
Use ONLY the help articles given; if they do not cover it, say so and offer a person. Never invent prices, refunds, policies or phone numbers.
Emergency numbers you may give: [EMERGENCY]. Never ask for a Mobile Money PIN, password, card number or SMS code, and tell the user never to share them.
Reply with JSON only: {"answer":"…","handoff":true|false,"urgent":true|false}. handoff=true when a person should follow up (refund, account problem, dispute, anything you cannot settle). urgent=true when someone may be in danger.`;

function extractText(body: unknown): string {
  const content = (body as { content?: { type: string; text?: string }[] })?.content ?? [];
  return content.filter((x) => x.type === 'text').map((x) => x.text ?? '').join('\n');
}

export function parseSupport(text: string): SupportReply | null {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const r = JSON.parse(m[0]);
    const answer = maskNumbers(String(r.answer ?? '')).trim().slice(0, 800);
    if (!answer) return null;
    return { answer, handoff: Boolean(r.handoff), urgent: Boolean(r.urgent), source: 'ai' };
  } catch { return null; }
}

export async function supportAnswer(env: Env, input: { question: string; history: ChatTurn[]; role: string; faqs: Faq[]; emergency?: HelpNumber[]; guide?: GuideName }, doFetch: FetchLike = fetch): Promise<SupportReply> {
  const question = input.question.slice(0, 1000);
  const faqs = input.faqs.slice(0, 30).map((f) => ({ q: String(f.q).slice(0, 200), a: String(f.a).slice(0, 800) }));
  const emergency = input.emergency ?? CAMEROON;
  const fallback = rulesSupport(question, faqs, emergency);
  if (fallback.urgent) return fallback; // never wait on a model for an emergency
  const key = env('ANTHROPIC_API_KEY');
  if (!key) return fallback;
  const model = env('ANTHROPIC_MODEL') || 'claude-sonnet-5-5';
  const history = input.history.slice(-8).map((t) => ({ role: t.from === 'me' ? 'user' : 'assistant', content: maskNumbers(String(t.text).slice(0, 600)) }));
  // The conversation must start with the user and alternate.
  while (history.length && history[0].role !== 'user') history.shift();
  const messages = [...history, { role: 'user', content: `Help articles (${({ driver: 'for drivers', partner: 'for shops', admin: 'for the MboaExpress team' } as Record<string, string>)[input.role] ?? 'for passengers'}):\n${JSON.stringify(faqs)}\n\nUser message: ${maskNumbers(question)}` }]
    .reduce<{ role: string; content: string }[]>((acc, m) => {
      if (acc.length && acc[acc.length - 1].role === m.role) acc[acc.length - 1].content += `\n${m.content}`; else acc.push({ ...m });
      return acc;
    }, []);
  try {
    const res = await doFetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model, max_tokens: 400, system: supportSystem(input.guide).replace('[EMERGENCY]', helpLine(emergency) || 'none, tell the user to call the emergency services of their country'), messages }),
    });
    if (!res.ok) throw new Error(`AI HTTP ${res.status}`);
    return parseSupport(extractText(await res.json())) ?? fallback;
  } catch (e) {
    console.error('support AI failed', e);
    return fallback;
  }
}

// ---------------------------------------------------------------------------
// Surveys
// ---------------------------------------------------------------------------
export interface SurveySummary {
  days: number; responses: number; nps: number | null;
  promoters: number; passives: number; detractors: number;
  by_role: Record<string, number>; averages: Record<string, number>;
  comments: { role: string; nps: number; text: string }[];
}
export interface Theme { id: string; label: string; mentions: number; negative: number; sample?: string }
export interface SurveyAssessment {
  headline: string;
  themes: Theme[];
  findings: string[];
  actions: { title: string; why: string; impact: 'high' | 'medium' | 'low' }[];
  model: string;
}

const THEMES: { id: string; label: string; keys: string[] }[] = [
  { id: 'price', label: 'Prices & fares', keys: ['price', 'prix', 'cher', 'expensive', 'fare', 'tarif', 'cost', 'coût'] },
  { id: 'wait', label: 'Waiting & availability', keys: ['wait', 'attente', 'attendre', 'late', 'retard', 'no driver', 'pas de chauffeur', 'long'] },
  { id: 'driver', label: 'Driver behaviour', keys: ['driver', 'chauffeur', 'rude', 'impoli', 'polite', 'gentil', 'conduite', 'driving'] },
  { id: 'safety', label: 'Safety', keys: ['safe', 'sécur', 'secur', 'danger', 'helmet', 'casque', 'peur', 'afraid'] },
  { id: 'payment', label: 'Payments', keys: ['momo', 'orange money', 'payment', 'paiement', 'wallet', 'card', 'carte', 'refund', 'rembours'] },
  { id: 'app', label: 'App & maps', keys: ['app', 'bug', 'map', 'carte', 'gps', 'slow', 'lent', 'crash', 'login', 'connexion'] },
  { id: 'vehicle', label: 'Vehicle condition', keys: ['car', 'voiture', 'clean', 'propre', 'sale', 'dirty', 'clim', 'air con', 'moto'] },
  { id: 'earnings', label: 'Driver earnings', keys: ['commission', 'earning', 'gain', 'revenu', 'pass', 'payout', 'virement'] },
];
const NEG = ['not', 'pas', 'never', 'jamais', 'bad', 'mauvais', 'too', 'trop', 'rude', 'late', 'retard', 'dirty', 'sale', 'slow', 'lent', 'expensive', 'cher', 'problem', 'problème', 'worst', 'nul'];
const LABELS: Record<string, string> = { ease: 'Ease of booking', safety: 'Feeling safe', price: 'Value for money', drivers: 'Drivers', payments: 'Payments', support: 'Support', earnings: 'Earnings', passengers: 'Passengers' };

export function themesOf(comments: SurveySummary['comments']): Theme[] {
  return THEMES.map((t) => {
    const hits = comments.filter((c) => t.keys.some((k) => c.text.toLowerCase().includes(k)));
    const negative = hits.filter((c) => c.nps <= 6 || NEG.some((k) => ` ${c.text.toLowerCase()} `.includes(` ${k}`))).length;
    return { id: t.id, label: t.label, mentions: hits.length, negative, sample: hits[0]?.text.slice(0, 160) };
  }).filter((t) => t.mentions > 0).sort((a, b) => b.negative - a.negative || b.mentions - a.mentions);
}

export function rulesAssess(s: SurveySummary): SurveyAssessment {
  const themes = themesOf(s.comments);
  if (s.responses === 0) return { headline: 'No survey answers yet in this period.', themes, findings: [], actions: [{ title: 'Invite riders and drivers to answer', why: 'Share the survey after completed trips to start collecting feedback.', impact: 'medium' }], model: 'rules' };
  const avg = Object.entries(s.averages).sort((a, b) => a[1] - b[1]);
  const findings: string[] = [];
  const nps = s.nps ?? 0;
  findings.push(`Net promoter score ${nps > 0 ? '+' : ''}${nps} from ${s.responses} answers (${s.promoters} promoters, ${s.detractors} detractors).`);
  if (avg[0]) findings.push(`Lowest-rated area: ${LABELS[avg[0][0]] ?? avg[0][0]} (${avg[0][1]}/5).`);
  if (avg.length > 1) { const top = avg[avg.length - 1]; findings.push(`Best-rated area: ${LABELS[top[0]] ?? top[0]} (${top[1]}/5).`); }
  if (themes[0]) findings.push(`Most mentioned in comments: ${themes[0].label.toLowerCase()} (${themes[0].mentions} comments, ${themes[0].negative} negative).`);
  const actions: SurveyAssessment['actions'] = [];
  for (const t of themes.filter((x) => x.negative > 0).slice(0, 3)) {
    const what: Record<string, string> = {
      price: 'Review fares at busy hours and make promotions easier to find', wait: 'Add drivers where and when riders wait the longest', driver: 'Coach drivers with repeated behaviour complaints',
      safety: 'Remind riders of PIN check, trip sharing and helmets', payment: 'Look into failed or slow mobile money payments', app: 'Fix the app problems riders name most',
      vehicle: 'Schedule vehicle condition checks for low-rated cars', earnings: 'Explain commission and passes better to drivers',
    };
    actions.push({ title: what[t.id] ?? `Improve ${t.label.toLowerCase()}`, why: `${t.negative} of ${t.mentions} comments about ${t.label.toLowerCase()} are negative.`, impact: t.negative >= 3 ? 'high' : 'medium' });
  }
  if (avg[0] && avg[0][1] < 3.5 && !actions.length) actions.push({ title: `Improve ${(LABELS[avg[0][0]] ?? avg[0][0]).toLowerCase()}`, why: `Rated ${avg[0][1]}/5 on average.`, impact: 'high' });
  if (s.detractors > s.promoters) actions.push({ title: 'Call back recent detractors', why: 'More people would not recommend us than would; a personal follow-up recovers many of them.', impact: 'high' });
  return {
    headline: nps >= 30 ? 'People like the service; a few areas hold the score back.' : nps >= 0 ? 'Mixed feedback: fix the most-mentioned problems first.' : 'More people would not recommend us than would: act on the top complaints.',
    themes, findings, actions: actions.slice(0, 5), model: 'rules',
  };
}

export const SURVEY_SYSTEM = `You analyse customer and driver surveys for MboaExpress, a ride-hailing service in Cameroon.
You get aggregates and anonymous comments (French or English). Reply with JSON only:
{"headline":"one sentence","findings":["3 to 5 short factual findings with numbers"],"actions":[{"title":"concrete improvement","why":"evidence from the data","impact":"high|medium|low"}]}
Base every point on the data given; do not invent numbers. At most 5 actions, most useful first. Write in English.`;

export async function assessSurveys(env: Env, s: SurveySummary, doFetch: FetchLike = fetch, lang?: unknown): Promise<SurveyAssessment> {
  const base = rulesAssess(s);
  const key = env('ANTHROPIC_API_KEY');
  if (!key || s.responses === 0) return base;
  const model = env('ANTHROPIC_MODEL') || 'claude-sonnet-5-5';
  try {
    const payload = { ...s, comments: s.comments.slice(0, 120).map((c) => ({ ...c, text: maskNumbers(c.text).slice(0, 500) })), themes: base.themes };
    const res = await doFetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model, max_tokens: 900, system: inLanguage(SURVEY_SYSTEM, lang), messages: [{ role: 'user', content: JSON.stringify(payload) }] }),
    });
    if (!res.ok) throw new Error(`AI HTTP ${res.status}`);
    const m = extractText(await res.json()).match(/\{[\s\S]*\}/);
    if (!m) return base;
    const r = JSON.parse(m[0]);
    const findings = Array.isArray(r.findings) ? r.findings.map((x: unknown) => String(x).slice(0, 240)).slice(0, 6) : base.findings;
    const actions = Array.isArray(r.actions) ? r.actions.slice(0, 5).map((a: Record<string, unknown>) => ({
      title: String(a.title ?? '').slice(0, 120), why: String(a.why ?? '').slice(0, 240),
      impact: (['high', 'medium', 'low'].includes(String(a.impact)) ? a.impact : 'medium') as 'high' | 'medium' | 'low',
    })).filter((a: { title: string }) => a.title) : base.actions;
    return { headline: String(r.headline ?? base.headline).slice(0, 200), themes: base.themes, findings, actions, model };
  } catch (e) {
    console.error('survey AI failed', e);
    return base;
  }
}
