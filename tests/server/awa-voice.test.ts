import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { TOUR } from "../../web/src/lib/tour.ts";
import fr from "../../web/src/i18n/fr.ts";
import { clipId, spoken } from "../../web/src/lib/awa-voice.ts";

const dir = new URL("../../web/public/voice/", import.meta.url);
const t = (s: string) => (fr as Record<string, string>)[s] ?? s;
test("every sentence of the tour has its recording, in both languages, and none is left over", () => {
  const steps = [...Object.values(TOUR).flat().map((s) => [s.title, s.text]), ["You are ready!", "You can see this tour again from Help & support."]];
  const want = { fr: new Set<string>(), en: new Set<string>() };
  for (const [a, b] of steps) { want.fr.add(clipId(spoken(t(a), t(b))) + ".mp3"); want.en.add(clipId(spoken(a, b)) + ".mp3"); }
  for (const who of ["", "bato/"]) for (const lang of ["fr", "en"] as const) {
    for (const f of want[lang]) assert.ok(existsSync(new URL(`${who}${lang}/${f}`, dir)), `${who}${lang}/${f}`);
    assert.equal(readdirSync(new URL(`${who}${lang}/`, dir)).length, want[lang].size);
  }
});
