import assert from "node:assert/strict";
import { test } from "node:test";
import { converse, parseOneLiner, ussdLatest, ussdScreen, voiceMenu, voiceXml, type Backend, type Place, type State } from "../../supabase/functions/_shared/channels/conversation";
import { parseMessages, verifyHandshake, verifySignature } from "../../supabase/functions/_shared/channels/whatsapp";
import { hmacHex } from "../../supabase/functions/_shared/payments/crypto";

const PLACES: Record<string, Place[]> = {
  akwa: [{ name: "Akwa, Douala", lat: 4.05, lng: 9.7 }],
  bonamoussadi: [{ name: "Bonamoussadi, Douala", lat: 4.09, lng: 9.74 }],
  bona: [{ name: "Bonapriso, Douala", lat: 4.03, lng: 9.69 }, { name: "Bonanjo, Douala", lat: 4.04, lng: 9.69 }, { name: "Bonamoussadi, Douala", lat: 4.09, lng: 9.74 }],
};
function fake(over: Partial<Backend> = {}) {
  const calls: string[] = [];
  const b: Backend = {
    findPlaces: async (t) => PLACES[t.toLowerCase().trim()] ?? [],
    quote: async () => ({ distance_km: 6.2, prices: { moto: 1800, standard: 3500 } }),
    book: async (svc) => { calls.push(`book:${svc}`); return { fare: svc === "moto" ? 1800 : 3500, pin: null }; },
    status: async () => null,
    cancel: async () => ({ cancelled: false }),
    register: async (n) => { calls.push(`register:${n}`); },
    ...over,
  };
  return { b, calls };
}
async function chat(lines: (string | { lat: number; lng: number })[], opts: { registered?: boolean; channel?: "whatsapp" | "sms" | "ussd"; backend?: Backend } = {}) {
  let state: State = {};
  const { b, calls } = fake();
  const backend = opts.backend ?? b;
  let registered = opts.registered ?? true;
  const out: string[] = [];
  for (const l of lines) {
    const r = await converse({ channel: opts.channel ?? "whatsapp", registered, state, input: typeof l === "string" ? { text: l } : { location: l }, backend });
    out.push(r.text);
    state = r.state;
    if (calls.some((c) => c.startsWith("register"))) registered = true;
  }
  return { out, calls, state };
}

test("one-liners in English and French", () => {
  assert.deepEqual(parseOneLiner("Moto from Akwa to Bonamoussadi"), { from: "Akwa", to: "Bonamoussadi", service: "moto" });
  assert.deepEqual(parseOneLiner("je veux une voiture de Akwa à Deido"), { from: "Akwa", to: "Deido", service: "standard" });
  assert.equal(parseOneLiner("hello"), null);
});

test("step-by-step booking with prices; the PIN follows when a driver accepts", async () => {
  const { out, calls } = await chat(["hi", "1", "Akwa", "Bonamoussadi", "1"]);
  assert.match(out[0], /1 Book a ride/);
  assert.match(out[3], /1 Moto: 1 800 FCFA/);
  assert.match(out[4], /trip PIN comes by SMS as soon as a driver accepts/);
  assert.deepEqual(calls, ["book:moto"]);
});

test("one message books when the service is named; French replies in French", async () => {
  const { out, calls } = await chat(["voiture de akwa à bonamoussadi"]);
  assert.deepEqual(calls, ["book:standard"]);
  assert.match(out[0], /Réservé !.*voiture/s);
});

test("ambiguous places offer choices; a WhatsApp location pin is accepted", async () => {
  const { out, calls } = await chat(["1", "bona", "2", { lat: 4.1, lng: 9.75 }, "2"]);
  assert.match(out[1], /Which one\?\n1 Bonapriso/);
  assert.match(out[2], /Where are you going/);
  assert.match(out[3], /Bonanjo → Shared location/);
  assert.deepEqual(calls, ["book:standard"]);
});

test("unknown numbers register: name, then YES to the terms", async () => {
  const { out, calls } = await chat(["hello", "Amina Ngo", "yes", "1"], { registered: false });
  assert.match(out[0], /reply with your full name/);
  assert.match(out[1], /accept our terms/);
  assert.deepEqual(calls, ["register:Amina Ngo"]);
  assert.match(out[3], /Where are you\?/);
});

