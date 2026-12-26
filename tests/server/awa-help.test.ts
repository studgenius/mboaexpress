import { test } from "node:test";
import assert from "node:assert/strict";
import { byInterest, closest, isUrgent } from "../../web/src/lib/ask.ts";
import { matchFaq } from "../../supabase/functions/_shared/assist/assist.ts";
import { ADMIN_FAQS, DRIVER_FAQS, PARCEL_FAQS, PARTNER_FAQS, SAFETY_FAQS } from "../../web/src/lib/faqs.ts";
import fr from "../../web/src/i18n/fr.ts";

const french = [...SAFETY_FAQS, ...PARCEL_FAQS].map((f) => ({ q: (fr as Record<string, string>)[f.q] ?? f.q, a: (fr as Record<string, string>)[f.a] ?? f.a }));
const at = (q: string) => (fr as Record<string, string>)[q];

test("every help article exists in French", () => {
  for (const f of [...SAFETY_FAQS, ...PARCEL_FAQS, ...DRIVER_FAQS, ...PARTNER_FAQS, ...ADMIN_FAQS]) assert.ok(at(f.q) && at(f.a), f.q);
});
test("ordinary French questions reach the right article, on the phone and on the server", () => {
  const cases: [string, string][] = [
    ["j’ai oublié mon sac dans la voiture", "I left something in the vehicle. How do I get it back?"],
    ["mon chauffeur demande plus d’argent", "The driver asks for more money than the fare shown. Do I have to pay?"],
    ["comment envoyer un colis", "How do I send a parcel [to]?"],
  ];
  for (const [q, want] of cases) {
    assert.equal(closest(q, french)?.q, at(want), q);
    assert.equal(matchFaq(q, french)?.faq.q, at(want), q);
  }
});
test("nonsense gets no made-up answer; danger is seen first", () => {
  assert.equal(closest("asdf qwer", french), null);
  assert.ok(isUrgent("au secours, il me menace")); assert.ok(!isUrgent("où est mon reçu ?"));
  assert.equal(byInterest("colis", french).length, french.length);
});
