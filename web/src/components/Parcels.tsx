// Diaspora parcels, phase 1: partner freight forwarders register parcels that
// arrived at their Douala depot; the recipient pays and follows them; an
// MboaExpress courier delivers with a 4-digit code, or the recipient collects
// at the depot with that code. All changes go through server functions.
import { localiseMoney, parseMoney, toMajor } from '@/lib/money';
import { MoneyInput } from '@/components/MoneyInput';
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
import { shareOrCopy } from '@/lib/clipboard';

export type ParcelStatus = 'booked' | 'received_origin' | 'in_transit' | 'awaiting_payment' | 'ready' | 'assigned' | 'out_for_delivery' | 'delivered' | 'collected' | 'held' | 'returned' | 'cancelled';
export interface Parcel {
  id: string; ref: string; forwarder_id: string; forwarder_ref: string | null; sender_name: string; sender_country: string | null;
  recipient_name: string; recipient_phone: string; recipient_user_id: string | null; delivery_mode: 'home' | 'pickup';
  address: string | null; address_note: string | null; description: string; pieces: number; weight_kg: number; declared_value: number;
  duties_amount: number; delivery_fee: number; service_fee: number; payment_status: 'due' | 'paid' | 'prepaid' | 'paid_at_counter';
  status: ParcelStatus; hold_reason: string | null; courier_id: string | null; arrived_at: string | null; delivered_at: string | null;
  track_token: string; created_at: string;
  origin?: 'depot' | 'booked'; sender_user_id?: string | null; transport?: 'air' | 'sea' | null; freight_estimate_eur?: number | null; fees_prepaid_in_app?: boolean; shipment_ref?: string | null;
}

export const PARCEL_STATUS: Record<ParcelStatus, string> = {
  booked: 'Booked: to drop off at the depot abroad', received_origin: 'At the depot abroad', in_transit: 'On its way to Cameroon',
  awaiting_payment: 'Waiting for payment', ready: 'Ready', assigned: 'Courier on the way to the depot', out_for_delivery: 'Out for delivery',
  delivered: 'Delivered', collected: 'Collected at the depot', held: 'Held', returned: 'Returned', cancelled: 'Cancelled',
};
const TONE: Record<ParcelStatus, string> = {
  booked: 'bg-[#F1F5F9] text-[#334155]', received_origin: 'bg-[#F1F5F9] text-[#334155]', in_transit: 'bg-[#F1F5F9] text-[#334155]',
  awaiting_payment: 'bg-[#FEF3C7] text-[#92400E]', ready: 'bg-[#F1F5F9] text-[#334155]', assigned: 'bg-[#D1FAE5] text-[#047857]', out_for_delivery: 'bg-[#D1FAE5] text-[#047857]',
  delivered: 'bg-[#DCFCE7] text-[#166534]', collected: 'bg-[#DCFCE7] text-[#166534]', held: 'bg-[#FEE2E2] text-[#991B1B]', returned: 'bg-[#F1F5F9] text-[#475569]', cancelled: 'bg-[#F1F5F9] text-[#475569]',
};
export const amountDue = (p: Pick<Parcel, 'payment_status' | 'duties_amount' | 'delivery_fee' | 'service_fee'> & { fees_prepaid_in_app?: boolean }) =>
  p.payment_status === 'due' ? p.duties_amount + (p.fees_prepaid_in_app ? 0 : p.delivery_fee + p.service_fee) : 0;

const primary = 'flex items-center justify-center gap-2 rounded-xl bg-[#047857] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#065F46] disabled:opacity-50';
const ghost = 'flex items-center justify-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC] disabled:opacity-50';
const field = 'w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 text-sm outline-none transition focus:border-[#047857] focus:bg-white';
const label = 'mb-1.5 block text-[12px] font-semibold uppercase tracking-wide text-[#5B6B82]';

