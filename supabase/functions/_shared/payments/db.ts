// Minimal PostgREST client for the payment functions (no SDK dependency).
// SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided
// to Edge Functions by the platform.

import type { AttemptRow } from './settle.ts';
import type { Env, FetchLike } from './types.ts';

export class DbError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'DbError';
  }
}

export function database(env: Env, doFetch: FetchLike = fetch) {
  const url = (env('SUPABASE_URL') ?? '').replace(/\/$/, '');
  const anon = env('SUPABASE_ANON_KEY') ?? '';
  const service = env('SUPABASE_SERVICE_ROLE_KEY') ?? '';

  const call = async (path: string, init: RequestInit, bearer: string, apikey: string) => {
    const response = await doFetch(`${url}/rest/v1/${path}`, {
      ...init,
      headers: { apikey, Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
    });
    const text = await response.text();
    const body = text ? JSON.parse(text) : null;
    if (!response.ok) {
      // PostgREST puts the RAISE EXCEPTION text in `message`.
      throw new DbError(response.status, String(body?.message ?? `HTTP ${response.status}`));
    }
    return body;
  };

  const attemptColumns = 'reference,amount,provider,provider_reference,provider_data,status,user_id,purpose';

  return {
    /** Runs a function as the signed-in user, so auth.uid() and RLS apply. */
    rpcAsUser: (fn: string, args: Record<string, unknown>, userJwt: string, headers: Record<string, string> = {}) =>
      call(`rpc/${fn}`, { method: 'POST', body: JSON.stringify(args), headers }, userJwt, anon),
    rpcService: (fn: string, args: Record<string, unknown>) =>
      call(`rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) }, service, service),
    /** Reads one attempt as the user (RLS: own rows only). */
    attemptForUser: async (reference: string, userJwt: string): Promise<AttemptRow | null> => {
      const rows = await call(`payment_attempts?select=${attemptColumns}&reference=eq.${encodeURIComponent(reference)}`, { method: 'GET' }, userJwt, anon);
      return rows?.[0] ?? null;
    },
    /** Finds an attempt from a callback hint (service role). */
    findAttempt: async (provider: string, hint: { reference?: string; providerReference?: string; notifToken?: string }): Promise<AttemptRow | null> => {
      const p = `provider=eq.${encodeURIComponent(provider)}`;
      const filter = hint.providerReference
        ? `${p}&provider_reference=eq.${encodeURIComponent(hint.providerReference)}`
        : hint.reference
          ? `${p}&reference=eq.${encodeURIComponent(hint.reference)}`
          : hint.notifToken
            ? `${p}&provider_data->>notif_token=eq.${encodeURIComponent(hint.notifToken)}`
            : null;
      if (!filter) return null;
      const rows = await call(`payment_attempts?select=${attemptColumns}&${filter}&limit=1`, { method: 'GET' }, service, service);
      if (rows?.[0]) return rows[0];
      // The provider's first answer was lost, so its own reference is new to us: match on ours.
      if (!hint.providerReference || !hint.reference) return null;
      const lost = await call(`payment_attempts?select=${attemptColumns}&${p}&reference=eq.${encodeURIComponent(hint.reference)}&provider_reference=is.null&limit=1`, { method: 'GET' }, service, service);
      return lost?.[0] ? { ...lost[0], provider_reference: hint.providerReference } : null;
    },
  };
}
