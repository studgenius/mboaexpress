// Team: trips that ended before their destination, when the passenger said no or did not answer.
import { useCallback, useEffect, useState } from 'react';
import { Phone, TriangleAlert } from 'lucide-react';
import { job } from '@/lib/jobs';
import { formatRelative, formatXaf } from '@/lib/utils';
import { Card } from '@/components/ui';

interface Row { ride: string; at: string; reason: string; answer: 'no' | null; full: number; fare: number; stop_fare: number; km_left: number | null; from: string; to: string; passenger: string | null; passenger_phone: string | null; driver: string | null; driver_phone: string | null }
const WHY: Record<string, string> = { passenger: 'Driver: the passenger wanted to get out', breakdown: 'Driver: breakdown or accident', blocked: 'Driver: road blocked', no_network: 'Driver: no network', danger: 'Driver: did not feel safe', unseen: 'Driver: arrived, but no position', waiting: 'The passenger asked to get out 10 minutes ago and is still in the car' };
const Call = ({ who, name, phone }: { who: string; name: string | null; phone: string | null }) => <a href={phone ? `tel:${phone.replace(/ /g, '')}` : undefined} className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 rounded-xl border border-[#E2E8F0] bg-white px-3 text-sm font-semibold"><Phone size={15} className="shrink-0 text-[#047857]" /><span className="min-w-0"><span className="block text-xs font-normal text-[#5B6B82]">{who}</span><span translate="no" className="block truncate">{name ?? phone}</span></span></a>;

export function AdminTripEnds() {
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(async () => { try { setRows(await job<Row[]>('admin_trip_ends') ?? []); } catch { /* shown again at the next try */ } }, []);
  useEffect(() => { void load(); const t = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 15_000); return () => window.clearInterval(t); }, [load]);
  const close = async (ride: string, credit: boolean) => { setBusy(true); setError(''); try { await job('admin_settle_trip_end', { p_ride: ride, p_credit: credit }); await load(); } catch (e) { setError((e as Error).message); } setBusy(false); };
  if (rows.length === 0) return null;
  return (
    <Card className="mb-5 border-[#FDE68A] p-5">
      <p className="flex items-center gap-2 font-semibold"><TriangleAlert size={17} className="text-[#B45309]" /> <span>Trips ended before the destination</span></p>
      <p className="mt-0.5 text-sm text-[#5B6B82]">Call the passenger first, then the driver.</p>
      {error && <p role="alert" className="mt-2 text-xs font-semibold text-[#B91C1C]">{error}</p>}
      <ul className="mt-2 divide-y divide-[#F1EEE5]">{rows.map((r) => (
        <li key={r.ride} className="py-3.5">
          <p translate="no" className="text-sm font-semibold">{r.from} → {r.to}</p>
          <p className="mt-0.5 text-[13px] text-[#475569]"><span>{WHY[r.reason]}</span>{r.km_left != null && <> · <span>{`${r.km_left} km before the destination`}</span></>} · <span>{formatRelative(r.at)}</span></p>
          <p className={`mt-0.5 text-xs font-semibold ${r.answer === 'no' ? 'text-[#B91C1C]' : 'text-[#B45309]'}`}>{r.answer === 'no' ? 'The passenger says no' : 'The passenger has not answered'}</p>
          <div className="mt-2 flex flex-wrap gap-2"><Call who="Passenger" name={r.passenger} phone={r.passenger_phone} /><Call who="Driver" name={r.driver} phone={r.driver_phone} /></div>
          {r.reason !== 'waiting' && <div className="mt-2 flex flex-wrap gap-2"><button disabled={busy} onClick={() => void close(r.ride, false)} className="min-h-[44px] rounded-xl bg-[#0F172A] px-4 text-sm font-semibold text-white disabled:opacity-50">All is well, close</button>
            {r.fare > r.stop_fare && <button disabled={busy} onClick={() => void close(r.ride, true)} className="min-h-[44px] rounded-xl border border-[#E2E8F0] bg-white px-4 text-sm font-semibold disabled:opacity-50">{`Close and give back ${formatXaf(r.fare - r.stop_fare)}`}</button>}</div>}
        </li>))}</ul>
    </Card>
  );
}
