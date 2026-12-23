// A ride paid by someone else, near or abroad. The traveller asks from the
// booking page and sends a link; the relative opens it anywhere in the world
// and pays from the wallet or by card. The money reaches the traveller's
// wallet, who then calls the driver when ready.
import { useCallback, useEffect, useState } from 'react';
import { ArrowRight, Check, CreditCard, HeartHandshake, Loader2, MessageCircle, Share2, Smartphone, Wallet, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { job } from '@/lib/jobs';
import { formatXaf } from '@/lib/utils';
import { startMobilePayment, waitForPayment, type MobileOperator } from '@/lib/payments';
import { dropPayLink, euros, isAbroad, keepPayLink } from '@/lib/abroad';
import { setRouteIntent } from '@/components/ServicePicker';
import { Logo } from '@/components/Logo';
import { LanguageSwitch } from '@/components/LanguageSwitch';
import { copyText } from '@/lib/clipboard';

const link = (token: string) => `${window.location.origin}/?payfor=${token}`;

function ShareAsk({ token, amount }: { token: string; amount: number }) {
  const [copied, setCopied] = useState(false);
  const text = `Bonjour, peux-tu payer ma course MboaExpress (${formatXaf(amount)}, environ ${(amount / 655.957).toFixed(2)} €) ? Par carte, depuis n'importe quel pays : ${link(token)}`;
  return (
    <div className="grid grid-cols-2 gap-2">
      <a href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer" className="flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-[#047857] text-sm font-semibold text-white"><MessageCircle size={16} /> WhatsApp</a>
      <button onClick={async () => { if (navigator.share) { try { await navigator.share({ text }); } catch { /* closed */ } } else { await copyText(text); setCopied(true); } }} className="flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-[#E2E8F0] bg-white text-sm font-semibold"><Share2 size={16} /> {copied ? 'Copied' : 'Other'}</button>
    </div>
  );
}

/** In the payment sheet of the booking page. */
export function AskToPay({ quoteId, pickup, destination, amount }: { quoteId: string; pickup: string; destination: string; amount: number }) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [sent, setSent] = useState<{ token: string; amount: number } | null>(null);
  const ask = async () => {
    setBusy(true); setMsg('');
    try { setSent(await job('request_ride_payment', { p_quote_id: quoteId, p_pickup: pickup, p_destination: destination, p_message: message || null })); } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
    setBusy(false);
  };
  return (
    <div className="mt-3 rounded-xl border border-[#FBCFE8] bg-[#FDF2F8] p-3.5">
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-3 text-left">
        <HeartHandshake size={20} className="shrink-0 text-[#BE185D]" />
        <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">Ask a relative to pay</span><span className="block text-xs text-[#831843]">In Cameroon or abroad, by card or wallet</span></span>
        <ArrowRight size={16} className={`shrink-0 text-[#BE185D] transition ${open ? 'rotate-90' : ''}`} />
      </button>
      {open && !sent && (
        <div className="mt-3 space-y-3">
          <input value={message} onChange={(e) => setMessage(e.target.value.slice(0, 140))} placeholder="A word for them (optional)" className="w-full rounded-xl border border-[#FBCFE8] bg-white px-3 py-3 text-sm outline-none" />
          <button onClick={ask} disabled={busy} className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#BE185D] text-sm font-semibold text-white disabled:opacity-60">{busy && <Loader2 size={16} className="animate-spin" />} Prepare the request · {formatXaf(amount)}</button>
          {msg && <p role="alert" className="text-xs font-semibold text-[#B91C1C]">{msg}</p>}
        </div>
      )}
      {sent && <div className="mt-3 space-y-3"><ShareAsk {...sent} /><p className="text-xs text-[#831843]">Once it is paid, we notify you and the money is in your wallet. Then call your driver when you are ready. The request is open for 48 hours.</p></div>}
    </div>
  );
}

interface Ask { id: string; token: string; pickup: string; destination: string; amount: number; status: 'pending' | 'paid' }
/** On the traveller's home page: waiting for the relative, then ready to go. */
export function MyRideRequests({ onNavigate }: { onNavigate: (v: string) => void }) {
  const { user, refreshProfile } = useAuth();
  const [r, setR] = useState<Ask | null>(null);
  const load = useCallback(async () => {
    const { data } = await supabase.from('ride_pay_requests').select('id, token, pickup, destination, amount, status').in('status', ['pending', 'paid']).gt('created_at', new Date(Date.now() - 48 * 3600_000).toISOString()).order('created_at', { ascending: false }).limit(1);
    const next = ((data ?? []) as Ask[])[0] ?? null;
    setR((old) => { if (next?.status === 'paid' && old?.status === 'pending') void refreshProfile(); return next; });
  }, [user?.id]);
  useEffect(() => { void load(); }, [load]);
  const waiting = r?.status === 'pending';
  useEffect(() => { if (!waiting) return; const t = window.setInterval(load, 15_000); return () => window.clearInterval(t); }, [waiting, load]);
  if (!r) return null;
  const close = async () => { await supabase.rpc('cancel_ride_payment', { p_id: r.id }); setR(null); };
  return (
    <div className={`mb-6 rounded-2xl border p-4 ${waiting ? 'border-[#FBCFE8] bg-[#FDF2F8]' : 'border-[#BBF7D0] bg-[#F0FDF4]'}`} role="status">
      <div className="flex items-start gap-3">
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white ${waiting ? 'bg-[#BE185D]' : 'bg-[#047857]'}`}>{waiting ? <HeartHandshake size={19} /> : <Check size={19} />}</span>
        <div className="min-w-0 flex-1"><p className="text-sm font-semibold">{waiting ? 'Waiting for your relative to pay' : 'Your ride is paid'}</p><p className="truncate text-xs text-[#475569]" translate="no">{r.pickup.split(',')[0]} → {r.destination.split(',')[0]} · {formatXaf(r.amount)}</p></div>
        <button onClick={close} aria-label="Close" className="p-1 text-[#94A3B8]"><X size={18} /></button>
      </div>
      <div className="mt-3">{waiting ? <ShareAsk token={r.token} amount={r.amount} />
        : <button onClick={() => { setRouteIntent({ pickup: r.pickup, destination: r.destination }); try { sessionStorage.setItem('mbx:pay-wallet', '1'); } catch { /* storage unavailable */ } onNavigate('book'); }} className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#047857] text-sm font-semibold text-white">I am ready: call my driver <ArrowRight size={16} /></button>}</div>
    </div>
  );
}

interface Info { name: string; from: string; to: string; service: string; amount: number; message: string | null; mine: boolean; status: 'pending' | 'paid' | 'cancelled' | 'expired' }
function useInfo(token: string) {
  const [info, setInfo] = useState<Info | null | undefined>(undefined);
  const load = useCallback(() => supabase.rpc('ride_payment_info', { p_token: token }).then(({ data }) => setInfo((data as Info | null) ?? null)), [token]);
  useEffect(() => { void load(); }, [load]);
  return { info, load };
}
function Bill({ info }: { info: Info }) {
  return (
    <>
      <p className="font-display text-2xl font-bold">{info.name} asks you to pay for a ride</p>
      {info.message && <p className="mt-3 rounded-xl bg-[#F8FAFC] p-3 text-sm italic text-[#334155]" translate="no">“{info.message}”</p>}
      <div className="mt-4 rounded-2xl bg-[#0F172A] p-5 text-white">
        <p className="text-sm text-[#CBD5E1]" translate="no">{info.from} → {info.to}</p>
        <p className="mt-1 font-display text-3xl font-bold text-[#FACC15]">{formatXaf(info.amount)}</p>
        <p className="text-sm text-[#CBD5E1]">{euros(info.amount)}</p>
      </div>
    </>
  );
}
const CLOSED: Record<string, string> = { paid: 'This ride is already paid. Thank you!', cancelled: 'This request was cancelled.', expired: 'This request has expired. Ask for a new link.' };

/** /?payfor=… opened without an account. */
export function PayForPublic({ token, onContinue }: { token: string; onContinue: () => void }) {
  const { info } = useInfo(token);
  return (
    <div className="flex min-h-screen flex-col items-center bg-[#F8FAFC] px-4 py-8 text-[#0F172A]">
      <div className="mb-6 flex w-full max-w-md items-center justify-between"><Logo size={36} mode="once" tone="light" /><LanguageSwitch short /></div>
      <div className="w-full max-w-md rounded-3xl border border-[#E2E8F0] bg-white p-6 shadow-card">
        {info === undefined ? <Loader2 className="mx-auto animate-spin text-[#94A3B8]" /> : info === null ? <p className="text-sm">This link is not valid. Ask for a new one.</p> : (
          <>
            <Bill info={info} />
            {info.status !== 'pending' ? <p className="mt-4 text-sm font-semibold text-[#047857]">{CLOSED[info.status]}</p> : (
              <>
                <button onClick={() => { keepPayLink(token); onContinue(); }} className="mt-5 flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-[#047857] text-sm font-semibold text-white">Continue <ArrowRight size={16} /></button>
                <p className="mt-3 text-xs text-[#64748B]">You sign in or create a free account, then pay by bank card from any country. Only pay for people you know: call them if you are not sure this request is from them.</p>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** Signed in: pay now. */
export function PayFor({ token, onDone }: { token: string; onDone: () => void }) {
  const { profile, refreshProfile } = useAuth();
  const { info, load } = useInfo(token);
  const [phone, setPhone] = useState(profile?.phone ?? '');
  const balance = profile?.wallet_balance ?? 0;
  const [by, setBy] = useState<'wallet' | MobileOperator>(isAbroad() ? 'card' : 'wallet');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [paid, setPaid] = useState(false);
  const leave = () => { dropPayLink(); onDone(); };
  if (info === undefined) return null;
  const pay = async () => {
    setBusy(true); setMsg('');
    try {
      const r = await job<{ gift_id: string; status: string }>('pay_ride_request', { p_token: token, p_from: by === 'wallet' ? 'wallet' : 'payment' });
      if (by === 'wallet') { dropPayLink(); await refreshProfile(); setPaid(true); } else {
        const s = await startMobilePayment({ purpose: 'gift_topup', operator: by, phone, gift_id: r.gift_id });
        // Back from the bank's page, do not offer to pay a second time.
        if (s.action?.type === 'redirect') { dropPayLink(); window.location.assign(s.action.url); return; }
        if (s.state !== 'success') setMsg('Approve the payment on your phone…');
        const end = s.state === 'success' ? 'success' : await waitForPayment(s.reference);
        if (end !== 'failed') dropPayLink();
        if (end === 'success') { setPaid(true); setMsg(''); } else setMsg(end === 'failed' ? 'The payment did not go through. Nothing was charged.' : 'Still waiting for the operator. The ride is paid as soon as the payment is confirmed.');
      }
    } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); void load(); }
    setBusy(false);
  };
  const ways = [['card', CreditCard, 'Bank card', 'Works from any country'], ['wallet', Wallet, 'My wallet', `${formatXaf(balance)} available`], ['mtn', Smartphone, 'MTN MoMo', 'Cameroon number'], ['orange', Smartphone, 'Orange Money', 'Cameroon number']] as const;
  const ready = by === 'wallet' ? balance >= (info?.amount ?? 0) : by === 'card' || phone.replace(/\D/g, '').length >= 9;
  return (
    <div className="fixed inset-0 z-[1130] overflow-y-auto bg-[#0F172A]/60 p-3 sm:p-6">
      <div role="dialog" aria-modal="true" aria-label="Pay for a ride" className="mx-auto w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
        <button onClick={leave} aria-label="Close" className="float-right p-1 text-[#94A3B8]"><X size={20} /></button>
        {info === null ? <p className="text-sm">This link is not valid. Ask for a new one.</p> : paid ? (
          <div className="text-center">
            <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#047857] text-white"><Check size={26} /></span>
            <p className="mt-3 font-display text-xl font-bold">{info.name}'s ride is paid</p>
            <p className="mt-1 text-sm text-[#475569]">We are telling them now. They call the driver when they are ready. If the trip is cancelled, the money stays in their MboaExpress wallet.</p>
            <button onClick={leave} className="mt-5 min-h-[46px] w-full rounded-xl bg-[#0F172A] text-sm font-semibold text-white">Done</button>
          </div>
        ) : (
          <>
            <Bill info={info} />
            {info.mine ? <p className="mt-4 text-sm font-semibold text-[#B45309]">This is your own request: send the link to the person who pays.</p> : info.status !== 'pending' ? <p className="mt-4 text-sm font-semibold text-[#047857]">{CLOSED[info.status]}</p> : (
              <>
                <div className="mt-4 grid grid-cols-2 gap-2">{ways.map(([id, Icon, t, s]) => (
                  <button key={id} onClick={() => setBy(id)} aria-pressed={by === id} className={`rounded-xl border-2 p-3 text-left ${by === id ? 'border-[#047857] bg-[#ECFDF5]' : 'border-[#E2E8F0]'}`}><Icon size={17} className="text-[#475569]" /><span className="mt-1 block text-xs font-semibold">{t}</span><span className="block text-[11px] text-[#64748B]">{s}</span></button>
                ))}</div>
                {by !== 'wallet' && <label className="mt-3 block"><span className="mb-1 block text-xs font-semibold text-[#475569]">{by === 'card' ? 'Your phone (any country, for the receipt)' : 'Number that pays'}</span><input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" className="w-full rounded-xl border border-[#E2E8F0] px-3 py-3 text-sm" /></label>}
                <button onClick={pay} disabled={busy || !ready} className="mt-4 flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-[#047857] text-sm font-semibold text-white disabled:opacity-50">{busy && <Loader2 size={16} className="animate-spin" />} Pay {formatXaf(info.amount)}</button>
                <p className="mt-2 text-center text-xs text-[#64748B]">Only pay for people you know.</p>
              </>
            )}
            {msg && <p role="status" className="mt-3 text-center text-sm font-semibold text-[#B45309]">{msg}</p>}
          </>
        )}
      </div>
    </div>
  );
}
