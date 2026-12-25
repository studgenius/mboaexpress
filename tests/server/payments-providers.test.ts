// Run: npx tsx --test tests/server/*.test.ts
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";

import { hmacHex, verifyHmacHex, verifyJwtHs256 } from "../../supabase/functions/_shared/payments/crypto";
import { camooPay, campay, mtnMomo, notchpay, orangeMoney } from "../../supabase/functions/_shared/payments/providers";
import { collectWithFailover, providersFor } from "../../supabase/functions/_shared/payments/router";
import { recheckAndSettle, type AttemptRow } from "../../supabase/functions/_shared/payments/settle";
import type { CollectRequest, ProviderAdapter } from "../../supabase/functions/_shared/payments/types";

type Call = { url: string; init?: RequestInit };
function fakeFetch(routes: Array<[RegExp, number, unknown]>) {
  const calls: Call[] = [];
  const doFetch = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const route = routes.find(([re]) => re.test(url));
    if (!route) return new Response("not found", { status: 404 });
    return new Response(JSON.stringify(route[2]), { status: route[1] });
  };
  return { calls, doFetch };
}
const envOf = (vars: Record<string, string>) => (name: string) => vars[name];
const hdr = (c: Call, name: string) => new Headers(c.init?.headers).get(name);
const body = (c: Call) => JSON.parse(String(c.init?.body));

const req: CollectRequest = {
  reference: "MBXABC123", amount: 2500, phone: "237670000000", operator: "mtn",
  description: "MboaExpress wallet top-up", callbackUrl: "https://x/functions/v1/payment-webhook?provider=p", returnUrl: "https://app/?payment=MBXABC123",
};
const b64url = (s: string) => Buffer.from(s).toString("base64url");
const jwt = (payload: object, key: string) => {
  const h = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const p = b64url(JSON.stringify(payload));
  return `${h}.${p}.${createHmac("sha256", key).update(`${h}.${p}`).digest("base64url")}`;
};

test("crypto helpers: HMAC hex and HS256 JWT", async () => {
  const sig = await hmacHex("hello", "k");
  assert.equal(sig, createHmac("sha256", "k").update("hello").digest("hex"));
  assert.equal(await verifyHmacHex("hello", sig, "k"), true);
  assert.equal(await verifyHmacHex("hellO", sig, "k"), false);
  assert.deepEqual(await verifyJwtHs256(jwt({ a: 1 }, "k"), "k"), { a: 1 });
  assert.equal(await verifyJwtHs256(jwt({ a: 1 }, "other"), "k"), null);
  assert.equal(await verifyJwtHs256(jwt({ exp: 10 }, "k"), "k", 100), null);
});

test("Campay: token, collect body, status mapping, signed callback", async () => {
  const { calls, doFetch } = fakeFetch([
    [/\/token\/$/, 200, { token: "T1", expires_in: 3600 }],
    [/\/collect\/$/, 200, { reference: "cp-1", ussd_code: "*126#" }],
    [/\/transaction\/cp-1\/$/, 200, { status: "SUCCESSFUL", amount: 2500 }],
  ]);
  const p = campay(envOf({ CAMPAY_USERNAME: "u", CAMPAY_PASSWORD: "p", CAMPAY_WEBHOOK_KEY: "wk" }), doFetch);
  const r = await p.collect(req);
  assert.deepEqual(r, { providerReference: "cp-1", action: { type: "approve_on_phone", ussdCode: "*126#" } });
  const collect = calls.find((c) => c.url.endsWith("/collect/"))!;
  assert.equal(hdr(collect, "authorization"), "Token T1");
  assert.deepEqual(body(collect), { amount: "2500", currency: "XAF", from: "237670000000", description: req.description, external_reference: "MBXABC123" });
  assert.deepEqual(await p.status({ reference: req.reference, amount: 2500, providerReference: "cp-1", data: {} }), { state: "success", raw: "SUCCESSFUL", amount: 2500 });
  assert.equal(calls.filter((c) => c.url.endsWith("/token/")).length, 1, "token is cached");

  const good = { rawBody: JSON.stringify({ reference: "cp-1", external_reference: "MBXABC123", status: "SUCCESSFUL", signature: jwt({ ok: true }, "wk") }), headers: new Headers(), query: new URLSearchParams() };
  assert.deepEqual(await p.parseCallback(good), { providerReference: "cp-1", reference: "MBXABC123" });
  const forged = { ...good, rawBody: JSON.stringify({ reference: "cp-1", signature: jwt({ ok: true }, "nope") }) };
  assert.equal(await p.parseCallback(forged), null);
});

