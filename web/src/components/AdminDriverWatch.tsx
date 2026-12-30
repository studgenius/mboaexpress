// Team: drivers whose trips are cancelled too often, and commission still owed
// on cash trips. The figures only point; a person calls the driver and decides.
import { useCallback, useEffect, useState } from 'react';
import { ArrowRight, Settings2, ShieldCheck } from 'lucide-react';
import { CaseDesk, green, Part, plain, useCase } from '@/components/CaseFile';
import { Drawer } from '@/components/Drawer';
import type { CaseData } from '@/lib/case';
import { VehiclesToCheck } from '@/components/RideVote';
import { job } from '@/lib/jobs';
import { formatXaf } from '@/lib/utils';
import { Card, PageHeader, Spinner } from '@/components/ui';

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
  const [busy, setBusy] = useState(false), [rules, setRules] = useState(false);
  const load = useCallback(async () => { try { setD(await job<Data>('admin_driver_watch')); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); } }, []);
  useEffect(() => { void load(); }, [load]);
  const run = async (fn: () => Promise<unknown>, ok: string) => { setBusy(true); setMsg(null); try { await fn(); setMsg({ ok: true, text: ok }); await load(); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); } setBusy(false); };
  if (!d) return msg ? <Card className="p-6 text-sm text-[#B91C1C]">{msg.text}</Card> : <Spinner />;
  const open = d.drivers.filter((x) => x.level !== 'ok'), past = d.drivers.filter((x) => x.level === 'ok');
  return (
    <CaseDesk onChanged={() => void load()} actions={(c, again, close) => <Decide c={c} x={d.drivers.find((x) => x.driver === c.id)} again={again} close={close} onNavigate={onNavigate} />}>
      <PageHeader title="Drivers to watch" subtitle="Trips cancelled too often, and commission still owed on cash trips." action={<button onClick={() => setRules(true)} className={plain}><Settings2 size={16} /> Rules</button>} />
      {msg && <p role="status" className={`mb-4 rounded-xl px-4 py-3 text-sm font-semibold ${msg.ok ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#FEF2F2] text-[#B91C1C]'}`}>{msg.text}</p>}
      <Zone list={open} rules={d.watch} />
      <div className="mb-6 grid gap-3 md:grid-cols-2">{open.map((x) => <WatchedCard key={x.driver} x={x} rules={d.watch} />)}</div>
      <section className="mb-6"><div className="mb-2 flex flex-wrap items-end justify-between gap-2 px-1"><div><h2 className="text-[15px] font-semibold">Commission owed on cash trips</h2><p className="text-xs text-[#5B6B82]">The bar fills up to the driver's limit. At the limit, cash trips stop by themselves.</p></div><p className="text-right text-sm"><b className="tabular-nums">{formatXaf(d.owed_total)}</b><span className="block text-xs text-[#5B6B82]">{`${formatXaf(d.collected_30)} collected in 30 days`}</span></p></div>
        <Card className="px-4">{d.debts.length === 0 ? <p className="py-6 text-center text-sm text-[#5B6B82]">Nobody owes anything.</p> : <ul className="divide-y divide-[#F1EEE5]">{d.debts.map((x) => <DebtRow key={x.driver} x={x} busy={busy} run={run} />)}</ul>}</Card></section>
      <VehiclesToCheck />
      {past.length > 0 && <section className="mt-6"><h2 className="mb-2 px-1 text-[15px] font-semibold">Checked in the last 30 days</h2><Card className="divide-y divide-[#F1EEE5] overflow-hidden">{past.map((x) => <PastRow key={x.driver} x={x} />)}</Card></section>}
      <Drawer open={rules} onClose={() => setRules(false)} title="Rules" subtitle="When a driver appears here, and how much commission can wait."><Rules key={JSON.stringify([d.cash, d.watch])} cash={d.cash} watch={d.watch} busy={busy} run={async (f, ok) => { await run(f, ok); setRules(false); }} /></Drawer>
    </CaseDesk>
  );
}

