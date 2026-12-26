// The passenger's home page: one question first ("Where to?"), then one tab per
// family of services, so that the whole offer fits on one phone screen.
import { useState } from 'react';
import { CalendarClock, ChevronRight, Clock, Home, Briefcase, MapPin, MessageCircle, Search } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { isAbroad } from '@/lib/abroad';
import { serviceOpen, useContent } from '@/lib/place';
import { useCoaches } from '@/lib/coaches';
import { useBusAccess } from '@/lib/bus';
import { useSavedPlaces } from '@/lib/use-saved-places';
import { useRecentRoutes } from '@/lib/recent-routes';
import { ForYou, viewOpen } from '@/components/ForYou';
import { UnpaidTrip } from '@/components/UnpaidTrip';
import { MyRideRequests } from '@/components/FamilyRide';
import { ServiceArt, type ArtName } from '@/components/ServiceArt';
import { setBookIntent, setRouteIntent, type ServiceKey } from '@/components/ServicePicker';

interface Offer { key: string; label: string; sub: string; go: () => void; tag?: string }
interface Tab { key: string; art: ArtName; width: number; label: string; offers: Offer[] }

/** One tab per family of services, with the icons of our videos; the tab chosen shows what it offers. */
function ServiceTabs({ tabs }: { tabs: Tab[] }) {
  const [chosen, setChosen] = useState(() => { try { return sessionStorage.getItem('mbx:home-tab') ?? ''; } catch { return ''; } });
  if (tabs.length === 0) return null;
  const tab = tabs.find((t) => t.key === chosen) ?? tabs[0];
  const pick = (k: string) => { setChosen(k); try { sessionStorage.setItem('mbx:home-tab', k); } catch { /* storage unavailable */ } };
  return (
    <section aria-label="Services" className="mb-4 overflow-hidden rounded-3xl border border-[#ECE8DD] bg-white shadow-[0_6px_24px_rgba(15,23,42,0.05)]">
      <div role="tablist" aria-label="Services" className="grid grid-cols-4 gap-y-3 px-2 pb-3.5 pt-4 lg:flex lg:justify-around lg:pb-5 lg:pt-6">
        {tabs.map((t) => {
          const on = t.key === tab.key;
          return (
            <button key={t.key} role="tab" id={`tab-${t.key}`} aria-selected={on} aria-controls="services-panel" onClick={() => pick(t.key)} className="group flex flex-col items-center gap-1.5 px-0.5 text-center outline-none">
              <span className={`flex h-[46px] w-[46px] items-center justify-center rounded-full bg-gradient-to-b from-white to-[#F6F3EA] transition duration-200 group-focus-visible:ring-2 group-focus-visible:ring-[#047857] group-active:scale-95 lg:h-14 lg:w-14 ${on ? 'shadow-[0_0_0_1.5px_#C9A227,0_0_0_4px_#fff,0_0_0_4.75px_#E9DDB4,0_6px_14px_rgba(201,162,39,0.22)]' : 'shadow-[0_0_0_1px_#ECE8DD]'}`}><ServiceArt name={t.art} width={t.width} /></span>
              <span className={`text-[11.5px] leading-tight ${on ? 'font-semibold text-[#0F172A]' : 'font-medium text-[#475569]'}`}>{t.label}</span>
            </button>
          );
        })}
      </div>
      <div role="tabpanel" id="services-panel" aria-labelledby={`tab-${tab.key}`} key={tab.key} className="mx-4 divide-y divide-[#F1EEE5] border-t border-[#E9DDB4] animate-[tourin_.22s_ease-out] motion-reduce:animate-none lg:mx-6">
        {tab.offers.map((o) => (
          <button key={o.key} onClick={o.go} className="flex min-h-[52px] w-full items-center gap-3 py-1.5 text-left">
            <span className="min-w-0 flex-1"><span className="flex items-center gap-2"><span className="text-sm font-semibold text-[#0F172A]">{o.label}</span>{o.tag && <span translate="no" className="rounded-full border border-[#C9A227] px-1.5 py-0.5 text-[11px] font-semibold leading-none text-[#7A5F0B]">{o.tag}</span>}</span><span className="block text-xs text-[#5B6B82]">{o.sub}</span></span>
            <ChevronRight size={17} strokeWidth={1.8} className="shrink-0 text-[#A8861B]" />
          </button>
        ))}
      </div>
    </section>
  );
}

