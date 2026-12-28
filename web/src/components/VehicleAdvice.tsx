// "The right vehicle for you": one card that answers the number of people and suitcases.
import type { ReactNode } from 'react';
import { ArrowRight, CarFront, Luggage, Minus, Plus, Users, X } from 'lucide-react';
import { ServiceArt } from '@/components/ServiceArt';
import { setRouteIntent } from '@/components/ServicePicker';
import { paxText } from '@/lib/jobs';
import { keepSecond, SIZES, useSecondCar, type Advice } from '@/lib/vehicle-size';

const bagsText = (n: number) => (n === 0 ? 'No suitcase' : n === 1 ? '1 suitcase' : `${n} suitcases`);
const Room = ({ seats, bags }: { seats: number; bags: number }) => (
  <span className="flex shrink-0 items-center gap-2.5 text-[13px] font-semibold text-[#0F172A]" translate="no"><span className="flex items-center gap-1"><Users size={14} className="text-[#A8861B]" />{seats}</span><span className="flex items-center gap-1"><Luggage size={14} className="text-[#A8861B]" />{bags}</span></span>);

const Count = ({ icon, label, less, more, value, min, max, onChange }: { icon: ReactNode; label: string; less: string; more: string; value: number; min: number; max: number; onChange: (n: number) => void }) => {
  const btn = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[#047857] disabled:text-[#CBD5E1]';
  return (
    <div role="group" aria-label={label} className="flex min-w-0 flex-1 items-center justify-between">
      <button type="button" aria-label={less} disabled={value <= min} onClick={() => onChange(value - 1)} className={btn}><span className="flex h-8 w-8 items-center justify-center rounded-full border border-current"><Minus size={15} /></span></button>
      <span className="flex min-w-0 flex-col items-center leading-none" aria-live="polite"><span className="flex items-center gap-1.5 text-[17px] font-semibold text-[#0F172A]">{icon}<span translate="no">{value}</span></span><span className="mt-1 text-[11px] text-[#5B6B82]">{label}</span></span>
      <button type="button" aria-label={more} disabled={value >= max} onClick={() => onChange(value + 1)} className={btn}><span className="flex h-8 w-8 items-center justify-center rounded-full border border-current"><Plus size={15} /></span></button>
    </div>);
};

/** Who travels and with what, always in view: the vehicle, the list and the price follow. */
export function GroupPicker({ people, bags, onPeople, onBags, children }: { people: number; bags: number; onPeople: (n: number) => void; onBags: (n: number) => void; children?: ReactNode }) {
  return (
    <div className="overflow-hidden rounded-2xl border border-[#E9DDB4] bg-white">
      <div className="flex items-center divide-x divide-[#F1EEE5] py-1.5">
        <Count icon={<Users size={16} className="text-[#A8861B]" />} label="Passengers" less="One passenger less" more="One passenger more" value={people} min={1} max={8} onChange={onPeople} />
        <Count icon={<Luggage size={16} className="text-[#A8861B]" />} label="Suitcases" less="One suitcase less" more="One suitcase more" value={bags} min={0} max={10} onChange={onBags} />
      </div>
      {children && <div className="border-t border-[#F1EEE5]">{children}</div>}
    </div>
  );
}

export function VehicleAdvice({ advice: a, people, bags, moto = false, onSplit }: { advice: Advice | null; people: number; bags: number; /** A moto is among the choices of this page. */ moto?: boolean; onSplit?: (first: { people: number; bags: number }, second: { people: number; bags: number }) => void }) {
  if (!a) return <div aria-hidden className="h-[62px] bg-[#FDFBF4]" />;
  if (!a.ready || !a.size) return (
    <div role="status" className="bg-[#FFFBEB] p-3.5">
      <p className="text-sm font-semibold text-[#0F172A]">{a.split && onSplit ? 'Two cars will suit you better' : 'No vehicle for this group yet'}</p>
      <p className="mt-0.5 text-[13px] text-[#854D0E]"><span>No vehicle works with us here yet for</span> <span>{paxText(people)}</span> <span>and</span> <span>{bags ? bagsText(bags) : 'no suitcase'}</span>.</p>
      {a.split && onSplit && <ul className="mt-2 space-y-1 text-[13px] text-[#334155]">{a.split.map((x, i) => <li key={i} className="flex items-center gap-2"><CarFront size={15} className="shrink-0 text-[#A8861B]" /><span>{`Car ${i + 1}`}</span> · <span>{paxText(x.people)}</span> · <span>{bagsText(x.bags)}</span></li>)}</ul>}
      {a.split && onSplit && <button type="button" onClick={() => onSplit(a.split![0], a.split![1])} className="mt-3 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#047857] px-4 text-[13px] font-semibold text-white"><span>Book two cars</span> <ArrowRight size={16} /></button>}
    </div>
  );
  // One line that says why, in the words of the person.
  const why = a.size === 'car' ? (bags === 0 ? (a.moto && moto ? 'You travel light: a moto or a taxi is enough.' : 'A taxi or a private car is enough.') : bags === 1 ? 'Your suitcase fits in the boot of any car.' : 'Your suitcases fit in the boot of a car.')
    : a.size === 'big' ? 'Your suitcases need a large boot: an estate or an SUV.' : people > 4 ? 'More than four people: you need more seats.' : 'So many suitcases need a van.';
  const s = SIZES[a.size], light = a.size === 'car' && a.moto && moto;
  return (
    <div role="status" className="flex min-h-[62px] items-center gap-3 bg-[#FDFBF4] px-3 py-2.5">
      <span className="flex w-[46px] shrink-0 justify-center"><ServiceArt name={light ? 'moto' : a.size === 'car' ? 'taxi' : s.art} width={light ? 30 : 44} /></span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center justify-between gap-2"><span className="text-sm font-semibold leading-tight text-[#0F172A]">{a.size === 'car' ? (light ? 'Moto or taxi' : 'Car') : s.name}</span>{!light && <Room seats={a.seats} bags={a.bags} />}</span>
        <span className="mt-0.5 block text-[12.5px] leading-snug text-[#475569]"><span>{why}</span>{a.pct > 0 && <> <span>{`The fare is ${a.pct}% more than for a car, already counted below.`}</span></>}{!a.online && a.size !== 'car' && <> <span>None is online right now: booking ahead helps.</span></>}</span>
      </span>
    </div>
  );
}

/** After the first of two cars: one tap for the second, with the same route. */
export function SecondCarCard({ onNavigate }: { onNavigate: (v: string) => void }) {
  const s = useSecondCar();
  if (!s) return null;
  return (
    <section aria-label="Your second car" className="mb-4 flex items-center gap-3 rounded-2xl border border-[#E9DDB4] bg-[#FDFBF4] py-2 pl-4 pr-1.5">
      <CarFront size={19} className="shrink-0 text-[#A8861B]" />
      <button onClick={() => { setRouteIntent({ pickup: s.pickup, destination: s.destination, at: s.at, passengers: s.passengers, luggage: s.luggage }); keepSecond(null); onNavigate('book'); }} className="min-h-[48px] min-w-0 flex-1 text-left"><span className="block text-sm font-semibold text-[#0F172A]">Now book your second car</span><span className="block text-xs text-[#5B6B82]"><span>{paxText(s.passengers)}</span> · <span>{bagsText(s.luggage)}</span></span></button>
      <button onClick={() => keepSecond(null)} aria-label="Not needed" className="flex h-11 w-11 shrink-0 items-center justify-center text-[#5B6B82]"><X size={17} /></button>
    </section>
  );
}
