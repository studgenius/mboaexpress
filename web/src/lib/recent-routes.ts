// The last different trips of the passenger, for one-tap booking.
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

export interface RecentRoute { pickup: string; destination: string }
export function useRecentRoutes(userId: string | undefined): RecentRoute[] {
  const [routes, setRoutes] = useState<RecentRoute[]>([]);
  useEffect(() => {
    if (!userId) return;
    let live = true;
    supabase.from('ride_requests').select('pickup, destination').eq('user_id', userId).eq('status', 'completed').order('created_at', { ascending: false }).limit(20).then(({ data }) => {
      const seen = new Set<string>(), out: RecentRoute[] = [];
      for (const r of (data ?? []) as RecentRoute[]) {
        const k = `${r.pickup}→${r.destination}`;
        if (!r.pickup || !r.destination || seen.has(k)) continue;
        seen.add(k); out.push(r);
        if (out.length === 3) break;
      }
      if (live) setRoutes(out);
    });
    return () => { live = false; };
  }, [userId]);
  return routes;
}
