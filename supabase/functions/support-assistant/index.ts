// POST /functions/v1/support-assistant  { question, history, faqs, guide }   (a signed-in user's JWT)
// The "Chat with us" robot: answers from the help articles (Claude or rules)
// and says when a person should take over.

import { database, DbError } from '../_shared/payments/db.ts';
import { rulesSupport, supportAnswer, type ChatTurn, type Faq } from '../_shared/assist/assist.ts';
import { corsHeaders } from '../_shared/http/cors.ts';
import { helpNumbers } from '../_shared/emergency.ts';

const env = (name: string) => Deno.env.get(name);
let cors: Record<string, string> = {};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (request: Request) => {
  cors = corsHeaders(request, env('APP_ORIGIN'));
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const userJwt = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!userJwt) return json({ error: 'Sign in first.' }, 401);
  const body = await request.json().catch(() => ({}));
  const question = typeof body.question === 'string' ? body.question.trim() : '';
  if (!question) return json({ error: 'question required' }, 400);
  const faqs: Faq[] = Array.isArray(body.faqs) ? body.faqs.filter((f: Faq) => f && typeof f.q === 'string' && typeof f.a === 'string') : [];
  const history: ChatTurn[] = Array.isArray(body.history) ? body.history.filter((t: ChatTurn) => t && (t.from === 'me' || t.from === 'bot') && typeof t.text === 'string') : [];
  const home = await database(env).rpcService('home_country', {}).catch(() => null) as { emergency?: unknown } | null;
  const emergency = helpNumbers(home?.emergency);
  try {
    const allowance = await database(env).rpcAsUser('support_assist_allowance', {}, userJwt) as { role: string; allowed: boolean };
    if (!allowance.allowed) return json(rulesSupport(question, faqs, emergency));
    return json(await supportAnswer(env, { question, history, role: allowance.role, faqs, emergency, guide: body.guide === 'bato' ? 'bato' : 'awa' }));
  } catch (error) {
    if (error instanceof DbError && error.message.includes('NOT_ALLOWED')) return json({ error: 'Sign in first.' }, 401);
    console.error('support-assistant failed', error);
    return json(rulesSupport(question, faqs, emergency));
  }
});
