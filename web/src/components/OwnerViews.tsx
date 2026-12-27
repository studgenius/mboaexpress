import { plainError } from '@/lib/jobs';
import { MoneyInput } from '@/components/MoneyInput';
import { useState, useEffect } from 'react';
import { CarFront, Plus, Users, Clock3, CheckCircle2, X, TrendingUp, Star } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { formatXaf, formatTime, formatRelative, timeUntil } from '@/lib/utils';
import { StatCard, PageHeader, Card, SectionHeader, EmptyState, Spinner, NumberStepper } from '@/components/ui';
import type { CoRide, CoRideBooking } from '@/lib/types';
import { RouteStops, RouteLine, shortRoute } from '@/components/RouteStops';
import { StartReminder } from '@/components/StartGuide';
import { tripIso } from '@/lib/abroad';
import { translate } from '@/i18n';
import { LocationAutocomplete } from '@/components/LocationAutocomplete';
import { useCoRidePeople } from '@/components/Carpool';

export function OwnerHome({ onNavigate }: { onNavigate: (v: string) => void }) {
  const { profile } = useAuth();
  const [corides, setCorides] = useState<CoRide[]>([]);
  const [bookings, setBookings] = useState<CoRideBooking[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!profile) return;
    supabase.from('corides').select('*').eq('owner_id', profile.id).order('created_at', { ascending: false }).then(({ data: cd }) => {
      const cl = (cd as CoRide[]) ?? [];
      setCorides(cl);
      if (cl.length > 0) {
        supabase.from('coride_bookings').select('*').in('coride_id', cl.map((c) => c.id)).order('created_at', { ascending: false }).then(({ data: bd }) => {
          setBookings((bd as CoRideBooking[]) ?? []);
          setLoading(false);
        });
      } else { setLoading(false); }
    });
  }, [profile]);

  const totalSeats = bookings.filter((b) => b.status === 'confirmed').reduce((s, b) => s + b.seats_booked, 0);
  const revenue = corides.reduce((s, c) => s + (c.total_seats - c.available_seats) * c.price_per_seat, 0);

  return (
    <>
      <PageHeader title={`Hello, ${profile?.full_name?.split(' ')[0] ?? 'Owner'}`} subtitle="Manage your carpool services." action={
        <button onClick={() => onNavigate('create')} className="flex w-fit items-center gap-2 rounded-xl bg-[#0F172A] px-4 py-3 text-sm font-semibold text-white shadow-[0_8px_18px_rgba(13,47,53,0.14)] transition hover:-translate-y-0.5 hover:bg-[#1E293B]"><Plus size={17} /> Create carpool</button>
      } />
      <StartReminder onNavigate={onNavigate} />
      <div className="mb-7 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <StatCard label="Active carpools" tone="emerald" value={corides.filter((c) => c.status === 'open').length} sub="open for booking" icon={<CarFront size={17} />} />
        <StatCard label="Seats booked" tone="sky" value={totalSeats} sub="across your carpools" icon={<Users size={17} />} />
        <StatCard label="Revenue" tone="amber" value={formatXaf(revenue)} sub="from booked seats" icon={<TrendingUp size={17} />} />
        <StatCard label="Rating" tone="violet" value={profile?.rating ? profile.rating.toFixed(1) : '—'} sub="from passengers" icon={<Star size={17} />} />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <SectionHeader title="Your active carpools" subtitle="Open offers" action={<button onClick={() => onNavigate('corides')} className="text-xs font-semibold text-[#047857]">View all →</button>} />
          {loading ? <Spinner /> : corides.filter((c) => c.status === 'open').length === 0 ? (
            <EmptyState icon={<CarFront size={24} />} title="No active carpools" subtitle="Create one to start offering seats." />
          ) : (
            <div className="divide-y divide-[#F1F5F9]">
              {corides.filter((c) => c.status === 'open').slice(0, 4).map((cr) => (
                <div key={cr.id} className="px-5 py-4 sm:px-6">
                  <div className="flex items-center justify-between">
                    <div>
                      <RouteLine pickup={cr.pickup} destination={cr.destination} />
                      <p className="mt-0.5 text-[12px] text-[#5B6B82]"><Clock3 size={11} className="mr-1 inline" />{timeUntil(cr.departure_time)}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-xs font-semibold"><span translate="no">{formatXaf(cr.price_per_seat)}</span> <span className="font-normal text-[#5B6B82]">per seat</span></p>
                      <p className="mt-0.5 text-[11px] text-[#5B6B82]">{cr.available_seats}/{cr.total_seats} available</p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
        <Card>
          <SectionHeader title="Recent bookings" subtitle="Passengers who reserved seats" action={<button onClick={() => onNavigate('bookings')} className="text-xs font-semibold text-[#047857]">View all →</button>} />
          {loading ? <Spinner /> : bookings.length === 0 ? (
            <EmptyState icon={<Users size={24} />} title="No bookings yet" subtitle="Passenger reservations will appear here." />
          ) : (
            <div className="divide-y divide-[#F1F5F9]">
              {bookings.slice(0, 5).map((b) => (
                <div key={b.id} className="flex items-center justify-between px-5 py-3.5 sm:px-6">
                  <div className="flex items-center gap-3">
                    <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#FEF9C3] text-[#854D0E]"><Users size={15} /></div>
                    <div>
                      <p className="text-xs font-semibold">{b.passenger_name}</p>
                      <p className="text-[11px] text-[#5B6B82]">{b.seats_booked} seat(s) · {b.payment_method} · {formatRelative(b.created_at)}</p>
                    </div>
                  </div>
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${b.status === 'confirmed' ? 'bg-[#D1FAE5] text-[#065F46]' : 'bg-[#F1F5F9] text-[#5B6B82]'}`}>{b.status}</span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </>
  );
}

export function MyCoRides() {
  const { profile } = useAuth();
  const [corides, setCorides] = useState<CoRide[]>([]);
  const [loading, setLoading] = useState(true);

  const load = () => {
    if (!profile) return;
    supabase.from('corides').select('*').eq('owner_id', profile.id).order('created_at', { ascending: false }).then(({ data }) => {
      setCorides((data as CoRide[]) ?? []);
      setLoading(false);
    });
  };
  useEffect(load, [profile]);

  const cancel = async (id: string) => {
    if (!window.confirm(translate('Cancel this trip? The passengers who booked are told at once.'))) return;
    await supabase.from('corides').update({ status: 'cancelled' }).eq('id', id);
    load();
  };

  return (
    <>
      <PageHeader title="My carpools" subtitle="All your carpool offers." />
      <Card>
        {loading ? <Spinner /> : corides.length === 0 ? (
          <EmptyState icon={<CarFront size={24} />} title="No carpools yet" subtitle="Create your first carpool to offer seats." />
        ) : (
          <div className="divide-y divide-[#F1F5F9]">
            {corides.map((cr) => (
              <div key={cr.id} className="px-5 py-4 sm:px-6">
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#ECFDF5] text-[#047857]"><CarFront size={18} /></div>
                    <div>
                      <RouteLine pickup={cr.pickup} destination={cr.destination} />
                      <p className="mt-0.5 text-[12px] text-[#5B6B82]">{formatTime(cr.departure_time)} · {cr.vehicle_info}</p>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-semibold">{formatXaf(cr.price_per_seat)}<span className="text-[12px] font-normal text-[#5B6B82]"> per seat</span></p>
                    <p className="mt-0.5 text-[12px] text-[#5B6B82]">{cr.available_seats}/{cr.total_seats} available</p>
                  </div>
                </div>
                <div className="mt-3 flex items-center justify-between">
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${cr.status === 'open' ? 'bg-[#D1FAE5] text-[#065F46]' : cr.status === 'full' ? 'bg-[#FFFBEB] text-[#B45309]' : 'bg-[#F1F5F9] text-[#5B6B82]'}`}>{cr.status}</span>
                  {cr.status === 'open' && <button onClick={() => cancel(cr.id)} className="text-xs font-semibold text-[#B45309] hover:underline">Cancel offer</button>}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </>
  );
}

export function CreateCoRide() {
  const { profile } = useAuth();
  const [pickup, setPickup] = useState('');
  const [destination, setDestination] = useState('');
  const [departure, setDeparture] = useState('');
  const [seats, setSeats] = useState(4);
  const [price, setPrice] = useState(2000);
  const [vehicleInfo, setVehicleInfo] = useState(profile?.vehicle_type ?? '');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const at = tripIso(departure);
    if (!at || new Date(at).getTime() < Date.now() + 30 * 60_000) { setMsg('Could not publish: choose a departure at least 30 minutes from now.'); return; }
    setBusy(true); setMsg('');
    const { error } = await supabase.from('corides').insert({
      owner_id: profile?.id, owner_name: profile?.full_name ?? 'Owner',
      pickup, destination, departure_time: at,
      total_seats: seats, available_seats: seats, price_per_seat: price, vehicle_info: vehicleInfo, status: 'open',
    });
    setBusy(false);
    if (error) { setMsg(error.message.includes('OWNER_NOT_APPROVED') ? 'Could not publish: your file must be approved first. Send your photo and papers from the home page.' : plainError(error.message, 'Could not create carpool')); return; }
    setMsg('Carpool published! Passengers can now book.');
    setPickup(''); setDestination(''); setDeparture('');
  };

  return (
    <>
      <PageHeader title="Create a carpool" subtitle="Offer seats in your private vehicle." />
      <div className="mx-auto max-w-lg">
        <Card className="p-6">
          <div className="space-y-3">
            <div>
              <LocationAutocomplete label="Meeting point" value={pickup} onChange={setPickup} icon="pickup" placeholder="e.g. Bastos, Yaoundé" />
            </div>
            <div>
              <LocationAutocomplete label="Drop-off point" value={destination} onChange={setDestination} icon="destination" placeholder="e.g. Akwa, Douala" />
              <p className="mt-1.5 text-xs text-[#5B6B82]">Write the city too: passengers search by city.</p>
            </div>
            <div>
              <span className="mb-1.5 block text-[12px] font-semibold text-[#5B6B82]">DEPARTURE TIME</span>
              <input type="datetime-local" value={departure} onChange={(e) => setDeparture(e.target.value)} className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] py-3 px-3 text-sm outline-none transition focus:border-[#047857]" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <span className="mb-1.5 block text-[12px] font-semibold text-[#5B6B82]">TOTAL SEATS</span>
                <NumberStepper compact label="Seats" value={seats} min={1} max={8} onChange={setSeats} />
              </div>
              <div>
                <span className="mb-1.5 block text-[12px] font-semibold text-[#5B6B82]">PRICE / SEAT (FCFA)</span>
                <MoneyInput value={price} onValue={(v) => setPrice(Number(v))} className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] py-3 px-3 text-sm outline-none transition focus:border-[#047857]" />
              </div>
            </div>
            <div>
              <span className="mb-1.5 block text-[12px] font-semibold text-[#5B6B82]">VEHICLE INFO</span>
              <input value={vehicleInfo} onChange={(e) => setVehicleInfo(e.target.value)} placeholder="e.g. Toyota Corolla, grey" className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] py-3 px-3 text-sm outline-none transition focus:border-[#047857]" />
              <p className="mt-1.5 text-xs text-[#5B6B82]">Do not write the plate: only passengers with a seat receive it.</p>
            </div>
          </div>
          <button onClick={submit} disabled={busy || !pickup || !destination || !departure} className="mt-5 w-full rounded-xl bg-[#0F172A] py-3.5 text-sm font-semibold text-white transition hover:bg-[#1E293B] disabled:opacity-60">
            {busy ? 'Publishing...' : 'Publish carpool'}
          </button>
          {msg && <p className={`mt-3 flex items-center gap-2 text-sm font-semibold ${msg.includes('Could not') ? 'text-red-600' : 'text-[#047857]'}`}>{msg.includes('Could not') ? <X size={16} /> : <CheckCircle2 size={16} />}{msg}</p>}
        </Card>
      </div>
    </>
  );
}

export function OwnerBookings() {
  const { profile } = useAuth();
  const [corides, setCorides] = useState<CoRide[]>([]);
  const [bookings, setBookings] = useState<CoRideBooking[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!profile) return;
    supabase.from('corides').select('*').eq('owner_id', profile.id).order('created_at', { ascending: false }).then(({ data: cd }) => {
      const cl = (cd as CoRide[]) ?? [];
      setCorides(cl);
      if (cl.length > 0) {
        supabase.from('coride_bookings').select('*').in('coride_id', cl.map((c) => c.id)).order('created_at', { ascending: false }).then(({ data: bd }) => {
          setBookings((bd as CoRideBooking[]) ?? []);
          setLoading(false);
        });
      } else { setLoading(false); }
    });
  }, [profile]);

  const people = useCoRidePeople(bookings.filter((b) => b.status === 'confirmed').map((b) => b.id).join());
  const corideMap = new Map(corides.map((c) => [c.id, c]));

  return (
    <>
      <PageHeader title="Bookings" subtitle="Passengers who reserved seats on your carpools." />
      <Card>
        {loading ? <Spinner /> : bookings.length === 0 ? (
          <EmptyState icon={<Users size={24} />} title="No bookings yet" subtitle="When passengers book your carpools, they'll appear here." />
        ) : (
          <div className="divide-y divide-[#F1F5F9]">
            {bookings.map((b) => {
              const cr = corideMap.get(b.coride_id);
              return (
                <div key={b.id} className="flex items-center justify-between px-5 py-4 sm:px-6">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#FEF9C3] text-[#854D0E]"><Users size={18} /></div>
                    <div>
                      <p className="text-sm font-semibold">{b.passenger_name}</p>
                      {people[b.id]?.phone && <a href={`tel:${people[b.id].phone!.replace(/[^\d+]/g, '')}`} className="inline-flex min-h-[44px] items-center text-[13px] font-semibold text-[#047857] underline">Call the passenger</a>}
                      <p className="mt-0.5 text-[12px] text-[#5B6B82]">{cr ? shortRoute(cr.pickup, cr.destination) : 'Carpool'} · {b.seats_booked} seat(s) · {b.payment_method} · {formatRelative(b.created_at)}</p>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-semibold">{cr ? formatXaf(cr.price_per_seat * b.seats_booked) : '--'}</p>
                    <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${b.status === 'confirmed' ? 'bg-[#D1FAE5] text-[#065F46]' : 'bg-[#F1F5F9] text-[#5B6B82]'}`}>{b.status}</span>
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
