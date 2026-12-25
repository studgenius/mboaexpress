// Driver plan: pay commission per trip, or buy a short pass that lowers it.
// The numbers come from the driver's own last 7 days, so the choice is concrete.
import { useCallback, useEffect, useState } from 'react';
import { BadgePercent, CalendarDays, Check, Loader2, Smartphone, Sun, Wallet } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { formatXaf } from '@/lib/utils';
import { startMobilePayment, waitForPayment, type MobileOperator } from '@/lib/payments';
import { Card, PageHeader, Spinner } from '@/components/ui';
import { LoyaltyCard } from '@/components/Loyalty';

interface Summary {
  day_price: number; week_price: number; pass_commission: number; plan: 'day' | 'week' | null; expires_at: string | null;
  fares_7d: number; commission_7d: number; trips_7d: number; days_driven_7d: number;
  with_day_passes_7d: number; with_week_pass_7d: number; wallet_balance: number;
}

export function DriverPlans({ onNavigate }: { onNavigate: (v: string) => void }) {
  const { profile, refreshProfile } = useAuth();
  const [s, setS] = useState<Summary | null>(null);
  const [busy, setBusy] = useState<'day' | 'week' | null>(null);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [topUp, setTopUp] = useState<{ plan: 'day' | 'week'; amount: number } | null>(null);
  const [phone, setPhone] = useState(profile?.phone ?? '');
  const [operator, setOperator] = useState<MobileOperator>('mtn');

  const load = useCallback(() => supabase.rpc('driver_plan_summary').then(({ data }) => setS(data as Summary)), []);
  useEffect(() => { load(); }, [load]);

  const active = ['approved', 'active'].includes(profile?.provider_status ?? '');

  const buy = async (plan: 'day' | 'week') => {
    if (!s) return;
    const price = plan === 'day' ? s.day_price : s.week_price;
    if ((s.wallet_balance ?? 0) < price) { setTopUp({ plan, amount: Math.max(500, Math.ceil((price - (s.wallet_balance ?? 0)) / 500) * 500) }); return; }
    await purchase(plan);
  };

  const purchase = async (plan: 'day' | 'week') => {
    setBusy(plan); setMsg(null);
    const { data, error } = await supabase.rpc('buy_driver_plan', { p_plan: plan });
    setBusy(null);
    if (error) { setMsg({ tone: 'error', text: error.message.includes('NOT_ACTIVE') ? 'Passes are available once your verification is approved.' : 'Could not buy the pass. Please try again.' }); return; }
    const r = data as { expires_at: string };
    setMsg({ tone: 'ok', text: `Pass active until ${new Date(r.expires_at).toLocaleString([], { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}. Every trip now costs ${s?.pass_commission ?? 5}% commission.` });
    await Promise.all([load(), refreshProfile()]);
  };

  const payTopUp = async () => {
    if (!topUp) return;
    setBusy(topUp.plan); setMsg(null);
    try {
      const started = await startMobilePayment({ purpose: 'wallet_topup', operator, phone, amount: topUp.amount });
      if (started.action?.type === 'redirect') { window.location.assign(started.action.url); return; }
      setMsg({ tone: 'ok', text: 'Approve the payment on your phone…' });
      const state = started.state === 'success' ? 'success' : await waitForPayment(started.reference);
      if (state !== 'success') { setBusy(null); setMsg({ tone: 'error', text: state === 'failed' ? 'The top-up did not go through.' : 'Still waiting for the top-up. Try again in a minute.' }); return; }
      const plan = topUp.plan;
      setTopUp(null); setBusy(null);
      await purchase(plan);
    } catch (e) {
      setBusy(null);
      setMsg({ tone: 'error', text: (e as Error).message || 'Mobile money is unavailable right now.' });
    }
  };

  if (!s) return <Spinner />;
  const options = [
    { id: 'payg' as const, cost: s.commission_7d },
    { id: 'day' as const, cost: s.with_day_passes_7d },
    { id: 'week' as const, cost: s.with_week_pass_7d },
  ];
  const best = s.trips_7d > 0 ? options.reduce((a, b) => (b.cost < a.cost ? b : a)) : null;
  const saving = best && best.id !== 'payg' ? s.commission_7d - best.cost : 0;

  const card = (id: 'payg' | 'day' | 'week', title: string, price: string, sub: string, icon: React.ReactNode, points: string[]) => {
    const current = (id === 'payg' && !s.plan) || s.plan === id;
    return (
      <div className={`relative flex flex-col rounded-2xl border-2 p-5 ${current ? 'border-[#047857] bg-[#F0FDF4]' : 'border-[#E2E8F0] bg-white'}`}>
        {best?.id === id && <span className="absolute -top-2.5 right-4 rounded-full bg-[#FACC15] px-2.5 py-0.5 text-[11px] font-bold text-[#0F172A]">Best for you</span>}
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#047857]">{icon}</span>
        <p className="mt-3 text-sm font-semibold">{title}</p>
        <p className="mt-1 font-display text-2xl font-bold">{price}</p>
        <p className="text-[12px] text-[#5B6B82]">{sub}</p>
        <ul className="mt-3 flex-1 space-y-1.5 text-xs text-[#475569]">{points.map((p) => <li key={p} className="flex items-start gap-1.5"><Check size={13} className="mt-0.5 shrink-0 text-[#047857]" />{p}</li>)}</ul>
        {id === 'payg' ? (
          <p className={`mt-4 rounded-xl py-2.5 text-center text-xs font-semibold ${current ? 'bg-white text-[#047857]' : 'bg-[#F8FAFC] text-[#5B6B82]'}`}>{current ? 'Your plan now' : 'Back to this when your pass ends'}</p>
        ) : (
          <button onClick={() => buy(id)} disabled={!active || busy !== null} className="mt-4 flex items-center justify-center gap-2 rounded-xl bg-[#0F172A] py-2.5 text-xs font-semibold text-white disabled:opacity-50">
            {busy === id ? <Loader2 size={14} className="animate-spin" /> : null}{current ? 'Extend' : 'Buy'} · {price}
          </button>
        )}
      </div>
    );
  };

  return (
    <>
      <PageHeader title="Driver plan" subtitle="The more you drive, the less commission you pay. A pass lowers it further." />
      <div className="mx-auto max-w-5xl space-y-5">
        {!active && (
          <div className="flex flex-col gap-2 rounded-2xl border border-[#FDE68A] bg-[#FFFBEB] p-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-[#854D0E]">Passes are available once the transport authority has approved your verification.</p>
            <button onClick={() => onNavigate('onboarding')} className="shrink-0 rounded-xl bg-[#0F172A] px-3 py-2 text-xs font-semibold text-white">Open Verification</button>
          </div>
        )}

        <Card className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#5B6B82]">Your plan now</p>
            <p className="mt-1 font-display text-lg font-semibold">{s.plan ? `${s.plan === 'day' ? 'Day' : 'Week'} pass · ${s.pass_commission}% per trip` : 'Pay as you go'}</p>
            {s.expires_at && <p className="text-xs text-[#5B6B82]">Until {new Date(s.expires_at).toLocaleString([], { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</p>}
          </div>
          <div className="flex items-center gap-2 rounded-xl bg-[#F8FAFC] px-3 py-2 text-xs"><Wallet size={15} className="text-[#047857]" /> Wallet <strong>{formatXaf(s.wallet_balance ?? 0)}</strong></div>
        </Card>

        <LoyaltyCard />

        <div className="grid gap-4 md:grid-cols-3">
          {card('payg', 'Pay as you go', 'Free', 'Commission on each trip', <BadgePercent size={20} />, ['10% per trip in town, 15–20% on other services', 'Nothing to pay upfront', 'Best for occasional driving'])}
          {card('day', 'Day pass', formatXaf(s.day_price), '24 hours from purchase', <Sun size={20} />, [`${s.pass_commission}% commission all day`, 'Buy only on the days you drive', `Pays off above ~${formatXaf(Math.round(s.day_price / ((10 - s.pass_commission) / 100)))} fares a day`])}
          {card('week', 'Week pass', formatXaf(s.week_price), '7 days from purchase', <CalendarDays size={20} />, [`${s.pass_commission}% commission for 7 days`, 'Best for full-time drivers', `Pays off above ~${formatXaf(Math.round(s.week_price / ((10 - s.pass_commission) / 100)))} fares a week`])}
        </div>

        <Card className="p-5">
          <p className="text-sm font-semibold">Your last 7 days</p>
          {s.trips_7d === 0 ? (
            <p className="mt-2 text-xs text-[#5B6B82]">No completed trips yet. Once you drive, we compare the plans on your real fares here.</p>
          ) : (
            <>
              <div className="mt-3 grid gap-3 sm:grid-cols-4">
                {[['Fares', formatXaf(s.fares_7d)], ['Trips', `${s.trips_7d} over ${s.days_driven_7d} day${s.days_driven_7d > 1 ? 's' : ''}`], ['Commission paid', formatXaf(s.commission_7d)], ['Average per trip', formatXaf(Math.round(s.fares_7d / Math.max(1, s.trips_7d)))]].map(([k, v]) => (
                  <div key={k} className="rounded-xl bg-[#F8FAFC] p-3"><p className="text-[12px] text-[#5B6B82]">{k}</p><p className="mt-0.5 text-sm font-semibold">{v}</p></div>
                ))}
              </div>
              <div className="mt-3 overflow-hidden rounded-xl border border-[#E2E8F0] text-xs">
                {options.map((o) => (
                  <div key={o.id} className={`flex items-center justify-between px-4 py-2.5 ${best?.id === o.id ? 'bg-[#F0FDF4] font-semibold text-[#065F46]' : ''}`}>
                    <span>{o.id === 'payg' ? 'Pay as you go (what you paid)' : o.id === 'day' ? `Day passes (${s.days_driven_7d} × ${formatXaf(s.day_price)} + ${s.pass_commission}%)` : `Week pass (${formatXaf(s.week_price)} + ${s.pass_commission}%)`}</span>
                    <span>{formatXaf(o.cost)}</span>
                  </div>
                ))}
              </div>
              <p className="mt-3 text-xs text-[#334155]">{saving > 0 ? <>With the <strong>{best?.id === 'day' ? 'day passes' : 'week pass'}</strong> you would have kept <strong>{formatXaf(saving)}</strong> more last week.</> : 'Pay as you go was the cheapest for how you drove last week.'}</p>
            </>
          )}
        </Card>

        {topUp && (
          <Card className="p-5">
            <p className="text-sm font-semibold">Top up {formatXaf(topUp.amount)} to buy the {topUp.plan} pass</p>
            <p className="mt-0.5 text-xs text-[#5B6B82]">Your wallet has {formatXaf(s.wallet_balance ?? 0)}. The pass is bought as soon as the top-up arrives.</p>
            <div className="mt-3 grid gap-2 sm:grid-cols-[auto_1fr_auto]">
              <select value={operator} onChange={(e) => setOperator(e.target.value as MobileOperator)} className="rounded-xl border border-[#E2E8F0] px-3 py-2.5 text-sm outline-none">
                <option value="mtn">MTN MoMo</option><option value="orange">Orange Money</option>
              </select>
              <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="Mobile money number" className="rounded-xl border border-[#E2E8F0] px-3 py-2.5 text-sm outline-none focus:border-[#047857]" />
              <button onClick={payTopUp} disabled={busy !== null || phone.replace(/\D/g, '').length < 9} className="flex items-center justify-center gap-2 rounded-xl bg-[#047857] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{busy ? <Loader2 size={15} className="animate-spin" /> : <Smartphone size={15} />} Pay</button>
            </div>
            <button onClick={() => setTopUp(null)} className="mt-2 text-xs text-[#5B6B82] hover:underline">Cancel</button>
          </Card>
        )}
        {msg && <p role="status" className={`rounded-xl px-4 py-3 text-sm font-semibold ${msg.tone === 'error' ? 'bg-red-50 text-red-600' : 'bg-[#ECFDF5] text-[#047857]'}`}>{msg.text}</p>}
        <p className="text-[12px] text-[#5B6B82]">A pass bought while another runs extends it. Passes cover trips that end while the pass is running. Prices may change; the price shown is the one you pay.</p>
      </div>
    </>
  );
}
