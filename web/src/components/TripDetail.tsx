// Full detail of one trip in a side panel, for passengers (receipt, book
// again, report, archive), drivers (earning, commission, statement) and
// admins (people, money, safety signals).
import { payLabel } from '@/lib/pay-ways';
import { useEffect, useState } from 'react';
import { Archive, ArchiveRestore, CheckCircle2, Circle, Download, Flag, Phone, RotateCcw, ShieldAlert, Star, XCircle } from 'lucide-react';
import { TipPicker } from '@/components/TipPicker';
import { supabase } from '@/lib/supabase';
import { formatXaf, rideTypeLabel, tripValue } from '@/lib/utils';
import { haversineKm } from '@/lib/geo';
import { Drawer, DetailRow } from '@/components/Drawer';
import { RouteStops } from '@/components/RouteStops';
import { printDriverReceipt, printPassengerReceipt } from '@/lib/receipt';
import { breakdownLines, printTripReceipt, type TripReceipt } from '@/lib/finance';
import type { RideRequest } from '@/lib/types';
import { SummaryActions } from '@/components/Summary';

interface Extra {
  driver: { full_name: string | null; vehicle_type: string | null; vehicle_plate: string | null; phone: string | null } | null;
  passenger: { full_name: string | null; phone: string | null } | null;
  tip: number; review: { rating: number; comment: string | null } | null; earning: number | null;
  work: string | null; complaints: number; pinLocked: boolean; receipt: TripReceipt | null; taxId: string | null;
}

