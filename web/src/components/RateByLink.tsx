// The rating opened from the "Rate later" email: /?rate=<token>, no sign-in.
import { useEffect, useState } from 'react';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { Card } from '@/components/ui';
import { Logo } from '@/components/Logo';
import { RatingSlides } from '@/components/RatingSlides';
import { ORDER_CRITERIA, RIDE_CRITERIA, type Scores } from '@/lib/criteria';
import { chosenLanguage, setLanguage } from '@/i18n';

type Page = { kind: 'ride' | 'errand'; driver: string; what: string; at: string; lang: 'fr' | 'en'; done: boolean };
const canStore = () => { try { localStorage.setItem('mbx:t', '1'); localStorage.removeItem('mbx:t'); return true; } catch { return false; } };

export function RateByLink({ token }: { token: string }) {
  const [page, setPage] = useState<Page | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'gone' | 'offline' | 'done'>('loading');
  const [scores, setScores] = useState<Scores>({});
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    void supabase.rpc('rating_page', { p_token: token }).then(({ data, error }) => {
      const p = data as Page | null;
      if (error) { setState('offline'); return; }
      // The language of the account, on a phone that has not chosen one.
      if (p?.lang === 'fr' && !chosenLanguage() && canStore()) { setLanguage('fr'); return; }
      setPage(p); setState(!p ? 'gone' : p.done ? 'done' : 'ready');
    });
  }, [token, turn]);
  const send = async () => {
    setBusy(true); setFailed(false);
    const { error } = await supabase.rpc('rate_by_link', { p_token: token, p_scores: scores, p_comment: comment.trim() || null });
    setBusy(false);
    if (error) { if (error.message.includes('LINK_INVALID')) setState('gone'); else setFailed(true); } else setState('done');
  };
  const low = Object.values(scores).some((n) => n <= 2);
  return (
    <div className="min-h-screen bg-[#F8FAFC] px-4 py-8">
      <div className="mx-auto max-w-md">
        <Logo size={40} mode="static" tone="light" />
        <Card className="mt-6 p-5">
          {state === 'loading' ? <Loader2 className="mx-auto animate-spin text-[#5B6B82]" />
            : state === 'offline' ? <button onClick={() => { setState('loading'); setTurn((t) => t + 1); }} className="min-h-[48px] w-full text-sm font-semibold text-[#B91C1C]">No connection. Tap to try again.</button>
            : state === 'gone' ? <p className="text-sm text-[#475569]">This link is no longer valid.</p>
            : state === 'done' ? <div className="py-3 text-center"><CheckCircle2 size={30} className="mx-auto text-[#047857]" /><p className="mt-2 font-display text-xl font-semibold">Thank you!</p><p className="mt-1 text-sm text-[#5B6B82]">Your review helps keep MboaExpress safe and reliable.</p><a href="/" className="mt-5 flex min-h-[48px] items-center justify-center rounded-xl bg-[#047857] text-sm font-semibold text-white">Open MboaExpress</a></div>
            : page && <>
              <p className="text-[13px] font-semibold text-[#047857]">{page.kind === 'ride' ? `How was your trip with ${page.driver || 'your driver'}?` : `How was ${page.driver || 'your courier'}?`}</p>
              <p translate="no" className="mt-0.5 text-xs text-[#5B6B82]">{page.what}</p>
              <RatingSlides criteria={page.kind === 'ride' ? RIDE_CRITERIA : ORDER_CRITERIA} value={scores} disabled={busy} onChange={setScores}>
                <textarea value={comment} onChange={(e) => setComment(e.target.value.slice(0, 500))} rows={2} placeholder={low ? 'What went wrong? (optional, helps us act)' : 'What went well? (optional)'} aria-label="Comment" className="mt-3 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-base outline-none focus:border-[#047857]" />
                {failed && <p role="alert" className="mt-3 text-xs font-semibold text-[#B91C1C]">Could not send your rating. Check your connection and try again.</p>}
                <button type="button" onClick={() => void send()} disabled={busy} className="mt-4 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#0F172A] text-sm font-semibold text-white disabled:opacity-50">{busy && <Loader2 size={16} className="animate-spin" />}<span>Send rating</span></button>
              </RatingSlides>
            </>}
        </Card>
      </div>
    </div>
  );
}
