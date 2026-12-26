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
interface Tab { key: string; art: ArtName; width: number; label: string; tint: string; offers: Offer[] }

/** One tab per family of services, with the icons of our videos; the tab chosen shows what it offers. */
function ServiceTabs({ tabs }: { tabs: Tab[] }) {
  const [chosen, setChosen] = useState(() => { try { return sessionStorage.getItem('mbx:home-tab') ?? ''; } catch { return ''; } });
  if (tabs.length === 0) return null;
  const tab = tabs.find((t) => t.key === chosen) ?? tabs[0];
  const pick = (k: string) => { setChosen(k); try { sessionStorage.setItem('mbx:home-tab', k); } catch { /* storage unavailable */ } };
  return (
    <section aria-label="Services" className="mb-5">
      <div role="tablist" aria-label="Services" className="grid grid-cols-4 gap-x-2.5 gap-y-3 sm:gap-x-4 lg:grid-cols-8">
        {tabs.map((t) => {
          const on = t.key === tab.key;
          return (
            <button key={t.key} role="tab" id={`tab-${t.key}`} aria-selected={on} aria-controls="services-panel" onClick={() => pick(t.key)} className="flex flex-col items-center gap-1.5 text-center">
              <span className={`flex h-[66px] w-full items-center justify-center rounded-2xl transition active:scale-95 sm:h-[84px] ${t.tint} ${on ? 'ring-[3px] ring-[#0F172A] ring-offset-2 ring-offset-[#F8FAFC]' : ''}`}><ServiceArt name={t.art} width={t.width} /></span>
              <span className={`text-[12px] leading-tight text-[#0F172A] ${on ? 'font-bold' : 'font-semibold'}`}>{t.label}</span>
            </button>
          );
        })}
      </div>
      <div role="tabpanel" id="services-panel" aria-labelledby={`tab-${tab.key}`} className="mt-4 overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-sm">
        <div className="divide-y divide-[#F1F5F9] sm:grid sm:grid-cols-2 sm:divide-y-0">
          {tab.offers.map((o) => (
            <button key={o.key} onClick={o.go} className="flex min-h-[60px] w-full items-center gap-3 px-4 py-2 text-left hover:bg-[#F8FAFC] active:bg-[#F1F5F9]">
              <span className="min-w-0 flex-1"><span className="flex items-center gap-2"><span className="text-[15px] font-semibold text-[#0F172A]">{o.label}</span>{o.tag && <span translate="no" className="rounded-full bg-[#FACC15] px-1.5 py-0.5 text-[11px] font-bold leading-none text-[#0F172A]">{o.tag}</span>}</span><span className="block text-xs text-[#5B6B82]">{o.sub}</span></span>
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#047857] text-white"><ChevronRight size={18} /></span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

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
    { key: 'taxi', art: 'taxi', width: 66, label: 'Taxi', tint: 'bg-[#047857]', offers: only([
      open('ride') && { key: 'now', label: 'Go now', sub: 'A car comes to you, the price is shown first', go: () => book('ride') },
      open('ride') && { key: 'later', label: 'Book ahead', sub: 'Choose the day and the time', go: () => book('schedule') },
      open('coride') && { key: 'coride', label: 'Co-Ride', sub: 'Share the car and pay less', go: () => onNavigate('coride'), tag: '-30%' }]) },
    { key: 'moto', art: 'moto', width: 52, label: 'Moto', tint: 'bg-[#BAE6FD]', offers: only([
      open('moto') && { key: 'now', label: 'Go now', sub: 'The fastest, for one person', go: () => book('moto') },
      open('moto') && { key: 'later', label: 'Book ahead', sub: 'Choose the day and the time', go: () => book('moto_later') }]) },
    { key: 'private', art: 'private', width: 72, label: 'Private car', tint: 'bg-[#FACC15]', offers: only([
      open('ride') && { key: 'driver', label: 'Private driver', sub: 'With our car, or driving yours', go: () => book('private') },
      open('deluxe') && { key: 'deluxe', label: 'Deluxe', sub: 'Sedan, SUV or van with a chauffeur, for members', go: () => onNavigate('deluxe') }]) },
    { key: 'trips', art: 'plane', width: 62, label: 'Airport, cities', tint: 'bg-[#0369A1]', offers: only([
      open('intercity') && { key: 'airport', label: 'Airport', sub: 'Your driver follows the flight', go: () => book('airport') },
      open('intercity') && { key: 'intercity', label: 'Another city', sub: 'By private car, at a fixed price', go: () => book('intercity') }]) },
    { key: 'bus', art: 'bus', width: 72, label: 'Bus', tint: 'bg-[#F97316]', offers: only([
      coaches && open('coaches') && { key: 'coaches', label: 'Intercity buses', sub: 'Departures, prices, and a ride to the station', go: () => onNavigate('coaches') },
      lines && open('buses') && { key: 'lines', label: 'Bus lines', sub: 'Lines, fares and buses on the road now', go: () => onNavigate('buses') }]) },
    { key: 'market', art: 'market', width: 58, label: 'Market', tint: 'bg-[#C8102E]', offers: only([
      open('errands') && { key: 'market', label: 'Market basket', sub: 'A shopper buys your list and brings it', go: () => errand('market') },
      open('errands') && { key: 'essentials', label: 'Gas and water', sub: 'Gas refills and drinking water at your door', go: () => errand('essentials') },
      open('errands') && { key: 'moving', label: 'Moving', sub: 'Truck and helpers at a fixed price', go: () => errand('moving') }]) },
    { key: 'shops', art: 'shops', width: 60, label: 'Shops', tint: 'bg-[#FDDDB3]', offers: only([
      open('shops') && { key: 'shops', label: 'Order from a shop', sub: 'Bakeries, restaurants, supermarkets near you', go: () => onNavigate('shops') }]) },
    { key: 'parcels', art: 'parcel', width: 52, label: 'Parcels', tint: 'bg-[#0F172A]', offers: only([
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
        <section className="mb-5 rounded-3xl bg-gradient-to-br from-[#047857] to-[#064E3B] p-4 shadow-[0_10px_28px_rgba(4,120,87,0.28)] sm:p-6">
          <h1 className="px-1 font-display text-xl font-semibold text-white sm:text-2xl"><span>Hello</span> <span translate="no">{first}</span></h1>
          <div className="mt-3 flex items-stretch rounded-2xl bg-white p-1.5 shadow-lg">
            <button onClick={() => onNavigate('book')} className="flex min-h-[50px] min-w-0 flex-1 items-center gap-3 rounded-xl px-2.5 text-left">
              <Search size={22} strokeWidth={2.6} className="shrink-0 text-[#047857]" />
              <span className="truncate font-display text-[17px] font-semibold text-[#0F172A]">Where are you going?</span>
            </button>
            <button onClick={() => book('schedule')} className="flex shrink-0 items-center gap-1.5 rounded-xl bg-[#FACC15] px-3.5 text-[13px] font-bold text-[#0F172A]"><CalendarClock size={16} /> Later</button>
          </div>
          {quick.length > 0 && (
            <div className="no-scrollbar -mx-4 mt-3 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:px-0">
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
        <button onClick={() => onNavigate('channels')} className="flex min-h-[56px] w-full items-center gap-3 rounded-2xl border border-[#cdead7] bg-[#ECFDF5] px-4 text-left">
          <MessageCircle size={20} className="shrink-0 text-[#128C4A]" />
          <span className="min-w-0 flex-1 text-sm font-semibold text-[#0F172A]">Book with WhatsApp</span>
          <ChevronRight size={18} className="shrink-0 text-[#5B6B82]" />
        </button>
      )}
      {isAbroad() && canBook && <p className="mt-3 text-xs text-[#5B6B82]">Booking for family? Choose “For someone else” on the booking page: they get the driver and the PIN by SMS.</p>}
    </>
  );
}
