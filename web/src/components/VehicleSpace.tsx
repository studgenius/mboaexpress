// Room in the vehicle: the driver's own figures, the check on the booking page,
// and the team's list. A ride is offered only to vehicles its luggage fits in.
import { useEffect, useState } from 'react';
import { Briefcase, CarFront, CheckCircle2, Info, Sparkles, Users } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { Card, NumberStepper, SectionHeader } from '@/components/ui';
import { bagsText, job, paxText, type Space, type VehicleModel, type WaitingRide } from '@/lib/jobs';

/** Driver › My vehicle. */
export function MyVehicleSpace() {
  const [space, setSpace] = useState<Space | null>(null);
  const [seats, setSeats] = useState(4);
  const [bags, setBags] = useState(2);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const show = (s: Space | null) => { setSpace(s); if (s) { setSeats(s.seats); setBags(s.bags); } };
  useEffect(() => { supabase.rpc('my_vehicle_space').then(({ data }) => show((data as Space | null) ?? null)); }, []);
  if (!space) return null;
  const changed = seats !== space.seats || bags !== space.bags;
  const save = async () => {
    setBusy(true); setMsg(null);
    try { show(await job<Space>('set_my_vehicle_space', { p_seats: seats, p_bags: bags })); setMsg({ ok: true, text: 'Saved. You only get rides that fit.' }); }
    catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }); }
    finally { setBusy(false); }
  };
  return (
    <Card className="p-5 sm:p-6">
      <h2 className="flex items-center gap-2 font-display text-lg font-semibold"><Briefcase size={17} className="text-[#047857]" /> Room for passengers and luggage</h2>
      {space.kind === 'moto' ? <p className="mt-1 text-sm text-[#475569]">{space.seats > 1 ? 'Your moto can take 2 passengers, each with a helmet, and no suitcases.' : 'A moto takes one passenger and no suitcases. Trips with luggage go to cars.'}</p> : (
        <>
          <p className="mt-1 text-sm text-[#475569]">You only receive rides whose passengers and suitcases fit. Count the boot, not the roof.</p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <NumberStepper label="Passengers" icon={<Users size={16} />} value={seats} min={1} max={space.model_seats} onChange={setSeats} />
            <NumberStepper label="Suitcases" icon={<Briefcase size={16} />} value={bags} min={0} max={space.model_bags + 2} onChange={setBags} unit={(n) => (n === 0 ? 'None' : String(n))} />
          </div>
          <p className="mt-3 flex items-start gap-2 text-xs text-[#5B6B82]"><Info size={14} className="mt-0.5 shrink-0" />
            {space.source === 'driver' ? 'These are your own figures.' : `Estimate for ${space.label ? `a ${space.label}` : 'a car'} (${space.body === 'unknown' ? 'standard car' : space.body}). Correct it if yours is different.`} Need more? Contact support.</p>
          {changed && <button onClick={save} disabled={busy} className="mt-4 w-full rounded-xl bg-[#047857] py-3 text-sm font-semibold text-white disabled:opacity-50 sm:w-auto sm:px-8">{busy ? 'Saving…' : 'Save'}</button>}
        </>
      )}
      {msg && <p role="status" className={`mt-3 rounded-xl px-3 py-2 text-xs font-semibold ${msg.ok ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-[#FEF2F2] text-[#B91C1C]'}`}>{msg.text}</p>}
    </Card>
  );
}

/** Booking page: tells the passenger, before paying, whether one car is enough. */
export function GroupFit({ luggage, passengers }: { luggage: number; passengers: number }) {
  const [r, setR] = useState<{ fits: boolean; online: boolean; max_bags: number } | null>(null);
  useEffect(() => {
    setR(null);
    if (luggage < 1) return;
    let live = true;
    const t = window.setTimeout(() => { supabase.rpc('cars_for_group', { p_luggage: luggage, p_passengers: passengers }).then(({ data }) => { if (live) setR(data as typeof r); }); }, 350);
    return () => { live = false; window.clearTimeout(t); };
  }, [luggage, passengers]);
  if (luggage < 1 || !r) return null;
  if (!r.fits) return (
    <p role="status" className="flex items-start gap-2 rounded-xl bg-[#FFFBEB] p-3 text-xs text-[#92400E] ring-1 ring-[#FDE68A]"><Info size={15} className="mt-0.5 shrink-0" />
      <span><strong>One car is not enough</strong> for {bagsText(luggage)} and {paxText(passengers)}. The largest takes {bagsText(r.max_bags)}. Book two cars and share the luggage.</span></p>
  );
  return (
    <p role="status" className="flex items-start gap-2 rounded-xl bg-[#ECFDF5] p-3 text-xs text-[#065F46]"><CheckCircle2 size={15} className="mt-0.5 shrink-0" />
      <span>We only ask drivers with room for {bagsText(luggage)}.{r.online ? '' : ' None is online right now: booking ahead helps.'}</span></p>
  );
}

const SOURCE = { rules: { t: 'To check', c: 'bg-[#FFFBEB] text-[#B45309]' }, ai: { t: 'AI estimate', c: 'bg-[#ECFDF5] text-[#047857]' }, team: { t: 'Checked', c: 'bg-[#ECFDF5] text-[#047857]' } } as const;

