// Team: decisions of the authorities on fares, busy times under them, and the
// loyalty tiers of drivers.
import { WeekHours } from '@/components/AdminScenes';
import { MoneyInput } from '@/components/MoneyInput';
import { useCallback, useEffect, useState } from 'react';
import { Award, Landmark, Loader2, Plus, TrendingUp, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { job } from '@/lib/jobs';
import { formatXaf } from '@/lib/utils';
import { Card } from '@/components/ui';
import { TIER_NAME, type Tier } from '@/components/Loyalty';

interface Slot { days: number[]; from: string; to: string; pct: number }
interface Cap { id: string; authority: string; reference: string; decided_on: string; valid_from: string; valid_until: string | null; max_increase_pct: number | null; max_fare_day: number | null; max_fare_night: number | null; max_km: number | null }
interface Rules {
  busy: { enabled: boolean; hours: Slot[]; demand: { enabled: boolean } }; loyalty: { enabled: boolean; min_rating: number; max_cancel_pct: number; tiers: Tier[] };
  caps: Cap[]; now: { pct: number; reason: string | null }; waiting: number; free_drivers: number; tiers: Record<string, number>;
}
const field = 'w-full min-w-0 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-2.5 text-sm outline-none focus:border-[#047857] focus:bg-white';
const lab = 'mb-1 block text-[12px] font-semibold text-[#5B6B82]';
const dark = 'flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#0F172A] px-4 text-sm font-semibold text-white disabled:opacity-50';
const DAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const EMPTY = { authority: '', reference: '', decided: '', from: '', until: '', pct: '', day: '', night: '', km: '' };

export function AdminPricingRules() {
  const [r, setR] = useState<Rules | null>(null);
  const [add, setAdd] = useState(false);
  const [f, setF] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(async () => { const { data } = await supabase.rpc('admin_pricing_rules'); if (data) setR(data as Rules); }, []);
  useEffect(() => { void load(); }, [load]);
  if (!r) return null;
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true); setMsg(null);
    try { await fn(); setMsg({ ok: true, text: ok }); setAdd(false); setF(EMPTY); await load(); } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); }
    setBusy(false);
  };
  const num = (v: string) => (v.trim() === '' ? null : Number(v));
  const set = (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const slot = (i: number, p: Partial<Slot>) => setR({ ...r, busy: { ...r.busy, hours: r.busy.hours.map((h, j) => (j === i ? { ...h, ...p } : h)) } });
  const tier = (i: number, p: Partial<Tier>) => setR({ ...r, loyalty: { ...r.loyalty, tiers: r.loyalty.tiers.map((t, j) => (j === i ? { ...t, ...p } : t)) } });
  const ceiling = r.caps.map((c) => c.max_increase_pct).filter((x): x is number => x !== null).sort((a, b) => a - b)[0];

  return (
    <div className="mb-6 space-y-5">
      {msg && <p role="status" className={`rounded-xl px-4 py-3 text-sm font-semibold ${msg.ok ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#FEF2F2] text-[#B91C1C]'}`}>{msg.text}</p>}
      <Card className="p-5">
        <div className="flex items-start justify-between gap-3">
          <div><p className="flex items-center gap-2 text-sm font-semibold"><Landmark size={17} className="text-[#047857]" /> Fare ceilings set by the authorities</p><p className="mt-1 text-xs text-[#5B6B82]">Copy the signed decision (Ministry of Commerce, Ministry of Transport…). No price passes it. If several apply, the lowest wins.</p></div>
          <button onClick={() => setAdd(!add)} className="flex shrink-0 items-center gap-1.5 rounded-xl border border-[#E2E8F0] px-3 py-2 text-xs font-semibold"><Plus size={14} /> Record</button>
        </div>
        {r.caps.length === 0 && !add && <p className="mt-4 rounded-xl bg-[#FFFBEB] p-3 text-xs font-semibold text-[#854D0E]">No decision recorded: prices do not go up at busy times.</p>}
        <ul className="mt-3 divide-y divide-[#F1F5F9]">{r.caps.map((c) => (
          <li key={c.id} className="flex items-start gap-3 py-3 text-sm">
            <span className="min-w-0 flex-1"><span className="block font-semibold" translate="no">{c.authority} · {c.reference}</span>
              <span className="block text-xs text-[#5B6B82]">{[c.max_increase_pct !== null && `+${c.max_increase_pct}% at most`, c.max_fare_day && `${formatXaf(c.max_fare_day)} in daytime`, c.max_fare_night && `${formatXaf(c.max_fare_night)} by night`, c.max_km && `up to ${Number(c.max_km)} km`].filter(Boolean).map((t, i) => <span key={i}>{i ? ' · ' : ''}<span>{t}</span></span>)}</span>
              <span className="block text-xs text-[#5B6B82]" translate="no">{c.valid_from} → {c.valid_until ?? '…'}</span></span>
            <button disabled={busy} onClick={() => { if (window.confirm('Withdraw this ceiling?')) void run(() => job('admin_revoke_fare_cap', { p_id: c.id }), 'Ceiling withdrawn.'); }} aria-label="Withdraw" className="p-2 text-[#5B6B82] hover:text-[#B91C1C]"><X size={17} /></button>
          </li>
        ))}</ul>
        {add && (
          <div className="mt-3 grid gap-3 rounded-2xl bg-[#F8FAFC] p-4 sm:grid-cols-2">
            <label><span className={lab}>Authority</span><input value={f.authority} onChange={set('authority')} placeholder="MINCOMMERCE" className={field} /></label>
            <label><span className={lab}>Reference of the decision</span><input value={f.reference} onChange={set('reference')} placeholder="Arrêté n° …" className={field} /></label>
            <label><span className={lab}>Signed on</span><input type="date" value={f.decided} onChange={set('decided')} className={field} /></label>
            <label><span className={lab}>In force from</span><input type="date" value={f.from} onChange={set('from')} className={field} /></label>
            <label><span className={lab}>Until (empty: no end)</span><input type="date" value={f.until} onChange={set('until')} className={field} /></label>
            <label><span className={lab}>Maximum increase at busy times (%)</span><input type="number" min={0} max={100} value={f.pct} onChange={set('pct')} className={field} /></label>
            <label><span className={lab}>Highest fare in town by day, car (FCFA)</span><MoneyInput value={f.day} onValue={(v) => setF({ ...f, day: v })} className={field} /></label>
            <label><span className={lab}>Highest fare by night, 22:00 to 05:00 (FCFA)</span><MoneyInput value={f.night} onValue={(v) => setF({ ...f, night: v })} className={field} /></label>
            <label><span className={lab}>Only for trips up to (km, empty: all town trips)</span><input type="number" min={1} value={f.km} onChange={set('km')} className={field} /></label>
            <p className="text-xs text-[#5B6B82] sm:col-span-2">Fill in only the limits written in the decision. A highest fare also applies outside busy times.</p>
            <button disabled={busy} onClick={() => run(() => job('admin_record_fare_cap', { p_authority: f.authority, p_reference: f.reference, p_decided_on: f.decided || null, p_valid_from: f.from || f.decided || null, p_valid_until: f.until || null, p_max_pct: num(f.pct), p_day: num(f.day), p_night: num(f.night), p_max_km: num(f.km) }), 'Decision recorded.')} className={`${dark} sm:col-span-2`}>{busy && <Loader2 size={15} className="animate-spin" />} Record the decision</button>
          </div>
        )}
      </Card>

      <Card className="p-5">
        <p className="flex items-center gap-2 text-sm font-semibold"><TrendingUp size={17} className="text-[#B45309]" /> Busy times</p>
        <p className="mt-1 text-xs text-[#5B6B82]">{`Now: ${r.waiting} waiting, ${r.free_drivers} free drivers, ${r.now.pct > 0 ? `+${Math.round(r.now.pct)}%` : 'normal price'}.`} {ceiling === undefined ? 'Record a maximum increase first.' : `Never above +${ceiling}%.`}</p>
        <label className="mt-3 flex min-h-[44px] items-center gap-3 text-sm font-semibold"><input type="checkbox" checked={r.busy.enabled} disabled={ceiling === undefined && !r.busy.enabled} onChange={(e) => setR({ ...r, busy: { ...r.busy, enabled: e.target.checked } })} className="h-5 w-5 accent-[#047857]" /> Higher prices at busy times</label>
        <label className="flex min-h-[44px] items-center gap-3 text-sm"><input type="checkbox" checked={r.busy.demand.enabled} onChange={(e) => setR({ ...r, busy: { ...r.busy, demand: { enabled: e.target.checked } } })} className="h-5 w-5 accent-[#047857]" /> Also when many people wait for few drivers</label>
        {r.busy.hours.length > 0 && <WeekHours hours={r.busy.hours} on={r.busy.enabled} />}
        <div className="mt-3 space-y-3">{r.busy.hours.map((h, i) => (
          <div key={i} className="rounded-2xl bg-[#F8FAFC] p-3">
            <div className="flex gap-1">{DAYS.map((d, k) => { const on = h.days.includes(k + 1); return <button key={k} type="button" aria-label={DAY_NAMES[k]} aria-pressed={on} translate="no" onClick={() => slot(i, { days: on ? h.days.filter((x) => x !== k + 1) : [...h.days, k + 1].sort() })} className={`h-9 flex-1 rounded-lg text-xs font-semibold ${on ? 'bg-[#0F172A] text-white' : 'bg-white text-[#5B6B82]'}`}>{d}</button>; })}</div>
            <div className="mt-2 grid grid-cols-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_80px_44px] items-end gap-2">
              <label><span className={lab}>From</span><input type="time" value={h.from.slice(0, 5)} onChange={(e) => slot(i, { from: e.target.value })} className={field} /></label>
              <label><span className={lab}>To</span><input type="time" value={h.to.slice(0, 5)} onChange={(e) => slot(i, { to: e.target.value })} className={field} /></label>
              <label><span className={lab}>+ %</span><input type="number" min={0} max={100} value={h.pct} onChange={(e) => slot(i, { pct: Number(e.target.value) })} className={field} /></label>
              <button type="button" aria-label="Remove" onClick={() => setR({ ...r, busy: { ...r.busy, hours: r.busy.hours.filter((_, j) => j !== i) } })} className="flex h-11 items-center justify-end pr-2 text-[#5B6B82] sm:justify-center sm:pr-0"><X size={17} /></button>
            </div>
          </div>
        ))}</div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" onClick={() => setR({ ...r, busy: { ...r.busy, hours: [...r.busy.hours, { days: [1, 2, 3, 4, 5], from: '12:00', to: '14:00', pct: 10 }] } })} className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#E2E8F0] px-4 text-sm font-semibold"><Plus size={15} /> Add hours</button>
          <button disabled={busy} onClick={() => run(() => job('admin_set_pricing_rules', { p_busy: r.busy }), 'Busy times saved.')} className={dark}>Save</button>
        </div>
      </Card>

      <Card className="p-5">
        <p className="flex items-center gap-2 text-sm font-semibold"><Award size={17} className="text-[#B45309]" /> Loyal drivers pay less commission</p>
        <p className="mt-1 text-xs text-[#5B6B82]">Trips, errands and parcels of the last 30 days. Points are taken off the commission: 10% with 2 points becomes 8%.</p>
        <div className="mt-3 space-y-2">{r.loyalty.tiers.map((t, i) => (
          <div key={t.key} className="grid grid-cols-[84px_minmax(0,1fr)_minmax(0,1fr)] items-end gap-2">
            <span className="pb-3 text-sm font-semibold">{TIER_NAME[t.key]}<span className="block text-[12px] font-normal text-[#5B6B82]">{`${r.tiers[t.key] ?? 0} drivers`}</span></span>
            <label><span className={lab}>Trips in 30 days</span><input type="number" min={1} value={t.jobs} onChange={(e) => tier(i, { jobs: Number(e.target.value) })} className={field} /></label>
            <label><span className={lab}>Points off</span><input type="number" min={0} max={15} step={0.5} value={t.points} onChange={(e) => tier(i, { points: Number(e.target.value) })} className={field} /></label>
          </div>
        ))}</div>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <label><span className={lab}>Lowest rating</span><input type="number" min={1} max={5} step={0.1} value={r.loyalty.min_rating} onChange={(e) => setR({ ...r, loyalty: { ...r.loyalty, min_rating: Number(e.target.value) } })} className={field} /></label>
          <label><span className={lab}>Most cancellations (%)</span><input type="number" min={0} max={100} value={r.loyalty.max_cancel_pct} onChange={(e) => setR({ ...r, loyalty: { ...r.loyalty, max_cancel_pct: Number(e.target.value) } })} className={field} /></label>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-4">
          <button disabled={busy} onClick={() => run(() => job('admin_set_pricing_rules', { p_loyalty: r.loyalty }), 'Tiers saved.')} className={dark}>Save</button>
          <label className="flex min-h-[44px] items-center gap-2 text-sm"><input type="checkbox" checked={r.loyalty.enabled} onChange={(e) => setR({ ...r, loyalty: { ...r.loyalty, enabled: e.target.checked } })} className="h-5 w-5 accent-[#047857]" /> Active</label>
        </div>
      </Card>
    </div>
  );
}
