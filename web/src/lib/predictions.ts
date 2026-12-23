// What we can honestly say about a trip before it starts: its distance and
// time, how busy roads usually are at that hour, and the CO2. No live traffic
// or weather source is connected, so none is claimed.
export type TrafficLevel = 'light' | 'moderate' | 'heavy';
export interface Traffic { level: TrafficLevel; label: string; delayMin: number; hint: string }

/** Usual traffic in Cameroon's cities by hour and day (a rule, not a live feed). */
export function usualTraffic(now: Date = new Date()): Traffic {
  const local = new Date(now.getTime() + 3_600_000); // Cameroon is UTC+1 all year
  const h = local.getUTCHours(), day = local.getUTCDay(), sunday = day === 0, weekend = sunday || day === 6;
  const rush = !weekend && ((h >= 7 && h < 10) || (h >= 16 && h < 20));
  const level: TrafficLevel = rush ? 'heavy' : h >= 22 || h < 6 || (sunday && h < 12) ? 'light' : 'moderate';
  return level === 'heavy' ? { level, label: 'Usually busy now', delayMin: 15, hint: 'Rush hour in the big cities. Allow about 15 min more.' }
    : level === 'moderate' ? { level, label: 'Usually moderate', delayMin: 5, hint: 'Normal traffic for this time of day.' }
    : { level, label: 'Usually clear', delayMin: 0, hint: 'Roads are normally quiet at this time.' };
}

export type VehicleClass = 'moto' | 'car' | 'shared';
export interface JourneyInsights {
  distanceKm: number; durationMin: number; traffic: Traffic;
  emissions: { kg: string; savedPct: number };
  customerTips: string[]; driverTips: string[];
}

// Grams of CO2 per passenger-km by vehicle class (shared splits a car's load).
const CO2_PER_KM: Record<VehicleClass, number> = { moto: 90, car: 165, shared: 82 };

export function buildJourneyInsights(o: { distanceKm: number; durationMin: number; isIntercity: boolean; vehicle: VehicleClass; now?: Date }): JourneyInsights {
  const traffic = usualTraffic(o.now);
  const grams = Math.round(o.distanceKm * CO2_PER_KM[o.vehicle]);
  const extra = o.isIntercity ? 0 : traffic.delayMin;
  const customerTips: string[] = [], driverTips: string[] = [];
  if (traffic.level === 'heavy') customerTips.push('Add a clear landmark so your driver finds you fast at rush hour.');
  if (o.vehicle === 'moto') customerTips.push('Wear the helmet for the whole trip.');
  if (o.vehicle === 'shared') customerTips.push('Sharing this ride lowers your fare and the CO2.');
  driverTips.push('Tap Directions for the best route with live traffic in Google Maps.');
  if (o.isIntercity) driverTips.push('Long trip: check fuel and tyres, and rest 15 minutes every 2 hours.');
  return {
    distanceKm: o.distanceKm, durationMin: o.durationMin + extra, traffic,
    emissions: { kg: (grams / 1000).toFixed(1), savedPct: o.vehicle === 'car' ? 0 : Math.round((1 - CO2_PER_KM[o.vehicle] / CO2_PER_KM.car) * 100) },
    customerTips, driverTips,
  };
}