test("status, cancel and errors", async () => {
  const { b } = fake({ status: async () => ({ status: "accepted", pickup: "Akwa, Douala", destination: "Deido", fare: 2000, driver: "Eric", vehicle: "Toyota Yaris CE-123", pin: "1234", active: true }), cancel: async () => ({ cancelled: true }) });
  let r = await converse({ channel: "sms", registered: true, state: {}, input: { text: "2" }, backend: b });
  assert.match(r.text, /driver on the way.*Driver Eric.*PIN 1234/s);
  r = await converse({ channel: "sms", registered: true, state: {}, input: { text: "cancel" }, backend: b });
  assert.match(r.text, /cancelled/);
  const busy = fake({ book: async () => { throw new Error("ACTIVE_RIDE"); } });
  r = await converse({ channel: "sms", registered: true, state: {}, input: { text: "moto from akwa to bonamoussadi" }, backend: busy.b });
  assert.match(r.text, /already have a trip/);
});

test("USSD: latest entry, CON/END screens, ends after booking", async () => {
  assert.equal(ussdLatest("1*Akwa*Bonamoussadi"), "Bonamoussadi");
  assert.equal(ussdLatest(""), "");
  const { out } = await chat(["", "1", "Akwa", "Bonamoussadi", "2"], { channel: "ussd" });
  assert.match(out[0], /1 Book a ride/);
  const last = await converse({ channel: "ussd", registered: true, state: { step: "service", pickup: PLACES.akwa[0], dest: PLACES.bonamoussadi[0], prices: { moto: 1800, standard: 3500 } }, input: { text: "1" }, backend: fake().b });
  assert.ok(last.end);
  assert.match(ussdScreen(last), /^END Booked!/);
  assert.ok(ussdScreen({ text: "x".repeat(400), state: {} }).length <= 186);
});

test("voice keypad menu and XML", async () => {
  const vb = { status: async () => null, cancel: async () => ({ cancelled: true }), rebook: async () => ({ fare: 2000, pin: "5566", pickup: "Akwa, Douala", destination: "Deido" }) };
  const menu = await voiceMenu(undefined, true, vb);
  assert.ok(menu.getDigits);
  assert.match(voiceXml(menu, "https://x/channel-voice?key=a&b"), /<GetDigits.*callbackUrl="https:\/\/x\/channel-voice\?key=a&amp;b"/);
  assert.match((await voiceMenu("2", true, vb)).say, /PIN is 5 5 6 6/);
  assert.equal((await voiceMenu("0", true, vb, "+237600000000")).dial, "+237600000000");
  assert.match((await voiceMenu("9", true, vb)).say, /1 1 7/);
});

test("WhatsApp: handshake, signature, message parsing", async () => {
  const env = (k: string) => ({ WHATSAPP_VERIFY_TOKEN: "tok", WHATSAPP_APP_SECRET: "sec" } as Record<string, string>)[k];
  assert.equal(verifyHandshake(new URL("https://x/?hub.mode=subscribe&hub.verify_token=tok&hub.challenge=42"), env), "42");
  assert.equal(verifyHandshake(new URL("https://x/?hub.mode=subscribe&hub.verify_token=no&hub.challenge=42"), env), null);
  const raw = JSON.stringify({ entry: [{ changes: [{ value: { messages: [
    { from: "237690000002", id: "m1", type: "text", text: { body: "1" } },
    { from: "237690000002", id: "m2", type: "location", location: { latitude: 4.05, longitude: 9.7, name: "Akwa" } },
    { from: "237690000002", id: "m3", type: "audio" },
    { from: "237690000002", id: "m4", type: "audio", audio: { id: "A1", mime_type: "audio/ogg; codecs=opus" } },
    { from: "237690000002", id: "m5", type: "image", image: { id: "I1", mime_type: "image/jpeg", caption: "liste" } },
  ] } }] }] });
  assert.ok(await verifySignature(raw, `sha256=${await hmacHex(raw, "sec")}`, env));
  assert.equal(await verifySignature(raw, "sha256=00", env), false);
  const msgs = parseMessages(JSON.parse(raw));
  assert.equal(msgs.length, 5);
  assert.deepEqual(msgs[1].location, { lat: 4.05, lng: 9.7, name: "Akwa" });
  assert.equal(msgs[2].text, "");
  assert.deepEqual(msgs[3].audio, { id: "A1", mime: "audio/ogg; codecs=opus" });
  assert.deepEqual(msgs[4].image, { id: "I1", mime: "image/jpeg", caption: "liste" });
});

