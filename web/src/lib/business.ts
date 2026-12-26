// The company account of the person signed in: owner, member of staff, or none.
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

export interface BusinessContract { id: string; version: number; reference: string; language: 'fr' | 'en'; body: string; body_hash: string; status: 'offered' | 'signed' | 'active' | 'declined' | 'superseded' | 'closed'; sign_name: string | null; sign_title: string | null; signature: string | null; signed_at: string | null; counter_name: string | null; counter_title: string | null; counter_at: string | null; answer: string | null }
export interface BusinessAccount { id: string; name: string; rccm: string; niu: string; address: string; city: string; contact_name: string; contact_title: string; email: string; phone: string; staff: number; language: 'fr' | 'en'; status: 'offered' | 'signed' | 'active' | 'declined' | 'closed'; code: string | null }
export interface Business { role: 'owner' | 'member'; account: BusinessAccount; contract?: BusinessContract; members?: { id: string; name: string; since: string; me: boolean }[] }

export function useBusiness(on = true) {
  const [b, setB] = useState<Business | null | undefined>(undefined);
  const load = useCallback(async () => { const { data, error } = await supabase.rpc('my_business'); if (!error) setB((data as Business | null) ?? null); }, []);
  useEffect(() => { if (on) void load(); }, [on, load]);
  return { business: b, load, set: setB };
}
