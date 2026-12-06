// Re-reads a payment's status from its provider and settles it in the
// database. Used by both the webhook and the app's polling endpoint, so a
// forged or replayed callback can at most trigger an honest status read.

import type { PaymentState, ProviderAdapter } from './types.ts';

export interface AttemptRow {
  reference: string;
  amount: number;
  provider: string | null;
  provider_reference: string | null;
  provider_data: Record<string, string> | null;
  status: 'initiated' | 'pending' | 'success' | 'failed';
}

export interface SettleDeps {
  adapters: ProviderAdapter[];
  settle(reference: string, success: boolean, amount: number | null, reason: string | null): Promise<unknown>;
}

export async function recheckAndSettle(attempt: AttemptRow, deps: SettleDeps): Promise<PaymentState> {
  if (attempt.status === 'success') return 'success';
  if (attempt.status === 'failed') return 'failed';
  if (!attempt.provider || !attempt.provider_reference) return 'pending';

  const adapter = deps.adapters.find((a) => a.id === attempt.provider);
  if (!adapter) return 'pending';

  const result = await adapter.status({
    reference: attempt.reference,
    amount: attempt.amount,
    providerReference: attempt.provider_reference,
    data: attempt.provider_data ?? {},
  });

  if (result.state === 'pending') return 'pending';

  // When the provider reports an amount, settle_payment refuses a mismatch.
  const amount = result.state === 'success' && result.amount !== undefined ? Math.round(result.amount) : null;
  await deps.settle(attempt.reference, result.state === 'success', amount, result.state === 'failed' ? `PROVIDER_${result.raw.toUpperCase()}` : null);
  if (amount !== null && amount !== attempt.amount) return 'failed';
  return result.state;
}
