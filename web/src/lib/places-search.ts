// Suggestions while an address is typed: our own places at once (kept on the phone's
// memory, accents ignored), then OpenStreetMap through the place-search function.
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { rememberCoordinates, type LatLng } from '@/lib/geo';
import { fold } from '@/lib/trip-shape';

export interface KnownPlace { id: string; name: string; city: string; region: string; latitude: number | null; longitude: number | null; is_popular: boolean }
export interface MapPlace { name: string; area: string; lat: number; lng: number }

let loading: Promise<KnownPlace[]> | null = null;
const loadPlaces = () => (loading ??= Promise.resolve(supabase.from('cameroonian_locations').select('id, name, city, region, latitude, longitude, is_popular').order('is_popular', { ascending: false }).limit(1000)).then(({ data, error }) => {
  if (error) loading = null;
  return (data as KnownPlace[]) ?? [];
}));
export function useKnownPlaces(): KnownPlace[] {
  const [list, setList] = useState<KnownPlace[]>([]);
  useEffect(() => { let live = true; void loadPlaces().then((x) => { if (live) setList(x); }); return () => { live = false; }; }, []);
  return list;
}
/** Every word typed must start a word of the place: "march sand" finds Marché Sandaga. */
export function matchPlaces<T extends { name: string; city: string; region: string }>(typed: string, list: T[], max = 6): T[] {
  const words = fold(typed).split(/[\s,'’-]+/).filter(Boolean);
  if (words.join('').length < 2) return [];
  const first = fold(typed);
  return list.map((p) => {
    const hay = fold(`${p.name} ${p.city} ${p.region}`).split(/[\s,'’-]+/);
    return { p, hit: words.every((w) => hay.some((h) => h.startsWith(w))), rank: fold(p.name).startsWith(first) ? 0 : 1 };
  }).filter((x) => x.hit).sort((a, b) => a.rank - b.rank).slice(0, max).map((x) => x.p);
}
export const mapLabel = (p: MapPlace) => `${p.name}, ${p.area}`;

const kept = new Map<string, MapPlace[]>();
/** The street, shop or school that our own list does not have. */
export function useMapPlaces(typed: string, country: string, on: boolean): { places: MapPlace[]; busy: boolean } {
  const q = typed.trim().toLowerCase().replace(/\s+/g, ' ');
  const key = `${country}:${q}`;
  const [found, setFound] = useState<{ key: string; places: MapPlace[] }>({ key: '', places: [] });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setBusy(false);
    if (!on || q.length < 3 || !navigator.onLine) return;
    const have = kept.get(key);
    if (have) { setFound({ key, places: have }); return; }
    let live = true;
    const ask = async (again: boolean) => {
      const { data } = await supabase.functions.invoke('place-search', { body: { q, country } }).catch(() => ({ data: null }));
      if (!live) return;
      const r = data as { places?: MapPlace[]; later?: boolean } | null;
      if (r?.later && again) { t = window.setTimeout(() => void ask(false), 1200); return; }
      const places = Array.isArray(r?.places) ? r.places : [];
      if (r && !r.later) kept.set(key, places);
      setBusy(false); setFound({ key, places });
    };
    let t = window.setTimeout(() => { setBusy(true); void ask(true); }, 450);
    return () => { live = false; window.clearTimeout(t); };
  }, [key, q, country, on]);
  // The former answer stays while the next one comes, if it still fits.
  return { places: found.key === key ? found.places : on && q.length >= 3 ? found.places.filter((p) => fold(mapLabel(p)).includes(fold(q))) : [], busy };
}

/** A name for the position of the phone: the nearest place of our list, marked GPS. */
export function hereLabel(at: LatLng, list: KnownPlace[], city: string, km: (a: LatLng, b: LatLng) => number): string {
  let best: KnownPlace | null = null, d = 2;
  for (const p of list) { if (p.latitude == null || p.longitude == null) continue; const x = km(at, { lat: p.latitude, lng: p.longitude }); if (x < d) { d = x; best = p; } }
  const label = best ? `${best.name} (GPS), ${best.city}` : `Position GPS, ${city}`;
  rememberCoordinates(label, at);
  return label;
}
