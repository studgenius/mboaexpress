// The journey thread: driver 1, the border, driver 2, on one line of beads, and one button at a time.
import { useEffect, useState, type ReactNode } from 'react';
import { AlertTriangle, ArrowRight, ChevronDown, Footprints, Loader2, Share2, WifiOff } from 'lucide-react';
import { Card, Price } from '@/components/ui';
import { DriverFace } from '@/components/DriverFace';
import { Sheet } from '@/components/BookingSheets';
import { supabase } from '@/lib/supabase';
import { job } from '@/lib/jobs';
import { showTripTime, toTripInput, tripIso } from '@/lib/abroad';
import { RIDE_CHANGED } from '@/lib/planned';
import { formatXaf } from '@/lib/utils';
import { beads, type Bead, type Relay, type RelayDriver, type RelayQuote, type RelayWord } from '@/lib/relay';
import type { LatLng } from '@/lib/geo';
import { translate } from '@/i18n';

const short = (place: string) => place.split(',')[0];
const clock = (at: string) => showTripTime(at, { hour: '2-digit', minute: '2-digit' });
const main = 'min-h-[50px] w-full rounded-2xl bg-[#047857] px-4 text-[15px] font-semibold text-white disabled:opacity-50';
const quiet = 'min-h-[44px] w-full rounded-2xl border border-[#E6E1D3] bg-white px-4 text-[13px] font-semibold text-[#334155] disabled:opacity-50';
const TestTag = () => <span className="shrink-0 rounded-full bg-[#FEF3C7] px-2 py-0.5 text-[11px] font-semibold text-[#92400E]">Test</span>;

/** One bead: green when done, gold and alive now, empty when still to come. */
function Point({ bead, last = false, foot = false, children }: { bead: Bead; last?: boolean; foot?: boolean; children: ReactNode }) {
  return (
    <li className="relative flex gap-3.5 pb-5 last:pb-0">
      {!last && <span aria-hidden="true" className={`absolute bottom-[-4px] left-[10px] top-[20px] w-[2px] ${foot ? 'bg-[repeating-linear-gradient(to_bottom,#C9A227_0_4px,transparent_4px_9px)]' : bead === 'done' ? 'bg-[#047857]' : 'bg-[#E6E1D3]'}`} />}
      <span aria-hidden="true" className="relative mt-0.5 flex h-[22px] w-[22px] shrink-0 items-center justify-center">
        {bead === 'now' && <span className="absolute inset-0 rounded-full bg-[#C9A227]/25 motion-safe:animate-ping" />}
        <span className={`relative h-[14px] w-[14px] rotate-45 rounded-[4px] ${bead === 'done' ? 'bg-[#047857]' : bead === 'now' ? 'bg-[#C9A227] shadow-[0_0_0_3px_#F7EFD3]' : 'border-2 border-[#D9D2BF] bg-white'}`} />
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </li>
  );
}
const Who = ({ d, wait }: { d: RelayDriver | null; wait: string }) => d
  ? <span className="mt-1.5 flex items-center gap-2.5"><DriverFace driverId={d.id} name={d.name} size={34} /><span className="min-w-0 text-[13px]"><span translate="no" className="font-semibold text-[#0F172A]">{d.name}</span>{d.plate && <span translate="no" className="ml-2 rounded-md border border-[#E6E1D3] px-1.5 py-0.5 text-[12px] font-semibold text-[#334155]">{d.plate}</span>}</span></span>
  : <span className="mt-1 flex items-center gap-1.5 text-[13px] text-[#7A5F0B]"><Loader2 size={13} className="shrink-0 animate-spin" /> <span>{wait}</span></span>;

