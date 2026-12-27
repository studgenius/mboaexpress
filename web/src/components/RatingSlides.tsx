// The rating after a trip: one point per slide, all of them before sending. The last slide sums up.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Clock3, Package, ShieldCheck, Smile, Sparkles, Star, type LucideIcon } from 'lucide-react';
import { average, CRITERIA, type Criterion, type Scores } from '@/lib/criteria';

const ASK: Record<Criterion, { q: string; icon: LucideIcon }> = {
  punctual: { q: 'Was the driver on time?', icon: Clock3 },
  courtesy: { q: 'How were you welcomed?', icon: Smile },
  driving: { q: 'Did you feel safe on the road?', icon: ShieldCheck },
  vehicle: { q: 'Was the vehicle clean and comfortable?', icon: Sparkles },
  care: { q: 'Were your goods well looked after?', icon: Package },
};
const WORD = ['', 'Very bad', 'Not good', 'Fair', 'Good', 'Excellent'];

export function RatingSlides({ criteria, value, disabled, onChange, children }: { criteria: Criterion[]; value: Scores; disabled?: boolean; onChange: (s: Scores) => void; children: ReactNode }) {
  const [at, setAt] = useState(0);
  const [back, setBack] = useState(false);
  const timer = useRef(0);
  const x = useRef<number | null>(null);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const last = criteria.length;
  const go = (to: number) => { window.clearTimeout(timer.current); setBack(to < at); setAt(Math.max(0, Math.min(last, to))); };
  const c = criteria[at] as Criterion | undefined;
  const mark = (n: number) => {
    if (!c) return;
    const next = { ...value, [c]: n };
    onChange(next);
    window.clearTimeout(timer.current);
    // The stars are seen for a moment. Coming back to change one point leads straight to the summary.
    const to = criteria.every((k) => next[k]) ? last : at + 1;
    timer.current = window.setTimeout(() => { setBack(false); setAt(to); }, 550);
  };
  const swipe = (dx: number) => { if (dx > 60 && at > 0) go(at - 1); else if (dx < -60 && c && value[c]) go(at + 1); };

  if (!c) return (
    <div className="animate-[slidein_.22s_ease-out]">
      <div className="mt-3 flex items-center gap-3">
        <span className="flex items-center gap-1.5"><Star size={24} className="fill-[#C9A227] text-[#C9A227]" /><b translate="no" className="font-display text-2xl text-[#0F172A]">{average(value).toFixed(1)}</b></span>
        <span className="text-[13px] text-[#5B6B82]">{disabled ? 'Your rating is sent.' : 'Tap a line to change it.'}</span>
      </div>
      <ul className="mt-2 divide-y divide-[#F1EEE5] rounded-xl bg-[#FDFBF4] px-3 shadow-[0_0_0_1px_#ECE8DD]">
        {criteria.map((k, i) => (
          <li key={k}><button type="button" disabled={disabled} onClick={() => go(i)} className="flex min-h-[44px] w-full items-center justify-between gap-2 text-left">
            <span className="text-[13px] font-medium text-[#334155]">{CRITERIA[k]}</span>
            <span className="flex items-center gap-1"><b translate="no" className="text-[13px] tabular-nums text-[#0F172A]">{value[k]}</b><Star size={14} className="fill-[#C9A227] text-[#C9A227]" />{!disabled && <ChevronRight size={14} className="text-[#A8861B]" />}</span>
          </button></li>
        ))}
      </ul>
      {children}
    </div>
  );

  const { q, icon: Icon } = ASK[c], n = value[c] ?? 0;
  return (
    <div onTouchStart={(e) => { x.current = e.touches[0].clientX; }} onTouchEnd={(e) => { if (x.current !== null) swipe(e.changedTouches[0].clientX - x.current); x.current = null; }}>
      <div className="mt-3 flex items-center gap-1.5" role="progressbar" aria-valuemin={1} aria-valuemax={last} aria-valuenow={at + 1} aria-label="Rating">
        {criteria.map((k, i) => <span key={k} className={`h-1 flex-1 rounded-full transition-colors ${i === at ? 'bg-[#0F172A]' : value[k] ? 'bg-[#C9A227]' : 'bg-[#ECE8DD]'}`} />)}
      </div>
      <div key={c} className={`flex flex-col items-center pt-6 text-center ${back ? '' : 'animate-[slidein_.22s_ease-out]'}`}>
        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-b from-white to-[#F6F3EA] shadow-[0_0_0_1px_#E9DDB4]"><Icon size={24} strokeWidth={1.6} className="text-[#A8861B]" /></span>
        <p className="mt-3 text-xs font-semibold text-[#7A5F0B]">{CRITERIA[c]}</p>
        <h3 className="mt-0.5 flex min-h-[56px] items-center font-display text-lg font-semibold text-[#0F172A]">{q}</h3>
        <div className="mt-3 flex justify-center" role="group" aria-label={CRITERIA[c]}>
          {[1, 2, 3, 4, 5].map((s) => (
            <button key={s} type="button" onClick={() => mark(s)} aria-pressed={s <= n} aria-label={`${s} star${s > 1 ? 's' : ''}`} className="flex h-14 w-[52px] items-center justify-center transition active:scale-90">
              <Star size={34} strokeWidth={1.5} className={s <= n ? 'fill-[#C9A227] text-[#C9A227]' : 'text-[#CBBF9A]'} />
            </button>
          ))}
        </div>
        <p className="h-5 text-[13px] font-semibold text-[#475569]" aria-live="polite">{n ? WORD[n] : ''}</p>
      </div>
      <div className="mt-3 grid min-h-[44px] grid-cols-3 items-center">
        {at > 0 ? <button type="button" onClick={() => go(at - 1)} className="-ml-2 flex min-h-[44px] justify-self-start items-center gap-1 px-2 text-[13px] font-semibold text-[#475569]"><ChevronLeft size={16} /> <span>Back</span></button> : <span />}
        <span translate="no" className="text-center text-xs tabular-nums text-[#5B6B82]">{at + 1} / {last}</span>
        {n > 0 ? <button type="button" onClick={() => go(at + 1)} className="-mr-2 flex min-h-[44px] justify-self-end items-center gap-1 px-2 text-[13px] font-semibold text-[#047857]"><span>Next</span> <ChevronRight size={16} /></button> : <span />}
      </div>
    </div>
  );
}
