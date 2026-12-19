// Diaspora parcels, phase 1: partner freight forwarders register parcels that
// arrived at their Douala depot; the recipient pays and follows them; an
// MboaExpress courier delivers with a 4-digit code, or the recipient collects
// at the depot with that code. All changes go through server functions.
import { useEffect, useMemo, useState } from 'react';
import { Package, Loader2, Plus, CheckCircle2, KeyRound, MapPin, Truck, PauseCircle, PlayCircle, Undo2, Banknote, Upload, Phone, Navigation, Copy, Share2, Wallet } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { geocodeAddress } from '@/lib/geo';
import { rpc, xaf } from '@/lib/errands';
import { pollMs } from '@/lib/connectivity';
import type { Vendor } from '@/lib/partners';
import { Card, EmptyState, SectionHeader } from '@/components/ui';
import { LocationAutocomplete } from '@/components/LocationAutocomplete';
import { Logo } from '@/components/Logo';

export type ParcelStatus = 'awaiting_payment' | 'ready' | 'assigned' | 'out_for_delivery' | 'delivered' | 'collected' | 'held' | 'returned' | 'cancelled';
export interface Parcel {
  id: string; ref: string; forwarder_id: string; forwarder_ref: string | null; sender_name: string; sender_country: string | null;
  recipient_name: string; recipient_phone: string; recipient_user_id: string | null; delivery_mode: 'home' | 'pickup';
  address: string | null; address_note: string | null; description: string; pieces: number; weight_kg: number; declared_value: number;
  duties_amount: number; delivery_fee: number; service_fee: number; payment_status: 'due' | 'paid' | 'prepaid' | 'paid_at_counter';
  status: ParcelStatus; hold_reason: string | null; courier_id: string | null; arrived_at: string | null; delivered_at: string | null;
  track_token: string; created_at: string;
}

export const PARCEL_STATUS: Record<ParcelStatus, string> = {
  awaiting_payment: 'Waiting for payment', ready: 'Ready', assigned: 'Courier on the way to the depot', out_for_delivery: 'Out for delivery',
  delivered: 'Delivered', collected: 'Collected at the depot', held: 'Held', returned: 'Returned', cancelled: 'Cancelled',
};
const TONE: Record<ParcelStatus, string> = {
  awaiting_payment: 'bg-[#FEF3C7] text-[#92400E]', ready: 'bg-[#E0F2FE] text-[#075985]', assigned: 'bg-[#EDE9FE] text-[#5B21B6]', out_for_delivery: 'bg-[#EDE9FE] text-[#5B21B6]',
  delivered: 'bg-[#DCFCE7] text-[#166534]', collected: 'bg-[#DCFCE7] text-[#166534]', held: 'bg-[#FEE2E2] text-[#991B1B]', returned: 'bg-[#F1F5F9] text-[#475569]', cancelled: 'bg-[#F1F5F9] text-[#475569]',
};
export const amountDue = (p: Pick<Parcel, 'payment_status' | 'duties_amount' | 'delivery_fee' | 'service_fee'>) =>
  p.payment_status === 'due' ? p.duties_amount + p.delivery_fee + p.service_fee : 0;

const primary = 'flex items-center justify-center gap-2 rounded-xl bg-[#047857] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#065F46] disabled:opacity-50';
const ghost = 'flex items-center justify-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC] disabled:opacity-50';
const field = 'w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 text-sm outline-none transition focus:border-[#047857] focus:bg-white';
const label = 'mb-1.5 block text-[11px] font-semibold uppercase tracking-wide text-[#64748B]';

