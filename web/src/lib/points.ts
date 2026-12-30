// The passenger's points (the server counts them and decides: my_points, use_points).
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

export interface Points { enabled: boolean; balance: number; per_100: number; min_use: number; max_pct: number; max_use: number; months: number; until: string | null; moves: { points: number; kind: 'trip' | 'used' | 'expired' | 'invite'; at: string; to: string | null }[] }
export function usePoints(on = true): { points: Points | null; reload: () => void } {
  const [points, setPoints] = useState<Points | null>(null);
  const reload = useCallback(() => { void supabase.rpc('my_points').then(({ data }) => { const p = data as Points | null; setPoints(p?.enabled ? p : null); }); }, []);
  useEffect(() => { if (on) reload(); }, [on, reload]);
  return { points, reload };
}
/** What the points would take off a fare: the same sum as points_off() on the server. */
export const pointsOff = (p: Points | null, fare: number): number => (!p || p.balance < p.min_use ? 0 : Math.max(0, Math.floor(Math.min(p.balance, p.max_use, (fare * p.max_pct) / 100, fare - 100) / 50) * 50));
