import { test } from 'node:test';
import assert from 'node:assert/strict';
import { courseLive, courseTotal, type Course } from '../../web/src/lib/course';

const start = Date.parse('2026-12-27T10:00:00Z'), at = (min: number) => start + min * 60_000;
const c: Course = { status: 'in_progress', now: '', started_at: new Date(start).toISOString(), hours: 1, blocks: 0, until: null, grace: 5, base_fare: 2500, half: 1250, total: 2500, going_on: false, last: false, driver_stops: false, paid: false, closed_at: null, wallet_short: false, stops: [] };
test('taxi en course: 2,500 for one hour, then 1,250 for each half hour after five minutes', () => {
  assert.deepEqual([30, 60, 65, 66, 95, 96, 130].map((m) => courseTotal(c, at(m))), [2500, 2500, 2500, 3750, 3750, 5000, 6250]);
  assert.equal(courseTotal({ ...c, closed_at: new Date(at(64)).toISOString() }, at(200)), 2500);
  assert.equal(courseTotal({ ...c, last: true }, at(200)), 2500);
  assert.equal(courseTotal(c, at(5000)), 2500 + 22 * 1250);
});
test('the timer starts at the end of the hour and says when the next half hour is added', () => {
  assert.equal(courseLive(c, at(59)).over < 0, true);
  assert.equal(courseLive(c, at(62)).over, 2 * 60_000); assert.equal(courseLive(c, at(62)).nextAt, at(65));
  assert.equal(courseLive(c, at(70)).nextAt, at(95)); assert.equal(courseLive(c, at(70)).until, at(90));
});
