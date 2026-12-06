// Run: npx tsx --test tests/server/*.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  importSpkiPem,
  jwksKeyProvider,
  staticKeyProvider,
  TokenError,
  verifyClerkToken,
} from "../../lib/server/clerk-session";
import { authenticate, frontendApiFromPublishableKey, resetAuthCache } from "../../lib/server/auth";
import { HttpError } from "../../lib/server/http";

const RSA = {
  name: "RSASSA-PKCS1-v1_5",
  modulusLength: 2048,
  publicExponent: new Uint8Array([1, 0, 1]),
  hash: "SHA-256",
} as const;

const b64url = (bytes: Uint8Array | string) =>
  Buffer.from(bytes).toString("base64url");

async function keyPair() {
  return crypto.subtle.generateKey(RSA, true, ["sign", "verify"]);
}

async function sign(
  privateKey: CryptoKey,
  payload: Record<string, unknown>,
  header: Record<string, unknown> = { alg: "RS256", typ: "JWT", kid: "k1" },
) {
  const data = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", privateKey, new TextEncoder().encode(data));
  return `${data}.${b64url(new Uint8Array(sig))}`;
}

const NOW = 1_800_000_000;
const valid = { sub: "user_123", sid: "sess_1", exp: NOW + 60, nbf: NOW - 10, iss: "https://clerk.example.dev" };

test("accepts a correctly signed, unexpired token", async () => {
  const { privateKey, publicKey } = await keyPair();
  const claims = await verifyClerkToken(await sign(privateKey, valid), {
    keyProvider: staticKeyProvider(publicKey),
    now: () => NOW,
  });
  assert.equal(claims.sub, "user_123");
  assert.equal(claims.sid, "sess_1");
});

test("rejects bad signature, expiry, nbf, alg confusion, garbage", async () => {
  const { privateKey, publicKey } = await keyPair();
  const other = await keyPair();
  const opts = { keyProvider: staticKeyProvider(publicKey), now: () => NOW };

  const cases: Array<[string, Promise<string> | string]> = [
    ["signed by another key", sign(other.privateKey, valid)],
    ["expired", sign(privateKey, { ...valid, exp: NOW - 60 })],
    ["not yet valid", sign(privateKey, { ...valid, nbf: NOW + 60 })],
    ["no subject", sign(privateKey, { ...valid, sub: "" })],
    ["alg none", `${b64url(JSON.stringify({ alg: "none" }))}.${b64url(JSON.stringify(valid))}.`],
    ["alg HS256", sign(privateKey, valid, { alg: "HS256", kid: "k1" })],
    ["garbage", "not.a.jwt"],
    ["pending org session", sign(privateKey, { ...valid, sts: "pending" })],
  ];

  for (const [label, token] of cases) {
    await assert.rejects(verifyClerkToken(await token, opts), TokenError, label);
  }

  // Tampered payload with the original signature.
  const good = await sign(privateKey, valid);
  const [h, , s] = good.split(".");
  const forged = `${h}.${b64url(JSON.stringify({ ...valid, sub: "user_admin" }))}.${s}`;
  await assert.rejects(verifyClerkToken(forged, opts), TokenError);
});

test("checks issuer and authorized parties only when configured", async () => {
  const { privateKey, publicKey } = await keyPair();
  const base = { keyProvider: staticKeyProvider(publicKey), now: () => NOW };

  await assert.rejects(
    verifyClerkToken(await sign(privateKey, valid), { ...base, issuer: "https://other.dev" }),
    TokenError,
  );
  await verifyClerkToken(await sign(privateKey, valid), { ...base, issuer: valid.iss });

  // Native tokens carry no azp: allowed even when parties are configured.
  await verifyClerkToken(await sign(privateKey, valid), { ...base, authorizedParties: ["https://app.example"] });
  await assert.rejects(
    verifyClerkToken(await sign(privateKey, { ...valid, azp: "https://evil.example" }), {
      ...base,
      authorizedParties: ["https://app.example"],
    }),
    TokenError,
  );
});

test("JWKS provider imports keys and refreshes once for an unknown kid", async () => {
  const { privateKey, publicKey } = await keyPair();
  const jwk = await crypto.subtle.exportKey("jwk", publicKey);
  let calls = 0;
  const fetchImpl = (async () => {
    calls++;
    return new Response(JSON.stringify({ keys: [{ ...jwk, kid: "k1" }] }));
  }) as typeof fetch;

  let clock = 0;
  const provider = jwksKeyProvider({ url: "https://x/.well-known/jwks.json", fetchImpl, nowMs: () => clock, minRefreshMs: 1000 });

  await verifyClerkToken(await sign(privateKey, valid), { keyProvider: provider, now: () => NOW });
  await verifyClerkToken(await sign(privateKey, valid), { keyProvider: provider, now: () => NOW });
  assert.equal(calls, 1, "keys are cached");

  clock = 5000;
  await assert.rejects(
    verifyClerkToken(await sign(privateKey, valid, { alg: "RS256", kid: "rotated" }), { keyProvider: provider, now: () => NOW }),
    TokenError,
  );
  assert.equal(calls, 2, "unknown kid triggers one refresh");
});

test("PEM (CLERK_JWT_KEY) import works, including escaped newlines", async () => {
  const { privateKey, publicKey } = await keyPair();
  const spki = Buffer.from(await crypto.subtle.exportKey("spki", publicKey)).toString("base64");
  const pem = `-----BEGIN PUBLIC KEY-----\\n${spki.match(/.{1,64}/g)!.join("\\n")}\\n-----END PUBLIC KEY-----`;
  const key = await importSpkiPem(pem);
  await verifyClerkToken(await sign(privateKey, valid), { keyProvider: staticKeyProvider(key), now: () => NOW });
});

test("publishable key decodes to the Frontend API host", () => {
  const pk = `pk_test_${Buffer.from("clerk.example.accounts.dev$").toString("base64")}`;
  assert.equal(frontendApiFromPublishableKey(pk), "clerk.example.accounts.dev");
  assert.throws(() => frontendApiFromPublishableKey("sk_test_abc"));
});

test("authenticate(): 401 without/with bad token, user id with a good one", async () => {
  resetAuthCache();
  const { privateKey, publicKey } = await keyPair();
  const spki = Buffer.from(await crypto.subtle.exportKey("spki", publicKey)).toString("base64");
  const env = { CLERK_JWT_KEY: `-----BEGIN PUBLIC KEY-----\n${spki}\n-----END PUBLIC KEY-----` };

  const req = (auth?: string) =>
    new Request("http://localhost/x", { headers: auth ? { Authorization: auth } : {} });

  await assert.rejects(authenticate(req(), env), (e: unknown) => e instanceof HttpError && e.status === 401);
  await assert.rejects(authenticate(req("Bearer nope"), env), (e: unknown) => e instanceof HttpError && e.status === 401);

  const now = Math.floor(Date.now() / 1000);
  const token = await sign(privateKey, { sub: "user_42", exp: now + 60 });
  assert.deepEqual(await authenticate(req(`Bearer ${token}`), env), { userId: "user_42", sessionId: undefined });

  resetAuthCache();
  await assert.rejects(authenticate(req(`Bearer ${token}`), {}), (e: unknown) => e instanceof HttpError && e.status === 500);
});
