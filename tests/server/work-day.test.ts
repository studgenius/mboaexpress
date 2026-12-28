import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayPlan, minutesBefore } from '../../web/src/lib/day-plan';
import { TOPICS, WORK_TOPICS, SAFETY_FAQS } from '../../web/src/lib/faqs';

test('a work day: each meeting starts where the one before took place', () => {
  const road = (a: string, b: string) => (a === 'Office' && b === 'Bank' ? 20 : a === 'Bank' && b === 'Port' ? 40 : null);
  const s = dayPlan([{ id: '2', at: '2026-12-29T14:00', place: 'Port', what: '' }, { id: '1', at: '2026-12-29T11:00', place: 'Bank', what: '' }, { id: '3', at: '2026-12-30T11:00', place: 'Hotel', what: '' }], 'Office', road);
  assert.deepEqual(s.map((x) => x.from), ['Office', 'Bank', 'Office']);
  assert.equal(s[0].leave, '2026-12-29T10:25'); // 20 × 1.15 + 10 = 33 → 35 minutes
  assert.equal(s[1].minutes, 60);
  assert.equal(s[2].known, false); assert.equal(s[2].leave, '2026-12-30T10:15');
});
test('busy hours take a larger margin', () => { assert.equal(minutesBefore(20, '2026-12-29T08:00'), 40); assert.ok(minutesBefore(20, '2026-12-29T17:30') > minutesBefore(20, '2026-12-29T12:00')); });
test('Pro help: no family or household question, and every question exists', () => {
  const qs = WORK_TOPICS.flatMap(([, q]) => q);
  assert.ok(!qs.some((q) => /teenager|older person|gas or water|bakery|market done|family/.test(q)));
  assert.ok(qs.every((q) => SAFETY_FAQS.some((f) => f.q === q)));
  assert.equal(WORK_TOPICS[0][0], 'Work'); assert.ok(TOPICS.length > 5);
});
