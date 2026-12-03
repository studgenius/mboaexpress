import assert from "node:assert/strict";
import { test } from "node:test";

import { formatMoney, toMajorString, toMinorUnits } from "../../lib/money";
import { HttpError } from "../../lib/server/http";
import { DEFAULT_TARIFF, haversineKm, parseCoordinates, quoteTrip, tariffFromEnv } from "../../lib/server/pricing";

// Douala: Akwa -> Bonanjo (~2 km), Douala -> Yaoundé (~200 km).
const AKWA = { latitude: 4.0511, longitude: 9.7043 };
const BONANJO = { latitude: 4.0429, longitude: 9.6895 };
const YAOUNDE = { latitude: 3.848, longitude: 11.5021 };

test("money: minor units handle zero-decimal currencies like XAF", () => {
  assert.equal(toMinorUnits(12.5, "eur"), 1250);
  assert.equal(toMinorUnits(3000, "XAF"), 3000);
  assert.equal(toMajorString(1250, "eur"), "12.50");
  assert.equal(toMajorString(3000, "xaf"), "3000");
  assert.equal(formatMoney("12.5", "eur"), "€12.50");
  assert.equal(formatMoney("3000", "xaf"), "3000 XAF");
});

test("haversine is sane", () => {
  const d = haversineKm(AKWA, BONANJO);
  assert.ok(d > 1.5 && d < 2.2, `got ${d}`);
});

test("quote is deterministic, integer, and at least the minimum", () => {
  const a = quoteTrip(AKWA, BONANJO, DEFAULT_TARIFF);
  const b = quoteTrip(AKWA, BONANJO, DEFAULT_TARIFF);
  assert.deepEqual(a, b);
  assert.ok(Number.isSafeInteger(a.amount_minor));
  assert.ok(a.amount_minor >= DEFAULT_TARIFF.minimum * 100);
  assert.equal(a.amount, toMajorString(a.amount_minor, "eur"));
});

test("quote in XAF uses whole francs", () => {
  const tariff = tariffFromEnv({ FARE_CURRENCY: "XAF", FARE_BASE: "300", FARE_PER_KM: "250", FARE_PER_MINUTE: "25", FARE_MINIMUM: "500" });
  const q = quoteTrip(AKWA, BONANJO, tariff);
  assert.equal(q.currency, "xaf");
  assert.equal(q.amount, String(q.amount_minor));
  assert.ok(q.amount_minor >= 500);
});

test("bad env values fall back to defaults", () => {
  const t = tariffFromEnv({ FARE_CURRENCY: "euro", FARE_BASE: "-3", FARE_PER_KM: "abc" });
  assert.equal(t.currency, "eur");
  assert.equal(t.base, DEFAULT_TARIFF.base);
  assert.equal(t.perKm, DEFAULT_TARIFF.perKm);
});

test("rejects same-point and out-of-range trips with 422", () => {
  const is422 = (e: unknown) => e instanceof HttpError && e.status === 422;
  assert.throws(() => quoteTrip(AKWA, AKWA, DEFAULT_TARIFF), is422);
  assert.throws(() => quoteTrip(AKWA, YAOUNDE, { ...DEFAULT_TARIFF, maxDistanceKm: 100 }), is422);
});

test("coordinates must be real numbers in range (0 is allowed)", () => {
  assert.deepEqual(parseCoordinates({ origin_latitude: 0, origin_longitude: 0 }, "origin"), { latitude: 0, longitude: 0 });
  const is400 = (e: unknown) => e instanceof HttpError && e.status === 400;
  assert.throws(() => parseCoordinates({ origin_latitude: "4.05", origin_longitude: 9.7 }, "origin"), is400);
  assert.throws(() => parseCoordinates({ origin_latitude: 91, origin_longitude: 9.7 }, "origin"), is400);
  assert.throws(() => parseCoordinates({}, "destination"), is400);
});
