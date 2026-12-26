// "Become a driver": what one or several selected services mean for the
// application (vehicle, documents, checks), and which combinations clash.
import type { ServiceType } from '@/lib/types';

export const SERVICE_LABEL: Record<string, string> = {
  moto: 'Moto', standard: 'Standard Car', coride: 'Shared taxi', private_driver_city: 'Private Driver', airport: 'Airport / Intercity', delivery: 'Delivery',
};

const CAR_SERVICES: ServiceType[] = ['standard', 'coride', 'airport'];

export interface ServicePlan {
  mode: 'none' | 'single' | 'multiple';
  /** Vehicle types allowed in the Vehicle step. */
  vehicleOptions: string[];
  minSeats: number;
  /** Blocking problems, with a one-tap fix. */
  conflicts: { message: string; keep: ServiceType[]; keepLabel: string; alt?: ServiceType[]; altLabel?: string }[];
  /** What the applicant will be asked for, per service. */
  requirements: { service: ServiceType; items: string[] }[];
  summary: string;
  notes: string[];
}

const REQUIREMENTS: Record<string, string[]> = {
  moto: ['Category A licence', 'Motorcycle registration (carte grise)', 'Two helmets (driver and passenger)', 'Moto insurance'],
  standard: ['Category B licence', 'Vehicle registration', 'Valid insurance and technical inspection (visite technique)', '4 seats or more'],
  coride: ['Category B licence', 'Car with at least 4 passenger seats', 'Clean, comfortable interior for shared rides'],
  private_driver_city: ['Category B licence (3+ years recommended)', 'Certificate of capacity where required', 'Good conduct: customer vehicles are entrusted to you'],
  airport: ['Category B licence', 'Car in very good condition, ideally under 10 years old', 'Room for luggage; punctuality on scheduled trips'],
  delivery: ['Licence for the vehicle you use', 'A closed box or bag for parcels', 'Agreement to the parcel rules (no illegal or dangerous goods)'],
};

export function planFor(services: ServiceType[]): ServicePlan {
  const set = new Set(services);
  const hasMoto = set.has('moto');
  const carServices = CAR_SERVICES.filter((s) => set.has(s));
  const conflicts: ServicePlan['conflicts'] = [];
  const notes: string[] = [];

  if (hasMoto && carServices.length) {
    const others = services.filter((s) => s !== 'moto');
    conflicts.push({
      message: `One account has one vehicle: Moto cannot be combined with ${carServices.map((s) => SERVICE_LABEL[s]).join(', ')}.`,
      keep: services.filter((s) => s === 'moto' || s === 'delivery' || s === 'private_driver_city'), keepLabel: 'Keep Moto',
      alt: others, altLabel: 'Keep car services',
    });
  }

  let vehicleOptions: string[];
  if (hasMoto) vehicleOptions = ['Moto'];
  else if (carServices.length) vehicleOptions = ['Car', 'Taxi'];
  else if (set.has('delivery')) vehicleOptions = ['Moto', 'Car'];
  else if (set.has('private_driver_city')) vehicleOptions = ['Car'];
  else vehicleOptions = ['Car', 'Taxi', 'Moto'];
  const minSeats = set.has('coride') || set.has('standard') ? 4 : hasMoto ? 1 : 1;

  if (services.length === 1) {
    const only = services[0];
    notes.push(`You will only receive ${SERVICE_LABEL[only]} requests. You can add a service later; it is checked before it is switched on.`);
    if (only === 'private_driver_city') notes.push('Driver-only bookings use the customer’s car. We still verify one vehicle so you can also take bookings where you bring the car.');
    if (only === 'delivery') notes.push('Choose the vehicle you deliver with: a moto for small parcels in town, a car for larger ones.');
  } else if (services.length > 1) {
    notes.push('One application and one verification cover all selected services. Each service keeps its own checks, listed below.');
    if (set.has('delivery') && hasMoto) notes.push('Delivery will use your moto.');
    if (set.has('delivery') && carServices.length) notes.push('Delivery will use your car.');
    if (set.has('private_driver_city') && (hasMoto || carServices.length)) notes.push('Private Driver bookings can use the customer’s car; your own vehicle serves your other services.');
  }
  if (set.has('moto')) notes.push('Moto drivers can later qualify for Moto Pro after extra training and quality checks.');

  return {
    mode: services.length === 0 ? 'none' : services.length === 1 ? 'single' : 'multiple',
    vehicleOptions, minSeats, conflicts,
    requirements: services.map((s) => ({ service: s, items: REQUIREMENTS[s] ?? [] })),
    summary: services.length === 0 ? 'Choose at least one service.' : services.length === 1 ? `Single service: ${SERVICE_LABEL[services[0]]}` : `${services.length} services: ${services.map((s) => SERVICE_LABEL[s]).join(' + ')}`,
    notes,
  };
}
