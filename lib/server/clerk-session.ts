// Verifies Clerk session tokens (RS256 JWTs) with the Web Crypto API.
//
// It follows Clerk's "manual JWT verification" steps: check the algorithm,
// verify the signature against the instance's public key (JWKS), then check
// exp / nbf / azp. Web Crypto exists in Node 20+, Cloudflare Workers and the
// EAS Hosting runtime, so no extra dependency is needed.
//
// If you prefer the vendor SDK, `verifyToken` from `@clerk/backend` can replace
// `verifyClerkToken` behind `authenticate()` in ./auth.ts.

export class TokenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TokenError";
  }
}

export interface ClerkSessionClaims {
  sub: string;
  sid?: string;
  exp: number;
  nbf?: number;
  iss?: string;
  azp?: string;
  [claim: string]: unknown;
}

/** Returns the key for a token's `kid`, or null if it is unknown. */
export type KeyProvider = (
  kid: string | undefined,
  options: { forceRefresh: boolean },
) => Promise<CryptoKey | null>;

export interface VerifyOptions {
  keyProvider: KeyProvider;
  /** Reject tokens whose `iss` differs. Optional. */
  issuer?: string;
  /** If set, a token carrying an `azp` claim must match one of these. */
  authorizedParties?: string[];
  /** Seconds since epoch. Injectable for tests. */
  now?: () => number;
  leewaySeconds?: number;
}

const RSA_PARAMS = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" } as const;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

function base64UrlToBytes(value: string): Uint8Array {
  const padded = value + "=".repeat((4 - (value.length % 4)) % 4);
  const binary = atob(padded.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = new Uint8Array(binary.length);

  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  return bytes;
}

function decodeJsonSegment(segment: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(
    new TextDecoder().decode(base64UrlToBytes(segment)),
  );

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("not an object");
  }

  return parsed as Record<string, unknown>;
}

export async function verifyClerkToken(
  token: string,
  options: VerifyOptions,
): Promise<ClerkSessionClaims> {
  const parts = token.split(".");

  if (parts.length !== 3 || parts.some((part) => !BASE64URL.test(part))) {
    throw new TokenError("Malformed token");
  }

  const [headerPart, payloadPart, signaturePart] = parts;
  let header: Record<string, unknown>;
  let payload: Record<string, unknown>;

  try {
    header = decodeJsonSegment(headerPart);
    payload = decodeJsonSegment(payloadPart);
  } catch {
    throw new TokenError("Malformed token");
  }

  // Pin the algorithm: never trust the header to pick "none" or an HMAC.
  if (header.alg !== "RS256") {
    throw new TokenError("Unsupported token algorithm");
  }

  const kid = typeof header.kid === "string" ? header.kid : undefined;
  const signedData = new TextEncoder().encode(`${headerPart}.${payloadPart}`);
  const signature = base64UrlToBytes(signaturePart);

  const check = async (key: CryptoKey | null) =>
    key
      ? crypto.subtle.verify(
          RSA_PARAMS.name,
          key,
          signature as BufferSource,
          signedData as BufferSource,
        )
      : false;

  let key = await options.keyProvider(kid, { forceRefresh: false });
  let valid = await check(key);

  // Only an unknown key id can mean "keys were rotated": refresh once.
  // A known key with a bad signature is a forgery, so no refresh then.
  if (!valid && key === null) {
    key = await options.keyProvider(kid, { forceRefresh: true });
    valid = await check(key);
  }

  if (!valid) {
    throw new TokenError("Invalid token signature");
  }

  const now = (options.now ?? (() => Math.floor(Date.now() / 1000)))();
  const leeway = options.leewaySeconds ?? 5;
  const { sub, exp, nbf, iss, azp, sts } = payload;

  if (typeof sub !== "string" || sub.length === 0) {
    throw new TokenError("Token has no subject");
  }

  if (typeof exp !== "number" || exp + leeway < now) {
    throw new TokenError("Token expired");
  }

  if (nbf !== undefined && (typeof nbf !== "number" || nbf - leeway > now)) {
    throw new TokenError("Token not yet valid");
  }

  if (options.issuer && iss !== options.issuer) {
    throw new TokenError("Unexpected token issuer");
  }

  if (
    options.authorizedParties &&
    options.authorizedParties.length > 0 &&
    azp !== undefined &&
    (typeof azp !== "string" || !options.authorizedParties.includes(azp))
  ) {
    throw new TokenError("Unexpected authorized party");
  }

  // Organizations without personal accounts: user has not joined one yet.
  if (sts === "pending") {
    throw new TokenError("Session is pending");
  }

  return payload as ClerkSessionClaims;
}

/** PEM "PUBLIC KEY" (SPKI) -> CryptoKey. Accepts literal "\n" from env files. */
export async function importSpkiPem(pem: string): Promise<CryptoKey> {
  const base64 = pem
    .replace(/\\n/g, "\n")
    .replace(/-----(BEGIN|END) PUBLIC KEY-----/g, "")
    .replace(/\s+/g, "");

  return crypto.subtle.importKey(
    "spki",
    base64UrlToBytes(base64.replace(/\+/g, "-").replace(/\//g, "_")).buffer as
      ArrayBuffer,
    RSA_PARAMS,
    false,
    ["verify"],
  );
}

export function staticKeyProvider(key: CryptoKey): KeyProvider {
  return async () => key;
}

/**
 * Fetches and caches the instance's public keys from a JWKS URL.
 * Clerk serves them publicly at `https://<frontend-api>/.well-known/jwks.json`.
 */
export function jwksKeyProvider(config: {
  url: string;
  fetchImpl?: typeof fetch;
  nowMs?: () => number;
  /** Minimum gap between forced refreshes, to stop request floods. */
  minRefreshMs?: number;
}): KeyProvider {
  const doFetch = config.fetchImpl ?? fetch;
  const nowMs = config.nowMs ?? Date.now;
  const minRefreshMs = config.minRefreshMs ?? 60_000;
  let cache = new Map<string, CryptoKey>();
  let lastRefresh = 0;
  let inflight: Promise<void> | null = null;

  const refresh = () => {
    inflight ??= (async () => {
      try {
        const response = await doFetch(config.url);

        if (!response.ok) {
          throw new Error(`JWKS request failed with status ${response.status}`);
        }

        const body = (await response.json()) as {
          keys?: Array<{ kty?: string; kid?: string; n?: string; e?: string }>;
        };
        const next = new Map<string, CryptoKey>();

        for (const jwk of body.keys ?? []) {
          if (jwk.kty !== "RSA" || !jwk.kid || !jwk.n || !jwk.e) continue;

          try {
            next.set(
              jwk.kid,
              await crypto.subtle.importKey(
                "jwk",
                { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
                RSA_PARAMS,
                false,
                ["verify"],
              ),
            );
          } catch {
            // Skip a key we cannot import; others may still be usable.
          }
        }

        cache = next;
        lastRefresh = nowMs();
      } finally {
        inflight = null;
      }
    })();

    return inflight;
  };

  return async (kid, { forceRefresh }) => {
    if (!kid) return null;

    if (cache.size === 0) {
      await refresh();
    } else if (
      forceRefresh &&
      !cache.has(kid) &&
      nowMs() - lastRefresh >= minRefreshMs
    ) {
      await refresh();
    }

    return cache.get(kid) ?? null;
  };
}
