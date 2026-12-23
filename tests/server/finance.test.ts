import assert from "node:assert/strict";
import { test } from "node:test";
import { breakdownLines, receiptsCsv, type TripReceipt } from "../../web/src/lib/finance";

const base: TripReceipt = {
  ride_id: "r1", receipt_no: "MBX-2026-000042", issued_at: "2026-12-05T15:00:00Z", service_type: "standard", payment_method: "MboaExpress Wallet",
  distance_km: 7.4, duration_min: 22, base_fare: 500, per_km_rate: 400, per_minute_rate: 50, min_fare: 1000,
  distance_amount: 2960, time_amount: 1100, minimum_topup: 0, adjustment: 1505, fare: 6065, commission_pct: 15, commission: 910, pass_applied: false, driver_earning: 5155, estimated: false,
};

const sumAdds = (ls: ReturnType<typeof breakdownLines>) => ls.filter((l) => l.kind === "add" || (l.kind === "sub" && l.label.startsWith("Discount"))).reduce((s, l) => s + l.amount, 0);

test("fare lines add up to the fare, earning to fare minus commission", () => {
  const ls = breakdownLines(base, 500);
  const fare = ls.find((l) => l.label === "Fare paid by the passenger")!.amount;
  assert.equal(sumAdds(ls.slice(0, ls.findIndex((l) => l.kind === "total"))), fare);
  assert.equal(ls.find((l) => l.label === "Your earning")!.amount, fare - 910);
  assert.equal(ls.at(-1)!.amount, 5155 + 500);
  assert.match(ls.find((l) => l.label === "Distance")!.detail!, /7\.4 km × 400/);
});

test("minimum top-up, discounts, and trips without distance", () => {
  const short = breakdownLines({ ...base, distance_km: 1, distance_amount: 400, time_amount: 0, per_minute_rate: 0, minimum_topup: 100, adjustment: -200, fare: 800, commission: 120, driver_earning: 680 });
  assert.ok(short.some((l) => l.label === "Minimum fare top-up" && l.amount === 100));
  assert.ok(short.some((l) => l.kind === "sub" && l.amount === -200));
  assert.equal(sumAdds(short.slice(0, short.findIndex((l) => l.kind === "total"))), 800);
  const none = breakdownLines({ ...base, base_fare: 0, distance_amount: 0, time_amount: 0, adjustment: 0 });
  assert.equal(none[0].label, "Trip fare");
  assert.equal(none[0].amount, 6065);
});

test("CSV for accountants: BOM, semicolons, quoting", () => {
  const csv = receiptsCsv([{ ...base, tip: 500, pickup: "Makepe; Douala", destination: 'Carrefour "Ndokoti"' }]);
  assert.ok(csv.startsWith("﻿Receipt;Date"));
  assert.match(csv, /"Makepe; Douala"/);
  assert.match(csv, /"Carrefour ""Ndokoti"""/);
  assert.match(csv, /;5155;500;5655\n$/);
});

test("the driver tax is its own line, apart from the commission", () => {
  const ls = breakdownLines({ ...base, tax_withheld: 61, driver_earning: 5094 });
  assert.equal(ls.find((l) => l.label.startsWith("Driver tax"))!.amount, -61);
  assert.equal(ls.find((l) => l.label === "MboaExpress commission")!.amount, -910);
  assert.equal(ls.find((l) => l.label === "Your earning")!.amount, 6065 - 910 - 61);
  assert.match(receiptsCsv([{ ...base, tax_withheld: 61 }]), /Tax withheld XAF/);
});
