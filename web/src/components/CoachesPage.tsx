// Intercity buses: departures, prices and stations of the companies, and a
// ride to the station or home on arrival. The ticket is bought from the company.
import { useMemo, useState } from 'react';
import { ArrowLeftRight, BusFront, CarFront, ChevronDown, Globe2, Home, Info, MapPin, Phone, WifiOff } from 'lucide-react';
import { Card, EmptyState, PageHeader, Spinner } from '@/components/ui';
import { setBookIntent, setRouteIntent } from '@/components/ServicePicker';
import { useCoaches, type CoachCompany, type CoachService, type CoachStation } from '@/lib/coaches';
import { addDays, addMinutes, dayTrips, pickupFor } from '@/lib/coach-times';
import { rememberCoordinates } from '@/lib/geo';
import { toTripInput } from '@/lib/abroad';
import { currencyOf, formatMoney } from '@/lib/money';

interface Row extends CoachService { company: CoachCompany; a: CoachStation; b: CoachStation }
const hours = (min: number) => `${Math.floor(min / 60)} h${min % 60 ? ` ${String(min % 60).padStart(2, '0')}` : ''}`;
const field = 'min-h-[48px] w-full appearance-none rounded-xl border border-[#E2E8F0] bg-white px-3 text-base font-semibold text-[#0F172A] outline-none focus:border-[#047857] sm:text-sm';

