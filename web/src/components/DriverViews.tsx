import { airportWay, NameBoard } from '@/components/AirportMoment';
import { RatingParts } from '@/components/Rating';
import { CancelAsk, cancelCall, mustAsk, type CancelCall } from '@/components/CancelFee';
import { CareCard } from '@/components/Care';
import { HandOver, ParcelCard, RequestParcel, useParcel } from '@/components/ParcelForm';
import { PlannedTrips } from '@/components/PlannedTrips';
import { isAhead, usePlannedTrips, whenText } from '@/lib/planned';
import { MotoZoneNotice } from '@/components/MotoZones';
import { CashDues } from '@/components/CashDues';
import { BookingProof } from '@/components/BookingProof';
import { MoneyInput } from '@/components/MoneyInput';
import { StartReminder } from '@/components/StartGuide';
import { ServiceArt } from '@/components/ServiceArt';
import { OwnCarRequest, OwnerCarCheck } from '@/components/OwnCar';
import { LongTripTags, StayCard } from '@/components/LongTrip';
import { DropPlace } from '@/components/CityRoute';
import { SharedRunCard, useSharedRun } from '@/components/SharedTaxi';
import { Hero } from '@/components/Hero';
import { useState, useEffect, useRef, useCallback } from 'react';
import { Bike, CarFront, Navigation, TrendingUp, Wallet, Star, Power, Clock, CheckCircle2, AlertCircle, X, ShieldCheck, MapPin, ChevronRight, Download, Route, XCircle, Sparkles, Receipt } from 'lucide-react';
import { OnlineSwitch } from '@/components/OnlineSwitch';
import { buildJourneyInsights, type VehicleClass } from '@/lib/predictions';
import { JourneyInsightsPanel } from '@/components/JourneyInsights';
import { AfterTrip, useTripPassenger } from '@/components/TripExtras';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { formatXaf, formatRelative, rideTypeLabel, tripValue } from '@/lib/utils';
import { ForecastStrip } from '@/components/ForecastStrip';
import { ActionButton } from '@/components/ActionButton';
import { StatCard, PageHeader, Card, SectionHeader, EmptyState, Spinner, Price } from '@/components/ui';
import type { RideRequest, DriverEarning, DriverHourlyRate } from '@/lib/types';
import { RouteStops, RouteLine, shortRoute } from '@/components/RouteStops';
import { LiveMap } from '@/components/LiveMap';
import { LiveLine } from '@/components/LiveLine';
import { useAssignedDriver, useLegProgress, useTestDrive, useTripRoad, TEST_DRIVE_AVAILABLE, type MapVehicle } from '@/lib/live-map';
import { FlightPopup } from '@/components/FlightPopup';
import { DeluxeDetails } from '@/components/DeluxeViews';
import { CallButton } from '@/components/TripActions';
import { MessageButton } from '@/components/MessageThread';
import { WaitClock } from '@/components/WaitClock';
import { PushSwitch } from '@/components/CourierAlerts';
import { job, jobPage, plainError, type CurrentJob } from '@/lib/jobs';
import { DriverIdle } from '@/components/DriverIdle';
import { Drawer, DetailRow } from '@/components/Drawer';
import { printDriverReceipt } from '@/lib/receipt';
import { estimateTrip, haversineKm } from '@/lib/geo';
import { TripDetail, tripStatus } from '@/components/TripDetail';
import { LineChart } from '@/components/Charts';
import { KIND_LABEL } from '@/lib/errands';
import { queueAction } from '@/lib/offline';
import { isNetworkError } from '@/lib/offline-core';


interface HourlyExtension {
  id: string;
  ride_id: string;
  customer_id: string;
  driver_id: string | null;
  requested_hours: number;
  status: 'pending' | 'accepted' | 'declined';
  created_at: string;
  responded_at: string | null;
}

export function DriverHome({ onNavigate }: { onNavigate: (v: string) => void }) {
  const { profile } = useAuth();
  const [online, setOnline] = useState(profile?.is_online ?? false);
  const [todayEarnings, setTodayEarnings] = useState(0);
  const [byHour, setByHour] = useState<number[]>([]);
  const [tripsToday, setTripsToday] = useState(0);
  const [pending, setPending] = useState<RideRequest[]>([]);
  const [airportRegionMap, setAirportRegionMap] = useState<Record<string, string>>({});

  useEffect(() => {
    setOnline(profile?.is_online ?? false);
  }, [profile]);

  useEffect(() => {
    if (!profile) return;
    const start = new Date(); start.setHours(0, 0, 0, 0);
    Promise.all([
      supabase.from('driver_earnings').select('amount, created_at').eq('driver_id', profile.id).gte('created_at', start.toISOString()),
      supabase.from('errands').select('driver_earning, delivered_at').eq('driver_id', profile.id).eq('status', 'delivered').gte('delivered_at', start.toISOString()),
    ]).then(([{ data }, { data: er }]) => {
      const trips = (data ?? []) as { amount: number; created_at: string }[];
      const errands = (er ?? []) as { driver_earning: number | null; delivered_at: string }[];
      const hours = Array.from({ length: 12 }, () => 0); // two hours each
      trips.forEach((x) => { hours[Math.floor(new Date(x.created_at).getHours() / 2)] += x.amount; });
      errands.forEach((x) => { hours[Math.floor(new Date(x.delivered_at).getHours() / 2)] += x.driver_earning ?? 0; });
      setByHour(hours);
      setTodayEarnings(trips.reduce((s, e) => s + e.amount, 0) + errands.reduce((s, e) => s + (e.driver_earning ?? 0), 0));
      setTripsToday(trips.length + errands.length);
    });
  }, [profile]);

  // Open requests this driver may take. The database only returns rides that
  // match the driver's registered vehicle (moto vs car) once approved.
  const loadRequests = useCallback(() => {
    if (!profile) return;
    supabase.from('ride_requests').select('*').eq('status', 'searching').order('created_at', { ascending: false }).limit(40).then(({ data }) => {
      // Seats in a shared taxi have their own card.
      const requests = ((data as RideRequest[]) ?? []).filter((r) => r.service_type !== 'coride');
      // Fetch airport regions for airport transfer requests
      const airportIds = requests.filter((r) => r.service_type === 'airport' && r.airport_id).map((r) => r.airport_id!);
      if (airportIds.length > 0) {
        supabase.from('airports').select('id, region').in('id', airportIds).then(({ data: airports }) => {
          const regionMap: Record<string, string> = {};
          for (const a of airports ?? []) regionMap[a.id] = a.region;
          setAirportRegionMap(regionMap);
          // Filter airport requests: driver must be in same region as the airport
          const driverRegion = profile?.region;
          const filtered = driverRegion
            ? requests.filter((r) => r.service_type !== 'airport' || !r.airport_id || regionMap[r.airport_id] === driverRegion)
            : requests;
          setPending(filtered);
        });
      } else {
        setPending(requests);
      }
    });
  }, [profile]);

  // A trip or a delivery already accepted: shown first, since it blocks new ones.
  const [current, setCurrent] = useState<CurrentJob | null>(null);
  const loadCurrent = useCallback(() => { void supabase.rpc('my_current_job').then(({ data, error }) => { if (!error) setCurrent((data as CurrentJob | null) ?? null); }); }, []);
  useEffect(() => { loadCurrent(); const t = window.setInterval(loadCurrent, 15000); return () => window.clearInterval(t); }, [loadCurrent]);

  // Live: refresh when any ride changes (new request, taken by someone else),
  // with a slow poll as a fallback if the live connection drops.
  useEffect(() => {
    if (!profile || !online) return;
    loadRequests();
    const channel = supabase.channel('driver-open-requests')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'ride_requests' }, () => loadRequests())
      .subscribe();
    const poll = window.setInterval(loadRequests, 15000);
    return () => { supabase.removeChannel(channel); window.clearInterval(poll); };
  }, [profile, online, loadRequests]);

  const planned = usePlannedTrips(profile?.id);
  const mine = planned.list.filter((x) => x.mine);
  const ahead = pending.filter((r) => isAhead(r.scheduled_time, 90)).sort((a, b) => a.scheduled_time!.localeCompare(b.scheduled_time!)).slice(0, 8);
  const now = pending.filter((r) => !isAhead(r.scheduled_time, 90)).slice(0, 5);
  const openTrip = (id: string) => { try { sessionStorage.setItem('mbx:stop', id); } catch { /* storage unavailable */ } onNavigate('navigation'); };
  const noVehicle = !profile?.vehicle_type?.trim();
  const shared = useSharedRun(online && /car/i.test(profile?.vehicle_type ?? ''));

  return (
    <>
      <Hero className="mb-4">
        <div className="p-4 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0"><h1 className="font-display text-lg font-semibold sm:text-2xl"><span>Hello</span> <span translate="no">{profile?.full_name?.split(' ')[0] ?? ''}</span></h1>
              <p className="text-[13px] text-[#D1FAE5]"><span>{profile?.vehicle_type ?? ''}</span>{profile?.vehicle_plate && <span translate="no"> · {profile.vehicle_plate}</span>}</p></div>
            <OnlineSwitch onBlocked={() => onNavigate('start')} dark />
          </div>
          <div className="mt-4 grid grid-cols-3 divide-x divide-white/15 rounded-2xl bg-white/[0.08] py-3 text-center ring-1 ring-white/10">
            <button onClick={() => onNavigate('earnings')} className="px-2"><Price text={formatXaf(todayEarnings)} light className="text-base" /><span className="block text-xs text-[#D1FAE5]">Earned today</span></button>
            <div className="px-2"><span translate="no" className="text-base font-bold">{tripsToday}</span><span className="block text-xs text-[#D1FAE5]">Jobs today</span></div>
            <button onClick={() => onNavigate('ratings')} className="px-2"><span translate="no" className="inline-flex items-center gap-1 text-base font-bold">{profile?.rating ? profile.rating.toFixed(1) : '—'} <Star size={13} className="fill-[#E9D48A] text-[#E9D48A]" /></span><span className="block text-xs text-[#D1FAE5]">Rating</span></button>
          </div>
        </div>
      </Hero>
      <ForecastStrip userId={profile?.id} driver />
      {current && !current.shared && <CurrentJobCard j={current} onOpen={() => onNavigate(jobPage(current))} />}
      {shared.run && (!current || current.shared) && <SharedRunCard run={shared.run} reload={shared.load} onStop={(ride) => { try { sessionStorage.setItem('mbx:stop', ride); } catch { /* storage unavailable */ } onNavigate('navigation'); }} />}
      <CashDues compact onNavigate={onNavigate} />
      <MotoZoneNotice />
      <StartReminder onNavigate={onNavigate} />
      {profile?.provider_status && !['active', 'approved'].includes(profile.provider_status) && (
        <div className="mb-5 flex items-start gap-3 rounded-2xl border border-[#FFFBEB] bg-[#FFFBEB] p-4">
          <ShieldCheck size={20} className="mt-0.5 shrink-0 text-[#B45309]" />
          <div>
            <p className="text-sm font-semibold capitalize text-[#B45309]">Provider compliance: {profile.provider_status.replace(/_/g, ' ')}</p>
            <p className="mt-1 text-xs text-[#475569]">You must complete onboarding and receive admin approval before accepting rides. Open Documents & verification in the menu to continue.</p>
          </div>
        </div>
      )}
      {noVehicle && (
        <div className="mb-5 flex items-start gap-3 rounded-2xl border border-[#FFFBEB] bg-[#FFFBEB] p-4">
          <CarFront size={20} className="mt-0.5 shrink-0 text-[#B45309]" />
          <div>
            <p className="text-sm font-semibold text-[#B45309]">Register your vehicle to receive requests</p>
            <p className="mt-1 text-xs text-[#475569]">Add your vehicle type (Car or Moto) and plate in My vehicle. Moto requests go only to moto drivers, car requests only to car drivers.</p>
          </div>
        </div>
      )}
      {profile?.provider_status && ['active', 'approved'].includes(profile.provider_status) && <PushSwitch why="Hear about rides near you even when your phone is locked or the app is closed." />}
      {mine.length > 0 && <div className="mb-4"><PlannedTrips list={mine} onOpen={openTrip} title="My booked trips" /></div>}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <SectionHeader title="Incoming requests" subtitle={online ? `${profile?.vehicle_type ? `${profile.vehicle_type} requests near you` : 'Requests'} · updates live` : 'Go online to receive requests'} action={now.length > 0 ? <span className="rounded-full bg-[#FFFBEB] px-2 py-1 text-[11px] font-bold text-[#B45309]">{now.length}</span> : undefined} />
          {!online ? (
            <EmptyState icon={<Power size={24} />} title="You're offline" subtitle="Go online to start receiving ride requests." />
          ) : now.length === 0 ? (
            <EmptyState icon={<Navigation size={24} />} title="No requests right now" subtitle="New requests will appear here." />
          ) : (
            <div className="divide-y divide-[#F1EEE5]">
              {now.map((req) => <RequestRow key={req.id} req={req} busyWith={current} onBusy={loadCurrent} onOpenJob={() => onNavigate(current ? jobPage(current) : 'navigation')} onAccept={() => onNavigate('navigation')} />)}
            </div>
          )}
        </Card>
        {online && ahead.length > 0 && (
          <Card>
            <SectionHeader title="Trips to book ahead" subtitle="Take one now: it is yours, and we remind you." action={<span className="rounded-full border border-[#C9A227] px-2 py-1 text-[11px] font-bold text-[#7A5F0B]">{ahead.length}</span>} />
            <div className="divide-y divide-[#F1EEE5]">{ahead.map((req) => <RequestRow key={req.id} req={req} busyWith={null} onBusy={loadCurrent} onOpenJob={() => undefined} onAccept={() => { void planned.reload(); loadRequests(); }} />)}</div>
          </Card>
        )}
        <Card className="p-5">
          <h3 className="font-display text-base font-semibold">Today's earnings</h3>
          <p className="mt-0.5 text-xs text-[#5B6B82]">Track your income in real time.</p>
          {todayEarnings === 0 ? (
            <p className="mt-5 rounded-xl bg-[#F8FAFC] p-4 text-sm text-[#475569]">Nothing yet today. Your first trip or delivery appears here.</p>
          ) : (
            <>
              <div className="mt-5 flex h-32 items-end gap-1.5" role="img" aria-label={`Earnings by time of day, ${formatXaf(todayEarnings)} in total`}>
                {byHour.map((v, i) => <div key={i} title={`${i * 2}:00 to ${i * 2 + 2}:00: ${formatXaf(v)}`} className={`flex-1 rounded-t ${v > 0 ? 'bg-[#047857]' : 'bg-[#E2E8F0]'}`} style={{ height: v > 0 ? `${Math.max(8, (v / Math.max(...byHour)) * 100)}%` : 3 }} />)}
              </div>
              <div className="mt-2 flex justify-between text-[12px] text-[#5B6B82]"><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00</span></div>
            </>
          )}
          <button onClick={() => onNavigate('earnings')} className="mt-5 w-full rounded-xl border border-[#E2E8F0] py-2.5 text-xs font-semibold text-[#047857] hover:bg-[#F8FAFC]">View full earnings →</button>
        </Card>
      </div>
      <OwnCarRequest />
    </>
  );
}

