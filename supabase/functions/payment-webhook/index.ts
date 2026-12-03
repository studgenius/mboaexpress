// Supabase Edge Function: confirms wallet top-ups when the mobile-money
// provider (MTN MoMo / Orange Money, directly or via an aggregator) calls back.
//
// Deploy:  supabase functions deploy payment-webhook --no-verify-jwt
// Secrets: supabase secrets set PAYMENT_WEBHOOK_SECRET=...
// (SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by the platform.)
//
// The browser creates a *pending* top-up with wallet_topup(amount, method,
// reference); the provider is asked to collect that amount with the same
// reference; this function settles it with wallet_confirm_topup, which credits
// the wallet exactly once.

import { parseConfirmation, verifySignature } from './verify.ts';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (request: Request) => {
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const secret = Deno.env.get('PAYMENT_WEBHOOK_SECRET') ?? '';
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!secret || !supabaseUrl || !serviceKey) {
    console.error('payment-webhook: missing configuration');
    return json({ error: 'Not configured' }, 500);
  }

  const rawBody = await request.text();
  if (!(await verifySignature(rawBody, request.headers.get('x-signature'), secret))) {
    return json({ error: 'Invalid signature' }, 401);
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return json({ error: 'Invalid JSON' }, 400);
  }

  const confirmation = parseConfirmation(payload);
  if (!confirmation) {
    // Not final yet (e.g. "pending"): acknowledge so the provider stops retrying.
    return json({ received: true, changed: false });
  }

  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/wallet_confirm_topup`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
    },
    body: JSON.stringify({ p_reference: confirmation.reference, p_success: confirmation.success }),
  });

  if (!response.ok) {
    console.error('payment-webhook: confirm failed', response.status, await response.text());
    return json({ error: 'Could not record payment' }, 502); // provider will retry
  }

  return json({ received: true, result: await response.json() });
});
