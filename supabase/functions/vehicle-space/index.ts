// Checks new vehicle models (passengers and suitcases). Called by the database
// only, when a driver has registered a model it does not know yet.
import { database } from '../_shared/payments/db.ts';
import { internalCall } from '../_shared/http/internal.ts';
import { assessSpace, type ModelRow } from '../_shared/vehicles/space.ts';

const env = (name: string) => Deno.env.get(name);

Deno.serve(async (request: Request) => {
  const db = database(env);
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!(await internalCall(request, db))) return json({ error: 'Forbidden' }, 403);
  if (!env('ANTHROPIC_API_KEY')) return json({ configured: false });
  try {
    const models = ((await db.rpcService('vehicle_models_to_check', { p_limit: 25 })) as ModelRow[]) ?? [];
    const rows = (await assessSpace(env, models)) ?? [];
    const saved = rows.length ? await db.rpcService('vehicle_models_save', { p_rows: rows }) : 0;
    return json({ asked: models.length, saved });
  } catch (e) {
    console.error('vehicle-space failed', e);
    return json({ error: 'failed' }, 500);
  }
});
