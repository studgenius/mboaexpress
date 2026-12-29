// Stops on the way of an ordinary trip. The passenger adds one and sees its price first; the
// driver writes what they are told, and the passenger says yes or no.
import { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, MapPin, Plus, X } from 'lucide-react';
import { Card } from '@/components/ui';
import { LocationAutocomplete } from '@/components/LocationAutocomplete';
import { geocodeAddress, type LatLng } from '@/lib/geo';
import { job } from '@/lib/jobs';
import { currentPlace } from '@/lib/place';
import { splitPlace } from '@/components/RouteStops';
import { stopsAhead, type TripStop, type TripStops, type useTripStops } from '@/lib/stops';
import { formatXaf } from '@/lib/utils';

interface Price { extra: number; km: number; minutes: number; total: number }
const line = 'flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-[#E6E1D3] bg-white px-3 text-sm font-semibold text-[#0F172A] disabled:opacity-50';
const green = 'flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-[#047857] px-3 text-sm font-semibold text-white disabled:opacity-50';

function PriceBox({ p }: { p: { extra: number; minutes: number; total: number } }) {
  return (
    <div className="flex items-end justify-between gap-3 rounded-xl border border-[#E9DDB4] bg-[#FDFBF4] px-4 py-3">
      <div><p className="text-xs text-[#5B6B82]">{`About ${p.minutes} min more`}</p><p translate="no" className="whitespace-nowrap font-display text-lg font-semibold text-[#0F172A]">+ {formatXaf(p.extra)}</p></div>
      <div className="text-right"><p className="text-xs text-[#5B6B82]">New price of the trip</p><p translate="no" className="text-sm font-semibold text-[#0F172A]">{formatXaf(p.total)}</p></div>
    </div>
  );
}

