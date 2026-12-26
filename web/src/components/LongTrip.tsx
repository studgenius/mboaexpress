// A trip to another city that is more than one way: back the same day, or the driver
// stays some nights. The same words for the passenger who books, the driver who accepts,
// and both during the trip, when a night can still be added.
import { useCallback, useEffect, useState } from 'react';
import { BedDouble, CarFront } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { job } from '@/lib/jobs';
import { formatXaf } from '@/lib/utils';
import { language } from '@/i18n';
import { Card, NumberStepper, Price } from '@/components/ui';

export type Back = 'one_way' | 'same_day' | 'stay';
export interface LongPlan { back: Back; nights: number; lodged: boolean }
export interface LongTripInfo { back: Back; nights: number; lodged: boolean }

const youStay = (n: number) => (n === 1 ? 'You stay 1 night' : `You stay ${n} nights`);
const heStays = (n: number) => (n === 1 ? 'Your driver stays 1 night' : `Your driver stays ${n} nights`);
const day = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(language() === 'fr' ? 'fr-FR' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

/** One way, back the same day, or the driver stays. */
export function PlanChoice({ plan, onChange, sameDay, leaving }: { plan: LongPlan; onChange: (p: LongPlan) => void; sameDay: boolean; leaving: string }) {
  const set = (p: Partial<LongPlan>) => onChange({ ...plan, ...p });
  const back = plan.back === 'one_way' || !leaving ? null : new Date(Date.parse(`${leaving.slice(0, 10)}T12:00:00Z`) + (plan.back === 'stay' ? plan.nights : 0) * 86400_000).toISOString().slice(0, 10);
  return (
    <div className="space-y-2">
      <div role="radiogroup" aria-label="Type of trip" className="flex rounded-xl bg-[#F6F3EA] p-1">
        {([['one_way', 'One way'], ['same_day', 'Same day'], ['stay', 'With nights']] as const).map(([k, t]) => (
          <button key={k} role="radio" aria-checked={plan.back === k} disabled={k === 'same_day' && !sameDay} onClick={() => set({ back: k, nights: k === 'stay' ? Math.max(plan.nights, 1) : plan.nights })}
            className={`min-h-[44px] flex-1 rounded-lg px-1 text-[13px] font-semibold transition disabled:opacity-40 ${plan.back === k ? 'bg-white text-[#0F172A] shadow-[0_0_0_1px_#C9A227]' : 'text-[#475569]'}`}>{t}</button>
        ))}
      </div>
      {!sameDay && <p className="px-1 text-xs text-[#5B6B82]">Too far to come back the same day: the driver must rest.</p>}
      {plan.back === 'stay' && (
        <div className="rounded-xl border border-[#ECE8DD] bg-[#FDFBF4] p-3">
          <NumberStepper inline compact label="Nights there" icon={<BedDouble size={16} />} value={plan.nights} min={1} max={14} onChange={(n) => set({ nights: n })} />
          <label className="mt-2 flex min-h-[44px] items-center gap-3 border-t border-[#ECE8DD] pt-2 text-[13px] text-[#0F172A]"><input type="checkbox" checked={plan.lodged} onChange={(e) => set({ lodged: e.target.checked })} className="h-5 w-5 shrink-0 accent-[#047857]" /> <span><span className="block font-semibold">I give the driver a room and meals</span><span className="block text-xs text-[#5B6B82]">Otherwise they are in the price.</span></span></label>
        </div>
      )}
      {back && <p className="px-1 text-xs text-[#5B6B82]"><span>Back on</span> <b translate="no" className="text-[#0F172A]">{day(back)}</b></p>}
    </div>
  );
}

/** What the driver reads before he accepts. */
export function LongTripTags({ trip, ownCar }: { trip?: LongTripInfo | null; ownCar: boolean }) {
  if (!trip && !ownCar) return null;
  const tag = 'inline-flex items-center gap-1 rounded-full border border-[#C9A227] px-2 py-0.5 text-[11px] font-semibold text-[#7A5F0B]';
  return (
    <span className="mt-1 flex flex-wrap gap-1.5">
      {ownCar && <span className={tag}><CarFront size={12} /> <span>You drive the passenger’s car</span></span>}
      {trip?.back === 'same_day' && <span className={tag}>There and back, same day</span>}
      {trip?.back === 'stay' && <span className={tag}><BedDouble size={12} /> <span>{youStay(trip.nights)}</span></span>}
      {trip?.back === 'stay' && <span className={tag}>{trip.lodged ? 'Room and meals given by the passenger' : 'Room and meals paid in the price'}</span>}
    </span>
  );
}

interface Stay { back: Back; nights: number; lodged: boolean; own_car: boolean; max_more: number; amount: number | null; return_on: string | null; asked: { id: string; status: 'pending' | 'accepted' | 'declined'; amount: number; nights: number; lodged: boolean } | null }
/** During the trip: the nights agreed, and the question "can you stay longer?". */
export function StayCard({ rideId, role, status, onChanged }: { rideId: string; role: 'passenger' | 'driver'; status: string; onChanged?: () => void }) {
  const [s, setS] = useState<Stay | null>(null);
  const [asking, setAsking] = useState(false);
  const [more, setMore] = useState(1);
  const [lodged, setLodged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(async () => { const { data } = await supabase.rpc('trip_stay', { p_ride: rideId, p_more: more, p_lodged: lodged }); if (data) setS(data as Stay); }, [rideId, more, lodged]);
  useEffect(() => { void load(); const t = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 15000); return () => window.clearInterval(t); }, [load, status]);
  if (!s) return null;
  const act = async (fn: string, args: Record<string, unknown>) => {
    setBusy(true); setError('');
    try { await job(fn, args); setAsking(false); await load(); onChanged?.(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(false);
  };
  const pending = s.asked?.status === 'pending' ? s.asked : null;
  return (
    <Card className="p-5">
      <p className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]"><BedDouble size={17} className="text-[#A8861B]" /> <span>{s.back === 'stay' ? (role === 'driver' ? youStay(s.nights) : heStays(s.nights)) : s.back === 'same_day' ? 'There and back, same day' : 'One way'}</span></p>
      <p className="mt-0.5 text-xs text-[#5B6B82]">{s.return_on && <><span>Back on</span> <b translate="no" className="text-[#0F172A]">{day(s.return_on)}</b></>}{s.return_on && s.back === 'stay' && <span aria-hidden="true"> · </span>}{s.back === 'stay' && <span>{s.lodged ? 'Room and meals given by the passenger' : 'Room and meals paid in the price'}</span>}</p>
      {s.own_car && role === 'driver' && <p className="mt-1 text-xs text-[#5B6B82]">You drive the passenger’s car. Fuel and tolls are paid by the passenger.</p>}

      {pending && role === 'driver' && (
        <div className="mt-3 rounded-xl border border-[#C9A227] bg-[#FDFBF4] p-3.5">
          <p className="text-sm font-semibold text-[#0F172A]">{pending.nights === 1 ? 'The passenger asks you to stay 1 night more' : `The passenger asks you to stay ${pending.nights} nights more`}</p>
          <p className="mt-0.5 flex items-center gap-2 text-xs text-[#5B6B82]"><span>Added to the fare:</span> <Price text={formatXaf(pending.amount)} /></p>
          <p className="text-xs text-[#5B6B82]">{pending.lodged ? 'Room and meals given by the passenger' : 'Room and meals paid in the price'}</p>
          <div className="mt-3 grid grid-cols-2 gap-2"><button disabled={busy} onClick={() => act('answer_stay', { p_id: pending.id, p_accept: false })} className="min-h-[46px] rounded-xl border border-[#CBD5E1] bg-white text-sm font-semibold">I cannot</button><button disabled={busy} onClick={() => act('answer_stay', { p_id: pending.id, p_accept: true })} className="min-h-[46px] rounded-xl bg-[#047857] text-sm font-semibold text-white disabled:opacity-50">I stay</button></div>
        </div>
      )}
      {pending && role === 'passenger' && <p className="mt-3 rounded-xl bg-[#FDFBF4] px-3.5 py-2.5 text-xs font-semibold text-[#7A5F0B]">Question sent: your driver answers here.</p>}
      {!pending && role === 'passenger' && s.asked?.status === 'declined' && <p className="mt-3 rounded-xl bg-[#F1F5F9] px-3.5 py-2.5 text-xs font-semibold text-[#334155]">Your driver could not stay longer. The trip stays as agreed.</p>}

      {role === 'passenger' && !pending && s.max_more > 0 && (asking ? (
        <div className="mt-3 rounded-xl border border-[#ECE8DD] bg-[#FDFBF4] p-3">
          <NumberStepper inline compact label="More nights" icon={<BedDouble size={16} />} value={more} min={1} max={s.max_more} onChange={setMore} />
          <label className="mt-2 flex min-h-[44px] items-center gap-3 text-[13px]"><input type="checkbox" checked={lodged} onChange={(e) => setLodged(e.target.checked)} className="h-5 w-5 accent-[#047857]" /> <span>I give the driver a room and meals</span></label>
          <button disabled={busy || s.amount == null} onClick={() => act('ask_stay', { p_ride: rideId, p_nights: more, p_lodged: lodged })} className="mt-2 flex min-h-[48px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#047857] text-sm font-bold text-white disabled:opacity-50"><span>Ask my driver</span>{s.amount != null && <><span aria-hidden="true">·</span><Price text={`+${formatXaf(s.amount)}`} light /></>}</button>
          <button onClick={() => setAsking(false)} className="min-h-[44px] w-full text-[13px] font-semibold text-[#475569]">Cancel</button>
        </div>
      ) : <button onClick={() => { setLodged(s.lodged); setAsking(true); }} className="mt-3 min-h-[46px] w-full rounded-xl border border-[#C9A227] text-sm font-semibold text-[#0F172A]">{s.back === 'stay' ? 'Ask for more nights' : 'Ask the driver to stay'}</button>)}
      {error && <p role="alert" className="mt-2 text-xs font-semibold text-[#B91C1C]">{error}</p>}
    </Card>
  );
}