/** Diamonds and steps, after the woven and dyed cloths of the Grassfields. Ours, drawn here. */
const Cloth = () => (
  <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full text-[#E9D48A] opacity-[0.10]">
    <defs><pattern id="mbx-cloth" width="44" height="44" patternUnits="userSpaceOnUse"><path d="M22 3 L41 22 L22 41 L3 22 Z M22 13 L31 22 L22 31 L13 22 Z" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M0 0 h5 v5 h-5 Z M39 0 h5 v5 h-5 Z M0 39 h5 v5 h-5 Z M39 39 h5 v5 h-5 Z M20 20 h4 v4 h-4 Z" fill="currentColor" /></pattern></defs>
    <rect width="100%" height="100%" fill="url(#mbx-cloth)" />
  </svg>
);

export function CustomerHome({ onNavigate }: { onNavigate: (v: string) => void }) {
  const { profile } = useAuth();
  const { places } = useSavedPlaces();
  const recent = useRecentRoutes(profile?.id);
  const content = useContent(profile?.id);
  const lines = useBusAccess('customer', profile?.id);
  const coaches = (useCoaches().companies ?? []).length > 0;
  const first = profile?.full_name?.split(' ')[0] ?? '';
  const open = (s: Parameters<typeof serviceOpen>[1]) => serviceOpen(content, s);
  const canBook = viewOpen(content, 'book');

  const book = (key: ServiceKey) => { setBookIntent(key); onNavigate('book'); };
  const goTo = (destination: string) => { setRouteIntent({ destination }); onNavigate('book'); };

  const errand = (kind: string) => { try { sessionStorage.setItem('mbx:errand', kind); } catch { /* storage unavailable */ } onNavigate('errands'); };

  const only = (list: (Offer | false)[]) => list.filter((o): o is Offer => Boolean(o));
  const all: Tab[] = [
    { key: 'taxi', art: 'taxi', width: 32, label: 'Taxi', offers: only([
      open('ride') && { key: 'now', label: 'Go now', sub: 'A car comes to you, the price is shown first', go: () => book('ride') },
      open('ride') && { key: 'later', label: 'Book ahead', sub: 'Choose the day and the time', go: () => book('schedule') },
      open('coride') && { key: 'coride', label: 'Co-Ride', sub: 'Share the car and pay less', go: () => onNavigate('coride'), tag: '-30%' }]) },
    { key: 'moto', art: 'moto', width: 25, label: 'Moto', offers: only([
      open('moto') && { key: 'now', label: 'Go now', sub: 'The fastest, for one person', go: () => book('moto') },
      open('moto') && { key: 'later', label: 'Book ahead', sub: 'Choose the day and the time', go: () => book('moto_later') }]) },
    { key: 'private', art: 'private', width: 34, label: 'Private car', offers: only([
      open('ride') && { key: 'driver', label: 'Private driver', sub: 'With our car, or driving yours', go: () => book('private') },
      open('deluxe') && { key: 'deluxe', label: 'Deluxe', sub: 'Sedan, SUV or van with a chauffeur, for members', go: () => onNavigate('deluxe') }]) },
    { key: 'trips', art: 'plane', width: 29, label: 'Airport, cities', offers: only([
      open('intercity') && { key: 'airport', label: 'Airport', sub: 'Your driver follows the flight', go: () => book('airport') },
      open('intercity') && { key: 'intercity', label: 'Another city', sub: 'By private car, at a fixed price', go: () => book('intercity') }]) },
    { key: 'bus', art: 'bus', width: 34, label: 'Bus', offers: only([
      coaches && open('coaches') && { key: 'coaches', label: 'Intercity buses', sub: 'Departures, prices, and a ride to the station', go: () => onNavigate('coaches') },
      lines && open('buses') && { key: 'lines', label: 'Bus lines', sub: 'Lines, fares and buses on the road now', go: () => onNavigate('buses') }]) },
    { key: 'market', art: 'market', width: 27, label: 'Market', offers: only([
      open('errands') && { key: 'market', label: 'Market basket', sub: 'A shopper buys your list and brings it', go: () => errand('market') },
      open('errands') && { key: 'essentials', label: 'Gas and water', sub: 'Gas refills and drinking water at your door', go: () => errand('essentials') },
      open('errands') && { key: 'moving', label: 'Moving', sub: 'Truck and helpers at a fixed price', go: () => errand('moving') }]) },
    { key: 'shops', art: 'shops', width: 27, label: 'Shops', offers: only([
      open('shops') && { key: 'shops', label: 'Order from a shop', sub: 'Bakeries, restaurants, supermarkets near you', go: () => onNavigate('shops') }]) },
    { key: 'parcels', art: 'parcel', width: 23, label: 'Parcels', offers: only([
      open('delivery') && { key: 'send', label: 'Send in the city', sub: 'By moto or car, delivered with a code', go: () => book('delivery') },
      open('parcels') && { key: 'abroad', label: 'Parcels from abroad', sub: 'Send home, or follow what family sent you', go: () => onNavigate('parcels') }]) },
  ];
  const tabs = all.filter((t) => t.offers.length > 0);
  const known = new Set(places.map((p) => p.address));
  const quick = [
    ...places.slice(0, 3).map((p) => ({ key: p.id, label: p.label, address: p.address, Icon: p.type === 'home' ? Home : p.type === 'work' ? Briefcase : MapPin })),
    ...recent.filter((r) => !known.has(r.destination)).map((r) => ({ key: r.destination, label: r.destination.split(',')[0], address: r.destination, Icon: Clock })),
  ].slice(0, 4);

  return (
    <>
      <UnpaidTrip />
      <MyRideRequests onNavigate={onNavigate} />

      {canBook && (
        <section className="relative mb-4 overflow-hidden rounded-3xl bg-gradient-to-br from-[#065F46] to-[#053B2E] p-3.5 shadow-[0_8px_22px_rgba(4,120,87,0.24)] sm:p-6">
          <Cloth />
          <h1 className="relative px-1 font-display text-lg font-semibold text-white sm:text-2xl"><span>Hello</span> <span translate="no">{first}</span></h1>
          <div className="relative mt-2.5 flex items-stretch rounded-2xl bg-white p-1 shadow-lg">
            <button onClick={() => onNavigate('book')} className="flex min-h-[46px] min-w-0 flex-1 items-center gap-3 rounded-xl px-2.5 text-left">
              <Search size={20} strokeWidth={2} className="shrink-0 text-[#047857]" />
              <span className="truncate font-display text-base font-semibold text-[#0F172A]">Where are you going?</span>
            </button>
            <button onClick={() => book('schedule')} className="my-1.5 flex shrink-0 items-center gap-1.5 border-l border-[#ECE8DD] px-3.5 text-[13px] font-semibold text-[#065F46]"><CalendarClock size={16} strokeWidth={1.8} className="text-[#A8861B]" /> Later</button>
          </div>
          {quick.length > 0 && (
            <div className="no-scrollbar relative -mx-3.5 mt-2.5 flex gap-2 overflow-x-auto px-3.5 sm:mx-0 sm:px-0">
              {quick.map(({ key, label, address, Icon }) => (
                <button key={key} onClick={() => goTo(address)} translate="no" className="flex min-h-[44px] shrink-0 items-center gap-2 rounded-full bg-white/15 px-3.5 text-[13px] font-semibold text-white hover:bg-white/25"><Icon size={15} className="text-[#FACC15]" /> <span className="max-w-[150px] truncate">{label}</span></button>
              ))}
            </div>
          )}
        </section>
      )}

      <ServiceTabs tabs={tabs} />

      <ForYou onNavigate={onNavigate} />

      {viewOpen(content, 'channels') && (
        <button onClick={() => onNavigate('channels')} className="flex min-h-[48px] w-full items-center gap-3 rounded-2xl border border-[#ECE8DD] bg-white px-4 text-left">
          <MessageCircle size={20} className="shrink-0 text-[#128C4A]" />
          <span className="min-w-0 flex-1 text-sm font-semibold text-[#0F172A]">Book with WhatsApp</span>
          <ChevronRight size={18} className="shrink-0 text-[#5B6B82]" />
        </button>
      )}
      {isAbroad() && canBook && <p className="mt-3 text-xs text-[#5B6B82]">Booking for family? Choose “For someone else” on the booking page: they get the driver and the PIN by SMS.</p>}
    </>
  );
}
