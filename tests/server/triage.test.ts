// Run: npx tsx --test tests/server/*.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";

import { parseTriage, rulesTriage, triage } from "../../supabase/functions/_shared/triage/triage";

test("rules spot crimes, safety, double charges, lost items and app issues (FR/EN)", () => {
  assert.equal(rulesTriage({ category: "general", subject: "Agression", description: "Le chauffeur m'a menacé avec un couteau et a volé mon sac" }).route, "police_report_advised");
  const pay = rulesTriage({ category: "trip", subject: "Payé deux fois", description: "J'ai été débité deux fois sur MoMo pour la même course" });
  assert.equal(pay.category, "payment"); assert.equal(pay.nature, "Charged twice"); assert.equal(pay.route, "payments_team");
  assert.equal(rulesTriage({ category: "general", subject: "Lost phone", description: "I left my phone in the car this morning" }).nature, "Lost item");
  assert.equal(rulesTriage({ category: "general", subject: "App", description: "The app crashes at login" }).priority, "low");
  assert.equal(rulesTriage({ category: "driver", subject: "Rude", description: "Driver was rude. Unacceptable, never again!!!" }).sentiment, "angry");
});

test("AI answer is validated and phone numbers are masked; failures fall back to rules", async () => {
  const t = parseTriage('{"category":"payment","nature":"Refund","priority":"high","sentiment":"upset","summary":"Call me on +237 690 00 00 02","route":"payments_team","confidence":91}', "m")!;
  assert.equal(t.route, "payments_team"); assert.match(t.summary, /\[number\]/);
  assert.equal(parseTriage('{"category":"x","priority":"mega","route":"president"}', "m")?.route, "support");
  const f = await triage((k: string) => (k === "ANTHROPIC_API_KEY" ? "k" : undefined), { category: "general", subject: "x", description: "y" }, async () => new Response("x", { status: 500 }));
  assert.equal(f.model, "rules");
});
