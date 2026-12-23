import test from 'node:test';
import assert from 'node:assert/strict';
import { assessSpace, parseSpace, type ModelRow } from '../../supabase/functions/_shared/vehicles/space.ts';

const models: ModelRow[] = [
  { key: 'car:toyota hiace', label: 'toyota hiace', body: 'van', seats: 6, bags: 7 },
  { key: 'car:toyota yaris', label: 'toyota yaris', body: 'small car', seats: 4, bags: 2 },
];

test('only plausible answers about listed models are kept', () => {
  const rows = parseSpace('Here: {"vehicles":[{"index":0,"seats":8,"bags":9.7,"confidence":0.9},{"index":0,"seats":2,"bags":1,"confidence":1},{"index":1,"seats":400,"bags":2,"confidence":1},{"index":7,"seats":4,"bags":2,"confidence":1}]}', models);
  assert.deepEqual(rows.map((r) => [r.key, r.seats, r.bags]), [['car:toyota hiace', 8, 9]]);
  assert.deepEqual(parseSpace('no idea', models), []);
});

test('the assistant receives model names only, and nothing is sent without a key', async () => {
  let sent = '';
  const doFetch = async (_u: string, init?: { body?: unknown }) => { sent = String(init?.body); return new Response(JSON.stringify({ content: [{ type: 'text', text: '{"vehicles":[{"index":1,"seats":4,"bags":2,"confidence":0.8}]}' }] })); };
  assert.equal(await assessSpace(() => undefined, models, doFetch as never), null);
  assert.equal(sent, '');
  const rows = await assessSpace((n) => (n === 'ANTHROPIC_API_KEY' ? 'k' : undefined), models, doFetch as never);
  assert.equal(rows?.[0].key, 'car:toyota yaris');
  assert.equal(JSON.parse(sent).messages[0].content, '0. toyota hiace\n1. toyota yaris');
});
