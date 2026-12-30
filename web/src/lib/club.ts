// Mboa Club: part of each ordinary ride comes back to the wallet.
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

export interface ClubState {
  open: boolean; plan: 'club' | 'deluxe' | null; until: string | null; /** Club days already paid, kept until Deluxe ends. */ waiting: boolean | null;
  price: number; pct: number; airport_pct: number; cap: number; deluxe_pct: number; deluxe_airport_pct: number; deluxe_cap: number; deluxe_price: number;
  /** Received in the last 30 days, and still possible. */ back: number; left: number; would: { spent: number; back: number };
}
/** Rides needed for the price to come back, to the next thousand. */
export const worthFrom = (c: ClubState) => Math.ceil((c.price * 100) / Math.max(1, c.pct) / 1000) * 1000;

export function useClub() {
  const [club, setClub] = useState<ClubState | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => { const { data, error } = await supabase.rpc('club_state'); if (error || !data) setFailed(true); else { setClub(data as ClubState); setFailed(false); } }, []);
  useEffect(() => { void load(); }, [load]);
  return { club, setClub, failed, load };
}
