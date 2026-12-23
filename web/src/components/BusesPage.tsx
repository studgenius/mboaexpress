// Buses and minibuses on fixed lines: find a line, its fare, its stops and the
// buses on the road now. Fares are paid on board; nothing is booked here.
import { useMemo, useState } from 'react';
import { ArrowLeftRight, BusFront, ChevronLeft, ChevronRight, Info, LocateFixed, Search, WifiOff } from 'lucide-react';
import { Card, EmptyState, PageHeader, SectionHeader, Spinner } from '@/components/ui';
import { LiveMap } from '@/components/LiveMap';
import { useBusNetwork, useLiveBuses, type BusLine, type LiveBus, type Seats } from '@/lib/bus';
import { nearestStop, nextBus } from '@/lib/bus-times';
import { currencyOf, formatMoney } from '@/lib/money';
import type { LatLng } from '@/lib/geo';

export const SEATS: Record<Seats, { label: string; chip: string }> = {
  free: { label: 'Seats free', chip: 'bg-[#ECFDF5] text-[#047857]' },
  few: { label: 'Few seats', chip: 'bg-[#FFFBEB] text-[#B45309]' },
  full: { label: 'Full', chip: 'bg-[#FEF2F2] text-[#B91C1C]' },
};
const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const Badge = ({ code, big = false }: { code: string; big?: boolean }) => (
  <span translate="no" className={`flex shrink-0 items-center justify-center rounded-xl bg-[#1D4ED8] font-display font-bold text-white ${big ? 'h-14 min-w-14 px-2 text-2xl' : 'h-11 min-w-11 px-1.5 text-lg'}`}>{code}</span>
);

/** "EC$2.50" or "EC$2.50 – EC$6.00"; null when the team has not confirmed today's fares. */
function fareRange(l: BusLine): string | null {
  const f = l.stops.map((s) => s.fare).filter((v): v is number => v !== null);
  if (!l.fares_ok || f.length === 0) return null;
  const cur = currencyOf(l.currency), a = Math.min(...f), b = Math.max(...f);
  return a === b ? formatMoney(a, cur) : `${formatMoney(a, cur)} – ${formatMoney(b, cur)}`;
}

