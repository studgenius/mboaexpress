// The border relay, a service of its own: where from, where to, and one price for both drivers.
import { useEffect, useState } from 'react';
import { ArrowRight, ArrowUpDown, ChevronRight, Loader2, Luggage, Users } from 'lucide-react';
import { Card, NumberStepper } from '@/components/ui';
import { ServiceTop } from '@/components/ServiceTop';
import { LocationAutocomplete } from '@/components/LocationAutocomplete';
import { RelayOffer } from '@/components/Relay';
import { setRouteIntent, takeRouteIntent } from '@/components/ServicePicker';
import { useAuth } from '@/lib/auth';
import { useContent } from '@/lib/place';
import { countryOf, farTown, useRelayRoads, type Relay } from '@/lib/relay';
import { geocodeAddress, type LatLng } from '@/lib/geo';

export function RelayPage({ onNavigate, relay }: { onNavigate: (v: string) => void; relay: Relay | null }) {
  const { profile } = useAuth();
  const content = useContent(profile?.id);
  const { roads, loading } = useRelayRoads(profile?.id);
  const [given] = useState(takeRouteIntent);
  const [from, setFrom] = useState(given?.pickup ?? ''), [to, setTo] = useState(given?.destination ?? '');
  const [people, setPeople] = useState(given?.passengers ?? 1), [bags, setBags] = useState(given?.luggage ?? 0);
  const [ends, setEnds] = useState<{ a: LatLng; z: LatLng } | null>(null), [lost, setLost] = useState(false), [none, setNone] = useState(false), [booked, setBooked] = useState(false);
  const home = content?.country.code ?? 'CM';
  useEffect(() => {
    setEnds(null); setLost(false); setNone(false);
    if (from.trim().length < 3 || to.trim().length < 3) return;
    let live = true;
    const t = window.setTimeout(async () => {
      const find = async (x: string) => (await geocodeAddress(x, countryOf(x, roads, home))) ?? farTown(x, roads);
      const [a, z] = await Promise.all([find(from), find(to)]);
      if (!live) return;
      if (a && z) setEnds({ a, z }); else setLost(true);
    }, 500);
    return () => { live = false; window.clearTimeout(t); };
  }, [from, to, home, roads]);
  // Booked: the trip takes the place of the form as soon as it is read.
  useEffect(() => { if (!booked) return; const t = window.setTimeout(() => setBooked(false), 8000); return () => window.clearTimeout(t); }, [booked]);
  // Already on the road: App shows the trip above, no second booking.
  if (relay) return null;
  if (booked) return <p role="status" className="flex items-center justify-center gap-2 py-10 text-sm text-[#475569]"><Loader2 size={16} className="animate-spin text-[#A8861B]" /> <span>We are asking your two drivers…</span></p>;
  const plain = () => { setRouteIntent({ pickup: from, destination: to }); onNavigate('book'); };
  return (
    <div className="mx-auto max-w-2xl">
      <ServiceTop art="border" width={60} title="Border relay" text="One booking, one price: a driver on each side of the border." steps={['Driver 1 takes you to the border', 'You cross on foot with your papers', 'Driver 2 takes you to the end']} />
      {!loading && roads.length === 0 ? (
        <Card className="p-5 text-center">
          <p className="text-sm font-semibold text-[#0F172A]">No border relay is open today</p>
          <p className="mt-1 text-[13px] text-[#5B6B82]">You can still book the ride to the border post.</p>
          <button onClick={() => onNavigate('borders')} className="mt-4 min-h-[44px] rounded-2xl border border-[#E6E1D3] px-5 text-[13px] font-semibold text-[#334155]">See the border posts</button>
        </Card>
      ) : (<>
        {roads.length > 0 && <div className="no-scrollbar -mx-4 mb-3 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:px-0" role="group" aria-label="Roads open today">
          {roads.map((r) => <button key={r.id} onClick={() => setTo(r.far_town)} aria-pressed={to === r.far_town} className={`flex min-h-[44px] shrink-0 items-center gap-2 rounded-full border px-4 text-[13px] font-semibold ${to === r.far_town ? 'border-[#C9A227] bg-[#FDFBF4] text-[#0F172A]' : 'border-[#E6E1D3] bg-white text-[#334155]'}`}><ArrowRight size={15} className="text-[#A8861B]" /><span translate="no">{r.far_town}</span><span className="font-normal text-[#5B6B82]">{r.far_name}</span>{r.state === 'test' && <span className="rounded-full bg-[#FEF3C7] px-2 py-0.5 text-[11px] text-[#92400E]">Test</span>}</button>)}
        </div>}
        <Card className="mb-3 p-3.5">
          <div className="relative rounded-2xl border border-[#94A3B8] pl-10 pr-12 focus-within:border-[#047857]">
            <span className="absolute left-4 top-[18px] h-2.5 w-2.5 rotate-45 rounded-[3px] bg-[#047857]" /><span className="absolute left-[20.5px] top-[31px] h-[31px] w-px bg-gradient-to-b from-[#047857] to-[#C9A227]" /><span className="absolute left-4 top-[65px] h-2.5 w-2.5 rotate-45 rounded-[3px] bg-[#C9A227]" />
            <LocationAutocomplete compact label="Pickup" value={from} onChange={setFrom} icon="pickup" placeholder="Pickup: district, landmark" excludeValue={to} />
            <div className="border-t border-[#E2E8F0]" />
            <LocationAutocomplete compact label="Destination" value={to} onChange={setTo} icon="destination" placeholder="Where are you going?" excludeValue={from} />
            <button onMouseDown={(e) => e.preventDefault()} onClick={() => { setFrom(to); setTo(from); }} disabled={!from && !to} aria-label="Swap the two addresses" className="mbx-line absolute right-1 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full text-[#A8861B] disabled:opacity-50"><ArrowUpDown size={17} /></button>
          </div>
          <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
            <NumberStepper compact inline label="Passengers" value={people} min={1} max={4} onChange={setPeople} icon={<Users size={16} className="text-[#A8861B]" />} />
            <NumberStepper compact inline label="Suitcases" value={bags} min={0} max={10} onChange={setBags} icon={<Luggage size={16} className="text-[#A8861B]" />} />
          </div>
        </Card>
        {lost && <p role="alert" className="mb-3 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-3 text-[13px] text-[#854D0E]">We do not find one of these places. Choose it from the list.</p>}
        {ends && <RelayOffer from={ends.a} to={ends.z} pickup={from} destination={to} passengers={people} luggage={bags} when={given?.at} balance={profile?.wallet_balance ?? 0} onNone={setNone} onBooked={() => { setBooked(true); window.scrollTo({ top: 0 }); }} onTopUp={() => onNavigate('wallet')} />}
        {none && <Card className="mb-3 p-4">
          <p className="text-sm font-semibold text-[#0F172A]">No relay for these two places</p>
          <p className="mt-1 text-[13px] text-[#5B6B82]">The relay links two sides of an open border. For a trip inside one country, an ordinary ride is simpler.</p>
          <button onClick={plain} className="mt-3 min-h-[44px] w-full rounded-2xl border border-[#E6E1D3] px-4 text-[13px] font-semibold text-[#334155]">See the ordinary rides</button>
        </Card>}
        <button onClick={() => onNavigate('borders')} className="flex min-h-[48px] w-full items-center justify-between gap-3 px-1 text-left text-[13px] font-semibold text-[#047857]"><span>All the border posts and their papers</span><ChevronRight size={17} className="shrink-0 text-[#A8861B]" /></button>
      </>)}
    </div>
  );
}
