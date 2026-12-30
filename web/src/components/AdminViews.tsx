import { Observatory, type Seen } from '@/components/Observatory';
import { ComplaintChat } from '@/components/ComplaintChat';
import { useState, useEffect } from 'react';
import { Users, CarFront, TrendingUp, AlertTriangle, Navigation, Bike, Package, Briefcase } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { formatXaf, formatRelative, rideTypeLabel, statusLabel } from '@/lib/utils';
import { StatCard, PageHeader, Card, SectionHeader, EmptyState, Spinner } from '@/components/ui';
import { SERVICES, getService, calculateCommission } from '@/lib/services';
import type { RideRequest, Profile, Complaint, Promotion, ServiceConfig, ServiceType } from '@/lib/types';
import { RouteStops, RouteLine, shortRoute } from '@/components/RouteStops';
import { TripDetail, tripStatus } from '@/components/TripDetail';
import { LiveMap } from '@/components/LiveMap';
import type { MapVehicle } from '@/lib/live-map';

// Drivers and passengers live in AdminPeople.
import { WaitingRides } from '@/components/VehicleSpace';
export { AdminDrivers, AdminPassengers } from '@/components/AdminPeople';

const CLOCK = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Douala', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false });
/** Does this trip belong to what was tapped above? Districts are worked out by the server only. */
function tripSeen(t: RideRequest, s: Seen): boolean {
  const q = Object.fromEntries(CLOCK.formatToParts(new Date(t.created_at)).map((x) => [x.type, x.value])), day = `${q.year}-${q.month}-${q.day}`, pay = t.payment_method ?? '', st = t.status === 'completed' ? 'completed' : ['cancelled', 'expired'].includes(t.status) ? 'cancelled' : 'running';
  if (s.from && s.to && (day < s.from || day > s.to)) return false;
  const v: Record<string, string | number> = { service: t.service_type ?? 'standard', status: st, hour: Number(q.hour) % 24, dow: ((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7) + 1, vehicle: t.service_type === 'moto' || /moto/i.test(t.vehicle_type ?? '') ? 'moto' : ['deluxe', 'private_driver'].includes(t.service_type ?? '') ? 'private' : 'car', payment: /wallet/i.test(pay) ? 'Wallet' : /mtn/i.test(pay) ? 'MTN MoMo' : /orange/i.test(pay) ? 'Orange Money' : /card|visa/i.test(pay) ? 'Card' : /cash|driver/i.test(pay) ? 'Cash' : 'Other' };
  return Object.entries(s.by).every(([k, l]) => !l.length || !(k in v) || l.includes(v[k]));
}

export function AdminTrips() {
  const [trips, setTrips] = useState<RideRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | ServiceType>('all');
  const [openTrip, setOpenTrip] = useState<RideRequest | null>(null);
  const [status, setStatus] = useState<'all' | 'active' | 'completed' | 'cancelled'>('all');
  const [seen, setSeen] = useState<Seen>({ from: null, to: null, by: {} });

  useEffect(() => {
    supabase.from('ride_requests').select('*').order('created_at', { ascending: false }).limit(200).then(({ data }) => {
      setTrips((data as RideRequest[]) ?? []);
      setLoading(false);
    });
  }, []);

  if (loading) return <Spinner />;
  // What is tapped in the charts also sorts the list below.
  const filtered = (filter === 'all' ? trips : trips.filter((t) => (t.service_type ?? 'standard') === filter))
    .filter((t) => status === 'all' || (status === 'active' ? ['searching', 'accepted', 'arrived', 'in_progress'].includes(t.status) : t.status === status)).filter((t) => tripSeen(t, seen));

  return (
    <>
      <PageHeader title="All trips" subtitle="Every booking across all service types. Tap a trip for its full journey." />
      <Observatory sets={['trips']} compact onPicks={setSeen} />
      <WaitingRides />
      <div className="mb-3 flex flex-wrap gap-2">
        {([['all', 'All statuses'], ['active', 'In progress'], ['completed', 'Completed'], ['cancelled', 'Cancelled']] as const).map(([k, t]) => (
          <button key={k} onClick={() => setStatus(k)} className={`rounded-full px-3.5 py-1.5 text-xs font-semibold ${status === k ? 'bg-[#0F172A] text-white' : 'bg-white text-[#475569] ring-1 ring-[#E2E8F0]'}`}>{t}</button>
        ))}
      </div>
      <div className="mb-5 flex gap-2 overflow-x-auto pb-1">
        <button onClick={() => setFilter('all')} className={`whitespace-nowrap rounded-xl border px-3 py-2 text-xs font-semibold transition ${filter === 'all' ? 'border-[#047857] bg-[#047857] text-white' : 'border-[#E2E8F0] text-[#5B6B82] hover:border-[#CBD5E1]'}`}>All</button>
        {SERVICES.map((svc) => (
          <button key={svc.id} onClick={() => setFilter(svc.id)} className={`whitespace-nowrap rounded-xl border px-3 py-2 text-xs font-semibold transition ${filter === svc.id ? 'border-[#047857] bg-[#047857] text-white' : 'border-[#E2E8F0] text-[#5B6B82] hover:border-[#CBD5E1]'}`}>{svc.label}</button>
        ))}
      </div>
      <Card>
        {filtered.length === 0 ? (
          <EmptyState icon={<Navigation size={24} />} title="No trips found" subtitle="Bookings will appear here." />
        ) : (
          <div className="divide-y divide-[#F1F5F9]">
            {filtered.map((trip) => (
              <button key={trip.id} onClick={() => setOpenTrip(trip)} className="flex w-full items-center justify-between px-5 py-4 text-left transition hover:bg-[#F8FAFC] sm:px-6">
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[#F8FAFC] text-[#047857]">{trip.vehicle_type === 'Moto' ? <Bike size={16} /> : <CarFront size={16} />}</div>
                  <div>
                    <RouteLine pickup={trip.pickup} destination={trip.destination} />
                    <p className="text-[12px] text-[#5B6B82]">{formatRelative(trip.created_at)} · <span>{rideTypeLabel(trip.vehicle_type, trip.service_type)}</span> · {trip.payment_method}{trip.driver_name ? ` · ${trip.driver_name}` : ''}</p>
                  </div>
                </div>
                <div className="text-right">
                  <p className="text-sm font-semibold">{formatXaf(trip.fare)}</p>
                  <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${tripStatus(trip.status).cls}`}>{tripStatus(trip.status).label}</span>
                </div>
              </button>
            ))}
          </div>
        )}
      </Card>
      <TripDetail ride={openTrip} mode="admin" onClose={() => setOpenTrip(null)} />
    </>
  );
}

export function AdminComplaints() {
  const [complaints, setComplaints] = useState<Complaint[]>([]);
  const [loading, setLoading] = useState(true);
  const [response, setResponse] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    supabase.from('complaints').select('*').order('created_at', { ascending: false }).then(({ data }) => {
      const rank: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 };
      const open = (c: Complaint) => c.status === 'open' || c.status === 'investigating';
      // Open first, then by AI priority, then newest.
      setComplaints(((data as Complaint[]) ?? []).sort((a, b) => Number(open(b)) - Number(open(a)) || (rank[a.ai_priority ?? 'normal'] - rank[b.ai_priority ?? 'normal'])));
      setLoading(false);
    });
  }, []);

  const resolve = async (complaint: Complaint, status: 'resolved' | 'closed') => {
    setBusy(complaint.id);
    const adminResponse = response[complaint.id] ?? '';
    await supabase.from('complaints').update({ status, admin_response: adminResponse || null, resolved_at: new Date().toISOString() }).eq('id', complaint.id);
    setBusy(null);
    setComplaints((prev) => prev.map((c) => c.id === complaint.id ? { ...c, status, admin_response: adminResponse || null, resolved_at: new Date().toISOString() } : c));
  };

  if (loading) return <Spinner />;

  return (
    <>
      <PageHeader title="Complaints" subtitle="Review and resolve user complaints." />
      {complaints.length === 0 ? (
        <Card><EmptyState icon={<AlertTriangle size={24} />} title="No complaints" subtitle="User complaints will appear here." /></Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {complaints.map((c) => (
            <Card key={c.id} className="p-5">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-sm font-semibold">{c.subject}</p>
                  <p className="mt-0.5 text-[12px] text-[#5B6B82]">{c.user_name} · {c.category} · {formatRelative(c.created_at)}</p>
                  {c.ai_nature && <p className={`mt-1.5 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${c.ai_priority === 'urgent' ? 'bg-[#DC2626] text-white' : c.ai_priority === 'high' ? 'bg-[#FFFBEB] text-[#B45309]' : 'bg-[#ECFDF5] text-[#047857]'}`}>AI: {c.ai_nature} · {c.ai_priority}</p>}
                </div>
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${c.status === 'open' ? 'bg-[#FFFBEB] text-[#B45309]' : c.status === 'investigating' ? 'bg-[#FFFBEB] text-[#B45309]' : c.status === 'resolved' ? 'bg-[#D1FAE5] text-[#065F46]' : 'bg-[#F1F5F9] text-[#5B6B82]'}`}>{c.status}</span>
              </div>
              <p className="mt-3 text-xs text-[#475569]">{c.description}</p>
              {c.admin_response && <div className="mt-3 rounded-lg bg-[#F8FAFC] p-2.5 text-[12px] text-[#334155]"><strong>Admin response:</strong> {c.admin_response}</div>}
              {c.ride_id && ['open', 'investigating'].includes(c.status) && <ComplaintChat complaintId={c.id} rideId={c.ride_id} />}
              {c.status === 'open' && (
                <>
                  <textarea value={response[c.id] ?? ''} onChange={(e) => setResponse((prev) => ({ ...prev, [c.id]: e.target.value }))} placeholder="Add a response..." rows={2} className="mt-3 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 text-sm outline-none focus:border-[#047857]" />
                  <div className="mt-2 flex justify-end gap-2">
                    <button onClick={() => resolve(c, 'closed')} disabled={busy === c.id} className="rounded-lg border border-[#E2E8F0] px-3 py-1.5 text-xs font-semibold text-[#5B6B82] hover:bg-[#F8FAFC]">Close</button>
                    <button onClick={() => resolve(c, 'resolved')} disabled={busy === c.id} className="rounded-lg bg-[#047857] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#065F46] disabled:opacity-60">Resolve</button>
                  </div>
                </>
              )}
            </Card>
          ))}
        </div>
      )}
    </>
  );
}

// Driver verification lives in its own file (pipeline with the authority).
export { AdminVerification } from '@/components/AdminVerification';

// Pricing, promotions and analytics live in AdminOps.
export { AdminPricing, AdminPromotions, AdminAnalytics } from '@/components/AdminOps';