test("Notch Pay: hosted page, status words, x-notch-signature", async () => {
  const { calls, doFetch } = fakeFetch([
    [/\/payments$/, 201, { authorization_url: "https://pay.notchpay.co/x", transaction: { reference: "np-1" } }],
    [/\/payments\/np-1$/, 200, { transaction: { status: "complete", amount: 2500 } }],
  ]);
  const p = notchpay(envOf({ NOTCHPAY_PUBLIC_KEY: "pk", NOTCHPAY_HASH_KEY: "hk" }), doFetch);
  const r = await p.collect({ ...req, operator: "orange" });
  assert.deepEqual(r.action, { type: "redirect", url: "https://pay.notchpay.co/x" });
  assert.equal(body(calls[0]).locked_channel, "cm.orange");
  assert.equal(hdr(calls[0], "authorization"), "pk");
  assert.equal((await p.status({ reference: "r", amount: 2500, providerReference: "np-1", data: {} })).state, "success");

  const raw = JSON.stringify({ event: "payment.complete", data: { reference: "np-1" } });
  const sig = createHmac("sha256", "hk").update(raw).digest("hex");
  assert.deepEqual(await p.parseCallback({ rawBody: raw, headers: new Headers({ "x-notch-signature": sig }), query: new URLSearchParams() }), { providerReference: "np-1", reference: undefined });
  assert.equal(await p.parseCallback({ rawBody: raw, headers: new Headers({ "x-notch-signature": "00" }), query: new URLSearchParams() }), null);
});

test("MTN MoMo direct: request-to-pay headers and status", async () => {
  const { calls, doFetch } = fakeFetch([
    [/\/collection\/token\/$/, 200, { access_token: "A1", expires_in: 3600 }],
    [/\/requesttopay$/, 202, {}],
    [/\/requesttopay\/[0-9a-f-]{36}$/, 200, { status: "FAILED" }],
  ]);
  const p = mtnMomo(envOf({ MTN_MOMO_SUBSCRIPTION_KEY: "sk", MTN_MOMO_API_USER: "u", MTN_MOMO_API_KEY: "k", MTN_MOMO_TARGET_ENV: "mtncameroon" }), doFetch);
  const r = await p.collect(req);
  const rtp = calls.find((c) => c.url.endsWith("/requesttopay"))!;
  assert.equal(hdr(rtp, "x-reference-id"), r.providerReference);
  assert.equal(hdr(rtp, "x-target-environment"), "mtncameroon");
  assert.equal(hdr(rtp, "x-callback-url"), req.callbackUrl);
  assert.equal(hdr(calls[0], "authorization"), `Basic ${Buffer.from("u:k").toString("base64")}`);
  assert.deepEqual(body(rtp).payer, { partyIdType: "MSISDN", partyId: "237670000000" });
  assert.equal((await p.status({ reference: "r", amount: 2500, providerReference: r.providerReference, data: {} })).state, "failed");
  assert.equal(p.operators.includes("orange"), false);
});

