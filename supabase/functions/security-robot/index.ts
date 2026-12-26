// POST /functions/v1/security-robot: the monthly attack test (docs/SECURITY.md).
//  - From the database's timer (public.attack_test_due), once a month.
//  - From the Security center, by an administrator with the two-step code.
// Answers at once; the result appears in security_scans and, for each hole, as an
// alert. It attacks this project only.
import { database, DbError } from '../_shared/payments/db.ts';
import { corsHeaders, linkOrigin } from '../_shared/http/cors.ts';
import { internalCall } from '../_shared/http/internal.ts';
import { aiAttack, runAttacks, type Catalog, type Check } from '../_shared/siem/attack.ts';

const env = (name: string) => Deno.env.get(name);
declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

async function run(id: string) {
  const db = database(env);
  let close = async () => {};
  try {
    const catalog = (await db.rpcService('attack_test_catalog', {})) as Catalog;
    const target = { url: (env('SUPABASE_URL') ?? '').replace(/\/$/, ''), anon: env('SUPABASE_ANON_KEY') ?? '', service: env('SUPABASE_SERVICE_ROLE_KEY') ?? '', site: linkOrigin(null, env('PUBLIC_APP_URL'), env('APP_ORIGIN')) };
    const attacks = await runAttacks(target, catalog);
    close = attacks.close;
    const ai = await aiAttack(attacks.ai, attacks.checks, env);
    const checks: Check[] = [...attacks.checks, ...ai.checks];
    await db.rpcService('attack_test_finish', { p_id: id, p_checks: checks, p_summary: ai.summary, p_model: ai.model });
  } catch (e) {
    console.error('security-robot failed', e instanceof Error ? e.message : e);
    await db.rpcService('attack_test_finish', { p_id: id, p_checks: null, p_summary: null, p_model: null }).catch(() => null);
  } finally {
    await close().catch((e) => console.error('security-robot cleanup', e));
  }
}

Deno.serve(async (request: Request) => {
  const cors = corsHeaders(request, env('APP_ORIGIN'));
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const db = database(env);
  const jwt = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  try {
    const own = await internalCall(request, db);
    if (!own && !jwt) return json({ error: 'Forbidden' }, 403);
    const id = String(own ? await db.rpcService('attack_test_start', {}) : await db.rpcAsUser('attack_test_start', {}, jwt));
    const work = run(id);
    if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(work); else await work;
    return json({ id }, 202);
  } catch (e) {
    if (e instanceof DbError && e.message.startsWith('WAIT')) return json({ error: 'A test ran a few minutes ago. Try again in 10 minutes.' }, 429);
    if (e instanceof DbError && e.status < 500) return json({ error: 'Administrators only.' }, 403);
    console.error('security-robot', e);
    return json({ error: 'The test could not start. Try again.' }, 500);
  }
});
