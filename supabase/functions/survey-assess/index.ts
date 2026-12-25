// POST /functions/v1/survey-assess  { days }   (an admin's JWT)
// Survey aggregates plus findings and improvement actions (Claude or rules).

import { database, DbError } from '../_shared/payments/db.ts';
import { assessSurveys, type SurveySummary } from '../_shared/assist/assist.ts';
import { corsHeaders } from '../_shared/http/cors.ts';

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
  const { days, lang } = await request.json().catch(() => ({}));
  try {
    const summary = await database(env).rpcAsUser('survey_summary', { p_days: Number(days) || 90 }, userJwt) as SurveySummary;
    return json({ summary, assessment: await assessSurveys(env, summary, fetch, lang) });
  } catch (error) {
    if (error instanceof DbError && error.message.includes('NOT_ALLOWED')) return json({ error: 'Admins only.' }, 403);
    console.error('survey-assess failed', error);
    return json({ error: 'Survey analysis is unavailable right now.' }, 500);
  }
});
