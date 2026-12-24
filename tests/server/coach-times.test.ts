import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, addMinutes, dayTrips, parseTimes, pickupFor } from '../../web/src/lib/coach-times.ts';

test('times cross midnight and the end of a month', () => {
  assert.equal(addMinutes('2026-12-31T23:45', 270), '2027-01-01T04:15');
  assert.equal(addDays('2027-02-28', 1), '2027-03-01');
});
test('a pickup is 90 minutes before the bus, the day before if needed, or now when it is close', () => {
  assert.equal(pickupFor('2026-12-24T18:00', '2026-12-24T10:00'), '2026-12-24T16:30');
  assert.equal(pickupFor('2026-12-25T00:30', '2026-12-24T10:00'), '2026-12-24T23:00');
  assert.equal(pickupFor('2026-12-24T18:00', '2026-12-24T16:15'), null);
});
test('only departures that can be caught, in order, then those without a time', () => {
  const a = { n: 'a', departures: ['06:30', '18:00'] }, b = { n: 'b', departures: [] as string[] }, c = { n: 'c', departures: ['12:20', '14:00'] };
  assert.deepEqual(dayTrips([b, a, c], '2026-12-24', '2026-12-24T12:00').map((t) => [t.service.n, t.time?.slice(11)]), [['c', '14:00'], ['a', '18:00'], ['b', undefined]]);
  assert.equal(dayTrips([a], '2026-12-25', '2026-12-24T12:00').length, 2);
});
test('typed times', () => {
  assert.deepEqual(parseTimes('6h30, 14:00 18.45 6:30 9h'), ['06:30', '09:00', '14:00', '18:45']);
  assert.equal(parseTimes('25:00'), null); assert.equal(parseTimes('noon'), null); assert.deepEqual(parseTimes(''), []);
});
