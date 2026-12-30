import { PointsSwitch } from '@/components/Points';
import { usePoints } from '@/lib/points';
import { setWorkMode, useWorkMode, workMode } from '@/lib/mode';
import { Fragment, useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Gift, VolumeX, Bike, CarFront, Lock, Smartphone, ShieldCheck, Map, Search, Clock3, Users, CheckCircle2, Route, Clock, Package, UserRound, Briefcase, ChevronRight, MapPin, Repeat, ArrowUpDown, ArrowRight, Shield, Sparkles, TrendingUp, Check, X, ChevronDown, Archive, Download, Store } from 'lucide-react';
import { buildJourneyInsights, type VehicleClass } from '@/lib/predictions';
import { LogoMark } from '@/components/Logo';
import { JourneyInsightsPanel } from '@/components/JourneyInsights';
import { AskToPay } from '@/components/FamilyRide';
import { euros, isAbroad, showTripTime, toTripInput, tripIso, tripTime } from '@/lib/abroad';
import { NO_RIDER, riderOk, type Rider } from '@/components/TripExtras';
import { supabase } from '@/lib/supabase';
import { plainError } from '@/lib/jobs';
import { UnpaidTrip } from '@/components/UnpaidTrip';
import { CoRideSeats } from '@/components/CoRideSeats';
import { useAuth } from '@/lib/auth';
import { serviceOpen, useContent } from '@/lib/place';
import { currency, toMajor } from '@/lib/money';
import { useCountry } from '@/lib/country-config';
import { formatXaf } from '@/lib/utils';
import { PageHeader, Card, EmptyState, Spinner, NumberStepper, Price } from '@/components/ui';
import { assessJourney } from '@/lib/journey-ai';
import type { RideRequest, CoRide, VehicleType, ServiceType, Airport } from '@/lib/types';
import { LocationAutocomplete } from '@/components/LocationAutocomplete';
import { FlightCard, SpecialTripPanel, cleanFlightNumber, type SpecialMode, type IntercityKind, type SpecialQuote, type SpecialInfo } from '@/components/SpecialTripPanel';
import { feeFor, loadNoShow, type NoShow } from '@/components/NoShowRules';
import { BookingMap } from '@/components/BookingMap';
import { ServiceArt } from '@/components/ServiceArt';
import { language, translate } from '@/i18n';
import { useAirports } from '@/lib/airports';
import { CITIES, airportLabel, airportOf, fold } from '@/lib/trip-shape';
import { useCoaches } from '@/lib/coaches';
import { PlaceSheet, lastCompany, PurposeSheet, RiderSheet, WhenSheet, type Purpose } from '@/components/BookingSheets';
import { DeluxeJoinSheet } from '@/components/DeluxeJoin';
import { useMembership } from '@/lib/premium';
import { discountText, type DiscountRule } from '@/lib/discount';
import { DealBanner, DealPrice } from '@/components/Deal';
import { NO_CAR, OwnerCarForm, declareCar, ownerCarOk } from '@/components/OwnCar';
import type { LongPlan } from '@/components/LongTrip';
import { SharedSeatNote } from '@/components/SharedTaxi';
import { NO_PARCEL, ParcelForm, parcelReady, type ParcelDraft } from '@/components/ParcelForm';
import { parcelOk, whyNot } from '@/lib/parcel-fit';
import { cityOf, PoolList, setPoolIntent, usePool } from '@/components/Carpool';
import { CityPickup, CityRoute } from '@/components/CityRoute';
import { ActionButton } from '@/components/ActionButton';
import { useNamePage } from '@/lib/page-name';
import { hereLabel, useKnownPlaces } from '@/lib/places-search';
import { cameBack } from '@/lib/history';
import { PlaceList } from '@/components/PlaceList';
import { useSavedPlaces } from '@/lib/use-saved-places';
import { useRecentRoutes } from '@/lib/recent-routes';
import { getEligibleRides, type EligibleRide } from '@/lib/services';
import { estimateTrip, geocodeAddress, googleGeocodingEnabled, haversineKm, type LatLng } from '@/lib/geo';
import { connectedMethods, operatorFor, startMobilePayment, type MobileOperator } from '@/lib/payments';
import { isDown, usePayDown } from '@/lib/pay-ways';
import { setBookIntent, setRouteIntent, takeBookIntent, takeRouteIntent, type ServiceKey } from '@/components/ServicePicker';
import { DOUALA_CENTER, fitting, minutesAway, useNearbyDrivers, type MapVehicle } from '@/lib/live-map';
import { RouteLine } from '@/components/RouteStops';
import { GroupPicker, VehicleAdvice } from '@/components/VehicleAdvice';
import { keepSecond, SIZES, sized, useAdvice } from '@/lib/vehicle-size';
import { RelayDoor } from '@/components/Relay';
import { BorderCard, borderPlan, type BorderPlan } from '@/components/Borders';
import { TripDetail, tripStatus } from '@/components/TripDetail';

/** By the hour: a yellow cab, a private car with its driver, or a driver for my car. */
type Hired = 'taxi' | 'private' | 'own';
type Category = 'daily' | 'hourly' | 'travel_delivery';

const CARD = 'Bank card (Visa, Mastercard)';
/** The trip being prepared, for the one who swipes back to this page. */
const DRAFT = 'mbx:draft';
type Draft = { pickup?: string; destination?: string; at?: string; passengers?: number; luggage?: number };
const keepDraft = (d: Draft) => { try { sessionStorage.setItem(DRAFT, JSON.stringify(d)); } catch { /* storage unavailable */ } };
const readDraft = (): Draft | null => { try { return JSON.parse(sessionStorage.getItem(DRAFT) ?? 'null') as Draft | null; } catch { return null; } };
const RIDE_NAME: Record<EligibleRide['id'], string> = { moto: 'Moto', standard: 'Taxi', coride: 'Shared taxi', private_driver: 'Private car' };
/** For work: comfort first, the cheapest last. */
const WORK_ORDER: EligibleRide['id'][] = ['private_driver', 'standard', 'moto', 'coride'];
const RIDE_NOTE: Record<EligibleRide['id'], string> = { moto: 'The fastest', standard: 'Door to door', coride: 'One seat, cheaper', private_driver: 'With its driver' };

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

