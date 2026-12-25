// Driver wallet: what is in the wallet (digital fares after commission,
// wallet tips), cash kept, payouts to mobile money, and recent movements.
import { MoneyInput } from '@/components/MoneyInput';
import { useCallback, useEffect, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Banknote, CheckCircle2, Clock, Coins, Loader2, Send, Smartphone, Wallet, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { formatXaf, formatRelative } from '@/lib/utils';
import { PageHeader, Card, EmptyState, Spinner, StatCard } from '@/components/ui';
import { BarChart, RankBars } from '@/components/Charts';
import { Drawer } from '@/components/Drawer';
import { CashDues } from '@/components/CashDues';
import type { WalletTransaction } from '@/lib/types';

interface Payout { id: string; amount: number; operator: 'mtn' | 'orange'; phone: string; status: 'requested' | 'paid' | 'rejected' | 'cancelled'; reference: string | null; admin_note: string | null; created_at: string; processed_at: string | null }
interface Summary {
  balance: number; withdrawable?: number; pending_payout: number; paid_out_total: number; digital_30: number; cash_earned_30: number; cash_collected_30: number;
  tips_30: number; awaiting_payment: number; by_method_30: Record<string, number>; daily_14: { day: string; amount: number }[]; payouts: Payout[]; payout_phone: string | null;
}
const OP = { mtn: { label: 'MTN MoMo', cls: 'bg-[#FFCC00] text-[#1F2937]' }, orange: { label: 'Orange Money', cls: 'bg-[#FF7900] text-white' } };
const PAYOUT_STATUS: Record<Payout['status'], { label: string; cls: string }> = {
  requested: { label: 'Processing', cls: 'bg-[#FEF3C7] text-[#B45309]' }, paid: { label: 'Paid', cls: 'bg-[#DCFCE7] text-[#15803D]' },
  rejected: { label: 'Rejected, refunded', cls: 'bg-[#FEE2E2] text-[#B91C1C]' }, cancelled: { label: 'Cancelled', cls: 'bg-[#F1F5F9] text-[#475569]' },
};

export function DriverWallet() {
  const { profile, refreshProfile } = useAuth();
  const [s, setS] = useState<Summary | null>(null);
  const [tx, setTx] = useState<WalletTransaction[]>([]);
  const [error, setError] = useState('');
  const [withdraw, setWithdraw] = useState(false);

  const load = useCallback(async () => {
    const [{ data, error: e }, { data: t }] = await Promise.all([
      supabase.rpc('driver_wallet_summary'),
      supabase.from('wallet_transactions').select('*').order('created_at', { ascending: false }).limit(30),
    ]);
    if (e) { setError('Could not load your wallet. Run “MboaExpress: Update”.'); return; }
    setS(data as Summary);
    setTx((t as WalletTransaction[]) ?? []);
  }, []);
  useEffect(() => { load(); }, [load]);

  if (error) return <><PageHeader title="Wallet" subtitle="Your balance, payouts and cash." /><Card className="p-6 text-sm text-[#B91C1C]">{error}</Card></>;
  if (!s) return <Spinner />;
  const open = s.payouts.find((p) => p.status === 'requested');
  const methods = Object.entries(s.by_method_30).map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);

  const cancel = async (id: string) => {
    const { error: e } = await supabase.rpc('cancel_payout', { p_id: id });
    if (!e) { await Promise.all([load(), refreshProfile()]); }
  };

  return (
    <>
      <PageHeader title="Wallet" subtitle="Digital fares and wallet tips land here after each trip. Cash stays with you, and our share of it is taken from this wallet. Withdraw to mobile money any time." />
      <CashDues onPaid={load} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <div className="space-y-5">
          {/* Balance hero */}
          <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#064E3B] via-[#047857] to-[#0F172A] p-6 text-white shadow-[0_20px_50px_-20px_rgba(4,120,87,0.6)]">
            <div className="pointer-events-none absolute -right-12 -top-12 h-48 w-48 rounded-full bg-white/10" />
            <div className="pointer-events-none absolute -bottom-20 right-20 h-48 w-48 rounded-full bg-[#FACC15]/15" />
            <div className="relative flex items-start justify-between">
              <div>
                <p className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[0.15em] text-[#D1FAE5]"><Wallet size={14} /> Driver wallet</p>
                <p className="mt-3 font-display text-4xl font-bold tracking-tight">{formatXaf(s.balance)}</p>
                <p className="mt-1 text-xs text-[#D1FAE5]">Available to withdraw{s.pending_payout ? ` · ${formatXaf(s.pending_payout)} on its way` : ''}</p>
              </div>
              <span className="rounded-full bg-white/15 px-3 py-1 text-[12px] font-semibold">{profile?.full_name?.split(' ')[0]}</span>
            </div>
            <div className="relative mt-6 flex flex-wrap gap-2">
              <button onClick={() => setWithdraw(true)} disabled={Boolean(open) || (s.withdrawable ?? s.balance) < 1000} className="flex items-center gap-2 rounded-xl bg-[#FACC15] px-4 py-2.5 text-sm font-semibold text-[#0F172A] transition hover:bg-[#EAB308] disabled:opacity-50"><Send size={15} /> Withdraw to mobile money</button>
              {(s.withdrawable ?? s.balance) < s.balance && <span className="w-full text-xs text-[#D1FAE5]">{`You can withdraw ${formatXaf(s.withdrawable ?? 0)}. Gifts and top-ups are used in the app only.`}</span>}
              {(s.withdrawable ?? s.balance) < 1000 && !open && <span className="self-center text-[12px] text-[#D1FAE5]">Minimum withdrawal 1 000 FCFA</span>}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <StatCard label="Digital fares, 30 days" tone="emerald" icon={<Smartphone size={17} />} value={formatXaf(s.digital_30)} sub="credited to your wallet, after commission" />
            <StatCard label="Cash kept, 30 days" tone="amber" icon={<Banknote size={17} />} value={formatXaf(s.cash_collected_30)} sub={`your share ${formatXaf(s.cash_earned_30)}`} />
            <StatCard label="Tips, 30 days" tone="violet" icon={<Coins size={17} />} value={formatXaf(s.tips_30)} sub="100% yours" />
            <StatCard label="Waiting for payment" tone={s.awaiting_payment ? 'rose' : 'slate'} icon={<Clock size={17} />} value={formatXaf(s.awaiting_payment)} sub="digital trips not yet paid by the passenger" />
          </div>

          <Card className="p-5">
            <div className="flex items-baseline justify-between"><p className="text-sm font-semibold">Earnings per day</p><p className="text-[12px] text-[#5B6B82]">Last 14 days, after commission</p></div>
            <div className="mt-3"><BarChart data={s.daily_14.map((d) => ({ label: new Date(d.day).toLocaleDateString([], { day: 'numeric' }), hint: new Date(d.day).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' }), value: d.amount }))} label="Earnings per day" height={150} highlightMax /></div>
          </Card>
        </div>

        <div className="space-y-5">
          {s.payouts.length > 0 && (
            <Card className="p-5">
              <p className="text-sm font-semibold">Payouts</p>
              <ul className="mt-3 space-y-2">
                {s.payouts.slice(0, 5).map((p) => (
                  <li key={p.id} className="flex items-center gap-3 rounded-2xl bg-[#F8FAFC] p-3">
                    <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[11px] font-bold ${OP[p.operator].cls}`}>{p.operator === 'mtn' ? 'MTN' : 'OM'}</span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold">{formatXaf(p.amount)}</p>
                      <p className="truncate text-[12px] text-[#5B6B82]">{OP[p.operator].label} ••{p.phone.slice(-4)} · {formatRelative(p.created_at)}{p.reference ? ` · ref ${p.reference}` : ''}</p>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${PAYOUT_STATUS[p.status].cls}`}>{PAYOUT_STATUS[p.status].label}</span>
                      {p.status === 'requested' && <button onClick={() => cancel(p.id)} className="text-[11px] font-semibold text-[#5B6B82] hover:text-[#B91C1C]">Cancel</button>}
                    </div>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-[12px] text-[#5B6B82]">Payouts are usually sent within one working day. {s.paid_out_total ? `${formatXaf(s.paid_out_total)} paid out so far.` : ''}</p>
            </Card>
          )}

          {methods.length > 0 && (
            <Card className="p-5">
              <p className="mb-3 text-sm font-semibold">How passengers paid you <span className="font-normal text-[#5B6B82]">(30 days)</span></p>
              <RankBars rows={methods} format={(v) => formatXaf(v)} />
            </Card>
          )}

          <Card className="p-0">
            <p className="border-b border-[#F1F5F9] px-5 py-3 text-sm font-semibold">Wallet movements</p>
            {tx.length === 0 ? <div className="p-6"><EmptyState icon={<Wallet size={22} />} title="No movements yet" subtitle="Digital fares, tips and payouts appear here." /></div> : (
              <ul className="max-h-[420px] divide-y divide-[#F1F5F9] overflow-y-auto">
                {tx.map((t) => {
                  const credit = t.direction === 'credit';
                  return (
                    <li key={t.id} className="flex items-center gap-3 px-5 py-3">
                      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${credit ? 'bg-[#DCFCE7] text-[#15803D]' : 'bg-[#FEF2F2] text-[#DC2626]'}`}>{credit ? <ArrowDownLeft size={15} /> : <ArrowUpRight size={15} />}</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{t.description ?? t.method}</p>
                        <p className="text-[12px] text-[#5B6B82]">{formatRelative(t.created_at)}{t.status !== 'completed' ? ` · ${t.status === 'pending' ? 'processing' : t.status}` : ''}</p>
                      </div>
                      <span className={`shrink-0 text-sm font-semibold ${t.status === 'failed' ? 'text-[#5B6B82] line-through' : credit ? 'text-[#15803D]' : 'text-[#DC2626]'}`}>{credit ? '+' : '−'}{formatXaf(t.amount)}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>
      </div>
      {withdraw && <WithdrawDrawer balance={s.withdrawable ?? s.balance} defaultPhone={s.payout_phone ?? ''} onClose={() => setWithdraw(false)} onDone={async () => { setWithdraw(false); await Promise.all([load(), refreshProfile()]); }} />}
    </>
  );
}

function WithdrawDrawer({ balance, defaultPhone, onClose, onDone }: { balance: number; defaultPhone: string; onClose: () => void; onDone: () => void }) {
  const [amount, setAmount] = useState(String(Math.floor(balance / 500) * 500));
  const [operator, setOperator] = useState<'mtn' | 'orange'>('mtn');
  const [phone, setPhone] = useState(defaultPhone.replace(/^\+?237/, ''));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const value = Number(amount) || 0;
  const submit = async () => {
    setBusy(true); setMsg('');
    const { error } = await supabase.rpc('request_payout', { p_amount: value, p_operator: operator, p_phone: phone });
    setBusy(false);
    if (error) {
      const m = error.message;
      setMsg(m.includes('MIN_PAYOUT') ? 'The minimum is 1 000 FCFA.' : m.includes('CREDIT_ONLY') ? 'Gifts and top-ups are used in the app only: you can withdraw your earnings.' : m.includes('INSUFFICIENT') ? 'That is more than your balance.' : m.includes('ALREADY') ? 'A payout is already being processed.' : m.includes('INVALID_PHONE') ? 'Check the mobile money number.' : m.includes('HOLD') ? 'Your account is on hold: contact support.' : 'Could not request the payout.');
      return;
    }
    onDone();
  };
  return (
    <Drawer open onClose={onClose} title="Withdraw to mobile money" subtitle={`Available: ${formatXaf(balance)}`}
      footer={<button onClick={submit} disabled={busy || value < 1000 || value > balance || phone.replace(/\D/g, '').length < 9} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#047857] py-3 text-sm font-semibold text-white disabled:opacity-50">{busy ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />} Request {value >= 1000 ? formatXaf(value) : 'payout'}</button>}>
      <div className="space-y-5">
        <div>
          <p className="mb-2 text-[12px] font-bold uppercase tracking-wider text-[#5B6B82]">Amount</p>
          <MoneyInput value={amount} onValue={setAmount} className="w-full rounded-xl border border-[#E2E8F0] px-3 py-3 font-display text-2xl font-bold outline-none focus:border-[#047857]" />
          <div className="mt-2 flex gap-2">{[0.25, 0.5, 1].map((f) => <button key={f} onClick={() => setAmount(String(Math.floor((balance * f) / 500) * 500))} className="rounded-lg bg-[#F1F5F9] px-3 py-1.5 text-xs font-semibold text-[#334155]">{f === 1 ? 'All' : `${f * 100}%`}</button>)}</div>
        </div>
        <div>
          <p className="mb-2 text-[12px] font-bold uppercase tracking-wider text-[#5B6B82]">Send to</p>
          <div className="grid grid-cols-2 gap-2">
            {(['mtn', 'orange'] as const).map((o) => (
              <button key={o} onClick={() => setOperator(o)} className={`flex items-center gap-2 rounded-xl border-2 p-3 text-sm font-semibold ${operator === o ? 'border-[#047857] bg-[#ECFDF5]' : 'border-[#E2E8F0]'}`}>
                <span className={`flex h-7 w-7 items-center justify-center rounded-lg text-[11px] font-bold ${OP[o].cls}`}>{o === 'mtn' ? 'MTN' : 'OM'}</span>{OP[o].label}{operator === o && <CheckCircle2 size={15} className="ml-auto text-[#047857]" />}
              </button>
            ))}
          </div>
          <div className="mt-3 flex items-center gap-2 rounded-xl border border-[#E2E8F0] px-3 focus-within:border-[#047857]"><span className="text-sm text-[#5B6B82]">+237</span><input value={phone} onChange={(e) => setPhone(e.target.value.replace(/[^\d\s]/g, ''))} inputMode="tel" placeholder="6 90 00 00 00" className="flex-1 bg-transparent py-3 text-sm outline-none" /></div>
        </div>
        {msg && <p role="alert" className="flex items-center gap-2 rounded-xl bg-[#FEF2F2] px-3 py-2 text-xs font-semibold text-[#B91C1C]"><X size={13} /> {msg}</p>}
        <p className="text-[12px] leading-relaxed text-[#5B6B82]">The amount is set aside from your wallet straight away. Our team sends it to this number, usually within one working day, and you see the reference here. If it cannot be sent, the money comes back to your wallet.</p>
      </div>
    </Drawer>
  );
}
