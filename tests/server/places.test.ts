import { test } from "node:test";
import assert from "node:assert/strict";
import { askPlaces, readPhoton } from "../../supabase/functions/_shared/places/photon.ts";
const f = (properties: Record<string, unknown>, coordinates = [9.7, 4.05]) => ({ properties, geometry: { coordinates } });
test("only places of the country, named, once each", () => {
  const r = readPhoton({ features: [f({ name: "Rue Joffre", city: "Douala", district: "Akwa", countrycode: "CM" }), f({ name: "Rue Joffre", city: "Douala", countrycode: "CM" }, [9.701, 4.051]), f({ name: "Rue Joffre", city: "Paris", countrycode: "FR" }), f({ countrycode: "CM" }), f({ name: "<b>Total, Deïdo", city: "Douala", countrycode: "CM" }, [9.71, 4.06])] }, "CM");
  assert.deepEqual(r.map((x) => [x.name, x.area]), [["Rue Joffre", "Akwa, Douala"], ["bTotal  Deïdo", "Douala"]]);
  assert.deepEqual(readPhoton({ error: 1 }, "CM"), []);
});
test("the map service gets the letters, the country box and nobody's name", async () => {
  let url = ""; const r = await askPlaces(() => undefined, "rue j&x", "CM", (async (u: string) => { url = u; return new Response(JSON.stringify({ features: [] })); }) as never);
  assert.deepEqual(r, []); assert.match(url, /^https:\/\/photon\.komoot\.io\/api\/\?q=rue%20j%26x&limit=12&lang=fr&bbox=/);
});
