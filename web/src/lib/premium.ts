// MboaExpress Deluxe membership state for the signed-in user.
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';

export interface Membership { plan: 'monthly' | 'yearly'; started_at: string; expires_at: string; last_paid: number }
export interface PremiumPrices { monthly: number; yearly: number; stopFee: number; leadMinutes: number }

export const DELUXE_CLASSES: Record<string, { label: string; examples: string; seats: number; bags: number; best: string }> = {
  deluxe_sedan: { label: 'Executive sedan', examples: 'Mercedes-Benz E-Class, BMW 5 Series or similar', seats: 3, bags: 2, best: 'Meetings, airport, evenings out' },
  deluxe_suv: { label: 'Luxury SUV', examples: 'Range Rover, Toyota Land Cruiser or similar', seats: 4, bags: 4, best: 'Family, luggage, longer roads' },
  deluxe_van: { label: 'Luxury van', examples: 'Mercedes-Benz V-Class or similar', seats: 6, bags: 6, best: 'Groups, weddings, delegations' },
};

export function useMembership() {
  const { user } = useAuth();
  const [membership, setMembership] = useState<Membership | null>(null);
  const [prices, setPrices] = useState<PremiumPrices>({ monthly: 15000, yearly: 150000, stopFee: 3000, leadMinutes: 45 });
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!user) return;
    const setting = (key: string, fallback: number) =>
      supabase.rpc('premium_setting', { p_key: key, p_default: fallback }).then(({ data }) => Number(data ?? fallback));
    const [row, monthly, yearly, stopFee, leadMinutes] = await Promise.all([
      supabase.from('premium_memberships').select('plan, started_at, expires_at, last_paid').eq('user_id', user.id).maybeSingle(),
      setting('monthly_price', 15000), setting('yearly_price', 150000), setting('stop_fee', 3000), setting('min_lead_minutes', 45),
    ]);
    setMembership((row.data as Membership | null) ?? null);
    setPrices({ monthly, yearly, stopFee, leadMinutes });
    setLoading(false);
  }, [user]);

  useEffect(() => { load(); }, [load]);

  const active = Boolean(membership && new Date(membership.expires_at).getTime() > Date.now());
  return { membership, active, prices, loading, reload: load };
}
