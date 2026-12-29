// Summary of a trip or errand:
//  - SummaryPage: the public page /?summary=<token> (no sign-in). Follows the
//    trip or errand live while it is under way, then shows the full receipt.
//    It can be printed or saved as PDF.
//  - SummaryActions: "Summary page" (open / copy / share the link) and
//    "Email it to me", for the customer's trip and errand screens.
//  - EmailSummariesSetting: switch the automatic backup emails on or off.
import { payLabel } from '@/lib/pay-ways';
import { formatMoney } from '@/lib/money';
import { useEffect, useState } from 'react';
import { CheckCircle2, Clock, Copy, ReceiptText, Loader2, Mail, Printer, Share2, XCircle, ShoppingBasket, CarFront, Check } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { Logo, LogoMark } from '@/components/Logo';
import { LiveMap } from '@/components/LiveMap';
import { RouteStops } from '@/components/RouteStops';
import { emailSummary, getSummaryLink, summaryTotal, type Summary, type SummaryKind } from '@/lib/summary';
import { pollMs } from '@/lib/connectivity';
import { shareOrCopy } from '@/lib/clipboard';

const xaf = formatMoney;
const when = (s?: string | null) => (s ? new Date(s).toLocaleString([], { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : null);
const pt = (lat?: number | null, lng?: number | null) => (lat != null && lng != null ? { lat, lng } : null);

const TRIP_STATUS: Record<string, string> = {
  searching: 'Looking for a driver', accepted: 'Driver on the way to the pickup', arrived: 'Driver at the pickup',
  in_progress: 'On the way', completed: 'Completed', cancelled: 'Cancelled',
};
const ERRAND_STATUS: Record<string, string> = {
  searching: 'Looking for a courier', accepted: 'Courier on the way to the shop', shopping: 'Shopping in progress',
  awaiting_approval: 'Basket waiting for approval', approved: 'Paying at the shop', delivering: 'On the way to the address',
  delivered: 'Delivered', cancelled: 'Cancelled',
};
const ERRAND_KIND: Record<string, string> = { market: 'Market basket', essentials: 'Gas & water', moving: 'Moving', vendor: 'Shop order' };
const EVENT: Record<string, string> = {
  created: 'Ordered', accepted: 'Courier assigned', vendor_accepted: 'Shop accepted', vendor_ready: 'Ready at the shop', shopping: 'At the shop',
  basket_sent: 'Basket sent for approval', approved: 'Basket approved', delivering: 'On the way', picked_up: 'Picked up', delivered: 'Delivered',
  cancelled: 'Cancelled', released: 'Courier changed', tip: 'Tip added', item_declined: 'Item removed',
};

// ---------------------------------------------------------------------------
// Public page
// ---------------------------------------------------------------------------
export function SummaryPage({ token }: { token: string }) {
  const [s, setS] = useState<Summary | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'gone'>('loading');
  useEffect(() => {
    let alive = true;
    let timer: number | undefined;
    const load = async () => {
      const { data } = await supabase.rpc('public_summary', { p_token: token });
      if (!alive) return;
      if (!data) { setState('gone'); return; }
      const next = data as Summary;
      setS(next); setState('ok');
      // Follow it live while it is under way; stop once it is finished.
      if (next.live || ['searching', 'accepted', 'arrived', 'in_progress', 'shopping', 'awaiting_approval', 'approved', 'delivering'].includes(next.status)) timer = window.setTimeout(load, pollMs(12_000));
    };
    load();
    return () => { alive = false; window.clearTimeout(timer); };
  }, [token]);

  return (
    <div className="min-h-screen bg-[#F8FAFC] px-4 py-8 print:bg-white print:py-0">
      <div className="mx-auto max-w-xl">
        <div className="flex items-center justify-between">
          <Logo size={40} mode="static" tone="light" />
          {s && <button onClick={() => window.print()} className="flex items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] print:hidden"><Printer size={14} /> Print / PDF</button>}
        </div>
        {state === 'loading' && <Loader2 className="mx-auto mt-10 animate-spin text-[#5B6B82]" />}
        {state === 'gone' && (
          <div className="mt-6 rounded-2xl border border-[#E2E8F0] bg-white p-6 text-center">
            <p className="font-display text-lg font-semibold">This summary is not available</p>
            <p className="mt-1 text-sm text-[#5B6B82]">The link is wrong or has expired. The customer can open a new one from the app. / Ce lien n’est plus valide.</p>
          </div>
        )}
        {s && (s.kind === 'trip' ? <TripSummary s={s} /> : <ErrandSummary s={s} />)}
        <p className="mt-4 text-center text-[12px] text-[#5B6B82]">Anyone with this link can see this summary{s?.expires_at ? ` until ${new Date(s.expires_at).toLocaleDateString()}` : ''}. Names are first names only; phone numbers are never shown.</p>
      </div>
    </div>
  );
}

function StatusLine({ s, label }: { s: Summary; label: string }) {
  const done = s.status === 'completed' || s.status === 'delivered';
  const off = s.status === 'cancelled';
  return (
    <p className={`flex items-center gap-2 text-sm font-semibold ${done ? 'text-[#047857]' : off ? 'text-[#B91C1C]' : 'text-[#0F172A]'}`}>
      {done ? <CheckCircle2 size={18} /> : off ? <XCircle size={18} /> : s.status === 'searching' ? <LogoMark size={28} mode="loop" title="" /> : <Clock size={18} className="text-[#B45309]" />}
      {label}
      {!done && !off && <span className="ml-1 inline-flex items-center gap-1 rounded-full bg-[#FEF3C7] px-2 py-0.5 text-[11px] font-bold text-[#92400E] print:hidden"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#F59E0B]" /> LIVE</span>}
    </p>
  );
}

function Row({ k, v, strong = false }: { k: string; v: React.ReactNode; strong?: boolean }) {
  return <div className="flex justify-between gap-4 py-1.5 text-sm"><span className="text-[#5B6B82]">{k}</span><span className={`text-right ${strong ? 'font-bold text-[#0F172A]' : 'text-[#0F172A]'}`}>{v}</span></div>;
}

function Hero({ s, title, icon }: { s: Summary; title: string; icon: React.ReactNode }) {
  return (
    <div className="bg-[#0F172A] px-5 py-5 text-white print:bg-white print:text-[#0F172A]">
      <p className="flex items-center gap-1.5 text-xs text-white/60 print:text-[#94A3B8]">{icon} {title} · {s.ref}</p>
      <p className="mt-2 font-display text-3xl font-bold">{xaf(summaryTotal(s))}</p>
      <p className="mt-1 text-xs text-white/70 print:text-[#94A3B8]">{s.customer ? `${s.customer} · ` : ''}{when(s.created_at)}</p>
    </div>
  );
}

function TripSummary({ s }: { s: Summary }) {
  const car = pt(s.driver_lat, s.driver_lng);
  const r = s.receipt;
  return (
    <div className="mt-6 overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-card print:shadow-none">
      <Hero s={s} title="Trip" icon={<CarFront size={13} />} />
      {s.live && (
        <div className="relative isolate h-[260px] print:hidden">
          <LiveMap pickup={pt(s.pickup_lat, s.pickup_lng)} destination={pt(s.destination_lat, s.destination_lng)}
            vehicles={car ? [{ ...car, heading: null, kind: /moto/i.test(s.vehicle ?? s.vehicle_type ?? '') ? 'moto' : 'car', assigned: true }] : []} />
        </div>
      )}
      <div className="space-y-4 p-5">
        <StatusLine s={s} label={TRIP_STATUS[s.status] ?? s.status} />
        <RouteStops pickup={s.pickup ?? ''} destination={s.destination ?? ''} />
        <div className="divide-y divide-[#F1F5F9]">
          <div className="pb-2">
            {s.started_at && <Row k="Started" v={when(s.started_at)} />}
            {s.completed_at && <Row k="Arrived" v={when(s.completed_at)} />}
            {s.driver && <Row k="Driver" v={s.driver} />}
            {(s.vehicle || s.plate) && <Row k="Vehicle" v={[s.vehicle, s.plate].filter(Boolean).join(' · ')} />}
            {r?.distance_km != null && <Row k="Distance" v={`${r.distance_km} km${r.estimated ? ' (from the map)' : ''}`} />}
            {r?.duration_min != null && <Row k="Duration" v={`${Math.round(Number(r.duration_min))} min`} />}
          </div>
          <div className="pt-2">
            {r ? (
              <>
                <Row k="Base fare" v={xaf(r.base_fare)} />
                {r.distance_amount > 0 && <Row k="Distance" v={xaf(r.distance_amount)} />}
                {r.time_amount > 0 && <Row k="Time" v={xaf(r.time_amount)} />}
                {r.minimum_topup > 0 && <Row k="Minimum fare top-up" v={xaf(r.minimum_topup)} />}
                {Number(r.busy_amount ?? 0) > 0 && <Row k="Busy time" v={xaf(Number(r.busy_amount))} />}
                {(r.discount ?? 0) > 0 && <Row k="Discount code" v={`−${xaf(r.discount ?? 0)}`} />}
                {r.adjustment !== 0 && <Row k={r.adjustment > 0 && r.adjustment < 50 ? 'Rounded up to the next 50 FCFA' : 'Adjustments'} v={xaf(r.adjustment)} />}
              </>
            ) : null}
            <Row k={s.status === 'completed' ? 'Total paid' : 'Fare'} v={xaf(summaryTotal(s))} strong />
            {s.payment_method && <Row k="Payment" v={`${payLabel(s.payment_method)}${s.payment_status ? ` · ${s.payment_status.replace(/_/g, ' ')}` : ''}`} />}
            {s.tip?.amount ? <Row k="Tip" v={xaf(s.tip.amount)} /> : null}
            {r && <Row k="Receipt" v={r.receipt_no} />}
            {s.cancel_reason && <Row k="Reason" v={s.cancel_reason} />}
          </div>
        </div>
      </div>
    </div>
  );
}

function ErrandSummary({ s }: { s: Summary }) {
  const bike = pt(s.driver_lat, s.driver_lng);
  const items = (s.items ?? []).filter((i) => i.status !== 'declined');
  return (
    <div className="mt-6 overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-card print:shadow-none">
      <Hero s={s} title={ERRAND_KIND[s.errand_kind ?? ''] ?? 'Errand'} icon={<ShoppingBasket size={13} />} />
      {s.live && bike && (
        <div className="relative isolate h-[240px] print:hidden">
          <LiveMap pickup={bike} destination={pt(s.lat, s.lng)} vehicles={[{ ...bike, heading: null, kind: /moto/i.test(s.vehicle ?? '') ? 'moto' : 'car', assigned: true }]} />
        </div>
      )}
      <div className="space-y-4 p-5">
        <StatusLine s={s} label={ERRAND_STATUS[s.status] ?? s.status} />
        <div>
          {s.shop && <Row k="Shop" v={s.shop} />}
          {!s.shop && s.market && <Row k="Market" v={s.market.split(',')[0]} />}
          {s.recipient && <Row k="For" v={s.recipient} />}
          {s.address && <Row k="Delivered to" v={s.address} />}
          {s.driver && <Row k="Courier" v={s.driver} />}
          {s.delivered_at && <Row k="Delivered" v={when(s.delivered_at)} />}
          {s.details?.volume_m3 ? <Row k="Volume" v={`${s.details.volume_m3} m³${s.details.helpers ? ` · ${s.details.helpers} helpers` : ''}`} /> : null}
        </div>
        {items.length > 0 && (
          <div className="rounded-xl bg-[#F8FAFC] p-3">
            <p className="mb-1 text-[12px] font-bold uppercase tracking-wide text-[#5B6B82]">Items</p>
            {items.map((i, k) => (
              <div key={k} className={`flex justify-between gap-3 py-1 text-sm ${i.status === 'unavailable' ? 'text-[#5B6B82] line-through' : ''}`}>
                <span>{i.qty}{i.unit ? ` ${i.unit}` : ''} × {i.name}{i.substitution ? <span className="text-xs text-[#B45309]"> → {i.substitution}</span> : null}</span>
                <span className="shrink-0">{i.status === 'unavailable' ? 'unavailable' : xaf(i.price ?? i.estimate)}{i.price == null && i.status !== 'unavailable' ? ' est.' : ''}</span>
              </div>
            ))}
          </div>
        )}
        <div>
          <Row k="Goods" v={xaf(s.goods_total ?? s.estimate)} />
          {s.delivery_fee ? <Row k="Delivery" v={xaf(s.delivery_fee)} /> : null}
          {s.service_fee ? <Row k="Service" v={xaf(s.service_fee)} /> : null}
          <Row k={s.status === 'delivered' ? 'Total paid' : s.charged != null ? 'Total' : 'Estimated total'} v={xaf(summaryTotal(s))} strong />
          {s.payment_method && <Row k="Payment" v={s.payment_method === 'cash' ? 'Cash on delivery' : 'MboaExpress Wallet'} />}
          {s.tip?.amount ? <Row k="Tip" v={xaf(s.tip.amount)} /> : null}
          {s.cancel_reason && <Row k="Reason" v={s.cancel_reason} />}
        </div>
        {(s.events?.length ?? 0) > 0 && (
          <div>
            <p className="mb-2 text-[12px] font-bold uppercase tracking-wide text-[#5B6B82]">Timeline</p>
            <ol className="space-y-1.5 border-l-2 border-[#E2E8F0] pl-3">
              {s.events!.map((e, k) => <li key={k} className="text-xs"><span className="font-semibold text-[#0F172A]">{EVENT[e.kind] ?? e.kind.replace(/_/g, ' ')}</span> <span className="text-[#5B6B82]">{when(e.at)}</span></li>)}
            </ol>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Buttons for the customer's screens
// ---------------------------------------------------------------------------
export function SummaryActions({ kind, id, className = '' }: { kind: SummaryKind; id: string; className?: string }) {
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState<'' | 'link' | 'share' | 'mail'>('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const getLink = async () => {
    if (link) return link;
    const l = await getSummaryLink(kind, id);
    setLink(l);
    return l;
  };
  const open = async () => {
    setBusy('link'); setMsg(null);
    // Open the tab first (pop-up blockers), then point it at the link.
    const tab = window.open('', '_blank');
    try { const l = await getLink(); if (tab) tab.location.href = l; else window.location.assign(l); } catch (e) { tab?.close(); setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(''); }
  };
  const share = async () => {
    setBusy('share'); setMsg(null);
    try {
      const l = await getLink();
      const how = await shareOrCopy({ title: kind === 'trip' ? 'MboaExpress trip summary' : 'MboaExpress order summary', url: l });
      if (how === 'copied') setMsg({ ok: true, text: 'Link copied.' });
      else if (how === 'failed') setMsg({ ok: true, text: l });
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(''); }
  };
  const mail = async () => {
    setBusy('mail'); setMsg(null);
    try { const r = await emailSummary(kind, id); setMsg({ ok: true, text: r.sent ? `Sent to ${r.email}.` : `On its way to ${r.email}.` }); }
    catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); } finally { setBusy(''); }
  };
  const act = (Icon: typeof Mail, label: string, said: string, on: () => void, spin: boolean) => (
    <button type="button" onClick={on} disabled={!!busy} aria-label={said} className="flex min-h-[64px] min-w-0 flex-1 flex-col items-center justify-center gap-1.5 text-[13px] font-semibold text-[#334155] transition active:bg-[#F6F3EA] disabled:opacity-60">
      {spin ? <Loader2 size={19} className="animate-spin text-[#A8861B]" /> : <Icon size={19} strokeWidth={1.7} className="text-[#A8861B]" />}<span>{label}</span></button>);
  return (
    <div className={className}>
      <div className="flex divide-x divide-[#ECE8DD] overflow-hidden rounded-2xl border border-[#E6E1D3] bg-gradient-to-b from-white to-[#FBF9F2]">
        {act(ReceiptText, 'Summary', 'Summary page', () => void open(), busy === 'link')}
        {act(typeof navigator !== 'undefined' && 'share' in navigator ? Share2 : Copy, 'Share', 'Share link', () => void share(), busy === 'share')}
        {act(Mail, 'By email', 'Email it to me', () => void mail(), busy === 'mail')}
      </div>
      {msg && <p role="status" className={`mt-2 text-xs ${msg.ok ? 'text-[#047857]' : 'text-[#B91C1C]'}`}>{msg.ok && <Check size={12} className="mr-1 inline" />}{msg.text}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Settings switch
// ---------------------------------------------------------------------------
export function EmailSummariesSetting() {
  const [st, setSt] = useState<{ email: string | null; on: boolean; enabled: boolean } | null>(null);
  useEffect(() => { supabase.rpc('my_summary_email').then(({ data }) => { if (data) setSt(data as { email: string | null; on: boolean; enabled: boolean }); }); }, []);
  if (!st || !st.enabled) return null;
  const toggle = async () => {
    const next = !st.on;
    setSt({ ...st, on: next });
    const { error } = await supabase.rpc('set_email_summaries', { p_on: next });
    if (error) setSt({ ...st });
  };
  return (
    <div className="flex items-center justify-between px-5 py-4 sm:px-6">
      <div>
        <p className="text-sm font-semibold">Summary emails</p>
        <p className="mt-0.5 text-xs text-[#5B6B82]">{st.email ? `A backup of each completed trip and delivered order, sent to ${st.email}.` : 'Your account has no email address (signed up with a phone number), so no summary emails are sent. You can still open each summary page.'}</p>
      </div>
      <button onClick={toggle} disabled={!st.email} aria-pressed={st.on} aria-label="Summary emails" className={`relative h-6 w-11 shrink-0 rounded-full transition disabled:opacity-40 ${st.on && st.email ? 'bg-[#047857]' : 'bg-[#E2E8F0]'}`}>
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition ${st.on && st.email ? 'left-[22px]' : 'left-0.5'}`} />
      </button>
    </div>
  );
}
