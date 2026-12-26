import type { JourneyAssessment } from '@/lib/types';

const INTERCITY_KEYWORDS = [
  'yaoundé', 'douala', 'bafoussam', 'bamenda', 'garoua', 'maroua', 'buea', 'limbe',
  'kribi', 'edéa', 'ngoundéré', 'bertoua', 'bafang', 'dchang', 'mbalmayo',
  'ebolowa', 'sangmélima', 'kousseri', 'yagoua', 'tiko', 'kumba', 'mamfe',
];

const CITY_PREFIXES = ['carrefour', 'quartier', 'marché', 'round', 'place', 'avenue', 'rue', 'bastos', 'akwa', 'bonanjo', 'bonapriso', 'mvan', 'mokolo', 'ndogpassi', 'cite verte', 'omnisport', 'briqueterie'];

/** `known`: the real distance once both places are located; without it, a typical one. */
export function assessJourney(pickup: string, destination: string, _passengers: number, known?: { distanceKm: number; durationMin: number; isIntercity: boolean } | null): JourneyAssessment | null {
  if (!destination || !destination.trim()) return null;

  const p = pickup.toLowerCase().trim();
  const d = destination.toLowerCase().trim();

  const pickupIntercity = INTERCITY_KEYWORDS.some((kw) => p.includes(kw));
  const destIntercity = INTERCITY_KEYWORDS.some((kw) => d.includes(kw));
  const pickupCity = CITY_PREFIXES.some((kw) => p.includes(kw));
  const destCity = CITY_PREFIXES.some((kw) => d.includes(kw));

  let isIntercity = false;

  if (pickupIntercity && destIntercity && pickupIntercity !== destIntercity) {
    isIntercity = true;
  } else if ((pickupIntercity && !destIntercity && destCity) || (destIntercity && !pickupIntercity && pickupCity)) {
    isIntercity = true;
  } else if (pickupIntercity || destIntercity) {
    isIntercity = true;
  } else if (pickupCity && destCity) {
    isIntercity = false;
  } else if (pickupCity || destCity) {
    isIntercity = false;
  } else {
    isIntercity = false;
  }

  if (known) isIntercity = known.isIntercity;
  return { isIntercity, estimatedDistanceKm: known?.distanceKm ?? (isIntercity ? 200 : 8), estimatedDurationMin: known?.durationMin ?? (isIntercity ? 200 : 20) };
}
