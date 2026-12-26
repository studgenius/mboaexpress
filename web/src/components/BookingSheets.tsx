// The choices of a booking, each in a sheet that slides from the bottom: when, for
// whom, personal or business, and a place to keep. One question per sheet.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Briefcase, CalendarDays, ChevronDown, Clock, Loader2, UserPlus, UserRound, X } from 'lucide-react';
import { language } from '@/i18n';
import { showTripTime, toTripInput, tripTime } from '@/lib/abroad';
import { riderOk, type Rider } from '@/components/TripExtras';
import { CareChoice } from '@/components/Care';
import { LocationAutocomplete } from '@/components/LocationAutocomplete';
import { useBusiness } from '@/lib/business';
import { supabase } from '@/lib/supabase';
import { plainError } from '@/lib/jobs';

export function Sheet({ title, onClose, action, onAction, ready = true, children }: { title: string; onClose: () => void; action?: string; onAction?: () => void; ready?: boolean; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.focus({ preventScroll: true });
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="fixed inset-0 z-[1100] flex items-end justify-center bg-[#0F172A]/55 sm:items-center sm:p-4" onClick={onClose}>
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()} className="flex max-h-[88dvh] w-full max-w-md animate-[tourin_.25s_ease-out] flex-col rounded-t-3xl bg-white shadow-2xl outline-none motion-reduce:animate-none sm:rounded-3xl">
        <div className="relative border-b border-[#E2E8F0] px-14 pb-3.5 pt-5 text-center">
          <span className="absolute left-1/2 top-2 h-1 w-11 -translate-x-1/2 rounded-full bg-[#CBD5E1] sm:hidden" aria-hidden="true" />
          <h2 className="font-display text-lg font-semibold text-[#0F172A]">{title}</h2>
          <button onClick={onClose} aria-label="Close" className="absolute right-2 top-2.5 flex h-11 w-11 items-center justify-center rounded-full text-[#475569]"><X size={20} /></button>
        </div>
        <div className="overflow-y-auto px-5 py-2">{children}</div>
        {action ? <div className="px-5 pt-3" style={{ paddingBottom: 'calc(1.1rem + env(safe-area-inset-bottom))' }}>
            <button onClick={onAction} disabled={!ready} className="min-h-[54px] w-full rounded-xl bg-[#047857] text-base font-bold text-white disabled:bg-[#E2E8F0] disabled:text-[#5B6B82]">{action}</button>
          </div> : <div style={{ height: 'calc(0.9rem + env(safe-area-inset-bottom))' }} />}
      </div>
    </div>
  );
}

/** One answer: icon, words, and the round mark. */
export function Choice({ icon, label, sub, on, onPick, own = false }: { icon: ReactNode; label: string; sub?: string; on: boolean; onPick: () => void; own?: boolean }) {
  return (
    <button role="radio" aria-checked={on} onClick={onPick} className="flex min-h-[68px] w-full items-center gap-4 border-b border-[#F1F5F9] py-2 text-left last:border-0">
      <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${on ? 'bg-[#047857] text-white' : 'bg-[#F1F5F9] text-[#0F172A]'}`}>{icon}</span>
      <span className="min-w-0 flex-1"><span {...(own ? { translate: 'no' as const } : {})} className="block truncate text-base font-semibold text-[#0F172A]">{label}</span>{sub && <span className="block text-[13px] text-[#5B6B82]">{sub}</span>}</span>
      <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 ${on ? 'border-[#047857]' : 'border-[#94A3B8]'}`}>{on && <span className="h-3 w-3 rounded-full bg-[#047857]" />}</span>
    </button>
  );
}

