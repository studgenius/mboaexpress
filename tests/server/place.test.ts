import test from 'node:test';
import assert from 'node:assert/strict';
import { nearestPlace, type PlaceRow } from '../../web/src/lib/place-core.ts';
import { TOUR, tourFor } from '../../web/src/lib/tour.ts';
import { sosSmsBody } from '../../web/src/lib/offline-core.ts';

const rows: PlaceRow[] = [['CM', 'Douala', 4.05, 9.7], ['CI', 'Abidjan', 5.36, -4.01], ['GD', "St. George's", 12.05, -61.75]];
test('the country comes from the nearest city, or stays unknown far away', () => {
  assert.deepEqual(nearestPlace(rows, { lat: 4.09, lng: 9.74 }), { country: 'CM', city: 'Douala' });
  assert.deepEqual(nearestPlace(rows, { lat: 12.2, lng: -61.5 }), { country: 'GD', city: null });
  assert.equal(nearestPlace(rows, { lat: 48.85, lng: 2.35 }), null); assert.equal(nearestPlace([], { lat: 0, lng: 0 }), null);
});
test('the tour shows only the services open in the country', () => {
  const scenes = (s: Record<string, boolean>) => tourFor('customer', { services: s }).map((x) => x.scene);
  assert.deepEqual(scenes({ ride: true, moto: true, errands: true, shops: true, coaches: true, buses: false, parcels: true }), ['price', 'pin', 'share', 'parcel', 'errand', 'bus', 'help']);
  assert.deepEqual(scenes({ ride: false, moto: false, errands: false, shops: false, coaches: false, parcels: false, buses: true }), ['lines', 'help']);
  assert.deepEqual(scenes({ ride: true, moto: false, errands: false, shops: false, coaches: false, parcels: false, buses: true }), ['car', 'lines', 'pin', 'share', 'help']);
  assert.equal(tourFor('customer', { services: { parcels: true } }, true)[0].scene, 'send');
  assert.equal(tourFor('driver', undefined).length, TOUR.driver.length);
});
test('the SOS message never gives the police number of another country', () => {
  assert.match(sosSmsBody('Ama', null, new Date(), '211'), /la police \(211\)/); assert.doesNotMatch(sosSmsBody('Ama', null, new Date(), ''), /\d{3}\)/);
});
