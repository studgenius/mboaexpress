import assert from "node:assert/strict";
import { test } from "node:test";
import { nearShops, offerPrice, type Shop } from "../../web/src/lib/near";
import { season } from "../../web/src/lib/season";

const shop = (id: string, x: Partial<Shop>): Shop => ({ id, name: id, category: "bakery", description: null, address: "", city: "Douala", lat: 4.05, lng: 9.7, opening_hours: null, logo_path: null, status: "active", prep_minutes: 20, min_order: 0, is_open: true, featured: false, offer_pct: 0, offer_until: null, ...x });

test("shops around: open first, then offers, then the closest; far away, no distance", () => {
  const list = [shop("closed", { is_open: false, offer_pct: 30 }), shop("far", { lat: 4.09 }), shop("close", {}), shop("offer", { lat: 4.08, offer_pct: 10 }), shop("yaounde", { lat: 3.86, lng: 11.51 }), shop("freight", { category: "forwarder" })];
  const here = nearShops(list, { lat: 4.05, lng: 9.7 });
  assert.deepEqual(here.shops.map((s) => s.shop.id), ["offer", "close", "far", "closed"]);
  assert.equal(here.around, true);
  const paris = nearShops(list, { lat: 48.85, lng: 2.35 });
  assert.equal(paris.around, false);
  assert.ok(paris.shops.length === 5 && paris.shops.every((s) => s.km === null));
});

test("the price of an offer is the one of the server", () => {
  assert.equal(offerPrice(1010, 20), 810);
  assert.equal(offerPrice(3000, 20, true), 3000);
  assert.equal(offerPrice(500, 0), 500);
});

test("a festivity is on, comes soon, or waits", () => {
  assert.equal(season("11-20", "12-10", new Date(2026, 11, 6)), "now");
  assert.equal(season("11-20", "12-10", new Date(2026, 10, 1)), "soon");
  assert.equal(season("11-20", "12-10", new Date(2026, 11, 27)), null);
  assert.equal(season("12-20", "01-05", new Date(2027, 0, 2)), "now");
  assert.equal(season("01-10", "01-12", new Date(2026, 11, 27)), "soon");
});
