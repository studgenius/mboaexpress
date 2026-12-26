// "Awa or Bato?": the person chooses who guides them.
import { Awa } from '@/components/Awa';
import { chooseGuide, GUIDES, NAME, useGuide } from '@/lib/guide';

export function GuideChoice({ className = '' }: { className?: string }) {
  const who = useGuide();
  return (
    <div role="radiogroup" aria-label="Your guide" className={`grid grid-cols-2 gap-2 ${className}`}>
      {GUIDES.map((g) => (
        <button key={g} type="button" role="radio" aria-checked={who === g} data-set={who === g} onClick={() => chooseGuide(g)} className="mbx-choice flex min-h-[52px] items-center gap-2.5 rounded-2xl px-2.5 text-left text-sm font-semibold">
          <Awa who={g} size={38} still /><span translate="no">{NAME[g]}</span>
          <span aria-hidden="true" className={`ml-auto mr-1 h-2 w-2 rounded-full transition ${who === g ? 'bg-[#C9A227]' : 'bg-transparent'}`} />
        </button>
      ))}
    </div>
  );
}
