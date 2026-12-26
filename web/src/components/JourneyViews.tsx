import { ParcelCard } from '@/components/ParcelForm';
import { CareCard } from '@/components/Care';
import { DealPrice } from '@/components/Deal';
import { StayCard } from '@/components/LongTrip';
import { SharedRideCard } from '@/components/SharedTaxi';
import { useState, useEffect, useRef } from 'react';
import { Bike, CarFront, ShieldCheck, Banknote, Wallet, Star, CheckCircle2, MessageSquare, Users, Clock, Plus, AlertCircle, Send, Lock, Ban, RefreshCw, CreditCard, ChevronLeft } from 'lucide-react';
import { PushSwitch } from '@/components/CourierAlerts';
import { SendToRider } from '@/components/TripExtras';
import { supabase } from '@/lib/supabase';
import { plainError } from '@/lib/jobs';
import { RideTime } from '@/components/RideTime';
import { useAuth } from '@/lib/auth';
import { connectedMethods, operatorFor, startMobilePayment, waitForPayment } from '@/lib/payments';
import { CallButton, ShareTripButton } from '@/components/TripActions';
import { pollMs } from '@/lib/connectivity';
import { MessageModal } from '@/components/MessageThread';
import { WaitClock } from '@/components/WaitClock';
import { CancelAsk, cancelCall, mustAsk, type CancelCall } from '@/components/CancelFee';
import { formatXaf, formatRelative, rideTypeLabel, tripValue } from '@/lib/utils';
import { PageHeader, Card, EmptyState, Spinner, NumberStepper } from '@/components/ui';
import { DriverFace } from '@/components/DriverFace';
import type { RideRequest, RideReview, AiDriverRanking, Profile } from '@/lib/types';
import { LiveMap } from '@/components/LiveMap';
import { LogoMark } from '@/components/Logo';
import { LiveLine, type Live } from '@/components/LiveLine';
import { fitting, useAssignedDriver, useNearbyDrivers, useLegProgress, useRideSearch, useTripRoad } from '@/lib/live-map';
import { haversineKm } from '@/lib/geo';
import { RouteStops, RouteLine, shortRoute } from '@/components/RouteStops';
import { NoCurrentRide } from '@/components/NoCurrentRide';
import { PlannedTrips } from '@/components/PlannedTrips';
import { RIDE_CHANGED, isAhead, setLiveTrip, usePlannedTrips } from '@/lib/planned';
import { FEEDBACK_CHECK, FEEDBACK_DONE, FinishTripModal } from '@/components/EndOfTrip';
import { dropOffline, saveOffline, type OfflineTrip } from '@/lib/offline';

type JourneyPhase = 'searching' | 'accepted' | 'arriving' | 'in_progress' | 'completed' | 'cancelled';

const NO_DRIVER_SECS = 75;

const DONE_KEY = (id: string) => `mboa.rideDone.${id}`;
function rideDismissed(id: string): boolean {
  try { return localStorage.getItem(DONE_KEY(id)) === '1'; } catch { return false; }
}
function dismissRide(id: string) {
  try { localStorage.setItem(DONE_KEY(id), '1'); } catch { /* storage unavailable */ }
}

const phaseLabels: Record<JourneyPhase, string> = {
  searching: 'Finding your driver...',
  accepted: 'Driver assigned — on the way to you',
  arriving: 'Your driver is at the pickup',
  in_progress: 'On the way to your destination',
  completed: 'Trip completed',
  cancelled: 'Trip cancelled',
};

function statusToPhase(status: string): JourneyPhase {
  if (status === 'searching') return 'searching';
  if (status === 'accepted') return 'accepted';
  if (status === 'arrived' || status === 'arriving' || status === 'driver_arrived') return 'arriving';
  if (status === 'completed') return 'completed';
  if (status === 'cancelled') return 'cancelled';
  return 'in_progress';
}

