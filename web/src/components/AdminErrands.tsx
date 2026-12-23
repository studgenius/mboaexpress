// Admin › Errands: follow and cancel errands, set fees, keep the gas/water
// catalogue and the usual market prices (used to flag high prices).
import { MoneyInput } from '@/components/MoneyInput';
import { useCallback, useEffect, useState } from 'react';
import { BellRing, Loader2, Plus, Save, Trash2, XCircle } from 'lucide-react';
import { AdminShifts } from '@/components/Shifts';
import { supabase } from '@/lib/supabase';
import { Card, PageHeader, SectionHeader, StatCard } from '@/components/ui';
import { ACTIVE, KIND_LABEL, STATUS_LABEL, rpc, xaf, type CatalogItem, type Errand } from '@/lib/errands';
import { AdminParcels } from '@/components/Parcels';
import { PushSwitch } from '@/components/CourierAlerts';

const field = 'w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-2 text-sm outline-none focus:border-[#047857]';
const ghost = 'flex items-center justify-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-50';

interface MarketPrice { id: string; name: string; unit: string; price: number; city: string; aliases: string[] }
type Settings = Record<string, unknown> & { moving?: Record<string, number> };

const SETTING_LABELS: [string, string][] = [
  ['delivery_base', 'Delivery: first 2 km (FCFA)'], ['delivery_per_km', 'Delivery: per extra km (FCFA)'], ['default_km', 'Distance when the shop is unknown (km)'],
  ['service_pct', 'Service fee, market baskets (%)'], ['service_min', 'Minimum service fee (FCFA)'], ['hold_margin_pct', 'Extra held above the estimate (%)'],
  ['driver_commission_pct', 'MboaExpress share of the delivery fee (%)'], ['price_flag_pct', 'Flag prices above usual by (%)'],
  ['unknown_item_estimate', 'Estimate for an item with no usual price (FCFA)'], ['max_goods', 'Largest basket (FCFA)'],
];
const MOVING_LABELS: [string, string][] = [
  ['small_max_m3', 'Small truck up to (m³)'], ['small', 'Small truck (FCFA)'], ['medium_max_m3', 'Medium truck up to (m³)'], ['medium', 'Medium truck (FCFA)'],
  ['large', 'Large truck (FCFA)'], ['helper', 'Per helper (FCFA)'], ['per_floor', 'Per floor, no lift (FCFA)'], ['base_km', 'Included distance (km)'], ['per_km', 'Per extra km (FCFA)'],
];

export function AdminErrands() {
  const [tab, setTab] = useState<'errands' | 'shifts' | 'parcels' | 'settings' | 'catalog' | 'prices'>('errands');
  return (
    <>
      <PageHeader title="Errands" subtitle="Market baskets, gas and water, gifts and moves: follow them, set the fees and keep the reference prices up to date." tone="lime" />
      <div role="tablist" className="mb-5 inline-flex flex-wrap gap-1 rounded-2xl bg-[#E2E8F0]/70 p-1">
        {([['errands', 'Errands'], ['shifts', 'Courier shifts'], ['parcels', 'Diaspora parcels'], ['settings', 'Fees & settings'], ['catalog', 'Gas & water'], ['prices', 'Market prices']] as const).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`rounded-xl px-4 py-2 text-sm font-semibold ${tab === k ? 'bg-white shadow-sm' : 'text-[#64748B]'}`}>{l}</button>
        ))}
      </div>
      {tab === 'errands' && <><PushSwitch why="Be told on this phone when an order has waited 10 minutes without a courier." /><WaitingOrders /><ErrandsTable /></>}
      {tab === 'shifts' && <AdminShifts />}
      {tab === 'parcels' && <AdminParcels />}
      {tab === 'settings' && <SettingsForm />}
      {tab === 'catalog' && <CatalogEditor />}
      {tab === 'prices' && <PricesEditor />}
    </>
  );
}

interface Waiting { online: number; reachable: number; orders: { id: string; code: string; kind: Errand['kind']; from: string | null; to: string; minutes: number; alerted: number; declined: number; bonus: number; late: boolean }[] }

