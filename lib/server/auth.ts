// Authenticates API requests with the Clerk session token the app sends as
// `Authorization: Bearer <token>` (see lib/fetch.ts). Server-only.

import {
  importSpkiPem,
  jwksKeyProvider,
  staticKeyProvider,
  TokenError,
  verifyClerkToken,
  type KeyProvider,
} from "./clerk-session";
import { HttpError } from "./http";

type Env = Record<string, string | undefined>;

/**
 * Clerk publishable keys are `pk_test_` / `pk_live_` + base64("<host>$"),
 * where <host> is the instance's Frontend API host.
 */
export function frontendApiFromPublishableKey(publishableKey: string): string {
  const match = /^pk_(test|live)_(.+)$/.exec(publishableKey.trim());

  if (!match) throw new Error("Not a Clerk publishable key");

  const decoded = atob(match[2]);

  if (!decoded.endsWith("$") || decoded.length < 2) {
    throw new Error("Not a Clerk publishable key");
  }

  return decoded.slice(0, -1);
}

let cached: { signature: string; provider: KeyProvider } | null = null;

function keyProviderFor(env: Env): KeyProvider {
  const pem = env.CLERK_JWT_KEY;
  const publishableKey =
    env.CLERK_PUBLISHABLE_KEY ?? env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY;
  const signature = `${pem ?? ""}|${publishableKey ?? ""}`;

  if (cached?.signature === signature) return cached.provider;

  let provider: KeyProvider;

  if (pem) {
    // Networkless: the "JWKS Public Key" from the Clerk dashboard.
    const keyPromise = importSpkiPem(pem);
    provider = async (kid, options) =>
      staticKeyProvider(await keyPromise)(kid, options);
  } else if (publishableKey) {
    const host = frontendApiFromPublishableKey(publishableKey);
    provider = jwksKeyProvider({
      url: `https://${host}/.well-known/jwks.json`,
    });
  } else {
    console.error(
      "[auth] Set CLERK_JWT_KEY or EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY on the server.",
    );
    throw new HttpError(500, "Server authentication is not configured.");
  }

  cached = { signature, provider };
  return provider;
}

export interface AuthenticatedUser {
  userId: string;
  sessionId?: string;
}

export async function authenticate(
  request: Request,
  env: Env = process.env,
): Promise<AuthenticatedUser> {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());

  if (!match) {
    throw new HttpError(401, "Authentication required.");
  }

  const authorizedParties = (env.CLERK_AUTHORIZED_PARTIES ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);

  try {
    const claims = await verifyClerkToken(match[1], {
      keyProvider: keyProviderFor(env),
      issuer: env.CLERK_ISSUER || undefined,
      authorizedParties,
    });

    return { userId: claims.sub, sessionId: claims.sid };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (error instanceof TokenError) {
      throw new HttpError(401, "Your session is invalid or has expired.");
    }

    console.error("[auth] Could not verify session token:", error);
    throw new HttpError(503, "Authentication service unavailable.");
  }
}

/** Test hook: forget the cached key provider. */
export function resetAuthCache() {
  cached = null;
}
