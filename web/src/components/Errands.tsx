// Errands for customers: market baskets (photos and prices approved before
// buying), gas and water, errands paid for someone else, and moving priced
// from a video. Also the recipient's public page (/?errand=<token>).
import { translate } from '@/i18n';
import { DateBox } from '@/components/DateBox';
import { readOffline, saveOffline, type OfflineCode } from '@/lib/offline';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ShoppingBasket, Flame, Truck, Store, Camera, Mic, Square, Wand2, Plus, Trash2, Loader2, CheckCircle2, Gift, MapPin, Clock,
  AlertTriangle, KeyRound, Video, Bell, BellOff, Copy, Share2, XCircle, ChevronRight, Package, Phone, ShieldCheck,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { geocodeAddress } from '@/lib/geo';
import { Card, EmptyState, PageHeader, SectionHeader } from '@/components/ui';
import { Drawer, DetailRow } from '@/components/Drawer';
import { LiveMap } from '@/components/LiveMap';
import { MessageButton } from '@/components/MessageThread';
import { LocationAutocomplete } from '@/components/LocationAutocomplete';
import { Logo } from '@/components/Logo';
import { TipPicker } from '@/components/TipPicker';
import { SummaryActions } from '@/components/Summary';
import {
  ACTIVE, KIND_LABEL, STATUS_LABEL, estimateMoving, parseListPhoto, parseListText, rpc, startRecording, transcribeVoice, useErrand,
  useErrandDriver, useErrandPhoto, videoFrames, xaf,
  type CatalogItem, type DraftItem, type Errand, type ErrandItem, type ErrandKind, type ErrandStatus, type HouseholdCycle, type MovingEstimate, type Quote,
} from '@/lib/errands';
import { shareOrCopy } from '@/lib/clipboard';
import { ServiceTop } from '@/components/ServiceTop';
import { ServiceArt, type ArtName } from '@/components/ServiceArt';
import { OrderTracker, RateCourier } from '@/components/OrderTracker';

const field = 'w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 text-sm outline-none transition focus:border-[#047857] focus:bg-white';
const label = 'mb-1.5 block text-[12px] font-semibold uppercase tracking-wide text-[#5B6B82]';
const primary = 'flex items-center justify-center gap-2 rounded-xl bg-[#047857] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#065F46] disabled:opacity-50';
const ghost = 'flex items-center justify-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC] disabled:opacity-50';

const KIND_ICON: Record<ErrandKind, typeof ShoppingBasket> = { market: ShoppingBasket, essentials: Flame, moving: Truck, vendor: Store };
type NewKind = Exclude<ErrandKind, 'vendor'>;
const TOP: Record<NewKind, { art: ArtName; width: number; text: string; steps: [string, string, string] }> = {
  market: { art: 'market', width: 58, text: 'A verified shopper goes to the market for you, with your list.', steps: ['Give your list', 'Approve photos and prices', 'Receive it with a code'] },
  essentials: { art: 'gas', width: 48, text: 'Gas bottles and drinking water, at a fixed price, up to your door.', steps: ['Choose your bottles', 'Keep the empty one ready', 'Receive it with a code'] },
  moving: { art: 'truck', width: 62, text: 'A truck and helpers, for one piece of furniture or a whole home.', steps: ['Give the two addresses', 'Film or count the rooms', 'Get a fixed price'] },
};

