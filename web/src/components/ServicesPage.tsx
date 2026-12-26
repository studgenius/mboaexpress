// Everything the app does, by need: go somewhere, get something delivered, send, and look
// after family and work. Only what is open in this country, and shops that really exist.
import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { serviceOpen, useContent, type Service } from '@/lib/place';
import { useCoaches } from '@/lib/coaches';
import { useBusAccess } from '@/lib/bus';
import { useMyDiscount } from '@/lib/discount';
import { fold } from '@/lib/trip-shape';
import { translate } from '@/i18n';
import { PageHeader } from '@/components/ui';
import { ServiceArt, type ArtName } from '@/components/ServiceArt';
import { setBookIntent, type ServiceKey } from '@/components/ServicePicker';
import { viewOpen } from '@/components/ForYou';

interface Tile { key: string; art: ArtName; width: number; label: string; sub: string; go: () => void; tag?: string; /** Words people type for it. */ also?: string }

export function ServicesPage({ onNavigate }: { onNavigate: (v: string) => void }) {
  const { profile } = useAuth();
  const content = useContent(profile?.id);
  const coaches = (useCoaches().companies ?? []).length > 0;
  const lines = useBusAccess('customer', profile?.id);
  const gift = useMyDiscount(content?.country.code, profile?.id);
  const [shops, setShops] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  useEffect(() => { void supabase.from('vendors').select('category').eq('status', 'active').limit(500).then(({ data }) => setShops(new Set(((data ?? []) as { category: string }[]).map((v) => v.category)))); }, []);
  const open = (s: Service) => serviceOpen(content, s);
  const book = (key: ServiceKey) => () => { setBookIntent(key); onNavigate('book'); };
  const keep = (k: string, v: string) => { try { sessionStorage.setItem(k, v); } catch { /* storage unavailable */ } };
  const errand = (kind: string) => () => { keep('mbx:errand', kind); onNavigate('errands'); };
  const shop = (cat: string) => () => { keep('mbx:shop', cat); onNavigate('shops'); };
  const only = (list: (Tile | false | undefined)[]) => list.filter((t): t is Tile => Boolean(t));
  const off = gift ? `−${gift.pct} %` : undefined;
  const groups: { title: string; tiles: Tile[] }[] = [
    { title: 'Get around', tiles: only([
      open('ride') && { key: 'ride', art: 'taxi', width: 58, label: 'Taxi', sub: 'Door to door, fixed price', tag: off, go: book('ride'), also: 'course voiture car cab depot' },
      open('moto') && { key: 'moto', art: 'moto', width: 42, label: 'Moto', sub: 'Quick through the traffic', tag: off, go: book('moto'), also: 'bendskin bensikin ben skin' },
      open('coride') && { key: 'shared', art: 'taxi', width: 46, label: 'Shared taxi', sub: 'One seat', go: book('shared'), also: 'ramassage taxi partage' },
      open('ride') && { key: 'later', art: 'calendar', width: 38, label: 'Schedule', sub: 'Hours or days ahead', go: book('schedule'), also: 'programmer reserver plus tard' },
      open('ride') && { key: 'airport', art: 'plane', width: 44, label: 'Airport', sub: 'Your flight followed', go: book('airport'), also: 'avion vol nsimalen' },
      open('intercity') && { key: 'city', art: 'road', width: 44, label: 'Another city', sub: 'Driver, car or carpool', go: book('intercity'), also: 'voyage village kribi yaounde bafoussam' },
      open('coride') && { key: 'pool', art: 'pool', width: 46, label: 'Carpool', sub: 'A seat between cities', go: () => onNavigate('coride'), also: 'covoiturage occasion' },
      coaches && open('coaches') && { key: 'bus', art: 'bus', width: 50, label: 'Intercity bus', sub: 'Agencies and departures', go: () => onNavigate('coaches'), also: 'agence voyage car' },
      lines && open('buses') && { key: 'lines', art: 'bus', width: 50, label: 'Bus lines', sub: 'Buses on the road now', go: () => onNavigate('buses') },
      open('ride') && { key: 'hour', art: 'steward', width: 28, label: 'By the hour', sub: 'Weddings, errands, visits', go: book('hourly'), also: 'mariage deuil course location chauffeur' },
      open('deluxe') && { key: 'deluxe', art: 'private', width: 54, label: 'Deluxe', sub: 'For members', go: () => onNavigate('deluxe'), also: 'luxe vip' }]) },
    { title: 'Delivered to you', tiles: only([
      open('errands') && { key: 'market', art: 'market', width: 48, label: 'Market basket', sub: 'A shopper buys your list', go: errand('market'), also: 'marche mokolo sandaga tomate plantain poisson legumes' },
      open('shops') && shops.has('restaurant') && { key: 'food', art: 'plate', width: 50, label: 'Meals', sub: 'Ndolè, grilled fish, poulet DG', go: shop('restaurant'), also: 'restaurant manger braise ndole eru' },
      open('errands') && { key: 'gas', art: 'gas', width: 40, label: 'Gas and water', sub: 'Refills at your door', go: errand('essentials'), also: 'bouteille gaz eau tangui' },
      open('shops') && (shops.has('supermarket') || shops.has('grocery')) && { key: 'grocery', art: 'basket', width: 42, label: 'Groceries', sub: 'Shops and supermarkets', go: shop(shops.has('supermarket') ? 'supermarket' : 'grocery'), also: 'supermarche epicerie boutique riz huile savon' },
      open('shops') && shops.has('bakery') && { key: 'bakery', art: 'bread', width: 46, label: 'Bakery', sub: 'Bread and cakes', go: shop('bakery'), also: 'boulangerie pain gateau' },
      open('shops') && shops.has('pharmacy') && { key: 'pharmacy', art: 'pharma', width: 38, label: 'Pharmacy', sub: 'Care and hygiene', go: shop('pharmacy'), also: 'pharmacie medicament sante' },
      open('shops') && shops.has('bar') && { key: 'bar', art: 'drinks', width: 36, label: 'Drinks', sub: 'Adults only for alcohol', go: shop('bar'), also: 'bar biere boisson jus' },
      open('shops') && shops.size > 0 && { key: 'shops', art: 'shops', width: 44, label: 'All shops', sub: 'Near you', go: shop('all'), also: 'boutique commerce' }]) },
    { title: 'Send and move', tiles: only([
      open('delivery') && { key: 'send', art: 'parcel', width: 36, label: 'Parcel in the city', sub: 'We advise moto or car', go: book('delivery'), also: 'colis livraison envoyer document' },
      open('parcels') && { key: 'abroad', art: 'globe', width: 46, label: 'Parcel from abroad', sub: 'From the diaspora', go: () => onNavigate('parcels'), also: 'colis etranger france europe usa diaspora' },
      open('errands') && { key: 'moving', art: 'van', width: 52, label: 'Moving', sub: 'Truck and helpers', go: errand('moving'), also: 'demenagement camion meuble frigo' }]) },
    { title: 'Family and work', tiles: only([
      open('ride') && { key: 'family', art: 'family', width: 40, label: 'Ride for a relative', sub: 'They get the driver by SMS', go: book('family'), also: 'maman parent proche famille enfant' },
      open('gifts') && { key: 'gift', art: 'gift', width: 40, label: 'Send credit', sub: 'To a loved one’s wallet', go: () => onNavigate('wallet'), also: 'credit argent portefeuille cadeau' },
      { key: 'company', art: 'office', width: 38, label: 'Company account', sub: 'Work trips, one statement', go: () => onNavigate('company'), also: 'entreprise professionnel contrat' },
      viewOpen(content, 'channels') && { key: 'whatsapp', art: 'chat', width: 38, label: 'WhatsApp or SMS', sub: 'Even with little data', go: () => onNavigate('channels'), also: 'ussd sans internet' }]) },
  ];
  const words = fold(q).split(/\s+/).filter(Boolean);
  const hit = (t: Tile) => words.every((w) => fold(`${t.label} ${translate(t.label)} ${t.sub} ${translate(t.sub)} ${t.also ?? ''}`).includes(w));
  const shown = groups.map((g) => ({ ...g, tiles: words.length ? g.tiles.filter(hit) : g.tiles })).filter((g) => g.tiles.length > 0);
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="Services" subtitle="What do you need today?" />
      <label className="mbx-line mb-4 flex min-h-[48px] items-center gap-3 rounded-2xl px-4 focus-within:!shadow-[inset_0_0_0_1.5px_#047857]"><Search size={18} className="shrink-0 text-[#047857]" /><input value={q} onChange={(e) => setQ(e.target.value.slice(0, 40))} aria-label="Find a service" placeholder="Taxi, gas, bread, parcel…" className="mbx-bare min-h-[46px] min-w-0 flex-1 bg-transparent text-base outline-none" /></label>
      {shown.length === 0 && <p className="rounded-2xl border border-[#ECE8DD] bg-white p-5 text-center text-sm text-[#5B6B82]">No service with this word. Ask Awa, at the bottom of the screen.</p>}
      {shown.map((g) => {
        // The first two are what people open most: wider, with a drawing that has room.
        const n = g.tiles.length, wide = words.length || n === 3 ? 0 : 2, rest = (n - wide) % 3;
        return (
          <section key={g.title} aria-label={g.title} className="mb-6">
            <h3 className="mb-3 flex items-center gap-3 px-1 font-display text-[17px] font-semibold text-[#0F172A]"><span>{g.title}</span><span aria-hidden="true" className="h-px flex-1 bg-gradient-to-r from-[#E9DDB4] to-transparent" /></h3>
            <div className="grid grid-cols-6 gap-2.5">
              {g.tiles.map((t, i) => {
                // No hole at the end of a group: the last ones stretch.
                const last = i >= n - rest, big = i < wide || last;
                return (
                  <button key={t.key} onClick={t.go} className={`relative flex min-w-0 rounded-2xl border border-[#ECE8DD] bg-gradient-to-b from-white to-[#FBF9F2] shadow-[0_3px_12px_rgba(15,23,42,0.04)] hover:border-[#C9A227] ${big ? `${last && rest === 1 ? 'col-span-6' : 'col-span-3'} min-h-[88px] flex-row items-center gap-2.5 p-3 text-left` : 'col-span-2 min-h-[112px] flex-col items-center justify-start gap-2 px-1.5 pb-2.5 pt-3.5 text-center'}`}>
                    <span className={`flex shrink-0 items-center justify-center ${big ? 'w-[50px]' : 'h-[42px]'}`}><ServiceArt name={t.art} width={Math.round(t.width * (big ? 0.86 : 0.92))} /></span>
                    <span className={`min-w-0 ${big ? 'flex-1' : 'w-full'}`}><span className={`block font-semibold leading-tight text-[#0F172A] ${big ? 'text-[14px]' : 'text-[12.5px]'}`}>{t.label}</span><span className={`mt-0.5 block text-[11px] leading-tight text-[#5B6B82] ${big ? '' : 'line-clamp-2'}`}>{t.sub}</span></span>
                    {t.tag && <span translate="no" className="absolute -top-2 right-3 rounded-full bg-[#B4532A] px-2 py-0.5 text-[11px] font-semibold text-white">{t.tag}</span>}
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
