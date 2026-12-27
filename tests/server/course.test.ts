import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The sum shown offline must be the server's: checked on the text of the function itself.
const src = readFileSync('web/src/components/CourseCard.tsx', 'utf8');
const body = src.slice(src.indexOf('export function courseTotal'), src.indexOf('export const nextStop')).replace('export ', '').replace('(c: Course, now: number): number', '(c, now)');
const courseTotal = new Function(`${body}; return courseTotal;`)() as (c: unknown, now: number) => number;
const start = Date.parse('2026-12-27T10:00:00Z'), at = (min: number) => start + min * 60_000;
const c = { started_at: new Date(start).toISOString(), hours: 1, blocks: 0, grace: 5, base_fare: 3500, half: 1750, total: 3500, paid: false, last: false, closed_at: null as string | null };
test('taxi en course: one hour, then half hours after five minutes', () => {
  assert.deepEqual([30, 60, 65, 66, 95, 96, 130].map((m) => courseTotal(c, at(m))), [3500, 3500, 3500, 5250, 5250, 7000, 8750]);
  assert.equal(courseTotal({ ...c, closed_at: new Date(at(64)).toISOString() }, at(200)), 3500);
  assert.equal(courseTotal({ ...c, last: true }, at(200)), 3500);
});
