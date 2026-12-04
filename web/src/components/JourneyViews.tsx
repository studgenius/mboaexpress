import { useState, useEffect, useRef } from 'react';
import { Navigation, Bike, CarFront, Phone, Share2, ShieldCheck, Star, X, CheckCircle2, MessageSquare, Users, Clock, Plus, AlertCircle, Send, Lock, Ban, RefreshCw, SearchX } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { operatorFor, waitForPayment } from '@/lib/payments';
import { formatXaf, formatRelative, rideTypeLabel } from '@/lib/utils';
import { PageHeader, Card, EmptyState, Spinner } from '@/components/ui';
import type { RideRequest, RideReview, AiDriverRanking, RideMessage, Profile } from '@/lib/types';
import { LiveMap } from '@/components/LiveMap';
import { LogoMark } from '@/components/Logo';
import { useAssignedDriver } from '@/lib/live-map';
import { haversineKm } from '@/lib/geo';
import { RouteStops, RouteLine, shortRoute } from '@/components/RouteStops';

type JourneyPhase = 'searching' | 'accepted' | 'arriving' | 'in_progress' | 'completed' | 'cancelled';

const NO_DRIVER_SECS = 75;

const phaseLabels: Record<JourneyPhase, string> = {
  searching: 'Finding your driver...',
  accepted: 'Driver assigned — on the way to you',
  arriving: 'Driver is arriving at your pickup',
  in_progress: 'On the way to your destination',
  completed: 'Trip completed',
  cancelled: 'Trip cancelled',
};

const phaseProgress: Record<JourneyPhase, number> = {
  searching: 0,
  accepted: 20,
  arriving: 40,
  in_progress: 70,
  completed: 100,
  cancelled: 0,
};