export function CoachesPage({ onNavigate }: { onNavigate: (v: string) => void }) {
  const { companies, offline } = useCoaches();
  const now = toTripInput(new Date()), today = now.slice(0, 10);
  const [from, setFrom] = useState('Douala');
  const [to, setTo] = useState('Yaoundé');
  const [day, setDay] = useState(today);
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);

  const rows = useMemo<Row[]>(() => (companies ?? []).flatMap((company) => company.services.flatMap((s) => {
    const a = company.stations.find((x) => x.id === s.from), b = company.stations.find((x) => x.id === s.to);
    return a && b ? [{ ...s, company, a, b }] : [];
  })), [companies]);
  if (!companies) return <Spinner />;

  const starts = [...new Set(rows.map((r) => r.a.city))].sort();
  const start = starts.includes(from) ? from : starts[0] ?? '';
  const ends = [...new Set(rows.filter((r) => r.a.city === start).map((r) => r.b.city))].sort();
  const end = ends.includes(to) ? to : ends[0] ?? '';
  const trips = dayTrips(rows.filter((r) => r.a.city === start && r.b.city === end), day, now);
  // The next buses first; the companies without published times stay in sight.
  const timed = trips.filter((t) => t.time), later = all ? 0 : Math.max(0, timed.length - 6);
  const shown = later > 0 ? [...timed.slice(0, 6), ...trips.filter((t) => !t.time)] : trips;

  const ride = (company: CoachCompany, station: CoachStation, way: 'to' | 'from', when: string | null) => {
    const label = `${company.name} ${station.name}, ${station.city}`;
    rememberCoordinates(label, { lat: station.lat, lng: station.lng });
    setRouteIntent(way === 'to' ? { destination: label, at: when ?? undefined } : { pickup: label, at: when ?? undefined });
    if (when) setBookIntent('schedule');
    onNavigate('book');
  };

  return (
    <>
      <PageHeader title="Intercity buses" subtitle="Departures and prices of the bus companies, and a ride to the station." tone="emerald" />
      <div className="mx-auto max-w-3xl">
        {offline && <p className="mb-4 flex items-center gap-2 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-4 py-2.5 text-xs font-semibold text-[#B45309]"><WifiOff size={14} className="shrink-0" /> <span>No connection: the last saved departures are shown.</span></p>}
        {rows.length === 0 ? <Card><EmptyState icon={<BusFront size={22} />} title="No departures yet" subtitle="Bus companies appear here once they are confirmed." /></Card> : (
          <>
            <Card className="mb-4 p-4">
              <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-2">
                <label className="min-w-0"><span className="mb-1 block text-[11px] text-[#64748B]">From</span><select translate="no" className={field} value={start} onChange={(e) => setFrom(e.target.value)}>{starts.map((c) => <option key={c}>{c}</option>)}</select></label>
                <button onClick={() => { setFrom(end); setTo(start); setOpen(null); }} aria-label="Swap the two cities" className="flex h-12 w-11 items-center justify-center rounded-xl text-[#047857] hover:bg-[#ECFDF5]"><ArrowLeftRight size={18} /></button>
                <label className="min-w-0"><span className="mb-1 block text-[11px] text-[#64748B]">To</span><select translate="no" className={field} value={end} onChange={(e) => setTo(e.target.value)}>{ends.map((c) => <option key={c}>{c}</option>)}</select></label>
              </div>
              <div className="mt-3 flex gap-2">
                {([[today, 'Today'], [addDays(today, 1), 'Tomorrow']] as const).map(([d, label]) => <button key={d} onClick={() => { setDay(d); setOpen(null); }} aria-pressed={day === d} className={`min-h-[44px] flex-1 rounded-xl text-sm font-semibold ${day === d ? 'bg-[#0F172A] text-white' : 'border border-[#E2E8F0] text-[#475569]'}`}>{label}</button>)}
                <input type="date" aria-label="Another day" value={day} min={today} max={addDays(today, 60)} onChange={(e) => { if (e.target.value >= today) { setDay(e.target.value); setOpen(null); } }} className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-[#E2E8F0] bg-white px-2 text-sm" />
              </div>
            </Card>

            {trips.length === 0 && <Card className="mb-4"><EmptyState icon={<BusFront size={22} />} title="No more departures today" subtitle="Choose tomorrow to see the first buses." /></Card>}
            <ul className="space-y-2.5">
              {shown.map(({ service: r, time }) => {
                const id = `${r.company.id}-${r.from}-${r.class}-${time ?? ''}`, on = open === id, cur = currencyOf(r.company.currency);
                const arrival = time && r.duration_min ? addMinutes(time, r.duration_min) : null;
                const leave = time ? pickupFor(time, now) : null;
                return (
                  <li key={id}>
                    <Card className={on ? 'ring-2 ring-[#047857]' : ''}>
                      <button onClick={() => setOpen(on ? null : id)} aria-expanded={on} className="flex w-full items-center gap-3.5 p-4 text-left">
                        <span className="w-16 shrink-0">{time ? <b translate="no" className="block font-display text-xl text-[#0F172A]">{time.slice(11)}</b> : <span className="block text-xs font-semibold leading-tight text-[#64748B]">Ask the time</span>}</span>
                        <span className="min-w-0 flex-1">
                          <span translate="no" className="block text-sm font-semibold text-[#0F172A]">{r.company.name}</span>
                          <span className="block text-xs text-[#64748B]"><span translate="no">{r.class} · {r.a.name}</span></span>
                        </span>
                        <span className="shrink-0 text-right text-sm font-bold text-[#0F172A]">{r.price ? <span translate="no">{formatMoney(r.price, cur)}</span> : <span className="text-xs font-semibold text-[#64748B]">Ask the price</span>}</span>
                        <ChevronDown size={18} className={`shrink-0 text-[#94A3B8] transition ${on ? 'rotate-180' : ''}`} />
                      </button>
                      {on && (
                        <div className="border-t border-[#F1F5F9] p-4">
                          <ol className="space-y-3 text-sm">
                            {([[r.a, time], [r.b, arrival]] as const).map(([s, t], i) => (
                              <li key={s.id} className="flex items-start gap-2.5">
                                <MapPin size={16} className={`mt-0.5 shrink-0 ${i ? 'text-[#F97316]' : 'text-[#047857]'}`} />
                                <span className="min-w-0"><b translate="no" className="font-semibold">{s.name}, {s.city}</b>{s.hint && <span translate="no" className="block text-xs text-[#64748B]">{s.hint}</span>}
                                  {i === 1 && r.duration_min && <span className="block text-xs text-[#64748B]">{t ? `Arrival around ${t.slice(11)}, after about ${hours(r.duration_min)}` : `About ${hours(r.duration_min)} of road`}</span>}</span>
                              </li>
                            ))}
                          </ol>
                          {r.return_price && <p className="mt-3 text-xs text-[#475569]"><span>Return ticket:</span> <b translate="no">{formatMoney(r.return_price, cur)}</b></p>}
                          <div className="mt-4 grid gap-2 sm:grid-cols-2">
                            <button onClick={() => ride(r.company, r.a, 'to', leave)} className="flex min-h-[52px] items-center justify-center gap-2 rounded-xl bg-[#047857] px-3 text-sm font-semibold text-white"><CarFront size={17} /> <span>{leave ? `Ride to the station at ${leave.slice(11)}` : 'Ride to the station'}</span></button>
                            <button onClick={() => ride(r.company, r.b, 'from', arrival)} className="flex min-h-[52px] items-center justify-center gap-2 rounded-xl border border-[#A7F3D0] px-3 text-sm font-semibold text-[#047857]"><Home size={17} /> <span>Ride home on arrival</span></button>
                          </div>
                          <div className="mt-2 flex flex-wrap gap-2">
                            {r.company.phone && <a href={`tel:${r.company.phone.replace(/\s/g, '')}`} className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl border border-[#E2E8F0] px-3 text-xs font-semibold text-[#334155]"><Phone size={15} /> Call the company</a>}
                            {r.company.website && <a href={r.company.website} target="_blank" rel="noopener noreferrer" className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl border border-[#E2E8F0] px-3 text-xs font-semibold text-[#334155]"><Globe2 size={15} /> Company website</a>}
                          </div>
                          {(!r.a.exact || !r.b.exact) && <p className="mt-3 text-xs text-[#B45309]">The station is placed approximately on the map. Confirm the exact spot with your driver.</p>}
                          {r.company.checked_on && <p className="mt-2 text-[11px] text-[#64748B]"><span>Information read on</span> <span translate="no">{new Date(`${r.company.checked_on}T12:00`).toLocaleDateString()}</span></p>}
                        </div>
                      )}
                    </Card>
                  </li>
                );
              })}
            </ul>
            {later > 0 && <button onClick={() => setAll(true)} className="mt-3 min-h-[48px] w-full rounded-xl border border-[#E2E8F0] bg-white text-sm font-semibold text-[#047857]">{`Show ${later} later departures`}</button>}
            <p className="mt-4 flex items-start gap-2 px-1 text-xs text-[#64748B]"><Info size={14} className="mt-0.5 shrink-0" /> <span>Buy your ticket from the company: MboaExpress does not sell it yet. Times and prices come from public information and can change, so call before you leave.</span></p>
          </>
        )}
      </div>
    </>
  );
}
