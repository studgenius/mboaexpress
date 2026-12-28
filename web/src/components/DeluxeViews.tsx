// MboaExpress Deluxe: join (wallet payment), membership card, and booking of
// chauffeured luxury rides. Deluxe prices and bookings exist only for members
// (enforced by the database: quote_rides, book_deluxe_trip).
import { workMode } from '@/lib/mode';
import { useEffect, useMemo, useState } from 'react';
import { BadgeCheck, Briefcase, CalendarDays, Check, Clock, Crown, Droplets, Gem, Loader2, MapPin, Plane, Plus, Route, Smartphone, Sparkles, Trash2, Umbrella, Users, Wifi, Baby, Volume1 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { useCountry } from '@/lib/country-config';
import { toTripInput, tripIso, tripTime } from '@/lib/abroad';
import { geocodeAddress, type LatLng } from '@/lib/geo';
import { operatorFor, startMobilePayment } from '@/lib/payments';
import { formatXaf } from '@/lib/utils';
import { useMembership, DELUXE_CLASSES } from '@/lib/premium';
import { PageHeader, Card, NumberStepper, Spinner } from '@/components/ui';
import { LocationAutocomplete } from '@/components/LocationAutocomplete';
import { cleanFlightNumber } from '@/components/SpecialTripPanel';
import { ServiceArt } from '@/components/ServiceArt';
import { takeRouteIntent } from '@/components/ServicePicker';

const OCCASIONS = [
  { id: 'airport', label: 'Airport', icon: Plane },
  { id: 'business', label: 'Business', icon: Briefcase },
  { id: 'wedding', label: 'Wedding', icon: Gem },
  { id: 'event', label: 'Event / gala', icon: Sparkles },
  { id: 'tour', label: 'City tour', icon: Route },
  { id: 'other', label: 'Other', icon: Crown },
] as const;

const AMENITIES = [
  { id: 'water', label: 'Bottled water', icon: Droplets },
  { id: 'chargers', label: 'Phone chargers', icon: Smartphone },
  { id: 'wifi', label: 'Wi-Fi', icon: Wifi },
  { id: 'quiet', label: 'Quiet ride', icon: Volume1 },
  { id: 'child_seat', label: 'Child seat', icon: Baby },
  { id: 'umbrella', label: 'Umbrella', icon: Umbrella },
  { id: 'meet_greet', label: 'Meet & greet sign', icon: BadgeCheck },
] as const;

/** What a passenger compares: people, suitcases, and what each vehicle suits. */
function VehicleChoice({ id, price, chosen, reason, onChoose }: { id: string; price?: string; chosen?: boolean; reason?: string; onChoose?: () => void }) {
  const c = DELUXE_CLASSES[id];
  const inside = <>
    <span className="flex w-[74px] shrink-0 h-[54px] items-center justify-center rounded-xl bg-[#FACC15]"><ServiceArt name={id === 'deluxe_suv' ? 'suv' : id === 'deluxe_van' ? 'van' : 'private'} width={62} /></span>
    <span className="min-w-0 flex-1">
      <span className="flex items-baseline justify-between gap-2"><span className="text-[15px] font-semibold text-[#0F172A]">{c?.label ?? id}</span>{price && <strong className="shrink-0 font-display text-base text-[#0F172A]" translate="no">{price}</strong>}</span>
      <span className="mt-1.5 flex flex-wrap gap-1.5 text-xs font-semibold text-[#0F172A]">
        <span className="flex items-center gap-1 rounded-full bg-[#F1F5F9] px-2 py-1"><Users size={13} className="text-[#047857]" /> <span>{`${c?.seats} people`}</span></span>
        <span className="flex items-center gap-1 rounded-full bg-[#F1F5F9] px-2 py-1"><Briefcase size={13} className="text-[#047857]" /> <span>{`${c?.bags} suitcases`}</span></span>
      </span>
      <span className="mt-1.5 block text-xs text-[#334155]">{c?.best}</span>
      <span className="block text-xs text-[#5B6B82]">{c?.examples}</span>
      {reason && <span className="mt-1 block text-xs font-semibold text-[#B45309]">{reason}</span>}
    </span>
  </>;
  if (!onChoose) return <div className="flex items-start gap-3 rounded-2xl bg-white p-3">{inside}</div>;
  return <button type="button" onClick={onChoose} disabled={Boolean(reason)} aria-pressed={chosen} className={`flex w-full items-start gap-3 rounded-2xl border-2 p-3 text-left transition ${chosen && !reason ? 'border-[#0F172A] bg-[#FFFDF0]' : 'border-[#E2E8F0] hover:border-[#CBD5E1]'} ${reason ? 'opacity-70' : ''}`}>{inside}</button>;
}

const BENEFITS = [
  'Professional chauffeurs, approved by MboaExpress',
  'Recent vehicle, inspected before it is accepted',
  'Booked ahead, door-to-door, on time',
  'Quiet, private cabin; water and chargers on request',
  'Meet & greet with your name at the airport',
  'Up to 3 extra stops on the way',
];

const toLocalInput = (d: Date) => toTripInput(d); // a clock in Cameroon

export function DeluxePage({ onNavigate }: { onNavigate: (v: string) => void }) {
  const { profile, refreshProfile } = useAuth();
  const { membership, active, prices, loading, reload } = useMembership();
  const [plan, setPlan] = useState<'monthly' | 'yearly'>('monthly');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const balance = profile?.wallet_balance ?? 0;
  const price = plan === 'monthly' ? prices.monthly : prices.yearly;
  const yearlySaving = Math.max(0, Math.round((1 - prices.yearly / (prices.monthly * 12)) * 100));

  const join = async () => {
    setBusy(true); setMsg('');
    const { error } = await supabase.rpc('enroll_premium', { p_plan: plan });
    setBusy(false);
    if (error) { setMsg(error.message.includes('INSUFFICIENT_WALLET_BALANCE') ? 'Your wallet balance is too low. Top up your wallet first.' : 'Could not complete your membership. Please try again.'); return; }
    await Promise.all([reload(), refreshProfile()]);
    setMsg(active ? 'Membership extended. Thank you!' : 'Welcome to MboaExpress Deluxe.');
  };

  if (loading) return <Spinner />;

  const planCards = (
    <div className="grid gap-3 sm:grid-cols-2">
      {(['monthly', 'yearly'] as const).map((p) => {
        const on = plan === p;
        return (
          <button key={p} type="button" onClick={() => setPlan(p)} aria-pressed={on} className={`relative rounded-2xl border-2 p-4 text-left transition ${on ? 'border-[#FACC15] bg-white/10' : 'border-white/15 hover:border-white/30'}`}>
            {p === 'yearly' && yearlySaving > 0 && <span className="absolute right-3 top-3 rounded-full bg-[#FACC15] px-2 py-0.5 text-[11px] font-bold text-[#0F172A]">{`Save ${yearlySaving}%`}</span>}
            <p className="text-xs font-semibold uppercase tracking-wider text-[#CBD5E1]">{p === 'monthly' ? 'Monthly' : 'Yearly'}</p>
            <p className="mt-1 font-display text-2xl font-bold text-white">{formatXaf(p === 'monthly' ? prices.monthly : prices.yearly)}</p>
            <p className="text-[12px] text-[#CBD5E1]">{p === 'monthly' ? 'per month' : 'per year'}</p>
          </button>
        );
      })}
    </div>
  );

  return (
    <>
      <PageHeader title="MboaExpress Deluxe" subtitle="Chauffeured luxury rides, booked ahead." />
      {msg && <p role="status" className={`mb-4 rounded-xl px-4 py-3 text-sm font-semibold ${msg.startsWith('Could') || msg.startsWith('Your wallet') ? 'bg-[#FEF2F2] text-[#B91C1C]' : 'bg-[#ECFDF5] text-[#047857]'}`}>{msg}</p>}

      {!active ? (
        <section className="relative mb-6 overflow-hidden rounded-3xl bg-gradient-to-br from-[#0F172A] via-[#1E293B] to-[#0F172A] p-6 text-white shadow-card sm:p-8">
          <div className="pointer-events-none absolute -right-20 -top-24 h-72 w-72 rounded-full bg-[#FACC15]/15 blur-3xl" aria-hidden="true" />
          <div className="relative grid gap-8 lg:grid-cols-2">
            <div>
              <span className="inline-flex items-center gap-2 rounded-full bg-[#FACC15]/15 px-3 py-1.5 text-xs font-semibold text-[#FACC15] ring-1 ring-[#FACC15]/30"><Crown size={14} /> Premium membership</span>
              <h2 className="mt-4 font-display text-3xl font-bold leading-tight sm:text-4xl">Arrive in comfort.<br /><span className="text-[#FACC15]">Every time.</span></h2>
              <p className="mt-3 max-w-md text-sm text-[#CBD5E1]">For airport transfers, business meetings, weddings and evenings out: a professional chauffeur and a high-end vehicle, booked ahead.</p>
              <div className="mt-5 space-y-2">{Object.keys(DELUXE_CLASSES).map((id) => <VehicleChoice key={id} id={id} />)}</div>
              <ul className="mt-5 space-y-2">
                {BENEFITS.map((b) => <li key={b} className="flex items-start gap-2.5 text-sm text-[#E2E8F0]"><Check size={16} className="mt-0.5 shrink-0 text-[#FACC15]" />{b}</li>)}
              </ul>
            </div>
            <div className="rounded-2xl bg-white/[0.06] p-5 ring-1 ring-white/10">
              <p className="mb-3 text-sm font-semibold">Choose your plan</p>
              {planCards}
              <p className="mt-4 text-[12px] text-[#94A3B8]">Membership unlocks Deluxe booking; each ride is paid separately at its fixed price. Paid from your MboaExpress Wallet. No automatic renewal.</p>
              <div className="mt-4 flex items-center justify-between text-xs text-[#CBD5E1]"><span>Wallet balance</span><span className="font-semibold text-white">{formatXaf(balance)}</span></div>
              {balance >= price ? (
                <button onClick={join} disabled={busy} className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-[#FACC15] py-3.5 text-sm font-bold text-[#0F172A] transition hover:bg-[#EAB308] disabled:opacity-60">
                  {busy ? <Loader2 size={18} className="animate-spin" /> : <Crown size={18} />} Join for {formatXaf(price)}
                </button>
              ) : (
                <button onClick={() => onNavigate('wallet')} className="mt-3 w-full rounded-xl bg-white py-3.5 text-sm font-bold text-[#0F172A] hover:bg-[#F1F5F9]">Top up {formatXaf(price - balance)} to join</button>
              )}
            </div>
          </div>
          <p className="relative mt-4 text-[12px] text-[#94A3B8]">Vehicles depend on the Deluxe chauffeurs available in your city, starting with Douala.</p>
        </section>
      ) : (
        <>
          <div className="mb-6 flex flex-col gap-4 rounded-3xl bg-gradient-to-r from-[#0F172A] to-[#1E293B] p-5 text-white shadow-card sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-4">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FACC15] text-[#0F172A]"><Crown size={24} /></span>
              <div>
                <p className="font-display text-lg font-bold">Deluxe member</p>
                <p className="text-xs text-[#CBD5E1]">{membership?.plan === 'yearly' ? 'Yearly' : 'Monthly'} plan · valid until {new Date(membership!.expires_at).toLocaleDateString()}</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <select value={plan} onChange={(e) => setPlan(e.target.value as 'monthly' | 'yearly')} aria-label="Renewal plan" className="rounded-xl border border-white/20 bg-white/10 px-3 py-2 text-xs font-semibold text-white outline-none">
                <option value="monthly" className="text-[#0F172A]">+1 month · {formatXaf(prices.monthly)}</option>
                <option value="yearly" className="text-[#0F172A]">+1 year · {formatXaf(prices.yearly)}</option>
              </select>
              <button onClick={balance >= price ? join : () => onNavigate('wallet')} disabled={busy} className="rounded-xl bg-[#FACC15] px-4 py-2 text-xs font-bold text-[#0F172A] hover:bg-[#EAB308] disabled:opacity-60">{balance >= price ? 'Extend' : 'Top up to extend'}</button>
            </div>
          </div>
          <DeluxeBooking stopFee={prices.stopFee} leadMinutes={prices.leadMinutes} onDone={() => onNavigate('journey')} />
        </>
      )}
    </>
  );
}

interface Quote { quote_id: string; service_type: string; total: number; capacity: number; expires_at: string; distance_km: number; duration_min: number }

function DeluxeBooking({ stopFee, leadMinutes, onDone }: { stopFee: number; leadMinutes: number; onDone: () => void }) {
  const { profile, refreshProfile } = useAuth();
  const { country } = useCountry();
  const [occasion, setOccasion] = useState<(typeof OCCASIONS)[number]['id']>('business');
  // The trip already typed on the booking page comes along.
  const [from] = useState(takeRouteIntent);
  const [pickup, setPickup] = useState(from?.pickup ?? '');
  const [destination, setDestination] = useState(from?.destination ?? '');
  const [more, setMore] = useState(false);
  const [stops, setStops] = useState<string[]>([]);
  const earliest = useMemo(() => new Date(Date.now() + (leadMinutes + 5) * 60000), [leadMinutes]);
  const [when, setWhen] = useState(() => from?.at ?? toLocalInput(new Date(Math.ceil((Date.now() + 2 * 3600000) / 900000) * 900000)));
  const [passengers, setPassengers] = useState(1);
  const [luggage, setLuggage] = useState(0);
  const [amenities, setAmenities] = useState<string[]>(['water', 'chargers']);
  const [signName, setSignName] = useState(profile?.full_name ?? '');
  const [flight, setFlight] = useState('');
  const [notes, setNotes] = useState('');
  const [payment, setPayment] = useState('Cash');
  const [coords, setCoords] = useState<{ pickup: LatLng; destination: LatLng } | null>(null);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [chosen, setChosen] = useState<string>('deluxe_sedan');
  const [quoting, setQuoting] = useState(false);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setCoords(null); setQuotes([]);
    if (!pickup.trim() || !destination.trim()) return;
    let alive = true;
    const t = window.setTimeout(async () => {
      const [p, d] = await Promise.all([geocodeAddress(pickup, country.code), geocodeAddress(destination, country.code)]);
      if (alive && p && d) setCoords({ pickup: p, destination: d });
    }, 500);
    return () => { alive = false; window.clearTimeout(t); };
  }, [pickup, destination, country.code]);

  useEffect(() => {
    if (!coords) return;
    let alive = true;
    setQuoting(true);
    supabase.rpc('quote_trip', { p_country_code: country.code, p_pickup_lat: coords.pickup.lat, p_pickup_lng: coords.pickup.lng, p_dest_lat: coords.destination.lat, p_dest_lng: coords.destination.lng, p_passengers: passengers })
      .then(({ data }) => {
        if (!alive) return;
        setQuoting(false);
        const rows = ((data ?? []) as Quote[]).filter((q) => q.service_type.startsWith('deluxe'));
        setQuotes(rows);
        if (rows.length && !rows.some((q) => q.service_type === chosen)) setChosen(rows[0].service_type);
      });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coords, passengers, country.code]);

  // Too small for the people or the suitcases: said on the vehicle itself.
  const tooSmall = (id: string) => { const c = DELUXE_CLASSES[id]; return !c ? undefined : passengers > c.seats ? `For ${c.seats} people at most` : luggage > c.bags ? `For ${c.bags} suitcases at most` : undefined; };
  useEffect(() => {
    if (!quotes.length || (quotes.some((q) => q.service_type === chosen) && !tooSmall(chosen))) return;
    const fits = quotes.find((q) => !tooSmall(q.service_type));
    if (fits) setChosen(fits.service_type);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quotes, chosen, passengers, luggage]);
  const quote = quotes.find((q) => q.service_type === chosen && !tooSmall(q.service_type)) ?? null;
  const filledStops = stops.filter((s) => s.trim());
  const total = quote ? quote.total + stopFee * filledStops.length : 0;
  const flightClean = cleanFlightNumber(flight);
  const tooSoon = !when || (tripTime(when)?.getTime() ?? 0) < Date.now() + leadMinutes * 60000;
  const ready = Boolean(quote && coords && !tooSoon && flightClean !== '');
  const paymentOptions = Array.from(new Set([...country.payment_methods, 'MboaExpress Wallet']));
  const toggle = (id: string) => setAmenities((a) => (a.includes(id) ? a.filter((x) => x !== id) : [...a, id]));

  const book = async () => {
    if (!ready || !quote || !coords) return;
    setBusy(true); setStatus('Booking your chauffeur…');
    const { data, error } = await supabase.rpc('book_deluxe_trip', {
      p_quote_id: quote.quote_id, p_pickup: pickup, p_destination: destination,
      p_pickup_lat: coords.pickup.lat, p_pickup_lng: coords.pickup.lng, p_dest_lat: coords.destination.lat, p_dest_lng: coords.destination.lng,
      p_payment_method: payment, p_scheduled_time: tripIso(when), p_passengers: passengers, p_luggage: luggage,
      p_occasion: occasion, p_amenities: amenities, p_sign_name: amenities.includes('meet_greet') ? signName : null,
      p_stops: filledStops, p_notes: notes || null, p_flight_number: occasion === 'airport' ? flightClean : null,
    });
    if (error) {
      setBusy(false);
      const m = error.message;
      setStatus(m.includes('BOOK_AHEAD') ? `Deluxe rides are booked at least ${leadMinutes} minutes ahead.` : m.includes('INSUFFICIENT_WALLET') ? 'Your wallet balance is too low for this ride.' : m.includes('QUOTE') ? 'The price changed. Please book again.' : m.includes('PREMIUM_REQUIRED') ? 'Your membership has expired.' : 'Could not book. Please try again.');
      return;
    }
    if (/wallet/i.test(payment)) await refreshProfile();
    const operator = operatorFor(payment);
    if (operator && data) {
      try {
        const started = await startMobilePayment({ purpose: 'ride', operator, phone: profile?.phone ?? '', ride_id: data as string });
        if (started.action?.type === 'redirect') { window.location.assign(started.action.url); return; }
        setStatus(`Booked. Approve the ${payment} payment on your phone.`);
      } catch {
        setStatus('Booked, but the payment could not start. You can pay the chauffeur in cash.');
      }
    } else {
      setStatus('Booked. Your chauffeur will be assigned before the pickup time.');
    }
    window.setTimeout(onDone, 1800);
  };

  const field = 'w-full rounded-xl border border-[#E2E8F0] bg-white p-3 text-sm outline-none focus:border-[#047857] focus:ring-4 focus:ring-[#047857]/10';
  const label = 'mb-1.5 block text-xs font-semibold text-[#334155]';

  const why = !coords ? 'Enter the pickup and the destination' : quoting ? 'Getting prices…' : tooSoon ? `Book at least ${leadMinutes} minutes ahead.` : !quote ? 'Choose a vehicle that fits' : flightClean === '' ? 'Check the flight number' : '';
  const sent = /^(Booking|Booked)/.test(status);
  const bookButton = (
    <button onClick={book} disabled={!ready || busy} className={`flex min-h-[52px] flex-1 items-center justify-center gap-2 rounded-xl px-3 text-[15px] font-bold transition ${ready || busy ? 'bg-[#0F172A] text-white hover:bg-[#1E293B]' : 'bg-[#E2E8F0] text-[#5B6B82]'}`}>
      {busy ? <Loader2 size={18} className="animate-spin" /> : <Crown size={18} className={ready ? 'text-[#FACC15]' : ''} />} <span>Book Deluxe</span>{quote && <span translate="no">· {formatXaf(total)}</span>}
    </button>
  );
  const note = status || why ? <p role="status" className={`text-xs font-semibold ${status && !sent ? 'text-[#B91C1C]' : 'text-[#475569]'}`}>{status || why}</p> : null;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
      <div className="space-y-4">
        <Card className="space-y-4 p-5 sm:p-6">
          <h3 className="font-display text-base font-semibold">1. Where and when</h3>
          <LocationAutocomplete label="PICKUP" value={pickup} onChange={setPickup} icon="pickup" placeholder="Hotel, home, office, airport…" />
          {stops.map((s, i) => (
            <div key={i} className="flex items-end gap-2">
              <div className="flex-1"><LocationAutocomplete label={`STOP ${i + 1}`} value={s} onChange={(v) => setStops((list) => list.map((x, j) => (j === i ? v : x)))} icon="pickup" placeholder="Extra stop" /></div>
              <button type="button" onClick={() => setStops((list) => list.filter((_, j) => j !== i))} className="mb-1 flex h-11 w-11 items-center justify-center rounded-xl border border-[#E2E8F0] text-[#5B6B82] hover:bg-[#FEF2F2] hover:text-[#B91C1C]" aria-label={`Remove stop ${i + 1}`}><Trash2 size={16} /></button>
            </div>
          ))}
          {stops.length < 3 && <button type="button" onClick={() => setStops((l) => [...l, ''])} className="flex items-center gap-1.5 text-xs font-semibold text-[#047857] hover:underline"><Plus size={14} /> Add a stop ({formatXaf(stopFee)} each)</button>}
          <LocationAutocomplete label="DESTINATION" value={destination} onChange={setDestination} icon="destination" placeholder="Where to?" />
          <label className="block"><span className={label}>Pickup date and time</span>
            <span className="relative block"><CalendarDays size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#5B6B82]" />
              <input type="datetime-local" value={when} min={toLocalInput(earliest)} onChange={(e) => setWhen(e.target.value)} className={`${field} pl-9`} />
            </span>
            {tooSoon && <span className="mt-1 block text-[12px] text-[#B91C1C]">Book at least {leadMinutes} minutes ahead.</span>}
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <NumberStepper inline label="People" icon={<Users size={16} />} value={passengers} min={1} max={6} onChange={setPassengers} />
            <NumberStepper inline label="Suitcases" icon={<Briefcase size={16} />} value={luggage} min={0} max={6} onChange={setLuggage} unit={(n) => (n === 0 ? 'None' : String(n))} />
          </div>
        </Card>

        <Card className="space-y-3 p-5 sm:p-6">
          <h3 className="font-display text-base font-semibold">2. Choose your vehicle</h3>
          <p className="text-xs text-[#475569]">Every Deluxe vehicle is recent, in excellent condition and inspected by our team. The chauffeur is approved one by one.</p>
          {coords && quoting && <p className="flex items-center gap-2 text-xs text-[#5B6B82]"><Loader2 size={14} className="animate-spin" /> Getting prices…</p>}
          {Object.keys(DELUXE_CLASSES).map((id) => {
            const q = quotes.find((x) => x.service_type === id);
            return <VehicleChoice key={id} id={id} price={q ? formatXaf(q.total) : undefined} chosen={chosen === id} reason={tooSmall(id) ?? (coords && !quoting && quotes.length > 0 && !q ? 'Not available on this route' : undefined)} onChoose={() => setChosen(id)} />;
          })}
          {!coords && <p className="text-xs text-[#5B6B82]">The fixed price of each vehicle appears once the route is set.</p>}
          {quote && <p className="flex items-center gap-2 text-xs text-[#5B6B82]"><Route size={13} /> <span translate="no">~{quote.distance_km} km</span> <Clock size={13} /> <span translate="no">~{quote.duration_min} min</span></p>}
        </Card>

        <Card className="p-5 sm:p-6">
          <button type="button" onClick={() => setMore(!more)} aria-expanded={more} className="flex min-h-[44px] w-full items-center justify-between gap-3 text-left"><span><span className="block font-display text-base font-semibold">3. Options</span><span className="block text-xs text-[#5B6B82]">Flight, name sign, child seat, note. Water and chargers are already chosen.</span></span><Plus size={20} className={`shrink-0 text-[#047857] transition-transform ${more ? 'rotate-45' : ''}`} /></button>
          {more && <div className="mt-4 space-y-4">
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            {OCCASIONS.map(({ id, label: l, icon: Icon }) => (
              <button key={id} type="button" aria-pressed={occasion === id} onClick={() => setOccasion(id)} className={`flex flex-col items-center gap-1.5 rounded-2xl border p-3 text-[12px] font-semibold transition ${occasion === id ? 'border-[#0F172A] bg-[#0F172A] text-white' : 'border-[#E2E8F0] text-[#334155] hover:bg-[#F8FAFC]'}`}>
                <Icon size={18} className={occasion === id ? 'text-[#FACC15]' : 'text-[#B45309]'} />{l}
              </button>
            ))}
          </div>
          {occasion === 'airport' && (
            <label className="block"><span className={label}>Flight number (optional)</span>
              <input value={flight} onChange={(e) => setFlight(e.target.value)} placeholder="e.g. AF 946" className={`${field} ${flightClean === '' ? 'border-[#FCA5A5]' : ''}`} />
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            {AMENITIES.filter((a) => a.id !== 'child_seat' || !workMode()).map(({ id, label: l, icon: Icon }) => {
              const on = amenities.includes(id);
              return (
                <button key={id} type="button" aria-pressed={on} onClick={() => toggle(id)} className={`flex items-center gap-1.5 rounded-full border px-3 py-2 text-xs font-semibold transition ${on ? 'border-[#047857] bg-[#ECFDF5] text-[#047857]' : 'border-[#E2E8F0] text-[#475569] hover:bg-[#F8FAFC]'}`}>
                  {on ? <Check size={14} /> : <Icon size={14} />}{l}
                </button>
              );
            })}
          </div>
          {amenities.includes('meet_greet') && (
            <label className="block"><span className={label}>Name on the sign</span><input value={signName} onChange={(e) => setSignName(e.target.value.slice(0, 60))} className={field} /></label>
          )}
          <label className="block"><span className={label}>Note for your chauffeur <span className="font-normal text-[#5B6B82]">(optional)</span></span>
            <textarea value={notes} onChange={(e) => setNotes(e.target.value.slice(0, 500))} rows={2} placeholder="Dress code, gate code, flowers on the car…" className={field} />
          </label>
          </div>}
        </Card>
      </div>

      <div className="space-y-4 lg:sticky lg:top-6 lg:self-start">
        <Card className="p-5">
          <h3 className="mb-3 font-display text-base font-semibold">Payment</h3>
          <select value={payment} onChange={(e) => setPayment(e.target.value)} aria-label="Payment method" className={field}>
            {paymentOptions.map((m) => <option key={m}>{m}</option>)}
          </select>
          <div className="mt-4 space-y-1.5 text-xs text-[#475569]">
            {quote && <div className="flex justify-between"><span>{DELUXE_CLASSES[quote.service_type]?.label}</span><span>{formatXaf(quote.total)}</span></div>}
            {filledStops.length > 0 && <div className="flex justify-between"><span>{filledStops.length} extra stop{filledStops.length > 1 ? 's' : ''}</span><span>{formatXaf(stopFee * filledStops.length)}</span></div>}
            <div className="flex justify-between border-t border-[#F1F5F9] pt-2 text-sm font-bold text-[#0F172A]"><span>Total, fixed</span><span>{quote ? formatXaf(total) : '—'}</span></div>
          </div>
          <div className="mt-4 hidden lg:flex">{bookButton}</div>
          <div className="mt-2 hidden lg:block">{note}</div>
          <p className="mt-3 flex items-start gap-1.5 text-[12px] text-[#5B6B82]"><MapPin size={12} className="mt-0.5 shrink-0" /> Door-to-door. Your chauffeur's name and vehicle appear in Scheduled trips once assigned.</p>
        </Card>
      </div>
      <div className="fixed bottom-0 left-[var(--rail,0px)] right-0 z-[1041] border-t border-[#E2E8F0] bg-white px-4 py-3 shadow-[0_-8px_24px_rgba(13,47,53,0.10)] safe-bottom lg:hidden">
        <div className="mx-auto max-w-lg">{note && <div className="mb-2">{note}</div>}<div className="flex">{bookButton}</div></div>
      </div>
    </div>
  );
}

/** Small label used on driver screens for Deluxe rides. */
export function DeluxeDetails({ details }: { details: { occasion?: string; amenities?: string[]; sign_name?: string | null; stops?: string[] } | null | undefined }) {
  if (!details) return null;
  const occ = OCCASIONS.find((o) => o.id === details.occasion)?.label;
  const am = (details.amenities ?? []).map((a) => AMENITIES.find((x) => x.id === a)?.label ?? a);
  return (
    <div className="space-y-1.5 rounded-xl bg-[#FFFBEB] p-3 text-[12px] text-[#854D0E] ring-1 ring-[#FDE68A]">
      <p className="flex items-center gap-1.5 font-semibold"><Crown size={13} /> Deluxe{occ ? ` · ${occ}` : ''}</p>
      {details.sign_name && <p>Sign: <strong>{details.sign_name}</strong></p>}
      {(details.stops ?? []).length > 0 && <p>Stops: {(details.stops ?? []).join(' → ')}</p>}
      {am.length > 0 && <p>On board: {am.join(', ')}</p>}
    </div>
  );
}
