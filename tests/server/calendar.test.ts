import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calendarFile } from '../../web/src/lib/calendar';
test('a booking becomes a valid calendar event with its alarm', () => {
  const f = calendarFile({ id: 'x1', at: '2026-12-29T09:00:00.000Z', title: 'MboaExpress: Akwa → Bonanjo', place: 'Akwa, Douala; porte 2', note: 'Samuel · LT 901 TC\nmerci '.repeat(6) }, new Date('2026-12-28T10:00:00Z'));
  assert.match(f, /DTSTART:20261229T090000Z\r\nDTEND:20261229T100000Z/);
  assert.match(f, /LOCATION:Akwa\\, Douala\\; porte 2/); assert.match(f, /TRIGGER:-PT45M/);
  assert.ok(f.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75)); assert.ok(!/[^\r]\n/.test(f)); assert.ok(f.endsWith('END:VCALENDAR\r\n'));
});