function statusToPhase(status: string): JourneyPhase {
  if (status === 'searching') return 'searching';
  if (status === 'accepted') return 'accepted';
  if (status === 'arriving' || status === 'driver_arrived') return 'arriving';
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
  return <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${s.cls}`}>{s.label}</span>;
}

export function ActiveJourney({ onNavigate }: { onNavigate?: (view: string) => void }) {
  const { user } = useAuth();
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
      const latest = (data as RideRequest[])?.[0] ?? null;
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

  // Trip PIN: shown to the passenger until the driver starts the trip with it.
  const [tripPin, setTripPin] = useState<string | null>(null);
  const pinNeeded = trackDriver && ride?.status !== 'in_progress';
  useEffect(() => {
    if (!ride?.id || !pinNeeded) { setTripPin(null); return; }
    supabase.from('ride_pins').select('pin').eq('ride_id', ride.id).maybeSingle()
      .then(({ data }) => setTripPin((data as { pin: string } | null)?.pin ?? null));
  }, [ride?.id, pinNeeded]);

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
    setRide({ ...ride, status: 'cancelled' });
    setPhase('cancelled');
  };

  const submitReview = async () => {
    if (!ride) return;
    setReviewMsg('');
    const { error } = await supabase.from('ride_reviews').insert({
      ride_id: ride.id,
      driver_id: ride.driver_id,
      driver_name: ride.driver_name ?? 'Driver',
      reviewer_name: user?.email ?? 'Passenger',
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

  if (loading) return <Spinner />;
  if (!ride) {
    return (
      <>
        <PageHeader title="Active ride" subtitle="Track your driver in real time." />
        <Card><EmptyState icon={<Navigation size={24} />} title="No active ride" subtitle="Book a ride to see your driver's journey here." /></Card>
      </>
    );
  }

  if (phase === 'cancelled') {
    return (
      <>
        <PageHeader title="Active ride" subtitle="Track your driver in real time." />
        <Card className="p-8">
          <div className="mx-auto flex max-w-md flex-col items-center text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[#FEF2F2] text-[#DC2626]"><Ban size={26} /></div>
            <h2 className="mt-4 font-display text-xl font-semibold text-[#0F172A]">Ride cancelled</h2>
            <div className="mt-1.5 max-w-full"><RouteLine pickup={ride.pickup} destination={ride.destination} muted /></div>
            <p className="mt-3 text-xs text-[#94A3B8]">This ride has been cancelled. You can book another ride whenever you're ready.</p>
            <button onClick={() => onNavigate?.('book')} className="mt-6 flex items-center justify-center gap-2 rounded-xl bg-[#0F172A] px-6 py-3 text-sm font-semibold text-white transition hover:bg-[#1E293B]"><RefreshCw size={16} /> Book another ride</button>
          </div>
        </Card>
      </>
    );
  }

  const driverName = ride.driver_name ?? 'Finding driver...';
  const driverInitial = ride.driver_name?.charAt(0).toUpperCase() ?? '?';
  const driverAssigned = Boolean(ride.driver_id) && ride.status !== 'searching';
  const progress = phaseProgress[phase];
  const pickupPoint = ride.pickup_lat != null && ride.pickup_lng != null ? { lat: ride.pickup_lat, lng: ride.pickup_lng } : null;
  const driverKm = driverVehicle && pickupPoint ? haversineKm(driverVehicle, pickupPoint) * 1.35 : null;
  const driverEtaText = driverKm == null ? null : driverKm < 0.15 ? 'Your driver is here' : `Driver ~${Math.max(1, Math.round(driverKm / 0.33))} min away · ${driverKm.toFixed(1)} km`;
  const noDriver = phase === 'searching' && searchSecs >= NO_DRIVER_SECS;

  return (
    <>
      <PageHeader title="Active ride" subtitle="Track your driver's journey in real time." />
      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <Card className="overflow-hidden">
          <div className="relative h-[400px] overflow-hidden">
            <LiveMap
              pickup={pickupPoint}
              destination={ride.destination_lat != null && ride.destination_lng != null ? { lat: ride.destination_lat, lng: ride.destination_lng } : null}
              vehicles={driverVehicle ? [driverVehicle] : []}
            />
            {driverEtaText && phase !== 'in_progress' && (
              <div className="absolute left-3 top-3 z-[500] flex items-center gap-2 rounded-full bg-[#0F172A]/90 px-3 py-1.5 text-[11px] font-semibold text-white shadow-card backdrop-blur">
                {driverVehicle.kind === 'moto' ? <Bike size={14} className="text-[#FACC15]" /> : <CarFront size={14} className="text-[#FACC15]" />}
                {driverEtaText}
              </div>
            )}
            {phase === 'searching' && !noDriver && (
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
                  <p className="text-sm font-semibold text-[#8a6d1f]">No drivers available nearby</p>
                  <p className="mt-0.5 text-xs text-[#a07f2a]">We couldn't reach a driver right now. You can keep looking, or cancel and try a different option.</p>
                </div>
              </div>
            ) : (
              <>
                <div className="mb-4 flex items-center gap-2 text-sm font-semibold text-[#047857]" role="status" aria-live="polite">
                  {phase === 'completed' ? <CheckCircle2 size={18} /> : <LogoMark size={24} mode="loop" tone="light" title="" />}
                  {phaseLabels[phase]}{phase === 'searching' && searchSecs > 0 ? ` (${searchSecs}s)` : ''}
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-[#F1F5F9]">
                  <div className="h-full rounded-full bg-gradient-to-r from-[#047857] to-[#10B981] transition-all duration-1000" style={{ width: `${progress}%` }} />
                </div>
                <div className="mt-2 flex justify-between text-[10px] text-[#94A3B8]">
                  <span>Pickup</span><span>{progress < 50 ? 'Driver en route' : 'In trip'}</span><span>Destination</span>
                </div>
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
              <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[#FACC15] text-lg font-bold text-[#0F172A]">{driverInitial}</div>
              <div className="flex-1">
                <p className="text-base font-semibold">{driverName}</p>
                <p className="mt-0.5 text-xs text-[#64748B]">{rideTypeLabel(ride.vehicle_type, ride.service_type)} · {ride.payment_method}</p>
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
                <div><span className="block text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">Phone</span><span className="mt-0.5 block font-semibold text-[#334155]">{driverProfile.phone ?? '—'}</span></div>
                <div><span className="block text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">Status</span><span className="mt-0.5 block font-semibold text-[#047857]">{driverProfile.is_online ? 'Online' : 'Offline'}</span></div>
              </div>
            )}
            <div className="mt-4 grid grid-cols-3 gap-2">
              <button disabled={!driverAssigned} className="flex items-center justify-center gap-1.5 rounded-xl border border-[#E2E8F0] py-2.5 text-xs font-semibold text-[#334155] transition hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-40"><Phone size={14} /> Call</button>
              <button onClick={() => setShowMessages(true)} disabled={!driverAssigned} className="flex items-center justify-center gap-1.5 rounded-xl border border-[#E2E8F0] py-2.5 text-xs font-semibold text-[#334155] transition hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-40"><MessageSquare size={14} /> Message</button>
              <button disabled={!driverAssigned} className="flex items-center justify-center gap-1.5 rounded-xl border border-[#E2E8F0] py-2.5 text-xs font-semibold text-[#334155] transition hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-40"><Share2 size={14} /> Share</button>
            </div>
          </Card>
          <Card className="p-5">
            <div className="space-y-3 text-sm">
              <RouteStops pickup={ride.pickup} destination={ride.destination} className="pb-1" />
              <div className="flex items-center justify-between"><span className="text-[#64748B]">Fare</span><span className="font-semibold">{formatXaf(ride.fare)}</span></div>
              <div className="flex items-center justify-between"><span className="text-[#64748B]">Payment</span><span className="flex items-center gap-2 font-semibold">{ride.payment_method}<PaymentStatusChip status={ride.payment_status} /></span></div>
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
              <div className="mt-3 flex items-center gap-2">
                <button onClick={() => setExtensionHours(Math.max(1, extensionHours - 1))} className="rounded-lg border border-[#E2E8F0] px-3 py-1.5 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC]">−1h</button>
                <span className="text-xs font-semibold text-[#047857]">+{extensionHours}h</span>
                <button onClick={() => setExtensionHours(Math.min(12, extensionHours + 1))} className="rounded-lg border border-[#E2E8F0] px-3 py-1.5 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC]">+1h</button>
                <button onClick={requestExtension} disabled={extensionBusy || ride.extension_status === 'pending'} className="ml-auto flex items-center gap-1 rounded-lg bg-[#047857] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#065F46] disabled:opacity-60"><Plus size={14} /> {ride.extension_status === 'pending' ? 'Pending driver' : 'Request extension'}</button>
              </div>
              {ride.extension_status === 'accepted' && <div className="mt-3 flex items-center gap-2 rounded-lg bg-[#D1FAE5] px-3 py-2 text-[11px] font-semibold text-[#065F46]"><CheckCircle2 size={14} /> Driver accepted your extension. New total: {(ride.approved_hours ?? 1) + (ride.extension_requested_hours ?? 0)}h.</div>}
              {ride.extension_status === 'declined' && <div className="mt-3 flex items-center gap-2 rounded-lg bg-[#FFF7ED] px-3 py-2 text-[11px] font-semibold text-[#C2410C]"><AlertCircle size={14} /> Driver declined the extension request.</div>}
              {extensionMsg && <p className="mt-3 text-[11px] text-[#475569]">{extensionMsg}</p>}
            </Card>
          )}
          {phase === 'completed' && !showReview && (
            <button onClick={() => setShowReview(true)} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#0F172A] py-3.5 text-sm font-semibold text-white hover:bg-[#1E293B]">
              <MessageSquare size={17} /> Rate your driver
            </button>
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
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#0F172A]/50 backdrop-blur-sm sm:items-center sm:p-5">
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
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#0F172A]/50 backdrop-blur-sm sm:items-center sm:p-5">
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
        const totalTrips = profile?.total_trips ?? revs.length * 3;
        const positiveRevs = revs.filter((r) => r.rating >= 4).length;
        const sentimentRatio = positiveRevs / revs.length;
        const aiScore = Math.round((avgRating * 20 + totalTrips * 0.5 + sentimentRatio * 15) * 10) / 10;
        const tier = aiScore >= 95 ? 'Platinum' : aiScore >= 85 ? 'Gold' : aiScore >= 70 ? 'Silver' : 'Bronze';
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
    Platinum: 'bg-gradient-to-r from-[#E2E8F0] to-[#CBD5E1] text-[#555]',
    Gold: 'bg-gradient-to-r from-[#f4d03f] to-[#e8b823] text-[#6b5300]',
    Silver: 'bg-gradient-to-r from-[#CBD5E1] to-[#CBD5E1] text-[#334155]',
    Bronze: 'bg-gradient-to-r from-[#e8a87c] to-[#d4936a] text-[#6b3a1a]',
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