function StatusPill({ s }: { s: ParcelStatus }) {
  return <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${TONE[s]}`}>{PARCEL_STATUS[s]}</span>;
}

type CodeResult = { status: string; remaining?: number; retry_in_s?: number } | null;
function codeMessage(r: CodeResult): string | null {
  if (r?.status === 'wrong_code') return `Wrong code. ${r.remaining} ${r.remaining === 1 ? 'try' : 'tries'} left. Check you have the right person.`;
  if (r?.status === 'locked') return `Too many wrong codes. Try again in ${Math.ceil((r.retry_in_s ?? 600) / 60)} min. Support has been told.`;
  return null;
}

// ---------------------------------------------------------------------------
// Forwarder: register arrivals, follow them, hand over, counter pick-up
// ---------------------------------------------------------------------------
const EMPTY = { recipient_name: '', recipient_phone: '', sender_name: '', sender_country: 'France', description: '', weight_kg: '', pieces: '1', declared_value: '', duties_amount: '', delivery_mode: 'home' as 'home' | 'pickup', address: '', address_note: '', forwarder_ref: '', prepaid: false };

export function ForwarderParcels({ vendor }: { vendor: Vendor }) {
  const [list, setList] = useState<Parcel[]>([]);
  const [filter, setFilter] = useState<'open' | 'done' | 'all'>('open');
  const [adding, setAdding] = useState<'one' | 'list' | null>(null);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const load = () => supabase.from('parcel_shipments').select('*').eq('forwarder_id', vendor.id).order('created_at', { ascending: false }).limit(200)
    .then(({ data }) => setList((data as Parcel[]) ?? []));
  useEffect(() => {
    load();
    const t = window.setInterval(load, pollMs(30_000));
    return () => window.clearInterval(t);
  }, [vendor.id]);
  const shown = list.filter((p) => filter === 'all' || (filter === 'open' ? !['delivered', 'collected', 'returned', 'cancelled'].includes(p.status) : ['delivered', 'collected', 'returned', 'cancelled'].includes(p.status)));
  const counts = useMemo(() => ({
    due: list.filter((p) => p.status === 'awaiting_payment').length,
    ready: list.filter((p) => p.status === 'ready').length,
    courier: list.filter((p) => p.status === 'assigned').length,
  }), [list]);

  if (vendor.status !== 'active') return <Card className="p-6 text-sm text-[#475569]">You can register parcels once your partner account is active.</Card>;
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        {[['Waiting for payment', counts.due], ['Ready (delivery or pick-up)', counts.ready], ['Courier coming to collect', counts.courier]].map(([l, n]) => (
          <Card key={l as string} className="p-4"><p className="text-xs text-[#64748B]">{l}</p><p className="mt-1 font-display text-2xl font-bold">{n}</p></Card>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={() => { setAdding(adding === 'one' ? null : 'one'); setMsg(null); }} className={primary}><Plus size={15} /> Register a parcel</button>
        <button onClick={() => { setAdding(adding === 'list' ? null : 'list'); setMsg(null); }} className={ghost}><Upload size={14} /> Paste a list</button>
        <span className="ml-auto inline-flex gap-1 rounded-xl bg-[#F1F5F9] p-1 text-xs font-semibold">
          {(['open', 'done', 'all'] as const).map((k) => <button key={k} onClick={() => setFilter(k)} aria-pressed={filter === k} className={`rounded-lg px-3 py-1.5 ${filter === k ? 'bg-white shadow-sm' : 'text-[#64748B]'}`}>{k === 'open' ? 'In progress' : k === 'done' ? 'Finished' : 'All'}</button>)}
        </span>
      </div>
      {msg && <p role="status" className={`rounded-xl px-3 py-2 text-xs font-semibold ${msg.tone === 'ok' ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#FEF2F2] text-[#B91C1C]'}`}>{msg.text}</p>}
      {adding === 'one' && <RegisterParcel vendor={vendor} onDone={(text) => { setAdding(null); setMsg({ tone: 'ok', text }); load(); }} />}
      {adding === 'list' && <RegisterList vendor={vendor} onDone={(text, tone) => { setMsg({ tone, text }); load(); }} />}
      {shown.length === 0 ? <EmptyState icon={<Package size={22} />} title="No parcels here" subtitle="Register each parcel when it arrives at your depot. The recipient gets an SMS with the amount to pay and a tracking link." />
        : <div className="space-y-2">{shown.map((p) => <ForwarderRow key={p.id} p={p} onChange={load} />)}</div>}
      <p className="text-[11px] text-[#94A3B8]">Only register parcels that passed your security screening and customs. Forbidden: weapons, drugs, currency, dangerous goods (aerosols, loose lithium batteries, flammables). The recipient's phone and address are used only for this delivery.</p>
    </div>
  );
}

