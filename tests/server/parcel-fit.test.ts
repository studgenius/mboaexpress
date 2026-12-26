import { test } from "node:test";
import assert from "node:assert/strict";
import { USUAL, advise, whyNot, type Parcel } from "../../web/src/lib/parcel-fit.ts";
const p = (l: number, w: number, h: number, kg: number, n = 1, fragile = false): Parcel => ({ item: "", l, w, h, kg, n, fragile });
const of = (item: string) => { const u = USUAL.find((x) => x.item === item)!; return advise({ n: 1, fragile: false, ...u }).pick; };
test("a small parcel goes by moto, turned the way it fits", () => {
  assert.deepEqual(advise(p(30, 50, 40, 10)), { pick: "moto", because: "fits" });
  assert.equal(whyNot(p(45, 45, 50, 5), "moto"), "room");
});
test("too long, too heavy or too many: a car", () => {
  assert.deepEqual(advise(p(60, 20, 20, 2)), { pick: "car", because: "long" });
  assert.deepEqual(advise(p(30, 30, 30, 21)), { pick: "car", because: "heavy" });
  assert.deepEqual(advise(p(20, 20, 20, 5, 3)), { pick: "car", because: "many" });
});
test("fragile and not small: a car; fragile and small: still the moto", () => {
  assert.equal(advise(p(35, 25, 25, 5, 1, true)).pick, "car"); assert.equal(advise(p(40, 30, 10, 3, 1, true)).pick, "moto");
});
test("what people send every day", () => {
  assert.deepEqual(["Documents", "Clothes, wax cloth", "Bag of rice, 50 kg", "Plantain bunch", "Television", "Mattress"].map(of), ["moto", "moto", "car", "car", "car", "truck"]);
});
