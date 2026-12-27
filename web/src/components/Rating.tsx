// Ratings: one tap gives the same stars to every point, then each point can be changed.
import { Star } from 'lucide-react';
import { average, CRITERIA, type Criterion, type Scores } from '@/lib/criteria';

const GOLD = 'text-[#F59E0B]', NONE = 'text-[#CBD5E1]';
export function RatingInput({ criteria, value, disabled, onChange }: { criteria: Criterion[]; value: Scores; disabled?: boolean; onChange: (s: Scores) => void }) {
  const note = average(value);
  return (
    <div>
      <div className="mt-3 flex items-center justify-center gap-0.5" role="group" aria-label="Rating">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" disabled={disabled} onClick={() => onChange(Object.fromEntries(criteria.map((c) => [c, n])) as Scores)} aria-pressed={n <= Math.round(note)} aria-label={`${n} star${n > 1 ? 's' : ''}`} className="flex h-11 w-11 items-center justify-center">
            <Star size={28} className={n <= Math.round(note) ? GOLD : NONE} fill={n <= Math.round(note) ? 'currentColor' : 'none'} />
          </button>
        ))}
      </div>
      {note === 0 ? <p className="text-center text-[13px] text-[#5B6B82]">Tap the stars to rate.</p> : (
        <>
          <p className="text-center text-xs text-[#5B6B82]"><b translate="no" className="text-[#0F172A]">{note.toFixed(1)}</b> · <span>Change a line if one point was different.</span></p>
          <ul className="mt-2 divide-y divide-[#F1EEE5] rounded-xl bg-[#FDFBF4] px-3 shadow-[0_0_0_1px_#ECE8DD]">
            {criteria.map((c) => (
              <li key={c} className="flex items-center justify-between gap-2"><span className="text-[13px] font-medium text-[#334155]">{CRITERIA[c]}</span>
                <span className="-mr-1 flex" role="group" aria-label={CRITERIA[c]}>{[1, 2, 3, 4, 5].map((n) => (
                  <button key={n} type="button" disabled={disabled} onClick={() => onChange({ ...value, [c]: n })} aria-pressed={n <= (value[c] ?? 0)} aria-label={`${n} star${n > 1 ? 's' : ''}`} className="flex h-11 w-8 items-center justify-center"><Star size={17} className={n <= (value[c] ?? 0) ? GOLD : NONE} fill={n <= (value[c] ?? 0) ? 'currentColor' : 'none'} /></button>
                ))}</span></li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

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