/** Admin › Drivers: what each registered model carries. */
export function VehicleModels() {
  const [rows, setRows] = useState<VehicleModel[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [seats, setSeats] = useState(4);
  const [bags, setBags] = useState(2);
  const load = () => { supabase.rpc('admin_vehicle_models').then(({ data }) => setRows((data as VehicleModel[]) ?? [])); };
  useEffect(load, []);
  if (!rows.length) return null;
  const toCheck = rows.filter((m) => m.source === 'rules' && m.kind === 'car').length;
  return (
    <Card className="mb-5 overflow-hidden">
      <details>
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-5">
          <span><span className="flex items-center gap-2 text-sm font-semibold"><Sparkles size={16} className="text-[#047857]" /> Luggage room by vehicle</span>
            <span className="mt-0.5 block text-xs text-[#5B6B82]">{`${rows.length} model${rows.length === 1 ? '' : 's'} · ${toCheck ? `${toCheck} to check` : 'all checked'}. Rides go only to vehicles that fit.`}</span></span>
          <span className="rounded-xl border border-[#E2E8F0] px-3 py-2 text-xs font-semibold">Open</span>
        </summary>
        <div className="divide-y divide-[#F1F5F9] border-t border-[#F1F5F9]">
          {rows.map((m) => (
            <div key={m.key} className="px-5 py-3.5">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0"><p className="truncate text-sm font-semibold capitalize">{m.label || (m.kind === 'moto' ? 'Moto, no model' : 'Car, no model given')}</p>
                  <p className="text-xs text-[#5B6B82]">{paxText(m.seats)} · {bagsText(m.bags)} · {m.drivers} driver{m.drivers === 1 ? '' : 's'}{m.own ? ` (${m.own} set their own)` : ''}</p></div>
                {m.kind === 'car' && <button onClick={() => { setOpen(open === m.key ? null : m.key); setSeats(m.seats); setBags(m.bags); }} className={`shrink-0 rounded-full px-3 py-1.5 text-[12px] font-semibold ${SOURCE[m.source].c}`}>{SOURCE[m.source].t}</button>}
              </div>
              {open === m.key && (
                <div className="mt-3 grid gap-3 rounded-2xl bg-[#F8FAFC] p-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
                  <NumberStepper label="Passengers" icon={<Users size={16} />} value={seats} min={1} max={16} onChange={setSeats} />
                  <NumberStepper label="Suitcases" icon={<Briefcase size={16} />} value={bags} min={0} max={12} onChange={setBags} unit={(n) => String(n)} />
                  <button onClick={async () => { await job('admin_set_vehicle_model', { p_key: m.key, p_seats: seats, p_bags: bags }).catch(() => null); setOpen(null); load(); }} className="rounded-xl bg-[#047857] px-5 py-3 text-sm font-semibold text-white">Confirm</button>
                  {m.note && <p className="text-xs text-[#5B6B82] sm:col-span-3">AI note: {m.note}</p>}
                </div>
              )}
            </div>
          ))}
        </div>
      </details>
    </Card>
  );
}

/** Admin › Trips: who is still waiting, and why. */
export function WaitingRides() {
  const [rows, setRows] = useState<WaitingRide[]>([]);
  useEffect(() => {
    const load = () => { if (!document.hidden) supabase.rpc('admin_waiting_rides').then(({ data }) => setRows((data as WaitingRide[]) ?? [])); };
    load();
    const t = window.setInterval(load, 20_000);
    return () => window.clearInterval(t);
  }, []);
  if (!rows.length) return null;
  return (
    <Card className="mb-5">
      <SectionHeader title="Looking for a driver" subtitle="Drivers are alerted nearest first. After 10 minutes the team is told." action={<span className="rounded-full bg-[#FFFBEB] px-2 py-1 text-[11px] font-bold text-[#B45309]">{rows.length}</span>} />
      <div className="divide-y divide-[#F1F5F9]">
        {rows.map((r) => (
          <div key={r.id} className="flex items-start justify-between gap-3 px-5 py-3.5">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold"><CarFront size={14} className="mr-1.5 inline text-[#047857]" />{r.from} → {r.to}</p>
              <p className="mt-0.5 text-xs text-[#5B6B82]">{paxText(r.passengers ?? 1)}{r.luggage ? ` · ${bagsText(r.luggage)}` : ''} · {r.alerted} alerted{r.declined ? `, ${r.declined} said no` : ''}</p>
              {r.suitable === 0 && <p className="mt-1 text-xs font-semibold text-[#B91C1C]">No registered vehicle fits. Call the passenger to split the trip.</p>}
            </div>
            <span className={`shrink-0 rounded-full px-2.5 py-1 text-[12px] font-semibold ${r.minutes >= 10 ? 'bg-[#FEF2F2] text-[#B91C1C]' : 'bg-[#F1F5F9] text-[#475569]'}`}>{r.scheduled && r.minutes === 0 ? new Date(r.scheduled).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : `${r.minutes} min`}</span>
          </div>
        ))}
      </div>
    </Card>
  );
}
