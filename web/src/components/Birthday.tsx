// The birthday gift: give the day once, see what it brings, use it or keep it for a longer trip.
import { useState } from 'react';
import { ChevronDown, Gift } from 'lucide-react';
import { ActionButton } from '@/components/ActionButton';
import { Card } from '@/components/ui';
import { useCountry } from '@/lib/country-config';
import { dayMonth, daysIn, fullDay, monthName, useBirthday, type Birthday } from '@/lib/birthday';
import { job } from '@/lib/jobs';

const pick = 'min-h-[48px] w-full appearance-none rounded-2xl bg-transparent px-3.5 pr-9 text-[15px] font-semibold text-[#0F172A] outline-none';

export function BirthdayCard({ onBook }: { onBook?: () => void }) {
  const { b, setB } = useBirthday();
  const { formatCurrency } = useCountry();
  const [day, setDay] = useState(0), [month, setMonth] = useState(0);
  const [phase, setPhase] = useState<'idle' | 'busy'>('idle'), [asking, setAsking] = useState(false), [error, setError] = useState('');
  if (!b || (!b.on && !b.day)) return null;
  const run = async (fn: () => Promise<unknown>) => { setPhase('busy'); setError(''); try { await fn(); setB(await job<Birthday>('my_birthday')); setAsking(false); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } setPhase('idle'); };
  const waiting = Boolean(b.day) && b.gift;
  const title = waiting ? (b.today ? 'Happy birthday!' : 'Your birthday gift') : 'Birthday gift';
  const free = b.share === 100;
  return (
    <Card className="mb-5 p-5">
      <div className="flex items-center gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#FDFBF4] text-[#A8861B] shadow-[0_0_0_1px_#E9DDB4]"><Gift size={20} strokeWidth={1.8} /></span>
        <div className="min-w-0 flex-1"><p className="text-[15px] font-semibold text-[#0F172A]">{title}</p>
          <p className="text-xs text-[#5B6B82]">{!b.day ? 'Half price or a free ride, once a year' : waiting ? (free ? `One free ride, up to ${formatCurrency(b.free_max)}` : `${b.pct}% off one ride, up to ${formatCurrency(b.max)}`) : b.used ? 'Already used this year. See you at the next one.' : b.next ? `Next gift: ${fullDay(b.next)}` : ''}</p></div>
        {b.day && !waiting && <p translate="no" className="shrink-0 text-sm font-semibold text-[#0F172A]">{dayMonth(b.day, b.month!)}</p>}
      </div>

      {!b.day && <>
        <div className="mt-4 grid grid-cols-[1fr_1.6fr] gap-2.5">
          {([['Day', day, setDay, Array.from({ length: month ? daysIn(month) : 31 }, (_, i) => [i + 1, String(i + 1)] as const)], ['Month', month, (m: number) => { setMonth(m); if (m && day > daysIn(m)) setDay(0); }, Array.from({ length: 12 }, (_, i) => [i + 1, monthName(i + 1)] as const)]] as const).map(([label, value, set, list]) => (
            <label key={label} className="block min-w-0"><span className="mb-1 block text-[12px] font-semibold text-[#475569]">{label}</span>
              <span className="mbx-line relative block rounded-2xl"><select value={value} onChange={(e) => set(Number(e.target.value))} className={pick}><option value={0}>–</option>{list.map(([v, t]) => <option key={v} value={v} translate="no">{t}</option>)}</select><ChevronDown size={17} strokeWidth={1.8} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[#A8861B]" aria-hidden="true" /></span></label>
          ))}
        </div>
        <ActionButton onClick={() => void run(() => job('set_birthday', { p_day: day, p_month: month }))} disabled={!day || !month} phase={phase} className="mt-3 w-full">Save my birthday</ActionButton>
        <p className="mt-2.5 text-xs text-[#5B6B82]">{`The day and the month only: we never ask the year. Give it at least ${b.wait_days} days before.`}</p>
      </>}

      {waiting && <>
        <p className="mt-3 text-[13px] text-[#334155]">{b.kept ? 'Kept for later. Take it back when you want.' : `On one ride by moto or taxi, until ${fullDay(b.until!)}. It comes off the price by itself.`}</p>
        <div className="mt-3 flex flex-wrap gap-2.5">{b.kept ? <ActionButton look="line" phase={phase} onClick={() => void run(() => job('keep_birthday_gift', { p_keep: false }))}>Use my gift now</ActionButton> : onBook && <ActionButton onClick={onBook}>Book my ride</ActionButton>}</div>
      </>}

      {(!waiting || !b.day) && <ul className="mt-3.5 space-y-1.5 border-t border-[#F1EEE5] pt-3 text-xs text-[#475569]">
        <li>{`From ${b.min_rides} rides paid: ${b.pct}% off one ride, up to ${formatCurrency(b.max)}.`}</li>
        <li>{`From ${b.free_rides} rides in a year, or Mboa Club or Deluxe for a month: one free ride, up to ${formatCurrency(b.free_max)}.`}</li>
        <li>{`On your birthday or in the ${b.days} days after, by moto or taxi, while this month’s gifts last.`}</li>
        <li>MboaExpress pays the difference: your driver earns the full fare.</li>
        {b.day && b.share === 0 && <li className="font-semibold text-[#7A5F0B]">{`You have ${b.rides} rides paid out of ${b.min_rides}.`}</li>}
      </ul>}
      {b.day && (asking
        ? <div className="mt-3 rounded-2xl bg-[#FDFBF4] p-3.5 ring-1 ring-[#E9DDB4]"><p className="text-xs text-[#475569]">{`You can give it again, but the wait of ${b.wait_days} days starts over.`}</p><div className="mt-1 flex gap-5"><button onClick={() => void run(() => job('remove_birthday'))} disabled={phase === 'busy'} className="min-h-[44px] text-[13px] font-semibold text-[#B91C1C]">Remove</button><button onClick={() => setAsking(false)} className="min-h-[44px] text-[13px] font-semibold text-[#475569]">Keep it</button></div></div>
        : <button onClick={() => setAsking(true)} className="mt-1 min-h-[44px] text-[13px] font-semibold text-[#5B6B82] underline underline-offset-2">Remove my birthday</button>)}
      {error && <p role="alert" className="mt-2 text-xs font-semibold text-[#B91C1C]">{error}</p>}
    </Card>
  );
}
