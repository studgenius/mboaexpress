// Everything the app does, by need: go somewhere, get something delivered, send, and look
// after family and work. Only what is open in this country, and shops that really exist.
import { useParcelSides } from '@/lib/parcel-sides';
import { useWorkMode } from '@/lib/mode';
import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { serviceOpen, useContent, type Service } from '@/lib/place';
import { useCoaches } from '@/lib/coaches';
import { useBusAccess } from '@/lib/bus';
import { useRelayRoads } from '@/lib/relay';
import { useMyDiscount } from '@/lib/discount';
import { fold } from '@/lib/trip-shape';
import { translate } from '@/i18n';
import { PageHeader } from '@/components/ui';
import { OfferSheet, type Offer } from '@/components/OfferSheet';
import { FlipCard } from '@/components/FlipCard';
import { ServiceArt, type ArtName } from '@/components/ServiceArt';
import { setBookIntent, type ServiceKey } from '@/components/ServicePicker';
import { viewOpen } from '@/components/ForYou';

interface Tile { key: string; art: ArtName; width: number; label: string; sub: string; /** The back of the card: what it is for, in a sentence or two. */ back: string; go: () => void; tag?: string; /** Words people type for it. */ also?: string }

export function ServicesPage({ onNavigate }: { onNavigate: (v: string) => void }) {
  const { profile } = useAuth();
  const content = useContent(profile?.id);
  const coaches = (useCoaches().companies ?? []).length > 0;
  const lines = useBusAccess('customer', profile?.id);
  const { roads } = useRelayRoads(profile?.id);
  const gift = useMyDiscount(content?.country.code, profile?.id);
  const [shops, setShops] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const parcels = useParcelSides(profile?.id);
  const [work] = useWorkMode();
  useEffect(() => { void supabase.from('shops').select('category').limit(500).then(({ data }) => setShops(new Set(((data ?? []) as { category: string }[]).map((v) => v.category)))); }, []);
  const open = (s: Service) => serviceOpen(content, s);
  const book = (key: ServiceKey) => () => { setBookIntent(key); onNavigate('book'); };
  const only = (list: (Tile | false | undefined)[]) => list.filter((t): t is Tile => Boolean(t));
  const off = gift && gift.pct < 100 ? `−${gift.pct} %` : undefined;
  const [choice, setChoice] = useState<'private' | 'city' | null>(null);
  const cityWays = [
    open('intercity') && { key: 'driver', label: 'With a driver', sub: 'A car and its driver, or a driver for your own car', go: book('intercity') },
    open('coride') && { key: 'pool', label: 'Carpool', sub: 'One seat in a car already going there', go: () => onNavigate('coride') },
    coaches && open('coaches') && { key: 'bus', label: 'Intercity bus', sub: 'The cheapest: times and prices of the agencies', go: () => onNavigate('coaches') },
  ].filter((x): x is Offer => Boolean(x));
  const privateWays: Offer[] = [
    { key: 'private', label: 'Private car', sub: 'With its driver, for one trip', go: book('private') },
    { key: 'deluxe', label: 'Deluxe', sub: 'Our best cars, for members', go: () => onNavigate('deluxe') }];
  // Pro: the work trips, what the office sends, and the company account. Nothing else.
  const pro: { title: string; tiles: Tile[] }[] = [
    { title: 'Work trips', tiles: only([
      open('ride') && { key: 'private', art: 'private', width: 62, label: 'Private car', sub: 'For a meeting, on time', back: 'A car without taxi colours and its driver, at a fixed price. Now, or booked days ahead.', go: book('private'), also: 'voiture privee noire berline chauffeur reunion rendez-vous' },
      open('deluxe') && { key: 'deluxe', art: 'steward', width: 30, label: 'Deluxe', sub: 'Our best cars', back: 'A quiet, private cabin to prepare a meeting or make a call; water and chargers on request. For members.', go: () => onNavigate('deluxe'), also: 'luxe vip premium' },
      open('ride') && { key: 'airport', art: 'plane', width: 44, label: 'Airport', sub: 'Your flight followed', back: 'Give your flight number: the driver comes at the right time, even if the plane is late.', go: () => onNavigate('airport'), also: 'avion vol nsimalen' },
      open('ride') && { key: 'hour', art: 'steward', width: 30, label: 'By the hour', sub: 'The car waits between meetings', back: 'One car for several meetings. You add the stops as you go and pay the time used.', go: book('hourly'), also: 'location chauffeur disposition journee' },
      open('intercity') && { key: 'city', art: 'road', width: 46, label: 'Other cities', sub: 'A car and its driver', back: 'Douala to Yaoundé and back, with one driver who stays with you if you need him for several days.', go: book('intercity'), also: 'voyage mission yaounde kribi bafoussam' },
      roads.length > 0 && { key: 'relay', art: 'border', width: 54, label: 'Border relay', sub: 'Two drivers, one price', back: 'To the other side of the border: a driver takes you to the post, you cross with your papers, another one waits for you.', go: () => onNavigate('relay'), also: 'frontiere pays voisin gabon bitam etranger' },
      open('ride') && { key: 'ride', art: 'taxi', width: 58, label: 'Taxi', sub: 'For a short trip', back: 'A yellow taxi for you alone, now or later, at a fixed price. The receipt is in your history.', tag: off, go: book('ride'), also: 'course cab' },
      open('moto') && { key: 'moto', art: 'moto', width: 42, label: 'Moto', sub: 'When the roads are full', back: 'The fastest in traffic jams. The driver gives you a helmet.', tag: off, go: book('moto'), also: 'bendskin urgent retard' },
    ]) },
    { title: 'For your office', tiles: only([
      open('delivery') && { key: 'send', art: 'parcel', width: 36, label: 'Documents and parcels', sub: 'From office to office', back: 'A contract, a file, a sample: delivered in the city with a code that proves who received it.', go: () => onNavigate('send'), also: 'colis livraison coursier document contrat pli' },
      open('ride') && { key: 'guest', art: 'chat', width: 36, label: 'Client or colleague', sub: 'You book, they travel', back: 'Send a car for a visitor or a member of your team. They get the driver, the plate and the PIN by SMS.', go: book('family'), also: 'visiteur invite collegue equipe' },
      open('errands') && { key: 'moving', art: 'truck', width: 62, label: 'Office move', sub: 'Truck and helpers', back: 'Desks, files, equipment: film the rooms and get a fixed price.', go: () => onNavigate('moving'), also: 'demenagement bureau camion meuble materiel' },
    ]) },
    { title: 'Your company', tiles: only([
      { key: 'company', art: 'office', width: 38, label: 'Company account', sub: 'One statement each month', back: 'A contract signed in the app, trips for your staff and one statement each month.', go: () => onNavigate('company'), also: 'entreprise professionnel contrat releve' },
      { key: 'receipts', art: 'office', width: 38, label: 'Receipts', sub: 'For your expenses', back: 'Each work trip with its receipt, and one file for your accounts.', go: () => onNavigate('history'), also: 'recu facture note de frais comptabilite' },
      viewOpen(content, 'channels') && { key: 'whatsapp', art: 'chat', width: 38, label: 'WhatsApp or SMS', sub: 'Even with little data', back: 'Book by message when the network is weak or without the app.', go: () => onNavigate('channels'), also: 'ussd sans internet' },
    ]) },
  ];
  const groups: { title: string; tiles: Tile[] }[] = work ? pro : [
    // Six ways to move, each one different. What is a choice inside another one (a shared
    // seat, a later time, the carpool, the bus, Deluxe) is offered there, not twice here.
    { title: 'Get around', tiles: only([
      open('ride') && { key: 'ride', art: 'taxi', width: 58, label: 'Taxi', sub: 'Alone, or one seat', back: 'A yellow taxi for you alone, or a seat in a shared taxi for less. Now or later, at a fixed price.', tag: off, go: book('ride'), also: 'course voiture car cab depot shared seat ramassage partage programmer reserver plus tard schedule' },
      open('moto') && { key: 'moto', art: 'moto', width: 42, label: 'Moto', sub: 'Quick through the traffic', back: 'The fastest in traffic jams. The driver gives you a helmet. No suitcase.', tag: off, go: book('moto'), also: 'bendskin bensikin ben skin' },
      open('ride') && { key: 'private', art: 'private', width: 62, label: 'Private car', sub: open('deluxe') ? 'Comfort, or Deluxe' : 'A private car and its driver', back: 'A car without taxi colours, for a meeting, a ceremony or more comfort. Deluxe is for members.', go: open('deluxe') ? () => setChoice('private') : book('private'), also: 'voiture privee noire berline chauffeur confort luxe vip deluxe' },
      open('ride') && { key: 'hour', art: 'steward', width: 30, label: 'By the hour', sub: 'Taxi or car, stops as you go', back: 'One hour to start, your stops on the way, then each minute counts. You pay at the last stop.', go: book('hourly'), also: 'mariage deuil course location chauffeur' },
      open('ride') && { key: 'airport', art: 'plane', width: 44, label: 'Airport', sub: 'Your flight followed', back: 'Give your flight number: the driver comes at the right time, even if the plane is late.', go: () => onNavigate('airport'), also: 'avion vol nsimalen' },
      cityWays.length > 0 && { key: 'city', art: 'road', width: 46, label: 'Other cities', sub: 'Driver, carpool or bus', back: 'One place to compare: a driver with a car, a seat in a car already going there, or the bus.', go: open('intercity') ? book('intercity') : cityWays.length === 1 ? cityWays[0].go : () => setChoice('city'), also: 'voyage village kribi yaounde bafoussam covoiturage carpool occasion bus agence car' },
      roads.length > 0 && { key: 'relay', art: 'border', width: 54, label: 'Border relay', sub: 'Two drivers, one price', back: 'To the other side of the border: a driver takes you to the post, you cross with your papers, another one waits for you.', go: () => onNavigate('relay'), also: 'frontiere pays voisin gabon bitam etranger' },
      lines && open('buses') && { key: 'lines', art: 'bus', width: 54, label: 'Bus lines', sub: 'Buses on the road now', back: 'The lines, the stops and the fares, with the buses moving on the map.', go: () => onNavigate('buses') }]) },
    { title: 'For your loved ones', tiles: only([
      open('ride') && { key: 'senior', art: 'family', width: 42, label: 'Older person', sub: 'Help at the door, no hurry', back: 'Car only. Say what helps: an arm to the door, the front seat, a call instead of a message.', go: book('senior'), also: 'maman papa grand-mere grand-pere personne agee senior ancien' },
      open('ride') && { key: 'teen', art: 'teen', width: 34, label: 'Teenager', sub: '13 to 17, with your agreement', back: 'Car only, from 5 am to 9 pm, inside the city, with an experienced driver. You follow the trip.', go: book('teen'), also: 'ado adolescent enfant ecole lycee college' },
      open('ride') && { key: 'family', art: 'chat', width: 36, label: 'Ride for someone', sub: 'They get the driver by SMS', back: 'You book and pay, near or far. They receive the driver, the plate and the PIN by SMS.', go: book('family'), also: 'parent proche famille ami' },
      open('gifts') && { key: 'gift', art: 'gift', width: 40, label: 'Send credit', sub: 'To a loved one’s wallet', back: 'Credit for rides, market baskets and shops. It cannot be turned into cash.', go: () => onNavigate('wallet'), also: 'credit argent portefeuille cadeau' },
    ]) },
    { title: 'Delivered to you', tiles: only([
      open('errands') && { key: 'market', art: 'market', width: 50, label: 'Market basket', sub: 'A shopper buys your list', back: 'Write, photograph or say your list. You approve the photos and the prices before we buy.', go: () => onNavigate('market'), also: 'marche mokolo sandaga tomate plantain poisson legumes' },
      open('shops') && shops.has('restaurant') && { key: 'food', art: 'plate', width: 50, label: 'Meals', sub: 'Dishes ready to eat', back: 'Dishes of the restaurants open now, cooked for you and brought to your door.', go: () => onNavigate('meals'), also: 'restaurant manger braise ndole eru' },
      open('errands') && { key: 'gas', art: 'gas', width: 42, label: 'Gas and water', sub: 'Refills at your door', back: 'Gas bottles and drinking water at a fixed price. We remind you before you run out.', go: () => onNavigate('essentials'), also: 'bouteille gaz eau tangui' },
      open('shops') && shops.has('bakery') && { key: 'bakery', art: 'bread', width: 46, label: 'Bakery', sub: 'Bread and cakes', back: 'Bread, pastries and birthday cakes of the bakeries near you.', go: () => onNavigate('bakery'), also: 'boulangerie pain gateau' },
      open('shops') && (shops.has('supermarket') || shops.has('grocery')) && { key: 'grocery', art: 'basket', width: 44, label: 'Groceries', sub: 'Shops and supermarkets', back: 'Rice, oil, soap, milk: products with a marked price, from shops and supermarkets.', go: () => onNavigate('groceries'), also: 'supermarche epicerie boutique riz huile savon' },
      open('shops') && shops.has('pharmacy') && { key: 'pharmacy', art: 'pharma', width: 38, label: 'Pharmacy', sub: 'Care and hygiene', back: 'Care, hygiene and baby products. Medicines with a prescription stay at the pharmacy.', go: () => onNavigate('pharmacy'), also: 'pharmacie medicament sante' },
      open('shops') && shops.has('bar') && { key: 'bar', art: 'drinks', width: 36, label: 'Drinks', sub: 'Adults only for alcohol', back: 'Cold drinks and juices. For alcohol, the courier checks an identity document.', go: () => onNavigate('drinks'), also: 'bar biere boisson jus' },
      open('shops') && shops.size > 0 && { key: 'shops', art: 'shops', width: 46, label: 'All shops', sub: 'Everything near you', back: 'All our partner shops in one list, with those that are open now.', go: () => onNavigate('shops'), also: 'boutique commerce' },
    ]) },
    { title: 'Discover', tiles: only([
      open('visits') && { key: 'visits', art: 'road', width: 46, label: 'Guided visits', sub: 'History, with a guide', back: 'Historical places told by an approved guide, alone, with family or in a group. We bring you there and back.', go: () => onNavigate('visits'), also: 'tourisme guide histoire monument musee excursion groupe ecole visite' },
    ]) },
    { title: 'Send and move', tiles: only([
      open('delivery') && { key: 'send', art: 'parcel', width: 36, label: 'Parcel in the city', sub: 'From one door to another', back: 'Give the size and the weight: we advise a moto or a car. The recipient has a code.', go: () => onNavigate('send'), also: 'colis livraison envoyer document' },
      open('errands') && { key: 'moving', art: 'truck', width: 62, label: 'Moving', sub: 'Truck and helpers', back: 'Furniture, a fridge or a whole home. Film the rooms: you get a fixed price.', go: () => onNavigate('moving'), also: 'demenagement camion meuble frigo' },
      open('parcels') && parcels.show && { key: 'abroad', art: 'globe', width: 46, label: 'Parcel from abroad', sub: 'From the diaspora', back: 'Family abroad hands the parcel to a forwarder; we bring it to your door here.', go: () => onNavigate('parcels'), also: 'colis etranger france europe usa diaspora' },
    ]) },
    { title: 'Work and more', tiles: only([
      { key: 'company', art: 'office', width: 38, label: 'Company account', sub: 'Work trips, one statement', back: 'A contract signed in the app, trips for your staff and one statement each month.', go: () => onNavigate('company'), also: 'entreprise professionnel contrat' },
      viewOpen(content, 'channels') && { key: 'whatsapp', art: 'chat', width: 38, label: 'WhatsApp or SMS', sub: 'Even with little data', back: 'Book by message when the network is weak or without the app.', go: () => onNavigate('channels'), also: 'ussd sans internet' },
    ]) },
  ];
  const [turned, setTurned] = useState<string | null>(null);
  // The first card turns once by itself, on the first visit only.
  const [hint] = useState(() => { try { const seen = localStorage.getItem('mbx:cards'); localStorage.setItem('mbx:cards', '1'); return !seen; } catch { return false; } });
  const words = fold(q).split(/\s+/).filter(Boolean);
  const hit = (t: Tile) => words.every((w) => fold(`${t.label} ${translate(t.label)} ${t.sub} ${translate(t.sub)} ${t.also ?? ''}`).includes(w));
  const shown = groups.map((g) => ({ ...g, tiles: words.length ? g.tiles.filter(hit) : g.tiles })).filter((g) => g.tiles.length > 0);
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="Services" subtitle={work ? 'For your work trips and your office.' : 'What do you need today?'} />
      <label className="mbx-line mb-4 flex min-h-[48px] items-center gap-3 rounded-2xl px-4 focus-within:!shadow-[inset_0_0_0_1.5px_#047857]"><Search size={18} className="shrink-0 text-[#047857]" /><input value={q} onChange={(e) => setQ(e.target.value.slice(0, 40))} aria-label="Find a service" placeholder={work ? 'Airport, documents, receipts…' : 'Taxi, gas, bread, parcel…'} className="mbx-bare min-h-[46px] min-w-0 flex-1 bg-transparent text-base outline-none" /></label>
      {shown.length === 0 && <p className="rounded-2xl border border-[#ECE8DD] bg-white p-5 text-center text-sm text-[#5B6B82]">No service with this word. Ask Awa, at the bottom of the screen.</p>}
      {shown.map((g, k) => (
        <section key={g.title} aria-label={g.title} className="mb-6">
          <h3 className="mb-3 flex items-center gap-3 px-1 font-display text-[17px] font-semibold text-[#0F172A]"><span>{g.title}</span><span aria-hidden="true" className="h-px flex-1 bg-gradient-to-r from-[#E9DDB4] to-transparent" /></h3>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
            {g.tiles.map((t, i) => (
              <FlipCard key={t.key} title={t.label} back={t.back} open={turned === t.key} onTurn={(o) => setTurned(o ? t.key : null)} onGo={t.go} hint={hint && k === 0 && i === 0}
                className={g.tiles.length % 2 === 1 && i === g.tiles.length - 1 ? 'col-span-2 sm:col-span-1' : ''}>
                <span className="flex h-[44px] items-end"><ServiceArt name={t.art} width={t.width} /></span>
                <span className="block w-full min-w-0"><span className="flex items-center gap-1.5"><span className="min-w-0 text-[14px] font-semibold leading-tight text-[#0F172A]">{t.label}</span>{t.tag && <span translate="no" className="shrink-0 rounded-full bg-[#B4532A] px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white">{t.tag}</span>}</span><span className="mt-0.5 block text-[12px] leading-tight text-[#5B6B82]">{t.sub}</span></span>
              </FlipCard>
            ))}
          </div>
        </section>
      ))}
      {choice && <OfferSheet tab={choice === 'city' ? { label: 'Other cities', offers: cityWays } : { label: 'Private car', offers: privateWays }} onClose={() => setChoice(null)} />}
    </div>
  );
}
