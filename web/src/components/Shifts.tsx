// Courier shifts. Couriers book a slot, get deliveries first in that zone and,
// when the team set one, a guaranteed minimum per hour. The team opens slots.
import { useCallback, useEffect, useState } from 'react';
import { CalendarClock, CheckCircle2, Clock, MapPin, Plus, ShieldCheck, Users, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { job } from '@/lib/jobs';
import { formatXaf } from '@/lib/utils';
import { Card, EmptyState, NumberStepper, PageHeader, SectionHeader, Spinner, StatCard } from '@/components/ui';
import { PushSwitch } from '@/components/CourierAlerts';

const TZ = 'Africa/Douala';
const hm = (t: string) => new Date(t).toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
const dayKey = (t: string | Date) => new Date(t).toLocaleDateString('en-CA', { timeZone: TZ });
const dayName = (key: string) => {
  const today = dayKey(new Date()), tomorrow = dayKey(new Date(Date.now() + 86_400_000));
  return key === today ? 'Today' : key === tomorrow ? 'Tomorrow' : new Date(`${key}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
};
const hours = (a: string, b: string) => (new Date(b).getTime() - new Date(a).getTime()) / 3_600_000;

interface Slot { id: string; zone: string; starts_at: string; ends_at: string; guarantee_hour: number; left: number }
interface Mine extends Omit<Slot, 'left'> { status: 'booked' | 'active' | 'done' | 'missed'; present: number; jobs: number | null; earned: number | null; declined: number | null; top_up: number | null; why: string | null }
interface Rules { free_cancel_min: number; late_min: number; min_presence_pct: number; max_declined: number; max_hours_day: number; max_missed_30d: number }
interface ShiftData { allowed: boolean; rules: Rules; missed: number; mine: Mine[]; open: Slot[] }

export function CourierShifts({ onNavigate }: { onNavigate: (v: string) => void }) {
  const { profile, refreshProfile } = useAuth();
  const [data, setData] = useState<ShiftData | null>(null);
  const [day, setDay] = useState('');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(() => { supabase.rpc('my_shifts').then(({ data: d }) => { if (d) setData(d as ShiftData); }); }, []);
  useEffect(() => { load(); const t = window.setInterval(() => { if (!document.hidden) load(); }, 30_000); return () => window.clearInterval(t); }, [load]);
  if (!data) return <Spinner />;

  const act = async (id: string, fn: () => Promise<unknown>, text: string) => {
    setBusy(id); setMsg(null);
    try { await fn(); setMsg({ ok: true, text }); } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); }
    load(); setBusy('');
  };
  const cancel = (m: Mine) => {
    const late = new Date(m.starts_at).getTime() - Date.now() < data.rules.free_cancel_min * 60_000;
    if (!window.confirm(late ? 'It starts soon, so this counts as a missed shift. Cancel anyway?' : 'Cancel this shift? Another courier can take it.')) return;
    void act(m.id, () => job('cancel_shift_booking', { p_shift: m.id }), 'Shift cancelled.');
  };
  const goOnline = async () => { const { data: p } = await supabase.from('profiles').update({ is_online: true }).eq('id', profile?.id).select('is_online').maybeSingle(); if (p && !p.is_online) { onNavigate?.('start'); return; } await refreshProfile(); load(); };

  const active = data.mine.find((m) => m.status === 'active');
  const next = data.mine.filter((m) => m.status === 'booked');
  const past = data.mine.filter((m) => m.status === 'done' || m.status === 'missed').reverse();
  const days = [...new Set(data.open.map((s) => dayKey(s.starts_at)))];
  const shown = days.includes(day) ? day : days[0];
  const soon = next.some((m) => new Date(m.starts_at).getTime() - Date.now() < 15 * 60_000);

  return (
    <>
      <PageHeader title="Shifts" subtitle="Book your hours. Deliveries in your zone come to you first. You can also work without a shift, any time." />
      {!data.allowed && (
        <Card className="mb-5 flex flex-col gap-3 border-[#FDE68A] bg-[#FFFBEB] p-4 text-sm text-[#78350F] sm:flex-row sm:items-center sm:justify-between">
          Shifts are for approved drivers with Errands switched on.
          <button onClick={() => onNavigate('derrands')} className="rounded-xl bg-[#047857] px-4 py-2.5 text-sm font-semibold text-white">Open Errands</button>
        </Card>
      )}
      {data.allowed && <PushSwitch why="We remind you an hour before your shift and tell you about each delivery." />}
      {msg && <p role="status" className={`mb-4 rounded-xl px-4 py-3 text-sm font-semibold ${msg.ok ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#FEF2F2] text-[#B91C1C]'}`}>{msg.text}</p>}

      {active && <ActiveShift m={active} rules={data.rules} online={Boolean(profile?.is_online)} onOnline={goOnline} />}

      {next.length > 0 && (
        <Card className="mb-5">
          <SectionHeader title="My next shifts" subtitle={soon && !profile?.is_online ? 'One starts soon: go online in the zone to start it.' : `They start by themselves when you are online in the zone. After ${data.rules.late_min} minutes your place is released.`} />
          <div className="divide-y divide-[#F1F5F9]">
            {next.map((m) => (
              <div key={m.id} className="flex items-center justify-between gap-3 px-5 py-4">
                <SlotText s={m} />
                <button onClick={() => cancel(m)} disabled={busy === m.id} className="min-h-[44px] shrink-0 rounded-xl border border-[#E2E8F0] px-4 text-sm font-semibold text-[#B91C1C] disabled:opacity-50">Cancel</button>
              </div>
            ))}
          </div>
          {soon && !profile?.is_online && <div className="p-5 pt-0"><button onClick={goOnline} className="w-full rounded-xl bg-[#047857] py-3 text-sm font-semibold text-white">Go online</button></div>}
        </Card>
      )}

      <Card className="mb-5">
        <SectionHeader title="Open shifts" subtitle="Douala time. New ones open every week." />
        {days.length === 0 ? <EmptyState icon={<CalendarClock size={24} />} title="No open shifts right now" subtitle="Go online any time to receive deliveries without a shift." /> : (
          <>
            <div role="tablist" aria-label="Day" className="flex gap-2 overflow-x-auto px-5 py-4 no-scrollbar">
              {days.map((d) => <button key={d} role="tab" aria-selected={d === shown} onClick={() => setDay(d)} className={`min-h-[44px] shrink-0 rounded-full px-4 text-sm font-semibold ${d === shown ? 'bg-[#0F172A] text-white' : 'bg-[#F1F5F9] text-[#334155]'}`}>{dayName(d)}</button>)}
            </div>
            <div className="divide-y divide-[#F1F5F9] border-t border-[#F1F5F9]">
              {data.open.filter((s) => dayKey(s.starts_at) === shown).map((s) => (
                <div key={s.id} className="flex items-center justify-between gap-3 px-5 py-4">
                  <SlotText s={s} noDay extra={s.left === 0 ? 'Full' : s.left <= 2 ? `${s.left} left` : undefined} />
                  <button onClick={() => act(s.id, () => job('book_shift', { p_shift: s.id }), `Booked: ${s.zone}, ${dayName(dayKey(s.starts_at))} at ${hm(s.starts_at)}.`)} disabled={!data.allowed || s.left === 0 || Boolean(busy)}
                    className="min-h-[44px] shrink-0 rounded-xl bg-[#047857] px-5 text-sm font-semibold text-white disabled:bg-[#E2E8F0] disabled:text-[#64748B]">{busy === s.id ? '…' : s.left === 0 ? 'Full' : 'Book'}</button>
                </div>
              ))}
            </div>
          </>
        )}
      </Card>

      <Card className="mb-5 p-5">
        <h2 className="flex items-center gap-2 font-display text-base font-semibold"><ShieldCheck size={17} className="text-[#047857]" /> How the guarantee works</h2>
        <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm text-[#475569]">
          <li>If you earn less than the guarantee, MboaExpress adds the difference to your wallet at the end. If you earn more, you keep it all. Tips are always extra.</li>
          <li>Be online at least {data.rules.min_presence_pct}% of the shift, and refuse {data.rules.max_declined} deliveries at most.</li>
          <li>Cancelling is free until {Math.round(data.rules.free_cancel_min / 60)} hours before. After {data.rules.max_missed_30d} missed shifts in 30 days, booking pauses{data.missed > 0 ? ` (you have ${data.missed})` : ''}. You can still work without a shift.</li>
          <li>{data.rules.max_hours_day} hours of shifts a day at most, for your safety.</li>
        </ul>
      </Card>

      {past.length > 0 && (
        <Card>
          <SectionHeader title="Past shifts" subtitle="Last 14 days" />
          <div className="divide-y divide-[#F1F5F9]">
            {past.map((m) => (
              <div key={m.id} className="flex items-start justify-between gap-3 px-5 py-4">
                <div className="min-w-0"><SlotText s={m} />
                  <p className="mt-1 text-xs text-[#64748B]">{m.status === 'missed' ? 'Missed' : `${m.jobs ?? 0} job${m.jobs === 1 ? '' : 's'}`}{m.why ? ` · ${m.why}` : ''}</p></div>
                {m.status === 'done' && <div className="shrink-0 text-right"><p className="font-display text-base font-bold">{formatXaf((m.earned ?? 0) + (m.top_up ?? 0))}</p>{(m.top_up ?? 0) > 0 && <p className="text-xs font-semibold text-[#047857]">incl. {formatXaf(m.top_up ?? 0)} guarantee</p>}</div>}
              </div>
            ))}
          </div>
        </Card>
      )}
    </>
  );
}

function SlotText({ s, noDay, extra }: { s: { zone: string; starts_at: string; ends_at: string; guarantee_hour: number }; noDay?: boolean; extra?: string }) {
  return (
    <div className="min-w-0">
      <p className="text-base font-semibold text-[#0F172A]">{noDay ? '' : `${dayName(dayKey(s.starts_at))} · `}{hm(s.starts_at)}–{hm(s.ends_at)}</p>
      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-[#475569]"><span className="flex items-center gap-1"><MapPin size={14} className="text-[#047857]" /> {s.zone}</span>
        {s.guarantee_hour > 0 && <span className="font-semibold text-[#047857]">min. {formatXaf(Math.round(s.guarantee_hour * hours(s.starts_at, s.ends_at)))}</span>}
        {extra && <span className="font-semibold text-[#B45309]">{extra}</span>}</p>
    </div>
  );
}

function ActiveShift({ m, rules, online, onOnline }: { m: Mine; rules: Rules; online: boolean; onOnline: () => void }) {
  const total = hours(m.starts_at, m.ends_at) * 60, gone = Math.min(Math.max((Date.now() - new Date(m.starts_at).getTime()) / 60_000, 0), total);
  const guarantee = Math.round((m.guarantee_hour * total) / 60), earned = m.earned ?? 0;
  const pct = gone > 5 ? Math.min(100, Math.round((m.present / gone) * 100)) : 100;
  return (
    <div className="mb-5 rounded-3xl bg-[#0F172A] p-5 text-white shadow-card sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div><p className="flex items-center gap-2 text-sm font-semibold text-[#A7F3D0]"><span className="h-2 w-2 rounded-full bg-[#34D399]" /> On shift · {m.zone}</p>
          <p className="mt-1 font-display text-2xl font-bold">until {hm(m.ends_at)}</p></div>
        <div className="text-right"><p className="font-display text-2xl font-bold text-[#FACC15]">{formatXaf(earned)}</p><p className="text-xs text-[#CBD5E1]">{m.jobs ?? 0} job{m.jobs === 1 ? '' : 's'}</p></div>
      </div>
      <div className="mt-4 h-2 overflow-hidden rounded-full bg-white/15" role="progressbar" aria-valuenow={Math.round((gone / total) * 100)} aria-label="Shift progress"><div className="h-full rounded-full bg-[#34D399]" style={{ width: `${(gone / total) * 100}%` }} /></div>
      {guarantee > 0 && <p className="mt-3 text-sm text-[#E2E8F0]">{earned >= guarantee ? `Above your guarantee of ${formatXaf(guarantee)}. Well done!` : `Guaranteed: ${formatXaf(guarantee)}. We add the difference at the end.`}</p>}
      <p className="mt-1 text-xs text-[#CBD5E1]">Online {pct}% of the time ({rules.min_presence_pct}% needed) · {m.declined ?? 0} of {rules.max_declined} refusals used</p>
      {!online && <button onClick={onOnline} className="mt-4 w-full rounded-xl bg-[#FACC15] py-3 text-sm font-semibold text-[#0F172A]">You are offline: go back online</button>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Team
// ---------------------------------------------------------------------------
// Centre of each district, approximate; the radius covers the streets around.
const ZONES: { name: string; lat: number; lng: number; km: number }[] = [
  { name: 'Akwa', lat: 4.05, lng: 9.697, km: 3 }, { name: 'Bonanjo', lat: 4.043, lng: 9.687, km: 3 }, { name: 'Bonapriso', lat: 4.024, lng: 9.702, km: 3 },
  { name: 'Deïdo', lat: 4.065, lng: 9.709, km: 3 }, { name: 'Bonamoussadi', lat: 4.09, lng: 9.742, km: 4 }, { name: 'Makepe', lat: 4.08, lng: 9.755, km: 4 },
  { name: 'New Bell', lat: 4.03, lng: 9.715, km: 3 }, { name: 'Bonabéri', lat: 4.075, lng: 9.665, km: 5 }, { name: 'All Douala', lat: 4.055, lng: 9.735, km: 20 },
];
const PRESETS = [{ label: 'Lunch', from: '11:30', to: '14:30' }, { label: 'Afternoon', from: '14:30', to: '18:00' }, { label: 'Evening', from: '18:00', to: '22:00' }];
interface AdminShift { id: string; zone: string; starts_at: string; ends_at: string; places: number; guarantee_hour: number; status: string; usual_orders: number; couriers: { name: string; status: string; present: number; jobs: number | null; earned: number | null; top_up: number | null }[] }
interface Plan { paid_30d: number; max_guarantee: number; shifts: AdminShift[] }
const STATE: Record<string, string> = { booked: 'booked', active: 'working', done: 'finished', missed: 'did not come' };
const input = 'w-full rounded-xl border border-[#E2E8F0] bg-white px-3 py-2.5 text-sm outline-none focus:border-[#047857]';
const lab = 'mb-1.5 block text-xs font-semibold text-[#475569]';

export function AdminShifts() {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [adding, setAdding] = useState(false);
  const [zone, setZone] = useState(0);
  const [time, setTime] = useState({ from: '18:00', to: '22:00' });
  const [days, setDays] = useState<string[]>([]);
  const [places, setPlaces] = useState(3);
  const [guarantee, setGuarantee] = useState(500);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => { supabase.rpc('admin_shifts').then(({ data }) => { if (data) setPlan(data as Plan); }); }, []);
  useEffect(() => { load(); const t = window.setInterval(() => { if (!document.hidden) load(); }, 30_000); return () => window.clearInterval(t); }, [load]);
  if (!plan) return <Spinner />;
  const week = Array.from({ length: 7 }, (_, i) => dayKey(new Date(Date.now() + i * 86_400_000)));
  const len = (() => { const [a, b] = [time.from, time.to].map((t) => Number(t.slice(0, 2)) + Number(t.slice(3)) / 60); return b > a ? b - a : b + 24 - a; })();
  const most = Math.round(days.length * places * guarantee * len);
  const create = async () => {
    setBusy(true); setMsg(null);
    try {
      const z = ZONES[zone];
      const n = await job<number>('admin_create_shifts', { p_zone: z.name, p_lat: z.lat, p_lng: z.lng, p_radius_km: z.km, p_days: days, p_from: time.from, p_to: time.to, p_places: places, p_guarantee: guarantee });
      setMsg({ ok: n > 0, text: n > 0 ? `${n} shift${n === 1 ? '' : 's'} open for booking.` : 'Nothing opened: these shifts already have bookings or are over.' });
      if (n > 0) { setAdding(false); setDays([]); }
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); }
    setBusy(false); load();
  };
  const cancel = async (s: AdminShift) => {
    if (!window.confirm(`Cancel ${s.zone}, ${dayName(dayKey(s.starts_at))} ${hm(s.starts_at)}? The couriers are told.`)) return;
    try { await job('admin_cancel_shift', { p_shift: s.id }); setMsg({ ok: true, text: 'Shift cancelled.' }); } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); }
    load();
  };
  const upcoming = plan.shifts.filter((s) => new Date(s.ends_at).getTime() > Date.now());
  const booked = (s: AdminShift) => s.couriers.filter((c) => c.status !== 'missed').length;
  const byDay = [...new Set(plan.shifts.map((s) => dayKey(s.starts_at)))];
  return (
    <>
      <div className="mb-5 grid grid-cols-3 gap-2 sm:gap-4">
        <StatCard label="Working now" tone="emerald" value={plan.shifts.reduce((n, s) => n + s.couriers.filter((c) => c.status === 'active').length, 0)} />
        <StatCard label="Places filled" tone="sky" value={`${upcoming.reduce((n, s) => n + booked(s), 0)}/${upcoming.reduce((n, s) => n + s.places, 0)}`} />
        <StatCard label="Guarantee, 30 d" tone="amber" value={formatXaf(plan.paid_30d)} />
      </div>
      {msg && <p role="status" className={`mb-4 rounded-xl px-4 py-3 text-sm font-semibold ${msg.ok ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#FEF2F2] text-[#B91C1C]'}`}>{msg.text}</p>}
      {!adding ? <button onClick={() => setAdding(true)} className="mb-5 flex items-center gap-2 rounded-xl bg-[#047857] px-5 py-3 text-sm font-semibold text-white"><Plus size={16} /> Open shifts</button> : (
        <Card className="mb-5 p-5">
          <div className="mb-4 flex items-center justify-between"><h2 className="font-display text-lg font-semibold">Open shifts</h2><button onClick={() => setAdding(false)} aria-label="Close" className="flex h-11 w-11 items-center justify-center rounded-full bg-[#F1F5F9]"><X size={17} /></button></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <label><span className={lab}>Zone</span><select value={zone} onChange={(e) => setZone(Number(e.target.value))} className={input}>{ZONES.map((z, i) => <option key={z.name} value={i}>{z.name} ({z.km} km around)</option>)}</select></label>
            <div><span className={lab}>Hours (Douala time)</span>
              <div className="flex items-center gap-2"><input type="time" aria-label="From" value={time.from} onChange={(e) => setTime({ ...time, from: e.target.value })} className={input} /><span className="text-sm">to</span><input type="time" aria-label="To" value={time.to} onChange={(e) => setTime({ ...time, to: e.target.value })} className={input} /></div>
              <div className="mt-2 flex flex-wrap gap-2">{PRESETS.map((p) => <button key={p.label} onClick={() => setTime({ from: p.from, to: p.to })} className={`rounded-full px-3 py-1.5 text-xs font-semibold ${time.from === p.from && time.to === p.to ? 'bg-[#0F172A] text-white' : 'bg-[#F1F5F9] text-[#334155]'}`}>{p.label}</button>)}</div></div>
            <div className="sm:col-span-2"><span className={lab}>Days</span>
              <div className="flex flex-wrap gap-2">{week.map((d) => <button key={d} aria-pressed={days.includes(d)} onClick={() => setDays(days.includes(d) ? days.filter((x) => x !== d) : [...days, d])} className={`min-h-[44px] rounded-xl border px-3 text-sm font-semibold ${days.includes(d) ? 'border-[#047857] bg-[#ECFDF5] text-[#047857]' : 'border-[#E2E8F0] text-[#334155]'}`}>{dayName(d)}</button>)}
                <button onClick={() => setDays(days.length === 7 ? [] : week)} className="min-h-[44px] px-3 text-sm font-semibold text-[#047857]">{days.length === 7 ? 'None' : 'All 7 days'}</button></div></div>
            <NumberStepper label="Couriers" icon={<Users size={16} />} value={places} min={1} max={50} onChange={setPlaces} />
            <NumberStepper label="Guaranteed per hour (FCFA)" icon={<ShieldCheck size={16} />} value={guarantee} min={0} max={plan.max_guarantee} step={100} onChange={setGuarantee} unit={(n) => (n === 0 ? 'None' : String(n))} />
          </div>
          <p className="mt-4 rounded-xl bg-[#F8FAFC] p-3 text-sm text-[#475569]">{days.length === 0 ? 'Choose the days.' : most > 0 ? `If no order came at all, MboaExpress would pay ${formatXaf(most)}. What couriers earn from deliveries is deducted.` : 'No guarantee: couriers only get deliveries first.'}</p>
          <button onClick={create} disabled={busy || days.length === 0} className="mt-4 w-full rounded-xl bg-[#047857] py-3 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Opening…' : `Open ${days.length || ''} shift${days.length === 1 ? '' : 's'}`}</button>
        </Card>
      )}
      {byDay.length === 0 ? <Card><EmptyState icon={<CalendarClock size={24} />} title="No shifts planned" subtitle="Open the hours when orders usually come: lunch and evening." /></Card> : byDay.map((d) => (
        <Card key={d} className="mb-4">
          <SectionHeader title={dayName(d)} />
          <div className="divide-y divide-[#F1F5F9]">
            {plan.shifts.filter((s) => dayKey(s.starts_at) === d).map((s) => {
              const n = booked(s), over = new Date(s.ends_at).getTime() < Date.now();
              return (
                <div key={s.id} className="px-5 py-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0"><p className="text-sm font-semibold">{hm(s.starts_at)}–{hm(s.ends_at)} · {s.zone}</p>
                      <p className="mt-0.5 text-xs text-[#64748B]">{s.guarantee_hour ? `${formatXaf(s.guarantee_hour)}/h guaranteed` : 'No guarantee'} · usually {s.usual_orders} order{Number(s.usual_orders) === 1 ? '' : 's'}</p></div>
                    <div className="flex shrink-0 items-center gap-2"><span className={`rounded-full px-2.5 py-1 text-xs font-bold ${n >= s.places ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#FFFBEB] text-[#B45309]'}`}>{n}/{s.places}</span>
                      {!over && !s.couriers.some((c) => c.status === 'active') && <button onClick={() => cancel(s)} aria-label="Cancel this shift" className="flex h-11 w-11 items-center justify-center rounded-xl text-[#B91C1C] hover:bg-[#FEF2F2]"><X size={16} /></button>}</div>
                  </div>
                  {s.couriers.length > 0 && <p className="mt-2 text-xs text-[#475569]">{s.couriers.map((c) => `${c.name} (${STATE[c.status] ?? c.status}${c.top_up ? `, +${formatXaf(c.top_up)}` : ''})`).join(' · ')}</p>}
                </div>
              );
            })}
          </div>
        </Card>
      ))}
    </>
  );
}
