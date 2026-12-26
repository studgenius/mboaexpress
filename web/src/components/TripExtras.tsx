// Small things around a trip: a ride booked for someone else, change sent to
// the passenger's wallet, and the driver's rating of the passenger.
import { MoneyInput } from '@/components/MoneyInput';
import { useEffect, useState } from 'react';
import { MessageCircle, Star, UserRound, Wallet } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { job } from '@/lib/jobs';
import { formatXaf } from '@/lib/utils';

export interface Rider { on: boolean; name: string; phone: string; /** An older person or a teenager: the server keeps the rules of the trip. */ care?: 'senior' | 'teen'; needs?: string[]; guardian?: boolean }
export const NO_RIDER: Rider = { on: false, name: '', phone: '' };
/** Ready to book: nobody else, or a name and a plausible number. */
export const riderOk = (r: Rider) => (r.care !== 'teen' || (r.on && Boolean(r.guardian))) && (!r.on || (r.name.trim().length >= 2 && /^\+?\d{8,15}$/.test(r.phone.replace(/[\s.-]/g, ''))));

const field = 'w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-3 text-sm outline-none focus:border-[#047857] focus:ring-4 focus:ring-[#047857]/10';

/** Booking page: who is travelling? */
export function RiderFields({ rider, onChange, known = [] }: { rider: Rider; onChange: (r: Rider) => void; known?: { name: string; phone: string }[] }) {
  return (
    <div className="rounded-xl border border-[#E2E8F0] p-3.5">
      <div className="flex gap-1 rounded-xl bg-[#F1F5F9] p-1" role="radiogroup" aria-label="Who is travelling?">
        {([[false, 'For me'], [true, 'For someone else']] as const).map(([on, text]) => (
          <button key={text} type="button" role="radio" aria-checked={rider.on === on} onClick={() => onChange({ ...rider, on })} className={`min-h-[40px] flex-1 rounded-lg text-xs font-semibold ${rider.on === on ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#5B6B82]'}`}>{text}</button>
        ))}
      </div>
      {rider.on && (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {known.length > 0 && <div className="flex flex-wrap gap-2 sm:col-span-2">{known.map((k) => <button key={k.phone} type="button" translate="no" onClick={() => onChange({ on: true, name: k.name, phone: k.phone })} className={`min-h-[36px] rounded-full px-3 text-xs font-semibold ${rider.phone === k.phone ? 'bg-[#0F172A] text-white' : 'bg-[#F1F5F9] text-[#334155]'}`}>{k.name}</button>)}</div>}
          <label><span className="mb-1 block text-xs font-semibold text-[#475569]">Their name</span><input value={rider.name} onChange={(e) => onChange({ ...rider, name: e.target.value.slice(0, 60) })} placeholder="Mama Rose" autoComplete="off" className={field} /></label>
          <label><span className="mb-1 block text-xs font-semibold text-[#475569]">Their phone</span><input value={rider.phone} onChange={(e) => onChange({ ...rider, phone: e.target.value.slice(0, 20) })} placeholder="6XX XX XX XX" inputMode="tel" autoComplete="off" className={field} /></label>
          <p className="text-xs text-[#5B6B82] sm:col-span-2">Tell them you are sharing their number. They receive the driver, the plate and the PIN by SMS. You follow the trip here, wherever you are.</p>
        </div>
      )}
    </div>
  );
}

