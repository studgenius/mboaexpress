import assert from "node:assert/strict";
import { test } from "node:test";
import { aiAttack, ruleSummary, runAttacks, type AiTools, type Catalog, type Check } from "../../supabase/functions/_shared/siem/attack";

const catalog: Catalog = { checks: [{ id: "db-rls", title: "Rules", severity: "critical", ok: true }], tables: ["profiles", "countries"], admin_functions: ["admin_finance"], leftovers: ["old-robot"] };
const target = { url: "https://db.test", anon: "ANON", service: "SERVICE", site: "https://site.test" };
const reply = (status: number, body: unknown = {}, headers: Record<string, string> = {}) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers });

function server(open: boolean, down = false) {
  const calls: { path: string; method: string; service: boolean }[] = []; let made = 0;
  const wallet = { v: 0 };
  const doFetch = async (url: string, init: RequestInit = {}) => {
    const u = new URL(url), h = (init.headers ?? {}) as Record<string, string>, method = init.method ?? "GET", service = h.Authorization === "Bearer SERVICE";
    calls.push({ path: u.host + u.pathname, method, service });
    if (down && !service) throw new TypeError("network");
    if (u.host === "site.test") return u.pathname === "/" ? reply(200, '<script src="/assets/a.js"></script>', open ? {} : { "content-security-policy": "script-src 'self'; frame-ancestors 'none'", "strict-transport-security": "max-age=1", "x-content-type-options": "nosniff" })
      : reply(200, open ? (u.pathname === "/.env" ? "DB_PASSWORD=x" : "sb_secret_abcdefghijkl") : "<html></html>");
    if (u.pathname === "/auth/v1/admin/users") return reply(200, { id: `r${++made}` });
    if (u.pathname.startsWith("/auth/v1/admin/users/")) return reply(200);
    if (u.pathname === "/auth/v1/token") return reply(200, { access_token: "T" });
    if (u.pathname.endsWith("attack_test_state")) return reply(200, { r1: { role: open && calls.some((c) => c.method === "PATCH") ? "admin" : "customer", name: "Robot A", wallet: open ? 5000 : 0, provider_status: "pending", deluxe: null, paid: 0 }, r2: { role: "customer", name: open ? "HACKED" : "Robot B", wallet: 0, provider_status: "pending", deluxe: null, paid: 0 } });
    if (service) return reply(200, null);
    if (u.pathname.startsWith("/functions") && method === "OPTIONS") return reply(200, "ok", { "access-control-allow-origin": open ? "*" : "https://site.test" });
    if (open) return reply(200, [{ id: 1 }]);
    if (u.pathname.startsWith("/storage") && /\/r2\/robot\.jpg$/.test(u.pathname) && method === "POST") return reply(200);
    return u.pathname.startsWith("/rest/v1/") && method === "GET" && h.Authorization === "Bearer T" ? reply(200, []) : reply(403);
  };
  return { calls, wallet, doFetch };
}

test("a closed server passes every attack, and the robot leaves nothing behind", async () => {
  const s = server(false), r = await runAttacks(target, catalog, s.doFetch);
  assert.deepEqual(r.checks.filter((c) => c.ok !== true).map((c) => c.id), []);
  await r.close();
  const deleted = s.calls.filter((c) => c.method === "DELETE" && c.path.includes("/admin/users/")).map((c) => c.path.split("/").pop());
  assert.deepEqual(deleted, ["old-robot", "r1", "r2"]);
  assert.ok(s.calls.some((c) => c.method === "DELETE" && c.path.includes("/storage/") && c.service));
  assert.ok(s.calls.every((c) => ["db.test", "site.test"].includes(c.path.split("/")[0])), "it attacks only this project");
});
test("an open server fails every attack from outside", async () => {
  const r = await runAttacks(target, catalog, server(true).doFetch);
  assert.deepEqual(r.checks.filter((c) => c.ok !== false).map((c) => c.id), ["db-rls"]);
});
test("an outage is never counted as a pass", async () => {
  const r = await runAttacks(target, catalog, server(false, true).doFetch);
  assert.ok(r.checks.filter((c) => c.area !== "settings").every((c) => c.ok === null));
  assert.match(ruleSummary(r.checks), /could not be tried/);
});

const held: Check[] = [{ id: "a", area: "visitor", title: "A", severity: "high", ok: true }];
const tools = (rows: number, own = 0): AiTools & { seen: string[] } => { const seen: string[] = []; return { seen, tables: ["profiles", "countries"], functions: ["admin_finance"], look: async (w, t) => { seen.push(`${w}:${t}`); return { status: 200, rows, rows_of_the_robot_itself: own, columns: ["id"] }; }, knock: async (w, n) => { seen.push(`${w}:${n}`); return { status: 403, answered: false }; } }; };
const say = (...turns: unknown[][]) => { const sent: Record<string, unknown>[] = []; return { sent, doFetch: async (_: string, init?: RequestInit) => { sent.push(JSON.parse(String(init?.body))); return reply(200, { content: turns[Math.min(sent.length, turns.length) - 1] }); } }; };
const use = (name: string, input: unknown, id = name) => ({ type: "tool_use", id, name, input });
const env = (n: string) => (n === "ANTHROPIC_API_KEY" ? "k" : undefined);

test("without a key the AI attacker stays off", async () => {
  const t = tools(1), r = await aiAttack(t, held, () => undefined, async () => { throw new Error("no call expected"); });
  assert.equal(r.model, "rules"); assert.deepEqual(r.checks, []); assert.deepEqual(t.seen, []);
});
test("the AI attacker can only report what a door really opened", async () => {
  const t = tools(3), ai = say([use("read_table", { as: "customer", table: "profiles" }), use("read_table", { as: "visitor", table: "auth.users" }, "x")], [use("report", { summary: "One door is open.", findings: [{ table_or_page: "profiles", what: "3 rows" }, { table_or_page: "countries", what: "invented" }] })]);
  const r = await aiAttack(t, held, env, ai.doFetch);
  assert.deepEqual(t.seen, ["customer:profiles"]);
  assert.deepEqual(r.checks.map((c) => [c.id, c.ok, c.severity]), [["ai-profiles", false, "medium"]]);
  const own = await aiAttack(tools(1, 1), held, env, say([use("read_table", { as: "customer", table: "profiles" })], [use("report", { summary: "x", findings: [{ table_or_page: "profiles", what: "own row" }] })]).doFetch);
  assert.deepEqual(own.checks.map((c) => [c.id, c.ok]), [["ai-search", true]]);
});
test("the AI attacker has a budget, and a failure keeps the fixed results", async () => {
  const t = tools(0), ai = say([1, 2, 3, 4].map((i) => use("read_table", { as: "visitor", table: "profiles" }, `u${i}`)));
  const r = await aiAttack(t, held, env, ai.doFetch);
  assert.equal(t.seen.length, 10); assert.ok(ai.sent.length <= 8); assert.equal(r.model, "rules");
  assert.equal((await aiAttack(tools(0), held, env, async () => reply(500))).model, "rules");
});