test("Orange Money direct: not used until all URLs are configured", async () => {
  assert.equal(orangeMoney(envOf({ ORANGE_MERCHANT_KEY: "m" })).configured(), false);
  const { doFetch } = fakeFetch([
    [/token/, 200, { access_token: "O1" }],
    [/webpay/, 201, { pay_token: "pt-1", payment_url: "https://orange/pay", notif_token: "nt-1" }],
    [/status/, 200, { status: "SUCCESS" }],
  ]);
  const p = orangeMoney(envOf({ ORANGE_TOKEN_URL: "https://o/token", ORANGE_AUTH_HEADER: "Basic x", ORANGE_MERCHANT_KEY: "m", ORANGE_WEBPAY_URL: "https://o/webpay", ORANGE_STATUS_URL: "https://o/status" }), doFetch);
  const r = await p.collect({ ...req, operator: "orange" });
  assert.deepEqual(r, { providerReference: "pt-1", action: { type: "redirect", url: "https://orange/pay" }, data: { notif_token: "nt-1" } });
  assert.equal((await p.status({ reference: "r", amount: 1, providerReference: "pt-1", data: {} })).state, "success");
});

test("CamooPay: callback signature over the documented base string", async () => {
  const p = camooPay(envOf({ CAMOO_API_SECRET: "s", CAMOO_CASHOUT_URL: "u", CAMOO_VERIFY_URL: "v/{id}", CAMOO_AUTH_HEADER: "a" }));
  const base = "payment_id=cm-1&status=CONFIRMED&status_time=2026-12-03T10%3A00%3A00Z";
  const sig = createHmac("sha256", "s").update(base).digest("hex");
  const q = new URLSearchParams({ payment_id: "cm-1", status: "CONFIRMED", status_time: "2026-12-03T10:00:00Z", sig });
  assert.deepEqual(await p.parseCallback({ rawBody: "", headers: new Headers(), query: q }), { providerReference: "cm-1" });
  q.set("status", "FAILED");
  assert.equal(await p.parseCallback({ rawBody: "", headers: new Headers(), query: q }), null);
});

function stub(id: string, ops: Array<"mtn" | "orange">, fail = false, configured = true): ProviderAdapter {
  return {
    id, operators: ops, configured: () => configured,
    collect: async () => { if (fail) throw new Error(`${id} down`); return { providerReference: `${id}-ref`, action: { type: "approve_on_phone" } }; },
    status: async () => ({ state: "success", raw: "ok", amount: 2500 }),
    parseCallback: async () => null,
  };
}

test("router: configured order, operator filter, failover", async () => {
  const adapters = [stub("campay", ["mtn", "orange"], true), stub("notchpay", ["mtn", "orange"]), stub("mtn_momo", ["mtn"]), stub("orange_money", ["orange"], false, false)];
  const env = envOf({ PAYMENT_PROVIDER_ORDER: "campay,notchpay,mtn_momo,orange_money" });
  assert.deepEqual(providersFor("orange", adapters, env).map((a) => a.id), ["campay", "notchpay"]);
  const r = await collectWithFailover(req, providersFor("mtn", adapters, env));
  assert.equal(r.provider, "notchpay");
  assert.deepEqual(r.errors, ["campay down"]);
  await assert.rejects(collectWithFailover(req, [stub("campay", ["mtn"], true)]), /NO_PROVIDER_AVAILABLE/);
});

test("settle: success, pending, amount mismatch, already final", async () => {
  const settled: unknown[][] = [];
  const settle = async (...args: unknown[]) => { settled.push(args); };
  const attempt: AttemptRow = { reference: "MBX1", amount: 2500, provider: "notchpay", provider_reference: "np-1", provider_data: {}, status: "pending" };
  const ok: ProviderAdapter = { ...stub("notchpay", ["mtn"]), status: async () => ({ state: "success", raw: "complete", amount: 2500 }) };
  assert.equal(await recheckAndSettle(attempt, { adapters: [ok], settle }), "success");
  assert.deepEqual(settled.at(-1), ["MBX1", true, 2500, null]);

  const pending: ProviderAdapter = { ...ok, status: async () => ({ state: "pending", raw: "processing" }) };
  const n = settled.length;
  assert.equal(await recheckAndSettle(attempt, { adapters: [pending], settle }), "pending");
  assert.equal(settled.length, n, "pending settles nothing");

  const short: ProviderAdapter = { ...ok, status: async () => ({ state: "success", raw: "complete", amount: 100 }) };
  assert.equal(await recheckAndSettle(attempt, { adapters: [short], settle }), "failed");
  assert.deepEqual(settled.at(-1), ["MBX1", true, 100, null], "the database refuses the mismatch");

  assert.equal(await recheckAndSettle({ ...attempt, status: "success" }, { adapters: [ok], settle }), "success");
});

