import assert from "node:assert/strict";
import { test } from "node:test";
import { euros, toTripInput, tripIso, tripTime } from "../../web/src/lib/abroad";
import { breakdownLines, type TripReceipt } from "../../web/src/lib/finance";

test("a time typed abroad is a clock in Cameroon, in summer and in winter", () => {
  assert.equal(tripIso("2026-07-14T08:00"), "2026-07-14T07:00:00.000Z");
  assert.equal(tripIso("2026-12-24T08:00"), "2026-12-24T07:00:00.000Z");
  assert.equal(tripTime("2026-07-14T08:00", "Europe/Paris")!.toISOString(), "2026-07-14T06:00:00.000Z");
  assert.equal(toTripInput(new Date("2026-12-31T23:30:00Z")), "2027-01-01T00:30");
  assert.equal(tripIso("2026-12-24"), null);
  assert.equal(tripIso(""), null);
});
test("euros use the fixed rate of the CFA franc", () => assert.equal(euros(6560), "≈ 10.00 €"));

test("the busy-time part and the tier are named on the receipt, and the lines add up", () => {
  const r = { ride_id: "x", receipt_no: "R", issued_at: "", service_type: "standard", payment_method: "Cash", distance_km: 5, duration_min: 10, base_fare: 500, per_km_rate: 300, per_minute_rate: 0, min_fare: 0,
    distance_amount: 1500, time_amount: 0, minimum_topup: 0, adjustment: 0, busy_pct: 20, busy_amount: 400, fare: 2400, commission_pct: 11, commission: 264, pass_applied: false, loyalty_tier: "gold", driver_earning: 2136, estimated: false } as TripReceipt;
  const lines = breakdownLines(r);
  assert.equal(lines.filter((l) => l.kind === "add").reduce((s, l) => s + l.amount, 0), 2400);
  assert.match(lines.find((l) => /commission/.test(l.label))!.detail!, /11% \(Gold driver\)/);
});

test("sending parcels home is for people far from Africa and the Caribbean", async () => {
  const { inDiaspora } = await import("../../web/src/lib/abroad");
  for (const z of ["Europe/Paris", "America/New_York", "America/Toronto", "Asia/Dubai"]) assert.equal(inDiaspora(z), true, z);
  for (const z of ["Africa/Douala", "Africa/Abidjan", "America/Barbados", "America/Grenada", "America/Martinique", "Indian/Mauritius", "UTC", ""]) assert.equal(inDiaspora(z), false, z);
});

test("the version in the menu is the one of the package", async () => {
  const { readFileSync } = await import("node:fs");
  const { APP_VERSION } = await import("../../web/src/lib/version");
  assert.equal(JSON.parse(readFileSync("web/package.json", "utf8")).version, APP_VERSION);
});
