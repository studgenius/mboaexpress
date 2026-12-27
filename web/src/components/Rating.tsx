// How the ratings of a driver are shown. They are given in RatingSlides.tsx.
import { Star } from 'lucide-react';
import { CRITERIA, type Criterion, type Scores } from '@/lib/criteria';

/** The note of a driver, small, with the number of reviews behind it. */
export function RatingLine({ rating, count, trips, light }: { rating?: number | null; count?: number; trips?: number | null; light?: boolean }) {
  return (
    <p className={`flex flex-wrap items-center gap-x-1 text-xs ${light ? 'text-white/80' : 'text-[#5B6B82]'}`}>
      {(count ?? 0) >= 3 && rating != null ? <><Star size={12} className="text-[#F59E0B]" fill="currentColor" /><b translate="no" className={light ? 'text-white' : 'text-[#0F172A]'}>{rating.toFixed(1)}</b><span>{`(${count} reviews)`}</span></> : <span>New on MboaExpress</span>}
      {trips != null && trips > 0 && <><span aria-hidden="true">·</span><span>{trips === 1 ? '1 trip' : `${trips} trips`}</span></>}
    </p>
  );
}

/** Point by point: a thin bar each. */
export function RatingParts({ parts, light }: { parts?: Scores | null; light?: boolean }) {
  const list = (Object.keys(CRITERIA) as Criterion[]).filter((c) => parts?.[c] != null);
  if (list.length === 0) return null;
  return (
    <ul className="grid grid-cols-1 gap-x-5 gap-y-1.5 sm:grid-cols-2">{list.map((c) => (
      <li key={c} className={`flex items-center gap-2 text-xs ${light ? 'text-white/80' : 'text-[#475569]'}`}><span className="w-[104px] shrink-0">{CRITERIA[c]}</span><span className={`h-1 flex-1 overflow-hidden rounded-full ${light ? 'bg-white/20' : 'bg-[#F1EEE5]'}`}><span className="block h-full rounded-full bg-[#C9A227]" style={{ width: `${(parts![c]! / 5) * 100}%` }} /></span><b translate="no" className={`w-6 text-right tabular-nums ${light ? 'text-white' : 'text-[#0F172A]'}`}>{parts![c]!.toFixed(1)}</b></li>
    ))}</ul>
  );
}
