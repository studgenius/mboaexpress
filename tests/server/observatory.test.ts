// The observatory: filters, comparison with the past, files, questions, recommendations.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cross, exampleCube, groups, kept, NOTHING, reader, toAi, toCsv, total, type Cube } from '../../web/src/lib/cube.ts';
import { findings } from '../../web/src/lib/cube-advice.ts';
import { ask } from '../../web/src/lib/cube-ask.ts';
import { SETS, type SetKey } from '../../web/src/lib/cube-sets.ts';
import { subjectInsights } from '../../supabase/functions/_shared/insights/insights.ts';

const small: Cube = { set: 'payouts', days: 2, start: '2026-12-28', dims: ['day', 'hour', 'operator', 'status', 'delay'], meas: ['n', 'amount', 'hours', 'done'], rows: [
  [0, 9, 'MTN MoMo', 'paid', 'Same day', 1, 1000, 10, 1], [2, 9, 'MTN MoMo', 'paid', 'Same day', 2, 4000, 20, 2], [3, 14, 'Orange Money', 'requested', 'Waiting', 1, 500, 0, 0]] };

test('now, before and what is tapped', () => {
  const r = reader(small);
  const all = total(small, r, NOTHING);
  assert.equal(all.now.amount, 4500); assert.equal(all.before.amount, 1000);
  assert.equal(total(small, r, { days: null, by: { operator: ['Orange Money'] } }).now.amount, 500);
  assert.equal(total(small, r, { days: [0, 0], by: {} }).now.amount, 4000);
  // The chart that was tapped keeps its other values, the others follow.
  assert.equal(groups(small, r, { days: null, by: { operator: ['Orange Money'] } }, 'operator').length, 2);
  assert.equal(groups(small, r, { days: null, by: { operator: ['Orange Money'] } }, 'hour').length, 1);
  assert.equal(r.at(small.rows[1], 'dow'), 3); // 30 December 2026 is a Wednesday
  assert.equal(cross(small, r, NOTHING, 'operator', 'hour').get('MTN MoMo\u00019')!.now.amount, 4000);
});
test('the files hold the selection, never a formula, and explain themselves', () => {
  const r = reader(small), rows = kept(small, r, NOTHING);
  assert.equal(rows.length, 2); assert.equal(rows[0].day, '2026-12-30');
  assert.match(toCsv([{ a: '=1+1', b: 'x;y' }]), /'=1\+1;"x;y"/);
  const lines = toAi(small, rows, [{ title: 't', detail: 'd', action: 'a' }]).split('\n').map((l) => JSON.parse(l));
  assert.equal(lines[0].personal_data, 'none: counted figures only'); assert.equal(lines[1].type, 'finding'); assert.equal(lines[2].measures.amount, 4000);
});
test('every subject has a coherent example, and its columns are described', () => {
  for (const k of Object.keys(SETS) as SetKey[]) {
    const c = exampleCube(k, 30, new Date('2026-12-30T12:00:00Z')), r = reader(c), s = SETS[k];
    assert.ok(c.rows.length > 50, k); assert.deepEqual(c.dims.filter((d) => !s.dims[d]), [], k); assert.deepEqual(c.meas.filter((m) => !s.about[m]), [], k);
    const t = total(c, r, NOTHING); for (const m of s.measures) assert.ok(Number.isFinite(m.of(t.now) ?? 0), `${k} ${m.key}`);
    for (const ch of s.charts) for (const d of [ch.dim, ch.to]) if (d) assert.ok(c.dims.includes(d), `${k} ${d}`);
    assert.ok(findings(c, r, NOTHING).length <= 6);
  }
});
test('a question becomes filters, in both languages', () => {
  const c = exampleCube('trips', 30, new Date('2026-12-30T12:00:00Z')), r = reader(c);
  const a = ask('Lost moto requests in Akwa by hour last week', c, r)!;
  assert.deepEqual(a.picks.by.service, ['moto']); assert.deepEqual(a.picks.by.from, ['Akwa']); assert.equal(a.measure, 'lost'); assert.equal(a.by, 'hour'); assert.equal(a.days, 7);
  const b = ask('recettes le samedi soir', c, r)!;
  assert.equal(b.measure, 'fare'); assert.deepEqual(b.picks.by.dow, [6]); assert.deepEqual(b.picks.by.hour, [18, 19, 20, 21, 22]);
  assert.equal(ask('bonjour', c, r), null);
});
test('the weak place is found and shown', () => {
  const c = exampleCube('trips', 30, new Date('2026-12-30T12:00:00Z')), f = findings(c, reader(c), NOTHING);
  assert.ok(f.some((x) => x.id === 'worst-lost' && x.show?.dim)); assert.ok(f.some((x) => x.id === 'rush'));
});
test('the AI is asked only with a key, and its answer is checked', async () => {
  assert.equal((await subjectInsights(() => undefined, {})).model, 'rules');
  const ok = await subjectInsights((k) => (k === 'ANTHROPIC_API_KEY' ? 'x' : undefined), { subject: 'Trips' }, async () => new Response(JSON.stringify({ content: [{ type: 'text', text: '{"insights":[{"title":"a","action":"b","tone":"bad"}]}' }] })));
  assert.equal(ok.insights[0].tone, 'watch');
});
