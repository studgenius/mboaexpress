// The address says what kind of trip it is. The passenger types where they go; an airport
// or another city is recognised here, and the booking page adapts (flight, date, price).

export const CITIES = ['Yaoundé', 'Douala', 'Kribi', 'Limbé', 'Buea', 'Edéa', 'Kumba', 'Bafoussam', 'Dschang', 'Bamenda'];

export const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/** What goes in the address line: "Aéroport de Douala" or "Douala Airport". */
export const airportLabel = (city: string, french: boolean) => (french ? `Aéroport de ${city}` : `${city} Airport`);

interface Port { name: string; city: string; iata_code: string }

/** The airport an address names, or null. "Rue de l'Aéroport" and "Airport Road" are streets. */
export function airportOf<T extends Port>(address: string, airports: T[]): T | null {
  const a = fold(address);
  if (!/^(l')?aeroport\b/.test(a) && !/\bairport(\s*\([a-z]{3}\))?(\s*,.*)?$/.test(a)) return null;
  return airports.find((x) => a.includes(fold(x.name)) || a.includes(fold(x.city))) ?? null;
}

/** Airports and cities to offer while the passenger types. */
export function suggestTrips<T extends Port>(typed: string, airports: T[]): { airports: T[]; cities: string[] } {
  const q = fold(typed);
  if (q.length < 2) return { airports: [], cities: [] };
  const all = q.length >= 3 && ('aeroport'.startsWith(q) || 'airport'.startsWith(q));
  const words = q.replace(/\b(aeroport|airport|international|de|d')\b/g, ' ').split(/\s+/).filter(Boolean);
  const about = /\b(aeroport|airport)\b/.test(q);
  return {
    airports: airports.filter((x) => all || x.iata_code.toLowerCase() === q || (about && words.every((w) => fold(`${x.name} ${x.city}`).includes(w))) || fold(x.city).startsWith(q)).slice(0, all || about ? 6 : 1),
    cities: CITIES.filter((c) => fold(c).startsWith(q)),
  };
}