/** One page for each need: its own words, its own fields, and the order under way. */
export function ErrandPage({ kind, onNavigate }: { kind: NewKind; onNavigate: (v: string) => void }) {
  const { profile } = useAuth();
  const [mine, setMine] = useState<Errand[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [cycles, setCycles] = useState<HouseholdCycle[]>([]);
  const [again, setAgain] = useState<string | undefined>(() => { try { const v = sessionStorage.getItem('mbx:again'); sessionStorage.removeItem('mbx:again'); return v ?? undefined; } catch { return undefined; } });
  const [round, setRound] = useState(0);
  const load = async () => {
    if (!profile) return;
    const { data } = await supabase.from('errands').select('*').eq('customer_id', profile.id).eq('kind', kind).in('status', ACTIVE).order('created_at', { ascending: false }).limit(5);
    setMine((data as Errand[]) ?? []);
    if (kind === 'essentials') { const { data: c } = await supabase.from('household_cycles').select('*').eq('user_id', profile.id); setCycles((c as HouseholdCycle[]) ?? []); }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [profile?.id, kind]);
  const top = TOP[kind];
  return (
    <div className="mx-auto max-w-5xl">
      <ServiceTop art={top.art} width={top.width} title={KIND_LABEL[kind]} text={top.text} steps={top.steps} />
      {mine.length > 0 && <Card className="mb-4 divide-y divide-[#F1EEE5] border-[#E9DDB4]">{mine.map((e) => <ErrandRow key={e.id} e={e} onOpen={setOpen} />)}</Card>}
      <DueSoon cycles={cycles} onAgain={(c) => { setAgain(c.catalog_id ?? undefined); setRound((n) => n + 1); }} />
      <NewErrand key={round} kind={kind} catalogId={again} onNavigate={onNavigate} onPlaced={(id) => { setRound((n) => n + 1); setAgain(undefined); void load(); setOpen(id); window.scrollTo({ top: 0 }); }} />
      {kind === 'moving' && <button onClick={() => onNavigate('send')} className="mt-4 flex min-h-[52px] w-full items-center gap-3 rounded-2xl border border-[#ECE8DD] bg-white px-4 text-left text-[13px] text-[#475569]"><Package size={18} className="shrink-0 text-[#A8861B]" /><span className="min-w-0 flex-1"><b className="text-[#0F172A]">Only a box or two?</b> <span>A parcel in the city costs less.</span></span><ChevronRight size={16} className="shrink-0 text-[#A8861B]" /></button>}
      {open && <ErrandDetail id={open} onClose={() => { setOpen(null); void load(); }} />}
    </div>
  );
}

function DueSoon({ cycles, onAgain }: { cycles: HouseholdCycle[]; onAgain: (c: HouseholdCycle) => void }) {
  const due = cycles.filter((c) => c.remind && c.next_due && new Date(c.next_due).getTime() - Date.now() < 3 * 86400_000);
  return <>{due.map((c) => (
    <Card key={c.kind} className="mb-4 flex flex-wrap items-center gap-3 border-[#FDE68A] bg-[#FFFBEB] p-4">
      <Bell size={18} className="text-[#B45309]" />
      <p className="flex-1 text-sm text-[#78350F]"><span className="font-semibold">{c.kind === 'gas' ? 'Your gas' : 'Your drinking water'} usually runs out around {new Date(c.next_due!).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}.</span> Order now and it comes to {c.address?.split(',')[0] ?? 'you'}.</p>
      <button onClick={() => onAgain(c)} className={primary}>Order again</button>
    </Card>
  ))}</>;
}

/** Everything ordered: baskets, gas, moves and shops, the ones under way first. */
export function CustomerErrands({ onNavigate }: { onNavigate: (v: string) => void }) {
  const { profile } = useAuth();
  const [errands, setErrands] = useState<Errand[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [cycles, setCycles] = useState<HouseholdCycle[]>([]);
  const load = async () => {
    if (!profile) return;
    const [{ data: e }, { data: c }] = await Promise.all([
      supabase.from('errands').select('*').eq('customer_id', profile.id).order('created_at', { ascending: false }).limit(50),
      supabase.from('household_cycles').select('*').eq('user_id', profile.id),
    ]);
    setErrands((e as Errand[]) ?? []);
    setCycles((c as HouseholdCycle[]) ?? []);
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [profile?.id]);
  const now = (errands ?? []).filter((e) => ACTIVE.includes(e.status)), past = (errands ?? []).filter((e) => !ACTIVE.includes(e.status));
  const starts: [string, ArtName, number, string][] = [['market', 'market', 36, 'Market basket'], ['essentials', 'gas', 28, 'Gas and water'], ['shops', 'shops', 34, 'Shops']];
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="My orders" subtitle="Market, gas, shops and moves: follow what is under way, find what you ordered." />
      <DueSoon cycles={cycles} onAgain={(c) => { try { if (c.catalog_id) sessionStorage.setItem('mbx:again', c.catalog_id); } catch { /* storage unavailable */ } onNavigate('essentials'); }} />
      <div className="mb-5 grid grid-cols-3 gap-2.5">{starts.map(([v, art, w, name]) => <button key={v} onClick={() => onNavigate(v)} className="flex min-h-[84px] flex-col items-center justify-end gap-1.5 rounded-2xl border border-[#ECE8DD] bg-white px-1.5 pb-2.5 pt-3 text-center text-[12.5px] font-semibold leading-tight text-[#0F172A]"><ServiceArt name={art} width={w} /><span>{name}</span></button>)}</div>
      {errands === null ? <Loader2 className="mx-auto my-8 animate-spin text-[#5B6B82]" /> : errands.length === 0 ? <ErrandList errands={[]} onOpen={setOpen} /> : <>
        {now.length > 0 && <><h2 className="mb-2 px-1 font-display text-[15px] font-semibold text-[#0F172A]">Under way</h2><div className="mb-5"><ErrandList errands={now} onOpen={setOpen} /></div></>}
        {past.length > 0 && <><h2 className="mb-2 px-1 font-display text-[15px] font-semibold text-[#0F172A]">Past orders</h2><ErrandList errands={past} onOpen={setOpen} /></>}
      </>}
      {cycles.length > 0 && <Reminders cycles={cycles} onChange={load} />}
      {open && <ErrandDetail id={open} onClose={() => { setOpen(null); void load(); }} />}
    </div>
  );
}

function ErrandList({ errands, onOpen }: { errands: Errand[]; onOpen: (id: string) => void }) {
  if (!errands.length) return <Card className="p-8"><EmptyState icon={<ShoppingBasket size={22} />} title="No orders yet" subtitle="Your baskets, gas, shop orders and moves will appear here." /></Card>;
  return (
    <Card className="divide-y divide-[#F1F5F9]">
      {errands.map((e) => <ErrandRow key={e.id} e={e} onOpen={onOpen} />)}
    </Card>
  );
}

function ErrandRow({ e, onOpen }: { e: Errand; onOpen: (id: string) => void }) {
        const Icon = KIND_ICON[e.kind];
        return (
          <button onClick={() => onOpen(e.id)} className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition hover:bg-[#F8FAFC]">
            <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${ACTIVE.includes(e.status) ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#F1F5F9] text-[#5B6B82]'}`}><Icon size={18} /></span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">{KIND_LABEL[e.kind]} · {e.code}{e.for_someone_else && <Gift size={13} className="text-[#B45309]" />}</span>
              <span className="block truncate text-xs text-[#5B6B82]">{STATUS_LABEL[e.status]} · {e.for_someone_else ? `for ${e.recipient_name.split(' ')[0]}, ` : ''}{e.address.split(',')[0]} · {new Date(e.created_at).toLocaleDateString('fr-FR')}</span>
            </span>
            <span className="text-right text-sm font-semibold text-[#0F172A]">{xaf(e.charged_amount ?? e.estimate + e.delivery_fee + e.service_fee)}{e.status === 'awaiting_approval' && <span className="mt-0.5 block rounded-full bg-[#FEF3C7] px-2 py-0.5 text-[11px] font-bold text-[#92400E]">Your OK needed</span>}</span>
            <ChevronRight size={16} className="text-[#CBD5E1]" />
          </button>
        );
}

function Reminders({ cycles, onChange }: { cycles: HouseholdCycle[]; onChange: () => void }) {
  return (
    <Card className="mt-5 p-5">
      <SectionHeader title="Reminders" subtitle="We learn how long your gas and water last and message you a couple of days before." />
      <div className="space-y-2">
        {cycles.map((c) => (
          <div key={c.kind} className="flex items-center justify-between rounded-xl bg-[#F8FAFC] px-3 py-2.5 text-sm">
            <span><span className="font-semibold">{c.kind === 'gas' ? 'Gas' : c.kind === 'water' ? 'Drinking water' : 'Other'}</span><span className="text-[#5B6B82]"> · every ~{Math.round(c.avg_days ?? 0)} days · next around {c.next_due ? new Date(c.next_due).toLocaleDateString('fr-FR') : '—'}</span></span>
            <button onClick={async () => { await rpc('set_household_reminder', { p_kind: c.kind, p_remind: !c.remind }); onChange(); }} className={ghost}>
              {c.remind ? <><Bell size={13} /> On</> : <><BellOff size={13} /> Off</>}
            </button>
          </div>
        ))}
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Placing an errand
// ---------------------------------------------------------------------------
interface Market { id: string; name: string; city: string; latitude: number | null; longitude: number | null }

/** A numbered part of the form. */
function Step({ n, title, text }: { n: number; title: string; text?: string }) {
  return <div className="mb-3 flex items-start gap-2.5"><span aria-hidden translate="no" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#047857] text-[13px] font-semibold text-white">{n}</span><div className="min-w-0 pt-0.5"><h2 className="font-display text-[16px] font-semibold leading-tight text-[#0F172A]">{title}</h2>{text && <p className="mt-0.5 text-xs text-[#5B6B82]">{text}</p>}</div></div>;
}

function NewErrand({ kind, catalogId, onNavigate, onPlaced }: { kind: NewKind; catalogId?: string; onNavigate: (v: string) => void; onPlaced: (id: string) => void }) {
  const { profile, refreshProfile } = useAuth();
  // Too big for a parcel: the two addresses are already typed.
  const [route] = useState<{ from?: string; to?: string }>(() => { if (kind !== 'moving') return {}; try { const v = sessionStorage.getItem('mbx:moving'); sessionStorage.removeItem('mbx:moving'); return v ? JSON.parse(v) as { from?: string; to?: string } : {}; } catch { return {}; } });
  const [forOther, setForOther] = useState(false);
  const [recipientName, setRecipientName] = useState('');
  const [recipientPhone, setRecipientPhone] = useState('');
  const [address, setAddress] = useState(route.to ?? '');
  const [addressNote, setAddressNote] = useState('');
  const [note, setNote] = useState('');
  const [when, setWhen] = useState('');
  const [items, setItems] = useState<DraftItem[]>([]);
  const [listText, setListText] = useState('');
  const [markets, setMarkets] = useState<Market[]>([]);
  const [usual, setUsual] = useState<{ name: string; unit: string }[]>([]);
  const [marketId, setMarketId] = useState('');
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [qty, setQty] = useState<Record<string, number>>(catalogId ? { [catalogId]: 1 } : {});
  const [pay, setPay] = useState<'wallet' | 'cash'>('wallet');
  // moving
  const [fromAddress, setFromAddress] = useState(route.from ?? '');
  const [bedrooms, setBedrooms] = useState(1);
  const [floorsFrom, setFloorsFrom] = useState(0);
  const [floorsTo, setFloorsTo] = useState(0);
  const [helpers, setHelpers] = useState(2);
  const [moving, setMoving] = useState<MovingEstimate | null>(null);
  const [volume, setVolume] = useState(0);

  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [quote, setQuote] = useState<(Quote & { payload: Record<string, unknown> }) | null>(null);
  const [recording, setRecording] = useState<Awaited<ReturnType<typeof startRecording>> | null>(null);
  const photoRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (kind === 'market') supabase.from('market_prices').select('name, unit').order('name').limit(24).then(({ data }) => setUsual((data as { name: string; unit: string }[]) ?? []));
    if (kind === 'market') supabase.from('cameroonian_locations').select('id, name, city, latitude, longitude').eq('category', 'market').order('name').then(({ data }) => setMarkets((data as Market[]) ?? []));
    if (kind === 'essentials') supabase.from('errand_catalog').select('*').eq('is_active', true).order('sort').then(({ data }) => setCatalog((data as CatalogItem[]) ?? []));
  }, []);
  useEffect(() => { setQuote(null); }, [kind, forOther, recipientName, recipientPhone, address, items, marketId, qty, pay, fromAddress, volume, helpers, floorsFrom, floorsTo, when]);

  const run = async (what: string, fn: () => Promise<void>) => {
    setBusy(what); setError('');
    try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(null); }
  };
  const addParsed = (parsed: { items: DraftItem[]; hint: string }) => {
    if (parsed.hint !== 'market' && parsed.items.length <= 2) { onNavigate('essentials'); return; }
    if (!parsed.items.length) throw new Error('No item recognised. Write one item per line, e.g. "2 kg riz".');
    setItems((cur) => [...cur, ...parsed.items].slice(0, 40));
    setListText('');
  };

  const toggleVoice = () => run('voice', async () => {
    if (!recording) {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot record. Type the list instead.');
      setRecording(await startRecording());
      return;
    }
    const blob = await recording.stop();
    setRecording(null);
    const { text } = await transcribeVoice(blob);
    addParsed(await parseListText(text));
  });

  const buildPayload = async (): Promise<Record<string, unknown>> => {
    if (!address.trim()) throw new Error(kind === 'moving' ? 'Add the new address.' : 'Add the delivery address.');
    const to = await geocodeAddress(address);
    const base: Record<string, unknown> = {
      kind, address, lat: to?.lat ?? null, lng: to?.lng ?? null, address_note: addressNote || null, note: note || null,
      scheduled_for: when ? new Date(when).toISOString() : null, payment_method: kind === 'essentials' ? pay : 'wallet',
      for_someone_else: forOther, recipient_name: forOther ? recipientName : null, recipient_phone: forOther ? recipientPhone : null,
    };
    if (kind === 'market') {
      if (!items.length) throw new Error('Add at least one item to your list.');
      const m = markets.find((x) => x.id === marketId);
      return { ...base, items, market_name: m ? `${m.name}, ${m.city}` : null, market_lat: m?.latitude ?? null, market_lng: m?.longitude ?? null };
    }
    if (kind === 'essentials') {
      const chosen = catalog.filter((c) => (qty[c.id] ?? 0) > 0).map((c) => ({ catalog_id: c.id, name: c.name, qty: qty[c.id], unit: c.unit }));
      if (!chosen.length) throw new Error('Choose at least one item.');
      return { ...base, items: chosen };
    }
    if (!fromAddress.trim()) throw new Error('Add the current address.');
    if (!volume) throw new Error('Estimate the volume first (video or number of bedrooms).');
    const from = await geocodeAddress(fromAddress);
    return { ...base, details: { from_address: fromAddress, from_lat: from?.lat ?? null, from_lng: from?.lng ?? null, volume_m3: volume, helpers, floors_from: floorsFrom, floors_to: floorsTo, inventory: moving?.items ?? [], ai_summary: moving?.summary ?? null } };
  };

  const getQuote = () => run('quote', async () => {
    if (forOther && (!recipientName.trim() || recipientPhone.replace(/\D/g, '').length < 8)) throw new Error('Add the name and phone number of the person receiving.');
    const payload = await buildPayload();
    setQuote({ ...(await rpc<Quote>('errand_quote', { p: payload })), payload });
  });
  const place = () => run('place', async () => {
    if (!quote) return;
    const r = await rpc<{ id: string }>('create_errand', { p: quote.payload });
    refreshProfile();
    onPlaced(r.id);
  });

  const need = quote ? (quote.kind === 'market' ? quote.hold : quote.total_estimate) : 0;
  const low = Boolean(quote && pay === 'wallet' && quote.wallet_balance < need);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[1.35fr_1fr]">
      <div className="space-y-5">
        {kind === 'market' && (
          <Card className="p-5">
            <Step n={1} title="Your list" text="Tap the usual items, write, photograph or say your list. You can correct it." />
            {usual.length > 0 && <div className="no-scrollbar -mx-5 mb-3 flex gap-2 overflow-x-auto px-5">{usual.map((u) => { const n = items.find((x) => x.name === u.name)?.qty ?? 0; return <button key={u.name} data-set={n > 0} aria-pressed={n > 0} onClick={() => setItems(n ? items.map((x) => (x.name === u.name ? { ...x, qty: x.qty + 1 } : x)) : [...items, { name: u.name, qty: 1, unit: u.unit }].slice(0, 40))} className="mbx-choice flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-[13px] font-semibold"><Plus size={13} /> <span>{u.name}</span>{n > 0 && <b translate="no" className="text-[#047857]">{n}</b>}</button>; })}</div>}
            <textarea value={listText} onChange={(e) => setListText(e.target.value)} rows={3} placeholder={'2 kg de riz\n1 L huile\n3 tas de tomates, pain'} className={field} />
            <div className="mt-2 flex flex-wrap gap-2">
              <button disabled={!listText.trim() || Boolean(busy)} onClick={() => run('parse', async () => addParsed(await parseListText(listText)))} className={ghost}>{busy === 'parse' ? <Loader2 size={13} className="animate-spin" /> : <Wand2 size={13} />} Read my list</button>
              <button disabled={Boolean(busy)} onClick={() => photoRef.current?.click()} className={ghost}>{busy === 'photo' ? <Loader2 size={13} className="animate-spin" /> : <Camera size={13} />} Photo of my list</button>
              <button disabled={Boolean(busy) && busy !== 'voice'} onClick={toggleVoice} className={`${ghost} ${recording ? 'border-[#FCA5A5] bg-[#FEF2F2] text-[#B91C1C]' : ''}`}>
                {recording ? <><Square size={12} /> Stop and read</> : busy === 'voice' ? <><Loader2 size={13} className="animate-spin" /> Listening…</> : <><Mic size={13} /> Voice note</>}
              </button>
              <input ref={photoRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) run('photo', async () => addParsed(await parseListPhoto(f))); }} />
            </div>
            {items.length > 0 && (
              <div className="mt-4 space-y-2">
                {items.map((it, i) => (
                  <div key={i} className="grid grid-cols-[1fr_70px_80px_32px] items-center gap-2">
                    <input value={it.name} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} className={field} aria-label="Item" />
                    <input type="number" min={0.1} step={0.5} value={it.qty} onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, qty: Number(e.target.value) || 1 } : x)))} className={field} aria-label="Quantity" />
                    <input value={it.unit} placeholder="unit" onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, unit: e.target.value } : x)))} className={field} aria-label="Unit" />
                    <button onClick={() => setItems(items.filter((_, j) => j !== i))} className="flex h-9 w-8 items-center justify-center rounded-lg text-[#5B6B82] hover:bg-[#FEF2F2] hover:text-[#B91C1C]" aria-label="Remove"><Trash2 size={15} /></button>
                  </div>
                ))}
              </div>
            )}
            <button onClick={() => setItems([...items, { name: '', qty: 1, unit: '' }])} className={`${ghost} mt-3`}><Plus size={13} /> Add an item</button>
            <label className="mt-4 block"><span className={label}>Where to shop</span>
              <select value={marketId} onChange={(e) => setMarketId(e.target.value)} className={field}>
                <option value="">The shopper chooses (nearest good shop)</option>
                {markets.map((m) => <option key={m.id} value={m.id}>{m.name}, {m.city}</option>)}
              </select>
            </label>
          </Card>
        )}

        {kind === 'essentials' && (
          <Card className="p-5">
            <Step n={1} title="Your bottles" text="Gas is a refill: give the empty bottle of the same size to the driver." />
            {catalog.length === 0 && <p className="text-sm text-[#5B6B82]">No products yet. MboaExpress adds them in the admin console.</p>}
            {([['gas', 'Gas'], ['water', 'Drinking water'], ['other', 'Other']] as const).map(([group, name]) => { const list = catalog.filter((c) => c.kind === group); return list.length > 0 && <section key={group} className="mt-3 first-of-type:mt-0"><h3 className="mb-2 text-[13px] font-semibold text-[#475569]">{name}</h3><div className="grid gap-2 sm:grid-cols-2">
              {list.map((c) => (
                <div key={c.id} className={`flex items-center justify-between rounded-xl border p-3 ${(qty[c.id] ?? 0) > 0 ? 'border-[#047857] bg-[#ECFDF5]' : 'border-[#E2E8F0]'}`}>
                  <span><span className="block text-sm font-semibold">{c.name}</span><span className="text-xs text-[#5B6B82]">{xaf(c.price)} / {c.unit}</span></span>
                  <span className="flex items-center gap-1.5">
                    <button onClick={() => setQty({ ...qty, [c.id]: Math.max(0, (qty[c.id] ?? 0) - 1) })} className="h-11 w-11 rounded-xl border border-[#E2E8F0] bg-white text-lg font-semibold" aria-label={`Less ${c.name}`}>−</button>
                    <span className="w-5 text-center text-sm font-semibold">{qty[c.id] ?? 0}</span>
                    <button onClick={() => setQty({ ...qty, [c.id]: Math.min(10, (qty[c.id] ?? 0) + 1) })} className="h-11 w-11 rounded-xl border border-[#E2E8F0] bg-white text-lg font-semibold" aria-label={`More ${c.name}`}>+</button>
                  </span>
                </div>
              ))}
            </div></section>; })}
            {!forOther && (
              <div className="mt-4 grid grid-cols-2 gap-2 rounded-xl bg-[#F1F5F9] p-1 text-xs font-semibold">
                {(['wallet', 'cash'] as const).map((p) => <button key={p} onClick={() => setPay(p)} className={`rounded-lg py-2 ${pay === p ? 'bg-white shadow-sm' : 'text-[#5B6B82]'}`}>{p === 'wallet' ? 'Pay from wallet' : 'Cash at delivery'}</button>)}
              </div>
            )}
          </Card>
        )}

        {kind === 'moving' && (
          <Card className="p-5">
            <Step n={1} title="From where to where" />
            <div className="space-y-3"><LocationAutocomplete label="Current address" value={fromAddress} onChange={setFromAddress} icon="pickup" placeholder="Where we collect" />
            <LocationAutocomplete label="New address" value={address} onChange={setAddress} icon="destination" placeholder="Neighbourhood or landmark" /></div>
            <div className="mt-5"><Step n={2} title="What there is to move" text="Film each room for a few seconds, or count the rooms: we work out the truck and the helpers. You can correct." /></div>
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <label><span className={label}>Bedrooms</span><input type="number" min={0} max={8} value={bedrooms} onChange={(e) => setBedrooms(Number(e.target.value))} className={field} /></label>
              <label><span className={label}>Floor (from)</span><input type="number" min={0} max={20} value={floorsFrom} onChange={(e) => setFloorsFrom(Number(e.target.value))} className={field} /></label>
              <label><span className={label}>Floor (to)</span><input type="number" min={0} max={20} value={floorsTo} onChange={(e) => setFloorsTo(Number(e.target.value))} className={field} /></label>
              <label><span className={label}>Helpers</span><input type="number" min={0} max={8} value={helpers} onChange={(e) => setHelpers(Number(e.target.value))} className={field} /></label>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button disabled={Boolean(busy)} onClick={() => videoRef.current?.click()} className={ghost}>{busy === 'video' ? <Loader2 size={13} className="animate-spin" /> : <Video size={13} />} Estimate from a video</button>
              <button disabled={Boolean(busy)} onClick={() => run('rooms', async () => { const r = await estimateMoving([], bedrooms, note); setMoving(r); setVolume(r.volume_m3); setHelpers(r.helpers); })} className={ghost}>{busy === 'rooms' ? <Loader2 size={13} className="animate-spin" /> : <Package size={13} />} Estimate from the rooms</button>
              <input ref={videoRef} type="file" accept="video/*" capture="environment" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) run('video', async () => { const frames = await videoFrames(f); const r = await estimateMoving(frames, bedrooms, note); setMoving(r); setVolume(r.volume_m3); setHelpers(r.helpers); }); }} />
            </div>
            {moving && (
              <div className="mt-4 rounded-xl bg-[#F8FAFC] p-3 text-sm">
                <p className="font-semibold">{moving.summary}</p>
                {moving.items.length > 0 && <p className="mt-1 text-xs text-[#5B6B82]">{moving.items.map((i) => `${i.qty > 1 ? `${i.qty}× ` : ''}${i.name}`).join(', ')}</p>}
                <label className="mt-3 flex items-center gap-2 text-xs"><span className="font-semibold text-[#475569]">Volume (m³)</span>
                  <input type="number" min={0.5} max={80} step={0.5} value={volume} onChange={(e) => setVolume(Number(e.target.value))} className="w-24 rounded-lg border border-[#E2E8F0] px-2 py-1.5" />
                </label>
                <p className="mt-1 text-[12px] text-[#5B6B82]">The mover checks the volume on arrival; a big difference is settled with support.</p>
              </div>
            )}
          </Card>
        )}
      </div>

      <div className="space-y-4 lg:sticky lg:top-4 lg:self-start">
        <Card className="p-5">
          <Step n={kind === 'moving' ? 3 : 2} title={kind === 'moving' ? 'When, and for whom' : 'Where and when'} />
          <div className="mb-4 grid grid-cols-2 gap-2 rounded-xl bg-[#F1F5F9] p-1 text-xs font-semibold">
            <button onClick={() => setForOther(false)} className={`rounded-lg py-2 ${!forOther ? 'bg-white shadow-sm' : 'text-[#5B6B82]'}`}>For me</button>
            <button onClick={() => { setForOther(true); setPay('wallet'); }} className={`flex items-center justify-center gap-1.5 rounded-lg py-2 ${forOther ? 'bg-white shadow-sm' : 'text-[#5B6B82]'}`}><Gift size={13} /> For someone else</button>
          </div>
          {forOther && (
            <div className="mb-3 rounded-xl bg-[#FFFBEB] p-3">
              <p className="mb-2 text-xs text-[#78350F]">Abroad? Top up your wallet by card, then send shopping to your family. They receive a text with a tracking link and the delivery code; you get the photos.</p>
              <div className="grid gap-2 sm:grid-cols-2">
                <input value={recipientName} onChange={(e) => setRecipientName(e.target.value)} placeholder="Their name" className={field} />
                <input value={recipientPhone} onChange={(e) => setRecipientPhone(e.target.value)} placeholder="Their phone (6XX XX XX XX)" type="tel" className={field} />
              </div>
            </div>
          )}
          {kind !== 'moving' && <LocationAutocomplete label="Deliver to" value={address} onChange={setAddress} placeholder="Neighbourhood or landmark" />}
          <input value={addressNote} onChange={(e) => setAddressNote(e.target.value)} placeholder="Directions (gate colour, floor, next to…)" className={`${field} mt-2`} />
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <DateBox label="When (optional)" value={when} onChange={setWhen} />
            <label><span className={label}>Note for the driver</span><input value={note} onChange={(e) => setNote(e.target.value)} placeholder={kind === 'market' ? 'e.g. ripe plantains' : kind === 'moving' ? 'e.g. narrow stairs, piano' : 'e.g. call at the gate'} className={field} /></label>
          </div>
        </Card>
        <Card className="p-5">
          <Step n={kind === 'moving' ? 4 : 3} title="The price" text={kind === 'market' ? `We hold the estimate + ${quote?.margin_pct ?? 15}% and charge only what the shopper really pays, after your OK.` : 'Fixed price, charged at delivery.'} />
          {!quote ? (
            <button onClick={getQuote} disabled={Boolean(busy)} className={`${primary} w-full`}>{busy === 'quote' ? <Loader2 size={16} className="animate-spin" /> : null} See the price</button>
          ) : (
            <>
              {quote.items.length > 0 && (
                <div className="mb-3 max-h-48 space-y-1 overflow-y-auto text-xs">
                  {quote.items.map((i, k) => (
                    <div key={k} className="flex justify-between gap-2"><span className="truncate">{i.qty !== 1 || i.unit ? `${i.qty} ${i.unit} ` : ''}{i.name}</span><span className="shrink-0 text-[#5B6B82]">~{xaf(i.est_price)}{i.source === 'default' && ' *'}</span></div>
                  ))}
                </div>
              )}
              {kind !== 'moving' && <DetailRow label="Goods (estimate)" value={xaf(quote.estimate)} />}
              <DetailRow label={kind === 'moving' ? `Move (${volume} m³, ${helpers} helpers)` : `Delivery (${quote.distance_km} km)`} value={xaf(quote.delivery_fee)} />
              {quote.service_fee > 0 && <DetailRow label="Service" value={xaf(quote.service_fee)} />}
              <DetailRow label="Estimated total" value={xaf(quote.total_estimate)} strong />
              {pay === 'wallet' && <DetailRow label={kind === 'market' ? 'Held now from your wallet' : 'Held now'} value={xaf(quote.hold)} />}
              {quote.items.some((i) => i.source === 'default') && <p className="mt-1 text-[12px] text-[#5B6B82]">* No usual price known: rough estimate. The shopper shows you the real price before buying.</p>}
              {low && <p className="mt-3 rounded-xl bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#B91C1C]">Your wallet has {xaf(quote.wallet_balance)}. Top up {xaf(need - quote.wallet_balance)} in Wallet first.</p>}
              <button onClick={place} disabled={Boolean(busy) || low} className={`${primary} mt-4 w-full`}>{busy === 'place' ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />} {forOther ? `Send to ${recipientName.split(' ')[0] || 'them'}` : 'Confirm the order'}</button>
            </>
          )}
          {error && <p role="alert" className="mt-3 rounded-xl bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#B91C1C]">{error}</p>}
          <p className="mt-4 flex items-start gap-2 text-[12px] text-[#5B6B82]"><ShieldCheck size={14} className="mt-0.5 shrink-0 text-[#047857]" /> Verified drivers. A 4-digit delivery code is needed at the door. Wallet balance: {xaf(profile?.wallet_balance ?? 0)}.</p>
        </Card>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// One errand (customer)
