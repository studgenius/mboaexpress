// Parcels from abroad concern two people. Sending is for the diaspora; following is for the
// person in Africa or the Caribbean, once the forwarder has registered a parcel for them.
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { inDiaspora } from '@/lib/abroad';

export interface ParcelSides { /** Lives far from home: may send. */ abroad: boolean; coming: number; sent: number; show: boolean }
let kept: { id: string; at: number; coming: number; sent: number } | null = null;
export function useParcelSides(userId?: string): ParcelSides {
  const [n, setN] = useState(() => (kept && kept.id === userId ? kept : null));
  useEffect(() => {
    if (!userId || (kept?.id === userId && Date.now() - kept.at < 60_000)) return;
    let live = true;
    void supabase.rpc('my_parcel_sides').then(({ data }) => {
      const d = data as { coming: number; sent: number } | null;
      if (!d) return;
      kept = { id: userId, at: Date.now(), coming: d.coming, sent: d.sent };
      if (live) setN(kept);
    });
    return () => { live = false; };
  }, [userId]);
  const abroad = inDiaspora(), coming = n?.coming ?? 0, sent = n?.sent ?? 0;
  return { abroad, coming, sent, show: abroad || coming > 0 || sent > 0 };
}
