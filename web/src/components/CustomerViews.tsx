import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { BusFront, Bike, CarFront, Smartphone, ShieldCheck, Map, Search, Clock3, Users, CheckCircle2, Route, Clock, Plane, Package, UserRound, Briefcase, ChevronRight, PlaneTakeoff, PlaneLanding, MapPin, ArrowRight, ArrowLeftRight, CalendarDays, Repeat, Shield, Building2, Sparkles, Wand2, TrendingUp, AlertTriangle, Home, Check, MessageCircle, X, ChevronDown, Crown, Archive, Download, ShoppingBasket, Store } from 'lucide-react';
import { buildJourneyInsights, type VehicleClass } from '@/lib/predictions';
import { LogoMark } from '@/components/Logo';
import { JourneyInsightsPanel } from '@/components/JourneyInsights';
import { GroupFit } from '@/components/VehicleSpace';
import { AskToPay, MyRideRequests } from '@/components/FamilyRide';
import { euros, isAbroad, showTripTime, toTripInput, tripIso, tripTime } from '@/lib/abroad';
import { NO_RIDER, RiderFields, riderOk, type Rider } from '@/components/TripExtras';
import { supabase } from '@/lib/supabase';
import { plainError } from '@/lib/jobs';
import { UnpaidTrip } from '@/components/UnpaidTrip';
import { CoRideSeats } from '@/components/CoRideSeats';
import { useAuth } from '@/lib/auth';
import { useBusAccess } from '@/lib/bus';
import { useCoaches } from '@/lib/coaches';
import { serviceOpen, useContent } from '@/lib/place';
import { ForYou, viewOpen } from '@/components/ForYou';
import { currency, toMajor } from '@/lib/money';
import { useCountry } from '@/lib/country-config';
import { formatXaf, formatRelative, timeUntil } from '@/lib/utils';
import { PageHeader, Card, EmptyState, Spinner, NumberStepper } from '@/components/ui';
import { assessJourney, matchCoRides } from '@/lib/journey-ai';
import type { CoRideMatch } from '@/lib/journey-ai';
import type { RideRequest, CoRide, VehicleType, ServiceType, TripType, Airport, JourneyAssessment } from '@/lib/types';
import { LocationAutocomplete } from '@/components/LocationAutocomplete';
import { SpecialTripPanel, cleanFlightNumber, type SpecialMode, type IntercityKind, type SpecialQuote, type SpecialInfo } from '@/components/SpecialTripPanel';
import { feeFor, loadNoShow, type NoShow } from '@/components/NoShowRules';
import { BookingMap } from '@/components/BookingMap';
import { useSavedPlaces } from '@/lib/use-saved-places';
import { getEligibleRides, type EligibleRide } from '@/lib/services';
import { estimateTrip, geocodeAddress, googleGeocodingEnabled, rememberCoordinates, type LatLng } from '@/lib/geo';
import { connectedMethods, operatorFor, startMobilePayment, type MobileOperator } from '@/lib/payments';
import { ServicePicker, setBookIntent, takeBookIntent, setRouteIntent, takeRouteIntent, type ServiceKey } from '@/components/ServicePicker';
import { DOUALA_CENTER, useNearbyDrivers, type MapVehicle } from '@/lib/live-map';
import { RouteStops, RouteLine, shortRoute } from '@/components/RouteStops';
import { useMembership } from '@/lib/premium';
import { BorderCard, borderPlan, type BorderPlan } from '@/components/Borders';
import { TripDetail, tripStatus } from '@/components/TripDetail';

type Category = 'daily' | 'private_driver' | 'airport' | 'travel_delivery';

const CITY_TRIP_TYPES: { id: TripType; label: string; icon: React.ReactNode }[] = [
  { id: 'one_way', label: 'One-way', icon: <ArrowRight size={16} /> },
  { id: 'round_trip', label: 'Round trip', icon: <ArrowLeftRight size={16} /> },
  { id: 'hourly', label: 'By the hour', icon: <Clock size={16} /> },
  { id: 'full_day', label: 'Full day', icon: <CalendarDays size={16} /> },
];

const INTERCITY_TRIP_TYPES: { id: TripType; label: string; icon: React.ReactNode }[] = [
  { id: 'one_way', label: 'One-way', icon: <ArrowRight size={16} /> },
  { id: 'round_trip', label: 'Round trip', icon: <ArrowLeftRight size={16} /> },
  { id: 'return_later', label: 'Return later', icon: <Repeat size={16} /> },
  { id: 'multi_day', label: 'Multi-day', icon: <CalendarDays size={16} /> },
];

const CARD = 'Bank card (Visa, Mastercard)';
const RIDE_ICONS = { Bike, CarFront, Users, Briefcase };

const TIME_SLOTS = ['05:30', '06:00', '06:30', '07:00', '07:30', '08:00', '08:30', '09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00', '19:00', '20:00', '21:00'];

function paymentDotColor(method: string): string {
  const m = method.toLowerCase();
  if (m.includes('mtn')) return 'bg-[#ffcc00]';
  if (m.includes('orange')) return 'bg-[#ff7900]';
  if (m.includes('wave')) return 'bg-[#1dc4e9]';
  if (m.includes('airtel')) return 'bg-[#e40000]';
  if (m.includes('moov')) return 'bg-[#0a5cb8]';
  if (m.includes('free')) return 'bg-[#c8102e]';
  if (m.includes('wallet')) return 'bg-[#047857]';
  if (m.includes('cash')) return 'bg-[#5a7d5a]';
  return 'bg-[#94A3B8]';
}

function paymentHint(method: string): string {
  const m = method.toLowerCase();
  if (m.includes('wallet')) return 'Pay instantly from your MboaExpress balance';
  if (m.includes('cash')) return 'Pay the driver directly at drop-off';
  if (m.includes('card')) return 'From any country, on the bank’s secure page';
  return 'Approve the charge from your mobile money';
}

function AiJourneyPanel({ assessment, onApply, formatCurrency }: { assessment: JourneyAssessment; onApply: () => void; formatCurrency: (v: number) => string }) {
  return (
    <div className="mb-4 overflow-hidden rounded-2xl border border-[#F1F5F9] bg-gradient-to-br from-[#F1F5F9] to-[#F1F5F9]">
      <div className="flex items-center gap-2.5 bg-[#F1F5F9] px-4 py-2.5">
        <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#0F172A] text-white"><Sparkles size={15} /></div>
        <p className="text-xs font-bold uppercase tracking-wider text-[#0F172A]">Trip check</p>
        <span className="ml-auto rounded-full bg-white px-2 py-0.5 text-[11px] font-bold text-[#0F172A]">{Math.round(assessment.confidence * 100)}% confidence</span>
      </div>
      <div className="p-4">
        <div className="mb-3 flex flex-wrap gap-2">
          <span className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-semibold ${assessment.isIntercity ? 'bg-[#f5ede0] text-[#8a6520]' : 'bg-[#ECFDF5] text-[#047857]'}`}>
            {assessment.isIntercity ? <Route size={13} /> : <Building2 size={13} />}
            {assessment.isIntercity ? 'Intercity journey' : 'City journey'}
          </span>
          <span className="flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1.5 text-[12px] font-semibold text-[#334155]"><Map size={13} /> ~{assessment.estimatedDistanceKm} km</span>
          <span className="flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1.5 text-[12px] font-semibold text-[#334155]"><Clock size={13} /> ~{assessment.estimatedDurationMin} min</span>
          <span className="flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1.5 text-[12px] font-semibold text-[#334155]"><TrendingUp size={13} /> {formatCurrency(assessment.fareRange.min)}–{formatCurrency(assessment.fareRange.max)}</span>
        </div>
        <div className="mb-3 space-y-1.5">
          {assessment.aiReasoning.map((reason, i) => (
            <div key={i} className="flex items-start gap-2 text-[12px] text-[#334155]"><CheckCircle2 size={13} className="mt-0.5 shrink-0 text-[#0F172A]" /><span>{reason}</span></div>
          ))}
        </div>
        {assessment.safetyNotes.length > 0 && (
          <div className="mb-3 rounded-lg bg-[#FFFBEB] p-3">
            {assessment.safetyNotes.map((note, i) => (
              <div key={i} className="flex items-start gap-2 text-[12px] text-[#B45309]"><AlertTriangle size={13} className="mt-0.5 shrink-0" /><span>{note}</span></div>
            ))}
          </div>
        )}
        <button onClick={onApply} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#0F172A] py-2.5 text-xs font-semibold text-white transition hover:bg-[#0F172A]"><Wand2 size={14} /> Apply AI recommendation</button>
      </div>
    </div>
  );
}



export function CustomerHome({ onNavigate }: { onNavigate: (v: string) => void }) {
  const { profile } = useAuth();
  const { places } = useSavedPlaces();
  const firstName = profile?.full_name?.split(' ')[0] ?? 'there';
  const abroad = isAbroad();
  const { active: deluxeMember } = useMembership();
  const lines = useBusAccess('customer', profile?.id);
  const content = useContent(profile?.id);
  const coaches = (useCoaches().companies ?? []).length > 0 && serviceOpen(content, 'coaches');

  const openService = (key: ServiceKey) => {
    if (key === 'coride') { onNavigate('coride'); return; }
    setBookIntent(key);
    onNavigate('book');
  };

  return (
    <>
      <PageHeader title={`Hello, ${firstName} 👋`} subtitle={abroad ? 'Book, order or send credit for your family in Cameroon.' : 'Where are you going today?'} />

      <UnpaidTrip />
      <MyRideRequests onNavigate={onNavigate} />

      {/* Dominant search card */}
      {viewOpen(content, 'book') && <button
        onClick={() => onNavigate('book')}
        className="group mb-7 flex w-full items-center gap-4 rounded-2xl border border-[#E2E8F0] bg-white p-5 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-[#CBD5E1] hover:shadow-md sm:p-6"
      >
        <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-[#FACC15] text-[#0F172A]">
          <Search size={26} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="font-display text-lg font-semibold text-[#0F172A]">{abroad ? 'Book a ride for a loved one' : 'Where are you going?'}</p>
          <p className="mt-0.5 text-xs text-[#5B6B82]">{abroad ? 'You pay by card. They get the driver and the PIN by SMS.' : 'Enter a destination to see available rides'}</p>
        </div>
        <ChevronRight size={22} className="shrink-0 text-[#5B6B82] transition group-hover:translate-x-0.5 group-hover:text-[#047857]" />
      </button>}

      <ForYou onNavigate={onNavigate} />

      {/* Errands and partner shops: the other half of the app */}
      <div className="mb-7 grid gap-3 sm:grid-cols-2">
        {serviceOpen(content, 'errands') && <button onClick={() => onNavigate('errands')} className="group flex items-center gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-[#CBD5E1]">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#047857]"><ShoppingBasket size={20} /></span>
          <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">Errands</span><span className="block text-[12px] text-[#5B6B82]">Market basket, gas and water, moving</span></span>
          <ChevronRight size={18} className="shrink-0 text-[#CBD5E1] transition group-hover:text-[#047857]" />
        </button>}
        {serviceOpen(content, 'shops') && <button onClick={() => onNavigate('shops')} className="group flex items-center gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-[#CBD5E1]">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#047857]"><Store size={20} /></span>
          <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">Shops</span><span className="block text-[12px] text-[#5B6B82]">Bakeries, restaurants, supermarkets near you</span></span>
          <ChevronRight size={18} className="shrink-0 text-[#CBD5E1] transition group-hover:text-[#047857]" />
        </button>}
        {coaches && <button onClick={() => onNavigate('coaches')} className="group flex items-center gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-[#CBD5E1] sm:col-span-2">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#047857]"><BusFront size={20} /></span>
          <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">Intercity buses</span><span className="block text-[12px] text-[#5B6B82]">Departures, prices, and a ride to the station</span></span>
          <ChevronRight size={18} className="shrink-0 text-[#CBD5E1] transition group-hover:text-[#047857]" />
        </button>}
        {lines && serviceOpen(content, 'buses') && (
          <button onClick={() => onNavigate('buses')} className="group flex items-center gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-[#CBD5E1] sm:col-span-2">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#0F172A] text-white"><BusFront size={20} /></span>
            <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">Buses</span><span className="block text-[12px] text-[#5B6B82]">Lines, fares and buses on the road now</span></span>
            <ChevronRight size={18} className="shrink-0 text-[#CBD5E1] transition group-hover:text-[#047857]" />
          </button>
        )}
        {serviceOpen(content, 'parcels') && <button onClick={() => onNavigate('parcels')} className="group flex items-center gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-4 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-[#CBD5E1] sm:col-span-2">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#F1F5F9] text-[#0F172A]"><Package size={20} /></span>
          <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">Parcels from abroad</span><span className="block text-[12px] text-[#5B6B82]">Send to Cameroon, or follow what family sent you</span></span>
          <ChevronRight size={18} className="shrink-0 text-[#CBD5E1] transition group-hover:text-[#047857]" />
        </button>}
      </div>

      {/* Deluxe: only for premium members */}
      {deluxeMember && (
        <button onClick={() => onNavigate('deluxe')} className="group mb-7 flex w-full items-center gap-4 rounded-2xl bg-gradient-to-r from-[#0F172A] to-[#1E293B] p-5 text-left text-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#FACC15] text-[#0F172A]"><Crown size={22} /></span>
          <span className="min-w-0 flex-1">
            <span className="block font-display text-base font-semibold">Book a Deluxe ride</span>
            <span className="block text-xs text-[#CBD5E1]">Chauffeur, luxury vehicle, booked ahead</span>
          </span>
          <ChevronRight size={20} className="shrink-0 text-[#FACC15] transition group-hover:translate-x-0.5" />
        </button>
      )}

      {/* Services, grouped */}
      <div className="mb-7">
        <ServicePicker onSelect={openService} />
      </div>

      {/* Recent places */}
      <div className="mb-7">
        <p className="mb-3 text-xs font-bold uppercase tracking-wider text-[#5B6B82]">Recent places</p>
        {places.length > 0 ? (
          <div className="overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white">
            {places.map((p, i) => (
              <button
                key={p.id}
                onClick={() => { setRouteIntent({ destination: p.address }); onNavigate('book'); }}
                className={`flex w-full items-center gap-3 px-4 py-3.5 text-left transition hover:bg-[#F8FAFC] ${i > 0 ? 'border-t border-[#F1F5F9]' : ''}`}
              >
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#F1F5F9] text-[#047857]">
                  {p.type === 'home' ? <Home size={16} /> : p.type === 'work' ? <Briefcase size={16} /> : <MapPin size={16} />}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-[#0F172A]">{p.label}</p>
                  <p className="truncate text-[12px] text-[#5B6B82]">{p.address}</p>
                </div>
                <ChevronRight size={18} className="shrink-0 text-[#CBD5E1]" />
              </button>
            ))}
          </div>
        ) : (
          <button
            onClick={() => onNavigate('book')}
            className="flex w-full items-center gap-3 rounded-2xl border border-dashed border-[#E2E8F0] bg-[#F8FAFC] px-4 py-5 text-left transition hover:border-[#CBD5E1]"
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white text-[#5B6B82]"><MapPin size={16} /></div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-[#334155]">No recent places yet</p>
              <p className="text-[12px] text-[#5B6B82]">Places you save or book will show up here for quick access.</p>
            </div>
          </button>
        )}
      </div>

      {/* Book with WhatsApp */}
      {viewOpen(content, 'channels') && <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-[#cdead7] bg-[#ECFDF5] p-5">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#25d366] text-white">
          <MessageCircle size={24} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-[#0F172A]">Book with WhatsApp</p>
          <p className="mt-0.5 text-xs text-[#3F6B53]">Book your MboaExpress ride directly through WhatsApp.</p>
        </div>
        <button
          onClick={() => onNavigate('channels')}
          className="min-h-[44px] w-full rounded-xl bg-[#0F172A] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#1E293B] sm:w-auto"
        >
          Continue on WhatsApp
        </button>
      </div>}
    </>
  );
}

