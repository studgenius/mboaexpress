import { test } from 'node:test';
import assert from 'node:assert/strict';
import { samePlace } from '../../web/src/lib/fine-match';

const km = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => Math.hypot(a.lat - b.lat, a.lng - b.lng) * 111;
const douala = { lat: 4.05, lng: 9.77 };
const at = (name: string, lat = 4.04, lng = 9.7) => ({ name, area: 'Douala', lat, lng });
test('the hotel tapped is found under a slightly different name', () => {
  assert.equal(samePlace('Krystal Palace Douala', 'Douala', [at('Hôtel Akwa Palace'), at('Krystal Palace')], douala, km)?.name, 'Krystal Palace');
  assert.equal(samePlace('Hilton Yaoundé', 'Yaoundé', [at('Hilton Hotel', 3.86, 11.51)], { lat: 3.85, lng: 11.5 }, km)?.name, 'Hilton Hotel');
});
test('another place, or the same name in another city, is refused', () => {
  assert.equal(samePlace('Hôtel Sawa', 'Douala', [at('Hôtel Akwa Palace')], douala, km), null);
  assert.equal(samePlace('Hôtel Sawa', 'Douala', [at('Hôtel Sawa', 3.86, 11.51)], douala, km), null);
});
test('a longer name is another place', () => {
  const dakar = { lat: 14.69, lng: -17.44 };
  assert.equal(samePlace('La Fourchette', 'Dakar', [at('Au Comptoir de La Fourchette', 14.67, -17.43)], dakar, km), null);
  assert.equal(samePlace('Sandy Lane', 'Holetown', [at('Sandy Lane Golf Club', 13.17, -59.63)], { lat: 13.18, lng: -59.64 }, km), null);
  assert.equal(samePlace('Radisson Blu M’Bamou Palace', 'Brazzaville', [at('Radisson Blu Airport', -4.26, 15.25)], { lat: -4.26, lng: 15.28 }, km), null);
});
