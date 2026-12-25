// What a driver owes on cash trips: the driver keeps the cash, our share is
// taken from the wallet. Over the limit, cash trips pause until a top-up.
import { useCallback, useEffect, useState } from 'react';
import { Banknote, Loader2, Smartphone } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { formatXaf } from '@/lib/utils';
import { startMobilePayment, waitForPayment, type MobileOperator } from '@/lib/payments';
import { Card } from '@/components/ui';

interface Status { enabled: boolean; owed: number; limit: number; warn: number; blocked: boolean; trusted: boolean; limit_trusted: number; trusted_trips: number; trusted_rating: number; paid_30: number }

export function CashDues({ compact = false, onNavigate, onPaid }: { compact?: boolean; onNavigate?: (v: string) => void; onPaid?: () => void }) {
  const { profile, refreshProfile } = useAuth();
  const [s, setS] = useState<Status | null>(null);
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(0);
  const [operator, setOperator] = useState<MobileOperator>('mtn');
  const [phone, setPhone] = useState(profile?.phone ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(() => supabase.rpc('my_cash_status').then(({ data }) => setS((data as Status) ?? null)), []);
  useEffect(() => { void load(); const t = window.setInterval(() => { if (!document.hidden) void load(); }, 60_000); return () => window.clearInterval(t); }, [load]);

  if (!s?.enabled || (compact && s.owed < s.warn)) return null;
  const share = Math.min(100, Math.round((s.owed / s.limit) * 100));
  const tone = s.blocked ? 'border-[#FECACA] bg-[#FEF2F2]' : s.owed >= s.warn ? 'border-[#FDE68A] bg-[#FFFBEB]' : 'border-[#E2E8F0] bg-white';
  const title = s.blocked ? 'Cash trips are paused' : s.owed > 0 ? 'Commission to pay on cash trips' : 'Nothing to pay on cash trips';
  const full = Math.max(500, Math.ceil(s.owed / 500) * 500);
  const choices = [...new Set([full, 2000, 5000])].filter((n) => n >= full).sort((a, b) => a - b);
  const pay = async () => {
    setBusy(true); setMsg(null);
    try {
      const started = await startMobilePayment({ purpose: 'wallet_topup', operator, phone, amount: amount || choices[0] });
      if (started.action?.type === 'redirect') { window.location.assign(started.action.url); return; }
      if (started.state !== 'success') setMsg({ ok: true, text: 'Approve the payment on your phone…' });
      const state = started.state === 'success' ? 'success' : await waitForPayment(started.reference);
      if (state === 'success') { setMsg({ ok: true, text: 'Top-up received.' }); setOpen(false); await Promise.all([load(), refreshProfile()]); onPaid?.(); }
      else setMsg({ ok: false, text: state === 'failed' ? 'The top-up did not go through.' : 'Still waiting for the top-up. Try again in a minute.' });
    } catch (e) { setMsg({ ok: false, text: (e as Error).message || 'Mobile money is unavailable right now.' }); }
    setBusy(false);
  };

  return (
    <Card className={`mb-5 border p-5 ${tone}`}>
      <div className="flex items-start justify-between gap-3">
        <p className="flex items-center gap-2 font-semibold"><Banknote size={18} className={s.blocked ? 'text-[#B91C1C]' : 'text-[#B45309]'} /> {title}</p>
        {s.owed > 0 && <span className="shrink-0 font-display text-xl font-bold">{formatXaf(s.owed)}</span>}
      </div>
      {s.owed > 0 && <div className="mt-3 h-2 overflow-hidden rounded-full bg-[#E2E8F0]" role="img" aria-label={`${share}%`}><div className={`h-full rounded-full ${s.blocked ? 'bg-[#B91C1C]' : 'bg-[#B45309]'}`} style={{ width: `${share}%` }} /></div>}
      <p className="mt-2 text-sm text-[#475569]">{s.blocked ? 'Top up your wallet and they come back at once. You still get trips paid in the app: they pay what you owe.' : `You keep the cash. Our share is taken from your wallet. At ${formatXaf(s.limit)} owed, cash trips pause.`}</p>
      {!compact && !s.trusted && <p className="mt-1 text-xs text-[#5B6B82]">{`Your limit goes up to ${formatXaf(s.limit_trusted)} after ${s.trusted_trips} trips with a rating of ${s.trusted_rating} or more.`}</p>}
      {!compact && s.paid_30 > 0 && <p className="mt-1 text-xs text-[#5B6B82]">{`Paid in the last 30 days: ${formatXaf(s.paid_30)}`}</p>}
      {compact ? <button onClick={() => onNavigate?.('wallet')} className="mt-3 min-h-[44px] rounded-xl bg-[#0F172A] px-4 text-sm font-semibold text-white">Open my wallet</button>
        : !open ? <button onClick={() => { setAmount(choices[0]); setOpen(true); }} className="mt-3 min-h-[44px] rounded-xl bg-[#0F172A] px-4 text-sm font-semibold text-white">Top up my wallet</button> : (
          <div className="mt-3 space-y-3">
            <div className="flex flex-wrap gap-2">{choices.map((n) => <button key={n} onClick={() => setAmount(n)} aria-pressed={amount === n} className={`min-h-[44px] rounded-xl border px-4 text-sm font-semibold ${amount === n ? 'border-[#047857] bg-[#ECFDF5] text-[#065F46]' : 'border-[#E2E8F0] bg-white'}`}>{formatXaf(n)}</button>)}</div>
            <div className="grid gap-2 sm:grid-cols-[auto_minmax(0,1fr)]">
              <select value={operator} onChange={(e) => setOperator(e.target.value as MobileOperator)} aria-label="Mobile money" className="min-h-[44px] rounded-xl border border-[#E2E8F0] bg-white px-3 text-sm"><option value="mtn">MTN MoMo</option><option value="orange">Orange Money</option></select>
              <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="Mobile money number" aria-label="Mobile money number" className="min-h-[44px] min-w-0 rounded-xl border border-[#E2E8F0] bg-white px-3 text-sm outline-none focus:border-[#047857]" />
            </div>
            <div className="flex gap-2">
              <button onClick={() => setOpen(false)} className="min-h-[44px] rounded-xl border border-[#E2E8F0] bg-white px-4 text-sm font-semibold">Cancel</button>
              <button onClick={pay} disabled={busy || phone.replace(/\D/g, '').length < 9} className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#047857] px-4 text-sm font-semibold text-white disabled:opacity-50">{busy ? <Loader2 size={16} className="animate-spin" /> : <Smartphone size={16} />} {`Pay ${formatXaf(amount || choices[0])}`}</button>
            </div>
          </div>
        )}
      {msg && <p role="status" className={`mt-2 text-sm font-semibold ${msg.ok ? 'text-[#047857]' : 'text-[#B91C1C]'}`}>{msg.text}</p>}
    </Card>
  );
}
