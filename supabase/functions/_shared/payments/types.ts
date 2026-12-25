// Shared types for mobile-money providers. Only Web APIs are used in this
// folder (fetch, crypto.subtle, TextEncoder), so it runs in Supabase Edge
// Functions (Deno) and in Node tests alike.

// 'card' = Visa / Mastercard on the provider's hosted checkout (we never see card numbers).
export type Operator = 'mtn' | 'orange' | 'card';
export type PaymentState = 'pending' | 'success' | 'failed';

export type Env = (name: string) => string | undefined;
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface CollectRequest {
  /** Our reference (payment_attempts.reference). */
  reference: string;
  amount: number; // XAF, whole francs
  phone: string; // 2376XXXXXXXX
  operator: Operator;
  description: string;
  /** Where the provider should send its server-to-server notification. */
  callbackUrl: string;
  /** Where a hosted payment page should send the user back. */
  returnUrl: string;
}

export type CollectAction =
  | { type: 'approve_on_phone'; ussdCode?: string }
  | { type: 'redirect'; url: string };

export interface CollectResult {
  providerReference: string;
  action: CollectAction;
  /** Extra values needed later (e.g. Orange's pay_token / notif_token). */
  data?: Record<string, string>;
}

export interface StatusResult {
  state: PaymentState;
  /** The provider's own status word, for logs. */
  raw: string;
  /** Amount the provider says was collected, when it reports one. */
  amount?: number;
}

export interface AttemptContext {
  reference: string;
  amount: number;
  providerReference: string;
  data: Record<string, string>;
}

/** What a callback lets us look up. Never trusted for the result itself. */
export interface CallbackHint {
  reference?: string;
  providerReference?: string;
  notifToken?: string;
}

export interface IncomingCallback {
  rawBody: string;
  headers: Headers;
  query: URLSearchParams;
}

export interface ProviderAdapter {
  id: string;
  operators: Operator[];
  configured(): boolean;
  collect(request: CollectRequest): Promise<CollectResult>;
  status(attempt: AttemptContext): Promise<StatusResult>;
  /**
   * Verifies the callback's signature where the provider documents one and
   * extracts what to look up. Returns null if the callback is not authentic.
   */
  parseCallback(callback: IncomingCallback): Promise<CallbackHint | null>;
}

/**
 * The payer's phone may already be ringing, but the provider's answer was lost.
 * Asking a second provider now could take the money twice, so nobody else is tried.
 */
export class UncertainError extends Error {
  constructor(public provider: string, message: string, public providerReference: string | null = null) {
    super(`${provider}: ${message}`);
    this.name = 'UncertainError';
  }
}

export class ProviderError extends Error {
  constructor(public provider: string, message: string) {
    super(`${provider}: ${message}`);
    this.name = 'ProviderError';
  }
}
