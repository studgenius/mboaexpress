// The way from one place to the next, as it is really driven: the green dot moves towards the
// gold one, and turns into a tick on arrival.
import { Check } from 'lucide-react';

export interface Live { /** 0 at the start, 1 on arrival. */ at: number; /** The trip is over. */ done?: boolean; /** Under way: the dot breathes. */ moving?: boolean; /** "12 min · 3.2 km" */ left?: string | null }
const pct = (l: Live) => `${Math.round((l.done ? 1 : Math.max(0, Math.min(1, l.at))) * 1000) / 10}%`;

export function LiveDot({ live, className = '', style }: { live: Live; className?: string; style?: React.CSSProperties }) {
  return (
    <span aria-hidden="true" style={style} data-done={live.done || undefined} className={`mbx-move absolute z-10 flex items-center justify-center ${className}`}>
      {live.moving && !live.done && <i className="mbx-breath absolute h-3.5 w-3.5 rounded-full bg-[#10B981]" />}
      <i className={`relative flex items-center justify-center rounded-full border-2 border-white bg-[#047857] text-white shadow-[0_1px_4px_rgba(15,23,42,0.35)] ${live.done ? 'h-[22px] w-[22px]' : 'h-4 w-4'}`}>{live.done && <Check size={13} strokeWidth={3.2} />}</i>
    </span>
  );
}

export function LiveLine({ from, to, live, middle }: { from: string; to: string; live: Live; middle?: string }) {
  return (
    <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((live.done ? 1 : live.at) * 100)} aria-label={`${from} → ${to}`}>
      <div className="relative mx-2 h-6">
        <span className="absolute inset-x-0 top-[11px] h-[3px] rounded-full bg-[#E9E4D6]" />
        <span data-done={live.done || undefined} className="mbx-move absolute left-0 top-[11px] h-[3px] rounded-full bg-[#047857]" style={{ width: pct(live) }} />
        <span className="absolute left-0 top-1/2 h-[11px] w-[11px] -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[3px] bg-[#047857]" />
        <span className={`absolute left-full top-1/2 h-[13px] w-[13px] -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[4px] ${live.done ? 'bg-[#047857]' : 'bg-[#C9A227] shadow-[0_0_0_3px_#F7EFD3]'}`} />
        <LiveDot live={live} className="top-1/2 -translate-x-1/2 -translate-y-1/2" style={{ left: pct(live) }} />
      </div>
      <div className="mt-1 flex justify-between gap-3 text-[12px] text-[#5B6B82]"><span>{from}</span>{middle && <span className="font-semibold text-[#047857]">{middle}</span>}<span className={live.done ? 'font-semibold text-[#047857]' : ''}>{to}</span></div>
    </div>
  );
}
