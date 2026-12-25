// POST /functions/v1/payment-collect  (called by the app with the user's JWT)
// Body: { purpose: 'wallet_topup' | 'ride' | 'gift_topup', operator: 'mtn' | 'orange' | 'card', phone,
//         amount?: number (top-ups), ride_id?: string (rides), gift_id?: string (gifts) }
// Starts a mobile-money collection with the first available provider.

import { database, DbError } from '../_shared/payments/db.ts';
import { allProviders } from '../_shared/payments/providers.ts';
import { collectWithFailover, providersFor } from '../_shared/payments/router.ts';
import { UncertainError, type Operator } from '../_shared/payments/types.ts';
import { appUrl, corsHeaders } from '../_shared/http/cors.ts';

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

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Invalid JSON' }, 400);
  }

  // Which ways to pay work here: the app does not offer the others.
  if (body.purpose === 'methods') {
    const adapters = allProviders(env);
    return json({ methods: (['mtn', 'orange', 'card'] as Operator[]).filter((o) => providersFor(o, adapters, env).length > 0) });
  }

  const db = database(env);
  const operator = body.operator as Operator;

  // 1. Validate and record the attempt in the database, as the user.
  let started: { reference: string; amount: number; phone: string; demo: boolean; currency?: string };
  try {
    started = await db.rpcAsUser('start_payment', {
      p_purpose: body.purpose,
      p_operator: operator,
      p_phone: body.phone,
      p_amount: body.amount ?? null,
      p_ride_id: body.ride_id ?? null,
      p_gift_id: body.gift_id ?? null,
      // The database sees this function's own address: pass on the country of the person ('' = not known).
    }, userJwt, { 'x-mbx-country': (request.headers.get('cf-ipcountry') ?? '').slice(0, 2) });
  } catch (error) {
    const message = error instanceof DbError ? error.message : 'Could not start the payment.';
    return json({ error: message }, error instanceof DbError && error.status < 500 ? 400 : 500);
  }

  if (started.demo) return json({ reference: started.reference, state: 'success', demo: true });

  // The connected providers collect CFA francs only: never send them cents of another currency.
  if (started.currency && started.currency !== 'XAF') {
    await db.rpcService('settle_payment', { p_reference: started.reference, p_success: false, p_amount: null, p_reason: 'NO_PROVIDER_AVAILABLE' }).catch(() => undefined);
    return json({ error: 'Online payment is not available in this country yet. Please pay in cash.' }, 502);
  }

  // 2. Ask a provider to collect, failing over in PAYMENT_PROVIDER_ORDER.
  const functionsUrl = `${(env('SUPABASE_URL') ?? '').replace(/\/$/, '')}/functions/v1`;
  const adapters = allProviders(env);
  try {
    const result = await collectWithFailover({
      reference: started.reference,
      amount: started.amount,
      phone: started.phone,
      operator,
      description: body.purpose === 'ride' ? 'MboaExpress ride' : body.purpose === 'gift_topup' ? 'MboaExpress gift top-up' : 'MboaExpress wallet top-up',
      callbackUrl: '', // set per provider below
      returnUrl: `${appUrl(env('APP_ORIGIN'))}/?payment=${started.reference}`,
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
    if (error instanceof UncertainError) {
      // The phone may be ringing: keep the payment open and wait for the operator's word.
      console.warn('payment-collect: no clear answer', error.message);
      await db.rpcService('payment_attempt_set_provider', { p_reference: started.reference, p_provider: error.provider, p_provider_reference: error.providerReference, p_provider_data: {} }).catch(() => undefined);
      return json({ reference: started.reference, state: 'pending', provider: error.provider, action: { type: 'approve_on_phone' } });
    }
    console.error('payment-collect: all providers failed', error);
    await db.rpcService('settle_payment', {
      p_reference: started.reference, p_success: false, p_amount: null, p_reason: 'NO_PROVIDER_AVAILABLE',
    }).catch(() => undefined);
    return json({ error: operator === 'card' ? 'Card payment is not available right now (no card provider configured). Please pay another way.' : 'Mobile money is unavailable right now. Please try again or pay another way.' }, 502);
  }
});