/** Orders still without a courier, and what the search has done so far. */
function WaitingOrders() {
  const [w, setW] = useState<Waiting | null>(null);
  const [msg, setMsg] = useState('');
  const load = useCallback(() => { rpc<Waiting>('admin_waiting_orders', {}).then(setW).catch(() => null); }, []);
  useEffect(() => { load(); const t = window.setInterval(load, 20_000); return () => window.clearInterval(t); }, [load]);
  if (!w) return null;
  const again = async (id: string, code: string) => {
    try { const r = await rpc<{ alerted: number }>('admin_alert_couriers', { p_errand: id }); setMsg(r.alerted ? `${code}: ${r.alerted} courier${r.alerted > 1 ? 's' : ''} alerted.` : `${code}: no free courier can be reached right now.`); load(); }
    catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
  };
  return (
    <Card className="mb-5 p-5">
      <SectionHeader title="Looking for a courier" subtitle={`${w.online} courier${w.online === 1 ? '' : 's'} online, ${w.reachable} more reachable by notification`} />
      {w.orders.length === 0 ? <p className="text-sm text-[#64748B]">Every order has a courier.</p> : (
        <ul className="divide-y divide-[#F1F5F9]">
          {w.orders.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
              <div>
                <p className="font-semibold">{o.code} · {o.from ? `${o.from} → ` : ''}{o.to}{o.late && <span className="ml-2 rounded-full bg-[#FEF2F2] px-2 py-0.5 text-xs font-bold text-[#B91C1C]">Needs help</span>}</p>
                <p className="text-xs text-[#64748B]">Waiting {o.minutes} min · {o.alerted} alerted, {o.declined} declined{o.bonus ? ` · bonus ${xaf(o.bonus)}` : ''}</p>
              </div>
              <button onClick={() => again(o.id, o.code)} className={ghost}><BellRing size={14} /> Alert everyone again</button>
            </li>
          ))}
        </ul>
      )}
      {msg && <p role="status" className="mt-2 text-xs font-semibold text-[#334155]">{msg}</p>}
    </Card>
  );
}

