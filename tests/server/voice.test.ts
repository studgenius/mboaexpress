// Run: npx tsx --test tests/server/*.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";

import { bridgeXml, placeBridgedCall, voiceMode } from "../../supabase/functions/_shared/voice/voice";

const envOf = (vars: Record<string, string>) => (name: string) => vars[name];

test("voiceMode is direct unless Africa's Talking is fully configured", () => {
  assert.equal(voiceMode(envOf({})), "direct");
  assert.equal(voiceMode(envOf({ VOICE_PROVIDER: "africastalking", AT_USERNAME: "u" })), "direct");
  assert.equal(voiceMode(envOf({ VOICE_PROVIDER: "africastalking", AT_USERNAME: "u", AT_API_KEY: "k", AT_VOICE_NUMBER: "+237600000000", VOICE_CALLBACK_SECRET: "s" })), "africastalking");
});

test("bridge XML dials the other person and escapes input", () => {
  const x = bridgeXml("+237690000004", "driver");
  assert.match(x, /<Say>MboaExpress\. Connecting you to your driver\.<\/Say>/);
  assert.match(x, /<Dial phoneNumbers="\+237690000004"/);
  assert.match(bridgeXml('"><x', "passenger"), /phoneNumbers="&quot;&gt;&lt;x"/);
  assert.match(bridgeXml(null), /no longer available/);
});

test("placeBridgedCall sends the session id and reads the provider's answer", async () => {
  let sent = "";
  const ok = await placeBridgedCall(
    envOf({ AT_USERNAME: "mboa", AT_API_KEY: "key", AT_VOICE_NUMBER: "+237600000000", AT_ENV: "sandbox" }),
    "+237690000002", "11111111-2222-3333-4444-555555555555",
    async (url, init) => { sent = `${url} ${init?.body}`; return new Response(JSON.stringify({ entries: [{ status: "Queued" }], errorMessage: "None" })); },
  );
  assert.deepEqual(ok, { ok: true });
  assert.match(sent, /^https:\/\/voice\.sandbox\.africastalking\.com\/call /);
  assert.match(sent, /clientRequestId=11111111-2222-3333-4444-555555555555/);
  const bad = await placeBridgedCall(envOf({}), "+237690000002", "x", async () => new Response(JSON.stringify({ entries: [{ status: "InvalidPhoneNumber" }] })));
  assert.equal(bad.ok, false);
});
