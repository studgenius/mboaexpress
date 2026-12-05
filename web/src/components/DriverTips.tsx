// Tips & savings for drivers: what passengers gave, and smart ways to use it
// (a pass that lowers commission, a savings goal, and a non-binding interest
// register for a possible future driver ownership programme).
import { useCallback, useEffect, useState } from 'react';
import { BadgePercent, Banknote, CheckCircle2, Coins, Heart, Info, Landmark, Loader2, PiggyBank, Sparkles, Target } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { formatXaf, formatRelative } from '@/lib/utils';
import { Card, PageHeader, Spinner } from '@/components/ui';
import { BarChart } from '@/components/Charts';

interface Summary {
  total: number; last_30: number; count_30: number; tip_rate_30: number | null;
  pledged: { id: string; amount: number; created_at: string }[];
  recent: { id: string; amount: number; method: string; status: string; message: string | null; created_at: string; passenger: string; route: string }[];
  monthly: { month: string; amount: number }[];
  wallet_balance: number; savings: { goal_name: string | null; goal_amount: number | null; balance: number } | null;
  plan: { plan: string; expires_at: string } | null; day_price: number; week_price: number;
  certificate_until: string | null; active_days: number; ownership: { monthly_amount: number | null; registered_at: string } | null;
}

export function DriverTips({ onNavigate }: { onNavigate: (v: string) => void }) {
  const [s, setS] = useState<Summary | null>(null);
  const [quality, setQuality] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [goalName, setGoalName] = useState('');
  const [goalAmount, setGoalAmount] = useState('');
  const [move, setMove] = useState('');
  const [monthly, setMonthly] = useState('5000');

  const load = useCallback(async () => {
    const [{ data }, { data: q }] = await Promise.all([supabase.rpc('driver_tips_summary'), supabase.rpc('driver_quality')]);
    const sum = data as Summary;
    setS(sum);
    setQuality((q as { score: number } | null)?.score ?? null);
    if (sum?.savings?.goal_name) { setGoalName(sum.savings.goal_name); setGoalAmount(String(sum.savings.goal_amount ?? '')); }
    if (sum?.ownership?.monthly_amount) setMonthly(String(sum.ownership.monthly_amount));
  }, []);
  useEffect(() => { load(); }, [load]);

  const run = async (key: string, fn: () => Promise<{ error: { message: string } | null }>, ok: string) => {
    setBusy(key); setMsg(null);
    const { error } = await fn();
    setBusy(null);
    if (error) {
      const m = error.message;
      setMsg({ tone: 'error', text: m.includes('INSUFFICIENT_WALLET') ? 'Not enough in your wallet.' : m.includes('INSUFFICIENT_SAVINGS') ? 'Not enough in your savings.' : m.includes('NOT_ACTIVE') ? 'Passes are for active drivers.' : 'Something went wrong. Please try again.' });
      return;
    }
    setMsg({ tone: 'ok', text: ok });
    load();
  };

  if (!s) return <Spinner />;
  const jar = s.savings ?? { goal_name: null, goal_amount: null, balance: 0 };
  const goalPct = jar.goal_amount ? Math.min(100, Math.round((jar.balance / jar.goal_amount) * 100)) : 0;
  const certDays = s.certificate_until ? Math.ceil((new Date(s.certificate_until).getTime() - Date.now()) / 86400_000) : null;
  const suggestions = [
    certDays !== null && certDays < 120 ? { name: 'Documents renewal', amount: 50000 } : null,
    { name: 'Tyres & servicing', amount: 60000 },
    { name: 'Insurance', amount: 120000 },
  ].filter(Boolean) as { name: string; amount: number }[];
  const eligible = s.active_days >= 180 && (quality ?? 0) >= 80;
  const canCoverPass = !s.plan && s.wallet_balance >= s.day_price;

  return (
    <>
      <PageHeader title="Tips & savings" subtitle="What passengers give you, and smart ways to make it count." />
      {msg && <p role="status" className={`mb-4 rounded-xl px-4 py-3 text-sm font-semibold ${msg.tone === 'error' ? 'bg-[#FEF2F2] text-[#B91C1C]' : 'bg-[#ECFDF5] text-[#047857]'}`}>{msg.text}</p>}

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="p-4"><p className="text-[11px] text-[#64748B]">Tips, last 30 days</p><p className="mt-1 font-display text-xl font-bold text-[#047857]">{formatXaf(s.last_30)}</p><p className="text-[10px] text-[#94A3B8]">{s.count_30} tip{s.count_30 === 1 ? '' : 's'}</p></Card>
        <Card className="p-4"><p className="text-[11px] text-[#64748B]">Trips tipped</p><p className="mt-1 font-display text-xl font-bold">{s.tip_rate_30 ?? 0}%</p><p className="text-[10px] text-[#94A3B8]">last 30 days</p></Card>
        <Card className="p-4"><p className="text-[11px] text-[#64748B]">All-time tips</p><p className="mt-1 font-display text-xl font-bold">{formatXaf(s.total)}</p></Card>
        <Card className="p-4"><p className="text-[11px] text-[#64748B]">Wallet</p><p className="mt-1 font-display text-xl font-bold">{formatXaf(s.wallet_balance)}</p><p className="text-[10px] text-[#94A3B8]">Wallet tips arrive here instantly</p></Card>
      </div>

      <div className="mb-5 grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <Card className="p-5">
          <p className="text-sm font-semibold">Tips per month</p>
          <p className="mb-2 text-[11px] text-[#94A3B8]">Last 6 months</p>
          <BarChart data={s.monthly.map((m) => ({ label: new Date(`${m.month}-01`).toLocaleDateString([], { month: 'short' }), hint: new Date(`${m.month}-01`).toLocaleDateString([], { month: 'long', year: 'numeric' }), value: m.amount }))} label="Tips per month" format={(v) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(Math.round(v)))} height={150} />
          <p className="mt-2 text-[11px] text-[#64748B]">Passengers tip most after a smooth, friendly trip with a clean car. Your tip rate is a good sign of service quality.</p>
        </Card>
        <Card className="p-5">
          <p className="text-sm font-semibold">Recent tips</p>
          {s.pledged.length > 0 && (
            <div className="mt-3 space-y-2 rounded-xl bg-[#FFFBEB] p-3 ring-1 ring-[#FDE68A]">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-[#854D0E]"><Banknote size={14} /> Cash tips to confirm</p>
              {s.pledged.map((t) => (
                <div key={t.id} className="flex items-center justify-between text-xs"><span>{formatRelative(t.created_at)}</span>
                  <button onClick={() => run(t.id, async () => supabase.rpc('confirm_cash_tip', { p_tip: t.id }), 'Cash tip confirmed.')} disabled={busy === t.id} className="rounded-lg bg-[#0F172A] px-2.5 py-1 font-semibold text-white">{formatXaf(t.amount)} received</button>
                </div>
              ))}
            </div>
          )}
          {s.recent.length === 0 ? <p className="mt-3 text-xs text-[#64748B]">No tips yet. They appear here with the passenger's message.</p> : (
            <ul className="mt-3 max-h-64 space-y-2.5 overflow-y-auto">
              {s.recent.filter((t) => t.status !== 'pledged').map((t) => (
                <li key={t.id} className="flex items-start gap-3 text-xs">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#FFE4E6] text-[#E11D48]"><Heart size={14} /></span>
                  <div className="min-w-0 flex-1"><p className="font-semibold">{t.passenger} · {formatXaf(t.amount)}<span className="font-normal text-[#94A3B8]"> · {t.method === 'cash' ? 'cash' : 'wallet'} · {formatRelative(t.created_at)}</span></p><p className="truncate text-[#64748B]">{t.route}</p>{t.message && <p className="mt-0.5 italic text-[#475569]">“{t.message}”</p>}</div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <p className="mb-3 flex items-center gap-2 text-sm font-semibold"><Sparkles size={16} className="text-[#B45309]" /> Put your tips to work</p>
      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="flex flex-col p-5">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#047857]"><BadgePercent size={20} /></span>
          <p className="mt-3 text-sm font-semibold">Lower your commission</p>
          <p className="mt-1 flex-1 text-xs text-[#64748B]">{s.plan ? `Your ${s.plan.plan} pass runs until ${new Date(s.plan.expires_at).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}: every trip costs 5%.` : canCoverPass ? `Your wallet covers a day pass (${formatXaf(s.day_price)}). Every trip today then costs 5% commission instead of 15–20%.` : `A day pass costs ${formatXaf(s.day_price)}. Keep tips in your wallet to cover it.`}</p>
          {canCoverPass ? (
            <button onClick={() => run('pass', async () => supabase.rpc('buy_driver_plan', { p_plan: 'day' }), 'Day pass active: 5% commission on today’s trips.')} disabled={busy === 'pass'} className="mt-4 flex items-center justify-center gap-2 rounded-xl bg-[#0F172A] py-2.5 text-xs font-semibold text-white disabled:opacity-60">{busy === 'pass' && <Loader2 size={13} className="animate-spin" />} Use {formatXaf(s.day_price)} for a day pass</button>
          ) : <button onClick={() => onNavigate('plan')} className="mt-4 rounded-xl border border-[#E2E8F0] py-2.5 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC]">Compare plans</button>}
        </Card>

        <Card className="flex flex-col p-5">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EFF6FF] text-[#1D4ED8]"><PiggyBank size={20} /></span>
          <p className="mt-3 text-sm font-semibold">{jar.goal_name ? `Saving for: ${jar.goal_name}` : 'Set a savings goal'}</p>
          <p className="mt-1 text-xs text-[#64748B]">Set money aside from your wallet for big costs. Move it back anytime.</p>
          <div className="mt-3">
            <div className="flex items-baseline justify-between text-xs"><span className="font-display text-lg font-bold">{formatXaf(jar.balance)}</span>{jar.goal_amount ? <span className="text-[#64748B]">of {formatXaf(jar.goal_amount)} · {goalPct}%</span> : null}</div>
            {jar.goal_amount ? <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-[#F1F5F9]"><div className="h-full rounded-full bg-[#1D4ED8]" style={{ width: `${goalPct}%` }} /></div> : null}
          </div>
          {!jar.goal_name && (
            <div className="mt-3 flex flex-wrap gap-1.5">{suggestions.map((g) => <button key={g.name} onClick={() => { setGoalName(g.name); setGoalAmount(String(g.amount)); }} className="rounded-full bg-[#F8FAFC] px-2.5 py-1 text-[11px] font-semibold text-[#334155] ring-1 ring-[#E2E8F0]"><Target size={11} className="mr-1 inline" />{g.name}</button>)}</div>
          )}
          <div className="mt-3 grid grid-cols-2 gap-2">
            <input value={goalName} onChange={(e) => setGoalName(e.target.value.slice(0, 40))} placeholder="Goal" className="rounded-lg border border-[#E2E8F0] px-2.5 py-2 text-xs outline-none" />
            <input value={goalAmount} onChange={(e) => setGoalAmount(e.target.value.replace(/\D/g, '').slice(0, 7))} inputMode="numeric" placeholder="Amount XAF" className="rounded-lg border border-[#E2E8F0] px-2.5 py-2 text-xs outline-none" />
            <input value={move} onChange={(e) => setMove(e.target.value.replace(/\D/g, '').slice(0, 7))} inputMode="numeric" placeholder={`e.g. ${Math.max(500, s.last_30)}`} className="col-span-2 rounded-lg border border-[#E2E8F0] px-2.5 py-2 text-xs outline-none" />
          </div>
          <div className="mt-2 grid flex-1 grid-cols-2 items-end gap-2">
            <button onClick={() => run('save', async () => supabase.rpc('move_savings', { p_amount: Number(move) || 0, p_to_savings: true, p_goal_name: goalName || null, p_goal_amount: Number(goalAmount) || null }), 'Saved. It stays apart from your wallet until you move it back.')} disabled={busy === 'save' || (!move && !goalName)} className="rounded-xl bg-[#1D4ED8] py-2.5 text-xs font-semibold text-white disabled:opacity-50">Save</button>
            <button onClick={() => run('back', async () => supabase.rpc('move_savings', { p_amount: Number(move) || 0, p_to_savings: false }), 'Moved back to your wallet.')} disabled={busy === 'back' || !move || jar.balance === 0} className="rounded-xl border border-[#E2E8F0] py-2.5 text-xs font-semibold text-[#334155] disabled:opacity-50">To wallet</button>
          </div>
        </Card>

        <Card className="flex flex-col p-5">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0F172A] text-[#FACC15]"><Landmark size={20} /></span>
          <p className="mt-3 text-sm font-semibold">Driver ownership programme</p>
          <p className="mt-1 text-xs text-[#64748B]">MboaExpress is studying a way for long-standing drivers to own a small part of the company. Tell us if you would take part, and how much a month you could consider.</p>
          <ul className="mt-3 space-y-1 text-[11px]">
            <li className="flex items-center gap-1.5">{s.active_days >= 180 ? <CheckCircle2 size={13} className="text-[#047857]" /> : <Coins size={13} className="text-[#94A3B8]" />} 6 months as an active driver ({s.active_days} days)</li>
            <li className="flex items-center gap-1.5">{(quality ?? 0) >= 80 ? <CheckCircle2 size={13} className="text-[#047857]" /> : <Coins size={13} className="text-[#94A3B8]" />} Quality score 80+ ({quality ?? '—'})</li>
          </ul>
          <div className="mt-3 flex-1">
            {s.ownership ? (
              <p className="rounded-xl bg-[#F0FDF4] p-3 text-xs font-semibold text-[#065F46]">Interest registered{s.ownership.monthly_amount ? ` (${formatXaf(s.ownership.monthly_amount)} / month)` : ''}. We will contact you if a programme opens.</p>
            ) : (
              <label className="block text-[11px] text-[#64748B]">Monthly amount you could consider<input value={monthly} onChange={(e) => setMonthly(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" className="mt-1 w-full rounded-lg border border-[#E2E8F0] px-2.5 py-2 text-xs text-[#0F172A] outline-none" /></label>
            )}
          </div>
          <button onClick={() => run('own', async () => supabase.rpc('set_ownership_interest', { p_interested: !s.ownership, p_monthly_amount: Number(monthly) || 0 }), s.ownership ? 'Interest withdrawn.' : 'Thank you. Your interest is registered (non-binding).')} disabled={busy === 'own'} className={`mt-3 rounded-xl py-2.5 text-xs font-semibold ${s.ownership ? 'border border-[#E2E8F0] text-[#334155]' : 'bg-[#0F172A] text-white'}`}>{s.ownership ? 'Withdraw my interest' : eligible ? 'Register my interest' : 'Register my interest anyway'}</button>
          <p className="mt-3 flex items-start gap-1.5 text-[10px] leading-relaxed text-[#94A3B8]"><Info size={12} className="mt-px shrink-0" /> This is not an offer of shares or of any financial product, and no money is collected. Any future programme would only open after legal structuring and approval by the regional financial market authority (COSUMAF), with full documentation.</p>
        </Card>
      </div>
    </>
  );
}
