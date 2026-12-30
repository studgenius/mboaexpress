// The case file of an incident: grouping, the tape, the story, the report.
import test from 'node:test';
import assert from 'node:assert/strict';
import { gather, lasting, offset, place, report, story, suspect, tell, type CaseData, type Device, type Step } from '../../web/src/lib/case.ts';

const z = '2026-12-30T12:00:00Z', step = (at: string, k: string, o: Partial<Step> = {}): Step => ({ at, k, a: null, b: null, v: null, hot: false, ...o });
const dev = (id: string, doubt: number, o: Partial<Device> = {}): Device => ({ id, label: id, form: 'phone', platform: 'ios', version: null, first: z, last: z, visits: 1, status: 'active', reason: null, accounts: 1, lat: null, lng: null, doubt, why: ['fresh'], ...o });
const base: CaseData = { kind: 'sos', id: '1', ref: 'SOS-1', at: z, from: '2026-12-30T09:00:00Z', to: '2026-12-30T13:00:00Z', type: 'sos', severity: 'critical', status: 'resolved', text: '<script>x</script>', safe_at: null, taken_at: '2026-12-30T12:04:00Z', taken_by: 'Awa', closed_at: '2026-12-30T12:30:00Z', texts: 2, texts_failed: 0, alike: 0, who: { name: 'Jean & Co', role: 'customer', phone: '+237600000000', plate: null }, other: null, ride: null, trail: [step('2026-12-30T11:00:00Z', 'ride_asked', { a: 'Akwa', b: 'Bali', v: 700 }), step(z, 'sos', { hot: true })], devices: [dev('A', 100)] };

test('repeats become one line, but not a different fact nor a distant one', () => {
  const g = gather([step(z, 'signed_in', { a: 'x' }), step('2026-12-30T12:10:00Z', 'signed_in', { a: 'x' }), step('2026-12-30T12:11:00Z', 'signed_in', { a: 'y' }), step('2026-12-30T14:00:00Z', 'signed_in', { a: 'y' })]);
  assert.deepEqual(g.map((x) => x.n), [2, 1, 1]);
});
test('durations, distance from the moment, place on the tape', () => {
  assert.equal(lasting(45), '45 min'); assert.equal(lasting(65), '1 h 05'); assert.equal(lasting(120), '2 h'); assert.equal(lasting(4 * 1440), '4 days');
  assert.equal(offset('2026-12-30T11:48:00Z', z), '−12 min'); assert.equal(offset(z, z), '0');
  assert.equal(place(z, z, base.from, base.to), 0.5); assert.equal(place(base.from, z, base.from, base.to), 0); assert.equal(place(base.to, z, base.from, base.to), 1);
  assert.ok(place('2026-12-30T11:55:00Z', z, base.from, base.to) < 0.5);
});
test('a device is named only when it stands out, never one already isolated', () => {
  assert.equal(suspect([dev('A', 80), dev('B', 10)])?.id, 'A'); assert.equal(suspect([dev('A', 20)]), null); assert.equal(suspect([dev('A', 40), dev('B', 40)]), null); assert.equal(suspect([dev('A', 90, { status: 'blocked' })]), null);
});
test('the story says only what is in the file', () => {
  const s = story(base).join(' ');
  assert.match(s, /No trip was in progress/); assert.match(s, /took the alert after 4 min/); assert.match(s, /closed after 30 min/); assert.doesNotMatch(s, /I am safe|before:/);
  assert.match(story({ ...base, taken_at: null, closed_at: null }).join(' '), /Nobody in the team/);
  assert.equal(tell(step(z, 'pay_failed', { a: 'mtn', v: 500, hot: true }), String).more, '500 · MTN MoMo'); assert.equal(tell(step(z, 'unknown_thing'), String).what, 'unknown thing');
});
test('the report cannot carry a script and says it is confidential', () => {
  const h = report(base, { t: (s) => s, when: (d) => d, money: String, author: 'A <b>', now: z });
  assert.ok(!h.includes('<script')); assert.ok(h.includes('Jean &amp; Co')); assert.ok(h.includes('Confidential')); assert.ok(h.includes('A &lt;b&gt;')); assert.equal(h.split('class="zero"').length, 2);
});
