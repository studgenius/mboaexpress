// Mobile-money payments through the payment-collect / payment-status Edge
// Functions. The server picks the provider (Campay, Notch Pay, MTN, Orange,
// CamooPay, with failover) and credits the wallet / marks the ride paid only
// after the provider confirms.

import { supabase } from '@/lib/supabase';
import { plainError } from '@/lib/jobs';

// 'card' = Visa / Mastercard on the provider's hosted checkout.
export type MobileOperator = 'mtn' | 'orange' | 'card';
export type PaymentState = 'pending' | 'success' | 'failed';

export function operatorFor(method: string): MobileOperator | null {
  if (/card|visa|mastercard/i.test(method)) return 'card';
  if (/orange/i.test(method)) return 'orange';
  if (/mtn|momo/i.test(method)) return 'mtn';
  return null;
}

export interface StartedPayment {
  reference: string;
  state: PaymentState;
  provider?: string;
  demo?: boolean;
  action?: { type: 'approve_on_phone'; ussdCode?: string } | { type: 'redirect'; url: string };
}

async function invoke<T>(name: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) {
    // The function's JSON { error } explains what went wrong.
    let message = 'Mobile money is unavailable right now. Please try again.';
    const context = (error as { context?: unknown }).context;
    if (!(context instanceof Response)) {
      // No answer at all: blocked by the browser (the app's address is not in the
      // functions' APP_ORIGIN) or the function is not deployed / not reachable.
      message = `Could not reach the payment service. If this keeps happening, the payment functions need to be deployed again, or ${window.location.origin} added to APP_ORIGIN.`;
    } else {
      try {
        const payload = await context.json();
        if (payload?.error) message = /^[A-Z_]{3,}: /.test(String(payload.error)) ? plainError(String(payload.error)) : String(payload.error);
        // The Supabase gateway answers { code, message } (e.g. "Invalid JWT", function not deployed).
        else if (payload?.message) message = `Payment service: ${String(payload.message)} (HTTP ${context.status})`;
      } catch {
        message = `Payment service error (HTTP ${context.status}). Please try again.`;
      }
    }
    throw new Error(message);
  }
  return data as T;
}

let methods: Promise<MobileOperator[] | null> | null = null;
/** Mobile money and card services that are connected. null = not known (offline): offer them all. */
export function connectedMethods(): Promise<MobileOperator[] | null> {
  methods ??= invoke<{ methods?: MobileOperator[] }>('payment-collect', { purpose: 'methods' }).then((r) => r.methods ?? null).catch(() => { methods = null; return null; });
  return methods;
}

export function startMobilePayment(body: {
  purpose: 'wallet_topup' | 'ride' | 'gift_topup';
  operator: MobileOperator;
  phone: string;
  amount?: number;
  ride_id?: string;
  gift_id?: string;
}) {
  return invoke<StartedPayment>('payment-collect', body);
}

/** Asks the server (which asks the provider) until the payment is final. */
export async function waitForPayment(reference: string, { timeoutMs = 180_000, intervalMs = 5_000 } = {}): Promise<PaymentState> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
    try {
      const { state } = await invoke<{ state: PaymentState }>('payment-status', { reference });
      if (state !== 'pending') return state;
    } catch {
      /* transient: try again */
    }
  }
  return 'pending';
}
