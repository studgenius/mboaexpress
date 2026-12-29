// Public page for a shared trip: /?track=<token>. No sign-in. Shows first
// names, vehicle, route, status and (while under way) the car's position.
import { haversineKm } from '@/lib/geo';
import { useEffect, useState } from 'react';
import { CarFront, CheckCircle2, Clock, ShieldCheck } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { LiveMap } from '@/components/LiveMap';
import { Logo, LogoMark } from '@/components/Logo';
import { RouteStops } from '@/components/RouteStops';
import { pointOf, stopsAhead, wholeWay } from '@/lib/stops';

interface SharedTrip {
  status: string; passenger: string; driver: string | null; vehicle: string | null; plate: string | null;
  pickup: string; destination: string;
  pickup_lat: number | null; pickup_lng: number | null; destination_lat: number | null; destination_lng: number | null;
  driver_lat: number | null; driver_lng: number | null; driver_heading: number | null; position_at: string | null;
  stops?: Array<{ label: string; lat: number | null; lng: number | null; done: boolean }>;
  arrived_at: string | null; started_at: string | null; completed_at: string | null;
}

const STATUS: Record<string, string> = {
  searching: 'Looking for a driver',
  accepted: 'Driver on the way to the pickup',
  arrived: 'Driver waiting at the pickup',
  in_progress: 'On the way',
  completed: 'Arrived safely',
  cancelled: 'Trip cancelled',
};

export function TrackTrip({ token }: { token: string }) {
  const [trip, setTrip] = useState<SharedTrip | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'gone'>('loading');

  useEffect(() => {
    let alive = true;
    const load = () => supabase.rpc('shared_trip', { p_token: token }).then(({ data }) => {
      if (!alive) return;
      if (!data) { setState('gone'); return; }
      setTrip(data as SharedTrip); setState('ok');
    });
    load();
    const t = window.setInterval(load, 5000);
    return () => { alive = false; window.clearInterval(t); };
  }, [token]);

  const pt = (lat: number | null, lng: number | null) => (lat != null && lng != null ? { lat, lng } : null);
  const car = trip ? pt(trip.driver_lat, trip.driver_lng) : null;
  // Shared link: in a straight line, enough to see how far they are.
  const [a, b] = trip ? [pt(trip.pickup_lat, trip.pickup_lng), pt(trip.destination_lat, trip.destination_lng)] : [null, null];
  const ahead = stopsAhead(trip?.stops), made = (trip?.stops ?? []).filter((s) => s.done);
  const from = pointOf(made[made.length - 1]) ?? a, goal = pointOf(ahead[0]) ?? b;
  const way = car && from && goal ? Math.max(0.01, Math.min(1, 1 - haversineKm(car, goal) / Math.max(0.1, haversineKm(from, goal)))) : 0;
  const whole = trip?.status === 'in_progress' && car && goal && b ? wholeWay(haversineKm(car, goal) * 1.35, ahead, b) : null;
  const time = (s: string | null) => (s ? new Date(s).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : null);

  return (
    <div className="min-h-screen bg-[#F8FAFC] px-4 py-6">
      <div className="mx-auto max-w-lg">
        <div className="mb-5 flex items-center justify-between"><Logo size={30} /><span className="text-[12px] font-semibold text-[#5B6B82]">Live trip</span></div>
        {state === 'loading' ? (
          <p className="text-sm text-[#5B6B82]">Loading…</p>
        ) : state === 'gone' || !trip ? (
          <div className="rounded-2xl border border-[#E2E8F0] bg-white p-6 text-center">
            <p className="font-display text-lg font-semibold">This link is no longer active</p>
            <p className="mt-1 text-sm text-[#5B6B82]">Shared trips can be followed until shortly after they end.</p>
          </div>
        ) : (
          <div className="overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-card">
            <div className="relative isolate h-[320px]">
              <LiveMap pickup={pt(trip.pickup_lat, trip.pickup_lng)} destination={pt(trip.destination_lat, trip.destination_lng)}
                via={ahead.map(pointOf).filter((p): p is NonNullable<typeof p> => Boolean(p))}
                vehicles={car ? [{ ...car, heading: trip.driver_heading, kind: /moto/i.test(trip.vehicle ?? '') ? 'moto' : 'car', assigned: true }] : []} />
            </div>
            <div className="space-y-4 p-5">
              <p className={`flex items-center gap-2 text-sm font-semibold ${trip.status === 'completed' ? 'text-[#047857]' : trip.status === 'cancelled' ? 'text-[#B91C1C]' : 'text-[#0F172A]'}`}>
                {trip.status === 'completed' ? <CheckCircle2 size={18} /> : trip.status === 'searching' ? <LogoMark size={28} mode="loop" title="" /> : <Clock size={18} className="text-[#B45309]" />}
                {trip.passenger ? `${trip.passenger}: ` : ''}{STATUS[trip.status] ?? trip.status}
                {trip.status === 'completed' && time(trip.completed_at) ? ` at ${time(trip.completed_at)}` : ''}
              </p>
              <RouteStops pickup={trip.pickup} destination={trip.destination} via={trip.stops ?? []} live={trip.status === 'completed' ? { at: 1, done: true } : trip.status === 'in_progress' && way ? { at: way, moving: true } : null} />
              {whole && <p className="text-sm font-semibold text-[#047857]">{`Arrival about ${new Date(Date.now() + whole.minutes * 60_000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · ${whole.km.toFixed(1)} km to go`}</p>}
              {trip.driver && (
                <div className="flex items-center gap-3 rounded-xl bg-[#F8FAFC] p-3 text-sm">
                  <CarFront size={18} className="text-[#047857]" />
                  <span><strong>{trip.driver}</strong>{trip.vehicle ? ` · ${trip.vehicle}` : ''}{trip.plate ? ` · ${trip.plate}` : ''}</span>
                </div>
              )}
              {trip.position_at && <p className="text-[12px] text-[#5B6B82]">Car position updated {time(trip.position_at)}</p>}
              <p className="flex items-start gap-2 rounded-xl bg-[#FEF9C3] p-3 text-[12px] text-[#854D0E]">
                <ShieldCheck size={14} className="mt-0.5 shrink-0" /> Worried? Call {trip.passenger || 'them'} first. In an emergency, call the police where the trip is.
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
