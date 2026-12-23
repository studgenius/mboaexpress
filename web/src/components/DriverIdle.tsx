// "Current trip" for a driver when no trip is in progress: what is waiting,
// how today is going, money to confirm, and whether the account is ready.
import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Award, BadgePercent, Banknote, CheckCircle2, ChevronRight, Coins, FileCheck2, Navigation, Power, Route, ShieldCheck, TrendingUp } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { formatXaf, formatRelative } from '@/lib/utils';
import { Card, PageHeader } from '@/components/ui';
import type { RideRequest } from '@/lib/types';

interface Today { trips: number; earned: number; tips: number }

export function DriverIdle({ onNavigate }: { onNavigate?: (v: string) => void }) {
  const { profile, refreshProfile } = useAuth();
  const [today, setToday] = useState<Today>({ trips: 0, earned: 0, tips: 0 });
  const [waiting, setWaiting] = useState(0);
  const [cash, setCash] = useState<RideRequest[]>([]);
  const [cashTips, setCashTips] = useState<{ id: string; amount: number; created_at: string }[]>([]);
  const [last, setLast] = useState<RideRequest | null>(null);
  const [cert, setCert] = useState<string | null>(null);
  const [quality, setQuality] = useState<{ score: number; tier: string } | null>(null);
  const [plan, setPlan] = useState<{ plan: string | null; expires_at: string | null } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!profile) return;
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const since = start.toISOString();
    const [earn, tips, open, unpaid, lastRide, vcase, q, p, pledged] = await Promise.all([
      supabase.from('driver_earnings').select('amount').eq('driver_id', profile.id).gte('created_at', since),
      supabase.from('ride_tips').select('amount, status').eq('driver_id', profile.id).gte('created_at', since),
      supabase.from('ride_requests').select('id', { count: 'exact', head: true }).eq('status', 'searching'),
      supabase.from('ride_requests').select('*').eq('driver_id', profile.id).eq('status', 'completed').ilike('payment_method', 'cash%').in('payment_status', ['pay_on_arrival', 'pending']).order('created_at', { ascending: false }).limit(5),
      supabase.from('ride_requests').select('*').eq('driver_id', profile.id).eq('status', 'completed').order('created_at', { ascending: false }).limit(1).maybeSingle(),
      supabase.from('verification_cases').select('status, valid_until').eq('driver_id', profile.id).order('created_at', { ascending: false }).limit(1).maybeSingle(),
      supabase.rpc('driver_quality'),
      supabase.rpc('driver_plan_summary'),
      supabase.from('ride_tips').select('id, amount, created_at').eq('driver_id', profile.id).eq('status', 'pledged').order('created_at', { ascending: false }),
    ]);
    const earnRows = (earn.data ?? []) as { amount: number }[];
    const tipRows = (tips.data ?? []) as { amount: number; status: string }[];
    setToday({ trips: earnRows.length, earned: earnRows.reduce((s, e) => s + e.amount, 0), tips: tipRows.filter((t) => t.status !== 'pledged').reduce((s, t) => s + t.amount, 0) });
    setWaiting(open.count ?? 0);
    setCash((unpaid.data as RideRequest[]) ?? []);
    setLast((lastRide.data as RideRequest) ?? null);
    const vc = vcase.data as { status: string; valid_until: string | null } | null;
    setCert(vc?.status === 'approved' ? vc.valid_until : null);
    setQuality((q.data as { score: number; tier: string }) ?? null);
    setPlan((p.data as { plan: string | null; expires_at: string | null }) ?? null);
    setCashTips((pledged.data as typeof cashTips) ?? []);
  }, [profile]);
  useEffect(() => { load(); const t = window.setInterval(load, 20000); return () => window.clearInterval(t); }, [load]);

  const active = ['approved', 'active'].includes(profile?.provider_status ?? '');
  const online = Boolean(profile?.is_online);
  const goOnline = async () => {
    if (!profile) return;
    const { data } = await supabase.from('profiles').update({ is_online: !online }).eq('id', profile.id).select('is_online').maybeSingle();
    if (!online && data && !data.is_online) onNavigate?.('start');
    await refreshProfile();
  };
  const confirmCash = async (id: string) => { setBusy(id); await supabase.rpc('confirm_cash_payment', { p_ride: id }); setBusy(null); load(); };
  const confirmTip = async (id: string) => { setBusy(id); await supabase.rpc('confirm_cash_tip', { p_tip: id }); setBusy(null); load(); };
  const certDays = cert ? Math.ceil((new Date(cert).getTime() - Date.now()) / 86400_000) : null;
  const go = (v: string) => onNavigate?.(v);

  return (
    <>
      <PageHeader title="Current trip" subtitle="No trip in progress. Here is what is waiting and how your day is going." />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[1.5fr_1fr]">
        <div className="space-y-5">
          <section className={`relative overflow-hidden rounded-3xl p-6 text-white shadow-card sm:p-7 ${!active ? 'bg-gradient-to-br from-[#7F1D1D] to-[#0F172A]' : online ? 'bg-gradient-to-br from-[#0F172A] via-[#123326] to-[#047857]' : 'bg-gradient-to-br from-[#0F172A] to-[#334155]'}`}>
            <div className="pointer-events-none absolute -right-16 -top-20 h-60 w-60 rounded-full bg-[#FACC15]/15 blur-3xl" aria-hidden="true" />
            <p className="relative text-xs font-semibold uppercase tracking-[0.16em] text-[#A7F3D0]">{active ? (online ? 'You are online' : 'You are offline') : 'Account on hold'}</p>
            <h2 className="relative mt-1 font-display text-2xl font-bold sm:text-3xl">{!active ? 'You cannot take trips right now' : waiting > 0 ? `${waiting} request${waiting > 1 ? 's' : ''} waiting` : online ? 'Waiting for the next request' : 'Go online to receive requests'}</h2>
            <p className="relative mt-1 text-sm text-[#CBD5E1]">{!active ? 'See Verification for the reason, or contact support from Help & support.' : waiting > 0 ? 'Open Requests to accept one. Requests match your vehicle and service.' : 'New requests appear on the Requests page and here.'}</p>
            <div className="relative mt-5 flex flex-wrap gap-2">
              {active && <button onClick={goOnline} className={`flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold ${online ? 'bg-white/15 text-white hover:bg-white/25' : 'bg-[#FACC15] text-[#0F172A]'}`}><Power size={16} /> {online ? 'Go offline' : 'Go online'}</button>}
              <button onClick={() => go(active ? 'home' : 'onboarding')} className="flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-[#0F172A]">{active ? <><Navigation size={16} /> Open requests</> : <><FileCheck2 size={16} /> Verification</>}</button>
            </div>
          </section>

          <div className="grid grid-cols-3 gap-3">
            {[{ label: 'Trips today', value: String(today.trips), icon: <Route size={16} /> }, { label: 'Earned today', value: formatXaf(today.earned), icon: <TrendingUp size={16} /> }, { label: 'Tips today', value: formatXaf(today.tips), icon: <Coins size={16} /> }].map((t) => (
              <Card key={t.label} className="p-4"><span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#ECFDF5] text-[#047857]">{t.icon}</span><p className="mt-2 text-[11px] text-[#64748B]">{t.label}</p><p className="truncate font-display text-lg font-bold">{t.value}</p></Card>
            ))}
          </div>

          {(cash.length > 0 || cashTips.length > 0) && (
            <Card className="p-5">
              <p className="flex items-center gap-2 text-sm font-semibold"><Banknote size={16} className="text-[#B45309]" /> Cash to confirm</p>
              <p className="mt-0.5 text-[11px] text-[#64748B]">Confirm only what you received. Unconfirmed cash appears on the security watch after 24 hours.</p>
              <div className="mt-3 divide-y divide-[#F1F5F9]">
                {cash.map((r) => (
                  <div key={r.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                    <span className="min-w-0 truncate">{r.pickup.split(',')[0]} → {r.destination.split(',')[0]} · {formatRelative(r.completed_at ?? r.created_at)}</span>
                    <button onClick={() => confirmCash(r.id)} disabled={busy === r.id} className="shrink-0 rounded-lg bg-[#0F172A] px-3 py-1.5 font-semibold text-white disabled:opacity-60">{formatXaf(r.fare)} received</button>
                  </div>
                ))}
                {cashTips.map((t) => (
                  <div key={t.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                    <span>Cash tip · {formatRelative(t.created_at)}</span>
                    <button onClick={() => confirmTip(t.id)} disabled={busy === t.id} className="shrink-0 rounded-lg border border-[#E2E8F0] px-3 py-1.5 font-semibold disabled:opacity-60">{formatXaf(t.amount)} received</button>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {last && (
            <Card className="p-5">
              <p className="text-xs font-bold uppercase tracking-wider text-[#94A3B8]">Last trip · {formatRelative(last.completed_at ?? last.created_at)}</p>
              <p className="mt-1.5 text-sm font-semibold">{last.pickup.split(',')[0]} → {last.destination.split(',')[0]}</p>
              <p className="text-[11px] text-[#64748B]">{formatXaf(last.fare)} · {last.payment_method} · {last.payment_status === 'paid' ? 'paid' : 'payment pending'}{last.completed_by === 'auto' ? ' · completed automatically' : ''}</p>
              <button onClick={() => go('earnings')} className="mt-3 flex items-center gap-1 text-xs font-semibold text-[#047857] hover:underline">Details and receipt in Earnings <ChevronRight size={13} /></button>
            </Card>
          )}
        </div>

        <div className="space-y-4">
          <Card className="p-5">
            <p className="flex items-center gap-2 text-sm font-semibold"><ShieldCheck size={16} className="text-[#047857]" /> Ready to drive</p>
            <ul className="mt-3 space-y-2.5 text-xs">
              <li className="flex items-start gap-2">{active ? <CheckCircle2 size={15} className="mt-px shrink-0 text-[#047857]" /> : <AlertTriangle size={15} className="mt-px shrink-0 text-[#DC2626]" />}<span>Account {active ? 'active' : (profile?.provider_status ?? 'pending').replace(/_/g, ' ')}</span></li>
              <li className="flex items-start gap-2">{certDays !== null && certDays > 30 ? <CheckCircle2 size={15} className="mt-px shrink-0 text-[#047857]" /> : <AlertTriangle size={15} className="mt-px shrink-0 text-[#F59E0B]" />}<span>{certDays === null ? 'No approved certificate yet' : certDays < 0 ? 'Certificate expired: renew your documents' : `Certificate valid ${certDays} more day${certDays === 1 ? '' : 's'}`}</span></li>
              <li className="flex items-start gap-2"><CheckCircle2 size={15} className="mt-px shrink-0 text-[#047857]" /><span>Start every trip with the passenger's PIN</span></li>
              <li className="flex items-start gap-2"><CheckCircle2 size={15} className="mt-px shrink-0 text-[#047857]" /><span>Rest 15 minutes every 2 hours of driving</span></li>
            </ul>
          </Card>
          <button onClick={() => go('plan')} className="flex w-full items-center gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-4 text-left hover:bg-[#F8FAFC]">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#047857]"><BadgePercent size={18} /></span>
            <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{plan?.plan ? `${plan.plan === 'day' ? 'Day' : 'Week'} pass active` : 'Pay as you go'}</span><span className="block text-[11px] text-[#64748B]">{plan?.plan && plan.expires_at ? `5% commission until ${new Date(plan.expires_at).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}` : 'A pass lowers commission to 5%'}</span></span>
            <ChevronRight size={16} className="text-[#94A3B8]" />
          </button>
          <button onClick={() => go('pquality')} className="flex w-full items-center gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-4 text-left hover:bg-[#F8FAFC]">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#FEF9C3] text-[#854D0E]"><Award size={18} /></span>
            <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">Quality score {quality ? quality.score : '—'}</span><span className="block text-[11px] capitalize text-[#64748B]">{quality?.tier ?? 'Calculated from your trips'}</span></span>
            <ChevronRight size={16} className="text-[#94A3B8]" />
          </button>
          <button onClick={() => go('tips')} className="flex w-full items-center gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-4 text-left hover:bg-[#F8FAFC]">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#F5F3FF] text-[#6D28D9]"><Coins size={18} /></span>
            <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">Tips & savings</span><span className="block text-[11px] text-[#64748B]">Put tips to work: a pass, a savings goal</span></span>
            <ChevronRight size={16} className="text-[#94A3B8]" />
          </button>
        </div>
      </div>
    </>
  );
}
