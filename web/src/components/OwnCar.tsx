// A driver for the passenger's car: what the owner declares, what the driver looks at
// before the trip, the driver's request (three years of licence) and its check by the team.
import { useCallback, useEffect, useState } from 'react';
import { CarFront, FileCheck2, ShieldCheck } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { job } from '@/lib/jobs';
import { language, translate } from '@/i18n';
import { Card } from '@/components/ui';

export interface OwnerCar { plate: string; insurer: string; until: string; agree: boolean }
export const NO_CAR: OwnerCar = { plate: '', insurer: '', until: '', agree: false };
/** Kept word for word with the trip, in the language the owner read. */
export const STATEMENT = 'This car is mine, or its owner lends it to me. Its insurance is valid and covers another driver than me.';
const today = () => new Date().toISOString().slice(0, 10);
export const ownerCarOk = (c: OwnerCar) => c.agree && /^[A-Z0-9][A-Z0-9 -]{2,14}$/i.test(c.plate.trim()) && c.insurer.trim().length > 1 && c.until >= today();
export const declareCar = (c: OwnerCar) => supabase.rpc('declare_my_car', { p_plate: c.plate, p_insurer: c.insurer, p_valid_until: c.until, p_statement: translate(STATEMENT), p_agree: c.agree });

const showDate = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(language() === 'fr' ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const field = 'mt-1 min-h-[44px] w-full rounded-xl border border-[#E2E8F0] bg-white px-3 text-sm outline-none focus:border-[#047857]';
const lab = 'text-[12px] font-semibold text-[#475569]';

export function OwnerCarForm({ car, onChange }: { car: OwnerCar; onChange: (c: OwnerCar) => void }) {
  const set = (p: Partial<OwnerCar>) => onChange({ ...car, ...p });
  // The car of the last time; the declaration itself is made again for each trip.
  useEffect(() => {
    if (car.plate) return;
    void supabase.rpc('my_declared_car').then(({ data }) => { const x = data as { plate: string; insurer: string; valid_until: string } | null; if (x) onChange({ plate: x.plate, insurer: x.insurer, until: x.valid_until, agree: false }); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="rounded-xl border border-[#E9DDB4] bg-[#FDFBF4] p-3.5">
      <p className="flex items-center gap-2 text-[13px] font-semibold text-[#0F172A]"><CarFront size={16} className="text-[#A8861B]" /> Your car</p>
      <div className="mt-2 grid grid-cols-2 items-end gap-2.5">
        <label className="min-w-0"><span className={lab}>Number plate</span><input value={car.plate} onChange={(e) => set({ plate: e.target.value.toUpperCase().slice(0, 15) })} placeholder="LT 123 AB" autoCapitalize="characters" autoComplete="off" className={field} /></label>
        <label className="min-w-0"><span className={lab}>Insured until</span><input type="date" value={car.until} min={today()} onChange={(e) => set({ until: e.target.value })} className={field} /></label>
        <label className="col-span-2"><span className={lab}>Insurance company</span><input value={car.insurer} onChange={(e) => set({ insurer: e.target.value.slice(0, 80) })} autoComplete="off" className={field} /></label>
      </div>
      <label className="mt-3 flex min-h-[44px] items-start gap-3 text-[13px] text-[#0F172A]"><input type="checkbox" checked={car.agree} onChange={(e) => set({ agree: e.target.checked })} className="mt-0.5 h-5 w-5 shrink-0 accent-[#047857]" /> <span>{STATEMENT}</span></label>
      <p className="mt-1.5 text-xs text-[#5B6B82]">Keep the insurance certificate in the car: the driver looks at it before leaving.</p>
    </div>
  );
}

/** For the driver at the pickup; without it the PIN does not start the trip. */
export function OwnerCarCheck({ rideId, status }: { rideId: string; status: string }) {
  const [c, setC] = useState<{ plate: string; insurer: string; valid_until: string; seen: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(async () => { const { data } = await supabase.rpc('owner_car', { p_ride: rideId }); setC(data as typeof c); }, [rideId]);
  useEffect(() => { void load(); }, [load, status]);
  if (!c) return null;
  const confirm = async () => { setBusy(true); setError(''); try { await job('confirm_owner_car', { p_ride: rideId }); await load(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } setBusy(false); };
  return (
    <div className={`mt-4 rounded-2xl border p-4 ${c.seen ? 'border-[#ECE8DD] bg-white' : 'border-[#C9A227] bg-[#FDFBF4]'}`}>
      <p className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">{c.seen ? <ShieldCheck size={17} className="text-[#047857]" /> : <FileCheck2 size={17} className="text-[#A8861B]" />} <span>{c.seen ? 'Car checked' : 'Check the car before you start'}</span></p>
      <dl className="mt-2 grid grid-cols-2 gap-2 text-xs"><div><dt className="text-[#5B6B82]">Number plate</dt><dd translate="no" className="text-sm font-bold text-[#0F172A]">{c.plate}</dd></div><div><dt className="text-[#5B6B82]">Insured until</dt><dd translate="no" className="text-sm font-semibold text-[#0F172A]">{showDate(c.valid_until)}</dd></div><div className="col-span-2"><dt className="text-[#5B6B82]">Insurance company</dt><dd translate="no" className="text-sm font-semibold text-[#0F172A]">{c.insurer}</dd></div></dl>
      {!c.seen && status === 'arrived' && <button onClick={() => void confirm()} disabled={busy} className="mt-3 min-h-[48px] w-full rounded-xl bg-[#047857] px-3 text-sm font-semibold text-white disabled:opacity-50">I have seen the certificate, the plate is the same</button>}
      {!c.seen && <p className="mt-2 text-xs text-[#5B6B82]">If the paper is missing, too old or names another car, do not drive: tap “I can’t do this trip”.</p>}
      {error && <p role="alert" className="mt-2 text-xs font-semibold text-[#B91C1C]">{error}</p>}
    </div>
  );
}

interface Mine { years: number; ok: boolean; may: boolean; status: 'pending' | 'verified' | 'rejected' | null; since: string | null; reason: string | null }
/** On the driver's page: ask to receive these requests. */
export function OwnCarRequest() {
  const [m, setM] = useState<Mine | null>(null);
  const [open, setOpen] = useState(false);
  const [since, setSince] = useState('');
  const [error, setError] = useState('');
  const load = useCallback(async () => { const { data } = await supabase.rpc('own_car_mine'); setM(data as Mine | null); }, []);
  useEffect(() => { void load(); }, [load]);
  if (!m?.may || m.ok) return null;
  const send = async () => { setError(''); try { await job('own_car_apply', { p_since: since || null }); setOpen(false); await load(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } };
  return (
    <Card className="mt-4 p-5">
      <p className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]"><CarFront size={17} className="text-[#A8861B]" /> Drive passengers’ own cars</p>
      {m.status === 'pending' ? <p className="mt-1 text-xs text-[#5B6B82]">Request sent. We compare the date with your licence, then you receive these requests.</p> : <>
        <p className="mt-1 text-xs text-[#5B6B82]">{`Paid by the hour or by the day, without using your car. You need ${m.years} years of licence.`}</p>
        {m.status === 'rejected' && <p className="mt-2 rounded-xl bg-[#FEF2F2] px-3 py-2 text-xs font-semibold text-[#B91C1C]"><span>Not accepted.</span> {m.reason && <span translate="no">{m.reason}</span>}</p>}
        {open ? (
          <div className="mt-3"><label><span className={lab}>First date of your licence, category B</span><input type="date" value={since} max={today()} onChange={(e) => setSince(e.target.value)} className={field} /></label>
            {error && <p role="alert" className="mt-2 text-xs font-semibold text-[#B91C1C]">{error}</p>}
            <button onClick={() => void send()} disabled={!since} className="mt-3 min-h-[46px] w-full rounded-xl bg-[#047857] text-sm font-semibold text-white disabled:opacity-50">Send my request</button></div>
        ) : <button onClick={() => setOpen(true)} className="mt-3 min-h-[46px] w-full rounded-xl border border-[#C9A227] text-sm font-semibold text-[#0F172A]">Ask to join</button>}
      </>}
    </Card>
  );
}

interface Waiting { id: string; name: string; since: string; licence: string | null }
/** Team: compare the date given with the licence. */
export function AdminOwnCarDrivers() {
  const [rows, setRows] = useState<Waiting[]>([]);
  const [error, setError] = useState('');
  const load = useCallback(async () => { const { data } = await supabase.rpc('admin_own_car_drivers'); setRows((data as Waiting[] | null) ?? []); }, []);
  useEffect(() => { void load(); }, [load]);
  if (rows.length === 0) return null;
  const view = async (path: string) => { const w = window.open('', '_blank'); const { data } = await supabase.storage.from('driver-documents').createSignedUrl(path, 300); if (w && data) w.location.href = data.signedUrl; else w?.close(); };
  const answer = async (id: string, ok: boolean) => {
    const reason = ok ? null : window.prompt(translate('Why? The driver reads this.'));
    if (!ok && !reason?.trim()) return;
    setError(''); try { await job('admin_check_own_car_driver', { p_driver: id, p_ok: ok, p_reason: reason }); await load(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  return (
    <Card className="mb-5 p-5">
      <p className="text-sm font-semibold">Drivers for passengers’ own cars</p>
      <p className="mt-0.5 text-xs text-[#5B6B82]">Open the licence and compare the date of category B with the date given.</p>
      {error && <p role="alert" className="mt-2 text-xs font-semibold text-[#B91C1C]">{error}</p>}
      <ul className="mt-2 divide-y divide-[#F1EEE5]">{rows.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center gap-2 py-3">
          <span className="min-w-[150px] flex-1"><span translate="no" className="block text-sm font-semibold">{r.name}</span><span className="block text-xs text-[#5B6B82]"><span>Licence since</span> <b translate="no" className="text-[#0F172A]">{showDate(r.since)}</b></span></span>
          {r.licence ? <button onClick={() => void view(r.licence!)} className="min-h-[44px] rounded-xl border border-[#E2E8F0] px-3 text-xs font-semibold">See the licence</button> : <span className="text-xs font-semibold text-[#B45309]">No licence in the file</span>}
          <button onClick={() => void answer(r.id, false)} className="min-h-[44px] rounded-xl border border-[#E2E8F0] px-3 text-xs font-semibold text-[#B91C1C]">Refuse</button>
          <button disabled={!r.licence} onClick={() => void answer(r.id, true)} className="min-h-[44px] rounded-xl bg-[#047857] px-3 text-xs font-semibold text-white disabled:opacity-40">The date is right</button>
        </li>
      ))}</ul>
    </Card>
  );
}
