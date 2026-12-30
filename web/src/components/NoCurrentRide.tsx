// The passenger's trips when none is under way: those booked ahead, then the recent ones
// (book again, return trip, rate, lost item).
import { useEffect, useState } from 'react';
import { ArrowLeftRight, CalendarClock, RotateCcw, ShieldCheck, Star } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { formatXaf, formatRelative, rideTypeLabel } from '@/lib/utils';
import { Card, PageHeader } from '@/components/ui';
import { RouteLine } from '@/components/RouteStops';
import { PlannedTrips } from '@/components/PlannedTrips';
import { workMode } from '@/lib/mode';
import type { Planned } from '@/lib/planned';
import { ActionButton } from '@/components/ActionButton';
import { setBookIntent, setRouteIntent, type ServiceKey } from '@/components/ServicePicker';
import { FinishTripModal } from '@/components/EndOfTrip';
import { MyDriversCard } from '@/components/MyDrivers';
import { UnpaidTrip } from '@/components/UnpaidTrip';
import type { RideRequest } from '@/lib/types';

export function NoCurrentRide({ planned, onOpen, onNavigate }: { planned: Planned[]; onOpen: (id: string) => void; onNavigate: (view: string) => void }) {
  const { user } = useAuth();
  const [trips, setTrips] = useState<RideRequest[]>([]);
  const [reviewed, setReviewed] = useState<Set<string>>(new Set());
  const [circle, setCircle] = useState<number | null>(null);
  const [rating, setRating] = useState<RideRequest | null>(null);

  useEffect(() => {
    if (!user) return;
    supabase.from('ride_requests').select('*').eq('user_id', user.id).eq('status', 'completed')
      .order('created_at', { ascending: false }).limit(8)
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
  return (
    <>
      <PageHeader title="Scheduled trips" subtitle="Your trips booked ahead, then the recent ones." />
      <UnpaidTrip />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[1.5fr_1fr]">
        <div className="space-y-5">
          <PlannedTrips list={planned} onOpen={onOpen} />
          {planned.length === 0 && (
            <Card className="flex flex-col items-center p-6 text-center">
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-gradient-to-b from-white to-[#F6F3EA] text-[#A8861B] shadow-[0_0_0_1px_#ECE8DD]"><CalendarClock size={22} /></span>
              <p className="mt-3 text-base font-semibold text-[#0F172A]">No trip booked ahead</p>
              <p className="mt-1 text-sm text-[#5B6B82]">An early flight, a meeting? Choose the day and the time: the price is fixed now.</p>
              <ActionButton look="line" onClick={() => book(undefined, 'schedule')} icon={<CalendarClock size={16} />} className="mt-4">Schedule a trip</ActionButton>
            </Card>
          )}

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
          <MyDriversCard />
          <Card className="p-5">
            <p className="flex items-center gap-2 text-sm font-semibold"><ShieldCheck size={17} className="text-[#047857]" /> Ready for your next trip</p>
            <ul className="mt-3 space-y-2.5 text-xs text-[#475569]">
              <li className="flex items-start gap-2">
                <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${circle ? 'bg-[#10B981]' : 'bg-[#F59E0B]'}`} />
                <span>{circle ? `Ubuntu Circle: ${circle} trusted contact${circle > 1 ? 's' : ''} will get your SOS.` : 'Add trusted contacts so an SOS reaches them by text.'}{' '}
                  <button onClick={() => onNavigate('circle')} className="font-semibold text-[#047857] underline">{circle ? 'Manage' : 'Set up'}</button></span>
              </li>
              <li className="flex items-start gap-2"><span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-[#10B981]" /><span>Check the plate, then say your 4-digit PIN to the driver, face to face. Never write it to a driver.</span></li>
              <li className="flex items-start gap-2"><span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-[#10B981]" /><span>{workMode() ? 'Share your trip live with your office or your client from the trip page.' : 'Share your trip live with family from the trip page.'}</span></li>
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
