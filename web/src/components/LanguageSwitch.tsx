import { supabase } from '@/lib/supabase';
import { language, setLanguage, type Lang } from '@/i18n';

/** Français / English, on the sign-in page and in the account menu. */
export function LanguageSwitch({ userId, short }: { userId?: string; short?: boolean }) {
  const now = language();
  const pick = async (l: Lang) => {
    if (l === now) return;
    if (userId) await supabase.from('profiles').update({ language: l }).eq('id', userId);
    setLanguage(l);
  };
  return (
    <div role="group" aria-label="Language" className="inline-flex shrink-0 rounded-xl bg-[#F1F5F9] p-1">
      {([['fr', 'Français'], ['en', 'English']] as const).map(([l, name]) => (
        <button key={l} type="button" lang={l} translate="no" aria-label={name} aria-pressed={l === now} onClick={() => pick(l)} className={`min-h-[36px] rounded-lg px-3 text-xs font-semibold ${l === now ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#5B6B82]'}`}>{short ? l.toUpperCase() : name}</button>
      ))}
    </div>
  );
}
