// Businesses around the person. The distance is worked out on the phone: the position is
// not sent. Without a position, the shops of the main city are shown, with no distance.
import type { Vendor } from '@/lib/partners';

interface LatLng { lat: number; lng: number }
/** As the crow flies; written here so that this file needs nothing else. */
const crow = (a: LatLng, b: LatLng) => { const r = Math.PI / 180, h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2; return 12742 * Math.asin(Math.sqrt(h)); };

/** What everybody may read about a business (the view "shops"). */
export type Shop = Pick<Vendor, 'id' | 'name' | 'category' | 'description' | 'address' | 'city' | 'lat' | 'lng' | 'opening_hours' | 'logo_path' | 'status' | 'prep_minutes' | 'min_order' | 'is_open' | 'featured' | 'profile'> & { offer_pct: number; offer_until: string | null };
export interface NearShop { shop: Shop; km: number | null; minutes: number }
const REACH_KM = 12;

/** Open first, then offers, then the closest. Too far away (or abroad): every shop, no distance. */
export function nearShops(list: Shop[], at: LatLng | null): { shops: NearShop[]; around: boolean } {
  const rows = list.filter((s) => s.category !== 'forwarder').map((shop) => {
    const km = at && shop.lat != null && shop.lng != null ? crow(at, { lat: shop.lat, lng: shop.lng }) * 1.3 : null;
    // Preparation, then about 20 km/h in town.
    return { shop, km, minutes: Math.round((shop.prep_minutes + (km ?? 3) * 3 + 5) / 5) * 5 };
  });
  const close = rows.filter((r) => r.km != null && r.km <= REACH_KM);
  const around = close.length > 0;
  const shown = around ? close : rows.map((r) => ({ ...r, km: null, minutes: Math.round((r.shop.prep_minutes + 14) / 5) * 5 }));
  return { around, shops: shown.sort((a, b) => Number(b.shop.is_open) - Number(a.shop.is_open) || Number(b.shop.offer_pct > 0) - Number(a.shop.offer_pct > 0) || (a.km ?? 0) - (b.km ?? 0) || Number(b.shop.featured) - Number(a.shop.featured) || a.shop.name.localeCompare(b.shop.name)) };
}
/** The same sum as offer_price() on the server: alcohol and tobacco stay at their price. */
export const offerPrice = (price: number, pct: number, adult?: boolean): number => (!pct || adult ? price : Math.max(5, Math.round((price * (100 - pct)) / 500) * 5));

const OPEN = 'mbx:open-shop';
export const askShop = (id: string) => { try { sessionStorage.setItem(OPEN, id); } catch { /* storage unavailable */ } };
export const takeShop = (): string | null => { try { const id = sessionStorage.getItem(OPEN); sessionStorage.removeItem(OPEN); return id; } catch { return null; } };
