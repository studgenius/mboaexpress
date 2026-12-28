// Carpool: the cars leaving soon are shown at once, then narrowed by city, day and seats.
// The direction counts: Douala to Kribi never shows a car coming back. Without a car, an
// alert waits for one, and the bus is a tap away.
import { useEffect, useMemo, useState } from 'react';
import { ArrowLeftRight, BellRing, BusFront, Car, ChevronDown, MapPin, Users } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { useCountry } from '@/lib/country-config';
import { showTripTime, toTripInput } from '@/lib/abroad';
import { CITIES, fold } from '@/lib/trip-shape';
import { useKnownPlaces } from '@/lib/places-search';
import { useCoaches } from '@/lib/coaches';
import { serviceOpen, useContent } from '@/lib/place';
import { plainError } from '@/lib/jobs';
import { translate } from '@/i18n';
import { Card, NumberStepper, Price, Spinner } from '@/components/ui';
import { ActionButton } from '@/components/ActionButton';
import { ServiceTop } from '@/components/ServiceTop';
import { DayStrip } from '@/components/DayStrip';
import { CoRideSeats } from '@/components/CoRideSeats';
import { cityOf, findPool, takePoolIntent } from '@/components/Carpool';
import type { CoRide } from '@/lib/types';

const field = 'min-h-[48px] w-full appearance-none rounded-xl border border-[#E6E1D3] bg-white px-3 text-base font-semibold text-[#0F172A] outline-none focus:border-[#047857] sm:text-sm';
const dayOf = (iso: string) => toTripInput(new Date(iso)).slice(0, 10);

