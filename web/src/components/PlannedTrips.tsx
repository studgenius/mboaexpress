// Cards of the trips booked ahead: when, where, who. Opened, they show everything else.
import { useState } from 'react';
import { CalendarClock, ChevronRight, Star, UserRound } from 'lucide-react';
import { Card, Price } from '@/components/ui';
import { DriverFace } from '@/components/DriverFace';
import { RouteLine } from '@/components/RouteStops';
import { ServiceArt } from '@/components/ServiceArt';
import { TripTools } from '@/components/TripTools';
import { DropPlace } from '@/components/CityRoute';
import { formatXaf } from '@/lib/utils';
import { whenText, type Planned } from '@/lib/planned';

const art = (p: Planned) => (p.vehicle === 'Moto' ? 'moto' : p.service === 'own_car' ? 'steward' : p.service && /^(private|intercity|deluxe)/.test(p.service) ? 'private' : 'taxi') as 'moto' | 'steward' | 'private' | 'taxi';

export function PlannedTrips({ list, onOpen, title = 'Coming up' }: { list: Planned[]; onOpen: (id: string) => void; title?: string }) {
  if (list.length === 0) return null;
  return (
    <section aria-label={title}>
      <h3 className="mb-2 flex items-center gap-2 px-1 text-sm font-semibold text-[#0F172A]"><CalendarClock size={16} className="text-[#A8861B]" /> <span>{title}</span></h3>
      <div className="space-y-2.5">
        {list.map((p) => (
          <Card key={p.id} className="overflow-hidden">
            <button onClick={() => onOpen(p.id)} className="w-full p-4 text-left hover:bg-[#FDFBF4]">
              <span className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-white to-[#F6F3EA] shadow-[0_0_0_1px_#ECE8DD]"><ServiceArt name={art(p)} width={art(p) === 'moto' ? 20 : art(p) === 'steward' ? 18 : 27} /></span>
                <span className="min-w-0 flex-1"><span translate="no" className="block text-[15px] font-semibold text-[#0F172A]">{whenText(p.at)}</span><span className="mt-0.5 block"><RouteLine pickup={p.pickup} destination={p.destination} /></span></span>
                <span className="flex shrink-0 items-center gap-1"><Price text={formatXaf(p.mine ? p.value : p.fare)} /><ChevronRight size={16} className="text-[#A8861B]" /></span>
              </span>
              <span className="mt-3 flex min-h-[44px] items-center gap-3 border-t border-[#F1EEE5] pt-3">
                {p.mine ? <><UserRound size={17} className="shrink-0 text-[#047857]" /><span className="text-[13px] text-[#334155]"><span>Passenger:</span> <b translate="no">{p.passenger || '—'}</b></span></>
                  : p.driver ? <><DriverFace driverId={p.driver.id} name={p.driver.name} size={38} />
                    <span className="min-w-0 flex-1 text-[13px]"><span className="block font-semibold text-[#0F172A]"><span translate="no">{p.driver.name}</span>{p.driver.rating != null && <span translate="no" className="ml-1.5 inline-flex items-center gap-0.5 text-xs font-medium text-[#5B6B82]"><Star size={11} className="fill-[#C9A227] text-[#C9A227]" /> {p.driver.rating.toFixed(1)}</span>}</span><span className="block text-xs text-[#5B6B82]"><span>{p.driver.vehicle ?? p.vehicle}</span>{p.driver.plate && <> · <b translate="no" className="text-[#0F172A]">{p.driver.plate}</b></>}</span></span>
                    <span className="shrink-0 rounded-full bg-[#ECFDF5] px-2.5 py-1 text-[11px] font-semibold text-[#047857]">Confirmed</span></>
                  : <><span className="min-w-0 flex-1 text-[13px] text-[#475569]">Confirmed as soon as a driver accepts. Until then you can change the day and the time.</span><span className="shrink-0 rounded-full border border-[#C9A227] px-2.5 py-1 text-[11px] font-semibold text-[#7A5F0B]">Waiting</span></>}
              </span>
            </button>
            <TripTools className="border-t border-[#F1EEE5] px-4" trip={{ id: p.id, at: p.at, from: p.pickup, to: p.destination, who: p.driver ? `${p.driver.name}${p.driver.plate ? ` · ${p.driver.plate}` : ''}` : null }} />
            {p.city?.to_city && p.status === 'accepted' && <DropPlace bare rideId={p.id} role={p.mine ? 'driver' : 'passenger'} trip={p.city} destination={p.destination} />}
          </Card>
        ))}
      </div>
      <p className="mt-2 px-1 text-xs text-[#5B6B82]">{list[0].mine ? 'We remind you the day before, an hour before, and when it is time to set off.' : 'We remind you the day before and an hour before.'}</p>
    </section>
  );
}

/** For the driver: the next booked trip on one line, the others behind "See all". */
export function NextBooked({ list, onOpen }: { list: Planned[]; onOpen: (id: string) => void }) {
  const [all, setAll] = useState(false);
  if (list.length === 0) return null;
  const next = [...list].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))[0];
  // The passenger proposed a drop-off: never hidden behind the short view.
  const waits = list.some((p) => p.city?.drop_place && !p.city.drop_ok && p.city.drop_by !== 'driver');
  if (all) return <div><PlannedTrips list={list} onOpen={onOpen} title="My booked trips" /><button onClick={() => setAll(false)} className="min-h-[44px] px-1 text-[13px] font-semibold text-[#047857]">Show less</button></div>;
  return (
    <section aria-label="Next booked trip" className="flex items-stretch overflow-hidden rounded-2xl border border-[#ECE8DD] bg-white">
      <button onClick={() => onOpen(next.id)} className="flex min-h-[60px] min-w-0 flex-1 items-center gap-3 px-3.5 py-2 text-left hover:bg-[#FDFBF4]">
        <CalendarClock size={19} strokeWidth={1.8} className="shrink-0 text-[#A8861B]" />
        <span className="min-w-0 flex-1"><span translate="no" className="block truncate text-sm font-semibold text-[#0F172A]">{whenText(next.at)}</span><span translate="no" className="block truncate text-xs text-[#5B6B82]">{next.pickup.split(',')[0]} → {next.destination.split(',')[0]}</span>{waits && <span className="block text-xs font-semibold text-[#B45309]">A drop-off place waits for your answer</span>}</span>
        {list.length === 1 && <ChevronRight size={17} className="shrink-0 text-[#A8861B]" />}
      </button>
      {list.length > 1 && <button onClick={() => setAll(true)} className="shrink-0 border-l border-[#F1EEE5] px-4 text-[13px] font-semibold text-[#047857]">{`See all (${list.length})`}</button>}
    </section>
  );
}
