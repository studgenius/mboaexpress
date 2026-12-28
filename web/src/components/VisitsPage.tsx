// Guided visits of historical places. A licensed agency sells the visit with its guide; we
// bring the people. The largest group comes from the server: the seats really free that day.
import { TripTools } from '@/components/TripTools';
import { useCallback, useEffect, useState } from 'react';
import { Clock, Info, MapPin, Phone, RefreshCw, ShieldCheck, UserRound, Users } from 'lucide-react';
import { ActionButton } from '@/components/ActionButton';
import { DayStrip } from '@/components/DayStrip';
import { Scene } from '@/components/Scenes';
import { ServiceTop } from '@/components/ServiceTop';
import { Card, NumberStepper, Price, Spinner } from '@/components/ui';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { useCountry } from '@/lib/country-config';
import { addDays } from '@/lib/coach-times';
import { euros, isAbroad, showTripTime, toTripInput, tripIso } from '@/lib/abroad';
import { say } from '@/lib/place';
import { plainError } from '@/lib/jobs';

type Two = { en: string; fr: string };
interface Departure { id: string; at: string; people: number; min: number; price: number }
interface Visit { id: string; city: string; title: Two; body: Two; stops: Two; meet: string; minutes: number; price: number; min: number; max: number; art: string; agency: string; licence: string; guide: string; demo: boolean; departures: Departure[] }
interface Mine { id: string; kind: 'private' | 'open'; at: string; title: Two; meet: string; people: number; total: number; status: 'open' | 'confirmed' | 'cancelled' | 'refunded' | 'review' | 'done'; code: string | null; boarded: boolean; guide: string | null; agency: string | null; phone: string | null; cars: { name: string; plate: string | null }[] | null }

const STATE: Record<Mine['status'], string> = { open: 'Waiting', confirmed: 'Confirmed', cancelled: 'Cancelled', refunded: 'Refunded', review: 'Finished', done: 'Finished' };
const TIMES = ['08:00', '09:00', '10:00', '13:00', '14:00'];
const length = (min: number) => `${Math.floor(min / 60)} h${min % 60 ? ` ${String(min % 60).padStart(2, '0')}` : ''}`;

