// The chat with Awa or Bato, who answer from the help articles (Claude, or rules without a key),
// and hands the conversation to a person of the team. One assistant for the whole app.
import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Loader2, Mail, Send, UserRound } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { language, speaker, translate, type Lang } from '@/i18n';
import { chooseGuide, NAME, useGuide } from '@/lib/guide';
import { writtenIn } from '@/lib/spoken-language';
import { emergencyLine, fillAnswer, useContent } from '@/lib/place';
import { useAuth } from '@/lib/auth';
import { workMode } from '@/lib/mode';
import { faqsFor, PARCEL_FAQS, type Faq } from '@/lib/faqs';
import { byInterest, closest, isUrgent } from '@/lib/ask';
import { CONTACT_EMAIL } from '@/lib/contact';
import { Awa } from '@/components/Awa';

interface Turn { from: 'me' | 'bot'; text: string; urgent?: boolean; handoff?: boolean; /** Already in the language of the question. */ lang?: Lang | 'any' }
const SUGGESTIONS: Record<string, string[]> = {
  work: ['Can my company use MboaExpress for work trips?', 'How do I plan my work day?', 'Where are my receipts?'],
  driver: ['How does commission work?', 'Why did my trip complete on its own?', 'A passenger did not pay'],
  partner: ['How do orders work?', 'When and how am I paid?', 'Can I close the shop for a while?'],
  admin: ['How do I approve a driver?', 'Where do I change the fares?', 'Where do I answer complaints?'],
  customer: ['The driver asks for more money', 'I left something in the vehicle', 'Is it safe to travel at night?'],
};
/** Said on the phone itself, without the server. */
function answerHere(q: string, faqs: Faq[], say: (t: string) => string, lang: Lang): Turn {
  if (isUrgent(q)) return { from: 'bot', lang, text: `${say('If you are in danger, call for help now:')} ${emergencyLine(say, lang)}`, urgent: true, handoff: true };
  const f = closest(q, faqs);
  return f ? { from: 'bot', lang, text: f.a } : { from: 'bot', lang, text: say('I do not have the answer to this. Say it another way, or ask our team.'), handoff: true };
}

export function AwaChat({ visitor = false }: { visitor?: boolean }) {
  return visitor ? <Chat /> : <Member />;
}
function Member() {
  const { user, profile } = useAuth();
  return <Chat userId={user?.id} name={profile?.full_name ?? undefined} role={profile?.role} />;
}

