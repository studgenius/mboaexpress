// Airport transfers and intercity trips: inputs, timing advice and the
// server price. The booking page owns the state; this component only draws
// it and reports changes.
import { Briefcase, Bike, CalendarDays, CarFront, Clock, Plane, PlaneLanding, PlaneTakeoff, Route, Search, Sparkles, UserRound, Users } from 'lucide-react';
import type { Airport } from '@/lib/types';
import { LocationAutocomplete } from '@/components/LocationAutocomplete';

export type SpecialMode = 'airport' | 'intercity';
export type IntercityKind = 'intercity' | 'private_driver';

export interface SpecialQuote { quote_id: string; service_type: string; total: number; capacity: number; expires_at: string }
export interface SpecialInfo { distance_km: number; duration_min: number; is_intercity: boolean }

export const INTERCITY_CITIES = ['Yaoundé', 'Kribi', 'Limbé', 'Buea', 'Edéa', 'Kumba', 'Bafoussam', 'Dschang', 'Bamenda'];

/** "AF 946" -> "AF946"; null when empty; "" when the format is wrong. */
export function cleanFlightNumber(raw: string): string | null {
  const v = raw.replace(/[\s-]/g, '').toUpperCase();
  if (!v) return null;
  return /^[A-Z0-9]{2}\d{1,4}[A-Z]?$/.test(v) ? v : '';
}

const toLocalInput = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
const hhmm = (d: Date) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/**
 * When the driver should be there.
 * Pickup at the airport: landing + time to get out (45 min international,
 * 25 min domestic). Drop-off: arrive 3 h (international) or 1 h 30
 * (domestic) before departure, minus the drive and a 15-minute margin.
 */
