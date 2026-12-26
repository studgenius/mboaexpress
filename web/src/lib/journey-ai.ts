import type { JourneyAssessment, TripType, VehicleType } from '@/lib/types';

const INTERCITY_KEYWORDS = [
  'yaoundé', 'douala', 'bafoussam', 'bamenda', 'garoua', 'maroua', 'buea', 'limbe',
  'kribi', 'edéa', 'ngoundéré', 'bertoua', 'bafang', 'dchang', 'mbalmayo',
  'ebolowa', 'sangmélima', 'kousseri', 'yagoua', 'tiko', 'kumba', 'mamfe',
];

const CITY_PREFIXES = ['carrefour', 'quartier', 'marché', 'round', 'place', 'avenue', 'rue', 'bastos', 'akwa', 'bonanjo', 'bonapriso', 'mvan', 'mokolo', 'ndogpassi', 'cite verte', 'omnisport', 'briqueterie'];

/** `known`: the real distance once both places are located; without it, a typical one. */
export function assessJourney(pickup: string, destination: string, passengers: number, known?: { distanceKm: number; durationMin: number; isIntercity: boolean } | null): JourneyAssessment | null {
  if (!destination || !destination.trim()) return null;

  const p = pickup.toLowerCase().trim();
  const d = destination.toLowerCase().trim();

  const pickupIntercity = INTERCITY_KEYWORDS.some((kw) => p.includes(kw));
  const destIntercity = INTERCITY_KEYWORDS.some((kw) => d.includes(kw));
  const pickupCity = CITY_PREFIXES.some((kw) => p.includes(kw));
  const destCity = CITY_PREFIXES.some((kw) => d.includes(kw));

  let isIntercity = false;
  let confidence = 0.5;

  if (pickupIntercity && destIntercity && pickupIntercity !== destIntercity) {
    isIntercity = true;
    confidence = 0.92;
  } else if ((pickupIntercity && !destIntercity && destCity) || (destIntercity && !pickupIntercity && pickupCity)) {
    isIntercity = true;
    confidence = 0.85;
  } else if (pickupIntercity || destIntercity) {
    isIntercity = true;
    confidence = 0.7;
  } else if (pickupCity && destCity) {
    isIntercity = false;
    confidence = 0.88;
  } else if (pickupCity || destCity) {
    isIntercity = false;
    confidence = 0.75;
  } else {
    isIntercity = false;
    confidence = 0.55;
  }

  if (known) { isIntercity = known.isIntercity; confidence = 0.95; }
  const estimatedDistanceKm = known?.distanceKm ?? (isIntercity ? 200 : 8);
  const estimatedDurationMin = known?.durationMin ?? (isIntercity ? 200 : 20);

  const recommendedTripType: TripType = isIntercity
    ? (estimatedDistanceKm > 300 ? 'multi_day' : 'one_way')
    : (estimatedDurationMin > 240 ? 'full_day' : estimatedDurationMin > 90 ? 'hourly' : 'one_way');

  const recommendedVehicle: VehicleType = passengers > 3 ? 'Car' : isIntercity ? 'Car' : 'Moto';
  const recommendedScope = isIntercity ? 'intercity' : 'city';

  const baseRate = isIntercity ? 300 : 200;
  const baseFare = isIntercity ? 15000 : 300;
  const minFare = Math.round(baseFare + estimatedDistanceKm * baseRate * 0.8);
  const maxFare = Math.round(baseFare + estimatedDistanceKm * baseRate * 1.3);

  const coRideEligible = passengers <= 2 && estimatedDistanceKm >= 10;

  const safetyNotes: string[] = [];
  if (isIntercity) safetyNotes.push('Long-distance trip — verify driver credentials and vehicle condition before departure');
  if (estimatedDistanceKm > 200) safetyNotes.push('Extended journey — consider scheduling a rest stop for the driver');
  if (passengers > 3) safetyNotes.push('Multiple passengers — ensure vehicle has adequate seating and seatbelts');
  if (recommendedVehicle === 'Moto' && !isIntercity) safetyNotes.push('Moto ride — helmet required for both rider and passenger');
  if (safetyNotes.length === 0) safetyNotes.push('Standard safety protocols apply');

  const aiReasoning: string[] = [];
  aiReasoning.push(
    isIntercity
      ? `Detected intercity journey (${confidence > 0.85 ? 'high' : 'moderate'} confidence — "${pickup}" → "${destination}" suggests cross-city travel)`
      : `Detected intra-city journey (${confidence > 0.8 ? 'high' : 'moderate'} confidence — both points appear within the same urban area)`
  );
  if (known) aiReasoning.push(`About ${estimatedDistanceKm} km, ~${estimatedDurationMin} min travel time`);
  aiReasoning.push(
    recommendedTripType === 'multi_day' ? 'Distance suggests a multi-day booking for driver safety' :
    recommendedTripType === 'full_day' ? 'Duration suggests a full-day booking for best value' :
    recommendedTripType === 'hourly' ? 'Duration suggests hourly booking for flexibility and savings' :
    'One-way trip is the most cost-effective option'
  );
  aiReasoning.push(
    recommendedVehicle === 'Moto'
      ? 'Moto recommended for speed and affordability on short urban routes'
      : 'Car recommended for comfort and safety on this route'
  );
  if (coRideEligible) aiReasoning.push('Co-ride available — share with other passengers to save up to 30%');

  return {
    isIntercity,
    confidence,
    estimatedDistanceKm,
    estimatedDurationMin,
    recommendedTripType,
    recommendedVehicle,
    recommendedScope,
    fareRange: { min: minFare, max: maxFare },
    coRideEligible,
    safetyNotes,
    aiReasoning,
  };
}
