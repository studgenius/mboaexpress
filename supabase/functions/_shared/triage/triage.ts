// Complaint triage: what the complaint is about, how urgent, how the person
// feels, and who should handle it. Claude when ANTHROPIC_API_KEY is set,
// rules otherwise. It only suggests: a person decides any routing.

import type { Env, FetchLike } from '../payments/types.ts';
import { inLanguage } from '../assist/language.ts';

export interface ComplaintInput { category: string; subject: string; description: string; role?: string | null; has_trip?: boolean }
export interface Triage {
  category: string; nature: string; priority: 'low' | 'normal' | 'high' | 'urgent'; sentiment: 'calm' | 'upset' | 'angry' | 'distressed';
  summary: string; route: string; confidence: number; model: string;
}

export const ROUTES = ['support', 'safety_team', 'payments_team', 'driver_quality', 'compliance', 'police_report_advised'] as const;

const has = (t: string, words: string[]) => words.some((w) => t.includes(w));
const CRIME = ['vol ', 'volé', 'voler', 'robbery', 'robbed', 'stolen', 'arme', 'weapon', 'couteau', 'knife', 'agression', 'assault', 'attacked', 'viol', 'rape', 'kidnap', 'enlèvement'];
const SAFETY = ['danger', 'menace', 'threat', 'harcèlement', 'harass', 'accident', 'ivre', 'drunk', 'peur', 'scared', 'unsafe', 'touched', 'touché', 'blessé', 'injured', 'sos'];
const PAYMENT = ['payé', 'paid', 'rembours', 'refund', 'double', 'deux fois', 'twice', 'charged', 'débité', 'momo', 'orange money', 'argent', 'money', 'overcharg', 'trop cher', 'prix', 'fare', 'wallet', 'portefeuille'];
const DRIVER = ['impoli', 'rude', 'insult', 'vite', 'speed', 'dangereu', 'reckless', 'téléphone au volant', 'phone while', 'refus', 'refused', 'detour', 'détour', 'late', 'retard'];
const VEHICLE = ['sale', 'dirty', 'panne', 'broke', 'odeur', 'smell', 'clim', 'air con', 'pneu', 'tyre', 'wrong car', 'mauvaise voiture', 'plaque', 'plate'];
const LOST = ['oublié', 'forgot', 'lost', 'perdu', 'left my', 'laissé'];
const APP = ['app', 'bug', 'crash', 'connexion', 'login', 'sign in', 'mot de passe', 'password', 'code'];
const ANGRY = ['scandale', 'inadmissible', 'unacceptable', 'furious', 'furieux', 'honte', 'shame', 'never again', 'plus jamais', '!!!'];
const UPSET = ['déçu', 'disappointed', 'pas content', 'unhappy', 'mauvais', 'bad', 'problème', 'problem'];

