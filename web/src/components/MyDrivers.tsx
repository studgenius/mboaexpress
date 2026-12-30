// Drivers a passenger keeps: asked first when they are near. The driver never learns who keeps them.
import { useEffect, useState } from 'react';
import { Bike, CarFront, Heart, Star } from 'lucide-react';
import { Card } from '@/components/ui';
import { DriverFace } from '@/components/DriverFace';
import { job } from '@/lib/jobs';
import { supabase } from '@/lib/supabase';

interface Kept { id: string; name: string; kind: 'moto' | 'car'; rating: number | null; trips: number; active: boolean }

/** After a good trip: one tap. */
export function KeepDriver({ driverId, name }: { driverId: string | null | undefined; name: string }) {
  const [on, setOn] = useState<boolean | null>(null), [error, setError] = useState('');
  useEffect(() => { if (driverId) void supabase.rpc('my_drivers').then(({ data }) => setOn(((data as Kept[] | null) ?? []).some((d) => d.id === driverId))); }, [driverId]);
  if (!driverId || on === null) return null;
  const tap = async () => { const v = !on; setOn(v); setError(''); try { await job('keep_driver', { p_driver: driverId, p_on: v }); } catch (e) { setOn(!v); setError(e instanceof Error ? e.message : String(e)); } };
  return (
    <>
      <button type="button" onClick={() => void tap()} aria-pressed={on} className={`mt-4 flex min-h-[52px] w-full items-center gap-3 rounded-2xl px-4 py-2 text-left transition ${on ? 'bg-[#FDFBF4] ring-1 ring-[#E9DDB4]' : 'bg-white ring-1 ring-[#ECE8DD]'}`}>
        <Heart size={20} strokeWidth={1.8} className={on ? 'shrink-0 text-[#B4532A]' : 'shrink-0 text-[#5B6B82]'} fill={on ? 'currentColor' : 'none'} />
        <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-[#0F172A]">{on ? `${name} is one of your drivers` : `Travel again with ${name}?`}</span><span className="block text-xs text-[#5B6B82]">{on ? 'Asked first when near you.' : 'Keep this driver: asked first when near you.'}</span></span>
      </button>
      {error && <p role="alert" className="mt-1 text-xs font-semibold text-[#B91C1C]">{error}</p>}
    </>
  );
}

export function MyDriversCard() {
  const [list, setList] = useState<Kept[]>([]);
  useEffect(() => { void supabase.rpc('my_drivers').then(({ data }) => setList((data as Kept[] | null) ?? [])); }, []);
  if (list.length === 0) return null;
  return (
    <Card className="p-5">
      <p className="text-sm font-semibold text-[#0F172A]">My drivers</p>
      <p className="mt-0.5 text-xs text-[#5B6B82]">Asked first when they are near you. They do not know who keeps them.</p>
      <ul className="mt-2 divide-y divide-[#F1EEE5]">{list.map((d) => (
        <li key={d.id} className="flex min-h-[56px] items-center gap-3 py-1.5">
          <DriverFace driverId={d.id} name={d.name} size={40} />
          <span className="min-w-0 flex-1"><span translate="no" className="block truncate text-sm font-semibold text-[#0F172A]">{d.name}</span>
            <span className="flex items-center gap-2 text-xs text-[#5B6B82]">{d.kind === 'moto' ? <Bike size={14} /> : <CarFront size={14} />}{d.rating !== null && <span translate="no" className="flex items-center gap-0.5"><Star size={12} fill="currentColor" className="text-[#C9A227]" /> {d.rating}</span>}<span>{`${d.trips} trip${d.trips === 1 ? '' : 's'} together`}</span></span></span>
          <button onClick={() => void job<Kept[]>('keep_driver', { p_driver: d.id, p_on: false }).then(setList, () => undefined)} aria-label={`Remove ${d.name}`} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[#B4532A]"><Heart size={19} fill="currentColor" /></button>
        </li>))}</ul>
    </Card>
  );
}
/** Driver › Ratings: from three people, and never who. */
export function MyFans() {
  const [n, setN] = useState(0);
  useEffect(() => { void supabase.rpc('my_fans').then(({ data }) => setN(Number(data ?? 0))); }, []);
  return n > 0 ? <Card className="mb-5 flex items-center gap-3 p-4"><Heart size={20} fill="currentColor" className="shrink-0 text-[#B4532A]" /><p className="text-sm font-semibold text-[#0F172A]">{`${n} passengers keep you among their drivers: you get their requests first.`}</p></Card> : null;
}
