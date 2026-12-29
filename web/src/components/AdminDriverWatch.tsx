// Team: drivers whose trips are cancelled too often, and commission still owed
// on cash trips. The figures only point; a person calls the driver and decides.
import { useCallback, useEffect, useState } from 'react';
import { Banknote, Eye, Phone } from 'lucide-react';
import { VehiclesToCheck } from '@/components/RideVote';
import { job } from '@/lib/jobs';
import { formatXaf } from '@/lib/utils';
import { Card, EmptyState, PageHeader, Spinner, StatCard } from '@/components/ui';

interface Drop { kind: 'given_back' | 'cancelled_before' | 'cancelled_at_pickup' | 'no_show' | 'ended_early'; reason: string | null; asked: boolean; seen_at_destination: boolean; created_at: string; from: string | null; to: string | null }
interface Stats { done: number; given_back: number; cancelled_before: number; cancelled_at_pickup: number; no_show: number; ended_early?: number; seen: number; asked: number; total: number; pct: number }
interface Watched { driver: string; name: string | null; phone: string | null; level: 'ok' | 'watch' | 'alert'; decision: 'fine' | 'warned' | null; note: string | null; reviewed_at: string | null; stats: Stats; drops: Drop[] }
interface Debt { driver: string; name: string | null; phone: string | null; owed: number; limit: number; blocked: boolean; oldest: string }
interface CashRules { enabled: boolean; limit: number; limit_trusted: number; trusted_trips: number; trusted_rating: number; warn_pct: number }
interface WatchRules { enabled: boolean; days: number; min_trips: number; watch_pct: number; alert_pct: number; signs_watch: number; signs_alert: number }
interface Data { cash: CashRules; watch: WatchRules; owed_total: number; collected_30: number; debts: Debt[]; drivers: Watched[] }

const KIND: Record<Drop['kind'], string> = { given_back: 'Given back by the driver', cancelled_before: 'Cancelled by the passenger on the way', cancelled_at_pickup: 'Cancelled by the passenger at the pickup', no_show: 'The passenger did not come', ended_early: 'Ended before the destination' };
const field = 'w-full min-w-0 rounded-xl border border-[#E2E8F0] bg-white px-3 py-2.5 text-sm outline-none focus:border-[#047857]';
const lab = 'mb-1 block text-xs font-semibold text-[#5B6B82]';
const dark = 'min-h-[44px] rounded-xl bg-[#0F172A] px-4 text-sm font-semibold text-white disabled:opacity-50';
const light = 'min-h-[44px] rounded-xl border border-[#E2E8F0] bg-white px-4 text-sm font-semibold disabled:opacity-50';
const day = (d: string) => new Date(d).toLocaleDateString(document.documentElement.lang === 'fr' ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export function AdminDriverWatch({ onNavigate }: { onNavigate: (v: string) => void }) {
  const [d, setD] = useState<Data | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { try { setD(await job<Data>('admin_driver_watch')); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); } }, []);
  useEffect(() => { void load(); }, [load]);
  const run = async (fn: () => Promise<unknown>, ok: string) => { setBusy(true); setMsg(null); try { await fn(); setMsg({ ok: true, text: ok }); await load(); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); } setBusy(false); };
  if (!d) return msg ? <Card className="p-6 text-sm text-[#B91C1C]">{msg.text}</Card> : <Spinner />;
  const open = d.drivers.filter((x) => x.level !== 'ok');
  const past = d.drivers.filter((x) => x.level === 'ok');
  return (
    <>
      <PageHeader title="Drivers to watch" subtitle="Trips cancelled too often, and commission still owed on cash trips." />
      {msg && <p role="status" className={`mb-4 rounded-xl px-4 py-3 text-sm font-semibold ${msg.ok ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#FEF2F2] text-[#B91C1C]'}`}>{msg.text}</p>}
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="To check" tone={open.length ? 'rose' : 'emerald'} icon={<Eye size={17} />} value={open.length} sub="drivers" />
        <StatCard label="Owed on cash trips" tone="amber" icon={<Banknote size={17} />} value={formatXaf(d.owed_total)} sub={`Drivers: ${d.debts.length}`} />
        <StatCard label="Collected, 30 days" tone="emerald" icon={<Banknote size={17} />} value={formatXaf(d.collected_30)} sub="from cash trips" />
        <StatCard label="Cash trips paused" tone="slate" icon={<Banknote size={17} />} value={d.debts.filter((x) => x.blocked).length} sub="drivers" />
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 xl:grid-cols-2">
        <Card className="p-5 xl:col-span-2">
          <p className="font-semibold">Trips cancelled too often</p>
          <p className="mt-0.5 text-sm text-[#5B6B82]">These figures are signs, not proof. Call the driver first: a breakdown or a bad phone can explain them.</p>
          {open.length === 0 ? <EmptyState icon={<Eye size={22} />} title="Nobody to check" subtitle="Drivers appear here by themselves when too many of their trips are cancelled." /> : <ul className="mt-2 divide-y divide-[#F1F5F9]">{open.map((x) => <WatchedRow key={x.driver} x={x} busy={busy} run={run} onNavigate={onNavigate} />)}</ul>}
          {past.length > 0 && <details className="mt-3 text-sm"><summary className="min-h-[40px] cursor-pointer font-semibold text-[#475569]">{`Checked in the last 30 days: ${past.length}`}</summary>
            <ul className="divide-y divide-[#F1F5F9]">{past.map((x) => <li key={x.driver} className="py-2.5"><span className="font-semibold" translate="no">{x.name}</span> · <span>{x.decision === 'warned' ? 'Warned' : 'No problem'}</span>{x.reviewed_at && <span className="text-[#5B6B82]"> · {day(x.reviewed_at)}</span>}{x.note && <span className="block text-[#5B6B82]" translate="no">{x.note}</span>}</li>)}</ul></details>}
        </Card>
        <Card className="p-5">
          <p className="font-semibold">Commission owed on cash trips</p>
          {d.debts.length === 0 ? <p className="mt-3 text-sm text-[#5B6B82]">Nobody owes anything.</p> : <ul className="mt-2 divide-y divide-[#F1F5F9]">{d.debts.map((x) => <DebtRow key={x.driver} x={x} busy={busy} run={run} />)}</ul>}
        </Card>
        <VehiclesToCheck />
        <Rules key={JSON.stringify([d.cash, d.watch])} cash={d.cash} watch={d.watch} busy={busy} run={run} />
      </div>
    </>
  );
}