const when = (s?: string | null) => (s ? new Date(s).toLocaleString([], { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : null);
const STATUS: Record<string, { label: string; cls: string }> = {
  completed: { label: 'Completed', cls: 'bg-[#D1FAE5] text-[#065F46]' }, cancelled: { label: 'Cancelled', cls: 'bg-[#FEE2E2] text-[#991B1B]' },
  searching: { label: 'Searching', cls: 'bg-[#FFFBEB] text-[#B45309]' }, accepted: { label: 'Driver on the way', cls: 'bg-[#F1F5F9] text-[#0F172A]' },
  arrived: { label: 'Driver at pickup', cls: 'bg-[#F1F5F9] text-[#0F172A]' }, in_progress: { label: 'In progress', cls: 'bg-[#ECFDF5] text-[#047857]' },
};
export const tripStatus = (s: string) => STATUS[s] ?? { label: s.replace(/_/g, ' '), cls: 'bg-[#F1F5F9] text-[#475569]' };

export function TripDetail({ ride, mode, onClose, archived, onArchive, onBookAgain, onReport }: {
  ride: RideRequest | null; mode: 'passenger' | 'driver' | 'admin'; onClose: () => void;
  archived?: boolean; onArchive?: (archive: boolean) => void; onBookAgain?: () => void; onReport?: () => void;
}) {
  const [x, setX] = useState<Extra | null>(null);

  useEffect(() => {
    setX(null);
    if (!ride) return;
    (async () => {
      const [drv, pax, tip, rev, earn, comps, pin, rc, me, wk] = await Promise.all([
        ride.driver_id ? supabase.from('profiles').select('full_name, vehicle_type, vehicle_plate, phone').eq('id', ride.driver_id).maybeSingle() : Promise.resolve({ data: null }),
        mode !== 'passenger' && ride.user_id ? supabase.from('profiles').select(mode === 'admin' ? 'full_name, phone' : 'full_name').eq('id', ride.user_id).maybeSingle() : Promise.resolve({ data: null }),
        supabase.from('ride_tips').select('amount, status').eq('ride_id', ride.id).maybeSingle(),
        supabase.from('ride_reviews').select('rating, comment').eq('ride_id', ride.id).maybeSingle(),
        mode !== 'passenger' ? supabase.from('driver_earnings').select('amount').eq('ride_id', ride.id).maybeSingle() : Promise.resolve({ data: null }),
        mode === 'admin' ? supabase.from('complaints').select('id', { count: 'exact', head: true }).eq('ride_id', ride.id) : Promise.resolve({ count: 0 }),
        mode === 'admin' ? supabase.from('ride_pins').select('locked_until').eq('ride_id', ride.id).maybeSingle() : Promise.resolve({ data: null }),
        mode !== 'passenger' && ride.status === 'completed' ? supabase.from('trip_receipts').select('*').eq('ride_id', ride.id).maybeSingle() : Promise.resolve({ data: null }),
        mode === 'driver' && ride.driver_id ? supabase.from('profiles').select('tax_id').eq('id', ride.driver_id).maybeSingle() : Promise.resolve({ data: null }),
        mode === 'passenger' ? supabase.from('business_trips').select('company').eq('ride_id', ride.id).maybeSingle() : Promise.resolve({ data: null }),
      ]);
      const t = tip.data as { amount: number; status: string } | null;
      setX({
        driver: (drv.data as Extra['driver']) ?? null, passenger: (pax.data as Extra['passenger']) ?? null,
        tip: t && t.status !== 'pledged' ? t.amount : 0, review: (rev.data as Extra['review']) ?? null,
        earning: (earn.data as { amount: number } | null)?.amount ?? null,
        work: (wk.data as { company: string } | null)?.company ?? null,
        complaints: (comps as { count: number | null }).count ?? 0,
        pinLocked: Boolean((pin.data as { locked_until: string | null } | null)?.locked_until),
        receipt: (rc.data as TripReceipt | null) ?? null, taxId: (me.data as { tax_id: string | null } | null)?.tax_id ?? null,
      });
    })();
  }, [ride, mode]);

  if (!ride) return null;
  const st = tripStatus(ride.status);
  const km = ride.pickup_lat != null && ride.pickup_lng != null && ride.destination_lat != null && ride.destination_lng != null
    ? haversineKm({ lat: ride.pickup_lat, lng: ride.pickup_lng }, { lat: ride.destination_lat, lng: ride.destination_lng }) * 1.35 : null;
  const minutes = ride.started_at && ride.completed_at ? Math.max(1, Math.round((new Date(ride.completed_at).getTime() - new Date(ride.started_at).getTime()) / 60000)) : null;
  const steps: { label: string; at: string | null; done: boolean; bad?: boolean }[] = [
    { label: 'Booked', at: ride.created_at, done: true },
    { label: 'Driver assigned', at: null, done: Boolean(ride.driver_id) },
    { label: 'Driver at pickup', at: ride.arrived_at ?? null, done: Boolean(ride.arrived_at) },
    { label: 'Trip started (PIN)', at: ride.started_at ?? null, done: Boolean(ride.started_at) },
    ride.status === 'cancelled'
      ? { label: `Cancelled${ride.cancellation_reason ? `: ${ride.cancellation_reason.replace(/_/g, ' ')}` : ''}`, at: null, done: true, bad: true }
      : { label: ride.completed_by === 'auto' ? 'Arrived (completed automatically)' : 'Arrived', at: ride.completed_at ?? null, done: ride.status === 'completed' },
  ];
  const driverName = x?.driver?.full_name ?? ride.driver_name ?? null;

  return (
    <Drawer open onClose={onClose} title={`${ride.pickup.split(',')[0]} → ${ride.destination.split(',')[0]}`} subtitle={`${when(ride.created_at)} · ${rideTypeLabel(ride.vehicle_type, ride.service_type)}`}
      footer={mode === 'passenger' ? (
        <div className="grid grid-cols-2 gap-2">
          {ride.status === 'completed' && <button onClick={() => printPassengerReceipt({ company: x?.work ?? undefined, id: ride.id, date: when(ride.completed_at ?? ride.created_at) ?? '', pickup: ride.pickup, destination: ride.destination, service: rideTypeLabel(ride.vehicle_type, ride.service_type), driver: driverName, plate: x?.driver?.vehicle_plate ?? null, fare: ride.fare, tip: x?.tip ?? 0, paymentMethod: payLabel(ride.payment_method) || '—', paymentStatus: ride.payment_status === 'paid' ? 'Paid' : (ride.payment_status ?? '—').replace(/_/g, ' '), passenger: 'You' })} className="col-span-2 flex items-center justify-center gap-2 rounded-xl bg-[#0F172A] py-3 text-sm font-semibold text-white"><Download size={16} /> Download receipt (PDF)</button>}
          {ride.status !== 'searching' && <SummaryActions kind="trip" id={ride.id} className="col-span-2" />}
          {onBookAgain && <button onClick={onBookAgain} className="flex items-center justify-center gap-1.5 rounded-xl border border-[#E2E8F0] py-2.5 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC]"><RotateCcw size={14} /> Book again</button>}
          {onArchive && <button onClick={() => onArchive(!archived)} className="flex items-center justify-center gap-1.5 rounded-xl border border-[#E2E8F0] py-2.5 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC]">{archived ? <><ArchiveRestore size={14} /> Restore</> : <><Archive size={14} /> Archive</>}</button>}
          {onReport && <button onClick={onReport} className="col-span-2 flex items-center justify-center gap-1.5 py-1 text-xs font-semibold text-[#B91C1C] hover:underline"><Flag size={13} /> Report a problem with this trip</button>}
        </div>
      ) : mode === 'driver' ? (
        <div className="grid grid-cols-2 gap-2">
          {ride.status === 'completed' && x?.receipt && <button onClick={() => printTripReceipt(x.receipt!, { pickup: ride.pickup, destination: ride.destination, driver: driverName ?? '', plate: x.driver?.vehicle_plate, taxId: x.taxId, tip: x.tip })} className="col-span-2 flex items-center justify-center gap-2 rounded-xl bg-[#0F172A] py-3 text-sm font-semibold text-white"><Download size={16} /> Download receipt (PDF)</button>}
          {ride.status === 'completed' && !x?.receipt && <button onClick={() => printDriverReceipt({
            id: ride.id, date: when(ride.completed_at ?? ride.created_at) ?? '', pickup: ride.pickup, destination: ride.destination,
            service: rideTypeLabel(ride.vehicle_type, ride.service_type), distanceKm: km, durationMin: minutes,
            passenger: x?.passenger?.full_name?.split(' ')[0] ?? 'Passenger', driver: driverName ?? '', plate: x?.driver?.vehicle_plate ?? null,
            fare: tripValue(ride), commission: x?.earning != null ? Math.max(0, tripValue(ride) - x.earning) : 0,
            commissionPct: x?.earning != null && ride.fare ? Math.round(((tripValue(ride) - x.earning) / tripValue(ride)) * 100) : 0,
            earning: x?.earning ?? 0, tip: x?.tip ?? 0, paymentMethod: payLabel(ride.payment_method) || '—',
            paymentStatus: ride.payment_status === 'paid' ? 'Paid' : (ride.payment_status ?? '—').replace(/_/g, ' '),
          })} className="col-span-2 flex items-center justify-center gap-2 rounded-xl bg-[#0F172A] py-3 text-sm font-semibold text-white"><Download size={16} /> Download statement (PDF)</button>}
          {onReport && <button onClick={onReport} className="col-span-2 flex items-center justify-center gap-1.5 py-1 text-xs font-semibold text-[#B91C1C] hover:underline"><Flag size={13} /> Report a problem with this trip</button>}
        </div>
      ) : undefined}>
      <div className="space-y-5">
        <div className="flex items-center justify-between">
          <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${st.cls}`}>{st.label}</span>
          <span className="font-display text-2xl font-bold">{formatXaf(ride.fare)}</span>
        </div>
        {mode === 'passenger' && ride.status === 'completed' && ride.driver_id && <TipPicker rideId={ride.id} driverName={driverName ?? 'your driver'} />}
        {mode !== 'passenger' && ride.status === 'completed' && x && (
          <div className="overflow-hidden rounded-2xl ring-1 ring-[#D1FAE5]">
            <div className="bg-gradient-to-br from-[#047857] to-[#065F46] p-4 text-white">
              <p className="text-[12px] text-[#D1FAE5]">{mode === 'driver' ? 'You earned' : 'Driver earned'}</p>
              <p className="font-display text-2xl font-bold">{formatXaf((x.earning ?? 0) + x.tip)}</p>
              {x.receipt && <p className="mt-0.5 text-[12px] text-[#D1FAE5]">Receipt {x.receipt.receipt_no}</p>}
            </div>
            {x.receipt ? (
              <div className="bg-white p-4">
                <p className="mb-2 text-[12px] font-bold uppercase tracking-wider text-[#5B6B82]">How it was calculated</p>
                <ul className="space-y-1.5 text-sm">
                  {breakdownLines(x.receipt, x.tip).map((l, i) => (
                    <li key={i} className={`flex items-baseline justify-between gap-3 ${l.kind === 'total' ? 'border-t border-[#E2E8F0] pt-1.5 font-semibold' : l.kind === 'grand' ? 'border-t-2 border-[#0F172A] pt-2 font-display text-base font-bold' : ''}`}>
                      <span className="min-w-0">{l.label}{l.detail && <span className="ml-1 text-[12px] font-normal text-[#5B6B82]">{l.detail}</span>}</span>
                      <span className={`shrink-0 tabular-nums ${l.amount < 0 ? 'text-[#B91C1C]' : ''}`}>{l.amount < 0 ? '− ' : ''}{formatXaf(Math.abs(l.amount))}</span>
                    </li>
                  ))}
                </ul>
                {x.receipt.estimated && <p className="mt-2 text-[11px] text-[#5B6B82]">Distance and time worked out from the map for this trip.</p>}
                <p className="mt-2 text-[11px] text-[#5B6B82]">Tax withheld by MboaExpress: 0 FCFA. You declare this income.</p>
              </div>
            ) : <p className="bg-white p-4 text-[12px] text-[#5B6B82]">Fare {formatXaf(tripValue(ride))} · commission {formatXaf(x.earning != null ? Math.max(0, tripValue(ride) - x.earning) : 0)}{x.tip ? ` · tip ${formatXaf(x.tip)}` : ''}</p>}
          </div>
        )}
        <RouteStops pickup={ride.pickup} destination={ride.destination} />

        <div>
          <p className="text-[12px] font-bold uppercase tracking-wider text-[#5B6B82]">Journey</p>
          <ol className="mt-2 space-y-2.5">
            {steps.map((s) => (
              <li key={s.label} className="flex items-start gap-3 text-sm">
                {s.bad ? <XCircle size={18} className="mt-px shrink-0 text-[#DC2626]" /> : s.done ? <CheckCircle2 size={18} className="mt-px shrink-0 text-[#047857]" /> : <Circle size={18} className="mt-px shrink-0 text-[#CBD5E1]" />}
                <span className={`flex-1 ${s.done ? 'text-[#0F172A]' : 'text-[#5B6B82]'}`}>{s.label}</span>
                {s.at && <span className="text-[12px] text-[#5B6B82]">{when(s.at)}</span>}
              </li>
            ))}
          </ol>
        </div>

        <div>
          <p className="text-[12px] font-bold uppercase tracking-wider text-[#5B6B82]">Details</p>
          <div className="divide-y divide-[#F1F5F9]">
            {x?.work != null && <DetailRow label="Business trip" value={x.work ? <span translate="no">{x.work}</span> : 'Yes'} />}
            <DetailRow label="Driver" value={driverName ? `${driverName}${x?.driver?.vehicle_plate ? ` · ${x.driver.vehicle_plate}` : ''}` : '—'} />
            {mode !== 'passenger' && <DetailRow label="Passenger" value={mode === 'driver' ? x?.passenger?.full_name?.split(' ')[0] ?? '—' : x?.passenger?.full_name ?? '—'} />}
            <DetailRow label="Distance (est.)" value={km ? `${km.toFixed(1)} km` : '—'} />
            <DetailRow label="Duration" value={minutes ? `${minutes} min` : '—'} />
            <DetailRow label="Passengers" value={ride.passenger_count ?? 1} />
            <DetailRow label="Payment" value={`${payLabel(ride.payment_method) || '—'} · ${ride.payment_status === 'paid' ? 'paid' : (ride.payment_status ?? '—').replace(/_/g, ' ')}`} />
            {x && x.tip > 0 && <DetailRow label="Tip" value={formatXaf(x.tip)} />}
            {mode === 'admin' && x?.earning != null && <DetailRow label="Driver earning / commission" value={`${formatXaf(x.earning)} / ${formatXaf(Math.max(0, tripValue(ride) - x.earning))}`} />}
            <DetailRow label="Trip no." value={<span className="font-mono text-xs">{ride.id.slice(0, 8).toUpperCase()}</span>} />
          </div>
        </div>

        {x?.review && (
          <div className="rounded-2xl bg-[#FFFBEB] p-4 ring-1 ring-[#FDE68A]">
            <p className="flex items-center gap-1 text-sm font-semibold">{Array.from({ length: 5 }, (_, i) => <Star key={i} size={14} className={i < x.review!.rating ? 'text-[#F59E0B]' : 'text-[#E2E8F0]'} fill="currentColor" />)}<span className="ml-1">{mode === 'passenger' ? 'Your review' : 'Passenger review'}</span></p>
            {x.review.comment && <p className="mt-1 text-xs text-[#475569]">“{x.review.comment}”</p>}
          </div>
        )}

        {mode === 'admin' && x && (
          <div className="space-y-2">
            <p className="text-[12px] font-bold uppercase tracking-wider text-[#5B6B82]">Contact & signals</p>
            <div className="grid grid-cols-2 gap-2">
              {x.driver?.phone && <a href={`tel:${x.driver.phone}`} className="flex items-center justify-center gap-1.5 rounded-xl border border-[#E2E8F0] py-2.5 text-xs font-semibold hover:bg-[#F8FAFC]"><Phone size={13} /> Call driver</a>}
              {x.passenger?.phone && <a href={`tel:${x.passenger.phone}`} className="flex items-center justify-center gap-1.5 rounded-xl border border-[#E2E8F0] py-2.5 text-xs font-semibold hover:bg-[#F8FAFC]"><Phone size={13} /> Call passenger</a>}
            </div>
            <div className="flex flex-wrap gap-1.5 text-[12px]">
              <span className={`flex items-center gap-1 rounded-full px-2.5 py-1 ring-1 ${x.complaints ? 'bg-[#FFFBEB] text-[#B45309] ring-[#FDE68A]' : 'bg-[#F8FAFC] ring-[#E2E8F0]'}`}><Flag size={11} /> {x.complaints} complaints</span>
              {x.pinLocked && <span className="flex items-center gap-1 rounded-full bg-[#FEF2F2] px-2.5 py-1 text-[#B91C1C] ring-1 ring-[#FECACA]"><ShieldAlert size={11} /> PIN locked out</span>}
            </div>
          </div>
        )}
      </div>
    </Drawer>
  );
}
