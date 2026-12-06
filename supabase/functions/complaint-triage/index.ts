// POST /functions/v1/complaint-triage  { complaint_id }   (the complainant's or an admin's JWT)
// Classifies a complaint and stores the result on it.

import { database, DbError } from '../_shared/payments/db.ts';
import { triage, type ComplaintInput } from '../_shared/triage/triage.ts';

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
  const { complaint_id } = await request.json().catch(() => ({}));
  if (typeof complaint_id !== 'string') return json({ error: 'complaint_id required' }, 400);
  const db = database(env);
  try {
    const c = await db.rpcAsUser('complaint_triage_context', { p_complaint: complaint_id }, userJwt) as ComplaintInput;
    const t = await triage(env, c);
    await db.rpcService('record_complaint_triage', { p_complaint: complaint_id, p_triage: t });
    return json(t);
  } catch (error) {
    if (error instanceof DbError && error.message.includes('NOT_ALLOWED')) return json({ error: 'Not your complaint.' }, 403);
    console.error('complaint-triage failed', error);
    return json({ error: 'Could not classify the complaint.' }, 500);
  }
});
