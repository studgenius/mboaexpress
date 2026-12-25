// Wallet credit is not open yet for people in Europe (docs/REGULATION.md). The
// server decides and refuses by itself; this only keeps the screens in step.
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';

export function useEuropeClosed(): boolean {
  const { profile } = useAuth();
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    if (!profile?.id) return;
    let on = true;
    void supabase.rpc('my_money_limits').then(({ data }) => { if (on && data) setClosed((data as { europe_closed: boolean }).europe_closed); });
    return () => { on = false; };
  }, [profile?.id, profile?.phone]);
  return closed;
}