export function VisitsPage({ onNavigate }: { onNavigate: (v: string) => void }) {
  const { profile } = useAuth();
  const [data, setData] = useState<{ visits: Visit[]; mine: Mine[] } | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const load = useCallback(async () => { const { data: d, error: e } = await supabase.rpc('visit_list'); setError(e ? 'Could not load the visits.' : ''); if (d) setData(d as { visits: Visit[]; mine: Mine[] }); }, []);
  useEffect(() => { void load(); }, [load]);
  if (!data) return error ? <Card className="p-5 text-center"><p role="alert" className="text-sm font-semibold text-[#B91C1C]">{error}</p><button onClick={() => void load()} className="mt-2 inline-flex min-h-[44px] items-center gap-2 text-sm font-semibold text-[#047857]"><RefreshCw size={15} /> <span>Try again</span></button></Card> : <Spinner />;
  return (
    <div className="mx-auto max-w-3xl">
      <ServiceTop art="road" width={50} title="Guided visits" text="The places and the people who made the history of the country, told by an approved guide. We pick the group up and bring it back." steps={['Choose a visit', 'Say how many you are', 'Pay ahead, refunded if it does not go']} />
      {done && <p role="status" className="mb-4 rounded-2xl border border-[#A7F3D0] bg-[#F0FDF4] px-4 py-3 text-sm font-semibold text-[#065F46]">Your places are booked. The visit is confirmed 24 hours before; otherwise you are refunded in full.</p>}
      {data.mine.length > 0 && <section aria-label="My visits" className="mb-5"><h2 className="mb-2 px-1 text-sm font-semibold text-[#0F172A]">My visits</h2><div className="space-y-2.5">{data.mine.map((m) => <MyVisit key={m.id} m={m} onChanged={() => { setDone(false); void load(); }} />)}</div></section>}
      {data.visits.length === 0 && <Card className="p-5 text-center"><p className="text-[15px] font-semibold text-[#0F172A]">No visit is on sale yet</p><p className="mt-1 text-[13px] text-[#5B6B82]">We wait for licensed agencies and their approved guides.</p></Card>}
      <div className="space-y-4">
        {data.visits.map((v) => (
          <Card key={v.id} className="overflow-hidden">
            <div className="h-[150px] sm:h-[200px]"><Scene name={v.art} /></div>
            <div className="p-4">
              <h2 translate="no" className="font-display text-lg font-semibold leading-tight text-[#0F172A]">{say(v.title)}</h2>
              <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#5B6B82]"><span className="flex items-center gap-1"><Clock size={13} /><span translate="no">{length(v.minutes)}</span></span><span className="flex items-center gap-1"><Users size={13} /><span>{`Up to ${v.max} people with the guide`}</span></span></p>
              <p translate="no" className="mt-2.5 text-[14px] leading-relaxed text-[#334155]">{say(v.body)}</p>
              {say(v.stops) && <ol className="mt-3 space-y-1.5">{say(v.stops).split('\n').map((x, i) => <li key={x} translate="no" className="flex items-start gap-2.5 text-[13px] text-[#0F172A]"><span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-[#C9A227] text-[11px] font-semibold text-[#7A5F0B]">{i + 1}</span>{x}</li>)}</ol>}
              <p className="mt-3 flex items-start gap-2 text-xs text-[#475569]"><ShieldCheck size={15} className="shrink-0 text-[#047857]" /><span>{v.demo ? <span className="font-semibold text-[#B45309]">Sample agency, for tests only: no real visit takes place.</span> : <><span>Sold by</span> <b translate="no">{v.agency}</b> · <span>licence</span> <b translate="no">{v.licence}</b> · <span>guide</span> <b translate="no">{v.guide}</b></>}</span></p>
              {open === v.id ? <Booking v={v} balance={profile?.wallet_balance ?? 0} onTopUp={() => onNavigate('wallet')} onDone={() => { setOpen(null); setDone(true); void load(); window.scrollTo({ top: 0, behavior: 'smooth' }); }} />
                : <ActionButton onClick={() => { setOpen(v.id); setDone(false); }} className="mt-4 w-full"><span>Choose a date</span> <span className="border-l border-white/30 pl-2"><Price text={formatPrice(v.price)} light /> <span className="text-xs font-normal">per person</span></span></ActionButton>}
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
const formatPrice = (n: number) => `${n.toLocaleString('fr-FR')} FCFA`;

function Booking({ v, balance, onDone, onTopUp }: { v: Visit; balance: number; onDone: () => void; onTopUp: () => void }) {
  const { refreshProfile } = useAuth();
  const { formatCurrency } = useCountry();
  const today = toTripInput(new Date()).slice(0, 10);
  const [kind, setKind] = useState<'private' | 'open'>(v.departures.length > 0 ? 'open' : 'private');
  const [dep, setDep] = useState(v.departures[0]?.id ?? '');
  const [day, setDay] = useState(addDays(today, 3));
  const [time, setTime] = useState('09:00');
  const [people, setPeople] = useState(2);
  const [room, setRoom] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const at = tripIso(`${day}T${time}`), early = !at || Date.parse(at) < Date.now() + 48 * 3600_000;
  const chosen = v.departures.find((d) => d.id === dep);
  useEffect(() => {
    setRoom(null); setMsg('');
    if (kind === 'private' ? early : !dep) return;
    let live = true;
    void supabase.rpc('visit_room', kind === 'private' ? { p_visit: v.id, p_at: at } : { p_visit: v.id, p_departure: dep }).then(({ data, error }) => { if (!live) return; if (error) { setMsg('Could not check the seats. Try again.'); return; } setRoom(data as number); setPeople((n) => Math.max(1, Math.min(n, (data as number) || 1))); });
    return () => { live = false; };
  }, [kind, dep, at, early, v.id]);
  const total = kind === 'private' ? v.price * Math.max(people, v.min) : (chosen?.price ?? v.price) * people;
  const short = balance < total;
  const book = async () => {
    setBusy(true); setMsg('');
    const { error } = await supabase.rpc('book_visit', { p_visit: v.id, p_people: people, p_total: total, ...(kind === 'private' ? { p_at: at } : { p_departure: dep }) });
    setBusy(false);
    if (error) { setMsg(/INSUFFICIENT/.test(error.message) ? 'Your wallet balance is too low. Top up or pick another payment method.' : plainError(error.message)); return; }
    void refreshProfile(); onDone();
  };
  const tab = (on: boolean) => `min-h-[44px] flex-1 rounded-lg px-2 text-[13px] font-semibold ${on ? 'bg-white text-[#0F172A] shadow-[0_0_0_1px_#C9A227]' : 'text-[#475569]'}`;
  return (
    <div className="mt-4 space-y-3.5 border-t border-[#F1EEE5] pt-4">
      <div role="radiogroup" aria-label="Type of visit" className="flex rounded-xl bg-[#F6F3EA] p-1">
        <button role="radio" aria-checked={kind === 'open'} disabled={v.departures.length === 0} onClick={() => setKind('open')} className={`${tab(kind === 'open')} disabled:opacity-40`}>Join a group</button>
        <button role="radio" aria-checked={kind === 'private'} onClick={() => setKind('private')} className={tab(kind === 'private')}>Private group</button>
      </div>
      {kind === 'open' ? (
        <div role="radiogroup" aria-label="Departures" className="space-y-2">{v.departures.map((d) => <button key={d.id} role="radio" aria-checked={dep === d.id} onClick={() => setDep(d.id)} className={`flex min-h-[56px] w-full items-center gap-3 rounded-xl border px-3.5 text-left ${dep === d.id ? 'border-[#C9A227] bg-[#FDFBF4]' : 'border-[#ECE8DD]'}`}><span className="min-w-0 flex-1"><span translate="no" className="block text-sm font-semibold text-[#0F172A]">{showTripTime(d.at)}</span><span className="block text-xs text-[#5B6B82]">{d.people >= d.min ? 'Enough people already' : `${d.people} booked, goes from ${d.min} people`}</span></span></button>)}</div>
      ) : <>
        <p className="text-xs text-[#5B6B82]">{`Only your family, your class or your colleagues. The price counts ${v.min} people at least.`}</p>
        <DayStrip named={false} value={day} today={addDays(today, 3)} max={80} onChange={setDay} />
        <div role="radiogroup" aria-label="Start time" className="flex flex-wrap gap-2">{TIMES.map((t) => <button key={t} role="radio" translate="no" aria-checked={time === t} data-set={time === t} onClick={() => setTime(t)} className="mbx-choice min-h-[44px] rounded-full px-4 text-[13px] font-semibold">{t}</button>)}</div>
      </>}
      {room === null ? (!msg && <p className="text-xs text-[#5B6B82]">Checking the seats free that day…</p>) : room === 0 ? <p role="status" className="rounded-xl bg-[#FFFBEB] p-3 text-xs font-semibold text-[#854D0E]">No seat left on that day. Choose another one.</p> : <>
        <NumberStepper inline label="People" icon={<Users size={16} />} value={people} min={1} max={room} onChange={setPeople} hint={`${room} places at most on that day, from the cars available.`} />
        <div className="flex items-center justify-between rounded-xl bg-[#FDFBF4] px-3.5 py-3"><span className="text-[13px] text-[#475569]"><span className="block font-semibold text-[#0F172A]">Total</span><span>{`${formatCurrency(Math.round(total / people))} per person`}</span></span><span className="text-right"><Price text={formatCurrency(total)} className="text-[17px]" />{isAbroad() && <small translate="no" className="block text-[11px] text-[#5B6B82]">{euros(total)}</small>}</span></div>
        <p className="flex items-start gap-2 text-xs text-[#5B6B82]"><Info size={14} className="mt-px shrink-0" /><span>Paid now with your wallet. The visit is confirmed 24 hours before, once there are enough people and cars; otherwise you are refunded in full. You can cancel for free until then.</span></p>
        {short ? <ActionButton look="line" onClick={onTopUp} className="w-full">Top up my wallet</ActionButton> : <ActionButton onClick={() => void book()} phase={busy ? 'busy' : 'idle'} className="w-full"><span>Book and pay</span> <span translate="no" className="border-l border-white/30 pl-2">{formatCurrency(total)}</span></ActionButton>}
        {short && <p className="text-xs font-semibold text-[#B45309]">{`Your wallet has ${formatCurrency(balance)}.`}</p>}
      </>}
      {msg && <p role="alert" className="text-xs font-semibold text-[#B91C1C]">{msg}</p>}
    </div>
  );
}

function MyVisit({ m, onChanged }: { m: Mine; onChanged: () => void }) {
  const { refreshProfile } = useAuth();
  const { formatCurrency } = useCountry();
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const cancel = async () => { setBusy(true); const { error } = await supabase.rpc('cancel_visit', { p_booking: m.id }); setBusy(false); if (error) { setMsg(plainError(error.message)); return; } void refreshProfile(); onChanged(); };
  const good = m.status === 'confirmed' || m.status === 'done';
  return (
    <Card className="p-4">
      <div className="flex items-start gap-3"><div className="min-w-0 flex-1"><p translate="no" className="text-[12px] font-semibold text-[#7A5F0B]">{showTripTime(m.at)}</p><p translate="no" className="text-[15px] font-semibold leading-tight text-[#0F172A]">{say(m.title)}</p>
        <p className="mt-1 flex items-center gap-1 text-xs text-[#5B6B82]"><Users size={12} /><span>{m.people === 1 ? '1 person' : `${m.people} people`}</span><span aria-hidden="true">·</span><span translate="no">{formatCurrency(m.total)}</span></p></div>
        <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${good ? 'bg-[#ECFDF5] text-[#047857]' : 'border border-[#C9A227] text-[#7A5F0B]'}`}>{STATE[m.status]}</span></div>
      {(m.status === 'open' || m.status === 'confirmed') && <div className="mt-3 space-y-2 border-t border-[#F1EEE5] pt-3 text-[13px] text-[#475569]">
        <p className="flex items-start gap-2"><MapPin size={15} className="mt-0.5 shrink-0 text-[#047857]" /><span><span>Meeting point:</span> <b translate="no" className="text-[#0F172A]">{m.meet}</b></span></p>
        {m.guide && <p className="flex items-start gap-2"><UserRound size={15} className="mt-0.5 shrink-0" /><span><span>Guide:</span> <b translate="no" className="text-[#0F172A]">{m.guide}</b></span></p>}
        {m.cars?.map((c) => <p key={`${c.name}${c.plate}`} className="pl-[23px]"><span>Driver:</span> <b translate="no" className="text-[#0F172A]">{c.name} · {c.plate ?? '—'}</b></p>)}
        {m.status === 'open' && <p className="text-xs">Confirmed 24 hours before, or refunded in full.</p>}
        {m.status === 'confirmed' && m.code && <p className="flex items-center justify-between rounded-xl bg-[#FDFBF4] px-3.5 py-2.5"><span>{m.boarded ? 'You are checked in' : 'Your code, for the driver'}</span><b translate="no" className="font-display text-xl tracking-[0.18em] text-[#0F172A]">{m.code}</b></p>}
        {m.phone && <a href={`tel:${m.phone}`} className="flex min-h-[44px] items-center gap-2 font-semibold text-[#047857]"><Phone size={15} /> <span>Call the agency</span></a>}
      </div>}
      {(m.status === 'open' || m.status === 'confirmed') && <TripTools className="mt-1" trip={{ id: m.id, at: m.at, from: m.meet, before: 90, minutes: 180, who: say(m.title) }} />}
      {m.status === 'open' && (sure ? <div className="mt-2 grid grid-cols-2 gap-2"><button onClick={() => setSure(false)} className="min-h-[46px] rounded-xl border border-[#CBD5E1] text-sm font-semibold">Keep it</button><button onClick={() => void cancel()} disabled={busy} className="min-h-[46px] rounded-xl bg-[#B91C1C] text-sm font-semibold text-white disabled:opacity-50">Cancel and refund me</button></div>
        : <button onClick={() => setSure(true)} className="mt-1 min-h-[44px] text-[13px] font-semibold text-[#475569] underline underline-offset-2">Cancel this visit</button>)}
      {msg && <p role="alert" className="mt-2 text-xs font-semibold text-[#B91C1C]">{msg}</p>}
    </Card>
  );
}
