// The last different trips of the passenger, for one-tap booking.
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { knowsPlace, rememberCoordinates } from '@/lib/geo';

export interface RecentRoute { pickup: string; destination: string }
export function useRecentRoutes(userId: string | undefined): RecentRoute[] {
  const [routes, setRoutes] = useState<RecentRoute[]>([]);
  useEffect(() => {
    if (!userId) return;
    let live = true;
    supabase.from('ride_requests').select('pickup, destination, pickup_lat, pickup_lng, destination_lat, destination_lng').eq('user_id', userId).eq('status', 'completed').order('created_at', { ascending: false }).limit(20).then(({ data }) => {
      const seen = new Set<string>(), out: RecentRoute[] = [];
      for (const r of (data ?? []) as (RecentRoute & { pickup_lat: number | null; pickup_lng: number | null; destination_lat: number | null; destination_lng: number | null })[]) {
        if (r.pickup && r.pickup_lat != null && r.pickup_lng != null && !knowsPlace(r.pickup)) rememberCoordinates(r.pickup, { lat: r.pickup_lat, lng: r.pickup_lng });
        if (r.destination && r.destination_lat != null && r.destination_lng != null && !knowsPlace(r.destination)) rememberCoordinates(r.destination, { lat: r.destination_lat, lng: r.destination_lng });
        const k = `${r.pickup}→${r.destination}`;
        if (!r.pickup || !r.destination || seen.has(k)) continue;
        seen.add(k); out.push({ pickup: r.pickup, destination: r.destination });
        if (out.length === 3) break;
      }
      if (live) setRoutes(out);
    });
    return () => { live = false; };
  }, [userId]);
  return routes;
}