const signs = (x: Watched) => x.stats.seen + x.stats.asked;
/** Where each driver stands: how many trips, how many not done, and the two lines of the rules. */
function Zone({ list, rules }: { list: Watched[]; rules: WatchRules }) {
  const open = useCase(), [on, setOn] = useState<string | null>(null);
  if (!list.length) return <section className="obs mb-6 flex items-center gap-4 rounded-3xl p-6"><span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#19A97B]/25"><ShieldCheck size={22} className="text-[#6EE7B7]" /></span><div><h2 className="text-lg font-semibold">Nobody to check</h2><p className="text-[13px] text-[#C7D6CE]">Drivers appear here by themselves when too many of their trips are cancelled.</p></div></section>;
  const hi = Math.max(rules.alert_pct * 1.4, ...list.map((x) => x.stats.pct)) * 1.08, w = Math.max(10, ...list.map((x) => x.stats.total)) * 1.12, X = (n: number) => 6 + (n / w) * 90, Y = (n: number) => 100 - (n / hi) * 92, see = list.find((x) => x.driver === on), now = list.filter((x) => x.level === 'alert').length;
  return (
    <section className="obs mb-6 rounded-3xl p-5 sm:p-6">
      <div className="flex flex-wrap items-end gap-x-8 gap-y-2"><p><b className="block font-display text-4xl font-semibold tabular-nums text-[#F0845C]">{now}</b><span className="text-[13px] text-[#C7D6CE]">to check now</span></p><p><b className="block font-display text-4xl font-semibold tabular-nums text-[#E9C46A]">{list.length - now}</b><span className="text-[13px] text-[#C7D6CE]">to watch</span></p></div>
      <div className="relative mt-5 h-56 overflow-hidden rounded-2xl bg-white/[.03]">
        <span className="absolute inset-x-0 top-0 bg-[#F0845C]/[.12]" style={{ height: `${Y(rules.alert_pct)}%` }} /><span className="absolute inset-x-0 bg-[#E9C46A]/[.09]" style={{ top: `${Y(rules.alert_pct)}%`, height: `${Y(rules.watch_pct) - Y(rules.alert_pct)}%` }} />
        <span className="absolute left-3 text-[11px] font-semibold text-[#F0A98C]" style={{ top: 8 }}>{`Check now: ${rules.alert_pct}% and more`}</span><span className="absolute left-3 text-[11px] font-semibold text-[#E9C46A]" style={{ top: `calc(${Y(rules.alert_pct)}% + 4px)` }}>{`Watch: ${rules.watch_pct}% and more`}</span>
        {list.map((x) => { const hot = x.level === 'alert', out = signs(x) > 0, r = 15 + Math.min(12, signs(x) * 4); return <button key={x.driver} onMouseEnter={() => setOn(x.driver)} onFocus={() => setOn(x.driver)} onClick={() => open('driver', x.driver)} aria-label={x.name ?? '—'} className="absolute flex min-h-[44px] min-w-[44px] -translate-x-1/2 -translate-y-1/2 items-center justify-center" style={{ left: `${X(x.stats.total)}%`, top: `${Math.min(88, Math.max(14, Y(x.stats.pct)))}%` }}><span translate="no" className="flex items-center justify-center rounded-full text-[11px] font-bold text-[#0B1A15] transition-transform" style={{ width: r * 2, height: r * 2, background: hot ? '#F0845C' : '#E9C46A', boxShadow: out ? '0 0 0 2px #0b1a15, 0 0 0 4px #fff' : '0 0 0 2px #0b1a15', transform: on === x.driver ? 'scale(1.12)' : undefined }}>{(x.name ?? '?').split(' ').map((q) => q[0]).join('').slice(0, 2)}</span></button>; })}
      </div>
      <div className="mt-1.5 flex justify-between text-[11px] text-[#9FB5AB]"><span>↑ Trips not done</span><span>More trips →</span></div>
      <p className="mt-2 text-[13px] text-[#C7D6CE]">{see ? <><b translate="no" className="text-white">{see.name}</b> <span>{`${see.stats.pct}% of ${see.stats.total} trips were not done`}</span></> : 'A white ring: signs of trips done outside the app. Touch a driver to open the file.'}</p>
    </section>
  );
}
function WatchedCard({ x, rules }: { x: Watched; rules: WatchRules }) {
  const open = useCase(), s = x.stats, parts: [string, number, string][] = [['Done', s.done, '#19A97B'], ['Given back', s.given_back, '#C2492A'], ['Cancelled on the way', s.cancelled_before, '#E0A03F'], ['Cancelled at the pickup', s.cancelled_at_pickup, '#C98A12'], ['No passenger', s.no_show, '#A8B3AD']], all = Math.max(1, parts.reduce((n, p) => n + p[1], 0));
  return <button onClick={() => open('driver', x.driver)} className="flex w-full flex-col items-stretch rounded-2xl border border-[#ECE8DD] bg-white p-4 text-left transition hover:-translate-y-px hover:border-[#D9CFAE] hover:shadow-card">
    <span className="flex items-start justify-between gap-3"><span className="min-w-0"><b translate="no" className="block truncate text-[15px] font-semibold">{x.name ?? '—'}</b><span className="text-[13px] text-[#5B6B82]">{`${s.pct}% of ${s.total} trips were not done`}</span></span><span className={`shrink-0 text-xs font-semibold ${x.level === 'alert' ? 'text-[#B91C1C]' : 'text-[#B45309]'}`}>{x.level === 'alert' ? 'Check now' : 'Watch'}</span></span>
    <span className="mt-3 flex h-2.5 gap-[2px] overflow-hidden rounded-full">{parts.filter((p) => p[1]).map(([l, n, c]) => <span key={l} title={`${l}: ${n}`} style={{ width: `${(n / all) * 100}%`, background: c }} />)}</span>
    <span className="mb-3 mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-[#5B6B82]">{parts.filter((p) => p[1]).map(([l, n, c]) => <span key={l} className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: c }} /><span>{l}</span> <b className="text-[#0F172A]">{n}</b></span>)}</span>
    <span className="mt-auto flex items-center justify-between gap-2 border-t border-[#F1EEE5] pt-3 text-[13px]"><span className={signs(x) ? 'font-semibold text-[#A33A1B]' : 'text-[#5B6B82]'}>{signs(x) ? `Signs outside the app: ${signs(x)}` : `Over ${rules.days} days`}</span><span className="flex items-center gap-1 font-semibold text-[#047857]"><span>Open the file</span> <ArrowRight size={14} /></span></span>
  </button>;
}
function PastRow({ x }: { x: Watched }) {
  const open = useCase();
  return <button onClick={() => open('driver', x.driver)} className="flex min-h-[60px] w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-[#FDFBF4]"><span className="min-w-0 flex-1"><b translate="no" className="block text-sm font-semibold">{x.name}</b>{x.note && <span translate="no" className="block truncate text-[13px] text-[#5B6B82]">{x.note}</span>}</span><span className="shrink-0 text-right text-xs"><b className={x.decision === 'warned' ? 'text-[#B45309]' : 'text-[#047857]'}>{x.decision === 'warned' ? 'Warned' : 'No problem'}</b>{x.reviewed_at && <span className="block text-[#5B6B82]">{day(x.reviewed_at)}</span>}</span></button>;
}
/** The decision, inside the driver's file. */
function Decide({ c, x, again, close, onNavigate }: { c: CaseData; x?: Watched; again: () => Promise<void>; close: () => void; onNavigate: (v: string) => void }) {
  const [note, setNote] = useState(''), [busy, setBusy] = useState(false), [bad, setBad] = useState('');
  const go = async (p_decision: string) => { setBusy(true); setBad(''); try { await job('admin_review_driver', { p_driver: c.id, p_decision, p_note: note }); await again(); close(); } catch (e) { setBad((e as Error).message); setBusy(false); } };
  if (!x || x.level === 'ok') return null;
  return <Part title="Your decision" note={signs(x) ? 'Never tell the driver what a passenger said.' : 'Call first: a breakdown or a bad phone can explain it.'}><input aria-label="What the driver said" placeholder="What the driver said" value={note} onChange={(e) => setNote(e.target.value.slice(0, 500))} className={field} />{bad && <p role="alert" className="mt-2 text-[13px] font-semibold text-[#B91C1C]">{bad}</p>}<div className="mt-2 flex flex-wrap gap-2"><button disabled={busy} onClick={() => void go('fine')} className={`${plain} flex-1`}>No problem</button><button disabled={busy} onClick={() => void go('warned')} className={`${green} flex-1`}>Send a warning</button></div><button onClick={() => onNavigate('adrivers')} className="mt-1 min-h-[44px] text-[13px] font-semibold text-[#475569]">Open Drivers to pause the account</button>
    {x.drops.length > 0 && <details className="mt-1"><summary className="flex min-h-[44px] cursor-pointer items-center text-[13px] font-semibold text-[#047857]">{`The last ${x.drops.length} trips not done`}</summary><ul className="divide-y divide-[#F1EEE5] rounded-2xl border border-[#ECE8DD] bg-white px-3.5">{x.drops.map((t, i) => <li key={i} className="py-2.5 text-[13px]"><b className="font-semibold">{KIND[t.kind]}</b> <span className="text-[#5B6B82]">{day(t.created_at)}</span>{t.from && <span className="block text-[#475569]" translate="no">{t.from} → {t.to}</span>}{t.seen_at_destination && <span className="block font-semibold text-[#B91C1C]">Seen at the destination afterwards</span>}{t.asked && <span className="block font-semibold text-[#B91C1C]">The passenger says the driver asked for it</span>}</li>)}</ul></details>}</Part>;
}

