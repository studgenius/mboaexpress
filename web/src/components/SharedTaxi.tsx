// The shared yellow taxi: a price per person, four seats, one route for everybody.
// The database works out the order of the stops and refuses a pickup that would make
// somebody late (supabase/migrations/*_shared_taxi.sql). Three views: the driver's run,
// the passenger's ride, and the price in detail before booking.
import { Dots } from '@/components/ActionButton';
import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ChevronDown, Clock, MapPin, Minus, Navigation, Plus, UserRound, X } from 'lucide-react';
import { HailButton, StreetForm } from '@/components/StreetPassenger';
import { LiveMap } from '@/components/LiveMap';
import { supabase } from '@/lib/supabase';
import { job } from '@/lib/jobs';
import { formatXaf } from '@/lib/utils';
import { Card, Price } from '@/components/ui';

interface Stop { id: string; kind: 'pickup' | 'drop' | 'via'; lat: number; lng: number; /** From the street, without the app. */ street?: boolean; whole?: boolean; there?: boolean; eta: number; place: string; name: string; people: number; status: string; fare: number; cash: boolean; late: boolean }
interface Near { id: string; from: string; to: string; people: number; fare: number; payment: string; pickup_min: number; added_min: number }
export interface SharedRun { open: boolean; /** A yellow taxi, not a private car. */ yellow?: boolean; /** From the street, place not written yet. */ unplaced?: number; at?: { lat: number; lng: number } | null; seats: number; free: number; street: number; running: boolean; stops: Stop[]; near: Near[]; collect: { id: string; name: string; fare: number }[]; price: number; max_detour: number; earned: number }

/** The driver's run, asked again every few seconds while the page is looked at. */
export function useSharedRun(on: boolean) {
  const [run, setRun] = useState<SharedRun | null>(null);
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('my_shared_taxi');
    if (error) { if (error.code === '42501') setRun(null); return; }
    setRun((data as SharedRun).open ? data as SharedRun : null);
  }, []);
  useEffect(() => {
    if (!on) { setRun(null); return; }
    void load();
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 8000);
    return () => window.clearInterval(t);
  }, [on, load]);
  return { run, load };
}

/** Four seats: taken in green, from the street in gold, free as an outline. */
export function Seats({ total, free, street = 0 }: { total: number; free: number; street?: number }) {
  const taken = total - free - street;
  return (
    <span role="img" aria-label={`${free} seats free out of ${total}`} className="flex gap-1.5">
      {Array.from({ length: total }, (_, i) => (
        <span key={i} className={`flex h-8 w-8 items-center justify-center rounded-full ${i < taken ? 'bg-[#047857] text-white' : i < taken + street ? 'bg-[#C9A227] text-white' : 'border border-dashed border-[#C9A227] bg-white text-[#C9A227]'}`}><UserRound size={16} /></span>
      ))}
    </span>
  );
}

const inMinutes = (n: number) => (n <= 1 ? 'Now' : `${Math.round(n)} min`);