export function BusesPage() {
  const { lines, offline } = useBusNetwork();
  const { buses, failed } = useLiveBuses();
  const [open, setOpen] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [country, setCountry] = useState<string | null>(null);
  const line = lines?.find((l) => l.id === open);

  if (!lines) return <Spinner />;
  if (line) return <LineView line={line} buses={buses.filter((b) => b.line_id === line.id)} noLive={failed || offline} onBack={() => { setOpen(null); window.scrollTo({ top: 0 }); }} />;

  const countries = [...new Map(lines.map((l) => [l.country, l.country_name]))];
  const words = plain(query).split(/\s+/).filter(Boolean);
  const list = lines.filter((l) => (!country || l.country === country) && words.every((w) => plain(`${l.code} ${l.name} ${l.zone ?? ''} ${l.stops.map((s) => s.name).join(' ')}`).includes(w)));
  return (
    <>
      <PageHeader title="Buses" subtitle="Lines, stops, fares, and the buses on the road now. You pay on board." tone="sky" />
      <div className="mx-auto max-w-3xl">
        {offline && <p className="mb-4 flex items-center gap-2 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-4 py-2.5 text-xs font-semibold text-[#B45309]"><WifiOff size={14} className="shrink-0" /> <span>No connection: saved lines are shown, without live buses.</span></p>}
        <label className="mb-4 flex min-h-[52px] items-center gap-3 rounded-2xl border border-[#E2E8F0] bg-white px-4 shadow-sm focus-within:border-[#1D4ED8]">
          <Search size={18} className="shrink-0 text-[#94A3B8]" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search a line or a stop" placeholder="Where to? A stop or a line number" className="min-w-0 flex-1 bg-transparent py-3 text-base outline-none sm:text-sm" />
        </label>
        {countries.length > 1 && (
          <div className="mb-4 flex flex-wrap gap-2">
            {[[null, 'All'] as const, ...countries].map(([code, name]) => (
              <button key={code ?? 'all'} onClick={() => setCountry(code)} aria-pressed={country === code} className={`min-h-[40px] rounded-full px-4 text-xs font-semibold ${country === code ? 'bg-[#0F172A] text-white' : 'border border-[#E2E8F0] bg-white text-[#475569]'}`}>{name}</button>
            ))}
          </div>
        )}
        {list.length === 0 ? <Card><EmptyState icon={<BusFront size={22} />} title={query ? 'No line found' : 'No bus lines yet'} subtitle={query ? 'Try the name of a town or a line number.' : 'They appear here once they are confirmed.'} /></Card> : (
          <Card className="divide-y divide-[#F1F5F9]">
            {list.map((l) => {
              const here = buses.filter((b) => b.line_id === l.id), running = here.filter((b) => !b.demo).length;
              const fare = fareRange(l);
              return (
                <button key={l.id} onClick={() => { setOpen(l.id); window.scrollTo({ top: 0 }); }} className="group flex w-full items-center gap-3.5 px-4 py-3.5 text-left hover:bg-[#F8FAFC] sm:px-5">
                  <Badge code={l.code} />
                  <span className="min-w-0 flex-1">
                    <span translate="no" className="block text-sm font-semibold text-[#0F172A]">{l.name}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-[#64748B]">
                      <span translate="no">{l.stops[0]?.name}</span>
                      {here.length > running && <span className="font-semibold text-[#6D28D9]">Test bus</span>}
                      {running > 0 && <span className="flex items-center gap-1 font-semibold text-[#047857]"><span className="h-1.5 w-1.5 rounded-full bg-[#10B981]" aria-hidden="true" /><span>{running === 1 ? '1 bus now' : `${running} buses now`}</span></span>}
                    </span>
                  </span>
                  <span className="shrink-0 text-right text-xs font-semibold text-[#0F172A]">{fare ? <span translate="no">{fare}</span> : <span className="font-medium text-[#64748B]">Ask the fare</span>}</span>
                  <ChevronRight size={18} className="shrink-0 text-[#CBD5E1] group-hover:text-[#1D4ED8]" />
                </button>
              );
            })}
          </Card>
        )}
      </div>
    </>
  );
}

function LineView({ line, buses, noLive, onBack }: { line: BusLine; buses: LiveBus[]; noLive: boolean; onBack: () => void }) {
  const [direction, setDirection] = useState<0 | 1>(0);
  const [stop, setStop] = useState<number | null>(null);
  const [near, setNear] = useState<string | null>(null);
  const cur = currencyOf(line.currency);
  const last = line.stops.length - 1;
  const order = useMemo(() => { const i = line.stops.map((_, k) => k); return direction ? i.reverse() : i; }, [line, direction]);
  const next = stop === null ? null : nextBus(line.stops, buses, stop, direction);
  const terminus = direction ? 0 : last;
  const fares = line.fares_ok && line.stops.some((s) => s.fare !== null);

  const locate = () => {
    setNear('Looking for your position…');
    navigator.geolocation?.getCurrentPosition((p) => {
      const here: LatLng = { lat: p.coords.latitude, lng: p.coords.longitude };
      const n = nearestStop(line.stops, here);
      if (!n || n.km > 30) { setNear('You are far from this line. Choose a stop in the list.'); return; }
      setStop(n.index); setNear(null);
    }, () => setNear('Location is off. Choose a stop in the list.'), { timeout: 15_000, maximumAge: 60_000 });
  };

  return (
    <div className="mx-auto max-w-3xl">
      <button onClick={onBack} className="mb-3 flex min-h-[44px] items-center gap-1.5 text-sm font-semibold text-[#1D4ED8]"><ChevronLeft size={18} /> All lines</button>
      <div className="mb-4 flex items-center gap-4">
        <Badge code={line.code} big />
        <div className="min-w-0"><h2 translate="no" className="font-display text-xl font-bold text-[#0F172A]">{line.name}</h2><p translate="no" className="text-xs text-[#64748B]">{[line.zone, line.country_name].filter(Boolean).join(' · ')}</p></div>
      </div>

      <Card className="mb-4 overflow-hidden">
        <div className="h-[300px] sm:h-[380px]">
          <LiveMap key={line.id} stops={line.stops} chosenStop={stop} onStop={setStop}
            vehicles={buses.map((b) => ({ lat: b.lat, lng: b.lng, heading: b.heading, kind: 'bus' as const, full: b.seats === 'full', demo: b.demo }))} />
        </div>
        {buses.some((b) => b.demo) && <p className="border-t border-[#EDE9FE] bg-[#F5F3FF] px-4 py-2 text-xs font-semibold text-[#6D28D9]">The purple bus is a test, not a real one.</p>}
        <div className="flex items-center justify-between gap-3 border-t border-[#F1F5F9] px-4 py-3">
          <p className="min-w-0 text-sm"><span className="block text-[11px] text-[#64748B]">Towards</span><b translate="no" className="block text-[#0F172A]">{line.stops[terminus]?.name}</b></p>
          <button onClick={() => setDirection(direction ? 0 : 1)} className="flex min-h-[44px] shrink-0 items-center gap-2 rounded-xl border border-[#E2E8F0] px-3.5 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC]"><ArrowLeftRight size={15} /> Other way</button>
        </div>
      </Card>

      <Card className="mb-4 p-5" >
        <div aria-live="polite">
          {stop === null ? (
            <>
              <p className="text-sm font-semibold text-[#0F172A]">Where do you get on?</p>
              <p className="mt-0.5 text-xs text-[#64748B]">{near ?? 'Choose your stop to see the next bus.'}</p>
              <button onClick={locate} className="mt-3 flex min-h-[44px] items-center gap-2 rounded-xl bg-[#1D4ED8] px-4 text-sm font-semibold text-white"><LocateFixed size={16} /> Nearest stop</button>
            </>
          ) : (
            <>
              <p className="text-[11px] text-[#64748B]">Next bus at</p>
              <p translate="no" className="text-sm font-semibold text-[#0F172A]">{line.stops[stop].name}</p>
              {stop === terminus ? <p className="mt-2 text-sm text-[#475569]">This is the last stop in this direction. Choose the other way.</p>
                : next ? (
                  <div className="mt-2 flex flex-wrap items-center gap-2.5">
                    <p className="font-display text-2xl font-bold text-[#0F172A]">{next.minutes === 0 ? 'At the stop' : `About ${next.minutes} min`}</p>
                    <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${SEATS[next.bus.seats].chip}`}>{SEATS[next.bus.seats].label}</span>
                    {next.bus.demo && <span className="rounded-full bg-[#F5F3FF] px-2.5 py-1 text-[11px] font-bold text-[#6D28D9]">Test bus, not a real one</span>}
                  </div>
                ) : <p className="mt-2 text-sm text-[#475569]">{noLive ? 'Live buses are not available right now.' : 'No bus on the map is coming to this stop. Others may be running without the app.'}</p>}
            </>
          )}
        </div>
      </Card>

      <Card className="mb-4 p-5">
        <SectionHeader title="Stops and fares" />
        <ol className="mt-1">
          {order.map((i, k) => {
            const s = line.stops[i], on = i === stop;
            return (
              <li key={i}>
                <button onClick={() => setStop(on ? null : i)} aria-pressed={on} className={`relative flex min-h-[52px] w-full items-center gap-3.5 rounded-xl px-2 text-left ${on ? 'bg-[#FFF7ED]' : 'hover:bg-[#F8FAFC]'}`}>
                  <span className="relative flex w-5 shrink-0 justify-center self-stretch" aria-hidden="true">
                    <span className={`absolute left-1/2 w-1 -translate-x-1/2 bg-[#1D4ED8] ${k === 0 ? 'bottom-0 top-1/2' : k === last ? 'bottom-1/2 top-0' : 'inset-y-0'}`} />
                    <span className={`relative my-auto h-4 w-4 rounded-full border-[3px] bg-white ${on ? 'border-[#F97316]' : 'border-[#1D4ED8]'}`} />
                  </span>
                  <span translate="no" className="min-w-0 flex-1 text-sm font-medium text-[#0F172A]">{s.name}</span>
                  {fares && direction === 0 && s.fare !== null && <span translate="no" className="shrink-0 text-sm font-semibold text-[#0F172A]">{formatMoney(s.fare, cur)}</span>}
                </button>
              </li>
            );
          })}
        </ol>
        <div className="mt-3 space-y-1.5 border-t border-[#F1F5F9] pt-3 text-xs text-[#64748B]">
          {fares ? <p>{direction === 0 ? <><span>Adult fare from</span> <span translate="no">{line.stops[0]?.name}</span></> : <span>For the way back, ask the fare on board.</span>}</p>
            : <p className="font-semibold text-[#B45309]">The fares of this line are being confirmed. Ask the driver before you get on.</p>}
          {fares && line.holiday_extra > 0 && <p><span>Sundays and public holidays:</span> <span translate="no">+{formatMoney(line.holiday_extra, cur)}</span></p>}
          {line.first_bus && line.last_bus && <p><span>First and last bus:</span> <span translate="no">{line.first_bus} – {line.last_bus}</span></p>}
          {line.every_min ? <p>{`About every ${line.every_min} minutes`}</p> : null}
        </div>
      </Card>
      <p className="flex items-start gap-2 px-1 text-xs text-[#64748B]"><Info size={14} className="mt-0.5 shrink-0" /> <span>Waiting times are estimates, and stops are placed approximately. Buses can also leave when they are full.</span></p>
    </div>
  );
}
