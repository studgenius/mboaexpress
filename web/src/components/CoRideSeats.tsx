// The seats a passenger booked on shared trips, with the way to give them back.
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { formatTime } from '@/lib/utils';
import { plainError } from '@/lib/jobs';
import { Card } from '@/components/ui';
import { RouteLine } from '@/components/RouteStops';
import type { CoRide, CoRideBooking } from '@/lib/types';

type Seat = CoRideBooking & { corides: CoRide | null };

export function CoRideSeats({ refresh, onChange }: { refresh: number; onChange: () => void }) {
  const { user } = useAuth();
  const [seats, setSeats] = useState<Seat[]>([]);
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
      <p className="text-xs font-bold uppercase tracking-wider text-[#94A3B8]">Your seats</p>
      <div className="mt-2 divide-y divide-[#F1F5F9]">
        {seats.map((b) => (
          <div key={b.id} className="flex flex-wrap items-center gap-3 py-3">
            <div className="min-w-0 flex-1 basis-48">
              <RouteLine pickup={b.corides!.pickup} destination={b.corides!.destination} />
              <p className="mt-1 text-xs text-[#64748B]">{formatTime(b.corides!.departure_time)} · {b.corides!.owner_name} · {`${b.seats_booked} seat${b.seats_booked > 1 ? 's' : ''}`}</p>
            </div>
            <button onClick={() => cancel(b.id)} disabled={busy === b.id} className="min-h-[44px] rounded-xl border border-[#E2E8F0] px-4 text-xs font-semibold text-[#B91C1C] disabled:opacity-50">Give back</button>
          </div>
        ))}
      </div>
      {error && <p role="alert" className="mt-2 text-xs font-semibold text-[#B91C1C]">{error}</p>}
    </Card>
  );
}
