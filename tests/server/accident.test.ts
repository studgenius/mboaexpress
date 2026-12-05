import assert from "node:assert/strict";
import { test } from "node:test";
import { accidentEmail, accidentSms, reportLink } from "../../supabase/functions/_shared/accident/share";

const info = { token: "abc123", occurred_at: "2026-12-05T14:30:00Z", location_text: "Carrefour Ndokoti, Douala", injuries: "minor", driver: "Eric Mbarga", plate: "LT 451 CM", insurer: "AXA Cameroun", policy: "POL-998" };

test("report link and SMS fit one or two texts", () => {
  const link = reportLink("https://app.mboaexpress.cm/", info.token);
  assert.equal(link, "https://app.mboaexpress.cm/?accident=abc123");
  const sms = accidentSms(info, link);
  assert.ok(sms.length <= 320, String(sms.length));
  assert.match(sms, /LT 451 CM/);
  assert.match(sms, /AXA Cameroun police POL-998/);
  assert.match(sms, /blessés légers/);
  assert.ok(sms.endsWith(link));
  const long = accidentSms({ ...info, location_text: "x".repeat(60), insurer: "y".repeat(80), policy: "z".repeat(40) }, link);
  assert.ok(long.length <= 320 && long.includes(link));
});

test("email is bilingual and escapes HTML", () => {
  const m = accidentEmail({ ...info, driver: "<b>Eric</b>" }, "https://x/?accident=abc");
  assert.match(m.subject, /LT 451 CM/);
  assert.match(m.text, /A MboaExpress partner driver reports a road accident/);
  assert.doesNotMatch(m.html, /<b>Eric<\/b>/);
  assert.match(m.html, /href="https:\/\/x\/\?accident=abc"/);
});
