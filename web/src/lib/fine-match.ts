// Is the place found on the map the hotel that was tapped? All its own words, hardly any
// other, in the same city. A wrong hotel is worse than none: then the person chooses.
import { fold } from './trip-shape';

const COMMON = new Set(['hotel', 'hotels', 'restaurant', 'palace', 'resort', 'the', 'luxury', 'boutique', 'beach', 'and', 'by', 'le', 'la', 'les', 'de', 'du', 'city', 'centre', 'center']);
const words = (s: string) => fold(s).split(/[^a-z0-9]+/).filter(Boolean);
export interface Spot { name: string; area: string; lat: number; lng: number }
export function samePlace(name: string, city: string, found: Spot[], centre: { lat: number; lng: number } | null, km: (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => number): Spot | null {
  const town = new Set(words(city));
  const own = (s: string) => words(s).filter((w) => w.length > 1 && !COMMON.has(w) && !town.has(w));
  const rare = own(name), need = rare.length ? rare : words(name).filter((w) => !town.has(w));
  return found.find((f) => {
    const got = new Set(words(f.name)), more = own(f.name).filter((w) => !need.includes(w)).length;
    return need.length > 0 && need.every((w) => got.has(w)) && more <= (need.length > 1 ? 1 : 0) && (!centre || km(centre, f) <= 30);
  }) ?? null;
}
