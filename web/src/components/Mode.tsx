// Perso or Pro, said the same way wherever the name of the passenger is shown.
import { Briefcase, UserRound } from 'lucide-react';
import { useWorkMode } from '@/lib/mode';

/** The tag beside a name. */
export function ModeTag({ dark = false }: { dark?: boolean }) {
  const [work] = useWorkMode();
  return <span className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold leading-tight ${work ? 'bg-[#E9D48A] text-[#0F172A]' : dark ? 'bg-[#047857] text-white' : 'bg-[#ECFDF5] text-[#065F46]'}`}>{work ? 'Pro' : 'Everyday'}</span>;
}

/** Both choices side by side: the one in use is filled. */
export function ModeSwitch({ dark = false, onChange }: { dark?: boolean; onChange?: (work: boolean) => void }) {
  const [work, setWork] = useWorkMode();
  return (
    <div role="radiogroup" aria-label="Personal or for work?" className={`grid grid-cols-2 gap-1 rounded-xl p-1 ${dark ? 'bg-black/25' : 'bg-[#F1F5F9]'}`}>
      {([[false, 'Everyday', UserRound], [true, 'Pro', Briefcase]] as const).map(([v, name, Icon]) => (
        <button key={name} role="radio" aria-checked={work === v} onClick={() => { if (work !== v) { setWork(v); onChange?.(v); } }}
          className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg text-[13px] font-semibold transition ${work === v ? (v ? 'bg-[#E9D48A] text-[#0F172A]' : 'bg-[#047857] text-white') : dark ? 'text-[#CBD5E1]' : 'text-[#475569]'}`}><Icon size={15} /> <span>{name}</span></button>
      ))}
    </div>
  );
}