function PaymentStatusChip({ status }: { status?: string | null }) {
  const map: Record<string, { label: string; cls: string }> = {
    paid: { label: 'Paid', cls: 'bg-[#DCFCE7] text-[#2f7d32]' },
    pay_on_arrival: { label: 'Pay on arrival', cls: 'bg-[#F1F5F9] text-[#334155]' },
    pending: { label: 'Awaiting payment', cls: 'bg-[#FFFBEB] text-[#B45309]' },
    failed: { label: 'Payment failed', cls: 'bg-[#FEF2F2] text-[#DC2626]' },
    refunded: { label: 'Refunded', cls: 'bg-[#F1F5F9] text-[#334155]' },
    cancelled: { label: 'Cancelled', cls: 'bg-[#FEF2F2] text-[#DC2626]' },
  };
  const s = map[status ?? ''];
  if (!s) return null;
  return <span className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ${s.cls}`}>{s.label}</span>;
}

/** The card was not charged: try again, or pay another way. Nobody is called before that. */
function PayAnotherWay({ ride, balance, onChange }: { ride: RideRequest; balance: number; onChange: () => Promise<void> }) {
  const [card, setCard] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { void connectedMethods().then((m) => setCard(!m || m.includes('card'))); }, []);
  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key); setError('');
    try { await fn(); } catch (e) { const m = e instanceof Error ? e.message : String(e); setError(/ALREADY_PAID/.test(m) ? 'This ride is already paid.' : /INSUFFICIENT/.test(m) ? 'Your wallet balance is too low.' : 'That did not work. Please try again.'); await onChange(); }
    setBusy('');
  };
  const change = (method: 'wallet' | 'cash') => run(method, async () => { const { error: e } = await supabase.rpc('switch_ride_payment', { p_ride: ride.id, p_method: method }); if (e) throw new Error(e.message); await onChange(); });
  const payCard = () => run('card', async () => { const p = await startMobilePayment({ purpose: 'ride', operator: 'card', phone: ride.rider_phone ?? '', ride_id: ride.id }); if (p.action?.type === 'redirect') window.location.assign(p.action.url); else await onChange(); });
  const enough = balance >= ride.fare;
  const option = 'flex min-h-[56px] w-full items-center gap-3 rounded-xl border border-[#E2E8F0] bg-white px-4 py-2.5 text-left transition hover:bg-[#F8FAFC] disabled:opacity-50';
  const row = (key: string, icon: React.ReactNode, title: string, sub: string, onClick: () => void, off = false) => (
    <button key={key} onClick={onClick} disabled={Boolean(busy) || off} className={option}>
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#ECFDF5] text-[#047857]">{busy === key ? <RefreshCw size={17} className="animate-spin" /> : icon}</span>
      <span className="min-w-0"><span className="block text-sm font-semibold">{title}</span><span className="block text-xs text-[#5B6B82]">{sub}</span></span>
    </button>
  );
  return (
    <Card className="mb-5 p-5">
      <p className="font-display text-base font-semibold">{`Pay ${formatXaf(ride.fare)} to call a driver`}</p>
      <p className="mt-0.5 text-xs text-[#5B6B82]">Your card payment has not arrived. Choose how to continue.</p>
      <div className="mt-4 grid gap-2 sm:grid-cols-3">
        {card && row('card', <CreditCard size={17} />, 'Pay by card', 'On the bank’s secure page', payCard)}
        {row('wallet', <Wallet size={17} />, 'Use my wallet', enough ? `${formatXaf(balance)} available` : `Only ${formatXaf(balance)} available`, () => change('wallet'), !enough)}
        {row('cash', <Banknote size={17} />, 'Pay in cash', ride.rider_name ? 'The person travelling pays the driver' : 'To the driver at drop-off', () => change('cash'))}
      </div>
      {error && <p role="alert" className="mt-3 text-xs font-semibold text-[#B91C1C]">{error}</p>}
    </Card>
  );
}

export function ActiveJourney({ onNavigate }: { onNavigate?: (view: string) => void }) {
  const { user, profile, refreshProfile } = useAuth();
  const [ride, setRide] = useState<RideRequest | null>(null);
  const [loading, setLoading] = useState(true);
  const [phase, setPhase] = useState<JourneyPhase>('searching');
  const [extensionHours, setExtensionHours] = useState(1);
  const [extensionMsg, setExtensionMsg] = useState('');
  const [extensionBusy, setExtensionBusy] = useState(false);
  const [showMessages, setShowMessages] = useState(false);
  const [driverProfile, setDriverProfile] = useState<Profile | null>(null);
  const [searchSecs, setSearchSecs] = useState(0);
  const [keepLookingKey, setKeepLookingKey] = useState(0);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelError, setCancelError] = useState('');
  const searchTickRef = useRef<number | null>(null);
  const shownRide = useRef<string | null>(null);
  // Trips booked ahead have their own list; one of them opens here when it is tapped.
  const planned = usePlannedTrips(user?.id);
  const [focus, setFocus] = useState<string | null>(null);

  useEffect(() => {
    const loadLatest = () => supabase.from('ride_requests').select('*').eq('user_id', user?.id).order('created_at', { ascending: false }).limit(40).then(({ data }) => {
      if (!data) { setLoading(false); return; } // no connection: keep what is on the screen
      const all = data as RideRequest[];
      const running = all.filter((r) => !['completed', 'cancelled', 'expired'].includes(r.status));
      // More than an hour away: in the list, unless it still has to be paid by card.
      const unpaidCard = (r: RideRequest) => r.status === 'searching' && ['pending', 'failed'].includes(r.payment_status ?? '') && /card/i.test(r.payment_method ?? '');
      const rank = (r: RideRequest) => (r.status === 'in_progress' ? 0 : r.status === 'arrived' ? 1 : new Date(r.scheduled_time ?? r.created_at).getTime());
      const found = running.find((r) => r.id === focus) ?? running.filter((r) => !isAhead(r.scheduled_time) || unpaidCard(r)).sort((x, y) => rank(x) - rank(y))[0] ?? all.find((r) => r.status !== 'expired' && !running.includes(r)) ?? null;
      // A finished ride stays on screen only until it is dismissed, or 15 minutes after it ended.
      const ended = found && ['completed', 'cancelled'].includes(found.status);
      const endedAt = new Date(found?.completed_at ?? found?.created_at ?? 0).getTime();
      // One that ends while the passenger is looking is always shown.
      const latest = ended && (rideDismissed(found.id) || (shownRide.current !== found.id && Date.now() - endedAt > 15 * 60_000)) ? null : found;
      shownRide.current = latest?.id ?? null;
      setRide(latest);
      setLiveTrip(Boolean(latest));
      if (latest) setPhase(statusToPhase(latest.status));
      setLoading(false);
    });
    loadLatest();
    const channel = supabase.channel('active-ride').on('postgres_changes', { event: '*', schema: 'public', table: 'ride_requests', filter: `user_id=eq.${user?.id}` }, loadLatest).subscribe();
    const onFocus = () => loadLatest();
    window.addEventListener('focus', onFocus);
    // A weak connection can drop the live line: ask again regularly.
    const poll = window.setInterval(() => { if (document.visibilityState === 'visible') void loadLatest(); }, pollMs(8000));
    return () => { supabase.removeChannel(channel); window.removeEventListener('focus', onFocus); window.clearInterval(poll); setLiveTrip(false); };
  }, [user, focus]);
  // The PIN and the lists follow at once.
  useEffect(() => { window.dispatchEvent(new Event(RIDE_CHANGED)); }, [ride?.id, ride?.status]);

  // Mobile-money rides: ask the server (which asks the provider) until the
  // payment is final, in case the provider's notification is slow or lost.
  useEffect(() => {
    if (!ride || ride.payment_status !== 'pending' || !operatorFor(ride.payment_method ?? '')) return;
    let stop = false;
    supabase.from('payment_attempts').select('reference').eq('ride_id', ride.id).eq('status', 'pending')
      .order('created_at', { ascending: false }).limit(1).maybeSingle()
      .then(async ({ data }) => {
        if (!data || stop) return;
        const state = await waitForPayment(data.reference as string);
        if (!stop && state !== 'pending') setRide((r) => (r ? { ...r, payment_status: state === 'success' ? 'paid' : r.payment_status } : r));
      });
    return () => { stop = true; };
  }, [ride?.id, ride?.payment_status, ride?.payment_method]);

  useEffect(() => {
    if (!ride?.driver_id) { setDriverProfile(null); return; }
    supabase.from('profiles').select('*').eq('id', ride.driver_id).maybeSingle().then(({ data }) => {
      if (data) setDriverProfile(data as Profile);
    });
  }, [ride?.driver_id]);

  // The assigned driver's real position, while the trip is under way.
  const trackDriver = Boolean(ride?.driver_id) && !['searching', 'completed', 'cancelled'].includes(ride?.status ?? '') && !(ride?.status === 'accepted' && isAhead(ride.scheduled_time));
  const driverVehicle = useAssignedDriver(ride?.id, trackDriver);
  const street = useTripRoad(ride?.id, trackDriver ? ride?.status : undefined, driverVehicle);
  // The radar turns while drivers are really being asked: not before the payment, nor for a trip much later.
  const scanning = Boolean(ride && ride.status === 'searching' && !ride.driver_id && !(['pending', 'failed'].includes(ride.payment_status ?? '') && /card/i.test(ride.payment_method ?? '')) && !(ride.scheduled_time && new Date(ride.scheduled_time).getTime() - Date.now() > 90 * 60_000));
  const search = useRideSearch(ride?.id, scanning);
  const { vehicles: nearbyNow } = useNearbyDrivers(scanning && ride?.pickup_lat != null && ride.pickup_lng != null ? { lat: ride.pickup_lat, lng: ride.pickup_lng } : null);
  const around = fitting(nearbyNow, ride?.vehicle_type === 'Moto' ? 'moto' : ride?.service_type ?? 'standard');

  const leg = useLegProgress(ride?.id, ride?.status === 'in_progress' ? 'trip' : ride?.status === 'accepted' ? 'approach' : null, driverVehicle, street,
    ride?.pickup_lat != null && ride.pickup_lng != null ? { lat: ride.pickup_lat, lng: ride.pickup_lng } : null,
    ride?.status === 'in_progress' ? (ride.destination_lat != null && ride.destination_lng != null ? { lat: ride.destination_lat, lng: ride.destination_lng } : null) : ride?.pickup_lat != null && ride.pickup_lng != null ? { lat: ride.pickup_lat, lng: ride.pickup_lng } : null);

  // The end of the trip (payment, rating, tip) opens by itself on every page: see EndOfTrip.tsx.
  const finished = ride?.status === 'completed' ? ride.id : null;
  useEffect(() => { if (finished) window.dispatchEvent(new Event(FEEDBACK_CHECK)); }, [finished]);
  useEffect(() => {
    const onDone = (e: Event) => { if ((e as CustomEvent).detail === finished) { dismissRide(finished!); setRide(null); } };
    window.addEventListener(FEEDBACK_DONE, onDone);
    return () => window.removeEventListener(FEEDBACK_DONE, onDone);
  }, [finished]);
  const [showFinish, setShowFinish] = useState(false);

  // Trip PIN: shown to the passenger until the driver starts the trip with it.
  const [tripPin, setTripPin] = useState<string | null>(null);
  const pinNeeded = trackDriver && ride?.status !== 'in_progress';
  useEffect(() => {
    if (!ride?.id || !pinNeeded) { setTripPin(null); return; }
    supabase.from('ride_pins').select('pin').eq('ride_id', ride.id).maybeSingle()
      .then(({ data }) => setTripPin((data as { pin: string } | null)?.pin ?? null));
  }, [ride?.id, pinNeeded, ride?.driver_id, ride?.status]);
  // Kept on the phone for a power cut: PIN, driver's first name, plate, route.
  useEffect(() => {
    if (!user?.id || !ride) return;
    if (['completed', 'cancelled'].includes(ride.status)) { dropOffline(user.id, 'trip'); return; }
    if (!ride.driver_id) return;
    saveOffline<OfflineTrip>(user.id, 'trip', {
      rideId: ride.id, driver: (ride.driver_name ?? '').split(' ')[0] || null, plate: driverProfile?.vehicle_plate ?? null,
      vehicle: driverProfile?.deluxe_vehicle ?? driverProfile?.vehicle_type ?? null, pin: tripPin, pickup: ride.pickup, destination: ride.destination, status: ride.status,
    }, 12);
  }, [user?.id, ride?.id, ride?.status, ride?.driver_id, tripPin, driverProfile?.vehicle_plate]);

  useEffect(() => {
    if (phase !== 'searching') { setSearchSecs(0); if (searchTickRef.current) window.clearInterval(searchTickRef.current); return; }
    setSearchSecs(0);
    searchTickRef.current = window.setInterval(() => setSearchSecs((s) => s + 1), 1000);
    return () => { if (searchTickRef.current) window.clearInterval(searchTickRef.current); };
  }, [phase, ride?.id, keepLookingKey]);

  const [askWhy, setAskWhy] = useState(false);
  const [askFee, setAskFee] = useState<{ reason: string; call: CancelCall } | null>(null);
  // The fee is read before it is agreed to, never discovered afterwards.
  const cancelRide = async (reason: string, agreed = false) => {
    if (!ride) return;
    setCancelBusy(true); setCancelError('');
    if (!agreed && ride.driver_id) {
      const call = await cancelCall(ride.id, reason);
      if (call && mustAsk(call)) { setAskFee({ reason, call }); setCancelBusy(false); return; }
    }
    setAskFee(null);
    const { error } = await supabase.rpc('cancel_ride', { p_ride_id: ride.id, p_reason: reason });
    setCancelBusy(false);
    if (error) { setCancelError('Could not cancel your ride. Please try again.'); return; }
    const { data: after } = await supabase.from('ride_requests').select('*').eq('id', ride.id).maybeSingle();
    setRide((after as RideRequest | null) ?? { ...ride, status: 'cancelled' });
    void refreshProfile();
    setPhase('cancelled');
  };

  const requestExtension = async () => {
    if (!ride || !user) return;
    const currentApproved = ride.approved_hours ?? 1;
    const requestedTotal = currentApproved + extensionHours;
    if (requestedTotal > 12) { setExtensionMsg(`You can only extend up to 12 hours per day. You currently have ${currentApproved}h approved.`); return; }
    setExtensionBusy(true); setExtensionMsg('');
    const { error } = await supabase.rpc('request_extension', { p_ride: ride.id, p_hours: extensionHours });
    if (error) { setExtensionBusy(false); setExtensionMsg(plainError(error.message)); return; }
    setRide({ ...ride, extension_requested_hours: extensionHours, extension_status: 'pending' });
    setExtensionBusy(false); setExtensionMsg(`Extension request sent. Driver will accept or decline the extra ${extensionHours}h.`);
  };

  const dismiss = () => { if (ride) dismissRide(ride.id); setShowFinish(false); setRide(null); };

  if (loading) return <Spinner />;
  if (!ride) return <NoCurrentRide planned={planned.list} onOpen={(id) => { setFocus(id); window.scrollTo({ top: 0 }); }} onNavigate={(v) => onNavigate?.(v)} />;
  const others = planned.list.filter((x) => x.id !== ride.id);

  if (phase === 'cancelled') {
    return (
      <>
        <PageHeader title="Your trip" subtitle="" />
        <Card className="p-8">
          <div className="mx-auto flex max-w-md flex-col items-center text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[#FEF2F2] text-[#DC2626]"><Ban size={26} /></div>
            <h2 className="mt-4 font-display text-xl font-semibold text-[#0F172A]">Ride cancelled</h2>
            <div className="mt-1.5 max-w-full"><RouteLine pickup={ride.pickup} destination={ride.destination} muted /></div>
            <p className="mt-3 text-xs text-[#5B6B82]">{ride.cancellation_reason === 'No driver was available' ? 'No driver was available this time.' : ride.cancellation_reason === 'Passenger did not come' ? 'Your driver waited at the pickup, then had to leave.' : 'You can book another ride whenever you are ready.'}{ride.payment_status === 'refunded' ? ` ${formatXaf(ride.fare)} is back in your wallet.` : ''}</p>
            <MissedRideFee rideId={ride.id} />
            <div className="mt-6 flex gap-2">
              <button onClick={dismiss} className="rounded-xl border border-[#E2E8F0] px-5 py-3 text-sm font-semibold text-[#334155] hover:bg-[#F8FAFC]">Close</button>
              <button onClick={() => { dismiss(); onNavigate?.('book'); }} className="flex items-center justify-center gap-2 rounded-xl bg-[#0F172A] px-6 py-3 text-sm font-semibold text-white transition hover:bg-[#1E293B]"><RefreshCw size={16} /> Book another ride</button>
            </div>
          </div>
        </Card>
      </>
    );
  }

  const unpaid = ride.status === 'searching' && !ride.driver_id && ['pending', 'failed'].includes(ride.payment_status ?? '') && /card/i.test(ride.payment_method ?? '');
  // Booked for later: drivers are told at once and asked again 90 minutes before; nothing is wrong until then.
  const plannedAt = ride.scheduled_time && ['searching', 'accepted'].includes(ride.status) && new Date(ride.scheduled_time).getTime() > Date.now() - 10 * 60_000 ? ride.scheduled_time : null;
  const early = Boolean(plannedAt) && phase === 'searching' && new Date(plannedAt!).getTime() - Date.now() > 90 * 60_000;
  const booked = phase === 'accepted' && isAhead(ride.scheduled_time);
  const driverName = ride.driver_name ?? (unpaid || early ? 'No driver yet' : 'Finding driver...');
  const driverInitial = ride.driver_name?.charAt(0).toUpperCase() ?? '?';
  const driverAssigned = Boolean(ride.driver_id) && ride.status !== 'searching';
  const pickupPoint = ride.pickup_lat != null && ride.pickup_lng != null ? { lat: ride.pickup_lat, lng: ride.pickup_lng } : null;
  const destPoint = ride.destination_lat != null && ride.destination_lng != null ? { lat: ride.destination_lat, lng: ride.destination_lng } : null;
  const approachKm = driverVehicle && pickupPoint ? haversineKm(driverVehicle, pickupPoint) : null;
  const remainKm = driverVehicle && destPoint ? haversineKm(driverVehicle, destPoint) : null;
  const roadKm = (km: number) => leg?.leftKm ?? km * 1.35;
  const etaMin = (km: number) => Math.max(1, Math.round(roadKm(km) / 0.33));
  const driverEtaText = phase === 'in_progress'
    ? (remainKm == null ? null : `~${etaMin(remainKm)} min to destination · arrive about ${new Date(Date.now() + etaMin(remainKm) * 60_000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · ${roadKm(remainKm).toFixed(1)} km`)
    : phase === 'arriving' ? 'Your driver is here'
    : approachKm == null ? null : `Driver ~${etaMin(approachKm)} min away · ${roadKm(approachKm).toFixed(1)} km`;
  const over = phase === 'completed';
  const there = phase === 'in_progress' && (leg?.at ?? 0) >= 1;
  const leftText = leg && leg.at < 1 ? `${etaMin(leg.leftKm)} min · ${leg.leftKm < 1 ? `${Math.max(10, Math.round(leg.leftKm * 100) * 10)} m` : `${leg.leftKm.toFixed(1)} km`}` : null;
  // Before the PIN the driver comes to the pickup; after it, the passenger goes to the destination.
  const tripLive: Live = { at: phase === 'in_progress' ? leg?.at ?? 0 : 0, done: over, moving: phase === 'in_progress', left: phase === 'in_progress' ? leftText : null };
  const line = phase === 'accepted' || phase === 'arriving'
    ? { from: 'Your driver', to: 'Pickup', live: { at: phase === 'arriving' ? 1 : leg?.at ?? 0, moving: true } as Live, middle: phase === 'arriving' ? undefined : leftText ?? undefined }
    : { from: 'Pickup', to: 'Destination', live: phase === 'searching' ? { at: 0 } as Live : tripLive, middle: tripLive.left ?? undefined };
  const noDriver = !early && !unpaid && phase === 'searching' && searchSecs >= NO_DRIVER_SECS;

  return (
    <>
      <PageHeader title="Your trip" subtitle="Your driver, the way and the price." />
      {focus && <button onClick={() => { setFocus(null); setRide(null); setLiveTrip(false); }} className="-mt-2 mb-2 flex min-h-[44px] items-center gap-1 text-[13px] font-semibold text-[#047857]"><ChevronLeft size={16} /> <span>All my trips</span></button>}
      {['searching', 'accepted'].includes(ride.status) && <PushSwitch quiet why="We tell you when a driver accepts and when they are at your door, even with the app closed." />}
      {unpaid && <PayAnotherWay ride={ride} balance={profile?.wallet_balance ?? 0} onChange={async () => { const { data } = await supabase.from('ride_requests').select('*').eq('id', ride.id).maybeSingle(); if (data) setRide(data as RideRequest); setKeepLookingKey((k) => k + 1); void refreshProfile(); }} />}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[1.4fr_1fr]">
        <Card className="overflow-hidden">
          <div className="relative isolate h-[400px] overflow-hidden">
            <LiveMap
              pickup={phase === 'in_progress' && driverVehicle ? null : pickupPoint}
              destination={driverVehicle && phase !== 'in_progress' ? null : destPoint}
              road={street}
              vehicles={driverVehicle ? [driverVehicle] : scanning ? around : []}
              radarKm={scanning ? search?.km ?? 3 : null}
            />
            {driverEtaText && (
              <div className="absolute left-3 top-3 z-[500] flex items-center gap-2 rounded-full bg-[#0F172A]/90 px-3 py-1.5 text-[12px] font-semibold text-white shadow-card backdrop-blur">
                {driverVehicle?.kind === 'moto' ? <Bike size={14} className="text-[#FACC15]" /> : <CarFront size={14} className="text-[#FACC15]" />}
                {driverEtaText}
              </div>
            )}
            {scanning && (
              <div className="pointer-events-none absolute inset-x-3 top-3 z-[500] flex justify-center">
                <div className="flex items-center gap-2.5 rounded-full bg-white/95 py-1.5 pl-2 pr-4 shadow-[0_4px_16px_rgba(15,23,42,0.16)]">
                  <LogoMark size={34} mode="loop" title="" />
                  <span><span className="block text-[13px] font-semibold leading-tight text-[#0F172A]">{noDriver ? 'Still looking for your driver' : 'Finding your driver…'}</span>
                    <span className="block text-[11px] leading-tight text-[#5B6B82]">{search ? `Within ${search.km} km` : 'Around your pickup'}{search && search.asked > 0 ? <> · <span>{search.asked === 1 ? '1 driver asked' : `${search.asked} drivers asked`}</span></> : null}</span></span>
                </div>
              </div>
            )}
            {driverVehicle?.simulated && <span className="absolute bottom-3 left-3 z-[400] rounded-full bg-white/90 px-2.5 py-1 text-[11px] font-semibold text-[#5B6B82]">Test: simulated drive</span>}
            {!driverVehicle && driverAssigned && !booked && (
              <div className="absolute left-3 top-3 z-[500] rounded-full bg-white/95 px-3 py-1.5 text-[12px] font-semibold text-[#5B6B82] shadow-card">Waiting for the driver's location…</div>
            )}
            {!driverVehicle && (
              <div className="absolute bottom-3 left-3 z-[500] flex gap-3 rounded-xl bg-white/95 px-3 py-2 text-[11px] font-medium text-[#475569] shadow-card backdrop-blur">
                <span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-full bg-[#047857]" /> Pickup</span>
                <span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-full bg-[#F97316]" /> Destination</span>
              </div>
            )}
          </div>
          <div className="p-5">
            {plannedAt && !unpaid && <RideTime rideId={ride.id} time={plannedAt} accepted={phase === 'accepted'} onMoved={async () => { const { data } = await supabase.from('ride_requests').select('*').eq('id', ride.id).maybeSingle(); if (data) setRide(data as RideRequest); }} />}
            {early && !unpaid ? <p role="status" className="text-sm text-[#475569]">Drivers have been told, and are asked again 90 minutes before. We tell you as soon as one accepts: your trip is then confirmed.</p> : noDriver ? (
              <div className="flex items-start gap-3 rounded-xl border border-[#f0d8a8] bg-[#FFFBEB] p-3.5" role="status" aria-live="polite">
                <LogoMark size={28} mode="loop" title="" />
                <div>
                  <p className="text-sm font-semibold text-[#8a6d1f]">Still looking for your driver</p>
                  <p className="mt-0.5 text-xs text-[#a07f2a]">No one nearby has accepted yet, so we are asking drivers further away. You can close the app: we tell you when one accepts. After 20 minutes the request is cancelled and anything you paid goes back to your wallet.</p>
                </div>
              </div>
            ) : (
              <>
                <div className="mb-4 flex items-center gap-2 text-sm font-semibold text-[#047857]" role="status" aria-live="polite">
                  {phase === 'completed' ? <CheckCircle2 size={18} /> : unpaid ? <Clock size={18} className="text-[#B45309]" /> : <LogoMark size={24} mode="loop" title="" />}
                  {unpaid ? <span className="text-[#B45309]">Waiting for your payment</span> : there ? 'You have arrived. Your driver ends the trip.' : over ? 'You have arrived at your destination' : booked ? 'Your driver is booked' : phaseLabels[phase]}{phase === 'searching' && !unpaid && searchSecs > 0 ? ` (${searchSecs}s)` : ''}
                </div>
                {booked ? <p className="text-sm text-[#475569]">We remind you the day before and an hour before. The map and the PIN open when the driver comes.</p> : <LiveLine {...line} />}
                {phase === 'arriving' && (
                  <div className="mt-4 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] p-3.5" role="status" aria-live="polite">
                    <p className="text-sm font-semibold text-[#065F46]">{ride.driver_name?.split(' ')[0] ?? 'Your driver'} is waiting at the pickup{ride.arrived_at ? ` since ${new Date(ride.arrived_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}.</p>
                    <p className="mt-0.5 text-xs text-[#047857]">Check the plate{driverProfile?.vehicle_plate ? ` ${driverProfile.vehicle_plate}` : ''} before you get in, then give your trip PIN.</p>
                    <WaitClock rideId={ride.id} role="passenger" />
                  </div>
                )}
                {phase === 'completed' && (
                  <p className="mt-3 text-xs text-[#5B6B82]">{ride.completed_by === 'auto' ? 'Completed automatically when the car reached your destination' : 'Completed by your driver'}{ride.completed_at ? ` at ${new Date(ride.completed_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}.</p>
                )}
              </>
            )}
            {(phase === 'searching' || phase === 'accepted' || phase === 'arriving') && (
              <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                {noDriver && (
                  <button onClick={() => setKeepLookingKey((k) => k + 1)} className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#E2E8F0] py-2.5 text-xs font-semibold text-[#334155] transition hover:bg-[#F8FAFC]"><RefreshCw size={14} /> Keep looking</button>
                )}
                <button onClick={() => (phase === 'searching' ? void cancelRide(noDriver ? 'no_driver_found' : 'customer_cancelled') : (setAskFee(null), setAskWhy(!askWhy)))} disabled={cancelBusy} className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] py-2.5 text-xs font-semibold text-[#DC2626] transition hover:bg-[#FEF2F2] disabled:opacity-60"><Ban size={14} /> {cancelBusy ? 'Cancelling…' : 'Cancel ride'}</button>
              </div>
            )}
            {askWhy && (phase === 'accepted' || phase === 'arriving') && (
              <div className="mt-3 rounded-2xl border border-[#E2E8F0] p-4">
                <p className="text-sm font-semibold">Why are you cancelling?</p>
                <div className="mt-2 grid gap-2">
                  {([['customer_cancelled', 'I changed my mind'], ['too_long', 'The driver takes too long'], ['driver_asked', 'The driver asked me to cancel'], ['other', 'Another reason']] as const).map(([k, t]) => (
                    <button key={k} disabled={cancelBusy} onClick={() => { setAskWhy(false); void cancelRide(k); }} className="min-h-[44px] rounded-xl border border-[#E2E8F0] px-3 text-left text-sm font-medium hover:bg-[#F8FAFC] disabled:opacity-60">{t}</button>
                  ))}
                </div>
                <p className="mt-2 text-xs text-[#5B6B82]">The driver never sees your answer. A trip outside the app has no PIN, no SOS and no receipt.</p>
              </div>
            )}
            {askFee && <CancelAsk call={askFee.call} busy={cancelBusy} onKeep={() => setAskFee(null)} onGo={() => void cancelRide(askFee.reason, true)} />}
            {cancelError && <p className="mt-2 text-xs text-[#DC2626]">{cancelError}</p>}
          </div>
        </Card>

        <div className="space-y-4">
          <CareCard rideId={ride.id} status={ride.status} />
          {ride.service_type === 'delivery' && phase !== 'completed' && <ParcelCard rideId={ride.id} status={ride.status} sender />}
          {ride.rider_name && ride.rider_phone && ride.status !== 'in_progress' && <SendToRider name={ride.rider_name} phone={ride.rider_phone} pin={tripPin} driver={ride.driver_name ?? null} plate={driverProfile?.vehicle_plate ?? null} pickup={ride.pickup} />}
          {pinNeeded && tripPin && (
            <div className="rounded-2xl bg-[#0F172A] p-5 text-white shadow-card">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-[#94A3B8]">Your trip PIN</p>
                  <p className="mt-0.5 text-[12px] text-[#CBD5E1]">Give it to the driver only after checking the plate.</p>
                </div>
                <Lock size={18} className="shrink-0 text-[#FACC15]" />
              </div>
              <div className="mt-4 flex gap-2" aria-label={`Trip PIN ${tripPin.split('').join(' ')}`}>
                {tripPin.split('').map((d, i) => (
                  <span key={i} className="flex h-14 flex-1 items-center justify-center rounded-xl bg-white/10 font-display text-3xl font-bold text-[#FACC15] ring-1 ring-white/15">{d}</span>
                ))}
              </div>
              <p className="mt-3 text-[12px] text-[#94A3B8]">The trip cannot start without it. Never send it by message or to anyone else.</p>
            </div>
          )}
          {ride.long_trip && driverAssigned && phase !== 'completed' && <StayCard rideId={ride.id} role="passenger" status={ride.status} />}
          {ride.service_type === 'coride' && driverAssigned && phase !== 'completed' && <SharedRideCard rideId={ride.id} status={ride.status} />}
          <Card className="p-5">
            <div className="flex items-center gap-4">
              <DriverFace driverId={driverAssigned ? ride.driver_id : null} name={driverAssigned ? driverName : driverInitial} size={64} />
              <div className="flex-1">
                <p className="text-base font-semibold">{driverName}</p>
                <p className="mt-0.5 text-xs text-[#5B6B82]">{rideTypeLabel(ride.vehicle_type, ride.service_type)} · <span>{(ride.payment_method ?? '').replace(/ \(.*\)$/, '')}</span></p>
                {driverAssigned && driverProfile ? (
                  <div className="mt-1 flex items-center gap-1 text-xs text-[#5B6B82]"><Star size={12} className="text-[#F59E0B]" fill="currentColor" /> {driverProfile.rating?.toFixed(1) ?? '5.0'} · {driverProfile.total_trips ?? 0} trips</div>
                ) : (
                  <div className="mt-1 flex items-center gap-1 text-xs text-[#5B6B82]"><Lock size={11} /> Contact unlocked once a driver accepts</div>
                )}
              </div>
            </div>
            {driverAssigned && driverProfile && (
              <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl bg-[#F8FAFC] p-3 text-xs">
                <div><span className="block text-[11px] font-semibold uppercase tracking-wider text-[#5B6B82]">Vehicle</span><span className="mt-0.5 block font-semibold text-[#334155]">{driverProfile.vehicle_type ?? ride.vehicle_type}</span></div>
                <div><span className="block text-[11px] font-semibold uppercase tracking-wider text-[#5B6B82]">Plate</span><span className="mt-0.5 block font-semibold text-[#334155]">{driverProfile.vehicle_plate ?? '—'}</span></div>
                <div><span className="block text-[11px] font-semibold uppercase tracking-wider text-[#5B6B82]">Status</span><span className="mt-0.5 block font-semibold text-[#047857]">{driverProfile.is_online ? 'Online' : 'Offline'}</span></div>
              </div>
            )}
            <div className="mt-4 grid grid-cols-3 gap-2">
              <CallButton rideId={ride.id} disabled={!driverAssigned} />
              <button onClick={() => setShowMessages(true)} disabled={!driverAssigned} className="flex items-center justify-center gap-1.5 rounded-xl border border-[#E2E8F0] py-2.5 text-xs font-semibold text-[#334155] transition hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-40"><MessageSquare size={14} /> Message</button>
              <ShareTripButton rideId={ride.id} disabled={!driverAssigned || phase === 'completed'} info={{ driverName: ride.driver_name, vehicle: driverProfile?.deluxe_vehicle ?? driverProfile?.vehicle_type, plate: driverProfile?.vehicle_plate, pickup: ride.pickup, destination: ride.destination }} />
            </div>
          </Card>
          <Card className="p-5">
            <div className="space-y-3 text-sm">
              <RouteStops pickup={ride.pickup} destination={ride.destination} className="pb-1" live={phase === 'in_progress' || over ? tripLive : null} />
              <div className="flex items-center justify-between"><span className="text-[#5B6B82]">Fare</span><span className="text-right">{(ride.promo_amount ?? 0) > 0 ? <DealPrice full={tripValue(ride)} off={ride.promo_amount!} /> : <span className="font-semibold">{formatXaf(ride.fare)}</span>}</span></div>
              <div className="flex items-start justify-between gap-4"><span className="shrink-0 text-[#5B6B82]">Payment</span><span className="flex min-w-0 flex-col items-end gap-1 text-right font-semibold sm:flex-row sm:items-center sm:gap-2"><span>{(ride.payment_method ?? '').replace(/ \(.*\)$/, '')}</span><PaymentStatusChip status={ride.payment_status} /></span></div>
              {Boolean(ride.luggage_count) && <div className="flex items-center justify-between"><span className="text-[#5B6B82]">Luggage</span><span className="font-semibold">{ride.luggage_count} suitcase{ride.luggage_count === 1 ? '' : 's'}</span></div>}
              <div className="flex items-center justify-between"><span className="text-[#5B6B82]">Booked</span><span className="font-semibold">{formatRelative(ride.created_at)}</span></div>
            </div>
            <div className="mt-4 flex items-center gap-2 rounded-xl bg-[#FEF9C3] p-3 text-[12px] text-[#854D0E]">
              <ShieldCheck size={15} className="shrink-0 text-[#854D0E]" /> Your trip is protected with MboaExpress Safety. SOS available anytime.
            </div>
          </Card>
          {ride.booking_mode === 'hourly' && phase !== 'completed' && (
            <Card className="p-5">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#047857]"><Clock size={16} /> Hourly booking controls</div>
              <p className="mt-1 text-xs text-[#5B6B82]">Approved duration: <strong className="text-[#334155]">{ride.approved_hours ?? ride.requested_hours ?? 1}h</strong>. You can request more time up to 12h per day.</p>
              <div className="mt-3 space-y-3">
                <NumberStepper inline label="Extra time" icon={<Clock size={16} />} value={extensionHours} min={1} max={Math.max(1, 12 - (ride.approved_hours ?? ride.requested_hours ?? 1))} onChange={setExtensionHours} unit={(n) => `+${n} h`} />
                <button onClick={requestExtension} disabled={extensionBusy || ride.extension_status === 'pending'} className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#047857] py-2.5 text-sm font-semibold text-white hover:bg-[#065F46] disabled:opacity-60"><Plus size={15} /> {ride.extension_status === 'pending' ? 'Waiting for the driver' : `Ask for ${extensionHours} more hour${extensionHours > 1 ? 's' : ''}`}</button>
              </div>
              {ride.extension_status === 'accepted' && <div className="mt-3 flex items-center gap-2 rounded-lg bg-[#D1FAE5] px-3 py-2 text-[12px] font-semibold text-[#065F46]"><CheckCircle2 size={14} /> Driver accepted your extension. New total: {ride.approved_hours ?? 1}h.</div>}
              {ride.extension_status === 'declined' && <div className="mt-3 flex items-center gap-2 rounded-lg bg-[#FFFBEB] px-3 py-2 text-[12px] font-semibold text-[#B45309]"><AlertCircle size={14} /> Driver declined the extension request.</div>}
              {extensionMsg && <p className="mt-3 text-[12px] text-[#475569]">{extensionMsg}</p>}
            </Card>
          )}
          {phase === 'completed' && (
            <div className="grid grid-cols-2 gap-2">
              <button onClick={() => setShowFinish(true)} className="flex items-center justify-center gap-2 rounded-xl bg-[#0F172A] py-3.5 text-sm font-semibold text-white hover:bg-[#1E293B]">
                <Star size={17} /> Rate and tip
              </button>
              <button onClick={dismiss} className="rounded-xl border border-[#E2E8F0] py-3.5 text-sm font-semibold text-[#334155] hover:bg-[#F8FAFC]">Done</button>
            </div>
          )}
        </div>
      </div>

      {others.length > 0 && <div className="mt-5"><PlannedTrips list={others} onOpen={(id) => { setFocus(id); window.scrollTo({ top: 0 }); }} /></div>}

      {showFinish && (
        <FinishTripModal ride={ride} driverName={driverName} onClose={dismiss} onBookAgain={() => { dismiss(); onNavigate?.('book'); }} />
      )}

      {showMessages && ride && (
        <MessageModal kind="ride" id={ride.id} onClose={() => setShowMessages(false)} />
      )}
    </>
  );
}

/** After a missed ride: what was kept, and what to do if it is wrong. */
function MissedRideFee({ rideId }: { rideId: string }) {
  const [fee, setFee] = useState(0);
  useEffect(() => { void supabase.from('no_shows').select('fee, waived_at').eq('ride_id', rideId).maybeSingle().then(({ data }) => { const x = data as { fee: number; waived_at: string | null } | null; setFee(x && !x.waived_at ? x.fee : 0); }); }, [rideId]);
  return fee > 0 ? <p className="mt-3 rounded-xl bg-[#FFFBEB] px-4 py-3 text-xs text-[#854D0E]">{`Then ${formatXaf(fee)} of it went to your driver. Not right? Send a complaint.`}</p> : null;
}

export function TopDrivers() {
  const [rankings, setRankings] = useState<AiDriverRanking[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | 'Moto' | 'Taxi' | 'Car' | 'coride'>('all');

  useEffect(() => {
    Promise.all([
      supabase.from('ride_reviews').select('*'),
      // Public view: name, rating, trips and vehicle only (no phone numbers).
      supabase.from('public_driver_profiles').select('*'),
    ]).then(([reviewRes, driverRes]) => {
      const reviews = (reviewRes.data as RideReview[]) ?? [];
      const drivers = ((driverRes as { data: { id: string; full_name: string; total_trips: number; rating: number; vehicle_type?: string }[] })?.data) ?? [];
      const driverMap = new globalThis.Map(drivers.map((d) => [d.full_name, d]));

      const byDriver = new globalThis.Map<string, RideReview[]>();
      for (const r of reviews) {
        const arr = byDriver.get(r.driver_name) ?? [];
        arr.push(r);
        byDriver.set(r.driver_name, arr);
      }

      const ranked: AiDriverRanking[] = [];
      for (const [name, revs] of byDriver) {
        const avgRating = revs.reduce((s, r) => s + r.rating, 0) / revs.length;
        const profile = driverMap.get(name);
        const totalTrips = profile?.total_trips ?? revs.length;
        const positiveRevs = revs.filter((r) => r.rating >= 4).length;
        const sentimentRatio = positiveRevs / revs.length;
        const aiScore = Math.round((avgRating * 20 + totalTrips * 0.5 + sentimentRatio * 15) * 10) / 10;
        const tier = aiScore >= 95 ? 'Outstanding' : aiScore >= 85 ? 'Excellent' : aiScore >= 70 ? 'Very good' : 'Good';
        const sentiment = sentimentRatio >= 0.8 ? 'Excellent' : sentimentRatio >= 0.6 ? 'Good' : 'Average';
        const bestComment = revs.filter((r) => r.rating === 5).sort((a, b) => b.rating - a.rating)[0]?.comment ?? revs[0]?.comment ?? null;
        const vehicleType = profile?.vehicle_type ?? 'Moto';
        ranked.push({ driver_name: name, driver_id: profile?.id ?? null, avg_rating: Math.round(avgRating * 10) / 10, review_count: revs.length, total_trips: totalTrips, ai_score: aiScore, tier, sentiment, best_comment: bestComment, vehicle_type: vehicleType });
      }
      ranked.sort((a, b) => b.ai_score - a.ai_score);
      setRankings(ranked);
      setLoading(false);
    });
  }, []);

  if (loading) return <Spinner />;

  const tierColors: Record<string, string> = {
    Outstanding: 'bg-gradient-to-r from-[#E2E8F0] to-[#CBD5E1] text-[#555]',
    Excellent: 'bg-gradient-to-r from-[#f4d03f] to-[#e8b823] text-[#6b5300]',
    'Very good': 'bg-gradient-to-r from-[#CBD5E1] to-[#CBD5E1] text-[#334155]',
    Good: 'bg-gradient-to-r from-[#e8a87c] to-[#d4936a] text-[#6b3a1a]',
  };

  return (
    <>
      <PageHeader title="Top drivers" subtitle="AI-ranked drivers based on ratings, trips, and review sentiment." />
      <div className="mb-5 flex items-center gap-3 rounded-xl border border-[#ECFDF5] bg-[#ECFDF5] p-4">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#047857] text-white text-sm font-bold">AI</div>
        <p className="text-xs text-[#334155]">Our AI analyzes <strong>rating averages</strong>, <strong>trip volume</strong>, and <strong>review sentiment</strong> to classify drivers into tiers. Book with confidence.</p>
      </div>
      <div className="mb-5 flex gap-2 overflow-x-auto pb-1">
        {([['all', 'All', <Star key="a" size={15} />], ['Moto', 'Bikes', <Bike key="b" size={15} />], ['Taxi', 'Taxis', <CarFront key="c" size={15} />], ['Car', 'Cars', <CarFront key="d" size={15} />], ['coride', 'Co-rides', <Users key="e" size={15} />]] as const).map(([id, label, icon]) => (
          <button key={id} onClick={() => setFilter(id as typeof filter)} className={`flex items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-2 text-xs font-semibold transition ${filter === id ? 'border-[#047857] bg-[#047857] text-white' : 'border-[#E2E8F0] text-[#5B6B82] hover:border-[#CBD5E1]'}`}>
            {icon} {label}
          </button>
        ))}
      </div>
      {rankings.length === 0 ? (
        <Card><EmptyState icon={<Star size={24} />} title="No driver rankings yet" subtitle="Reviews will power the AI classification." /></Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {rankings.filter((d) => filter === 'all' || filter === 'coride' || d.vehicle_type === filter).map((d) => (
            <Card key={d.driver_name} className="p-5">
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-3">
                  <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#FACC15] text-lg font-bold text-[#0F172A]">{d.driver_name.charAt(0)}</div>
                  <div>
                    <p className="text-sm font-semibold">{d.driver_name}</p>
                    <div className="mt-0.5 flex items-center gap-1.5 text-xs text-[#5B6B82]"><Star size={12} className="text-[#F59E0B]" fill="currentColor" /> {d.avg_rating} · {d.total_trips} trips · <span className="flex items-center gap-0.5">{d.vehicle_type === 'Moto' ? <Bike size={11} /> : <CarFront size={11} />}{d.vehicle_type}</span></div>
                  </div>
                </div>
                <div className="text-right">
                  <span className={`inline-block rounded-full px-2.5 py-1 text-[11px] font-bold ${tierColors[d.tier] ?? 'bg-[#F1F5F9] text-[#5B6B82]'}`}>{d.tier}</span>
                  <p className="mt-1.5 font-display text-lg font-semibold text-[#047857]">{d.ai_score}</p>
                </div>
              </div>
              {d.best_comment && (
                <div className="mt-3 rounded-xl bg-[#F8FAFC] p-3 text-xs italic text-[#475569]">"{d.best_comment}"</div>
              )}
              <div className="mt-3 flex items-center justify-between border-t border-[#F1F5F9] pt-3">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#5B6B82]">AI sentiment: <span className="text-[#047857]">{d.sentiment}</span></span>
                <span className="text-[11px] text-[#5B6B82]">{d.review_count} reviews</span>
              </div>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}

