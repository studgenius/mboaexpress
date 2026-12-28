// The journey thread, our own way to show a road: diamonds on a line. Green is done, gold is now, empty is
// still to come. The same on every kind of trip, order and booking.
import type { ReactNode } from 'react';

export type Bead = 'done' | 'now' | 'next';
/** The diamond alone. */
export function BeadMark({ bead, still = false, className = '' }: { bead: Bead; /** Without the slow pulse. */ still?: boolean; className?: string }) {
  return (
    <span aria-hidden="true" className={`relative flex h-[22px] w-[22px] shrink-0 items-center justify-center ${className}`}>
      {bead === 'now' && !still && <span className="absolute inset-0 rounded-full bg-[#C9A227]/25 motion-safe:animate-ping" />}
      <span className={`relative h-[14px] w-[14px] rotate-45 rounded-[4px] ${bead === 'done' ? 'bg-[#047857]' : bead === 'now' ? 'bg-[#C9A227] shadow-[0_0_0_3px_#F7EFD3]' : 'border-2 border-[#D9D2BF] bg-white'}`} />
    </span>
  );
}
/** One stop of the thread, with what is said about it. */
export function Point({ bead, last = false, foot = false, still = false, children }: { bead: Bead; last?: boolean; /** On foot to the next one. */ foot?: boolean; still?: boolean; children: ReactNode }) {
  return (
    <li aria-current={bead === 'now' ? 'step' : undefined} className="relative flex gap-3.5 pb-5 last:pb-0">
      {!last && <span aria-hidden="true" className={`absolute bottom-[-4px] left-[10px] top-[20px] w-[2px] ${foot ? 'bg-[repeating-linear-gradient(to_bottom,#C9A227_0_4px,transparent_4px_9px)]' : bead === 'done' ? 'bg-[#047857]' : 'bg-[#E6E1D3]'}`} />}
      <BeadMark bead={bead} still={still} className="mt-0.5" />
      <div className="min-w-0 flex-1">{children}</div>
    </li>
  );
}
