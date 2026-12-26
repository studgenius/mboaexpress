// The quick tour of the app: what each scene says. The pictures are drawn in
// components/Guide.tsx, so the tour weighs almost nothing and is in both languages.
import type { Place, Service } from '@/lib/place';
import { openPlayer, voiceOn } from './awa-voice';

export type Scene = 'price' | 'car' | 'lines' | 'pin' | 'share' | 'errand' | 'bus' | 'parcel' | 'send' | 'deliver' | 'help' | 'papers' | 'online' | 'request' | 'arrive' | 'money' | 'shop' | 'order' | 'payout';
/** needs: shown only where one of these services is open. */
export interface Step { scene: Scene; title: string; text: string; needs?: Service[]; /** true: only for people abroad; false: only for people in the country. */ abroad?: boolean }
export const TOUR_ROLES = ['customer', 'driver', 'partner'] as const;
export type TourRole = typeof TOUR_ROLES[number];
export const TOUR: Record<TourRole, Step[]> = {
  customer: [
    { scene: 'send', title: 'Send a parcel home', text: 'Book it here and take it to the partner’s depot near you. Your family pays what is due, if anything, and receives it at the door with a code.', needs: ['parcels'], abroad: true },
    { scene: 'price', title: 'See the price first', text: 'Say where you go, choose a car or a moto, and see the price before you book.', needs: ['moto'] },
    { scene: 'car', title: 'See the price first', text: 'Say where you go and see the price before you book.', needs: ['ride'] },
    { scene: 'lines', title: 'Buses near you', text: 'Lines, stops, fares and the buses on the road now. You pay on board.', needs: ['buses'] },
    { scene: 'pin', title: 'Your 4-digit PIN', text: 'Check the plate, then give your PIN to the driver. Without it, the trip cannot start.', needs: ['ride', 'moto'] },
    { scene: 'share', title: 'Never alone', text: 'Share your trip with your family. In danger, the SOS button is on every trip.', needs: ['ride', 'moto'] },
    { scene: 'parcel', title: 'A parcel from abroad', text: 'Family abroad sends it with a partner forwarder. Follow it here, see what is due, and receive it at your door with your 4-digit code.', needs: ['parcels'], abroad: false },
    { scene: 'errand', title: 'Errands and shops', text: 'Market, gas, water, meals: a courier brings them to your door.', needs: ['errands', 'shops'] },
    { scene: 'bus', title: 'Going to another city', text: 'See the bus departures and book the ride to the station.', needs: ['coaches'] },
    { scene: 'help', title: 'We are here', text: 'Pay in cash, by mobile money or with your wallet. A question? Open Help & support.' },
  ],
  driver: [
    { scene: 'papers', title: 'Send your papers', text: 'Your photo, your licence and the papers of the vehicle. Our team checks them.' },
    { scene: 'online', title: 'Go online', text: 'Slide the button. You receive the requests near you, and you may refuse.' },
    { scene: 'request', title: 'See before you accept', text: 'The distance, the destination and what you earn are shown first.' },
    { scene: 'arrive', title: 'Ask for the PIN', text: 'At the pickup, tap that you have arrived and type the passenger’s PIN to start.' },
    { scene: 'deliver', title: 'Parcels from abroad', text: 'Accept a delivery to see the address. Hand the parcel over only against the 4-digit code.', needs: ['parcels'] },
    { scene: 'money', title: 'Follow your money', text: 'Each trip shows your earnings, the commission and the tax. Take your money out from the wallet.' },
    { scene: 'help', title: 'We are here', text: 'An accident, a problem with a passenger? Safety and Help are in the menu.' },
  ],
  partner: [
    { scene: 'shop', title: 'Open your shop', text: 'Add your products with a photo, a price and what is in stock.' },
    { scene: 'order', title: 'Accept the order', text: 'You have 15 minutes to accept, then you prepare it. Check the order number with the courier who collects it.' },
    { scene: 'payout', title: 'Get paid', text: 'Your sales and your balance are on the home page, with each payout.' },
    { scene: 'help', title: 'We are here', text: 'No power or no network? The shop closes by itself. Open it again when you are back.' },
  ],
};
/** Only what the person can use in this country. */
export function tourFor(role: TourRole, p: Pick<Place, 'services'> | undefined, abroad = false): Step[] {
  const open = (s: Service) => p?.services[s] ?? s !== 'buses';
  return TOUR[role].filter((s) => (s.abroad === undefined || s.abroad === abroad) && (s.scene === 'car' ? open('ride') && !open('moto') : !s.needs || s.needs.some(open)));
}
export const isTourRole = (r: string | undefined): r is TourRole => (TOUR_ROLES as readonly string[]).includes(r ?? '');

// Asked once per account on this phone; "Later" asks again the next day, once.
const KEY = (user: string) => `mbx:guide:${user}`;
export function shouldGreet(user: string, now = Date.now()): boolean {
  try { return Number(localStorage.getItem(KEY(user)) ?? 0) <= now; } catch { return false; }
}
export function greeted(user: string, later: boolean, now = Date.now()) {
  try { localStorage.setItem(KEY(user), String(later && !localStorage.getItem(KEY(user)) ? now + 24 * 3600_000 : 8e15)); } catch { /* storage unavailable */ }
}
export const OPEN_TOUR = 'mbx:tour';
export const openTour = () => { if (voiceOn()) openPlayer(); window.dispatchEvent(new Event(OPEN_TOUR)); };
