import { test } from "node:test";
import assert from "node:assert/strict";
import { outlook } from "../../web/src/lib/forecast.ts";
import { askMet, readMet } from "../../supabase/functions/_shared/forecast/met.ts";

const at = (h: number, m = 0, d = 28) => Date.UTC(2026, 11, d, h - 1, m); // Douala is UTC+1; 28 December is a Monday
const hours = (from: number, mm: number[]) => mm.map((x, i) => ({ t: new Date(from + i * 3600_000).toISOString(), c: 29 + i, mm: x, storm: x > 5, sky: x ? "rain" as const : "clear" as const }));
const f = (h: ReturnType<typeof hours>, roads = {}) => ({ timezone: "Africa/Douala", hours: h, roads });

test("shown before the morning and evening trips, silent in between and at night", () => {
  assert.equal(outlook(f([]), at(7))?.moment, "morning"); assert.equal(outlook(f([]), at(17))?.moment, "evening");
  for (const h of [2, 11, 13, 21]) assert.equal(outlook(f(hours(at(h), [0, 0, 0])), at(h)), null, String(h));
});
test("rain close by is shown at any hour of the day, with its time", () => {
  const o = outlook(f(hours(at(12), [0, 0, 2])), at(12))!;
  assert.equal(o.moment, "soon"); assert.equal(o.weather!.kind, "rain"); assert.equal(o.weather!.at, "14:00");
  assert.equal(outlook(f(hours(at(12), [0, 8])), at(12))!.weather!.kind, "storm");
  assert.equal(outlook(f(hours(at(17), [1])), at(17, 10))!.weather!.now, true);
});
test("roads: the usual hours, or our own trips when there are enough", () => {
  assert.deepEqual(outlook(f([]), at(15, 40))!.roads, { level: "busy", from: "16:00", to: "20:00", now: false });
  assert.equal(outlook(f([]), at(17, 0, 27))!.roads!.level, "light"); // Sunday
  assert.equal(outlook(f([], { d17: 1.05, d18: 1.1, d19: 1.0, d20: 1 }), at(17))!.roads!.level, "light");
  assert.equal(outlook(f([], { w17: 1.6 }), at(17, 0, 27))!.roads!.to, "18:00");
});
test("the weather service is asked politely and read safely", async () => {
  let url = "", agent = "";
  const body = { properties: { timeseries: [{ time: new Date().toISOString(), data: { instant: { details: { air_temperature: 30.4 } }, next_1_hours: { summary: { symbol_code: "heavyrainandthunder" }, details: { precipitation_amount: 4.21 } } } }, { time: "x" }, { time: new Date().toISOString(), data: {} }] } };
  const r = await askMet(4.05112345, 9.7679, async (u, i) => { url = String(u); agent = String((i?.headers as Record<string, string>)["User-Agent"]); return new Response(JSON.stringify(body)); });
  assert.match(url, /lat=4\.051&lon=9\.768$/); assert.match(agent, /MboaExpress.*@/);
  assert.deepEqual({ ...r!.hours[0], t: "" }, { t: "", c: 30, mm: 4.2, storm: true, sky: "rain" });
  assert.deepEqual(readMet({}), []); assert.equal(await askMet(1, 1, async () => new Response("", { status: 429 })), null);
});
