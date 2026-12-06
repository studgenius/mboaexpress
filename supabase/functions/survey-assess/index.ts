// POST /functions/v1/survey-assess  { days }   (an admin's JWT)
// Survey aggregates plus findings and improvement actions (Claude or rules).

import { database, DbError } from '../_shared/payments/db.ts';
import { assessSurveys, type SurveySummary } from '../_shared/assist/assist.ts';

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
  const { days } = await request.json().catch(() => ({}));
  try {
    const summary = await database(env).rpcAsUser('survey_summary', { p_days: Number(days) || 90 }, userJwt) as SurveySummary;
    return json({ summary, assessment: await assessSurveys(env, summary) });
  } catch (error) {
    if (error instanceof DbError && error.message.includes('NOT_ALLOWED')) return json({ error: 'Admins only.' }, 403);
    console.error('survey-assess failed', error);
    return json({ error: 'Survey analysis is unavailable right now.' }, 500);
  }
});
