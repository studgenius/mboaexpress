// The passenger's home page: one question first ("Where to?"), then what the app does
// besides rides: market, shops, parcels, buses, a car by the hour. Taxi, moto, private
// driver, airport and other cities are not here: they appear with their price once the
// two addresses are known. Options open in a sheet.
import { useEffect, useState } from 'react';
import { NearbyShops } from '@/components/NearbyShops';
import { Discover } from '@/components/Discover';
import { WorkDay } from '@/components/WorkDay';
import { FinePlaces } from '@/components/FinePlaces';
import { Building2, CalendarClock, ChevronRight, Clock, Gift, Home, Briefcase, MapPin, MessageCircle, Package, Search } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { isAbroad } from '@/lib/abroad';
import { modeChosen, useWorkMode } from '@/lib/mode';
import { useParcelSides } from '@/lib/parcel-sides';
import { useBusiness } from '@/lib/business';
import { serviceOpen, useContent } from '@/lib/place';
import { useCoaches } from '@/lib/coaches';
import { useBusAccess } from '@/lib/bus';
import { useSavedPlaces } from '@/lib/use-saved-places';
import { useRecentRoutes } from '@/lib/recent-routes';
import { ForYou, viewOpen } from '@/components/ForYou';
import { UnpaidTrip } from '@/components/UnpaidTrip';
import { MyRideRequests } from '@/components/FamilyRide';
import { Cloth } from '@/components/Hero';
import { ForecastStrip } from '@/components/ForecastStrip';
import { discountText, useMyDiscount } from '@/lib/discount';
import { OfferSheet, type Offer } from '@/components/OfferSheet';
import { ServiceArt, type ArtName } from '@/components/ServiceArt';
import { setBookIntent, setRouteIntent, type ServiceKey } from '@/components/ServicePicker';

interface Tab { key: string; art: ArtName; width: number; label: string; /** Sold by the hour: a small clock on the drawing. */ clock?: boolean; offers: Offer[] }

