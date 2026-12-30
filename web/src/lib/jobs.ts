// Rides and parcels offered to drivers, and the room in each vehicle.
import { leave } from '@/lib/faults';
import { supabase } from '@/lib/supabase';

/** "BUSY: finish your trip" → "Finish your trip". */
export function plainError(message: string | undefined, fallback = 'That did not work. Please try again.'): string {
  const m = /^[A-Z_]{3,}: ?(.+)$/.exec(message ?? '')?.[1];
  return m ? `${m[0].toUpperCase()}${m.slice(1)}.`.replace(/\.\.$/, '.') : fallback;
}

export async function job<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) { leave('server', fn); throw new Error(plainError(error.message)); }
  return data as T;
}

export interface JobOffer {
  job: 'ride' | 'parcel'; id: string; from: string; to: string; distance_m: number | null; trip_km: number | null; pay: number; offered_at: string;
  payment?: string; service?: string | null; luggage?: number; passengers?: number; scheduled?: string | null; weight?: number; pieces?: number;
}
/** What keeps this driver busy now (see my_current_job in the database). */
export interface CurrentJob { job: 'ride' | 'errand' | 'parcel'; /** Shared taxi: others may still get in. */ shared?: boolean; id: string; status: string; from: string; to: string; since: string }
export const jobPage = (j: CurrentJob) => (j.job === 'ride' ? 'navigation' : 'derrands');
export interface Space { kind: 'moto' | 'car'; label: string; body: string; seats: number; bags: number; model_seats: number; model_bags: number; source: 'rules' | 'ai' | 'team' | 'driver' }
export interface VehicleModel { key: string; kind: 'moto' | 'car'; label: string; body: string; seats: number; bags: number; source: 'rules' | 'ai' | 'team'; confidence: number | null; note: string | null; checked: boolean; drivers: number; own: number }
export interface WaitingRide { id: string; from: string; to: string; service: string | null; luggage: number; passengers: number | null; scheduled: string | null; minutes: number; alerted: number; declined: number; suitable: number }

export const bagsText = (n: number) => `${n} bag${n === 1 ? '' : 's'}`;
export const paxText = (n: number) => `${n} passenger${n === 1 ? '' : 's'}`;
