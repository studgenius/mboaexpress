import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { corsHeaders, linkOrigin } from "../../supabase/functions/_shared/http/cors";
import { sameSecret } from "../../supabase/functions/_shared/http/same";

const headers = Object.fromEntries((JSON.parse(readFileSync("web/vercel.json", "utf8")).headers.find((h: { source: string }) => h.source === "/(.*)").headers as { key: string; value: string }[]).map((h) => [h.key, h.value]));
const csp = Object.fromEntries(headers["Content-Security-Policy"].split("; ").map((d: string) => { const [k, ...v] = d.split(" "); return [k, v]; }));
const files = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? files(p) : [p]; });

test("the site cannot be framed and runs only its own scripts", () => {
  assert.deepEqual(csp["frame-ancestors"], ["'none'"]);
  assert.deepEqual(csp["object-src"], ["'none'"]);
  assert.ok(!csp["script-src"].some((s: string) => /unsafe|\*|^https:$/.test(s)));
  assert.ok(headers["Strict-Transport-Security"]);
});
test("every script written in a printed document is the one the site allows", () => {
  let seen = 0;
  for (const f of files("web/src").filter((x) => /\.tsx?$/.test(x))) {
    for (const m of readFileSync(f, "utf8").matchAll(/<script>(.*?)<\/script>/g)) {
      seen++;
      assert.ok(csp["script-src"].includes(`'sha256-${createHash("sha256").update(m[1]).digest("base64")}'`), `${f}: this script would be blocked`);
    }
  }
  assert.ok(seen >= 7);
  for (const page of ["web/index.html", "web/bientot.html"]) assert.ok(!/<script(?![^>]*src=)[^>]*>|\son(click|load|error|submit)=/.test(readFileSync(page, "utf8")), page);
});
test("no secret key in the code", () => {
  for (const f of [...files("web/src"), ...files("web/public"), ...files("supabase/functions"), ...files(".github")].filter((x) => /\.(tsx?|js|html|yml|json)$/.test(x)))
    assert.ok(!/sb_secret_[A-Za-z0-9]{10}|sk_live_[A-Za-z0-9]{8}|sk-ant-[A-Za-z0-9]{4}|-----BEGIN [A-Z ]*PRIVATE KEY/.test(readFileSync(f, "utf8")), f);
});
test("the build steps use exact versions of outside tools", () => {
  for (const f of files(".github/workflows")) for (const m of readFileSync(f, "utf8").matchAll(/uses: *(\S+)/g)) assert.match(m[1], /@[0-9a-f]{40}$/, `${f}: ${m[1]}`);
});
test("a message signed MboaExpress never carries someone else's address", () => {
  const app = "https://mboaexpress.vercel.app,https://mboaexpress-*.vercel.app";
  assert.equal(linkOrigin("https://evil.example", undefined, app), "https://mboaexpress.vercel.app");
  assert.equal(linkOrigin("https://evil.example", undefined, undefined), "https://mboaexpress.vercel.app");
  assert.equal(linkOrigin("https://evil.example", undefined, "*"), "https://mboaexpress.vercel.app");
  assert.equal(linkOrigin("https://mboaexpress-git-x.vercel.app", undefined, app), "https://mboaexpress-git-x.vercel.app");
  assert.equal(linkOrigin(null, "https://app.example/", app), "https://app.example");
  assert.equal(corsHeaders(new Request("https://x", { headers: { origin: "https://evil.example" } }), app)["Access-Control-Allow-Origin"], "https://mboaexpress.vercel.app");
});
test("secrets are compared whole", () => {
  assert.ok(sameSecret("abc", "abc"));
  for (const [a, b] of [["abc", "abd"], ["ab", "abc"], ["abcabc", "abc"], ["", ""], [null, "abc"], ["abc", undefined]] as const) assert.ok(!sameSecret(a, b));
});
