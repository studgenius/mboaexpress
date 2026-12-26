// Proof of booking the driver shows at a check on the road. Kept on the phone
// for the trip, so it still opens without network.
import { useEffect, useState } from 'react';
import { FileCheck2 } from 'lucide-react';
import { Drawer } from '@/components/Drawer';
import { job } from '@/lib/jobs';
import { formatXaf } from '@/lib/utils';
import { language } from '@/i18n';
import { useAuth } from '@/lib/auth';
import { readOffline, saveOffline } from '@/lib/offline';

interface Proof { reference: string; booked_at: string; pickup_at: string; pickup: string; destination: string; passenger: string; phone: string | null; driver: string | null; plate: string | null; vehicle: string | null; fare: number; authorisation: string | null }
const at = (d: string) => new Date(d).toLocaleString(language() === 'fr' ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export function BookingProof({ rideId }: { rideId: string }) {
  const { user } = useAuth();
  const [p, setP] = useState<Proof | null>(null);
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState('');
  // Read as soon as the trip is accepted: a check can happen where there is no network.
  useEffect(() => { setP(null); setErr(''); job<Proof>('booking_proof', { p_ride: rideId }).then((x) => { setP(x); saveOffline(user?.id, `proof-${rideId}`, x, 12); })
    .catch((e) => { const kept = readOffline<Proof>(user?.id, `proof-${rideId}`); if (kept) setP(kept); else setErr((e as Error).message); }); }, [rideId, user?.id]);
  const rows: [string, string | null | undefined][] = p ? [['Booked on', at(p.booked_at)], ['Pickup time', at(p.pickup_at)], ['From', p.pickup], ['To', p.destination], ['Passenger', p.passenger], ['Passenger phone', p.phone], ['Driver', p.driver], ['Number plate', p.plate], ['Transport authorisation', p.authorisation], ['Fare', formatXaf(p.fare)]] : [];
  return (
    <>
      <button onClick={() => setOpen(true)} className="mt-3 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#E2E8F0] text-sm font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"><FileCheck2 size={16} className="text-[#047857]" /> Proof of booking</button>
      <Drawer open={open} onClose={() => setOpen(false)} title="Proof of booking" subtitle="Booked in advance with MboaExpress">
        {p ? <><p className="rounded-2xl bg-[#0F172A] px-4 py-3 text-center font-display text-2xl font-bold tracking-wider text-white" translate="no">{p.reference}</p>
          <dl className="mt-4 divide-y divide-[#F1F5F9]">{rows.filter(([, v]) => v).map(([k, v]) => <div key={k} className="grid grid-cols-[110px_minmax(0,1fr)] gap-3 py-3 text-sm"><dt className="text-[#5B6B82]">{k}</dt><dd translate="no" className="break-words font-semibold">{v}</dd></div>)}</dl>
          <p className="mt-3 text-[12px] text-[#5B6B82]">Show it to the police or the transport authority only. Do not send it to anyone.</p></>
          : <p className="text-sm text-[#475569]">{err || 'Loading…'}</p>}
      </Drawer>
    </>
  );
}
