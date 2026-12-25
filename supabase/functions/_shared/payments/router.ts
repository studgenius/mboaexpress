// Picks providers in the configured order and fails over between them.

import { UncertainError, type CollectRequest, type CollectResult, type Env, type Operator, type ProviderAdapter } from './types.ts';

export const DEFAULT_ORDER = ['campay', 'notchpay', 'mtn_momo', 'orange_money', 'camoo'];

/** Configured providers that serve this operator, in PAYMENT_PROVIDER_ORDER. */
export function providersFor(operator: Operator, adapters: ProviderAdapter[], env: Env): ProviderAdapter[] {
  const order = (env('PAYMENT_PROVIDER_ORDER') ?? DEFAULT_ORDER.join(','))
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const byId = new Map(adapters.map((a) => [a.id, a]));
  return order
    .map((id) => byId.get(id))
    .filter((a): a is ProviderAdapter => Boolean(a && a.configured() && a.operators.includes(operator)));
}

export interface FailoverResult extends CollectResult {
  provider: string;
  errors: string[];
}

/** Tries each provider in turn; the first that accepts the collection wins. */
export async function collectWithFailover(request: CollectRequest, providers: ProviderAdapter[]): Promise<FailoverResult> {
  const errors: string[] = [];
  for (const provider of providers) {
    try {
      const result = await provider.collect(request);
      return { ...result, provider: provider.id, errors };
    } catch (error) {
      if (error instanceof UncertainError) throw error;
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }
  const detail = providers.length === 0 ? 'no provider is configured for this operator' : errors.join('; ');
  throw new Error(`NO_PROVIDER_AVAILABLE: ${detail}`);
}
