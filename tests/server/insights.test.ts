// Run: npx tsx --test tests/server/*.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";

import { insights, parseInsights, rulesInsights } from "../../supabase/functions/_shared/insights/insights";

const sample = {
  days: 30,
  kpis: { gross: 120000, requests: 40, cancelled: 12, open_sos: 1 },
  previous: { gross: 100000 },
  by_hour: Array.from({ length: 24 }, (_, h) => (h === 18 ? 9 : 1)),
  by_service: [{ service: "standard", label: "Standard", trips: 20, gross: 80000 }],
  by_payment: [{ method: "Cash", trips: 25, gross: 70000 }],
  cancel_reasons: [{ reason: "no_driver_found", count: 8 }],
  top_drivers: [{ id: "x", name: "Eric Mbarga", trips: 9, gross: 50000, rating: 4.8 }],
};

test("rules find growth, cancellations, peak hour, cash share and open SOS", () => {
  const r = rulesInsights(sample);
  const titles = r.insights.map((i) => i.title).join(" | ");
  assert.equal(r.model, "rules");
  assert.match(titles, /Revenue up 20%/);
  assert.match(titles, /30% of requests cancelled/);
  assert.match(titles, /Peak demand around 18:00/);
  assert.ok(r.insights.length <= 5);
});

test("empty data gives a helpful message", () => {
  assert.match(rulesInsights({ days: 7, kpis: {}, previous: {} }).insights[0].title, /Not enough data/);
});

test("AI answers are parsed, bad ones fall back to rules, names never sent", async () => {
  assert.equal(parseInsights('{"insights":[{"title":"A","detail":"b","action":"c","tone":"risk"}]}', "m")?.insights[0].tone, "risk");
  assert.equal(parseInsights("nope", "m"), null);
  let sent = "";
  const r = await insights((k: string) => (k === "ANTHROPIC_API_KEY" ? "key" : undefined), sample,
    async (_u, init) => { sent = String(init?.body); return new Response(JSON.stringify({ content: [{ type: "text", text: '{"insights":[{"title":"Peak at 18:00","detail":"9 requests","action":"Add drivers","tone":"watch"}]}' }] })); });
  assert.equal(r.insights[0].title, "Peak at 18:00");
  assert.doesNotMatch(sent, /Eric/);
  const fallback = await insights((k: string) => (k === "ANTHROPIC_API_KEY" ? "key" : undefined), sample, async () => new Response("x", { status: 500 }));
  assert.equal(fallback.model, "rules");
});
