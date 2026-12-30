// POST /functions/v1/admin-insights  { days } or { summary }   (an admin's JWT)
// Business findings for the analytics dashboard (Claude or rules).

import { loadCurrency } from '../_shared/money.ts';
import { database, DbError } from '../_shared/payments/db.ts';
import { insights, subjectInsights } from '../_shared/insights/insights.ts';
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
  const { days, lang, summary } = await request.json().catch(() => ({}));
  try {
    if (summary && typeof summary === 'object') {
      // A subject of the observatory: totals already counted, checked again to be of an administrator.
      if ((await database(env).rpcAsUser('is_admin', {}, userJwt)) !== true) return json({ error: 'Admins only.' }, 403);
      if (JSON.stringify(summary).length > 24_000) return json({ error: 'Too large.' }, 413);
      return json(await subjectInsights(env, summary, fetch, lang));
    }
    await loadCurrency(database(env));
    const analytics = await database(env).rpcAsUser('admin_analytics', { p_days: Number(days) || 30 }, userJwt);
    return json(await insights(env, analytics, fetch, lang));
  } catch (error) {
    if (error instanceof DbError && error.message.includes('NOT_ALLOWED')) return json({ error: 'Admins only.' }, 403);
    console.error('admin-insights failed', error);
    return json({ error: 'Insights are unavailable right now.' }, 500);
  }
});
