// The passenger's home page: one question first ("Where to?"), then the services
// in two places: getting around, and ordering or sending. An airport, another city, a
// private driver or a Deluxe car are not buttons here: the booking page recognises the
// first two from the address, and shows the others beside the prices.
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
import { Sheet } from '@/components/BookingSheets';
import { ServiceArt, type ArtName } from '@/components/ServiceArt';
import { setBookIntent, setRouteIntent, type ServiceKey } from '@/components/ServicePicker';

interface Offer { key: string; label: string; sub: string; go: () => void; tag?: string }
interface Tab { key: string; art: ArtName; width: number; label: string; /** Shown when the place has room. */ note?: string; offers: Offer[] }

/** One place on the page for each group of services. An icon opens its options in a sheet. */
function ServiceGroup({ title, tabs, openKey, onOpen }: { title: string; tabs: Tab[]; openKey?: string; onOpen: (t: Tab) => void }) {
  if (tabs.length === 0) return null;
  const wide = tabs.length <= 2 && tabs.every((t) => t.note);
  return (
    <section aria-label={title} className="mb-3.5 rounded-3xl border border-[#ECE8DD] bg-white px-2 pb-4 pt-3.5 shadow-[0_6px_24px_rgba(15,23,42,0.05)] lg:pb-6 lg:pt-5">
      <h2 className="mb-3 flex items-center gap-3 px-2.5 font-display text-[15px] font-semibold text-[#0F172A]"><span>{title}</span><span aria-hidden="true" className="h-px flex-1 bg-gradient-to-r from-[#E9DDB4] to-transparent" /></h2>
      <div className={wide ? 'grid grid-cols-2 divide-x divide-[#F1EEE5]' : 'flex justify-around'}>
        {tabs.map((t) => wide ? (
          <button key={t.key} onClick={() => onOpen(t)} className="group flex min-h-[56px] items-center gap-3 px-3 text-left outline-none">
            <span className="flex h-[50px] w-[50px] shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-white to-[#F6F3EA] shadow-[0_0_0_1px_#ECE8DD] transition duration-200 group-hover:shadow-[0_0_0_1.5px_#C9A227] group-focus-visible:shadow-[0_0_0_2px_#047857] group-active:scale-95 lg:h-14 lg:w-14"><ServiceArt name={t.art} width={t.width} /></span>
            <span className="min-w-0"><span className="block text-[15px] font-semibold leading-tight text-[#0F172A]">{t.label}</span><span className="block text-xs text-[#5B6B82]">{t.note}</span></span>
          </button>
        ) : (
          <button key={t.key} aria-haspopup={t.offers.length > 1 ? 'dialog' : undefined} onClick={() => onOpen(t)} className="group flex min-w-0 flex-1 flex-col items-center gap-1.5 px-0.5 text-center outline-none">
            <span className={`flex h-[50px] w-[50px] items-center justify-center rounded-full bg-gradient-to-b from-white to-[#F6F3EA] transition duration-200 group-hover:shadow-[0_0_0_1.5px_#C9A227] group-focus-visible:shadow-[0_0_0_2px_#047857] group-active:scale-95 group-active:shadow-[0_0_0_1.5px_#C9A227] lg:h-14 lg:w-14 ${openKey === t.key ? 'shadow-[0_0_0_1.5px_#C9A227,0_0_0_4px_#fff,0_0_0_4.75px_#E9DDB4]' : 'shadow-[0_0_0_1px_#ECE8DD]'}`}><ServiceArt name={t.art} width={t.width} /></span>
            <span className="text-[11.5px] font-medium leading-tight text-[#334155]">{t.label}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

function OfferSheet({ tab, onClose }: { tab: Tab; onClose: () => void }) {
  return (
    <Sheet title={tab.label} onClose={onClose}>
      <div className="divide-y divide-[#F1EEE5]">
        {tab.offers.map((o) => (
          <button key={o.key} onClick={o.go} className="flex min-h-[60px] w-full items-center gap-3.5 py-2 text-left">
            <span className="min-w-0 flex-1"><span className="flex items-center gap-2"><span className="text-[15px] font-semibold text-[#0F172A]">{o.label}</span>{o.tag && <span translate="no" className="rounded-full border border-[#C9A227] px-1.5 py-0.5 text-[11px] font-semibold leading-none text-[#7A5F0B]">{o.tag}</span>}</span><span className="block text-[13px] text-[#5B6B82]">{o.sub}</span></span>
            <ChevronRight size={18} strokeWidth={1.8} className="shrink-0 text-[#A8861B]" />
          </button>
        ))}
      </div>
    </Sheet>
  );
}

/** Diamonds and steps, after the woven and dyed cloths of the Grassfields. Ours, drawn here. */
const Cloth = () => (
  <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full text-[#E9D48A] opacity-[0.10]">
    <defs><pattern id="mbx-cloth" width="44" height="44" patternUnits="userSpaceOnUse"><path d="M22 3 L41 22 L22 41 L3 22 Z M22 13 L31 22 L22 31 L13 22 Z" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M0 0 h5 v5 h-5 Z M39 0 h5 v5 h-5 Z M0 39 h5 v5 h-5 Z M39 39 h5 v5 h-5 Z M20 20 h4 v4 h-4 Z" fill="currentColor" /></pattern></defs>
    <rect width="100%" height="100%" fill="url(#mbx-cloth)" />
  </svg>
);

const TRAVEL = ['taxi', 'moto', 'bus'];

export function CustomerHome({ onNavigate }: { onNavigate: (v: string) => void }) {
  const { profile } = useAuth();
  const { places } = useSavedPlaces();
  const recent = useRecentRoutes(profile?.id);
  const content = useContent(profile?.id);
  const lines = useBusAccess('customer', profile?.id);
  const coaches = (useCoaches().companies ?? []).length > 0;
  const [shown, setShown] = useState<Tab | null>(null);
  const first = profile?.full_name?.split(' ')[0] ?? '';
  const open = (s: Parameters<typeof serviceOpen>[1]) => serviceOpen(content, s);
  const canBook = viewOpen(content, 'book');

  const book = (key: ServiceKey) => { setBookIntent(key); onNavigate('book'); };
  const goTo = (destination: string) => { setRouteIntent({ destination }); onNavigate('book'); };

  const errand = (kind: string) => { try { sessionStorage.setItem('mbx:errand', kind); } catch { /* storage unavailable */ } onNavigate('errands'); };

  const only = (list: (Offer | false)[]) => list.filter((o): o is Offer => Boolean(o));
  const all: Tab[] = [
    { key: 'taxi', art: 'taxi', width: 38, label: 'Taxi', note: 'Fixed price', offers: only([
      open('ride') && { key: 'now', label: 'Taxi', sub: 'A car comes to you, the price is shown first', go: () => book('ride') }]) },
    { key: 'moto', art: 'moto', width: 29, label: 'Moto', note: 'The fastest', offers: only([
      open('moto') && { key: 'now', label: 'Moto', sub: 'The fastest, for one person', go: () => book('moto') }]) },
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
  // One option only: no question, straight there.
  const pick = (t: Tab) => { if (t.offers.length === 1) t.offers[0].go(); else setShown(t); };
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
            <button onClick={() => onNavigate('book')} className="flex min-h-[50px] min-w-0 flex-1 items-center gap-3 rounded-xl px-2.5 text-left">
              <Search size={20} strokeWidth={2} className="shrink-0 text-[#047857]" />
              <span className="min-w-0"><span className="block truncate font-display text-base font-semibold leading-tight text-[#0F172A]">Where are you going?</span><span className="block truncate text-xs text-[#5B6B82]">Address, airport, another city</span></span>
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

      <ServiceGroup title="Get around" tabs={tabs.filter((t) => TRAVEL.includes(t.key))} openKey={shown?.key} onOpen={pick} />
      <ServiceGroup title="Order and send" tabs={tabs.filter((t) => !TRAVEL.includes(t.key))} openKey={shown?.key} onOpen={pick} />
      {shown && <OfferSheet tab={shown} onClose={() => setShown(null)} />}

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
