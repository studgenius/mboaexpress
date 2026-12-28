// What an airport trip or a trip to another city adds under the route: the flight, the
// departure time, and the cars with their fixed price. The booking page recognises the
// trip from the addresses and owns the state; this component only draws it.
import { useState } from 'react';
import { CalendarClock, ChevronDown, ChevronRight, Clock, Plane, Route, Sparkles, UserRound } from 'lucide-react';
import { PlanChoice, type LongPlan } from '@/components/LongTrip';
import { Price } from '@/components/ui';
import { SIZES, type VehicleSize } from '@/lib/vehicle-size';
import { ServiceArt, type ArtName } from '@/components/ServiceArt';
import { isAbroad, showTripTime, toTripInput, tripTime } from '@/lib/abroad';

export type SpecialMode = 'airport' | 'intercity';
/** A car with its driver, a driver for the car of the passenger, or a seat in a car going there. */
export type IntercityKind = 'intercity' | 'own_car' | 'coride';

export interface SpecialQuote { quote_id: string; service_type: string; total: number; capacity: number; expires_at: string }
export interface SpecialInfo { distance_km: number; duration_min: number; is_intercity: boolean }

/** "AF 946" -> "AF946"; null when empty; "" when the format is wrong. */
export function cleanFlightNumber(raw: string): string | null {
  const v = raw.replace(/[\s-]/g, '').toUpperCase();
  if (!v) return null;
  return /^[A-Z0-9]{2}\d{1,4}[A-Z]?$/.test(v) ? v : '';
}

// Every time on this page is a clock in Cameroon.
const toLocalInput = (d: Date) => toTripInput(d);
const hhmm = (d: Date) => showTripTime(d, { hour: '2-digit', minute: '2-digit' });

/**
 * When the driver should be there.
 * Pickup at the airport: landing + time to get out (45 min international,
 * 25 min domestic). Drop-off: arrive 3 h (international) or 1 h 30
 * (domestic) before departure, minus the drive and a 15-minute margin.
 */
export function suggestPickupTime(direction: 'pickup' | 'dropoff', flightTime: string, international: boolean, driveMin: number | null): { at: Date; text: string } | null {
  if (!flightTime) return null;
  const t = tripTime(flightTime);
  if (!t) return null;
  if (direction === 'pickup') {
    const wait = international ? 45 : 25;
    const at = new Date(t.getTime() + wait * 60000);
    return { at, text: `Passengers usually come out about ${wait} min after landing: the driver should be at arrivals by ${hhmm(at)}.` };
  }
  const before = international ? 180 : 90;
  const drive = (driveMin ?? 30) + 15;
  const at = new Date(t.getTime() - (before + drive) * 60000);
  return { at, text: `To reach the airport ${international ? '3 h' : '1 h 30'} before departure (about ${driveMin ?? 30} min drive + 15 min margin), leave at ${hhmm(at)}.` };
}

interface FlightProps {
  direction: 'pickup' | 'dropoff' | null;
  airportName: string;
  /** Left out when only the time matters: on the way to the airport. */
  flightNumber?: string; setFlightNumber?: (s: string) => void;
  flightTime: string; setFlightTime: (s: string) => void;
  international: boolean; setInternational: (b: boolean) => void;
  setScheduledTime: (s: string) => void;
}
interface Props extends FlightProps {
  mode: SpecialMode;
  /** Free wait after landing, in minutes. */
  waitMin: number;
  scheduledTime: string; onChooseTime: () => void;
  /** Back to the normal cars from a transfer. */
  onCar: (kind: 'standard' | 'moto') => void;
  plan: LongPlan; setPlan: (p: LongPlan) => void; /** The size of vehicle for this group. */ size: VehicleSize;
  intercityKind: IntercityKind; setIntercityKind: (k: IntercityKind) => void;
  info: SpecialInfo | null; quotes: Record<string, SpecialQuote>; loading: boolean; error: string;
  /** Seats offered on this road by car owners; left out where carpooling is closed. */
  pool?: { from: number | null; count: number; loading: boolean };
  formatCurrency: (n: number) => string; euros: ((n: number) => string) | null;
}

const field = 'min-h-[46px] w-full rounded-xl border border-[#E2E8F0] bg-white px-3 text-sm outline-none focus:border-[#047857]';
const label = 'mb-1 block text-[12px] font-semibold text-[#475569]';
const half = (on: boolean) => `min-h-[44px] flex-1 rounded-lg px-3 text-[13px] font-semibold transition ${on ? 'bg-[#0F172A] text-white' : 'text-[#475569]'}`;
const hours = (min: number) => (min >= 60 ? `${Math.floor(min / 60)} h ${min % 60 ? `${min % 60} min` : ''}`.trim() : `${min} min`);

