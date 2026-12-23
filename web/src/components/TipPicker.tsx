// Tip for the driver: usual amounts (or a share of the price for long trips)
// or your own, from the wallet or in cash. 100 % goes to the driver.
import { formatAmount } from '@/lib/money';
import { MoneyInput } from '@/components/MoneyInput';
import { useCallback, useEffect, useState } from 'react';
import { Banknote, CheckCircle2, Heart, Loader2, Wallet } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { formatXaf } from '@/lib/utils';

export type TipTarget = { rideId?: string; errandId?: string };
export interface TipChoice { value: number; method: 'wallet' | 'cash'; ok: boolean }
interface Options { amounts: number[]; min: number; max: number; open: boolean; given: { amount: number; method: string } | null }

/** Sends the tip; returns a message when it did not work. */
export async function sendTip({ rideId, errandId }: TipTarget, value: number, method: 'wallet' | 'cash'): Promise<string | null> {
  const { error } = errandId
    ? await supabase.rpc('add_errand_tip', { p_errand: errandId, p_amount: value, p_method: method })
    : await supabase.rpc('add_tip', { p_ride: rideId, p_amount: value, p_method: method });
  if (!error || error.message.includes('ALREADY')) return null;
  return error.message.includes('INSUFFICIENT') ? 'Not enough in your wallet: choose cash or top up.' : error.message.includes('WINDOW') ? 'Tips are possible up to 24 hours after the trip or delivery.' : 'Could not send the tip.';
}

/** On its own it has its own button; with onChoice, the form around it sends the tip. */
export function TipPicker({ rideId, errandId, driverName, onChoice }: TipTarget & { driverName: string; onChoice?: (c: TipChoice) => void }) {
  const { profile, refreshProfile } = useAuth();
  const [o, setO] = useState<Options | null>(null);
  const [amount, setAmount] = useState<number | null>(null);
  const [other, setOther] = useState(false);
  const [custom, setCustom] = useState('');
  const [method, setMethod] = useState<'wallet' | 'cash'>('wallet');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const first = driverName.split(' ')[0];
  const balance = profile?.wallet_balance ?? 0;

  const load = useCallback(() => supabase.rpc('tip_options', { p_ride: rideId ?? null, p_errand: errandId ?? null }).then(({ data }) => setO((data as Options | null) ?? null)), [rideId, errandId]);
  useEffect(() => { void load(); }, [load]);

  const value = other ? Math.round(Number(custom) || 0) : amount ?? 0;
  const pay = balance >= Math.max(value, 1) ? method : 'cash';
  const wrong = Boolean(o && value > 0 && (value < o.min || value > o.max));
  useEffect(() => { onChoice?.({ value, method: pay, ok: !wrong }); }, [value, pay, wrong]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = async () => {
    setBusy(true); setMsg('');
    const problem = await sendTip({ rideId, errandId }, value, pay);
    if (problem) setMsg(problem); else { await load(); if (pay === 'wallet') await refreshProfile(); }
    setBusy(false);
  };

  if (!o) return null;
  if (o.given) {
    return (
      <p className="flex items-center gap-2 rounded-2xl bg-[#F0FDF4] p-3 text-xs font-semibold text-[#065F46] ring-1 ring-[#BBF7D0]">
        <CheckCircle2 size={16} className="shrink-0" /> <span>{o.given.method === 'cash' ? `Tip of ${formatXaf(o.given.amount)} to give ${first} in cash. Thank you!` : `Tip of ${formatXaf(o.given.amount)} sent to ${first}. Thank you!`}</span>
      </p>
    );
  }
  if (!o.open) return null;
  const chip = (on: boolean) => `min-h-[44px] rounded-xl border px-1 text-sm font-semibold transition ${on ? 'border-[#0F172A] bg-[#0F172A] text-white' : 'border-[#E2E8F0] bg-white text-[#334155] hover:border-[#CBD5E1]'}`;
  return (
    <div className={onChoice ? '' : 'rounded-2xl border border-[#FDE68A] bg-[#FFFBEB] p-4'}>
      <p className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]"><Heart size={16} className="text-[#E11D48]" /> <span>{`Add a tip for ${first}?`}</span></p>
      <p className="mt-0.5 text-xs text-[#64748B]">{`Optional. All of it goes to ${first}. Amounts in FCFA.`}</p>
      <div className="mt-3 grid gap-2" style={{ gridTemplateColumns: `repeat(${o.amounts.length + 1}, minmax(0, 1fr))` }}>
        {o.amounts.map((a) => (
          <button key={a} type="button" onClick={() => { setAmount(!other && amount === a ? null : a); setOther(false); }} aria-pressed={!other && amount === a} className={chip(!other && amount === a)}>{formatAmount(a)}</button>
        ))}
        <button type="button" onClick={() => { setOther(!other); setAmount(null); }} aria-pressed={other} className={chip(other)}>Other</button>
      </div>
      {other && (
        <label className="mt-2 block">
          <MoneyInput autoFocus value={custom} onValue={setCustom} placeholder="Your amount in FCFA" aria-label="Your tip in FCFA" aria-invalid={wrong}
            className={`w-full rounded-xl border bg-white px-3 py-3 text-base outline-none focus:border-[#047857] ${wrong ? 'border-[#DC2626]' : 'border-[#E2E8F0]'}`} />
          <span className={`mt-1 block text-xs ${wrong ? 'font-semibold text-[#B91C1C]' : 'text-[#64748B]'}`}>{`Between ${formatXaf(o.min)} and ${formatXaf(o.max)}`}</span>
        </label>
      )}
      {value > 0 && !wrong && (
        <div className="mt-2 grid grid-cols-2 gap-1 rounded-xl border border-[#E2E8F0] bg-white p-1">
          <button type="button" onClick={() => setMethod('wallet')} disabled={balance < value} aria-pressed={pay === 'wallet'} className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold disabled:opacity-40 ${pay === 'wallet' ? 'bg-[#047857] text-white' : 'text-[#475569]'}`}><Wallet size={14} /> <span>{`Wallet · ${formatXaf(balance)}`}</span></button>
          <button type="button" onClick={() => setMethod('cash')} aria-pressed={pay === 'cash'} className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold ${pay === 'cash' ? 'bg-[#047857] text-white' : 'text-[#475569]'}`}><Banknote size={14} /> <span>Cash, by hand</span></button>
        </div>
      )}
      {!onChoice && value > 0 && !wrong && (
        <button type="button" onClick={send} disabled={busy} className="mt-3 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#0F172A] text-sm font-semibold text-white disabled:opacity-60">
          {busy && <Loader2 size={15} className="animate-spin" />} <span>{pay === 'cash' ? `I'll give ${formatXaf(value)} in cash` : `Send ${formatXaf(value)} tip`}</span>
        </button>
      )}
      {msg && <p role="alert" className="mt-2 text-xs font-semibold text-[#B91C1C]">{msg}</p>}
    </div>
  );
}
