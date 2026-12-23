import assert from "node:assert/strict";
import { test } from "node:test";
import { converse, voiceMenu, type Backend, type State } from "../../supabase/functions/_shared/channels/conversation";
import { parseWati } from "../../supabase/functions/_shared/channels/wati";
import { fetchMedia, sendWhatsApp } from "../../supabase/functions/_shared/channels/whatsapp";

const env = (n: string) => ({ WHATSAPP_PROVIDER: "wati", WATI_API_TOKEN: "t0k", WATI_API_URL: "https://eu.wati.example/" } as Record<string, string>)[n];
const msg = (over: object) => ({ eventType: "message", owner: false, waId: "237699000001", id: "m1", whatsappMessageId: "wamid.1", type: "text", text: "hi", data: null, ...over });

test("Wati: text, buttons and location are read; our own and unknown events are ignored", () => {
  assert.deepEqual(parseWati(msg({})), [{ id: "wamid.1", from: "237699000001", text: "hi" }]);
  assert.deepEqual(parseWati(msg({ owner: true })), []);
  assert.deepEqual(parseWati({ eventType: "sentMessageDELIVERED", waId: "237699000001" }), []);
  assert.deepEqual(parseWati("x"), []);
  assert.equal(parseWati(msg({ type: "interactive", text: null, interactiveButtonReply: { title: "Moto" } }))[0].text, "Moto");
  assert.equal(parseWati(msg({ type: "location", data: { latitude: 4.05, longitude: "9.7" } }))[0].location?.lng, 9.7);
  assert.equal(parseWati(msg({ type: "location", text: "4.051,9.701" }))[0].location?.lat, 4.051);
  assert.equal(parseWati(msg({ type: "location", data: { latitude: 400, longitude: 9 } }))[0].location, undefined);
  assert.equal(parseWati(msg({ type: "voice", text: null }))[0].audio?.id, "m1");
});

test("Wati: replies and media go to the workspace with the token", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fake = (async (url: string, init: RequestInit) => { calls.push({ url: String(url), init }); return new Response("{}", { status: 200 }); }) as unknown as typeof fetch;
  assert.equal((await sendWhatsApp(env, "+237 699 000 001", "Hello", fake)).ok, true);
  assert.equal(calls[0].url, "https://eu.wati.example/api/ext/v3/conversations/messages/text");
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), { target: "237699000001", text: "Hello" });
  assert.equal((calls[0].init.headers as Record<string, string>).Authorization, "Bearer t0k");
  assert.ok(await fetchMedia(env, "a/b", fake));
  assert.match(calls[1].url, /file\/a%2Fb$/);
});

const backend = (calls: string[]): Backend => ({
  findPlaces: async () => [], quote: async () => ({ distance_km: 1, prices: {} }), book: async () => ({ fare: 1, pin: null }), status: async () => null,
  cancel: async () => ({ cancelled: false }), register: async (n, l) => { calls.push(`register:${n}:${l}`); }, callBack: async () => { calls.push("callback"); return true; }, termsUrl: "https://x.test/terms",
});

test("agent reaches the team; the robot stops only in a shared inbox; help names the open cities", async () => {
  const calls: string[] = [];
  const say = (text: string, inbox = false, state: State = {}, registered = true) => converse({ channel: "whatsapp", registered, state, input: { text }, backend: backend(calls), inbox, cities: "Douala, Kribi" });
  assert.equal((await say("agent")).state.human, undefined);
  assert.equal((await say("agent", true)).state.human, true);
  assert.deepEqual(calls, ["callback", "callback"]);
  assert.match((await say("help")).text, /in Douala, Kribi\./);
  const terms = await say("Awa Ndi", false, { step: "reg_name", lang: "fr" }, false);
  assert.match(terms.text, /x\.test\/terms/);
  await say("oui", false, terms.state, false);
  assert.ok(calls.includes("register:Awa Ndi:fr"));
});

test("phone: no call-back is promised to an unknown number", async () => {
  const b = { status: async () => null, cancel: async () => ({ cancelled: false }), rebook: async () => null };
  assert.match((await voiceMenu("0", false, { ...b, callBack: async () => false })).say, /cannot take your call/);
  assert.match((await voiceMenu("0", true, { ...b, callBack: async () => true })).say, /call you back/);
});
