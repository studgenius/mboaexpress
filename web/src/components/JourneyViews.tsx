import { useState, useEffect, useRef } from 'react';
import { Bike, CarFront, ShieldCheck, Loader2, Smartphone, Banknote, Wallet, Star, X, CheckCircle2, MessageSquare, Users, Clock, Plus, AlertCircle, Send, Lock, Ban, RefreshCw, SearchX, MapPin, CreditCard } from 'lucide-react';
import { PushSwitch } from '@/components/CourierAlerts';
import { SendToRider } from '@/components/TripExtras';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { connectedMethods, operatorFor, startMobilePayment, waitForPayment } from '@/lib/payments';
import { CallButton, ShareTripButton } from '@/components/TripActions';
import { formatXaf, formatRelative, rideTypeLabel } from '@/lib/utils';
import { PageHeader, Card, EmptyState, Spinner, NumberStepper } from '@/components/ui';
import { DriverFace } from '@/components/DriverFace';
import type { RideRequest, RideReview, AiDriverRanking, RideMessage, Profile } from '@/lib/types';
import { LiveMap } from '@/components/LiveMap';
import { LogoMark } from '@/components/Logo';
import { useAssignedDriver } from '@/lib/live-map';
import { haversineKm } from '@/lib/geo';
import { RouteStops, RouteLine, shortRoute } from '@/components/RouteStops';
import { NoCurrentRide } from '@/components/NoCurrentRide';
import { TipPicker } from '@/components/TipPicker';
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

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