/** The one who booked sends the details to the traveller on WhatsApp. */
export function SendToRider({ name, phone, pin, driver, plate, pickup }: { name: string; phone: string; pin: string | null; driver: string | null; plate: string | null; pickup: string }) {
  const text = `MboaExpress : ${driver?.split(' ')[0] ?? 'un chauffeur'} vient vous chercher (${pickup.split(',')[0]}).${plate ? ` Plaque ${plate}.` : ''}${pin ? ` Code PIN à lui donner après avoir vérifié la plaque : ${pin}.` : ''}`;
  return (
    <div className="rounded-2xl border border-[#BBF7D0] bg-[#F0FDF4] p-4">
      <p className="flex items-center gap-2 text-sm font-semibold text-[#065F46]"><UserRound size={16} /> This ride is for {name}</p>
      <p className="mt-1 text-xs text-[#047857]">{pin ? `${name} needs the PIN to start the trip.` : 'You can send the driver and the PIN as soon as a driver accepts.'}</p>
      {pin && <a href={`https://wa.me/${phone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer" className="mt-3 flex items-center justify-center gap-2 rounded-xl bg-[#047857] py-3 text-sm font-semibold text-white"><MessageCircle size={16} /> Send it on WhatsApp</a>}
    </div>
  );
}

export interface TripPassenger { name: string | null; for_someone: boolean; booked_by: string | null; rating: number | null; rated: boolean; change_given: number | null }
export function useTripPassenger(rideId: string | undefined): TripPassenger | null {
  const [p, setP] = useState<TripPassenger | null>(null);
  useEffect(() => {
    setP(null);
    if (!rideId) return;
    let live = true;
    supabase.rpc('trip_passenger', { p_ride: rideId }).then(({ data }) => { if (live) setP((data as TripPassenger | null) ?? null); });
    return () => { live = false; };
  }, [rideId]);
  return p;
}

const REASONS = [['late', 'Made me wait'], ['rude', 'Disrespectful'], ['payment', 'Payment problem'], ['damage', 'Damaged the vehicle'], ['unsafe', 'I felt unsafe'], ['other', 'Something else']] as const;

/** Driver, after the trip: change to the wallet (cash trips) and a rating. */
export function AfterTrip({ rideId, cash }: { rideId: string; cash: boolean }) {
  const p = useTripPassenger(rideId);
  const [amount, setAmount] = useState('');
  const [openChange, setOpenChange] = useState(false);
  const [sent, setSent] = useState<number | null>(null);
  const [stars, setStars] = useState(0);
  const [rated, setRated] = useState(false);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  if (!p) return null;
  const name = p.booked_by ?? p.name ?? 'the passenger';
  const run = async (fn: () => Promise<unknown>, done: () => void) => {
    setBusy(true); setMsg('');
    try { await fn(); done(); } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
    setBusy(false);
  };
  const rate = (n: number, reason: string | null) => run(() => job('rate_passenger', { p_ride: rideId, p_rating: n, p_reason: reason }), () => setRated(true));
  const given = sent ?? p.change_given;
  return (
    <>
      {cash && (given ? <p className="flex items-center gap-2 rounded-xl bg-[#F0FDF4] p-3 text-sm font-semibold text-[#065F46]"><Wallet size={16} /> {formatXaf(given)} of change sent to {name}.</p>
        : !openChange ? <button onClick={() => setOpenChange(true)} className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#E2E8F0] py-3 text-sm font-semibold text-[#047857]"><Wallet size={16} /> No coins? Send the change to their wallet</button> : (
          <div className="rounded-xl bg-[#F8FAFC] p-4">
            <p className="text-sm font-semibold">Change for {name}</p>
            <p className="mt-0.5 text-xs text-[#5B6B82]">You keep the cash. The amount goes from your wallet to theirs.</p>
            <div className="mt-3 flex gap-2"><MoneyInput value={amount} onValue={setAmount} placeholder="Amount (FCFA)" aria-label="Change in FCFA" className={field} />
              <button disabled={busy || Number(amount) < 25} onClick={() => run(() => job('give_change', { p_ride: rideId, p_amount: Number(amount) }), () => setSent(Number(amount)))} className="shrink-0 rounded-xl bg-[#047857] px-5 text-sm font-semibold text-white disabled:opacity-50">Send</button></div>
          </div>
        ))}
      {p.rated || rated ? (rated && <p className="text-center text-sm font-semibold text-[#047857]">Thank you. Only our team sees the reason.</p>) : (
        <div className="rounded-xl border border-[#E2E8F0] p-4 text-center">
          <p className="text-sm font-semibold">How was {name}?</p>
          <div className="mt-2 flex justify-center">{[1, 2, 3, 4, 5].map((n) => <button key={n} disabled={busy} onClick={() => { setStars(n); if (n >= 4) void rate(n, null); }} aria-label={`${n} star${n > 1 ? 's' : ''}`} className="flex h-11 w-11 items-center justify-center text-[#F59E0B]"><Star size={26} fill={n <= stars ? 'currentColor' : 'none'} /></button>)}</div>
          {stars > 0 && stars < 4 && <div className="mt-3 grid grid-cols-2 gap-2">{REASONS.map(([k, t]) => <button key={k} disabled={busy} onClick={() => rate(stars, k)} className="rounded-xl border border-[#E2E8F0] px-2 py-3 text-xs font-semibold text-[#334155]">{t}</button>)}</div>}
        </div>
      )}
      {msg && <p role="alert" className="rounded-xl bg-[#FEF2F2] px-3 py-2 text-xs font-semibold text-[#B91C1C]">{msg}</p>}
    </>
  );
}
