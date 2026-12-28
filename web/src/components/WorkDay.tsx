// "My work day": the meetings, when to leave for each, and one tap to have the car there.
import { useState } from 'react';
import { CalendarClock, Check, ChevronRight, Clock, Plus, Trash2 } from 'lucide-react';
import { Sheet } from '@/components/BookingSheets';
import { LocationAutocomplete } from '@/components/LocationAutocomplete';
import { setBookIntent, setRouteIntent } from '@/components/ServicePicker';
import { showTripTime, toTripInput, tripTime } from '@/lib/abroad';
import { TripTools } from '@/components/TripTools';
import { usePlannedTrips, whenText } from '@/lib/planned';
import { useWorkDay, type Step } from '@/lib/work-day';
import { translate } from '@/i18n';

const clock = (local: string) => { const t = tripTime(local); return t ? showTripTime(t, { hour: '2-digit', minute: '2-digit' }) : ''; };
const field = 'mt-1 min-h-[50px] w-full rounded-xl border border-[#CBD5E1] bg-white px-3.5 text-base outline-none focus:border-[#0F172A]';

/** A message ready for the person who waits; the phone offers WhatsApp, SMS or email. */
async function tellLate(s: Step, minutes: number) {
  const text = `${translate('Hello, I am on my way to our meeting of')} ${clock(s.at)}. ${translate('I will be about')} ${minutes} ${translate('minutes late. Sorry for the wait.')}`;
  try { if (navigator.share) { await navigator.share({ text }); return; } } catch { return; }
  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
}

