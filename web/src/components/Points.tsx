// Points: what they are, how many, and the switch that uses them on a trip.
import { Sparkles } from 'lucide-react';
import { Card } from '@/components/ui';
import { useCountry } from '@/lib/country-config';
import { pointsOff, usePoints, type Points } from '@/lib/points';

export function PointsCard({ onBook }: { onBook?: () => void }) {
  const { points: p } = usePoints();
  const { formatCurrency } = useCountry();
  if (!p) return null;
  const missing = Math.max(0, p.min_use - p.balance);
  return (
    <Card className="mb-5 p-5">
      <div className="flex items-center gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#FDFBF4] text-[#A8861B] shadow-[0_0_0_1px_#E9DDB4]"><Sparkles size={20} strokeWidth={1.8} /></span>
        <div className="min-w-0 flex-1"><p className="text-[13px] font-semibold text-[#0F172A]">My points</p><p className="text-xs text-[#5B6B82]">{missing > 0 ? `${missing} more points before the first use` : `Worth ${formatCurrency(p.balance)} on your next trips`}</p></div>
        <p translate="no" className="font-display text-xl font-bold tabular-nums text-[#0F172A]">{p.balance}</p>
      </div>
      {missing > 0 && <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-[#F1EEE5]"><div className="h-full rounded-full bg-[#C9A227]" style={{ width: `${(100 * p.balance) / p.min_use}%` }} /></div>}
      <ul className="mt-3.5 space-y-1.5 text-xs text-[#475569]">
        <li>{`${p.per_100} points for each ${formatCurrency(100)} you pay on a trip.`}</li>
        <li>{`1 point = ${formatCurrency(1)}. Use them from ${p.min_use} points, for up to ${p.max_pct}% of a trip.`}</li>
        <li>MboaExpress pays the difference: your driver earns the full fare.</li>
        <li>{`Kept ${p.months} months after your last trip. Points are not money: they cannot be sent or withdrawn.`}</li>
      </ul>
      {p.moves.length > 0 && (
        <details className="mt-3 border-t border-[#F1EEE5] pt-1">
          <summary className="flex min-h-[44px] cursor-pointer items-center text-[13px] font-semibold text-[#047857]">See the details</summary>
          <ul className="divide-y divide-[#F1EEE5]">{p.moves.map((m) => (
            <li key={`${m.at}${m.kind}`} className="flex items-center justify-between gap-3 py-2 text-xs"><span className="min-w-0"><span className="block font-medium text-[#0F172A]">{m.kind === 'trip' ? 'Trip' : m.kind === 'invite' ? 'Invited a friend' : m.kind === 'used' ? 'Used on a trip' : 'Expired'}</span><span translate="no" className="block truncate text-[#5B6B82]">{new Date(m.at).toLocaleDateString([], { day: 'numeric', month: 'short' })}{m.to ? ` · ${m.to}` : ''}</span></span><b translate="no" className={m.points > 0 ? 'text-[#047857]' : 'text-[#0F172A]'}>{m.points > 0 ? '+' : '−'}{Math.abs(m.points)}</b></li>
          ))}</ul>
        </details>
      )}
      {onBook && missing === 0 && <button onClick={onBook} className="mt-2 min-h-[44px] text-[13px] font-semibold text-[#047857] underline underline-offset-2">Use them on a trip</button>}
    </Card>
  );
}

/** While booking: one switch, with what it takes off this price. */
export function PointsSwitch({ points, fare, on, busy, better, onChange }: { points: Points | null; fare: number; on: boolean; busy: boolean; /** The discount already there. */ better: number; onChange: (v: boolean) => void }) {
  const { formatCurrency } = useCountry();
  const off = pointsOff(points, fare);
  // Nothing to gain on this trip: the points wait for the next one, without a word.
  if (!points || off <= 0 || (!on && better >= off)) return null;
  return (
    <button type="button" role="switch" aria-checked={on} disabled={busy} onClick={() => onChange(!on)} className="flex min-h-[48px] w-full items-center gap-2.5 rounded-xl px-2.5 text-left hover:bg-[#FDFBF4]">
      <Sparkles size={17} strokeWidth={1.8} className="shrink-0 text-[#A8861B]" />
      <span className="min-w-0 flex-1"><span className="block text-[13px] font-semibold text-[#0F172A]">Use my points</span><span className="block text-xs text-[#5B6B82]">{on ? `${off} points used, ${points.balance - off} left` : `${formatCurrency(off)} less on this trip`}</span></span>
      <span aria-hidden="true" className={`relative h-6 w-11 shrink-0 rounded-full transition ${on ? 'bg-[#047857]' : 'bg-[#CBD5E1]'}`}><span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${on ? 'left-[22px]' : 'left-0.5'}`} /></span>
    </button>
  );
}
