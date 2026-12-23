// Errands for drivers: switch the service on, take an open errand, shop with
// photos and prices for the customer's OK, then deliver against the code.
import { useEffect, useRef, useState } from 'react';
import { Store, Camera, CheckCircle2, Clock, KeyRound, Loader2, MapPin, PackageCheck, Power, ShoppingBasket, Truck, Flame, Wallet, Banknote, XCircle, Navigation } from 'lucide-react';
import { MessageButton } from '@/components/MessageThread';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { Card, EmptyState, PageHeader, SectionHeader } from '@/components/ui';
import { DetailRow } from '@/components/Drawer';
import { DRIVER_STATUS_LABEL, KIND_LABEL, rpc, uploadErrandPhoto, useErrand, useErrandPhoto, xaf, type Errand, type ErrandItem, type ErrandKind } from '@/lib/errands';
import { queueAction } from '@/lib/offline';
import { isNetworkError } from '@/lib/offline-core';
import { CourierParcels } from '@/components/Parcels';
import { PushSwitch } from '@/components/CourierAlerts';
import { HoldNotice, clock, useNow } from '@/components/OrderTracker';

const primary = 'flex items-center justify-center gap-2 rounded-xl bg-[#047857] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#065F46] disabled:opacity-50';
const ghost = 'flex items-center justify-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC] disabled:opacity-50';
const KIND_ICON: Record<ErrandKind, typeof ShoppingBasket> = { market: ShoppingBasket, essentials: Flame, moving: Truck, vendor: Store };

