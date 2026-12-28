// Other ways to pay when an operator does not answer: the driver's own mobile money, or cash.
// The numbers are read during the trip and kept on the phone, so that they are there without network.
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { pollMs } from '@/lib/connectivity';
import { operatorFor, type MobileOperator } from '@/lib/payments';

export type DirectOperator = 'mtn' | 'orange';
export const OPERATOR: Record<DirectOperator, { name: string; dial: string; short: string; cls: string }> = {
  mtn: { name: 'MTN MoMo', dial: '*126#', short: 'MTN', cls: 'bg-[#FFCC00] text-[#0F172A]' },
  orange: { name: 'Orange Money', dial: '#150#', short: 'OM', cls: 'bg-[#FF7900] text-[#0F172A]' },
};
export interface PayNumber { operator: DirectOperator; phone: string; holder: string }
export interface Direct { state: 'sent' | 'received' | 'refused' | 'checking' | 'not_paid'; operator: DirectOperator; refusals: number; sent_at: string }
export interface PayWays { down: MobileOperator[]; numbers: PayNumber[]; direct: Direct | null }

/** "Cash · MTN MoMo" in the database: the driver holds the money, as with cash. */
export const isDirect = (method?: string | null) => (method ?? '').toLowerCase().startsWith('cash \u00b7 ');
export const payLabel = (method?: string | null) => (isDirect(method) ? `To the driver: ${(method ?? '').slice(7)}` : method ?? '');
/** 237670000001 → 6 70 00 00 01 */
export const showPhone = (p: string) => p.replace(/^237/, '').replace(/^(\d)(\d\d)(\d\d)(\d\d)(\d\d)$/, '$1 $2 $3 $4 $5');
export const isDown = (down: MobileOperator[], method: string) => { const op = operatorFor(method); return Boolean(op && !isDirect(method) && down.includes(op)); };

const KEY = (id: string) => `mbx:pay:${id}`;
const kept = (id: string): PayWays | null => { try { return JSON.parse(sessionStorage.getItem(KEY(id)) ?? 'null') as PayWays | null; } catch { return null; } };

export function usePayWays(rideId: string | undefined, on: boolean) {
  const [ways, setWays] = useState<PayWays | null>(() => (rideId && on ? kept(rideId) : null));
  const load = useCallback(async () => {
    if (!rideId || !on) return;
    const { data, error } = await supabase.rpc('ride_pay_ways', { p_ride: rideId });
    if (error || !data) { setWays((w) => w ?? kept(rideId)); return; }
    setWays(data as PayWays);
    try { sessionStorage.setItem(KEY(rideId), JSON.stringify(data)); } catch { /* storage unavailable */ }
  }, [rideId, on]);
  useEffect(() => {
    if (!on) return;
    void load();
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, pollMs(10_000));
    return () => window.clearInterval(t);
  }, [load, on]);
  return { ways, reload: load };
}

/** Operators that do not answer at the moment. */
export function usePayDown() {
  const [down, setDown] = useState<MobileOperator[]>([]);
  useEffect(() => {
    let alive = true;
    const ask = () => { if (document.visibilityState === 'visible') void supabase.rpc('pay_ways_down').then(({ data }) => { if (alive && Array.isArray(data)) setDown(data as MobileOperator[]); }); };
    ask(); const t = window.setInterval(ask, pollMs(60_000));
    return () => { alive = false; window.clearInterval(t); };
  }, []);
  return down;
}