export function SharedRunCard({ run, reload, chosen, map = false, onStop }: { run: SharedRun; reload: () => Promise<void> | void; chosen?: string; /** The map of the whole run, when no other one is on the page. */ map?: boolean; onStop: (ride: string) => void }) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const act = async (key: string, fn: string, args: Record<string, unknown>, after?: () => void) => {
    setBusy(key); setError('');
    try { await job(fn, args); await reload(); after?.(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); await reload(); }
    setBusy('');
  };
  const [open, setOpen] = useState(false);
  const [hail, setHail] = useState<'new' | 'counted' | string | null>(null);
  const unplaced = run.unplaced ?? 0, whole = run.stops.some((x) => x.whole);
  const alone = run.stops.length === 0 && run.street - unplaced === 0;
  const form = hail && <div className="mb-4"><StreetForm key={hail} free={run.free} alone={alone && (hail === 'counted' || run.street === 0)} counted={hail === 'counted' ? unplaced : 0} stopOf={hail === 'new' || hail === 'counted' ? undefined : hail} onDone={reload} onClose={() => setHail(null)} /></div>;
  const next = run.stops[0];
  const way = run.stops.length > 0 ? `https://www.google.com/maps/dir/?api=1&destination=${run.stops[run.stops.length - 1].lat},${run.stops[run.stops.length - 1].lng}${run.stops.length > 1 ? `&waypoints=${encodeURIComponent(run.stops.slice(0, -1).map((x) => `${x.lat},${x.lng}`).join('|'))}` : ''}` : '';
  // Nobody on board, nobody waiting: one line, opened by a tap.
  const idle = run.stops.length === 0 && run.near.length === 0 && run.collect.length === 0 && run.street === 0;
  if (idle && !open) return (<>
    {run.yellow && (form || <div className="mb-2"><HailButton onClick={() => setHail('new')} /></div>)}
    <button onClick={() => setOpen(true)} aria-expanded={false} className="mb-4 flex min-h-[56px] w-full items-center gap-3 rounded-2xl border border-[#ECE8DD] bg-white px-4 py-2 text-left hover:bg-[#FDFBF4]">
      <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-[#0F172A]">Shared taxi</span><span className="block text-xs text-[#5B6B82]">Fill your free seats, each passenger pays their own.</span></span>
      <span className="shrink-0 text-xs font-semibold text-[#047857]">{run.free === 1 ? '1 seat left' : `${run.free} seats left`}</span><ChevronDown size={16} className="shrink-0 text-[#A8861B]" />
    </button></>
  );
  const round = 'flex h-11 w-11 items-center justify-center rounded-full border border-[#E9DDB4] bg-white text-[#0F172A] disabled:opacity-40';
  const small = 'flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#E6E1D3] bg-white px-3 text-[13px] font-semibold text-[#0F172A] disabled:opacity-50';
  return (<>
    {run.yellow && (form || (run.free > 0 && !whole && <div className="mb-2"><HailButton onClick={() => setHail('new')} /></div>))}
    <Card className="mb-4 overflow-hidden">
      {map && next && <div className="relative isolate h-[240px]"><LiveMap vehicles={run.at ? [{ ...run.at, kind: 'car', assigned: true }] : []} via={run.stops.map((x) => ({ lat: x.lat, lng: x.lng }))} /></div>}
      <div className="p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div><h3 className="font-display text-base font-semibold text-[#0F172A]">{whole ? 'Whole taxi' : 'Shared taxi'}</h3>
            <p className="text-xs text-[#5B6B82]">{run.free === 0 ? 'Full' : run.free === 1 ? '1 seat left' : `${run.free} seats left`}</p></div>
          {!whole && <span className="text-right"><Price text={formatXaf(run.price)} /><span className="block text-xs text-[#5B6B82]">per person and fare</span></span>}
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2"><Seats total={run.seats} free={run.free} street={run.street} />
          {run.yellow && !whole && <div className="flex items-center gap-2" role="group" aria-label="People without the app">
            <button className={round} disabled={unplaced === 0 || Boolean(busy)} onClick={() => act('street', 'taxi_street', { p_change: -1 })} aria-label="Somebody from the street got out"><Minus size={17} /></button>
            <span className="min-w-[56px] max-w-[70px] text-center leading-tight text-xs text-[#5B6B82]"><b translate="no" className="block text-base leading-tight text-[#0F172A]">{run.street}</b><span>Without the app</span></span>
            <button className={round} disabled={run.free === 0 || Boolean(busy)} onClick={() => act('street', 'taxi_street', { p_change: 1 })} aria-label="Somebody got in from the street"><Plus size={17} /></button>
          </div>}
        </div>
        {unplaced > 0 && !hail && run.yellow && <button onClick={() => setHail('counted')} className="mt-1 flex min-h-[44px] items-center gap-2 text-[13px] font-semibold text-[#047857]"><MapPin size={16} /> <span>Write where they get out</span></button>}
        {run.yellow && !whole && <p className="mt-2.5 text-xs text-[#5B6B82]">{unplaced > 0 ? `Their fare, about ${formatXaf(unplaced * run.price)} in cash, is all for you. Tap − when they get out.` : 'In a hurry? Tap + to count a seat, and write the place later.'}</p>}
        {error && <p role="alert" className="mt-3 rounded-xl bg-[#FEF2F2] px-3 py-2 text-xs font-semibold text-[#B91C1C]">{error}</p>}
      </div>

      {run.stops.length > 0 && (
        <div className="border-t border-[#F1EEE5] px-4 py-3 sm:px-5">
          <div className="mb-1 flex items-center justify-between gap-2"><p className="text-[13px] font-semibold text-[#0F172A]">{whole ? 'Your next stops' : 'Your next stops, in the best order'}</p><a href={way} target="_blank" rel="noreferrer" className="flex min-h-[44px] items-center gap-1.5 text-[13px] font-semibold text-[#047857]"><Navigation size={15} /> <span>Directions</span></a></div>
          <ol>{run.stops.map((x, i) => (x.street ? (
            <li key={`${x.id}${x.kind}${i}`} className={`rounded-xl px-1.5 py-1.5 ${i === 0 ? 'bg-[#FDFBF4] shadow-[0_0_0_1px_#E9DDB4]' : ''}`}>
              <div className="flex min-h-[40px] items-center gap-3">
                <span translate="no" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#7A5F0B] text-xs font-bold text-white">{i + 1}</span>
                <span className="min-w-0 flex-1"><span translate="no" className="block truncate text-sm font-semibold text-[#0F172A]">{x.place}</span><span className="block text-xs text-[#5B6B82]"><span>{x.kind === 'via' ? 'Stop asked on the way' : x.whole ? 'From the street, whole taxi' : x.people > 1 ? `From the street, ${x.people} people` : 'From the street, 1 person'}</span>{x.kind === 'drop' && <> · <b translate="no" className="whitespace-nowrap text-[#0F172A]">{formatXaf(x.fare)}</b></>}</span></span>
                <span className={`shrink-0 text-xs font-semibold ${x.late ? 'text-[#B45309]' : 'text-[#475569]'}`}>{x.there && i === 0 ? 'You are there' : inMinutes(x.eta)}</span>
                {x.kind === 'via' && !run.stops.slice(0, i).some((y) => y.id === x.id) && <button disabled={Boolean(busy)} onClick={() => act(`r${x.id}`, 'taxi_street_act', { p_id: x.id, p_action: 'via_remove' })} aria-label="Remove this stop" className="flex h-11 w-9 shrink-0 items-center justify-center text-[#5B6B82]"><X size={17} /></button>}
              </div>
              {(i === 0 || x.kind === 'drop') && <div className="mt-1 flex flex-wrap gap-2 pb-1 pl-1">
                {x.kind === 'via' ? <button disabled={Boolean(busy)} onClick={() => act(`v${x.id}`, 'taxi_street_act', { p_id: x.id, p_action: 'via_done' })} className={small}><CheckCircle2 size={15} className="text-[#047857]" /> <span>Stop made</span></button>
                  : <>{(x.whole || !run.stops.some((y) => y.id === x.id && y.kind === 'via')) && <button disabled={Boolean(busy)} onClick={() => setHail(x.id)} className={small}><Plus size={15} className="text-[#047857]" /> <span>Add a stop</span></button>}
                    {!run.stops.some((y) => y.id === x.id && y.kind === 'via') && <button disabled={Boolean(busy)} onClick={() => act(`o${x.id}`, 'taxi_street_act', { p_id: x.id, p_action: 'out' })} className={small}><CheckCircle2 size={15} className="text-[#047857]" /> <span>Paid, got out</span></button>}</>}
              </div>}
            </li>) : (
            <li key={`${x.id}${x.kind}`}>
              <button onClick={() => onStop(x.id)} aria-current={chosen === x.id ? 'true' : undefined} className={`flex min-h-[50px] w-full items-center gap-3 rounded-xl px-1.5 text-left ${chosen === x.id ? 'bg-[#FDFBF4] shadow-[0_0_0_1px_#E9DDB4]' : ''}`}>
                <span translate="no" className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${x.kind === 'pickup' ? 'bg-[#047857] text-white' : 'bg-[#A8861B] text-white'}`}>{i + 1}</span>
                <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-[#0F172A]"><span>{x.kind === 'pickup' ? 'Pick up' : 'Drop off'}</span> <span translate="no">{x.name}{x.people > 1 ? ` +${x.people - 1}` : ''}</span></span><span translate="no" className="block truncate text-xs text-[#5B6B82]">{x.place}</span></span>
                <span className={`shrink-0 text-xs font-semibold ${x.late ? 'text-[#B45309]' : 'text-[#475569]'}`}>{inMinutes(x.eta)}</span>
              </button>
            </li>)
          ))}</ol>
        </div>
      )}

      {run.near.length > 0 && (
        <div className="border-t border-[#F1EEE5] px-4 py-3 sm:px-5">
          <p className="mb-1 text-[13px] font-semibold text-[#0F172A]">{run.running ? 'Going your way' : 'Waiting for a seat'}</p>
          {run.near.map((x) => (
            <div key={x.id} className="flex items-center gap-3 border-b border-[#F1EEE5] py-2.5 last:border-0">
              <span className="min-w-0 flex-1"><span translate="no" className="block text-sm font-semibold leading-snug text-[#0F172A]">{x.from}<br />→ {x.to}</span>
                <span className="flex flex-wrap gap-x-2 text-xs text-[#5B6B82]"><span>{x.people === 1 ? '1 person' : `${x.people} people`}</span><span>{`${Math.max(1, Math.round(x.pickup_min))} min away`}</span>{run.running && <span className="font-semibold text-[#7A5F0B]">{`+${Math.max(0, Math.round(x.added_min))} min on your route`}</span>}</span></span>
              <span className="shrink-0 text-right"><Price text={formatXaf(x.fare)} /></span>
              <button disabled={Boolean(busy)} onClick={() => act(x.id, 'accept_ride', { p_ride: x.id }, () => onStop(x.id))} className="min-h-[44px] shrink-0 rounded-xl bg-[#047857] px-4 text-sm font-semibold text-white disabled:opacity-50">{busy === x.id ? <Dots /> : 'Accept'}</button>
            </div>
          ))}
        </div>
      )}
      {run.near.length === 0 && run.stops.length === 0 && <div className="flex items-center justify-between gap-3 border-t border-[#F1EEE5] px-4 py-1 text-xs sm:px-5"><span className="py-2 text-[#5B6B82]">Nobody is waiting for a seat near you.</span>{idle && <button onClick={() => setOpen(false)} className="min-h-[44px] shrink-0 font-semibold text-[#047857]">Show less</button>}</div>}

      {run.collect.length > 0 && (
        <div className="border-t border-[#E9DDB4] bg-[#FDFBF4] px-4 py-3 sm:px-5">
          <p className="text-[13px] font-semibold text-[#0F172A]">Cash to collect</p>
          {run.collect.map((x) => (
            <div key={x.id} className="flex items-center gap-3 py-1.5"><span translate="no" className="min-w-0 flex-1 truncate text-sm">{x.name}</span><Price text={formatXaf(x.fare)} />
              <button disabled={Boolean(busy)} onClick={() => act(`c${x.id}`, 'confirm_cash_payment', { p_ride: x.id })} className="min-h-[44px] rounded-xl border border-[#C9A227] bg-white px-3.5 text-[13px] font-semibold text-[#0F172A] disabled:opacity-50">Received</button></div>
          ))}
        </div>
      )}
    </Card></>
  );
}

export interface MyRide { /** On board: the stops before mine, without a name. */ via?: { id: string; lat: number; lng: number }[]; status: string; people: number; free?: number; others?: number; pickup_min?: number | null; drop_min?: number | null; stops_before?: number; latest?: string }
/** The passenger's side: seats left, my place in the order, the latest arrival. */
export function useSharedRide(rideId: string | undefined, status: string | undefined, on: boolean): MyRide | null {
  const [r, setR] = useState<MyRide | null>(null);
  useEffect(() => {
    if (!on || !rideId) { setR(null); return; }
    let live = true;
    const load = () => { void supabase.rpc('shared_taxi_ride', { p_ride: rideId }).then(({ data }) => { if (live) setR(data as MyRide | null); }); };
    load();
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') load(); }, 10000);
    return () => { live = false; window.clearInterval(t); };
  }, [rideId, status, on]);
  return r;
}
export function SharedRideCard({ r }: { r: MyRide | null }) {
  if (!r || r.free === undefined) return null;
  const others = r.others ?? 0, aboard = r.status === 'in_progress', min = aboard ? r.drop_min : r.pickup_min, before = r.stops_before ?? 0;
  const total = r.free + others + (r.people || 1);
  return (
    <Card className="p-5">
      <div className="flex items-start justify-between gap-3">
        <div><p className="text-sm font-semibold text-[#0F172A]">Shared taxi</p><p className="text-xs text-[#5B6B82]">{r.free === 0 ? 'Full' : r.free === 1 ? '1 seat left' : `${r.free} seats left`}</p></div>
        <Seats total={total} free={r.free} />
      </div>
      <div className="mt-4 grid grid-cols-2 divide-x divide-[#F1EEE5] rounded-xl bg-[#FDFBF4] py-3 text-center shadow-[0_0_0_1px_#ECE8DD]">
        <div className="px-2"><span className="block text-lg font-bold leading-tight text-[#0F172A]">{min == null ? '—' : inMinutes(min)}</span><span className="text-xs text-[#5B6B82]">{aboard ? 'Until you get out' : 'Until your taxi'}</span></div>
        <div className="px-2"><span translate="no" className="block text-lg font-bold leading-tight text-[#0F172A]">{r.latest ? new Date(r.latest).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'}</span><span className="text-xs text-[#5B6B82]">Arrival at the latest</span></div>
      </div>
      <p className="mt-3 flex items-start gap-2 text-xs text-[#475569]"><MapPin size={14} className="mt-px shrink-0 text-[#A8861B]" /><span>{before === 0 ? (aboard ? 'Your stop is the next one.' : 'You are the next stop.') : before === 1 ? 'One stop before yours.' : `${before} stops before yours.`} Another passenger may join, only if everybody still arrives in time.</span></p>
    </Card>
  );
}

export interface Around { open: boolean; price: number; fares: number; max_detour: number; taxis: number; free: number | null }
/** Before booking: what the price is made of, and the seats free around. */
export function SharedSeatNote({ from, to, people, onAround }: { from: { lat: number; lng: number }; to: { lat: number; lng: number }; people: number; onAround?: (a: Around) => void }) {
  const [a, setA] = useState<Around | null>(null);
  useEffect(() => {
    let live = true;
    void supabase.rpc('shared_taxi_around', { p_lat: from.lat, p_lng: from.lng, p_dlat: to.lat, p_dlng: to.lng }).then(({ data }) => { const x = data as Around | null; if (live && x?.open) { setA(x); onAround?.(x); } });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from.lat, from.lng, to.lat, to.lng]);
  if (!a) return null;
  return (
    <div className="space-y-1.5 rounded-xl border border-[#ECE8DD] bg-[#FDFBF4] p-3.5 text-[13px] text-[#334155]">
      <p className="flex items-center gap-2 font-semibold text-[#0F172A]"><UserRound size={15} className="shrink-0 text-[#A8861B]" /><span>{a.fares === 1 ? `${formatXaf(a.price)} per person` : `Long trip: ${a.fares} fares of ${formatXaf(a.price)} per person`}</span>{people > 1 && <span translate="no">× {people}</span>}</p>
      <p className="flex items-start gap-2 text-xs"><Clock size={14} className="mt-px shrink-0 text-[#A8861B]" /><span>{`Up to 4 people share the taxi. The others add ${a.max_detour} minutes at most.`}</span></p>
      <p className="flex items-start gap-2 text-xs"><MapPin size={14} className="mt-px shrink-0 text-[#A8861B]" /><span>{a.taxis === 0 ? 'No taxi with a free seat near you right now: we ask the next one that passes.' : a.taxis === 1 ? 'One taxi with free seats near you.' : `${a.taxis} taxis with free seats near you.`}</span></p>
    </div>
  );
}