export function DriverErrands({ onNavigate }: { onNavigate?: (v: string) => void }) {
  const { profile, refreshProfile } = useAuth();
  const [open, setOpen] = useState<Errand[]>([]);
  const [mine, setMine] = useState<Errand | null>(null);
  const [history, setHistory] = useState<Errand[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const approved = profile?.provider_status === 'approved' || profile?.provider_status === 'active';
  const enabled = Boolean(profile?.errands_enabled);

  const load = async () => {
    if (!profile) return;
    const [{ data: o }, { data: m }] = await Promise.all([
      supabase.from('errands').select('*').eq('status', 'searching').order('created_at').limit(30),
      supabase.from('errands').select('*').eq('driver_id', profile.id).order('created_at', { ascending: false }).limit(20),
    ]);
    const own = (m as Errand[]) ?? [];
    setOpen(((o as Errand[]) ?? []).filter((e) => e.customer_id !== profile.id));
    setMine(own.find((e) => !['delivered', 'cancelled'].includes(e.status)) ?? null);
    setHistory(own.filter((e) => e.status === 'delivered').slice(0, 8));
  };
  useEffect(() => {
    load();
    const ch = supabase.channel('errands-open').on('postgres_changes', { event: '*', schema: 'public', table: 'errands' }, () => load()).subscribe();
    const t = window.setInterval(load, 20_000);
    return () => { supabase.removeChannel(ch); window.clearInterval(t); };
  }, [profile?.id, enabled]);

  const toggle = async () => {
    setBusy('toggle'); setError('');
    const { error: e } = await supabase.from('profiles').update({ errands_enabled: !enabled }).eq('id', profile!.id);
    setBusy(null);
    if (e) setError(e.message.includes('NOT_APPROVED') ? 'Errands open once your driver account is approved.' : 'Could not change the setting.');
    else refreshProfile();
  };
  const accept = async (id: string) => {
    setBusy(id); setError('');
    try { await rpc('accept_errand', { p_errand: id }); await load(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(null); }
  };

  return (
    <>
      <PageHeader title="Errands" subtitle="Shopping, gas, water and moves between rides. You advance the goods; they come back to your wallet at delivery with your share of the fee." tone="lime"
        action={approved ? (
          <button onClick={toggle} disabled={busy === 'toggle'} className={`flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold ${enabled ? 'bg-[#047857] text-white' : 'border border-[#CBD5E1] bg-white text-[#0F172A]'}`}>
            <Power size={15} /> {enabled ? 'Errands on' : 'Switch errands on'}
          </button>
        ) : undefined} />
      {!approved && <Card className="mb-5 p-5 text-sm text-[#475569]">Errands open once your driver account is approved.</Card>}
      {enabled && !profile?.is_online && <Card className="mb-5 flex items-center gap-3 border-[#FDE68A] bg-[#FFFBEB] p-4 text-sm text-[#78350F]"><Navigation size={16} /> Go online (Requests page) so customers can follow you on the map.</Card>}
      {error && <p role="alert" className="mb-4 rounded-xl bg-[#FEF2F2] px-3 py-2 text-sm font-medium text-[#B91C1C]">{error}</p>}

      {approved && enabled && onNavigate && <button onClick={() => onNavigate('shifts')} className="mb-5 flex w-full items-center justify-between gap-3 rounded-2xl bg-[#0F172A] px-5 py-4 text-left text-white"><span><span className="block text-sm font-semibold">Book a shift</span><span className="mt-0.5 block text-xs text-[#CBD5E1]">Deliveries first in your zone, with a guaranteed minimum</span></span><span aria-hidden="true" className="text-[#FACC15]">→</span></button>}
      {approved && enabled && <PushSwitch why="Get new deliveries near you even when your phone is locked or the app is closed." />}
      {approved && enabled && <CourierParcels busyWithErrand={Boolean(mine)} />}
      {mine ? <ActiveErrand id={mine.id} onChange={load} /> : enabled && (
        <Card className="p-5">
          <SectionHeader title="Open errands" subtitle={(profile?.vehicle_type ?? '').match(/van|truck|camion|pick|fourgon/i) ? 'Including moves (your vehicle can carry furniture).' : 'Moves go to drivers with a van or truck.'} />
          {open.length === 0 ? <EmptyState icon={<ShoppingBasket size={22} />} title="Nothing open right now" subtitle="New errands appear here as soon as customers place them." /> : (
            <div className="space-y-3">
              {open.map((e) => <OpenErrand key={e.id} e={e} busy={busy === e.id} onAccept={() => accept(e.id)} />)}
            </div>
          )}
        </Card>
      )}

      {history.length > 0 && (
        <Card className="mt-5 p-5">
          <SectionHeader title="Recent errands" />
          <div className="divide-y divide-[#F1F5F9]">
            {history.map((e) => (
              <div key={e.id} className="flex items-center justify-between py-2.5 text-sm">
                <span>{KIND_LABEL[e.kind]} · {e.code}<span className="block text-xs text-[#64748B]">{new Date(e.delivered_at ?? e.created_at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })} · {e.payment_method === 'cash' ? 'cash' : 'wallet'}</span></span>
                <span className="font-semibold text-[#047857]">+{xaf(e.driver_earning)}</span>
              </div>
            ))}
          </div>
        </Card>
      )}
    </>
  );
}

function OpenErrand({ e, busy, onAccept }: { e: Errand; busy: boolean; onAccept: () => void }) {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => { supabase.from('errand_items').select('id', { count: 'exact', head: true }).eq('errand_id', e.id).then(({ count: c }) => setCount(c ?? 0)); }, [e.id]);
  const Icon = KIND_ICON[e.kind];
  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3 rounded-2xl border border-[#E2E8F0] p-4 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
      <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#047857]"><Icon size={20} /></span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">{KIND_LABEL[e.kind]}{e.kind !== 'moving' && count != null ? ` · ${count} item${count > 1 ? 's' : ''}` : ''}{e.kind === 'moving' ? ` · ${e.details.volume_m3} m³` : ''}</p>
        <p className="truncate text-xs text-[#64748B]">
          {e.market_name ? `${e.market_name.split(',')[0]} → ` : ''}{e.address.split(',')[0]} · {e.distance_km} km{e.scheduled_for ? ` · ${new Date(e.scheduled_for).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}` : ''}
        </p>
        <p className="mt-0.5 text-xs text-[#475569]">{e.kind === 'vendor' ? `Paid order · pick up at the shop${e.vendor_status === 'ready' ? ` (ready now${e.vendor_hold_until ? `, collect before ${clock(e.vendor_hold_until)}` : ''})` : ''} · ` : ''}{e.kind === 'market' ? `Goods ~${xaf(e.estimate)} (you advance, reimbursed) · ` : ''}Fee {xaf(e.delivery_fee)}{e.courier_bonus ? ` + ${xaf(e.courier_bonus)} bonus` : ''}{e.payment_method === 'cash' ? ` · collect ${xaf(e.estimate + e.delivery_fee + e.service_fee)} cash` : ''}</p>
      </div>
      <button onClick={onAccept} disabled={busy} className={`${primary} col-span-2 sm:col-span-1`}>{busy ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />} Accept</button>
    </div>
  );
}

