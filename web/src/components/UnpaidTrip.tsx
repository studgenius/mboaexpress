// A finished trip whose payment never arrived: pay it before booking the next.
import { useCallback, useEffect, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { formatXaf } from '@/lib/utils';
import { Card } from '@/components/ui';
import { FinishTripModal } from '@/components/EndOfTrip';
import type { RideRequest } from '@/lib/types';

export function UnpaidTrip() {
  const { user, refreshProfile } = useAuth();
  const [ride, setRide] = useState<RideRequest | null>(null);
  const [open, setOpen] = useState(false);
  const load = useCallback(async () => {
    if (!user) return;
    const { data: id } = await supabase.rpc('my_unpaid_ride');
    if (!id) { setRide(null); return; }
    const { data } = await supabase.from('ride_requests').select('*').eq('id', id as string).maybeSingle();
    setRide((data as RideRequest | null) ?? null);
  }, [user]);
  useEffect(() => { void load(); }, [load]);
  if (!ride) return null;
  const close = () => { setOpen(false); void load(); void refreshProfile(); };
  return (
    <>
      <Card className="mb-5 flex flex-wrap items-center gap-3 border-[#FDE68A] bg-[#FFFBEB] p-4">
        <AlertCircle size={20} className="shrink-0 text-[#B45309]" />
        <div className="min-w-0 flex-1 basis-48">
          <p className="text-sm font-semibold">{`Your last trip is not paid yet: ${formatXaf(ride.fare)}`}</p>
          <p className="mt-0.5 text-xs text-[#5B6B82]">Pay it to book the next one. If you gave cash, ask your driver to confirm it in their app.</p>
        </div>
        <button onClick={() => setOpen(true)} className="min-h-[44px] w-full rounded-xl bg-[#0F172A] px-5 text-sm font-semibold text-white sm:w-auto">Pay now</button>
      </Card>
      {open && <FinishTripModal ride={ride} driverName={ride.driver_name ?? 'your driver'} onClose={close} onBookAgain={close} />}
    </>
  );
}