const HEAD: Record<Relay['step'], [string, string]> = {
  seeking: ['We are finding your two drivers', 'Your trip is confirmed when both have accepted.'],
  ready: ['Your two drivers are confirmed', 'Prepare your papers for the border.'],
  to_border: ['On the way to the border', 'The second driver is told when to come.'],
  at_post: ['You are at the border', 'Cross on foot with your papers. Your second driver waits on the other side.'],
  crossing: ['You are crossing', 'Find your second driver at the meeting point.'],
  riding: ['You have crossed', 'Your second driver takes you to your destination.'],
  refused: ['The border did not let you through', 'We are sorry. The second half is cancelled.'],
};
const HEAD_DRIVER: Record<Relay['step'], [string, string, string]> = {
  seeking: ['Border trip', 'The other driver is not confirmed yet. Do not leave before.', 'The other driver is not confirmed yet.'],
  ready: ['Border trip: both drivers are confirmed', 'You take the passenger to the border post.', 'You take over after the border. We tell you when to come.'],
  to_border: ['The passenger is on the way to the border', 'The second driver sees when you arrive.', 'Follow the time below: it moves with the road.'],
  at_post: ['The passenger is at the border', 'Stay near until they have crossed.', 'Be at the meeting point. Waiting is counted only after the crossing.'],
  crossing: ['The passenger is crossing', 'Stay near until they have crossed.', 'Ask for the PIN when you meet.'],
  riding: ['The passenger has crossed', 'You can go. Thank you.', 'Take them to their destination.'],
  refused: ['Refused at the border', 'Stay near: your passenger may ask you to drive back.', 'This half is cancelled.'],
};
const WORDS: Record<RelayWord, string> = { late: '30 minutes late', control: 'Stopped at a control', here: 'At the meeting point', queue: 'Long queue at the border' };
const SAY: Record<Relay['me'], RelayWord[]> = { one: ['late', 'control', 'here'], two: ['here', 'late'], passenger: ['queue', 'here'] };
const FROM = { passenger: 'Passenger', one: 'Driver 1', two: 'Driver 2' };

