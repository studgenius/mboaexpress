// The buttons that change while the app works: one look, one rhythm. The words cross-fade,
// three quiet dots show that it is working, and a tick is drawn when it is done.
import type { ReactNode } from 'react';

export function Dots() {
  return <span className="mbx-dots" aria-hidden="true"><i /><i /><i /></span>;
}
export function Tick({ size = 16 }: { size?: number }) {
  return <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" className="shrink-0" aria-hidden="true"><path d="M5 12.8l4.4 4.4L19 7.4" pathLength={1} className="mbx-tick" /></svg>;
}

type Phase = 'idle' | 'busy' | 'done' | 'closed';
interface Props {
  children: ReactNode; onClick: () => void; phase?: Phase; disabled?: boolean;
  /** solid: the main action of the page. line: the same action when it can wait. */
  look?: 'solid' | 'line'; busyLabel?: string; doneLabel?: string; icon?: ReactNode; className?: string;
}
export function ActionButton({ children, onClick, phase = 'idle', disabled = false, look = 'solid', busyLabel = 'One moment', doneLabel, icon, className = '' }: Props) {
  return (
    <button type="button" onClick={onClick} disabled={disabled || phase !== 'idle'} aria-busy={phase === 'busy'} data-done={phase === 'done' || undefined}
      className={`flex min-h-[48px] items-center justify-center rounded-2xl px-5 text-sm font-semibold ${look === 'solid' ? 'bg-[#047857] text-white' : 'mbx-line text-[#047857]'} ${className}`}>
      <span key={phase} className="mbx-swap flex min-w-0 items-center justify-center gap-2">
        {phase === 'busy' ? <><Dots /><span className="sr-only">{busyLabel}</span></> : phase === 'done' ? <><Tick /><span>{doneLabel ?? children}</span></> : <>{icon}{children}</>}
      </span>
    </button>
  );
}