export function suggestPickupTime(direction: 'pickup' | 'dropoff', flightTime: string, international: boolean, driveMin: number | null): { at: Date; text: string } | null {
  if (!flightTime) return null;
  const t = new Date(flightTime);
  if (Number.isNaN(t.getTime())) return null;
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

interface Props {
  mode: SpecialMode; setMode: (m: SpecialMode) => void;
  // airport
  direction: 'pickup' | 'dropoff' | null; setDirection: (d: 'pickup' | 'dropoff') => void;
  airports: Airport[]; airportsLoading: boolean; airportSearch: string; setAirportSearch: (s: string) => void;
  selectedAirport: Airport | null; setSelectedAirport: (a: Airport | null) => void;
  flightNumber: string; setFlightNumber: (s: string) => void;
  flightTime: string; setFlightTime: (s: string) => void;
  international: boolean; setInternational: (b: boolean) => void;
  // shared
  pickup: string; setPickup: (s: string) => void;
  destination: string; setDestination: (s: string) => void;
  scheduledTime: string; setScheduledTime: (s: string) => void;
  passengers: number; setPassengers: (n: number) => void;
  luggage: number; setLuggage: (n: number) => void;
  vehicle: string; setVehicle: (v: 'Car' | 'Moto') => void;
  motoAllowed: boolean;
  intercityKind: IntercityKind; setIntercityKind: (k: IntercityKind) => void;
  // price
  info: SpecialInfo | null; quote: SpecialQuote | null; quotesLoading: boolean; quoteError: string;
  formatCurrency: (n: number) => string;
  onNormalRide: () => void; onCoRide: () => void;
}

function Stepper({ label, icon, value, min, max, onChange }: { label: string; icon: React.ReactNode; value: number; min: number; max: number; onChange: (n: number) => void }) {
  return (
    <div className="flex items-center justify-between rounded-xl border border-[#E2E8F0] bg-white p-3">
      <span className="flex items-center gap-2 text-xs font-semibold text-[#334155]">{icon} {label}</span>
      <span className="flex items-center gap-2">
        <button type="button" aria-label={`Fewer ${label}`} onClick={() => onChange(Math.max(min, value - 1))} disabled={value <= min} className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#E2E8F0] text-base disabled:opacity-40">−</button>
        <span className="min-w-[20px] text-center text-sm font-semibold">{value}</span>
        <button type="button" aria-label={`More ${label}`} onClick={() => onChange(Math.min(max, value + 1))} disabled={value >= max} className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#E2E8F0] text-base disabled:opacity-40">+</button>
      </span>
    </div>
  );
}

const pill = (on: boolean) => `flex flex-1 items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-xs font-semibold transition ${on ? 'bg-[#0F172A] text-white' : 'text-[#475569] hover:bg-[#F1F5F9]'}`;
const choice = (on: boolean) => `flex flex-1 flex-col items-center gap-1.5 rounded-2xl border-2 p-4 text-center transition ${on ? 'border-[#0F172A] bg-[#F8FAFC]' : 'border-[#E2E8F0] hover:border-[#CBD5E1]'}`;
const field = 'w-full rounded-xl border border-[#E2E8F0] bg-white p-3 text-sm outline-none focus:border-[#047857] focus:ring-4 focus:ring-[#047857]/10';
const label = 'mb-1.5 block text-[11px] font-semibold uppercase tracking-wide text-[#64748B]';

export function SpecialTripPanel(p: Props) {
  const flight = cleanFlightNumber(p.flightNumber);
  const suggestion = p.mode === 'airport' && p.direction ? suggestPickupTime(p.direction, p.flightTime, p.international, p.info?.duration_min ?? null) : null;
  const sortedAirports = p.airportSearch
    ? p.airports.filter((a) => `${a.name} ${a.city} ${a.iata_code}`.toLowerCase().includes(p.airportSearch.toLowerCase()))
    : p.airports;
  const notIntercity = p.mode === 'intercity' && p.info && !p.info.is_intercity;

  return (
    <div className="space-y-5">
      <div role="tablist" aria-label="Trip type" className="flex rounded-2xl bg-[#F1F5F9] p-1">
        <button role="tab" aria-selected={p.mode === 'airport'} onClick={() => p.setMode('airport')} className={pill(p.mode === 'airport')}><Plane size={15} /> Airport transfer</button>
        <button role="tab" aria-selected={p.mode === 'intercity'} onClick={() => p.setMode('intercity')} className={pill(p.mode === 'intercity')}><Route size={15} /> Intercity</button>
      </div>

      {p.mode === 'airport' ? (
        <>
          <div className="flex gap-3">
            <button type="button" onClick={() => p.setDirection('pickup')} aria-pressed={p.direction === 'pickup'} className={choice(p.direction === 'pickup')}>
              <PlaneLanding size={24} className="text-[#2563EB]" /><span className="text-xs font-semibold">Pick me up at the airport</span><span className="text-[10px] text-[#64748B]">I am landing</span>
            </button>
            <button type="button" onClick={() => p.setDirection('dropoff')} aria-pressed={p.direction === 'dropoff'} className={choice(p.direction === 'dropoff')}>
              <PlaneTakeoff size={24} className="text-[#2563EB]" /><span className="text-xs font-semibold">Take me to the airport</span><span className="text-[10px] text-[#64748B]">I am flying out</span>
            </button>
          </div>

          {p.direction && (
            <div>
              <span className={label}>Airport</span>
              {p.selectedAirport ? (
                <div className="flex items-center justify-between rounded-xl bg-[#EFF6FF] p-3">
                  <span className="flex items-center gap-2 text-sm font-semibold text-[#1D4ED8]"><Plane size={16} /> {p.selectedAirport.name} · {p.selectedAirport.iata_code}</span>
                  <button type="button" onClick={() => p.setSelectedAirport(null)} className="text-xs font-semibold text-[#1D4ED8] hover:underline">Change</button>
                </div>
              ) : (
                <>
                  <div className="relative"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#94A3B8]" /><input value={p.airportSearch} onChange={(e) => p.setAirportSearch(e.target.value)} placeholder="Search by city or code (e.g. DLA)" aria-label="Search airport" className={`${field} pl-9`} /></div>
                  <div className="mt-2 max-h-48 space-y-1.5 overflow-y-auto">
                    {p.airportsLoading ? <p className="p-3 text-xs text-[#64748B]">Loading airports…</p> : sortedAirports.map((a) => (
                      <button key={a.id} type="button" onClick={() => p.setSelectedAirport(a)} className="flex w-full items-center gap-3 rounded-xl border border-[#E2E8F0] p-3 text-left transition hover:border-[#047857] hover:bg-[#F8FAFC]">
                        <span className="flex h-8 w-11 items-center justify-center rounded-lg bg-[#EFF6FF] text-[11px] font-bold text-[#1D4ED8]">{a.iata_code}</span>
                        <span><span className="block text-xs font-semibold">{a.name}</span><span className="block text-[10px] text-[#64748B]">{a.city} · {a.region}</span></span>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {p.direction && p.selectedAirport && (
            <>
              {p.direction === 'pickup'
                ? <LocationAutocomplete label="WHERE TO?" value={p.destination} onChange={p.setDestination} icon="destination" placeholder="Hotel, home, office…" />
                : <LocationAutocomplete label="PICK ME UP AT" value={p.pickup} onChange={p.setPickup} icon="pickup" placeholder="Hotel, home, office…" />}

              <div className="rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                <p className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#0F172A]"><Plane size={16} className="text-[#2563EB]" /> Your flight <span className="text-[11px] font-normal text-[#64748B]">(optional, helps your driver)</span></p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block"><span className={label}>Flight number</span>
                    <input value={p.flightNumber} onChange={(e) => p.setFlightNumber(e.target.value)} placeholder="e.g. AF 946" autoCapitalize="characters" className={`${field} ${flight === '' ? 'border-[#FCA5A5]' : ''}`} />
                    {flight === '' && <span className="mt-1 block text-[11px] text-[#B91C1C]">Use the airline code and number, e.g. AF946 or QC101.</span>}
                  </label>
                  <label className="block"><span className={label}>{p.direction === 'pickup' ? 'Landing time' : 'Departure time'}</span>
                    <input type="datetime-local" value={p.flightTime} onChange={(e) => p.setFlightTime(e.target.value)} min={toLocalInput(new Date())} className={field} />
                  </label>
                </div>
                <div className="mt-3 flex rounded-xl bg-white p-1 ring-1 ring-[#E2E8F0]">
                  <button type="button" onClick={() => p.setInternational(true)} className={pill(p.international)}>International</button>
                  <button type="button" onClick={() => p.setInternational(false)} className={pill(!p.international)}>Domestic</button>
                </div>
                {suggestion && (
                  <div className="mt-3 flex items-start gap-3 rounded-xl bg-white p-3 ring-1 ring-[#E2E8F0]">
                    <Sparkles size={16} className="mt-0.5 shrink-0 text-[#B45309]" />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs text-[#334155]">{suggestion.text}</p>
                      <button type="button" onClick={() => p.setScheduledTime(toLocalInput(suggestion.at))} className="mt-2 rounded-lg bg-[#0F172A] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#1E293B]">Use {hhmm(suggestion.at)} as pickup time</button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </>
      ) : (
        <>
          <LocationAutocomplete label="FROM" value={p.pickup} onChange={p.setPickup} icon="pickup" placeholder="Your address in your city" />
          <div>
            <LocationAutocomplete label="TO" value={p.destination} onChange={p.setDestination} icon="destination" placeholder="Address in the other city" />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {INTERCITY_CITIES.map((c) => (
                <button key={c} type="button" onClick={() => p.setDestination(`${c}, Cameroon`)} className={`rounded-full px-3 py-1 text-[11px] font-semibold transition ${p.destination.startsWith(c) ? 'bg-[#0F172A] text-white' : 'bg-[#F1F5F9] text-[#475569] hover:bg-[#E2E8F0]'}`}>{c}</button>
              ))}
            </div>
          </div>
          <div className="flex gap-3">
            <button type="button" onClick={() => p.setIntercityKind('intercity')} aria-pressed={p.intercityKind === 'intercity'} className={choice(p.intercityKind === 'intercity')}>
              <CarFront size={22} className="text-[#047857]" /><span className="text-xs font-semibold">Private car</span><span className="text-[10px] text-[#64748B]">Direct trip, the car is yours</span>
            </button>
            <button type="button" onClick={() => p.setIntercityKind('private_driver')} aria-pressed={p.intercityKind === 'private_driver'} className={choice(p.intercityKind === 'private_driver')}>
              <UserRound size={22} className="text-[#7C3AED]" /><span className="text-xs font-semibold">Private driver</span><span className="text-[10px] text-[#64748B]">Car and driver at your service</span>
            </button>
          </div>
          <button type="button" onClick={p.onCoRide} className="w-full rounded-xl bg-[#ECFDF5] px-3 py-2.5 text-left text-xs font-semibold text-[#047857] hover:bg-[#D1FAE5]">Prefer to share the trip and pay less? Find a co-ride →</button>
          {notIntercity && (
            <div className="rounded-xl bg-[#FFFBEB] p-3 text-xs text-[#B45309]">
              These two places are in the same city. <button type="button" onClick={p.onNormalRide} className="font-semibold underline">Book a normal ride instead</button>.
            </div>
          )}
        </>
      )}

      {(p.mode === 'intercity' || (p.direction && p.selectedAirport)) && (
        <div className="space-y-3">
          <label className="block"><span className={label}>{p.mode === 'intercity' ? 'Leaving at (required)' : 'Pickup time (leave empty for now)'}</span>
            <span className="relative block"><CalendarDays size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#94A3B8]" />
              <input type="datetime-local" value={p.scheduledTime} onChange={(e) => p.setScheduledTime(e.target.value)} min={toLocalInput(new Date())} className={`${field} pl-9`} />
            </span>
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <Stepper label="Passengers" icon={<Users size={15} />} value={p.passengers} min={1} max={4} onChange={p.setPassengers} />
            <Stepper label="Luggage" icon={<Briefcase size={15} />} value={p.luggage} min={0} max={10} onChange={(n) => { p.setLuggage(n); if (n > 0) p.setVehicle('Car'); }} />
          </div>
          {p.mode === 'airport' && (
            <div className="flex gap-2">
              <button type="button" onClick={() => p.setVehicle('Car')} className={`flex flex-1 items-center justify-center gap-2 rounded-xl border-2 p-3 text-xs font-semibold transition ${p.vehicle === 'Car' ? 'border-[#047857] bg-[#ECFDF5]' : 'border-[#E2E8F0]'}`}><CarFront size={16} /> Car</button>
              {p.motoAllowed && <button type="button" onClick={() => p.setVehicle('Moto')} className={`flex flex-1 items-center justify-center gap-2 rounded-xl border-2 p-3 text-xs font-semibold transition ${p.vehicle === 'Moto' ? 'border-[#047857] bg-[#ECFDF5]' : 'border-[#E2E8F0]'}`}><Bike size={16} /> Moto</button>}
            </div>
          )}
          {p.mode === 'airport' && !p.motoAllowed && <p className="text-[11px] text-[#64748B]">Moto is not offered with luggage, more than one passenger, or long distances.</p>}
        </div>
      )}

      {(p.quotesLoading || p.quote || p.quoteError) && (
        <div className="flex items-center justify-between rounded-2xl bg-[#0F172A] px-4 py-3 text-white">
          {p.quotesLoading ? <span className="text-xs text-[#CBD5E1]">Getting a fixed price…</span>
            : p.quoteError ? <span className="text-xs text-[#FECACA]">{p.quoteError}</span>
            : p.quote && (
              <>
                <span className="text-[11px] text-[#CBD5E1]">
                  <span className="block font-semibold text-white">Fixed price</span>
                  {p.info && <span className="flex items-center gap-1"><Route size={11} /> ~{p.info.distance_km} km · <Clock size={11} /> ~{p.info.duration_min >= 60 ? `${Math.floor(p.info.duration_min / 60)} h ${p.info.duration_min % 60} min` : `${p.info.duration_min} min`}</span>}
                </span>
                <span className="font-display text-2xl font-bold text-[#FACC15]">{p.formatCurrency(p.quote.total)}</span>
              </>
            )}
        </div>
      )}
    </div>
  );
}
