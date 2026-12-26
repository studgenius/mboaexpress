// Turns typed addresses into coordinates so trips can be priced on the server
// from real positions (see quote_trip in supabase/migrations). Order of sources:
//   1. coordinates the app already knows (GPS fix, saved landmark)
//   2. Google Maps geocoding, when VITE_GOOGLE_MAPS_API_KEY is set
// This replaces the random distances journey-ai.ts used to invent.

import { supabase } from '@/lib/supabase';

export interface LatLng {
  lat: number;
  lng: number;
}

const GOOGLE_KEY = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined;
export const googleGeocodingEnabled = Boolean(GOOGLE_KEY);

const cache = new Map<string, LatLng | null>();
const known = new Map<string, LatLng>();

const norm = (address: string) => address.trim().toLowerCase();

// Kept on the phone: a place found on the map must still have its position when the same
// trip is booked again next week.
const KEPT = 'mbx:coords';
let kept: [string, number, number][] = [];
try { kept = JSON.parse(localStorage.getItem(KEPT) ?? '[]') as typeof kept; for (const [k, lat, lng] of kept) known.set(k, { lat, lng }); } catch { kept = []; }

/** Remember exact coordinates for a label (e.g. the user's GPS position). */
export function rememberCoordinates(address: string, coords: LatLng, keep = false) {
  const k = norm(address);
  known.set(k, coords); cache.delete(k);
  if (!keep) return;
  kept = [[k, coords.lat, coords.lng] as [string, number, number], ...kept.filter((x) => x[0] !== k)].slice(0, 60);
  try { localStorage.setItem(KEPT, JSON.stringify(kept)); } catch { /* storage full */ }
}
export const knowsPlace = (address: string) => known.has(norm(address));

export function haversineKm(a: LatLng, b: LatLng): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Display estimate; mirrors trip_estimate() in SQL, which is what prices. */
export function estimateTrip(a: LatLng, b: LatLng) {
  const road = haversineKm(a, b) * 1.35;
  const isIntercity = road > 60;
  return {
    distanceKm: Math.round(road * 10) / 10,
    durationMin: Math.max(1, Math.ceil((road / (isIntercity ? 60 : 22)) * 60)),
    isIntercity,
  };
}

async function fromLandmarks(address: string): Promise<LatLng | null> {
  // LocationAutocomplete formats landmarks as "<name>, <city>".
  const cut = address.lastIndexOf(',');
  if (cut <= 0) return null;
  const name = address.slice(0, cut).trim();
  const city = address.slice(cut + 1).trim();
  const { data } = await supabase
    .from('cameroonian_locations')
    .select('latitude, longitude')
    .eq('name', name)
    .eq('city', city)
    .not('latitude', 'is', null)
    .not('longitude', 'is', null)
    .limit(1)
    .maybeSingle();
  return data ? { lat: data.latitude as number, lng: data.longitude as number } : null;
}

// Minimal typing for the parts of the Maps JavaScript API used here.
interface GoogleMapsLike {
  Geocoder: new () => {
    geocode(request: {
      address: string;
      componentRestrictions?: { country: string };
    }): Promise<{ results: Array<{ geometry: { location: { lat(): number; lng(): number } } }> }>;
  };
}

let mapsPromise: Promise<GoogleMapsLike> | null = null;

function loadGoogleMaps(): Promise<GoogleMapsLike> {
  const w = window as unknown as {
    google?: { maps?: GoogleMapsLike };
    __mboaMapsReady?: () => void;
  };
  if (w.google?.maps?.Geocoder) return Promise.resolve(w.google.maps);

  mapsPromise ??= new Promise<GoogleMapsLike>((resolve, reject) => {
    w.__mboaMapsReady = () =>
      w.google?.maps ? resolve(w.google.maps) : reject(new Error('Google Maps did not load'));
    const script = document.createElement('script');
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(GOOGLE_KEY ?? '')}&callback=__mboaMapsReady&v=weekly`;
    script.async = true;
    script.onerror = () => {
      mapsPromise = null;
      reject(new Error('Google Maps failed to load'));
    };
    document.head.appendChild(script);
  });
  return mapsPromise;
}

async function fromGoogle(address: string, countryCode: string): Promise<LatLng | null> {
  if (!GOOGLE_KEY) return null;
  try {
    const maps = await loadGoogleMaps();
    const { results } = await new maps.Geocoder().geocode({
      address,
      componentRestrictions: { country: countryCode },
    });
    const location = results[0]?.geometry.location;
    return location ? { lat: location.lat(), lng: location.lng() } : null;
  } catch {
    return null; // ZERO_RESULTS, quota, network: caller shows a message
  }
}

// City centres, for the city buttons: they must work without a map service.
const CITY_CENTRES: Record<string, LatLng> = Object.fromEntries(([
  ['Douala', 4.0511, 9.7679], ['Yaoundé', 3.848, 11.5021], ['Kribi', 2.9406, 9.9102], ['Limbé', 4.0242, 9.2149], ['Buea', 4.1527, 9.241],
  ['Edéa', 3.8, 10.1333], ['Kumba', 4.6363, 9.4469], ['Bafoussam', 5.4778, 10.4176], ['Dschang', 5.4439, 10.0533], ['Bamenda', 5.9631, 10.1591],
] as [string, number, number][]).map(([n, lat, lng]) => [norm(n), { lat, lng }]));
const cityCentre = (address: string): LatLng | null => CITY_CENTRES[norm(address.replace(/,\s*(cameroon|cameroun)\s*$/i, ''))] ?? null;

/** Outside Cameroon: the cities the team entered in Countries & rollout. */
const centres = new Map<string, Promise<Map<string, LatLng>>>();
async function countryCentre(address: string, country: string): Promise<LatLng | null> {
  if (!centres.has(country)) {
    centres.set(country, Promise.resolve(supabase.rpc('city_centres', { p_country: country })).then(({ data, error }) => {
      if (error) centres.delete(country);
      return new Map(((data ?? []) as { name: string; lat: number; lng: number }[]).map((c) => [norm(c.name), { lat: c.lat, lng: c.lng }]));
    }));
  }
  return (await centres.get(country)!).get(norm(address.split(',')[0])) ?? null;
}

export async function geocodeAddress(address: string, countryCode = 'CM'): Promise<LatLng | null> {
  const key = norm(address);
  if (!key) return null;
  const exact = known.get(key);
  if (exact) return exact;
  if (cache.has(key)) return cache.get(key) ?? null;

  const coords = (await fromLandmarks(address)) ?? (await fromGoogle(address, countryCode)) ?? (countryCode === 'CM' ? cityCentre(address) : await countryCentre(address, countryCode));
  cache.set(key, coords);
  return coords;
}
