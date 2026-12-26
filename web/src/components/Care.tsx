// Older people and teenagers: what to choose when booking, and what each side should know.
// The rules (car only, hours, experienced driver) are kept by the server: see the migration
// *_carpool_and_care.sql. Nothing here asks for an age or an illness, only for the help needed.
import { useEffect, useState } from 'react';
import { Check, HeartHandshake, ShieldCheck } from 'lucide-react';
import { supabase } from '@/lib/supabase';

export type CareKind = 'senior' | 'teen';
const NEEDS: [string, string][] = [['door', 'An arm from the door to the car'], ['seat', 'The front seat, easier to get in'], ['aid', 'Room for a walking stick or a folded wheelchair'], ['call', 'A phone call instead of a message']];
const TEEN_RULES = ['By car only, never on a moto or with strangers', 'Inside the city, from 5 am to 9 pm', 'A well-rated driver with experience', 'The driver starts only with the PIN, and cannot change the destination', 'You are told at pickup and on arrival, and you follow the trip live'];

export function CareChoice({ kind, needs, guardian, teenPossible, onChange }: { kind?: CareKind; needs: string[]; guardian: boolean; teenPossible: boolean; onChange: (x: { care?: CareKind; needs: string[]; guardian: boolean }) => void }) {
  const kinds: [CareKind | undefined, string][] = [[undefined, 'Adult'], ['senior', 'Older person'], ...(teenPossible ? [['teen', 'Teenager'] as [CareKind, string]] : [])];
  return (
    <div className="mt-3 border-t border-[#F1EEE5] pt-3">
      <p className="mb-2 text-[13px] font-semibold text-[#0F172A]">This person is</p>
      <div role="radiogroup" aria-label="This person is" className="flex gap-2">{kinds.map(([k, t]) => <button key={t} role="radio" aria-checked={kind === k} data-set={kind === k} onClick={() => onChange({ care: k, needs: k === 'senior' ? needs : [], guardian: false })} className="mbx-choice min-h-[44px] flex-1 rounded-full px-2 text-[13px] font-semibold">{t}</button>)}</div>
      {kind === 'senior' && (
        <div className="mt-3">
          <p className="text-[12px] text-[#475569]">What would help? The driver sees it after accepting.</p>
          <div className="mt-1.5 space-y-1.5">{NEEDS.map(([k, t]) => { const on = needs.includes(k); return <button key={k} role="checkbox" aria-checked={on} onClick={() => onChange({ care: kind, guardian, needs: on ? needs.filter((x) => x !== k) : [...needs, k] })} className={`flex min-h-[46px] w-full items-center gap-3 rounded-xl border px-3 text-left text-[13px] ${on ? 'border-[#C9A227] bg-[#FDFBF4] font-semibold text-[#0F172A]' : 'border-[#E6E1D3] text-[#475569]'}`}><Box on={on} /><span>{t}</span></button>; })}</div>
          <p className="mt-2 text-xs text-[#5B6B82]">By car only. The driver allows more time. This is not medical transport: for an illness or an emergency, call an ambulance.</p>
        </div>
      )}
      {kind === 'teen' && (
        <div className="mt-3 rounded-2xl border border-[#E9DDB4] bg-[#FDFBF4] p-3.5">
          <p className="flex items-center gap-2 text-[13px] font-semibold text-[#0F172A]"><ShieldCheck size={16} className="text-[#A8861B]" /> <span>From 13 to 17, travelling alone</span></p>
          <ul className="mt-1.5 space-y-1 text-[12px] leading-snug text-[#475569]">{TEEN_RULES.map((t) => <li key={t} className="flex gap-1.5"><Check size={13} className="mt-0.5 shrink-0 text-[#047857]" /><span>{t}</span></li>)}</ul>
          <button role="checkbox" aria-checked={guardian} onClick={() => onChange({ care: kind, needs: [], guardian: !guardian })} className="mt-3 flex min-h-[48px] w-full items-start gap-3 rounded-xl border border-[#C9A227] bg-white p-3 text-left text-[12.5px] font-semibold leading-snug text-[#0F172A]"><Box on={guardian} /><span>I am the parent or guardian. I agree to this trip and to sharing the name and number with the driver.</span></button>
          <p className="mt-2 text-xs text-[#5B6B82]">Under 13, a child travels with an adult.</p>
        </div>
      )}
    </div>
  );
}
const Box = ({ on }: { on: boolean }) => <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${on ? 'border-[#047857] bg-[#047857] text-white' : 'border-[#94A3B8] bg-white'}`}>{on && <Check size={14} />}</span>;

const DRIVER: Record<CareKind, { title: string; rules: string[] }> = {
  senior: { title: 'You are driving an older person', rules: ['Greet them by name, and help only if they say yes', 'Stop close to the door, on flat ground', 'Wait until they are seated and belted before you move', 'Drive gently, and leave them at the door, not across the road'] },
  teen: { title: 'You are driving a teenager alone', rules: ['Ask for the PIN, and check the name', 'They sit in the back, with the seat belt', 'Take no other passenger and make no stop that is not planned', 'No photo, no number exchanged, no personal questions', 'A problem? Call the person who booked, then our team'] },
};
/** On the trip page: what was asked, for the one who booked and for the driver. */
export function CareCard({ rideId, status, driver = false }: { rideId: string; status: string; driver?: boolean }) {
  const [c, setC] = useState<{ kind: CareKind; needs: string[] } | null>(null);
  useEffect(() => { let live = true; void supabase.rpc('ride_care_of', { p_ride: rideId }).then(({ data }) => { if (live) setC(data as { kind: CareKind; needs: string[] } | null); }); return () => { live = false; }; }, [rideId, status]);
  if (!c || !['searching', 'accepted', 'arrived', 'in_progress'].includes(status)) return null;
  const asked = NEEDS.filter(([k]) => c.needs.includes(k));
  const list = driver ? DRIVER[c.kind].rules : c.kind === 'teen' ? TEEN_RULES : [];
  return (
    <div className="rounded-2xl border border-[#E9DDB4] bg-[#FDFBF4] p-4">
      <p className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]"><HeartHandshake size={17} className="shrink-0 text-[#A8861B]" /> <span>{driver ? DRIVER[c.kind].title : c.kind === 'teen' ? 'A teenager is travelling' : 'An older person is travelling'}</span></p>
      {asked.length > 0 && <><p className="mt-2 text-xs text-[#5B6B82]">{driver ? 'They ask for:' : 'The driver is told:'}</p><ul className="mt-1 space-y-1">{asked.map(([k, t]) => <li key={k} className="flex gap-1.5 text-[13px] font-semibold text-[#0F172A]"><Check size={14} className="mt-0.5 shrink-0 text-[#047857]" /><span>{t}</span></li>)}</ul></>}
      {list.length > 0 && <ul className="mt-2 space-y-1 text-[12.5px] leading-snug text-[#475569]">{list.map((t) => <li key={t} className="flex gap-1.5"><span aria-hidden className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-[#A8861B]" /><span>{t}</span></li>)}</ul>}
    </div>
  );
}