/** Progress from real distances: 0-30 % driver coming to you, 33 % at the pickup, 35-100 % the trip itself. */
function journeyProgress(phase: JourneyPhase, approachKm: number | null, approachStartKm: number | null, remainKm: number | null, totalKm: number | null): number {
  if (phase === 'searching') return 3;
  if (phase === 'accepted') return 5 + (approachKm != null && approachStartKm ? 25 * clamp01(1 - approachKm / approachStartKm) : 0);
  if (phase === 'arriving') return 33;
  if (phase === 'in_progress') return 35 + (remainKm != null && totalKm ? 63 * clamp01(1 - remainKm / totalKm) : 0);
  if (phase === 'completed') return 100;
  return 0;
}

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
  return <span className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-semibold ${s.cls}`}>{s.label}</span>;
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
      <span className="min-w-0"><span className="block text-sm font-semibold">{title}</span><span className="block text-xs text-[#64748B]">{sub}</span></span>
    </button>
  );
  return (
    <Card className="mb-5 p-5">
      <p className="font-display text-base font-semibold">{`Pay ${formatXaf(ride.fare)} to call a driver`}</p>
      <p className="mt-0.5 text-xs text-[#64748B]">Your card payment has not arrived. Choose how to continue.</p>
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
  const [showReview, setShowReview] = useState(false);
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewComment, setReviewComment] = useState('');
  const [reviewMsg, setReviewMsg] = useState('');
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

  useEffect(() => {
    const loadLatest = () => supabase.from('ride_requests').select('*').eq('user_id', user?.id).order('created_at', { ascending: false }).limit(1).then(({ data }) => {
      const found = (data as RideRequest[])?.[0] ?? null;
      // A finished ride stays on screen only until it is dismissed, or 15 minutes after it ended.
      const ended = found && ['completed', 'cancelled'].includes(found.status);
      const endedAt = new Date(found?.completed_at ?? found?.created_at ?? 0).getTime();
      const latest = ended && (rideDismissed(found.id) || Date.now() - endedAt > 15 * 60_000) ? null : found;
      setRide(latest);
      if (latest) setPhase(statusToPhase(latest.status));
      setLoading(false);
    });
    loadLatest();
    const channel = supabase.channel('active-ride').on('postgres_changes', { event: '*', schema: 'public', table: 'ride_requests', filter: `user_id=eq.${user?.id}` }, loadLatest).subscribe();
    const onFocus = () => loadLatest();
    window.addEventListener('focus', onFocus);
    return () => { supabase.removeChannel(channel); window.removeEventListener('focus', onFocus); };
  }, [user]);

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
  const trackDriver = Boolean(ride?.driver_id) && !['searching', 'completed', 'cancelled'].includes(ride?.status ?? '');
  const driverVehicle = useAssignedDriver(ride?.id, trackDriver);

  // Furthest distance seen while the driver comes to you: the start of the bar.
  const [approachStart, setApproachStart] = useState<{ ride: string; km: number } | null>(null);
  useEffect(() => {
    if (!ride || ride.status !== 'accepted' || !driverVehicle || ride.pickup_lat == null || ride.pickup_lng == null) return;
    const km = haversineKm(driverVehicle, { lat: ride.pickup_lat, lng: ride.pickup_lng });
    setApproachStart((s) => (s && s.ride === ride.id && s.km >= km ? s : { ride: ride.id, km }));
  }, [ride?.id, ride?.status, ride?.pickup_lat, ride?.pickup_lng, driverVehicle?.lat, driverVehicle?.lng]);

  const [tipHidden, setTipHidden] = useState(false);

  // When the trip ends (by the driver or automatically on arrival): payment, then review. Once per ride.
  const [showFinish, setShowFinish] = useState(false);
  useEffect(() => {
    if (!ride || ride.status !== 'completed' || !ride.driver_id) return;
    const key = `mboa.finish.${ride.id}`;
    try { if (sessionStorage.getItem(key)) return; } catch { /* storage unavailable */ }
    if (ride.completed_at && Date.now() - new Date(ride.completed_at).getTime() > 6 * 3600_000) return;
    supabase.from('ride_reviews').select('id').eq('ride_id', ride.id).limit(1).then(({ data }) => {
      if (data && data.length > 0) return;
      try { sessionStorage.setItem(key, '1'); } catch { /* storage unavailable */ }
      setShowFinish(true);
    });
  }, [ride?.id, ride?.status, ride?.driver_id, ride?.completed_at]);

  // Trip PIN: shown to the passenger until the driver starts the trip with it.
  const [tripPin, setTripPin] = useState<string | null>(null);
  const pinNeeded = trackDriver && ride?.status !== 'in_progress';
  useEffect(() => {
    if (!ride?.id || !pinNeeded) { setTripPin(null); return; }
    supabase.from('ride_pins').select('pin').eq('ride_id', ride.id).maybeSingle()
      .then(({ data }) => setTripPin((data as { pin: string } | null)?.pin ?? null));
  }, [ride?.id, pinNeeded, ride?.driver_id, ride?.status]);
  // When the driver arrives, the passenger is prompted once with the PIN (and a vibration).
  const [pinPromptSeen, setPinPromptSeen] = useState<string | null>(null);
  const showPinPrompt = Boolean(ride && tripPin && ride.status === 'arrived' && pinPromptSeen !== ride.id);
  useEffect(() => { if (showPinPrompt) navigator.vibrate?.([200, 100, 200]); }, [showPinPrompt]);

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

  const cancelRide = async (reason: string) => {
    if (!ride) return;
    setCancelBusy(true); setCancelError('');
    const { error } = await supabase.rpc('cancel_ride', { p_ride_id: ride.id, p_reason: reason });
    setCancelBusy(false);
    if (error) { setCancelError('Could not cancel your ride. Please try again.'); return; }
    const { data: after } = await supabase.from('ride_requests').select('*').eq('id', ride.id).maybeSingle();
    setRide((after as RideRequest | null) ?? { ...ride, status: 'cancelled' });
    void refreshProfile();
    setPhase('cancelled');
  };

  const submitReview = async () => {
    if (!ride) return;
    setReviewMsg('');
    const { error } = await supabase.from('ride_reviews').insert({
      ride_id: ride.id,
      driver_id: ride.driver_id,
      driver_name: ride.driver_name ?? 'Driver',
      reviewer_name: profile?.full_name?.split(' ')[0] ?? 'Passenger',
      rating: reviewRating,
      comment: reviewComment || null,
    });
    if (error) { setReviewMsg('Could not submit review'); return; }
    setReviewMsg('Thank you for your review!');
    window.setTimeout(() => { setShowReview(false); setReviewMsg(''); }, 1500);
  };

  const requestExtension = async () => {
    if (!ride || !user) return;
    const currentApproved = ride.approved_hours ?? 1;
    const requestedTotal = currentApproved + extensionHours;
    if (requestedTotal > 12) { setExtensionMsg(`You can only extend up to 12 hours per day. You currently have ${currentApproved}h approved.`); return; }
    setExtensionBusy(true); setExtensionMsg('');
    const { error } = await supabase.from('hourly_booking_extensions').insert({ ride_id: ride.id, customer_id: user.id, driver_id: ride.driver_id, requested_hours: extensionHours });
    if (error) { setExtensionBusy(false); setExtensionMsg('Could not request extension.'); return; }
    await supabase.from('ride_requests').update({ extension_requested_hours: extensionHours, extension_status: 'pending', extension_requested_at: new Date().toISOString() }).eq('id', ride.id);
    setExtensionBusy(false); setExtensionMsg(`Extension request sent. Driver will accept or decline the extra ${extensionHours}h.`);
  };

  const dismiss = () => { if (ride) dismissRide(ride.id); setShowFinish(false); setRide(null); };

  if (loading) return <Spinner />;
  if (!ride) return <NoCurrentRide onNavigate={(v) => onNavigate?.(v)} />;

  if (phase === 'cancelled') {
    return (
      <>
        <PageHeader title="Active ride" subtitle="Track your driver in real time." />
        <Card className="p-8">
          <div className="mx-auto flex max-w-md flex-col items-center text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[#FEF2F2] text-[#DC2626]"><Ban size={26} /></div>
            <h2 className="mt-4 font-display text-xl font-semibold text-[#0F172A]">Ride cancelled</h2>
            <div className="mt-1.5 max-w-full"><RouteLine pickup={ride.pickup} destination={ride.destination} muted /></div>
            <p className="mt-3 text-xs text-[#94A3B8]">{ride.cancellation_reason === 'No driver was available' ? 'No driver was available this time.' : ride.cancellation_reason === 'Passenger did not come' ? 'Your driver waited at the pickup, then had to leave.' : 'You can book another ride whenever you are ready.'}{ride.payment_status === 'refunded' ? ` ${formatXaf(ride.fare)} is back in your wallet.` : ''}</p>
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
  const driverName = ride.driver_name ?? (unpaid ? 'Your driver comes next' : 'Finding driver...');
  const driverInitial = ride.driver_name?.charAt(0).toUpperCase() ?? '?';
  const driverAssigned = Boolean(ride.driver_id) && ride.status !== 'searching';
  const pickupPoint = ride.pickup_lat != null && ride.pickup_lng != null ? { lat: ride.pickup_lat, lng: ride.pickup_lng } : null;
  const destPoint = ride.destination_lat != null && ride.destination_lng != null ? { lat: ride.destination_lat, lng: ride.destination_lng } : null;
  const approachKm = driverVehicle && pickupPoint ? haversineKm(driverVehicle, pickupPoint) : null;
  const remainKm = driverVehicle && destPoint ? haversineKm(driverVehicle, destPoint) : null;
  const totalKm = pickupPoint && destPoint ? haversineKm(pickupPoint, destPoint) : null;
  const progress = journeyProgress(phase, approachKm, approachStart?.ride === ride.id ? approachStart.km : null, remainKm, totalKm);
  const roadKm = (km: number) => km * 1.35;
  const etaMin = (km: number) => Math.max(1, Math.round(roadKm(km) / 0.33));
  const driverEtaText = phase === 'in_progress'
    ? (remainKm == null ? null : `~${etaMin(remainKm)} min to destination · arrive about ${new Date(Date.now() + etaMin(remainKm) * 60_000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · ${roadKm(remainKm).toFixed(1)} km`)
    : phase === 'arriving' ? 'Your driver is here'
    : approachKm == null ? null : `Driver ~${etaMin(approachKm)} min away · ${roadKm(approachKm).toFixed(1)} km`;
  const middleLabel = phase === 'accepted' ? 'Driver en route' : phase === 'arriving' ? 'At pickup' : phase === 'completed' ? 'Arrived' : 'In trip';
  const noDriver = !unpaid && phase === 'searching' && searchSecs >= NO_DRIVER_SECS;

  return (
    <>
      <PageHeader title="Active ride" subtitle="Track your driver's journey in real time." />
      {['searching', 'accepted'].includes(ride.status) && <PushSwitch quiet why="We tell you when a driver accepts and when they are at your door, even with the app closed." />}
      {unpaid && <PayAnotherWay ride={ride} balance={profile?.wallet_balance ?? 0} onChange={async () => { const { data } = await supabase.from('ride_requests').select('*').eq('id', ride.id).maybeSingle(); if (data) setRide(data as RideRequest); setKeepLookingKey((k) => k + 1); void refreshProfile(); }} />}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[1.4fr_1fr]">
        <Card className="overflow-hidden">
          <div className="relative isolate h-[400px] overflow-hidden">
            <LiveMap
              pickup={pickupPoint}
              destination={destPoint}
              vehicles={driverVehicle ? [driverVehicle] : []}
            />
            {driverEtaText && (
              <div className="absolute left-3 top-3 z-[500] flex items-center gap-2 rounded-full bg-[#0F172A]/90 px-3 py-1.5 text-[11px] font-semibold text-white shadow-card backdrop-blur">
                {driverVehicle?.kind === 'moto' ? <Bike size={14} className="text-[#FACC15]" /> : <CarFront size={14} className="text-[#FACC15]" />}
                {driverEtaText}
              </div>
            )}
            {phase === 'searching' && !noDriver && !unpaid && (
              <div className="absolute inset-0 z-[500] flex items-center justify-center bg-white/40 backdrop-blur-[1px]">
                <div className="flex flex-col items-center gap-2 rounded-2xl bg-[#0F172A] px-6 py-5 text-white shadow-card">
                  <LogoMark size={84} mode="loop" tone="dark" title="Finding your driver" />
                  <p className="text-sm font-semibold">Finding your driver…</p>
                </div>
              </div>
            )}
            {!driverVehicle && driverAssigned && (
              <div className="absolute left-3 top-3 z-[500] rounded-full bg-white/95 px-3 py-1.5 text-[11px] font-semibold text-[#64748B] shadow-card">Waiting for the driver's location…</div>
            )}
            <div className="absolute bottom-3 left-3 z-[500] flex gap-3 rounded-xl bg-white/95 px-3 py-2 text-[10px] font-medium text-[#475569] shadow-card backdrop-blur">
              <span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-full bg-[#047857]" /> Pickup</span>
              <span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-full bg-[#F97316]" /> Destination</span>
              {driverVehicle && <span className="flex items-center gap-1.5"><CarFront size={11} className="text-[#047857]" /> Your driver</span>}
            </div>
          </div>
          <div className="p-5">
            {noDriver ? (
              <div className="flex items-start gap-3 rounded-xl border border-[#f0d8a8] bg-[#FFFBEB] p-3.5" role="status" aria-live="polite">
                <SearchX size={18} className="mt-0.5 shrink-0 text-[#B45309]" />
                <div>
                  <p className="text-sm font-semibold text-[#8a6d1f]">Still looking for your driver</p>
                  <p className="mt-0.5 text-xs text-[#a07f2a]">No one nearby has accepted yet, so we are asking drivers further away. You can close the app: we tell you when one accepts. After 20 minutes the request is cancelled and anything you paid goes back to your wallet.</p>
                </div>
              </div>
            ) : (
              <>
                <div className="mb-4 flex items-center gap-2 text-sm font-semibold text-[#047857]" role="status" aria-live="polite">
                  {phase === 'completed' ? <CheckCircle2 size={18} /> : unpaid ? <Clock size={18} className="text-[#B45309]" /> : <LogoMark size={24} mode="loop" tone="light" title="" />}
                  {unpaid ? <span className="text-[#B45309]">Waiting for your payment</span> : phaseLabels[phase]}{phase === 'searching' && !unpaid && searchSecs > 0 ? ` (${searchSecs}s)` : ''}
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-[#F1F5F9]">
                  <div className="h-full rounded-full bg-gradient-to-r from-[#047857] to-[#10B981] transition-all duration-1000" style={{ width: `${progress}%` }} />
                </div>
                <div className="mt-2 flex justify-between text-[10px] text-[#94A3B8]">
                  <span>Pickup</span><span>{middleLabel}{phase === 'in_progress' || phase === 'accepted' ? ` · ${Math.round(progress)}%` : ''}</span><span>Destination</span>
                </div>
                {phase === 'in_progress' && remainKm != null && remainKm < 1.2 && !tipHidden && ride.driver_id && (
                  <div className="relative mt-4">
                    <TipPicker rideId={ride.id} fare={ride.fare} driverName={driverName} />
                    <button onClick={() => setTipHidden(true)} className="absolute right-3 top-3 text-[11px] font-semibold text-[#94A3B8] hover:text-[#475569]">Not now</button>
                  </div>
                )}
                {phase === 'arriving' && (
                  <div className="mt-4 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] p-3.5" role="status" aria-live="polite">
                    <p className="text-sm font-semibold text-[#065F46]">{ride.driver_name?.split(' ')[0] ?? 'Your driver'} is waiting at the pickup{ride.arrived_at ? ` since ${new Date(ride.arrived_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}.</p>
                    <p className="mt-0.5 text-xs text-[#047857]">Check the plate{driverProfile?.vehicle_plate ? ` ${driverProfile.vehicle_plate}` : ''} before you get in, then give your trip PIN.</p>
                  </div>
                )}
                {phase === 'completed' && (
                  <p className="mt-3 text-xs text-[#64748B]">{ride.completed_by === 'auto' ? 'Completed automatically when the car reached your destination' : 'Completed by your driver'}{ride.completed_at ? ` at ${new Date(ride.completed_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}.</p>
                )}
              </>
            )}
            {(phase === 'searching' || phase === 'accepted' || phase === 'arriving') && (
              <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                {noDriver && (
                  <button onClick={() => setKeepLookingKey((k) => k + 1)} className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#E2E8F0] py-2.5 text-xs font-semibold text-[#334155] transition hover:bg-[#F8FAFC]"><RefreshCw size={14} /> Keep looking</button>
                )}
                <button onClick={() => cancelRide(noDriver ? 'no_driver_found' : 'customer_cancelled')} disabled={cancelBusy} className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] py-2.5 text-xs font-semibold text-[#DC2626] transition hover:bg-[#FEF2F2] disabled:opacity-60"><Ban size={14} /> {cancelBusy ? 'Cancelling…' : 'Cancel ride'}</button>
              </div>
            )}
            {cancelError && <p className="mt-2 text-xs text-[#DC2626]">{cancelError}</p>}
          </div>
        </Card>

        <div className="space-y-4">
          {showPinPrompt && ride && tripPin && (
            <div role="dialog" aria-modal="true" aria-labelledby="pin-prompt-title" className="fixed inset-0 z-[2000] flex items-end justify-center bg-[#0F172A]/60 p-4 sm:items-center">
              <div className="w-full max-w-sm rounded-3xl bg-white p-6 text-center shadow-2xl">
                <DriverFace driverId={ride.driver_id} name={ride.driver_name} size={88} className="mx-auto" />
                <h2 id="pin-prompt-title" className="mt-3 font-display text-xl font-semibold">{ride.driver_name?.split(' ')[0] ?? 'Your driver'} has arrived</h2>
                <p className="mt-1 text-sm text-[#475569]">Check the plate{driverProfile?.vehicle_plate ? ` ${driverProfile.vehicle_plate}` : ''} and the driver's face, then say this PIN out loud. The driver types it to start the trip.</p>
                <div className="mt-4 flex gap-2" aria-label={`Trip PIN ${tripPin.split('').join(' ')}`}>
                  {tripPin.split('').map((d, i) => <span key={i} className="flex h-16 flex-1 items-center justify-center rounded-xl bg-[#0F172A] font-display text-4xl font-bold text-[#FACC15]">{d}</span>)}
                </div>
                <p className="mt-3 text-[11px] text-[#64748B]">Wrong car or driver? Do not give the PIN. Cancel and contact support.</p>
                <button onClick={() => setPinPromptSeen(ride.id)} className="mt-4 w-full rounded-xl bg-[#047857] py-3 text-sm font-semibold text-white">I've checked, the PIN is given</button>
              </div>
            </div>
          )}
          {ride.rider_name && ride.rider_phone && ride.status !== 'in_progress' && <SendToRider name={ride.rider_name} phone={ride.rider_phone} pin={tripPin} driver={ride.driver_name ?? null} plate={driverProfile?.vehicle_plate ?? null} pickup={ride.pickup} />}
          {pinNeeded && tripPin && (
            <div className="rounded-2xl bg-[#0F172A] p-5 text-white shadow-card">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-[#94A3B8]">Your trip PIN</p>
                  <p className="mt-0.5 text-[11px] text-[#CBD5E1]">Give it to the driver only after checking the plate.</p>
                </div>
                <Lock size={18} className="shrink-0 text-[#FACC15]" />
              </div>
              <div className="mt-4 flex gap-2" aria-label={`Trip PIN ${tripPin.split('').join(' ')}`}>
                {tripPin.split('').map((d, i) => (
                  <span key={i} className="flex h-14 flex-1 items-center justify-center rounded-xl bg-white/10 font-display text-3xl font-bold text-[#FACC15] ring-1 ring-white/15">{d}</span>
                ))}
              </div>
              <p className="mt-3 text-[11px] text-[#94A3B8]">The trip cannot start without it. Never send it by message or to anyone else.</p>
            </div>
          )}
          <Card className="p-5">
            <div className="flex items-center gap-4">
              <DriverFace driverId={driverAssigned ? ride.driver_id : null} name={driverAssigned ? driverName : driverInitial} size={64} />
              <div className="flex-1">
                <p className="text-base font-semibold">{driverName}</p>
                <p className="mt-0.5 text-xs text-[#64748B]">{rideTypeLabel(ride.vehicle_type, ride.service_type)} · <span>{(ride.payment_method ?? '').replace(/ \(.*\)$/, '')}</span></p>
                {driverAssigned && driverProfile ? (
                  <div className="mt-1 flex items-center gap-1 text-xs text-[#64748B]"><Star size={12} className="text-[#F59E0B]" fill="currentColor" /> {driverProfile.rating?.toFixed(1) ?? '5.0'} · {driverProfile.total_trips ?? 0} trips</div>
                ) : (
                  <div className="mt-1 flex items-center gap-1 text-xs text-[#94A3B8]"><Lock size={11} /> Contact unlocked once a driver accepts</div>
                )}
              </div>
            </div>
            {driverAssigned && driverProfile && (
              <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl bg-[#F8FAFC] p-3 text-xs">
                <div><span className="block text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">Vehicle</span><span className="mt-0.5 block font-semibold text-[#334155]">{driverProfile.vehicle_type ?? ride.vehicle_type}</span></div>
                <div><span className="block text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">Plate</span><span className="mt-0.5 block font-semibold text-[#334155]">{driverProfile.vehicle_plate ?? '—'}</span></div>
                <div><span className="block text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">Status</span><span className="mt-0.5 block font-semibold text-[#047857]">{driverProfile.is_online ? 'Online' : 'Offline'}</span></div>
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
              <RouteStops pickup={ride.pickup} destination={ride.destination} className="pb-1" />
              <div className="flex items-center justify-between"><span className="text-[#64748B]">Fare</span><span className="font-semibold">{formatXaf(ride.fare)}</span></div>
              <div className="flex items-start justify-between gap-4"><span className="shrink-0 text-[#64748B]">Payment</span><span className="flex min-w-0 flex-col items-end gap-1 text-right font-semibold sm:flex-row sm:items-center sm:gap-2"><span>{(ride.payment_method ?? '').replace(/ \(.*\)$/, '')}</span><PaymentStatusChip status={ride.payment_status} /></span></div>
              {Boolean(ride.luggage_count) && <div className="flex items-center justify-between"><span className="text-[#64748B]">Luggage</span><span className="font-semibold">{ride.luggage_count} suitcase{ride.luggage_count === 1 ? '' : 's'}</span></div>}
              <div className="flex items-center justify-between"><span className="text-[#64748B]">Booked</span><span className="font-semibold">{formatRelative(ride.created_at)}</span></div>
            </div>
            <div className="mt-4 flex items-center gap-2 rounded-xl bg-[#FEF9C3] p-3 text-[11px] text-[#854D0E]">
              <ShieldCheck size={15} className="shrink-0 text-[#854D0E]" /> Your trip is protected with MboaExpress Safety. SOS available anytime.
            </div>
          </Card>
          {ride.booking_mode === 'hourly' && phase !== 'completed' && (
            <Card className="p-5">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#047857]"><Clock size={16} /> Hourly booking controls</div>
              <p className="mt-1 text-xs text-[#64748B]">Approved duration: <strong className="text-[#334155]">{ride.approved_hours ?? ride.requested_hours ?? 1}h</strong>. You can request more time up to 12h per day.</p>
              <div className="mt-3 space-y-3">
                <NumberStepper inline label="Extra time" icon={<Clock size={16} />} value={extensionHours} min={1} max={Math.max(1, 12 - (ride.approved_hours ?? ride.requested_hours ?? 1))} onChange={setExtensionHours} unit={(n) => `+${n} h`} />
                <button onClick={requestExtension} disabled={extensionBusy || ride.extension_status === 'pending'} className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#047857] py-2.5 text-sm font-semibold text-white hover:bg-[#065F46] disabled:opacity-60"><Plus size={15} /> {ride.extension_status === 'pending' ? 'Waiting for the driver' : `Ask for ${extensionHours} more hour${extensionHours > 1 ? 's' : ''}`}</button>
              </div>
              {ride.extension_status === 'accepted' && <div className="mt-3 flex items-center gap-2 rounded-lg bg-[#D1FAE5] px-3 py-2 text-[11px] font-semibold text-[#065F46]"><CheckCircle2 size={14} /> Driver accepted your extension. New total: {(ride.approved_hours ?? 1) + (ride.extension_requested_hours ?? 0)}h.</div>}
              {ride.extension_status === 'declined' && <div className="mt-3 flex items-center gap-2 rounded-lg bg-[#FFF7ED] px-3 py-2 text-[11px] font-semibold text-[#C2410C]"><AlertCircle size={14} /> Driver declined the extension request.</div>}
              {extensionMsg && <p className="mt-3 text-[11px] text-[#475569]">{extensionMsg}</p>}
            </Card>
          )}
          {phase === 'completed' && !showReview && (
            <div className="grid grid-cols-2 gap-2">
              <button onClick={() => setShowReview(true)} className="flex items-center justify-center gap-2 rounded-xl bg-[#0F172A] py-3.5 text-sm font-semibold text-white hover:bg-[#1E293B]">
                <MessageSquare size={17} /> Rate your driver
              </button>
              <button onClick={dismiss} className="rounded-xl border border-[#E2E8F0] py-3.5 text-sm font-semibold text-[#334155] hover:bg-[#F8FAFC]">Done</button>
            </div>
          )}
        </div>
      </div>

      {showReview && (
        <ReviewModal
          driverName={driverName}
          rating={reviewRating}
          setRating={setReviewRating}
          comment={reviewComment}
          setComment={setReviewComment}
          msg={reviewMsg}
          onSubmit={submitReview}
          onClose={() => setShowReview(false)}
        />
      )}

      {showFinish && (
        <FinishTripModal ride={ride} driverName={driverName} onClose={dismiss} onBookAgain={() => { dismiss(); onNavigate?.('book'); }} />
      )}

      {showMessages && ride && (
        <MessageModal rideId={ride.id} driverName={driverName} onClose={() => setShowMessages(false)} />
      )}
    </>
  );
}

function ReviewModal({ driverName, rating, setRating, comment, setComment, msg, onSubmit, onClose }: {
  driverName: string; rating: number; setRating: (n: number) => void; comment: string; setComment: (s: string) => void; msg: string; onSubmit: () => void; onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-[1100] flex items-end justify-center bg-[#0F172A]/50 backdrop-blur-sm sm:items-center sm:p-5">
      <div className="w-full max-w-lg rounded-t-3xl bg-white p-6 shadow-2xl sm:rounded-3xl">
        <div className="mb-6 flex items-start justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#047857]">Rate your ride</p>
            <h2 className="mt-1 font-display text-2xl font-semibold tracking-tight">How was your trip with {driverName}?</h2>
          </div>
          <button onClick={onClose} className="rounded-full bg-[#F1F5F9] p-2 text-[#475569] hover:bg-[#E2E8F0]"><X size={18} /></button>
        </div>
        <div className="mb-5 flex justify-center gap-2">
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} onClick={() => setRating(n)} className="transition hover:scale-110">
              <Star size={36} className={n <= rating ? 'text-[#F59E0B]' : 'text-[#E2E8F0]'} fill={n <= rating ? 'currentColor' : 'none'} />
            </button>
          ))}
        </div>
        <textarea
          value={comment} onChange={(e) => setComment(e.target.value)}
          placeholder="Leave a comment (optional)..."
          rows={3}
          className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-sm outline-none transition focus:border-[#047857]"
        />
        <button onClick={onSubmit} className="mt-4 w-full rounded-xl bg-[#0F172A] py-3.5 text-sm font-semibold text-white hover:bg-[#1E293B]">
          {msg || 'Submit review'}
        </button>
      </div>
    </div>
  );
}

function MessageModal({ rideId, driverName, onClose }: { rideId: string; driverName: string; onClose: () => void }) {
  const { user } = useAuth();
  const [messages, setMessages] = useState<RideMessage[]>([]);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const load = () => supabase.from('ride_messages').select('*').eq('ride_id', rideId).order('created_at', { ascending: true }).then(({ data }) => {
      setMessages((data as RideMessage[]) ?? []);
    });
    load();
    const channel = supabase.channel(`ride-messages-${rideId}`).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'ride_messages', filter: `ride_id=eq.${rideId}` }, load).subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [rideId]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages]);

  const send = async () => {
    if (!body.trim() || !user) return;
    setBusy(true); setError('');
    const { error } = await supabase.from('ride_messages').insert({ ride_id: rideId, sender_id: user.id, sender_role: 'customer', body: body.trim() });
    if (error) { setError('Could not send message.'); setBusy(false); return; }
    setBody(''); setBusy(false);
  };

  return (
    <div className="fixed inset-0 z-[1100] flex items-end justify-center bg-[#0F172A]/50 backdrop-blur-sm sm:items-center sm:p-5">
      <div className="flex h-[80vh] w-full max-w-lg flex-col rounded-t-3xl bg-white shadow-2xl sm:h-[70vh] sm:rounded-3xl">
        <div className="flex items-center justify-between border-b border-[#F1F5F9] p-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#FACC15] text-sm font-bold text-[#0F172A]">{driverName.charAt(0)}</div>
            <div>
              <p className="text-sm font-semibold">Message {driverName}</p>
              <p className="text-[11px] text-[#64748B]">Your driver can reply in real time</p>
            </div>
          </div>
          <button onClick={onClose} className="rounded-full bg-[#F1F5F9] p-2 text-[#475569] hover:bg-[#E2E8F0]"><X size={18} /></button>
        </div>
        <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto p-4">
          {messages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-center">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F8FAFC] text-[#94A3B8]"><MessageSquare size={22} /></div>
              <p className="text-sm font-semibold text-[#334155]">No messages yet</p>
              <p className="mt-1 text-xs text-[#94A3B8]">Say hello to your driver.</p>
            </div>
          ) : messages.map((msg) => {
            const mine = msg.sender_id === user?.id;
            if (msg.body.startsWith('[Automatic]')) {
              return (
                <div key={msg.id} className="flex justify-center">
                  <p className="max-w-[85%] rounded-xl bg-[#FFFBEB] px-3 py-2 text-center text-[11px] text-[#854D0E] ring-1 ring-[#FDE68A]">{msg.body.replace('[Automatic] ', '')}<span className="ml-1 text-[#B45309]">· {new Date(msg.created_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</span></p>
                </div>
              );
            }
            return (
              <div key={msg.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[75%] rounded-2xl px-3.5 py-2.5 text-sm ${mine ? 'bg-[#047857] text-white' : 'bg-[#F1F5F9] text-[#0F172A]'}`}>
                  <p className="whitespace-pre-wrap break-words">{msg.body}</p>
                  <p className={`mt-1 text-[10px] ${mine ? 'text-[#CBD5E1]' : 'text-[#94A3B8]'}`}>{new Date(msg.created_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</p>
                </div>
              </div>
            );
          })}
        </div>
        {error && <p className="px-4 pb-2 text-xs text-red-600">{error}</p>}
        <div className="flex items-center gap-2 border-t border-[#F1F5F9] p-3">
          <input value={body} onChange={(e) => setBody(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') send(); }} placeholder="Type a message..." className="flex-1 rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-2.5 text-sm outline-none focus:border-[#047857]" />
          <button onClick={send} disabled={busy || !body.trim()} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#047857] text-white transition hover:bg-[#065F46] disabled:opacity-50"><Send size={17} /></button>
        </div>
      </div>
    </div>
  );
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
          <button key={id} onClick={() => setFilter(id as typeof filter)} className={`flex items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-2 text-xs font-semibold transition ${filter === id ? 'border-[#047857] bg-[#047857] text-white' : 'border-[#E2E8F0] text-[#64748B] hover:border-[#CBD5E1]'}`}>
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
                    <div className="mt-0.5 flex items-center gap-1.5 text-xs text-[#64748B]"><Star size={12} className="text-[#F59E0B]" fill="currentColor" /> {d.avg_rating} · {d.total_trips} trips · <span className="flex items-center gap-0.5">{d.vehicle_type === 'Moto' ? <Bike size={11} /> : <CarFront size={11} />}{d.vehicle_type}</span></div>
                  </div>
                </div>
                <div className="text-right">
                  <span className={`inline-block rounded-full px-2.5 py-1 text-[10px] font-bold ${tierColors[d.tier] ?? 'bg-[#F1F5F9] text-[#64748B]'}`}>{d.tier}</span>
                  <p className="mt-1.5 font-display text-lg font-semibold text-[#047857]">{d.ai_score}</p>
                </div>
              </div>
              {d.best_comment && (
                <div className="mt-3 rounded-xl bg-[#F8FAFC] p-3 text-xs italic text-[#475569]">"{d.best_comment}"</div>
              )}
              <div className="mt-3 flex items-center justify-between border-t border-[#F1F5F9] pt-3">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">AI sentiment: <span className="text-[#047857]">{d.sentiment}</span></span>
                <span className="text-[10px] text-[#94A3B8]">{d.review_count} reviews</span>
              </div>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}

/** End of trip: pay (if still due), then rate. Follows the ride live, so a cash
 *  confirmation by the driver or a mobile-money success shows at once. */
export function FinishTripModal({ ride, driverName, onClose, onBookAgain, startAt = 'pay' }: { ride: RideRequest; driverName: string; onClose: () => void; onBookAgain: () => void; startAt?: 'pay' | 'review' }) {
  const { user, profile } = useAuth();
  const [step, setStep] = useState<'pay' | 'review' | 'done'>(startAt);
  const [paid, setPaid] = useState(ride.payment_status === 'paid');
  const [phone, setPhone] = useState(profile?.phone ?? '');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [showTip, setShowTip] = useState(false);
  const first = driverName.split(' ')[0];
  const operator = operatorFor(ride.payment_method ?? '');
  const isCash = /cash/i.test(ride.payment_method ?? '');
  useEffect(() => { if (ride.payment_status === 'paid') setPaid(true); }, [ride.payment_status]);

  const payNow = async () => {
    if (!operator) return;
    setBusy(true); setNote('');
    try {
      const started = await startMobilePayment({ purpose: 'ride', operator, phone, ride_id: ride.id });
      if (started.action?.type === 'redirect') { window.location.assign(started.action.url); return; }
      setNote(started.action?.type === 'approve_on_phone' && started.action.ussdCode ? `Approve on your phone (or dial ${started.action.ussdCode}).` : 'Approve the payment on your phone.');
      const state = started.state === 'success' ? 'success' : await waitForPayment(started.reference);
      if (state === 'success') { setPaid(true); setNote(''); } else setNote(state === 'failed' ? 'The payment did not go through. Try again or pay in cash.' : 'Still waiting for the payment. You can continue; it will update by itself.');
    } catch (e) {
      setNote((e as Error).message || 'Could not start the payment.');
    }
    setBusy(false);
  };

  const submit = async () => {
    setBusy(true); setNote('');
    const { error } = await supabase.from('ride_reviews').insert({
      ride_id: ride.id, driver_id: ride.driver_id, driver_name: ride.driver_name ?? 'Driver',
      reviewer_name: profile?.full_name?.split(' ')[0] ?? 'Passenger', rating, comment: comment.trim() || null,
    });
    setBusy(false);
    if (error) { setNote('Could not save your review.'); return; }
    setStep('done');
  };

  return (
    <div className="fixed inset-0 z-[1100] flex items-end justify-center bg-[#0F172A]/50 backdrop-blur-sm sm:items-center sm:p-5" role="dialog" aria-modal="true" aria-label="Trip completed">
      <div className="w-full max-w-md overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl">
        <div className="relative bg-gradient-to-br from-[#047857] to-[#065F46] px-6 pb-5 pt-6 text-white">
          <button onClick={onClose} className="absolute right-4 top-4 rounded-full bg-white/10 p-2 hover:bg-white/20" aria-label="Close"><X size={16} /></button>
          <CheckCircle2 size={28} className="text-[#FACC15]" />
          <h2 className="mt-2 font-display text-2xl font-semibold">You have arrived</h2>
          <p className="mt-0.5 text-sm text-[#D1FAE5]">{ride.destination.split(',')[0]} · {formatXaf(ride.fare)}</p>
          <div className="mt-4 flex gap-1.5" aria-hidden="true">
            {(['pay', 'review', 'done'] as const).map((s, i) => <span key={s} className={`h-1 flex-1 rounded-full ${i <= ['pay', 'review', 'done'].indexOf(step) ? 'bg-[#FACC15]' : 'bg-white/25'}`} />)}
          </div>
        </div>

        <div className="p-6">
          {step === 'pay' && (
            <>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#047857]">1 · Payment</p>
              {paid ? (
                <div className="mt-3 flex items-center gap-3 rounded-2xl bg-[#F0FDF4] p-4 ring-1 ring-[#BBF7D0]">
                  <CheckCircle2 size={22} className="shrink-0 text-[#047857]" />
                  <p className="text-sm font-semibold text-[#065F46]">{formatXaf(ride.fare)} paid{isCash ? ` in cash, confirmed by ${first}` : ` with ${ride.payment_method}`}.</p>
                </div>
              ) : isCash ? (
                <div className="mt-3 rounded-2xl bg-[#FFFBEB] p-4 ring-1 ring-[#FDE68A]">
                  <p className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]"><Banknote size={18} className="text-[#B45309]" /> Please pay {formatXaf(ride.fare)} in cash to {first}.</p>
                  <p className="mt-1.5 flex items-center gap-1.5 text-xs text-[#854D0E]"><Loader2 size={12} className="animate-spin" /> Waiting for {first} to confirm the cash.</p>
                </div>
              ) : operator ? (
                <div className="mt-3 space-y-3">
                  <p className="flex items-center gap-2 text-sm font-semibold"><Smartphone size={18} className="text-[#B45309]" /> Pay {formatXaf(ride.fare)} with {ride.payment_method}</p>
                  <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="Mobile money number" className="w-full rounded-xl border border-[#E2E8F0] p-3 text-sm outline-none focus:border-[#047857]" />
                  <button onClick={payNow} disabled={busy || phone.replace(/\D/g, '').length < 9} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#0F172A] py-3 text-sm font-semibold text-white disabled:opacity-50">{busy ? <Loader2 size={16} className="animate-spin" /> : <Wallet size={16} />} Pay now</button>
                </div>
              ) : (
                <p className="mt-3 rounded-2xl bg-[#F8FAFC] p-4 text-sm text-[#334155]">Payment: {ride.payment_method}. {ride.payment_status === 'pending' ? 'Waiting for confirmation.' : ''}</p>
              )}
              {note && <p role="status" className="mt-3 text-xs text-[#475569]">{note}</p>}
              <button onClick={() => { setNote(''); setStep('review'); }} className="mt-5 w-full rounded-xl bg-[#047857] py-3.5 text-sm font-semibold text-white hover:bg-[#065F46]">
                {paid ? 'Continue' : isCash ? "I've paid · continue" : 'Continue'}
              </button>
            </>
          )}

          {step === 'review' && (
            <>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#047857]">2 · Rate {first}</p>
              <div className="my-4 flex justify-center gap-2">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button key={n} onClick={() => setRating(n)} className="transition hover:scale-110" aria-label={`${n} star${n > 1 ? 's' : ''}`}>
                    <Star size={36} className={n <= rating ? 'text-[#F59E0B]' : 'text-[#E2E8F0]'} fill={n <= rating ? 'currentColor' : 'none'} />
                  </button>
                ))}
              </div>
              <textarea value={comment} onChange={(e) => setComment(e.target.value.slice(0, 500))} rows={3} placeholder={rating <= 2 ? 'What went wrong? (optional, helps us act)' : 'What went well? (optional)'} className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-sm outline-none focus:border-[#047857]" />
              {rating >= 4 || showTip ? (
                <div className="mt-4"><TipPicker rideId={ride.id} fare={ride.fare} driverName={driverName} rating={rating} variant="inline" /></div>
              ) : rating === 3 ? (
                <button onClick={() => setShowTip(true)} className="mt-3 text-xs font-semibold text-[#047857] hover:underline">Add a tip anyway</button>
              ) : null}
              {note && <p className="mt-2 text-xs text-[#DC2626]">{note}</p>}
              <div className="mt-4 grid grid-cols-[1fr_2fr] gap-2">
                <button onClick={onClose} className="rounded-xl border border-[#E2E8F0] py-3 text-sm font-semibold text-[#475569]">Later</button>
                <button onClick={submit} disabled={busy} className="flex items-center justify-center gap-2 rounded-xl bg-[#0F172A] py-3 text-sm font-semibold text-white disabled:opacity-60">{busy && <Loader2 size={16} className="animate-spin" />} Send review</button>
              </div>
            </>
          )}

          {step === 'done' && (
            <div className="text-center">
              <p className="font-display text-xl font-semibold">Thank you!</p>
              <p className="mt-1 text-sm text-[#64748B]">Your review helps keep MboaExpress safe and reliable.</p>
              <div className="mt-5 grid grid-cols-2 gap-2">
                <button onClick={onClose} className="rounded-xl border border-[#E2E8F0] py-3 text-sm font-semibold text-[#475569]">Close</button>
                <button onClick={onBookAgain} className="rounded-xl bg-[#047857] py-3 text-sm font-semibold text-white">Book another ride</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
