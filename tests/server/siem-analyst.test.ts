// Run: npx tsx --test tests/server/*.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";

import { analyse, minimiseReport, parseBriefing, ruleBasedBriefing } from "../../supabase/functions/_shared/siem/analyst";

const report = {
  score: 62,
  events: { open: 3 },
  open_items: [
    { id: "e1", type: "fraud_scam", severity: "high", description: "Possible Mobile Money PIN/code request in trip chat", action: "Isolate the sender", occurrences: 2, user: "d***@test" },
    { id: "e2", type: "config_risk", severity: "high", description: "Demo wallet top-ups are ON", action: "Turn off", occurrences: 1 },
  ],
  riskiest_accounts: [{ user_id: "11111111-2222-3333-4444-555555555555", account: "eve@example.com", risk: 40 }],
  payments: { attempts: 20, success_rate_pct: 85, pending: 1 },
  privacy: { overdue_deletions: 1, open_incidents: 0 },
  access: { demo_topups_on: true },
  note: "call me on +237 670 00 00 01",
};

test("minimiseReport drops ids and scrubs emails and phone numbers", () => {
  const text = JSON.stringify(minimiseReport(report));
  assert.ok(!text.includes("11111111-2222"), "user id leaked");
  assert.ok(!text.includes("eve@example.com"), "email leaked");
  assert.ok(!text.includes("670 00 00 01"), "phone leaked");
  assert.ok(!text.includes('"e1"'), "event id leaked");
  assert.ok(text.includes("[email]") && text.includes("[number]"));
  assert.ok(text.includes("PIN/code request"), "useful content removed");
});

test("rule-based briefing covers score, payments, privacy and demo mode", () => {
  const b = ruleBasedBriefing(report);
  assert.equal(b.model, "rules");
  assert.match(b.summary, /62\/100/);
  assert.match(b.summary, /85% success/);
  assert.match(b.summary, /1 overdue deletion/);
  assert.match(b.summary, /Demo wallet top-ups/);
  assert.equal(b.priorities.length, 2);
  assert.equal(b.priorities[0].action, "Isolate the sender");
});

test("parseBriefing accepts fenced JSON and clamps bad severities", () => {
  const b = parseBriefing('```json\n{"summary":"ok","priorities":[{"title":"t","severity":"urgent","why":"w","action":"a"}]}\n```', "m");
  assert.ok(b);
  assert.equal(b!.priorities[0].severity, "medium");
  assert.equal(parseBriefing("no json here", "m"), null);
});

test("analyse uses rules without a key and never calls the network", async () => {
  let called = false;
  const b = await analyse(report, () => undefined, async () => { called = true; return new Response("{}"); });
  assert.equal(called, false);
  assert.equal(b.model, "rules");
});

test("analyse sends a minimised report to Claude and reads the answer", async () => {
  let sent = "";
  const env = (k: string) => ({ ANTHROPIC_API_KEY: "sk-test", ANTHROPIC_MODEL: "claude-test" } as Record<string, string>)[k];
  const fakeFetch = async (url: string, init?: RequestInit) => {
    assert.equal(url, "https://api.anthropic.com/v1/messages");
    sent = String(init?.body);
    return new Response(JSON.stringify({ content: [{ type: "text", text: '{"summary":"Two high risks.","priorities":[{"title":"PIN scam","severity":"high","why":"chat","action":"Isolate"}]}' }] }));
  };
  const b = await analyse(report, env, fakeFetch);
  assert.equal(b.model, "claude-test");
  assert.equal(b.summary, "Two high risks.");
  assert.ok(!sent.includes("eve@example.com") && !sent.includes("11111111-2222"), "personal data sent to the AI");
});

test("analyse falls back to rules when the AI call fails", async () => {
  const env = (k: string) => (k === "ANTHROPIC_API_KEY" ? "sk-test" : undefined);
  const b = await analyse(report, env, async () => new Response("down", { status: 529 }));
  assert.equal(b.model, "rules");
});
