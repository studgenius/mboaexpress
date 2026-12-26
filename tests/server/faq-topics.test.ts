import test from 'node:test';
import assert from 'node:assert/strict';
import { SAFETY_FAQS, TOPICS } from '../../web/src/lib/faqs.ts';

test('every question of travellers is in one topic, once', () => {
  const filed = TOPICS.flatMap(([, qs]) => qs);
  assert.equal(new Set(filed).size, filed.length);
  assert.deepEqual([...filed].sort(), SAFETY_FAQS.map((f) => f.q).sort());
});
