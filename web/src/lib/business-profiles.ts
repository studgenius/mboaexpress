// Business profile fields by kind of business. Saved in vendors.profile,
// shown to customers as badges, and used by the contract assistant (e.g. a
// bar's drinks licence, a pharmacy's pharmacist and Order registration).
import type { VendorCategory } from '@/lib/partners';

export type ProfileValue = string | number | boolean | string[];
export type BusinessProfile = Record<string, ProfileValue>;

export interface ProfileField {
  key: string;
  label: string;
  kind: 'multi' | 'bool' | 'text' | 'number' | 'select';
  options?: string[];
  hint?: string;
  required?: boolean;
  /** Only shown when another yes/no field is on. */
  when?: string;
}

export const PROFILE_FIELDS: Record<VendorCategory, ProfileField[]> = {
  restaurant: [
    { key: 'cuisines', label: 'Cuisine', kind: 'multi', options: ['Cameroonian', 'African', 'Grill & braised', 'Fast food', 'Pizza', 'Lebanese', 'Asian', 'European', 'Seafood', 'Vegetarian'] },
    { key: 'services', label: 'Services at the restaurant', kind: 'multi', options: ['Dine-in', 'Takeaway', 'Catering', 'Events'] },
    { key: 'price_range', label: 'Average price per person', kind: 'select', options: ['Under 2,000 FCFA', '2,000–5,000 FCFA', '5,000–10,000 FCFA', 'Over 10,000 FCFA'] },
    { key: 'halal', label: 'Halal', kind: 'bool' },
    { key: 'menu_of_the_day', label: 'Menu of the day', kind: 'bool', hint: 'Mark dishes "Today" in Products' },
    { key: 'allergens', label: 'Allergen information', kind: 'text', hint: 'e.g. peanuts in ndolé, gluten in fritters' },
  ],
  bakery: [
    { key: 'specialties', label: 'Specialties', kind: 'multi', options: ['Bread', 'Viennoiseries', 'Pastries', 'Cakes', 'Snacks', 'Ice cream'] },
    { key: 'custom_cakes', label: 'Custom cakes to order', kind: 'bool' },
    { key: 'order_notice_hours', label: 'Notice for custom cakes (hours)', kind: 'number', when: 'custom_cakes' },
    { key: 'allergens', label: 'Allergen information', kind: 'text', hint: 'gluten, eggs, milk, nuts…' },
  ],
  bar: [
    { key: 'bar_types', label: 'Type of place', kind: 'multi', options: ['Bar', 'Snack-bar', 'Lounge', 'Wine cellar', 'Maquis', 'Night club'] },
    { key: 'alcohol_licence', label: 'Drinks licence number', kind: 'text', required: true, hint: 'Licence de débit de boissons' },
    { key: 'sells_food', label: 'Also serves food', kind: 'bool' },
    { key: 'live_music', label: 'Live music', kind: 'bool' },
    { key: 'happy_hour', label: 'Happy hour', kind: 'text', hint: 'e.g. Fri 18:00–20:00' },
  ],
  pharmacy: [
    { key: 'pharmacist_name', label: 'Pharmacist in charge', kind: 'text', required: true },
    { key: 'order_number', label: 'Registration with the Order of Pharmacists', kind: 'text', required: true, hint: 'Ordre national des pharmaciens du Cameroun' },
    { key: 'on_duty', label: 'On-duty (pharmacie de garde) days', kind: 'text' },
    { key: 'parapharmacy', label: 'Parapharmacy (care, hygiene, baby)', kind: 'bool' },
    { key: 'services', label: 'Services', kind: 'multi', options: ['Blood pressure check', 'Glucose test', 'Pregnancy test', 'Vaccination advice'] },
  ],
  supermarket: [
    { key: 'size', label: 'Size', kind: 'select', options: ['Mini-market', 'Supermarket', 'Hypermarket'] },
    { key: 'departments', label: 'Departments', kind: 'multi', options: ['Grocery', 'Fresh', 'Butcher', 'Fish', 'Fruit & vegetables', 'Drinks', 'Hygiene & beauty', 'Household', 'Baby', 'Electronics'] },
    { key: 'wholesale', label: 'Wholesale prices for large orders', kind: 'bool' },
    { key: 'loyalty_card', label: 'Loyalty card', kind: 'bool' },
  ],
  grocery: [
    { key: 'products', label: 'What you sell', kind: 'multi', options: ['Fresh produce', 'Cereals & flour', 'Spices & condiments', 'Drinks', 'Household basics'] },
    { key: 'local_produce', label: 'Local produce from farmers', kind: 'bool' },
    { key: 'wholesale', label: 'Sells by the bag / wholesale', kind: 'bool' },
  ],
  forwarder: [
    { key: 'corridors', label: 'Routes you ship', kind: 'multi', options: ['France', 'Belgium', 'United Kingdom', 'Germany', 'Italy', 'Spain', 'Switzerland', 'United States', 'Canada', 'China'], required: true },
    { key: 'modes', label: 'Transport', kind: 'multi', options: ['Air groupage', 'Sea groupage', 'Express'] },
    { key: 'regulated_agent', label: 'Regulated agent or known consignor for air cargo', kind: 'bool', hint: 'EU aviation security validation, or the one of your air partner' },
    { key: 'regulated_agent_ref', label: 'Validation reference', kind: 'text', when: 'regulated_agent' },
    { key: 'customs_broker', label: 'Licensed customs broker you work with in Douala', kind: 'text', required: true },
    { key: 'insurance', label: 'Goods-in-transit insurance', kind: 'bool' },
    { key: 'accepts_bookings', label: 'Senders abroad can book with you in the app', kind: 'bool' },
    { key: 'dropoff_address', label: 'Drop-off address abroad', kind: 'text', hint: 'e.g. 12 rue des Poissonniers, 75018 Paris', when: 'accepts_bookings' },
    { key: 'rate_air_eur', label: 'Air rate (€ per kg)', kind: 'number', when: 'accepts_bookings' },
    { key: 'rate_sea_eur', label: 'Sea rate (€ per kg)', kind: 'number', when: 'accepts_bookings' },
    { key: 'departures', label: 'Departures', kind: 'text', hint: 'e.g. air every Thursday, sea monthly', when: 'accepts_bookings' },
  ],
  other: [
    { key: 'activity', label: 'Your activity', kind: 'text', required: true, hint: 'e.g. florist, butcher, hardware store' },
    { key: 'services', label: 'Main products or services', kind: 'text' },
  ],
};

