// The airports we serve, read once. Their position is known to the price calculation
// under the names used in the address line.
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { rememberCoordinates } from '@/lib/geo';
import { airportLabel } from '@/lib/trip-shape';
import type { Airport } from '@/lib/types';

let loading: Promise<Airport[]> | null = null;
export function useAirports(on = true): Airport[] {
  const [list, setList] = useState<Airport[]>([]);
  useEffect(() => {
    if (!on) return;
    let live = true;
    loading ??= Promise.resolve(supabase.from('airports').select('*').eq('is_active', true).order('name')).then(({ data, error }) => {
      if (error) loading = null;
      const main = ['DLA', 'NSI'], rank = (a: Airport) => { const i = main.indexOf(a.iata_code); return i < 0 ? main.length : i; };
      const rows = ((data as Airport[]) ?? []).sort((a, b) => rank(a) - rank(b));
      for (const a of rows) for (const fr of [true, false]) rememberCoordinates(airportLabel(a.city, fr), { lat: a.latitude, lng: a.longitude });
      return rows;
    });
    void loading.then((rows) => { if (live) setList(rows); });
    return () => { live = false; };
  }, [on]);
  return list;
}