type Run = (fn: () => Promise<unknown>, ok: string) => Promise<void>;

function WatchedRow({ x, busy, run, onNavigate }: { x: Watched; busy: boolean; run: Run; onNavigate: (v: string) => void }) {
  const [note, setNote] = useState('');
  const s = x.stats;
  const facts: [string, number][] = [['Given back by the driver', s.given_back], ['Ended before the destination', s.ended_early ?? 0], ['Cancelled on the way', s.cancelled_before], ['Cancelled at the pickup', s.cancelled_at_pickup], ['Passenger did not come (not counted)', s.no_show]];
  return (
    <li className="py-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><p className="font-semibold"><span translate="no">{x.name ?? '—'}</span> <span className={`ml-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${x.level === 'alert' ? 'bg-[#FEE2E2] text-[#B91C1C]' : 'bg-[#FEF3C7] text-[#92400E]'}`}>{x.level === 'alert' ? 'Check now' : 'Watch'}</span></p>
          <p className="mt-0.5 text-sm text-[#475569]">{`${s.pct}% of ${s.total} trips were not done`}</p></div>
        {x.phone && <a href={`tel:${x.phone}`} className="flex min-h-[44px] items-center gap-2 rounded-xl border border-[#E2E8F0] px-4 text-sm font-semibold"><Phone size={15} /> <span translate="no">{x.phone}</span></a>}
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">{facts.map(([l, n]) => <div key={l} className="rounded-xl bg-[#F8FAFC] p-2.5"><dt className="text-[#5B6B82]">{l}</dt><dd className="mt-0.5 text-base font-bold">{n}</dd></div>)}</dl>
      {(s.seen > 0 || s.asked > 0) && <div className="mt-2 rounded-xl bg-[#FEF2F2] p-3 text-sm text-[#7F1D1D]"><p className="font-semibold">Signs of trips done outside the app</p>
        {s.seen > 0 && <p>{`At the destination after the cancellation: ${s.seen}`}</p>}{s.asked > 0 && <p>{`Passengers say the driver asked them to cancel: ${s.asked}`}</p>}
        <p className="mt-1 text-xs">Never tell the driver what a passenger said.</p></div>}
      <details className="mt-2 text-sm"><summary className="min-h-[40px] cursor-pointer font-semibold text-[#475569]">See the trips</summary>
        <ul className="divide-y divide-[#F1F5F9]">{x.drops.map((t, i) => <li key={i} className="py-2"><span className="font-medium">{KIND[t.kind]}</span> · <span className="text-[#5B6B82]">{day(t.created_at)}</span>{t.from && <span className="block text-[#475569]" translate="no">{t.from} → {t.to}</span>}{t.kind === 'given_back' && t.reason ? <span className="block text-[#5B6B82]">{t.reason}</span> : t.reason === 'too_long' ? <span className="block text-[#5B6B82]">The driver took too long</span> : t.reason === 'customer_cancelled' ? <span className="block text-[#5B6B82]">The passenger changed their mind</span> : null}{t.seen_at_destination && <span className="block font-semibold text-[#B91C1C]">Seen at the destination afterwards</span>}{t.asked && <span className="block font-semibold text-[#B91C1C]">The passenger says the driver asked for it</span>}</li>)}</ul></details>
      <label className="mt-3 block"><span className={lab}>What the driver said</span><input value={note} onChange={(e) => setNote(e.target.value.slice(0, 500))} className={field} /></label>
      <div className="mt-2 flex flex-wrap gap-2">
        <button disabled={busy} onClick={() => run(() => job('admin_review_driver', { p_driver: x.driver, p_decision: 'fine', p_note: note }), 'Decision recorded.')} className={light}>No problem</button>
        <button disabled={busy} onClick={() => run(() => job('admin_review_driver', { p_driver: x.driver, p_decision: 'warned', p_note: note }), 'Warning sent to the driver.')} className={dark}>Send a warning</button>
        <button onClick={() => onNavigate('adrivers')} className={light}>Open Drivers to pause the account</button>
      </div>
    </li>
  );
}

function DebtRow({ x, busy, run }: { x: Debt; busy: boolean; run: Run }) {
  const [open, setOpen] = useState(false);
  const [why, setWhy] = useState('');
  return (
    <li className="py-3 text-sm">
      <div className="flex items-center justify-between gap-3"><span className="min-w-0"><span className="block font-semibold" translate="no">{x.name ?? '—'}</span><span className="block text-xs text-[#5B6B82]">{`Since ${day(x.oldest)} · limit ${formatXaf(x.limit)}`}</span>{x.blocked && <span className="text-xs font-semibold text-[#B91C1C]">Cash trips paused</span>}</span>
        <span className="shrink-0 text-right"><span className="block font-bold">{formatXaf(x.owed)}</span><button onClick={() => setOpen(!open)} className="min-h-[36px] text-xs font-semibold text-[#475569] underline">Cancel the debt</button></span></div>
      {open && <div className="mt-2 flex gap-2"><input value={why} onChange={(e) => setWhy(e.target.value.slice(0, 200))} placeholder="Why?" aria-label="Why?" className={field} /><button disabled={busy || why.trim().length < 3} onClick={() => run(() => job('admin_forgive_cash', { p_driver: x.driver, p_reason: why }), 'Debt cancelled.')} className={dark}>Confirm</button></div>}
    </li>
  );
}

function Rules({ cash, watch, busy, run }: { cash: CashRules; watch: WatchRules; busy: boolean; run: Run }) {
  const [c, setC] = useState(cash);
  const [w, setW] = useState(watch);
  const num = <T extends object>(v: T, set: (x: T) => void, k: keyof T, label: string, step = 1) => <label key={String(k)}><span className={lab}>{label}</span><input type="number" step={step} value={String(v[k])} onChange={(e) => set({ ...v, [k]: Number(e.target.value) })} className={field} /></label>;
  return (
    <Card className="p-5">
      <p className="font-semibold">Rules</p>
      <p className="mt-3 text-sm font-semibold">Cash trips</p>
      <div className="mt-2 grid grid-cols-2 gap-3">
        {num(c, setC, 'limit', 'Limit, new driver (FCFA)', 500)}{num(c, setC, 'limit_trusted', 'Limit, trusted driver (FCFA)', 500)}{num(c, setC, 'trusted_trips', 'Trusted after (trips)')}{num(c, setC, 'trusted_rating', 'With a rating of', 0.1)}
      </div>
      <label className="mt-2 flex min-h-[44px] items-center gap-3 text-sm"><input type="checkbox" checked={c.enabled} onChange={(e) => setC({ ...c, enabled: e.target.checked })} className="h-5 w-5 accent-[#047857]" /> Collect commission on cash trips</label>
      <p className="mt-4 text-sm font-semibold">Cancelled trips</p>
      <div className="mt-2 grid grid-cols-2 gap-3">
        {num(w, setW, 'watch_pct', 'Watch from (%)')}{num(w, setW, 'alert_pct', 'Check now from (%)')}{num(w, setW, 'min_trips', 'Only after (trips)')}{num(w, setW, 'days', 'Over how many days')}{num(w, setW, 'signs_watch', 'Signs outside the app: watch')}{num(w, setW, 'signs_alert', 'Signs outside the app: check now')}
      </div>
      <label className="mt-2 flex min-h-[44px] items-center gap-3 text-sm"><input type="checkbox" checked={w.enabled} onChange={(e) => setW({ ...w, enabled: e.target.checked })} className="h-5 w-5 accent-[#047857]" /> Watch cancelled trips</label>
      <button disabled={busy} onClick={() => run(() => job('admin_set_driver_rules', { p_cash: c, p_watch: w }), 'Rules saved.')} className={`${dark} mt-3 w-full`}>Save the rules</button>
    </Card>
  );
}