export function missingRequired(category: VendorCategory, profile: BusinessProfile): string[] {
  return PROFILE_FIELDS[category].filter((f) => f.required && !String(profile[f.key] ?? '').trim()).map((f) => f.label);
}

/** Short labels shown on the shop's card and page. */
export function profileBadges(category: VendorCategory, profile: BusinessProfile | null | undefined): string[] {
  const p = profile ?? {};
  const list = (k: string, n = 2) => (Array.isArray(p[k]) ? (p[k] as string[]).slice(0, n) : []);
  const out: string[] = [];
  switch (category) {
    case 'restaurant': out.push(...list('cuisines')); if (p.halal) out.push('Halal'); if (list('services', 4).includes('Dine-in')) out.push('Dine-in'); break;
    case 'bakery': out.push(...list('specialties')); if (p.custom_cakes) out.push('Custom cakes'); break;
    case 'bar': out.push('18+'); out.push(...list('bar_types', 1)); if (p.sells_food) out.push('Food'); if (p.live_music) out.push('Live music'); break;
    case 'pharmacy': out.push('Pharmacist on site'); if (p.on_duty) out.push('On duty'); if (p.parapharmacy) out.push('Parapharmacy'); break;
    case 'supermarket': if (typeof p.size === 'string') out.push(p.size); if (p.wholesale) out.push('Wholesale'); break;
    case 'grocery': if (p.local_produce) out.push('Local produce'); if (p.wholesale) out.push('Wholesale'); break;
    case 'forwarder': out.push(...list('modes')); if (p.regulated_agent) out.push('Regulated agent'); if (p.insurance) out.push('Insured'); break;
    default: if (typeof p.activity === 'string') out.push(p.activity); break;
  }
  return out.slice(0, 4);
}

/** Which product flags make sense for this kind of business. */
export const productFlags = (category: VendorCategory) => ({
  ageRestricted: category !== 'pharmacy' && category !== 'bakery',
  ageDefault: category === 'bar',
  prescription: category === 'pharmacy',
});