// --- Errands by message ---------------------------------------------------------
import type { ErrandBackend } from "../../supabase/functions/_shared/channels/conversation";
import { parseListRules } from "../../supabase/functions/_shared/errands/ai";

function errandFake(balance = 50000) {
  const calls: Record<string, unknown[]> = { create: [], quote: [], approve: [] };
  const eb: ErrandBackend = {
    parseList: async (text) => ({ items: parseListRules(text), hint: /gaz/i.test(text) ? "gas" : "market" }),
    catalog: async (kind) => (kind === "gas" ? [{ id: "g1", name: "Gaz 12,5 kg", unit: "bouteille", price: 6500 }, { id: "g2", name: "Gaz 6 kg", unit: "bouteille", price: 3200 }] : []),
    quote: async (p) => { calls.quote.push(p); const market = p.kind === "market"; return { estimate: market ? 3800 : 6500, delivery_fee: 1000, service_fee: market ? 300 : 0, hold: market ? 5700 : 7500, total_estimate: market ? 5100 : 7500, wallet_balance: balance, cash_allowed: !market }; },
    create: async (p) => { calls.create.push(p); return { code: "E-ABC123", hold: 5700, delivery_code: "4821" }; },
    status: async () => ({ code: "E-ABC123", kind: "market", status: "awaiting_approval", goods_total: 3600, estimate: 3800, fees: 1300, driver: "Eric", delivery_code: "4821", items: "Riz 1400, Tomates 900" }),
    approve: async () => { calls.approve.push(1); return { charged: 4900 }; },
  };
  return { eb, calls };
}

async function errandChat(lines: (string | { lat: number; lng: number } | { items: { name: string; qty: number; unit: string }[] })[], eb: ErrandBackend, channel: "whatsapp" | "sms" | "ussd" = "whatsapp") {
  const { b } = fake();
  b.errands = eb;
  let state: State = {};
  const out: string[] = [];
  for (const l of lines) {
    const input = typeof l === "string" ? { text: l } : "items" in l ? { items: l.items } : { location: l };
    const r = await converse({ channel, registered: true, state, input, backend: b });
    state = r.state;
    out.push(r.text);
  }
  return { out, state };
}

test("market errand by WhatsApp: list, place, hold, YES", async () => {
  const { eb, calls } = errandFake();
  const { out } = await errandChat(["4", "2 kg de riz, 3 tas de tomates", "akwa", "oui"], eb);
  assert.match(out[0], /liste|list/i);
  assert.match(out[1], /2 kg Riz/);
  assert.match(out[2], /5 700 FCFA/);
  assert.match(out[3], /E-ABC123/);
  assert.match(out[3], /4821/);
  assert.equal((calls.create[0] as { kind: string }).kind, "market");
  assert.equal((calls.create[0] as { payment_method: string }).payment_method, "wallet");
});

test("a photo list arrives as items and starts an errand", async () => {
  const { eb } = errandFake();
  const { out } = await errandChat([{ items: [{ name: "Riz", qty: 2, unit: "kg" }] }], eb);
  assert.match(out[0], /Riz/);
  assert.match(out[0], /livrer|deliver/i);
});

test("low wallet asks to top up instead of ordering", async () => {
  const { eb, calls } = errandFake(1000);
  const { out } = await errandChat(["courses", "riz, huile", "akwa"], eb);
  assert.match(out[2], /1 000 FCFA/);
  assert.match(out[2], /Recharg|Top up/);
  assert.equal(calls.create.length, 0);
});

test("gas from the catalogue with cash at delivery", async () => {
  const { eb, calls } = errandFake();
  const { out } = await errandChat(["GAZ", "1", "akwa", "1", "oui"], eb);
  assert.match(out[0], /Gaz 12,5 kg: 6 500 FCFA/);
  assert.match(out[3], /OUI|YES/);
  assert.equal((calls.create[0] as { payment_method: string }).payment_method, "cash");
  assert.deepEqual((calls.create[0] as { items: { catalog_id: string }[] }).items.map((i) => i.catalog_id), ["g1"]);
});

test("status and OK approval by message; no errands on USSD", async () => {
  const { eb, calls } = errandFake();
  const { out } = await errandChat(["5", "ok"], eb);
  assert.match(out[0], /OK/);
  assert.match(out[1], /4 900 FCFA/);
  assert.equal(calls.approve.length, 1);
  const ussd = await errandChat(["4"], eb, "ussd");
  assert.doesNotMatch(ussd.out[0], /liste|list/i);
});
