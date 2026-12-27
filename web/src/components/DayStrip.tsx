// The day of a trip: seven days to tap, each one with its date, and a calendar for a later one.
import { CalendarDays } from 'lucide-react';
import { addDays } from '@/lib/coach-times';
import { language } from '@/i18n';

export function DayStrip({ value, today, max = 60, any = false, named = true, onChange }: { value: string; /** The first day offered. */ today: string; /** false when that day is not today: no "Today" nor "Tomorrow". */ named?: boolean; max?: number; /** Adds "Any day" (value ''). */ any?: boolean; onChange: (day: string) => void }) {
  const locale = language() === 'fr' ? 'fr-FR' : 'en-GB';
  const say = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T12:00:00Z`).toLocaleDateString(locale, { ...o, timeZone: 'UTC' });
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i)), other = value !== '' && !days.includes(value);
  const look = (on: boolean) => `relative flex min-h-[56px] min-w-[78px] shrink-0 flex-col items-center justify-center rounded-xl border px-3 text-[13px] font-semibold ${on ? 'border-[#047857] bg-[#047857] text-white' : 'border-[#E6E1D3] bg-white text-[#0F172A]'}`;
  const small = (on: boolean) => `text-[11px] font-normal ${on ? 'text-white/85' : 'text-[#5B6B82]'}`;
  return (
    <div role="group" aria-label="Day of departure" className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 py-0.5">
      {any && <button onClick={() => onChange('')} aria-pressed={value === ''} className={look(value === '')}>Any day</button>}
      {days.map((d, i) => <button key={d} onClick={() => onChange(d)} aria-pressed={value === d} className={look(value === d)}>
        {named && i < 2 ? <span>{i ? 'Tomorrow' : 'Today'}</span> : <span translate="no">{say(d, { weekday: 'short' })}</span>}
        <span translate="no" className={small(value === d)}>{say(d, { day: 'numeric', month: 'short' })}</span></button>)}
      <label className={`${look(other)} focus-within:ring-2 focus-within:ring-[#047857] focus-within:ring-offset-1`}>
        {other ? <span translate="no">{say(value, { weekday: 'short' })}</span> : <CalendarDays size={17} aria-hidden className="text-[#047857]" />}
        {other ? <span translate="no" className={small(true)}>{say(value, { day: 'numeric', month: 'short' })}</span> : <span className={small(false)}>Other date</span>}
        <input type="date" aria-label="Another day" value={other ? value : ''} min={today} max={addDays(today, max)} onClick={(e) => { try { e.currentTarget.showPicker(); } catch { /* older browsers open it themselves */ } }}
          onChange={(e) => { const d = e.target.value; if (d >= today && d <= addDays(today, max)) onChange(d); }} className="absolute inset-0 h-full w-full cursor-pointer opacity-0" />
      </label>
    </div>
  );
}