type Run = (fn: () => Promise<unknown>, ok: string) => Promise<void>;

function DebtRow({ x, busy, run }: { x: Debt; busy: boolean; run: Run }) {
  const [open, setOpen] = useState(false);
  const [why, setWhy] = useState('');
  return (
    <li className="py-3 text-sm">
      <div className="flex items-center justify-between gap-3"><span className="min-w-0"><span className="block font-semibold" translate="no">{x.name ?? '—'}</span><span className="block text-xs text-[#5B6B82]">{`Since ${day(x.oldest)} · limit ${formatXaf(x.limit)}`}</span><span className="mt-1.5 block h-1.5 w-40 max-w-full overflow-hidden rounded-full bg-[#F1EEE5]"><span className="block h-full rounded-full" style={{ width: `${Math.min(100, (x.owed / Math.max(1, x.limit)) * 100)}%`, background: x.blocked ? '#C2492A' : x.owed > x.limit * 0.7 ? '#C98A12' : '#19A97B' }} /></span>{x.blocked && <span className="text-xs font-semibold text-[#B91C1C]">Cash trips paused</span>}</span>
        <span className="shrink-0 text-right"><span className="block font-bold">{formatXaf(x.owed)}</span><button onClick={() => setOpen(!open)} className="min-h-[44px] text-xs font-semibold text-[#475569] underline">Cancel the debt</button></span></div>
      {open && <div className="mt-2 flex gap-2"><input value={why} onChange={(e) => setWhy(e.target.value.slice(0, 200))} placeholder="Why?" aria-label="Why?" className={field} /><button disabled={busy || why.trim().length < 3} onClick={() => run(() => job('admin_forgive_cash', { p_driver: x.driver, p_reason: why }), 'Debt cancelled.')} className={dark}>Confirm</button></div>}
    </li>
  );
}

function Rules({ cash, watch, busy, run }: { cash: CashRules; watch: WatchRules; busy: boolean; run: Run }) {
  const [c, setC] = useState(cash);
  const [w, setW] = useState(watch);
  const num = <T extends object>(v: T, set: (x: T) => void, k: keyof T, label: string, step = 1) => <label key={String(k)}><span className={lab}>{label}</span><input type="number" step={step} value={String(v[k])} onChange={(e) => set({ ...v, [k]: Number(e.target.value) })} className={field} /></label>;
  return (
    <div>
      <p className="text-sm font-semibold">Cash trips</p>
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
    </div>
  );
}
