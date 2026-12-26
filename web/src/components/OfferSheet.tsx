// Two or three ways to do the same thing, in a sheet: one line each, and it opens.
import { ChevronRight } from 'lucide-react';
import { Sheet } from '@/components/BookingSheets';

export interface Offer { key: string; label: string; sub: string; go: () => void; tag?: string }

export function OfferSheet({ tab, onClose }: { tab: { label: string; offers: Offer[] }; onClose: () => void }) {
  return (
    <Sheet title={tab.label} onClose={onClose}>
      <div className="divide-y divide-[#F1EEE5]">
        {tab.offers.map((o) => (
          <button key={o.key} onClick={o.go} className="flex min-h-[60px] w-full items-center gap-3.5 py-2 text-left">
            <span className="min-w-0 flex-1"><span className="flex items-center gap-2"><span className="text-[15px] font-semibold text-[#0F172A]">{o.label}</span>{o.tag && <span translate="no" className="rounded-full border border-[#C9A227] px-1.5 py-0.5 text-[11px] font-semibold leading-none text-[#7A5F0B]">{o.tag}</span>}</span><span className="block text-[13px] text-[#5B6B82]">{o.sub}</span></span>
            <ChevronRight size={18} strokeWidth={1.8} className="shrink-0 text-[#A8861B]" />
          </button>
        ))}
      </div>
    </Sheet>
  );
}
