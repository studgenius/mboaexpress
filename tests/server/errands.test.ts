import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanItems, listHint, movingEstimate, parseList, parseListRules, parseMovingJson, roomsVolume, transcribe } from "../../supabase/functions/_shared/errands/ai";

const withKey = (k: string) => (name: string) => (name === k ? "x" : undefined);

test("rules read a typed list with quantities and units, in French and English", () => {
  const items = parseListRules("2 kg de riz, 1 litre huile\n3 tas de tomates; pain et deux paquets cube maggi\nonions 2kg");
  const by = Object.fromEntries(items.map((i) => [i.name.toLowerCase(), i]));
  assert.deepEqual([by["riz"].qty, by["riz"].unit], [2, "kg"]);
  assert.deepEqual([by["huile"].qty, by["huile"].unit], [1, "litre"]);
  assert.deepEqual([by["tomates"].qty, by["tomates"].unit], [3, "tas"]);
  assert.equal(by["pain"].qty, 1);
  assert.deepEqual([by["cube maggi"].qty, by["cube maggi"].unit], [2, "paquet"]);
  assert.deepEqual([by["onions"].qty, by["onions"].unit], [2, "kg"]);
});

test("numbered lines and bullets are cleaned", () => {
  const items = parseListRules("1. Sucre\n2) Savon\n- Plantain");
  assert.deepEqual(items.map((i) => i.name), ["Sucre", "Savon", "Plantain"]);
});

test("gas and water are recognised", () => {
  assert.equal(listHint("Je veux une recharge de gaz 12 kg"), "gas");
  assert.equal(listHint("eau 2 packs"), "water");
  assert.equal(listHint("riz, eau minérale, huile"), "water");
  assert.equal(listHint("riz, huile"), "market");
});

test("without the AI, a typed list falls back to rules and a photo asks to type", async () => {
  const r = await parseList(() => undefined, { text: "riz 2kg, huile" });
  assert.equal(r.source, "rules");
  assert.equal(r.items.length, 2);
  await assert.rejects(parseList(() => undefined, { image: { base64: "AA", mediaType: "image/jpeg" } }), /AI_REQUIRED/);
});

test("AI list is cleaned (units, limits) and an AI failure falls back for text", async () => {
  const ok = await parseList(withKey("ANTHROPIC_API_KEY"), { image: { base64: "AA", mediaType: "image/jpeg" } }, async (_u, init) => {
    const body = JSON.parse(String(init?.body));
    assert.equal(body.messages[0].content[0].type, "image");
    return new Response(JSON.stringify({ content: [{ type: "text", text: '{"items":[{"name":"Riz","qty":2,"unit":"Kilos"},{"name":"x"},{"name":"Huile","qty":-3}],"hint":"market","language":"fr"}' }] }));
  });
  assert.equal(ok.source, "ai");
  assert.deepEqual(ok.items, [{ name: "Riz", qty: 2, unit: "kg" }, { name: "Huile", qty: 1, unit: "" }]);
  const bad = await parseList(withKey("ANTHROPIC_API_KEY"), { text: "riz, huile" }, async () => new Response("no", { status: 500 }));
  assert.equal(bad.source, "rules");
  await assert.rejects(parseList(withKey("ANTHROPIC_API_KEY"), { image: { base64: "AA", mediaType: "image/png" } }, async () => new Response("no", { status: 500 })), /AI_UNAVAILABLE/);
  assert.equal(cleanItems(Array.from({ length: 60 }, (_, i) => ({ name: `Item ${i}` }))).length, 40);
});

test("voice notes need a speech-to-text key and send the audio as a file", async () => {
  assert.equal(await transcribe(() => undefined, new Uint8Array([1, 2]), "audio/ogg"), null);
  let url = "";
  const text = await transcribe((k) => ({ STT_API_KEY: "k", STT_BASE_URL: "https://stt.example/v1/" } as Record<string, string>)[k], new Uint8Array([1, 2]), "audio/ogg; codecs=opus", async (u, init) => {
    url = u;
    assert.ok(init?.body instanceof FormData);
    assert.equal((init!.body as FormData).get("model"), "whisper-1");
    return new Response(JSON.stringify({ text: " 2 kilos de riz et de l'huile " }));
  });
  assert.equal(url, "https://stt.example/v1/audio/transcriptions");
  assert.equal(text, "2 kilos de riz et de l'huile");
});

test("moving: rooms fallback and AI estimate kept within limits", async () => {
  assert.equal(roomsVolume(0).volume_m3, 8);
  assert.equal(roomsVolume(2).volume_m3, 24);
  assert.equal(roomsVolume(2).helpers, 3);
  const none = await movingEstimate(() => undefined, { frames: [{ base64: "AA", mediaType: "image/jpeg" }], bedrooms: 1 });
  assert.equal(none.source, "rooms");
  const p = parseMovingJson('{"items":[{"name":"Lit double","qty":1,"volume_m3":1.5},{"name":"Frigo","qty":1,"volume_m3":1}],"volume_m3":500,"helpers":20,"summary":"Petit appartement"}');
  assert.equal(p?.volume_m3, 80);
  assert.equal(p?.helpers, 8);
  const ai = await movingEstimate(withKey("ANTHROPIC_API_KEY"), { frames: [{ base64: "AA", mediaType: "image/jpeg" }] }, async () =>
    new Response(JSON.stringify({ content: [{ type: "text", text: '{"items":[{"name":"Canapé","qty":1,"volume_m3":2}],"summary":"Salon"}' }] })));
  assert.deepEqual([ai.source, ai.volume_m3, ai.helpers], ["ai", 2, 2]);
});