// ---------------------------------------------------------------------------
function ItemPhoto({ path, alt }: { path: string | null; alt: string }) {
  const url = useErrandPhoto(path);
  if (!path) return null;
  return url ? <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={alt} className="h-14 w-14 rounded-lg object-cover ring-1 ring-[#E2E8F0]" /></a> : <span className="block h-14 w-14 animate-pulse rounded-lg bg-[#F1F5F9]" />;
}

export function ErrandDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { refreshProfile, profile } = useAuth();
  const { errand: e, items, reload } = useErrand(id);
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const driver = useErrandDriver(id, Boolean(e && ['accepted', 'shopping', 'awaiting_approval', 'approved', 'delivering'].includes(e.status)));
  // The code is issued when a courier accepts (a new one if another courier takes over).
  useEffect(() => { supabase.from('errand_codes').select('code').eq('errand_id', id).maybeSingle().then(({ data }) => setCode((data as { code: string } | null)?.code ?? null)); }, [id, e?.status, e?.driver_id]);
  const atDoor = Boolean(e && e.status === 'delivering' && e.arrived_at);
  const [doorPromptSeen, setDoorPromptSeen] = useState(false);
  useEffect(() => { if (atDoor && !doorPromptSeen) navigator.vibrate?.([200, 100, 200]); }, [atDoor, doorPromptSeen]);
  // Delivery codes kept on the phone for a power cut, removed once delivered.
  useEffect(() => {
    if (!profile?.id || !e || e.customer_id !== profile.id) return;
    const list = (readOffline<OfflineCode[]>(profile.id, 'codes') ?? []).filter((c) => c.errandId !== e.id);
    if (code && !['delivered', 'cancelled'].includes(e.status)) list.push({ errandId: e.id, ref: e.code, code, address: e.address });
    saveOffline<OfflineCode[]>(profile.id, 'codes', list.slice(-5), 72);
  }, [profile?.id, e?.id, e?.status, code]);
  const [driverName, setDriverName] = useState<string | null>(null);
  useEffect(() => {
    if (!e?.driver_id) return;
    supabase.rpc('errand_driver_name', { p_errand: id }).then(({ data }) => setDriverName((data as string | null) ?? null));
  }, [id, e?.driver_id]);
  const receiptUrl = useErrandPhoto(e?.receipt_path);
  const proofUrl = useErrandPhoto(e?.proof_path);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await fn(); reload(); refreshProfile(); } catch (x) { setError(x instanceof Error ? x.message : String(x)); } finally { setBusy(false); }
  };
  const trackUrl = e ? `${window.location.origin}/?o=${e.track_token.slice(0, 16)}` : '';
  // The shop's phone, and whether the courier was already rated.
  const [shopPhone, setShopPhone] = useState<string | null>(null);
  useEffect(() => {
    if (!e?.vendor_id) { setShopPhone(null); return; }
    void supabase.rpc('order_shop_phone', { p_errand: e.id }).then(({ data }) => setShopPhone((data as string | null) ?? null));
  }, [e?.vendor_id]);
  const canRate = Boolean(e && e.status === 'delivered' && e.driver_id && e.customer_id === profile?.id && e.delivered_at && Date.now() - new Date(e.delivered_at).getTime() < 14 * 24 * 3600_000);
  const [rated, setRated] = useState(true);
  useEffect(() => {
    if (!canRate) return;
    supabase.from('ride_reviews').select('id').eq('errand_id', id).limit(1).then(({ data }) => setRated(Boolean(data && data.length > 0)));
  }, [id, canRate]);
  const basketTotal = useMemo(() => items.filter((i) => i.status === 'found' || i.status === 'substituted').reduce((s, i) => s + (i.actual_price ?? 0), 0), [items]);

  if (!e) return <Drawer open onClose={onClose} title="Errand"><Loader2 className="mx-auto animate-spin text-[#5B6B82]" /></Drawer>;
  const canCancel = ['searching', 'accepted', 'shopping', 'awaiting_approval'].includes(e.status) && !(e.kind !== 'market' && e.picked_up_at)
    && (e.kind !== 'vendor' || e.vendor_status === 'pending');
  const dest = e.lat != null && e.lng != null ? { lat: e.lat, lng: e.lng } : null;
  const origin = e.market_lat != null && e.market_lng != null ? { lat: e.market_lat, lng: e.market_lng } : null;

  return (
    <Drawer open onClose={onClose} wide title={KIND_LABEL[e.kind]} subtitle={`${translate(STATUS_LABEL[e.status])} · ${e.code}`}
      footer={e.status === 'awaiting_approval' ? (
        <button disabled={busy} onClick={() => act(() => rpc('approve_errand', { p_errand: e.id }))} className={`${primary} w-full`}>
          {busy ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />} Approve {xaf(basketTotal + e.delivery_fee + e.service_fee)}
        </button>
      ) : canCancel ? (
        <button disabled={busy} onClick={() => { if (window.confirm('Cancel this errand? Any amount held comes back to your wallet.')) act(() => rpc('cancel_errand', { p_errand: e.id, p_reason: null })); }} className={`${ghost} w-full py-3 text-[#B91C1C]`}><XCircle size={15} /> Cancel the errand</button>
      ) : undefined}>
      <OrderTracker info={{
        kind: e.kind, status: e.status, shopStatus: e.vendor_status, shop: e.kind === 'vendor' ? e.market_name?.split(',')[0] : null, courier: driverName,
        slotFrom: e.slot_from, slotTo: e.slot_to, atDoor, holdUntil: e.vendor_status === 'ready' && ['searching', 'accepted'].includes(e.status) ? e.vendor_hold_until : null,
      }} />
      {(driver || dest) && ['accepted', 'shopping', 'awaiting_approval', 'approved', 'delivering'].includes(e.status) && (
        <div className="relative isolate mb-4 h-48 overflow-hidden rounded-2xl"><LiveMap pickup={origin} destination={dest} vehicles={driver ? [driver] : []} /></div>
      )}
      {e.kind === 'vendor' && e.market_name && ACTIVE.includes(e.status) && (
        <div className="mb-4 flex items-center gap-3 rounded-2xl border border-[#E2E8F0] p-3.5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#F1F5F9] text-[#475569]"><Store size={20} /></span>
          <div className="min-w-0 flex-1"><p className="text-xs text-[#5B6B82]">Shop</p><p className="truncate text-sm font-semibold">{e.market_name.split(',')[0]}</p></div>
          {shopPhone && <a href={`tel:${shopPhone}`} aria-label={`Call ${e.market_name.split(',')[0]}`} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#047857] text-white"><Phone size={18} /></a>}
        </div>
      )}
      {atDoor && !doorPromptSeen && code && (
        <div role="alertdialog" aria-labelledby="door-title" className="mb-4 rounded-2xl border-2 border-[#047857] bg-[#ECFDF5] p-4 text-center">
          <p id="door-title" className="text-sm font-semibold text-[#065F46]">{driverName ?? 'Your courier'} is at the door</p>
          <p className="mt-1 text-xs text-[#047857]">Check the goods{e.for_someone_else ? ` with ${e.recipient_name.split(' ')[0]}` : ''}, then give this code. The courier types it to finish the delivery.</p>
          <p className="mt-3 font-display text-4xl font-bold tracking-[0.4em] text-[#0F172A]" aria-label={`Delivery code ${code.split('').join(' ')}`}>{code}</p>
          <button onClick={() => setDoorPromptSeen(true)} className="mt-3 rounded-xl bg-[#047857] px-4 py-2 text-xs font-semibold text-white">OK</button>
        </div>
      )}
      {e.status === 'searching' && (
        <p className="mb-4 flex items-center gap-2 rounded-xl bg-[#F8FAFC] px-3 py-2 text-xs text-[#475569]"><KeyRound size={14} className="text-[#5B6B82]" /> Your 4-digit delivery code appears here as soon as a courier accepts{e.for_someone_else ? `, and ${e.recipient_name.split(' ')[0]} receives it by SMS` : ''}.</p>
      )}
      {code && ['accepted', 'shopping', 'awaiting_approval', 'approved', 'delivering'].includes(e.status) && (
        <div className="mb-4 flex items-center gap-3 rounded-2xl bg-[#0F172A] px-4 py-3 text-white">
          <KeyRound size={18} className="text-[#FACC15]" />
          <span className="flex-1 text-xs text-white/70">Delivery code: give it at the door only{e.for_someone_else ? ` (we text it to ${e.recipient_name.split(' ')[0]})` : ''}</span>
          <span className="font-display text-2xl font-bold tracking-[0.3em]">{code}</span>
        </div>
      )}
      {e.status === 'awaiting_approval' && (
        <p className="mb-3 rounded-xl bg-[#FEF3C7] px-3 py-2 text-xs text-[#78350F]">Check the photos and prices. Remove anything you do not want, then approve: the shopper pays the sellers only after your OK.</p>
      )}
      {items.length > 0 && (
        <div className="mb-4 space-y-2">
          {items.map((i) => <BasketLine key={i.id} item={i} canDecline={e.kind === 'market' && ['searching', 'accepted', 'shopping', 'awaiting_approval'].includes(e.status) && i.status !== 'declined'} onDecline={() => act(() => rpc('decline_errand_item', { p_item: i.id }))} />)}
        </div>
      )}
      {e.kind === 'moving' && (
        <div className="mb-4 rounded-xl bg-[#F8FAFC] p-3 text-sm">
          <p><span className="font-semibold">{e.details.volume_m3} m³</span> · {e.details.helpers} helpers · from {e.market_name?.split(',')[0]}{e.details.floors_from ? ` (floor ${e.details.floors_from})` : ''}</p>
          {e.details.ai_summary && <p className="mt-1 text-xs text-[#5B6B82]">{e.details.ai_summary}</p>}
        </div>
      )}
      <div className="divide-y divide-[#F1F5F9]">
        {e.kind === 'market' && <DetailRow label={e.goods_total != null ? 'Goods (real prices)' : 'Goods (estimate)'} value={xaf(e.goods_total ?? e.estimate)} />}
        {(e.kind === 'essentials' || e.kind === 'vendor') && <DetailRow label="Goods" value={xaf(e.estimate)} />}
        <DetailRow label={e.kind === 'moving' ? 'Move' : 'Delivery'} value={xaf(e.delivery_fee)} />
        {e.service_fee > 0 && <DetailRow label="Service" value={xaf(e.service_fee)} />}
        {e.payment_method === 'wallet' && e.payment_status === 'held' && <DetailRow label="Held in your wallet" value={xaf(e.hold_amount)} />}
        {e.charged_amount != null && <DetailRow label={e.payment_method === 'cash' ? 'To pay in cash' : 'Charged'} value={xaf(e.charged_amount)} strong />}
        {e.payment_status === 'refunded' && <DetailRow label="Refunded" value="Back in your wallet" />}
        <DetailRow label={e.for_someone_else ? `For ${e.recipient_name}` : 'Deliver to'} value={<span className="flex items-center gap-1"><MapPin size={12} /> {e.address.split(',')[0]}</span>} />
        {e.market_name && e.kind === 'market' && <DetailRow label="Shop" value={e.market_name.split(',')[0]} />}
        {e.scheduled_for && <DetailRow label="When" value={<span className="flex items-center gap-1"><Clock size={12} /> {new Date(e.scheduled_for).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })}</span>} />}
      </div>
      {e.for_someone_else && ACTIVE.includes(e.status) && (
        <button onClick={async () => { const text = `Suivez vos courses MboaExpress : ${trackUrl}`; if ((await shareOrCopy({ text })) === 'copied') setCopied(true); }} className={`${ghost} mt-4 w-full py-2.5`}>
          {copied ? <><Copy size={13} /> Link copied</> : <><Share2 size={13} /> Share the tracking link with {e.recipient_name.split(' ')[0]}</>}
        </button>
      )}
      {e.driver_id && profile?.id === e.customer_id && (['accepted', 'shopping', 'awaiting_approval', 'approved', 'delivering'].includes(e.status) || (e.status === 'delivered' && e.delivered_at && Date.now() - new Date(e.delivered_at).getTime() < 24 * 3600_000)) && (
        <MessageButton kind="errand" id={e.id} label="Message the courier" className="mt-4 w-full" />
      )}
      {(receiptUrl || proofUrl) && (
        <div className="mt-4 grid grid-cols-2 gap-2">
          {receiptUrl && <a href={receiptUrl} target="_blank" rel="noreferrer" className="text-xs font-semibold text-[#047857]"><img src={receiptUrl} alt="Receipt" className="mb-1 h-28 w-full rounded-xl object-cover" />Receipt</a>}
          {proofUrl && <a href={proofUrl} target="_blank" rel="noreferrer" className="text-xs font-semibold text-[#047857]"><img src={proofUrl} alt="Delivery" className="mb-1 h-28 w-full rounded-xl object-cover" />Delivery photo</a>}
        </div>
      )}
      {canRate && !rated && (
        <div className="mt-4"><RateCourier courier={driverName ?? 'your courier'} onSend={async (r, c) => { await rpc('rate_errand_points', { p_errand: e.id, p_scores: { punctual: r, courtesy: r, care: r }, p_comment: c || null }); }} /></div>
      )}
      {e.driver_id && (e.status === 'delivering' || (e.status === 'delivered' && e.delivered_at && Date.now() - new Date(e.delivered_at).getTime() < 24 * 3600_000)) && (
        <div className="mt-4"><TipPicker errandId={e.id} driverName={driverName ?? 'your driver'} /></div>
      )}
      {e.vendor_status === 'returned' && <p className="mt-4 rounded-xl bg-[#F8FAFC] px-3 py-2.5 text-sm text-[#334155]">No courier could collect this order in time, so the shop puts the items back on the shelves. The full amount is back in your wallet.</p>}
      {e.cancel_reason && e.vendor_status !== 'returned' && <p className="mt-4 text-xs text-[#5B6B82]">Cancelled: {e.cancel_reason}</p>}
      {profile?.id === e.customer_id && <SummaryActions kind="errand" id={e.id} className="mt-4" />}
      {error && <p role="alert" className="mt-3 rounded-xl bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#B91C1C]">{error}</p>}
    </Drawer>
  );
}

