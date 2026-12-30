// A price with a discount: a tag beside what is paid, the real price crossed out below.
// The same everywhere, so that nobody wonders which figure is the right one.
import { useState } from 'react';
import { Info, Tag } from 'lucide-react';
import { Price } from '@/components/ui';
import { useCountry } from '@/lib/country-config';
import { discountText, type DiscountRule } from '@/lib/discount';

const WARM = 'text-[#B4532A]';
export function DealPrice({ full, off, big = false }: { full: number; off: number; big?: boolean }) {
  const { formatCurrency } = useCountry();
  const now = <Price text={formatCurrency(full - off)} className={big ? '!text-lg' : ''} />;
  if (off <= 0) return now;
  return (
    <>
      <span className="flex items-center justify-end gap-1.5"><Tag size={big ? 15 : 13} fill="currentColor" strokeWidth={1.5} className={WARM} aria-hidden="true" /><span className="sr-only">Price to pay</span>{now}</span>
      <span className="block text-[12px] leading-tight text-[#5B6B82]"><span className="sr-only">Price without the discount</span><s translate="no" className="tabular-nums decoration-[#B4532A] decoration-[1.5px]">{formatCurrency(full)}</s></span>
    </>
  );
}

export function DealBanner({ code, rule, pct, off, capped = false, points = false, onKeep }: { points?: boolean; /** The birthday gift can wait for a longer trip. */ onKeep?: () => void; code?: string; rule: DiscountRule | null; pct: number | null; off: number; capped?: boolean }) {
  const { formatCurrency } = useCountry();
  const [open, setOpen] = useState(false);
  return (
    <div className="border-b border-[#F1EEE5] pb-2 text-center">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className={`mx-auto flex min-h-[44px] items-center justify-center gap-2 px-2 text-[14px] font-semibold ${WARM}`}>
        <Tag size={16} fill="currentColor" strokeWidth={1.5} aria-hidden="true" />
        <span>{points ? `${off} points used` : code ? `Code ${code} applied` : rule === 'birthday' ? (pct === 100 && !capped ? 'Birthday gift: this ride is free' : `Birthday gift: ${formatCurrency(off)} off`) : pct && !capped ? `${pct}% promotion applied` : `Promotion of ${formatCurrency(off)} applied`}</span>
        <Info size={16} strokeWidth={1.8} className="text-[#5B6B82]" aria-hidden="true" />
      </button>
      {onKeep && <button type="button" onClick={onKeep} className="-mt-2 min-h-[44px] px-3 text-[12px] font-semibold text-[#5B6B82] underline underline-offset-2">Keep my gift for another ride</button>}
      {open && <p className="mx-auto max-w-sm px-2 pb-1 text-xs text-[#5B6B82]">{!code && !points && rule && <><b className="inline-block font-semibold text-[#0F172A] first-letter:uppercase">{discountText(rule)}</b><span>. </span></>}<span>{code || points ? 'On the vehicle you chose. The real price is crossed out. The driver still earns the full price.' : 'On the car and the moto. The real price is crossed out. The driver still earns the full price.'}</span></p>}
    </div>
  );
}
