// Top up a loved one's wallet, from here or from abroad.
// Pay from your own wallet (instant) or by card / mobile money: a card works
// from any country, so family abroad can send credit for rides, errands and
// shop orders in Cameroon. The credit stays inside MboaExpress (it cannot be
// withdrawn as cash), and a number that has no account yet opens it with a code.
import { MoneyInput } from '@/components/MoneyInput';
import { useEffect, useState } from 'react';
import { Gift, Loader2, Check, CreditCard, Wallet, Smartphone, Globe2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { startMobilePayment, waitForPayment, type MobileOperator } from '@/lib/payments';
import { rpc, xaf } from '@/lib/errands';
import { GIFT_STATUS_TEXT, type WalletGift } from '@/lib/partners';
import { Card } from '@/components/ui';

const field = 'w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 text-sm outline-none transition focus:border-[#047857] focus:bg-white';
const label = 'mb-1.5 block text-[12px] font-semibold uppercase tracking-wide text-[#5B6B82]';
const AMOUNTS = [2000, 5000, 10000, 25000];
type Pay = 'wallet' | MobileOperator;

/** A gift waits for this phone number: it opens with the code from the SMS or the sender. */
export function GiftToOpen({ onDone }: { onDone: () => void }) {
  const [waiting, setWaiting] = useState(0);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = () => supabase.rpc('my_waiting_gifts').then(({ data }) => setWaiting(Number(data ?? 0)));
  useEffect(() => { void load(); }, []);
  const open = async () => {
    setBusy(true); setMsg(null);
    const { data, error } = await supabase.rpc('claim_gift', { p_code: code });
    const r = data as { ok: boolean; amount?: number } | null;
    setMsg(!error && r?.ok ? { ok: true, text: `${xaf(r.amount ?? 0)} added to your wallet.` } : { ok: false, text: 'This code is not right. Check the SMS, or ask the person who sent the gift.' });
    if (r?.ok) { setCode(''); onDone(); }
    setBusy(false); void load();
  };
  if (!waiting && !msg?.ok) return null;
  return (
    <Card className="mb-6 border-[#A7F3D0] bg-[#ECFDF5] p-5">
      <p className="flex items-center gap-2 font-display text-base font-semibold"><Gift size={18} className="shrink-0 text-[#047857]" /> {waiting > 0 ? 'A gift is waiting for you' : 'Gift opened'}</p>
      {waiting > 0 && <>
        <p className="mt-1 text-xs text-[#5B6B82]">Enter the 6-digit code from the SMS. The person who sent it also sees the code in their app.</p>
        <div className="mt-3 flex max-w-md gap-2">
          <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" aria-label="Gift code" placeholder="000000" className="min-w-0 flex-1 rounded-xl border border-[#E2E8F0] bg-white px-3 py-3 text-center text-lg font-semibold tracking-[0.3em] outline-none focus:border-[#047857]" />
          <button onClick={open} disabled={busy || code.length !== 6} className="shrink-0 rounded-xl bg-[#047857] px-5 text-sm font-semibold text-white disabled:opacity-50">Open the gift</button>
        </div>
      </>}
      {msg && <p role="status" className={`mt-2 text-xs font-semibold ${msg.ok ? 'text-[#047857]' : 'text-[#B91C1C]'}`}>{msg.text}</p>}
    </Card>
  );
}

export function GiftCard({ onDone }: { onDone: () => void }) {
  const { profile } = useAuth();
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [amount, setAmount] = useState(5000);
  const [message, setMessage] = useState('');
  const [pay, setPay] = useState<Pay>('wallet');
  const [payerPhone, setPayerPhone] = useState(profile?.phone ?? '');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ tone: 'ok' | 'wait' | 'error'; text: string } | null>(null);
  const [gifts, setGifts] = useState<WalletGift[]>([]);
  const loadGifts = () => supabase.from('wallet_gifts').select('*').order('created_at', { ascending: false }).limit(10).then(({ data }) => setGifts((data as WalletGift[]) ?? []));
  useEffect(() => { loadGifts(); }, []);

  const balance = profile?.wallet_balance ?? 0;
  const delivered = (st: string, who: string) => (st === 'delivered' ? `${xaf(amount)} is now in ${who}'s wallet.` : `${who} has no account yet: the ${xaf(amount)} waits for them and opens with the 6-digit code from the SMS. You also see the code below, under Recent gifts.`);
  const who = name.trim() || 'your loved one';

  const send = async () => {
    setBusy(true); setStatus(null);
    try {
      if (pay === 'wallet') {
        const r = await rpc<{ id: string; status: string }>('send_wallet_gift', { p_phone: phone, p_amount: amount, p_name: name || null, p_message: message || null });
        setStatus({ tone: 'ok', text: delivered(r.status, who) });
      } else {
        const g = await rpc<{ id: string }>('prepare_gift', { p_phone: phone, p_amount: amount, p_name: name || null, p_message: message || null });
        const started = await startMobilePayment({ purpose: 'gift_topup', operator: pay, phone: payerPhone, gift_id: g.id });
        if (started.action?.type === 'redirect') { window.location.assign(started.action.url); return; }
        if (started.state === 'success') setStatus({ tone: 'ok', text: `Paid. ${who} will get ${xaf(amount)} in their wallet.` });
        else {
          setStatus({ tone: 'wait', text: started.action?.type === 'approve_on_phone' ? `Approve the payment on ${payerPhone}${started.action.ussdCode ? ` (dial ${started.action.ussdCode})` : ''}.` : 'Waiting for the payment…' });
          const final = await waitForPayment(started.reference);
          setStatus(final === 'success' ? { tone: 'ok', text: `Paid. ${who} will get ${xaf(amount)} in their wallet.` } : final === 'failed' ? { tone: 'error', text: 'The payment did not go through. Nothing was charged.' } : { tone: 'wait', text: 'Still waiting for the operator. The gift is sent as soon as the payment is confirmed.' });
        }
      }
      setPhone(''); setName(''); setMessage('');
      loadGifts(); onDone();
    } catch (e) {
      setStatus({ tone: 'error', text: e instanceof Error ? e.message : String(e) });
    } finally { setBusy(false); }
  };

  const options: { id: Pay; label: string; icon: typeof Wallet; hint: string }[] = [
    { id: 'wallet', label: 'My wallet', icon: Wallet, hint: `Instant · ${xaf(balance)} available` },
    { id: 'card', label: 'Bank card', icon: CreditCard, hint: 'Works from any country' },
    { id: 'mtn', label: 'MTN MoMo', icon: Smartphone, hint: 'Cameroon number' },
    { id: 'orange', label: 'Orange Money', icon: Smartphone, hint: 'Cameroon number' },
  ];
  const ready = phone.replace(/\D/g, '').length >= 9 && amount >= 500 && (pay === 'wallet' ? balance >= amount : pay === 'card' || payerPhone.replace(/\D/g, '').length >= 9);

  return (
    <Card className="p-5">
      <div className="mb-4 flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#047857]"><Gift size={18} /></span>
        <div>
          <h3 className="font-display text-base font-semibold">Top up a loved one</h3>
          <p className="text-xs text-[#5B6B82]"><Globe2 size={11} className="inline" /> From Cameroon or abroad: credit for their rides, errands and shop orders. Wallet credit is used in the app and is not withdrawable as cash.</p>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label><span className={label}>Their phone (Cameroon)</span><input value={phone} onChange={(e) => setPhone(e.target.value)} type="tel" placeholder="6XX XX XX XX" className={field} /></label>
        <label><span className={label}>Their name (optional)</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Maman" className={field} /></label>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {AMOUNTS.map((a) => <button key={a} onClick={() => setAmount(a)} className={`rounded-full px-3 py-1.5 text-xs font-semibold ${amount === a ? 'bg-[#0F172A] text-white' : 'bg-[#F1F5F9] text-[#334155]'}`}>{xaf(a)}</button>)}
        <MoneyInput value={amount || ''} onValue={(v) => setAmount(Number(v))} aria-label="Other amount (FCFA)" className="w-28 rounded-full border border-[#E2E8F0] px-3 py-1.5 text-xs" />
      </div>
      <input value={message} onChange={(e) => setMessage(e.target.value.slice(0, 140))} placeholder="A short message (optional)" className={`${field} mt-3`} />
      <p className={`${label} mt-4`}>Pay with</p>
      <div className="grid grid-cols-2 gap-2">
        {options.map((o) => (
          <button key={o.id} onClick={() => setPay(o.id)} className={`flex items-center gap-2 rounded-xl border p-2.5 text-left ${pay === o.id ? 'border-[#047857] bg-[#ECFDF5]' : 'border-[#E2E8F0] bg-white'}`}>
            <o.icon size={16} className="shrink-0 text-[#475569]" />
            <span className="min-w-0"><span className="block text-xs font-semibold">{o.label}</span><span className="block truncate text-[11px] text-[#5B6B82]">{o.hint}</span></span>
          </button>
        ))}
      </div>
      {pay !== 'wallet' && (
        <label className="mt-3 block"><span className={label}>{pay === 'card' ? 'Your phone (any country, for the receipt)' : 'Number that pays'}</span>
          <input value={payerPhone} onChange={(e) => setPayerPhone(e.target.value)} type="tel" placeholder={pay === 'card' ? '+33 6 12 34 56 78' : '6XX XX XX XX'} className={field} /></label>
      )}
      <button onClick={send} disabled={busy || !ready} className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-[#047857] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#047857] disabled:opacity-50">
        {busy ? <Loader2 size={16} className="animate-spin" /> : <Gift size={16} />} Send {xaf(amount)}
      </button>
      {status && <p role="status" className={`mt-3 rounded-xl px-3 py-2 text-xs font-medium ${status.tone === 'ok' ? 'bg-[#ECFDF5] text-[#065F46]' : status.tone === 'wait' ? 'bg-[#FFFBEB] text-[#92400E]' : 'bg-[#FEF2F2] text-[#B91C1C]'}`}>{status.tone === 'ok' && <Check size={12} className="mr-1 inline" />}{status.text}</p>}
      {gifts.length > 0 && (
        <div className="mt-4 border-t border-[#F1F5F9] pt-3">
          <p className={label}>Recent gifts</p>
          {gifts.map((g) => {
            const mine = g.sender_id === profile?.id;
            return (
              <div key={g.id} className="flex justify-between gap-2 py-1 text-xs">
                <span className="min-w-0 truncate">{mine ? `To ${g.recipient_name || `••${g.recipient_phone.slice(-4)}`}` : 'Received'}{g.message ? ` · “${g.message}”` : ''}</span>
                <span className="shrink-0 text-right font-semibold">{mine ? '' : '+'}{xaf(g.amount)} · {GIFT_STATUS_TEXT[g.status]}{mine && g.status === 'waiting_signup' && g.claim_code && <span className="block text-[#047857]">{`Code to give them: ${g.claim_code}`}</span>}</span>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}
