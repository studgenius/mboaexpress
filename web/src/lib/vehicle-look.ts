// The car as it is seen in the street: plate, model, colour.
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

export type CarColor = 'white' | 'black' | 'grey' | 'silver' | 'blue' | 'red' | 'yellow' | 'green' | 'brown' | 'beige' | 'orange';
export interface VehicleLook { plate: string | null; type: string | null; kind: 'car' | 'moto' | null; model: string | null; color: CarColor | null; /** The team saw this colour in the papers. */ checked?: boolean }
export const COLORS: Record<CarColor, { name: string; paint: string; roof: string }> = {
  yellow: { name: 'Yellow', paint: '#FACC15', roof: '#EAB308' }, white: { name: 'White', paint: '#F8FAFC', roof: '#E2E8F0' }, black: { name: 'Black', paint: '#1F2937', roof: '#111827' },
  grey: { name: 'Grey', paint: '#6B7280', roof: '#4B5563' }, silver: { name: 'Silver', paint: '#CBD5E1', roof: '#B6C2D1' }, blue: { name: 'Blue', paint: '#1D4ED8', roof: '#1E40AF' },
  red: { name: 'Red', paint: '#B91C1C', roof: '#991B1B' }, green: { name: 'Green', paint: '#15803D', roof: '#166534' }, brown: { name: 'Brown', paint: '#78350F', roof: '#5F2A0C' },
  beige: { name: 'Beige', paint: '#E3D5B8', roof: '#CFBF9D' }, orange: { name: 'Orange', paint: '#EA580C', roof: '#C2410C' },
};

export function useTripVehicle(rideId: string | undefined, driverId: string | null | undefined): VehicleLook | null {
  const [v, setV] = useState<VehicleLook | null>(null);
  useEffect(() => {
    setV(null);
    if (!rideId || !driverId) return;
    let live = true;
    void supabase.rpc('trip_vehicle', { p_ride: rideId }).then(({ data }) => { if (live) setV((data as VehicleLook | null) ?? null); });
    return () => { live = false; };
  }, [rideId, driverId]);
  return v;
}
