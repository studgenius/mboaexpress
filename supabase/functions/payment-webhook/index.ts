// Provider callbacks: POST or GET /functions/v1/payment-webhook?provider=<id>
// Deploy with --no-verify-jwt (providers do not send Supabase tokens).
//
// The callback is authenticated where the provider signs it, then used only
// to find the attempt. The result comes from the provider's status API
// (recheckAndSettle), so a forged callback cannot credit anything.

import { database } from '../_shared/payments/db.ts';
import { allProviders } from '../_shared/payments/providers.ts';
import { recheckAndSettle } from '../_shared/payments/settle.ts';

const env = (name: string) => Deno.env.get(name);
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (request: Request) => {
  const url = new URL(request.url);
  const adapters = allProviders(env);
  const adapter = adapters.find((a) => a.id === url.searchParams.get('provider'));
  if (!adapter || !adapter.configured()) return json({ error: 'Unknown provider' }, 404);

  const rawBody = request.method === 'GET' ? '' : await request.text();
  const hint = await adapter.parseCallback({ rawBody, headers: request.headers, query: url.searchParams });
  if (!hint) return json({ error: 'Invalid signature' }, 401);

  const db = database(env);
  const attempt = await db.findAttempt(adapter.id, hint);
  if (!attempt) return json({ received: true, matched: false });

  try {
    const state = await recheckAndSettle(attempt, {
      adapters,
      settle: (reference, success, amount, reason) =>
        db.rpcService('settle_payment', { p_reference: reference, p_success: success, p_amount: amount, p_reason: reason }),
    });
    return json({ received: true, state });
  } catch (error) {
    console.error('payment-webhook: status check failed', error);
    return json({ error: 'Status check failed' }, 502); // provider may retry
  }
});