function RegisterParcel({ vendor, onDone }: { vendor: Vendor; onDone: (text: string) => void }) {
  const [f, setF] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value } as typeof EMPTY);
  const submit = async () => {
    setBusy(true); setError('');
    try {
      const at = f.delivery_mode === 'home' && f.address ? await geocodeAddress(f.address) : null;
      const r = await rpc<{ ref: string; amount_due: number; status: string }>('forwarder_register_parcel', {
        p_vendor: vendor.id, p: { ...f, lat: at?.lat ?? null, lng: at?.lng ?? null, weight_kg: f.weight_kg.replace(',', '.') },
      });
      onDone(`Parcel ${r.ref} registered. ${r.amount_due > 0 ? `The recipient was texted the amount to pay: ${xaf(r.amount_due)}.` : 'Already paid: it is offered to couriers now.'}`);
    } catch (x) { setError(x instanceof Error ? x.message : String(x)); } finally { setBusy(false); }
  };
  return (
    <Card className="p-5">
      <SectionHeader title="Register a parcel that arrived" subtitle="The recipient is texted at once. Fees are worked out from the distance and weight." />
      <div className="grid gap-3 sm:grid-cols-2">
        <label><span className={label}>Recipient's name *</span><input value={f.recipient_name} onChange={set('recipient_name')} className={field} /></label>
        <label><span className={label}>Recipient's phone *</span><input value={f.recipient_phone} onChange={set('recipient_phone')} inputMode="tel" placeholder="6 90 00 00 00" className={field} /></label>
        <label><span className={label}>Sender's name *</span><input value={f.sender_name} onChange={set('sender_name')} className={field} /></label>
        <label><span className={label}>Sent from</span><input value={f.sender_country} onChange={set('sender_country')} className={field} /></label>
        <label className="sm:col-span-2"><span className={label}>Contents *</span><input value={f.description} onChange={set('description')} placeholder="e.g. clothes, shoes, school books" className={field} /></label>
        <label><span className={label}>Weight (kg) *</span><input value={f.weight_kg} onChange={set('weight_kg')} inputMode="decimal" className={field} /></label>
        <label><span className={label}>Pieces</span><input value={f.pieces} onChange={set('pieces')} inputMode="numeric" className={field} /></label>
        <label><span className={label}>Declared value (FCFA)</span><input value={f.declared_value} onChange={set('declared_value')} inputMode="numeric" className={field} /></label>
        <label><span className={label}>Duties to collect (FCFA)</span><input value={f.duties_amount} onChange={set('duties_amount')} inputMode="numeric" placeholder="0 if none or already paid" className={field} /></label>
        <label><span className={label}>Your reference (air waybill…)</span><input value={f.forwarder_ref} onChange={set('forwarder_ref')} className={field} /></label>
        <label><span className={label}>Delivery</span>
          <select value={f.delivery_mode} onChange={set('delivery_mode')} className={field}><option value="home">Home delivery by MboaExpress</option><option value="pickup">Pick-up at our depot</option></select>
        </label>
        {f.delivery_mode === 'home' && (
          <div className="sm:col-span-2">
            <LocationAutocomplete label="Delivery address *" value={f.address} onChange={(v) => setF({ ...f, address: v })} placeholder="Neighbourhood or landmark" />
            <input value={f.address_note} onChange={set('address_note')} placeholder="Directions (gate colour, floor, next to…)" className={`${field} mt-2`} />
          </div>
        )}
        <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={f.prepaid} onChange={(e) => setF({ ...f, prepaid: e.target.checked })} /> The sender already paid everything to us (you then owe MboaExpress the delivery and service fees)</label>
      </div>
      {error && <p role="alert" className="mt-3 rounded-xl bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#B91C1C]">{error}</p>}
      <button onClick={submit} disabled={busy} className={`${primary} mt-4`}>{busy ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />} Register and text the recipient</button>
    </Card>
  );
}

const LIST_HELP = 'One parcel per line, separated by ; — name; phone; sender; contents; weight kg; duties FCFA; home or pickup; address';
function RegisterList({ vendor, onDone }: { vendor: Vendor; onDone: (text: string, tone: 'ok' | 'error') => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<{ row: number; ok: boolean; ref?: string; error?: string }[]>([]);
  const rows = text.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const [recipient_name, recipient_phone, sender_name, description, weight_kg, duties_amount, mode, ...addr] = l.split(';').map((x) => x.trim());
    return { recipient_name, recipient_phone, sender_name, description, weight_kg: (weight_kg ?? '').replace(',', '.'), duties_amount, delivery_mode: /^p/i.test(mode ?? '') ? 'pickup' : 'home', address: addr.join(';') };
  });
  const submit = async () => {
    setBusy(true);
    try {
      const r = await rpc<{ row: number; ok: boolean; ref?: string; error?: string }[]>('forwarder_register_parcels', { p_vendor: vendor.id, p_rows: rows });
      setResults(r);
      const ok = r.filter((x) => x.ok).length;
      onDone(`${ok} of ${r.length} parcels registered.${ok < r.length ? ' Fix the lines marked below and paste them again.' : ''}`, ok === r.length ? 'ok' : 'error');
      if (ok === r.length) setText('');
    } catch (x) { onDone(x instanceof Error ? x.message : String(x), 'error'); } finally { setBusy(false); }
  };
  return (
    <Card className="p-5">
      <SectionHeader title="Paste a list (manifest)" subtitle={LIST_HELP} />
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={6} placeholder={'Marie Ngo; 690000001; Paul Ngo; clothes; 8; 5000; home; Akwa, Douala\nJean Eto; 677000002; Rose; books; 3; 0; pickup'} className={`${field} font-mono text-xs`} />
      <p className="mt-1 text-[11px] text-[#64748B]">{rows.length} line{rows.length === 1 ? '' : 's'} · up to 200 at a time. Addresses are placed on the map by neighbourhood name.</p>
      {results.some((r) => !r.ok) && <ul className="mt-2 space-y-1 text-xs text-[#B91C1C]">{results.filter((r) => !r.ok).map((r) => <li key={r.row}>Line {r.row}: {r.error}</li>)}</ul>}
      <button onClick={submit} disabled={busy || rows.length === 0} className={`${primary} mt-3`}>{busy ? <Loader2 size={15} className="animate-spin" /> : <Upload size={15} />} Register {rows.length} parcel{rows.length === 1 ? '' : 's'}</button>
    </Card>
  );
}

