// Team: which operators answer, and payments the passenger and the driver do not agree on.
import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Phone, Smartphone, TriangleAlert } from 'lucide-react';
import { job } from '@/lib/jobs';
import { formatRelative, formatXaf } from '@/lib/utils';
import { showPhone } from '@/lib/pay-ways';
import { Card, EmptyState, PageHeader, Spinner, StatCard } from '@/components/ui';

type Mode = 'auto' | 'open' | 'closed';
interface Channel { operator: 'mtn' | 'orange' | 'card'; mode: Mode; tried: number; failed: number; people: number; last_ok: string | null; up: boolean }
interface Check { ride: string; operator: string; phone: string; amount: number; ref: string | null; sent_at: string; passenger: string | null; passenger_phone: string | null; driver: string | null; driver_phone: string | null }
interface Data { channels: Channel[]; ready: number; drivers: number; count_30: number; sum_30: number; checks: Check[] }
const NAME = { mtn: 'MTN MoMo', orange: 'Orange Money', card: 'Card' };
const MODES: { id: Mode; label: string }[] = [{ id: 'auto', label: 'Automatic' }, { id: 'open', label: 'Always offered' }, { id: 'closed', label: 'Not offered' }];

export function AdminPayWays() {
  const [d, setD] = useState<Data | null>(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { try { setD(await job<Data>('admin_pay_ways')); } catch (e) { setMsg((e as Error).message); } }, []);
  useEffect(() => { void load(); const t = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 30_000); return () => window.clearInterval(t); }, [load]);
  const run = async (fn: string, args: Record<string, unknown>) => { setBusy(true); setMsg(''); try { await job(fn, args); await load(); } catch (e) { setMsg((e as Error).message); } setBusy(false); };
  if (!d) return msg ? <Card className="p-6 text-sm text-[#B91C1C]">{msg}</Card> : <Spinner />;
  return (
    <>
      <PageHeader title="Ways to pay" subtitle="When an operator does not answer, passengers are offered another way by themselves." />
      {msg && <p role="alert" className="mb-4 rounded-xl bg-[#FEF2F2] px-4 py-3 text-sm font-semibold text-[#B91C1C]">{msg}</p>}
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Not answering" tone={d.channels.some((c) => !c.up) ? 'rose' : 'emerald'} icon={<TriangleAlert size={17} />} value={d.channels.filter((c) => !c.up).length} sub="ways to pay" />
        <StatCard label="To check" tone={d.checks.length ? 'amber' : 'emerald'} icon={<Phone size={17} />} value={d.checks.length} sub="payments to a driver" />
        <StatCard label="Paid to drivers, 30 days" tone="emerald" icon={<Smartphone size={17} />} value={formatXaf(d.sum_30)} sub={`Trips: ${d.count_30}`} />
        <StatCard label="Drivers with a number" tone="slate" icon={<CheckCircle2 size={17} />} value={`${d.ready} / ${d.drivers}`} sub="can be paid directly" />
      </div>
      <Card className="p-5">
        <p className="font-semibold">Operators</p>
        <p className="mt-0.5 text-sm text-[#5B6B82]">Automatic: closed when three different people or more got no answer in 30 minutes, and tried again after that.</p>
        <ul className="mt-2 divide-y divide-[#F1EEE5]">{d.channels.map((c) => (
          <li key={c.operator} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
            <span className="min-w-[180px] flex-1"><span className="flex items-center gap-2 text-sm font-semibold"><span className={`h-2.5 w-2.5 rounded-full ${c.up ? 'bg-[#10B981]' : 'bg-[#DC2626]'}`} /><span>{NAME[c.operator]}</span><span className={`text-xs ${c.up ? 'text-[#047857]' : 'text-[#B91C1C]'}`}>{c.up ? 'Offered' : 'Not offered'}</span></span>
              <span className="mt-0.5 block text-xs text-[#5B6B82]"><span>{c.tried ? `Last 30 minutes: ${c.failed} without answer out of ${c.tried}` : 'No payment in the last 30 minutes'}</span>{c.last_ok && <> · <span>{`Last success ${formatRelative(c.last_ok)}`}</span></>}</span></span>
            <span role="group" aria-label={NAME[c.operator]} className="flex gap-1 rounded-xl bg-[#F6F3EA] p-1">{MODES.map((m) => <button key={m.id} disabled={busy} aria-pressed={c.mode === m.id} onClick={() => void run('admin_set_channel', { p_operator: c.operator, p_mode: m.id })} className={`min-h-[44px] rounded-lg px-3 text-xs font-semibold ${c.mode === m.id ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#5B6B82]'}`}>{m.label}</button>)}</span>
          </li>))}</ul>
      </Card>
      <Card className="mt-5 p-5">
        <p className="font-semibold">Payments to check</p>
        <p className="mt-0.5 text-sm text-[#5B6B82]">The driver said twice that the money did not arrive. Call both, and ask for the SMS of the operator.</p>
        {d.checks.length === 0 ? <EmptyState icon={<CheckCircle2 size={22} />} title="Nothing to check" subtitle="Disagreements appear here by themselves." /> : <ul className="mt-2 divide-y divide-[#F1EEE5]">{d.checks.map((c) => (
          <li key={c.ride} className="py-3 text-sm">
            <p translate="no"><b>{formatXaf(c.amount)}</b> · {NAME[c.operator as 'mtn']} · {showPhone(c.phone)}{c.ref ? ` · ${c.ref}` : ''}</p>
            <p className="mt-0.5 text-xs text-[#5B6B82]"><span>Passenger</span> <span translate="no">{c.passenger} {c.passenger_phone}</span> · <span>Driver</span> <span translate="no">{c.driver} {c.driver_phone}</span> · {formatRelative(c.sent_at)}</p>
            <div className="mt-2 flex flex-wrap gap-2"><button disabled={busy} onClick={() => void run('admin_settle_direct', { p_ride: c.ride, p_received: true })} className="min-h-[44px] rounded-xl bg-[#0F172A] px-4 text-sm font-semibold text-white disabled:opacity-50">The money arrived</button><button disabled={busy} onClick={() => void run('admin_settle_direct', { p_ride: c.ride, p_received: false })} className="min-h-[44px] rounded-xl border border-[#E2E8F0] bg-white px-4 text-sm font-semibold disabled:opacity-50">It did not arrive</button></div>
          </li>))}</ul>}
      </Card>
    </>
  );
}
