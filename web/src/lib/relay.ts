// A trip across a border: one booking, a driver on each side. What each of the three sees.
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { pollMs } from '@/lib/connectivity';
import type { Bead } from '@/components/Thread';
import type { LatLng } from '@/lib/geo';
import { RIDE_CHANGED } from '@/lib/planned';

export type RelayStep = 'seeking' | 'ready' | 'to_border' | 'at_post' | 'crossing' | 'riding' | 'refused';
export type RelayWord = 'late' | 'control' | 'here' | 'queue';
export interface RelayDriver { id: string; name: string; plate: string | null; vehicle: string | null }
export interface Relay {
  id: string; me: 'passenger' | 'one' | 'two'; step: RelayStep; test: boolean; direction: 'out' | 'in'; leg1: string; leg2: string;
  from: string; post1: string; post2: string; to: string; leave: string; meet: string; cross_min: number; crossing_at: string | null; lost: boolean;
  papers: string[]; advisory: string | null; notes: { who: 'passenger' | 'one' | 'two'; what: RelayWord; at: string }[]; meet1: string | null; meet2: string | null; stay_min: number; two_there: boolean;
  one: RelayDriver | null; two: RelayDriver | null; total?: number; cash?: number; pin?: string | null; fee?: number; back?: number; travel?: number;
}
export interface RelayLeg { km: number; min: number; fare: number; service: string }
export interface RelayQuote { crossing: string; direction: 'out' | 'in'; state: 'test' | 'open'; post: string; far_name: string; far_town: string; near_place: string; far_place: string; one: RelayLeg; two: RelayLeg; total: number; cross_min: number; papers: string[]; advisory: string | null; back: number; travel: number; stay_min: number }

/** The four points of the thread. 'now' is where the trip stands. */
const AT: Record<RelayStep, [Bead, Bead, Bead, Bead]> = {
  seeking: ['next', 'next', 'next', 'next'], ready: ['now', 'next', 'next', 'next'], to_border: ['done', 'now', 'next', 'next'], at_post: ['done', 'now', 'next', 'next'],
  crossing: ['done', 'done', 'now', 'next'], riding: ['done', 'done', 'done', 'now'], refused: ['done', 'now', 'next', 'next'],
};
export const beads = (s: RelayStep) => AT[s];

const KEY = 'mbx:relay';
const kept = (user: string): Relay | null => { try { return JSON.parse(localStorage.getItem(`${KEY}:${user}`) ?? 'null') as Relay | null; } catch { return null; } };
const keep = (user: string, r: Relay | null) => { try { if (r) localStorage.setItem(`${KEY}:${user}`, JSON.stringify(r)); else localStorage.removeItem(`${KEY}:${user}`); } catch { /* storage unavailable */ } };

/** The last state stays on the phone: names, plates, meeting point and PIN are there without network. */
export function useRelay(userId: string | undefined, role: string | undefined) {
  const [relay, setRelay] = useState<Relay | null>(null);
  const [offline, setOffline] = useState(false);
  const on = Boolean(userId) && (role === 'customer' || role === 'driver' || role === 'owner');
  const load = useCallback(async () => {
    if (!on || !userId) { setRelay(null); return; }
    const { data, error } = await supabase.rpc('my_relay');
    if (error) { setOffline(true); setRelay((r) => r ?? kept(userId)); return; }
    setOffline(false); setRelay((data as Relay | null) ?? null); keep(userId, (data as Relay | null) ?? null);
  }, [on, userId]);
  const active = Boolean(relay);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!on) return;
    const look = () => { if (document.visibilityState === 'visible') void load(); };
    const t = window.setInterval(look, pollMs(active ? 12_000 : 90_000));
    window.addEventListener('focus', look); window.addEventListener(RIDE_CHANGED, look);
    return () => { window.clearInterval(t); window.removeEventListener('focus', look); window.removeEventListener(RIDE_CHANGED, look); };
  }, [on, load, active]);
  return { relay, reload: load, offline };
}

export interface RelayRoad { id: string; state: 'test' | 'open'; near_country: string; far_country: string; far_name: string; far_town: string; near_place: string; far_place: string; town_lat: number | null; town_lng: number | null }
let seen: { user: string; at: number; roads: RelayRoad[] } | null = null;
/** The roads offered today. Asked once, then kept ten minutes: several pages show them. */
export function useRelayRoads(userId: string | undefined) {
  const fresh = seen && seen.user === userId && Date.now() - seen.at < 600_000 ? seen.roads : null;
  const [roads, setRoads] = useState<RelayRoad[]>(fresh ?? []), [loading, setLoading] = useState(!fresh);
  useEffect(() => {
    if (!userId) return;
    if (seen && seen.user === userId && Date.now() - seen.at < 600_000) { setRoads(seen.roads); setLoading(false); return; }
    let live = true;
    void supabase.rpc('relay_roads').then(({ data, error }) => {
      if (!error) seen = { user: userId, at: Date.now(), roads: (data as RelayRoad[] | null) ?? [] };
      if (live) { if (!error) setRoads(seen!.roads); setLoading(false); }
    });
    return () => { live = false; };
  }, [userId]);
  return { roads, loading };
}
/** The country to look in for an address: the far town and its post are on the other side. */
export function countryOf(address: string, roads: RelayRoad[], home: string): string {
  const last = address.split(',').pop()!.trim().toLowerCase();
  const r = roads.find((x) => [x.far_town, x.far_place, x.far_place.split(',').pop()!].some((n) => n.trim().toLowerCase() === last));
  return r ? r.far_country : home;
}
/** An address in the far town, when no map knows it: the centre of that town. */
export function farTown(address: string, roads: RelayRoad[]): LatLng | null {
  const last = address.split(',').pop()!.trim().toLowerCase();
  const r = roads.find((x) => x.far_town.toLowerCase() === last && x.town_lat !== null && x.town_lng !== null);
  return r ? { lat: r.town_lat!, lng: r.town_lng! } : null;
}
