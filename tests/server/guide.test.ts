import { test } from "node:test";
import assert from "node:assert/strict";
import { writtenIn } from "../../web/src/lib/spoken-language.ts";
import { supportAnswer, supportSystem, rulesSupport } from "../../supabase/functions/_shared/assist/assist";

test("the language of a question is read from its small words", () => {
  for (const q of ["Comment payer mon chauffeur ?", "j'ai oublié mon sac", "Le chauffeur demande plus d'argent", "où est mon colis", "Kijan mwen ka peye ?"]) assert.equal(writtenIn(q), "fr", q);
  for (const q of ["How do I pay the driver?", "I left my bag", "where is my parcel", "Abeg, wetin be the price?", "driver dey ask more moni"]) assert.equal(writtenIn(q), "en", q);
  for (const q of ["ok", "Akwa", "123", ""]) assert.equal(writtenIn(q), null, q);
});
test("Awa and Bato introduce themselves as such, and answer in the person's language", async () => {
  assert.match(supportSystem("bato"), /You are Bato, a man/); assert.match(supportSystem(), /You are Awa, a woman/);
  let sent = "";
  await supportAnswer((k) => (k === "ANTHROPIC_API_KEY" ? "x" : undefined), { question: "Hola, ¿cómo pago?", history: [], role: "customer", faqs: [], guide: "bato" }, async (_u, init) => { sent = JSON.parse(String(init?.body)).system; return new Response(JSON.stringify({ content: [{ type: "text", text: '{"answer":"En efectivo.","handoff":false}' }] })); });
  assert.match(sent, /Bato/); assert.match(sent, /LAST message/);
});
test("danger is understood in Spanish and Portuguese too", () => {
  for (const q of ["Estoy en peligro", "Socorro, estou em perigo", "il a un couteau"]) assert.ok(rulesSupport(q, []).urgent, q);
});
