// "Current ride" when nothing is in progress: start the next trip fast, see
// the last one (book again, return trip, rate, lost item), wallet and safety.
import { useEffect, useState } from 'react';
import { ArrowLeftRight, Briefcase, CalendarClock, ChevronRight, Crown, Home, MapPin, MessageCircle, Package, Plane, RotateCcw, Search, ShieldCheck, Star, Users, Wallet } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { formatXaf, formatRelative, rideTypeLabel } from '@/lib/utils';
import { Card, PageHeader } from '@/components/ui';
import { RouteLine } from '@/components/RouteStops';
import { setBookIntent, setRouteIntent, type ServiceKey } from '@/components/ServicePicker';
import { useSavedPlaces } from '@/lib/use-saved-places';
import { useMembership } from '@/lib/premium';
import { FinishTripModal } from '@/components/EndOfTrip';
import { UnpaidTrip } from '@/components/UnpaidTrip';
import type { RideRequest } from '@/lib/types';

export function NoCurrentRide({ onNavigate }: { onNavigate: (view: string) => void }) {
  const { user, profile } = useAuth();
  const { places } = useSavedPlaces();
  const { active: deluxe } = useMembership();
  const [trips, setTrips] = useState<RideRequest[]>([]);
  const [reviewed, setReviewed] = useState<Set<string>>(new Set());
  const [circle, setCircle] = useState<number | null>(null);
  const [rating, setRating] = useState<RideRequest | null>(null);

  useEffect(() => {
    if (!user) return;
    supabase.from('ride_requests').select('*').eq('user_id', user.id).eq('status', 'completed')
      .order('created_at', { ascending: false }).limit(5)
      .then(async ({ data }) => {
        const list = (data as RideRequest[]) ?? [];
        setTrips(list);
        if (list.length) {
          const { data: revs } = await supabase.from('ride_reviews').select('ride_id').in('ride_id', list.map((t) => t.id));
          setReviewed(new Set(((revs ?? []) as { ride_id: string }[]).map((r) => r.ride_id)));
        }
      });
    supabase.from('emergency_contacts').select('id', { count: 'exact', head: true }).eq('user_id', user.id)
      .then(({ count }) => setCircle(count ?? 0));
  }, [user]);

  const book = (route?: { pickup?: string; destination?: string }, intent?: ServiceKey) => {
    if (route) setRouteIntent(route);
    if (intent) setBookIntent(intent);
    onNavigate('book');
  };

  const last = trips[0];
  const actions: { label: string; icon: React.ReactNode; tint: string; go: () => void }[] = [
    { label: 'Ride now', icon: <MapPin size={18} />, tint: 'bg-[#ECFDF5] text-[#047857]', go: () => book() },
    { label: 'Schedule', icon: <CalendarClock size={18} />, tint: 'bg-[#F1F5F9] text-[#0F172A]', go: () => book(undefined, 'schedule') },
    { label: 'Airport', icon: <Plane size={18} />, tint: 'bg-[#ECFDF5] text-[#047857]', go: () => book(undefined, 'airport') },
    { label: 'Delivery', icon: <Package size={18} />, tint: 'bg-[#FFFBEB] text-[#B45309]', go: () => book(undefined, 'delivery') },
    { label: 'Co-ride', icon: <Users size={18} />, tint: 'bg-[#FEF9C3] text-[#854D0E]', go: () => onNavigate('coride') },
    deluxe
      ? { label: 'Deluxe', icon: <Crown size={18} />, tint: 'bg-[#0F172A] text-[#FACC15]', go: () => onNavigate('deluxe') }
      : { label: 'WhatsApp', icon: <MessageCircle size={18} />, tint: 'bg-[#DCFCE7] text-[#15803D]', go: () => onNavigate('channels') },
  ];

  return (
    <>
      <PageHeader title="Current ride" subtitle="No trip in progress. Your next one is a tap away." />
      <UnpaidTrip />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[1.5fr_1fr]">
        <div className="space-y-5">
          <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#0F172A] via-[#123326] to-[#047857] p-6 text-white shadow-card sm:p-7">
            <div className="pointer-events-none absolute -right-16 -top-20 h-60 w-60 rounded-full bg-[#FACC15]/15 blur-3xl" aria-hidden="true" />
            <p className="relative text-xs font-semibold uppercase tracking-[0.16em] text-[#A7F3D0]">Hello {profile?.full_name?.split(' ')[0] ?? 'there'}</p>
            <h2 className="relative mt-1 font-display text-2xl font-bold sm:text-3xl">Where to next?</h2>
            <button onClick={() => book()} className="relative mt-5 flex w-full items-center gap-3 rounded-2xl bg-white p-4 text-left text-[#0F172A] shadow-lg transition hover:-translate-y-0.5">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#FACC15]"><Search size={20} /></span>
              <span className="flex-1"><span className="block text-sm font-semibold">Enter a destination</span><span className="block text-[12px] text-[#5B6B82]">Fixed price shown before you book</span></span>
              <ChevronRight size={18} className="text-[#5B6B82]" />
            </button>
            {places.length > 0 && (
              <div className="relative mt-4 flex flex-wrap gap-2">
                {places.slice(0, 4).map((p) => (
                  <button key={p.id} onClick={() => book({ destination: p.address })} className="flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-xs font-semibold text-white ring-1 ring-white/20 hover:bg-white/20">
                    {p.type === 'home' ? <Home size={13} /> : p.type === 'work' ? <Briefcase size={13} /> : <MapPin size={13} />} {p.label}
                  </button>
                ))}
              </div>
            )}
          </section>

          <div className="grid grid-cols-3 gap-2 sm:grid-cols-6 lg:grid-cols-3 xl:grid-cols-6">
            {actions.map((a) => (
              <button key={a.label} onClick={a.go} className="flex flex-col items-center gap-2 rounded-2xl border border-[#E2E8F0] bg-white p-3 text-[12px] font-semibold text-[#334155] transition hover:-translate-y-0.5 hover:shadow-sm">
                <span className={`flex h-10 w-10 items-center justify-center rounded-xl ${a.tint}`}>{a.icon}</span>{a.label}
              </button>
            ))}
          </div>

          {last && (
            <Card className="p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-bold uppercase tracking-wider text-[#5B6B82]">Your last trip · {formatRelative(last.completed_at ?? last.created_at)}</p>
                  <div className="mt-2"><RouteLine pickup={last.pickup} destination={last.destination} /></div>
                  <p className="mt-1 text-[12px] text-[#5B6B82]">{rideTypeLabel(last.vehicle_type, last.service_type)}{last.driver_name ? ` · ${last.driver_name}` : ''} · {last.payment_method}{last.payment_status === 'paid' ? ' · paid' : ''}</p>
                </div>
                <span className="shrink-0 font-display text-lg font-bold">{formatXaf(last.fare)}</span>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
                <button onClick={() => book({ pickup: last.pickup, destination: last.destination })} className="flex items-center justify-center gap-1.5 rounded-xl bg-[#0F172A] py-2.5 text-xs font-semibold text-white"><RotateCcw size={14} /> Book again</button>
                <button onClick={() => book({ pickup: last.destination, destination: last.pickup })} className="flex items-center justify-center gap-1.5 rounded-xl border border-[#E2E8F0] py-2.5 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC]"><ArrowLeftRight size={14} /> Return trip</button>
                {reviewed.has(last.id) ? (
                  <span className="flex items-center justify-center gap-1.5 rounded-xl bg-[#F0FDF4] py-2.5 text-xs font-semibold text-[#047857]"><Star size={14} fill="currentColor" /> Rated</span>
                ) : (
                  <button onClick={() => setRating(last)} className="flex items-center justify-center gap-1.5 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] py-2.5 text-xs font-semibold text-[#B45309]"><Star size={14} /> Rate trip</button>
                )}
                <button onClick={() => onNavigate('complaints')} className="rounded-xl border border-[#E2E8F0] py-2.5 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC]">Lost item?</button>
              </div>
            </Card>
          )}

          {trips.length > 1 && (
            <Card className="overflow-hidden">
              <p className="px-5 pt-4 text-xs font-bold uppercase tracking-wider text-[#5B6B82]">Recent trips</p>
              <div className="mt-2 divide-y divide-[#F1F5F9]">
                {trips.slice(1).map((t) => (
                  <button key={t.id} onClick={() => book({ pickup: t.pickup, destination: t.destination })} className="flex w-full items-center gap-3 px-5 py-3 text-left hover:bg-[#F8FAFC]">
                    <div className="min-w-0 flex-1"><RouteLine pickup={t.pickup} destination={t.destination} /><p className="text-[12px] text-[#5B6B82]">{formatRelative(t.created_at)} · {formatXaf(t.fare)}</p></div>
                    <span className="flex shrink-0 items-center gap-1 text-[12px] font-semibold text-[#047857]"><RotateCcw size={12} /> Again</span>
                  </button>
                ))}
              </div>
              <button onClick={() => onNavigate('history')} className="w-full border-t border-[#F1F5F9] py-3 text-xs font-semibold text-[#047857] hover:bg-[#F8FAFC]">See all trips</button>
            </Card>
          )}
        </div>

        <div className="space-y-4">
          <Card className="p-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-semibold text-[#5B6B82]">MboaExpress Wallet</p>
                <p className="mt-0.5 font-display text-2xl font-bold">{formatXaf(profile?.wallet_balance ?? 0)}</p>
              </div>
              <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#ECFDF5] text-[#047857]"><Wallet size={20} /></span>
            </div>
            <button onClick={() => onNavigate('wallet')} className="mt-4 w-full rounded-xl bg-[#047857] py-2.5 text-xs font-semibold text-white hover:bg-[#065F46]">Add money</button>
            <p className="mt-2 text-[12px] text-[#5B6B82]">Pay rides in one tap, no cash needed.</p>
          </Card>

          <Card className="p-5">
            <p className="flex items-center gap-2 text-sm font-semibold"><ShieldCheck size={17} className="text-[#047857]" /> Ready for your next trip</p>
            <ul className="mt-3 space-y-2.5 text-xs text-[#475569]">
              <li className="flex items-start gap-2">
                <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${circle ? 'bg-[#10B981]' : 'bg-[#F59E0B]'}`} />
                <span>{circle ? `Ubuntu Circle: ${circle} trusted contact${circle > 1 ? 's' : ''} will get your SOS.` : 'Add trusted contacts so an SOS reaches them by text.'}{' '}
                  <button onClick={() => onNavigate('circle')} className="font-semibold text-[#047857] underline">{circle ? 'Manage' : 'Set up'}</button></span>
              </li>
              <li className="flex items-start gap-2"><span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-[#10B981]" /><span>Check the plate, then give your 4-digit trip PIN. Never share it by message.</span></li>
              <li className="flex items-start gap-2"><span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-[#10B981]" /><span>Share your trip live with family from the Current ride screen.</span></li>
            </ul>
            <button onClick={() => onNavigate('safety')} className="mt-4 w-full rounded-xl border border-[#E2E8F0] py-2.5 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC]">Safety center</button>
          </Card>

          <Card className="p-5">
            <p className="text-sm font-semibold">Need help with a past trip?</p>
            <p className="mt-1 text-xs text-[#5B6B82]">Receipts, refunds, a lost item or a problem with a driver.</p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button onClick={() => onNavigate('support')} className="rounded-xl border border-[#E2E8F0] py-2.5 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC]">Help</button>
              <button onClick={() => onNavigate('complaints')} className="rounded-xl border border-[#E2E8F0] py-2.5 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC]">Report a problem</button>
            </div>
          </Card>
        </div>
      </div>

      {rating && (
        <FinishTripModal ride={rating} driverName={rating.driver_name ?? 'your driver'} startAt="review"
          onClose={() => { setReviewed((s) => new Set(s).add(rating.id)); setRating(null); }}
          onBookAgain={() => { setRating(null); book(); }} />
      )}
    </>
  );
}
