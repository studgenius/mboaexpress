// Deluxe is for members. Someone who is not one, and taps it while booking, joins here:
// what it gives, the price, one button. The trip already typed is kept.
import { useState } from 'react';
import { Check, Crown, Loader2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { formatXaf } from '@/lib/utils';
import { Sheet } from '@/components/BookingSheets';
import type { useMembership } from '@/lib/premium';

export function DeluxeJoinSheet({ membership, onClose, onJoined, onTopUp }: { membership: ReturnType<typeof useMembership>; onClose: () => void; onJoined: () => void; onTopUp: () => void }) {
  const { profile, refreshProfile } = useAuth();
  const { prices, membership: old, reload } = membership;
  const [plan, setPlan] = useState<'monthly' | 'yearly'>('monthly');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const balance = profile?.wallet_balance ?? 0;
  const price = prices[plan];
  const enough = balance >= price;
  const saving = Math.max(0, Math.round((1 - prices.yearly / (prices.monthly * 12)) * 100));

  const join = async () => {
    if (busy) return;
    if (!enough) { onTopUp(); return; }
    setBusy(true); setError('');
    const { error: e } = await supabase.rpc('enroll_premium', { p_plan: plan });
    if (e) {
      setBusy(false);
      setError(e.message.includes('INSUFFICIENT_WALLET_BALANCE') ? 'Your wallet balance is too low. Top up your wallet first.' : e.message.includes('ACCOUNT_RESTRICTED') ? 'Your account is under a security review. Please contact support.' : 'Could not complete your membership. Please try again.');
      return;
    }
    await Promise.all([reload(), refreshProfile()]);
    onJoined();
  };

  return (
    <Sheet title="Deluxe is for members" onClose={onClose}>
      <p className="flex items-start gap-3 pt-2 text-sm text-[#334155]"><Crown size={20} strokeWidth={1.8} className="mt-0.5 shrink-0 text-[#A8861B]" /> <span>{old ? 'Your membership has ended. Renew it to book a Deluxe car.' : 'Join to book a luxury car with a chauffeur.'}</span></p>
      <ul className="mt-3 space-y-1.5 text-sm text-[#0F172A]">
        {['Sedan, SUV or van, inspected', 'Professional chauffeur, booked ahead', 'Welcome with your name at the airport', 'Part of your ordinary rides back in your wallet'].map((b) => <li key={b} className="flex items-center gap-2.5"><Check size={16} className="shrink-0 text-[#047857]" /> <span>{b}</span></li>)}
      </ul>
      <div role="radiogroup" aria-label="Choose your plan" className="mt-4 grid grid-cols-2 gap-2">
        {(['monthly', 'yearly'] as const).map((p) => (
          <button key={p} role="radio" aria-checked={plan === p} onClick={() => setPlan(p)} className={`rounded-xl border px-3 py-2.5 text-left ${plan === p ? 'border-[#C9A227] bg-[#FDFBF4] shadow-[0_4px_14px_rgba(201,162,39,0.14)]' : 'border-[#E2E8F0]'}`}>
            <span className="flex items-center justify-between gap-1 text-xs font-semibold text-[#475569]"><span>{p === 'monthly' ? '1 month' : '1 year'}</span>{p === 'yearly' && saving > 0 && <span translate="no" className="rounded-full border border-[#C9A227] px-1.5 text-[11px] text-[#7A5F0B]">-{saving}%</span>}</span>
            <span translate="no" className="mt-0.5 block whitespace-nowrap font-display text-base font-bold text-[#0F172A]">{formatXaf(prices[p])}</span>
          </button>
        ))}
      </div>
      <p className="mt-3 text-xs text-[#5B6B82]">Paid from your wallet. Each ride is paid separately. No automatic renewal.</p>
      <p className="mt-1 text-xs text-[#5B6B82]"><span>Wallet balance</span> <b translate="no" className="text-[#0F172A]">{formatXaf(balance)}</b></p>
      {error && <p role="alert" className="mt-3 rounded-xl bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-semibold text-[#B91C1C]">{error}</p>}
      <button onClick={() => void join()} disabled={busy} className="mt-4 flex min-h-[54px] w-full items-center justify-center gap-2 rounded-xl bg-[#0F172A] px-3 text-base font-bold text-white disabled:opacity-60">
        {busy && <Loader2 size={18} className="animate-spin" />}{enough ? <span>{`Join for ${formatXaf(price)}`}</span> : <span>{`Top up ${formatXaf(price - balance)} to join`}</span>}
      </button>
      <button onClick={onClose} className="mt-1 min-h-[44px] w-full text-sm font-semibold text-[#475569]">Not now, keep a normal car</button>
    </Sheet>
  );
}
