// Admin: pricing & commissions, promotions, and the analytics dashboard.
import { AdminDiscounts } from '@/components/AdminDiscounts';
import { AdminInvites } from '@/components/AdminInvites';
import { AdminBirthday } from '@/components/AdminBirthday';
import { currency, formatShort } from '@/lib/money';
import { MoneyInput } from '@/components/MoneyInput';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, BarChart3, Bot, Calculator, CheckCircle2, Copy, Percent, Plus, RefreshCw, Sparkles, Tag, TrendingDown, TrendingUp, Wand2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { language } from '@/i18n';
import { formatXaf } from '@/lib/utils';
import { Card, EmptyState, PageHeader, Spinner } from '@/components/ui';
import { Drawer } from '@/components/Drawer';
import { BarChart, DonutChart, LineChart } from '@/components/Charts';
import type { Promotion, ServiceConfig } from '@/lib/types';
import { copyText } from '@/lib/clipboard';
import { AdminSharedTaxi } from '@/components/AdminSharedTaxi';
import { AdminClub } from '@/components/AdminClub';
import { AdminVehicleSizes } from '@/components/AdminVehicleSizes';
import { AdminPricingRules } from '@/components/AdminPricingRules';

const field = 'w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 text-sm outline-none focus:border-[#047857] focus:bg-white';
const lab = 'mb-1 block text-[12px] font-semibold uppercase tracking-wider text-[#5B6B82]';
const priceOf = (c: ServiceConfig, km: number, min: number) => Math.max(c.min_fare, c.base_fare + c.per_km_rate * km + c.per_minute_rate * min);

// ===========================================================================
// Pricing & commissions
// ===========================================================================
type Draft = Pick<ServiceConfig, 'service_type' | 'label' | 'base_fare' | 'per_km_rate' | 'per_minute_rate' | 'min_fare' | 'max_passengers' | 'commission_rate' | 'is_active' | 'allows_scheduling' | 'allows_hourly'> & { id?: string };
const EMPTY: Draft = { service_type: '', label: '', base_fare: 500, per_km_rate: 250, per_minute_rate: 0, min_fare: 1000, max_passengers: 4, commission_rate: 15, is_active: true, allows_scheduling: true, allows_hourly: false };

