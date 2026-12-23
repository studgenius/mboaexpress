// Tip for the driver: suggested amounts (fixed and % of the fare) or your
// own, from the wallet or in cash. 100 % goes to the driver.
import { useEffect, useMemo, useState } from 'react';
import { Banknote, CheckCircle2, Heart, Loader2, Wallet } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { formatXaf } from '@/lib/utils';

const round50 = (n: number) => Math.max(100, Math.round(n / 50) * 50);

export function tipSuggestions(fare: number): number[] {
  const set = new Set<number>([200, 500, 1000, round50(fare * 0.1)]);
  const cap = Math.min(10000, Math.max(500, Math.round(fare * 0.5)));
  return [...set].filter((v) => v <= cap).sort((a, b) => a - b).slice(0, 4);
}

/** For a trip pass rideId; for an errand pass errandId (same limits and wording). */
export function TipPicker({ rideId, errandId, fare, driverName, rating, variant = 'card', onDone }: {
  rideId?: string; errandId?: string; fare: number; driverName: string; rating?: number; variant?: 'card' | 'inline'; onDone?: (amount: number) => void;
}) {
  const isErrand = Boolean(errandId);
  const targetId = (errandId ?? rideId)!;
  const { profile, refreshProfile } = useAuth();
  const [existing, setExisting] = useState<{ amount: number; method: string } | null | undefined>(undefined);
  const options = useMemo(() => tipSuggestions(fare), [fare]);
  const [amount, setAmount] = useState<number | null>(null);
  const [custom, setCustom] = useState('');
  const [method, setMethod] = useState<'wallet' | 'cash'>('wallet');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const first = driverName.split(' ')[0];
  const cap = Math.min(10000, Math.max(500, Math.round(fare * 0.5)));

  useEffect(() => {
    const q = isErrand ? supabase.from('errand_tips').select('amount, method').eq('errand_id', targetId) : supabase.from('ride_tips').select('amount, method').eq('ride_id', targetId);
    q.maybeSingle().then(({ data }) => setExisting((data as { amount: number; method: string } | null) ?? null));
  }, [targetId, isErrand]);
  // A great rating pre-selects the middle suggestion; a so-so one selects nothing.
  useEffect(() => { if (rating && rating >= 5 && amount === null) setAmount(options[Math.min(1, options.length - 1)] ?? null); }, [rating, options, amount]);
  useEffect(() => { if ((profile?.wallet_balance ?? 0) < (amount ?? 0)) setMethod('cash'); }, [profile?.wallet_balance, amount]);

  const value = custom ? Math.round(Number(custom) || 0) : amount ?? 0;
  const send = async () => {
    if (value < 100 || value > cap) { setMsg(`Choose between 100 and ${formatXaf(cap)}.`); return; }
    setBusy(true); setMsg('');
    const { error } = isErrand
      ? await supabase.rpc('add_errand_tip', { p_errand: targetId, p_amount: value, p_method: method })
      : await supabase.rpc('add_tip', { p_ride: targetId, p_amount: value, p_method: method });
    setBusy(false);
    if (error) {
      const m = error.message;
      setMsg(m.includes('INSUFFICIENT') ? 'Not enough in your wallet: choose cash or top up.' : m.includes('ALREADY') ? `You already tipped this ${isErrand ? 'errand' : 'trip'}.` : m.includes('WINDOW') ? `Tips are possible up to 24 hours after the ${isErrand ? 'delivery' : 'trip'}.` : 'Could not send the tip.');
      return;
    }
    setExisting({ amount: value, method });
    if (method === 'wallet') await refreshProfile();
    onDone?.(value);
  };

  if (existing === undefined) return null;
  if (existing) {
    return (
      <p className="flex items-center gap-2 rounded-2xl bg-[#F0FDF4] p-3 text-xs font-semibold text-[#065F46] ring-1 ring-[#BBF7D0]">
        <CheckCircle2 size={16} /> Tip of {formatXaf(existing.amount)} {existing.method === 'cash' ? `to give ${first} in cash` : `sent to ${first}`}. Thank you!
      </p>
    );
  }
  return (
    <div className={variant === 'card' ? 'rounded-2xl border border-[#FDE68A] bg-[#FFFBEB] p-4' : ''}>
      <p className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]"><Heart size={16} className="text-[#E11D48]" /> {variant === 'card' ? `Almost there. Add a tip for ${first}?` : `Add a tip for ${first}`}</p>
      <p className="mt-0.5 text-[11px] text-[#64748B]">Optional. 100% goes to {first}, no commission.</p>
      <div className="mt-3 grid grid-cols-4 gap-2">
        {options.map((o) => (
          <button key={o} onClick={() => { setAmount(amount === o && !custom ? null : o); setCustom(''); }} aria-pressed={amount === o && !custom} className={`rounded-xl border py-2 text-xs font-semibold transition ${amount === o && !custom ? 'border-[#0F172A] bg-[#0F172A] text-white' : 'border-[#E2E8F0] bg-white text-[#334155] hover:border-[#CBD5E1]'}`}>
            {formatXaf(o).replace(' FCFA', '')}<span className="block text-[9px] font-normal opacity-70">{o === round50(fare * 0.1) ? '10%' : 'FCFA'}</span>
          </button>
        ))}
      </div>
      <div className="mt-2 flex gap-2">
        <input value={custom} onChange={(e) => { setCustom(e.target.value.replace(/\D/g, '').slice(0, 5)); }} inputMode="numeric" placeholder="Other amount" aria-label="Other tip amount in XAF" className="min-w-0 flex-1 rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-sm outline-none focus:border-[#047857]" />
        <div className="flex rounded-xl border border-[#E2E8F0] bg-white p-1">
          <button onClick={() => setMethod('wallet')} disabled={(profile?.wallet_balance ?? 0) < Math.max(100, value)} aria-pressed={method === 'wallet'} className={`flex items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold disabled:opacity-40 ${method === 'wallet' ? 'bg-[#047857] text-white' : 'text-[#475569]'}`}><Wallet size={12} /> Wallet</button>
          <button onClick={() => setMethod('cash')} aria-pressed={method === 'cash'} className={`flex items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold ${method === 'cash' ? 'bg-[#047857] text-white' : 'text-[#475569]'}`}><Banknote size={12} /> Cash</button>
        </div>
      </div>
      {value > 0 && (
        <button onClick={send} disabled={busy} className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-[#0F172A] py-2.5 text-sm font-semibold text-white disabled:opacity-60">
          {busy && <Loader2 size={15} className="animate-spin" />} {method === 'cash' ? `I'll give ${formatXaf(value)} in cash` : `Send ${formatXaf(value)} tip`}
        </button>
      )}
      {msg && <p role="status" className="mt-2 text-[11px] font-semibold text-[#B91C1C]">{msg}</p>}
      <p className="mt-2 text-[10px] text-[#94A3B8]">Wallet balance {formatXaf(profile?.wallet_balance ?? 0)} · up to {formatXaf(cap)} for this {isErrand ? 'errand' : 'trip'}</p>
    </div>
  );
}