/** The services, one icon each. An icon opens its options in a sheet. */
function ServiceGroup({ title, tabs, openKey, onOpen, onAll }: { title: string; tabs: Tab[]; openKey?: string; onOpen: (t: Tab) => void; onAll: () => void }) {
  if (tabs.length === 0) return null;
  return (
    <section aria-label={title} className="mb-5">
      <h2 className="mb-1.5 flex items-center gap-3 px-1 font-display text-[15px] font-semibold text-[#0F172A]"><span>{title}</span><span aria-hidden="true" className="h-px flex-1 bg-gradient-to-r from-[#E9DDB4] to-transparent" /><button onClick={onAll} className="-my-1 flex min-h-[44px] shrink-0 items-center gap-0.5 whitespace-nowrap font-sans text-[13px] font-semibold text-[#047857]"><span>See all</span><ChevronRight size={15} /></button></h2>
      <div className="-mx-1.5 flex justify-around lg:mx-0 lg:justify-start lg:gap-6">
        {tabs.map((t) => (
          <button key={t.key} aria-haspopup={t.offers.length > 1 ? 'dialog' : undefined} onClick={() => onOpen(t)} className="group flex min-w-0 flex-1 flex-col items-center gap-2 px-0.5 text-center outline-none lg:max-w-[104px]">
            <span className={`relative flex h-[min(66px,calc((100vw_-_var(--rail,0px))*0.165))] w-[min(66px,calc((100vw_-_var(--rail,0px))*0.165))] items-center justify-center rounded-full bg-gradient-to-b from-white to-[#F6F3EA] transition duration-200 group-hover:shadow-[0_0_0_1.5px_#C9A227] group-focus-visible:shadow-[0_0_0_2px_#047857] group-active:scale-95 group-active:shadow-[0_0_0_1.5px_#C9A227] ${openKey === t.key ? 'shadow-[0_0_0_1.5px_#C9A227,0_0_0_4px_#fff,0_0_0_4.75px_#E9DDB4]' : 'shadow-[0_0_0_1px_#ECE8DD]'}`}><ServiceArt name={t.art} width={Math.round(t.width * 1.32)} />{t.clock && <span className="absolute -bottom-0.5 -right-0.5 flex h-[23px] w-[23px] items-center justify-center rounded-full bg-white text-[#A8861B] shadow-[0_0_0_1px_#E9DDB4]"><Clock size={14} strokeWidth={2.2} /></span>}</span>
            <span className="text-[12px] font-semibold leading-tight text-[#0F172A]">{t.label}</span>
          </button>
        ))}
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
  const gift = useMyDiscount(content?.country.code, profile?.id);
  const parcels = useParcelSides(profile?.id);
  const [work, setWork] = useWorkMode();
  const { business: company } = useBusiness();
  const [shown, setShown] = useState<Tab | null>(null);
  // Someone who belongs to a company account starts in Pro, until they choose otherwise.
  useEffect(() => { if (company?.account.status === 'active' && !modeChosen()) setWork(true); }, [company, setWork]);
  const first = profile?.full_name?.split(' ')[0] ?? '';
  const open = (s: Parameters<typeof serviceOpen>[1]) => serviceOpen(content, s);
  const canBook = viewOpen(content, 'book');

  const book = (key: ServiceKey) => { setBookIntent(key); onNavigate('book'); };
  const goTo = (destination: string) => { setRouteIntent({ destination }); onNavigate('book'); };

  const only = (list: (Offer | false)[]) => list.filter((o): o is Offer => Boolean(o));
  const all: Tab[] = [
    { key: 'market', art: 'market', width: 27, label: 'Market', offers: only([
      open('errands') && { key: 'market', label: 'Market basket', sub: 'A shopper buys your list and brings it', go: () => onNavigate('market') },
      open('errands') && { key: 'essentials', label: 'Gas and water', sub: 'Gas refills and drinking water at your door', go: () => onNavigate('essentials') }]) },
    { key: 'shops', art: 'shops', width: 27, label: 'Shops', offers: only([
      open('shops') && { key: 'shops', label: 'Order from a shop', sub: 'Bakeries, restaurants, supermarkets near you', go: () => onNavigate('shops') }]) },
    { key: 'parcels', art: 'parcel', width: 23, label: 'Send', offers: only([
      open('delivery') && { key: 'send', label: 'Send in the city', sub: 'By moto or car, delivered with a code', go: () => onNavigate('send') },
      open('errands') && { key: 'moving', label: 'Moving', sub: 'Truck and helpers at a fixed price', go: () => onNavigate('moving') },
      open('parcels') && parcels.show && { key: 'abroad', label: 'Parcels from abroad', sub: parcels.abroad ? 'Send home with a trusted forwarder' : 'Follow what family sent you', go: () => onNavigate('parcels') }]) },
    { key: 'bus', art: 'bus', width: 34, label: 'Bus', offers: only([
      coaches && open('coaches') && { key: 'coaches', label: 'Intercity buses', sub: 'Departures, prices, and a ride to the station', go: () => onNavigate('coaches') },
      lines && open('buses') && { key: 'lines', label: 'Bus lines', sub: 'Lines, fares and buses on the road now', go: () => onNavigate('buses') }]) },
    { key: 'hour', art: 'taxi', width: 34, label: 'By the hour', clock: true, offers: only([
      open('ride') && { key: 'hour', label: 'By the hour', sub: 'A taxi or a private car, stops as you go', go: () => book('hourly') }]) },
  ];
  // For work: comfort first. Deluxe is for members; its page says how to join.
  const workTabs = ([
    open('ride') && { key: 'w-private', art: 'private', width: 34, label: 'Private car', offers: [{ key: 'private', label: 'Private car', sub: '', go: () => book('private') }] },
    open('deluxe') && { key: 'w-deluxe', art: 'steward', width: 22, label: 'Deluxe', offers: [{ key: 'deluxe', label: 'Deluxe', sub: '', go: () => onNavigate('deluxe') }] },
    open('ride') && { key: 'w-airport', art: 'plane', width: 30, label: 'Airport', offers: [{ key: 'airport', label: 'Airport', sub: '', go: () => onNavigate('airport') }] },
    open('ride') && { key: 'w-hour', art: 'private', width: 34, label: 'By the hour', clock: true, offers: [{ key: 'hour', label: 'By the hour', sub: '', go: () => book('hourly') }] },
    open('intercity') && { key: 'w-city', art: 'road', width: 30, label: 'Other cities', offers: [{ key: 'city', label: 'Other cities', sub: '', go: () => book('intercity') }] },
  ] as (Tab | false)[]).filter((t): t is Tab => Boolean(t));
  // Around the work: what an office sends, moves or books for others. Nothing for the home.
  const officeTabs = ([
    open('delivery') && { key: 'o-send', art: 'parcel', width: 23, label: 'Documents', offers: [{ key: 'send', label: 'Documents', sub: '', go: () => onNavigate('send') }] },
    open('ride') && { key: 'o-guest', art: 'chat', width: 25, label: 'Client or colleague', offers: [{ key: 'guest', label: 'Client or colleague', sub: '', go: () => book('family') }] },
    open('errands') && { key: 'o-moving', art: 'truck', width: 34, label: 'Office move', offers: [{ key: 'moving', label: 'Office move', sub: '', go: () => onNavigate('moving') }] },
    { key: 'o-receipts', art: 'office', width: 25, label: 'Receipts', offers: [{ key: 'receipts', label: 'Receipts', sub: '', go: () => onNavigate('history') }] },
  ] as (Tab | false)[]).filter((t): t is Tab => Boolean(t));
  const tabs = work ? officeTabs : all.filter((t) => t.offers.length > 0);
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
        <section className={`relative mb-4 overflow-hidden rounded-3xl bg-gradient-to-br p-3.5 sm:p-6 ${work ? 'from-[#1E293B] to-[#0F172A] shadow-[0_8px_22px_rgba(15,23,42,0.28)]' : 'from-[#065F46] to-[#053B2E] shadow-[0_8px_22px_rgba(4,120,87,0.24)]'}`}>
          <Cloth />
          <div className="relative flex items-center justify-between gap-3 px-1">
            <h1 className="min-w-0 truncate font-display text-lg font-semibold text-white sm:text-2xl"><span>Hello</span> <span translate="no">{first}</span></h1>
            <div role="radiogroup" aria-label="Personal or for work?" className="flex shrink-0 rounded-full bg-white/10 p-0.5 text-[12px] font-semibold">
              {([[false, 'Everyday'], [true, 'Pro']] as const).map(([v, name]) => <button key={name} role="radio" aria-checked={work === v} onClick={() => setWork(v)} className={`-my-1.5 flex min-h-[44px] items-center`}><span className={`rounded-full px-3 py-1.5 transition ${work === v ? 'bg-white text-[#0F172A]' : 'text-white/85'}`}>{name}</span></button>)}
            </div>
          </div>
          <div className="relative mt-2.5 flex items-stretch rounded-2xl bg-white p-1 shadow-lg">
            <button onClick={() => onNavigate('book')} className="flex min-h-[50px] min-w-0 flex-1 items-center gap-2.5 rounded-xl px-2.5 text-left">
              <Search size={20} strokeWidth={2} className="shrink-0 text-[#047857]" />
              <span className="min-w-0"><span className="block truncate font-display text-[min(16px,calc((100vw_-_var(--rail,0px))*0.041))] font-semibold leading-tight text-[#0F172A]">Where are you going?</span><span className="block truncate text-xs text-[#5B6B82]">Address, airport, another city</span></span>
            </button>
            <button onClick={() => book('schedule')} className="my-1.5 flex shrink-0 items-center gap-1.5 border-l border-[#ECE8DD] px-2.5 text-[13px] font-semibold text-[#065F46] sm:px-3.5"><CalendarClock size={16} strokeWidth={1.8} className="text-[#A8861B]" /> Later</button>
          </div>
          {gift?.rule === 'birthday' && <p className="relative mt-2.5 flex items-center gap-2 px-1 text-[13px] text-[#E9D48A]"><Gift size={16} strokeWidth={1.8} className="shrink-0" /><span><b className="font-semibold">Happy birthday!</b> <span>{gift.pct === 100 ? 'A ride is on us this week.' : 'A half-price ride is waiting for you this week.'}</span></span></p>}
          {gift && gift.rule !== 'birthday' && <p className="relative mt-2.5 px-1 text-[13px] text-[#E9D48A]"><b translate="no" className="mr-1.5 font-semibold">−{gift.pct} %</b><span>{discountText(gift.rule)}</span></p>}
          {quick.length > 0 && (
            <div className="no-scrollbar relative -mx-3.5 mt-2.5 flex gap-2 overflow-x-auto px-3.5 sm:mx-0 sm:px-0">
              {quick.map(({ key, label, address, Icon }) => (
                <button key={key} onClick={() => goTo(address)} translate="no" className="flex min-h-[44px] shrink-0 items-center gap-2 rounded-full bg-white/15 px-3.5 text-[13px] font-semibold text-white hover:bg-white/25"><Icon size={15} className="text-[#FACC15]" /> <span className="max-w-[150px] truncate">{label}</span></button>
              ))}
            </div>
          )}
        </section>
      )}

      {canBook && <ForecastStrip userId={profile?.id} onLater={() => book('schedule')} />}
      {!work && parcels.coming > 0 && open('parcels') && (
        <button onClick={() => onNavigate('parcels')} className="mb-3.5 flex min-h-[56px] w-full items-center gap-3 rounded-2xl border border-[#E9DDB4] bg-[#FDFBF4] px-4 py-2.5 text-left">
          <Package size={19} strokeWidth={1.8} className="shrink-0 text-[#A8861B]" />
          <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-[#0F172A]">{parcels.coming === 1 ? 'A parcel from abroad is coming to you' : `${parcels.coming} parcels from abroad are coming to you`}</span><span className="block text-xs text-[#5B6B82]">Where it is, and your code</span></span>
          <ChevronRight size={18} className="shrink-0 text-[#A8861B]" />
        </button>
      )}
      {work && canBook && <>
        {open('ride') && <WorkDay userId={profile?.id} start={places.find((p) => p.type === 'work')?.address ?? places.find((p) => p.type === 'home')?.address ?? null} country={content?.country.code ?? 'CM'} onNavigate={onNavigate} />}
        <ServiceGroup title="For your work trips" tabs={workTabs} onOpen={pick} onAll={() => onNavigate('services')} />
      </>}
      <ServiceGroup title={work ? 'For your office' : 'Our services'} tabs={tabs} openKey={shown?.key} onOpen={pick} onAll={() => onNavigate('services')} />
      {work && (<button onClick={() => onNavigate('company')} className="mb-5 flex min-h-[56px] w-full items-center gap-3 rounded-2xl border border-[#ECE8DD] bg-white px-4 py-2.5 text-left">
          <Building2 size={19} strokeWidth={1.8} className="shrink-0 text-[#A8861B]" />
          <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-[#0F172A]">{company?.account.status === 'active' ? <span translate="no">{company.account.name}</span> : 'Company account'}</span><span className="block text-xs text-[#5B6B82]">The company’s name on each receipt, and the list of trips each month</span></span>
          <ChevronRight size={18} className="shrink-0 text-[#5B6B82]" />
        </button>)}
      {work && open('ride') && content && <FinePlaces country={content.country.code} city={profile?.city ?? ''} onNavigate={onNavigate} />}
      {shown && <OfferSheet tab={shown} onClose={() => setShown(null)} />}

      {!work && open('shops') && <NearbyShops onNavigate={onNavigate} />}
      {!work && <Discover userId={profile?.id} onNavigate={onNavigate} />}
      {!work && <ForYou onNavigate={onNavigate} />}

      {viewOpen(content, 'channels') && (
        <button onClick={() => onNavigate('channels')} className="flex min-h-[48px] w-full items-center gap-3 rounded-2xl border border-[#ECE8DD] bg-white px-4 text-left">
          <MessageCircle size={20} className="shrink-0 text-[#128C4A]" />
          <span className="min-w-0 flex-1 text-sm font-semibold text-[#0F172A]">Book with WhatsApp</span>
          <ChevronRight size={18} className="shrink-0 text-[#5B6B82]" />
        </button>
      )}
      {!work && isAbroad() && canBook && <p className="mt-3 text-xs text-[#5B6B82]">Booking for family? On the booking page tap “For me”, then “Someone else”: they get the driver and the PIN by SMS.</p>}
    </>
  );
}