export function BookRide({ onNavigate }: { onNavigate: (view: string) => void }) {
  const { user, profile, refreshProfile } = useAuth();
  const { country, formatCurrency } = useCountry();
  const content = useContent();
  const { places, addPlace, removePlace } = useSavedPlaces();
  const abroad = isAbroad();
  const [category, setCategory] = useState<Category>('daily');
  const [vehicle, setVehicle] = useState<'Car' | 'Moto'>('Car');
  const [luggage, setLuggage] = useState(0);
  const [second, setSecond] = useState<{ people: number; bags: number } | null>(null);
  const [rider, setRider] = useState<Rider>(NO_RIDER);
  const [atWork] = useState(workMode);
  const [purpose, setPurpose] = useState<Purpose>(() => (atWork ? { business: true, company: lastCompany() } : { business: false, company: '' }));
  const [sheet, setSheet] = useState<'when' | 'later' | 'rider' | 'purpose' | 'home' | 'work' | 'deluxe' | null>(null);
  const deluxe = useMembership();
  // The line of the route box being filled: a place tapped in the list goes there.
  const [line, setLine] = useState<'pickup' | 'destination'>('destination');
  // Chosen on the home page (moto), otherwise a car: something is always selected.
  const [wanted, setWanted] = useState<'moto' | 'standard' | 'private_driver' | 'coride'>(atWork ? 'private_driver' : 'standard');
  const [motoPro, setMotoPro] = useState(false);
  const [helmetConfirmed, setHelmetConfirmed] = useState(false);
  const [pickup, setPickup] = useState('');
  const [landmark, setLandmark] = useState('');
  const [pickupNote, setPickupNote] = useState('');
  // A call to make on the way: the driver reads it in their own language.
  const [quiet, setQuiet] = useState(false);
  const noteOut = [pickupNote.trim(), quiet && purpose.business ? 'Quiet trip please: I have a call.' : ''].filter(Boolean).join(' · ') || null;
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
  const [showPayment, setShowPayment] = useState(false);
  const [quotes, setQuotes] = useState<Record<string, Quote>>({});
  const [quotesLoading, setQuotesLoading] = useState(false);
  const [quotesError, setQuotesError] = useState<string | null>(null);
  const [border, setBorder] = useState<BorderPlan | null>(null);
  const [quotesExpiresAt, setQuotesExpiresAt] = useState<number | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const quoteReqRef = useRef(0);
  const submittingRef = useRef(false);

  const [hours, setHours] = useState(1);
  // A car by the hour ("taxi en course"): a yellow cab, or a private car with its driver.
  const [hired, setHired] = useState<Hired>('taxi');
  const [privateScope, setPrivateScope] = useState<'city' | 'intercity' | null>(null);
  const airports = useAirports();
  const [userRegion, setUserRegion] = useState<string | null>(null);
  const [flightNumber, setFlightNumber] = useState('');
  const [flightTime, setFlightTime] = useState('');
  const [flightInternational, setFlightInternational] = useState(true);
  const [intercityKind, setIntercityKind] = useState<IntercityKind>('intercity');
  // Another city: one way, back the same day, or the driver stays there.
  const [ownerCar, setOwnerCar] = useState(NO_CAR);
  const [plan, setPlan] = useState<LongPlan>({ back: 'one_way', nights: 1, lodged: false });
  const [scheduledTime, setScheduledTime] = useState('');
  const [parcel, setParcel] = useState<ParcelDraft>(NO_PARCEL);
  const [deliveryVehicle, setDeliveryVehicle] = useState<'moto' | 'car'>('moto');

  // The addresses say what kind of trip it is: an airport, another city, or the town.
  const farOpen = serviceOpen(content, 'intercity');
  // Asked for by name on another page: the title says it and this choice comes first.
  const [named, setNamed] = useState(false);
  const [asked, setAsked] = useState(false);
  // Two cities instead of two addresses.
  const [cityMode, setCityMode] = useState(false);
  const [tripCoords, setTripCoords] = useState<{ pickup: LatLng; destination: LatLng } | null>(null);
  const [townRoute, setTownRoute] = useState('');
  // An airport is an address like another, at the normal price. The transfer (the driver
  // follows the flight and waits longer) is one more choice beside the cars.
  const [transfer, setTransfer] = useState(false);
  const routeKey = `${pickup}|${destination}`;
  const air = useMemo<{ airport: Airport; direction: 'pickup' | 'dropoff' } | null>(() => {
    const to = airportOf(destination, airports), from = airportOf(pickup, airports);
    return to ? { airport: to, direction: 'dropoff' } : from ? { airport: from, direction: 'pickup' } : null;
  }, [pickup, destination, airports]);
  // The server has the last word (a border, a trip too short): then it is a normal ride.
  const special: SpecialMode | null = category !== 'daily' || !farOpen || townRoute === routeKey ? null
    : air?.direction === 'pickup' && transfer ? 'airport' : tripCoords && (cityMode || estimateTrip(tripCoords.pickup, tripCoords.destination).isIntercity) ? 'intercity' : null;
  const specialMode: SpecialMode = special ?? 'airport';
  const isAirport = special !== null;
  const pooling = special === 'intercity' && intercityKind === 'coride';
  const pool = usePool(pickup, destination, passengers, special === 'intercity');
  const allPlaces = useKnownPlaces();
  const fromCity = pickup.trim() ? cityOf(pickup, allPlaces) : '', toCity = destination.trim() ? cityOf(destination, allPlaces) : '';
  // Too close to be another city (or a border): the usual page, with its addresses.
  const cityPage = category === 'daily' && farOpen && (special === 'intercity' || (cityMode && townRoute !== routeKey));
  const cities = country.code === 'CM' ? CITIES : (content?.places ?? []).filter((x) => x[0] === country.code).map((x) => x[1]);
  const meetKnown = Boolean(pickup.trim()) && fold(pickup) !== fold(fromCity);
  const selectedAirport = special === 'airport' ? air?.airport ?? null : null;
  const airportDirection = special === 'airport' ? air?.direction ?? null : null;
  const isDaily = category === 'daily' && !isAirport;
  const isHourly = category === 'hourly';
  // A moto takes no suitcase, and as many people as the country allows.
  const motoPeople = content?.country.moto_people ?? 1;
  const airportMotoAllowed = luggage === 0 && passengers <= motoPeople && specialMode === 'airport';
  useEffect(() => {
    if (isAirport && !airportMotoAllowed && vehicle === 'Moto') setVehicle('Car');
  }, [isAirport, airportMotoAllowed, vehicle]);
  useEffect(() => { if (air?.direction !== 'pickup') setTransfer(false); }, [air]);
  // From the airport or to it: not the same flight, nor the time worked out from it.
  const side = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (side.current && air && side.current !== air.direction && (flightTime || flightNumber)) { setFlightNumber(''); setFlightTime(''); setScheduledTime(''); setScheduled(false); }
    if (air) side.current = air.direction;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [air?.direction]);
  const isDelivery = category === 'travel_delivery';
  const isMoto = isDaily && selectedRideId === 'moto';
  const isMotoPro = isMoto && motoPro;
  const destinationDisabled = isHourly;
  // The right vehicle for these people and suitcases, for every way to book but their own car.
  const advice = useAdvice(passengers, luggage);
  const carSize = SIZES[advice?.size ?? 'car'];
  const bigger = Boolean(advice?.size && advice.size !== 'car');
  // A choice that does not carry them gives way to one that does, without a message to close.
  const carries = (id: EligibleRide['id']) => (id === 'moto' || id === 'coride' ? luggage === 0 && passengers <= (id === 'moto' ? motoPeople : 4) : id === 'standard' ? !bigger : advice?.ready !== false);
  useEffect(() => { if (isDaily && selectedRideId && !carries(selectedRideId as EligibleRide['id'])) { setSelectedRideId(''); setRideChosen(false); setNamed(false); setVehicle('Car'); setMotoPro(false); setHelmetConfirmed(false); } });
  // Back to a small group: the choice made for the bigger vehicle goes back to what they came for.
  const wasBigger = useRef(false);
  useEffect(() => { if (wasBigger.current && !bigger && !named && wanted !== 'private_driver' && selectedRideId === 'private_driver') { setSelectedRideId(''); setRideChosen(false); } if (advice) wasBigger.current = bigger; }, [advice, bigger, named, wanted, selectedRideId]);
  useEffect(() => { if (isHourly && hired === 'taxi' && bigger) setHired('private'); }, [isHourly, hired, bigger]);
  const ownCar = (isHourly && hired === 'own') || (special === 'intercity' && intercityKind === 'own_car');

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
  // Both places known and nobody typing: on a phone they fold into one line and the map goes on top.
  const routeBox = useRef<HTMLDivElement>(null);
  const [foldedNow, setFolded] = useState(false);
  const folded = foldedNow && !cityPage;
  // Opened again with "Edit": it folds only when the person says so.
  const editing = useRef(false);
  const [editOpen, setEditOpen] = useState(false);
  const editTrip = (on: boolean) => { editing.current = on; setEditOpen(on); setFolded(!on); };
  const foldSoon = useCallback(() => window.setTimeout(() => { if (!routeBox.current?.contains(document.activeElement) && !editing.current) setFolded(true); }, 350), []);
  useEffect(() => { if (!tripCoords) { setFolded(false); editing.current = false; setEditOpen(false); return; } const t = foldSoon(); return () => window.clearTimeout(t); }, [tripCoords, foldSoon]);
  // The radar makes one turn and a half around a new pickup, then the vehicles stay.
  const [sweeping, setSweeping] = useState(false);
  const sweepAt = mapPickup ? `${mapPickup.lat.toFixed(3)},${mapPickup.lng.toFixed(3)}` : '';
  useEffect(() => { if (!sweepAt) return; setSweeping(true); const t = window.setTimeout(() => setSweeping(false), 6000); return () => window.clearTimeout(t); }, [sweepAt]);

  const hasBuses = (useCoaches().companies ?? []).length > 0 && serviceOpen(content, 'coaches');
  const recentRoutes = useRecentRoutes(user?.id);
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
  // Both vehicles are priced: the advice compares them.
  type OnePrice = { total: number; distance_km: number; duration_min: number } | { error: string };
  const [deliveryPrices, setDeliveryPrices] = useState<Partial<Record<'moto' | 'car', OnePrice>>>({});
  useEffect(() => {
    setDeliveryPrices({});
    if (!isDelivery || !tripCoords) return;
    let alive = true;
    for (const v of ['moto', 'car'] as const) {
      void supabase.rpc('delivery_price', { p_from_lat: tripCoords.pickup.lat, p_from_lng: tripCoords.pickup.lng, p_to_lat: tripCoords.destination.lat, p_to_lng: tripCoords.destination.lng, p_vehicle: v }).then(({ data, error }) => {
        if (!alive) return;
        const m = error?.message ?? '';
        setDeliveryPrices((x) => ({ ...x, [v]: data ? data as OnePrice : { error: /MOTO_ZONE/.test(m) ? 'Motos are not allowed in this district at this time.' : /TOO_FAR|CROSS_BORDER/.test(m) ? 'Small deliveries stay within one city.' : /TRIP_TOO_SHORT/.test(m) ? 'Pickup and drop-off are the same place.' : 'Could not get a price. Check the addresses.' } }));
      });
    }
    return () => { alive = false; };
  }, [isDelivery, tripCoords]);
  const priced = deliveryPrices[deliveryVehicle];
  const deliveryPrice = priced && 'total' in priced ? priced : null, deliveryError = priced && 'error' in priced ? priced.error : '';
  const parcelSet = parcelReady(parcel) && !whyNot(parcel, deliveryVehicle);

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
          passengers, motoPeople,
          isIntercity: routeInfo?.isIntercity ?? false,
          fares: { baseMoto: country.base_fare_moto, perKmMoto: country.per_km_moto, baseCar: country.base_fare_car, perKmCar: country.per_km_car, basePrivate: country.base_fare_private_driver, perKmPrivate: country.per_km_private_driver },
        }).filter((r) => serviceOpen(content, r.id === 'moto' ? 'moto' : r.id === 'coride' ? 'coride' : 'ride') && !(r.id === 'coride' && (scheduledTime || passengers > 4)) && !(rider.care && (r.id === 'moto' || r.id === 'coride')) && !(purpose.business && r.id === 'coride')).sort((a, b) => (purpose.business && !asked ? WORK_ORDER.indexOf(a.id) - WORK_ORDER.indexOf(b.id) : 0) || Number(b.id === wanted) - Number(a.id === wanted) || Number(b.id === 'standard') - Number(a.id === 'standard'))
      : []),
    [isDaily, pickup, destination, routeInfo, passengers, motoPeople, country, content, wanted, scheduledTime, rider.care, purpose.business, asked],
  );
  const selectedEligible = eligibleRides.find((r) => r.id === selectedRideId) ?? null;

  useEffect(() => {
    if (selectedRideId && !eligibleRides.some((r) => r.id === selectedRideId)) { setSelectedRideId(''); setRideChosen(false); }
  }, [eligibleRides, selectedRideId]);

  const fetchQuotes = useCallback(async () => {
    setBorder(null);
    if (!isDaily || !routeInfo || !tripCoords) {
      quoteReqRef.current += 1; setQuotesLoading(false);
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
    const { data, error } = await supabase.rpc('quote_trip_for', {
      p_country_code: country.code,
      p_pickup_lat: tripCoords.pickup.lat,
      p_pickup_lng: tripCoords.pickup.lng,
      p_dest_lat: tripCoords.destination.lat,
      p_dest_lng: tripCoords.destination.lng,
      p_passengers: passengers, p_luggage: luggage,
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
      map[row.service_type] = { quote_id: row.quote_id, total: row.total, capacity: row.capacity, expires_at: row.expires_at, base_total: row.base_total, busy_pct: Number(row.busy_pct ?? 0), busy_reason: row.busy_reason, discount: Number(row.discount ?? 0), discount_rule: row.discount_rule ?? null, discount_pct: row.discount_pct ?? null };
      const t = new Date(row.expires_at).getTime();
      if (t < minExp) minExp = t;
    }
    setQuotes(map); setQuotesExpiresAt(Number.isFinite(minExp) ? minExp : null);
  }, [isDaily, routeInfo, tripCoords, geoFailed, country.code, passengers, luggage, scheduledTime]);

  useEffect(() => { fetchQuotes(); }, [fetchQuotes]);

  useEffect(() => {
    if (!quotesExpiresAt) return;
    const t = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [quotesExpiresAt]);

  const selectedQuote = selectedEligible ? quotes[selectedEligible.serviceType] : undefined;
  const busy = Object.values(quotes).find((q) => q.busy_pct > 0);
  const quotesExpired = quotesExpiresAt != null && nowTick > quotesExpiresAt;
  // Fares are valid a few minutes: new ones are fetched without a tap, while the page is looked at.
  useEffect(() => { if (quotesExpired && !submittingRef.current && document.visibilityState === 'visible') void fetchQuotes(); }, [quotesExpired, fetchQuotes]);

  useEffect(() => {
    if (!userRegion && profile?.region) setUserRegion(profile.region);
  }, [userRegion, profile]);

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
    const where = { p_country_code: country.code, p_pickup_lat: sc.pickup.lat, p_pickup_lng: sc.pickup.lng, p_dest_lat: sc.destination.lat, p_dest_lng: sc.destination.lng, p_passengers: passengers, p_luggage: luggage };
    (specialMode === 'intercity'
      ? supabase.rpc('quote_long_trip_for', { ...where, p_back: plan.back, p_nights: plan.back === 'stay' ? plan.nights : 0, p_lodged: plan.lodged })
      : supabase.rpc('quote_trip_for', { ...where, ...(tripIso(scheduledTime) ? { p_when: tripIso(scheduledTime) } : {}) })).then(({ data, error }) => {
      if (!alive) return;
      setSpecialLoading(false);
      const rows = (data ?? []) as Array<SpecialQuote & SpecialInfo>;
      // A border, or a trip inside one town after all: the normal page handles it.
      if (error?.message?.includes('CROSS_BORDER') || error?.message?.includes('NOT_INTERCITY')) { setTownRoute(routeKey); return; }
      if (error?.message?.includes('TOO_FAR_FOR_ONE_DAY')) { setPlan((x) => ({ ...x, back: 'stay' })); return; }
      if (error || rows.length === 0) { setSpecialError(error?.message?.includes('TRIP_TOO_SHORT') ? 'Pickup and drop-off are the same place.' : 'Could not get a price. Check the addresses.'); return; }
      setSpecialQuotes(Object.fromEntries(rows.map((r) => [r.service_type, r])));
      setSpecialInfo({ distance_km: Number(rows[0].distance_km), duration_min: rows[0].duration_min, is_intercity: rows[0].is_intercity });
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAirport, sc?.pickup.lat, sc?.pickup.lng, sc?.destination.lat, sc?.destination.lng, passengers, luggage, country.code, specialRefresh, specialMode === 'intercity' ? `${plan.back}${plan.nights}${plan.lodged}` : scheduledTime]);
  const specialQuote: SpecialQuote | null = !isAirport ? null
    : specialMode === 'intercity'
      ? (specialInfo?.is_intercity && intercityKind !== 'coride' ? specialQuotes[intercityKind] ?? null : null)
      : (vehicle === 'Moto' ? specialQuotes.moto : (specialQuotes.airport ?? specialQuotes.intercity)) ?? null;
  const airportMotoQuoted = Boolean(specialQuotes.moto);
  useEffect(() => { if (isAirport && specialInfo && !airportMotoQuoted && vehicle === 'Moto') setVehicle('Car'); }, [isAirport, specialInfo, airportMotoQuoted, vehicle]);
  const specialExpired = specialQuote != null && nowTick > new Date(specialQuote.expires_at).getTime();
  useEffect(() => { if (specialExpired) setSpecialRefresh((n) => n + 1); }, [specialExpired]);

  useEffect(() => {
    // The wallet is offered in every country, on top of the country's methods.
    const allowed = [...country.payment_methods, 'MboaExpress Wallet', CARD];
    if (country.payment_methods.length > 0 && !allowed.includes(payment)) setPayment(country.payment_methods[0]);
  }, [country, payment]);

  const knownPlaces = useKnownPlaces();
  const [placedByPhone, setPlacedByPhone] = useState<'here' | 'test' | null>(null);
  /** asked: the person tapped the button; otherwise nothing they typed is replaced. */
  const detectLocation = (asked = true) => {
    if (!navigator.geolocation) return;
    setDetecting(true);
    navigator.geolocation.getCurrentPosition((pos) => {
      const at = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      setDetecting(false);
      const near = airports.map((a) => ({ a, km: haversineKm(at, { lat: a.latitude, lng: a.longitude }) })).sort((x, y) => x.km - y.km)[0];
      // About 400 km from every airport of the country: not a pickup we can serve.
      if (!near || near.km > 400) { setAway(true); testPlace(); return; }
      setAway(false); setUserRegion(near.a.region);
      void supabase.from('user_locations').upsert({ user_id: user?.id, latitude: at.lat, longitude: at.lng, updated_at: new Date().toISOString() }, { onConflict: 'user_id' }).then(() => undefined);
      // The exact position gives the price; the name is the nearest place we know.
      const label = hereLabel(at, knownPlaces, near.a.city, haversineKm);
      setPickup((p) => { if (!asked && p.trim()) return p; setPlacedByPhone('here'); return label; });
    }, () => { setDetecting(false); testPlace(); }, { timeout: 10000, enableHighAccuracy: true, maximumAge: 60000 });
  };
  // Our testers abroad start in Akwa, so that every page can be tried from anywhere.
  const testPlace = () => { if (user?.email?.endsWith('@mboa.test')) setPickup((p) => { if (p.trim()) return p; setPlacedByPhone('test'); return 'Akwa, Douala'; }); };
  useEffect(() => { if (placedByPhone && !pickup.includes('GPS') && pickup !== 'Akwa, Douala') setPlacedByPhone(null); }, [pickup, placedByPhone]);

  // The pickup is where the phone is, offered as soon as the page opens. Refused before: nothing is asked.
  const placed = useRef(false);
  useEffect(() => {
    if (placed.current || airports.length === 0 || knownPlaces.length === 0) return;
    placed.current = true;
    if (pickup.trim()) return;
    const go = () => detectLocation(false);
    if (!navigator.permissions?.query) { go(); return; }
    navigator.permissions.query({ name: 'geolocation' }).then((p) => { if (p.state !== 'denied') go(); else testPlace(); }).catch(go);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [airports.length, knownPlaces.length, pickup]);

  /** The trip the other way round, in one tap. */
  const flip = () => { setPickup(destination); setDestination(pickup); setLandmark(''); setPickupNote(''); setShowLandmark(false); };

  /** The airport of the passenger's town, else Douala. */
  const nearAirport = () => {
    const at = pickupCoords, near = at && [...airports].sort((a, b) => Math.hypot(a.latitude - at.lat, a.longitude - at.lng) - Math.hypot(b.latitude - at.lat, b.longitude - at.lng))[0];
    return near || airports.find((a) => a.region === userRegion) || airports.find((a) => a.iata_code === 'DLA') || airports[0];
  };

  const loved = useLovedOnes(user?.id);
  const baseFare = isMotoPro ? country.base_fare_moto_pro : isMoto ? country.base_fare_moto : isAirport ? country.base_fare_airport : country.base_fare_car;
  const rateOf = (kind: Hired) => { const r = (kind === 'taxi' && country.hourly_rate_taxi) || (kind === 'own' && country.hourly_rate_driver) || country.hourly_rate_car; return kind === 'own' ? r : sized(r, advice?.pct ?? 0); };
  const hourlyRate = rateOf(hired);
  const discount = !isHourly ? 0 : hours >= 8 ? 15 : hours >= 4 ? 10 : hours >= 2 ? 5 : 0;
  // The same sum as the server (guard_client_fare), which has the last word.
  const hourlyTotal = (rate: number) => Math.min(rate * 9, Math.round(rate * hours * (1 - discount / 100)));
  // A discount code belongs to one price: when the price changes, it is checked again.
  const [promoCode, setPromoCode] = useState(() => { try { return sessionStorage.getItem('mbx:promo') ?? ''; } catch { return ''; } });
  const [promo, setPromo] = useState<{ quote: string; code: string; discount: number; points?: boolean } | null>(null);
  const { points } = usePoints();
  const [usePts, setUsePts] = useState(false);
  const [pointsBusy, setPointsBusy] = useState(false);
  const [promoError, setPromoError] = useState('');
  const promoQuote = isDaily ? selectedQuote?.quote_id : undefined;
  const applyPromo = useCallback(async (code: string) => {
    if (!promoQuote) return;
    setPromoError(''); setUsePts(false);
    const { data, error } = await supabase.rpc('apply_promo', { p_quote: promoQuote, p_code: code });
    const ok = !error && data && Number(data.discount) > 0;
    setPromo(ok ? { quote: promoQuote, code: data.code, discount: Number(data.discount) } : null);
    if (error) setPromoError(plainError(error.message));
    try { if (ok) sessionStorage.setItem('mbx:promo', data.code); else sessionStorage.removeItem('mbx:promo'); } catch { /* private mode */ }
  }, [promoQuote]);
  const applyPoints = useCallback(async (on: boolean) => {
    if (!promoQuote) return;
    setPointsBusy(true); setPromoError(''); setUsePts(on); if (on) setPromoCode('');
    const { data, error } = await supabase.rpc('use_points', { p_quote: promoQuote, p_on: on });
    const off = Number((data as { discount?: number } | null)?.discount ?? 0);
    setPromo(!error && off > 0 ? { quote: promoQuote, code: '', discount: off, points: true } : null);
    if (error) setUsePts(false);
    setPointsBusy(false);
  }, [promoQuote]);
  useEffect(() => { if (promoQuote && usePts) void applyPoints(true); else if (promoQuote && promoCode.trim()) void applyPromo(promoCode); else setPromo(null); setPromoError(''); /* only when the price changes */ // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [promoQuote]);
  const codeOff = promo && promo.quote === promoQuote ? promo.discount : 0;
  const pointsOn = Boolean(promo?.points && codeOff > 0);
  // One or the other, as on the server: the code replaces the discount of the app.
  const autoOff = !codeOff && isDaily ? selectedQuote?.discount ?? 0 : 0;
  const promoOff = codeOff || autoOff;
  const gift = Object.values(quotes).find((q) => q.discount > 0);
  const keepGift = async () => { const { error } = await supabase.rpc('keep_birthday_gift', { p_keep: true }); if (!error) await fetchQuotes(); };
  /** What comes off this price: the code on the vehicle chosen, else the discount of the app. */
  const offOf = (q: Quote) => (codeOff && q.quote_id === promoQuote ? codeOff : q.discount);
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
  const fullFare = isAirport ? (specialQuote?.total ?? 0) : isDelivery ? (deliveryPrice?.total ?? 0) : isDaily ? (selectedQuote?.total ?? 0) : hourlyTotal(hourlyRate);
  const fare = fullFare - promoOff;

  const dbServiceType: string = isDaily ? (selectedEligible?.serviceType ?? 'standard') : isHourly ? (hired === 'taxi' ? 'standard' : hired === 'own' ? 'own_car' : 'private_driver_city') : isAirport ? 'airport' : isDelivery ? 'delivery' : 'standard';

  const selectCategory = (cat: Category) => {
    setCategory(cat); setStatus(''); setPrivateScope(null); setHours(1);
    setFlightNumber(''); setFlightTime(''); setLuggage(0);
    setScheduledTime(''); setScheduled(false);
    setSelectedRideId(''); setRideChosen(false);
    if (cat === 'daily') setVehicle('Car');
  };

  // "Airport" tapped elsewhere in the app: the nearest one is filled in, and can be changed.
  const [toAirport, setToAirport] = useState(false);
  useEffect(() => {
    if (!toAirport || airports.length === 0) return;
    setToAirport(false);
    if (!destination.trim()) setDestination(airportLabel(nearAirport().city, language() === 'fr'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toAirport, airports.length]);

  // Open on the service the customer picked on the home screen.
  useEffect(() => {
    const route = takeRouteIntent() ?? (cameBack() ? readDraft() : null);
    if (route?.pickup) setPickup(route.pickup);
    if (route?.destination) setDestination(route.destination);
    if (route?.passengers) setPassengers(route.passengers);
    if (route?.luggage) setLuggage(route.luggage);
    const intent = takeBookIntent();
    if (!intent && route?.at) { setScheduled(true); setScheduledTime(route.at); }
    if (!intent) return;
    if (['ride', 'moto', 'moto_later', 'private', 'shared'].includes(intent) && !route?.pickup && !route?.destination) { setNamed(true); setAsked(true); }
    if (intent === 'schedule') {
      selectCategory('daily');
      if (route?.at) { setScheduled(true); setScheduledTime(route.at); } else setSheet('later');
    }
    else if (intent === 'moto' || intent === 'moto_later') { selectCategory('daily'); setWanted('moto'); setVehicle('Moto'); if (intent === 'moto_later') setSheet('later'); }
    else if (intent === 'private') { selectCategory('daily'); setWanted('private_driver'); }
    else if (intent === 'ride' && !route?.pickup && !route?.destination) { selectCategory('daily'); setWanted('standard'); }
    else if (intent === 'shared') { selectCategory('daily'); setWanted('coride'); }
    else if (intent === 'family') { selectCategory('daily'); setSheet('rider'); }
    else if (intent === 'senior' || intent === 'teen') { selectCategory('daily'); setRider({ ...NO_RIDER, care: intent }); setSheet('rider'); }
    else if (intent === 'airport') setToAirport(true);
    else if (intent === 'hourly') selectCategory('hourly');
    else if (intent === 'intercity') setCityMode(true);
    else if (intent === 'delivery') selectCategory('travel_delivery');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectRide = (ride: EligibleRide) => {
    setSelectedRideId(ride.id);
    setRideChosen(true);
    if (ride.id === 'moto') setVehicle('Moto');
    else { setVehicle('Car'); setMotoPro(false); setHelmetConfirmed(false); }
    if (ride.id === 'private_driver') setPrivateScope(routeInfo?.isIntercity ? 'intercity' : 'city');
  };

  // A ride is chosen as soon as there is a price; one tap changes it.
  useEffect(() => {
    if (!isDaily || selectedRideId) return;
    const priced = eligibleRides.filter((r) => quotes[r.serviceType] && carries(r.id) && (r.id === wanted || r.id === 'standard' || r.id === 'moto' || !quotes.standard));
    if (priced[0]) selectRide(priced[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDaily, selectedRideId, eligibleRides, quotes, luggage]);

  const closePayment = () => {
    if (submittingRef.current) return;
    setShowPayment(false);
    if (status && !status.startsWith('Ride request sent')) setStatus('');
  };

  /** The person travelling, when it is not the one who books; and a trip for work. */
  const tagRider = async (rideId: string) => {
    if (rider.on) await supabase.rpc('set_ride_rider', { p_ride: rideId, p_name: rider.name, p_phone: rider.phone });
    if (purpose.business) await supabase.rpc('set_trip_purpose', { p_ride: rideId, p_business: true, p_company: purpose.company });
  };

  const submit = async () => {
    if (submittingRef.current || !canSubmit) return;
    submittingRef.current = true;
    setStatus('Sending request...');
    if (drivesMine) {
      const { error: e } = await declareCar(ownerCar);
      if (e) { setStatus(plainError(e.message)); submittingRef.current = false; return; }
    }
    // The rules of the trip go first: no driver sees the request without them.
    if (rider.care && !isDelivery) {
      const { error: e } = await supabase.rpc('prepare_ride_care', { p_kind: rider.care, p_needs: rider.needs ?? [], p_guardian: Boolean(rider.guardian) });
      if (e) { setStatus(plainError(e.message, 'Could not send request')); submittingRef.current = false; return; }
    }
    const finalVehicle = isMoto ? 'Moto' : isDelivery ? (deliveryVehicle === 'moto' ? 'Moto' : 'Car') : vehicle;
    const finalDestination = destinationDisabled ? 'Driver at your disposal' : isAirport && airportDirection === 'pickup' && selectedAirport ? selectedAirport.name : destination;
    const finalPickup = isAirport && airportDirection === 'dropoff' && selectedAirport ? selectedAirport.name : pickup;
    if (isAirport) {
      if (!specialQuote || !specialCoords) { setStatus('Please complete the trip details'); submittingRef.current = false; return; }
      const { data, error } = specialMode === 'intercity' ? await supabase.rpc('book_long_trip', {
        p_quote_id: specialQuote.quote_id, p_pickup: pickup, p_destination: destination,
        p_pickup_lat: specialCoords.pickup.lat, p_pickup_lng: specialCoords.pickup.lng, p_dest_lat: specialCoords.destination.lat, p_dest_lng: specialCoords.destination.lng,
        p_payment_method: payment, p_passengers: passengers, p_scheduled_time: tripIso(scheduledTime), p_luggage: luggage, p_pickup_note: noteOut,
      }) : await supabase.rpc('book_special_trip', {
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
        p_pickup_note: noteOut,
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
        else if (/INSURANCE|DECLARATION|CARE_/.test(m)) setStatus(plainError(m));
        else if (/NEW_PRICE|GROUP_TOO_BIG/.test(m)) { setStatus('The price was refreshed. Please confirm again.'); setShowPayment(false); setSpecialRefresh((n) => n + 1); }
        else if (m.includes('MOTO_NOT_ALLOWED')) setStatus('Choose a car for trips with luggage or passengers.');
        else setStatus('Could not send request');
        submittingRef.current = false;
        return;
      }
      if (data) await tagRider(data as string);
      if (isWallet) await refreshProfile();
      if (data && !(await payRideByMobileMoney(data as string))) { submittingRef.current = false; return; }
      if (second) keepSecond({ pickup, destination, at: scheduledTime || undefined, passengers: second.people, luggage: second.bags });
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
        p_pickup_note: noteOut,
        p_cash_change_for: isCash && cashChangeFor ? parseInt(cashChangeFor, 10) : null,
        p_driver_service_option: selectedRideId === 'private_driver' ? 'driver_and_vehicle' : null,
        p_private_driver_scope: selectedRideId === 'private_driver' ? privateScope : null,
        p_moto_pro: isMotoPro,
      });
      if (error) {
        const m = error.message || '';
        if (/QUOTE_EXPIRED|NEW_PRICE|GROUP_TOO_BIG/.test(m)) { setStatus(''); setShowPayment(false); fetchQuotes(); }
        else if (m.includes('INSUFFICIENT_WALLET_BALANCE')) { setStatus('Your wallet balance is too low. Top up or pick another payment method.'); }
        else if (m.includes('UNPAID_RIDE')) { setStatus('Pay for your last trip first: see the top of this page.'); }
        else if (m.includes('PREPAY_ONLY')) { setStatus('Cash is not possible after several missed rides. Pay with your wallet or a card.'); }
        else if (m.includes('ACCOUNT_RESTRICTED')) { setStatus('Your account is under a security review. Please contact support.'); }
        else if (m.includes('PROMO_')) { setPromo(null); setUsePts(false); setPromoError(plainError(m)); setStatus(''); }
        else if (m.includes('CARE_')) { setStatus(plainError(m)); }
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
      if (second) keepSecond({ pickup, destination, at: scheduledTime || undefined, passengers: second.people, luggage: second.bags });
      window.setTimeout(() => onNavigate('journey'), 1800);
      return;
    }
    const { data: inserted, error } = await supabase.from('ride_requests').insert({
      pickup: finalPickup, destination: finalDestination, vehicle_type: finalVehicle, payment_method: payment, fare, status: 'searching', user_id: user?.id, service_type: dbServiceType,
      payment_status: isCash ? 'pay_on_arrival' : 'pending',
      booking_mode: isHourly ? 'hourly' : 'single', requested_hours: isHourly ? hours : null, approved_hours: isHourly ? hours : null,
      hourly_rate: isHourly ? hourlyRate : null, passenger_count: passengers, flight_number: isAirport ? flightNumber || null : null,
      scheduled_time: tripIso(scheduledTime), package_description: isDelivery ? [translate(parcel.item), parcel.note.trim()].filter(Boolean).join(' · ') || null : null,
      driver_service_option: isHourly && hired !== 'taxi' ? (hired === 'own' ? 'driver_only' : 'driver_and_vehicle') : null, airport_id: isAirport && selectedAirport ? selectedAirport.id : null,
      airport_direction: isAirport ? airportDirection : null, trip_type: isHourly ? 'hourly' : null,
      ...(isHourly && pickupCoords ? { pickup_lat: pickupCoords.lat, pickup_lng: pickupCoords.lng } : {}),
      ...(isDelivery && tripCoords ? { pickup_lat: tripCoords.pickup.lat, pickup_lng: tripCoords.pickup.lng, destination_lat: tripCoords.destination.lat, destination_lng: tripCoords.destination.lng } : {}),
      delivery_vehicle: isDelivery ? deliveryVehicle : null, moto_pro: isMotoPro, private_driver_scope: isHourly && hired === 'private' ? 'city' : null,
      pickup_landmark: landmark.trim() || null, pickup_note: noteOut,
      luggage_count: isHourly ? luggage : 0,
      cash_change_for: isCash && cashChangeFor ? parseInt(cashChangeFor, 10) : null,
    }).select('id').maybeSingle();
    if (error || !inserted) { setStatus(error && /CARE_|COURSE_/.test(error.message) ? plainError(error.message) : error?.message?.includes('UNPAID_RIDE') ? 'Pay for your last trip first: see the top of this page.' : error?.message?.includes('ACCOUNT_RESTRICTED') ? 'Your account is under a security review. Please contact support.' : 'Could not send request'); submittingRef.current = false; return; }
    if (isDelivery) {
      const { error: e } = await supabase.rpc('set_parcel_details', { p_ride: inserted.id, p: { ...parcel, item: translate(parcel.item) } });
      if (e) { await supabase.rpc('cancel_ride', { p_ride_id: inserted.id, p_reason: 'customer_cancelled' }); setStatus(plainError(e.message)); submittingRef.current = false; return; }
    }
    // By the hour, the total is paid at the last stop.
    if (isWallet && !isHourly) {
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
    const operator = isHourly || freeRide ? null : operatorFor(payment);
    if (!operator) { setStatus(scheduledTime ? 'Ride request sent! It is confirmed as soon as a driver accepts.' : 'Ride request sent! Finding your driver...'); return true; }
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
  const down = usePayDown();
  const [waitRules, setWaitRules] = useState<NoShow | null>(null);
  useEffect(() => { void loadNoShow().then(setWaitRules); }, []);
  const noCash = Boolean(waitRules?.cash_blocked_until);
  const usable = useCallback((method: string) => { if (noCash && /cash/i.test(method)) return false; if (isHourly && method === CARD) return false; if (isDown(down, method)) return false; const op = operatorFor(method); return !op || !connected || connected.includes(op); }, [connected, noCash, isHourly, down]);
  useEffect(() => {
    if (!usable(payment)) setPayment((profile?.wallet_balance ?? 0) > 0 && (profile?.wallet_balance ?? 0) >= fare || noCash ? 'MboaExpress Wallet' : 'Cash');
  }, [usable, payment, fare, profile?.wallet_balance, noCash]);
  const isCash = /cash/i.test(payment);
  const isWallet = /wallet/i.test(payment);
  const walletBalance = profile?.wallet_balance ?? 0;
  /** The birthday gift covers everything: no way to pay to choose. */
  const freeRide = isDaily && fare === 0 && promoOff > 0;
  const walletShort = isWallet && !freeRide && walletBalance < fare;

  const flightClean = cleanFlightNumber(flightNumber);
  const routeReady = Boolean(pickup.trim() && (destination.trim() || destinationDisabled));
  const rideReady = isMotoPro ? helmetConfirmed : true;
  const scheduleReady = !scheduled || Boolean(scheduledTime);
  const specialReady = !isAirport || (Boolean(specialQuote) && !specialExpired && flightClean !== '' && (specialMode === 'airport' || Boolean(scheduledTime)));
  const rideStepDone = rideReady && (!isDaily || (rideChosen && Boolean(selectedQuote))) && scheduleReady && specialReady && (!isDelivery || (Boolean(deliveryPrice) && parcelSet));
  const paymentReady = Boolean(payment) && !walletShort;

  const stage: 'route' | 'ride' | 'payment' | 'ready' =
    !routeReady ? 'route' : !rideStepDone ? 'ride' : !paymentReady ? 'payment' : 'ready';

  const revealRide = isDaily || isAirport || isHourly ? routeReady : true;
  const revealPayment = stage === 'payment' || stage === 'ready';
  // A driver for my car: the plate and the insurance are declared for this trip.
  const drivesMine = (isHourly && hired === 'own') || (special === 'intercity' && intercityKind === 'own_car');
  const carOk = !drivesMine || ownerCarOk(ownerCar);
  const canSubmit = stage === 'ready' && !pooling && (!isDaily || (Boolean(selectedQuote) && !quotesExpired)) && specialReady && riderOk(rider) && carOk && (isDelivery || ownCar || Boolean(advice?.ready) || isMoto) && (!cityPage || meetKnown);
  const canOpenPayment = routeReady && rideStepDone && riderOk(rider);

  const pickService = (key: ServiceKey) => {
    if (key === 'coride') { onNavigate('coride'); return; }
    if (key === 'hourly') { selectCategory('hourly'); return; }
    if (key !== 'delivery') { selectCategory('daily'); return; }
    selectCategory('travel_delivery');
    setScheduled(false);
  };
  const blockingReason =
    pooling ? (pool.count > 0 ? 'Choose a departure in the list' : 'Choose a private driver, or take the bus')
    : isDaily && quotesExpired ? 'Your fare has expired. Refresh to continue'
    : isDaily && quotesError ? quotesError
    : isDelivery && !parcel.item ? 'Say what you are sending'
    : isDelivery && !parcelOk(parcel) ? 'Enter the size and the weight'
    : isDelivery && whyNot(parcel, 'car') ? 'Too big for a car: see Moving'
    : isDelivery && deliveryError ? deliveryError
    : stage === 'route' ? (pickup.trim() && destination.trim() && geoFailed ? 'We could not find one of these places. Try a landmark or a district.' : isHourly ? 'Say where the driver meets you' : cityPage ? 'Choose the two cities' : 'Enter your pickup and destination to continue')
    : stage === 'ride' && isDelivery && deliveryPrice && !parcelSet ? 'Enter the name and the phone of the person who receives it'
    : stage === 'ride' ? ((isDaily && quotesLoading) || (isDelivery && !deliveryPrice) ? 'Getting live fares...' : isMotoPro && !helmetConfirmed ? 'Confirm the helmet requirement to continue' : isAirport ? (!specialCoords && geoFailed ? 'We could not find one of these places. Try a landmark or a district.' : specialError ? specialError : specialLoading || !specialCoords ? 'Getting a fixed price…' : flightClean === '' ? 'Check the flight number' : specialMode === 'intercity' && !scheduledTime ? 'Choose when you want to leave' : 'Complete the trip details to continue') : 'Choose your ride to continue')
    : stage === 'payment' ? (walletShort ? 'Top up your wallet or pick another payment method' : 'Choose how you want to pay')
    : cityPage && !meetKnown ? 'Say where the driver meets you'
    : !carOk ? 'Fill in your car and confirm its insurance'
    : !riderOk(rider) ? 'Add the name and the phone of the person travelling'
    : '';

  // What the server is doing, or what went wrong: only the first locks the button.
  const working = /^(Sending request|Ride request)/.test(status);
  const vehicleLabel = isAirport && specialMode === 'intercity' ? (intercityKind === 'own_car' ? 'Private driver' : intercityKind === 'coride' ? 'Carpool' : 'Private driver with car') : isHourly ? `${hired === 'taxi' ? 'Yellow taxi' : hired === 'own' ? 'Private driver' : 'Private car'}, ${hours} h` : isDelivery ? (deliveryVehicle === 'moto' ? 'Moto delivery' : 'Car delivery') : isDaily ? (selectedEligible ? (isMotoPro ? 'Moto Pro' : selectedEligible.label) : 'Taxi') : vehicle;
  const routeLabel = isAirport && specialMode === 'airport' && selectedAirport ? `${airportDirection === 'dropoff' ? pickup : selectedAirport.name} → ${airportDirection === 'dropoff' ? selectedAirport.name : destination}` : `${pickup || 'Pickup'} → ${destination || (destinationDisabled ? 'Driver at disposal' : 'Destination')}`;

  const pill = 'mbx-choice flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[13px] font-semibold';
  const pills = (
    <div className="no-scrollbar -mx-4 mb-3 flex gap-1.5 overflow-x-auto px-4 sm:-mx-6 sm:px-6">
      {!isDelivery && !cityPage && <button onClick={() => setSheet('when')} data-set={Boolean(scheduledTime)} className={pill}><Clock size={16} /> {scheduledTime ? <span translate="no">{showTripTime(tripTime(scheduledTime) ?? new Date())}</span> : <span>Leave now</span>} <ChevronDown size={15} /></button>}
      {!isDelivery && <button onClick={() => setSheet('rider')} data-set={rider.on || Boolean(rider.care)} className={pill}><UserRound size={16} /> {rider.on ? <span translate="no" className="max-w-[110px] truncate">{rider.name.trim().split(' ')[0]}</span> : rider.care === 'senior' ? <span>Older person</span> : <span>For me</span>} <ChevronDown size={15} /></button>}
      <button onClick={() => setSheet('purpose')} data-set={purpose.business} className={pill}>{purpose.business ? <Briefcase size={16} /> : null}{purpose.business ? 'For work' : 'Personal'} <ChevronDown size={15} /></button>
      {purpose.business && !isDelivery && <button aria-pressed={quiet} onClick={() => setQuiet(!quiet)} data-set={quiet} className={pill}><VolumeX size={16} /> <span>Quiet trip</span></button>}
    </div>
  );
  const payPill = freeRide ? <span className="flex min-h-[48px] shrink-0 items-center gap-2 rounded-2xl bg-[#FDFBF4] px-3.5 text-[13px] font-semibold text-[#7A5F0B] ring-1 ring-[#E9DDB4]"><Gift size={16} strokeWidth={1.8} /> <span>Free ride</span></span> : (
    <button onClick={() => setShowPayment(true)} disabled={working} aria-label="Payment method" className="flex min-h-[48px] min-w-0 shrink-0 items-center gap-2 rounded-2xl mbx-line px-3 text-[13px] font-semibold text-[#0F172A]">
      <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${paymentDotColor(payment)}`} /><span className="max-w-[92px] truncate">{isWallet ? 'Wallet' : payment === CARD ? 'Card' : payment}</span><ChevronDown size={15} className="shrink-0 text-[#5B6B82]" />
    </button>
  );
  const confirmButton = (
    <button onClick={() => void submit()} disabled={working || !canSubmit} aria-busy={working} className="flex min-h-[48px] min-w-0 flex-1 items-center justify-center rounded-2xl bg-[#047857] px-3 text-sm font-semibold text-white">
      <span key={working ? 'w' : 'c'} className="mbx-swap flex min-w-0 items-center justify-center gap-2.5">
      {working ? <><LogoMark size={22} mode="loop" title="" /> <span className="text-[14px] leading-tight">{status.length <= 45 ? status : 'Ride requested'}</span></> : <><span>{scheduledTime ? 'Request the trip' : 'Confirm'}</span>{fare > 0 && <><span aria-hidden="true" className="h-4 w-px bg-current opacity-30" /><Price text={formatCurrency(fare)} light /></>}</>}
      </span>
    </button>
  );
  const confirmNote = working ? (status.length > 45 ? <p role="status" className="text-xs font-semibold text-[#475569]">{status}</p> : null) : (status || (!canSubmit && blockingReason)) ? <p role="status" className={`text-xs font-semibold ${status ? 'text-[#B91C1C]' : 'text-[#475569]'}`}>{status || blockingReason}</p> : null;
  /** A place tapped in the list goes to the line being filled, then to the empty one. */
  const fillPlace = (place: { address: string; landmark?: string | null; note?: string | null }) => {
    const toPickup = isHourly || (line === 'pickup' && !pickup.trim()) || Boolean(destination.trim());
    if (!toPickup) { setDestination(place.address); setLine('pickup'); return; }
    setPickup(place.address); setLine('destination');
    if (place.landmark || place.note) { setLandmark(place.landmark ?? ''); setPickupNote(place.note ?? ''); setShowLandmark(true); }
  };
  /** The trip typed here goes along, now or after joining or topping up. */
  const keepRoute = () => setRouteIntent({ pickup, destination, ...(scheduledTime ? { at: scheduledTime } : {}) });
  useEffect(() => { if (pickup || destination) keepDraft({ pickup, destination, ...(scheduledTime ? { at: scheduledTime } : {}) }); }, [pickup, destination, scheduledTime]);
  const openDeluxe = () => { keepRoute(); onNavigate('deluxe'); };
  const fit = <>{second && <p className="mb-1.5 flex items-center gap-2 px-1 text-[13px] font-semibold text-[#7A5F0B]"><span className="flex-1">Car 1 of 2: you book the second one right after</span><button type="button" onClick={() => { setPassengers(Math.min(8, passengers + second.people)); setLuggage(Math.min(10, luggage + second.bags)); setSecond(null); }} className="min-h-[44px] text-[#047857] underline underline-offset-2">Undo</button></p>}<GroupPicker people={passengers} bags={luggage} onPeople={setPassengers} onBags={setLuggage}>{!ownCar && <VehicleAdvice advice={advice} people={passengers} bags={luggage} moto={isDaily && Boolean(quotes.moto)} onSplit={isHourly ? undefined : (one, two) => { setPassengers(one.people); setLuggage(one.bags); setSecond(two); }} />}</GroupPicker></>;
  const deluxeRow = <>
                {!border && serviceOpen(content, 'deluxe') && !deluxe.loading && (Object.keys(quotes).length > 0 || specialInfo !== null) && (
                  <button onClick={() => { if (deluxe.active) openDeluxe(); else setSheet('deluxe'); }} aria-haspopup={deluxe.active ? undefined : 'dialog'} className={`flex min-h-[50px] w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left ${deluxe.active ? 'bg-[#0F172A] text-white' : 'border border-dashed border-[#C9A227] bg-white'}`}>
                    <span className={`flex w-[38px] shrink-0 justify-center rounded-full bg-[#F6F3EA] py-2.5 ${deluxe.active ? '' : 'opacity-60'}`}><ServiceArt name="private" width={30} /></span>
                    <span className="min-w-0 flex-1"><span className={`block ${isAirport ? 'text-[12.5px]' : 'text-sm'} font-semibold leading-tight ${deluxe.active ? '' : 'text-[#0F172A]'}`}>Deluxe</span><span className={`block ${isAirport ? 'text-[11px]' : 'text-xs'} ${deluxe.active ? 'text-[#CBD5E1]' : 'text-[#5B6B82]'}`}>{deluxe.active ? 'Luxury car with a chauffeur' : 'For members only'}</span></span>
                    {deluxe.active ? <span className="flex shrink-0 items-center gap-1 text-xs font-semibold text-[#E9D48A]">See <ChevronRight size={16} /></span> : <span className="flex shrink-0 items-center gap-1.5 text-xs font-semibold text-[#7A5F0B]"><Lock size={14} /> <span>Join</span></span>}
                  </button>
                )}
  </>;
  /** Minutes for the nearest vehicle of this kind; nothing when none is near or the trip is for later. */
  const nearMin = (service: string) => { const v = scheduledTime || !mapPickup ? undefined : fitting(nearby, service)[0]; return v?.distanceKm == null ? null : minutesAway(v.distanceKm); };
  const around = <>
    <NearbyAvailability vehicles={nearby} loading={nearbyLoading} hasPickup={Boolean(mapPickup)} />
    <BookAgain routes={recentRoutes} onPick={(r) => { selectCategory('daily'); setPickup(r.pickup); setDestination(r.destination); }} />
  </>;

  const title = isDelivery ? '' : cityPage ? 'Other cities' : isHourly ? 'By the hour' : air ? 'Airport' : named ? RIDE_NAME[selectedRideId || wanted] : 'Book a ride';
  useNamePage(title);

  return (
    <>
      {/* On a phone the top bar already names the page. */}
      <div className="hidden sm:block"><PageHeader title={title || 'Send a package'} subtitle="Set your route, pick a ride, pay. Your fare is fixed before you confirm." /></div>
      <UnpaidTrip />

      {/* One compact switch instead of repeating the home-screen tiles. */}
      <div role="tablist" aria-label="Service" className="mb-4 hidden w-full max-w-xl rounded-2xl border border-[#E2E8F0] bg-white p-1 shadow-card sm:flex sm:w-auto">
        {([
          { key: 'ride', label: 'Ride', icon: <CarFront size={16} /> },
          { key: 'hourly', label: 'By the hour', icon: <Clock size={16} /> },
          { key: 'delivery', label: 'Delivery', icon: <Package size={16} /> },
        ] as const).filter((t) => (t.key === 'hourly' ? serviceOpen(content, 'ride') : t.key === 'ride' ? serviceOpen(content, 'ride') || serviceOpen(content, 'moto') : serviceOpen(content, 'delivery'))).map((t) => {
          const on = (t.key === 'ride' && category === 'daily') || (t.key === 'hourly' && isHourly) || (t.key === 'delivery' && isDelivery);
          return (
            <button key={t.key} role="tab" aria-selected={on} onClick={() => pickService(t.key)} className={`flex flex-1 flex-col items-center justify-center gap-1 whitespace-nowrap rounded-xl px-2 py-2.5 text-[12px] font-semibold leading-tight transition sm:flex-row sm:gap-2 sm:px-4 sm:text-xs ${on ? 'bg-[#0F172A] text-white' : 'text-[#475569] hover:bg-[#F1F5F9]'}`}>
              <span className={on ? 'text-[#FACC15]' : 'text-[#047857]'}>{t.icon}</span>{t.label}
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,420px)]">
        <div className={`${folded ? 'order-1' : 'order-2'} space-y-4 xl:order-1 ${(tripCoords || specialCoords) && !cityPage ? '' : 'hidden xl:block'}`}>
          <div className="xl:sticky xl:top-24">
            <BookingMap pickup={pickup} destination={destination} stage={stage} distanceKm={tripCoords ? routeInfo?.estimatedDistanceKm : undefined} durationMin={tripCoords ? routeInfo?.estimatedDurationMin : undefined} detecting={detecting} onUseCurrentLocation={() => detectLocation()} pickupCoords={mapPickup} destinationCoords={tripCoords?.destination ?? null} vehicles={nearby} searching={sweeping} etaMin={scheduledTime ? null : nearMin(isDaily ? selectedEligible?.serviceType ?? 'standard' : 'standard')} />
            {revealRide && <div className="mt-4 hidden gap-4 xl:grid">{around}</div>}
          </div>
        </div>
        <div className={`${folded ? 'order-2' : 'order-1'} space-y-4 xl:order-2`}>
          {/* One box for the whole trip: the route, then the rides for it. */}
          <Card className="overflow-visible p-4 sm:p-6">
            {!isDelivery && !cityPage && !air && !folded && !(asked && wanted === 'moto') && serviceOpen(content, 'ride') && (
              <div role="radiogroup" aria-label="Type of booking" className="mb-3 flex rounded-xl bg-[#F6F3EA] p-1 sm:hidden">
                {([['daily', 'By the trip'], ['hourly', 'By the hour']] as const).map(([k, t]) => <button key={k} role="radio" aria-checked={category === k} onClick={() => { if (category !== k) selectCategory(k); }} className={`min-h-[44px] flex-1 rounded-lg text-[13px] font-semibold ${category === k ? 'bg-white text-[#0F172A] shadow-[0_0_0_1px_#C9A227]' : 'text-[#475569]'}`}>{t}</button>)}
              </div>
            )}
            <div className={folded ? 'hidden xl:block' : ''}>{pills}</div>
            {folded && (
              <button onClick={() => editTrip(true)} aria-label="Edit the trip" className="mbx-line flex min-h-[54px] w-full items-center gap-3 rounded-2xl py-1.5 pl-3.5 pr-3 text-left xl:hidden">
                <span className="min-w-0 flex-1">
                  <span translate="no" className="flex items-center gap-1.5 text-sm font-semibold text-[#0F172A]"><span className="min-w-0 truncate">{pickup.split(',')[0]}</span><ArrowRight size={14} className="shrink-0 text-[#A8861B]" /><span className="min-w-0 truncate">{destination.split(',')[0]}</span></span>
                  <span className="mt-0.5 flex items-center gap-1 truncate text-xs text-[#5B6B82]">{scheduledTime ? <span translate="no">{showTripTime(tripTime(scheduledTime) ?? new Date())}</span> : <span>Leave now</span>}<span aria-hidden="true">·</span><span>{passengers === 1 ? '1 passenger' : `${passengers} passengers`}</span>{luggage > 0 && <><span aria-hidden="true">·</span><span>{luggage === 1 ? '1 suitcase' : `${luggage} suitcases`}</span></>}{rider.on && <><span aria-hidden="true">·</span><span translate="no" className="truncate">{rider.name.trim().split(' ')[0]}</span></>}{purpose.business && <><span aria-hidden="true">·</span><span>For work</span></>}</span>
                </span>
                <span className="shrink-0 text-[13px] font-semibold text-[#047857] underline underline-offset-2">Edit</span>
              </button>
            )}
            {cityPage && <CityRoute from={fromCity} to={toCity} cities={cities} onFrom={(c) => { setPickup(c); setLandmark(''); setPickupNote(''); }} onTo={setDestination} onFlip={() => { setPickup(toCity); setDestination(fromCity); setLandmark(''); setPickupNote(''); }} />}
            <div ref={routeBox} onBlur={() => { if (tripCoords) foldSoon(); }} className={`relative rounded-2xl border border-[#94A3B8] pl-10 ${isHourly ? 'pr-1' : 'pr-12'} focus-within:border-[#047857] ${cityPage ? 'hidden' : folded ? 'hidden xl:block' : ''}`}>
              <span className="absolute left-4 top-[18px] h-2.5 w-2.5 rotate-45 rounded-[3px] bg-[#047857]" />{!isHourly && <><span className="absolute left-[20.5px] top-[31px] h-[31px] w-px bg-gradient-to-b from-[#047857] to-[#C9A227]" /><span className="absolute left-4 top-[65px] h-2.5 w-2.5 rotate-45 rounded-[3px] bg-[#C9A227]" /></>}
              <LocationAutocomplete compact onActive={() => setLine('pickup')} label="Pickup" value={pickup} onChange={setPickup} icon="pickup" placeholder={detecting ? 'Finding where you are…' : 'Pickup: district, landmark'} far={farOpen && !isDelivery} showGeolocate onGeolocate={() => detectLocation()} detecting={detecting} excludeValue={destination} />
              {!isHourly && <>
              <div className="border-t border-[#E2E8F0]" />
              <LocationAutocomplete compact onActive={() => setLine('destination')} label="Destination" value={destination} onChange={setDestination} icon="destination" placeholder={isDelivery ? 'Where does it go?' : 'Where are you going?'} excludeValue={pickup} far={farOpen && !isDelivery} />
              <button onMouseDown={(e) => e.preventDefault()} onClick={flip} disabled={!pickup && !destination} aria-label="Swap the two addresses" className="mbx-line absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full text-[#A8861B] disabled:opacity-50"><ArrowUpDown size={17} /></button>
              </>}
            </div>
            {placedByPhone && !folded && !cityPage && <p className="mt-2 text-xs text-[#475569]">{placedByPhone === 'test' ? 'Test account outside Cameroon: we place you in Akwa.' : 'This is where you are now. Tap the address to change it.'}</p>}
            {(away || abroad) && !pickup && !detecting && <p className="mt-2 text-xs text-[#475569]">You are not in Cameroon: type the pickup place there.</p>}
            {!routeReady && !cityPage && !(isDelivery && parcel.item) && <PlaceList places={places} recent={recentRoutes} from={pickupCoords} hide={[pickup, destination]} onPick={fillPlace} onAdd={setSheet} onStar={(label, address) => { const kept = places.find((x) => x.address === address); if (kept) void removePlace(kept.id); else void addPlace(label, address); }}
              onAirport={farOpen && !isDelivery && !isHourly && !air && airports.length > 0 ? () => fillPlace({ address: airportLabel(nearAirport().city, language() === 'fr') }) : undefined} onCity={farOpen && !isDelivery && !isHourly ? () => setCityMode(true) : undefined}
              onHour={asked && wanted === 'moto' ? () => { setAsked(false); setNamed(false); selectCategory('hourly'); } : undefined} />}
            {tripCoords && editOpen && !folded && !cityPage && !isDelivery && !isHourly && <ActionButton onClick={() => editTrip(false)} className="mt-3 w-full xl:hidden">See the prices</ActionButton>}
            {cityMode && !toCity && <button onClick={() => { setCityMode(false); setDestination(''); }} className="mt-2 min-h-[44px] text-[13px] font-semibold text-[#047857] underline underline-offset-2">I stay in the same city</button>}
            {revealRide && (
            <div className={isAirport ? '' : 'mt-1'}>
            {isDaily && (
              <div className="space-y-1.5">
                {busy && <p role="status" className="flex items-start gap-2 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3 text-xs text-[#854D0E]"><TrendingUp size={15} className="mt-0.5 shrink-0" /><span><strong className="block">{`Busy time: +${Math.round(busy.busy_pct)}%`}</strong>{busy.busy_reason === 'demand' ? 'Many people are asking for a ride right now.' : 'This is a busy hour.'} The increase stays under the maximum set by the authorities. The price you see is the one you pay.</span></p>}
                {border && tripCoords && <RelayDoor from={tripCoords.pickup} to={tripCoords.destination} passengers={passengers} luggage={luggage} onGo={() => { setRouteIntent({ pickup, destination, passengers, luggage, at: scheduledTime || undefined }); onNavigate('relay'); }} />}
                {border && <BorderCard plan={border} onPlace={(side, place) => (side === 'pickup' ? setPickup(place) : setDestination(place))} />}
                {quotesError && !border && (
                  <div className="flex items-center justify-between rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-[12px] text-[#DC2626]"><span>{quotesError}</span><button onClick={fetchQuotes} className="rounded-lg bg-[#0F172A] px-2.5 py-1 text-[11px] font-semibold text-white">Retry</button></div>
                )}
                {fit}
                {air?.direction === 'dropoff' && !border && <FlightCard direction="dropoff" airportName={`${air.airport.name} · ${air.airport.iata_code}`} flightTime={flightTime} setFlightTime={setFlightTime} international={flightInternational} setInternational={setFlightInternational}
                  setScheduledTime={(at) => { setScheduledTime(at); setScheduled(Boolean(at)); }} driveMin={routeInfo?.estimatedDurationMin ?? null} />}
                {gift && !border && <DealBanner onKeep={!codeOff && gift.discount_rule === 'birthday' ? () => void keepGift() : undefined} points={pointsOn} code={codeOff ? promo?.code : undefined} rule={gift.discount_rule} pct={gift.discount_pct} off={promoOff || gift.discount} capped={!codeOff && gift.discount_pct !== null && (selectedQuote?.discount ? selectedQuote : gift).discount < (selectedQuote?.discount ? selectedQuote : gift).total * gift.discount_pct / 100 - 50} />}
                {!gift && codeOff > 0 && !border && <DealBanner points={pointsOn} code={promo?.code} rule={null} pct={null} off={codeOff} />}
                <div className="space-y-1">
                {purpose.business && deluxeRow}
                {!border && !asked && (() => {
                  // Three plain wishes instead of a page of settings: one tap picks the ride.
                  const can = eligibleRides.filter((r) => quotes[r.serviceType] && carries(r.id));
                  if (can.length < 3) return null;
                  const pay = (r: EligibleRide) => quotes[r.serviceType]!.total - offOf(quotes[r.serviceType]!);
                  const cheap = can.reduce((a, r) => (pay(r) < pay(a) ? r : a));
                  const fast = can.find((r) => r.id === 'moto') ?? can.find((r) => r.id !== 'coride')!;
                  const calm = can.find((r) => r.id === 'private_driver') ?? can.find((r) => r.id === 'standard')!;
                  return <div role="group" aria-label="What matters most?" className="mb-2 grid grid-cols-3 gap-1.5">{([['Cheapest', cheap], ['Fastest', fast], ['Comfort', calm]] as const).filter(([, r]) => r).map(([name, r]) => <button key={name} type="button" onClick={() => { setNamed(true); selectRide(r); }} aria-pressed={selectedRideId === r.id} data-set={selectedRideId === r.id} className="mbx-choice min-h-[44px] rounded-full px-2 text-[13px] font-semibold">{name}</button>)}</div>;
                })()}
                {!border && eligibleRides.map((option, n) => {
                  const active = selectedRideId === option.id;
                  const q = quotes[option.serviceType];
                  const priced = Boolean(q);
                  const closed = !carries(option.id);
                  // A bigger group: only the vehicle that suits it stays in the list.
                  if (closed && bigger) return null;
                  const isCar = option.id === 'private_driver';
                  return <Fragment key={option.id}>{asked && n === 1 && eligibleRides[0].id === wanted && <p className="px-1 pb-0.5 pt-2 text-[12px] font-semibold text-[#5B6B82]">Other ways to go</p>}<button onClick={() => { setNamed(true); selectRide(option); }} aria-pressed={active} disabled={!priced || closed} className={`relative flex min-h-[62px] w-full items-center gap-3 rounded-xl border px-2.5 py-2 text-left transition ${active ? 'border-[#C9A227] bg-[#FDFBF4] shadow-[0_4px_14px_rgba(201,162,39,0.14)]' : 'border-transparent hover:bg-[#F8FAFC]'} ${!priced || closed ? 'cursor-not-allowed opacity-60' : ''}`}>
                    <span className="flex w-[46px] shrink-0 justify-center"><ServiceArt name={option.id === 'moto' ? 'moto' : isCar ? carSize.art : 'taxi'} width={option.id === 'moto' ? 30 : isCar ? carSize.width : 43} /></span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-x-1.5"><span className="whitespace-nowrap text-[15px] font-semibold leading-tight text-[#0F172A]">{isCar ? carSize.name : RIDE_NAME[option.id]}</span></span>
                      <span className="block text-xs text-[#5B6B82]">{closed ? 'Not possible with luggage' : option.id === 'moto' && motoZone ? `Motos are not allowed in ${motoZone} at this time` : <><UserRound size={12} className="-mt-0.5 inline text-[#0F172A]" /><b translate="no" className="font-semibold text-[#0F172A]">{option.id === 'moto' ? option.capacity : q?.capacity ?? option.capacity}</b> · <span>{option.id === 'moto' && passengers > 1 && (content?.country.moto_second_pct ?? 0) > 0 ? `2nd passenger +${content?.country.moto_second_pct}%` : option.id !== 'coride' && !(isCar && bigger) && nearMin(option.serviceType) ? `${nearMin(option.serviceType)} min away` : isCar && bigger ? carSize.note : RIDE_NOTE[option.id]}</span></>}</span>
                    </span>
                    <span className="shrink-0 text-right">{priced ? <><DealPrice full={q.total} off={offOf(q)} />{q.busy_reason === 'ceiling' && !offOf(q) && <small className="block text-[11px] font-semibold text-[#047857]">Official taxi limit</small>}{q.busy_pct > 0 && q.base_total && !offOf(q) ? <small className="block text-[11px] text-[#5B6B82] line-through">{formatCurrency(q.base_total)}</small> : null}{abroad && <small className="block text-[11px] text-[#5B6B82]">{euros(q.total - offOf(q))}</small>}</> : <span className="text-[12px] text-[#5B6B82]">{quotesLoading ? 'Getting fare...' : '—'}</span>}</span>
                  </button></Fragment>;
                })}
                {air?.direction === 'pickup' && farOpen && !border && quotes.airport && (
                  <button onClick={() => { setVehicle('Car'); setTransfer(true); }} className="flex min-h-[54px] w-full items-center gap-2.5 rounded-xl border border-transparent px-2.5 py-1.5 text-left hover:bg-[#F8FAFC]">
                    <span className="flex w-[46px] shrink-0 justify-center"><ServiceArt name="plane" width={30} /></span>
                    <span className="min-w-0 flex-1"><span className="block text-sm font-semibold leading-tight text-[#0F172A]">Airport transfer</span><span className="block text-xs text-[#5B6B82]">{`Follows your flight, waits ${waitRules?.airport_min ?? 45} min`}</span></span>
                    <span className="shrink-0 text-right"><Price text={formatCurrency(quotes.airport.total)} />{abroad && <small className="block text-[11px] text-[#5B6B82]">{euros(quotes.airport.total)}</small>}</span>
                  </button>
                )}
                {!purpose.business && deluxeRow}
                </div>
                {!border && selectedQuote && points && <PointsSwitch points={points} fare={selectedQuote.total} on={pointsOn} busy={pointsBusy} better={autoOff || (codeOff && !pointsOn ? codeOff : 0)} onChange={(v) => void applyPoints(v)} />}
                {selectedRideId === 'coride' && tripCoords && <SharedSeatNote from={tripCoords.pickup} to={tripCoords.destination} people={passengers} />}
                {isMoto && <div className="rounded-xl border border-[#E2E8F0] bg-[#FFFBEB] px-4 py-3"><div className="flex items-center justify-between"><div className="flex items-center gap-2.5"><Shield size={16} className="text-[#0F172A]" /><div><p className="text-xs font-semibold">Moto Pro</p><p className="text-[11px] text-[#5B6B82]">Verified driver · helmets required for driver and passenger</p></div></div><button onClick={() => { const next = !motoPro; setMotoPro(next); if (!next) setHelmetConfirmed(false); }} className={`relative h-6 w-11 rounded-full ${motoPro ? 'bg-[#0F172A]' : 'bg-[#E2E8F0]'}`}><span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${motoPro ? 'left-[22px]' : 'left-0.5'}`} /></button></div>{motoPro && <button onClick={() => setHelmetConfirmed(!helmetConfirmed)} className="mt-3 flex w-full items-center gap-2.5 rounded-lg border border-[#E2E8F0] bg-white px-3 py-2.5 text-left"><span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border-2 ${helmetConfirmed ? 'border-[#0F172A] bg-[#0F172A]' : 'border-[#94A3B8]'}`}>{helmetConfirmed && <Check size={11} className="text-white" strokeWidth={3} />}</span><span className="text-[12px] font-medium text-[#334155]">I understand the driver will provide a helmet and I will wear one for the whole trip.</span></button>}</div>}
              </div>
            )}
            {isHourly && (
              <div className="space-y-2">
                <NumberStepper inline label="Hours" icon={<Clock size={16} />} value={hours} min={1} max={12} onChange={setHours} unit={(n) => `${n} h`} hint={discount > 0 ? `${discount}% off for ${hours} hours` : 'One hour to start, more on the way'} />
                {fit}
                <div className="space-y-1">
                  {([['taxi', 'taxi', 'Taxi by the hour', 'Stops as you go'], ['private', 'private', 'Private car', 'With its driver'], ['own', 'steward', 'Private driver', 'Drives your car, fuel paid by you']] as const).map(([kind, art, name, note]) => (
                    <button key={kind} onClick={() => { setHired(kind); }} disabled={kind === 'taxi' && bigger} aria-pressed={hired === kind} className={`flex min-h-[62px] w-full disabled:cursor-not-allowed disabled:opacity-60 items-center gap-3 rounded-xl border px-2.5 py-2 text-left transition ${hired === kind ? 'border-[#C9A227] bg-[#FDFBF4] shadow-[0_4px_14px_rgba(201,162,39,0.14)]' : 'border-transparent hover:bg-[#F8FAFC]'}`}>
                      <span className="flex w-[46px] shrink-0 justify-center"><ServiceArt name={kind === 'private' ? carSize.art : art} width={art === 'steward' ? 27 : 43} /></span>
                      <span className="min-w-0 flex-1"><span className="block text-[15px] font-semibold leading-tight text-[#0F172A]">{kind === 'private' ? carSize.name : name}</span><span className="mt-0.5 block text-xs leading-tight text-[#5B6B82]">{kind === 'taxi' && bigger ? 'Too small for your group' : kind === 'private' && bigger ? carSize.note : note}</span></span>
                      <span className={`shrink-0 text-right ${kind === 'taxi' && bigger ? 'hidden' : ''}`}><DealPrice full={rateOf(kind) * hours} off={rateOf(kind) * hours - hourlyTotal(rateOf(kind))} />{hours > 1 && <small className="block text-[11px] text-[#5B6B82]">{`${formatCurrency(rateOf(kind))} per hour`}</small>}{abroad && <small className="block text-[11px] text-[#5B6B82]">{euros(hourlyTotal(rateOf(kind)))}</small>}</span>
                    </button>
                  ))}
                </div>
                {drivesMine && <OwnerCarForm car={ownerCar} onChange={setOwnerCar} />}
                <p className="text-xs leading-relaxed text-[#5B6B82]">{`The clock starts with your PIN. Add your stops on the way, in the same city. After ${hours} h, each minute counts: ${formatCurrency(Math.round(hourlyRate / 2))} for 30 minutes. You pay the total at the last stop.`}</p>
              </div>
            )}
            {isAirport && (
              <div className={cityPage ? 'mt-3 space-y-2.5' : 'space-y-1.5'}>
                {cityPage && !pooling && toCity && <CityPickup city={fromCity} to={toCity} value={pickup} onChange={setPickup} />}
                {fit}
                <SpecialTripPanel
                  mode={specialMode} direction={airportDirection} airportName={selectedAirport ? `${selectedAirport.name} · ${selectedAirport.iata_code}` : ''}
                  flightNumber={flightNumber} setFlightNumber={setFlightNumber} flightTime={flightTime} setFlightTime={setFlightTime}
                  international={flightInternational} setInternational={setFlightInternational}
                  scheduledTime={scheduledTime} setScheduledTime={(at) => { setScheduledTime(at); setScheduled(Boolean(at)); }} onChooseTime={() => setSheet('later')}
                  onCar={(kind) => { setWanted(kind); setTransfer(false); }} waitMin={waitRules?.airport_min ?? 45}
                  plan={plan} setPlan={setPlan} size={advice?.size ?? 'car'}
                  intercityKind={intercityKind} setIntercityKind={setIntercityKind}
                  pool={special === 'intercity' && serviceOpen(content, 'coride') ? { from: pool.price, count: pool.count, loading: pool.loading } : undefined}
                  info={specialInfo} quotes={specialQuotes} loading={specialLoading || !specialCoords} error={!specialCoords && geoFailed ? 'We could not find one of these places. Try a landmark or a district.' : specialError}
                  formatCurrency={formatCurrency} euros={abroad ? euros : null}
                />
                {special === 'intercity' && drivesMine && <OwnerCarForm car={ownerCar} onChange={setOwnerCar} />}
                {pooling && <PoolList pool={pool} people={passengers} formatCurrency={formatCurrency} onOpen={(x) => { keepRoute(); setPoolIntent(x); onNavigate('coride'); }} />}
                {special !== 'intercity' && deluxeRow}
                {special === 'intercity' && hasBuses && (
                  <p className="flex min-h-[44px] flex-wrap items-center gap-x-4 px-1 text-[13px] text-[#475569]"><span>Spend less:</span>
                    <button onClick={() => { keepRoute(); onNavigate('coaches'); }} className="min-h-[44px] font-semibold text-[#047857] underline underline-offset-2">Take the bus</button>
                  </p>
                )}
              </div>
            )}
            {isDelivery && <div className="mt-3"><ParcelForm parcel={parcel} onChange={setParcel} vehicle={deliveryVehicle} onVehicle={setDeliveryVehicle} prices={deliveryPrices} routeReady={Boolean(tripCoords)} formatCurrency={formatCurrency} onMoving={() => { try { sessionStorage.setItem('mbx:moving', JSON.stringify({ from: pickup, to: destination })); } catch { /* storage unavailable */ } onNavigate('moving'); }} /></div>}
            </div>
            )}
            {!isAirport && !folded && pickup.trim() && !cityPage && (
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
            {revealPayment && <div>
            {waitRules && !isDelivery && (() => {
              const min = isAirport && specialMode === 'airport' && airportDirection === 'pickup' ? waitRules.airport_min : isAirport && specialMode === 'intercity' || isHourly || selectedRideId === 'private_driver' ? waitRules.long_min : isMoto || vehicle === 'Moto' ? waitRules.moto_min : waitRules.city_min;
              const fee = feeFor(waitRules, fare);
              return <p className="mt-3 flex items-start gap-2 text-xs text-[#5B6B82]"><Clock size={14} className="mt-px shrink-0 text-[#047857]" /><span><span>{`Your driver waits ${min} minutes for free at the pickup.`}</span>{fee > 0 && <> <span>{`If you do not come and the ride is paid, ${formatXaf(fee)} is kept for the driver.`}</span></>}{waitRules.enabled && <> <span>{`You can cancel for free for ${waitRules.way_free_min ?? 3} minutes after a driver accepts, and whenever the driver is late. Later, if you cancel while the driver is already on the way, you pay a small amount for the distance already driven. The app tells you how much before you decide.`}</span></>}</span></p>;
            })()}
              {isDaily && journeyInsights && <details className="mt-3 border-t border-[#F1F5F9] pt-1"><summary className="flex min-h-[44px] cursor-pointer items-center gap-2 text-[13px] font-semibold text-[#0F172A]"><Map size={15} className="text-[#047857]" /> <span translate="no">~{routeInfo?.estimatedDistanceKm} km · {routeInfo?.estimatedDurationMin} min</span><span className="ml-auto text-[#047857] underline underline-offset-2">Trip details</span></summary><JourneyInsightsPanel insights={journeyInsights} audience="customer" /></details>}
            </div>}
            {isCash && rider.on && revealPayment && <p className="mt-3 rounded-xl bg-[#FFFBEB] p-3 text-xs font-semibold text-[#854D0E]">{`${rider.name || 'The person travelling'} will have to pay the driver ${formatCurrency(fare)} in cash. To pay yourself, choose your wallet or a card.`}</p>}
          </Card>

          {/* Large screens: summary beside the map. Phones have the bar below. */}
          {routeReady && (
          <Card className="hidden p-6 xl:block">
            <h3 className="mb-4 text-sm font-semibold text-[#0F172A]">Your booking</h3>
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
                {isAirport || isHourly ? null : isDaily || isDelivery
                  ? <div className="flex items-center justify-between text-[12px] text-[#5B6B82]"><span>Distance & time</span><span className="font-semibold text-[#334155]">~{routeInfo?.estimatedDistanceKm ?? '—'} km · {routeInfo?.estimatedDurationMin ?? '—'} min</span></div>
                  : <><div className="flex items-center justify-between text-[12px] text-[#5B6B82]"><span>Base fare</span><span className="font-semibold text-[#334155]">{formatCurrency(baseFare)}</span></div><div className="flex items-center justify-between text-[12px] text-[#5B6B82]"><span>Distance & time</span><span className="font-semibold text-[#334155]">Included</span></div></>}
                {promoOff > 0 && <div className="flex items-center justify-between text-[12px] font-semibold text-[#047857]">{pointsOn ? <span>My points</span> : codeOff ? <span>Discount code <span translate="no">{promo?.code}</span></span> : <span>{discountText(selectedQuote!.discount_rule!)}</span>}<span>−{formatCurrency(promoOff)}</span></div>}
                {discount > 0 && <div className="flex items-center justify-between text-[12px] text-[#854D0E]"><span>Duration discount</span><span className="font-semibold">−{discount}%</span></div>}
                <div className="flex items-center justify-between border-t border-[#F1F5F9] pt-2"><span className="text-xs font-semibold text-[#0F172A]">{isHourly ? 'To start with' : `Total ${isDaily || isDelivery || isAirport ? 'fixed fare' : 'estimate'}`}</span>{promoOff > 0 ? <span className="text-right"><DealPrice full={fullFare} off={promoOff} big /></span> : <span className="font-display text-lg font-semibold text-[#0F172A]">{formatCurrency(fare)}</span>}</div>
              </div>
            </div>
            <div className="mt-4 flex items-center gap-2">{payPill}{confirmButton}</div>
            {confirmNote && <div className="mt-2">{confirmNote}</div>}
          </Card>
          )}
          <div className={`hidden gap-4 xl:grid ${revealRide ? 'xl:hidden' : ''}`}>{around}</div>

        </div>
      </div>
      {/* A trip across a border has its own buttons in its card. */}
      <div className={`${border ? 'hidden' : ''} fixed bottom-0 left-[var(--rail,0px)] right-0 z-30 border-t border-[#ECE8DD] bg-white/95 px-4 py-2.5 shadow-[0_-6px_20px_rgba(15,23,42,0.05)] backdrop-blur-md safe-bottom xl:hidden`}>
        <div className="mx-auto max-w-lg">
          {routeReady && confirmNote && <div className="mb-2">{confirmNote}</div>}
          <div className="flex items-center gap-2">{routeReady ? <>{payPill}{confirmButton}</> : <p className="flex min-h-[44px] items-center text-sm font-medium text-[#475569]">{blockingReason}</p>}</div>
        </div>
      </div>
      <div className="h-32 xl:hidden" />
      {(sheet === 'when' || sheet === 'later') && <WhenSheet value={scheduledTime} later={sheet === 'later'} abroad={abroad} onClose={() => setSheet(null)} onDone={(at) => { setScheduled(Boolean(at)); setScheduledTime(at); setSheet(null); }} />}
      {sheet === 'deluxe' && <DeluxeJoinSheet membership={deluxe} onClose={() => setSheet(null)} onJoined={openDeluxe} onTopUp={() => { keepRoute(); onNavigate('wallet'); }} />}
      {sheet === 'rider' && <RiderSheet work={purpose.business} rider={rider} me={profile?.full_name ?? ''} known={loved} onClose={() => setSheet(null)} onDone={(r) => { setRider(r); setSheet(null); }} />}
      {sheet === 'purpose' && <PurposeSheet onCompany={() => { keepRoute(); onNavigate('company'); }} value={purpose} onClose={() => setSheet(null)} onDone={(p) => {
        setSheet(null); setPurpose(p);
        // For work, the private car comes first and is chosen; the taxi for a personal trip.
        if (p.business !== purpose.business) { setWorkMode(p.business); setWanted(p.business ? 'private_driver' : 'standard'); setSelectedRideId(''); setRideChosen(false); }
      }} />}
      {(sheet === 'home' || sheet === 'work') && <PlaceSheet type={sheet} onClose={() => setSheet(null)} onSave={async (address) => { await addPlace(translate(sheet === 'home' ? 'My home' : 'My work'), address, sheet); setSheet(null); }} />}
      {showPayment && (
        <div className="fixed inset-0 z-[1100] flex items-end justify-center bg-[#0F172A]/50 backdrop-blur-sm sm:items-center sm:p-4" onClick={closePayment}>
          <div onClick={(e) => e.stopPropagation()} className="w-full max-w-md overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl">
            <div className="flex items-center justify-between border-b border-[#F1F5F9] px-5 py-4">
              <div className="flex items-center gap-2.5"><span className="text-[#047857]"><Smartphone size={18} /></span><h3 className="text-base font-semibold text-[#0F172A]">How would you like to pay?</h3></div>
              <button onClick={closePayment} className="flex h-8 w-8 items-center justify-center rounded-lg text-[#5B6B82] transition hover:bg-[#F1F5F9]"><X size={18} /></button>
            </div>
            <div className="max-h-[62vh] overflow-y-auto px-5 py-4">
              <div className="mb-4 flex items-center justify-between rounded-xl border border-[#E2E8F0] bg-[#ECFDF5] px-4 py-3">
                <span className="text-[12px] font-semibold uppercase tracking-[0.12em] text-[#475569]">{isHourly ? 'To start with' : 'Total to pay'}</span>
                <span className="text-right"><span className="block text-lg font-bold text-[#0F172A]">{formatCurrency(fare)}</span>{abroad && <span className="block text-xs text-[#475569]">{euros(fare)}</span>}</span>
              </div>
              {isDaily && (
                <div className="mb-4">
                  <form onSubmit={(e) => { e.preventDefault(); void applyPromo(promoCode); }} className="flex gap-2">
                    <input value={promoCode} onChange={(e) => setPromoCode(e.target.value.toUpperCase().slice(0, 20))} placeholder="Discount code" aria-label="Discount code" autoCapitalize="characters" autoComplete="off" className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-[#E2E8F0] px-3 text-sm font-semibold uppercase outline-none placeholder:font-normal placeholder:normal-case focus:border-[#047857]" />
                    {codeOff > 0 && !pointsOn
                      ? <button type="button" onClick={() => { setPromoCode(''); void applyPromo(''); }} className="rounded-xl border border-[#E2E8F0] px-4 text-xs font-semibold">Remove</button>
                      : <button type="submit" disabled={!promoCode.trim()} className="rounded-xl bg-[#0F172A] px-4 text-xs font-semibold text-white disabled:opacity-40">Apply</button>}
                  </form>
                  {codeOff > 0 && <p role="status" className="mt-1.5 text-xs font-semibold text-[#047857]">{`You save ${formatCurrency(codeOff)} on this trip.`}</p>}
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
                        <p className="text-[11px] text-[#5B6B82]">{ok ? paymentHint(method) : noCash && /cash/i.test(method) ? 'Not after several missed rides: pay in advance' : isDown(down, method) ? 'Not answering at the moment' : 'Not available yet'}</p>
                      </div>
                      <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${selected ? 'border-[#047857] bg-[#047857]' : 'border-[#CBD5E1]'}`}>{selected && <Check size={12} className="text-white" strokeWidth={3} />}</span>
                    </button>
                  );
                })}
              </div>
              {isCash && !abroad && country.code === 'CM' && <p className="mt-3 text-xs text-[#5B6B82]">On arrival, you can also send it to your driver's mobile money if they have given a number.</p>}
              {isCash && rider.on && <p className="mt-3 rounded-xl bg-[#FFFBEB] p-3 text-xs font-semibold text-[#854D0E]">{`${rider.name || 'The person travelling'} will have to pay the driver ${formatCurrency(fare)} in cash. To pay yourself, choose your wallet or a card.`}</p>}
              {!rider.on && !abroad && isDaily && selectedQuote && !quotesExpired && !codeOff && <AskToPay quoteId={selectedQuote.quote_id} pickup={pickup} destination={destination} amount={Math.min(fullFare, selectedQuote.base_total ?? fullFare)} />}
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
            <div className="border-t border-[#F1F5F9] px-5 py-4" style={{ paddingBottom: 'calc(1rem + env(safe-area-inset-bottom))' }}>
              <button onClick={closePayment} className="flex min-h-[52px] w-full items-center justify-center rounded-xl bg-[#047857] text-[15px] font-bold text-white hover:bg-[#065F46]">OK</button>
              <div className="mt-2 flex items-center justify-center gap-2 text-[11px] text-[#5B6B82]"><ShieldCheck size={13} className="text-[#047857]" /> Fixed fare · Verified drivers · SOS button during the trip</div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

interface Quote { quote_id: string; total: number; capacity: number; expires_at: string; base_total?: number; busy_pct: number; busy_reason?: string | null; /** Given by the app itself; total is the price before it. */ discount: number; discount_rule: DiscountRule | null; discount_pct: number | null }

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
  const eta = (km?: number) => (km == null ? null : minutesAway(km));
  const rows = (['car', 'private', 'moto'] as const).filter((k) => k !== 'private' || vehicles.some((v) => v.kind === k)).map((kind) => {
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
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0F172A] text-[#FACC15]">{r.kind === 'moto' ? <Bike size={16} /> : <CarFront size={16} />}</span>
                {r.kind === 'car' ? 'Cars' : r.kind === 'private' ? 'Private cars' : 'Motos'} <span className="font-normal text-[#5B6B82]">· {r.count} available</span>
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

/** A parcel in the city: the same booking page, opened on the parcel. */
export function SendInCity({ onNavigate }: { onNavigate: (v: string) => void }) {
  useState(() => { setBookIntent('delivery'); return true; });
  return <BookRide onNavigate={onNavigate} />;
}

export function TripHistory({ onNavigate }: { onNavigate?: (view: string) => void }) {
  const { user } = useAuth();
  const { formatCurrency } = useCountry();
  const [trips, setTrips] = useState<RideRequest[]>([]);
  const [work, setWork] = useState<Record<string, string>>({});
  const [archivedIds, setArchivedIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'recent' | 'archive'>('recent');
  const [open, setOpen] = useState<RideRequest | null>(null);
  const [query, setQuery] = useState('');
  const [pro] = useWorkMode();
  const [every, setEvery] = useState(false);
  const onlyWork = pro && !every;
  const ARCHIVE_DAYS = 180;

  useEffect(() => {
    if (!user) return;
    Promise.all([
      supabase.from('ride_requests').select('*').eq('user_id', user.id).order('created_at', { ascending: false }).limit(500),
      supabase.from('trip_archive').select('ride_id').eq('user_id', user.id),
      supabase.from('business_trips').select('ride_id, company').eq('user_id', user.id),
    ]).then(([r, a, w]) => {
      setWork(Object.fromEntries(((w.data ?? []) as { ride_id: string; company: string }[]).map((x) => [x.ride_id, x.company])));
      setTrips((r.data as RideRequest[]) ?? []);
      setArchivedIds(new Set(((a.data ?? []) as { ride_id: string }[]).map((x) => x.ride_id)));
      setLoading(false);
    });
  }, [user]);

  const old = (t: RideRequest) => Date.now() - new Date(t.created_at).getTime() > ARCHIVE_DAYS * 86400_000;
  const isArchived = (t: RideRequest) => archivedIds.has(t.id) || (old(t) && ['completed', 'cancelled'].includes(t.status));
  const list = trips.filter((t) => !onlyWork || t.id in work).filter((t) => (tab === 'archive' ? isArchived(t) : !isArchived(t)))
    .filter((t) => !query || `${t.pickup} ${t.destination} ${t.driver_name ?? ''}`.toLowerCase().includes(query.toLowerCase()));
  const counted = trips.filter((t) => !onlyWork || t.id in work);
  const spent = counted.filter((t) => t.status === 'completed').reduce((s, t) => s + t.fare, 0);

  const setArchive = async (t: RideRequest, archive: boolean) => {
    if (!user) return;
    if (archive) await supabase.from('trip_archive').insert({ user_id: user.id, ride_id: t.id });
    else await supabase.from('trip_archive').delete().eq('user_id', user.id).eq('ride_id', t.id);
    setArchivedIds((s) => { const n = new Set(s); if (archive) n.add(t.id); else n.delete(t.id); return n; });
    setOpen(null);
  };

  const exportCsv = () => {
    const rows = [['Date', 'From', 'To', 'Service', 'Driver', `Fare (${currency().code})`, 'Payment', 'Status', 'Trip no.', 'Purpose', 'Company'],
      ...list.map((t) => [new Date(t.created_at).toISOString(), t.pickup, t.destination, t.service_type ?? 'standard', t.driver_name ?? '', String(toMajor(t.fare)), t.payment_method ?? '', t.status, t.id.slice(0, 8).toUpperCase(), t.id in work ? 'Business' : 'Personal', work[t.id] ?? ''])];
    const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = `mboaexpress-${tab === 'archive' ? 'archive' : 'trips'}-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  return (
    <>
      <PageHeader title={pro ? 'Trips and receipts' : 'Trip history'} subtitle={pro ? 'Your work trips, each with its receipt, and one file for your accounts.' : 'Every trip with its full detail and receipt. Older trips move to Archives.'} action={
        <button onClick={exportCsv} disabled={list.length === 0} className="flex w-fit items-center gap-2 rounded-xl border border-[#E2E8F0] bg-white px-4 py-2.5 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC] disabled:opacity-50"><Download size={14} /> Export (CSV)</button>
      } />
      {pro && <div role="radiogroup" aria-label="Which trips?" className="mb-3 grid grid-cols-2 gap-1 rounded-2xl border border-[#ECE8DD] bg-white p-1">{([[false, 'Work trips'], [true, 'All my trips']] as const).map(([v, name]) => <button key={name} role="radio" aria-checked={every === v} onClick={() => setEvery(v)} className={`min-h-[44px] rounded-xl text-[13px] font-semibold ${every === v ? 'bg-[#0F172A] text-white' : 'text-[#475569]'}`}>{name}</button>)}</div>}
      <div className="mb-4 grid grid-cols-3 gap-3">
        <Card className="p-4"><p className="text-[12px] text-[#5B6B82]">Trips</p><p className="mt-1 font-display text-xl font-bold">{counted.filter((t) => t.status === 'completed').length}</p></Card>
        <Card className="p-4"><p className="text-[12px] text-[#5B6B82]">Spent</p><p className="mt-1 font-display text-xl font-bold">{formatCurrency(spent)}</p></Card>
        <Card className="p-4"><p className="text-[12px] text-[#5B6B82]">In archives</p><p className="mt-1 font-display text-xl font-bold">{counted.filter(isArchived).length}</p></Card>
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
          <EmptyState icon={tab === 'archive' ? <Archive size={24} /> : <Clock3 size={24} />} title={tab === 'archive' ? 'Archives are empty' : onlyWork ? 'No work trip yet' : 'No trips yet'} subtitle={tab === 'archive' ? 'Archived and older trips are kept here.' : 'Your rides appear here with their receipt.'} />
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