function BasketLine({ item: i, canDecline, onDecline }: { item: ErrandItem; canDecline: boolean; onDecline: () => void }) {
  const state = i.status === 'found' ? 'text-[#047857]' : i.status === 'substituted' ? 'text-[#B45309]' : i.status === 'unavailable' || i.status === 'declined' ? 'text-[#5B6B82] line-through' : 'text-[#0F172A]';
  return (
    <div className="flex items-center gap-3 rounded-xl border border-[#F1F5F9] p-2.5">
      <ItemPhoto path={i.photo_path} alt={i.name} />
      <div className="min-w-0 flex-1">
        <p className={`truncate text-sm font-semibold ${state}`}>{i.qty !== 1 || i.unit ? `${i.qty} ${i.unit} ` : ''}{i.name}</p>
        {i.substitution && <p className="truncate text-xs text-[#B45309]">Replaced by: {i.substitution}</p>}
        <p className="text-[12px] text-[#5B6B82]">
          {i.status === 'pending' ? `Estimate ${xaf(i.est_price)}` : i.status === 'unavailable' ? 'Not available' : i.status === 'declined' ? 'Removed by you' : <><span translate="no">{xaf(i.actual_price)}</span>{i.ref_price && i.ref_price !== i.actual_price ? <> · <span>{`usually ${xaf(i.ref_price)}`}</span></> : null}</>}
        </p>
        {i.price_flag && <p className="mt-0.5 flex items-center gap-1 text-[12px] font-semibold text-[#B45309]"><AlertTriangle size={11} /> Above the usual price</p>}
      </div>
      {canDecline && i.status !== 'unavailable' && <button onClick={onDecline} className="rounded-lg px-2 py-1 text-[12px] font-semibold text-[#B91C1C] hover:bg-[#FEF2F2]">Remove</button>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Recipient's page: /?errand=<token> (no sign-in)
// ---------------------------------------------------------------------------
interface PublicErrandData { at_door?: boolean; shop?: string | null; shop_status?: string | null; hold_until?: string | null; slot_from?: string | null; slot_to?: string | null; code: string; kind: ErrandKind; status: ErrandStatus; recipient: string; from: string; address: string; scheduled_for: string | null; driver: string | null; items: { name: string; qty: number; unit: string; status: string }[] | null; delivered_at: string | null }

export function PublicErrand({ token }: { token: string }) {
  const [d, setD] = useState<PublicErrandData | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'gone'>('loading');
  useEffect(() => {
    let alive = true;
    const load = () => supabase.rpc('errand_public', { p_token: token }).then(({ data }) => {
      if (!alive) return;
      if (!data) { setState('gone'); return; }
      setD(data as PublicErrandData); setState('ok');
    });
    load();
    const t = window.setInterval(load, 10_000);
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
              <p className="text-xs text-white/60">{d.code}</p>
              <h1 className="mt-1 font-display text-2xl font-bold">Bonjour {d.recipient} !</h1>
              <p className="mt-1 text-sm text-white/80">{d.from} vous envoie {d.kind === 'moving' ? 'un déménagement' : d.kind === 'essentials' ? 'du gaz / de l’eau' : d.kind === 'vendor' ? 'une commande' : 'des courses'}.</p>
            </div>
            <div className="p-5">
              {d.status === 'cancelled'
                ? <p className="flex items-center gap-2 text-base font-semibold text-[#0F172A]"><XCircle size={18} className="text-[#B91C1C]" /> Commande annulée</p>
                : <OrderTracker lang="fr" info={{ kind: d.kind, status: d.status, shopStatus: d.shop_status, shop: d.shop, courier: d.driver, slotFrom: d.slot_from, slotTo: d.slot_to, holdUntil: d.hold_until, atDoor: d.at_door }} />}
              {d.status !== 'delivered' && d.status !== 'cancelled' && <p className="text-sm text-[#5B6B82]">Livraison à {d.address}</p>}
              {d.at_door && d.status === 'delivering' && (
                <p role="status" className="mt-3 rounded-xl border-2 border-[#047857] bg-[#ECFDF5] p-3 text-sm font-semibold text-[#065F46]">Votre livreur est à la porte. Vérifiez les articles, puis donnez-lui le code de livraison reçu par SMS.</p>
              )}
              {d.items && <ul className="mt-4 space-y-1 text-sm">{d.items.map((i, k) => <li key={k} className={i.status === 'unavailable' ? 'text-[#5B6B82] line-through' : ''}>• {i.qty !== 1 || i.unit ? `${i.qty} ${i.unit} ` : ''}{i.name}</li>)}</ul>}
              <p className="mt-5 rounded-xl bg-[#F8FAFC] p-3 text-xs text-[#475569]">Donnez le code de livraison reçu par SMS au livreur seulement quand vous avez les articles. Ne communiquez jamais un code Mobile Money.</p>
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Rating link sent by SMS after the delivery: /?review=<token> (no sign-in)
// ---------------------------------------------------------------------------
export function PublicReview({ token }: { token: string }) {
  const [d, setD] = useState<{ code: string; courier: string | null; done: boolean } | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    supabase.rpc('errand_review_page', { p_token: token }).then(({ data }) => { setD((data as { code: string; courier: string | null; done: boolean } | null) ?? null); setLoading(false); });
  }, [token]);
  return (
    <div className="min-h-screen bg-[#F8FAFC] px-4 py-8">
      <div className="mx-auto max-w-md">
        <Logo size={40} mode="static" tone="light" />
        <Card className="mt-6 p-5">
          {loading ? <Loader2 className="mx-auto animate-spin text-[#5B6B82]" />
            : !d ? <p className="text-sm text-[#475569]">Ce lien n’est plus valide. / This link is no longer valid.</p>
            : d.done ? <p className="text-sm font-semibold text-[#065F46]">Votre avis est déjà enregistré. Merci !</p>
            : <>
                <p className="mb-3 text-xs text-[#5B6B82]">Commande {d.code}</p>
                <RateCourier lang="fr" courier={d.courier ?? 'votre livreur'} onSend={async (r, c) => { await rpc('rate_errand_link', { p_token: token, p_rating: r, p_comment: c || null }); }} />
              </>}
        </Card>
      </div>
    </div>
  );
}
