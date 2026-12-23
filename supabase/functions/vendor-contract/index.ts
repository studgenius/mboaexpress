// POST /functions/v1/vendor-contract   (an admin's JWT)
//   { vendor_id, instructions? } -> drafts a partnership contract (AI, or the
//   template) and saves it as a new draft version for the admin to review.
// The database checks the caller is an admin (vendor_contract_context).

import { loadCurrency } from '../_shared/money.ts';
import { database, DbError } from '../_shared/payments/db.ts';
import { corsHeaders } from '../_shared/http/cors.ts';
import { draftContract, type ContractContext } from '../_shared/partners/contract.ts';

const env = (name: string) => Deno.env.get(name);

Deno.serve(async (request: Request) => {
  const cors = corsHeaders(request, env('APP_ORIGIN'));
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const jwt = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!jwt) return json({ error: 'Sign in first.' }, 401);
  const body = await request.json().catch(() => ({}));
  if (typeof body.vendor_id !== 'string') return json({ error: 'vendor_id required' }, 400);
  const db = database(env);
  await loadCurrency(db);
  try {
    const ctx = await db.rpcAsUser('vendor_contract_context', { p_vendor: body.vendor_id }, jwt) as ContractContext;
    const draft = await draftContract(env, ctx, typeof body.instructions === 'string' ? body.instructions : undefined);
    const saved = await db.rpcAsUser('save_vendor_contract', { p_vendor: body.vendor_id, p_body: draft.body, p_terms: draft.terms, p_drafted_by: draft.drafted_by }, jwt) as { id: string; version: number };
    return json({ ...saved, drafted_by: draft.drafted_by });
  } catch (e) {
    if (e instanceof DbError) return json({ error: e.message.includes('NOT_ALLOWED') ? 'Admins only.' : e.message }, e.status === 401 ? 401 : 400);
    console.error('vendor-contract failed', e);
    return json({ error: 'Could not draft the contract.' }, 500);
  }
});