function Chat({ userId, name, role }: { userId?: string; name?: string; role?: string }) {
  const c = useContent(userId);
  const guide = useGuide(), other = guide === 'bato' ? 'awa' : 'bato';
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState('');
  const [thinking, setThinking] = useState(false);
  const [handedOff, setHandedOff] = useState<'idle' | 'busy' | 'done' | 'error'>('idle');
  const listRef = useRef<HTMLDivElement>(null);
  const first = name?.split(' ')[0];
  const parcels = c?.country.services.parcels !== false && !['driver', 'partner', 'admin'].includes(role ?? '');
  const articles = (say: (t: string) => string, lang: Lang): Faq[] => [...(c?.items ?? []).filter((i) => i.kind === 'faq').map((i) => ({ q: i.title.en, a: i.body.en })), ...faqsFor(role, c), ...(parcels ? PARCEL_FAQS : [])]
    .map((f) => ({ q: fillAnswer(f.q, c?.country, say, lang), a: fillAnswer(f.a, c?.country, say, lang) }));

  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' }); }, [turns, thinking]);

  const ask = async (text: string) => {
    const q = text.trim();
    if (!q || thinking) return;
    const history = turns.map((t) => ({ from: t.from, text: t.text }));
    setTurns((t) => [...t, { from: 'me', text: q }]);
    setInput('');
    setThinking(true);
    // The language of the question, else of the one before, else of the screen.
    const lang = writtenIn(q) ?? [...turns].reverse().map((t) => (t.from === 'me' ? writtenIn(t.text) : null)).find(Boolean) ?? language();
    const say = await speaker(lang);
    const faqs = byInterest(q, articles(say, lang));
    if (!userId) { setThinking(false); setTurns((t) => [...t, answerHere(q, faqs, say, lang)]); return; }
    const { data, error } = await supabase.functions.invoke('support-assistant', { body: { question: q, history, faqs, guide } }).catch((e: unknown) => ({ data: null, error: e }));
    setThinking(false);
    const r = data as { answer?: string; handoff?: boolean; urgent?: boolean; source?: string } | null;
    // No network or no server: the help articles are on the phone.
    if (error || !r?.answer) { setTurns((t) => [...t, answerHere(q, faqs, say, lang)]); return; }
    setTurns((t) => [...t, { from: 'bot', lang: r.source === 'ai' ? 'any' : lang, text: r.source === 'ai' ? r.answer! : say(r.answer!), handoff: r.handoff, urgent: r.urgent }]);
  };

  // A person takes over: the conversation becomes a support request in Complaints.
  const handOff = async () => {
    if (!userId || handedOff === 'busy' || handedOff === 'done') return;
    setHandedOff('busy');
    const mine = turns.filter((t) => t.from === 'me').map((t) => t.text);
    const urgent = turns.some((t) => t.urgent);
    const { data, error } = await supabase.from('complaints').insert({
      user_id: userId, user_name: name ?? 'User',
      subject: `Support chat: ${(mine[0] ?? 'Help needed').slice(0, 80)}`,
      description: (mine.length ? mine.map((m, i) => `${i + 1}. ${m}`).join('\n') : 'Asked to talk to a person from the support chat.').slice(0, 3000),
      category: urgent ? 'safety' : 'general',
    }).select('id').single();
    if (error || !data) { setHandedOff('error'); return; }
    supabase.functions.invoke('complaint-triage', { body: { complaint_id: (data as { id: string }).id, lang: language() } }).catch(() => null);
    setHandedOff('done');
    setTurns((t) => [...t, { from: 'bot', text: 'Done. A person from our team has your conversation and will reply in your Complaints page, usually within 48 hours (sooner for safety).' }]);
  };

  const withPerson = role !== 'admin' && (turns.some((t) => t.handoff) || turns.filter((t) => t.from === 'me').length >= 2);
  const hello = `${translate('Hello')}${first ? ` ${first}` : ''}${translate(guide === 'bato' ? ', I am Bato. Ask me your question: I answer at once, and our team is one tap away.' : ', I am Awa. Ask me your question: I answer at once, and our team is one tap away.')}`;
  const face = <span className="shrink-0 self-end"><Awa size={30} still /></span>;

  return (
    <>
      <div className="flex shrink-0 items-center gap-3 bg-gradient-to-r from-[#064E3B] to-[#047857] py-3 pl-4 pr-14 text-white">
        <Awa size={52} talking={thinking} />
        <div className="min-w-0 flex-1"><p className="font-display text-base font-semibold" translate="no">{NAME[guide]}</p><p className="text-xs text-[#D1FAE5]">{guide === 'bato' ? 'Your assistant · the team replies within 48 h' : 'Assistant · the team replies within 48 h'}</p></div>
        <button type="button" onClick={() => chooseGuide(other)} aria-label={other === 'bato' ? 'Continue with Bato' : 'Continue with Awa'} className="flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full bg-white/10 py-1 pl-1.5 pr-3 text-xs font-semibold ring-1 ring-white/15 hover:bg-white/15"><Awa who={other} size={30} still /><span translate="no">{NAME[other]}</span></button>
      </div>
      <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto overscroll-contain p-4" aria-live="polite">
        <div className="flex items-end gap-2">{face}<div translate="no" className="max-w-[80%] rounded-2xl rounded-bl-md bg-[#F1F5F9] px-3 py-2 text-sm text-[#334155]">{hello}</div></div>
        {turns.length === 0 && (
          <div className="flex flex-wrap gap-2 pl-10">
            {(SUGGESTIONS[(role ?? 'customer') === 'customer' && workMode() ? 'work' : role ?? 'customer'] ?? SUGGESTIONS.customer).map((s) => <button key={s} onClick={() => ask(translate(s))} className="min-h-[44px] rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-2 text-left text-[13px] font-semibold text-[#065F46] hover:bg-[#D1FAE5]">{s}</button>)}
          </div>
        )}
        {turns.map((m, i) => (
          <div key={i} className={`flex items-end gap-2 ${m.from === 'me' ? 'justify-end' : 'justify-start'}`}>
            {m.from === 'bot' && face}
            <div className={`max-w-[80%] whitespace-pre-line break-words rounded-2xl px-3 py-2 text-sm ${m.from === 'me' ? 'rounded-br-md bg-[#0F172A] text-white' : m.urgent ? 'rounded-bl-md bg-[#FEF2F2] text-[#991B1B] ring-1 ring-[#FECACA]' : 'rounded-bl-md bg-[#F1F5F9] text-[#334155]'}`} {...(m.from === 'me' || m.lang ? { translate: 'no' as const } : {})} {...(m.lang && m.lang !== 'any' ? { lang: m.lang } : {})}>{m.text}</div>
          </div>
        ))}
        {thinking && (
          <div className="flex items-end gap-2">{face}<div className="flex gap-1 rounded-2xl rounded-bl-md bg-[#F1F5F9] px-3 py-3">{[0, 1, 2].map((d) => <span key={d} className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#94A3B8]" style={{ animationDelay: `${d * 120}ms` }} />)}</div></div>
        )}
      </div>
      {withPerson && (userId ? (
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[#F1F5F9] bg-[#F8FAFC] px-4 py-2">
          <p className="text-[12px] text-[#5B6B82]">{handedOff === 'done' ? 'Our team has your conversation.' : handedOff === 'error' ? 'Could not reach the team. Try Complaints.' : 'Need a person?'}</p>
          <button onClick={handOff} disabled={handedOff === 'busy' || handedOff === 'done'} className="flex min-h-[44px] items-center gap-1.5 rounded-xl bg-white px-3 text-[13px] font-semibold text-[#0F172A] ring-1 ring-[#E2E8F0] hover:bg-[#F1F5F9] disabled:opacity-60">
            {handedOff === 'busy' ? <Loader2 size={14} className="animate-spin" /> : handedOff === 'done' ? <CheckCircle2 size={14} className="text-[#047857]" /> : <UserRound size={14} />} Talk to a person
          </button>
        </div>
      ) : (
        <a href={`mailto:${CONTACT_EMAIL}`} className="flex min-h-[48px] shrink-0 items-center gap-2 border-t border-[#F1F5F9] bg-[#F8FAFC] px-4 text-[13px] font-semibold text-[#047857]"><Mail size={15} /> Write to our team</a>
      ))}
      <div className="shrink-0 border-t border-[#F1F5F9] px-3 pt-3" style={{ paddingBottom: 'calc(0.5rem + env(safe-area-inset-bottom))' }}>
        <div className="flex gap-2">
          <input value={input} onChange={(e) => setInput(e.target.value.slice(0, 1000))} onKeyDown={(e) => e.key === 'Enter' && ask(input)} enterKeyHint="send" placeholder="Type a message…" aria-label="Message" className="min-h-[48px] min-w-0 flex-1 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 text-base outline-none focus:border-[#047857]" />
          <button onClick={() => ask(input)} disabled={thinking || !input.trim()} className="flex w-12 items-center justify-center rounded-xl bg-[#047857] text-white hover:bg-[#065F46] disabled:opacity-50" aria-label="Send"><Send size={18} /></button>
        </div>
        <p className="pt-1.5 text-[11px] text-[#5B6B82]">Never share your Mobile Money PIN, password or SMS codes, here or anywhere.</p>
      </div>
    </>
  );
}
