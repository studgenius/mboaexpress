import test from 'node:test';
import assert from 'node:assert/strict';
import { minutesToStop, nearestStop, nextBus } from '../../web/src/lib/bus-times.ts';
import { currencyOf, formatMoney, parseMoney } from '../../web/src/lib/money.ts';

const stops = [{ lat: 12, lng: -61.7 }, { lat: 12.05, lng: -61.7 }, { lat: 12.1, lng: -61.7 }, { lat: 12.1, lng: -61.6 }];
const bus = (lat: number, lng: number, direction: number, seats = 'free') => ({ lat, lng, direction, seats });

test('a bus counts down to a stop, then has passed it', () => {
  assert.equal(minutesToStop(stops, bus(12.05, -61.7, 0), 1), 0);
  const far = minutesToStop(stops, bus(12, -61.7, 0), 2)!, close = minutesToStop(stops, bus(12.08, -61.7, 0), 2)!;
  assert.ok(far > close && close > 0, `${far} ${close}`);
  assert.equal(minutesToStop(stops, bus(12.08, -61.7, 0), 1), null);
});
test('the other direction is counted the other way', () => {
  assert.equal(minutesToStop(stops, bus(12.08, -61.7, 1), 2), null);
  assert.ok(minutesToStop(stops, bus(12.08, -61.7, 1), 0)! > 0);
});
test('a bus with a seat comes before a full one, and the wrong way is left out', () => {
  const full = bus(12.04, -61.7, 0, 'full'), free = bus(12.01, -61.7, 0), back = bus(12.049, -61.7, 1);
  assert.equal(nextBus(stops, [full, free, back], 1, 0)!.bus, free);
  assert.equal(nextBus(stops, [full, back], 1, 0)!.bus, full);
  assert.equal(nextBus(stops, [], 1, 0), null);
});
test('two stops at the same place do not break the sum', () => {
  assert.equal(minutesToStop([stops[0], stops[0], stops[1]], bus(12.05, -61.7, 0), 2), 0);
});
test('nearest stop', () => { assert.equal(nearestStop(stops, { lat: 12.052, lng: -61.71 })!.index, 1); assert.equal(nearestStop([], stops[0]), null); });
test('a line shows the currency of its country, whatever the app uses', () => {
  assert.equal(formatMoney(250, currencyOf('XCD')), 'EC$2.50');
  assert.equal(formatMoney(2500), '2 500 FCFA'.replace(/ (?=\d)/, '\u202f'));
  assert.equal(parseMoney('3.50', currencyOf('BBD')), 350);
});
