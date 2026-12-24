// Run: npx tsx --test tests/server/*.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";

import { inspect, latestByType, parseInspection, rulesInspection, type PhotoFile } from "../../supabase/functions/_shared/verification/inspect";
import { buildDossierEmail, sendDossier } from "../../supabase/functions/_shared/verification/dossier";

const REQUIRED = ["inside", "outside_front", "outside_back", "outside_side", "license_document", "insurance_document"];
const envOf = (vars: Record<string, string>) => (name: string) => vars[name];
const file = (id: string, photo_type: string, bytes = 200_000): PhotoFile => ({ id, photo_type, storage_path: `u/a/${photo_type}.jpg`, bytes, type: "image/jpeg", base64: "AAAA" });

test("latestByType keeps the newest photo of each type", () => {
  const out = latestByType([{ id: "2", photo_type: "inside", storage_path: "b" }, { id: "1", photo_type: "inside", storage_path: "a" }]);
  assert.deepEqual(out.map((p) => p.id), ["2"]);
});

test("rules never approve, and name missing and tiny photos", () => {
  const r = rulesInspection([file("1", "inside", 10_000), file("2", "outside_front")], REQUIRED);
  assert.equal(r.overall, "needs_review");
  assert.equal(r.model, "rules");
  assert.match(r.summary, /Missing: rear of the vehicle/);
  assert.match(r.photos[0].notes, /too small/);
  assert.match(r.summary, /AI review is not configured/);
});

test("AI answer: clean photos pass, damage or unreadable text needs a person", () => {
  const files = REQUIRED.map((t, i) => file(String(i), t));
  const ok = JSON.stringify({ photos: files.map((_, i) => ({ index: i, view_matches: true, usable: true, damage: "none", cleanliness: "good", issues: [] })), summary: "All good." });
  assert.equal(parseInspection(ok, files, REQUIRED, "m")?.overall, "pass");
  const bad = JSON.parse(ok); bad.photos[2] = { index: 2, view_matches: true, usable: true, damage: "major", issues: ["Rear bumper broken"] };
  bad.photos[4] = { index: 4, view_matches: true, usable: true, document_readable: false, issues: [] };
  const r = parseInspection("```json\n" + JSON.stringify(bad) + "\n```", files, REQUIRED, "m")!;
  assert.equal(r.overall, "needs_review");
  assert.match(r.photos[2].notes, /damage: major; Rear bumper broken/);
  assert.match(r.photos[4].notes, /text not readable/);
  assert.equal(parseInspection("no json", files, REQUIRED, "m"), null);
});

test("inspect falls back to rules without a key or when the AI fails", async () => {
  const files = REQUIRED.map((t, i) => file(String(i), t));
  assert.equal((await inspect(envOf({}), files, REQUIRED, {})).model, "rules");
  const failing = await inspect(envOf({ ANTHROPIC_API_KEY: "k" }), files, REQUIRED, {}, async () => new Response("down", { status: 500 }));
  assert.equal(failing.model, "rules");
});

test("dossier email is bilingual, has the facts and the file links", () => {
  const e = buildDossierEmail("abcdef12-3456-7890-abcd-ef1234567890", "Délégation Régionale des Transports du Littoral",
    { driver: { name: "Vic Verif", phone: "+237690000081", id_number: "ID1" }, licence: { number: "CM-1", expiry: "2030-01-01" }, vehicle: { type: "Car", model: "Corolla", plate: "LT 900 VV" }, insurance: { provider: "Activa" } },
    [{ photo_type: "outside_back", url: "https://x/signed" }], "Rear photo is blurry.");
  assert.equal(e.ref, "MBX-ABCDEF12");
  assert.match(e.subject, /Vic Verif — LT 900 VV/);
  assert.match(e.text, /Permis \/ Licence: CM-1, exp\. 2030-01-01/);
  assert.match(e.text, /rear of the vehicle with the number plate: https:\/\/x\/signed/);
  assert.match(e.html, /<a href="https:\/\/x\/signed">/);
});

test("sendDossier only emails when fully configured", async () => {
  const email = { subject: "s", text: "t", html: "h" };
  assert.deepEqual((await sendDossier(envOf({}), email)).channel, "log");
  let body = "";
  const sent = await sendDossier(envOf({ AUTHORITY_CHANNEL: "email", RESEND_API_KEY: "k", AUTHORITY_EMAIL: "drt@example.cm", MAIL_FROM: "MboaExpress <no-reply@mboa.cm>" }), email,
    async (_u, init) => { body = String(init?.body); return new Response("{}", { status: 200 }); });
  assert.equal(sent.ok, true);
  assert.match(body, /"to":\["drt@example.cm"\]/);
  // A file from Grenada never goes to the authority of Cameroon.
  const never = async () => { throw new Error('sent'); };
  assert.equal((await sendDossier(envOf({ AUTHORITY_CHANNEL: "email", RESEND_API_KEY: "k", AUTHORITY_EMAIL: "drt@example.cm", MAIL_FROM: "x" }), email, never as never, "GD")).channel, "log");
});
