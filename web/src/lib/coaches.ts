// Intercity buses (supabase/migrations/*_intercity_buses.sql).
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

export interface CoachStation { id: string; city: string; name: string; hint: string | null; lat: number; lng: number; exact: boolean }
export interface CoachService { from: string; to: string; class: string; price: number | null; return_price: number | null; duration_min: number | null; departures: string[] }
export interface CoachCompany {
  id: string; country: string; country_name: string; currency: string; name: string; phone: string | null; website: string | null; source?: string | null;
  checked_on: string | null; status: 'draft' | 'published'; stations: CoachStation[]; services: CoachService[];
}
// Kept on the phone, so prices and times open without internet.
const KEPT = 'mbx:coaches';
const kept = (): CoachCompany[] | null => { try { return JSON.parse(localStorage.getItem(KEPT) ?? 'null') as CoachCompany[] | null; } catch { return null; } };

export function useCoaches(wanted = true) {
  const [companies, setCompanies] = useState<CoachCompany[] | null>(kept);
  const [offline, setOffline] = useState(false);
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('coach_network', { p_all: false });
    const ok = !error && Array.isArray(data);
    setOffline(!ok);
    if (ok) { try { localStorage.setItem(KEPT, JSON.stringify(data)); } catch { /* storage full */ } }
    setCompanies((old) => (ok ? data as CoachCompany[] : old ?? []));
  }, []);
  useEffect(() => { if (wanted) void load(); }, [load, wanted]);
  return { companies, offline };
}
