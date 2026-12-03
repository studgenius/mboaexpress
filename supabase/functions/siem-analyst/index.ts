// POST /functions/v1/siem-analyst  { days?: number }   (admin JWT)
// Runs a fresh scan, builds the security report as the signed-in admin
// (so the database checks the admin role), asks the AI analyst for a
// briefing and stores it in security_scans.

import { database, DbError } from '../_shared/payments/db.ts';
import { analyse } from '../_shared/siem/analyst.ts';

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

  const { days } = await request.json().catch(() => ({ days: 7 }));
  const db = database(env);
  try {
    // Both calls run as the admin: non-admins are refused by the database.
    await db.rpcAsUser('run_security_scan', {}, userJwt);
    const report = await db.rpcAsUser('security_report', { p_days: Number(days) || 7 }, userJwt);
    const briefing = await analyse(report, env);
    const id = await db.rpcService('record_ai_analysis', {
      p_summary: briefing.summary,
      p_model: briefing.model,
      p_findings: briefing.priorities,
    });
    return json({ id, ...briefing, report });
  } catch (error) {
    if (error instanceof DbError && (error.status === 401 || error.status === 403 || /NOT_ALLOWED/.test(error.message))) {
      return json({ error: 'Administrators only.' }, 403);
    }
    console.error('siem-analyst failed', error);
    return json({ error: 'Analysis failed. Try again.' }, 500);
  }
});
