// A quick word on the car while the ride is under way: three thumbs, no obligation. The driver only
// ever sees shares over several trips; the words go to the team.
import { useEffect, useState } from 'react';
import { Loader2, Lock, ThumbsDown, ThumbsUp, X } from 'lucide-react';
import { Card } from '@/components/ui';
import { job } from '@/lib/jobs';
import { pollMs } from '@/lib/connectivity';
import { supabase } from '@/lib/supabase';

type Item = 'clean' | 'smell' | 'comfort';
const CAR: Record<Item, string> = { clean: 'Cleanliness', smell: 'Smell', comfort: 'Comfort' };
const MOTO: Partial<Record<Item, string>> = { clean: 'Clean helmet', comfort: 'Comfort' };
const KEY = (id: string) => `mbx:vote:${id}`;
const gone = (id: string) => { try { return localStorage.getItem(KEY(id)) === '1'; } catch { return false; } };
const keep = (id: string) => { try { localStorage.setItem(KEY(id), '1'); } catch { /* storage unavailable */ } };

export function RideVoteCard({ rideId }: { rideId: string }) {
  const [state, setState] = useState<{ ask: boolean; moto?: boolean } | null>(null);
  const [v, setV] = useState<Partial<Record<Item, boolean>>>({});
  const [note, setNote] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [sent, setSent] = useState(false);
  useEffect(() => {
    if (gone(rideId)) return;
    let live = true;
    // Once it is asked, it stays until answered or closed.
    const look = () => { if (document.visibilityState === 'visible') void supabase.rpc('trip_vote_state', { p_ride: rideId }).then(({ data }) => { if (live && data) setState((c) => (c?.ask ? c : (data as { ask: boolean; moto?: boolean }))); }); };
    look(); const t = window.setInterval(look, pollMs(45_000));
    return () => { live = false; window.clearInterval(t); };
  }, [rideId]);
  useEffect(() => { if (!sent) return; const t = window.setTimeout(() => setState(null), 5000); return () => window.clearTimeout(t); }, [sent]);
  if (!state?.ask) return null;
  if (sent) return <Card className="p-4"><p role="status" className="text-sm font-semibold text-[#047857]">Thank you! Enjoy the rest of your ride.</p></Card>;
  const items = Object.entries(state.moto ? MOTO : CAR) as [Item, string][];
  const send = async () => {
    setBusy(true); setError('');
    try { await job('trip_vote', { p_ride: rideId, p_clean: v.clean ?? null, p_smell: v.smell ?? null, p_comfort: v.comfort ?? null, p_note: note.trim() || null }); keep(rideId); setSent(true); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(false);
  };
  const thumb = (on: boolean, good: boolean) => `flex h-11 w-11 items-center justify-center rounded-full border transition-colors ${on ? (good ? 'border-[#047857] bg-[#047857] text-white' : 'border-[#B45309] bg-[#B45309] text-white') : 'border-[#E6E1D3] bg-white text-[#475569]'}`;
  return (
    <Card className="p-5">
      <div className="flex items-start justify-between gap-3">
        <div><h3 className="text-sm font-semibold text-[#0F172A]">How is your ride so far?</h3><p className="mt-0.5 flex items-start gap-1.5 text-xs text-[#5B6B82]"><Lock size={13} className="mt-0.5 shrink-0 text-[#A8861B]" /> <span>Your driver never sees your answer, only a total over several trips.</span></p></div>
        <button onClick={() => { keep(rideId); setState(null); }} aria-label="Close" className="-mr-2 -mt-2 flex h-11 w-11 shrink-0 items-center justify-center text-[#5B6B82]"><X size={17} /></button>
      </div>
      <ul className="mt-2">{items.map(([k, label]) => (
        <li key={k} role="group" aria-label={label} className="flex min-h-[54px] items-center justify-between gap-3"><span className="text-sm text-[#334155]">{label}</span>
          <span className="flex gap-2">
            <button aria-label="Not good" aria-pressed={v[k] === false} onClick={() => setV({ ...v, [k]: v[k] === false ? undefined : false })} className={thumb(v[k] === false, false)}><ThumbsDown size={17} /></button>
            <button aria-label="Good" aria-pressed={v[k] === true} onClick={() => setV({ ...v, [k]: v[k] === true ? undefined : true })} className={thumb(v[k] === true, true)}><ThumbsUp size={17} /></button>
          </span></li>))}</ul>
      {Object.values(v).includes(false) && <textarea value={note} onChange={(e) => setNote(e.target.value.slice(0, 300))} rows={2} aria-label="For our team" placeholder="What is wrong? Only our team reads it. (optional)" className="mt-1 w-full rounded-xl border border-[#E6E1D3] bg-white p-3 text-base outline-none focus:border-[#047857]" />}
      {Object.values(v).some((x) => x !== undefined) && <button disabled={busy} onClick={() => void send()} className="mt-2 flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#047857] text-sm font-semibold text-white disabled:opacity-60">{busy && <Loader2 size={15} className="animate-spin" />}<span>Send</span></button>}
      {error && <p role="alert" className="mt-2 text-xs font-semibold text-[#B91C1C]">{error}</p>}
    </Card>
  );
}

interface Votes { count: number; clean?: number | null; smell?: number | null; comfort?: number | null }
export function VoteShares({ v }: { v: Votes }) {
  const list = (Object.keys(CAR) as Item[]).filter((k) => v[k] != null);
  return <ul className="space-y-1.5">{list.map((k) => <li key={k} className="flex items-center gap-2 text-xs text-[#475569]"><span className="w-[88px] shrink-0">{CAR[k]}</span><span className="h-1 flex-1 overflow-hidden rounded-full bg-[#F1EEE5]"><span className={`block h-full rounded-full ${v[k]! < 60 ? 'bg-[#B45309]' : 'bg-[#C9A227]'}`} style={{ width: `${v[k]}%` }} /></span><b translate="no" className="w-9 text-right text-[#0F172A]">{v[k]}%</b></li>)}</ul>;
}

/** Driver › Ratings: shares only. */
export function MyRideVotes() {
  const [v, setV] = useState<Votes | null>(null);
  useEffect(() => { void supabase.rpc('my_ride_votes').then(({ data }) => setV((data as Votes | null) ?? null)); }, []);
  if (!v) return null;
  return (
    <Card className="mb-4 p-4 sm:p-5">
      <p className="text-[13px] font-semibold text-[#0F172A]">Your vehicle, during the ride</p>
      {v.count === 0 ? <p className="mt-1.5 text-xs text-[#5B6B82]">Shown after a few answers: share of passengers happy with the cleanliness, the smell and the comfort. It does not change your rating.</p>
        : <><p className="mb-3 mt-0.5 text-xs text-[#5B6B82]">{`Share of happy passengers, last ${v.count} answers. It does not change your rating.`}</p><VoteShares v={v} /></>}
    </Card>
  );
}

interface Row extends Votes { driver: string; name: string | null; phone: string | null; notes: { text: string; at: string }[] }
/** Team › Drivers to watch. */
export function VehiclesToCheck() {
  const [rows, setRows] = useState<Row[] | null>(null);
  useEffect(() => { void supabase.rpc('admin_ride_votes').then(({ data }) => setRows((data as Row[] | null) ?? [])); }, []);
  if (!rows) return null;
  return (
    <Card className="p-5">
      <p className="font-semibold">Vehicles passengers find unpleasant</p>
      <p className="mt-0.5 text-sm text-[#5B6B82]">Fewer than 6 happy passengers in 10, over 60 days and three answers at least.</p>
      {rows.length === 0 ? <p className="mt-3 text-sm text-[#5B6B82]">Nothing to check.</p> : <ul className="mt-2 divide-y divide-[#F1F5F9]">{rows.map((r) => (
        <li key={r.driver} className="py-3"><p className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm"><b translate="no">{r.name}</b><span className="text-xs text-[#5B6B82]">{`${r.count} answers`}</span>{r.phone && <a href={`tel:${r.phone}`} translate="no" className="flex min-h-[44px] items-center font-semibold text-[#047857]">{r.phone}</a>}</p>
          <VoteShares v={r} />{r.notes.map((n, i) => <p key={i} translate="no" className="mt-2 rounded-lg bg-[#F8FAFC] px-3 py-2 text-xs text-[#334155]">{n.text}</p>)}</li>))}</ul>}
    </Card>
  );
}