export function BookRide({ onNavigate }: { onNavigate: (view: string) => void }) {
  const { user, profile, refreshProfile } = useAuth();
  const { country, formatCurrency } = useCountry();
  const content = useContent();
  const { places, addPlace } = useSavedPlaces();
  const abroad = isAbroad();
  const [category, setCategory] = useState<Category>('daily');
  const [vehicle, setVehicle] = useState<'Car' | 'Moto'>('Car');
  const [luggage, setLuggage] = useState(0);
  const [rider, setRider] = useState<Rider>(() => (abroad ? { ...NO_RIDER, on: true } : NO_RIDER));
  const [motoPro, setMotoPro] = useState(false);
  const [helmetConfirmed, setHelmetConfirmed] = useState(false);
  const [pickup, setPickup] = useState('');
  const [landmark, setLandmark] = useState('');
  const [pickupNote, setPickupNote] = useState('');
  const [showLandmark, setShowLandmark] = useState(false);
  const [destination, setDestination] = useState('');
  // The money a relative sent is in the wallet; from abroad, a card works.
  const [payment, setPayment] = useState(() => {
    try { if (sessionStorage.getItem('mbx:pay-wallet')) { sessionStorage.removeItem('mbx:pay-wallet'); return 'MboaExpress Wallet'; } } catch { /* storage unavailable */ }
    return abroad ? CARD : country.payment_methods[0] ?? 'Cash';
  });  const [cashChangeFor, setCashChangeFor] = useState('');
  const [status, setStatus] = useState('');
  const [passengers, setPassengers] = useState(1);
  const [detecting, setDetecting] = useState(false);
  const [selectedRideId, setSelectedRideId] = useState<'moto' | 'standard' | 'coride' | 'private_driver' | ''>('');
  const [rideChosen, setRideChosen] = useState(false);
  const [scheduled, setScheduled] = useState(false);
  const [scheduleDate, setScheduleDate] = useState('');
  const [scheduleSlot, setScheduleSlot] = useState('');
  const [showPayment, setShowPayment] = useState(false);
  const [quotes, setQuotes] = useState<Record<string, Quote>>({});
  const [quotesLoading, setQuotesLoading] = useState(false);
  const [quotesError, setQuotesError] = useState<string | null>(null);
  const [border, setBorder] = useState<BorderPlan | null>(null);
  const [quotesExpiresAt, setQuotesExpiresAt] = useState<number | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const quoteReqRef = useRef(0);
  const submittingRef = useRef(false);
  const [showSavePlace, setShowSavePlace] = useState(false);
  const [savePlaceLabel, setSavePlaceLabel] = useState('');
  const [savePlaceType, setSavePlaceType] = useState<'home' | 'work' | 'other'>('home');

  const [tripType, setTripType] = useState<TripType | null>(null);
  const [hours, setHours] = useState(1);
  const [driverOption, setDriverOption] = useState<'driver_only' | 'driver_and_vehicle'>('driver_and_vehicle');
  const [aiApplied, setAiApplied] = useState(false);
  const [privateScope, setPrivateScope] = useState<'city' | 'intercity' | null>(null);
  const [airports, setAirports] = useState<Airport[]>([]);
  const [airportDirection, setAirportDirection] = useState<'pickup' | 'dropoff' | null>(null);
  const [selectedAirport, setSelectedAirport] = useState<Airport | null>(null);
  const [airportSearch, setAirportSearch] = useState('');
  const [userRegion, setUserRegion] = useState<string | null>(null);
  const [airportsLoading, setAirportsLoading] = useState(false);
  const [flightNumber, setFlightNumber] = useState('');
  const [flightTime, setFlightTime] = useState('');
  const [flightInternational, setFlightInternational] = useState(true);
  const [specialMode, setSpecialMode] = useState<SpecialMode>('airport');
  const [intercityKind, setIntercityKind] = useState<IntercityKind>('intercity');
  const airportAutoPicked = useRef(false);
  const [scheduledTime, setScheduledTime] = useState('');
  const [packageDesc, setPackageDesc] = useState('');
  const [deliveryVehicle, setDeliveryVehicle] = useState<'moto' | 'car'>('moto');

  const isDaily = category === 'daily';
  const isPrivateDriver = category === 'private_driver';
  const isAirport = category === 'airport';
  // A moto takes no suitcase and one passenger, on every kind of trip.
  const airportMotoAllowed = luggage === 0 && passengers <= 1 && specialMode === 'airport';
  useEffect(() => {
    if (isAirport && !airportMotoAllowed && vehicle === 'Moto') setVehicle('Car');
  }, [isAirport, airportMotoAllowed, vehicle]);
  const isDelivery = category === 'travel_delivery';
  const isMoto = isDaily && selectedRideId === 'moto';
  const isMotoPro = isMoto && motoPro;
  const isHourly = isPrivateDriver && tripType === 'hourly';
  const isFullDay = isPrivateDriver && tripType === 'full_day';
  const isMultiDay = isPrivateDriver && tripType === 'multi_day';
  const destinationDisabled = isHourly || isFullDay;
  const isPrivateDriverCity = isPrivateDriver && privateScope === 'city';
  const isPrivateDriverIntercity = isPrivateDriver && privateScope === 'intercity';

  const [tripCoords, setTripCoords] = useState<{ pickup: LatLng; destination: LatLng } | null>(null);
  const aiAssessment = useMemo(() => {
    if (!isPrivateDriver || !destination.trim()) return null;
    return assessJourney(pickup, destination, passengers, tripCoords && estimateTrip(tripCoords.pickup, tripCoords.destination));
  }, [isPrivateDriver, pickup, destination, passengers, tripCoords]);

  // Real coordinates for pickup/destination (GPS fix, landmark, or Google
  // geocoding). Quotes are priced server-side from these (quote_trip).
  // Airport transfers: the airport side comes from the airports table, the
  // other side is geocoded. Intercity uses tripCoords like a normal ride.
  const [airportOtherCoords, setAirportOtherCoords] = useState<LatLng | null>(null);
  const airportOtherAddress = isAirport && specialMode === 'airport' && airportDirection ? (airportDirection === 'pickup' ? destination : pickup) : '';
  useEffect(() => {
    setAirportOtherCoords(null);
    if (!airportOtherAddress.trim()) return;
    let alive = true;
    const t = window.setTimeout(async () => {
      const c = await geocodeAddress(airportOtherAddress, country.code);
      if (alive) setAirportOtherCoords(c);
    }, 500);
    return () => { alive = false; window.clearTimeout(t); };
  }, [airportOtherAddress, country.code]);
  const specialCoords: { pickup: LatLng; destination: LatLng } | null = !isAirport ? null
    : specialMode === 'intercity' ? tripCoords
    : selectedAirport && airportOtherCoords && airportDirection
      ? (airportDirection === 'pickup'
          ? { pickup: { lat: selectedAirport.latitude, lng: selectedAirport.longitude }, destination: airportOtherCoords }
          : { pickup: airportOtherCoords, destination: { lat: selectedAirport.latitude, lng: selectedAirport.longitude } })
      : null;
  // Pickup on the map as soon as it is typed, before the destination.
  const [pickupCoords, setPickupCoords] = useState<LatLng | null>(null);
  useEffect(() => {
    if (!pickup.trim()) { setPickupCoords(null); return; }
    let alive = true;
    const t = window.setTimeout(async () => {
      const c = await geocodeAddress(pickup, country.code);
      if (alive) setPickupCoords(c);
    }, 500);
    return () => { alive = false; window.clearTimeout(t); };
  }, [pickup, country.code]);
  const mapPickup = isAirport
    ? (specialCoords?.pickup ?? (specialMode === 'airport' && airportDirection === 'pickup' && selectedAirport ? { lat: selectedAirport.latitude, lng: selectedAirport.longitude } : pickupCoords))
    : (tripCoords?.pickup ?? pickupCoords);
  const { vehicles: nearby, loading: nearbyLoading } = useNearbyDrivers(mapPickup ?? DOUALA_CENTER);

  // Recent routes for one-tap "book again".
  const [recentRoutes, setRecentRoutes] = useState<{ pickup: string; destination: string }[]>([]);
  useEffect(() => {
    if (!user) return;
    supabase.from('ride_requests').select('pickup, destination').eq('user_id', user.id).eq('status', 'completed')
      .order('created_at', { ascending: false }).limit(20)
      .then(({ data }) => {
        const seen = new Set<string>();
        const out: { pickup: string; destination: string }[] = [];
        for (const r of (data ?? []) as { pickup: string; destination: string }[]) {
          const k = `${r.pickup}→${r.destination}`;
          if (!r.pickup || !r.destination || seen.has(k)) continue;
          seen.add(k); out.push(r);
          if (out.length === 3) break;
        }
        setRecentRoutes(out);
      });
  }, [user]);
  const [geoFailed, setGeoFailed] = useState(false);
  const [away, setAway] = useState(false);

  useEffect(() => {
    setTripCoords(null);
    setGeoFailed(false);
    if (!pickup.trim() || !destination.trim()) return;
    let cancelled = false;
    const t = window.setTimeout(async () => {
      const [p, d] = await Promise.all([geocodeAddress(pickup, country.code), geocodeAddress(destination, country.code)]);
      if (cancelled) return;
      if (p && d) setTripCoords({ pickup: p, destination: d });
      else setGeoFailed(true);
    }, 500);
    return () => { cancelled = true; window.clearTimeout(t); };
  }, [pickup, destination, country.code]);

  const baseRouteInfo = useMemo(
    () => (pickup.trim() && destination.trim() ? assessJourney(pickup, destination, passengers) : null),
    [pickup, destination, passengers],
  );
  // assessJourney's distance is a guess; replace it with the real one when known.
  // A small delivery has one price: ours, for the distance (delivery_price).
  const [deliveryPrice, setDeliveryPrice] = useState<{ total: number; distance_km: number; duration_min: number } | null>(null);
  const [deliveryError, setDeliveryError] = useState('');
  useEffect(() => {
    setDeliveryPrice(null); setDeliveryError('');
    if (!isDelivery || !tripCoords) return;
    let alive = true;
    supabase.rpc('delivery_price', { p_from_lat: tripCoords.pickup.lat, p_from_lng: tripCoords.pickup.lng, p_to_lat: tripCoords.destination.lat, p_to_lng: tripCoords.destination.lng, p_vehicle: deliveryVehicle })
      .then(({ data, error }) => {
        if (!alive) return;
        if (data) setDeliveryPrice(data as { total: number; distance_km: number; duration_min: number });
        else setDeliveryError(/MOTO_ZONE/.test(error?.message ?? '') ? 'Motos are not allowed in this district at this time. Choose the car.' : /TOO_FAR|CROSS_BORDER/.test(error?.message ?? '') ? 'Small deliveries stay within one city.' : /TRIP_TOO_SHORT/.test(error?.message ?? '') ? 'Pickup and drop-off are the same place.' : 'Could not get a price. Check the addresses.');
      });
    return () => { alive = false; };
  }, [isDelivery, deliveryVehicle, tripCoords]);

  const routeInfo = useMemo(() => {
    if (!baseRouteInfo || !tripCoords) return baseRouteInfo;
    const est = estimateTrip(tripCoords.pickup, tripCoords.destination);
    return { ...baseRouteInfo, estimatedDistanceKm: est.distanceKm, estimatedDurationMin: est.durationMin, isIntercity: est.isIntercity };
  }, [baseRouteInfo, tripCoords]);

  const journeyInsights = useMemo(() => {
    if (!isDaily || !routeInfo || !tripCoords) return null;
    const vehicle: VehicleClass = selectedRideId === 'moto' ? 'moto' : selectedRideId === 'coride' ? 'shared' : 'car';
    return buildJourneyInsights({
      distanceKm: routeInfo.estimatedDistanceKm,
      durationMin: routeInfo.estimatedDurationMin,
      isIntercity: routeInfo.isIntercity,
      vehicle,
    });
  }, [isDaily, routeInfo, tripCoords, selectedRideId]);

  const eligibleRides = useMemo(
    () => (isDaily && pickup.trim() && destination.trim()
      ? getEligibleRides({
          distanceKm: routeInfo?.estimatedDistanceKm ?? 0,
          passengers,
          isIntercity: routeInfo?.isIntercity ?? false,
          fares: { baseMoto: country.base_fare_moto, perKmMoto: country.per_km_moto, baseCar: country.base_fare_car, perKmCar: country.per_km_car, basePrivate: country.base_fare_private_driver, perKmPrivate: country.per_km_private_driver },
        }).filter((r) => serviceOpen(content, r.id === 'moto' ? 'moto' : r.id === 'coride' ? 'coride' : 'ride'))
      : []),
    [isDaily, pickup, destination, routeInfo, passengers, country, content],
  );
  const selectedEligible = eligibleRides.find((r) => r.id === selectedRideId) ?? null;

  useEffect(() => {
    if (selectedRideId && !eligibleRides.some((r) => r.id === selectedRideId)) { setSelectedRideId(''); setRideChosen(false); }
  }, [eligibleRides, selectedRideId]);

  const fetchQuotes = useCallback(async () => {
    setBorder(null);
    if (!isDaily || !routeInfo || !tripCoords) {
      setQuotes({}); setQuotesExpiresAt(null);
      setQuotesError(isDaily && geoFailed
        ? (googleGeocodingEnabled
          ? "We couldn't find one of these places on the map. Add the neighbourhood and city, or pick a suggestion."
          : 'Pick a suggested place for both pickup and destination so we can price your trip.')
        : null);
      return;
    }
    const reqId = ++quoteReqRef.current;
    setQuotesLoading(true); setQuotesError(null);
    // The server computes distance and price from the coordinates.
    const { data, error } = await supabase.rpc('quote_trip', {
      p_country_code: country.code,
      p_pickup_lat: tripCoords.pickup.lat,
      p_pickup_lng: tripCoords.pickup.lng,
      p_dest_lat: tripCoords.destination.lat,
      p_dest_lng: tripCoords.destination.lng,
      p_passengers: passengers,
      ...(scheduledTime ? { p_when: tripIso(scheduledTime) } : {}),
    });
    if (reqId !== quoteReqRef.current) return;
    setQuotesLoading(false);
    if (error?.message.includes('CROSS_BORDER')) {
      const plan = await borderPlan(tripCoords.pickup, tripCoords.destination);
      if (reqId !== quoteReqRef.current) return;
      setBorder(plan); setQuotesError('This trip crosses a border: book the ride to the border post.'); setQuotes({}); setQuotesExpiresAt(null); return;
    }
    if (error || !Array.isArray(data)) { setQuotesError('We could not get live fares. Please try again.'); setQuotes({}); setQuotesExpiresAt(null); return; }
    const map: Record<string, Quote> = {};
    let minExp = Infinity;
    for (const row of data as (Quote & { service_type: string })[]) {
      map[row.service_type] = { quote_id: row.quote_id, total: row.total, capacity: row.capacity, expires_at: row.expires_at, base_total: row.base_total, busy_pct: Number(row.busy_pct ?? 0), busy_reason: row.busy_reason };
      const t = new Date(row.expires_at).getTime();
      if (t < minExp) minExp = t;
    }
    setQuotes(map); setQuotesExpiresAt(Number.isFinite(minExp) ? minExp : null);
  }, [isDaily, routeInfo, tripCoords, geoFailed, country.code, passengers, scheduledTime]);

  useEffect(() => { fetchQuotes(); }, [fetchQuotes]);

  useEffect(() => {
    if (!quotesExpiresAt) return;
    const t = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [quotesExpiresAt]);

  const selectedQuote = selectedEligible ? quotes[selectedEligible.serviceType] : undefined;
  const busy = Object.values(quotes).find((q) => q.busy_pct > 0);
  const quotesExpired = quotesExpiresAt != null && nowTick > quotesExpiresAt;

  useEffect(() => {
    if (aiAssessment && !privateScope && !aiApplied) setPrivateScope(aiAssessment.recommendedScope);
  }, [aiAssessment, privateScope, aiApplied]);

  useEffect(() => {
    if (!isAirport || airports.length > 0) return;
    setAirportsLoading(true);
    supabase.from('airports').select('*').eq('is_active', true).order('name').then(({ data }) => {
      setAirports((data as Airport[]) ?? []);
      setAirportsLoading(false);
    });
  }, [isAirport, airports.length]);

  useEffect(() => {
    if (isAirport && !userRegion && profile?.region) setUserRegion(profile.region);
  }, [isAirport, userRegion, profile]);

  // Douala is the pilot city: preselect DLA once (the passenger can change it).
  useEffect(() => {
    if (!isAirport || airportAutoPicked.current || selectedAirport || airports.length === 0) return;
    airportAutoPicked.current = true;
    setSelectedAirport(airports.find((a) => a.iata_code === (userRegion === 'Centre' ? 'NSI' : 'DLA')) ?? null);
  }, [isAirport, airports, selectedAirport, userRegion]);

  // Fixed price from the server for airport and intercity trips.
  const [specialQuotes, setSpecialQuotes] = useState<Record<string, SpecialQuote>>({});
  const [specialInfo, setSpecialInfo] = useState<SpecialInfo | null>(null);
  const [specialLoading, setSpecialLoading] = useState(false);
  const [specialError, setSpecialError] = useState('');
  const [specialRefresh, setSpecialRefresh] = useState(0);
  const sc = specialCoords;
  useEffect(() => {
    setSpecialQuotes({}); setSpecialInfo(null); setSpecialError('');
    if (!isAirport || !sc) return;
    let alive = true;
    setSpecialLoading(true);
    supabase.rpc('quote_trip', {
      p_country_code: country.code, p_pickup_lat: sc.pickup.lat, p_pickup_lng: sc.pickup.lng,
      p_dest_lat: sc.destination.lat, p_dest_lng: sc.destination.lng, p_passengers: passengers,
      ...(tripIso(scheduledTime) ? { p_when: tripIso(scheduledTime) } : {}),
    }).then(({ data, error }) => {
      if (!alive) return;
      setSpecialLoading(false);
      const rows = (data ?? []) as Array<SpecialQuote & SpecialInfo>;
      if (error || rows.length === 0) { setSpecialError(error?.message?.includes('CROSS_BORDER') ? 'This trip crosses a border. Use a daily ride to see the border posts.' : error?.message?.includes('TRIP_TOO_SHORT') ? 'Pickup and drop-off are the same place.' : 'Could not get a price. Check the addresses.'); return; }
      setSpecialQuotes(Object.fromEntries(rows.map((r) => [r.service_type, r])));
      setSpecialInfo({ distance_km: Number(rows[0].distance_km), duration_min: rows[0].duration_min, is_intercity: rows[0].is_intercity });
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAirport, sc?.pickup.lat, sc?.pickup.lng, sc?.destination.lat, sc?.destination.lng, passengers, country.code, specialRefresh, scheduledTime]);
  const specialQuote: SpecialQuote | null = !isAirport ? null
    : specialMode === 'intercity'
      ? (specialInfo?.is_intercity ? specialQuotes[intercityKind] ?? null : null)
      : (vehicle === 'Moto' ? specialQuotes.moto : (specialQuotes.airport ?? specialQuotes.intercity)) ?? null;
  const airportMotoQuoted = Boolean(specialQuotes.moto);
  const specialExpired = specialQuote != null && nowTick > new Date(specialQuote.expires_at).getTime();
  useEffect(() => { if (specialExpired) setSpecialRefresh((n) => n + 1); }, [specialExpired]);

  useEffect(() => {
    // The wallet is offered in every country, on top of the country's methods.
    const allowed = [...country.payment_methods, 'MboaExpress Wallet', CARD];
    if (country.payment_methods.length > 0 && !allowed.includes(payment)) setPayment(country.payment_methods[0]);
  }, [country, payment]);

  const detectLocation = () => {
    setDetecting(true);
    if (!navigator.geolocation) { setDetecting(false); return; }
    navigator.geolocation.getCurrentPosition(async (pos) => {
      const { latitude, longitude } = pos.coords;
      await supabase.from('user_locations').upsert({ user_id: user?.id, latitude, longitude, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
      let nearest: Airport | null = null;
      let minDist = Infinity;
      for (const airport of airports) {
        const distance = Math.sqrt(Math.pow(airport.latitude - latitude, 2) + Math.pow(airport.longitude - longitude, 2));
        if (distance < minDist) { minDist = distance; nearest = airport; }
      }
      // Roughly 400 km from every airport of the country: not a pickup we can serve.
      if (nearest && minDist > 4) { setAway(true); setDetecting(false); return; }
      if (nearest) {
        setUserRegion(nearest.region);
        // Keep the exact GPS position for pricing, not the nearest city.
        const label = `Current location (${nearest.city})`;
        rememberCoordinates(label, { lat: latitude, lng: longitude });
        setPickup(label);
      }
      setDetecting(false);
    }, () => setDetecting(false), { timeout: 10000 });
  };

  const sortedAirports = useMemo(() => {
    const filtered = airportSearch ? airports.filter((a) => `${a.name} ${a.city} ${a.iata_code}`.toLowerCase().includes(airportSearch.toLowerCase())) : airports;
    return userRegion ? [...filtered].sort((a, b) => (a.region === userRegion ? 0 : 1) - (b.region === userRegion ? 0 : 1)) : filtered;
  }, [airports, airportSearch, userRegion]);

  const loved = useLovedOnes(user?.id);
  const baseFare = isMotoPro ? country.base_fare_moto_pro : isMoto ? country.base_fare_moto : isPrivateDriver ? country.base_fare_private_driver : isAirport ? country.base_fare_airport : country.base_fare_car;
  const hourlyRate = vehicle === 'Moto' ? country.hourly_rate_moto : country.hourly_rate_car;
  const discount = hours >= 8 ? 15 : hours >= 4 ? 10 : hours >= 2 ? 5 : 0;
  // A discount code belongs to one price: when the price changes, it is checked again.
  const [promoCode, setPromoCode] = useState(() => { try { return sessionStorage.getItem('mbx:promo') ?? ''; } catch { return ''; } });
  const [promo, setPromo] = useState<{ quote: string; code: string; discount: number } | null>(null);
  const [promoError, setPromoError] = useState('');
  const promoQuote = isDaily ? selectedQuote?.quote_id : undefined;
  const applyPromo = useCallback(async (code: string) => {
    if (!promoQuote) return;
    setPromoError('');
    const { data, error } = await supabase.rpc('apply_promo', { p_quote: promoQuote, p_code: code });
    const ok = !error && data && Number(data.discount) > 0;
    setPromo(ok ? { quote: promoQuote, code: data.code, discount: Number(data.discount) } : null);
    if (error) setPromoError(plainError(error.message));
    try { if (ok) sessionStorage.setItem('mbx:promo', data.code); else sessionStorage.removeItem('mbx:promo'); } catch { /* private mode */ }
  }, [promoQuote]);
  useEffect(() => { if (promoQuote && promoCode.trim()) void applyPromo(promoCode); else setPromo(null); setPromoError(''); /* only when the price changes */ // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [promoQuote]);
  const promoOff = promo && promo.quote === promoQuote ? promo.discount : 0;
  // Some districts are closed to motorcycle taxis: say so instead of hiding the choice.
  const [motoZone, setMotoZone] = useState('');
  const motoMissing = isDaily && Boolean(quotes.standard) && !quotes.moto;
  useEffect(() => {
    setMotoZone('');
    if (!motoMissing || !tripCoords) return;
    let alive = true;
    const at = tripIso(scheduledTime);
    const ask = (p: LatLng) => supabase.rpc('moto_closed', { p_lat: p.lat, p_lng: p.lng, ...(at ? { p_at: at } : {}) }).then(({ data }) => (data as string | null) ?? '');
    void Promise.all([ask(tripCoords.pickup), ask(tripCoords.destination)]).then(([a, b]) => { if (alive) setMotoZone(a || b); });
    return () => { alive = false; };
  }, [motoMissing, tripCoords, scheduledTime]);
  const fullFare = isAirport ? (specialQuote?.total ?? 0) : isDelivery ? (deliveryPrice?.total ?? 0) : isDaily ? (selectedQuote?.total ?? selectedEligible?.fare ?? 0) : isHourly ? Math.round(hourlyRate * hours * (1 - discount / 100)) : isFullDay ? Math.round(hourlyRate * 12 * 0.75) : isMultiDay ? country.daily_rate * Math.max(1, Math.ceil(hours / 24)) : baseFare;
  const fare = fullFare - promoOff;
  const maxPassengers = selectedRideId === 'moto' ? 1 : selectedRideId === 'coride' ? 2 : 4;

  const dbServiceType: string = isDaily ? (selectedEligible?.serviceType ?? 'standard') : isPrivateDriver ? (privateScope === 'intercity' ? 'private_driver_intercity' : 'private_driver_city') : isAirport ? 'airport' : isDelivery ? 'delivery' : 'standard';

  const selectCategory = (cat: Category) => {
    setCategory(cat); setStatus(''); setTripType(null); setPrivateScope(null); setSelectedAirport(null); setAirportDirection(null); setAiApplied(false);
    airportAutoPicked.current = false; setFlightNumber(''); setFlightTime(''); setLuggage(0);
    setScheduledTime(''); setScheduleDate(''); setScheduleSlot('');
    setSelectedRideId(''); setRideChosen(false);
    if (cat === 'daily' || cat === 'airport') setVehicle('Car');
  };

  // Open on the service the customer picked on the home screen.
  useEffect(() => {
    const route = takeRouteIntent();
    if (route?.pickup) setPickup(route.pickup);
    if (route?.destination) setDestination(route.destination);
    const intent = takeBookIntent();
    if (!intent) return;
    if (intent === 'schedule') {
      selectCategory('daily'); setScheduled(true);
      if (route?.at) { setScheduleDate(route.at.slice(0, 10)); setScheduleSlot(route.at.slice(11, 16)); setScheduledTime(route.at); }
    }
    else if (intent === 'airport') selectCategory('airport');
    else if (intent === 'delivery') selectCategory('travel_delivery');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectRide = (ride: EligibleRide) => {
    setSelectedRideId(ride.id);
    setRideChosen(true);
    if (ride.id === 'moto') { setVehicle('Moto'); setPassengers(1); setLuggage(0); }
    else { setVehicle('Car'); setMotoPro(false); setHelmetConfirmed(false); if (ride.id === 'coride' && passengers > 2) setPassengers(2); }
    if (ride.id === 'private_driver') setPrivateScope(routeInfo?.isIntercity ? 'intercity' : 'city');
  };

  const todayStr = toTripInput(new Date()).slice(0, 10);
  const pickDate = (d: string) => { setScheduleDate(d); setScheduledTime(scheduleSlot ? `${d}T${scheduleSlot}` : ''); };
  const pickSlot = (s: string) => { setScheduleSlot(s); setScheduledTime(scheduleDate ? `${scheduleDate}T${s}` : ''); };

  const closePayment = () => {
    if (submittingRef.current) return;
    setShowPayment(false);
    if (status && !status.startsWith('Ride request sent')) setStatus('');
  };

  const applyAiRecommendation = () => {
    if (!aiAssessment) return;
    setPrivateScope(aiAssessment.recommendedScope); setTripType(aiAssessment.recommendedTripType);
    if (aiAssessment.recommendedTripType === 'hourly') setHours(1);
    if (aiAssessment.recommendedTripType === 'full_day') setHours(12);
    if (aiAssessment.recommendedTripType === 'multi_day') setHours(24);
    setAiApplied(true);
  };

  const savePlace = async () => {
    if (!savePlaceLabel.trim() || !pickup.trim()) return;
    await addPlace(savePlaceLabel.trim(), pickup.trim(), savePlaceType, landmark, pickupNote);
    setSavePlaceLabel(''); setShowSavePlace(false);
  };

  /** The person travelling, when it is not the one who books. */
  const tagRider = async (rideId: string) => {
    if (rider.on) await supabase.rpc('set_ride_rider', { p_ride: rideId, p_name: rider.name, p_phone: rider.phone });
  };

  const submit = async () => {
    if (submittingRef.current || !canSubmit) return;
    submittingRef.current = true;
    setStatus('Sending request...');
    const finalVehicle = isMoto ? 'Moto' : isDelivery ? (deliveryVehicle === 'moto' ? 'Moto' : 'Car') : vehicle;
    const finalDestination = destinationDisabled ? 'Driver at your disposal' : isAirport && airportDirection === 'pickup' && selectedAirport ? selectedAirport.name : destination;
    const finalPickup = isAirport && airportDirection === 'dropoff' && selectedAirport ? selectedAirport.name : pickup;
    if (isAirport) {
      if (!specialQuote || !specialCoords) { setStatus('Please complete the trip details'); submittingRef.current = false; return; }
      const { data, error } = await supabase.rpc('book_special_trip', {
        p_quote_id: specialQuote.quote_id,
        p_kind: specialMode,
        p_pickup: pickup, p_destination: destination,
        p_pickup_lat: specialCoords.pickup.lat, p_pickup_lng: specialCoords.pickup.lng,
        p_dest_lat: specialCoords.destination.lat, p_dest_lng: specialCoords.destination.lng,
        p_payment_method: payment,
        p_passengers: passengers,
        p_scheduled_time: tripIso(scheduledTime),
        p_luggage: luggage,
        p_airport_id: specialMode === 'airport' ? selectedAirport?.id ?? null : null,
        p_airport_direction: specialMode === 'airport' ? airportDirection : null,
        p_flight_number: specialMode === 'airport' ? flightClean : null,
        p_flight_time: specialMode === 'airport' ? tripIso(flightTime) : null,
        p_flight_international: specialMode === 'airport' ? flightInternational : null,
        p_pickup_note: pickupNote.trim() || null,
      });
      if (error) {
        const m = error.message || '';
        if (m.includes('QUOTE_EXPIRED') || m.includes('QUOTE_ALREADY_USED') || m.includes('QUOTE_MISMATCH')) { setStatus('The price was refreshed. Please confirm again.'); setShowPayment(false); setSpecialRefresh((n) => n + 1); }
        else if (m.includes('INSUFFICIENT_WALLET_BALANCE')) setStatus('Your wallet balance is too low. Top up or pick another payment method.');
        else if (m.includes('UNPAID_RIDE')) { setStatus('Pay for your last trip first: see the top of this page.'); }
        else if (m.includes('PREPAY_ONLY')) setStatus('Cash is not possible after several missed rides. Pay with your wallet or a card.');
        else if (m.includes('ACCOUNT_RESTRICTED')) setStatus('Your account is under a security review. Please contact support.');
        else if (m.includes('INVALID_FLIGHT_NUMBER')) setStatus('Check the flight number (e.g. AF946).');
        else if (m.includes('TIME_REQUIRED') || m.includes('INVALID_TIME')) setStatus('Choose a valid date and time.');
        else if (m.includes('MOTO_NOT_ALLOWED')) setStatus('Choose a car for trips with luggage or passengers.');
        else setStatus('Could not send request');
        submittingRef.current = false;
        return;
      }
      if (data) await tagRider(data as string);
      if (isWallet) await refreshProfile();
      if (data && !(await payRideByMobileMoney(data as string))) { submittingRef.current = false; return; }
      window.setTimeout(() => onNavigate('journey'), 1800);
      return;
    }
    if (isDaily) {
      if (!selectedQuote) { setStatus('Please choose a ride'); submittingRef.current = false; return; }
      const { data, error } = await supabase.rpc('book_ride_from_quote', {
        p_quote_id: selectedQuote.quote_id,
        p_pickup: finalPickup,
        p_destination: finalDestination,
        p_payment_method: payment,
        p_passenger_count: passengers,
        p_scheduled_time: tripIso(scheduledTime),
        p_pickup_landmark: landmark.trim() || null,
        p_pickup_note: pickupNote.trim() || null,
        p_cash_change_for: isCash && cashChangeFor ? parseInt(cashChangeFor, 10) : null,
        p_driver_service_option: selectedRideId === 'private_driver' ? driverOption : null,
        p_private_driver_scope: selectedRideId === 'private_driver' ? privateScope : null,
        p_moto_pro: isMotoPro,
      });
      if (error) {
        const m = error.message || '';
        if (m.includes('QUOTE_EXPIRED')) { setStatus(''); setShowPayment(false); fetchQuotes(); }
        else if (m.includes('INSUFFICIENT_WALLET_BALANCE')) { setStatus('Your wallet balance is too low. Top up or pick another payment method.'); }
        else if (m.includes('UNPAID_RIDE')) { setStatus('Pay for your last trip first: see the top of this page.'); }
        else if (m.includes('PREPAY_ONLY')) { setStatus('Cash is not possible after several missed rides. Pay with your wallet or a card.'); }
        else if (m.includes('ACCOUNT_RESTRICTED')) { setStatus('Your account is under a security review. Please contact support.'); }
        else if (m.includes('PROMO_')) { setPromo(null); setPromoError(plainError(m)); setStatus(''); }
        else { setStatus(m.includes('QUOTE_ALREADY_USED') ? 'This ride was already booked' : m.includes('TOO_MANY_PASSENGERS') ? 'Too many passengers for this ride' : 'Could not send request'); }
        submittingRef.current = false;
        return;
      }
      // Store where to pick the passenger up, for driver dispatch.
      if (data && tripCoords) {
        await supabase.from('ride_requests').update({
          pickup_lat: tripCoords.pickup.lat, pickup_lng: tripCoords.pickup.lng,
          destination_lat: tripCoords.destination.lat, destination_lng: tripCoords.destination.lng,
          luggage_count: isMoto ? 0 : luggage,
        }).eq('id', data as string);
      }
      if (data) await tagRider(data as string);
      if (isWallet) await refreshProfile();
      if (data && !(await payRideByMobileMoney(data as string))) { submittingRef.current = false; return; }
      window.setTimeout(() => onNavigate('journey'), 1800);
      return;
    }
    const { data: inserted, error } = await supabase.from('ride_requests').insert({
      pickup: finalPickup, destination: finalDestination, vehicle_type: finalVehicle, payment_method: payment, fare, status: 'searching', user_id: user?.id, service_type: dbServiceType,
      payment_status: isCash ? 'pay_on_arrival' : 'pending',
      booking_mode: isHourly || isFullDay ? 'hourly' : 'single', requested_hours: isFullDay ? 12 : isHourly ? hours : null, approved_hours: isFullDay ? 12 : isHourly ? hours : null,
      hourly_rate: isHourly || isFullDay ? hourlyRate : null, passenger_count: passengers, flight_number: isAirport ? flightNumber || null : null,
      scheduled_time: tripIso(scheduledTime), package_description: isDelivery ? packageDesc || null : null,
      driver_service_option: (isPrivateDriver || selectedRideId === 'private_driver') ? driverOption : null, airport_id: isAirport && selectedAirport ? selectedAirport.id : null,
      airport_direction: isAirport ? airportDirection : null, trip_type: isPrivateDriver ? tripType : null, intercity_mode: isPrivateDriverIntercity ? 'private' : null,
      ...(isDelivery && tripCoords ? { pickup_lat: tripCoords.pickup.lat, pickup_lng: tripCoords.pickup.lng, destination_lat: tripCoords.destination.lat, destination_lng: tripCoords.destination.lng } : {}),
      delivery_vehicle: isDelivery ? deliveryVehicle : null, moto_pro: isMotoPro, private_driver_scope: (isPrivateDriver || selectedRideId === 'private_driver') ? privateScope : null,
      pickup_landmark: landmark.trim() || null, pickup_note: pickupNote.trim() || null,
      luggage_count: isAirport ? luggage : 0,
      cash_change_for: isCash && cashChangeFor ? parseInt(cashChangeFor, 10) : null,
    }).select('id').maybeSingle();
    if (error || !inserted) { setStatus(error?.message?.includes('UNPAID_RIDE') ? 'Pay for your last trip first: see the top of this page.' : error?.message?.includes('ACCOUNT_RESTRICTED') ? 'Your account is under a security review. Please contact support.' : 'Could not send request'); submittingRef.current = false; return; }
    if (isWallet) {
      // wallet_pay charges this ride's stored fare and marks it paid in one
      // server transaction (the browser can no longer set payment_status).
      const { error: payError } = await supabase.rpc('wallet_pay', { p_amount: fare, p_description: `Ride: ${finalPickup} → ${finalDestination}`, p_ride_id: inserted.id });
      if (payError) {
        const short = /insufficient/i.test(payError.message || '');
        // Not paid: do not leave the request open for drivers.
        await supabase.rpc('cancel_ride', { p_ride_id: inserted.id, p_reason: 'payment_failed' });
        setStatus(short ? 'Your wallet balance is too low. Top up or pick another payment method.' : 'Could not charge your wallet');
        submittingRef.current = false;
        return;
      }
      await refreshProfile();
    }
    await tagRider(inserted.id);
    if (!(await payRideByMobileMoney(inserted.id))) { submittingRef.current = false; return; }
    window.setTimeout(() => onNavigate('journey'), 1800);
  };

  // MTN MoMo / Orange Money: ask the provider to collect this ride's fare. The
  // ride is marked paid by the server once the provider confirms. Returns
  // false only when the user must act (e.g. a wrong phone number).
  const payRideByMobileMoney = async (rideId: string): Promise<boolean> => {
    const operator = operatorFor(payment);
    if (!operator) { setStatus('Ride request sent! Finding your driver...'); return true; }
    try {
      const started = await startMobilePayment({ purpose: 'ride', operator, phone: profile?.phone ?? '', ride_id: rideId });
      if (started.action?.type === 'redirect') { window.location.assign(started.action.url); return true; }
      const ussd = started.action?.type === 'approve_on_phone' && started.action.ussdCode ? ` (or dial ${started.action.ussdCode})` : '';
      setStatus(`Ride requested. Approve the ${payment} payment on your phone${ussd}.`);
      return true;
    } catch (e) {
      setStatus(`Ride requested, but the payment could not start: ${e instanceof Error ? e.message : 'please try again'}. Add a valid phone number in your profile or pay in cash.`);
      return /INVALID_PHONE/.test(String(e)) ? false : true;
    }
  };

  const paymentOptions = useMemo(() => Array.from(new Set(abroad ? [CARD, 'MboaExpress Wallet', ...country.payment_methods] : [...country.payment_methods, 'MboaExpress Wallet', CARD])), [country, abroad]);
  // Card and mobile money are offered only where a payment service is connected.
  const [connected, setConnected] = useState<MobileOperator[] | null>(null);
  useEffect(() => { void connectedMethods().then(setConnected); }, []);
  const [waitRules, setWaitRules] = useState<NoShow | null>(null);
  useEffect(() => { void loadNoShow().then(setWaitRules); }, []);
  const noCash = Boolean(waitRules?.cash_blocked_until);
  const usable = useCallback((method: string) => { if (noCash && /cash/i.test(method)) return false; const op = operatorFor(method); return !op || !connected || connected.includes(op); }, [connected, noCash]);
  useEffect(() => {
    if (!usable(payment)) setPayment((profile?.wallet_balance ?? 0) > 0 && (profile?.wallet_balance ?? 0) >= fare || noCash ? 'MboaExpress Wallet' : 'Cash');
  }, [usable, payment, fare, profile?.wallet_balance, noCash]);
  const isCash = /cash/i.test(payment);
  const isWallet = /wallet/i.test(payment);
  const walletBalance = profile?.wallet_balance ?? 0;
  const walletShort = isWallet && walletBalance < fare;

  const flightClean = cleanFlightNumber(flightNumber);
  const routeReady = isAirport
    ? (specialMode === 'intercity'
        ? Boolean(pickup.trim() && destination.trim() && specialCoords)
        : Boolean(selectedAirport && airportDirection && specialCoords))
    : Boolean(pickup.trim() && (destination.trim() || destinationDisabled));
  const rideReady = isPrivateDriver ? Boolean(tripType) : isMotoPro ? helmetConfirmed : true;
  const privateVehicleReady = !(isDaily && selectedRideId === 'private_driver') || Boolean(driverOption);
  const scheduleReady = !scheduled || Boolean(scheduledTime);
  const specialReady = !isAirport || (Boolean(specialQuote) && !specialExpired && flightClean !== '' && (specialMode === 'airport' || Boolean(scheduledTime)));
  const rideStepDone = rideReady && (!isDaily || (rideChosen && Boolean(selectedQuote))) && privateVehicleReady && scheduleReady && specialReady && (!isDelivery || Boolean(deliveryPrice));
  const paymentReady = Boolean(payment) && !walletShort;

  const stage: 'route' | 'ride' | 'payment' | 'ready' =
    !routeReady ? 'route' : !rideStepDone ? 'ride' : !paymentReady ? 'payment' : 'ready';

  const revealRide = isDaily ? routeReady : true;
  const revealPayment = stage === 'payment' || stage === 'ready';
  const canSubmit = stage === 'ready' && (!isDaily || (Boolean(selectedQuote) && !quotesExpired)) && specialReady && riderOk(rider);
  const canOpenPayment = routeReady && rideStepDone && riderOk(rider);

  const pickService = (key: ServiceKey) => {
    if (key === 'coride') { onNavigate('coride'); return; }
    if (key === 'ride') { selectCategory('daily'); return; }
    if (key === 'schedule') { selectCategory('daily'); setScheduled(true); return; }
    selectCategory(key === 'airport' ? 'airport' : 'travel_delivery');
    setScheduled(false);
  };
  const blockingReason =
    isDaily && quotesExpired ? 'Your fare has expired. Refresh to continue'
    : isDaily && quotesError ? quotesError
    : isDelivery && deliveryError ? deliveryError
    : stage === 'route' ? (isAirport && specialMode === 'airport' ? (!airportDirection ? 'Choose pickup at or drop-off to the airport' : !selectedAirport ? 'Choose the airport' : 'Enter the address to continue') : pickup.trim() && destination.trim() && geoFailed ? 'We could not find one of these places. Try a landmark or a district.' : 'Enter your pickup and destination to continue')
    : stage === 'ride' ? ((isDaily && quotesLoading) || (isDelivery && !deliveryPrice) ? 'Getting live fares...' : scheduled && !scheduledTime ? 'Choose a pickup date and time slot to continue' : isMotoPro && !helmetConfirmed ? 'Confirm the helmet requirement to continue' : isAirport ? (specialLoading ? 'Getting a fixed price…' : flightClean === '' ? 'Check the flight number' : specialMode === 'intercity' && specialInfo && !specialInfo.is_intercity ? 'This trip is within one city' : specialMode === 'intercity' && !scheduledTime ? 'Choose when you want to leave' : 'Complete the trip details to continue') : isPrivateDriver && !tripType ? 'Choose a trip type to continue' : 'Choose your ride to continue')
    : stage === 'payment' ? (walletShort ? 'Top up your wallet or pick another payment method' : 'Choose how you want to pay')
    : '';

  const rawSteps = [
    { label: 'Route', done: routeReady },
    { label: 'Ride', done: routeReady && rideStepDone },
    { label: 'Payment', done: revealPayment && paymentReady },
    { label: 'Confirm', done: false },
  ];
  const firstIncomplete = rawSteps.findIndex((s) => !s.done);
  const flowSteps = rawSteps.map((s, i) => ({ ...s, current: i === firstIncomplete }));
  const vehicleLabel = isAirport && specialMode === 'intercity' ? (intercityKind === 'private_driver' ? 'Private driver' : 'Private car') : isDelivery ? (deliveryVehicle === 'moto' ? 'Moto delivery' : 'Car delivery') : isDaily ? (selectedEligible ? (isMotoPro ? 'Moto Pro' : selectedEligible.label) : 'Select a ride') : vehicle;
  const routeLabel = isAirport && specialMode === 'airport' && selectedAirport ? `${airportDirection === 'dropoff' ? pickup : selectedAirport.name} → ${airportDirection === 'dropoff' ? selectedAirport.name : destination}` : `${pickup || 'Pickup'} → ${destination || (destinationDisabled ? 'Driver at disposal' : 'Destination')}`;

  const around = <>
    <NearbyAvailability vehicles={nearby} loading={nearbyLoading} hasPickup={Boolean(mapPickup)} />
    <BookAgain routes={recentRoutes} onPick={(r) => { selectCategory('daily'); setPickup(r.pickup); setDestination(r.destination); }} />
  </>;
  const savedSpots = <>
            {places.length > 0 && (
              <div className="mt-4">
                <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-[#5B6B82]">Saved spots</p>
                <div className="flex flex-wrap gap-2">
                {places.map((place) => {
                  const usePlace = () => {
                    setPickup(place.address);
                    if (place.landmark || place.note) {
                      setLandmark(place.landmark ?? '');
                      setPickupNote(place.note ?? '');
                      setShowLandmark(true);
                    }
                  };
                  return <button key={place.id} onClick={usePlace} title={place.landmark ? `Landmark: ${place.landmark}` : undefined} className="flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] px-2.5 py-2 text-[12px] font-semibold text-[#334155] transition hover:border-[#047857] hover:bg-[#ECFDF5]">{place.type === 'home' ? <Home size={13} className="text-[#047857]" /> : place.type === 'work' ? <Briefcase size={13} className="text-[#047857]" /> : <MapPin size={13} className="text-[#047857]" />} {place.label}</button>;
                })}
                </div>
              </div>
            )}
            {pickup && (
              <div className="mt-4">
                {!showSavePlace ? <button onClick={() => setShowSavePlace(true)} className="text-xs font-semibold text-[#047857] hover:underline">+ Save this pickup location</button> : (
                  <div className="flex flex-wrap items-center gap-2 rounded-xl bg-[#F8FAFC] p-3">
                    <input value={savePlaceLabel} onChange={(e) => setSavePlaceLabel(e.target.value)} placeholder="Name this place" className="min-w-[130px] flex-1 rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-xs outline-none focus:border-[#047857]" />
                    <select value={savePlaceType} onChange={(e) => setSavePlaceType(e.target.value as 'home' | 'work' | 'other')} className="rounded-lg border border-[#E2E8F0] bg-white px-2 py-2 text-xs"><option value="home">Home</option><option value="work">Work</option><option value="other">Other</option></select>
                    <button onClick={savePlace} className="rounded-lg bg-[#047857] px-3 py-2 text-xs font-semibold text-white">Save</button>
                  </div>
                )}
              </div>
            )}
  </>;

  return (
    <>
      {/* On a phone the top bar already names the page. */}
      <div className="hidden sm:block"><PageHeader title={isAirport ? (specialMode === 'intercity' ? 'Intercity trip' : 'Airport transfer') : isDelivery ? 'Send a package' : scheduled ? 'Schedule a ride' : 'Book a ride'} subtitle="Set your route, pick a ride, pay. Your fare is fixed before you confirm." /></div>
      <UnpaidTrip />

      {/* One compact switch instead of repeating the home-screen tiles. */}
      <div role="tablist" aria-label="Service" className="mb-4 flex w-full max-w-xl rounded-2xl border border-[#E2E8F0] bg-white p-1 shadow-card sm:w-auto">
        {([
          { key: 'ride', label: 'Ride', icon: <CarFront size={16} /> },
          { key: 'airport', label: 'Airport & intercity', icon: <Plane size={16} /> },
          { key: 'delivery', label: 'Delivery', icon: <Package size={16} /> },
        ] as const).filter((t) => (t.key === 'ride' ? serviceOpen(content, 'ride') || serviceOpen(content, 'moto') : serviceOpen(content, t.key === 'airport' ? 'intercity' : 'delivery'))).map((t) => {
          const on = (t.key === 'ride' && isDaily) || (t.key === 'airport' && isAirport) || (t.key === 'delivery' && isDelivery);
          return (
            <button key={t.key} role="tab" aria-selected={on} onClick={() => pickService(t.key)} className={`flex flex-1 flex-col items-center justify-center gap-1 whitespace-nowrap rounded-xl px-2 py-2.5 text-[12px] font-semibold leading-tight transition sm:flex-row sm:gap-2 sm:px-4 sm:text-xs ${on ? 'bg-[#0F172A] text-white' : 'text-[#475569] hover:bg-[#F1F5F9]'}`}>
              <span className={on ? 'text-[#FACC15]' : 'text-[#047857]'}>{t.icon}</span>{t.label}
            </button>
          );
        })}
      </div>

      <ol className="mb-5 flex max-w-xl items-center gap-2">
        {flowSteps.map((s, i) => (
          <li key={s.label} aria-current={s.current ? 'step' : undefined} className={`flex items-center gap-2 ${i < flowSteps.length - 1 ? 'flex-1' : ''}`}>
            <span className={`flex h-8 shrink-0 items-center gap-1.5 rounded-full text-[12px] font-semibold transition sm:px-3 ${s.current ? 'px-3' : 'w-8 justify-center sm:w-auto'} ${s.done ? 'bg-[#047857] text-white' : s.current ? 'bg-[#0F172A] text-white' : 'bg-[#EEF2F6] text-[#5B6B82]'}`}>
              {s.done ? <Check size={13} strokeWidth={3} /> : <span>{i + 1}</span>}
              <span className={s.current ? '' : 'sr-only sm:not-sr-only'}>{s.label}</span>
            </span>
            {i < flowSteps.length - 1 && <span className={`h-px flex-1 ${s.done ? 'bg-[#047857]' : 'bg-[#E2E8F0]'}`} aria-hidden="true" />}
          </li>
        ))}
      </ol>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,420px)]">
        <div className="order-1 space-y-4">
          <div className="xl:sticky xl:top-24">
            <BookingMap pickup={pickup} destination={destination} stage={stage} distanceKm={tripCoords ? routeInfo?.estimatedDistanceKm : undefined} durationMin={tripCoords ? routeInfo?.estimatedDurationMin : undefined} detecting={detecting} onUseCurrentLocation={detectLocation} pickupCoords={mapPickup} destinationCoords={tripCoords?.destination ?? null} vehicles={nearby} />
            {revealRide && <div className="mt-4 hidden gap-4 xl:grid">{around}</div>}
          </div>
        </div>
        <div className="order-2 space-y-5">
          {/* One box for the whole trip: the route, then the rides for it. */}
          <Card className="overflow-visible p-5 sm:p-6">
            {!isAirport && <>
            <div className="mb-4 flex items-center justify-between gap-3">
              <SectionHeader step={1} title="Your trip" inline />
              {isDaily && (
                <div className="flex rounded-xl bg-[#F1F5F9] p-0.5 text-[12px] font-semibold">
                  <button onClick={() => { setScheduled(false); setScheduledTime(''); setScheduleDate(''); setScheduleSlot(''); }} className={`rounded-lg px-3 py-1.5 transition ${!scheduled ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#5B6B82]'}`}>Now</button>
                  <button onClick={() => setScheduled(true)} className={`flex items-center gap-1 rounded-lg px-3 py-1.5 transition ${scheduled ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#5B6B82]'}`}><CalendarDays size={12} /> Later</button>
                </div>
              )}
            </div>
            <div className="space-y-3">
              <LocationAutocomplete label="PICKUP LOCATION" value={pickup} onChange={setPickup} icon="pickup" placeholder="Carrefour, market, landmark" showGeolocate onGeolocate={detectLocation} detecting={detecting} excludeValue={destination} />
              {(away || abroad) && !pickup && <p className="rounded-xl bg-[#F1F5F9] p-3 text-xs text-[#334155]">You are not in Cameroon: type the place where the person travelling will be picked up.</p>}
              <LocationAutocomplete label="DESTINATION" value={destination} onChange={setDestination} icon="destination" placeholder="Where should we take you?" excludeValue={pickup} />
              {scheduled && (
                <div className="space-y-3 rounded-xl border border-[#F1F5F9] bg-[#F8FAFC] p-3.5">
                  <div className="flex items-center gap-2 text-[12px] font-semibold text-[#047857]"><CalendarDays size={14} /> When should we pick you up?</div>
                  <div>
                    <span className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-[#5B6B82]">Date</span>
                    <input type="date" value={scheduleDate} min={todayStr} onChange={(e) => pickDate(e.target.value)} className="w-full rounded-lg border border-[#E2E8F0] bg-white px-3 py-2.5 text-sm outline-none transition focus:border-[#047857]" />
                  </div>
                  <div>
                    <span className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-[#5B6B82]">Time slot</span>
                    <div className="relative">
                      <Clock size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#5B6B82]" />
                      <select value={scheduleSlot} onChange={(e) => pickSlot(e.target.value)} className="w-full appearance-none rounded-lg border border-[#E2E8F0] bg-white py-2.5 pl-9 pr-9 text-sm font-semibold text-[#0F172A] outline-none transition focus:border-[#047857]">
                        <option value="">Select a pickup time</option>
                        {(!scheduleSlot || TIME_SLOTS.includes(scheduleSlot) ? TIME_SLOTS : [...TIME_SLOTS, scheduleSlot].sort()).map((slot) => (
                          <option key={slot} value={slot}>{slot}</option>
                        ))}
                      </select>
                      <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[#5B6B82]" />
                    </div>
                  </div>
                  {scheduleDate && scheduleSlot && <p className="text-[11px] font-semibold text-[#475569]">Pickup set for {showTripTime(tripTime(`${scheduleDate}T${scheduleSlot}`) ?? new Date())}{abroad && ' (time in Cameroon)'}</p>}
                </div>
              )}
            </div>
            {(
              <div className="mt-3">
                {!showLandmark && !landmark && !pickupNote ? (
                  <button onClick={() => setShowLandmark(true)} className="flex items-center gap-1.5 text-xs font-semibold text-[#047857] hover:underline"><MapPin size={13} /> No exact address? Add a landmark</button>
                ) : (
                  <div className="space-y-2.5 rounded-xl border border-[#F1F5F9] bg-[#F8FAFC] p-3.5">
                    <div className="flex items-center gap-2 text-[12px] font-semibold text-[#047857]"><MapPin size={14} /> Help your driver find you</div>
                    <input value={landmark} onChange={(e) => setLandmark(e.target.value)} placeholder="Nearby landmark (e.g. behind Total Station)" className="w-full rounded-lg border border-[#E2E8F0] bg-white px-3 py-2.5 text-sm outline-none focus:border-[#047857]" />
                    <textarea value={pickupNote} onChange={(e) => setPickupNote(e.target.value)} rows={2} placeholder="Extra instructions (e.g. yellow gate, beside the pharmacy)" className="w-full rounded-lg border border-[#E2E8F0] bg-white px-3 py-2.5 text-sm outline-none focus:border-[#047857]" />
                    <p className="text-[11px] text-[#5B6B82]">Your driver sees this along with your pickup pin.</p>
                  </div>
                )}
              </div>
            )}
            {savedSpots}
            </>}
            {isAirport && <SectionHeader step={1} title="Your trip" />}
            {isAirport && (away || abroad) && !pickup && (specialMode === 'intercity' || airportDirection === 'dropoff') && <p className="mb-4 rounded-xl bg-[#F1F5F9] p-3 text-xs text-[#334155]">You are not in Cameroon: type the place where the person travelling will be picked up.</p>}
            {revealRide && (
            <div className={isAirport ? '' : 'mt-5 border-t border-[#F1F5F9] pt-5'}>
            {!isAirport && <SectionHeader step={2} title={isDelivery ? 'Your package' : 'Choose your ride'} />}
            {isDaily && (
              <div className="space-y-3">
                {busy && <p role="status" className="flex items-start gap-2 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3 text-xs text-[#854D0E]"><TrendingUp size={15} className="mt-0.5 shrink-0" /><span><strong className="block">{`Busy time: +${Math.round(busy.busy_pct)}%`}</strong>{busy.busy_reason === 'demand' ? 'Many people are asking for a ride right now.' : 'This is a busy hour.'} The increase stays under the maximum set by the authorities. The price you see is the one you pay.</span></p>}
                {journeyInsights && <JourneyInsightsPanel insights={journeyInsights} audience="customer" />}
                {border && <BorderCard plan={border} onPlace={(side, place) => (side === 'pickup' ? setPickup(place) : setDestination(place))} />}
                {quotesError && !border && (
                  <div className="flex items-center justify-between rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-[12px] text-[#DC2626]"><span>{quotesError}</span><button onClick={fetchQuotes} className="rounded-lg bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-white">Retry</button></div>
                )}
                {!quotesError && quotesExpiresAt && (quotesExpired
                  ? <div className="flex items-center justify-between rounded-xl border border-[#f0d8a8] bg-[#FFFBEB] px-3.5 py-2.5 text-[12px] text-[#8a6d1f]"><span>Your fares have expired.</span><button onClick={fetchQuotes} className="rounded-lg bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-white">Refresh fares</button></div>
                  : <p className="text-[11px] text-[#5B6B82]">Live fares from MboaExpress · valid for {Math.max(0, Math.ceil((quotesExpiresAt - nowTick) / 1000))}s</p>)}
                <div className="space-y-2.5">
                {!border && eligibleRides.map((option) => {
                  const active = selectedRideId === option.id;
                  const Icon = RIDE_ICONS[option.iconName];
                  const q = quotes[option.serviceType];
                  const priced = Boolean(q);
                  return <button key={option.id} onClick={() => selectRide(option)} disabled={!priced || (option.id === 'moto' && luggage > 0)} className={`relative flex w-full items-center gap-3 rounded-2xl border-2 p-3.5 text-left transition sm:p-4 ${active ? 'border-[#047857] bg-[#ECFDF5] shadow-[0_6px_20px_rgba(13,119,112,0.12)]' : 'border-[#E2E8F0] hover:border-[#CBD5E1] hover:bg-[#F8FAFC]'} ${!priced || (option.id === 'moto' && luggage > 0) ? 'cursor-not-allowed opacity-60' : ''}`}>
                    <div className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl ${active ? 'bg-[#047857] text-white' : 'bg-[#F1F5F9] text-[#047857]'}`}><Icon size={21} /></div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1"><p className="text-sm font-semibold text-[#0F172A]">{option.label}</p>{option.badge && <span className="whitespace-nowrap rounded-full bg-[#FFFBEB] px-2 py-0.5 text-[11px] font-bold text-[#B45309]">{option.badge}</span>}</div>
                      <p className="mt-0.5 text-[12px] text-[#5B6B82]">{option.id === 'moto' && luggage > 0 ? 'Not possible with luggage' : option.id === 'moto' && motoZone ? `Motos are not allowed in ${motoZone} at this time` : option.description}</p>
                      <div className="mt-1.5 flex items-center gap-2.5 text-[11px] font-semibold">
                        
                        <span className="flex items-center gap-1 text-[#5B6B82]"><Users size={11} /> {option.capacity} {option.capacity === 1 ? 'seat' : 'seats'}</span>
                      </div>
                    </div>
                    <span className="shrink-0 text-right">{priced ? <><strong className="block text-lg font-bold leading-none text-[#0F172A]">{formatCurrency(q.total)}</strong>{q.busy_reason === 'ceiling' && <small className="block text-[11px] font-semibold text-[#047857]">Official taxi limit</small>}{q.busy_pct > 0 && q.base_total ? <small className="block text-[11px] text-[#5B6B82] line-through">{formatCurrency(q.base_total)}</small> : null}<small className="text-[11px] text-[#5B6B82]">{abroad ? euros(q.total) : 'total fare'}</small></> : <span className="text-[12px] text-[#5B6B82]">{quotesLoading ? 'Getting fare...' : '—'}</span>}</span>
                  </button>;
                })}
                </div>
                {selectedRideId === 'private_driver' && (
                  <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
                    <p className="mb-2 text-xs font-semibold text-[#0F172A]">Professional driver for your trip</p>
                    <div className="grid grid-cols-2 gap-2">
                      <button onClick={() => setDriverOption('driver_and_vehicle')} className={`rounded-lg border px-3 py-2.5 text-left text-xs font-semibold transition ${driverOption === 'driver_and_vehicle' ? 'border-[#047857] bg-[#ECFDF5] text-[#047857]' : 'border-[#E2E8F0] text-[#5B6B82] hover:border-[#CBD5E1]'}`}><CarFront size={15} className="mb-1 block" />MboaExpress vehicle</button>
                      <button onClick={() => setDriverOption('driver_only')} className={`rounded-lg border px-3 py-2.5 text-left text-xs font-semibold transition ${driverOption === 'driver_only' ? 'border-[#047857] bg-[#ECFDF5] text-[#047857]' : 'border-[#E2E8F0] text-[#5B6B82] hover:border-[#CBD5E1]'}`}><UserRound size={15} className="mb-1 block" />My vehicle</button>
                    </div>
                    <p className="mt-2 text-[11px] text-[#5B6B82]">{driverOption === 'driver_only' ? 'A professional MboaExpress driver will drive your own vehicle.' : 'MboaExpress provides both the professional driver and the vehicle.'}</p>
                  </div>
                )}
                {selectedRideId === 'coride' && (
                  <div className="flex items-start gap-2 rounded-xl border border-[#FEF9C3] bg-[#FEF9C3] p-3.5 text-[12px] text-[#854D0E]"><Users size={14} className="mt-0.5 shrink-0" /><span>You will be matched with compatible passengers heading the same way. The fare is shared, saving you up to 30%.</span></div>
                )}
                {isMoto && <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFBEB] px-4 py-3"><div className="flex items-center justify-between"><div className="flex items-center gap-2.5"><Shield size={16} className="text-[#0F172A]" /><div><p className="text-xs font-semibold">Moto Pro</p><p className="text-[11px] text-[#5B6B82]">Verified driver · helmets required for driver and passenger</p></div></div><button onClick={() => { const next = !motoPro; setMotoPro(next); if (!next) setHelmetConfirmed(false); }} className={`relative h-6 w-11 rounded-full ${motoPro ? 'bg-[#0F172A]' : 'bg-[#E2E8F0]'}`}><span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${motoPro ? 'left-[22px]' : 'left-0.5'}`} /></button></div>{motoPro && <button onClick={() => setHelmetConfirmed(!helmetConfirmed)} className="mt-3 flex w-full items-center gap-2.5 rounded-lg border border-[#E2E8F0] bg-white px-3 py-2.5 text-left"><span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border-2 ${helmetConfirmed ? 'border-[#0F172A] bg-[#0F172A]' : 'border-[#94A3B8]'}`}>{helmetConfirmed && <Check size={11} className="text-white" strokeWidth={3} />}</span><span className="text-[12px] font-medium text-[#334155]">I understand the driver will provide a helmet and I will wear one for the whole trip.</span></button>}</div>}
                <div className="pt-2"><NumberStepper inline label="Passengers" icon={<Users size={16} />} value={passengers} min={1} max={maxPassengers} onChange={setPassengers} hint={isMoto ? 'A moto carries 1 passenger.' : selectedRideId === 'coride' ? 'Co-Ride: up to 2 seats.' : 'Up to 4 passengers. The fare is fixed by distance.'} /></div>
                {!isMoto && selectedRideId !== 'coride' && <NumberStepper inline label="Luggage" icon={<Briefcase size={16} />} value={luggage} min={0} max={10} onChange={setLuggage} unit={(n) => (n === 0 ? 'None' : String(n))} hint="Suitcases for the boot. Hand bags do not count." />}
                {!isMoto && <GroupFit luggage={luggage} passengers={passengers} />}
              </div>
            )}
            {isPrivateDriver && <div className="space-y-4">{aiAssessment && <AiJourneyPanel assessment={aiAssessment} onApply={applyAiRecommendation} formatCurrency={formatCurrency} />}<div className="flex gap-2"><button onClick={() => setDriverOption('driver_and_vehicle')} className={`rounded-lg px-3 py-2 text-xs font-semibold ${driverOption === 'driver_and_vehicle' ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#F8FAFC] text-[#5B6B82]'}`}><CarFront size={14} className="mr-1 inline" />Driver + vehicle</button><button onClick={() => setDriverOption('driver_only')} className={`rounded-lg px-3 py-2 text-xs font-semibold ${driverOption === 'driver_only' ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#F8FAFC] text-[#5B6B82]'}`}><UserRound size={14} className="mr-1 inline" />Driver only</button></div><div className="flex flex-wrap gap-2">{(isPrivateDriverCity ? CITY_TRIP_TYPES : INTERCITY_TRIP_TYPES).map((tt) => <button key={tt.id} onClick={() => { setTripType(tt.id); if (tt.id === 'hourly') setHours(1); if (tt.id === 'full_day') setHours(12); if (tt.id === 'multi_day') setHours(24); }} className={`flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold ${tripType === tt.id ? 'border-[#047857] bg-[#ECFDF5] text-[#047857]' : 'border-[#E2E8F0] text-[#5B6B82]'}`}>{tt.icon}{tt.label}</button>)}</div>
              {isHourly && <NumberStepper label="Hours" icon={<Clock size={16} />} value={hours} min={1} max={11} onChange={setHours} unit={(n) => `${n} h`} hint={discount > 0 ? `${discount}% off for ${hours} hours or more. For 12 hours choose Full day.` : 'Save 5% from 2 hours, 10% from 4 hours, 15% from 8 hours.'} />}
              {isMultiDay && <NumberStepper label="Days" icon={<CalendarDays size={16} />} value={Math.max(1, Math.ceil(hours / 24))} min={1} max={14} onChange={(d) => setHours(d * 24)} unit={(n) => `${n} day${n > 1 ? 's' : ''}`} />}
            </div>}
            {isAirport && (
              <SpecialTripPanel
                mode={specialMode} setMode={(m) => { setSpecialMode(m); setScheduledTime(''); setVehicle('Car'); }}
                direction={airportDirection} setDirection={setAirportDirection}
                airports={sortedAirports} airportsLoading={airportsLoading} airportSearch={airportSearch} setAirportSearch={setAirportSearch}
                selectedAirport={selectedAirport} setSelectedAirport={setSelectedAirport}
                flightNumber={flightNumber} setFlightNumber={setFlightNumber}
                flightTime={flightTime} setFlightTime={setFlightTime}
                international={flightInternational} setInternational={setFlightInternational}
                pickup={pickup} setPickup={setPickup} destination={destination} setDestination={setDestination}
                scheduledTime={scheduledTime} setScheduledTime={setScheduledTime}
                passengers={passengers} setPassengers={setPassengers}
                luggage={luggage} setLuggage={setLuggage}
                vehicle={vehicle} setVehicle={setVehicle}
                motoReason={luggage > 0 ? 'No suitcases on a moto. Set luggage to None to choose it.' : passengers > 1 ? 'A moto carries one passenger.' : !airportMotoAllowed || (specialQuote && !airportMotoQuoted) ? 'Too far for a moto.' : null}
                intercityKind={intercityKind} setIntercityKind={setIntercityKind}
                info={specialInfo} quote={specialQuote} quotesLoading={specialLoading} quoteError={specialError}
                formatCurrency={formatCurrency}
                onLocate={detectLocation} locating={detecting}
                onNormalRide={() => selectCategory('daily')} onCoRide={() => onNavigate('coride')}
              />
            )}
            {isDelivery && <div className="space-y-3"><textarea value={packageDesc} onChange={(e) => setPackageDesc(e.target.value)} placeholder="What are you sending? Size, weight, contents..." rows={2} className="w-full rounded-xl border border-[#E2E8F0] p-3 text-sm outline-none focus:border-[#047857]" /><div className="grid grid-cols-2 gap-2"><button onClick={() => setDeliveryVehicle('moto')} className={`rounded-xl border p-3 text-left ${deliveryVehicle === 'moto' ? 'border-[#047857] bg-[#ECFDF5]' : 'border-[#E2E8F0]'}`}><Bike size={18} className="text-[#047857]" /><p className="mt-1 text-xs font-semibold">Moto delivery</p><p className="text-[11px] text-[#5B6B82]">Small packages</p></button><button onClick={() => setDeliveryVehicle('car')} className={`rounded-xl border p-3 text-left ${deliveryVehicle === 'car' ? 'border-[#047857] bg-[#ECFDF5]' : 'border-[#E2E8F0]'}`}><CarFront size={18} className="text-[#047857]" /><p className="mt-1 text-xs font-semibold">Car delivery</p><p className="text-[11px] text-[#5B6B82]">Larger items</p></button></div></div>}
            {!isDelivery && <div className="mt-4"><RiderFields rider={rider} onChange={setRider} known={loved} /></div>}
            {isAirport && (specialMode === 'intercity' || airportDirection === 'dropoff') && savedSpots}
            </div>
            )}
          </Card>

          {/* Review & confirm */}
          {revealPayment && (
          <Card className="p-5 sm:p-6">
            <SectionHeader step={isAirport ? 2 : 3} title="Review & confirm" />
            <div className="space-y-2.5">
              <SummaryRow label="Route" value={routeLabel} />
              {landmark.trim() && <SummaryRow label="Landmark" value={landmark.trim()} />}
              {pickupNote.trim() && <SummaryRow label="Instructions" value={pickupNote.trim()} />}
              <SummaryRow label="Ride" value={vehicleLabel} />
              {scheduled && scheduledTime && <SummaryRow label="Pickup time" value={showTripTime(tripTime(scheduledTime) ?? new Date())} />}
              {!isDelivery && <SummaryRow label="Passengers" value={String(passengers)} />}
              {!isDelivery && luggage > 0 && <SummaryRow label="Luggage" value={`${luggage} suitcase${luggage > 1 ? 's' : ''}`} />}
              {rider.on && <SummaryRow label="Travelling" value={rider.name} />}
              {busy && isDaily && selectedQuote && selectedQuote.busy_pct > 0 && <SummaryRow label="Busy time" value={`+${Math.round(selectedQuote.busy_pct)}%`} />}
              <div className="mt-1 space-y-2 rounded-xl bg-[#F8FAFC] p-3.5">
                {isDaily || isDelivery
                  ? <div className="flex items-center justify-between text-[12px] text-[#5B6B82]"><span>Distance & time</span><span className="font-semibold text-[#334155]">~{routeInfo?.estimatedDistanceKm ?? '—'} km · {routeInfo?.estimatedDurationMin ?? '—'} min</span></div>
                  : <><div className="flex items-center justify-between text-[12px] text-[#5B6B82]"><span>Base fare</span><span className="font-semibold text-[#334155]">{formatCurrency(baseFare)}</span></div><div className="flex items-center justify-between text-[12px] text-[#5B6B82]"><span>Distance & time</span><span className="font-semibold text-[#334155]">Included</span></div></>}
                {promoOff > 0 && <div className="flex items-center justify-between text-[12px] font-semibold text-[#047857]"><span>Discount code <span translate="no">{promo?.code}</span></span><span>−{formatCurrency(promoOff)}</span></div>}
                {discount > 0 && <div className="flex items-center justify-between text-[12px] text-[#854D0E]"><span>Duration discount</span><span className="font-semibold">−{discount}%</span></div>}
                <div className="flex items-center justify-between border-t border-[#F1F5F9] pt-2"><span className="text-xs font-semibold text-[#0F172A]">Total {isDaily || isDelivery ? 'fixed fare' : 'estimate'}</span><span className="font-display text-lg font-semibold text-[#0F172A]">{formatCurrency(fare)}</span></div>
              </div>
            </div>
            {waitRules && !isDelivery && (() => {
              const min = isAirport && specialMode === 'airport' && airportDirection === 'pickup' ? waitRules.airport_min : isAirport && specialMode === 'intercity' || isPrivateDriver || selectedRideId === 'private_driver' ? waitRules.long_min : isMoto || vehicle === 'Moto' ? waitRules.moto_min : waitRules.city_min;
              const fee = feeFor(waitRules, fare);
              return <p className="mt-3 flex items-start gap-2 text-xs text-[#5B6B82]"><Clock size={14} className="mt-px shrink-0 text-[#047857]" /><span><span>{`Your driver waits ${min} minutes for free at the pickup.`}</span>{fee > 0 && <> <span>{`If you do not come and the ride is paid, ${formatXaf(fee)} is kept for the driver.`}</span></>}</span></p>;
            })()}
            <button onClick={() => setShowPayment(true)} disabled={!canOpenPayment} className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-[#0F172A] py-3.5 text-sm font-semibold text-white transition hover:bg-[#1E293B] disabled:opacity-60">
              <Smartphone size={16} /> Choose payment · {formatCurrency(fare)}
            </button>
          </Card>
          )}
          <div className={`grid gap-4 sm:grid-cols-2 xl:grid-cols-1 ${revealRide ? 'xl:hidden' : ''}`}>{around}</div>

        </div>
      </div>
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[#E2E8F0] bg-white/95 px-4 py-3 shadow-[0_-8px_24px_rgba(13,47,53,0.10)] backdrop-blur-md safe-bottom xl:hidden"><div className="mx-auto flex max-w-lg items-center justify-between gap-3">{fare > 0 ? <div className="shrink-0"><p className="text-[11px] font-semibold uppercase tracking-wider text-[#5B6B82]">{vehicleLabel}</p><p className="font-display text-xl font-semibold text-[#0F172A]">{formatCurrency(fare)}</p></div> : !status && <p className="flex-1 text-xs font-medium leading-snug text-[#475569]">{blockingReason || 'Choose your ride to see the price'}</p>}<button onClick={() => setShowPayment(true)} disabled={!!status || !canOpenPayment} className={`rounded-xl px-5 py-3 text-sm font-semibold transition ${fare > 0 || status ? 'flex-1' : 'shrink-0'} ${status || canOpenPayment ? 'bg-[#0F172A] text-white' : 'bg-[#EEF2F6] text-[#5B6B82]'}`}>{status || 'Choose payment'}</button></div></div><div className="h-20 xl:hidden" />
      {showPayment && (
        <div className="fixed inset-0 z-[1100] flex items-end justify-center bg-[#0F172A]/50 backdrop-blur-sm sm:items-center sm:p-4" onClick={closePayment}>
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl">
            <div className="flex items-center justify-between border-b border-[#F1F5F9] px-5 py-4">
              <div className="flex items-center gap-2.5"><span className="text-[#047857]"><Smartphone size={18} /></span><h3 className="text-base font-semibold text-[#0F172A]">How would you like to pay?</h3></div>
              <button onClick={closePayment} className="flex h-8 w-8 items-center justify-center rounded-lg text-[#5B6B82] transition hover:bg-[#F1F5F9]"><X size={18} /></button>
            </div>
            <div className="max-h-[62vh] overflow-y-auto px-5 py-4">
              <div className="mb-4 flex items-center justify-between rounded-xl border border-[#E2E8F0] bg-[#ECFDF5] px-4 py-3">
                <span className="text-[12px] font-semibold uppercase tracking-[0.12em] text-[#475569]">Total to pay</span>
                <span className="text-right"><span className="block text-lg font-bold text-[#0F172A]">{formatCurrency(fare)}</span>{abroad && <span className="block text-xs text-[#475569]">{euros(fare)}</span>}</span>
              </div>
              {isDaily && (
                <div className="mb-4">
                  <form onSubmit={(e) => { e.preventDefault(); void applyPromo(promoCode); }} className="flex gap-2">
                    <input value={promoCode} onChange={(e) => setPromoCode(e.target.value.toUpperCase().slice(0, 20))} placeholder="Discount code" aria-label="Discount code" autoCapitalize="characters" autoComplete="off" className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-[#E2E8F0] px-3 text-sm font-semibold uppercase outline-none placeholder:font-normal placeholder:normal-case focus:border-[#047857]" />
                    {promoOff > 0
                      ? <button type="button" onClick={() => { setPromoCode(''); void applyPromo(''); }} className="rounded-xl border border-[#E2E8F0] px-4 text-xs font-semibold">Remove</button>
                      : <button type="submit" disabled={!promoCode.trim()} className="rounded-xl bg-[#0F172A] px-4 text-xs font-semibold text-white disabled:opacity-40">Apply</button>}
                  </form>
                  {promoOff > 0 && <p role="status" className="mt-1.5 text-xs font-semibold text-[#047857]">{`You save ${formatCurrency(promoOff)} on this trip.`}</p>}
                  {promoError && <p role="alert" className="mt-1.5 text-xs font-semibold text-[#B91C1C]">{promoError}</p>}
                </div>
              )}
              <div className="space-y-2">
                {[...paymentOptions].sort((a, b) => Number(usable(b)) - Number(usable(a))).map((method) => {
                  const selected = payment === method;
                  const ok = usable(method);
                  return (
                    <button key={method} onClick={() => setPayment(method)} disabled={!ok} className={`flex w-full disabled:opacity-50 items-center gap-3 rounded-xl border-2 p-3.5 text-left transition ${selected ? 'border-[#047857] bg-[#ECFDF5] shadow-[0_4px_14px_rgba(13,119,112,0.1)]' : 'border-[#E2E8F0] hover:border-[#CBD5E1] hover:bg-[#F8FAFC]'}`}>
                      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${selected ? 'bg-white' : 'bg-[#F8FAFC]'}`}><span className={`h-3 w-3 rounded-full ${paymentDotColor(method)}`} /></span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-[#0F172A]">{method}</p>
                        <p className="text-[11px] text-[#5B6B82]">{ok ? paymentHint(method) : noCash && /cash/i.test(method) ? 'Not after several missed rides: pay in advance' : 'Not available yet'}</p>
                      </div>
                      <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${selected ? 'border-[#047857] bg-[#047857]' : 'border-[#CBD5E1]'}`}>{selected && <Check size={12} className="text-white" strokeWidth={3} />}</span>
                    </button>
                  );
                })}
              </div>
              {isCash && rider.on && <p className="mt-3 rounded-xl bg-[#FFFBEB] p-3 text-xs font-semibold text-[#854D0E]">{`${rider.name || 'The person travelling'} will have to pay the driver ${formatCurrency(fare)} in cash. To pay yourself, choose your wallet or a card.`}</p>}
              {!rider.on && !abroad && isDaily && selectedQuote && !quotesExpired && !promoOff && <AskToPay quoteId={selectedQuote.quote_id} pickup={pickup} destination={destination} amount={Math.min(fare, selectedQuote.base_total ?? fare)} />}
              {isCash && (
                <div className="mt-3 rounded-xl border border-[#F1F5F9] bg-[#F8FAFC] p-3.5">
                  <p className="text-[12px] font-semibold text-[#047857]">Need change?</p>
                  <p className="mt-0.5 text-[11px] text-[#5B6B82]">Tell your driver which note you'll pay with so they bring the right change.</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {[1000, 2000, 5000, 10000].map((n) => (
                      <button key={n} onClick={() => setCashChangeFor(cashChangeFor === String(n) ? '' : String(n))} className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${cashChangeFor === String(n) ? 'border-[#047857] bg-[#ECFDF5] text-[#0F172A]' : 'border-[#E2E8F0] text-[#334155] hover:border-[#CBD5E1]'}`}>{formatCurrency(n)}</button>
                    ))}
                  </div>
                </div>
              )}
              {isWallet && (
                <div className={`mt-3 flex items-center justify-between rounded-xl border p-3.5 ${walletShort ? 'border-[#FECACA] bg-[#FEF2F2]' : 'border-[#F1F5F9] bg-[#ECFDF5]'}`}>
                  <div>
                    <p className="text-[12px] font-semibold text-[#0F172A]">MboaExpress Wallet balance</p>
                    <p className="text-sm font-semibold text-[#047857]">{formatCurrency(walletBalance)}</p>
                  </div>
                  {walletShort
                    ? <button onClick={() => onNavigate('wallet')} className="rounded-lg bg-[#0F172A] px-3 py-2 text-xs font-semibold text-white transition hover:bg-[#1E293B]">Top up</button>
                    : <span className="flex items-center gap-1 text-[11px] font-semibold text-[#15803D]"><CheckCircle2 size={13} /> Covers this ride</span>}
                </div>
              )}
              {walletShort && <p className="mt-1.5 text-[12px] text-[#DC2626]">Your balance is too low for this ride. Add money to pay with your wallet.</p>}
            </div>
            <div className="border-t border-[#F1F5F9] px-5 py-4">
              <button onClick={submit} disabled={!!status || !canSubmit} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#0F172A] py-3.5 text-sm font-semibold text-white transition hover:bg-[#1E293B] disabled:opacity-60">
                {status ? <><LogoMark size={22} mode="loop" title="" /> {status}</> : <>Confirm ride · {formatCurrency(fare)}</>}
              </button>
              {!canSubmit && !status && <p className="mt-2 text-center text-[12px] text-[#B45309]">{blockingReason}</p>}
              <div className="mt-2 flex items-center justify-center gap-2 text-[11px] text-[#5B6B82]"><ShieldCheck size={13} className="text-[#047857]" /> Fixed fare · Verified drivers · SOS in the Safety center</div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

interface Quote { quote_id: string; total: number; capacity: number; expires_at: string; base_total?: number; busy_pct: number; busy_reason?: string | null }

/** People I already booked for: one tap instead of typing their number again. */
function useLovedOnes(userId: string | undefined): { name: string; phone: string }[] {
  const [list, setList] = useState<{ name: string; phone: string }[]>([]);
  useEffect(() => {
    if (!userId) return;
    supabase.from('ride_requests').select('rider_name, rider_phone').eq('user_id', userId).not('rider_phone', 'is', null).order('created_at', { ascending: false }).limit(30).then(({ data }) => {
      const seen = new globalThis.Map<string, { name: string; phone: string }>();
      for (const r of (data ?? []) as { rider_name: string | null; rider_phone: string }[]) if (r.rider_name && !seen.has(r.rider_phone)) seen.set(r.rider_phone, { name: r.rider_name, phone: r.rider_phone });
      setList([...seen.values()].slice(0, 5));
    });
  }, [userId]);
  return list;
}

// Live availability near the pickup (approximate, anonymous).
function NearbyAvailability({ vehicles, loading, hasPickup }: { vehicles: MapVehicle[]; loading: boolean; hasPickup: boolean }) {
  const eta = (km?: number) => (km == null ? null : Math.max(2, Math.round(km / 0.33) + 1)); // ~20 km/h in town
  const rows = (['car', 'moto'] as const).map((kind) => {
    const list = vehicles.filter((v) => v.kind === kind);
    return { kind, count: list.length, eta: eta(list[0]?.distanceKm) };
  });
  return (
    <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-card">
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold text-[#0F172A]">Drivers near you</p>
        <span className="flex items-center gap-1.5 text-[11px] font-semibold text-[#047857]"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#10B981]" /> Live</span>
      </div>
      <p className="mt-0.5 text-[12px] text-[#5B6B82]">{hasPickup ? 'Around your pickup' : 'Around Douala centre · set a pickup for your area'}</p>
      {loading ? (
        <p className="mt-3 flex items-center gap-2 text-xs text-[#5B6B82]"><LogoMark size={24} mode="loop" title="" /> Looking for drivers…</p>
      ) : vehicles.length === 0 ? (
        <p className="mt-3 rounded-xl bg-[#FFFBEB] p-3 text-xs text-[#B45309]">No drivers online nearby right now. You can still book: we keep looking for 20 minutes.</p>
      ) : (
        <div className="mt-3 space-y-2">
          {rows.map((r) => (
            <div key={r.kind} className={`flex items-center justify-between rounded-xl px-3 py-2.5 ${r.count ? 'bg-[#F8FAFC]' : 'bg-[#F8FAFC] opacity-60'}`}>
              <span className="flex items-center gap-2.5 text-xs font-semibold text-[#0F172A]">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0F172A] text-[#FACC15]">{r.kind === 'car' ? <CarFront size={16} /> : <Bike size={16} />}</span>
                {r.kind === 'car' ? 'Cars' : 'Motos'} <span className="font-normal text-[#5B6B82]">· {r.count} available</span>
              </span>
              <span className="text-xs font-semibold text-[#047857]">{r.eta ? `~${r.eta} min` : '—'}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function BookAgain({ routes, onPick }: { routes: { pickup: string; destination: string }[]; onPick: (r: { pickup: string; destination: string }) => void }) {
  if (!routes.length) return null;
  return (
    <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-card">
      <p className="text-sm font-semibold text-[#0F172A]">Book again</p>
      <p className="mt-0.5 text-[12px] text-[#5B6B82]">One tap fills in a recent route</p>
        <div className="mt-3 space-y-2">
          {routes.map((r) => (
            <button key={`${r.pickup}→${r.destination}`} onClick={() => onPick(r)} className="group flex w-full items-center gap-3 rounded-xl bg-[#F8FAFC] px-3 py-2.5 text-left transition hover:bg-[#ECFDF5]">
              <Repeat size={15} className="shrink-0 text-[#047857]" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-semibold text-[#0F172A]">{r.destination.split(',')[0]}</span>
                <span className="block truncate text-[11px] text-[#5B6B82]">from {r.pickup.split(',')[0]}</span>
              </span>
              <ChevronRight size={15} className="shrink-0 text-[#CBD5E1] group-hover:text-[#047857]" />
            </button>
          ))}
        </div>
    </div>
  );
}

function SectionHeader({ step, title, inline = false }: { step: number; title: string; inline?: boolean }) {
  return (
    <div className={`flex items-center gap-2.5 ${inline ? '' : 'mb-4'}`}>
      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#ECFDF5] text-[12px] font-bold text-[#047857]">{step}</span>
      <h3 className="text-sm font-semibold text-[#0F172A]">{title}</h3>
    </div>
  );
}

function SummaryRow({ label, value, valueClass = '' }: { label: string; value: string; valueClass?: string }) {
  return (
    <div className="flex items-start justify-between gap-2">
      <span className="text-[12px] font-medium text-[#5B6B82]">{label}</span>
      <span className={`max-w-[60%] truncate text-right text-xs font-semibold text-[#0F172A] ${valueClass}`}>{value}</span>
    </div>
  );
}

export function FindCoRides() {
  const { user } = useAuth();
  const { country, formatCurrency } = useCountry();
  const [allCorides, setAllCorides] = useState<CoRide[]>([]);
  const [loading, setLoading] = useState(true);
  const [bookingId, setBookingId] = useState<string | null>(null);
  const [seats, setSeats] = useState(1);
  const [payment, setPayment] = useState('MTN MoMo');
  const [msg, setMsg] = useState('');
  const [pickup, setPickup] = useState('');
  const [destination, setDestination] = useState('');
  const [searched, setSearched] = useState(false);
  const [seatsKey, setSeatsKey] = useState(0);
  const [listKey, setListKey] = useState(0);

  useEffect(() => {
    supabase.from('corides').select('*').eq('status', 'open').gt('departure_time', new Date().toISOString()).order('departure_time').limit(300).then(({ data }) => {
      setAllCorides((data as CoRide[]) ?? []);
      setLoading(false);
    });
  }, [listKey]);

  const matches: CoRideMatch[] = useMemo(() => {
    if (!searched) return [];
    return matchCoRides(pickup, destination, allCorides);
  }, [searched, pickup, destination, allCorides]);

  const handleSearch = () => {
    if (!pickup.trim() && !destination.trim()) return;
    setSearched(true);
  };

  const resetSearch = () => {
    setSearched(false);
    setPickup('');
    setDestination('');
  };

  const book = async (coride: CoRide) => {
    setMsg('');
    const { error } = await supabase.from('coride_bookings').insert({
      coride_id: coride.id, passenger_id: user?.id, seats_booked: seats, payment_method: payment, status: 'confirmed',
    });
    if (error) { setMsg(/SEATS|CORIDE_CLOSED/.test(error.message) ? 'These seats were just taken. Choose another co-ride.' : plainError(error.message, 'Booking failed')); return; }
    // The database takes the seats off the offer.
    setMsg('Seat reserved!'); setSeatsKey((k) => k + 1);
    setBookingId(null);
    setAllCorides((prev) => prev.map((c) => c.id === coride.id ? { ...c, available_seats: Math.max(0, c.available_seats - seats) } : c).filter((c) => c.available_seats > 0 && c.status === 'open'));
  };

  if (loading) return <Spinner />;
  return (
    <>
      <PageHeader title="Find a co-ride" subtitle="Enter your route — AI matches you with private vehicles going your way." />
      <CoRideSeats refresh={seatsKey} onChange={() => setListKey((k) => k + 1)} />
      <Card className="mb-5 p-5">
        <div className="space-y-3">
          <LocationAutocomplete
            label="YOUR PICKUP"
            value={pickup}
            onChange={(v) => { setPickup(v); setSearched(false); }}
            icon="pickup"
            placeholder="e.g. Bastos, Yaoundé"
          />
          <LocationAutocomplete
            label="YOUR DESTINATION"
            value={destination}
            onChange={(v) => { setDestination(v); setSearched(false); }}
            icon="destination"
            placeholder="e.g. Akwa, Douala"
          />
          <div className="flex gap-2">
            <button onClick={handleSearch} disabled={!pickup.trim() && !destination.trim()} className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#0F172A] py-3 text-sm font-semibold text-white transition hover:bg-[#1E293B] disabled:opacity-60">
              <Search size={16} /> Find matching co-rides
            </button>
            {searched && (
              <button onClick={resetSearch} className="rounded-xl border border-[#E2E8F0] px-4 py-3 text-sm font-semibold text-[#5B6B82] transition hover:bg-[#F8FAFC]">Reset</button>
            )}
          </div>
        </div>
      </Card>

      {!searched ? (
        <Card>
          <EmptyState icon={<Search size={24} />} title="Enter your route to find co-rides" subtitle="AI will match you with private vehicles traveling along your route." />
        </Card>
      ) : matches.length === 0 ? (
        <Card>
          <EmptyState icon={<Users size={24} />} title="No matching co-rides found" subtitle="No private vehicles match your route right now. Try broadening your search or check back later." />
        </Card>
      ) : (
        <>
          <div className="mb-4 flex items-center gap-2 rounded-xl bg-[#ECFDF5] px-4 py-3 text-xs font-semibold text-[#047857]">
            <Sparkles size={15} />
            AI found {matches.length} co-ride{matches.length > 1 ? 's' : ''} matching your route
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {matches.map((match) => {
              const cr = match.coride;
              return (
                <Card key={cr.id} className="p-5">
                  <div className="mb-2 flex items-start justify-between">
                    <div>
                      <RouteLine pickup={cr.pickup} destination={cr.destination} />
                      <p className="mt-1 text-xs text-[#5B6B82]">by {cr.owner_name} · {cr.vehicle_info}</p>
                    </div>
                    <span className="rounded-lg bg-[#ECFDF5] px-2 py-1 text-[11px] font-semibold text-[#047857]">{cr.available_seats} seats left</span>
                  </div>
                  <div className="mb-3 flex items-center gap-2 rounded-lg bg-[#F8FAFC] px-3 py-2 text-[11px] font-medium text-[#047857]">
                    <Sparkles size={12} className="shrink-0" />
                    {match.reason}
                  </div>
                  <div className="flex items-center gap-4 text-xs text-[#5B6B82]">
                    <span className="flex items-center gap-1"><Clock3 size={13} /> {timeUntil(cr.departure_time)}</span>
                    <span className="flex items-center gap-1"><Users size={13} /> {cr.total_seats} total</span>
                  </div>
                  <div className="mt-4 flex items-center justify-between border-t border-[#F1F5F9] pt-4">
                    <span className="font-display text-lg font-semibold">{formatCurrency(cr.price_per_seat)}<span className="text-[12px] font-normal text-[#5B6B82]"> /seat</span></span>
                    {bookingId !== cr.id && (
                      <button onClick={() => { setBookingId(cr.id); setSeats(1); setMsg(''); }} className="rounded-lg bg-[#0F172A] px-4 py-2 text-xs font-semibold text-white">Book seat</button>
                    )}
                  </div>
                  {bookingId === cr.id && (
                    <div className="mt-3 space-y-3 rounded-2xl bg-[#F8FAFC] p-3">
                      <NumberStepper compact inline label="Seats" icon={<Users size={16} />} value={seats} min={1} max={Math.max(1, cr.available_seats)} onChange={setSeats} />
                      <label className="flex items-center justify-between gap-3 text-sm font-semibold text-[#334155]">Payment
                        <select value={payment} onChange={(e) => setPayment(e.target.value)} className="rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-sm outline-none focus:border-[#047857]">
                          {country.payment_methods.map((m) => <option key={m}>{m}</option>)}
                        </select>
                      </label>
                      <div className="flex items-center gap-2">
                        <button onClick={() => setBookingId(null)} className="rounded-xl border border-[#E2E8F0] bg-white px-4 py-2.5 text-sm font-semibold text-[#475569]">Cancel</button>
                        <button onClick={() => book(cr)} className="flex-1 rounded-xl bg-[#047857] py-2.5 text-sm font-semibold text-white hover:bg-[#065F46]">Book {seats} seat{seats > 1 ? 's' : ''} · {formatCurrency(cr.price_per_seat * seats)}</button>
                      </div>
                    </div>
                  )}
                </Card>
              );
            })}
          </div>
        </>
      )}
      {msg && <p className="mt-4 flex items-center gap-2 text-sm font-semibold text-[#047857]"><CheckCircle2 size={16} /> {msg}</p>}
    </>
  );
}

export function TripHistory({ onNavigate }: { onNavigate?: (view: string) => void }) {
  const { user } = useAuth();
  const { formatCurrency } = useCountry();
  const [trips, setTrips] = useState<RideRequest[]>([]);
  const [archivedIds, setArchivedIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'recent' | 'archive'>('recent');
  const [open, setOpen] = useState<RideRequest | null>(null);
  const [query, setQuery] = useState('');
  const ARCHIVE_DAYS = 180;

  useEffect(() => {
    if (!user) return;
    Promise.all([
      supabase.from('ride_requests').select('*').eq('user_id', user.id).order('created_at', { ascending: false }).limit(500),
      supabase.from('trip_archive').select('ride_id').eq('user_id', user.id),
    ]).then(([r, a]) => {
      setTrips((r.data as RideRequest[]) ?? []);
      setArchivedIds(new Set(((a.data ?? []) as { ride_id: string }[]).map((x) => x.ride_id)));
      setLoading(false);
    });
  }, [user]);

  const old = (t: RideRequest) => Date.now() - new Date(t.created_at).getTime() > ARCHIVE_DAYS * 86400_000;
  const isArchived = (t: RideRequest) => archivedIds.has(t.id) || (old(t) && ['completed', 'cancelled'].includes(t.status));
  const list = trips.filter((t) => (tab === 'archive' ? isArchived(t) : !isArchived(t)))
    .filter((t) => !query || `${t.pickup} ${t.destination} ${t.driver_name ?? ''}`.toLowerCase().includes(query.toLowerCase()));
  const spent = trips.filter((t) => t.status === 'completed').reduce((s, t) => s + t.fare, 0);

  const setArchive = async (t: RideRequest, archive: boolean) => {
    if (!user) return;
    if (archive) await supabase.from('trip_archive').insert({ user_id: user.id, ride_id: t.id });
    else await supabase.from('trip_archive').delete().eq('user_id', user.id).eq('ride_id', t.id);
    setArchivedIds((s) => { const n = new Set(s); if (archive) n.add(t.id); else n.delete(t.id); return n; });
    setOpen(null);
  };

  const exportCsv = () => {
    const rows = [['Date', 'From', 'To', 'Service', 'Driver', `Fare (${currency().code})`, 'Payment', 'Status', 'Trip no.'],
      ...list.map((t) => [new Date(t.created_at).toISOString(), t.pickup, t.destination, t.service_type ?? 'standard', t.driver_name ?? '', String(toMajor(t.fare)), t.payment_method ?? '', t.status, t.id.slice(0, 8).toUpperCase()])];
    const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = `mboaexpress-${tab === 'archive' ? 'archive' : 'trips'}-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  return (
    <>
      <PageHeader title="Trip history" subtitle="Every trip with its full detail and receipt. Older trips move to Archives." action={
        <button onClick={exportCsv} disabled={list.length === 0} className="flex w-fit items-center gap-2 rounded-xl border border-[#E2E8F0] bg-white px-4 py-2.5 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC] disabled:opacity-50"><Download size={14} /> Export (CSV)</button>
      } />
      <div className="mb-4 grid grid-cols-3 gap-3">
        <Card className="p-4"><p className="text-[12px] text-[#5B6B82]">Trips</p><p className="mt-1 font-display text-xl font-bold">{trips.filter((t) => t.status === 'completed').length}</p></Card>
        <Card className="p-4"><p className="text-[12px] text-[#5B6B82]">Spent</p><p className="mt-1 font-display text-xl font-bold">{formatCurrency(spent)}</p></Card>
        <Card className="p-4"><p className="text-[12px] text-[#5B6B82]">In archives</p><p className="mt-1 font-display text-xl font-bold">{trips.filter(isArchived).length}</p></Card>
      </div>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex rounded-xl border border-[#E2E8F0] bg-white p-1">
          {([['recent', 'Recent'], ['archive', 'Archives']] as const).map(([k, t]) => <button key={k} onClick={() => setTab(k)} className={`flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold ${tab === k ? 'bg-[#0F172A] text-white' : 'text-[#475569]'}`}>{k === 'archive' && <Archive size={13} />}{t}</button>)}
        </div>
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search a place or driver" className="rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-sm outline-none focus:border-[#047857] sm:w-64" />
      </div>
      {tab === 'archive' && (
        <div className="mb-4 flex items-start gap-3 rounded-2xl border border-[#A7F3D0] bg-[#ECFDF5] p-4 text-xs text-[#065F46]">
          <ShieldCheck size={18} className="mt-0.5 shrink-0 text-[#047857]" />
          <div>
            <p className="font-semibold">How long we keep your trips</p>
            <p className="mt-1 leading-relaxed">Trips older than {ARCHIVE_DAYS / 30} months move here automatically; you can also archive any trip yourself. Payment records are kept for 10 years, as accounting rules (OHADA) require. Precise locations and personal details are kept only as long as needed for safety, disputes and the law, then anonymised, in line with Cameroon's Law No. 2024/017 on personal data protection. You can export your history at any time and ask for your data from Settings &gt; Privacy.</p>
          </div>
        </div>
      )}
      <Card>
        {loading ? <Spinner /> : list.length === 0 ? (
          <EmptyState icon={tab === 'archive' ? <Archive size={24} /> : <Clock3 size={24} />} title={tab === 'archive' ? 'Archives are empty' : 'No trips yet'} subtitle={tab === 'archive' ? 'Archived and older trips are kept here.' : 'Your rides appear here with their receipt.'} />
        ) : (
          <div className="divide-y divide-[#F1F5F9]">
            {list.map((trip) => (
              <button key={trip.id} onClick={() => setOpen(trip)} className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left transition hover:bg-[#F8FAFC] sm:px-6">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#F8FAFC] text-[#047857]">{trip.vehicle_type === 'Moto' ? <Bike size={18} /> : <CarFront size={18} />}</div>
                  <div className="min-w-0">
                    <RouteLine pickup={trip.pickup} destination={trip.destination} />
                    <p className="mt-0.5 text-[12px] text-[#5B6B82]">{new Date(trip.created_at).toLocaleDateString([], { day: '2-digit', month: 'short', year: 'numeric' })} · {trip.payment_method}{trip.driver_name ? ` · ${trip.driver_name}` : ''}</p>
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-sm font-semibold">{formatCurrency(trip.fare)}</p>
                  <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${tripStatus(trip.status).cls}`}>{tripStatus(trip.status).label}</span>
                </div>
              </button>
            ))}
          </div>
        )}
      </Card>
      <TripDetail ride={open} mode="passenger" onClose={() => setOpen(null)} archived={open ? isArchived(open) : false}
        onArchive={open && ['completed', 'cancelled'].includes(open.status) ? (a) => setArchive(open, a) : undefined}
        onBookAgain={open ? () => { setRouteIntent({ pickup: open.pickup, destination: open.destination }); onNavigate?.('book'); } : undefined}
        onReport={() => onNavigate?.('complaints')} />
    </>
  );
}
