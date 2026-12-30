// The birthday gift (the server decides: my_birthday, birthday_off).
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { language } from '@/i18n';

export interface Birthday {
  on: boolean; day: number | null; month: number | null; today: boolean;
  /** The gift is waiting now. */ gift: boolean; until: string | null; used: boolean; /** Put aside for a longer trip, for a few hours. */ kept: boolean; next: string | null;
  /** 0: not yet, 50: half price, 100: free ride. */ share: number;
  rides: number; min_rides: number; free_rides: number; pct: number; max: number; free_max: number; days: number; wait_days: number;
}
export function useBirthday(on = true) {
  const [b, setB] = useState<Birthday | null>(null);
  const load = useCallback(async () => { const { data } = await supabase.rpc('my_birthday'); if (data) setB(data as Birthday); }, []);
  useEffect(() => { if (on) void load(); }, [on, load]);
  return { b, setB, load };
}
const locale = () => (language() === 'fr' ? 'fr-FR' : 'en-GB');
export const monthName = (m: number) => new Date(2028, m - 1, 1).toLocaleDateString(locale(), { month: 'long' });
export const dayMonth = (day: number, month: number) => new Date(2028, month - 1, day).toLocaleDateString(locale(), { day: 'numeric', month: 'long' });
export const fullDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' });
export const daysIn = (m: number) => new Date(2028, m, 0).getDate();
