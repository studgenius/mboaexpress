import assert from "node:assert/strict";
import { test } from "node:test";
import { assessSurveys, matchFaq, rulesAssess, rulesSupport, supportAnswer, themesOf, type SurveySummary } from "../../supabase/functions/_shared/assist/assist";

const FAQS = [
  { q: "The driver asks for more money than the fare shown. Do I have to pay?", a: "No. The fare is fixed before you confirm." },
  { q: "I left something in the vehicle. How do I get it back?", a: "Send a complaint with the date and route." },
];

test("matches the closest help article", () => {
  assert.equal(matchFaq("I forgot my bag in the vehicle", FAQS)?.faq.a, FAQS[1].a);
  assert.equal(matchFaq("driver wants more money", FAQS)?.faq.a, FAQS[0].a);
  assert.equal(matchFaq("hello", FAQS), null);
});

test("emergencies get the numbers at once and a hand-off, without the AI", async () => {
  const r = rulesSupport("A man with a weapon threatened me", FAQS);
  assert.ok(r.urgent && r.handoff);
  assert.match(r.answer, /117/);
  let called = false;
  const ai = await supportAnswer((k) => (k === "ANTHROPIC_API_KEY" ? "x" : undefined), { question: "I was attacked", history: [], role: "customer", faqs: FAQS }, async () => { called = true; return new Response("{}"); });
  assert.ok(ai.urgent);
  assert.equal(called, false);
});

test("asking for a person hands over", () => {
  assert.ok(rulesSupport("Can I speak to a human?", FAQS).handoff);
});

test("AI answer is parsed and an AI failure falls back to the articles", async () => {
  const ok = await supportAnswer((k) => (k === "ANTHROPIC_API_KEY" ? "x" : undefined), { question: "lost my phone in the car", history: [{ from: "bot", text: "Hi" }], role: "customer", faqs: FAQS },
    async (_u, init) => {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.messages[0].role, "user"); // history starting with the bot is trimmed
      return new Response(JSON.stringify({ content: [{ type: "text", text: '{"answer":"Send a complaint, call me on 690 00 00 01","handoff":true}' }] }));
    });
  assert.equal(ok.source, "ai");
  assert.doesNotMatch(ok.answer, /690/);
  const bad = await supportAnswer((k) => (k === "ANTHROPIC_API_KEY" ? "x" : undefined), { question: "I left something in the vehicle", history: [], role: "customer", faqs: FAQS }, async () => new Response("no", { status: 500 }));
  assert.equal(bad.source, "faq");
});

const SUMMARY: SurveySummary = {
  days: 90, responses: 5, nps: -20, promoters: 1, passives: 1, detractors: 3, by_role: { customer: 5 },
  averages: { ease: 4.2, price: 2.4, safety: 3.9 },
  comments: [
    { role: "customer", nps: 3, text: "Trop cher le soir" },
    { role: "customer", nps: 4, text: "The price is too expensive at night" },
    { role: "customer", nps: 2, text: "Long wait, no driver" },
    { role: "customer", nps: 10, text: "Driver was very polite" },
  ],
};

test("survey rules find themes, lowest area and actions", () => {
  const themes = themesOf(SUMMARY.comments);
  assert.equal(themes[0].id, "price");
  const a = rulesAssess(SUMMARY);
  assert.ok(a.findings.some((f) => f.includes("Value for money")));
  assert.ok(a.actions.some((x) => /fares/i.test(x.title)));
  assert.ok(a.actions.some((x) => /detractors/i.test(x.title)));
  assert.equal(rulesAssess({ ...SUMMARY, responses: 0, comments: [] }).findings.length, 0);
});

test("survey AI output is validated", async () => {
  const r = await assessSurveys((k) => (k === "ANTHROPIC_API_KEY" ? "x" : undefined), SUMMARY, async () => new Response(JSON.stringify({ content: [{ type: "text", text: '{"headline":"Prices hurt","findings":["a"],"actions":[{"title":"Cut night fares","why":"2 comments","impact":"huge"}]}' }] })));
  assert.equal(r.headline, "Prices hurt");
  assert.equal(r.actions[0].impact, "medium");
  assert.equal(r.themes[0].id, "price");
});

test("each country gives its own emergency numbers, and none is invented", async () => {
  const { helpLine, helpNumbers, policeNumber } = await import("../../supabase/functions/_shared/emergency");
  const bb = helpNumbers([{ label: "Fire", number: "311" }, { label: "Ambulance", number: "511" }, { label: "Police", number: "211" }]);
  assert.equal(helpLine(bb), "police 211, ambulance 511"); assert.equal(policeNumber(bb), "211");
  assert.equal(policeNumber(helpNumbers([{ label: "Emergency (police, gendarmerie, fire)", number: "112" }])), "112");
  assert.doesNotMatch(rulesSupport("I am in danger", FAQS, bb).answer, /117|113/);
  assert.match(rulesSupport("I am in danger", FAQS, []).answer, /call for help now, then/);
  assert.deepEqual(helpNumbers([{ label: "x", number: "javascript:1" }]), []);
});
