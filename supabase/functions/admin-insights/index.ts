// POST /functions/v1/admin-insights  { days }   (an admin's JWT)
// Business findings for the analytics dashboard (Claude or rules).

import { database, DbError } from '../_shared/payments/db.ts';
import { insights } from '../_shared/insights/insights.ts';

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
    const analytics = await database(env).rpcAsUser('admin_analytics', { p_days: Number(days) || 30 }, userJwt);
    return json(await insights(env, analytics));
  } catch (error) {
    if (error instanceof DbError && error.message.includes('NOT_ALLOWED')) return json({ error: 'Admins only.' }, 403);
    console.error('admin-insights failed', error);
    return json({ error: 'Insights are unavailable right now.' }, 500);
  }
});