export function RelayCard({ relay: r, reload, offline }: { relay: Relay; reload: () => Promise<void>; offline: boolean }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [papers, setPapers] = useState(false), [stop, setStop] = useState(false), [pay, setPay] = useState<'Cash' | 'MboaExpress Wallet'>('Cash');
  const mine = r.me === 'passenger', b = beads(r.step), h = HEAD_DRIVER[r.step];
  const run = (fn: string, args: Record<string, unknown>) => async () => {
    setBusy(true); setError('');
    try { await job(fn, { p_relay: r.id, ...args }); setStop(false); window.dispatchEvent(new Event(RIDE_CHANGED)); await reload(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  const share = async () => {
    const line = (d: RelayDriver | null) => (d ? `${d.name}${d.plate ? ` (${d.plate})` : ''}` : '—');
    const text = `${short(r.from)} → ${short(r.to)}, ${showTripTime(r.leave)}\n1. ${line(r.one)} → ${short(r.post1)}\n2. ${line(r.two)} → ${short(r.to)}`;
    try { if (navigator.share) { await navigator.share({ text }); return; } } catch { return; }
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  };
  const note = r.notes.length ? r.notes[r.notes.length - 1] : null;
  const talk = !['refused', 'riding', 'seeking'].includes(r.step) && !(r.step === 'ready' && new Date(r.leave).getTime() > Date.now() + 3 * 3600_000);
  return (
    <section aria-label="Your trip across the border" className="mx-auto mb-5 max-w-2xl">
      <Card className="overflow-hidden">
        <div className="bg-gradient-to-br from-[#065F46] to-[#053B2E] px-4 py-4 text-white">
          <p className="flex items-start justify-between gap-3"><span className="font-display text-[17px] font-semibold leading-snug">{mine ? HEAD[r.step][0] : h[0]}</span>{r.test && <TestTag />}</p>
          <p className="mt-1 text-[13px] text-[#D1FAE5]">{mine ? HEAD[r.step][1] : r.me === 'one' ? h[1] : h[2]}</p>
          {offline && <p className="mt-2 flex items-center gap-1.5 text-xs text-[#E9D48A]"><WifiOff size={13} /> <span>No network: this is the last news we had.</span></p>}
        </div>
        <div className="p-4">
          {r.lost && r.step !== 'refused' && <p role="status" className="mb-4 flex items-start gap-2 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3 text-xs text-[#854D0E]"><AlertTriangle size={14} className="mt-0.5 shrink-0" /><span>A driver gave the trip back. The others of that side have been asked.</span></p>}
          <ol>
            <Point bead={b[0]}><p className="flex items-baseline justify-between gap-3"><span translate="no" className="min-w-0 truncate text-sm font-semibold text-[#0F172A]">{short(r.from)}</span><span translate="no" className="shrink-0 text-[13px] font-semibold text-[#0F172A]">{showTripTime(r.leave)}</span></p><Who d={r.one} wait="Finding driver 1" /></Point>
            <Point bead={b[1]} foot><p className="text-sm font-semibold text-[#0F172A]">{short(r.post1)}</p>{r.meet1 && <p className="text-xs text-[#5B6B82]">{r.meet1}</p>}<p className="mt-1 flex items-center gap-1.5 text-[13px] text-[#7A5F0B]"><Footprints size={14} className="shrink-0" /> <span>{`You cross on foot, about ${r.cross_min} min`}</span></p></Point>
            <Point bead={b[2]}><p className="flex items-baseline justify-between gap-3"><span className="min-w-0 text-sm font-semibold text-[#0F172A]">{short(r.post2)}</span>{r.step !== 'refused' && <span className="shrink-0 text-[13px] text-[#334155]"><span>about</span> <b translate="no" className="font-semibold text-[#0F172A]">{clock(r.crossing_at ? new Date(new Date(r.crossing_at).getTime() + r.cross_min * 60_000).toISOString() : r.meet)}</b></span>}</p>
              {r.meet2 && <p className="text-xs text-[#5B6B82]"><span>Meeting point:</span> <span>{r.meet2}</span></p>}{r.step !== 'refused' && <Who d={r.two} wait="Finding driver 2" />}
              {r.two_there && ['at_post', 'crossing'].includes(r.step) && <p className="mt-1 text-xs font-semibold text-[#047857]">Driver 2 is at the meeting point</p>}</Point>
            <Point bead={b[3]} last><p translate="no" className="text-sm font-semibold text-[#0F172A]">{short(r.to)}</p></Point>
          </ol>
          {note && <p className="mt-4 rounded-xl bg-[#FBF9F2] px-3 py-2.5 text-[13px] text-[#334155]"><b>{FROM[note.who]}</b> · <span>{WORDS[note.what]}</span> · <span translate="no">{clock(note.at)}</span></p>}
          {mine && r.pin && ['at_post', 'crossing'].includes(r.step) && <div className="mt-4 flex items-center justify-between gap-3 rounded-2xl border border-[#E9DDB4] bg-[#FDFBF4] px-4 py-3"><span className="text-[13px] text-[#475569]"><b className="block text-[#0F172A]">PIN for driver 2</b><span>Say it only when you have seen the plate.</span></span><span translate="no" className="font-display text-2xl font-bold tracking-[0.18em] text-[#0F172A]">{r.pin}</span></div>}
          {error && <p role="alert" className="mt-3 rounded-xl bg-[#FEF2F2] px-3 py-2.5 text-[13px] text-[#B91C1C]">{error}</p>}
          <div className="mt-4 space-y-2.5">
            {mine && r.step === 'at_post' && <button onClick={() => void run('relay_crossing', {})()} disabled={busy} className={main}>I am crossing now</button>}
            {mine && r.step === 'refused' && <>
              {(r.fee ?? 0) > 0 && <p className="text-xs text-[#475569]">{`${formatXaf(r.fee!)} went to the second driver for his travel. The rest is back in your wallet.`}</p>}
              <PayPick value={pay} onChange={setPay} />
              <button onClick={() => void run('relay_back', { p_payment: pay })()} disabled={busy} className={main}><span>Drive me back</span> · <span translate="no">{formatXaf(r.back ?? 0)}</span></button></>}
            {talk && <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4" role="group" aria-label="Tell the two others">{SAY[r.me].map((w) => <button key={w} onClick={() => void run('relay_say', { p_what: w })()} disabled={busy} className="min-h-[44px] shrink-0 rounded-full border border-[#E6E1D3] bg-white px-4 text-[13px] font-semibold text-[#334155]">{WORDS[w]}</button>)}</div>}
            {mine && ['at_post', 'crossing'].includes(r.step) && <button onClick={() => setStop(true)} className={quiet}>I cannot go on</button>}
          </div>
          {mine && r.step !== 'refused' && <div className="mt-3 flex items-center justify-between border-t border-[#F1EEE5] pt-1">
            <button onClick={() => setPapers(!papers)} aria-expanded={papers} className="flex min-h-[44px] items-center gap-1 text-[13px] font-semibold text-[#047857]"><span>Papers</span> <ChevronDown size={15} className={papers ? 'rotate-180' : ''} /></button>
            <button onClick={() => void share()} className="flex min-h-[44px] items-center gap-1.5 text-[13px] font-semibold text-[#047857]"><Share2 size={15} /> <span>Share</span></button></div>}
          {papers && <ul className="list-disc pb-1 pl-5 text-[13px] text-[#475569]">{r.papers.map((p) => <li key={p}>{p}</li>)}</ul>}
        </div>
      </Card>
      {stop && (
        <Sheet title="You cannot go on?" onClose={() => setStop(false)} action="Cancel the second half" ready={!busy} onAction={() => void run('relay_refused', {})()}>
          <p className="text-[14.5px] leading-relaxed text-[#334155]">Refused at the border, or you changed your mind: the second half is cancelled and paid back to your wallet.</p>
          <p className="mt-2 text-[14.5px] leading-relaxed text-[#334155]">{`If the second driver is already at the meeting point, ${formatXaf(r.travel ?? 0)} goes to him for his travel.`}</p>
          <p className="mt-2 text-[14.5px] leading-relaxed text-[#334155]">{`Driver 1 stays near for ${r.stay_min} minutes and can take you back for ${formatXaf(r.back ?? 0)}.`}</p>
          {error && <p role="alert" className="mt-3 text-[13px] text-[#B91C1C]">{error}</p>}
        </Sheet>)}
    </section>
  );
}

function PayPick({ value, onChange, cash = 'Cash', wallet = 'Wallet' }: { value: 'Cash' | 'MboaExpress Wallet'; onChange: (v: 'Cash' | 'MboaExpress Wallet') => void; cash?: string; wallet?: string }) {
  return <div role="radiogroup" aria-label="How do you pay?" className="grid grid-cols-2 gap-1 rounded-2xl border border-[#ECE8DD] bg-white p-1">{([['Cash', cash], ['MboaExpress Wallet', wallet]] as const).map(([v, name]) => <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)} className={`min-h-[44px] rounded-xl px-2 text-[13px] font-semibold ${value === v ? 'bg-[#065F46] text-white' : 'text-[#475569]'}`}>{name}</button>)}</div>;
}

/** On the booking page, when the two places are on two sides of a border we cover. */
export function RelayOffer({ from, to, pickup, destination, passengers, luggage, balance, onBooked, onTopUp }: { from: LatLng; to: LatLng; pickup: string; destination: string; passengers: number; luggage: number; balance: number; onBooked: () => void; onTopUp: () => void }) {
  const [q, setQ] = useState<RelayQuote | null>(null), [at, setAt] = useState(''), [pay, setPay] = useState<'Cash' | 'MboaExpress Wallet'>('Cash'), [papers, setPapers] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    void supabase.rpc('relay_quote', { p_from_lat: from.lat, p_from_lng: from.lng, p_to_lat: to.lat, p_to_lng: to.lng }).then(({ data }) => { if (!live) return; const x = data as RelayQuote | null; setQ(x); if (x) setAt((v) => v || toTripInput(new Date(Date.now() + (x.state === 'test' ? 45 : 24 * 60) * 60_000))); });
    return () => { live = false; };
  }, [from.lat, from.lng, to.lat, to.lng]);
  if (!q) return null;
  const now = pay === 'Cash' ? q.two.fare : q.total, low = balance < now, leave = tripIso(at);
  const mins = (n: number) => (n >= 60 ? `${Math.floor(n / 60)} h ${String(n % 60).padStart(2, '0')}` : `${n} min`);
  const book = async () => {
    setBusy(true); setError('');
    try {
      await job('relay_book', { p_pickup: pickup, p_from_lat: from.lat, p_from_lng: from.lng, p_destination: destination, p_to_lat: to.lat, p_to_lng: to.lng, p_when: leave, p_passengers: passengers, p_luggage: luggage, p_payment: pay, p_total: q.total, p_papers: papers });
      window.dispatchEvent(new Event(RIDE_CHANGED)); onBooked();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  return (
    <div className="mb-3 overflow-hidden rounded-2xl border border-[#E9DDB4] bg-white">
      <div className="bg-gradient-to-br from-[#065F46] to-[#053B2E] p-4 text-white">
        <p className="flex items-start justify-between gap-3"><span className="font-display text-[17px] font-semibold leading-snug">All the way, with two drivers</span>{q.state === 'test' && <TestTag />}</p>
        <p className="mt-1 text-[13px] text-[#D1FAE5]">One booking, one price. Driver 1 takes you to the border, you cross on foot, driver 2 waits for you.</p>
      </div>
      <div className="p-4">
        <ol>
          <Point bead="done"><p translate="no" className="truncate text-sm font-semibold text-[#0F172A]">{short(pickup)}</p><p className="mt-0.5 flex justify-between gap-3 text-[13px] text-[#475569]"><span><span>Driver 1</span> · <span translate="no" className="whitespace-nowrap">{Math.round(q.one.km)} km · {mins(q.one.min)}</span></span><Price text={formatXaf(q.one.fare)} /></p></Point>
          <Point bead="now" foot><p className="text-sm font-semibold text-[#0F172A]">{short(q.direction === 'out' ? q.near_place : q.far_place)}</p><p className="mt-0.5 flex items-center gap-1.5 text-[13px] text-[#7A5F0B]"><Footprints size={14} className="shrink-0" /> <span>{`You cross on foot, about ${q.cross_min} min`}</span></p></Point>
          <Point bead="done"><p className="text-sm font-semibold text-[#0F172A]">{short(q.direction === 'out' ? q.far_place : q.near_place)}</p><p className="mt-0.5 flex justify-between gap-3 text-[13px] text-[#475569]"><span><span>Driver 2</span> · <span translate="no" className="whitespace-nowrap">{Math.round(q.two.km)} km · {mins(q.two.min)}</span></span><Price text={formatXaf(q.two.fare)} /></p></Point>
          <Point bead="done" last><p translate="no" className="truncate text-sm font-semibold text-[#0F172A]">{short(destination)}</p></Point>
        </ol>
        <p className="mt-4 flex items-baseline justify-between border-t border-[#F1EEE5] pt-3"><span className="text-sm font-semibold text-[#0F172A]">Total</span><span translate="no" className="font-display text-xl font-bold text-[#0F172A]">{formatXaf(q.total)}</span></p>
        <label className="mt-3 block text-[12px] font-semibold text-[#475569]"><span>When do you leave?</span><input type="datetime-local" value={at} min={toTripInput(new Date())} onChange={(e) => setAt(e.target.value)} className="mt-1 min-h-[50px] w-full rounded-xl border border-[#CBD5E1] bg-white px-3.5 text-base outline-none focus:border-[#047857]" /></label>
        <p className="mb-1 mt-3 text-[12px] font-semibold text-[#475569]">First half</p>
        <PayPick value={pay} onChange={setPay} cash="Cash to driver 1" />
        <p className="mt-2 text-xs text-[#5B6B82]">{`The second half is paid from your wallet now: ${formatXaf(q.two.fare)}. It comes back if nobody accepts.`}</p>
        <div className="mt-3 rounded-xl bg-[#FBF9F2] p-3">
          <p className="text-[13px] font-semibold text-[#0F172A]">Papers, for each person</p>
          <ul className="mt-1 list-disc pl-5 text-[13px] text-[#475569]">{q.papers.map((p) => <li key={p}>{p}</li>)}</ul>
          {q.advisory && <p className="mt-2 flex items-start gap-2 text-xs text-[#854D0E]"><AlertTriangle size={14} className="mt-0.5 shrink-0" /><span>{q.advisory}</span></p>}
          <label className="mt-2 flex min-h-[44px] items-center gap-3 text-[13px] font-semibold text-[#0F172A]"><input type="checkbox" checked={papers} onChange={(e) => setPapers(e.target.checked)} className="h-5 w-5 shrink-0 accent-[#047857]" /> <span>Everyone has them, valid</span></label>
        </div>
        <p className="mt-3 text-xs text-[#5B6B82]">{`The border decides who crosses, not us. If you are refused, the second half is paid back, less ${formatXaf(q.travel)} when the driver is already there, and driver 1 can take you back for ${formatXaf(q.back)}.`}</p>
        {error && <p role="alert" className="mt-3 rounded-xl bg-[#FEF2F2] px-3 py-2.5 text-[13px] text-[#B91C1C]">{error}</p>}
        {low ? <button onClick={onTopUp} className={`${main} mt-4`}><span>Add money to your wallet</span> · <span translate="no">{formatXaf(now - balance)}</span></button>
          : <button onClick={() => void book()} disabled={busy || !papers || !leave} className={`${main} mt-4 flex items-center justify-center gap-2`}>{busy ? <Loader2 size={18} className="animate-spin" /> : <><span>Ask two drivers</span> <ArrowRight size={17} /></>}</button>}
        {!papers && !low && <p className="mt-2 text-center text-xs text-[#5B6B82]">{translate('Tick the box about the papers first.')}</p>}
      </div>
    </div>
  );
}
