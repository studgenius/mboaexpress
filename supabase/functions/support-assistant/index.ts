// POST /functions/v1/support-assistant  { question, history, faqs }   (a signed-in user's JWT)
// The "Chat with us" robot: answers from the help articles (Claude or rules)
// and says when a person should take over.

import { database, DbError } from '../_shared/payments/db.ts';
import { rulesSupport, supportAnswer, type ChatTurn, type Faq } from '../_shared/assist/assist.ts';

const env = (name: string) => Deno.env.get(name);
const cors = {
  'Access-Control-Allow-Origin': env('APP_ORIGIN') ?? '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const userJwt = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!userJwt) return json({ error: 'Sign in first.' }, 401);
  const body = await request.json().catch(() => ({}));
  const question = typeof body.question === 'string' ? body.question.trim() : '';
  if (!question) return json({ error: 'question required' }, 400);
  const faqs: Faq[] = Array.isArray(body.faqs) ? body.faqs.filter((f: Faq) => f && typeof f.q === 'string' && typeof f.a === 'string') : [];
  const history: ChatTurn[] = Array.isArray(body.history) ? body.history.filter((t: ChatTurn) => t && (t.from === 'me' || t.from === 'bot') && typeof t.text === 'string') : [];
  try {
    const allowance = await database(env).rpcAsUser('support_assist_allowance', {}, userJwt) as { role: string; allowed: boolean };
    if (!allowance.allowed) return json(rulesSupport(question, faqs));
    return json(await supportAnswer(env, { question, history, role: allowance.role, faqs }));
  } catch (error) {
    if (error instanceof DbError && error.message.includes('NOT_ALLOWED')) return json({ error: 'Sign in first.' }, 401);
    console.error('support-assistant failed', error);
    return json(rulesSupport(question, faqs));
  }
});