/** When: value is "" for now, or a clock time in Cameroon ("2026-12-27T08:15"). */
export function WhenSheet({ value, later, only = false, abroad, onClose, onDone }: { value: string; later?: boolean; /** Another day or time, never "now". */ only?: boolean; abroad: boolean; onClose: () => void; onDone: (at: string) => void }) {
  const soon = toTripInput(new Date(Math.ceil((Date.now() + 30 * 60_000) / 900_000) * 900_000));
  const today = toTripInput(new Date()).slice(0, 10);
  const [ahead, setAhead] = useState(Boolean(value) || Boolean(later));
  const [day, setDay] = useState(value.slice(0, 10) || soon.slice(0, 10));
  const [time, setTime] = useState(value.slice(11, 16));
  const days = Array.from({ length: 7 }, (_, i) => new Date(Date.parse(`${today}T12:00:00Z`) + i * 86400_000).toISOString().slice(0, 10)).filter((d) => d >= soon.slice(0, 10));
  const times = Array.from({ length: 96 }, (_, i) => `${String(Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`).filter((t) => `${day}T${t}` >= soon);
  const list = time && !times.includes(time) && `${day}T${time}` >= soon ? [...times, time].sort() : times;
  const at = ahead && time && list.includes(time) ? `${day}T${time}` : '';
  const locale = language() === 'fr' ? 'fr-FR' : 'en-GB';
  return (
    <Sheet title="When do you want to leave?" onClose={onClose} action="Done" ready={!ahead || Boolean(at)} onAction={() => onDone(at)}>
      {!only && <div role="radiogroup" aria-label="When do you want to leave?">
        <Choice icon={<Clock size={20} />} label="Now" sub="A driver comes to you straight away" on={!ahead} onPick={() => setAhead(false)} />
        <Choice icon={<CalendarDays size={20} />} label="Later" sub="Choose the day and the time" on={ahead} onPick={() => setAhead(true)} />
      </div>}
      {ahead && (
        <div className="pb-1 pt-1">
          <div className="no-scrollbar -mx-5 flex gap-2 overflow-x-auto px-5">
            {days.map((d) => { const on = day === d, date = new Date(`${d}T12:00:00Z`), n = (Date.parse(d) - Date.parse(today)) / 86400_000; return (
              <button key={d} aria-pressed={on} onClick={() => setDay(d)} className={`flex min-h-[54px] min-w-[76px] shrink-0 flex-col items-center justify-center rounded-xl border px-3 text-[13px] font-semibold ${on ? 'border-[#047857] bg-[#047857] text-white' : 'border-[#E2E8F0] bg-white text-[#0F172A]'}`}>
                {n < 2 ? <span>{n === 0 ? 'Today' : 'Tomorrow'}</span> : <span translate="no">{date.toLocaleDateString(locale, { weekday: 'short', timeZone: 'UTC' })}</span>}
                <span translate="no" className={`text-[11px] font-medium ${on ? 'text-[#D1FAE5]' : 'text-[#5B6B82]'}`}>{date.toLocaleDateString(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' })}</span>
              </button>); })}
            <label className="relative flex min-h-[54px] min-w-[92px] shrink-0 flex-col items-center justify-center rounded-xl border border-[#E2E8F0] px-3 text-[13px] font-semibold text-[#047857]"><CalendarDays size={16} /><span>Other date</span><input type="date" aria-label="Other date" value={day} min={soon.slice(0, 10)} onChange={(e) => { if (e.target.value) setDay(e.target.value); }} className="absolute inset-0 h-full w-full cursor-pointer opacity-0" /></label>
          </div>
          <div className="relative mt-3">
            <Clock size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#047857]" />
            <select aria-label="Pickup time" value={list.includes(time) ? time : ''} onChange={(e) => setTime(e.target.value)} className="min-h-[52px] w-full appearance-none rounded-xl border border-[#CBD5E1] bg-white pl-10 pr-9 font-semibold text-[#0F172A] outline-none focus:border-[#047857]">
              <option value="">Pickup time</option>
              {list.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
            <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[#5B6B82]" />
          </div>
          {at && <p className="mt-2 text-[13px] font-semibold text-[#047857]"><span translate="no">{showTripTime(tripTime(at) ?? new Date())}</span>{abroad && <span> (time in Cameroon)</span>}</p>}
        </div>
      )}
    </Sheet>
  );
}

const field = 'min-h-[50px] w-full rounded-xl border border-[#CBD5E1] bg-white px-3.5 text-base outline-none focus:border-[#047857]';

export function RiderSheet({ rider, me, known, onClose, onDone }: { rider: Rider; me: string; known: { name: string; phone: string }[]; onClose: () => void; onDone: (r: Rider) => void }) {
  const isKnown = known.some((k) => k.phone === rider.phone);
  const [pick, setPick] = useState<string>(!rider.on ? (rider.care ? 'new' : 'me') : isKnown ? rider.phone : 'new');
  const [name, setName] = useState(rider.on && !isKnown ? rider.name : '');
  const [phone, setPhone] = useState(rider.on && !isKnown ? rider.phone : '');
  const k = known.find((x) => x.phone === pick);
  const [care, setCare] = useState<{ care?: 'senior' | 'teen'; needs: string[]; guardian: boolean }>({ care: rider.care, needs: rider.needs ?? [], guardian: rider.guardian ?? false });
  const choose = (p: string) => { setPick(p); if (p === 'me' && care.care === 'teen') setCare({ needs: [], guardian: false }); };
  const next: Rider = { ...(pick === 'me' ? { on: false, name: '', phone: '' } : k ? { on: true, name: k.name, phone: k.phone } : { on: true, name, phone }), ...care };
  return (
    <Sheet title="Who is travelling?" onClose={onClose} action="Done" ready={riderOk(next)} onAction={() => onDone(next)}>
      <div role="radiogroup" aria-label="Who is travelling?">
        <Choice icon={<UserRound size={20} />} label="Me" sub={me} on={pick === 'me'} onPick={() => choose('me')} />
        {known.map((x) => <Choice key={x.phone} own icon={<span translate="no" className="text-base font-bold">{x.name.slice(0, 1).toUpperCase()}</span>} label={x.name} sub={x.phone} on={pick === x.phone} onPick={() => choose(x.phone)} />)}
        <Choice icon={<UserPlus size={20} />} label="Someone else" sub="Family or a friend, near or far" on={pick === 'new'} onPick={() => choose('new')} />
      </div>
      {pick === 'new' && (
        <div className="space-y-2.5 pt-1">
          <input value={name} onChange={(e) => setName(e.target.value.slice(0, 60))} placeholder="Their name" aria-label="Their name" autoComplete="off" className={field} />
          <input value={phone} onChange={(e) => setPhone(e.target.value.slice(0, 20))} placeholder="Their phone: 6XX XX XX XX" aria-label="Their phone" inputMode="tel" autoComplete="off" className={field} />
        </div>
      )}
      <CareChoice kind={care.care} needs={care.needs} guardian={care.guardian} teenPossible={pick !== 'me'} onChange={setCare} />
      {pick !== 'me' && <p className="pt-2.5 text-xs text-[#475569]">Tell them you are sharing their number. They receive the driver, the plate and the PIN by SMS. You follow the trip here, wherever you are.</p>}
    </Sheet>
  );
}

export interface Purpose { business: boolean; company: string }
const COMPANY = 'mbx:company';
export const lastCompany = () => { try { return localStorage.getItem(COMPANY) ?? ''; } catch { return ''; } };
export function PurposeSheet({ value, onClose, onDone, onCompany }: { value: Purpose; onClose: () => void; onDone: (p: Purpose) => void; onCompany?: () => void }) {
  const [business, setBusiness] = useState(value.business);
  const [company, setCompany] = useState(value.company || lastCompany());
  const { business: account, set } = useBusiness();
  const [code, setCode] = useState(''), [asking, setAsking] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const mine = account?.account.status === 'active' ? account.account.name : null;
  const join = async () => {
    setBusy(true); setError('');
    const { data, error: e } = await supabase.rpc('business_join', { p_code: code });
    setBusy(false);
    if (e) setError(plainError(e.message)); else { set(data as typeof account); setAsking(false); }
  };
  return (
    <Sheet title="Personal or for work?" onClose={onClose} action="Done" onAction={() => { const name = mine ?? company.trim(); if (business && !mine) { try { localStorage.setItem(COMPANY, name); } catch { /* private mode */ } } onDone({ business, company: business ? name : '' }); }}>
      <div role="radiogroup" aria-label="Personal or for work?">
        <Choice icon={<UserRound size={20} />} label="Personal" on={!business} onPick={() => setBusiness(false)} />
        <Choice icon={<Briefcase size={20} />} label="For work" sub="Marked in your trips, with the company on the receipt" on={business} onPick={() => setBusiness(true)} />
      </div>
      {business && (mine ? <p className="mt-1 rounded-xl border border-[#E9DDB4] bg-[#FDFBF4] p-3.5 text-[13px] text-[#475569]"><b translate="no" className="block text-[15px] text-[#0F172A]">{mine}</b><span>This trip appears on the company’s monthly statement.</span></p> : <>
        <input value={company} onChange={(e) => setCompany(e.target.value.slice(0, 80))} placeholder="Company name (optional)" aria-label="Company name (optional)" autoComplete="organization" className={`${field} mt-1`} />
        {asking ? (
          <div className="mt-2.5">
            <div className="flex gap-2"><input value={code} onChange={(e) => setCode(e.target.value.toUpperCase().slice(0, 14))} placeholder="Code from your company" aria-label="Code from your company" autoCapitalize="characters" autoComplete="off" className={field} /><button onClick={() => void join()} disabled={busy || code.replace(/[^A-Z0-9]/g, '').length < 10} className="min-h-[50px] shrink-0 rounded-xl bg-[#047857] px-5 text-sm font-semibold text-white">OK</button></div>
            <p className="mt-1.5 text-xs text-[#5B6B82]">Your company will see your work trips only: date, districts and price.</p>
            {error && <p role="alert" className="mt-1 text-xs font-semibold text-[#B91C1C]">{error}</p>}
          </div>
        ) : <p className="mt-1 flex flex-wrap gap-x-5 text-[13px] font-semibold text-[#047857]"><button onClick={() => setAsking(true)} className="min-h-[44px] underline underline-offset-2">I have a company code</button>{onCompany && <button onClick={onCompany} className="min-h-[44px] underline underline-offset-2">Open a company account</button>}</p>}
      </>)}
    </Sheet>
  );
}

/** Home or work, kept once and one tap away afterwards. */
export function PlaceSheet({ type, onClose, onSave }: { type: 'home' | 'work'; onClose: () => void; onSave: (address: string) => Promise<void> }) {
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Sheet title={type === 'home' ? 'Add your home' : 'Add your work'} onClose={onClose} action="Save" ready={address.trim().length > 2 && !busy} onAction={() => { setBusy(true); void onSave(address.trim()); }}>
      <div className="min-h-[300px] pt-2"><LocationAutocomplete label={type === 'home' ? 'Home address' : 'Work address'} value={address} onChange={setAddress} placeholder="District, street or landmark" />{busy && <Loader2 size={18} className="mt-3 animate-spin text-[#047857]" />}</div>
    </Sheet>
  );
}

/** Another city: one tap fills the address line. */
export function CitySheet({ cities, onClose, onPick }: { cities: string[]; onClose: () => void; onPick: (city: string) => void }) {
  return (
    <Sheet title="Which city?" onClose={onClose}>
      <div className="grid grid-cols-2 gap-2 py-2">
        {cities.map((c) => <button key={c} translate="no" onClick={() => onPick(c)} className="min-h-[50px] rounded-xl border border-[#ECE8DD] bg-[#FDFBF4] px-3.5 text-left text-[15px] font-semibold text-[#0F172A] hover:border-[#C9A227]">{c}</button>)}
      </div>
      <p className="pb-1 text-xs text-[#5B6B82]">Going somewhere precise? Type the address instead.</p>
    </Sheet>
  );
}
