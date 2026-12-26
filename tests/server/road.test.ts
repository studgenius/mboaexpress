import { test } from "node:test";
import assert from "node:assert/strict";
import { ahead, glide, length, place, road, snap, spot } from "../../web/src/lib/road.ts";
import { askRoad, readOsrm } from "../../supabase/functions/_shared/routing/osrm.ts";

const r = road([[4.05, 9.70], [4.06, 9.70], [4.06, 9.71]]); // north, then east
test("a position falls on the nearest street of the route", () => {
  const s = snap({ lat: 4.055, lng: 9.7003 }, r);
  assert.ok(Math.abs(s.d - 556) < 3 && Math.abs(s.off - 33) < 2, JSON.stringify(s));
  assert.ok(Math.abs(length(r) - 2221) < 6);
  assert.equal(spot({ lat: 4.07, lng: 9.72 }, r).d, null); // too far: not on this road
});
test("the vehicle takes the corner instead of cutting it, and faces the street", () => {
  const go = glide(spot({ lat: 4.055, lng: 9.70 }, r), spot({ lat: 4.06, lng: 9.705 }, r), r);
  assert.equal(Math.round(go(.1).heading), 0); assert.equal(Math.round(go(.9).heading), 90);
  assert.ok(Math.abs(go(.5).lat - 4.06) < 1e-4 && Math.abs(go(.5).lng - 9.70) < 1e-4);
  assert.ok(Math.abs(go(1).lng - 9.705) < 1e-6);
});
test("a trembling GPS does not turn the vehicle around", () => {
  const a = spot({ lat: 4.0555, lng: 9.70 }, r), b = spot({ lat: 4.0552, lng: 9.70 }, r);
  assert.equal(glide(a, b, r)(1).lat, a.lat);
});
test("without a road the vehicle still moves in a straight line", () => {
  const go = glide(spot({ lat: 4, lng: 9 }, null), spot({ lat: 4, lng: 9.01 }, null), null);
  assert.equal(Math.round(go(.5).heading), 90); assert.ok(Math.abs(go(.5).lng - 9.005) < 1e-9);
});
test("what is left gets shorter", () => { assert.equal(ahead(r, 0).length, 3); assert.equal(ahead(r, 1500).length, 2); assert.equal(Math.round(place(r, 9e9).lng * 100), 971); });
test("the road service gets two points only, and strange answers are refused", async () => {
  let url = "", h: Record<string, string> = {};
  const ok = { code: "Ok", routes: [{ distance: 1234, duration: 300, geometry: { coordinates: [[9.7, 4.05], [9.71, 4.06]] } }] };
  const x = await askRoad(() => undefined, [4.05, 9.7], [4.06, 9.71], async (u, i) => { url = String(u); h = i?.headers as Record<string, string>; return new Response(JSON.stringify(ok)); });
  assert.deepEqual(x, { points: [[4.05, 9.7], [4.06, 9.71]], km: 1.23, minutes: 5 });
  assert.match(url, /driving\/9\.7,4\.05;9\.71,4\.06\?/); assert.match(h["User-Agent"], /MboaExpress/); assert.equal(Object.keys(h).length, 2);
  assert.equal(readOsrm({ code: "NoRoute", routes: [] }), null); assert.equal(readOsrm(null), null);
  const long = readOsrm({ routes: [{ distance: 1, geometry: { coordinates: Array.from({ length: 9000 }, (_, i) => [9 + i / 1e4, 4]) } }] })!;
  assert.ok(long.points.length <= 1501);
});