function ActiveErrand({ id, onChange }: { id: string; onChange: () => void }) {
  const { refreshProfile, user } = useAuth();
  const [savedOffline, setSavedOffline] = useState(false);
  // No network at the door (power cut): record the handover with the customer's
  // code and the real time; it is sent and checked when the network returns.
  const deliverOffline = () => {
    if (!e) return;
    const record = (pos: GeolocationPosition | null) => {
      queueAction(user?.id, 'complete_errand_offline', { p_errand: e.id, p_code: code, p_at: new Date().toISOString(), p_lat: pos?.coords.latitude ?? null, p_lng: pos?.coords.longitude ?? null }, `Delivery ${e.code}`);
      setSavedOffline(true);
    };
    if ('geolocation' in navigator) navigator.geolocation.getCurrentPosition(record, () => record(null), { timeout: 6000, maximumAge: 120_000 }); else record(null);
  };
  const { errand: e, items, reload } = useErrand(id);
  const now = useNow();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [code, setCode] = useState('');
  const [proof, setProof] = useState<string | null>(null);
  const receiptRef = useRef<HTMLInputElement>(null);
  const proofRef = useRef<HTMLInputElement>(null);
  const proofUrl = useErrandPhoto(proof);

  const act = async (what: string, fn: () => Promise<unknown>) => {
    setBusy(what); setError('');
    try { await fn(); reload(); onChange(); refreshProfile(); } catch (x) { setError(x instanceof Error ? x.message : String(x)); } finally { setBusy(null); }
  };
  if (!e) return <Card className="p-6"><Loader2 className="mx-auto animate-spin text-[#94A3B8]" /></Card>;
  const found = items.filter((i) => i.status === 'found' || i.status === 'substituted').reduce((s, i) => s + (i.actual_price ?? 0), 0);
  const pending = items.filter((i) => i.status === 'pending').length;
  const maps = (lat: number | null, lng: number | null, text: string) => (lat != null && lng != null ? `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}` : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(text)}`);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[1.3fr_1fr]">
      <Card className="p-5">
        <SectionHeader title={`${KIND_LABEL[e.kind]} · ${e.code}`} subtitle={DRIVER_STATUS_LABEL[e.status]} />
        {e.kind === 'market' && e.status === 'accepted' && (
          <button disabled={Boolean(busy)} onClick={() => act('shop', () => rpc('start_errand_shopping', { p_errand: e.id }))} className={`${primary} w-full`}><ShoppingBasket size={16} /> I am at the shop: start shopping</button>
        )}
        {e.kind === 'market' && ['shopping', 'awaiting_approval'].includes(e.status) && (
          <>
            <p className="mb-3 text-xs text-[#64748B]">For each item: photo, price for the whole line (e.g. 2 kg = one price), or mark it replaced / unavailable. Do not pay the sellers before the customer approves.</p>
            <div className="space-y-3">{items.map((i) => <ShopLine key={i.id} errandId={e.id} item={i} onDone={reload} />)}</div>
            {e.status === 'shopping' ? (
              <button disabled={Boolean(busy) || pending > 0} onClick={() => act('submit', () => rpc('submit_errand_basket', { p_errand: e.id }))} className={`${primary} mt-4 w-full`}>
                {busy === 'submit' ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />} Send the basket for approval ({xaf(found)})
              </button>
            ) : (
              <p className="mt-4 flex items-center gap-2 rounded-xl bg-[#FEF3C7] px-3 py-2.5 text-sm text-[#78350F]"><Clock size={15} /> Waiting for the customer's OK on {xaf(found)}. Changing a line sends it again.</p>
            )}
          </>
        )}
        {e.kind !== 'market' && items.length > 0 && (
          <ul className="mb-4 space-y-1 text-sm">{items.map((i) => <li key={i.id}>• {i.qty} × {i.name}</li>)}</ul>
        )}
        {((e.kind === 'market' && e.status === 'approved') || (e.kind !== 'market' && e.status === 'accepted')) && (
          <>
            {e.kind === 'market' && <p className="mb-3 rounded-xl bg-[#ECFDF5] px-3 py-2.5 text-sm text-[#065F46]">Approved: pay the sellers {xaf(e.goods_total)}, take a photo of the receipt if you have one, and go.</p>}
            {e.details?.age_check && <p className="mb-3 flex items-center gap-2 rounded-xl bg-[#FEF2F2] px-3 py-2.5 text-sm font-semibold text-[#991B1B]">18+ order: check the customer's ID before handing it over. If they are under 18 or have no ID, do not deliver: cancel with the reason.</p>}
            {e.kind === 'vendor' && e.vendor_status !== 'ready' && <p className="mb-3 flex items-center gap-2 rounded-xl bg-[#F0F9FF] px-3 py-2.5 text-sm text-[#075985]"><Clock size={15} /> The shop is preparing the order. Go to {e.market_name?.split(',')[0]}; you can pick up once it is marked ready.</p>}
            {e.kind === 'vendor' && e.vendor_status === 'ready' && e.vendor_hold_until && (
              <div className="mb-3"><HoldNotice until={e.vendor_hold_until} now={now}>{(left) => `Collect it before ${clock(e.vendor_hold_until!)} (${left} min left). If you do not reach the shop within about 20 minutes, the order goes to another courier. Cannot make it? Give it back now.`}</HoldNotice></div>
            )}
            <div className="grid gap-2 sm:grid-cols-2">
              {e.kind === 'market' && <button disabled={Boolean(busy)} onClick={() => receiptRef.current?.click()} className={ghost}><Camera size={14} /> Receipt photo and go</button>}
              <button disabled={Boolean(busy) || (e.kind === 'vendor' && e.vendor_status !== 'ready')} onClick={() => act('go', () => rpc('start_errand_delivery', { p_errand: e.id, p_receipt: null }))} className={primary}><Truck size={16} /> {e.kind === 'moving' ? 'Loaded: on the way' : e.kind === 'essentials' || e.kind === 'vendor' ? 'Picked up: on the way' : 'Bought: on the way'}</button>
            </div>
            <input ref={receiptRef} type="file" accept="image/*" capture="environment" hidden onChange={(ev) => { const f = ev.target.files?.[0]; ev.target.value = ''; if (f) act('go', async () => rpc('start_errand_delivery', { p_errand: e.id, p_receipt: await uploadErrandPhoto(e.id, f, 'receipt') })); }} />
          </>
        )}
        {e.status === 'delivering' && !e.arrived_at && navigator.onLine && (
          <div className="space-y-2">
            <button disabled={Boolean(busy)} onClick={() => act('door', () => rpc('errand_at_door', { p_errand: e.id }))} className={`${primary} w-full`}>
              {busy === 'door' ? <Loader2 size={16} className="animate-spin" /> : <MapPin size={16} />} I'm at the door (ask for the code)
            </button>
            <p className="text-[11px] text-[#64748B]">{e.recipient_name.split(' ')[0]} is then asked for the 4-digit code, in the app and by SMS. You can type the code after this step.</p>
          </div>
        )}
        {e.status === 'delivering' && (e.arrived_at || !navigator.onLine) && (
          <div className="space-y-3">
            <p className="text-sm text-[#475569]">At the door, ask <span className="font-semibold">{e.recipient_name.split(' ')[0]}</span> for the 4-digit delivery code{e.payment_method === 'cash' ? <> and collect <span className="font-semibold">{xaf(e.estimate + e.delivery_fee + e.service_fee)}</span> in cash</> : ''}.</p>
            <div className="flex gap-2">
              <span className="relative flex-1"><KeyRound size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#94A3B8]" />
                <input value={code} onChange={(ev) => setCode(ev.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" placeholder="Code" className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] py-3 pl-9 pr-3 font-display text-lg tracking-[0.4em] outline-none focus:border-[#047857]" />
              </span>
              <button onClick={() => proofRef.current?.click()} className={ghost} aria-label="Delivery photo">{proofUrl ? <img src={proofUrl} alt="" className="h-8 w-8 rounded object-cover" /> : <Camera size={16} />}</button>
            </div>
            <input ref={proofRef} type="file" accept="image/*" capture="environment" hidden onChange={(ev) => { const f = ev.target.files?.[0]; ev.target.value = ''; if (f) act('proof', async () => setProof(await uploadErrandPhoto(e.id, f, 'delivery'))); }} />
            {savedOffline && <p role="status" className="rounded-xl bg-[#FFFBEB] px-3 py-2 text-xs font-medium text-[#92400E]">Saved without network, with the code {code} and the time. It is sent and checked as soon as the network returns. If the code is wrong, the team is told and contacts you.</p>}
            <button disabled={Boolean(busy) || code.length !== 4 || savedOffline} onClick={() => { if (!navigator.onLine) { deliverOffline(); return; } act('done', async () => {
              const r = await rpc<{ status: string; remaining?: number; retry_in_s?: number } | null>('complete_errand', { p_errand: e.id, p_code: code, p_proof: proof }).catch((x) => { if (isNetworkError(x)) { deliverOffline(); return null; } throw x; });
              if (r?.status === 'wrong_code') { setCode(''); throw new Error(`Wrong code. ${r.remaining} ${r.remaining === 1 ? 'try' : 'tries'} left. Check you are giving the goods to the right person.`); }
              if (r?.status === 'locked') { setCode(''); throw new Error(`Too many wrong codes. Try again in ${Math.ceil((r.retry_in_s ?? 600) / 60)} min, after calling the customer. Support has been told.`); }
            }); }} className={`${primary} w-full`}>
              {busy === 'done' ? <Loader2 size={16} className="animate-spin" /> : <PackageCheck size={16} />} Delivered
            </button>
          </div>
        )}
        {['accepted', 'shopping', 'awaiting_approval'].includes(e.status) && (
          <button disabled={Boolean(busy)} onClick={() => { if (window.confirm('Give this errand back? Another driver will take it.')) act('release', () => rpc('release_errand', { p_errand: e.id })); }} className={`${ghost} mt-4 w-full py-2.5 text-[#B91C1C]`}><XCircle size={14} /> Give it back</button>
        )}
        {error && <p role="alert" className="mt-3 rounded-xl bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#B91C1C]">{error}</p>}
      </Card>

      <Card className="p-5">
        <SectionHeader title="Details" />
        {['accepted', 'shopping', 'awaiting_approval', 'approved', 'delivering'].includes(e.status) && <MessageButton kind="errand" id={e.id} label="Message the customer" className="mb-3 w-full" />}
        <div className="divide-y divide-[#F1F5F9]">
          {e.market_name && <DetailRow label={e.kind === 'moving' ? 'Collect at' : 'Shop'} value={<a href={maps(e.market_lat, e.market_lng, e.market_name)} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-[#047857] underline"><MapPin size={12} /> {e.market_name.split(',')[0]}</a>} />}
          <DetailRow label="Deliver to" value={<a href={maps(e.lat, e.lng, e.address)} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-[#047857] underline"><MapPin size={12} /> {e.address.split(',')[0]}</a>} />
          {e.address_note && <DetailRow label="Directions" value={e.address_note} />}
          <DetailRow label="Recipient" value={<a href={`tel:${e.recipient_phone}`} className="text-[#047857] underline">{e.recipient_name}</a>} />
          {e.note && <DetailRow label="Note" value={e.note} />}
          {e.kind === 'moving' && <DetailRow label="Volume" value={`${e.details.volume_m3} m³ · ${e.details.helpers} helpers · floors ${e.details.floors_from ?? 0} → ${e.details.floors_to ?? 0}`} />}
          <DetailRow label="Payment" value={<span className="flex items-center gap-1">{e.payment_method === 'cash' ? <><Banknote size={13} /> Cash at the door</> : <><Wallet size={13} /> Wallet (paid)</>}</span>} />
          {e.kind === 'vendor' && <DetailRow label="Shop" value={e.vendor_status === 'ready' ? 'Ready for pick-up' : 'Preparing'} />}
          <DetailRow label="Delivery fee" value={xaf(e.delivery_fee)} />
          {Boolean(e.courier_bonus) && <DetailRow label="Bonus for you" value={xaf(e.courier_bonus)} />}
        </div>
        {e.kind === 'moving' && e.details.inventory && e.details.inventory.length > 0 && (
          <p className="mt-3 text-xs text-[#64748B]">{e.details.inventory.map((x) => `${x.qty > 1 ? `${x.qty}× ` : ''}${x.name}`).join(', ')}</p>
        )}
      </Card>
    </div>
  );
}

function ShopLine({ errandId, item: i, onDone }: { errandId: string; item: ErrandItem; onDone: () => void }) {
  const [price, setPrice] = useState(i.actual_price ? String(i.actual_price) : '');
  const [sub, setSub] = useState(i.substitution ?? '');
  const [mode, setMode] = useState<'found' | 'substituted'>(i.status === 'substituted' ? 'substituted' : 'found');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const photo = useErrandPhoto(i.photo_path);
  const ref = useRef<HTMLInputElement>(null);
  if (i.status === 'declined') return <div className="rounded-xl bg-[#F8FAFC] p-3 text-sm text-[#94A3B8] line-through">{i.name} (removed by the customer)</div>;

  const save = async (status: 'found' | 'substituted' | 'unavailable', photoPath?: string) => {
    setBusy(true); setError('');
    try {
      await rpc('update_errand_item', { p_item: i.id, p_status: status, p_price: status === 'unavailable' ? null : Number(price), p_photo: photoPath ?? null, p_substitution: status === 'substituted' ? sub : null });
      onDone();
    } catch (x) { setError(x instanceof Error ? x.message : String(x)); } finally { setBusy(false); }
  };
  const done = i.status !== 'pending';
  return (
    <div className={`rounded-xl border p-3 ${done ? (i.status === 'unavailable' ? 'border-[#E2E8F0] bg-[#F8FAFC]' : 'border-[#A7F3D0] bg-[#F0FDF4]') : 'border-[#E2E8F0]'}`}>
      <div className="flex items-start gap-3">
        <button onClick={() => ref.current?.click()} className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[#F1F5F9] text-[#64748B]" aria-label={`Photo of ${i.name}`}>
          {photo ? <img src={photo} alt="" className="h-full w-full object-cover" /> : busy ? <Loader2 size={16} className="animate-spin" /> : <Camera size={18} />}
        </button>
        <input ref={ref} type="file" accept="image/*" capture="environment" hidden onChange={async (ev) => {
          const f = ev.target.files?.[0]; ev.target.value = '';
          if (!f) return;
          setBusy(true);
          try { const p = await uploadErrandPhoto(errandId, f, 'item'); if (Number(price) > 0) await save(mode, p); else { await rpc('update_errand_item', { p_item: i.id, p_status: 'pending', p_photo: p }); onDone(); } }
          catch (x) { setError(x instanceof Error ? x.message : String(x)); } finally { setBusy(false); }
        }} />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">{i.qty !== 1 || i.unit ? `${i.qty} ${i.unit} ` : ''}{i.name}</p>
          <p className="text-[11px] text-[#64748B]">Estimate {xaf(i.est_price)}{i.ref_price ? ` · usual ${xaf(i.ref_price)}` : ''}{i.note ? ` · ${i.note}` : ''}</p>
          {i.status === 'unavailable' ? <p className="mt-1 text-xs font-semibold text-[#64748B]">Marked unavailable</p> : (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input value={price} onChange={(ev) => setPrice(ev.target.value.replace(/\D/g, ''))} inputMode="numeric" placeholder="Price (FCFA)" className="w-28 rounded-lg border border-[#E2E8F0] px-2 py-1.5 text-sm" />
              {mode === 'substituted' && <input value={sub} onChange={(ev) => setSub(ev.target.value)} placeholder="What you found instead" className="min-w-0 flex-1 rounded-lg border border-[#E2E8F0] px-2 py-1.5 text-sm" />}
              <button disabled={busy || !(Number(price) > 0) || (mode === 'substituted' && !sub.trim())} onClick={() => save(mode)} className={ghost}>{done ? 'Update' : mode === 'substituted' ? 'Save replacement' : 'Found'}</button>
            </div>
          )}
          <div className="mt-1.5 flex gap-3 text-[11px] font-semibold">
            {i.status !== 'unavailable' && <button onClick={() => setMode(mode === 'found' ? 'substituted' : 'found')} className="text-[#B45309]">{mode === 'found' ? 'Replace with…' : 'Same item'}</button>}
            {i.status === 'unavailable'
              ? <button disabled={busy} onClick={async () => { await rpc('update_errand_item', { p_item: i.id, p_status: 'pending' }).catch(() => null); onDone(); }} className="text-[#047857]">Found it after all</button>
              : <button disabled={busy} onClick={() => save('unavailable')} className="text-[#64748B]">Not available</button>}
          </div>
          {i.price_flag && <p className="mt-1 text-[11px] font-semibold text-[#B45309]">Above the usual price: the customer will see it.</p>}
          {error && <p className="mt-1 text-[11px] font-semibold text-[#B91C1C]">{error}</p>}
        </div>
      </div>
    </div>
  );
}
