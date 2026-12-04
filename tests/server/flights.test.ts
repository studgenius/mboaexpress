// Run: npx tsx --test tests/server/*.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";

import { briefing, fetchFlight, fromAviationstack, ruleBriefing, type FlightContext } from "../../supabase/functions/_shared/flights/flights";

const pickupCtx: FlightContext = {
  flight_number: "AF946", direction: "pickup", airport_iata: "DLA", airport_name: "Douala International",
  flight_time: "2026-12-04T16:35:00Z", international: true, scheduled_time: null, flight_date: "2026-12-04",
};
const sample = {
  data: [{
    flight_date: "2026-12-04", flight_status: "active",
    departure: { airport: "Charles De Gaulle", iata: "CDG", scheduled: "2026-12-04T10:50:00+00:00", estimated: "2026-12-04T11:05:00+00:00", terminal: "2E", gate: "K40", delay: 15 },
    arrival: { airport: "Douala International", iata: "DLA", scheduled: "2026-12-04T17:35:00+00:00", estimated: "2026-12-04T17:55:00+00:00", terminal: "1", gate: null, baggage: "3", delay: 20 },
    airline: { name: "Air France", iata: "AF" }, flight: { iata: "AF946", number: "946" },
  }],
};

test("AviationStack response is normalised (arrival at DLA)", () => {
  const info = fromAviationstack(sample, "AF946", "DLA")!;
  assert.equal(info.airline, "Air France");
  assert.equal(info.status, "active");
  assert.equal(info.arrival.iata, "DLA");
  assert.equal(info.arrival.baggage, "3");
  assert.equal(info.arrival.delayMin, 20);
  assert.equal(info.departure.terminal, "2E");
  assert.equal(fromAviationstack({ data: [] }, "AF946", "DLA"), null);
});

test("pickup briefing: estimated landing + 45 min, terminal and belt", () => {
  const b = ruleBriefing(pickupCtx, fromAviationstack(sample, "AF946", "DLA"));
  assert.equal(b.headline, "AF946 (Air France) lands at 17:55 (delayed)");
  assert.equal(b.beThereAt, "18:40");
  assert.match(b.advice, /Delayed 20 min\./);
  assert.match(b.advice, /terminal 1, baggage belt 3/);
});

test("pickup briefing without live data uses the booked landing time (Douala time)", () => {
  const b = ruleBriefing({ ...pickupCtx, international: false }, null);
  assert.equal(b.headline, "AF946 (Air France) lands at 17:35");
  assert.equal(b.beThereAt, "18:00");
  assert.match(b.advice, /Live status unavailable/);
});

test("drop-off briefing: 1 h 30 before a domestic departure", () => {
  const b = ruleBriefing({ ...pickupCtx, flight_number: "QC101", direction: "dropoff", international: false, flight_time: "2026-12-04T19:00:00Z" }, null);
  assert.equal(b.headline, "QC101 (Camair-Co) departs at 20:00");
  assert.equal(b.beThereAt, "18:30");
});

test("cancelled flight: call the passenger first", () => {
  const b = ruleBriefing(pickupCtx, { ...fromAviationstack(sample, "AF946", "DLA")!, status: "cancelled" });
  assert.match(b.headline, /cancelled/);
  assert.equal(b.beThereAt, null);
});

test("no flight API configured: nothing fetched", async () => {
  let called = false;
  const info = await fetchFlight(() => undefined, pickupCtx, async () => { called = true; return new Response("{}"); });
  assert.equal(info, null);
  assert.equal(called, false);
});

test("AviationStack called with key and flight; failures give null", async () => {
  const env = (k: string) => ({ FLIGHT_API: "aviationstack", AVIATIONSTACK_KEY: "k1" } as Record<string, string>)[k];
  let url = "";
  const info = await fetchFlight(env, pickupCtx, async (u) => { url = u; return new Response(JSON.stringify(sample)); });
  assert.equal(url, "https://api.aviationstack.com/v1/flights?access_key=k1&flight_iata=AF946");
  assert.equal(info?.arrival.iata, "DLA");
  assert.equal(await fetchFlight(env, pickupCtx, async () => new Response("x", { status: 500 })), null);
});

test("Claude briefing: only flight facts sent; falls back to rules on bad output", async () => {
  const env = (k: string) => (k === "ANTHROPIC_API_KEY" ? "sk" : k === "ANTHROPIC_MODEL" ? "claude-test" : undefined);
  let sent = "";
  const ok = await briefing(env, pickupCtx, null, async (_u, init) => {
    sent = String(init?.body);
    return new Response(JSON.stringify({ content: [{ type: "text", text: '{"headline":"AF946 lands 17:35","advice":"Be at arrivals by 18:20.","beThereAt":"18:20"}' }] }));
  });
  assert.equal(ok.model, "claude-test");
  assert.equal(ok.beThereAt, "18:20");
  assert.ok(sent.includes("AF946") && !sent.toLowerCase().includes("amina"));
  const bad = await briefing(env, pickupCtx, null, async () => new Response(JSON.stringify({ content: [{ type: "text", text: "sorry" }] })));
  assert.equal(bad.model, "rules");
});
