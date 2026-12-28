// What the home page hands to the booking page: the service chosen, and the route.
export type ServiceKey = 'shared' | 'senior' | 'teen' | 'family' | 'ride' | 'moto' | 'moto_later' | 'private' | 'schedule' | 'coride' | 'airport' | 'intercity' | 'hourly' | 'delivery';

// The home screen hands the chosen service to the booking page.
const INTENT_KEY = 'mboa.bookIntent';
export function setBookIntent(key: ServiceKey) {
  try { sessionStorage.setItem(INTENT_KEY, key); } catch { /* storage unavailable */ }
}
// A route to pre-fill on the booking page ("Book again", saved places).
const ROUTE_KEY = 'mboa.routeIntent';
export function setRouteIntent(route: { pickup?: string; destination?: string; /** clock time in the trip's city, "2026-12-24T16:30" */ at?: string; passengers?: number; luggage?: number }) {
  try { sessionStorage.setItem(ROUTE_KEY, JSON.stringify(route)); } catch { /* storage unavailable */ }
}
export function takeRouteIntent(): { pickup?: string; destination?: string; at?: string; passengers?: number; luggage?: number } | null {
  try {
    const raw = sessionStorage.getItem(ROUTE_KEY);
    sessionStorage.removeItem(ROUTE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function takeBookIntent(): ServiceKey | null {
  try {
    const value = sessionStorage.getItem(INTENT_KEY) as ServiceKey | null;
    sessionStorage.removeItem(INTENT_KEY);
    return value;
  } catch {
    return null;
  }
}
