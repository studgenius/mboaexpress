// Pure helpers for the payment webhook (no Deno or Node APIs, only Web Crypto),
// so they run in the Supabase Edge runtime and in Node tests alike.
//
// Each mobile-money provider / aggregator signs callbacks its own way. This
// implements the common scheme (HMAC-SHA256 of the raw body, hex, in a header)
// and a normalised payload. Adapt `verifySignature` and `parseConfirmation` to
// the chosen provider's documentation before going live.

export interface Confirmation {
  reference: string;
  success: boolean;
}

const encoder = new TextEncoder();

function hexToBytes(hex: string): Uint8Array | null {
  const clean = hex.trim().toLowerCase().replace(/^sha256=/, '');
  if (!/^[0-9a-f]+$/.test(clean) || clean.length % 2 !== 0) return null;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** Constant-time check of an HMAC-SHA256 hex signature over the raw body. */
export async function verifySignature(
  rawBody: string,
  signatureHeader: string | null,
  secret: string,
): Promise<boolean> {
  if (!signatureHeader || !secret) return false;
  const signature = hexToBytes(signatureHeader);
  if (!signature) return false;

  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  // subtle.verify compares in constant time.
  return crypto.subtle.verify('HMAC', key, signature as BufferSource, encoder.encode(rawBody));
}

const SUCCESS = new Set(['success', 'successful', 'succeeded', 'completed', 'paid']);
const FAILURE = new Set(['failed', 'failure', 'cancelled', 'canceled', 'rejected', 'expired', 'declined']);

/**
 * Normalised payload: { "reference": "<our top-up reference>", "status": "..." }.
 * Returns null for anything that is not a final status (e.g. "pending").
 */
export function parseConfirmation(body: unknown): Confirmation | null {
  if (typeof body !== 'object' || body === null) return null;
  const { reference, status } = body as Record<string, unknown>;
  if (typeof reference !== 'string' || !/^[A-Za-z0-9_-]{4,100}$/.test(reference)) return null;
  if (typeof status !== 'string') return null;
  const s = status.trim().toLowerCase();
  if (SUCCESS.has(s)) return { reference, success: true };
  if (FAILURE.has(s)) return { reference, success: false };
  return null;
}
