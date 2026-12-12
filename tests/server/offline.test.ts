// Offline helpers used during power cuts and network loss (web/src/lib/offline-core.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OUTBOX_ALLOWED, OUTBOX_MAX_AGE_MS, isNetworkError, key, settle, smsLink, sosSmsBody, unwrap, wrap, type OutboxItem } from '../../web/src/lib/offline-core.ts';

const item = (created = Date.now()): OutboxItem => ({ id: 'complete_trip_offline:r1', fn: 'complete_trip_offline', args: { p_ride: 'r1' }, label: 'Trip end', created, tries: 0 });

test('only the two offline completions can be queued', () => {
  assert.deepEqual([...OUTBOX_ALLOWED].sort(), ['complete_errand_offline', 'complete_trip_offline']);
});

test('saved data is per account and expires', () => {
  assert.equal(key('u1', 'trip'), 'mbx:u1:trip');
  const now = 1_000_000;
  const raw = JSON.stringify(wrap({ pin: '1234' }, 1, now));
  assert.deepEqual(unwrap(raw, now + 3599_000), { pin: '1234' });
  assert.equal(unwrap(raw, now + 3601_000), null);
  assert.equal(unwrap('not json', now), null);
  assert.equal(unwrap(null, now), null);
});

test('network failures are told apart from server answers', () => {
  assert.equal(isNetworkError(new TypeError('Failed to fetch')), true);
  assert.equal(isNetworkError({ message: 'Load failed' }), true);
  assert.equal(isNetworkError({ message: 'NOT_YOUR_RIDE: not allowed' }), false);
});

test('a queued action is kept while offline, then given up after 48 hours', () => {
  const now = Date.now();
  assert.deepEqual(settle(item(now), { ok: false, error: new TypeError('Failed to fetch') }, now), { keep: true });
  const old = settle(item(now - OUTBOX_MAX_AGE_MS - 1), { ok: false, error: new TypeError('Failed to fetch') }, now);
  assert.equal(old.keep, false);
  assert.match((old as { failure: { error: string } }).failure.error, /48 hours/);
});

test('a server refusal or a failed handover is reported, success is dropped', () => {
  const now = Date.now();
  assert.deepEqual(settle(item(), { ok: true, data: { status: 'completed' } }, now), { keep: false });
  const failed = settle(item(), { ok: true, data: { status: 'failed', error: 'Wrong code' } }, now) as { keep: false; failure: { error: string } };
  assert.equal(failed.failure.error, 'Wrong code');
  const refused = settle(item(), { ok: false, error: { message: 'NOT_YOUR_RIDE: This is not your trip' } }, now) as { keep: false; failure: { error: string } };
  assert.equal(refused.failure.error, 'This is not your trip');
});

test('SOS by SMS carries the position and opens the messaging app', () => {
  const body = sosSmsBody('Paul', { lat: 4.05112, lng: 9.76789, accuracy: 12.4 }, new Date('2026-12-12T10:05:00Z'));
  assert.match(body, /Paul/);
  assert.match(body, /maps\.google\.com\/\?q=4\.05112,9\.76789/);
  assert.match(body, /117/);
  assert.match(sosSmsBody('', null), /Position inconnue/);
  const link = smsLink(['+237 6 99 00 00 01', '699-000-002'], 'a b&c');
  assert.equal(link, 'sms:+237699000001,699000002?&body=a%20b%26c');
});