/** What the driver has to finish or give back before the next request. */
function CurrentJobCard({ j, onOpen }: { j: CurrentJob; onOpen: () => void }) {
  return (
    <button onClick={onOpen} className="mb-4 flex w-full items-center gap-3 rounded-2xl border border-[#C9A227] bg-[#FDFBF4] p-4 text-left shadow-[0_4px_14px_rgba(201,162,39,0.14)]">
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white text-[#A8861B] shadow-[0_0_0_1px_#E9DDB4]">{j.job === 'ride' ? <Navigation size={20} /> : <Route size={20} />}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-[#0F172A]">{j.job === 'ride' ? 'You have a trip under way' : 'You have a delivery under way'}</span>
        <span translate="no" className="block truncate text-xs text-[#475569]">{[j.from, j.to].filter(Boolean).join(' → ')}</span>
        <span className="mt-0.5 block text-xs text-[#475569]">Finish it or give it back to accept a new request.</span>
      </span>
      <span className="shrink-0 rounded-xl bg-[#047857] px-3 py-2.5 text-xs font-bold text-white">Open</span>
    </button>
  );
}

function RequestRow({ req, busyWith, onBusy, onOpenJob, onAccept }: { req: RideRequest; busyWith: CurrentJob | null; onBusy: () => void; onOpenJob: () => void; onAccept: () => void }) {
  const { profile } = useAuth();
  const [busy, setBusy] = useState(false);
  const [blockReason, setBlockReason] = useState('');
  const [outcome, setOutcome] = useState<'accepted' | 'taken' | null>(null);

  const checkEligibility = async (): Promise<string | null> => {
    if (!profile) return 'Profile not loaded';
    const status = profile.provider_status;
    if (status && !['active', 'approved'].includes(status)) {
      return `Provider compliance: ${status.replace(/_/g, ' ')}. Complete onboarding and admin approval before accepting rides.`;
    }
    const { data: app } = await supabase.from('provider_applications').select('compliance_status').eq('user_id', profile.id).order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (app && !['active', 'approved'].includes(app.compliance_status)) {
      return `Application status: ${app.compliance_status.replace(/_/g, ' ')}. You must be approved before accepting rides.`;
    }
    const serviceType = req.service_type ?? 'standard';
    const { data: svc } = await supabase.from('provider_services').select('eligibility_status,is_active').eq('provider_id', profile.id).eq('service_type', serviceType).maybeSingle();
    if (svc && (!svc.is_active || svc.eligibility_status !== 'eligible')) {
      return `You are not eligible for ${serviceType.replace(/_/g, ' ')} rides. Check your provider onboarding.`;
    }
    return null;
  };

  const accept = async () => {
    setBusy(true); setBlockReason('');
    const blocked = await checkEligibility();
    if (blocked) { setBlockReason(blocked); setBusy(false); return; }
    // The database checks the ride is still open, the vehicle fits and you are free.
    const { error } = await supabase.rpc('accept_ride', { p_ride: req.id });
    setBusy(false);
    if (error?.message.startsWith('TAKEN')) { setOutcome('taken'); return; }
    if (error) { if (error.message.startsWith('BUSY')) onBusy(); setBlockReason(plainError(error.message)); return; }
    // Earnings are recorded when the trip is completed, not on accept.
    setOutcome('accepted');
    window.setTimeout(onAccept, 800);
  };
  return (
    <div className="px-5 py-4 sm:px-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-white to-[#F6F3EA] shadow-[0_0_0_1px_#ECE8DD]">
            <ServiceArt name={req.vehicle_type === 'Moto' ? 'moto' : (req.service_type ?? '').startsWith('deluxe') || (req.service_type ?? '').startsWith('private') ? 'private' : req.service_type === 'delivery' ? 'parcel' : 'taxi'} width={req.vehicle_type === 'Moto' ? 20 : 27} />
          </div>
          <div>
            <RouteLine pickup={req.pickup} destination={req.destination} />
            <p className="mt-0.5 text-[12px] text-[#5B6B82]">{req.payment_method} · {formatRelative(req.created_at)} · {rideTypeLabel(req.vehicle_type, req.service_type)}</p>
            {(req.booking_mode === 'hourly' || req.flight_number || req.luggage_count || req.scheduled_time || (req.passenger_count ?? 1) > 1) && (
              <p className="mt-1 flex flex-wrap gap-1.5 text-[11px] font-semibold">
                {req.booking_mode === 'hourly' && <span className="rounded-full border border-[#C9A227] px-2 py-0.5 text-[#7A5F0B]">{`Hired for ${req.approved_hours ?? req.requested_hours ?? 1} h`}</span>}
                {req.flight_number && <span className="rounded-full bg-[#F1F5F9] px-2 py-0.5 text-[#0F172A]">✈ {req.flight_number}</span>}
                {(req.passenger_count ?? 1) > 1 && <span className="rounded-full bg-[#F1F5F9] px-2 py-0.5 text-[#475569]">{`${req.passenger_count} passengers`}</span>}
                {req.luggage_count ? <span className="rounded-full bg-[#F1F5F9] px-2 py-0.5 text-[#475569]">{req.luggage_count} bag{req.luggage_count > 1 ? 's' : ''}</span> : null}
                {req.scheduled_time && <span className="rounded-full bg-[#FFFBEB] px-2 py-0.5 text-[#B45309]">{new Date(req.scheduled_time).toLocaleString([], { timeZone: 'Africa/Douala', weekday: 'short', hour: '2-digit', minute: '2-digit' })}</span>}
              </p>
            )}
            {req.service_type === 'delivery' && <RequestParcel rideId={req.id} />}
            <LongTripTags trip={req.long_trip} ownCar={req.service_type === 'own_car'} />
            {req.deluxe_details && <div className="mt-1.5"><DeluxeDetails details={req.deluxe_details} /></div>}
            {(req.pickup_landmark || req.pickup_note) && <p className="mt-1 flex items-start gap-1 text-[12px] font-medium text-[#047857]"><MapPin size={12} className="mt-0.5 shrink-0" /><span>{[req.pickup_landmark, req.pickup_note].filter(Boolean).join(' · ')}</span></p>}
          </div>
        </div>
        <div className="flex shrink-0 items-center justify-between gap-3">
          <span className="text-right"><Price text={formatXaf(tripValue(req))} className="!text-[15px]" />{(req.promo_amount ?? 0) > 0 && <span className="block text-[11px] text-[#5B6B82]">{`Passenger ${formatXaf(req.fare)} + MboaExpress ${formatXaf(req.promo_amount ?? 0)}`}</span>}</span>
          {busyWith && !(req.scheduled_time && new Date(req.scheduled_time).getTime() > Date.now() + 3600_000) ? <button onClick={onOpenJob} className="min-h-[46px] min-w-[120px] rounded-xl border border-[#CBD5E1] bg-white px-4 text-xs font-semibold text-[#0F172A]">{busyWith.job === 'ride' ? 'Finish my trip first' : 'Finish my delivery first'}</button> :
          <ActionButton onClick={() => void accept()} phase={busy ? 'busy' : outcome === 'accepted' ? 'done' : outcome === 'taken' ? 'closed' : 'idle'} doneLabel="Accepted" className="min-w-[120px]">{outcome === 'taken' ? 'Taken' : 'Accept'}</ActionButton>}
        </div>
      </div>
      {blockReason && <div className="mt-3 flex items-start gap-2 rounded-lg bg-[#FFFBEB] px-3 py-2 text-[12px] font-semibold text-[#B45309]"><ShieldCheck size={14} className="mt-0.5 shrink-0" />{blockReason}</div>}
      {outcome === 'taken' && <div className="mt-3 rounded-lg bg-[#F8FAFC] px-3 py-2 text-[12px] font-semibold text-[#475569]">Another driver already took this ride.</div>}
    </div>
  );
}

// Earnings: every trip with what was paid, kept and tipped. Tap a trip for
// the full detail and a downloadable statement.
interface EarningRow { id: string; amount: number; payment_method: string; description: string; created_at: string; ride_id: string | null; fee?: number; tip?: number; errand?: boolean }

export function DriverEarnings() {
  const { profile } = useAuth();
  const [rows, setRows] = useState<EarningRow[]>([]);
  const [rides, setRides] = useState<Record<string, RideRequest>>({});
  const [tips, setTips] = useState<Record<string, number>>({});
  const [ratings, setRatings] = useState<Record<string, { rating: number; comment: string | null }>>({});
  const [names, setNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState<EarningRow | null>(null);
  const [range, setRange] = useState<'week' | 'month' | 'all'>('month');

  useEffect(() => {
    if (!profile) return;
    (async () => {
      const { data } = await supabase.from('driver_earnings').select('id, amount, payment_method, description, created_at, ride_id').eq('driver_id', profile.id).order('created_at', { ascending: false }).limit(300);
      const tripRows = (data as EarningRow[]) ?? [];
      // Errands: the driver's share of the delivery fee, credited at delivery.
      const { data: er } = await supabase.from('errands').select('id, code, kind, delivery_fee, driver_earning, delivered_at, payment_method').eq('driver_id', profile.id).eq('status', 'delivered').order('delivered_at', { ascending: false }).limit(300);
      const errands = (er as { id: string; code: string; kind: string; delivery_fee: number; driver_earning: number | null; delivered_at: string; payment_method: string }[]) ?? [];
      const { data: et } = errands.length ? await supabase.from('errand_tips').select('errand_id, amount, status').in('errand_id', errands.map((x) => x.id)) : { data: [] };
      const errandTip = Object.fromEntries(((et ?? []) as { errand_id: string; amount: number; status: string }[]).filter((x) => x.status !== 'pledged').map((x) => [x.errand_id, x.amount]));
      const errandRows: EarningRow[] = errands.map((x) => ({
        id: x.id, amount: x.driver_earning ?? 0, payment_method: x.payment_method === 'cash' ? 'Cash' : 'Wallet', created_at: x.delivered_at, ride_id: null,
        description: `Errand ${x.code} · ${KIND_LABEL[x.kind as keyof typeof KIND_LABEL] ?? x.kind}`, fee: x.delivery_fee, tip: errandTip[x.id] ?? 0, errand: true,
      }));
      const list = [...tripRows, ...errandRows].sort((a, b) => b.created_at.localeCompare(a.created_at));
      setRows(list);
      const ids = list.map((e) => e.ride_id).filter(Boolean) as string[];
      if (ids.length) {
        const [r, t, v] = await Promise.all([
          supabase.from('ride_requests').select('*').in('id', ids),
          supabase.from('ride_tips').select('ride_id, amount, status').in('ride_id', ids),
          supabase.from('ride_reviews').select('ride_id, rating, comment').in('ride_id', ids),
        ]);
        const rideMap = Object.fromEntries(((r.data as RideRequest[]) ?? []).map((x) => [x.id, x]));
        setRides(rideMap);
        setTips(Object.fromEntries(((t.data ?? []) as { ride_id: string; amount: number; status: string }[]).filter((x) => x.status !== 'pledged').map((x) => [x.ride_id, x.amount])));
        setRatings(Object.fromEntries(((v.data ?? []) as { ride_id: string; rating: number; comment: string | null }[]).map((x) => [x.ride_id, { rating: x.rating, comment: x.comment }])));
        const users = [...new Set(Object.values(rideMap).map((x) => x.user_id).filter(Boolean))] as string[];
        if (users.length) {
          const { data: ppl } = await supabase.from('profiles').select('id, full_name').in('id', users);
          setNames(Object.fromEntries(((ppl ?? []) as { id: string; full_name: string }[]).map((x) => [x.id, x.full_name?.split(' ')[0] ?? 'Passenger'])));
        }
      }
      setLoading(false);
    })();
  }, [profile]);

  if (loading) return <Spinner />;
  const since = range === 'week' ? Date.now() - 7 * 86400_000 : range === 'month' ? Date.now() - 30 * 86400_000 : 0;
  const shown = rows.filter((e) => new Date(e.created_at).getTime() >= since);
  const earned = shown.reduce((s, e) => s + e.amount, 0);
  const tipSum = shown.reduce((s, e) => s + (e.ride_id ? tips[e.ride_id] ?? 0 : e.tip ?? 0), 0);
  const fares = shown.reduce((s, e) => s + (e.ride_id && rides[e.ride_id] ? tripValue(rides[e.ride_id]) : e.fee ?? e.amount), 0);
  const byDay = shown.reduce<Record<string, EarningRow[]>>((acc, e) => { const d = new Date(e.created_at).toDateString(); (acc[d] ||= []).push(e); return acc; }, {});

  const detail = (e: EarningRow) => {
    const r = e.ride_id ? rides[e.ride_id] : undefined;
    const fare = r ? tripValue(r) : e.fee ?? e.amount;
    const commission = Math.max(0, fare - e.amount);
    const pct = fare ? Math.round((commission / fare) * 100) : 0;
    const km = r && r.pickup_lat != null && r.pickup_lng != null && r.destination_lat != null && r.destination_lng != null ? haversineKm({ lat: r.pickup_lat, lng: r.pickup_lng }, { lat: r.destination_lat, lng: r.destination_lng }) * 1.35 : null;
    const minutes = r?.started_at && r?.completed_at ? Math.max(1, Math.round((new Date(r.completed_at).getTime() - new Date(r.started_at).getTime()) / 60000)) : null;
    return { r, fare, commission, pct, km, minutes, tip: e.ride_id ? tips[e.ride_id] ?? 0 : e.tip ?? 0 };
  };

  return (
    <>
      <PageHeader title="Earnings" subtitle="What each trip or errand paid, what MboaExpress kept and what you earned. Tap a line for details." action={
        <div className="flex rounded-xl border border-[#E2E8F0] bg-white p-1">{([['week', '7 days'], ['month', '30 days'], ['all', 'All']] as const).map(([k, t]) => <button key={k} onClick={() => setRange(k)} className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${range === k ? 'bg-[#0F172A] text-white' : 'text-[#475569]'}`}>{t}</button>)}</div>
      } />
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="p-4"><p className="text-[12px] text-[#5B6B82]">You earned</p><p className="mt-1 font-display text-xl font-bold text-[#047857]"><Price text={formatXaf(earned)} light /></p></Card>
        <Card className="p-4"><p className="text-[12px] text-[#5B6B82]">Tips</p><p className="mt-1 font-display text-xl font-bold"><Price text={formatXaf(tipSum)} light /></p></Card>
        <Card className="p-4"><p className="text-[12px] text-[#5B6B82]">Trips & errands</p><p className="mt-1 font-display text-xl font-bold">{shown.length}</p><p className="text-[11px] text-[#5B6B82]">{shown.length ? `${formatXaf(Math.round(earned / shown.length))} per trip` : ''}</p></Card>
        <Card className="p-4"><p className="text-[12px] text-[#5B6B82]">Commission paid</p><p className="mt-1 font-display text-xl font-bold"><Price text={formatXaf(Math.max(0, fares - earned))} light /></p><p className="text-[11px] text-[#5B6B82]">{fares ? `${Math.round(((fares - earned) / fares) * 100)}% of fares` : ''}</p></Card>
      </div>
      {shown.length === 0 ? (
        <Card><EmptyState icon={<TrendingUp size={24} />} title="No earnings in this period" subtitle="Completed trips and delivered errands appear here with their full detail." /></Card>
      ) : (
        <div className="space-y-4">
          {Object.entries(byDay).map(([day, list]) => (
            <Card key={day} className="overflow-hidden">
              <div className="flex items-center justify-between border-b border-[#F1EEE5] bg-[#F8FAFC] px-5 py-2.5 text-xs"><span className="font-semibold text-[#334155]">{new Date(day).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}</span><span className="font-semibold text-[#047857]">{formatXaf(list.reduce((s, e) => s + e.amount, 0))}</span></div>
              <div className="divide-y divide-[#F1EEE5]">
                {list.map((e) => {
                  const d = detail(e);
                  return (
                    <button key={e.id} onClick={() => setOpen(e)} className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left hover:bg-[#F8FAFC]">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">{d.r ? `${d.r.pickup.split(',')[0]} → ${d.r.destination.split(',')[0]}` : e.description}</p>
                        <p className="mt-0.5 text-[12px] text-[#5B6B82]">{new Date(e.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · {e.payment_method}{d.tip ? ` · tip ${formatXaf(d.tip)}` : ''}</p>
                      </div>
                      <span className="flex shrink-0 items-center gap-2"><span className="text-sm font-semibold text-[#065F46]">+{formatXaf(e.amount + d.tip)}</span><ChevronRight size={15} className="text-[#CBD5E1]" /></span>
                    </button>
                  );
                })}
              </div>
            </Card>
          ))}
        </div>
      )}

      {open && (() => {
        const d = detail(open);
        const r = d.r;
        const passenger = r?.user_id ? names[r.user_id] ?? 'Passenger' : 'Passenger';
        const rating = open.ride_id ? ratings[open.ride_id] : undefined;
        return (
          <Drawer open onClose={() => setOpen(null)} title={r ? `${r.pickup.split(',')[0]} → ${r.destination.split(',')[0]}` : open.description}
            subtitle={new Date(open.created_at).toLocaleString([], { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
            footer={<button onClick={() => printDriverReceipt({
              id: r?.id ?? open.id, date: new Date(open.created_at).toLocaleString(), pickup: r?.pickup ?? '', destination: r?.destination ?? '',
              service: rideTypeLabel(r?.vehicle_type, r?.service_type), distanceKm: d.km, durationMin: d.minutes, passenger,
              driver: profile?.full_name ?? '', plate: profile?.vehicle_plate ?? null, fare: d.fare, commission: d.commission, commissionPct: d.pct,
              earning: open.amount, tip: d.tip, paymentMethod: open.payment_method, paymentStatus: r?.payment_status === 'paid' ? 'Paid' : r?.payment_status ?? '—',
            })} className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#E2E8F0] py-3 text-sm font-semibold text-[#334155] hover:bg-[#F8FAFC]"><Download size={16} /> Download statement (PDF)</button>}>
            <div className="space-y-5">
              <div className="rounded-2xl bg-gradient-to-br from-[#065F46] to-[#053B2E] p-5 text-white">
                <p className="text-xs text-[#D1FAE5]">Total for you</p>
                <p className="font-display text-3xl font-bold"><Price text={formatXaf(open.amount + d.tip)} light /></p>
                <p className="mt-1 text-[12px] text-[#D1FAE5]">Earning {formatXaf(open.amount)}{d.tip ? ` + tip ${formatXaf(d.tip)}` : ''}</p>
              </div>
              {r && <RouteStops pickup={r.pickup} destination={r.destination} />}
              <div>
                <p className="text-[12px] font-bold uppercase tracking-wider text-[#5B6B82]">Amounts</p>
                <div className="divide-y divide-[#F1EEE5]">
                  <DetailRow label={open.errand ? 'Delivery fee paid' : 'Fare paid'} value={formatXaf(d.fare)} />
                  <DetailRow label={`Commission (${d.pct}%)`} value={`− ${formatXaf(d.commission)}`} />
                  <DetailRow label="Your earning" value={formatXaf(open.amount)} />
                  <DetailRow label="Tip (100% yours)" value={formatXaf(d.tip)} />
                  <DetailRow label="Payment" value={`${open.payment_method}${r?.payment_status ? ` · ${r.payment_status === 'paid' ? 'paid' : r.payment_status.replace(/_/g, ' ')}` : ''}`} />
                </div>
              </div>
              <div>
                <p className="text-[12px] font-bold uppercase tracking-wider text-[#5B6B82]">Trip</p>
                <div className="divide-y divide-[#F1EEE5]">
                  <DetailRow label="Service" value={rideTypeLabel(r?.vehicle_type, r?.service_type)} />
                  <DetailRow label="Passenger" value={passenger} />
                  <DetailRow label="Distance (est.)" value={d.km ? `${d.km.toFixed(1)} km` : '—'} />
                  <DetailRow label="Duration" value={d.minutes ? `${d.minutes} min` : '—'} />
                  <DetailRow label="Completed" value={r?.completed_by === 'auto' ? 'Automatically at the drop-off' : 'By you'} />
                  <DetailRow label="Trip no." value={<span className="font-mono text-xs">{(r?.id ?? open.id).slice(0, 8).toUpperCase()}</span>} />
                </div>
              </div>
              {rating && (
                <div className="rounded-2xl bg-[#FFFBEB] p-4 ring-1 ring-[#FDE68A]">
                  <p className="flex items-center gap-1 text-sm font-semibold">{Array.from({ length: 5 }, (_, i) => <Star key={i} size={14} className={i < rating.rating ? 'text-[#F59E0B]' : 'text-[#E2E8F0]'} fill="currentColor" />)}<span className="ml-1">from {passenger}</span></p>
                  {rating.comment && <p className="mt-1 text-xs text-[#475569]">“{rating.comment}”</p>}
                </div>
              )}
              <p className="text-[12px] text-[#5B6B82]">A problem with this trip (unpaid fare, damage)? Report it from Complaints with the trip selected.</p>
            </div>
          </Drawer>
        );
      })()}
    </>
  );
}

export function DriverHourlyRates() {
  const { profile } = useAuth();
  const [rate, setRate] = useState<DriverHourlyRate | null>(null);
  const [loading, setLoading] = useState(true);
  const [baseRate, setBaseRate] = useState(3000);
  const [disc2, setDisc2] = useState(5);
  const [disc4, setDisc4] = useState(10);
  const [disc8, setDisc8] = useState(15);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!profile) return;
    supabase.from('driver_hourly_rates').select('*').eq('driver_id', profile.id).maybeSingle().then(({ data }) => {
      if (data) {
        const r = data as DriverHourlyRate;
        setRate(r);
        setBaseRate(r.base_hourly_rate);
        setDisc2(r.discount_2h);
        setDisc4(r.discount_4h);
        setDisc8(r.discount_8h);
      }
      setLoading(false);
    });
  }, [profile]);

  const save = async () => {
    setBusy(true); setMsg('');
    const payload = {
      driver_id: profile?.id, vehicle_type: profile?.vehicle_type ?? 'Moto',
      base_hourly_rate: baseRate, discount_2h: disc2, discount_4h: disc4, discount_8h: disc8,
    };
    let error;
    if (rate) {
      ({ error } = await supabase.from('driver_hourly_rates').update({ ...payload, updated_at: new Date().toISOString() }).eq('id', rate.id));
    } else {
      ({ error } = await supabase.from('driver_hourly_rates').insert(payload));
    }
    setBusy(false);
    setMsg(error ? 'Could not save rates' : 'Rates saved! Customers will see your discounts.');
  };

  if (loading) return <Spinner />;

  return (
    <>
      <PageHeader title="Hourly rates & discounts" subtitle="Set your base rate and discounts for longer bookings." />
      <div className="mx-auto max-w-lg">
        <Card className="p-6">
          <div className="mb-5 flex items-center gap-3 rounded-xl bg-[#ECFDF5] p-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#047857] text-white"><Clock size={16} /></div>
            <p className="text-xs text-[#334155]">Customers can book you for 1-12 hours. Longer bookings get bigger discounts.</p>
          </div>
          <div className="space-y-4">
            <div>
              <span className="mb-1.5 block text-[12px] font-semibold text-[#5B6B82]">BASE HOURLY RATE (FCFA)</span>
              <MoneyInput value={baseRate} onValue={(v) => setBaseRate(Number(v))} className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] py-3 px-3 text-sm outline-none focus:border-[#047857]" />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <DiscountField label="2h discount" value={disc2} onChange={setDisc2} />
              <DiscountField label="4h discount" value={disc4} onChange={setDisc4} />
              <DiscountField label="8h (½ day)" value={disc8} onChange={setDisc8} />
            </div>
          </div>
          <div className="mt-5 rounded-xl bg-[#F8FAFC] p-4">
            <p className="mb-2 text-[12px] font-semibold text-[#5B6B82]">PREVIEW</p>
            {[1, 2, 4, 8].map((h) => {
              const disc = h >= 8 ? disc8 : h >= 4 ? disc4 : h >= 2 ? disc2 : 0;
              const total = Math.round(baseRate * h * (1 - disc / 100));
              return (
                <div key={h} className="flex items-center justify-between py-1.5 text-xs">
                  <span className="text-[#5B6B82]">{h}h booking{h >= 8 ? ' (½ day)' : ''}</span>
                  <span className="font-semibold">{formatXaf(total)}{disc > 0 && <span className="ml-1.5 rounded bg-[#FACC15]/30 px-1.5 py-0.5 text-[11px] text-[#854D0E]">-{disc}%</span>}</span>
                </div>
              );
            })}
          </div>
          <button onClick={save} disabled={busy} className="mt-5 w-full rounded-xl bg-[#0F172A] py-3.5 text-sm font-semibold text-white hover:bg-[#1E293B] disabled:opacity-60">{busy ? 'Saving...' : 'Save rates'}</button>
          {msg && <p className={`mt-3 flex items-center gap-2 text-sm font-semibold ${msg.includes('Could') ? 'text-red-600' : 'text-[#047857]'}`}>{msg.includes('Could') ? <AlertCircle size={16} /> : <CheckCircle2 size={16} />}{msg}</p>}
        </Card>
      </div>
    </>
  );
}

function DiscountField({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  return (
    <div>
      <span className="mb-1.5 block text-[12px] font-semibold text-[#5B6B82]">{label.toUpperCase()} (%)</span>
      <input type="number" min={0} max={50} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] py-3 px-3 text-sm outline-none focus:border-[#047857]" />
    </div>
  );
}

export function DriverExtensions() {
  const { profile } = useAuth();
  const [extensions, setExtensions] = useState<HourlyExtension[]>([]);
  const [rides, setRides] = useState<Record<string, RideRequest>>({});
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [hourly, setHourly] = useState(0);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!profile) return;
    supabase.from('driver_hourly_rates').select('base_hourly_rate').eq('driver_id', profile.id).maybeSingle()
      .then(({ data }) => setHourly(Number((data as { base_hourly_rate?: number } | null)?.base_hourly_rate ?? 0)));
  }, [profile]);

  const load = () => {
    if (!profile) return;
    supabase.from('hourly_booking_extensions').select('*').eq('driver_id', profile.id).order('created_at', { ascending: false }).then(({ data }) => {
      const list = (data as HourlyExtension[]) ?? [];
      setExtensions(list);
      if (list.length > 0) {
        supabase.from('ride_requests').select('*').in('id', list.map((item) => item.ride_id)).then(({ data: rideData }) => {
          const map: Record<string, RideRequest> = {};
          for (const ride of (rideData as RideRequest[]) ?? []) map[ride.id] = ride;
          setRides(map);
          setLoading(false);
        });
      } else {
        setLoading(false);
      }
    });
  };

  useEffect(() => {
    load();
    if (!profile) return;
    const channel = supabase.channel(`driver-extensions-${profile.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'hourly_booking_extensions', filter: `driver_id=eq.${profile.id}` }, () => load())
      .subscribe();
    return () => { supabase.removeChannel(channel); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile]);

  const respond = async (extension: HourlyExtension, accept: boolean) => {
    setBusyId(extension.id);
    setError('');
    const { error: e } = await supabase.rpc('answer_extension', { p_id: extension.id, p_accept: accept });
    if (e) setError(plainError(e.message));
    setBusyId(null);
    load();
  };

  const pending = extensions.filter((e) => e.status === 'pending');
  const acceptedHours = extensions.filter((e) => e.status === 'accepted').reduce((n, e) => n + e.requested_hours, 0);

  return (
    <>
      <PageHeader title="Extension requests" subtitle="Passengers on hourly bookings can ask for more time. You decide." />
      <div className="mb-5 grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-4">
        <Card className="p-5"><p className="text-xs text-[#5B6B82]">Waiting for you</p><p className="mt-1 font-display text-3xl font-bold">{pending.length}</p><p className="text-[12px] text-[#5B6B82]">Answer quickly: the passenger is waiting</p></Card>
        <Card className="p-5"><p className="text-xs text-[#5B6B82]">Extra hours accepted</p><p className="mt-1 font-display text-3xl font-bold">{acceptedHours} h</p><p className="text-[12px] text-[#5B6B82]">{hourly ? `≈ ${formatXaf(acceptedHours * hourly)} at your hourly rate` : 'Set your hourly rate to see the value'}</p></Card>
        <Card className="col-span-2 p-5 sm:col-span-1"><p className="text-xs font-semibold text-[#0F172A]">Before you accept</p><ul className="mt-1.5 space-y-1 text-[12px] text-[#5B6B82]"><li>• Bookings are capped at 12 hours a day.</li><li>• Extra time is paid at the booking's hourly rate.</li><li>• Decline if you are tired or have another trip.</li></ul></Card>
      </div>
      {error && <p role="alert" className="mb-3 rounded-xl bg-[#FEF2F2] px-4 py-3 text-sm font-semibold text-[#B91C1C]">{error}</p>}
      <Card>
        {loading ? <Spinner /> : extensions.length === 0 ? (
          <EmptyState icon={<Clock size={24} />} title="No extension requests" subtitle="Customers can request extra hours from the active ride screen." />
        ) : (
          <div className="divide-y divide-[#F1EEE5]">
            {extensions.map((ext) => {
              const ride = rides[ext.ride_id];
              return (
                <div key={ext.id} className="px-5 py-4 sm:px-6">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#FFFBEB] text-[#B45309]"><Clock size={18} /></div>
                      <div>
                        <p className="text-sm font-semibold">+{ext.requested_hours} h{ride ? ` · ${(ride.approved_hours ?? 1)} h booked → ${Math.min(12, (ride.approved_hours ?? 1) + ext.requested_hours)} h` : ''}</p>
                        <p className="mt-0.5 text-[12px] text-[#5B6B82]">{ride ? <>{ride.pickup.split(',')[0]} · <span>{ride.payment_method}</span></> : 'Hourly booking'} · {formatRelative(ext.created_at)}{hourly ? ` · ≈ ${formatXaf(ext.requested_hours * hourly)}` : ''}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {ext.status === 'pending' ? (
                        <>
                          <button onClick={() => respond(ext, true)} disabled={busyId === ext.id} className="rounded-lg bg-[#047857] px-3 py-2 text-xs font-semibold text-white hover:bg-[#065F46] disabled:opacity-60"><CheckCircle2 size={14} className="mr-1 inline" /> Accept</button>
                          <button onClick={() => respond(ext, false)} disabled={busyId === ext.id} className="rounded-lg border border-[#E2E8F0] px-3 py-2 text-xs font-semibold text-[#B45309] hover:bg-[#FFFBEB] disabled:opacity-60"><X size={14} className="mr-1 inline" /> Decline</button>
                        </>
                      ) : (
                        <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${ext.status === 'accepted' ? 'bg-[#D1FAE5] text-[#065F46]' : 'bg-[#FFFBEB] text-[#B45309]'}`}>{ext.status}</span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </>
  );
}

export function DriverTripHistory({ onNavigate }: { onNavigate?: (view: string) => void }) {
  const { profile } = useAuth();
  const [trips, setTrips] = useState<RideRequest[]>([]);
  const [earn, setEarn] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | 'completed' | 'cancelled'>('all');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<RideRequest | null>(null);

  useEffect(() => {
    if (!profile) return;
    (async () => {
      const [{ data }, { data: e }] = await Promise.all([
        supabase.from('ride_requests').select('*').eq('driver_id', profile.id).order('created_at', { ascending: false }).limit(500),
        supabase.from('driver_earnings').select('ride_id, amount').eq('driver_id', profile.id).limit(1000),
      ]);
      setTrips((data as RideRequest[]) ?? []);
      setEarn(Object.fromEntries(((e ?? []) as { ride_id: string | null; amount: number }[]).filter((x) => x.ride_id).map((x) => [x.ride_id!, x.amount])));
      setLoading(false);
    })();
  }, [profile]);

  if (loading) return <Spinner />;
  const monthAgo = Date.now() - 30 * 86400_000;
  const last30 = trips.filter((t) => new Date(t.created_at).getTime() > monthAgo);
  const done30 = last30.filter((t) => t.status === 'completed');
  const cancelled30 = last30.filter((t) => t.status === 'cancelled').length;
  const earned30 = done30.reduce((s, t) => s + (earn[t.id] ?? 0), 0);
  const kmOf = (t: RideRequest) => (t.pickup_lat != null && t.pickup_lng != null && t.destination_lat != null && t.destination_lng != null ? haversineKm({ lat: t.pickup_lat, lng: t.pickup_lng }, { lat: t.destination_lat, lng: t.destination_lng }) * 1.35 : 0);
  const km30 = done30.reduce((s, t) => s + kmOf(t), 0);
  const q = query.trim().toLowerCase();
  const shown = trips.filter((t) => (filter === 'all' || t.status === filter) && (!q || `${t.pickup} ${t.destination}`.toLowerCase().includes(q)));
  const byMonth = shown.reduce<Record<string, RideRequest[]>>((acc, t) => { const k = new Date(t.created_at).toLocaleDateString([], { month: 'long', year: 'numeric' }); (acc[k] ||= []).push(t); return acc; }, {});

  return (
    <>
      <PageHeader title="Trip history" subtitle="Every trip you drove. Tap one for the journey, how the fare was calculated, and its receipt."
        action={onNavigate ? <button onClick={() => onNavigate('dfinances')} className="flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-[#0F172A] ring-1 ring-[#E2E8F0] hover:bg-[#F8FAFC]"><Receipt size={15} /> Finances & tax</button> : undefined} />
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Trips, 30 days" tone="emerald" icon={<Navigation size={17} />} value={done30.length} sub={`${trips.filter((t) => t.status === 'completed').length} completed in total`} />
        <StatCard label="Earned, 30 days" tone="sky" icon={<TrendingUp size={17} />} value={formatXaf(earned30)} sub={done30.length ? `${formatXaf(Math.round(earned30 / done30.length))} per trip` : 'after commission'} />
        <StatCard label="Distance, 30 days" tone="violet" icon={<Route size={17} />} value={`${Math.round(km30)} km`} sub="estimated road distance" />
        <StatCard label="Cancelled, 30 days" tone={cancelled30 > 3 ? 'rose' : 'amber'} icon={<XCircle size={17} />} value={cancelled30} sub={last30.length ? `${Math.round((cancelled30 / last30.length) * 100)}% of your trips` : 'none'} />
      </div>
      <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex rounded-xl border border-[#E2E8F0] bg-white p-1">{([['all', 'All'], ['completed', 'Completed'], ['cancelled', 'Cancelled']] as const).map(([k, l]) => <button key={k} onClick={() => setFilter(k)} className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${filter === k ? 'bg-[#0F172A] text-white' : 'text-[#475569]'}`}>{l}</button>)}</div>
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search a place…" className="rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-sm outline-none focus:border-[#047857] sm:w-64" />
      </div>
      {shown.length === 0 ? (
        <Card><EmptyState icon={<Navigation size={24} />} title="No trips here" subtitle="Your trips will appear here once you start driving." /></Card>
      ) : (
        <div className="space-y-4">
          {Object.entries(byMonth).map(([month, list]) => (
            <Card key={month} className="overflow-hidden">
              <div className="flex items-center justify-between border-b border-[#F1EEE5] bg-[#F8FAFC] px-5 py-2.5 text-xs"><span className="font-semibold text-[#334155]">{month}</span><span className="text-[#5B6B82]">{list.filter((t) => t.status === 'completed').length} completed · <span className="font-semibold text-[#047857]">{formatXaf(list.reduce((s, t) => s + (earn[t.id] ?? 0), 0))}</span></span></div>
              <div className="divide-y divide-[#F1EEE5]">
                {list.map((trip) => {
                  const st = tripStatus(trip.status);
                  return (
                    <button key={trip.id} onClick={() => setOpen(trip)} className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left transition hover:bg-[#F8FAFC]">
                      <div className="flex min-w-0 items-center gap-3">
                        <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${trip.vehicle_type === 'Moto' ? 'bg-[#FFFBEB] text-[#B45309]' : 'bg-[#ECFDF5] text-[#047857]'}`}>{trip.vehicle_type === 'Moto' ? <Bike size={18} /> : <CarFront size={18} />}</div>
                        <div className="min-w-0">
                          <RouteLine pickup={trip.pickup} destination={trip.destination} />
                          <p className="mt-0.5 text-[12px] text-[#5B6B82]">{new Date(trip.created_at).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}, {new Date(trip.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · {rideTypeLabel(trip.vehicle_type, trip.service_type)} · {trip.payment_method}</p>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <div className="text-right">
                          <p className="text-sm font-semibold">{trip.status === 'completed' && earn[trip.id] != null ? `+${formatXaf(earn[trip.id])}` : formatXaf(trip.fare)}</p>
                          <span className={`mt-0.5 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${st.cls}`}>{st.label}</span>
                        </div>
                        <ChevronRight size={15} className="text-[#CBD5E1]" />
                      </div>
                    </button>
                  );
                })}
              </div>
            </Card>
          ))}
        </div>
      )}
      <TripDetail ride={open} mode="driver" onClose={() => setOpen(null)} onReport={onNavigate ? () => { setOpen(null); onNavigate('complaints'); } : undefined} />
    </>
  );
}

// Passenger feedback, made useful: distribution, trend, recurring themes and
// what to work on. Passengers are shown by first name only.
const THEMES: { key: string; label: string; good: boolean; words: RegExp }[] = [
  { key: 'punctual', label: 'On time', good: true, words: /ponctuel|punctual|on time|à l'heure|rapide/i },
  { key: 'clean', label: 'Clean car', good: true, words: /propre|clean|neat/i },
  { key: 'polite', label: 'Polite', good: true, words: /poli|courtois|polite|friendly|gentil|sympa|respect/i },
  { key: 'safe', label: 'Safe driving', good: true, words: /prudent|safe|careful|sécur/i },
  { key: 'late', label: 'Late', good: false, words: /retard|late|attendu|waited/i },
  { key: 'speed', label: 'Too fast', good: false, words: /trop vite|too fast|speed|dangereu|reckless/i },
  { key: 'dirty', label: 'Dirty car', good: false, words: /sale|dirty|odeur|smell/i },
  { key: 'rude', label: 'Rude', good: false, words: /impoli|rude|agressi|insult/i },
  { key: 'route', label: 'Route / detour', good: false, words: /détour|detour|wrong way|route/i },
];
const THEME_TIPS: Record<string, string> = {
  late: 'Accept only trips you can reach quickly, and message the passenger if traffic delays you.',
  speed: 'Keep to speed limits, especially on moto: passengers rate calm driving highly.',
  dirty: 'A quick clean and air between trips makes a visible difference to ratings.',
  rude: 'Greet passengers by name and confirm the destination: small courtesies lift ratings.',
  route: 'Follow the suggested route, or explain before taking another one.',
};

export function DriverRatings() {
  const { profile } = useAuth();
  const [reviews, setReviews] = useState<{ id: string; rating: number; score: number | null; comment: string | null; reviewer_name: string | null; created_at: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [reviewFilter, setReviewFilter] = useState<'all' | 'top' | 'low' | 'comments'>('all');

  useEffect(() => {
    if (!profile) return;
    supabase.from('ride_reviews').select('id, rating, score, comment, reviewer_name, created_at').eq('driver_id', profile.id).order('created_at', { ascending: false }).limit(200).then(({ data }) => {
      setReviews((data as typeof reviews) ?? []);
      setLoading(false);
    });
  }, [profile]);

  if (loading) return <Spinner />;
  const avg = (list: typeof reviews) => (list.length ? list.reduce((s, r) => s + Number(r.score ?? r.rating), 0) / list.length : null);
  const all = avg(reviews.slice(0, 50));
  const monthAgo = Date.now() - 30 * 86400_000;
  const recent = avg(reviews.filter((r) => new Date(r.created_at).getTime() > monthAgo));
  const before = avg(reviews.filter((r) => new Date(r.created_at).getTime() <= monthAgo).slice(0, 50));
  const dist = [5, 4, 3, 2, 1].map((n) => ({ n, count: reviews.filter((r) => r.rating === n).length }));
  const maxCount = Math.max(1, ...dist.map((d) => d.count));
  const themes = THEMES.map((t) => ({ ...t, count: reviews.filter((r) => r.comment && t.words.test(r.comment)).length })).filter((t) => t.count > 0).sort((a, b) => b.count - a.count);
  const tips = themes.filter((t) => !t.good).map((t) => THEME_TIPS[t.key]).filter(Boolean);
  const firstName = (n: string | null) => (!n || n.includes('@') ? 'Passenger' : n.split(' ')[0]);
  const weekStart = (d: Date) => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
  const weeks = new Map<number, number[]>();
  const cutoff = weekStart(new Date(Date.now() - 11 * 7 * 86400_000)).getTime();
  for (const r of reviews) { const w = weekStart(new Date(r.created_at)).getTime(); if (w >= cutoff) weeks.set(w, [...(weeks.get(w) ?? []), r.rating]); }
  const weekly = [...weeks.entries()].sort((a, b) => a[0] - b[0]).map(([w, list]) => ({
    label: new Date(w).toLocaleDateString([], { day: 'numeric', month: 'short' }), hint: `Week of ${new Date(w).toLocaleDateString([], { day: 'numeric', month: 'long' })} · ${list.length} review${list.length === 1 ? '' : 's'}`,
    value: Math.round((list.reduce((s, x) => s + x, 0) / list.length) * 100) / 100,
  }));
  const listed = reviews.filter((r) => reviewFilter === 'all' || (reviewFilter === 'top' ? r.rating === 5 : reviewFilter === 'low' ? r.rating <= 3 : Boolean(r.comment)));

  return (
    <>
      <PageHeader title="Ratings & reviews" subtitle="What passengers say, what they like, and what to work on." />
      <Card className="mb-4 p-4 sm:p-5">
        <div className="flex items-baseline justify-between gap-3"><p className="text-[13px] font-semibold text-[#0F172A]">Point by point</p><p className="text-xs text-[#5B6B82]">Average of the last 50 reviews</p></div>
        {Object.keys(profile?.rating_parts ?? {}).length > 0 ? <div className="mt-3"><RatingParts parts={profile?.rating_parts} /></div> : <p className="mt-1.5 text-xs text-[#5B6B82]">Shown from your third review: on time, welcome, safe driving, clean vehicle. Their average is the rating passengers see.</p>}
      </Card>
      <div className="mb-4 grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        <StatCard small label="Your rating" tone="amber" icon={<Star size={17} />} value={all ? all.toFixed(1) : '—'} progress={all ? (all / 5) * 100 : 0} sub="last 50 reviews" />
        <StatCard small label="Last 30 days" tone={recent && before && recent < before ? 'rose' : 'emerald'} icon={<TrendingUp size={17} />} value={recent ? recent.toFixed(1) : '—'}
          trend={recent && before ? { value: Math.abs(recent - before).toFixed(1), up: recent >= before } : undefined} sub={recent && before ? 'vs before' : 'Not enough history yet'} />
        <StatCard small label="5-star share" tone="violet" icon={<Sparkles size={17} />} value={`${reviews.length ? Math.round((dist[0].count / reviews.length) * 100) : 0}%`} progress={reviews.length ? (dist[0].count / reviews.length) * 100 : 0} sub={`${reviews.length} review${reviews.length === 1 ? '' : 's'} in total`} />
        <StatCard small label="Trips rated" tone="sky" icon={<Navigation size={17} />} value={`${reviews.length && profile?.total_trips ? Math.min(100, Math.round((reviews.length / profile.total_trips) * 100)) : 0}%`} sub={`of ${profile?.total_trips ?? 0} completed trips`} />
      </div>
      <Card className="mb-6 p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div><p className="text-[13px] font-semibold">Average rating per week</p><p className="text-[12px] text-[#5B6B82]">Last 12 weeks · weeks without reviews are left out</p></div>
          {weekly.length > 1 && <p className={`text-xs font-semibold ${weekly[weekly.length - 1].value >= weekly[0].value ? 'text-[#047857]' : 'text-[#B91C1C]'}`}>{weekly[weekly.length - 1].value >= weekly[0].value ? 'Improving' : 'Slipping'} since {weekly[0].label}</p>}
        </div>
        {weekly.length < 2 ? <p className="mt-3 text-xs text-[#5B6B82]">The trend appears after reviews in at least two different weeks.</p> : (
          <div className="mt-3"><LineChart data={weekly} label="Average rating per week" format={(v) => v.toFixed(1)} height={140} /></div>
        )}
      </Card>
      <div className="mb-6 grid gap-5 lg:grid-cols-2">
        <Card className="p-5">
          <p className="text-[13px] font-semibold">Stars</p>
          <div className="mt-3 space-y-2">
            {dist.map((d) => (
              <div key={d.n} className="flex items-center gap-3 text-xs"><span className="w-6 font-semibold">{d.n}★</span><div className="h-2 flex-1 overflow-hidden rounded-full bg-[#F1F5F9]"><div className={`h-full rounded-full ${d.n >= 4 ? 'bg-[#10B981]' : d.n === 3 ? 'bg-[#F59E0B]' : 'bg-[#EF4444]'}`} style={{ width: `${(d.count / maxCount) * 100}%` }} /></div><span className="w-6 text-right text-[#5B6B82]">{d.count}</span></div>
            ))}
          </div>
        </Card>
        <Card className="p-5">
          <p className="text-[13px] font-semibold">What passengers mention</p>
          {themes.length === 0 ? <p className="mt-2 text-xs text-[#5B6B82]">Themes appear once passengers leave comments.</p> : (
            <div className="mt-3 flex flex-wrap gap-2">{themes.map((t) => <span key={t.key} className={`rounded-full px-3 py-1 text-xs font-semibold ${t.good ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#FEF2F2] text-[#B91C1C]'}`}>{t.label} · {t.count}</span>)}</div>
          )}
          {tips.length > 0 && <ul className="mt-4 space-y-1.5 text-xs text-[#475569]">{tips.map((t) => <li key={t} className="flex items-start gap-2"><CheckCircle2 size={13} className="mt-0.5 shrink-0 text-[#047857]" />{t}</li>)}</ul>}
          <p className="mt-4 text-[12px] text-[#5B6B82]">A rating you think breaks the rules can be reported from Complaints (category Rating).</p>
        </Card>
      </div>
      <Card>
        <SectionHeader title="Passenger reviews" subtitle="Most recent first" action={
          <div className="flex rounded-xl bg-[#F1F5F9] p-1 text-[12px] font-semibold">{([['all', 'All'], ['top', '5★'], ['low', '3★ or less'], ['comments', 'With comment']] as const).map(([k, l]) => <button key={k} onClick={() => setReviewFilter(k)} className={`rounded-lg px-2.5 py-1 ${reviewFilter === k ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#5B6B82]'}`}>{l}</button>)}</div>
        } />
        {reviews.length === 0 ? (
          <EmptyState icon={<Star size={24} />} title="No reviews yet" subtitle="Passenger reviews will appear here after completed trips." />
        ) : (
          <div className="divide-y divide-[#F1EEE5]">
            {listed.length === 0 && <p className="px-6 py-5 text-xs text-[#5B6B82]">No review matches this filter.</p>}
            {listed.slice(0, 40).map((r) => (
              <div key={r.id} className="px-5 py-4 sm:px-6">
                <div className="flex items-start justify-between">
                  <div><p className="text-[13px] font-semibold">{firstName(r.reviewer_name)}</p><p className="mt-0.5 text-[12px] text-[#5B6B82]">{formatRelative(r.created_at)}</p></div>
                  <div className="flex items-center gap-0.5">{Array.from({ length: 5 }, (_, i) => <Star key={i} size={14} className={i < r.rating ? 'text-[#F59E0B]' : 'text-[#E2E8F0]'} fill="currentColor" />)}</div>
                </div>
                {r.comment && <p className="mt-2 text-xs text-[#475569]">{r.comment}</p>}
              </div>
            ))}
          </div>
        )}
      </Card>
    </>
  );
}

export function DriverNavigation({ onNavigate }: { onNavigate?: (view: string) => void }) {
  const { profile } = useAuth();
  const [activeRide, setActiveRide] = useState<RideRequest | null>(null);
  const [loading, setLoading] = useState(true);
  const [pin, setPin] = useState('');
  const [pinMsg, setPinMsg] = useState<{ tone: 'error' | 'ok'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [showFlight, setShowFlight] = useState(false);
  const [testDrive, setTestDrive] = useState(true);
  const simulated = useTestDrive(profile?.id, activeRide, testDrive && Boolean(activeRide));
  const parcel = useParcel(activeRide?.id, activeRide?.service_type === 'delivery', activeRide?.status);
  const later = activeRide?.status === 'accepted' && isAhead(activeRide.scheduled_time);
  const planned = usePlannedTrips(profile?.id);
  const booked = planned.list.filter((x) => x.mine && x.id !== activeRide?.id);
  const mine = useAssignedDriver(activeRide?.id, Boolean(activeRide) && !later);
  const here: MapVehicle | null = simulated ? { ...simulated, kind: /moto/i.test(profile?.vehicle_type ?? '') ? 'moto' : 'car', assigned: true } : mine;
  const street = useTripRoad(activeRide?.id, later ? undefined : activeRide?.status, here);
  const legNow = activeRide?.status === 'in_progress' ? 'trip' : activeRide?.status === 'accepted' && !later ? 'approach' : null;
  const fromAt = activeRide?.pickup_lat != null && activeRide.pickup_lng != null ? { lat: activeRide.pickup_lat, lng: activeRide.pickup_lng } : null;
  const toAt = activeRide?.destination_lat != null && activeRide.destination_lng != null ? { lat: activeRide.destination_lat, lng: activeRide.destination_lng } : null;
  const leg = useLegProgress(activeRide?.id, legNow, here, street, fromAt, legNow === 'trip' ? toAt : fromAt);
  const leftText = leg && leg.at < 1 ? `${Math.max(1, Math.round(leg.leftKm / 0.33))} min · ${leg.leftKm < 1 ? `${Math.max(10, Math.round(leg.leftKm * 100) * 10)} m` : `${leg.leftKm.toFixed(1)} km`}` : null;

  const [finished, setFinished] = useState<RideRequest | null>(null);
  const [cashBusy, setCashBusy] = useState(false);
  const passenger = useTripPassenger(activeRide?.id);
  const [telling, setTelling] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [askFee, setAskFee] = useState<{ reason: string; call: CancelCall } | null>(null);
  const lastRideId = useRef<string | null>(null);
  // Shared taxi: the stop being served; the first of the list unless another was tapped.
  const [stop, setStop] = useState<string | null>(() => { try { const v = sessionStorage.getItem('mbx:stop'); sessionStorage.removeItem('mbx:stop'); return v; } catch { return null; } });
  const shared = useSharedRun(/car/i.test(profile?.vehicle_type ?? ''));
  const firstStop = shared.run?.stops[0]?.id ?? null;

  const load = useCallback(() => {
    if (!profile) return;
    supabase.from('ride_requests').select('*').eq('driver_id', profile.id).in('status', ['accepted', 'arrived', 'in_progress']).order('created_at', { ascending: false }).limit(20).then(async ({ data }) => {
      // The trip under way first, then the soonest one (some are booked for later).
      const rank = (r: RideRequest) => (r.status === 'in_progress' ? 0 : r.status === 'arrived' ? 1 : new Date(r.scheduled_time ?? r.created_at).getTime());
      const mine = ((data as RideRequest[]) ?? []).sort((x, y) => rank(x) - rank(y));
      // A trip booked for later opens only when it is chosen.
      const ride = mine.find((x) => x.id === stop) ?? mine.find((x) => x.id === firstStop) ?? mine.find((x) => !(x.status === 'accepted' && isAhead(x.scheduled_time, 90))) ?? null;
      // The trip just ended (by you, or automatically at the drop-off): show the summary.
      if (!ride && lastRideId.current) {
        const { data: ended } = await supabase.from('ride_requests').select('*').eq('id', lastRideId.current).maybeSingle();
        if (ended && (ended as RideRequest).status === 'completed') setFinished(ended as RideRequest);
      }
      if (ride) setFinished(null);
      lastRideId.current = ride?.id ?? null;
      setActiveRide(ride);
      setLoading(false);
    });
  }, [profile, stop, firstStop]);

  // Live: arrival and completion can happen automatically from your position.
  useEffect(() => {
    if (!profile) return;
    load();
    const channel = supabase.channel(`driver-trip-${profile.id}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'ride_requests', filter: `driver_id=eq.${profile.id}` }, () => load())
      .subscribe();
    const poll = window.setInterval(load, 5000);
    return () => { supabase.removeChannel(channel); window.clearInterval(poll); };
  }, [profile, load]);

  // Keep the summary's payment status fresh (the passenger may pay by mobile money).
  const finishedId = finished?.id;
  useEffect(() => {
    if (!finishedId || finished?.payment_status === 'paid') return;
    const t = window.setInterval(() => {
      supabase.from('ride_requests').select('*').eq('id', finishedId).maybeSingle().then(({ data }) => { if (data) setFinished(data as RideRequest); });
    }, 5000);
    return () => window.clearInterval(t);
  }, [finishedId, finished?.payment_status]);

  // Airport trip with a flight number: show the flight briefing once per ride.
  const flightRideId = activeRide?.flight_number ? activeRide.id : null;
  useEffect(() => {
    if (!flightRideId) return;
    const key = `mboa.flightSeen.${flightRideId}`;
    try { if (sessionStorage.getItem(key)) return; sessionStorage.setItem(key, '1'); } catch { /* storage unavailable */ }
    setShowFlight(true);
  }, [flightRideId]);

  if (loading) return <Spinner />;

  const started = activeRide?.status === 'in_progress';
  const pickupPoint = activeRide?.pickup_lat != null && activeRide?.pickup_lng != null ? { lat: activeRide.pickup_lat, lng: activeRide.pickup_lng } : null;
  const destPoint = activeRide?.destination_lat != null && activeRide?.destination_lng != null ? { lat: activeRide.destination_lat, lng: activeRide.destination_lng } : null;
  const target = started ? destPoint : pickupPoint;
  const mapsUrl = activeRide
    ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(target ? `${target.lat},${target.lng}` : (started ? activeRide.destination : activeRide.pickup))}`
    : '#';

  const startTrip = async () => {
    if (!activeRide || pin.length !== 4) return;
    setBusy(true);
    setPinMsg(null);
    const { data, error } = await supabase.rpc('start_trip_with_pin', { p_ride: activeRide.id, p_pin: pin });
    setBusy(false);
    const r = data as { ok: boolean; reason?: string; remaining?: number; retry_in_s?: number; message?: string } | null;
    if (error || !r) { setPinMsg({ tone: 'error', text: 'Could not check the PIN. Try again.' }); return; }
    if (r.ok) { setPin(''); setPinMsg({ tone: 'ok', text: 'PIN correct. Trip started.' }); setStop(null); void shared.load(); load(); return; }
    setPin('');
    if (r.reason === 'WRONG_PIN') setPinMsg({ tone: 'error', text: `Wrong PIN. ${r.remaining} ${r.remaining === 1 ? 'try' : 'tries'} left. Check you have the right passenger.` });
    else if (r.reason === 'LOCKED') setPinMsg({ tone: 'error', text: `Too many wrong PINs. Try again in ${Math.ceil((r.retry_in_s ?? 120) / 60)} min, after checking with the passenger.` });
    else setPinMsg({ tone: 'error', text: r.message ?? 'Ask the passenger for the PIN shown in their app.' });
  };

  const completeTrip = async () => {
    if (!profile || !activeRide) return;
    // No network (power cut, dead zone): record the end of the trip with the real
    // time; it is sent when the network returns. Collect cash as usual.
    const offlineEnd = () => {
      queueAction(profile.id, 'complete_trip_offline', { p_ride: activeRide.id, p_at: new Date().toISOString() }, `Trip to ${activeRide.destination.split(',')[0]}`);
      lastRideId.current = null;
      setFinished({ ...activeRide, status: 'completed', completed_at: new Date().toISOString() } as RideRequest);
      setActiveRide(null);
    };
    if (!navigator.onLine) { offlineEnd(); return; }
    const { data: done, error: doneErr } = await supabase.from('ride_requests').update({ status: 'completed' })
      .eq('id', activeRide.id).eq('driver_id', profile.id).select('*').maybeSingle();
    if (doneErr && isNetworkError(doneErr)) { offlineEnd(); return; }
    // The database records the driver's earning (net of commission).
    if (!done) { setPinMsg({ tone: 'error', text: 'This trip could not be completed. Please try again.' }); return; }
    lastRideId.current = null;
    void shared.load();
    if (activeRide.service_type === 'coride' && (shared.run?.stops ?? []).some((x) => x.id !== activeRide.id)) { setStop(null); load(); return; }
    setFinished(done as RideRequest);
    setActiveRide(null);
  };

  const imHere = async () => {
    if (!activeRide) return;
    setPinMsg(null); setTelling(true);
    const { error } = await supabase.rpc('driver_arrived', { p_ride: activeRide.id });
    setTelling(false);
    if (error) {
      setPinMsg({ tone: 'error', text: /^TOO_(FAR|EARLY)/.test(error.message) ? error.message.replace(/^TOO_(FAR|EARLY): ?/, '') : 'Could not tell the passenger. Try again.' });
      return;
    }
    load();
  };

  const giveBack = async (reason: string, agreed = false) => {
    if (!activeRide) return;
    setBusy(true); setPinMsg(null);
    if (!agreed) {
      const call = await cancelCall(activeRide.id, reason);
      if (call && mustAsk(call)) { setAskFee({ reason, call }); setBusy(false); return; }
    }
    setAskFee(null);
    try { await job('release_ride', { p_ride: activeRide.id, p_reason: reason }); lastRideId.current = null; setLeaving(false); load(); }
    catch (e) { setPinMsg({ tone: 'error', text: e instanceof Error ? e.message : String(e) }); }
    finally { setBusy(false); }
  };
  const noShow = async () => {
    if (!activeRide) return;
    setBusy(true); setPinMsg(null);
    try { await job('passenger_no_show', { p_ride: activeRide.id }); lastRideId.current = null; load(); }
    catch (e) { setPinMsg({ tone: 'error', text: e instanceof Error ? e.message : String(e) }); }
    finally { setBusy(false); }
  };

  const confirmCash = async () => {
    if (!finished) return;
    setCashBusy(true);
    const { error } = await supabase.rpc('confirm_cash_payment', { p_ride: finished.id });
    setCashBusy(false);
    if (!error) setFinished({ ...finished, payment_status: 'paid' });
  };

  // Mobile money did not go through and the passenger gave cash.
  const cashInstead = async () => {
    if (!finished || !window.confirm(`Did you receive ${formatXaf(finished.fare)} in cash?`)) return;
    setCashBusy(true);
    const { error } = await supabase.rpc('take_cash_instead', { p_ride: finished.id });
    setCashBusy(false);
    if (error) { window.alert(plainError(error.message)); return; }
    setFinished({ ...finished, payment_method: 'Cash', payment_status: 'paid' });
  };

  const arrived = activeRide?.status === 'arrived';
  const finishedCash = /cash/i.test(finished?.payment_method ?? '');

  return (
    <>
      {(activeRide || finished) && <PageHeader title="Current trip" subtitle={started ? 'Drive your passenger to the drop-off.' : 'Go to the pickup, check the passenger, then start with their PIN.'} />}
      {shared.run && (activeRide?.service_type === 'coride' || (!activeRide && (shared.run.running || shared.run.collect.length > 0))) && <div className="mx-auto max-w-lg"><SharedRunCard run={shared.run} reload={shared.load} chosen={activeRide?.id} onStop={(id) => { setPin(''); setPinMsg(null); setStop(id); }} /></div>}
      {!activeRide && finished ? (
        <div className="mx-auto max-w-lg">
          <Card className="overflow-hidden">
            <div className="bg-gradient-to-br from-[#065F46] to-[#053B2E] p-6 text-white">
              <CheckCircle2 size={28} className="text-[#FACC15]" />
              <h2 className="mt-2 font-display text-2xl font-semibold">Trip completed</h2>
              <p className="mt-0.5 text-sm text-[#D1FAE5]">{finished.completed_by === 'auto' ? 'Completed automatically at the drop-off' : 'Completed by you'} · {finished.destination.split(',')[0]}</p>
            </div>
            <div className="space-y-4 p-6">
              <RouteStops pickup={finished.pickup} destination={finished.destination} live={{ at: 1, done: true }} />
              <div className="flex items-center justify-between text-sm"><span className="text-[#5B6B82]">Fare</span><span className="font-display text-xl font-bold">{formatXaf(tripValue(finished))}</span></div>
              {(finished.promo_amount ?? 0) > 0 && <p className="text-xs text-[#5B6B82]">{`The passenger pays ${formatXaf(finished.fare)}. MboaExpress adds ${formatXaf(finished.promo_amount ?? 0)} to your wallet.`}</p>}
              {finished.payment_status === 'paid' ? (
                <p className="flex items-center gap-2 rounded-xl bg-[#F0FDF4] p-3 text-sm font-semibold text-[#065F46] ring-1 ring-[#BBF7D0]"><CheckCircle2 size={18} /> {finishedCash ? 'Paid in cash. Your earning is recorded.' : `Paid with ${finished.payment_method}. Your earning is recorded.`}</p>
              ) : finishedCash ? (
                <div className="rounded-xl bg-[#FFFBEB] p-4 ring-1 ring-[#FDE68A]">
                  <p className="text-sm font-semibold text-[#0F172A]">{`Collect ${formatXaf(finished.fare)} in cash from the passenger.`}</p>
                  <button onClick={confirmCash} disabled={cashBusy} className="mt-3 w-full rounded-xl bg-[#0F172A] py-3 text-sm font-semibold text-white disabled:opacity-60">{cashBusy ? 'Saving…' : 'Cash received'}</button>
                </div>
              ) : (
                <div className="rounded-xl bg-[#F8FAFC] p-4">
                  <p className="text-sm text-[#475569]">{`Waiting for the passenger's ${finished.payment_method} payment. This updates by itself.`}</p>
                  <button onClick={cashInstead} disabled={cashBusy} className="mt-3 min-h-[44px] w-full rounded-xl border border-[#CBD5E1] bg-white px-3 text-sm font-semibold text-[#0F172A] disabled:opacity-60">They paid me in cash instead</button>
                </div>
              )}
              <AfterTrip key={finished.id} rideId={finished.id} cash={finishedCash} />
              <button onClick={() => setFinished(null)} className="w-full rounded-xl border border-[#E2E8F0] py-3 text-sm font-semibold text-[#334155] hover:bg-[#F8FAFC]">Done</button>
            </div>
          </Card>
        </div>
      ) : !activeRide ? (
        <>{booked.length > 0 && <div className="mb-5"><PlannedTrips list={booked} onOpen={(id) => { setLoading(true); setStop(id); }} title="My booked trips" /></div>}<DriverIdle onNavigate={onNavigate} /></>
      ) : (
        <div className="mx-auto max-w-lg">
          <Card className="overflow-hidden">
            <div className="relative isolate h-[280px]">
              <LiveMap pickup={started && here ? null : pickupPoint} destination={!started && here ? null : destPoint} road={street} vehicles={here ? [here] : []} />
              {TEST_DRIVE_AVAILABLE && (
                <button onClick={() => setTestDrive((v) => !v)} className="absolute bottom-3 left-3 z-[500] rounded-full bg-[#0F172A]/90 px-3 py-1.5 text-[12px] font-semibold text-white shadow-card">
                  Test drive: {testDrive ? 'on' : 'off'}
                </button>
              )}
              <span className={`absolute left-3 top-3 z-[500] rounded-full px-3 py-1.5 text-[12px] font-semibold shadow-card ${started || arrived ? 'bg-[#047857] text-white' : 'bg-white text-[#0F172A]'}`}>
                {started ? 'Trip in progress' : arrived ? 'At the pickup · passenger notified' : later ? whenText(activeRide.scheduled_time!) : 'Heading to pickup'}
              </span>
            </div>
            <div className="p-5">
              {legNow === 'approach' && leg && <div className="mb-4"><LiveLine from="You" to="Pickup" live={{ at: leg.at, moving: true }} middle={leftText ?? undefined} /></div>}
              <RouteStops pickup={activeRide.pickup} destination={activeRide.destination} live={started ? { at: leg?.at ?? 0, moving: true, left: leftText ?? (leg ? 'You are at the destination' : null) } : null} />
              {passenger?.name && <p className="mt-3 text-sm font-semibold text-[#0F172A]">Passenger: {passenger.name}{passenger.rating != null ? ` · ${passenger.rating} ★` : ''}{passenger.for_someone && <span className="block text-xs font-normal text-[#5B6B82]">Booked by {passenger.booked_by}. Call button: {passenger.name}.</span>}</p>}
              <p className="mt-3 text-[12px] text-[#5B6B82]">{rideTypeLabel(activeRide.vehicle_type, activeRide.service_type)} · {activeRide.payment_method} · {formatXaf(activeRide.fare)}{activeRide.luggage_count ? ` · ${activeRide.luggage_count} bag${activeRide.luggage_count > 1 ? 's' : ''}` : ''}</p>
              {airportWay(activeRide) === 'in' && !started && passenger?.name && <NameBoard name={passenger.name.split(' ')[0]} flight={activeRide.flight_number} />}
              {activeRide.flight_number && (
                <button onClick={() => setShowFlight(true)} className="mt-3 flex w-full items-center justify-between rounded-xl bg-[#F1F5F9] px-3 py-2.5 text-left text-xs font-semibold text-[#0F172A] hover:bg-[#E2E8F0]">
                  <span>✈ Flight {activeRide.flight_number} · status and when to be there</span><span>Open</span>
                </button>
              )}
              <div className="mt-3 empty:hidden"><CareCard rideId={activeRide.id} status={activeRide.status} driver /></div>
              {parcel && <div className="mt-3"><ParcelCard rideId={activeRide.id} status={activeRide.status} /></div>}
              {activeRide.service_type === 'own_car' && !started && <OwnerCarCheck rideId={activeRide.id} status={activeRide.status} />}
              {activeRide.long_trip?.to_city && <div className="mt-3"><DropPlace rideId={activeRide.id} role="driver" trip={activeRide.long_trip} destination={activeRide.destination} onChanged={load} /></div>}
              {activeRide.long_trip && <div className="mt-3"><StayCard rideId={activeRide.id} role="driver" status={activeRide.status} onChanged={load} /></div>}
              {activeRide.deluxe_details && <div className="mt-3"><DeluxeDetails details={activeRide.deluxe_details} /></div>}
              {showFlight && activeRide.flight_number && <FlightPopup rideId={activeRide.id} flightNumber={activeRide.flight_number} onClose={() => setShowFlight(false)} />}
              <div className="mt-4">
                {(() => {
                  const st = activeRide.service_type ?? 'standard';
                  const vehicle: VehicleClass = st.startsWith('moto') || activeRide.vehicle_type === 'Moto' ? 'moto' : st.includes('shared') || st === 'coride' ? 'shared' : 'car';
                  if (!pickupPoint || !destPoint) return null;
                  const insights = buildJourneyInsights({ ...estimateTrip(pickupPoint, destPoint), vehicle });
                  return <JourneyInsightsPanel insights={insights} audience="driver" />;
                })()}
              </div>

              {later && <p className="mt-4 rounded-xl border border-[#E9DDB4] bg-[#FDFBF4] p-3.5 text-[13px] text-[#334155]">Booked for later. We remind you the day before, an hour before, and when it is time to set off from where you are.</p>}
              {!started && !arrived && !later && (
                <ActionButton look="line" onClick={() => void imHere()} phase={telling ? 'busy' : 'idle'} icon={<MapPin size={16} />} className="mt-5 w-full">I've arrived</ActionButton>
              )}
              {!started && !arrived && !later && <p className="mt-2 text-[12px] text-[#5B6B82]">This happens on its own when you reach the pickup. The PIN can only be entered once you have arrived.</p>}
              {arrived && (
                <p className="mt-5 rounded-xl bg-[#F0FDF4] px-3 py-2.5 text-xs font-semibold text-[#065F46] ring-1 ring-[#BBF7D0]">The passenger has been told you're here{activeRide.arrived_at ? ` (${new Date(activeRide.arrived_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})` : ''}. Check their name, then ask for the PIN.</p>
              )}
              {!started && arrived && (
                <div className="mt-4 rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                  <p className="text-sm font-semibold text-[#0F172A]">Start the trip</p>
                  <p className="mt-0.5 text-xs text-[#5B6B82]">The passenger has the 4-digit PIN in their app and by SMS. Ask them for it; never read it from their phone yourself.</p>
                  <div className="mt-3 flex gap-2">
                    <input
                      value={pin}
                      onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      onKeyDown={(e) => e.key === 'Enter' && startTrip()}
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      placeholder="• • • •"
                      aria-label="Passenger trip PIN"
                      className="w-full rounded-xl border border-[#E2E8F0] bg-white px-4 py-3 text-center font-display text-2xl font-bold tracking-[0.5em] outline-none focus:border-[#047857] focus:ring-4 focus:ring-[#047857]/10"
                    />
                    <ActionButton onClick={() => void startTrip()} disabled={pin.length !== 4} phase={busy ? 'busy' : 'idle'} className="shrink-0">Start</ActionButton>
                  </div>
                </div>
              )}
              {pinMsg && <p role="status" className={`mt-3 rounded-xl px-3 py-2 text-xs font-semibold ${pinMsg.tone === 'ok' ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#FEF2F2] text-[#B91C1C]'}`}>{pinMsg.text}</p>}

              {!started && arrived && <WaitClock rideId={activeRide.id} role="driver" onNoShow={noShow} busy={busy} />}
              <div className="mt-4 grid grid-cols-2 gap-3"><CallButton rideId={activeRide.id} label="Call passenger" /><MessageButton kind="ride" id={activeRide.id} label="Message" /></div>
              {started && parcel && <HandOver rideId={activeRide.id} onDone={() => { load(); }} />}
              {started && !parcel && <p className="mt-3 text-[12px] text-[#5B6B82]">{activeRide.long_trip && activeRide.long_trip.back !== 'one_way' ? 'Complete the trip when the passenger is back home: it does not end by itself.' : activeRide.long_trip?.city_drop ? 'Complete the trip here when the passenger is at the agreed place.' : 'The trip completes by itself when you reach the drop-off. You can also complete it here.'}</p>}
              <BookingProof rideId={activeRide.id} />
              <div className={`mt-3 grid gap-3 ${started && !parcel ? 'grid-cols-2' : ''}`}>
                <a href={mapsUrl} target="_blank" rel="noreferrer" className="flex items-center justify-center gap-2 rounded-2xl mbx-line min-h-[48px] px-3 text-sm font-semibold text-[#047857]">
                  <Navigation size={16} /> {started ? 'Directions to drop-off' : 'Directions to pickup'}
                </a>
                {started && !parcel && <ActionButton onClick={() => void completeTrip()} icon={<CheckCircle2 size={16} />} className="!px-3">Complete trip</ActionButton>}
              </div>
              {!started && (leaving ? (
                <div className="mt-4 rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                  <p className="text-sm font-semibold">Why can't you do this trip?</p>
                  <p className="mt-0.5 text-xs text-[#5B6B82]">We ask another driver at once and tell the passenger.</p>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    {['Breakdown', 'Accident', 'Too far or traffic', 'Luggage does not fit', 'I do not feel safe', 'The passenger asked me to cancel', ...(activeRide.service_type === 'own_car' ? ['Insurance or car not in order'] : []), 'Another reason'].map((r) => <button key={r} disabled={busy} onClick={() => giveBack(r)} className="rounded-xl border border-[#E2E8F0] bg-white px-3 py-3 text-xs font-semibold text-[#334155] disabled:opacity-50">{r}</button>)}
                  </div>
                  {askFee && <CancelAsk driver call={askFee.call} busy={busy} onKeep={() => { setAskFee(null); setLeaving(false); }} onGo={() => void giveBack(askFee.reason, true)} />}
                  <button onClick={() => { setAskFee(null); setLeaving(false); }} className="mt-2 w-full py-2 text-xs font-semibold text-[#047857]">Keep the trip</button>
                </div>
              ) : (
                <div className="mt-3 flex flex-wrap justify-center gap-x-6 gap-y-1">
                  <button onClick={() => setLeaving(true)} className="min-h-[44px] text-xs font-semibold text-[#B91C1C]">I can't do this trip</button>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}
    </>
  );
}