export function rulesTriage(c: ComplaintInput): Triage {
  const t = ` ${c.subject} ${c.description} `.toLowerCase();
  const sentiment: Triage['sentiment'] = has(t, CRIME) || has(t, ['peur', 'scared', 'help', 'aide']) ? 'distressed' : has(t, ANGRY) ? 'angry' : has(t, UPSET) ? 'upset' : 'calm';
  let r: Omit<Triage, 'sentiment' | 'summary' | 'confidence' | 'model'>;
  if (has(t, CRIME)) r = { category: 'safety', nature: 'Possible crime (theft or assault)', priority: 'urgent', route: 'police_report_advised' };
  else if (has(t, SAFETY) || c.category === 'safety') r = { category: 'safety', nature: 'Safety concern', priority: has(t, ['accident', 'blessé', 'injured']) ? 'urgent' : 'high', route: 'safety_team' };
  else if (has(t, PAYMENT) || c.category === 'payment') r = { category: 'payment', nature: has(t, ['double', 'deux fois', 'twice']) ? 'Charged twice' : has(t, ['rembours', 'refund']) ? 'Refund request' : 'Fare or payment dispute', priority: 'high', route: 'payments_team' };
  else if (has(t, LOST)) r = { category: 'general', nature: 'Lost item', priority: 'high', route: 'support' };
  else if (has(t, DRIVER) || c.category === 'driver' || c.category === 'passenger') r = { category: c.category === 'passenger' ? 'passenger' : 'driver', nature: c.category === 'passenger' ? 'Passenger behaviour' : 'Driver behaviour or service', priority: 'normal', route: 'driver_quality' };
  else if (has(t, VEHICLE) || c.category === 'vehicle') r = { category: 'vehicle', nature: 'Vehicle condition or identity', priority: has(t, ['wrong car', 'mauvaise voiture', 'plaque', 'plate']) ? 'high' : 'normal', route: has(t, ['wrong car', 'mauvaise voiture']) ? 'safety_team' : 'driver_quality' };
  else if (c.category === 'account') r = { category: 'account', nature: 'Account or verification', priority: 'normal', route: 'compliance' };
  else if (c.category === 'rating') r = { category: 'rating', nature: 'Rating dispute', priority: 'low', route: 'driver_quality' };
  else if (has(t, APP)) r = { category: 'general', nature: 'App or sign-in problem', priority: 'low', route: 'support' };
  else r = { category: c.category || 'general', nature: 'General feedback', priority: 'normal', route: 'support' };
  if (sentiment === 'angry' && r.priority === 'normal') r.priority = 'high';
  const words = c.description.trim().split(/\s+/);
  const summary = `${r.nature}. ${words.slice(0, 28).join(' ')}${words.length > 28 ? '…' : ''}`.slice(0, 300);
  return { ...r, sentiment, summary, confidence: r.category === c.category ? 70 : 55, model: 'rules' };
}

export const SYSTEM = `You triage complaints for MboaExpress, a ride-hailing service in Cameroon (French and English).
Read the complaint and reply with JSON only:
{"category":"safety|payment|driver|passenger|vehicle|account|rating|general","nature":"short label, e.g. Charged twice","priority":"low|normal|high|urgent","sentiment":"calm|upset|angry|distressed","summary":"one neutral sentence in English","route":"support|safety_team|payments_team|driver_quality|compliance|police_report_advised","confidence":0-100}
Rules: urgent = risk to someone's safety now or a possible crime; police_report_advised only for a possible crime (theft, assault, weapon). Never invent facts. Do not copy phone numbers, card numbers or PINs into the summary.`;

export function parseTriage(text: string, model: string): Triage | null {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const r = JSON.parse(m[0]);
    const pick = <T extends string>(v: unknown, ok: readonly T[], d: T): T => (ok.includes(v as T) ? (v as T) : d);
    return {
      category: pick(r.category, ['safety', 'payment', 'driver', 'passenger', 'vehicle', 'account', 'rating', 'general'] as const, 'general'),
      nature: String(r.nature ?? 'General').slice(0, 80),
      priority: pick(r.priority, ['low', 'normal', 'high', 'urgent'] as const, 'normal'),
      sentiment: pick(r.sentiment, ['calm', 'upset', 'angry', 'distressed'] as const, 'calm'),
      summary: String(r.summary ?? '').replace(/\+?\d[\d\s]{7,}\d/g, '[number]').slice(0, 300),
      route: pick(r.route, ROUTES, 'support'),
      confidence: Math.max(0, Math.min(100, Math.round(Number(r.confidence) || 0))),
      model,
    };
  } catch { return null; }
}

export async function triage(env: Env, c: ComplaintInput, doFetch: FetchLike = fetch, lang?: unknown): Promise<Triage> {
  const key = env('ANTHROPIC_API_KEY');
  if (!key) return rulesTriage(c);
  const model = env('ANTHROPIC_MODEL') || 'claude-sonnet-5-5';
  try {
    const res = await doFetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model, max_tokens: 400, system: inLanguage(SYSTEM, lang), messages: [{ role: 'user', content: JSON.stringify({ chosen_category: c.category, subject: c.subject, description: c.description.slice(0, 3000), reporter: c.role ?? 'user' }) }] }),
    });
    if (!res.ok) throw new Error(`AI HTTP ${res.status}`);
    const body = await res.json();
    const text = (body?.content ?? []).filter((x: { type: string }) => x.type === 'text').map((x: { text: string }) => x.text).join('\n');
    return parseTriage(text, model) ?? rulesTriage(c);
  } catch (e) {
    console.error('triage AI failed', e);
    return rulesTriage(c);
  }
}
