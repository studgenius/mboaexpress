// Run: npx tsx --test tests/server/*.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";

import { buildSosMessage, normalisePhone, sendSms, type SosContext } from "../../supabase/functions/_shared/sms/sms";

const ctx: SosContext = {
  user_name: "Amina Ngo",
  latitude: 4.05123,
  longitude: 9.70456,
  created_at: "2026-12-04T14:05:00Z",
  contacts: [{ id: "c1", name: "Mama", phone: "677 00 00 01" }],
  ride: { pickup: "Rond-point Deïdo, Douala", destination: "Aéroport International de Douala, Douala", status: "in_progress", driver_name: "Eric Fotso", vehicle: "Car", plate: "LT 123 AB" },
};

test("normalisePhone handles Cameroon formats and rejects junk", () => {
  assert.equal(normalisePhone("677 00 00 01"), "+237677000001");
  assert.equal(normalisePhone("237677000001"), "+237677000001");
  assert.equal(normalisePhone("+237 6 77-00-00-01"), "+237677000001");
  assert.equal(normalisePhone("00237677000001"), "+237677000001");
  assert.equal(normalisePhone("+33612345678"), "+33612345678");
  assert.equal(normalisePhone("12345"), null);
  assert.equal(normalisePhone("777000001"), null);
});

test("SOS text has first name, Douala time, map link, trip, plate and police number", () => {
  const text = buildSosMessage(ctx);
  assert.match(text, /^MboaExpress SOS: Amina needs help \(15:05\)\./);
  assert.match(text, /https:\/\/maps\.google\.com\/\?q=4\.05123,9\.70456/);
  assert.match(text, /Trip Rond-point Deïdo > Aéroport International de Douala, Car LT 123 AB, driver Eric\./);
  assert.match(text, /Police 117\.$/);
  assert.ok(text.length <= 300, `too long: ${text.length}`);
  assert.ok(!text.includes("Ngo"), "surname should not be sent");
});

test("SOS text without position or trip", () => {
  const text = buildSosMessage({ ...ctx, latitude: null, longitude: null, ride: null });
  assert.match(text, /Location not shared\./);
  assert.ok(!text.includes("Trip"));
});

test("log provider sends nothing over the network", async () => {
  let called = false;
  const r = await sendSms(() => undefined, "677000001", "hi", async () => { called = true; return new Response("{}"); });
  assert.deepEqual(r, { ok: true, provider: "log" });
  assert.equal(called, false);
});

test("invalid number is refused before any provider call", async () => {
  const r = await sendSms((k) => (k === "SMS_PROVIDER" ? "twilio" : undefined), "abc", "hi");
  assert.equal(r.ok, false);
  assert.equal(r.error, "invalid phone number");
});

test("Orange: gets a token, then sends to the encoded sender URL", async () => {
  const env = (k: string) => ({ SMS_PROVIDER: "orange", ORANGE_SMS_CLIENT_ID: "id", ORANGE_SMS_CLIENT_SECRET: "sec", ORANGE_SMS_SENDER: "+2370000", ORANGE_SMS_SENDER_NAME: "MboaExpress" } as Record<string, string>)[k];
  const calls: { url: string; init?: RequestInit }[] = [];
  const fake = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (url.endsWith("/oauth/v3/token")) return new Response(JSON.stringify({ access_token: "tok" }));
    return new Response("{}", { status: 201 });
  };
  const r = await sendSms(env, "699000002", "SOS test", fake);
  assert.deepEqual(r, { ok: true, provider: "orange" });
  assert.equal(calls[0].init?.headers && (calls[0].init.headers as Record<string, string>).Authorization, `Basic ${btoa("id:sec")}`);
  assert.equal(calls[1].url, "https://api.orange.com/smsmessaging/v1/outbound/tel%3A%2B2370000/requests");
  const body = JSON.parse(String(calls[1].init?.body)).outboundSMSMessageRequest;
  assert.equal(body.address, "tel:+237699000002");
  assert.equal(body.senderName, "MboaExpress");
  assert.equal(body.outboundSMSTextMessage.message, "SOS test");
});

test("Twilio: form-encoded with basic auth; failures reported", async () => {
  const env = (k: string) => ({ SMS_PROVIDER: "twilio", TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "t", TWILIO_FROM: "+15550001111" } as Record<string, string>)[k];
  let sent = "";
  const ok = await sendSms(env, "677000001", "hello", async (url, init) => {
    assert.equal(url, "https://api.twilio.com/2010-04-01/Accounts/AC1/Messages.json");
    sent = String(init?.body);
    return new Response("{}", { status: 201 });
  });
  assert.equal(ok.ok, true);
  assert.equal(new URLSearchParams(sent).get("To"), "+237677000001");
  const bad = await sendSms(env, "677000001", "hello", async () => new Response("no", { status: 400 }));
  assert.deepEqual(bad, { ok: false, provider: "twilio", error: "send HTTP 400" });
});

test("missing provider settings fail clearly", async () => {
  const r = await sendSms((k) => (k === "SMS_PROVIDER" ? "orange" : undefined), "677000001", "x");
  assert.deepEqual(r, { ok: false, provider: "orange", error: "Orange SMS is not configured" });
});

test("falls back to the next provider when the first fails", async () => {
  const env = (k: string) => ({ SMS_PROVIDER: "orange,twilio", ORANGE_SMS_CLIENT_ID: "id", ORANGE_SMS_CLIENT_SECRET: "s", TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "t", TWILIO_FROM: "+1555" } as Record<string, string>)[k];
  const r = await sendSms(env, "677000001", "x", async (url) => {
    if (url.includes("orange.com/oauth")) return new Response(JSON.stringify({ access_token: "tok" }));
    if (url.includes("orange.com")) return new Response("blocked", { status: 503 });
    return new Response("{}", { status: 201 });
  });
  assert.deepEqual(r, { ok: true, provider: "twilio" });
});

test("SOS text in French with the live link: the links are never cut", () => {
  const link = `https://mboaexpress.vercel.app/?track=${"a".repeat(48)}`;
  const long = { ...ctx, language: "fr", ride: { ...ctx.ride!, pickup: "Carrefour de la Station Total de Bonamoussadi", destination: "Grand marché central de New Bell" } };
  const text = buildSosMessage(long, "117", "Africa/Douala", link);
  assert.match(text, /^MboaExpress SOS : Amina a besoin d'aide/);
  assert.ok(text.includes(link) && text.includes("?q=4.05123,9.70456") && text.endsWith("Police 117."));
  assert.ok(text.length <= 300, `too long: ${text.length}`);
});
test("SOS text for a police station names the person and gives the phone", () => {
  const text = buildSosMessage({ ...ctx, language: "fr", user_phone: "+237677000009" }, "117", "Africa/Douala", null, true);
  assert.match(text, /Amina Ngo a besoin d'aide/); assert.match(text, /Tel \+237677000009\.$/);
});