export function CoRidePage({ onNavigate }: { onNavigate: (v: string) => void }) {
  const { user } = useAuth();
  const { country, formatCurrency } = useCountry();
  const places = useKnownPlaces();
  const content = useContent(user?.id);
  const coaches = useCoaches().companies ?? [];
  const [asked] = useState(takePoolIntent);
  const [all, setAll] = useState<CoRide[] | null>(null);
  const [from, setFrom] = useState(asked?.pickup ?? '');
  const [to, setTo] = useState(asked?.destination ?? '');
  const [day, setDay] = useState('');
  const [seats, setSeats] = useState(Math.max(1, Math.min(6, asked?.seats ?? 1)));
  const [open, setOpen] = useState<string | null>(asked?.id ?? null);
  const pays = country.payment_methods.filter((m) => !/card|wallet|carte/i.test(m));
  const [pay, setPay] = useState('Cash');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [version, setVersion] = useState(0);
  const [alerts, setAlerts] = useState<{ from_city: string; to_city: string }[]>([]);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    let live = true;
    const load = () => void supabase.from('corides').select('*').eq('status', 'open').gt('departure_time', new Date().toISOString()).order('departure_time').limit(300).then(({ data }) => { if (live) setAll((old) => (data as CoRide[] | null) ?? old ?? []); });
    load();
    // Seats go while the page stays open.
    const seen = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', seen);
    return () => { live = false; document.removeEventListener('visibilitychange', seen); };
  }, [version]);
  useEffect(() => { void supabase.from('coride_alerts').select('from_city, to_city').then(({ data }) => setAlerts((data as { from_city: string; to_city: string }[]) ?? [])); }, []);

  const offers = useMemo(() => (all ?? []).filter((r) => r.owner_id !== user?.id), [all, user?.id]);
  const cities = useMemo(() => {
    const out = new Map<string, string>();
    for (const c of [...CITIES, ...offers.flatMap((r) => [cityOf(r.pickup, places), cityOf(r.destination, places)]), from, to]) if (c && !out.has(fold(c))) out.set(fold(c), c);
    return [...out.values()].sort((a, b) => a.localeCompare(b));
  }, [offers, places, from, to]);
  const found = findPool(offers, { from, to, day, seats }, places, dayOf);
  const shown = showAll ? found : found.slice(0, 12);
  const same = (a: string, b: string) => fold(a).replace(/[^a-z0-9]+/g, ' ').trim() === b;
  const waiting = alerts.some((a) => same(from, a.from_city) && same(to, a.to_city));
  const busToo = serviceOpen(content, 'coaches') && coaches.some((c) => c.services.some((s) => { const a = c.stations.find((x) => x.id === s.from), b = c.stations.find((x) => x.id === s.to); return a && b && (!from || fold(a.city) === fold(from)) && (!to || fold(b.city) === fold(to)); }));
  if (all === null) return <Spinner />;

  const change = (f: () => void) => { f(); setOpen(null); setMsg(null); setShowAll(false); };
  const setAlert = async (on: boolean) => {
    setBusy(true); setMsg(null);
    const { error } = await supabase.rpc('coride_alert', { p_from: from, p_to: to, p_seats: seats, p_on: on });
    setBusy(false);
    if (error) { setMsg({ ok: false, text: plainError(error.message) }); return; }
    const key = (c: string) => fold(c).replace(/[^a-z0-9]+/g, ' ').trim();
    setAlerts((l) => [...l.filter((a) => !(same(from, a.from_city) && same(to, a.to_city))), ...(on ? [{ from_city: key(from), to_city: key(to) }] : [])]);
  };
  const book = async (r: CoRide) => {
    setBusy(true); setMsg(null);
    const { error } = await supabase.from('coride_bookings').insert({ coride_id: r.id, passenger_id: user?.id, seats_booked: seats, payment_method: pay, status: 'confirmed' });
    setBusy(false);
    setVersion((v) => v + 1);
    if (error) { setMsg({ ok: false, text: /SEATS|CORIDE_CLOSED/.test(error.message) ? 'These seats were just taken. Choose another car.' : plainError(error.message, 'Booking failed') }); return; }
    setOpen(null); setMsg({ ok: true, text: 'Your seat is reserved. The driver has been told.' });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="mx-auto max-w-3xl">
      <ServiceTop art="pool" width={62} title="Carpool" text="Someone already drives to your city and has free seats. You share the cost of the road." steps={['Choose a car', 'Reserve your seats', 'Pay the driver on the day']} />
      {msg?.ok && <p role="status" className="mb-4 rounded-2xl border border-[#A7F3D0] bg-[#F0FDF4] px-4 py-3 text-sm font-semibold text-[#065F46]">{msg.text}</p>}
      <CoRideSeats refresh={version} onChange={() => setVersion((v) => v + 1)} />
      <Card className="mb-4 p-4">
        <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-2">
          <label className="min-w-0"><span className="mb-1 block text-[12px] text-[#5B6B82]">From</span><select className={field} value={from} onChange={(e) => change(() => setFrom(e.target.value))}><option value="">Anywhere</option>{cities.map((c) => <option key={c} value={c} translate="no">{c}</option>)}</select></label>
          <button onClick={() => change(() => { setFrom(to); setTo(from); })} aria-label="Swap the two cities" className="flex h-12 w-11 items-center justify-center rounded-xl text-[#047857]"><ArrowLeftRight size={18} /></button>
          <label className="min-w-0"><span className="mb-1 block text-[12px] text-[#5B6B82]">To</span><select className={field} value={to} onChange={(e) => change(() => setTo(e.target.value))}><option value="">Anywhere</option>{cities.map((c) => <option key={c} value={c} translate="no">{c}</option>)}</select></label>
        </div>
        <div className="mt-4"><DayStrip any value={day} today={toTripInput(new Date()).slice(0, 10)} onChange={(d) => change(() => setDay(d))} /></div>
        <div className="mt-3"><NumberStepper inline label="Seats" icon={<Users size={16} />} value={seats} min={1} max={6} onChange={(n) => setSeats(n)} /></div>
      </Card>

      {found.length > 0 && <h2 className="mb-2.5 px-1 text-sm font-semibold text-[#0F172A]">{!from && !to ? 'Next departures' : found.length === 1 ? '1 car on this road' : `${found.length} cars on this road`}</h2>}
      <ul className="space-y-2.5">
        {shown.map((r) => {
          const on = open === r.id;
          return (
            <li key={r.id}><Card className={on ? 'ring-[1.5px] ring-[#C9A227]' : ''}>
              <button onClick={() => { setOpen(on ? null : r.id); setMsg(null); }} aria-expanded={on} className="flex w-full items-center gap-3 p-4 text-left">
                <span className="min-w-0 flex-1">
                  <span translate="no" className="block text-[12px] font-semibold text-[#7A5F0B]">{showTripTime(r.departure_time)}</span>
                  <span translate="no" className="mt-0.5 block text-[15px] font-semibold leading-tight text-[#0F172A]">{cityOf(r.pickup, places)} → {cityOf(r.destination, places)}</span>
                  <span className="mt-1 flex items-center gap-1 text-xs text-[#5B6B82]"><Users size={12} className="shrink-0" /><span className="shrink-0">{r.available_seats === 1 ? '1 seat left' : `${r.available_seats} seats left`}</span><span aria-hidden>·</span><span translate="no" className="truncate">{r.owner_name}</span></span>
                </span>
                <span className="shrink-0 text-right"><Price text={formatCurrency(r.price_per_seat)} className="text-[15px]" /><span className="block text-[11px] text-[#5B6B82]">per seat</span></span>
                <ChevronDown size={18} className={`shrink-0 text-[#A8861B] transition ${on ? 'rotate-180' : ''}`} />
              </button>
              {on && (
                <div className="border-t border-[#F1EEE5] p-4">
                  <ul className="space-y-2 text-[13px] text-[#475569]">
                    <li className="flex items-start gap-2"><MapPin size={15} className="mt-0.5 shrink-0 text-[#047857]" /><span><span>Meeting point:</span> <b translate="no" className="text-[#0F172A]">{r.pickup}</b></span></li>
                    <li className="flex items-start gap-2"><MapPin size={15} className="mt-0.5 shrink-0 text-[#A8861B]" /><span><span>Drop-off point:</span> <b translate="no" className="text-[#0F172A]">{r.destination}</b></span></li>
                    {r.vehicle_info && <li className="flex items-start gap-2"><Car size={15} className="mt-0.5 shrink-0 text-[#0F172A]" /><span translate="no">{r.vehicle_info}</span></li>}
                  </ul>
                  <p className="mb-1.5 mt-4 text-[12px] font-semibold text-[#475569]">How will you pay the driver on the day?</p>
                  <div role="radiogroup" className="flex flex-wrap gap-2">{pays.map((m) => <button key={m} role="radio" aria-checked={pay === m} data-set={pay === m} onClick={() => setPay(m)} className="mbx-choice min-h-[44px] rounded-full px-4 text-[13px] font-semibold">{m}</button>)}</div>
                  <ActionButton onClick={() => void book(r)} phase={busy ? 'busy' : 'idle'} className="mt-4 w-full"><span>{seats === 1 ? 'Reserve 1 seat' : `Reserve ${seats} seats`}</span> <span translate="no" className="border-l border-white/30 pl-2">{formatCurrency(r.price_per_seat * seats)}</span></ActionButton>
                  <p className="mt-2 text-xs text-[#5B6B82]">Nothing is charged now. You can give the seat back in one tap. Your number is shown to this driver only.</p>
                  {msg && !msg.ok && <p role="alert" className="mt-2 text-xs font-semibold text-[#B91C1C]">{msg.text}</p>}
                </div>
              )}
            </Card></li>
          );
        })}
      </ul>
      {found.length > shown.length && <button onClick={() => setShowAll(true)} className="mbx-line mt-3 min-h-[48px] w-full rounded-2xl text-sm font-semibold text-[#047857]">See all departures</button>}
      {found.length === 0 && (
        <Card className="p-5 text-center"><p className="text-[15px] font-semibold text-[#0F172A]">{day && findPool(offers, { from, to, day: '', seats }, places, dayOf).length > 0 ? 'No car on this day' : 'No car offers seats on this road yet'}</p>
          {day && findPool(offers, { from, to, day: '', seats }, places, dayOf).length > 0 && <button onClick={() => change(() => setDay(''))} className="mt-1 min-h-[44px] px-3 text-[13px] font-semibold text-[#047857] underline">See the other days</button>}</Card>
      )}

      <div className="mt-4 space-y-2.5">
        {from && to && from !== to ? (
          <div className="flex items-center gap-3 rounded-2xl border border-[#E9DDB4] bg-[#FDFBF4] p-3.5">
            <BellRing size={19} className="shrink-0 text-[#A8861B]" />
            <p className="min-w-0 flex-1 text-[13px] text-[#475569]"><b translate="no" className="block text-[#0F172A]">{from} → {to}</b><span>{waiting ? 'We tell you when a car offers seats, for 14 days.' : 'Be told as soon as a car offers seats.'}</span></p>
            <ActionButton look="line" onClick={() => void setAlert(!waiting)} phase={busy && !open ? 'busy' : 'idle'} className="!min-h-[44px] shrink-0 !px-3.5 !text-[13px]">{waiting ? 'Stop' : 'Tell me'}</ActionButton>
          </div>
        ) : found.length === 0 && <p className="px-1 text-[13px] text-[#475569]">Choose the two cities to be told when a car leaves.</p>}
        {msg && !msg.ok && !open && <p role="alert" className="px-1 text-xs font-semibold text-[#B91C1C]">{msg.text}</p>}
        {busToo && <button onClick={() => onNavigate('coaches')} className="flex min-h-[56px] w-full items-center gap-3 rounded-2xl border border-[#ECE8DD] bg-white px-4 text-left text-[13px] font-semibold text-[#0F172A]"><BusFront size={19} className="shrink-0 text-[#047857]" /><span className="flex-1">{translate('See the bus on this road')}</span></button>}
      </div>
    </div>
  );
}
