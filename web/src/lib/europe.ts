// Wallet credit is not open yet for people in Europe and the United States
// (docs/REGULATION.md). The server decides and refuses by itself; this only
// keeps the screens in step.
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';

export type ClosedRegion = 'EU' | 'US' | null;

/** Where wallet credit is closed for this person, or null. */
export function useCreditClosed(): ClosedRegion {
  const { profile } = useAuth();
  const [closed, setClosed] = useState<ClosedRegion>(null);
  useEffect(() => {
    if (!profile?.id) return;
    let on = true;
    void supabase.rpc('my_money_limits').then(({ data }) => { if (on && data) setClosed((data as { region?: ClosedRegion }).region ?? null); });
    return () => { on = false; };
  }, [profile?.id, profile?.phone]);
  return closed;
}
