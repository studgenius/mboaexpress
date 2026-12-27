// Other cities: two cities, never a district. The district only says where the driver meets
// the passenger; the price is the same for the whole city of arrival, and the exact drop-off
// is agreed by both once a driver has accepted.
import { useState } from 'react';
import { ArrowLeftRight, Check, MapPin } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { plainError } from '@/lib/jobs';
import { Card } from '@/components/ui';
import { LocationAutocomplete } from '@/components/LocationAutocomplete';
import { fold } from '@/lib/trip-shape';

const field = 'mbx-line h-12 w-full min-w-0 appearance-none truncate rounded-xl bg-white px-3 text-[15px] font-semibold text-[#0F172A] outline-none focus:!shadow-[inset_0_0_0_1.5px_#047857]';

export function CityRoute({ from, to, cities, onFrom, onTo, onFlip }: { from: string; to: string; cities: string[]; onFrom: (c: string) => void; onTo: (c: string) => void; onFlip: () => void }) {
  const list = (now: string, other: string) => [...new Set([...(now ? [now] : []), ...cities])].filter((c) => c === now || fold(c) !== fold(other));
  const pick = (label: string, now: string, other: string, on: (c: string) => void) => (
    <label className="block min-w-0"><span className="mb-1 block text-[12px] text-[#5B6B82]">{label}</span>
      <select className={`${field} ${now ? '' : '!text-[#5B6B82]'}`} value={now} onChange={(e) => on(e.target.value)}>{!now && <option value="">Choose a city</option>}{list(now, other).map((c) => <option key={c} value={c} translate="no">{c}</option>)}</select></label>
  );
  return (
    <div>
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-end gap-1.5">
        {pick('From', from, to, onFrom)}
        <button onClick={onFlip} disabled={!to} aria-label="Swap the two cities" className="flex h-12 w-10 items-center justify-center text-[#A8861B] disabled:opacity-40"><ArrowLeftRight size={18} /></button>
        {pick('To', to, from, onTo)}
      </div>
      {!to && (
        <div className="mt-4"><p className="mb-2 text-sm font-semibold text-[#0F172A]">Which city?</p>
          <div className="grid grid-cols-2 gap-2">{list('', from).map((c) => <button key={c} translate="no" onClick={() => onTo(c)} className="min-h-[50px] rounded-xl border border-[#ECE8DD] bg-[#FDFBF4] px-3.5 text-left text-[15px] font-semibold text-[#0F172A]">{c}</button>)}</div>
        </div>
      )}
    </div>
  );
}

/** Where the driver comes, in the city of departure: he must find the person. */
export function CityPickup({ city, to, value, onChange }: { city: string; to: string; value: string; onChange: (s: string) => void }) {
  const known = fold(value) !== fold(city);
  return (
    <div className="rounded-xl border border-[#ECE8DD] bg-[#FDFBF4] p-3">
      <p className="mb-1.5 text-[13px] font-semibold text-[#0F172A]">{`Where does the driver meet you in ${city}?`}</p>
      <div className="relative rounded-xl border border-[#CBD5E1] bg-white pl-9 focus-within:border-[#047857]"><span className="absolute left-3.5 top-[18px] h-2.5 w-2.5 rounded-full bg-[#047857]" />
        <LocationAutocomplete compact label="Meeting place" value={known ? value : ''} onChange={(v) => onChange(v || city)} icon="pickup" placeholder="District, street or landmark" />
      </div>
      <p className="mt-2 flex items-start gap-1.5 text-xs text-[#475569]"><MapPin size={14} className="mt-px shrink-0 text-[#F97316]" /><span>{`Drop-off anywhere in ${to}, at the same price. You agree on the exact place with the driver in the app.`}</span></p>
    </div>
  );
}

export interface CityTrip { to_city?: string | null; drop_place?: string | null; drop_by?: 'passenger' | 'driver'; drop_ok?: boolean; city_drop?: boolean; drop_n?: number }
/** During the trip, on both phones: the place one of them writes and the other accepts. */
export function DropPlace({ rideId, role, trip, destination, onChanged, bare = false }: { bare?: boolean; rideId: string; role: 'passenger' | 'driver'; trip: CityTrip; destination: string; onChanged?: () => void }) {
  const [now, setNow] = useState<CityTrip | null>(null);
  const [text, setText] = useState('');
  const [edit, setEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // What was just saved here, until the trip itself comes back with something newer.
  const rank = (x: CityTrip) => (x.drop_n ?? 0) * 2 + (x.drop_ok ? 1 : 0);
  const t = now && rank(now) > rank(trip) ? now : trip;
  if (!trip.to_city) return null;
  const typed = destination.includes(',') ? destination.split(',')[0] : '';
  const place = t.drop_place ?? (typed || null), mine = t.drop_by === role;
  const send = async (p: string | null) => {
    setBusy(true); setError('');
    const { data, error: e } = await supabase.rpc('set_drop_place', { p_ride: rideId, ...(p ? { p_place: p } : {}) });
    setBusy(false);
    if (e) { setError(plainError(e.message)); return; }
    setNow(data as CityTrip); setEdit(false); setText(''); onChanged?.();
  };
  const ask = edit || !place;
  const body = <>
      <p className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]"><MapPin size={17} className="text-[#F97316]" /> <span>{`Drop-off in ${trip.to_city}`}</span></p>
      {place && !ask && <p translate="no" className="mt-1.5 text-[15px] font-semibold text-[#0F172A]">{place}</p>}
      <p className="mt-0.5 text-xs text-[#5B6B82]">{!t.drop_place ? 'Anywhere in the city, at the same price. Write the place, the other person confirms it.' : t.drop_ok ? 'Agreed by both. The price does not change.' : mine ? 'Waiting for the other person to confirm.' : role === 'driver' ? 'Your passenger proposes this place.' : 'Your driver proposes this place.'}</p>
      {t.drop_place && !t.drop_ok && !mine && !edit && (
        <div className="mt-3 grid grid-cols-2 gap-2"><button disabled={busy} onClick={() => { setText(''); setEdit(true); }} className="min-h-[46px] rounded-xl border border-[#CBD5E1] bg-white text-sm font-semibold">Another place</button><button disabled={busy} onClick={() => void send(null)} className="flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl bg-[#047857] text-sm font-semibold text-white disabled:opacity-50"><Check size={16} /> <span>I agree</span></button></div>
      )}
      {ask && (
        <form onSubmit={(e) => { e.preventDefault(); void send(text.trim()); }} className="mt-3 flex gap-2">
          <input value={text} onChange={(e) => setText(e.target.value)} maxLength={120} aria-label="Drop-off place" placeholder="District, street or landmark" className="min-h-[46px] min-w-0 flex-1 rounded-xl border border-[#CBD5E1] px-3 text-base outline-none focus:border-[#047857]" />
          <button disabled={busy || text.trim().length < 3} className="min-h-[46px] shrink-0 rounded-xl bg-[#047857] px-4 text-sm font-semibold text-white disabled:opacity-50">Send</button>
        </form>
      )}
      {!ask && (mine || t.drop_ok || !t.drop_place) && <button onClick={() => { setText(t.drop_place ? '' : typed); setEdit(true); }} className="mt-1 min-h-[44px] text-[13px] font-semibold text-[#047857] underline underline-offset-2">{t.drop_place ? 'Change' : 'Send this place or another one'}</button>}
      {error && <p role="alert" className="mt-2 text-xs font-semibold text-[#B91C1C]">{error}</p>}
  </>;
  return bare ? <div className="border-t border-[#F1EEE5] px-4 py-3.5">{body}</div> : <Card className="p-5">{body}</Card>;
}
