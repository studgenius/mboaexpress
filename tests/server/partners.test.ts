import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanDraft, draftContract, templateContract, type ContractContext } from "../../supabase/functions/_shared/partners/contract";
import { appUrl, corsHeaders } from "../../supabase/functions/_shared/http/cors";

const ctx = (over: Partial<ContractContext> = {}): ContractContext => ({
  vendor: { name: "Boulangerie Akwa", category: "bakery", address: "Rue Joss, Akwa", city: "Douala", phone: "690000401", contact_name: "Fatou Baker", contact_title: "Gérante", rccm: null, niu: null, opening_hours: "Lun–Sam 6h–21h" },
  terms: { commission_pct: 15, payout_frequency: "weekly", min_payout: 5000, prep_minutes: 20, clauses: ["commission_payouts", "quality_hygiene", "data_protection", "promotions"] },
  company: { name: "MboaExpress", city: "Douala", country: "Cameroun" },
  language: "fr", next_version: 1, ...over,
});

test("template: French contract with the agreed terms, missing facts marked", () => {
  const t = templateContract(ctx());
  assert.match(t, /^# CONTRAT DE PARTENARIAT/);
  assert.match(t, /15 %/);
  assert.match(t, /hebdomadaire/);
  assert.match(t, /20 minutes/);
  assert.match(t, /loi n° 2024\/017/);
  assert.match(t, /OHADA/);
  assert.match(t, /RCCM \[à compléter\]/);
  assert.match(t, /boulangerie-pâtisserie/);
});

test("template: only the chosen clauses; English version", () => {
  const t = templateContract(ctx({ terms: { ...ctx().terms, clauses: ["commission_payouts"] } }));
  assert.doesNotMatch(t, /Qualité et hygiène|Promotions et visibilité|Données personnelles/);
  const en = templateContract(ctx({ language: "en" }));
  assert.match(en, /^# PARTNERSHIP AGREEMENT/);
  assert.match(en, /\*\*15%\*\*/);
  assert.match(en, /\[to be completed\]/);
});

test("without the AI the template is used; AI text kept only if complete and with the commission", async () => {
  const none = await draftContract(() => undefined, ctx(), undefined);
  assert.equal(none.drafted_by, "template");
  const good = "# CONTRAT\n\n## Article 1\n" + "Texte du contrat. ".repeat(60) + " commission de 15 % sur les articles.";
  const ai = await draftContract((k) => (k === "ANTHROPIC_API_KEY" ? "x" : undefined), ctx(), "Mention the croissants", async (_u, init) => {
    assert.match(String(JSON.parse(String(init?.body)).messages[0].content), /croissants/);
    return new Response(JSON.stringify({ content: [{ type: "text", text: "```markdown\n" + good + "\n```" }] }));
  });
  assert.equal(ai.drafted_by, "ai");
  assert.doesNotMatch(ai.body, /```/);
  const wrongPct = await draftContract((k) => (k === "ANTHROPIC_API_KEY" ? "x" : undefined), ctx(), undefined, async () =>
    new Response(JSON.stringify({ content: [{ type: "text", text: good.replace("15 %", "10 %") }] })));
  assert.equal(wrongPct.drafted_by, "template");
  assert.equal(cleanDraft("too short"), null);
});

test("CORS accepts several app addresses", () => {
  const req = (o: string) => new Request("https://x", { headers: { origin: o } });
  const list = "https://mboaexpress.vercel.app/, http://localhost:5173";
  assert.equal(corsHeaders(req("http://localhost:5173"), list)["Access-Control-Allow-Origin"], "http://localhost:5173");
  assert.equal(corsHeaders(req("https://evil.example"), list)["Access-Control-Allow-Origin"], "https://mboaexpress.vercel.app");
  assert.equal(corsHeaders(req("https://a"), undefined)["Access-Control-Allow-Origin"], "*");
  assert.equal(appUrl(list), "https://mboaexpress.vercel.app");
});

test("contract: kind-of-business paragraph uses the profile", () => {
  const bar = templateContract(ctx({ vendor: { ...ctx().vendor, category: "bar" }, profile: { alcohol_licence: "DLA-2026-77" } }));
  assert.match(bar, /licence de débit de boissons n° DLA-2026-77/);
  assert.match(bar, /pièce d'identité/);
  const pharma = templateContract(ctx({ vendor: { ...ctx().vendor, category: "pharmacy" }, language: "en", profile: { pharmacist_name: "Dr Ngo" } }));
  assert.match(pharma, /Dr Ngo, pharmacist registered/);
  assert.match(pharma, /No\. \[to be completed\]/);
  assert.match(templateContract(ctx()), /allergènes/);
  assert.doesNotMatch(templateContract(ctx({ vendor: { ...ctx().vendor, category: "other" } })), /2\.4/);
});

test("cors: lists, wildcard patterns and localhost", () => {
  const h = (origin: string, allowed: string) => corsHeaders(new Request("https://x/f", { headers: { origin } }), allowed)["Access-Control-Allow-Origin"];
  const list = "https://mboaexpress.vercel.app,https://mboaexpress-*.vercel.app";
  assert.equal(h("https://mboaexpress.vercel.app", list), "https://mboaexpress.vercel.app");
  assert.equal(h("https://mboaexpress-git-main-lib.vercel.app", list), "https://mboaexpress-git-main-lib.vercel.app");
  assert.equal(h("https://evil.vercel.app", list), "https://mboaexpress.vercel.app");
  assert.equal(h("https://mboaexpress-x.vercel.app.evil.com", list), "https://mboaexpress.vercel.app");
  assert.equal(h("http://localhost:5173", list), "http://localhost:5173");
  assert.equal(appUrl("https://*.vercel.app,https://app.mboa.cm/"), "https://app.mboa.cm");
});

test("cors: other addresses of the same Vercel project, and announced headers", () => {
  const req = (origin: string, asked = "") => new Request("https://x/f", { method: "OPTIONS", headers: { origin, ...(asked ? { "access-control-request-headers": asked } : {}) } });
  const allowed = "https://mboaexpress.vercel.app";
  assert.equal(corsHeaders(req("https://mboaexpress-git-main-liberte-louisons-projects.vercel.app"), allowed)["Access-Control-Allow-Origin"], "https://mboaexpress-git-main-liberte-louisons-projects.vercel.app");
  assert.equal(corsHeaders(req("https://mboaexpressevil.vercel.app"), allowed)["Access-Control-Allow-Origin"], allowed);
  assert.equal(corsHeaders(req("https://other-mboaexpress.vercel.app"), allowed)["Access-Control-Allow-Origin"], allowed);
  const h = corsHeaders(req("https://mboaexpress.vercel.app", "authorization, X-Supabase-Client-Platform, content-type, bad header!"), allowed)["Access-Control-Allow-Headers"];
  assert.match(h, /x-supabase-client-platform/);
  assert.match(h, /traceparent/);
  assert.doesNotMatch(h, /bad header/);
});

test("contract: complete articles, numbered without gaps, in both languages", () => {
  const fr = templateContract(ctx({ terms: { ...ctx().terms, clauses: ["commission_payouts", "data_protection"] } }));
  const nums = [...fr.matchAll(/^## Article (\d+) – /gm)].map((m) => Number(m[1]));
  assert.deepEqual(nums, nums.map((_, i) => i + 1));
  for (const t of ["Objet", "Définitions", "Durée et entrée en vigueur", "Obligations de MboaExpress", "Commission et versements", "Données personnelles", "Force majeure", "Résiliation", "Notifications", "Acceptation électronique et preuve"]) assert.match(fr, new RegExp(`– ${t}`));
  assert.doesNotMatch(fr, /Qualité et hygiène/);
  assert.match(fr, /loi n° 2010\/021/);
  const en = templateContract(ctx({ language: "en" }));
  for (const t of ["Purpose", "Obligations of MboaExpress", "Commission and payouts", "Quality and hygiene", "Termination", "Electronic acceptance and evidence"]) assert.match(en, new RegExp(`^## \\d+\\. ${t}$`, "m"));
  assert.match(en, /\*\*15%\*\*/);
});

test("freight forwarder contracts carry the parcel obligations (screening, customs broker, handover)", () => {
  const fr = templateContract(ctx({ vendor: { ...ctx().vendor, name: "Fret Express", category: "forwarder" }, profile: { customs_broker: "Transit Wouri SARL", regulated_agent: true } }));
  assert.match(fr, /commissionnaire agréé \(Transit Wouri SARL\)/);
  assert.match(fr, /code à 4 chiffres/);
  const en = templateContract(ctx({ language: "en", vendor: { ...ctx().vendor, name: "Fret Express", category: "forwarder" }, profile: {} }));
  assert.match(en, /licensed customs broker \(\[to be completed\]\)/);
});
