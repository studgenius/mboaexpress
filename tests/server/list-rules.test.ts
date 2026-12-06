import assert from "node:assert/strict";
import { test } from "node:test";
import { parseListRules as web, listHint as wh } from "../../web/src/lib/list-rules";
import { parseListRules as srv, listHint as sh } from "../../supabase/functions/_shared/errands/ai";
test("browser and server list rules agree", () => {
  for (const t of ["2 kg de riz, 1 L huile, 3 tas de tomates", "1. Sucre\n2) Savon\n- Plantain", "onions 2kg et deux paquets cube maggi", "Je veux une recharge de gaz"]) {
    assert.deepEqual(web(t), srv(t)); assert.equal(wh(t), sh(t));
  }
});
