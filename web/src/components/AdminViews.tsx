import { useState, useEffect } from 'react';
import { Map, Users, CarFront, TrendingUp, DollarSign, Star, ShieldCheck, AlertTriangle, CheckCircle2, X, BarChart3, Tag, Navigation, Bike, Plane, Route, Package, Briefcase, Clock, Crown } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { formatXaf, formatRelative } from '@/lib/utils';
import { StatCard, PageHeader, Card, SectionHeader, EmptyState, Spinner } from '@/components/ui';
import { SERVICES, getService, calculateCommission } from '@/lib/services';
import type { RideRequest, Profile, Complaint, Promotion, ServiceConfig, ServiceType } from '@/lib/types';
import { RouteStops, RouteLine, shortRoute } from '@/components/RouteStops';
import { TripDetail, tripStatus } from '@/components/TripDetail';

export function AdminHome() {
  const [stats, setStats] = useState({ trips: 0, drivers: 0, passengers: 0, revenue: 0, activeRides: 0, complaints: 0 });
  const [recentTrips, setRecentTrips] = useState<RideRequest[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      supabase.from('ride_requests').select('*').order('created_at', { ascending: false }).limit(10),
      supabase.from('profiles').select('*'),
      supabase.from('complaints').select('*').eq('status', 'open'),
    ]).then(([tripsRes, profilesRes, complaintsRes]) => {
      const trips = (tripsRes.data as RideRequest[]) ?? [];
      const profiles = (profilesRes.data as Profile[]) ?? [];
      const drivers = profiles.filter((p) => p.role === 'driver');
      const passengers = profiles.filter((p) => p.role === 'customer');
      const activeRides = trips.filter((t) => t.status === 'searching' || t.status === 'accepted' || t.status === 'in_progress');
      const revenue = trips.filter((t) => t.status === 'completed').reduce((s, t) => s + t.fare, 0);
      setRecentTrips(trips);
      setStats({ trips: trips.length, drivers: drivers.length, passengers: passengers.length, revenue, activeRides: activeRides.length, complaints: (complaintsRes.data ?? []).length });
      setLoading(false);
    });
  }, []);

  if (loading) return <Spinner />;

  return (
    <>
      <PageHeader title="Admin Dashboard" subtitle="Platform overview and live operations." />
      <div className="mb-7 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Total trips" value={String(stats.trips)} change="12%" trend="up" icon={<Navigation size={18} />} tint="teal" />
        <StatCard label="Active drivers" value={String(stats.drivers)} change="8%" trend="up" icon={<CarFront size={18} />} tint="lime" />
        <StatCard label="Passengers" value={String(stats.passengers)} change="15%" trend="up" icon={<Users size={18} />} tint="blue" />
        <StatCard label="Revenue" value={formatXaf(stats.revenue).replace(' XAF', '')} suffix="XAF" change="20%" trend="up" icon={<TrendingUp size={18} />} tint="orange" />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <SectionHeader title="Live operations map" subtitle="Active rides across Cameroon" />
          <div className="relative h-[300px] overflow-hidden rounded-xl bg-[#ECFDF5]">
            <div className="absolute inset-0 bg-[radial-gradient(circle_at_30%_35%,rgba(125,175,150,.28),transparent_21%),radial-gradient(circle_at_75%_65%,rgba(125,175,150,.24),transparent_20%)]" />
            <div className="absolute left-[5%] top-[48%] h-[3px] w-[90%] rotate-[17deg] bg-white/70" />
            <div className="absolute left-[40%] top-[-10%] h-[120%] w-[4px] rotate-[31deg] bg-white/70" />
            {recentTrips.filter((t) => t.status === 'accepted' || t.status === 'in_progress').slice(0, 5).map((trip, i) => (
              <div key={trip.id} className="absolute h-6 w-6 -translate-x-1/2 -translate-y-1/2 flex items-center justify-center rounded-full border-2 border-white bg-[#047857] text-[9px] font-bold text-white shadow-md" style={{ left: `${20 + i * 15}%`, top: `${25 + i * 12}%` }}>
                {trip.vehicle_type === 'Moto' ? <Bike size={11} /> : <CarFront size={11} />}
              </div>
            ))}
            <div className="absolute bottom-3 left-3 flex gap-2 rounded-lg bg-white/90 px-2.5 py-1.5 text-[10px] font-medium text-[#475569] shadow-sm">
              <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-[#047857]" /> {stats.activeRides} active</span>
            </div>
          </div>
        </Card>
        <Card>
          <SectionHeader title="Recent trips" subtitle="Latest bookings across all services" />
          {recentTrips.length === 0 ? (
            <EmptyState icon={<Navigation size={24} />} title="No trips yet" subtitle="Trips will appear here." />
          ) : (
            <div className="divide-y divide-[#F1F5F9]">
              {recentTrips.slice(0, 6).map((trip) => (
                <div key={trip.id} className="flex items-center justify-between px-5 py-3 sm:px-6">
                  <div className="flex items-center gap-3">
                    <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[#F8FAFC] text-[#047857]">
                      {trip.vehicle_type === 'Moto' ? <Bike size={16} /> : <CarFront size={16} />}
                    </div>
                    <div>
                      <RouteLine pickup={trip.pickup} destination={trip.destination} size="xs" />
                      <p className="text-[10px] text-[#94A3B8]">{formatRelative(trip.created_at)} · {trip.service_type ?? 'standard'} · {trip.payment_method}</p>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="text-xs font-semibold">{formatXaf(trip.fare)}</p>
                    <span className={`mt-0.5 inline-block rounded-full px-1.5 py-0.5 text-[9px] font-semibold ${trip.status === 'completed' ? 'bg-[#D1FAE5] text-[#065F46]' : trip.status === 'searching' ? 'bg-[#FFF7ED] text-[#C2410C]' : 'bg-[#F1F5F9] text-[#64748B]'}`}>{trip.status}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </>
  );
}

// Drivers and passengers live in AdminPeople.
export { AdminDrivers, AdminPassengers } from '@/components/AdminPeople';

export function AdminTrips() {
  const [trips, setTrips] = useState<RideRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | ServiceType>('all');
  const [openTrip, setOpenTrip] = useState<RideRequest | null>(null);
  const [status, setStatus] = useState<'all' | 'active' | 'completed' | 'cancelled'>('all');

  useEffect(() => {
    supabase.from('ride_requests').select('*').order('created_at', { ascending: false }).limit(200).then(({ data }) => {
      setTrips((data as RideRequest[]) ?? []);
      setLoading(false);
    });
  }, []);

  if (loading) return <Spinner />;
  const filtered = (filter === 'all' ? trips : trips.filter((t) => (t.service_type ?? 'standard') === filter))
    .filter((t) => status === 'all' || (status === 'active' ? ['searching', 'accepted', 'arrived', 'in_progress'].includes(t.status) : t.status === status));

  return (
    <>
      <PageHeader title="All trips" subtitle="Every booking across all service types. Tap a trip for its full journey." />
      <div className="mb-3 flex flex-wrap gap-2">
        {([['all', 'All statuses'], ['active', 'In progress'], ['completed', 'Completed'], ['cancelled', 'Cancelled']] as const).map(([k, t]) => (
          <button key={k} onClick={() => setStatus(k)} className={`rounded-full px-3.5 py-1.5 text-xs font-semibold ${status === k ? 'bg-[#0F172A] text-white' : 'bg-white text-[#475569] ring-1 ring-[#E2E8F0]'}`}>{t}</button>
        ))}
      </div>
      <div className="mb-5 flex gap-2 overflow-x-auto pb-1">
        <button onClick={() => setFilter('all')} className={`whitespace-nowrap rounded-xl border px-3 py-2 text-xs font-semibold transition ${filter === 'all' ? 'border-[#047857] bg-[#047857] text-white' : 'border-[#E2E8F0] text-[#64748B] hover:border-[#CBD5E1]'}`}>All</button>
        {SERVICES.map((svc) => (
          <button key={svc.id} onClick={() => setFilter(svc.id)} className={`whitespace-nowrap rounded-xl border px-3 py-2 text-xs font-semibold transition ${filter === svc.id ? 'border-[#047857] bg-[#047857] text-white' : 'border-[#E2E8F0] text-[#64748B] hover:border-[#CBD5E1]'}`}>{svc.label}</button>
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
                    <p className="text-[11px] text-[#64748B]">{formatRelative(trip.created_at)} · {trip.service_type ?? 'standard'} · {trip.payment_method}{trip.driver_name ? ` · ${trip.driver_name}` : ''}</p>
                  </div>
                </div>
                <div className="text-right">
                  <p className="text-sm font-semibold">{formatXaf(trip.fare)}</p>
                  <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${tripStatus(trip.status).cls}`}>{tripStatus(trip.status).label}</span>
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
                  <p className="mt-0.5 text-[11px] text-[#64748B]">{c.user_name} · {c.category} · {formatRelative(c.created_at)}</p>
                  {c.ai_nature && <p className={`mt-1.5 inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${c.ai_priority === 'urgent' ? 'bg-[#DC2626] text-white' : c.ai_priority === 'high' ? 'bg-[#FFF7ED] text-[#C2410C]' : 'bg-[#F5F3FF] text-[#6D28D9]'}`}>AI: {c.ai_nature} · {c.ai_priority}</p>}
                </div>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${c.status === 'open' ? 'bg-[#FFF7ED] text-[#C2410C]' : c.status === 'investigating' ? 'bg-[#FFFBEB] text-[#B45309]' : c.status === 'resolved' ? 'bg-[#D1FAE5] text-[#065F46]' : 'bg-[#F1F5F9] text-[#64748B]'}`}>{c.status}</span>
              </div>
              <p className="mt-3 text-xs text-[#475569]">{c.description}</p>
              {c.admin_response && <div className="mt-3 rounded-lg bg-[#F8FAFC] p-2.5 text-[11px] text-[#334155]"><strong>Admin response:</strong> {c.admin_response}</div>}
              {c.status === 'open' && (
                <>
                  <textarea value={response[c.id] ?? ''} onChange={(e) => setResponse((prev) => ({ ...prev, [c.id]: e.target.value }))} placeholder="Add a response..." rows={2} className="mt-3 w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 text-sm outline-none focus:border-[#047857]" />
                  <div className="mt-2 flex justify-end gap-2">
                    <button onClick={() => resolve(c, 'closed')} disabled={busy === c.id} className="rounded-lg border border-[#E2E8F0] px-3 py-1.5 text-xs font-semibold text-[#64748B] hover:bg-[#F8FAFC]">Close</button>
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
