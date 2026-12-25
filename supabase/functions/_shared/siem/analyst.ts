// AI security analyst for the admin Security Center.
// Turns security_report() into a short, prioritised briefing. Only Web APIs
// are used, so this runs in Edge Functions (Deno) and in Node tests.
//
// Data minimisation (Law No. 2024/017): the report already holds counts and
// masked identities only; minimiseReport() also drops internal ids and
// anything that looks like an email, phone or long number before it leaves
// our infrastructure. Without ANTHROPIC_API_KEY a rule-based briefing is used.

import type { Env, FetchLike } from '../payments/types.ts';
import { inLanguage } from '../assist/language.ts';

export interface Priority {
  title: string;
  severity: 'critical' | 'high' | 'medium' | 'low';
  why: string;
  action: string;
}

export interface Briefing {
  summary: string;
  priorities: Priority[];
  model: string; // 'rules' when no AI was used
}

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
// deno-lint-ignore no-explicit-any
type Report = Record<string, any>;

const SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;

/** Removes ids and scrubs anything that still looks like personal data. */
export function minimiseReport(report: Report): Json {
  const scrub = (value: Json, key = ''): Json => {
    if (key === 'user_id' || key === 'id') return null;
    if (typeof value === 'string') {
      return value
        .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
        .replace(/\+?\d[\d\s-]{7,}\d/g, '[number]');
    }
    if (Array.isArray(value)) return value.map((item) => scrub(item));
    if (value && typeof value === 'object') {
      const out: { [key: string]: Json } = {};
      for (const [k, v] of Object.entries(value)) {
        const cleaned = scrub(v as Json, k);
        if (cleaned !== null || (k !== 'user_id' && k !== 'id')) out[k] = cleaned;
      }
      return out;
    }
    return value;
  };
  return scrub(report as Json);
}

export const SYSTEM_PROMPT = `You are the security analyst for MboaExpress, a ride-hailing and delivery platform in Cameroon (Douala pilot) that takes MTN Mobile Money, Orange Money, an in-app wallet and cash.
You receive a security report with counts and masked identities. Write for a busy non-technical administrator.
Focus on: fraud and scams against customers or drivers (Mobile Money PIN/OTP requests, shared numbers, fake bookings), payment integrity, protection of personal data under Cameroon's Law No. 2024/017, account security and risky configuration.
Rules: use only facts in the report; do not invent numbers; never ask for or reveal personal data; give concrete actions the admin can take in the app (isolate an account, resolve an event, turn a setting off, verify documents, notify the Authority).
Answer with JSON only, no markdown: {"summary": "3-5 sentences", "priorities": [{"title": "...", "severity": "critical|high|medium|low", "why": "...", "action": "..."}]} with at most 5 priorities, most urgent first.`;

/** Rule-based briefing, used without an API key or if the AI call fails. */
export function ruleBasedBriefing(report: Report): Briefing {
  const score = Number(report.score ?? 100);
  const items: Array<{ severity: string; description: string; action?: string | null; occurrences?: number }> =
    Array.isArray(report.open_items) ? report.open_items : [];
  const payments = report.payments ?? {};
  const privacy = report.privacy ?? {};

  const priorities: Priority[] = items.slice(0, 5).map((item) => ({
    title: item.description.length > 70 ? `${item.description.slice(0, 67)}...` : item.description,
    severity: (SEVERITIES as readonly string[]).includes(item.severity) ? (item.severity as Priority['severity']) : 'medium',
    why: (item.occurrences ?? 1) > 1 ? `Seen ${item.occurrences} times.` : 'Detected automatically.',
    action: item.action ?? 'Review the event and resolve it once handled.',
  }));

  const level = score >= 90 ? 'good' : score >= 70 ? 'fair' : score >= 50 ? 'weak' : 'critical';
  const parts = [
    `Security score is ${score}/100 (${level}) with ${report.events?.open ?? items.length} open issue(s).`,
  ];
  if (payments.attempts) {
    parts.push(`Mobile money: ${payments.attempts} payment attempts, ${payments.success_rate_pct ?? 'n/a'}% success, ${payments.pending ?? 0} still pending.`);
  }
  if (privacy.overdue_deletions || privacy.open_incidents) {
    parts.push(`Data protection: ${privacy.overdue_deletions ?? 0} overdue deletion(s) and ${privacy.open_incidents ?? 0} incident(s) not yet reported.`);
  }
  if (report.access?.demo_topups_on) parts.push('Demo wallet top-ups are switched on and must be turned off before launch.');
  if (priorities.length === 0) parts.push('No open issues need action right now.');
  return { summary: parts.join(' '), priorities, model: 'rules' };
}

/** Reads the model's JSON answer; tolerant of code fences or extra text. */
export function parseBriefing(text: string, model: string): Briefing | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const raw = JSON.parse(text.slice(start, end + 1));
    if (typeof raw.summary !== 'string') return null;
    const priorities: Priority[] = (Array.isArray(raw.priorities) ? raw.priorities : [])
      .filter((p: Report) => p && typeof p.title === 'string')
      .slice(0, 5)
      .map((p: Report) => ({
        title: String(p.title).slice(0, 120),
        severity: (SEVERITIES as readonly string[]).includes(p.severity) ? p.severity : 'medium',
        why: String(p.why ?? '').slice(0, 400),
        action: String(p.action ?? '').slice(0, 400),
      }));
    return { summary: raw.summary.slice(0, 2000), priorities, model };
  } catch {
    return null;
  }
}

/** Asks Claude for a briefing; falls back to rules on any problem. */
export async function analyse(report: Report, env: Env, doFetch: FetchLike = fetch, lang?: unknown): Promise<Briefing> {
  const key = env('ANTHROPIC_API_KEY');
  if (!key) return ruleBasedBriefing(report);
  const model = env('ANTHROPIC_MODEL') || 'claude-sonnet-5-5';
  try {
    const response = await doFetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model,
        max_tokens: 1200,
        system: inLanguage(SYSTEM_PROMPT, lang),
        messages: [{ role: 'user', content: `Security report:\n${JSON.stringify(minimiseReport(report))}` }],
      }),
    });
    if (!response.ok) throw new Error(`AI HTTP ${response.status}`);
    const body = await response.json();
    const text = (body?.content ?? []).filter((c: Report) => c.type === 'text').map((c: Report) => c.text).join('\n');
    return parseBriefing(text, model) ?? ruleBasedBriefing(report);
  } catch (error) {
    console.error('siem analyst AI call failed', error);
    return ruleBasedBriefing(report);
  }
}
