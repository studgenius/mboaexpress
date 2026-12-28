// The seats a passenger booked on shared trips, with the way to give them back.
import { TripTools } from '@/components/TripTools';
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { Phone } from 'lucide-react';
import { showTripTime } from '@/lib/abroad';
import { useCountry } from '@/lib/country-config';
import { useCoRidePeople } from '@/components/Carpool';
import { plainError } from '@/lib/jobs';
import { Card } from '@/components/ui';
import { RouteLine } from '@/components/RouteStops';
import type { CoRide, CoRideBooking } from '@/lib/types';

type Seat = CoRideBooking & { corides: CoRide | null };

export function CoRideSeats({ refresh, onChange }: { refresh: number; onChange: () => void }) {
  const { user } = useAuth();
  const [seats, setSeats] = useState<Seat[]>([]);
  const { formatCurrency } = useCountry();
  const people = useCoRidePeople(seats.map((x) => x.id).join());
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    if (!user) return;
    const { data } = await supabase.from('coride_bookings').select('*').eq('passenger_id', user.id).eq('status', 'confirmed').order('created_at', { ascending: false }).limit(20);
    const list = (data as CoRideBooking[]) ?? [];
    if (!list.length) { setSeats([]); return; }
    const { data: trips } = await supabase.from('corides').select('*').in('id', list.map((b) => b.coride_id));
    const byId = new Map(((trips as CoRide[]) ?? []).map((c) => [c.id, c]));
    setSeats(list.map((b) => ({ ...b, corides: byId.get(b.coride_id) ?? null })).filter((b) => b.corides && new Date(b.corides.departure_time).getTime() > Date.now() - 6 * 3600_000));
  }, [user]);
  useEffect(() => { void load(); }, [load, refresh]);
  const cancel = async (id: string) => {
    if (!window.confirm('Give your seat back? The owner is told at once.')) return;
    setBusy(id); setError('');
    const { error: e } = await supabase.rpc('cancel_coride_seat', { p_booking: id });
    setBusy('');
    if (e) setError(plainError(e.message));
    void load(); onChange();
  };
  if (!seats.length) return null;
  return (
    <Card className="mb-5 p-5">
      <h2 className="font-display text-[15px] font-semibold text-[#0F172A]">Your seats</h2>
      <div className="mt-2 divide-y divide-[#F1F5F9]">
        {seats.map((b) => (
          <div key={b.id} className="flex flex-wrap items-center gap-3 py-3">
            <div className="min-w-0 flex-1 basis-48">
              <RouteLine pickup={b.corides!.pickup} destination={b.corides!.destination} />
              <p className="mt-1 text-xs text-[#5B6B82]"><b translate="no" className="text-[#0F172A]">{showTripTime(b.corides!.departure_time)}</b> · <span translate="no">{b.corides!.owner_name}{b.corides!.vehicle_info ? `, ${b.corides!.vehicle_info}` : ''}</span> · <span>{b.seats_booked === 1 ? '1 seat' : `${b.seats_booked} seats`}</span></p>
              {people[b.id]?.plate && <p className="mt-0.5 text-xs text-[#475569]"><span>Plate to check:</span> <b translate="no" className="text-[#0F172A]">{people[b.id].plate}</b></p>}
              <p className="mt-0.5 text-xs text-[#475569]"><span>To pay the driver:</span> <b translate="no">{formatCurrency(b.corides!.price_per_seat * b.seats_booked)}</b> (<span>{b.payment_method}</span>)</p>
            </div>
            {people[b.id]?.phone && <a href={`tel:${people[b.id].phone!.replace(/[^\d+]/g, '')}`} className="mbx-line flex min-h-[44px] items-center gap-1.5 rounded-xl px-4 text-xs font-semibold text-[#047857]"><Phone size={14} /> <span>Call the driver</span></a>}
            <button onClick={() => cancel(b.id)} disabled={busy === b.id} className="min-h-[44px] rounded-xl border border-[#E2E8F0] px-4 text-xs font-semibold text-[#B91C1C] disabled:opacity-50">Give back</button>
            <TripTools className="w-full" trip={{ id: b.id, at: b.corides!.departure_time, from: b.corides!.pickup, to: b.corides!.destination, who: [b.corides!.owner_name, people[b.id]?.plate].filter(Boolean).join(' · ') }} />
          </div>
        ))}
      </div>
      <p className="mt-1 text-xs text-[#5B6B82]">Your driver sees your first name and your number until the end of the trip.</p>
      {error && <p role="alert" className="mt-2 text-xs font-semibold text-[#B91C1C]">{error}</p>}
    </Card>
  );
}