export function AdminPricing() {
  const [configs, setConfigs] = useState<ServiceConfig[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [km, setKm] = useState(8);
  const [mins, setMins] = useState(20);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => supabase.from('service_config').select('*').order('base_fare').then(({ data }) => { setConfigs((data as ServiceConfig[]) ?? []); setLoading(false); }), []);
  useEffect(() => { load(); }, [load]);

  const save = async () => {
    if (!draft) return;
    setBusy(true); setMsg(null);
    const { id, ...row } = draft;
    const { error } = id ? await supabase.from('service_config').update(row).eq('id', id) : await supabase.from('service_config').insert(row);
    setBusy(false);
    if (error) {
      const m = error.message;
      setMsg({ tone: 'error', text: m.includes('INVALID_SERVICE_KEY') ? 'Key: lowercase letters, digits and _ (e.g. women_only).' : m.includes('COMMISSION') ? 'Commission must be between 0 and 50%.' : m.includes('duplicate') ? 'A service with this key already exists.' : m.includes('PASSENGERS') ? 'Passengers: 1 to 20.' : 'Could not save the service.' });
      return;
    }
    setMsg({ tone: 'ok', text: `${draft.label} saved. ${id ? 'New prices apply to the next quotes.' : 'It now appears in fare quotes.'}` });
    setDraft(null); load();
  };

  const toggle = async (c: ServiceConfig) => {
    await supabase.from('service_config').update({ is_active: !c.is_active }).eq('id', c.id);
    load();
  };

  if (loading) return <Spinner />;
  const active = configs.filter((c) => c.is_active);
  // The airport transfer is the price of the car plus its own base fare (service_fare in SQL).
  const car = configs.find((c) => c.service_type === 'standard');
  const full = (c: ServiceConfig) => priceOf(c, km, mins) + (c.service_type === 'airport' && car ? priceOf(car, km, mins) : 0);
  const avgCommission = active.length ? Math.round(active.reduce((s, c) => s + c.commission_rate, 0) / active.length) : 0;
  const num = (k: keyof Draft, v: string) => setDraft((d) => (d ? { ...d, [k]: Math.max(0, Math.round(Number(v) || 0)) } : d));

  return (
    <>
      <PageHeader title="Pricing & commissions" subtitle="Fares and commission per service. Changes apply to the next quotes." action={
        <button onClick={() => setDraft({ ...EMPTY })} className="flex w-fit items-center gap-2 rounded-xl bg-[#0F172A] px-4 py-3 text-sm font-semibold text-white hover:bg-[#1E293B]"><Plus size={16} /> New service</button>
      } />
      {msg && <p role="status" className={`mb-4 flex items-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold ${msg.tone === 'error' ? 'bg-[#FEF2F2] text-[#B91C1C]' : 'bg-[#ECFDF5] text-[#047857]'}`}>{msg.tone === 'error' ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}{msg.text}</p>}

      <AdminPricingRules />
      <AdminVehicleSizes />
      <AdminClub />
      <AdminSharedTaxi />
      <div className="mb-5 grid gap-4 lg:grid-cols-[1fr_1fr_2fr]">
        <Card className="p-5"><p className="text-xs text-[#5B6B82]">Active services</p><p className="mt-1 font-display text-3xl font-bold">{active.length}<span className="text-base font-normal text-[#5B6B82]"> / {configs.length}</span></p></Card>
        <Card className="p-5"><p className="text-xs text-[#5B6B82]">Average commission</p><p className="mt-1 font-display text-3xl font-bold">{avgCommission}%</p><p className="text-[12px] text-[#5B6B82]">Drivers keep {100 - avgCommission}% on average</p></Card>
        <Card className="p-5">
          <p className="flex items-center gap-2 text-xs font-semibold text-[#334155]"><Calculator size={14} className="text-[#047857]" /> Price check</p>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[#5B6B82]">
            <input type="number" min={1} max={500} value={km} onChange={(e) => setKm(Math.max(1, Number(e.target.value) || 1))} className="w-20 rounded-lg border border-[#E2E8F0] px-2 py-1.5 text-sm" /> km
            <input type="number" min={1} max={600} value={mins} onChange={(e) => setMins(Math.max(1, Number(e.target.value) || 1))} className="w-20 rounded-lg border border-[#E2E8F0] px-2 py-1.5 text-sm" /> min
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">{active.slice(0, 8).map((c) => <span key={c.id} className="rounded-full bg-[#F8FAFC] px-2.5 py-1 text-[12px] ring-1 ring-[#E2E8F0]"><strong>{c.label}</strong> {formatXaf(full(c))}</span>)}</div>
          <p className="mt-2 text-[11px] text-[#5B6B82]">Base + per km + per min, at least the minimum fare. Before any busy-time increase or promotion.</p>
          <p className="mt-1 text-[11px] text-[#5B6B82]">Airport transfer: the price of the car, plus this base fare as a supplement.</p>
        </Card>
      </div>

      <Card className="overflow-hidden">
        <div className="hidden grid-cols-[1.6fr_repeat(5,1fr)_1fr_auto] gap-3 border-b border-[#F1F5F9] bg-[#F8FAFC] px-5 py-3 text-[11px] font-bold uppercase tracking-wider text-[#5B6B82] lg:grid">
          <span>Service</span><span>Base</span><span>Per km</span><span>Per min</span><span>Minimum</span><span>Seats</span><span>Commission</span><span />
        </div>
        <div className="divide-y divide-[#F1F5F9]">
          {configs.map((c) => (
            <div key={c.id} className={`grid grid-cols-2 gap-3 px-5 py-4 text-sm lg:grid-cols-[1.6fr_repeat(5,1fr)_1fr_auto] lg:items-center ${c.is_active ? '' : 'opacity-60'}`}>
              <div className="col-span-2 flex items-center gap-3 lg:col-span-1">
                <button onClick={() => toggle(c)} role="switch" aria-checked={c.is_active} aria-label={`Turn on or off: ${c.label}`} className={`relative h-5 w-9 shrink-0 rounded-full transition ${c.is_active ? 'bg-[#047857]' : 'bg-[#CBD5E1]'}`}><span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition ${c.is_active ? 'left-[18px]' : 'left-0.5'}`} /></button>
                <div className="min-w-0"><p className="truncate font-semibold">{c.label}</p><p className="font-mono text-[11px] text-[#5B6B82]">{c.service_type}</p></div>
              </div>
              <Cell k="Base" v={formatXaf(c.base_fare)} /><Cell k="Per km" v={formatXaf(c.per_km_rate)} /><Cell k="Per min" v={c.per_minute_rate ? formatXaf(c.per_minute_rate) : '—'} />
              <Cell k="Minimum" v={formatXaf(c.min_fare)} /><Cell k="Seats" v={String(c.max_passengers)} />
              <div><span className="text-[11px] uppercase tracking-wider text-[#5B6B82] lg:hidden">Commission </span><span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-xs font-bold text-[#047857]">{c.commission_rate}%</span></div>
              <button onClick={() => setDraft({ id: c.id, service_type: c.service_type, label: c.label, base_fare: c.base_fare, per_km_rate: c.per_km_rate, per_minute_rate: c.per_minute_rate, min_fare: c.min_fare, max_passengers: c.max_passengers, commission_rate: c.commission_rate, is_active: c.is_active, allows_scheduling: c.allows_scheduling, allows_hourly: c.allows_hourly })} className="justify-self-end rounded-lg border border-[#E2E8F0] px-3 py-1.5 text-xs font-semibold text-[#047857] hover:bg-[#F8FAFC]">Edit</button>
            </div>
          ))}
        </div>
      </Card>

      <Drawer open={draft !== null} onClose={() => setDraft(null)} title={draft?.id ? `Edit ${draft.label}` : 'New service'} subtitle={draft?.id ? 'Prices apply to the next quotes; booked trips keep their price.' : 'It appears in fare quotes as soon as it is active.'}
        footer={<button onClick={save} disabled={busy || !draft?.label || !draft?.service_type} className="w-full rounded-xl bg-[#047857] py-3 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Saving…' : 'Save service'}</button>}>
        {draft && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <label className="col-span-2"><span className={lab}>Name shown to passengers</span><input value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value.slice(0, 40) })} placeholder="Women only" className={field} /></label>
              <label className="col-span-2"><span className={lab}>Key {draft.id && '(fixed)'}</span><input value={draft.service_type} disabled={Boolean(draft.id)} onChange={(e) => setDraft({ ...draft, service_type: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 31) })} placeholder="women_only" className={`${field} font-mono disabled:opacity-60`} /><span className="mt-1 block text-[11px] text-[#5B6B82]">A key starting with “moto” is served by motorbikes; others by cars.</span></label>
              <label><span className={lab}>Base fare (FCFA)</span><MoneyInput value={draft.base_fare} onValue={(v) => num('base_fare', v)} className={field} /></label>
              <label><span className={lab}>Per km (FCFA)</span><MoneyInput value={draft.per_km_rate} onValue={(v) => num('per_km_rate', v)} className={field} /></label>
              <label><span className={lab}>Per minute (FCFA)</span><MoneyInput value={draft.per_minute_rate} onValue={(v) => num('per_minute_rate', v)} className={field} /></label>
              <label><span className={lab}>Minimum fare (FCFA)</span><MoneyInput value={draft.min_fare} onValue={(v) => num('min_fare', v)} className={field} /></label>
              <label><span className={lab}>Max passengers</span><input type="number" min={1} max={20} value={draft.max_passengers} onChange={(e) => num('max_passengers', e.target.value)} className={field} /></label>
              <label><span className={lab}>Commission (%)</span><input type="number" min={0} max={50} value={draft.commission_rate} onChange={(e) => num('commission_rate', e.target.value)} className={field} /></label>
            </div>
            <div className="space-y-2 rounded-2xl bg-[#F8FAFC] p-4 text-sm">
              {([['is_active', 'Active (shown in quotes)'], ['allows_scheduling', 'Can be booked ahead'], ['allows_hourly', 'Can be booked by the hour']] as const).map(([k, t]) => (
                <label key={k} className="flex items-center gap-2"><input type="checkbox" checked={draft[k]} onChange={(e) => setDraft({ ...draft, [k]: e.target.checked })} className="h-4 w-4 accent-[#047857]" />{t}</label>
              ))}
            </div>
            <div className="rounded-2xl border border-[#E2E8F0] p-4">
              <p className="text-xs font-semibold">Example: {km} km, {mins} min</p>
              <p className="mt-1 font-display text-2xl font-bold">{formatXaf(full(draft as ServiceConfig))}</p>
              <p className="text-[12px] text-[#5B6B82]">Driver keeps {formatXaf(Math.round(full(draft as ServiceConfig) * (100 - draft.commission_rate) / 100))} · MboaExpress {draft.commission_rate}%</p>
            </div>
            {msg?.tone === 'error' && <p className="text-xs font-semibold text-[#B91C1C]">{msg.text}</p>}
          </div>
        )}
      </Drawer>
    </>
  );
}

function Cell({ k, v }: { k: string; v: string }) {
  return <div><span className="text-[11px] uppercase tracking-wider text-[#5B6B82] lg:hidden">{k} </span><span className="font-medium">{v}</span></div>;
}

// ===========================================================================
// Promotions
// ===========================================================================
const promoState = (p: Promotion) => {
  const now = Date.now();
  if (!p.is_active) return { label: 'Paused', cls: 'bg-white/15 text-white' };
  if (p.valid_until && new Date(p.valid_until).getTime() < now) return { label: 'Ended', cls: 'bg-white/15 text-white' };
  if (new Date(p.valid_from).getTime() > now) return { label: 'Scheduled', cls: 'bg-[#FACC15] text-[#0F172A]' };
  if (p.redemptions_count >= p.max_redemptions) return { label: 'Used up', cls: 'bg-white/15 text-white' };
  return { label: 'Live', cls: 'bg-[#10B981] text-white' };
};
const randomCode = () => `MBOA${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

export function AdminPromotions() {
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [services, setServices] = useState<ServiceConfig[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ code: randomCode(), title: '', description: '', discount_type: 'percentage' as 'percentage' | 'fixed', discount_value: 15, service_type: 'all', first_trip_only: false, max_redemptions: 200, valid_from: new Date().toISOString().slice(0, 10), valid_until: '' });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [copied, setCopied] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'live' | 'other'>('all');

  const load = useCallback(() => {
    supabase.from('promotions').select('*').is('auto_rule', null).order('created_at', { ascending: false }).then(({ data }) => { setPromotions((data as Promotion[]) ?? []); setLoading(false); });
  }, []);
  useEffect(() => { load(); supabase.from('service_config').select('*').eq('is_active', true).then(({ data }) => setServices((data as ServiceConfig[]) ?? [])); }, [load]);

  const create = async () => {
    setBusy(true); setMsg('');
    const { error } = await supabase.from('promotions').insert({
      code: form.code.trim().toUpperCase(), title: form.title.trim(), description: form.description.trim() || null,
      discount_type: form.discount_type, discount_value: form.discount_value, service_type: form.service_type === 'all' ? null : form.service_type,
      first_trip_only: form.first_trip_only, max_redemptions: form.max_redemptions, valid_from: new Date(form.valid_from).toISOString(), valid_until: form.valid_until ? new Date(`${form.valid_until}T23:59:59`).toISOString() : null, is_active: true,
    });
    setBusy(false);
    if (error) { setMsg(error.message.includes('duplicate') ? 'This code already exists.' : 'Could not create the promotion.'); return; }
    setOpen(false); setForm({ ...form, code: randomCode(), title: '', description: '' }); load();
  };
  const toggle = async (p: Promotion) => { await supabase.from('promotions').update({ is_active: !p.is_active }).eq('id', p.id); load(); };
  const copy = async (code: string) => { if (await copyText(code)) { setCopied(code); window.setTimeout(() => setCopied(null), 1500); } };

  if (loading) return <Spinner />;
  const live = promotions.filter((p) => promoState(p).label === 'Live');
  const redemptions = promotions.reduce((s, p) => s + p.redemptions_count, 0);
  const soon = live.filter((p) => p.valid_until && new Date(p.valid_until).getTime() - Date.now() < 7 * 86400_000).length;
  const shown = filter === 'all' ? promotions : filter === 'live' ? live : promotions.filter((p) => !live.includes(p));
  const svcLabel = (k: string | null) => (k ? services.find((s) => s.service_type === k)?.label ?? k.replace(/_/g, ' ') : 'All city rides');
  const discount = (p: { discount_type: string; discount_value: number }) => (p.discount_type === 'fixed' ? formatXaf(p.discount_value) : `${p.discount_value}%`);

  const Ticket = ({ p, preview = false }: { p: Promotion; preview?: boolean }) => {
    const st = promoState(p);
    const used = Math.min(100, Math.round((p.redemptions_count / Math.max(1, p.max_redemptions)) * 100));
    return (
      <div className={`relative overflow-hidden rounded-3xl text-white shadow-card ${st.label === 'Live' || preview ? 'bg-gradient-to-br from-[#0F172A] via-[#123326] to-[#047857]' : 'bg-gradient-to-br from-[#334155] to-[#475569]'}`}>
        <span className="pointer-events-none absolute -right-10 -top-10 h-36 w-36 rounded-full bg-[#FACC15]/15 blur-2xl" aria-hidden="true" />
        <div className="relative flex">
          <div className="flex-1 p-5">
            <div className="flex items-start justify-between gap-2">
              <p className="text-[12px] font-semibold uppercase tracking-[0.16em] text-[#A7F3D0]">{svcLabel(p.service_type)}</p>
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${preview ? 'bg-[#10B981] text-white' : st.cls}`}>{preview ? 'Preview' : st.label}</span>
            </div>
            <p className="mt-2 font-display text-lg font-semibold leading-tight">{p.title || 'Promotion title'}</p>
            {p.description && <p className="mt-1 line-clamp-2 text-xs text-[#CBD5E1]">{p.description}</p>}
            <button onClick={() => copy(p.code)} className="mt-3 inline-flex items-center gap-2 rounded-xl border border-dashed border-white/40 px-3 py-1.5 font-mono text-sm font-bold tracking-widest hover:bg-white/10">{p.code || 'CODE'} {copied === p.code ? <CheckCircle2 size={14} className="text-[#FACC15]" /> : <Copy size={13} className="opacity-70" />}</button>
            <div className="mt-4">
              <div className="flex justify-between text-[11px] text-[#CBD5E1]"><span>{p.redemptions_count} / {p.max_redemptions} used</span><span>{p.valid_until ? `Until ${new Date(p.valid_until).toLocaleDateString()}` : 'No end date'}</span></div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/15"><div className="h-full rounded-full bg-[#FACC15]" style={{ width: `${used}%` }} /></div>
            </div>
          </div>
          <div className="relative flex w-24 shrink-0 flex-col items-center justify-center border-l-2 border-dashed border-white/25 px-2 text-center">
            <span className="absolute -left-3 -top-3 h-6 w-6 rounded-full bg-[#F8FAFC]" /><span className="absolute -bottom-3 -left-3 h-6 w-6 rounded-full bg-[#F8FAFC]" />
            <p className="font-display text-2xl font-bold text-[#FACC15]">{discount(p)}</p><p className="text-[11px] uppercase tracking-wider text-[#CBD5E1]">off</p>
          </div>
        </div>
        {!preview && (
          <div className="relative flex border-t border-white/10 text-xs">
            <button onClick={() => toggle(p)} className="flex-1 py-2.5 font-semibold text-white/90 hover:bg-white/10">{p.is_active ? 'Pause' : 'Resume'}</button>
            <button onClick={() => { setForm({ code: randomCode(), title: `${p.title} (copy)`, description: p.description ?? '', first_trip_only: Boolean(p.first_trip_only), discount_type: p.discount_type, discount_value: p.discount_value, service_type: p.service_type ?? 'all', max_redemptions: p.max_redemptions, valid_from: new Date().toISOString().slice(0, 10), valid_until: '' }); setOpen(true); }} className="flex-1 border-l border-white/10 py-2.5 font-semibold text-white/90 hover:bg-white/10">Duplicate</button>
          </div>
        )}
      </div>
    );
  };

  const preview: Promotion = { id: 'preview', code: form.code, title: form.title, description: form.description || null, discount_type: form.discount_type, discount_value: form.discount_value, service_type: form.service_type === 'all' ? null : form.service_type, max_redemptions: form.max_redemptions, redemptions_count: 0, valid_from: form.valid_from, valid_until: form.valid_until || null, is_active: true, created_at: '' };

  return (
    <>
      <PageHeader title="Promotions" subtitle="Codes passengers enter when they pay for a city ride. MboaExpress pays the discount, the driver earns the full fare." action={
        <button onClick={() => setOpen(true)} className="flex w-fit items-center gap-2 rounded-xl bg-[#0F172A] px-4 py-3 text-sm font-semibold text-white hover:bg-[#1E293B]"><Tag size={16} /> New promotion</button>
      } />
      <AdminBirthday />
      <AdminInvites />
      <AdminDiscounts />
      <div className="mb-5 grid grid-cols-3 gap-2 sm:gap-4">
        <Card className="p-5"><p className="text-xs text-[#5B6B82]">Live now</p><p className="mt-1 font-display text-3xl font-bold">{live.length}</p></Card>
        <Card className="p-5"><p className="text-xs text-[#5B6B82]">Total redemptions</p><p className="mt-1 font-display text-3xl font-bold">{redemptions}</p></Card>
        <Card className="p-5"><p className="text-xs text-[#5B6B82]">Ending within 7 days</p><p className="mt-1 font-display text-3xl font-bold">{soon}</p></Card>
      </div>
      {promotions.length > 0 && (
        <div className="mb-4 flex gap-2">{([['all', 'All'], ['live', 'Live'], ['other', 'Paused, scheduled & ended']] as const).map(([k, t]) => <button key={k} onClick={() => setFilter(k)} className={`rounded-full px-3.5 py-1.5 text-xs font-semibold ${filter === k ? 'bg-[#0F172A] text-white' : 'bg-white text-[#475569] ring-1 ring-[#E2E8F0]'}`}>{t}</button>)}</div>
      )}
      {promotions.length === 0 ? (
        <Card><EmptyState icon={<Tag size={24} />} title="No promotions yet" subtitle="Create a code to bring passengers back or try a new service." /></Card>
      ) : (
        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">{shown.map((p) => <Ticket key={p.id} p={p} />)}</div>
      )}

      <Drawer open={open} onClose={() => setOpen(false)} wide title="New promotion" subtitle="Passengers see the title and the code; the discount applies at checkout."
        footer={<button onClick={create} disabled={busy || !form.title.trim() || form.code.trim().length < 4 || form.discount_value <= 0} className="w-full rounded-xl bg-[#047857] py-3 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Creating…' : 'Create promotion'}</button>}>
        <div className="space-y-4">
          <Ticket p={preview} preview />
          <div className="grid grid-cols-2 gap-3">
            <label className="col-span-2"><span className={lab}>Title</span><input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value.slice(0, 60) })} placeholder="Weekend in Douala: 15% off" className={field} /></label>
            <label className="col-span-2"><span className={lab}>Short description (optional)</span><input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value.slice(0, 140) })} placeholder="Valid on rides in Douala, Saturday and Sunday." className={field} /></label>
            <label><span className={lab}>Code</span><span className="flex gap-1.5"><input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16) })} className={`${field} font-mono`} /><button onClick={() => setForm({ ...form, code: randomCode() })} className="rounded-xl border border-[#E2E8F0] px-2.5" aria-label="Generate a code"><Wand2 size={15} /></button></span></label>
            <label><span className={lab}>Service</span><select value={form.service_type} onChange={(e) => setForm({ ...form, service_type: e.target.value })} className={field}><option value="all">All city rides</option>{services.filter((s) => ['moto', 'standard', 'coride', 'private_driver'].includes(s.service_type)).map((s) => <option key={s.id} value={s.service_type}>{s.label}</option>)}</select></label>
            <div className="col-span-2"><span className={lab}>Discount</span>
              <div className="flex gap-2">
                <div className="flex rounded-xl border border-[#E2E8F0] p-1">{(['percentage', 'fixed'] as const).map((t) => <button key={t} onClick={() => setForm({ ...form, discount_type: t, discount_value: t === 'fixed' ? 500 : 15 })} className={`flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold ${form.discount_type === t ? 'bg-[#0F172A] text-white' : 'text-[#475569]'}`}>{t === 'percentage' ? <><Percent size={12} /> Percent</> : 'Fixed amount'}</button>)}</div>
                {form.discount_type === 'fixed' ? <MoneyInput value={form.discount_value} onValue={(v) => setForm({ ...form, discount_value: Number(v) })} className={field} /> : <input type="number" min={1} max={90} value={form.discount_value} onChange={(e) => setForm({ ...form, discount_value: Math.max(0, Number(e.target.value) || 0) })} className={field} />}
              </div>
            </div>
            <label><span className={lab}>Starts</span><input type="date" value={form.valid_from} onChange={(e) => setForm({ ...form, valid_from: e.target.value })} className={field} /></label>
            <label><span className={lab}>Ends (optional)</span><input type="date" value={form.valid_until} min={form.valid_from} onChange={(e) => setForm({ ...form, valid_until: e.target.value })} className={field} /></label>
            <label className="col-span-2 flex min-h-[44px] items-center gap-3 text-sm"><input type="checkbox" checked={form.first_trip_only} onChange={(e) => setForm({ ...form, first_trip_only: e.target.checked })} className="h-5 w-5 accent-[#047857]" /> Only for a first trip</label>
            <p className="col-span-2 text-xs text-[#5B6B82]">{`Each person uses a code once. Most it can cost: ${form.discount_type === 'fixed' ? formatXaf(form.discount_value * form.max_redemptions) : 'depends on the fares'}.`}</p>
            <label className="col-span-2"><span className={lab}>Maximum uses</span><input type="number" min={1} value={form.max_redemptions} onChange={(e) => setForm({ ...form, max_redemptions: Math.max(1, Number(e.target.value) || 1) })} className={field} /></label>
          </div>
          {msg && <p className="text-xs font-semibold text-[#B91C1C]">{msg}</p>}
        </div>
      </Drawer>
    </>
  );
}

// ===========================================================================
// Analytics
// ===========================================================================
interface Finance {
  days: number;
  income: { trips: number; errands: number; shops: number; passes: number; deluxe: number; club?: number; total: number };
  flows: { drivers: number; couriers: number; shops: number; goods: number; mboaexpress: number };
  lines: { rides: number; errands: number; shop_orders: number; rides_count: number; errands_count: number; shop_orders_count: number };
  payments: Record<string, number>;
  tips: { rides_wallet: number; rides_cash: number; errands_wallet: number; errands_cash: number; count: number };
  costs: { driver_payouts: number; partner_payouts: number; refunds: number; discounts: number; club_credit?: number };
  held: { customer_wallets: number; driver_wallets: number; partner_balances: number; gifts_waiting: number };
  topups: Record<string, number>;
}

const money = formatShort;
const PAY_ORDER = ['Wallet', 'MTN MoMo', 'Orange Money', 'Cash', 'Card', 'Other'];

/** Financial assessment: rings for each part-to-whole question, exact figures beside them. */
function FinancePanel({ days }: { days: number }) {
  const [f, setF] = useState<Finance | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    setF(null); setErr('');
    supabase.rpc('admin_finance', { p_days: days }).then(({ data, error }) => { if (error) setErr('Finance figures are unavailable: run the latest database update.'); else setF(data as Finance); });
  }, [days]);
  if (err) return <Card className="mb-5 p-5 text-sm text-[#B45309]">{err}</Card>;
  if (!f) return <Card className="mb-5 p-8"><Spinner /></Card>;
  const spend = f.lines.rides + f.lines.errands + f.lines.shop_orders;
  const takeRate = spend ? Math.round((f.income.total / spend) * 1000) / 10 : 0;
  const paidOut = f.costs.driver_payouts + f.costs.partner_payouts;
  const held = f.held.customer_wallets + f.held.driver_wallets + f.held.partner_balances + f.held.gifts_waiting;
  const tipsTotal = f.tips.rides_wallet + f.tips.rides_cash + f.tips.errands_wallet + f.tips.errands_cash;
  const kpis: [string, string, string][] = [
    ['MboaExpress income', `${money(f.income.total)} ${currency().symbol}`, 'commissions, fees, passes, memberships'],
    ['Take rate', `${takeRate}%`, `of ${money(spend)} ${currency().symbol} customer spending`],
    ['Paid out', `${money(paidOut)} ${currency().symbol}`, 'to drivers and partners'],
    ['Held for others', `${money(held)} ${currency().symbol}`, 'wallets, partner balances, gifts: not revenue'],
  ];
  const ring = (title: string, sub: string, el: React.ReactNode) => (
    <Card className="p-5"><p className="text-sm font-semibold">{title}</p><p className="mb-3 text-[12px] text-[#5B6B82]">{sub}</p>{el}</Card>
  );
  return (
    <section className="mb-5">
      <div className="mb-3 flex items-end justify-between">
        <div><h2 className="font-display text-lg font-semibold">Financial assessment</h2><p className="text-xs text-[#5B6B82]">{`Rides, errands and partner shops · last ${f.days} days · amounts in FCFA`}</p></div>
      </div>
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kpis.map(([k, v, sub]) => <Card key={k} className="p-4"><p className="text-[12px] text-[#5B6B82]">{k}</p><p className="mt-1 truncate font-display text-xl font-bold">{v}</p><p className="mt-0.5 truncate text-[11px] text-[#5B6B82]">{sub}</p></Card>)}
      </div>
      <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
        {ring('Income by stream', 'What MboaExpress earned', <DonutChart label="Income by stream" centerLabel="income" format={money} slices={[
          { key: 'trips', label: 'Trip commission', value: f.income.trips },
          { key: 'errands', label: 'Errand fees', value: f.income.errands },
          { key: 'shops', label: 'Shop commission', value: f.income.shops },
          { key: 'passes', label: 'Driver passes', value: f.income.passes },
          { key: 'deluxe', label: 'Deluxe memberships', value: f.income.deluxe },
          { key: 'club', label: 'Mboa Club memberships', value: f.income.club ?? 0 },
        ]} />)}
        {ring('Where customers’ money goes', 'Split of what was paid for delivered trips and orders', <DonutChart label="Where customers' money goes" centerLabel="split" format={money} slices={[
          { key: 'drivers', label: 'Drivers (trips)', value: f.flows.drivers },
          { key: 'couriers', label: 'Couriers (errands)', value: f.flows.couriers },
          { key: 'shops', label: 'Partner shops', value: f.flows.shops },
          { key: 'goods', label: 'Goods bought at markets', value: f.flows.goods },
          { key: 'mboa', label: 'MboaExpress', value: f.flows.mboaexpress },
        ]} />)}
        {ring('Spending by line of business', `${f.lines.rides_count} trips · ${f.lines.errands_count} errands · ${f.lines.shop_orders_count} shop orders`, <DonutChart label="Spending by line of business" centerLabel="spent" format={money} slices={[
          { key: 'rides', label: 'Rides', value: f.lines.rides },
          { key: 'errands', label: 'Errands', value: f.lines.errands },
          { key: 'shop', label: 'Shop orders', value: f.lines.shop_orders },
        ]} />)}
        {ring('How customers pay', 'Rides and errands', <DonutChart label="How customers pay" centerLabel="paid" format={money}
          slices={PAY_ORDER.map((m) => ({ key: m, label: m, value: f.payments[m] ?? 0 }))} />)}
        {ring('Tips', `${f.tips.count} tips · ${money(tipsTotal)} ${currency().symbol}, 100% to drivers and couriers`, <DonutChart label="Tips" centerLabel="tips" format={money} slices={[
          { key: 'rw', label: 'Rides · wallet', value: f.tips.rides_wallet },
          { key: 'rc', label: 'Rides · cash', value: f.tips.rides_cash },
          { key: 'ew', label: 'Errands · wallet', value: f.tips.errands_wallet },
          { key: 'ec', label: 'Errands · cash', value: f.tips.errands_cash },
        ]} />)}
        {ring('Money out', 'Payouts sent, refunds, discounts and club credit', <DonutChart label="Money out" centerLabel="out" format={money} slices={[
          { key: 'dp', label: 'Driver payouts', value: f.costs.driver_payouts },
          { key: 'pp', label: 'Partner payouts', value: f.costs.partner_payouts },
          { key: 'rf', label: 'Refunds to customers', value: f.costs.refunds },
          { key: 'dc', label: 'Promotions and discounts', value: f.costs.discounts },
          { key: 'cc', label: 'Club credit to members', value: f.costs.club_credit ?? 0 },
        ]} />)}
      </div>
      <div className="mt-5 grid gap-5 md:grid-cols-2">
        {ring('Balances held for others', 'Owed to customers, drivers and partners; keep this covered by cash', <DonutChart label="Balances held for others" centerLabel="held" format={money} slices={[
          { key: 'cw', label: 'Customer wallets', value: f.held.customer_wallets },
          { key: 'dw', label: 'Driver wallets', value: f.held.driver_wallets },
          { key: 'pb', label: 'Partner balances', value: f.held.partner_balances },
          { key: 'gw', label: 'Gifts waiting for sign-up', value: f.held.gifts_waiting },
        ]} />)}
        {ring('Money in: top-ups', 'Wallet and gift top-ups received, by channel', <DonutChart label="Top-ups by channel" centerLabel="topped up" format={money}
          slices={['MTN MoMo', 'Orange Money', 'Card'].map((m) => ({ key: m, label: m, value: f.topups[m] ?? 0 }))} />)}
      </div>
    </section>
  );
}

interface Analytics {
  days: number;
  kpis: Record<string, number>;
  previous: Record<string, number>;
  daily: { day: string; trips: number; gross: number; commission: number; cancelled: number }[];
  by_service: { service: string; label: string; trips: number; gross: number }[];
  by_hour: number[];
  by_payment: { method: string; trips: number; gross: number }[];
  top_drivers: { id: string; name: string; trips: number; gross: number; rating: number | null }[];
  cancel_reasons: { reason: string; count: number }[];
}
interface Insight { title: string; detail: string; action: string; tone: 'good' | 'watch' | 'risk' }

const short = (d: string) => new Date(d).toLocaleDateString([], { day: '2-digit', month: 'short' });

export function AdminAnalytics() {
  const [days, setDays] = useState(30);
  const [a, setA] = useState<Analytics | null>(null);
  const [error, setError] = useState('');
  const [metric, setMetric] = useState<'gross' | 'commission' | 'trips'>('gross');
  const [showTable, setShowTable] = useState(false);
  const [ai, setAi] = useState<{ insights: Insight[]; model: string } | null>(null);
  const [aiBusy, setAiBusy] = useState(false);

  useEffect(() => {
    setA(null); setError('');
    supabase.rpc('admin_analytics', { p_days: days }).then(({ data, error: err }) => {
      if (err) setError('Analytics are unavailable. Run "MboaExpress: Update" if this persists.');
      else setA(data as Analytics);
    });
  }, [days]);

  const askAi = useCallback(async () => {
    setAiBusy(true);
    const { data, error: err } = await supabase.functions.invoke('admin-insights', { body: { days, lang: language() } });
    setAiBusy(false);
    setAi(err ? { insights: [{ title: 'Insights unavailable', detail: 'The assistant could not run.', action: 'Check that the functions are running.', tone: 'watch' }], model: 'none' } : data as { insights: Insight[]; model: string });
  }, [days]);
  useEffect(() => { setAi(null); }, [days]);

  const series = useMemo(() => (a?.daily ?? []).map((d) => ({ label: short(d.day), hint: new Date(d.day).toLocaleDateString([], { weekday: 'short', day: '2-digit', month: 'short' }), value: d[metric] })), [a, metric]);

  if (error) return <><PageHeader title="Analytics" subtitle="Business performance." /><Card className="p-6 text-sm text-[#B91C1C]">{error}</Card></>;
  if (!a) return <Spinner />;
  const k = a.kpis, p = a.previous;
  const delta = (cur: number, prev: number) => (prev ? Math.round(((cur - prev) / prev) * 100) : null);
  const completion = k.requests ? Math.round((k.completed / k.requests) * 100) : 0;
  const prevCompletion = p.requests ? Math.round((p.completed / p.requests) * 100) : 0;
  const tiles = [
    { label: 'Gross fares', value: formatXaf(k.gross), d: delta(k.gross, p.gross) },
    { label: 'Commission earned', value: formatXaf(k.commission), d: delta(k.commission, p.commission) },
    { label: 'Completed trips', value: String(k.completed), d: delta(k.completed, p.completed) },
    { label: 'Completion rate', value: `${completion}%`, d: prevCompletion ? completion - prevCompletion : null, pts: true },
    { label: 'Active passengers', value: String(k.passengers), d: delta(k.passengers, p.passengers) },
    { label: 'New sign-ups', value: String(k.new_users), d: delta(k.new_users, p.new_users) },
  ];
  const peak = a.by_hour.indexOf(Math.max(...a.by_hour));

  return (
    <>
      <PageHeader title="Analytics" subtitle="Performance, demand and revenue, with an AI assistant to read them." action={
        <div className="flex rounded-xl border border-[#E2E8F0] bg-white p-1">{[7, 30, 90].map((n) => <button key={n} onClick={() => setDays(n)} className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${days === n ? 'bg-[#0F172A] text-white' : 'text-[#475569]'}`}>{n} days</button>)}</div>
      } />

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-6">
        {tiles.map((t) => (
          <Card key={t.label} className="p-4">
            <p className="text-[12px] text-[#5B6B82]">{t.label}</p>
            <p className="mt-1 truncate font-display text-xl font-bold">{t.value}</p>
            {t.d !== null ? <p className={`mt-0.5 flex items-center gap-1 text-[12px] font-semibold ${t.d >= 0 ? 'text-[#047857]' : 'text-[#B91C1C]'}`}>{t.d >= 0 ? <TrendingUp size={12} /> : <TrendingDown size={12} />}{t.d >= 0 ? '+' : ''}{t.d}{t.pts ? ' pts' : '%'} <span className="font-normal text-[#5B6B82]">vs previous {days} d</span></p> : <p className="mt-0.5 text-[12px] text-[#5B6B82]">No earlier data</p>}
          </Card>
        ))}
      </div>

      <div className="mb-5 grid gap-5 xl:grid-cols-[2fr_1fr]">
        <Card className="p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div><p className="text-sm font-semibold">{metric === 'gross' ? 'Gross fares per day' : metric === 'commission' ? 'Commission per day' : 'Completed trips per day'}</p><p className="text-[12px] text-[#5B6B82]">Hover a day for its value</p></div>
            <div className="flex flex-wrap gap-1.5">
              {([['gross', 'Fares'], ['commission', 'Commission'], ['trips', 'Trips']] as const).map(([m, t]) => <button key={m} onClick={() => setMetric(m)} className={`rounded-full px-3 py-1 text-[12px] font-semibold ${metric === m ? 'bg-[#047857] text-white' : 'bg-[#F1F5F9] text-[#475569]'}`}>{t}</button>)}
              <button onClick={() => setShowTable((v) => !v)} className="rounded-full bg-[#F1F5F9] px-3 py-1 text-[12px] font-semibold text-[#475569]">{showTable ? 'Chart' : 'Table'}</button>
            </div>
          </div>
          {showTable ? (
            <div className="max-h-64 overflow-y-auto text-xs"><table className="w-full"><thead className="sticky top-0 bg-white text-left text-[#5B6B82]"><tr><th className="py-1.5">Day</th><th>Trips</th><th>Fares</th><th>Commission</th><th>Cancelled</th></tr></thead>
              <tbody>{a.daily.map((d) => <tr key={d.day} className="border-t border-[#F1F5F9]"><td className="py-1.5">{short(d.day)}</td><td>{d.trips}</td><td>{formatXaf(d.gross)}</td><td>{formatXaf(d.commission)}</td><td>{d.cancelled}</td></tr>)}</tbody></table></div>
          ) : metric === 'trips' ? <BarChart data={series} label="Completed trips per day" /> : <LineChart data={series} label={metric === 'gross' ? 'Gross fares per day' : 'Commission per day'} format={(v) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(Math.round(v)))} />}
        </Card>

        <Card className="flex flex-col p-5">
          <div className="flex items-start justify-between gap-2">
            <div><p className="flex items-center gap-2 text-sm font-semibold"><Bot size={16} className="text-[#047857]" /> AI insights</p><p className="text-[12px] text-[#5B6B82]">Reads the aggregated numbers above (no personal data).</p></div>
            <button onClick={askAi} disabled={aiBusy} className="flex items-center gap-1.5 rounded-xl bg-[#0F172A] px-3 py-1.5 text-[12px] font-semibold text-white disabled:opacity-60">{aiBusy ? <RefreshCw size={12} className="animate-spin" /> : <Sparkles size={12} className="text-[#FACC15]" />}{ai ? 'Refresh' : 'Analyse'}</button>
          </div>
          {!ai ? (
            <div className="mt-4 flex flex-1 flex-col items-center justify-center rounded-2xl bg-[#F8FAFC] p-5 text-center text-xs text-[#5B6B82]"><BarChart3 size={22} className="mb-2 text-[#5B6B82]" /><span>{`Ask the assistant what changed in the last ${days} days and what to do about it.`}</span></div>
          ) : (
            <ul className="mt-4 space-y-2.5">
              {ai.insights.map((i) => (
                <li key={i.title} className={`rounded-2xl p-3 ring-1 ${i.tone === 'good' ? 'bg-[#F0FDF4] ring-[#BBF7D0]' : i.tone === 'risk' ? 'bg-[#FEF2F2] ring-[#FECACA]' : 'bg-[#FFFBEB] ring-[#FDE68A]'}`}>
                  <p className="text-xs font-semibold text-[#0F172A]">{i.tone === 'good' ? '▲ ' : i.tone === 'risk' ? '● ' : '◆ '}{i.title}</p>
                  {i.detail && <p className="mt-0.5 text-[12px] text-[#475569]">{i.detail}</p>}
                  <p className="mt-1 text-[12px] font-semibold text-[#047857]">→ {i.action}</p>
                </li>
              ))}
              <li className="text-[11px] text-[#5B6B82]">{ai.model === 'rules' ? 'Rule-based analysis (add an Anthropic API key for the AI assistant).' : ai.model === 'none' ? '' : `Written by AI (${ai.model}). Check before acting.`}</li>
            </ul>
          )}
        </Card>
      </div>

      <FinancePanel days={days} />

      <div className="mb-5 grid gap-5 lg:grid-cols-3">
        <Card className="p-5 lg:col-span-2">
          <p className="text-sm font-semibold">Demand by hour (Douala time)</p>
          <p className="mb-2 text-[12px] text-[#5B6B82]">All requests · peak at {String(peak).padStart(2, '0')}:00</p>
          <BarChart data={a.by_hour.map((v, h) => ({ label: `${h}h`, hint: `${String(h).padStart(2, '0')}:00–${String(h).padStart(2, '0')}:59`, value: v }))} label="Requests by hour of day" highlightMax height={160} />
        </Card>
        <Card className="p-5">
          <p className="text-sm font-semibold">Right now</p>
          <ul className="mt-3 space-y-2.5 text-sm">
            <li className="flex justify-between"><span className="text-[#5B6B82]">Drivers online</span><strong>{k.active_drivers_now}</strong></li>
            <li className="flex justify-between"><span className="text-[#5B6B82]">Open SOS alerts</span><strong className={k.open_sos ? 'text-[#B91C1C]' : ''}>{k.open_sos}</strong></li>
            <li className="flex justify-between"><span className="text-[#5B6B82]">Open complaints</span><strong>{k.open_complaints}</strong></li>
            <li className="flex justify-between"><span className="text-[#5B6B82]">Tips to drivers ({days} d)</span><strong>{formatXaf(k.tips)}</strong></li>
            <li className="flex justify-between"><span className="text-[#5B6B82]">Cancelled requests</span><strong>{k.cancelled}</strong></li>
          </ul>
          {a.cancel_reasons.length > 0 && <><p className="mt-4 text-[12px] font-semibold uppercase tracking-wider text-[#5B6B82]">Why trips are cancelled</p><ul className="mt-1.5 space-y-1 text-xs">{a.cancel_reasons.map((c) => <li key={c.reason} className="flex justify-between"><span className="capitalize">{c.reason.replace(/_/g, ' ')}</span><span className="text-[#5B6B82]">{c.count}</span></li>)}</ul></>}
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="p-5 lg:col-span-2"><p className="text-sm font-semibold">Trip fares by service</p><p className="mb-3 text-[12px] text-[#5B6B82]">Completed trips in the period</p>
          <DonutChart label="Trip fares by service" centerLabel="fares" format={money} slices={[...a.by_service].sort((x, y) => x.label.localeCompare(y.label)).map((x) => ({ key: x.label, label: `${x.label} · ${x.trips} trips`, value: x.gross }))} />
        </Card>
        <Card className="p-5">
          <p className="mb-3 text-sm font-semibold">Top drivers</p>
          {a.top_drivers.length === 0 ? <p className="text-xs text-[#5B6B82]">No completed trips in this period.</p> : (
            <ol className="space-y-2.5">{a.top_drivers.map((d, i) => <li key={d.id} className="flex items-center gap-3 text-xs"><span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#0F172A] text-[11px] font-bold text-[#FACC15]">{i + 1}</span><span className="min-w-0 flex-1 truncate font-semibold">{d.name}</span><span className="text-[#5B6B82]">{d.trips} trips</span><span className="font-semibold">{formatXaf(d.gross)}</span></li>)}</ol>
          )}
        </Card>
      </div>
    </>
  );
}