function ErrandsTable() {
  const [rows, setRows] = useState<Errand[]>([]);
  const [filter, setFilter] = useState<'active' | 'all'>('active');
  const [error, setError] = useState('');
  const load = async () => {
    let q = supabase.from('errands').select('*').order('created_at', { ascending: false }).limit(200);
    if (filter === 'active') q = q.in('status', ACTIVE);
    const { data } = await q;
    setRows((data as Errand[]) ?? []);
  };
  useEffect(() => { load(); }, [filter]);
  const delivered = rows.filter((r) => r.status === 'delivered');
  const cancel = async (e: Errand) => {
    const reason = window.prompt(`Cancel ${e.code} and refund the customer? Reason:`);
    if (!reason) return;
    try { await rpc('admin_cancel_errand', { p_errand: e.id, p_reason: reason }); load(); } catch (x) { setError(x instanceof Error ? x.message : String(x)); }
  };
  return (
    <>
      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <StatCard label="In progress" value={String(rows.filter((r) => ACTIVE.includes(r.status)).length)} />
        <StatCard label="Waiting for a shopper" value={String(rows.filter((r) => r.status === 'searching').length)} tone="amber" />
        <StatCard label="Commission (shown)" value={xaf(delivered.reduce((s, r) => s + (r.commission ?? 0), 0))} tone="emerald" />
      </div>
      <Card className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-[#F1F5F9] px-4 py-3">
          <select value={filter} onChange={(e) => setFilter(e.target.value as 'active' | 'all')} className="rounded-lg border border-[#E2E8F0] px-2 py-1.5 text-sm">
            <option value="active">In progress</option><option value="all">All (last 200)</option>
          </select>
          {error && <span className="text-xs font-semibold text-[#B91C1C]">{error}</span>}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-[#F8FAFC] text-[11px] uppercase tracking-wide text-[#64748B]"><tr><th className="px-4 py-2">Errand</th><th className="px-4 py-2">Status</th><th className="px-4 py-2">Where</th><th className="px-4 py-2 text-right">Amount</th><th className="px-4 py-2" /></tr></thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {rows.map((e) => (
                <tr key={e.id}>
                  <td className="px-4 py-2.5"><span className="font-semibold">{e.code}</span><span className="block text-xs text-[#64748B]">{KIND_LABEL[e.kind]} · {e.channel}{e.for_someone_else ? ' · gift' : ''} · {new Date(e.created_at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}</span></td>
                  <td className="px-4 py-2.5 text-xs">{STATUS_LABEL[e.status]}</td>
                  <td className="px-4 py-2.5 text-xs text-[#475569]">{e.market_name ? `${e.market_name.split(',')[0]} → ` : ''}{e.address.split(',')[0]}</td>
                  <td className="px-4 py-2.5 text-right text-xs">{xaf(e.charged_amount ?? e.estimate + e.delivery_fee + e.service_fee)}<span className="block text-[#94A3B8]">{e.payment_method} · {e.payment_status}</span></td>
                  <td className="px-4 py-2.5 text-right">{ACTIVE.includes(e.status) && <button onClick={() => cancel(e)} className="text-[#B91C1C]" aria-label={`Cancel ${e.code}`}><XCircle size={16} /></button>}</td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={5} className="px-4 py-8 text-center text-sm text-[#94A3B8]">No errands.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}

function SettingsForm() {
  const [s, setS] = useState<Settings | null>(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { rpc<Settings>('errand_public_settings', {}).then(setS).catch((e) => setMsg(e.message)); }, []);
  if (!s) return <Card className="p-6"><Loader2 className="mx-auto animate-spin text-[#94A3B8]" /></Card>;
  const save = async () => {
    setBusy(true); setMsg('');
    try { setS(await rpc<Settings>('admin_errand_settings', { p_value: s })); setMsg('Saved.'); } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  return (
    <Card className="p-5">
      <SectionHeader title="Fees & settings" subtitle="Starting figures: adjust them to your market. Changes apply to new errands." />
      <label className="mb-4 flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={Boolean(s.enabled)} onChange={(e) => setS({ ...s, enabled: e.target.checked })} className="h-4 w-4 accent-[#047857]" /> Errands open to customers</label>
      <div className="grid gap-3 sm:grid-cols-2">
        {SETTING_LABELS.map(([k, l]) => (
          <label key={k} className="text-xs font-semibold text-[#475569]">{l}{l.includes('(FCFA)') ? <MoneyInput value={Number(s[k] ?? 0)} onValue={(v) => setS({ ...s, [k]: Number(v) })} className={`${field} mt-1`} /> : <input type="number" min={0} value={Number(s[k] ?? 0)} onChange={(e) => setS({ ...s, [k]: Number(e.target.value) })} className={`${field} mt-1`} />}</label>
        ))}
        <label className="text-xs font-semibold text-[#475569] sm:col-span-2">Address of the app (for tracking links sent by SMS)<input value={String(s.app_url ?? '')} onChange={(e) => setS({ ...s, app_url: e.target.value })} placeholder="https://mboaexpress.vercel.app" className={`${field} mt-1`} /></label>
        <label className="flex items-center gap-2 text-xs font-semibold text-[#475569] sm:col-span-2"><input type="checkbox" checked={Array.isArray(s.cash_kinds) && (s.cash_kinds as string[]).includes('essentials')} onChange={(e) => setS({ ...s, cash_kinds: e.target.checked ? ['essentials'] : [] })} className="h-4 w-4 accent-[#047857]" /> Allow cash at delivery for gas and water</label>
      </div>
      <h3 className="mb-2 mt-6 text-sm font-semibold">Moving prices</h3>
      <div className="grid gap-3 sm:grid-cols-3">
        {MOVING_LABELS.map(([k, l]) => (
          <label key={k} className="text-xs font-semibold text-[#475569]">{l}{l.includes('(FCFA)') ? <MoneyInput value={Number(s.moving?.[k] ?? 0)} onValue={(v) => setS({ ...s, moving: { ...(s.moving ?? {}), [k]: Number(v) } })} className={`${field} mt-1`} /> : <input type="number" min={0} value={Number(s.moving?.[k] ?? 0)} onChange={(e) => setS({ ...s, moving: { ...(s.moving ?? {}), [k]: Number(e.target.value) } })} className={`${field} mt-1`} />}</label>
        ))}
      </div>
      <div className="mt-5 flex items-center gap-3">
        <button onClick={save} disabled={busy} className="flex items-center gap-2 rounded-xl bg-[#047857] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{busy ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />} Save</button>
        {msg && <span className="text-sm text-[#475569]">{msg}</span>}
      </div>
    </Card>
  );
}

function CatalogEditor() {
  const [rows, setRows] = useState<CatalogItem[]>([]);
  const [msg, setMsg] = useState('');
  const load = () => supabase.from('errand_catalog').select('*').order('kind').order('sort').then(({ data }) => setRows((data as CatalogItem[]) ?? []));
  useEffect(() => { load(); }, []);
  const save = async (r: CatalogItem) => {
    const { id, ...rest } = r;
    const { error } = id.startsWith('new-') ? await supabase.from('errand_catalog').insert({ ...rest, updated_at: new Date().toISOString() }) : await supabase.from('errand_catalog').update({ ...rest, updated_at: new Date().toISOString() }).eq('id', id);
    setMsg(error ? `Could not save: ${error.message}` : 'Saved.'); load();
  };
  const set = (id: string, patch: Partial<CatalogItem>) => setRows(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  return (
    <Card className="p-5">
      <SectionHeader title="Gas & water catalogue" subtitle="Fixed prices customers order from (also by SMS: GAZ / EAU). The cycle sets the first reminder." action={<button onClick={() => setRows([...rows, { id: `new-${Date.now()}`, kind: 'gas', name: '', unit: 'bouteille', price: 0, cycle_days: 30, is_active: true, sort: rows.length + 1 }])} className={ghost}><Plus size={13} /> Add</button>} />
      <div className="space-y-2">
        {rows.map((r) => (
          <div key={r.id} className="grid grid-cols-2 items-center gap-2 sm:grid-cols-[90px_1fr_100px_100px_80px_60px_70px]">
            <select value={r.kind} onChange={(e) => set(r.id, { kind: e.target.value as CatalogItem['kind'] })} className={field}><option value="gas">Gas</option><option value="water">Water</option><option value="other">Other</option></select>
            <input value={r.name} onChange={(e) => set(r.id, { name: e.target.value })} placeholder="Name" className={field} />
            <input value={r.unit} onChange={(e) => set(r.id, { unit: e.target.value })} placeholder="Unit" className={field} />
            <MoneyInput value={r.price} onValue={(v) => set(r.id, { price: Number(v) })} placeholder="Price" className={field} aria-label="Price (FCFA)" />
            <input type="number" value={r.cycle_days} onChange={(e) => set(r.id, { cycle_days: Number(e.target.value) })} className={field} aria-label="Cycle (days)" title="Usual days between orders" />
            <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={r.is_active} onChange={(e) => set(r.id, { is_active: e.target.checked })} className="accent-[#047857]" /> On</label>
            <button onClick={() => save(r)} disabled={!r.name || r.price <= 0} className={ghost}><Save size={13} /></button>
          </div>
        ))}
      </div>
      {msg && <p className="mt-3 text-sm text-[#475569]">{msg}</p>}
    </Card>
  );
}

function PricesEditor() {
  const [rows, setRows] = useState<MarketPrice[]>([]);
  const [msg, setMsg] = useState('');
  const load = () => supabase.from('market_prices').select('*').order('name').then(({ data }) => setRows((data as MarketPrice[]) ?? []));
  useEffect(() => { load(); }, []);
  const set = (id: string, patch: Partial<MarketPrice>) => setRows(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const save = async (r: MarketPrice) => {
    const { id, ...rest } = r;
    const body = { ...rest, aliases: rest.aliases.map((a) => a.trim()).filter(Boolean), updated_at: new Date().toISOString() };
    const { error } = id.startsWith('new-') ? await supabase.from('market_prices').insert(body) : await supabase.from('market_prices').update(body).eq('id', id);
    setMsg(error ? `Could not save: ${error.message}` : 'Saved.'); load();
  };
  const remove = async (r: MarketPrice) => {
    if (r.id.startsWith('new-')) { setRows(rows.filter((x) => x.id !== r.id)); return; }
    if (!window.confirm(`Delete the usual price of ${r.name}?`)) return;
    await supabase.from('market_prices').delete().eq('id', r.id); load();
  };
  return (
    <Card className="p-5">
      <SectionHeader title="Usual market prices" subtitle="Per unit, used to estimate baskets and to flag prices well above usual. Aliases catch other names (rice, riz, …)." action={<button onClick={() => setRows([{ id: `new-${Date.now()}`, name: '', unit: 'kg', price: 0, city: 'Douala', aliases: [] }, ...rows])} className={ghost}><Plus size={13} /> Add</button>} />
      <div className="space-y-2">
        {rows.map((r) => (
          <div key={r.id} className="grid grid-cols-2 items-center gap-2 sm:grid-cols-[1fr_90px_100px_100px_1fr_40px_40px]">
            <input value={r.name} onChange={(e) => set(r.id, { name: e.target.value })} placeholder="Item" className={field} />
            <input value={r.unit} onChange={(e) => set(r.id, { unit: e.target.value })} placeholder="Unit" className={field} />
            <MoneyInput value={r.price} onValue={(v) => set(r.id, { price: Number(v) })} className={field} aria-label="Price per unit" />
            <input value={r.city} onChange={(e) => set(r.id, { city: e.target.value })} className={field} aria-label="City" />
            <input value={r.aliases.join(', ')} onChange={(e) => set(r.id, { aliases: e.target.value.split(',') })} placeholder="Other names, comma-separated" className={field} />
            <button onClick={() => save(r)} disabled={!r.name || r.price <= 0} className={ghost} aria-label="Save"><Save size={13} /></button>
            <button onClick={() => remove(r)} className={ghost} aria-label="Delete"><Trash2 size={13} /></button>
          </div>
        ))}
      </div>
      {msg && <p className="mt-3 text-sm text-[#475569]">{msg}</p>}
    </Card>
  );
}