/** The flight: its time gives the time to leave, or to be at arrivals. */
export function FlightCard(p: FlightProps & { driveMin: number | null }) {
  const [open, setOpen] = useState(false);
  const flight = cleanFlightNumber(p.flightNumber ?? '');
  const suggestion = p.direction ? suggestPickupTime(p.direction, p.flightTime, p.international, p.driveMin) : null;
  return (
    <div className="rounded-xl border border-[#ECE8DD] bg-[#FDFBF4]">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex min-h-[52px] w-full items-center gap-3 px-3 text-left">
        <Plane size={18} strokeWidth={1.8} className="shrink-0 text-[#A8861B]" />
        <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-[#0F172A]">{p.direction === 'pickup' ? 'Which flight are you landing on?' : 'What time is your flight?'}</span>
          {flight || suggestion ? <span translate="no" className="block text-xs text-[#5B6B82]">{[flight, p.flightTime ? showTripTime(tripTime(p.flightTime) ?? new Date()) : ''].filter(Boolean).join(' · ')}</span> : <span className="block text-xs text-[#5B6B82]">{p.setFlightNumber ? 'Optional, for your driver' : 'We tell you when to leave'}</span>}</span>
        <ChevronDown size={18} className={`shrink-0 text-[#A8861B] transition ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="space-y-3 border-t border-[#ECE8DD] p-3">
          <p translate="no" className="text-xs font-semibold text-[#475569]">{p.airportName}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {p.setFlightNumber && <label className="block min-w-0"><span className={label}>Flight number</span>
              <input value={p.flightNumber} onChange={(e) => p.setFlightNumber?.(e.target.value)} placeholder="e.g. AF 946" autoCapitalize="characters" className={`${field} ${flight === '' ? 'border-[#FCA5A5]' : ''}`} />
              {flight === '' && <span className="mt-1 block text-[12px] text-[#B91C1C]">Use the airline code and number, e.g. AF946 or QC101.</span>}
            </label>}
            <label className="block min-w-0"><span className={label}>{p.direction === 'pickup' ? 'Landing time' : 'Departure time'}</span>
              <input type="datetime-local" value={p.flightTime} onChange={(e) => p.setFlightTime(e.target.value)} min={toLocalInput(new Date())} className={field} />
            </label>
          </div>
          <div className="flex rounded-xl bg-white p-1 ring-1 ring-[#ECE8DD]">
            <button type="button" aria-pressed={p.international} onClick={() => p.setInternational(true)} className={half(p.international)}>International</button>
            <button type="button" aria-pressed={!p.international} onClick={() => p.setInternational(false)} className={half(!p.international)}>Domestic</button>
          </div>
          {suggestion && (
            <div className="flex items-start gap-2.5 rounded-xl bg-white p-3 ring-1 ring-[#ECE8DD]">
              <Sparkles size={16} className="mt-0.5 shrink-0 text-[#A8861B]" />
              <div className="min-w-0 flex-1">
                <p className="text-xs text-[#334155]">{suggestion.text}</p>
                <button type="button" onClick={() => { p.setScheduledTime(toLocalInput(suggestion.at)); setOpen(false); }} className="mt-2 min-h-[44px] rounded-lg bg-[#0F172A] px-3 text-[13px] font-semibold text-white">Use {hhmm(suggestion.at)} as pickup time</button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const AIRPORT_NAME: Record<VehicleSize, string> = { car: 'Airport transfer', big: 'Transfer, large car', van: 'Transfer by van', minibus: 'Transfer by minibus' };
export function SpecialTripPanel(p: Props) {
  const airport = p.mode === 'airport';
  const ride = (key: string, art: ArtName, width: number, name: string, seats: number, note: string, quote: SpecialQuote | undefined, on: boolean, pick: () => void, why?: string | null) => {
    const off = !quote || Boolean(why);
    return (
      <button key={key} type="button" onClick={pick} aria-pressed={on} disabled={off} className={`flex min-h-[62px] w-full items-center gap-3 rounded-xl border px-2.5 py-2 text-left transition ${on && !off ? 'border-[#C9A227] bg-[#FDFBF4] shadow-[0_4px_14px_rgba(201,162,39,0.14)]' : 'border-transparent hover:bg-[#F8FAFC]'} ${off ? 'cursor-not-allowed' : ''}`}>
        <span className={`flex w-[44px] shrink-0 justify-center ${off ? 'opacity-50' : ''}`}><ServiceArt name={art} width={width} /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] font-semibold leading-tight text-[#0F172A]">{name}</span>
          <span className="mt-0.5 block text-xs leading-tight text-[#5B6B82]">{why ? why : <><UserRound size={11} className="-mt-0.5 inline text-[#0F172A]" /><b translate="no" className="font-semibold text-[#0F172A]">{seats}</b> · <span>{note}</span></>}</span>
        </span>
        <span className="shrink-0 text-right">{quote && !why ? <><Price text={p.formatCurrency(quote.total)} />{p.euros && <small translate="no" className="block text-[11px] text-[#5B6B82]">{p.euros(quote.total)}</small>}</> : p.loading ? <span className="text-[12px] text-[#5B6B82]">Getting fare...</span> : null}</span>
      </button>
    );
  };

  return (
    <div className="space-y-1.5">
      {airport ? (
        <FlightCard {...p} driveMin={p.info?.duration_min ?? null} />
      ) : <>
        <PlanChoice plan={p.plan} onChange={p.setPlan} sameDay={!p.info || p.info.duration_min * 2 <= 720} leaving={p.scheduledTime} />
        <button type="button" onClick={p.onChooseTime} className={`flex min-h-[52px] w-full items-center gap-3 rounded-xl border px-3 text-left ${p.scheduledTime ? 'border-[#ECE8DD]' : 'border-[#C9A227] bg-[#FDFBF4]'}`}>
          <CalendarClock size={18} strokeWidth={1.8} className="shrink-0 text-[#A8861B]" />
          <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-[#0F172A]">When do you leave?</span>
            {p.scheduledTime ? <span translate="no" className="block text-[13px] font-semibold text-[#047857]">{showTripTime(tripTime(p.scheduledTime) ?? new Date())}</span> : <span className="block text-xs text-[#5B6B82]">Choose the day and the time</span>}</span>
          <ChevronRight size={18} className="shrink-0 text-[#A8861B]" />
        </button>
      </>}
      {p.scheduledTime && isAbroad() && <p className="text-xs text-[#5B6B82]">Time in Cameroon</p>}

      {p.error ? <p role="status" className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-semibold text-[#B91C1C]">{p.error}</p> : (
        <div className="space-y-1">
          {airport ? <>
            {ride('airport', p.size === 'car' ? 'plane' : SIZES[p.size].art, p.size === 'car' ? 30 : 42, p.size === 'car' ? 'Airport transfer' : AIRPORT_NAME[p.size], p.quotes.airport?.capacity ?? 4, `Follows your flight, waits ${p.waitMin} min`, p.quotes.airport ?? p.quotes.intercity, true, () => undefined)}
            {p.quotes.standard && ride('car', 'taxi', 35, 'Taxi', 4, 'Door to door', p.quotes.standard, false, () => p.onCar('standard'))}
            {p.quotes.moto && ride('moto', 'moto', 25, 'Moto', 1, 'The fastest', p.quotes.moto, false, () => p.onCar('moto'))}
          </> : <>
            {ride('intercity', SIZES[p.size].art, 42, p.size === 'car' ? 'Private driver with car' : SIZES[p.size].name, p.quotes.intercity?.capacity ?? 4, p.size === 'car' ? 'Fuel included' : 'With its driver, fuel included', p.quotes.intercity, p.intercityKind === 'intercity', () => p.setIntercityKind('intercity'))}
            {ride('own_car', 'steward', 27, 'Private driver', 8, 'Drives your car, fuel paid by you', p.quotes.own_car, p.intercityKind === 'own_car', () => p.setIntercityKind('own_car'))}
            {p.pool && (
              <button type="button" onClick={() => p.setIntercityKind('coride')} aria-pressed={p.intercityKind === 'coride'} className={`flex min-h-[62px] w-full items-center gap-3 rounded-xl border px-2.5 py-2 text-left transition ${p.intercityKind === 'coride' ? 'border-[#C9A227] bg-[#FDFBF4] shadow-[0_4px_14px_rgba(201,162,39,0.14)]' : 'border-transparent hover:bg-[#F8FAFC]'}`}>
                <span className="flex w-[44px] shrink-0 justify-center"><ServiceArt name="pool" width={39} /></span>
                <span className="min-w-0 flex-1"><span className="block text-[14px] font-semibold leading-tight text-[#0F172A]">Carpool</span>
                  <span className="mt-0.5 block text-xs leading-tight text-[#5B6B82]">{p.pool.count > 0 ? (p.pool.count === 1 ? '1 car on this road' : `${p.pool.count} cars on this road`) : p.pool.loading ? 'Looking for cars…' : 'A seat in a car going there'}</span></span>
                <span className="shrink-0 text-right">{p.pool.from != null ? <><Price text={p.formatCurrency(p.pool.from)} /><small className="block text-[11px] text-[#5B6B82]">per seat</small></> : p.pool.loading ? null : <span className="text-[12px] text-[#5B6B82]">None yet</span>}</span>
              </button>
            )}
          </>}
        </div>
      )}
      {p.info && !p.error && <p className="flex items-center gap-1.5 px-1 text-xs text-[#5B6B82]"><Route size={13} className="text-[#047857]" /><span translate="no">~{p.info.distance_km} km</span><Clock size={13} className="ml-1.5 text-[#047857]" /><span translate="no">~{hours(p.info.duration_min)}</span></p>}
    </div>
  );
}
