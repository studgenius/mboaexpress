// POST /functions/v1/payment-collect  (called by the app with the user's JWT)
// Body: { purpose: 'wallet_topup' | 'ride', operator: 'mtn' | 'orange', phone,
//         amount?: number (top-ups), ride_id?: string (rides) }
// Starts a mobile-money collection with the first available provider.

import { database, DbError } from '../_shared/payments/db.ts';
import { allProviders } from '../_shared/payments/providers.ts';
import { collectWithFailover, providersFor } from '../_shared/payments/router.ts';
import type { Operator } from '../_shared/payments/types.ts';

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

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid JSON' }, 400);
  }

  const db = database(env);
  const operator = body.operator as Operator;

  // 1. Validate and record the attempt in the database, as the user.
  let started: { reference: string; amount: number; phone: string; demo: boolean };
  try {
    started = await db.rpcAsUser('start_payment', {
      p_purpose: body.purpose,
      p_operator: operator,
      p_phone: body.phone,
      p_amount: body.amount ?? null,
      p_ride_id: body.ride_id ?? null,
    }, userJwt);
  } catch (error) {
    const message = error instanceof DbError ? error.message : 'Could not start the payment.';
    return json({ error: message }, error instanceof DbError && error.status < 500 ? 400 : 500);
  }

  if (started.demo) return json({ reference: started.reference, state: 'success', demo: true });

  // 2. Ask a provider to collect, failing over in PAYMENT_PROVIDER_ORDER.
  const functionsUrl = `${(env('SUPABASE_URL') ?? '').replace(/\/$/, '')}/functions/v1`;
  const adapters = allProviders(env);
  try {
    const result = await collectWithFailover({
      reference: started.reference,
      amount: started.amount,
      phone: started.phone,
      operator,
      description: body.purpose === 'ride' ? 'MboaExpress ride' : 'MboaExpress wallet top-up',
      callbackUrl: '', // set per provider below
      returnUrl: `${env('APP_ORIGIN') ?? ''}/?payment=${started.reference}`,
    }, providersFor(operator, adapters, env).map((adapter) => ({
      ...adapter,
      collect: (req) => adapter.collect({ ...req, callbackUrl: `${functionsUrl}/payment-webhook?provider=${adapter.id}` }),
    })));

    await db.rpcService('payment_attempt_set_provider', {
      p_reference: started.reference,
      p_provider: result.provider,
      p_provider_reference: result.providerReference,
      p_provider_data: result.data ?? {},
    });
    if (result.errors.length) console.warn('payment-collect failover:', result.errors);

    return json({ reference: started.reference, state: 'pending', provider: result.provider, action: result.action });
  } catch (error) {
    console.error('payment-collect: all providers failed', error);
    await db.rpcService('settle_payment', {
      p_reference: started.reference, p_success: false, p_amount: null, p_reason: 'NO_PROVIDER_AVAILABLE',
    }).catch(() => undefined);
    return json({ error: operator === 'card' ? 'Card payment is not available right now (no card provider configured). Please pay another way.' : 'Mobile money is unavailable right now. Please try again or pay another way.' }, 502);
  }
});