function StatusPill({ s }: { s: ParcelStatus }) {
  return <span className={`rounded-full px-2.5 py-1 text-[12px] font-semibold ${TONE[s]}`}>{PARCEL_STATUS[s]}</span>;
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
  const [filter, setFilter] = useState<'open' | 'bookings' | 'done' | 'all'>('open');
  const [adding, setAdding] = useState<'one' | 'list' | null>(null);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const load = () => supabase.from('parcel_shipments').select('*').eq('forwarder_id', vendor.id).order('created_at', { ascending: false }).limit(200)
    .then(({ data }) => setList((data as Parcel[]) ?? []));
  useEffect(() => {
    load();
    const t = window.setInterval(load, pollMs(30_000));
    return () => window.clearInterval(t);
  }, [vendor.id]);
  const shown = list.filter((p) => filter === 'all' || (filter === 'bookings' ? ['booked', 'received_origin', 'in_transit'].includes(p.status)
    : filter === 'open' ? !['delivered', 'collected', 'returned', 'cancelled'].includes(p.status) : ['delivered', 'collected', 'returned', 'cancelled'].includes(p.status)));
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
          <Card key={l as string} className="p-4"><p className="text-xs text-[#5B6B82]">{l}</p><p className="mt-1 font-display text-2xl font-bold">{n}</p></Card>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={() => { setAdding(adding === 'one' ? null : 'one'); setMsg(null); }} className={primary}><Plus size={15} /> Register a parcel</button>
        <button onClick={() => { setAdding(adding === 'list' ? null : 'list'); setMsg(null); }} className={ghost}><Upload size={14} /> Paste a list</button>
        <span className="ml-auto inline-flex gap-1 rounded-xl bg-[#F1F5F9] p-1 text-xs font-semibold">
          {(['open', 'bookings', 'done', 'all'] as const).map((k) => <button key={k} onClick={() => setFilter(k)} aria-pressed={filter === k} className={`rounded-lg px-3 py-1.5 ${filter === k ? 'bg-white shadow-sm' : 'text-[#5B6B82]'}`}>{k === 'open' ? 'In progress' : k === 'bookings' ? `Booked abroad (${list.filter((p) => ['booked', 'received_origin', 'in_transit'].includes(p.status)).length})` : k === 'done' ? 'Finished' : 'All'}</button>)}
        </span>
      </div>
      {msg && <p role="status" className={`rounded-xl px-3 py-2 text-xs font-semibold ${msg.tone === 'ok' ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#FEF2F2] text-[#B91C1C]'}`}>{msg.text}</p>}
      {adding === 'one' && <RegisterParcel vendor={vendor} onDone={(text) => { setAdding(null); setMsg({ tone: 'ok', text }); load(); }} />}
      {adding === 'list' && <RegisterList vendor={vendor} onDone={(text, tone) => { setMsg({ tone, text }); load(); }} />}
      {shown.length === 0 ? <EmptyState icon={<Package size={22} />} title="No parcels here" subtitle="Register each parcel when it arrives at your depot. The recipient gets an SMS with the amount to pay and a tracking link." />
        : <div className="space-y-2">{shown.map((p) => <ForwarderRow key={p.id} p={p} onChange={load} />)}</div>}
      <p className="text-[12px] text-[#5B6B82]">Only register parcels that passed your security screening and customs. Forbidden: weapons, drugs, currency, dangerous goods (aerosols, loose lithium batteries, flammables). The recipient's phone and address are used only for this delivery.</p>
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
        <label><span className={label}>Declared value (FCFA)</span><MoneyInput value={f.declared_value} onValue={(v) => setF({ ...f, declared_value: v })} className={field} /></label>
        <label><span className={label}>Duties to collect (FCFA)</span><MoneyInput value={f.duties_amount} onValue={(v) => setF({ ...f, duties_amount: v })} placeholder="0 if none or already paid" className={field} /></label>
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

/** An amount asked in a small window: the smallest unit, or null when cancelled. */
const askMoney = (question: string, start: number) => { const v = window.prompt(localiseMoney(question), String(toMajor(start))); return v === null ? null : String(parseMoney(v) ?? 0); };
const LIST_HELP = 'One parcel per line, separated by ; — name; phone; sender; contents; weight kg; duties FCFA; home or pickup; address';
function RegisterList({ vendor, onDone }: { vendor: Vendor; onDone: (text: string, tone: 'ok' | 'error') => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<{ row: number; ok: boolean; ref?: string; error?: string }[]>([]);
  const rows = text.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const [recipient_name, recipient_phone, sender_name, description, weight_kg, duties_amount, mode, ...addr] = l.split(';').map((x) => x.trim());
    return { recipient_name, recipient_phone, sender_name, description, weight_kg: (weight_kg ?? '').replace(',', '.'), duties_amount: String(parseMoney(duties_amount ?? '') ?? ''), delivery_mode: /^p/i.test(mode ?? '') ? 'pickup' : 'home', address: addr.join(';') };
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
      <p className="mt-1 text-[12px] text-[#5B6B82]">{rows.length} line{rows.length === 1 ? '' : 's'} · up to 200 at a time. Addresses are placed on the map by neighbourhood name.</p>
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
          <p className="text-sm font-semibold">{p.ref}{p.forwarder_ref ? <span className="font-normal text-[#5B6B82]"> · {p.forwarder_ref}</span> : null}</p>
          <p className="text-xs text-[#5B6B82]">{p.recipient_name} · {p.recipient_phone} · {p.delivery_mode === 'home' ? (p.address ?? '').split(',')[0] : 'Pick-up at the depot'}</p>
          <p className="text-xs text-[#5B6B82]">From {p.sender_name}{p.sender_country ? ` (${p.sender_country})` : ''} · {p.description} · {p.weight_kg} kg</p>
        </div>
        <StatusPill s={p.status} />
      </div>
      <p className="mt-2 text-xs text-[#475569]">Duties {xaf(p.duties_amount)} · delivery {xaf(p.delivery_fee)} · service {xaf(p.service_fee)} · {p.fees_prepaid_in_app && <span className="text-[#047857]">fees paid by the sender in the app · </span>}{due > 0 ? <span className="font-semibold text-[#92400E]">to pay {xaf(due)}</span> : ['booked', 'received_origin', 'in_transit'].includes(p.status) ? 'duties set on arrival' : p.payment_status === 'paid' ? 'paid in the app' : p.payment_status === 'prepaid' ? 'prepaid by the sender' : 'paid at your counter'}{p.origin === 'booked' && p.transport ? ` · booked by the sender (${p.transport}${p.freight_estimate_eur ? `, freight about ${p.freight_estimate_eur} €` : ''})` : ''}{p.shipment_ref ? ` · ${p.shipment_ref}` : ''}</p>
      {p.hold_reason && p.status === 'held' && <p className="mt-1 text-xs text-[#991B1B]">Held: {p.hold_reason}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {p.status === 'booked' && <button disabled={busy} onClick={() => { const v = window.prompt(`Parcel ${p.ref} received at your depot. Real weight (kg)?`, String(p.weight_kg)); if (v) act(() => rpc('forwarder_advance_booking', { p_shipment: p.id, p_step: 'received', p_value: v, p_ref: p.forwarder_ref })); }} className={primary}><Package size={15} /> Received at our depot</button>}
        {p.status === 'received_origin' && <button disabled={busy} onClick={() => { const v = window.prompt('Shipped. Flight or vessel reference?'); if (v != null) act(() => rpc('forwarder_advance_booking', { p_shipment: p.id, p_step: 'shipped', p_value: null, p_ref: v })); }} className={primary}><Truck size={15} /> Shipped</button>}
        {p.status === 'in_transit' && <button disabled={busy} onClick={() => { const v = askMoney('Arrived at your Douala depot. Duties to collect (FCFA, 0 if none)?', 0); if (v != null) act(() => rpc('forwarder_advance_booking', { p_shipment: p.id, p_step: 'arrived', p_value: v })); }} className={primary}><CheckCircle2 size={15} /> Arrived in Douala</button>}
        {p.status === 'awaiting_payment' && <>
          <button disabled={busy} onClick={() => { const v = askMoney('Duties to collect (FCFA)', p.duties_amount); if (v != null) update('set_duties', v); }} className={ghost}>Change duties</button>
          <button disabled={busy} onClick={() => { if (window.confirm(`Mark ${xaf(due)} as paid at your counter? You then owe MboaExpress ${xaf(p.delivery_fee + p.service_fee)}.`)) update('paid_at_counter'); }} className={ghost}><Banknote size={13} /> Paid at our counter</button>
        </>}
        {['awaiting_payment', 'ready'].includes(p.status) && <button disabled={busy} onClick={() => { const v = window.prompt('Why is the parcel held? (sent to the recipient)'); if (v) update('hold', v); }} className={ghost}><PauseCircle size={13} /> Hold</button>}
        {p.status === 'held' && <button disabled={busy} onClick={() => update('release')} className={ghost}><PlayCircle size={13} /> Release</button>}
        {['awaiting_payment', 'ready', 'held'].includes(p.status) && p.payment_status !== 'paid' && <button disabled={busy} onClick={() => { const v = window.prompt('Return to sender: reason'); if (v != null) update('return', v); }} className={ghost}><Undo2 size={13} /> Return</button>}
        {p.status === 'assigned' && (
          <div className="flex w-full flex-wrap items-center gap-2 rounded-xl bg-[#ECFDF5] p-3">
            <p className="flex-1 text-xs text-[#047857]">Courier: <span className="font-semibold">{courier ?? '…'}</span>. Check the name and plate before handing over.</p>
            <button disabled={busy} onClick={() => act(() => rpc('forwarder_handover', { p_shipment: p.id }))} className={primary}><Truck size={15} /> Handed to the courier</button>
          </div>
        )}
        {p.status === 'ready' && p.delivery_mode === 'pickup' && (
          <div className="flex w-full flex-wrap items-center gap-2 rounded-xl bg-[#F8FAFC] p-3">
            <span className="text-xs text-[#334155]">At the counter, ask for the recipient's 4-digit code:</span>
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

/** Where the parcel is: five steps, the current one named. */
function ParcelSteps({ p }: { p: Parcel }) {
  const names = [...(p.origin === 'booked' ? ['Registered', 'On its way'] : []), 'In Cameroon', 'Paid', p.delivery_mode === 'home' ? 'Out for delivery' : 'Ready to collect', 'Received'];
  const far = p.origin === 'booked' ? 2 : 0;
  const at = ({ booked: -1, received_origin: 0, in_transit: 1, awaiting_payment: far, ready: p.delivery_mode === 'home' ? far + 1 : far + 2, assigned: far + 1, out_for_delivery: far + 2, delivered: far + 3, collected: far + 3 } as Partial<Record<ParcelStatus, number>>)[p.status] ?? -1;
  return (
    <ol className="mt-3 flex gap-1">{names.map((n, i) => (
      <li key={n} aria-current={i === at ? 'step' : undefined} className="min-w-0 flex-1"><span className={`block h-1 rounded-full ${i <= at ? 'bg-[#047857]' : 'bg-[#E6E1D3]'}`} /><span className={`mt-1 block text-[11px] leading-tight ${i === at ? 'font-semibold text-[#047857]' : i < at ? 'text-[#334155]' : 'text-[#5B6B82]'}`}>{n}</span></li>
    ))}</ol>
  );
}

function MyParcel({ p, onChange }: { p: Parcel; onChange: () => void }) {
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!['received_origin', 'in_transit', 'awaiting_payment', 'ready', 'assigned', 'out_for_delivery'].includes(p.status)) { setCode(null); return; }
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
          <p className="text-xs text-[#5B6B82]">{p.description} · {p.weight_kg} kg · {p.delivery_mode === 'home' ? `delivery to ${(p.address ?? '').split(',')[0]}` : 'pick-up at the depot'}</p>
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
        <p className="mt-3 flex items-center gap-2 rounded-xl bg-[#0F172A] px-3 py-2 text-white"><KeyRound size={15} className="text-[#FACC15]" /><span className="flex-1 text-xs text-white/70">{['received_origin', 'in_transit', 'awaiting_payment'].includes(p.status) ? 'Your code for the day you receive it. Keep it to yourself.' : p.delivery_mode === 'pickup' ? 'Pick-up code: give it at the counter' : 'Delivery code: give it to the courier at the door only'}</span><span className="font-display text-xl font-bold tracking-[0.3em]">{code}</span></p>
      )}
      {['booked', 'received_origin', 'in_transit'].includes(p.status) && <p className="mt-2 text-xs text-[#475569]">{p.fees_prepaid_in_app ? 'The sender already paid the delivery in Cameroon. ' : ''}Duties, if any, are set when it reaches Douala. We text you at each step.</p>}
      {!['held', 'returned', 'cancelled'].includes(p.status) && <ParcelSteps p={p} />}
      {p.status === 'held' && p.hold_reason && <p className="mt-2 text-xs text-[#991B1B]">Held: {p.hold_reason}</p>}
      {due > 0 && p.status === 'awaiting_payment' && (
        <div className="mt-3 rounded-xl bg-[#FFFBEB] p-3">
          <p className="text-xs text-[#92400E]">Duties {xaf(p.duties_amount)}{p.fees_prepaid_in_app ? ' (delivery already paid by the sender)' : ` · delivery ${xaf(p.delivery_fee)} · service ${xaf(p.service_fee)}`}</p>
          <button onClick={pay} disabled={busy} className={`${primary} mt-2 w-full`}>{busy ? <Loader2 size={15} className="animate-spin" /> : <Wallet size={15} />} Pay {xaf(due)} from my wallet</button>
          <p className="mt-1 text-[12px] text-[#92400E]">Top up by mobile money in Wallet, or ask family abroad to send you a top-up. You can also pay at the forwarder's counter.</p>
        </div>
      )}
      <button onClick={async () => { if ((await shareOrCopy({ text: `Suivi du colis ${p.ref} : ${trackUrl}` })) === 'copied') setCopied(true); }} className={`${ghost} mt-3`}>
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
      <p className="text-xs text-[#5B6B82]">{mine.pieces} piece{mine.pieces > 1 ? 's' : ''} · {mine.weight_kg} kg · {mine.description} · you earn {xaf(mine.earning)}</p>
      {mine.status === 'assigned' && (
        <div className="mt-3 space-y-2">
          <p className="rounded-xl bg-[#ECFDF5] px-3 py-2.5 text-sm text-[#047857]">Go to the depot: {mine.depot}. The forwarder checks your name and plate, then confirms the handover in their app.</p>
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
          {mine.address_note && <p className="text-xs text-[#5B6B82]">Directions: {mine.address_note}</p>}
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
          <div key={j.id} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-3 rounded-2xl border border-[#E2E8F0] p-4 sm:grid-cols-[auto_minmax(0,1fr)_auto_auto]">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#047857]"><Package size={18} /></span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">{j.ref} · {j.weight_kg} kg{j.pieces > 1 ? ` · ${j.pieces} pieces` : ''}</p>
              <p className="truncate text-xs text-[#5B6B82]">{j.forwarder} ({j.depot}) → {j.area}{j.distance_km != null ? ` · ${j.distance_km} km` : ''}</p>
            </div>
            <span className="text-sm font-semibold text-[#047857]">{xaf(j.earning)}</span>
            <button disabled={Boolean(busy) || busyWithErrand} title={busyWithErrand ? 'Finish your current errand first' : ''} onClick={() => act(j.id, () => rpc('accept_parcel', { p_shipment: j.id }))} className={`${primary} col-span-3 sm:col-span-1`}>{busy === j.id ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />} Accept</button>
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
  fees_prepaid?: boolean; transport?: 'air' | 'sea' | null;
}
const FR: Record<ParcelStatus, string> = {
  booked: 'Réservé : à déposer au dépôt de départ', received_origin: 'Au dépôt de départ', in_transit: 'En route vers le Cameroun',
  awaiting_payment: 'En attente de paiement', ready: 'Prêt', assigned: 'Un livreur va le chercher au dépôt', out_for_delivery: 'En route vers vous',
  delivered: 'Livré', collected: 'Retiré au dépôt', held: 'Retenu', returned: 'Retourné', cancelled: 'Annulé',
};
const EVENT_FR: Record<string, string> = {
  booked: 'Envoi réservé par l’expéditeur', fees_paid: 'Frais au Cameroun payés par l’expéditeur', received_origin: 'Reçu au dépôt de départ', shipped: 'Parti vers le Cameroun', cancelled: 'Annulé',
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
        <Logo size={40} mode="static" tone="light" />
        {state === 'loading' && <Loader2 className="mx-auto mt-10 animate-spin text-[#5B6B82]" />}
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
                  <p className="text-xs">Droits {xaf(d.duties)}{d.fees_prepaid ? ' (livraison déjà payée par l’expéditeur)' : ` · livraison ${xaf(d.delivery_fee)} · service ${xaf(d.service_fee)}`}. Payez dans l’app MboaExpress (même numéro de téléphone) ou au guichet de {d.forwarder} ({d.depot}).</p>
                </div>
              )}
              <p className="mt-3 text-sm text-[#5B6B82]">{d.mode === 'home' ? `Livraison à ${d.area}` : `Retrait au dépôt : ${d.depot}`}{d.courier && !['delivered', 'collected'].includes(d.status) ? ` · Livreur : ${d.courier}` : ''}</p>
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
      {list.length === 0 ? <p className="text-sm text-[#5B6B82]">No parcels yet.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-[#5B6B82]"><tr><th className="py-2 pr-3">Parcel</th><th className="pr-3">Forwarder</th><th className="pr-3">Recipient</th><th className="pr-3">Status</th><th className="pr-3 text-right">Due</th><th className="text-right">Registered</th></tr></thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {list.map((p) => (
                <tr key={p.id}>
                  <td className="py-2 pr-3 font-semibold">{p.ref}<span className="block font-normal text-[#5B6B82]">{p.weight_kg} kg · {p.delivery_mode === 'home' ? 'home' : 'pick-up'}</span></td>
                  <td className="pr-3">{p.vendors?.name ?? '—'}</td>
                  <td className="pr-3">{p.recipient_name}<span className="block text-[#5B6B82]">{p.recipient_phone}</span></td>
                  <td className="pr-3"><StatusPill s={p.status} /></td>
                  <td className="pr-3 text-right">{xaf(amountDue(p))}</td>
                  <td className="text-right text-[#5B6B82]">{new Date(p.created_at).toLocaleDateString('fr-FR')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Sender abroad: book a parcel with a partner forwarder, follow what I sent
// ---------------------------------------------------------------------------
interface ForwarderOffer { id: string; name: string; depot: string; dropoff: string | null; rate_air_eur: number | null; rate_sea_eur: number | null; departures: string | null; corridors: string[]; regulated_agent: boolean; insured: boolean }
interface Quote { delivery_fee: number; service_fee: number; distance_km: number | null; rate_eur: number | null; freight_eur: number | null; freight_xaf: number | null }
const BOOK_EMPTY = { recipient_name: '', recipient_phone: '', description: '', weight_kg: '', declared_value: '', delivery_mode: 'home' as 'home' | 'pickup', address: '', address_note: '', transport: 'air' as 'air' | 'sea', sender_country: '', pay_fees_now: true, no_forbidden_goods: false };

export function SendParcel() {
  const { user, profile, refreshProfile } = useAuth();
  const [open, setOpen] = useState(false);
  const [offers, setOffers] = useState<ForwarderOffer[]>([]);
  const [fwd, setFwd] = useState<string>('');
  const [f, setF] = useState(BOOK_EMPTY);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<{ ref: string; track_token: string; dropoff: string; freight_eur: number | null; fees_paid: boolean } | null>(null);
  const [sent, setSent] = useState<Parcel[]>([]);
  const loadSent = () => supabase.from('parcel_shipments').select('*').eq('sender_user_id', user?.id ?? '').order('created_at', { ascending: false }).limit(10)
    .then(({ data }) => setSent((data as Parcel[]) ?? []));
  useEffect(() => { if (user?.id) loadSent(); }, [user?.id]);
  useEffect(() => {
    if (!open || offers.length) return;
    setError('');
    supabase.rpc('parcel_forwarders').then(({ data, error: e }) => {
      if (e) { setError(`Could not load the forwarders: ${e.message}`); return; }
      const list = (data as ForwarderOffer[]) ?? []; setOffers(list); if (list[0]) setFwd(list[0].id);
    });
  }, [open]);
  const offer = offers.find((o) => o.id === fwd) ?? null;
  const weight = Number(f.weight_kg.replace(',', '.'));
  useEffect(() => {
    if (!fwd || !(weight > 0)) { setQuote(null); return; }
    const t = window.setTimeout(() => {
      supabase.rpc('parcel_quote', { p_vendor: fwd, p_transport: f.transport, p_weight: weight, p_mode: f.delivery_mode, p_lat: null, p_lng: null })
        .then(({ data }) => setQuote((data as Quote | null) ?? null));
    }, 400);
    return () => window.clearTimeout(t);
  }, [fwd, weight, f.transport, f.delivery_mode]);
  const set = (k: keyof typeof BOOK_EMPTY) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value } as typeof BOOK_EMPTY);
  const fees = quote ? quote.delivery_fee + quote.service_fee : 0;
  const submit = async () => {
    setBusy(true); setError('');
    try {
      const at = f.delivery_mode === 'home' && f.address ? await geocodeAddress(f.address) : null;
      const r = await rpc<{ ref: string; track_token: string; dropoff: string; freight_eur: number | null; fees_paid: boolean }>('book_parcel', {
        p_vendor: fwd, p: { ...f, weight_kg: String(weight), lat: at?.lat ?? null, lng: at?.lng ?? null, pay_fees_now: f.pay_fees_now ? 'true' : 'false', no_forbidden_goods: f.no_forbidden_goods ? 'true' : 'false' },
      });
      setDone(r); setF(BOOK_EMPTY); loadSent(); refreshProfile();
    } catch (x) { setError(x instanceof Error ? x.message : String(x)); } finally { setBusy(false); }
  };
  const trackUrl = (t: string) => `${window.location.origin}/?parcel=${t}`;
  const share = async (ref: string, t: string) => {
    const text = `Je t'envoie un colis (${ref}) avec MboaExpress. Suivi : ${trackUrl(t)}`;
    await shareOrCopy({ text });
  };
  return (
    <Card className="mb-5 p-5">
      <SectionHeader title="Send a parcel to Cameroon" subtitle="From abroad, with a partner freight forwarder. Delivered to the door with a code." action={!open ? <button onClick={() => { setOpen(true); setDone(null); }} className={primary}><Package size={15} /> Book a parcel</button> : undefined} />
      {done && (
        <div role="status" className="mb-4 rounded-2xl border border-[#BBF7D0] bg-[#F0FDF4] p-4 text-sm">
          <p className="font-semibold text-[#166534]">Booked: {done.ref}</p>
          <p className="mt-1 text-[#166534]">Take the parcel to <span className="font-semibold">{done.dropoff}</span> with the reference {done.ref} written on it.{done.freight_eur ? ` Freight of about ${done.freight_eur} € is paid to the forwarder at drop-off.` : ''} {done.fees_paid ? 'Delivery in Cameroon is paid.' : 'The recipient pays the delivery in Cameroon.'}</p>
          <button onClick={() => share(done.ref, done.track_token)} className={`${ghost} mt-3`}><Share2 size={13} /> Send the tracking link to the recipient</button>
        </div>
      )}
      {open && (offers.length === 0 ? <p className={`text-sm ${error ? 'text-red-600' : 'text-[#5B6B82]'}`}>{error || 'No partner forwarder takes bookings yet.'}</p> : (
        <div className="space-y-4">
          <div className={`grid gap-2 ${offers.length > 1 ? 'sm:grid-cols-2' : ''}`}>
            {offers.map((o) => (
              <button key={o.id} onClick={() => setFwd(o.id)} aria-pressed={fwd === o.id} className={`rounded-2xl border p-3 text-left transition ${fwd === o.id ? 'border-[#047857] bg-[#ECFDF5]' : 'border-[#E2E8F0] bg-white hover:bg-[#F8FAFC]'}`}>
                <p className="text-sm font-semibold">{o.name}</p>
                <p className="text-xs text-[#5B6B82]">{[o.rate_air_eur ? `Air ${o.rate_air_eur} €/kg` : null, o.rate_sea_eur ? `Sea ${o.rate_sea_eur} €/kg` : null].filter(Boolean).join(' · ') || 'Rates on request'}{o.departures ? ` · ${o.departures}` : ''}</p>
                <p className="mt-1 text-[12px] text-[#5B6B82]">Drop-off: {o.dropoff ?? 'ask the forwarder'}{o.regulated_agent ? ' · security-screened' : ''}{o.insured ? ' · insured' : ''}</p>
              </button>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label><span className={label}>Recipient's name *</span><input value={f.recipient_name} onChange={set('recipient_name')} autoComplete="off" className={field} /></label>
            <label><span className={label}>Recipient's phone in Cameroon *</span><input value={f.recipient_phone} onChange={set('recipient_phone')} inputMode="tel" placeholder="6 90 00 00 00" className={field} /></label>
            <label><span className={label}>Contents *</span><input value={f.description} onChange={set('description')} placeholder="e.g. clothes, shoes, school books" className={field} /></label>
            <label><span className={label}>You send from</span><input value={f.sender_country} onChange={set('sender_country')} placeholder="France" className={field} /></label>
            <label><span className={label}>Estimated weight (kg) *</span><input value={f.weight_kg} onChange={set('weight_kg')} inputMode="decimal" className={field} /></label>
            <label><span className={label}>Value (FCFA)</span><MoneyInput value={f.declared_value} onValue={(v) => setF({ ...f, declared_value: v })} className={field} /></label>
            <label><span className={label}>Transport</span><select value={f.transport} onChange={set('transport')} className={field}><option value="air">Air (about a week)</option><option value="sea">Sea (4 to 8 weeks)</option></select></label>
            <label><span className={label}>In Cameroon</span><select value={f.delivery_mode} onChange={set('delivery_mode')} className={field}><option value="home">Delivered to the door</option><option value="pickup">Collected at the forwarder's depot</option></select></label>
            {f.delivery_mode === 'home' && (
              <div className="sm:col-span-2">
                <LocationAutocomplete label="Delivery address in Cameroon *" value={f.address} onChange={(v) => setF({ ...f, address: v })} placeholder="Neighbourhood or landmark" />
                <input value={f.address_note} onChange={set('address_note')} placeholder="Directions (gate colour, floor, next to…)" className={`${field} mt-2`} />
              </div>
            )}
          </div>
          {quote && (
            <div className="rounded-2xl bg-[#F8FAFC] p-4 text-sm">
              <div className="flex justify-between"><span className="text-[#475569]">Freight, paid to {offer?.name ?? 'the forwarder'} at drop-off</span><span className="font-semibold">{quote.freight_eur != null ? `about ${quote.freight_eur} € (${xaf(quote.freight_xaf ?? 0)})` : 'on request'}</span></div>
              <div className="mt-1 flex justify-between"><span className="text-[#475569]">{f.delivery_mode === 'home' ? 'Delivery to the door' : 'Pick-up at the depot'} + service in Cameroon</span><span className="font-semibold">{xaf(fees)}</span></div>
              <p className="mt-1 text-[12px] text-[#5B6B82]">Customs duties, if any, are set when it arrives in Douala. Final freight follows the weight at the depot.</p>
              <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={f.pay_fees_now} onChange={(e) => setF({ ...f, pay_fees_now: e.target.checked })} /> Pay the {xaf(fees)} now from my wallet ({xaf(profile?.wallet_balance ?? 0)}), so the recipient pays nothing for delivery</label>
            </div>
          )}
          <label className="flex items-start gap-2 text-xs text-[#475569]"><input type="checkbox" className="mt-0.5" checked={f.no_forbidden_goods} onChange={(e) => setF({ ...f, no_forbidden_goods: e.target.checked })} /> I confirm the parcel holds no weapons, drugs, currency, medicines without prescription, or dangerous goods (aerosols, loose lithium batteries, flammables). The forwarder checks it at drop-off.</label>
          {error && <p role="alert" className="rounded-xl bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#B91C1C]">{error}</p>}
          <div className="flex flex-col gap-2 sm:flex-row">
            <button onClick={submit} disabled={busy || !f.no_forbidden_goods || !(weight > 0)} className={`${primary} sm:flex-1`}>{busy ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />} Book and text the recipient</button>
            <button onClick={() => setOpen(false)} className={ghost}>Close</button>
          </div>
        </div>
      ))}
      {sent.length > 0 && (
        <div className="mt-5">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-[#5B6B82]">Parcels you sent</p>
          <ul className="divide-y divide-[#F1F5F9]">
            {sent.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2 py-2.5">
                <div className="min-w-0 flex-1"><p className="text-sm font-semibold">{p.ref} · to {p.recipient_name.split(' ')[0]}</p><p className="truncate text-xs text-[#5B6B82]">{p.description} · {p.weight_kg} kg</p></div>
                <StatusPill s={p.status} />
                <button onClick={() => share(p.ref, p.track_token)} className={ghost} aria-label={`Share tracking for ${p.ref}`}><Share2 size={13} /></button>
                {p.status === 'booked' && <button onClick={async () => { if (window.confirm(`Cancel ${p.ref}?${p.fees_prepaid_in_app ? ' The fees paid in the app are refunded.' : ''}`)) { await supabase.rpc('cancel_parcel_booking', { p_shipment: p.id }); loadSent(); refreshProfile(); } }} className={`${ghost} text-[#B91C1C]`}>Cancel</button>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