function ForwarderRow({ p, onChange }: { p: Parcel; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [code, setCode] = useState('');
  const [courier, setCourier] = useState<string | null>(null);
  useEffect(() => {
    if (!p.courier_id) return;
    supabase.from('profiles').select('full_name, vehicle_plate').eq('id', p.courier_id).maybeSingle()
      .then(({ data }) => { const d = data as { full_name: string | null; vehicle_plate: string | null } | null; setCourier(d ? `${d.full_name ?? 'Courier'}${d.vehicle_plate ? ` · ${d.vehicle_plate}` : ''}` : 'MboaExpress courier'); });
  }, [p.courier_id]);
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await fn(); onChange(); } catch (x) { setError(x instanceof Error ? x.message : String(x)); } finally { setBusy(false); }
  };
  const update = (action: string, value?: string) => act(() => rpc('forwarder_update_parcel', { p_shipment: p.id, p_action: action, p_value: value ?? null }));
  const due = amountDue(p);
  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold">{p.ref}{p.forwarder_ref ? <span className="font-normal text-[#64748B]"> · {p.forwarder_ref}</span> : null}</p>
          <p className="text-xs text-[#64748B]">{p.recipient_name} · {p.recipient_phone} · {p.delivery_mode === 'home' ? (p.address ?? '').split(',')[0] : 'Pick-up at the depot'}</p>
          <p className="text-xs text-[#64748B]">From {p.sender_name}{p.sender_country ? ` (${p.sender_country})` : ''} · {p.description} · {p.weight_kg} kg</p>
        </div>
        <StatusPill s={p.status} />
      </div>
      <p className="mt-2 text-xs text-[#475569]">Duties {xaf(p.duties_amount)} · delivery {xaf(p.delivery_fee)} · service {xaf(p.service_fee)} · {due > 0 ? <span className="font-semibold text-[#92400E]">to pay {xaf(due)}</span> : p.payment_status === 'paid' ? 'paid in the app' : p.payment_status === 'prepaid' ? 'prepaid by the sender' : 'paid at your counter'}</p>
      {p.hold_reason && p.status === 'held' && <p className="mt-1 text-xs text-[#991B1B]">Held: {p.hold_reason}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {p.status === 'awaiting_payment' && <>
          <button disabled={busy} onClick={() => { const v = window.prompt('Duties to collect (FCFA)', String(p.duties_amount)); if (v != null) update('set_duties', v); }} className={ghost}>Change duties</button>
          <button disabled={busy} onClick={() => { if (window.confirm(`Mark ${xaf(due)} as paid at your counter? You then owe MboaExpress ${xaf(p.delivery_fee + p.service_fee)}.`)) update('paid_at_counter'); }} className={ghost}><Banknote size={13} /> Paid at our counter</button>
        </>}
        {['awaiting_payment', 'ready'].includes(p.status) && <button disabled={busy} onClick={() => { const v = window.prompt('Why is the parcel held? (sent to the recipient)'); if (v) update('hold', v); }} className={ghost}><PauseCircle size={13} /> Hold</button>}
        {p.status === 'held' && <button disabled={busy} onClick={() => update('release')} className={ghost}><PlayCircle size={13} /> Release</button>}
        {['awaiting_payment', 'ready', 'held'].includes(p.status) && p.payment_status !== 'paid' && <button disabled={busy} onClick={() => { const v = window.prompt('Return to sender: reason'); if (v != null) update('return', v); }} className={ghost}><Undo2 size={13} /> Return</button>}
        {p.status === 'assigned' && (
          <div className="flex w-full flex-wrap items-center gap-2 rounded-xl bg-[#F5F3FF] p-3">
            <p className="flex-1 text-xs text-[#5B21B6]">Courier: <span className="font-semibold">{courier ?? '…'}</span>. Check the name and plate before handing over.</p>
            <button disabled={busy} onClick={() => act(() => rpc('forwarder_handover', { p_shipment: p.id }))} className={primary}><Truck size={15} /> Handed to the courier</button>
          </div>
        )}
        {p.status === 'ready' && p.delivery_mode === 'pickup' && (
          <div className="flex w-full flex-wrap items-center gap-2 rounded-xl bg-[#F0F9FF] p-3">
            <span className="text-xs text-[#075985]">At the counter, ask for the recipient's 4-digit code:</span>
            <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" placeholder="Code" aria-label="Pick-up code" className="w-24 rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-center font-display font-bold tracking-[0.3em]" />
            <button disabled={busy || code.length !== 4} onClick={() => act(async () => { const r = await rpc<CodeResult>('forwarder_collect', { p_shipment: p.id, p_code: code }); setCode(''); const m = codeMessage(r); if (m) throw new Error(m); })} className={primary}><KeyRound size={15} /> Hand over</button>
          </div>
        )}
      </div>
      {error && <p role="alert" className="mt-2 rounded-xl bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#B91C1C]">{error}</p>}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Recipient: parcels for me
// ---------------------------------------------------------------------------
export function MyParcels() {
  const { profile, refreshProfile } = useAuth();
  const [list, setList] = useState<Parcel[]>([]);
  const load = () => supabase.from('parcel_shipments').select('*').eq('recipient_user_id', profile?.id ?? '').order('created_at', { ascending: false }).limit(20)
    .then(({ data }) => setList((data as Parcel[]) ?? []));
  useEffect(() => {
    if (!profile?.id) return;
    supabase.rpc('claim_my_parcels').then(() => load());
    const t = window.setInterval(load, pollMs(20_000));
    return () => window.clearInterval(t);
  }, [profile?.id]);
  const active = list.filter((p) => !['delivered', 'collected', 'returned', 'cancelled'].includes(p.status) || (p.delivered_at && Date.now() - new Date(p.delivered_at).getTime() < 3 * 86400_000));
  if (active.length === 0) return null;
  return (
    <Card className="mb-5 p-5">
      <SectionHeader title="Parcels from abroad" subtitle="Sent to you through a partner freight forwarder" />
      <div className="space-y-3">{active.map((p) => <MyParcel key={p.id} p={p} onChange={() => { load(); refreshProfile(); }} />)}</div>
    </Card>
  );
}

function MyParcel({ p, onChange }: { p: Parcel; onChange: () => void }) {
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!['ready', 'assigned', 'out_for_delivery'].includes(p.status)) { setCode(null); return; }
    supabase.from('parcel_codes').select('code').eq('shipment_id', p.id).maybeSingle().then(({ data }) => setCode((data as { code: string } | null)?.code ?? null));
  }, [p.id, p.status, p.courier_id]);
  const due = amountDue(p);
  const atDoor = p.status === 'out_for_delivery' && Boolean(p.arrived_at);
  useEffect(() => { if (atDoor) navigator.vibrate?.([200, 100, 200]); }, [atDoor]);
  const pay = async () => {
    setBusy(true); setError('');
    try { await rpc('pay_parcel', { p_shipment: p.id }); onChange(); } catch (x) { setError(x instanceof Error ? x.message : String(x)); } finally { setBusy(false); }
  };
  const trackUrl = `${window.location.origin}/?parcel=${p.track_token}`;
  return (
    <div className="rounded-2xl border border-[#E2E8F0] p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm font-semibold">{p.ref} · from {p.sender_name.split(' ')[0]}{p.sender_country ? ` (${p.sender_country})` : ''}</p>
          <p className="text-xs text-[#64748B]">{p.description} · {p.weight_kg} kg · {p.delivery_mode === 'home' ? `delivery to ${(p.address ?? '').split(',')[0]}` : 'pick-up at the depot'}</p>
        </div>
        <StatusPill s={p.status} />
      </div>
      {atDoor && code && (
        <div role="alertdialog" aria-label="Your courier is at the door" className="mt-3 rounded-xl border-2 border-[#047857] bg-[#ECFDF5] p-3 text-center">
          <p className="text-sm font-semibold text-[#065F46]">Your courier is at the door</p>
          <p className="text-xs text-[#047857]">Check the parcel, then give this code.</p>
          <p className="mt-1 font-display text-3xl font-bold tracking-[0.4em]">{code}</p>
        </div>
      )}
      {!atDoor && code && (
        <p className="mt-3 flex items-center gap-2 rounded-xl bg-[#0F172A] px-3 py-2 text-white"><KeyRound size={15} className="text-[#FACC15]" /><span className="flex-1 text-xs text-white/70">{p.delivery_mode === 'pickup' ? 'Pick-up code: give it at the counter' : 'Delivery code: give it to the courier at the door only'}</span><span className="font-display text-xl font-bold tracking-[0.3em]">{code}</span></p>
      )}
      {p.status === 'held' && p.hold_reason && <p className="mt-2 text-xs text-[#991B1B]">Held: {p.hold_reason}</p>}
      {due > 0 && p.status === 'awaiting_payment' && (
        <div className="mt-3 rounded-xl bg-[#FFFBEB] p-3">
          <p className="text-xs text-[#92400E]">Duties {xaf(p.duties_amount)} · delivery {xaf(p.delivery_fee)} · service {xaf(p.service_fee)}</p>
          <button onClick={pay} disabled={busy} className={`${primary} mt-2 w-full`}>{busy ? <Loader2 size={15} className="animate-spin" /> : <Wallet size={15} />} Pay {xaf(due)} from my wallet</button>
          <p className="mt-1 text-[11px] text-[#92400E]">Top up by mobile money in Wallet, or ask family abroad to send you a top-up. You can also pay at the forwarder's counter.</p>
        </div>
      )}
      <button onClick={async () => { if (navigator.share) await navigator.share({ text: `Suivi du colis ${p.ref} : ${trackUrl}` }).catch(() => null); else { await navigator.clipboard.writeText(trackUrl); setCopied(true); } }} className={`${ghost} mt-3`}>
        {copied ? <><Copy size={13} /> Link copied</> : <><Share2 size={13} /> Share the tracking link</>}
      </button>
      {error && <p role="alert" className="mt-2 rounded-xl bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#B91C1C]">{error}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Courier: open parcel jobs and the current one
// ---------------------------------------------------------------------------
interface OpenJob { id: string; ref: string; forwarder: string; depot: string; area: string; distance_km: number | null; weight_kg: number; pieces: number; earning: number }
interface MyJob {
  id: string; ref: string; status: 'assigned' | 'out_for_delivery'; recipient_name: string; recipient_phone: string; address: string | null; lat: number | null; lng: number | null;
  address_note: string | null; pieces: number; weight_kg: number; description: string; arrived_at: string | null; earning: number;
  forwarder: string; depot: string; depot_lat: number | null; depot_lng: number | null; depot_phone: string;
}

export function CourierParcels({ busyWithErrand }: { busyWithErrand: boolean }) {
  const [jobs, setJobs] = useState<OpenJob[]>([]);
  const [mine, setMine] = useState<MyJob | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [code, setCode] = useState('');
  const load = () => {
    supabase.rpc('my_parcel_job').then(({ data }) => setMine((data as MyJob | null) ?? null));
    supabase.rpc('parcel_open_jobs').then(({ data }) => setJobs((data as OpenJob[]) ?? []));
  };
  useEffect(() => {
    load();
    const t = window.setInterval(load, pollMs(20_000));
    return () => window.clearInterval(t);
  }, []);
  const act = async (what: string, fn: () => Promise<unknown>) => {
    setBusy(what); setError('');
    try { await fn(); load(); } catch (x) { setError(x instanceof Error ? x.message : String(x)); } finally { setBusy(null); }
  };
  const maps = (lat: number | null, lng: number | null, text: string | null) => (lat != null && lng != null ? `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}` : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(text ?? '')}`);

  if (mine) return (
    <Card className="mb-5 p-5">
      <SectionHeader title={`Parcel ${mine.ref}`} subtitle={mine.status === 'assigned' ? `Collect it at ${mine.forwarder}` : `Deliver to ${mine.recipient_name.split(' ')[0]}`} />
      <p className="text-xs text-[#64748B]">{mine.pieces} piece{mine.pieces > 1 ? 's' : ''} · {mine.weight_kg} kg · {mine.description} · you earn {xaf(mine.earning)}</p>
      {mine.status === 'assigned' && (
        <div className="mt-3 space-y-2">
          <p className="rounded-xl bg-[#F5F3FF] px-3 py-2.5 text-sm text-[#5B21B6]">Go to the depot: {mine.depot}. The forwarder checks your name and plate, then confirms the handover in their app.</p>
          <div className="grid grid-cols-2 gap-2">
            <a href={maps(mine.depot_lat, mine.depot_lng, mine.depot)} target="_blank" rel="noreferrer" className={ghost}><Navigation size={13} /> Directions</a>
            <a href={`tel:${mine.depot_phone}`} className={ghost}><Phone size={13} /> Call the depot</a>
          </div>
          <button disabled={Boolean(busy)} onClick={() => { if (window.confirm('Give this parcel back? Another courier will take it.')) act('release', () => rpc('release_parcel', { p_shipment: mine.id })); }} className={`${ghost} w-full text-[#B91C1C]`}>Give it back</button>
        </div>
      )}
      {mine.status === 'out_for_delivery' && (
        <div className="mt-3 space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <a href={maps(mine.lat, mine.lng, mine.address)} target="_blank" rel="noreferrer" className={ghost}><MapPin size={13} /> {(mine.address ?? '').split(',')[0]}</a>
            <a href={`tel:${mine.recipient_phone}`} className={ghost}><Phone size={13} /> Call {mine.recipient_name.split(' ')[0]}</a>
          </div>
          {mine.address_note && <p className="text-xs text-[#64748B]">Directions: {mine.address_note}</p>}
          {!mine.arrived_at ? (
            <button disabled={Boolean(busy)} onClick={() => act('door', () => rpc('parcel_at_door', { p_shipment: mine.id }))} className={`${primary} w-full`}>{busy === 'door' ? <Loader2 size={15} className="animate-spin" /> : <MapPin size={15} />} I'm at the door (ask for the code)</button>
          ) : (
            <div className="flex gap-2">
              <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" placeholder="Code" aria-label="Delivery code" className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-3 text-center font-display text-lg font-bold tracking-[0.4em]" />
              <button disabled={Boolean(busy) || code.length !== 4} onClick={() => act('done', async () => { const r = await rpc<CodeResult>('deliver_parcel', { p_shipment: mine.id, p_code: code }); setCode(''); const m = codeMessage(r); if (m) throw new Error(m); })} className={primary}>{busy === 'done' ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />} Delivered</button>
            </div>
          )}
        </div>
      )}
      {error && <p role="alert" className="mt-3 rounded-xl bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#B91C1C]">{error}</p>}
    </Card>
  );
  if (jobs.length === 0) return null;
  return (
    <Card className="mb-5 p-5">
      <SectionHeader title="Parcels to deliver" subtitle="From partner forwarders' depots to the recipient's door. Paid on delivery with the recipient's code." />
      <div className="space-y-2">
        {jobs.map((j) => (
          <div key={j.id} className="flex flex-wrap items-center gap-3 rounded-2xl border border-[#E2E8F0] p-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#F5F3FF] text-[#6D28D9]"><Package size={18} /></span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">{j.ref} · {j.weight_kg} kg{j.pieces > 1 ? ` · ${j.pieces} pieces` : ''}</p>
              <p className="truncate text-xs text-[#64748B]">{j.forwarder} ({j.depot}) → {j.area}{j.distance_km != null ? ` · ${j.distance_km} km` : ''}</p>
            </div>
            <span className="text-sm font-semibold text-[#047857]">{xaf(j.earning)}</span>
            <button disabled={Boolean(busy) || busyWithErrand} title={busyWithErrand ? 'Finish your current errand first' : ''} onClick={() => act(j.id, () => rpc('accept_parcel', { p_shipment: j.id }))} className={primary}>{busy === j.id ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />} Accept</button>
          </div>
        ))}
      </div>
      {error && <p role="alert" className="mt-3 rounded-xl bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#B91C1C]">{error}</p>}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Public tracking page (?parcel=<token>): no phone, no code
// ---------------------------------------------------------------------------
interface PublicParcelData {
  ref: string; status: ParcelStatus; recipient: string; sender: string; sender_country: string | null; forwarder: string; depot: string; mode: 'home' | 'pickup';
  area: string; weight_kg: number; pieces: number; amount_due: number; duties: number; delivery_fee: number; service_fee: number; hold_reason: string | null;
  courier: string | null; at_door: boolean; delivered_at: string | null; events: { kind: string; at: string }[] | null;
}
const FR: Record<ParcelStatus, string> = {
  awaiting_payment: 'En attente de paiement', ready: 'Prêt', assigned: 'Un livreur va le chercher au dépôt', out_for_delivery: 'En route vers vous',
  delivered: 'Livré', collected: 'Retiré au dépôt', held: 'Retenu', returned: 'Retourné', cancelled: 'Annulé',
};
const EVENT_FR: Record<string, string> = {
  registered: 'Arrivé au dépôt à Douala', prepaid: 'Payé par l’expéditeur', paid: 'Payé dans l’app', paid_at_counter: 'Payé au guichet', duties_set: 'Montant mis à jour',
  held: 'Retenu', released: 'Libéré', assigned: 'Livreur trouvé', handed_over: 'Remis au livreur', at_door: 'Livreur à la porte', delivered: 'Livré', collected: 'Retiré',
  returned: 'Retourné', released_by_courier: 'Nouveau livreur recherché', code_locked: 'Code bloqué quelques minutes',
};

export function PublicParcel({ token }: { token: string }) {
  const [d, setD] = useState<PublicParcelData | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'gone'>('loading');
  useEffect(() => {
    let alive = true;
    const load = () => supabase.rpc('parcel_public', { p_token: token }).then(({ data }) => {
      if (!alive) return;
      if (!data) { setState('gone'); return; }
      setD(data as PublicParcelData); setState('ok');
    });
    load();
    const t = window.setInterval(load, 15_000);
    return () => { alive = false; window.clearInterval(t); };
  }, [token]);
  return (
    <div className="min-h-screen bg-[#F8FAFC] px-4 py-8">
      <div className="mx-auto max-w-md">
        <Logo size={40} mode="static" tone="light" textClassName="text-xl" />
        {state === 'loading' && <Loader2 className="mx-auto mt-10 animate-spin text-[#94A3B8]" />}
        {state === 'gone' && <Card className="mt-6 p-6 text-sm text-[#475569]">Ce lien n’est plus valide. / This link is no longer valid.</Card>}
        {d && (
          <Card className="mt-6 overflow-hidden">
            <div className="bg-[#0F172A] px-5 py-5 text-white">
              <p className="text-xs text-white/60">Colis {d.ref} · {d.forwarder}</p>
              <h1 className="mt-1 font-display text-2xl font-bold">Bonjour {d.recipient} !</h1>
              <p className="mt-1 text-sm text-white/80">{d.sender}{d.sender_country ? ` (${d.sender_country})` : ''} vous envoie un colis de {d.weight_kg} kg.</p>
            </div>
            <div className="p-5">
              <p className="flex items-center gap-2 text-base font-semibold">{['delivered', 'collected'].includes(d.status) ? <CheckCircle2 size={18} className="text-[#047857]" /> : <Package size={17} className="text-[#047857]" />}{FR[d.status]}</p>
              {d.at_door && <p role="status" className="mt-3 rounded-xl border-2 border-[#047857] bg-[#ECFDF5] p-3 text-sm font-semibold text-[#065F46]">Votre livreur est à la porte. Vérifiez le colis, puis donnez-lui le code reçu par SMS.</p>}
              {d.status === 'held' && d.hold_reason && <p className="mt-2 text-sm text-[#991B1B]">{d.hold_reason}</p>}
              {d.amount_due > 0 && (
                <div className="mt-3 rounded-xl bg-[#FFFBEB] p-3 text-sm text-[#92400E]">
                  <p className="font-semibold">À payer : {xaf(d.amount_due)}</p>
                  <p className="text-xs">Droits {xaf(d.duties)} · livraison {xaf(d.delivery_fee)} · service {xaf(d.service_fee)}. Payez dans l’app MboaExpress (même numéro de téléphone) ou au guichet de {d.forwarder} ({d.depot}).</p>
                </div>
              )}
              <p className="mt-3 text-sm text-[#64748B]">{d.mode === 'home' ? `Livraison à ${d.area}` : `Retrait au dépôt : ${d.depot}`}{d.courier && !['delivered', 'collected'].includes(d.status) ? ` · Livreur : ${d.courier}` : ''}</p>
              {d.events && <ol className="mt-4 space-y-1.5 border-l-2 border-[#E2E8F0] pl-4 text-xs text-[#475569]">{d.events.map((e, i) => <li key={i}><span className="font-semibold">{EVENT_FR[e.kind] ?? e.kind}</span> · {new Date(e.at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}</li>)}</ol>}
              <p className="mt-5 rounded-xl bg-[#F8FAFC] p-3 text-xs text-[#475569]">Donnez votre code à 4 chiffres seulement en recevant le colis. MboaExpress ne vous demandera jamais un code Mobile Money.</p>
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Admin: all parcels
// ---------------------------------------------------------------------------
export function AdminParcels() {
  const [list, setList] = useState<(Parcel & { vendors: { name: string } | null })[]>([]);
  const [status, setStatus] = useState<'all' | ParcelStatus>('all');
  useEffect(() => {
    let q = supabase.from('parcel_shipments').select('*, vendors(name)');
    if (status !== 'all') q = q.eq('status', status);
    q.order('created_at', { ascending: false }).limit(200).then(({ data }) => setList((data as (Parcel & { vendors: { name: string } | null })[]) ?? []));
  }, [status]);
  const totals = useMemo(() => ({
    count: list.length,
    fees: list.filter((p) => ['delivered', 'collected'].includes(p.status)).reduce((s, p) => s + p.service_fee + p.delivery_fee, 0),
    held: list.filter((p) => p.status === 'held').length,
  }), [list]);
  return (
    <Card className="p-5">
      <SectionHeader title="Diaspora parcels" subtitle={`${totals.count} shown · ${totals.held} held · ${xaf(totals.fees)} delivery and service fees on finished parcels`}
        action={<select value={status} onChange={(e) => setStatus(e.target.value as 'all' | ParcelStatus)} className="rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-semibold">
          <option value="all">All statuses</option>{(Object.keys(PARCEL_STATUS) as ParcelStatus[]).map((s) => <option key={s} value={s}>{PARCEL_STATUS[s]}</option>)}
        </select>} />
      {list.length === 0 ? <p className="text-sm text-[#64748B]">No parcels yet.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-[#64748B]"><tr><th className="py-2 pr-3">Parcel</th><th className="pr-3">Forwarder</th><th className="pr-3">Recipient</th><th className="pr-3">Status</th><th className="pr-3 text-right">Due</th><th className="text-right">Registered</th></tr></thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {list.map((p) => (
                <tr key={p.id}>
                  <td className="py-2 pr-3 font-semibold">{p.ref}<span className="block font-normal text-[#64748B]">{p.weight_kg} kg · {p.delivery_mode === 'home' ? 'home' : 'pick-up'}</span></td>
                  <td className="pr-3">{p.vendors?.name ?? '—'}</td>
                  <td className="pr-3">{p.recipient_name}<span className="block text-[#64748B]">{p.recipient_phone}</span></td>
                  <td className="pr-3"><StatusPill s={p.status} /></td>
                  <td className="pr-3 text-right">{xaf(amountDue(p))}</td>
                  <td className="text-right text-[#64748B]">{new Date(p.created_at).toLocaleDateString('fr-FR')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