export function WorkDay({ userId, start, country, onNavigate }: { userId?: string; start: string | null; country: string; onNavigate: (v: string) => void }) {
  const { steps, add, remove } = useWorkDay(userId, start, country);
  const { list: planned } = usePlannedTrips(userId);
  const [adding, setAdding] = useState(false), [open, setOpen] = useState<string | null>(null);
  const [place, setPlace] = useState(''), [what, setWhat] = useState(''), [at, setAt] = useState('');
  const now = toTripInput(new Date());
  const ready = place.trim().length > 2 && at > now;
  const begin = () => { const d = new Date(Date.now() + 2 * 3600_000); d.setMinutes(0, 0, 0); setAt(toTripInput(d)); setPlace(''); setWhat(''); setAdding(true); };
  const done = () => { add({ at, place: place.trim(), what: what.trim() }); setAdding(false); };
  const booked = (s: Step) => planned.some((p) => p.mine && p.destination === s.place && p.at.slice(0, 10) === (tripTime(s.at)?.toISOString().slice(0, 10) ?? ''));
  const go = (s: Step) => {
    // A departure within the half hour is a trip for now.
    const later = (tripTime(s.leave)?.getTime() ?? 0) > Date.now() + 30 * 60_000;
    if (later) setBookIntent('schedule'); else setBookIntent('private');
    setRouteIntent({ ...(s.from ? { pickup: s.from } : {}), destination: s.place, ...(later ? { at: s.leave } : {}) }); onNavigate('book');
  };
  const first = steps[0]?.at.slice(0, 10), same = steps.filter((s) => s.at.slice(0, 10) === first).length;
  return (
    <section aria-label="My work day" className="mb-5">
      <h2 className="mb-2 flex min-h-[44px] items-center gap-3 px-1 font-display text-[15px] font-semibold text-[#0F172A]"><span>My work day</span><span aria-hidden="true" className="h-px flex-1 bg-gradient-to-r from-[#E9DDB4] to-transparent" />{steps.length > 0 && <button onClick={begin} className="flex min-h-[44px] shrink-0 items-center gap-1 whitespace-nowrap text-[13px] font-semibold text-[#0F172A]"><Plus size={15} className="text-[#A8861B]" /> <span>Meeting</span></button>}</h2>
      {steps.length === 0 ? (
        <button onClick={begin} className="flex min-h-[64px] w-full items-center gap-3 rounded-2xl border border-[#ECE8DD] bg-white px-4 py-3 text-left">
          <CalendarClock size={20} strokeWidth={1.8} className="shrink-0 text-[#A8861B]" />
          <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-[#0F172A]">Add your meetings</span><span className="block text-xs text-[#5B6B82]">We tell you when to leave, and the car is there on time</span></span>
          <Plus size={18} className="shrink-0 text-[#0F172A]" />
        </button>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-[#ECE8DD] bg-white">
          <ul className="divide-y divide-[#F1EEE5]">
            {steps.map((s) => { const on = open === s.id, has = booked(s), t = tripTime(s.at); return (
              <li key={s.id}>
                <div className="flex items-center gap-3 px-4 py-3">
                  <button onClick={() => setOpen(on ? null : s.id)} aria-expanded={on} className="min-h-[44px] min-w-0 flex-1 text-left">
                    <span translate="no" className="block text-[12px] font-semibold text-[#7A5F0B]">{t ? whenText(t.toISOString()) : ''}</span>
                    <span translate="no" className="block truncate text-sm font-semibold text-[#0F172A]">{s.what || s.place.split(',')[0]}</span>
                    <span className="flex flex-wrap items-center gap-x-1.5 text-xs text-[#5B6B82]"><Clock size={12} className="shrink-0" /> <span className="whitespace-nowrap">Leave at</span> <b translate="no" className="font-semibold text-[#0F172A]">{clock(s.leave)}</b>{!s.known && <span>(about)</span>}</span>
                  </button>
                  {has ? <span className="flex shrink-0 items-center gap-1 rounded-full bg-[#ECFDF5] px-3 py-1.5 text-xs font-semibold text-[#065F46]"><Check size={14} /> <span>Booked</span></span>
                    : <button onClick={() => go(s)} className="min-h-[44px] shrink-0 rounded-xl bg-[#0F172A] px-4 text-[13px] font-semibold text-white">Book</button>}
                </div>
                {on && <div className="border-t border-[#F1EEE5] bg-[#FDFBF4] px-4 py-3 text-xs text-[#475569]">
                  <p>{s.from ? <><span translate="no">{s.from.split(',')[0]}</span> → <span translate="no">{s.place.split(',')[0]}</span></> : <span translate="no">{s.place}</span>} · <span>{`${s.minutes} min with the traffic and a margin`}</span></p>
                  <p className="mt-2.5 font-semibold text-[#0F172A]">Running late? Tell them</p>
                  <div className="mt-1.5 flex gap-2">{[10, 20, 30].map((n) => <button key={n} onClick={() => void tellLate(s, n)} translate="no" className="min-h-[44px] flex-1 rounded-xl border border-[#E6E1D3] bg-white text-[13px] font-semibold text-[#0F172A]">+{n} min</button>)}
                    <button onClick={() => remove(s.id)} aria-label="Remove this meeting" className="flex min-h-[44px] w-11 items-center justify-center rounded-xl border border-[#E6E1D3] bg-white text-[#B91C1C]"><Trash2 size={16} /></button></div>
                  <TripTools className="mt-1" trip={{ id: s.id, at: tripTime(s.leave)?.toISOString() ?? s.leave, from: s.from ?? s.place, to: s.from ? s.place : undefined, before: 10, who: s.what || null }} />
                </div>}
              </li>); })}
          </ul>
          {same > 1 && <button onClick={() => { setBookIntent('hourly'); if (steps[0].from) setRouteIntent({ pickup: steps[0].from }); onNavigate('book'); }} className="flex min-h-[52px] w-full items-center gap-3 border-t border-[#F1EEE5] bg-[#FDFBF4] px-4 py-2.5 text-left"><span className="min-w-0 flex-1"><span className="block text-[13px] font-semibold text-[#0F172A]">One car for all of them</span><span className="block text-xs text-[#5B6B82]">By the hour: it waits between your meetings</span></span><ChevronRight size={18} className="shrink-0 text-[#A8861B]" /></button>}
        </div>
      )}
      {adding && (
        <Sheet title="Add a meeting" onClose={() => setAdding(false)} action="Add" ready={ready} onAction={done}>
          <div className="space-y-3">
            <LocationAutocomplete label="Where?" value={place} onChange={setPlace} placeholder="Company, hotel, ministry, address" />
            <label className="block text-[12px] font-semibold text-[#475569]"><span>What time does it start?</span><input type="datetime-local" value={at} min={now} onChange={(e) => setAt(e.target.value)} className={field} /></label>
            <label className="block text-[12px] font-semibold text-[#475569]"><span>With whom? (optional)</span><input value={what} onChange={(e) => setWhat(e.target.value.slice(0, 40))} className={field} /></label>
            <p className="text-xs text-[#5B6B82]">Your meetings stay on this phone. We do not see them.</p>
          </div>
        </Sheet>
      )}
    </section>
  );
}
