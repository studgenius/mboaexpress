import test from 'node:test';
import assert from 'node:assert/strict';
import { airportLabel, airportOf, suggestTrips } from '../../web/src/lib/trip-shape.ts';

const PORTS = [
  { name: 'Douala International Airport', city: 'Douala', iata_code: 'DLA' },
  { name: 'Yaoundé Nsimalen International Airport', city: 'Yaoundé', iata_code: 'NSI' },
  { name: 'Kribi Airport', city: 'Kribi', iata_code: 'KBI' },
];
const code = (a: string) => airportOf(a, PORTS)?.iata_code ?? null;

test('an airport is recognised however it is written', () => {
  for (const p of PORTS) for (const fr of [true, false]) assert.equal(code(airportLabel(p.city, fr)), p.iata_code);
  assert.equal(code('Aéroport International de Yaoundé-Nsimalen, Yaoundé'), 'NSI');
  assert.equal(code('aeroport de douala'), 'DLA');
  assert.equal(code('Douala International Airport (DLA)'), 'DLA');
  assert.equal(code('Douala Airport, Cameroon'), 'DLA');
});

test('a street or a town is not an airport', () => {
  for (const a of ["Rue de l'Aéroport, Douala", 'Airport Road, Douala', 'Akwa, Douala', 'Douala', 'Aéroport', '']) assert.equal(code(a), null, a);
});

test('airports and cities are offered while typing', () => {
  assert.equal(suggestTrips('aéro', PORTS).airports.length, 3);
  assert.deepEqual(suggestTrips('aéroport de kri', PORTS).airports.map((a) => a.iata_code), ['KBI']);
  assert.deepEqual(suggestTrips('dla', PORTS).airports.map((a) => a.iata_code), ['DLA']);
  assert.deepEqual(suggestTrips('yaounde', PORTS).cities, ['Yaoundé']);
  assert.deepEqual(suggestTrips('Akwa', PORTS), { airports: [], cities: [] });
});
