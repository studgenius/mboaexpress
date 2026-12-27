import { test } from 'node:test';
import assert from 'node:assert/strict';
import { courseLive, courseTotal, hms, type Course } from '../../web/src/lib/course';

const start = Date.parse('2026-12-27T10:00:00Z'), at = (min: number) => start + min * 60_000;
const c: Course = { status: 'in_progress', now: '', started_at: new Date(start).toISOString(), hours: 1, minutes: 0, until: null, base_fare: 2500, hour_rate: 2500, step: 25, total: 2500, going_on: false, last: false, driver_stops: false, paid: false, closed_at: null, wallet_short: false, stops: [] };
test('taxi en course: 2,500 for one hour, then each minute, rounded down to 25', () => {
  assert.deepEqual([30, 60, 60.9, 61, 62, 67, 72, 90, 120].map((m) => courseTotal(c, at(m))), [2500, 2500, 2500, 2525, 2575, 2775, 3000, 3750, 5000]);
  assert.equal(courseTotal({ ...c, closed_at: new Date(at(67)).toISOString() }, at(200)), 2775);
  assert.equal(courseTotal({ ...c, last: true }, at(200)), 2500);
  assert.equal(courseTotal(c, at(5000)), 2500 * 12);
});
test('the timer', () => {
  assert.equal(courseLive(c, at(59)).over < 0, true); assert.equal(courseLive(c, at(62)).over, 120_000);
  assert.deepEqual([hms(5_000), hms(425_000), hms(4_025_000)], ['0:05', '7:05', '1:07:05']);
});
