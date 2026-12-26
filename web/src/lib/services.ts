import type { ServiceType } from '@/lib/types';

export interface ServiceMeta {
  id: ServiceType;
  label: string;
  description: string;
  iconName: string;
  tint: string;
  baseFare: number;
  perKm: number;
  eta: string;
  allowsScheduling: boolean;
  allowsHourly: boolean;
  maxPassengers: number;
  commissionRate: number;
}

export const SERVICES: ServiceMeta[] = [
  { id: 'standard', label: 'Standard Ride', description: 'Private point-to-point ride', iconName: 'CarFront', tint: 'bg-[#ECFDF5] text-[#047857]', baseFare: 300, perKm: 130, eta: '4 min', allowsScheduling: false, allowsHourly: false, maxPassengers: 4, commissionRate: 10 },
  { id: 'coride', label: 'Co-Ride', description: 'Share and save up to 30%', iconName: 'Users', tint: 'bg-[#FACC15]/40 text-[#854D0E]', baseFare: 200, perKm: 90, eta: '6 min', allowsScheduling: false, allowsHourly: false, maxPassengers: 4, commissionRate: 10 },
  { id: 'moto', label: 'Moto Ride', description: 'Fast motorcycle transport', iconName: 'Bike', tint: 'bg-[#FFFBEB] text-[#B45309]', baseFare: 150, perKm: 75, eta: '3 min', allowsScheduling: false, allowsHourly: false, maxPassengers: 1, commissionRate: 10 },
  { id: 'moto_pro', label: 'Moto Pro', description: 'Premium moto with verified drivers & helmets', iconName: 'Bike', tint: 'bg-[#F1F5F9] text-[#0F172A]', baseFare: 3500, perKm: 300, eta: '5 min', allowsScheduling: true, allowsHourly: false, maxPassengers: 1, commissionRate: 18 },
  { id: 'private_driver_city', label: 'Private Driver — City', description: 'Professional driver within the city', iconName: 'Briefcase', tint: 'bg-[#ECFDF5] text-[#047857]', baseFare: 7000, perKm: 500, eta: '8 min', allowsScheduling: true, allowsHourly: true, maxPassengers: 4, commissionRate: 20 },
  { id: 'private_driver_intercity', label: 'Private Driver — Intercity', description: 'Professional driver between cities', iconName: 'Briefcase', tint: 'bg-[#f5ede0] text-[#8a6520]', baseFare: 15000, perKm: 400, eta: 'Scheduled', allowsScheduling: true, allowsHourly: false, maxPassengers: 4, commissionRate: 20 },
  { id: 'airport', label: 'Airport Transfer', description: 'Scheduled airport pickup/drop-off', iconName: 'Plane', tint: 'bg-[#F1F5F9] text-[#0F172A]', baseFare: 8000, perKm: 400, eta: 'Scheduled', allowsScheduling: true, allowsHourly: false, maxPassengers: 4, commissionRate: 18 },
  { id: 'intercity', label: 'Intercity Ride', description: 'Private city-to-city transportation', iconName: 'Route', tint: 'bg-[#f5ede0] text-[#8a6520]', baseFare: 15000, perKm: 300, eta: 'Scheduled', allowsScheduling: true, allowsHourly: false, maxPassengers: 4, commissionRate: 15 },
  { id: 'intercity_shared', label: 'Shared Intercity', description: 'Shared city-to-city ride', iconName: 'Route', tint: 'bg-[#FACC15]/40 text-[#854D0E]', baseFare: 8000, perKm: 200, eta: 'Scheduled', allowsScheduling: true, allowsHourly: false, maxPassengers: 4, commissionRate: 12 },
  { id: 'delivery', label: 'Delivery', description: 'Send packages and parcels', iconName: 'Package', tint: 'bg-[#D1FAE5] text-[#065F46]', baseFare: 300, perKm: 90, eta: '5 min', allowsScheduling: false, allowsHourly: false, maxPassengers: 1, commissionRate: 15 },
];

export function getService(id: ServiceType): ServiceMeta {
  return SERVICES.find((s) => s.id === id) ?? SERVICES[0];
}

export function calculateFare(service: ServiceType, options: { hours?: number; vehicleType?: string }): number {
  const svc = getService(service);
  if ((service === 'private_driver_city' || service === 'private_driver_intercity') && options.hours) {
    const hourlyRate = options.vehicleType === 'Moto' ? 2500 : options.vehicleType === 'Taxi' ? 5000 : 7000;
    const discount = options.hours >= 8 ? 15 : options.hours >= 4 ? 10 : options.hours >= 2 ? 5 : 0;
    return Math.round(hourlyRate * options.hours * (1 - discount / 100));
  }
  if (service === 'private_driver_intercity' && options.hours && options.hours >= 24) {
    const dailyRate = 50000;
    const days = Math.ceil(options.hours / 24);
    return dailyRate * days;
  }
  return svc.baseFare;
}

export function calculateCommission(fare: number, serviceType: ServiceType): { commission: number; payout: number; rate: number } {
  const svc = getService(serviceType);
  const commission = Math.round(fare * (svc.commissionRate / 100));
  return { commission, payout: fare - commission, rate: svc.commissionRate };
}

export type RideKind = 'moto' | 'standard' | 'coride' | 'private_driver';

export interface EligibleRide {
  id: RideKind;
  serviceType: RideKind;
  label: string;
  description: string;
  iconName: 'Bike' | 'CarFront' | 'Users' | 'Briefcase';
  fare: number;
  etaText: string;
  capacity: number;
  badge?: string;
}

export interface EligibleRideFares {
  baseMoto: number;
  perKmMoto: number;
  baseCar: number;
  perKmCar: number;
  basePrivate: number;
  perKmPrivate: number;
}

export function getEligibleRides(opts: { distanceKm: number; passengers: number; isIntercity: boolean; fares: EligibleRideFares; /** People allowed on a moto here. */ motoPeople?: number }): EligibleRide[] {
  const { distanceKm, passengers, isIntercity, fares, motoPeople = 1 } = opts;
  const round = (n: number) => Math.max(500, Math.round(n / 50) * 50);
  const carFare = round(fares.baseCar + fares.perKmCar * distanceKm);
  const rides: EligibleRide[] = [];

  if (passengers <= motoPeople && !isIntercity && distanceKm <= 25) {
    rides.push({ id: 'moto', serviceType: 'moto', label: 'Moto', description: 'Fast motorcycle ride', iconName: 'Bike', fare: round(fares.baseMoto + fares.perKmMoto * distanceKm), etaText: '3–6 min away', capacity: motoPeople, badge: 'FASTEST' });
  }

  rides.push({ id: 'standard', serviceType: 'standard', label: 'Standard Car', description: 'Comfortable everyday ride · up to 4', iconName: 'CarFront', fare: carFare, etaText: '5–9 min away', capacity: 4, badge: 'BEST VALUE' });

  // One seat in a yellow taxi: the server gives the price (per person, one to three fares).
  if (!isIntercity) {
    rides.push({ id: 'coride', serviceType: 'coride', label: 'Shared taxi', description: 'One seat, up to 4 people', iconName: 'Users', fare: 0, etaText: '6–12 min away', capacity: 4, badge: 'SHARED' });
  }

  rides.push({ id: 'private_driver', serviceType: 'private_driver', label: 'Private car', description: 'With its driver', iconName: 'Briefcase', fare: round(fares.basePrivate + fares.perKmPrivate * distanceKm), etaText: isIntercity ? 'Scheduled' : '7–12 min away', capacity: 4, badge: 'PREMIUM' });

  return rides;
}
