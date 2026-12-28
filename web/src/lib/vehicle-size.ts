// The right vehicle for the group. The server decides (size_for): people and suitcases give
// the size, the size gives the vehicles asked and the fare. Here: what the app shows of it.
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import type { ArtName } from '@/components/ServiceArt';

export type VehicleSize = 'car' | 'big' | 'van' | 'minibus';
export interface Advice {
  size: VehicleSize | null; seats: number; bags: number; /** Supplement on the fare of a car, in %. */ pct: number;
  /** A vehicle of this size works with us; one is online now. */ ready: boolean; online: boolean; moto: boolean;
  split: { people: number; bags: number }[] | null;
}
export const SIZES: Record<VehicleSize, { name: string; note: string; art: ArtName; width: number }> = {
  car: { name: 'Private car', note: 'With its driver', art: 'private', width: 43 },
  big: { name: 'Large car', note: 'Large boot: estate or SUV', art: 'suv', width: 43 },
  van: { name: 'Van', note: 'For a group or a lot of luggage', art: 'van', width: 43 },
  minibus: { name: 'Minibus', note: 'For a large group', art: 'minibus', width: 46 },
};

/** The same sum as the server (size_fare), for prices worked out on the page. */
export const sized = (amount: number, pct: number) => (pct ? Math.round((amount * (100 + pct)) / 100 / 50) * 50 : amount);

export function useAdvice(people: number, bags: number): Advice | null {
  const [a, setA] = useState<{ key: string; advice: Advice } | null>(null);
  const key = `${people}/${bags}`;
  useEffect(() => {
    let live = true;
    const t = window.setTimeout(() => { void supabase.rpc('vehicle_advice', { p_passengers: people, p_luggage: bags }).then(({ data }) => { if (live && data) setA({ key, advice: data as Advice }); }); }, 250);
    return () => { live = false; window.clearTimeout(t); };
  }, [people, bags, key]);
  // An answer for other numbers is not shown.
  return a?.key === key ? a.advice : null;
}

// Two cars for one group: the second one is kept until it is booked.
const SECOND = 'mbx:second-car';
export interface SecondCar { pickup: string; destination: string; at?: string; passengers: number; luggage: number }
export const keepSecond = (s: SecondCar | null) => { try { if (s) sessionStorage.setItem(SECOND, JSON.stringify(s)); else sessionStorage.removeItem(SECOND); } catch { /* storage unavailable */ } window.dispatchEvent(new Event(SECOND)); };
export function useSecondCar(): SecondCar | null {
  const read = () => { try { return JSON.parse(sessionStorage.getItem(SECOND) ?? 'null') as SecondCar | null; } catch { return null; } };
  const [s, setS] = useState<SecondCar | null>(read);
  useEffect(() => { const look = () => setS(read()); window.addEventListener(SECOND, look); return () => window.removeEventListener(SECOND, look); }, []);
  return s;
}
