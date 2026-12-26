// A card that turns over. Tap the card: the service opens. Tap "i": half a turn, and the back
// says what it is for; close it and it finishes the turn, always the same way round.
import { useEffect, useState, type ReactNode } from 'react';
import { ArrowRight, Info, X } from 'lucide-react';

// The hidden face must not be reached by the keyboard or a screen reader.
const off = (hidden: boolean) => (hidden ? { inert: '', 'aria-hidden': true } : {}) as Record<string, never>;

export function FlipCard({ title, back, open, onTurn, onGo, hint = false, className = '', children }: { title: string; back: string; open: boolean; onTurn: (open: boolean) => void; onGo: () => void; /** One full turn by itself, to show that cards turn. */ hint?: boolean; className?: string; children: ReactNode }) {
  const [half, setHalf] = useState(0); // half turns made so far
  useEffect(() => { setHalf((n) => ((n % 2 === 1) === open ? n : n + 1)); }, [open]);
  useEffect(() => { if (!hint) return; const t = window.setTimeout(() => setHalf((n) => n + 2), 700); return () => window.clearTimeout(t); }, [hint]);
  return (
    <div className={`mbx-flip min-w-0 ${className}`} onKeyDown={(e) => { if (e.key === 'Escape' && open) onTurn(false); }}>
      <div className="mbx-flip-in" style={{ transform: `rotateY(${half * 180}deg)` }}>
        <div {...off(open)} className="mbx-face rounded-2xl border border-[#ECE8DD] bg-gradient-to-b from-white to-[#FBF9F2] shadow-[0_3px_12px_rgba(15,23,42,0.04)]">
          <button onClick={onGo} className="flex h-full min-h-[122px] w-full flex-col items-start justify-between gap-2 rounded-2xl p-3 text-left">{children}</button>
          <button onClick={() => onTurn(true)} aria-label={`About: ${title}`} aria-expanded={open} className="absolute right-0 top-0 flex h-11 w-11 items-center justify-center rounded-2xl text-[#A8861B]"><Info size={17} strokeWidth={1.8} /></button>
        </div>
        <div {...off(!open)} className="mbx-face mbx-back flex flex-col rounded-2xl bg-gradient-to-br from-[#065F46] to-[#053B2E] p-3 text-white shadow-[0_6px_18px_rgba(4,120,87,0.22)]">
          <p className="text-[12px] leading-[1.35]"><i aria-hidden className="float-right h-6 w-7" />{back}</p>
          <button onClick={onGo} className="mt-auto flex min-h-[36px] items-center gap-1 self-start pt-1 text-[13px] font-semibold text-[#FACC15]"><span>Open</span><ArrowRight size={15} /></button>
          <button onClick={() => onTurn(false)} aria-label="Turn the card back" className="absolute right-0 top-0 flex h-11 w-11 items-center justify-center text-white/80"><X size={16} /></button>
        </div>
      </div>
    </div>
  );
}
