// Follows waiting payments to the end when the app is closed. Called by the
// database only (public.payments_sweep, every two minutes, when some are waiting).
import { database } from '../_shared/payments/db.ts';
import { allProviders } from '../_shared/payments/providers.ts';
import { recheckAndSettle, type AttemptRow } from '../_shared/payments/settle.ts';
import { internalCall } from '../_shared/http/internal.ts';

const env = (name: string) => Deno.env.get(name);

Deno.serve(async (request: Request) => {
  const db = database(env);
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!(await internalCall(request, db))) return json({ error: 'Forbidden' }, 403);
  try {
    const rows = ((await db.rpcService('payments_take', { p_limit: 25 })) as AttemptRow[]) ?? [];
    const adapters = allProviders(env);
    let settled = 0;
    await Promise.all(rows.map(async (row) => {
      try {
        const state = await recheckAndSettle(row, {
          adapters,
          settle: (ref, success, amount, reason) => db.rpcService('settle_payment', { p_reference: ref, p_success: success, p_amount: amount, p_reason: reason }),
        });
        if (state !== 'pending') settled++;
      } catch (e) {
        console.error('payment-sweep', row.reference, e instanceof Error ? e.message : e);
      }
    }));
    return json({ checked: rows.length, settled });
  } catch (e) {
    console.error('payment-sweep failed', e);
    return json({ error: 'failed' }, 500);
  }
});
