// POST /functions/v1/payment-status  { reference }  (app polling, user JWT)
// Re-reads the status from the provider. Needed for providers whose
// callbacks are unsigned or not retried (MTN direct, Campay).

import { database } from '../_shared/payments/db.ts';
import { allProviders } from '../_shared/payments/providers.ts';
import { recheckAndSettle } from '../_shared/payments/settle.ts';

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
  const userJwt = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!userJwt) return json({ error: 'Sign in first.' }, 401);

  const { reference } = await request.json().catch(() => ({ reference: null }));
  if (typeof reference !== 'string') return json({ error: 'Missing reference' }, 400);

  const db = database(env);
  const attempt = await db.attemptForUser(reference, userJwt); // own attempts only
  if (!attempt) return json({ error: 'Payment not found' }, 404);

  try {
    const state = await recheckAndSettle(attempt, {
      adapters: allProviders(env),
      settle: (ref, success, amount, reason) =>
        db.rpcService('settle_payment', { p_reference: ref, p_success: success, p_amount: amount, p_reason: reason }),
    });
    return json({ reference, state });
  } catch (error) {
    console.error('payment-status failed', error);
    return json({ reference, state: 'pending' });
  }
});
