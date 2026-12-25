import { test } from "node:test";
import assert from "node:assert/strict";
import { insights } from "../../supabase/functions/_shared/insights/insights.ts";

test("the AI is asked to answer in French only when the admin reads French", async () => {
  const env = (n: string) => (n === "ANTHROPIC_API_KEY" ? "k" : undefined);
  const asked: string[] = [];
  const doFetch = (async (_u: string, init: RequestInit) => { asked.push(JSON.parse(String(init.body)).system); return new Response("{}", { status: 500 }); }) as never;
  await insights(env, {}, doFetch, "fr");
  await insights(env, {}, doFetch, "en");
  await insights(env, {}, doFetch);
  assert.match(asked[0], /in French/);
  assert.doesNotMatch(asked[1], /in French/);
  assert.equal(asked[1], asked[2]);
});