test("cards go to Notch Pay's hosted checkout without a locked mobile channel", async () => {
  let sent = "";
  const { notchpay } = await import("../../supabase/functions/_shared/payments/providers");
  const p = notchpay((k: string) => ({ NOTCHPAY_PUBLIC_KEY: "pk", NOTCHPAY_HASH_KEY: "hk" } as Record<string, string>)[k],
    async (_u, init) => { sent = String(init?.body); return new Response(JSON.stringify({ authorization_url: "https://pay.notchpay.co/x", transaction: { reference: "trx" } }), { status: 201 }); });
  assert.ok(p.operators.includes("card"));
  const r = await p.collect({ reference: "MBX1", amount: 5000, phone: "237690000002", operator: "card", description: "Top-up", callbackUrl: "", returnUrl: "https://app/?payment=MBX1" });
  assert.equal(r.action.type, "redirect");
  assert.doesNotMatch(sent, /locked_channel/);
});

test("a payment the operator first refused is credited when it is finally confirmed", async () => {
  const attempt: AttemptRow = { reference: "R", amount: 500, provider: "p", provider_reference: "x", provider_data: null, status: "failed" };
  const calls: unknown[][] = [];
  const settle = async (...a: unknown[]) => { calls.push(a); return { status: "success" }; };
  const adapter = (state: "success" | "failed" | "pending") => ({ id: "p", status: async () => ({ state, raw: state, amount: 500 }) }) as never;
  assert.equal(await recheckAndSettle(attempt, { adapters: [adapter("pending")], settle }), "failed");
  assert.equal(await recheckAndSettle(attempt, { adapters: [adapter("failed")], settle }), "failed");
  assert.equal(calls.length, 0);
  assert.equal(await recheckAndSettle(attempt, { adapters: [adapter("success")], settle }), "success");
  assert.equal(calls.length, 1);
  assert.equal(await recheckAndSettle(attempt, { adapters: [adapter("success")], settle: async () => ({ status: "failed" }) }), "failed");
});

test("no clear answer: nobody else is asked, so the payer is never charged twice", async () => {
  const { campay, mtnMomo } = await import("../../supabase/functions/_shared/payments/providers");
  const env = envOf({ CAMPAY_USERNAME: "u", CAMPAY_PASSWORD: "p", MTN_MOMO_SUBSCRIPTION_KEY: "s", MTN_MOMO_API_USER: "u", MTN_MOMO_API_KEY: "k" });
  let second = 0;
  const other = { id: "notchpay", operators: ["mtn"], configured: () => true, collect: async () => { second++; return { providerReference: "x", action: { type: "approve_on_phone" } }; } } as unknown as ProviderAdapter;
  const lost = async (url: string) => { if (/token/.test(url)) return new Response(JSON.stringify({ token: "t", access_token: "t" })); throw new TypeError("connection reset"); };
  await assert.rejects(collectWithFailover(req, [campay(env, lost), other]), (e: { name: string; providerReference: string | null }) => e.name === "UncertainError" && e.providerReference === null);
  await assert.rejects(collectWithFailover(req, [mtnMomo(env, lost), other]), (e: { name: string; providerReference: string | null }) => e.name === "UncertainError" && (e.providerReference ?? "").length === 36);
  assert.equal(second, 0);
  // The host is down before anything was asked: the next one takes over.
  const down = async () => { throw new TypeError("refused"); };
  assert.equal((await collectWithFailover(req, [campay(env, down), other])).provider, "notchpay");
});