export function TripStopsCard({ rideId, role, stops, onChanged }: { rideId: string; role: 'passenger' | 'driver'; stops: ReturnType<typeof useTripStops>; onChanged?: () => void }) {
  const { state: s, take, load } = stops;
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const [found, setFound] = useState<{ label: string; at: LatLng; price: Price } | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { setAdding(false); setText(''); setFound(null); setError(''); }, [rideId]);
  if (!s || (!s.can_add && s.stops.length === 0)) return null;
  const driver = role === 'driver';
  const asked = s.stops.find((x) => x.asked), next = stopsAhead(s.stops)[0];
  const run = async (what: string, fn: () => Promise<TripStops>) => {
    setBusy(what); setError('');
    try { take(await fn()); onChanged?.(); return true; }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); void load(); return false; }
    finally { setBusy(''); }
  };
  const act = (x: TripStop, a: string) => run(x.id + a, () => job<TripStops>('trip_stop_act', { p_stop: x.id, p_action: a }));
  const look = async () => {
    const label = text.trim(); if (label.length < 3) return;
    setBusy('look'); setError('');
    try {
      const at = await geocodeAddress(label, currentPlace()?.code ?? 'CM').catch(() => null);
      if (!at) { setError('We cannot find this place. Choose one from the list.'); return; }
      setFound({ label, at, price: await job<Price>('trip_stop_price', { p_ride: rideId, p_lat: at.lat, p_lng: at.lng }) });
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(''); }
  };
  const add = async () => {
    if (!found) return;
    const ok = await run('add', () => job<TripStops>('trip_stop_add', { p_ride: rideId, p_label: found.label, p_lat: found.at.lat, p_lng: found.at.lng, p_extra: found.price.extra }));
    if (ok) { setAdding(false); setText(''); }
    setFound(null);
  };
  // On the driver's page the map comes first: one line until there is something to say.
  if (driver && s.stops.length === 0 && !adding) return <button onClick={() => setAdding(true)} className={`${line} w-full`}><Plus size={17} className="text-[#047857]" /> <span>Add a stop for the passenger</span></button>;
  return (
    <Card className="p-5">
      <h3 className="text-sm font-semibold text-[#0F172A]">Stops on the way</h3>
      {asked && !driver && (
        <div role="alert" className="mt-3 rounded-2xl border border-[#E9DDB4] bg-[#FDFBF4] p-4">
          <p className="text-[15px] font-semibold text-[#0F172A]">Your driver wants to add a stop</p>
          <p translate="no" className="mt-0.5 text-sm text-[#334155]">{splitPlace(asked.label).name}</p>
          <div className="mt-3"><PriceBox p={{ extra: asked.extra ?? 0, minutes: asked.minutes ?? 0, total: s.fare + (asked.extra ?? 0) }} /></div>
          <p className="mt-2 text-xs text-[#5B6B82]">{s.paid ? 'Your trip is already paid: the stop is taken from your wallet.' : 'Say yes only if you asked for it. Without your yes, nothing changes.'}</p>
          <div className="mt-3 grid grid-cols-2 gap-2"><button disabled={Boolean(busy)} onClick={() => void act(asked, 'no')} className={line}>No</button><button disabled={Boolean(busy)} onClick={() => void act(asked, 'yes')} className={green}>{busy === `${asked.id}yes` && <Loader2 size={15} className="animate-spin" />}<span>Yes, add it</span></button></div>
        </div>
      )}
      {driver && adding && <p className="mt-1 text-xs text-[#5B6B82]">Write it when the car is stopped. Your passenger sees the price and says yes in their app.</p>}
      {!driver && s.stops.length === 0 && !adding && <p className="mt-1 text-xs text-[#5B6B82]">Add a place on the way: you see the time and the price first.</p>}
      <ol className="mt-2 space-y-1">
        {s.stops.filter((x) => !(x.asked && !driver)).map((x) => (
          <li key={x.id} className={`flex min-h-[48px] items-center gap-3 rounded-xl px-2 ${x.id === next?.id ? 'bg-[#FDFBF4] shadow-[inset_0_0_0_1px_#E9DDB4]' : ''}`}>
            {x.done ? <CheckCircle2 size={20} className="shrink-0 text-[#047857]" /> : <MapPin size={20} className={`shrink-0 ${x.id === next?.id ? 'text-[#A8861B]' : 'text-[#5B6B82]'}`} />}
            <span className="min-w-0 flex-1 py-1.5"><span translate="no" className={`block truncate text-sm ${x.done ? 'text-[#5B6B82]' : 'font-semibold text-[#0F172A]'}`}>{splitPlace(x.label).name}</span>
              <span className="block text-xs text-[#5B6B82]">{x.asked ? 'Waiting for your passenger’s yes' : x.done ? 'Stop made' : x.there ? 'The car is there' : `About ${x.minutes ?? 0} min · + ${formatXaf(x.extra ?? 0)}`}</span></span>
            {!x.done && !x.there && <button disabled={Boolean(busy)} onClick={() => void act(x, 'remove')} aria-label="Remove this stop" className="flex h-11 w-11 shrink-0 items-center justify-center text-[#5B6B82]"><X size={17} /></button>}
          </li>))}
      </ol>
      {s.can_add && !asked && (!adding ? <button onClick={() => setAdding(true)} className="mt-1 flex min-h-[46px] items-center gap-2 text-sm font-semibold text-[#047857]"><Plus size={17} /> <span>Add a stop</span></button>
        : found ? (
          <div className="mt-3">
            <p translate="no" className="mb-2 text-sm font-semibold text-[#0F172A]">{splitPlace(found.label).name}</p>
            <PriceBox p={found.price} />
            <p className="mt-2 text-xs text-[#5B6B82]">{`With ${s.wait_min} min at the stop.`}</p>
            <div className="mt-3 grid grid-cols-2 gap-2"><button onClick={() => setFound(null)} className={line}>Change</button><button disabled={Boolean(busy)} onClick={() => void add()} className={green}>{busy === 'add' && <Loader2 size={15} className="animate-spin" />}<span>{driver ? 'Ask the passenger' : 'Add this stop'}</span></button></div>
          </div>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); void look(); }} className="mt-3"><LocationAutocomplete compact label="Stop on the way" value={text} onChange={setText} placeholder="District, street or landmark" />
            <div className="mt-2 grid grid-cols-2 gap-2"><button type="button" onClick={() => { setAdding(false); setText(''); setError(''); }} className={line}>Cancel</button><button disabled={busy === 'look' || text.trim().length < 3} className={green}>{busy === 'look' && <Loader2 size={15} className="animate-spin" />}<span>See the price</span></button></div></form>
        ))}
      {error && <p role="alert" className="mt-3 text-xs font-semibold text-[#B91C1C]">{error}</p>}
    </Card>
  );
}
