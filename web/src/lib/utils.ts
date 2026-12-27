export { formatMoney as formatXaf } from './money';

export const formatTime = (iso: string) => {
  const d = new Date(iso);
  return d.toLocaleString('en-US', { hour: 'numeric', minute: '2-digit', day: 'numeric', month: 'short' });
};

export const formatRelative = (iso: string) => {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} hr ago`;
  return `${Math.floor(hrs / 24)} d ago`;
};

export const timeUntil = (iso: string) => {
  const diff = new Date(iso).getTime() - Date.now();
  if (diff < 0) return 'Departed';
  const mins = Math.floor(diff / 60000);
  if (mins < 60) return `in ${mins} min`;
  const hrs = Math.floor(mins / 60);
  return `in ${hrs} hr ${mins % 60} min`;
};

/** Readable ride type from what a booking stores ("standard", "moto", "coride", ...). */
export function rideTypeLabel(vehicleType: string | null | undefined, serviceType?: string | null): string {
  const v = (vehicleType ?? '').toLowerCase();
  const s = (serviceType ?? '').toLowerCase();
  if (s.startsWith('deluxe')) return s === 'deluxe_suv' ? 'Deluxe · SUV' : s === 'deluxe_van' ? 'Deluxe · Van' : 'Deluxe · Sedan';
  if (s === 'own_car') return 'Driver for the passenger’s car';
  if (s === 'intercity') return 'Another city · Car';
  if (s.includes('airport')) return /moto|bike/.test(v) ? 'Airport · Moto' : 'Airport · Car';
  if (s.includes('delivery')) return 'Delivery';
  if (v.includes('coride') || s.includes('coride')) return 'Shared taxi';
  if (v.includes('private') || s.includes('private')) return 'Private car';
  if (/moto|bike/.test(v)) return 'Moto';
  return s === 'standard' || v === 'standard' || v === 'taxi' ? 'Taxi' : 'Car';
}

const STATUS_LABEL: Record<string, string> = { pending: 'Waiting', searching: 'Searching', accepted: 'Driver on the way', arrived: 'Driver at pickup', in_progress: 'In progress', completed: 'Completed', cancelled: 'Cancelled' };
export const statusLabel = (s: string | null | undefined) => STATUS_LABEL[s ?? ''] ?? (s ?? '').replace(/_/g, ' ');

/** The whole fare of a trip for the driver: what the passenger pays and the discount MboaExpress adds. */
export const tripValue = (r: { fare: number; promo_amount?: number }) => r.fare + (r.promo_amount ?? 0);
