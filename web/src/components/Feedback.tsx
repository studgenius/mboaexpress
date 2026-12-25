// Feedback & help: the support robot ("Chat with us"), the user survey and the
// admin survey analysis (AI or rules).
import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, ClipboardList, Lightbulb, Loader2, MessageCircle, RefreshCw, Send, Sparkles, Star, TrendingDown, TrendingUp, UserRound } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { language } from '@/i18n';
import { translate } from '@/i18n';
import { emergencyLine } from '@/lib/place';
import { useAuth } from '@/lib/auth';
import { PageHeader, Card, EmptyState, Spinner } from '@/components/ui';
import { RankBars } from '@/components/Charts';

// ---------------------------------------------------------------------------
// The robot
// ---------------------------------------------------------------------------
export function RobotAvatar({ awake, size = 96 }: { awake: boolean; size?: number }) {
  return (
    <svg viewBox="0 0 120 120" width={size} height={size} aria-hidden className="overflow-visible">
      <defs>
        <linearGradient id="mboa-bot-body" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#1F2937" /><stop offset="1" stopColor="#030712" /></linearGradient>
        <radialGradient id="mboa-bot-eye"><stop offset="0" stopColor="#A7F3D0" /><stop offset="1" stopColor="#10B981" /></radialGradient>
      </defs>
      {/* shadow */}
      <ellipse cx="60" cy="112" rx="28" ry="4" fill="#0F172A" opacity="0.12" />
      <g className={`origin-[60px_100px] transition-transform duration-500 ${awake ? '-translate-y-1' : ''} motion-safe:animate-[botfloat_3.2s_ease-in-out_infinite]`}>
        {/* antenna */}
        <line x1="60" y1="18" x2="60" y2="30" stroke="#111827" strokeWidth="3" strokeLinecap="round" />
        <circle cx="60" cy="15" r="5" fill={awake ? '#FACC15' : '#374151'} className="transition-colors duration-300">
          {awake && <animate attributeName="opacity" values="1;0.4;1" dur="1.2s" repeatCount="indefinite" />}
        </circle>
        {/* head */}
        <rect x="26" y="30" width="68" height="50" rx="18" fill="url(#mboa-bot-body)" />
        <rect x="34" y="40" width="52" height="30" rx="12" fill="#0B1220" stroke="#1F2937" />
        {/* eyes */}
        <g>
          <ellipse cx="49" cy="55" rx="6" ry={awake ? 6 : 1.6} fill="url(#mboa-bot-eye)" className="transition-all duration-300" />
          <ellipse cx="71" cy="55" rx="6" ry={awake ? 6 : 1.6} fill="url(#mboa-bot-eye)" className="transition-all duration-300" />
        </g>
        {/* smile */}
        <path d={awake ? 'M52 64 Q60 70 68 64' : 'M54 65 Q60 66 66 65'} stroke="#10B981" strokeWidth="2.5" fill="none" strokeLinecap="round" className="transition-all duration-300" />
        {/* ears */}
        <rect x="19" y="48" width="8" height="16" rx="4" fill="#111827" />
        <rect x="93" y="48" width="8" height="16" rx="4" fill="#111827" />
        {/* body */}
        <rect x="38" y="82" width="44" height="22" rx="10" fill="url(#mboa-bot-body)" />
        <circle cx="60" cy="93" r="4" fill={awake ? '#10B981' : '#374151'} className="transition-colors duration-300" />
        {/* arms: the right one waves when awake */}
        <rect x="26" y="84" width="10" height="16" rx="5" fill="#111827" />
        <g className={`origin-[88px_86px] transition-transform duration-300 ${awake ? 'motion-safe:animate-[botwave_0.9s_ease-in-out_2]' : ''}`}>
          <rect x="84" y="84" width="10" height="16" rx="5" fill="#111827" />
        </g>
      </g>
    </svg>
  );
}

interface Turn { from: 'me' | 'bot'; text: string; urgent?: boolean; handoff?: boolean }

export function SupportBot({ faqs, isDriver }: { faqs: { q: string; a: string }[]; isDriver: boolean }) {
  const { user, profile } = useAuth();
  const [started, setStarted] = useState(false);
  const [awake, setAwake] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState('');
  const [thinking, setThinking] = useState(false);
  const [handedOff, setHandedOff] = useState<'idle' | 'busy' | 'done' | 'error'>('idle');
  const listRef = useRef<HTMLDivElement>(null);
  const first = profile?.full_name?.split(' ')[0];
  const suggestions = isDriver
    ? ['How does commission work?', 'Why did my trip complete on its own?', 'A passenger did not pay']
    : ['The driver asks for more money', 'I left something in the vehicle', 'Is it safe to travel at night?'];

  const start = () => {
    setAwake(true);
    if (started) return;
    setStarted(true);
    setThinking(true);
    window.setTimeout(() => {
      setThinking(false);
      setTurns((t) => [{ from: 'bot', text: `Hi${first ? ` ${first}` : ''}! I'm Mboa, the MboaExpress assistant. Ask me about ${isDriver ? 'trips, earnings, verification or safety' : 'trips, payments, lost items or safety'}. A person from our team is one tap away if you need one.` }, ...t]);
    }, 650);
  };

  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' }); }, [turns, thinking]);

  const ask = async (text: string) => {
    const q = text.trim();
    if (!q || thinking) return;
    if (!started) setStarted(true);
    const history = turns.map((t) => ({ from: t.from, text: t.text }));
    setTurns((t) => [...t, { from: 'me', text: q }]);
    setInput('');
    setThinking(true);
    const { data, error } = await supabase.functions.invoke('support-assistant', { body: { question: q, history, faqs } });
    setThinking(false);
    const r = data as { answer?: string; handoff?: boolean; urgent?: boolean } | null;
    if (error || !r?.answer) {
      setTurns((t) => [...t, { from: 'bot', text: `${translate('I cannot reach the assistant right now. You can talk to a person below. In an emergency, call:')} ${emergencyLine()}`, handoff: true }]);
      return;
    }
    setTurns((t) => [...t, { from: 'bot', text: r.answer!, handoff: r.handoff, urgent: r.urgent }]);
  };

  // A person takes over: the conversation becomes a support request in Complaints.
  const handOff = async () => {
    if (!user || handedOff === 'busy' || handedOff === 'done') return;
    setHandedOff('busy');
    const mine = turns.filter((t) => t.from === 'me').map((t) => t.text);
    const urgent = turns.some((t) => t.urgent);
    const { data, error } = await supabase.from('complaints').insert({
      user_id: user.id, user_name: profile?.full_name ?? 'User',
      subject: `Support chat: ${(mine[0] ?? 'Help needed').slice(0, 80)}`,
      description: (mine.length ? mine.map((m, i) => `${i + 1}. ${m}`).join('\n') : 'Asked to talk to a person from the support chat.').slice(0, 3000),
      category: urgent ? 'safety' : 'general',
    }).select('id').single();
    if (error || !data) { setHandedOff('error'); return; }
    supabase.functions.invoke('complaint-triage', { body: { complaint_id: (data as { id: string }).id, lang: language() } }).catch(() => null);
    setHandedOff('done');
    setTurns((t) => [...t, { from: 'bot', text: 'Done. A person from our team has your conversation and will reply in your Complaints page, usually within 48 hours (sooner for safety).' }]);
  };

  const showHandoff = turns.some((t) => t.handoff) || turns.filter((t) => t.from === 'me').length >= 2;

  return (
    <Card className="overflow-hidden">
      <div
        className="relative flex items-center gap-4 bg-gradient-to-br from-[#F8FAFC] via-white to-[#ECFDF5] px-5 py-4"
        onMouseEnter={start}
        onMouseLeave={() => setAwake(false)}
      >
        <button onFocus={start} onClick={start} aria-label="Start a conversation with Mboa, the support assistant" className="shrink-0 rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-[#047857]">
          <RobotAvatar awake={awake || thinking} size={84} />
        </button>
        <div className="min-w-0">
          <p className="font-display text-base font-semibold text-[#0F172A]">Chat with us</p>
          <p className="text-xs text-[#64748B]">{started ? 'Mboa is listening. Ask anything, in English or French.' : 'Hover over Mboa (or tap it) to start a conversation.'}</p>
          <p className="mt-1 flex items-center gap-1 text-[10px] font-semibold text-[#047857]"><span className="h-1.5 w-1.5 rounded-full bg-[#10B981]" /> Assistant online · team replies within 48 h</p>
        </div>
      </div>

      <div className={`grid transition-all duration-500 ${started ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}>
        <div className="overflow-hidden">
          <div className="flex h-80 flex-col border-t border-[#F1F5F9]">
            <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto p-4" aria-live="polite">
              {turns.map((m, i) => (
                <div key={i} className={`flex items-end gap-2 ${m.from === 'me' ? 'justify-end' : 'justify-start'}`}>
                  {m.from === 'bot' && <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#0B1220] text-[#10B981]"><Sparkles size={12} /></span>}
                  <div className={`max-w-[80%] whitespace-pre-line rounded-2xl px-3 py-2 text-sm ${m.from === 'me' ? 'rounded-br-md bg-[#0F172A] text-white' : m.urgent ? 'rounded-bl-md bg-[#FEF2F2] text-[#991B1B] ring-1 ring-[#FECACA]' : 'rounded-bl-md bg-[#F1F5F9] text-[#334155]'}`}>{m.text}</div>
                </div>
              ))}
              {thinking && (
                <div className="flex items-end gap-2"><span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#0B1220] text-[#10B981]"><Sparkles size={12} /></span>
                  <div className="flex gap-1 rounded-2xl rounded-bl-md bg-[#F1F5F9] px-3 py-3">{[0, 1, 2].map((d) => <span key={d} className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#94A3B8]" style={{ animationDelay: `${d * 120}ms` }} />)}</div>
                </div>
              )}
              {turns.length === 1 && !thinking && (
                <div className="flex flex-wrap gap-2 pl-8">
                  {suggestions.map((s) => <button key={s} onClick={() => ask(s)} className="rounded-full border border-[#D1FAE5] bg-[#ECFDF5] px-3 py-1.5 text-[11px] font-semibold text-[#065F46] hover:bg-[#D1FAE5]">{s}</button>)}
                </div>
              )}
            </div>
            {showHandoff && (
              <div className="flex items-center justify-between gap-2 border-t border-[#F1F5F9] bg-[#F8FAFC] px-4 py-2">
                <p className="text-[11px] text-[#64748B]">{handedOff === 'done' ? 'Our team has your conversation.' : handedOff === 'error' ? 'Could not reach the team. Try Complaints.' : 'Need a person?'}</p>
                <button onClick={handOff} disabled={handedOff === 'busy' || handedOff === 'done'} className="flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#0F172A] ring-1 ring-[#E2E8F0] hover:bg-[#F1F5F9] disabled:opacity-60">
                  {handedOff === 'busy' ? <Loader2 size={12} className="animate-spin" /> : handedOff === 'done' ? <CheckCircle2 size={12} className="text-[#047857]" /> : <UserRound size={12} />} Talk to a person
                </button>
              </div>
            )}
            <div className="flex gap-2 border-t border-[#F1F5F9] p-3">
              <input value={input} onChange={(e) => setInput(e.target.value.slice(0, 1000))} onFocus={start} onKeyDown={(e) => e.key === 'Enter' && ask(input)} placeholder="Type a message…" aria-label="Message" className="flex-1 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 text-sm outline-none focus:border-[#047857]" />
              <button onClick={() => ask(input)} disabled={thinking || !input.trim()} className="flex items-center justify-center rounded-xl bg-[#047857] px-4 text-white hover:bg-[#065F46] disabled:opacity-50" aria-label="Send"><Send size={17} /></button>
            </div>
            <p className="px-4 pb-2 text-[10px] text-[#94A3B8]">Never share your Mobile Money PIN, password or SMS codes, here or anywhere.</p>
          </div>
        </div>
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// User survey (one answer per survey round)
// ---------------------------------------------------------------------------
export const SURVEY_KEY = `pulse-${new Date().getFullYear()}-q${Math.floor(new Date().getMonth() / 3) + 1}`;

const QUESTIONS: Record<'customer' | 'driver', { key: string; label: string }[]> = {
  customer: [
    { key: 'ease', label: 'Booking a ride is easy' },
    { key: 'safety', label: 'I feel safe during trips' },
    { key: 'price', label: 'Fares are fair for the service' },
    { key: 'drivers', label: 'Drivers are polite and professional' },
  ],
  driver: [
    { key: 'earnings', label: 'My earnings are fair' },
    { key: 'passengers', label: 'Passengers are respectful' },
    { key: 'payments', label: 'Payments reach me on time' },
    { key: 'support', label: 'Support helps me when needed' },
  ],
};

export function SurveyCard({ compact = false }: { compact?: boolean }) {
  const { user, profile } = useAuth();
  const role = profile?.role === 'driver' ? 'driver' : 'customer';
  const [done, setDone] = useState<boolean | null>(null);
  const [open, setOpen] = useState(!compact);
  const [nps, setNps] = useState<number | null>(null);
  const [scores, setScores] = useState<Record<string, number>>({});
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    if (!user) return;
    supabase.from('survey_responses').select('id').eq('user_id', user.id).eq('survey_key', SURVEY_KEY).maybeSingle()
      .then(({ data, error }) => setDone(error ? false : Boolean(data)));
  }, [user]);

  if (done === null || profile?.role === 'admin') return null;
  if (done) {
    return (
      <Card className="flex items-center gap-3 p-4">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#047857]"><CheckCircle2 size={18} /></span>
        <div><p className="text-sm font-semibold text-[#0F172A]">Thanks for your feedback</p><p className="text-[11px] text-[#64748B]">You answered this quarter's survey. We read every comment.</p></div>
      </Card>
    );
  }

  const submit = async () => {
    if (nps === null) { setMsg('Pick a score from 0 to 10.'); return; }
    setBusy(true); setMsg('');
    const { error } = await supabase.from('survey_responses').insert({ user_id: user?.id, survey_key: SURVEY_KEY, nps, scores, comment: comment.trim() || null });
    setBusy(false);
    if (error) { setMsg(error.message.includes('duplicate') ? 'You already answered this survey.' : 'Could not send your answers. Please try again.'); if (error.message.includes('duplicate')) setDone(true); return; }
    setDone(true);
  };

  return (
    <Card className="overflow-hidden">
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center gap-3 bg-gradient-to-r from-[#FFFBEB] to-[#FEF3C7] px-5 py-4 text-left">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#FACC15] text-[#0F172A]"><ClipboardList size={18} /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-[#0F172A]">Help us improve · 1-minute survey</span>
          <span className="block text-[11px] text-[#92400E]">Your answers are analysed together, without your name, to decide what we fix first.</span>
        </span>
        <span className="text-[11px] font-semibold text-[#92400E]">{open ? 'Hide' : 'Start'}</span>
      </button>
      {open && (
        <div className="space-y-5 p-5">
          <div>
            <p className="text-xs font-semibold text-[#0F172A]">How likely are you to recommend MboaExpress to a friend?</p>
            <div className="mt-2 grid grid-cols-11 gap-1" role="radiogroup" aria-label="Score from 0 to 10">
              {Array.from({ length: 11 }, (_, i) => (
                <button key={i} role="radio" aria-checked={nps === i} onClick={() => setNps(i)}
                  className={`rounded-lg py-2 text-xs font-semibold transition ${nps === i ? (i >= 9 ? 'bg-[#047857] text-white' : i >= 7 ? 'bg-[#CA8A04] text-white' : 'bg-[#DC2626] text-white') : 'bg-[#F1F5F9] text-[#334155] hover:bg-[#E2E8F0]'}`}>{i}</button>
              ))}
            </div>
            <div className="mt-1 flex justify-between text-[10px] text-[#94A3B8]"><span>Not at all</span><span>Definitely</span></div>
          </div>
          <div className="space-y-3">
            {QUESTIONS[role].map((q) => (
              <div key={q.key} className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-[#334155]">{q.label}</p>
                <div className="flex gap-1" role="radiogroup" aria-label={q.label}>
                  {[1, 2, 3, 4, 5].map((v) => (
                    <button key={v} role="radio" aria-checked={scores[q.key] === v} aria-label={`${v} of 5`} onClick={() => setScores((s) => ({ ...s, [q.key]: v }))} className="p-0.5">
                      <Star size={18} className={(scores[q.key] ?? 0) >= v ? 'fill-[#FACC15] text-[#FACC15]' : 'text-[#CBD5E1]'} />
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <div>
            <p className="text-xs font-semibold text-[#0F172A]">What one thing should we improve?</p>
            <textarea value={comment} onChange={(e) => setComment(e.target.value.slice(0, 1000))} rows={3} placeholder="Optional. Please don't include phone numbers or personal details." className="mt-2 w-full rounded-xl border border-[#E2E8F0] px-3 py-2 text-sm outline-none focus:border-[#047857]" />
          </div>
          {msg && <p role="status" className="text-[11px] font-semibold text-[#B91C1C]">{msg}</p>}
          <div className="flex items-center justify-between gap-3">
            <p className="text-[10px] leading-relaxed text-[#94A3B8]">Used only to improve the service. Kept up to 2 years, then deleted.</p>
            <button onClick={submit} disabled={busy} className="flex shrink-0 items-center gap-2 rounded-xl bg-[#0F172A] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60">{busy && <Loader2 size={14} className="animate-spin" />} Send</button>
          </div>
        </div>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Admin: survey results and AI assessment
// ---------------------------------------------------------------------------
interface Summary {
  days: number; responses: number; nps: number | null; promoters: number; passives: number; detractors: number;
  by_role: Record<string, number>; averages: Record<string, number>; comments: { role: string; nps: number; text: string }[];
}
interface Assessment {
  headline: string; model: string; findings: string[];
  themes: { id: string; label: string; mentions: number; negative: number; sample?: string }[];
  actions: { title: string; why: string; impact: 'high' | 'medium' | 'low' }[];
}
const AREA: Record<string, string> = { ease: 'Ease of booking', safety: 'Feeling safe', price: 'Value for money', drivers: 'Drivers', payments: 'Payments (drivers)', support: 'Support (drivers)', earnings: 'Earnings (drivers)', passengers: 'Passengers (drivers)' };
const IMPACT = { high: 'bg-[#FEF2F2] text-[#B91C1C]', medium: 'bg-[#FFFBEB] text-[#92400E]', low: 'bg-[#F1F5F9] text-[#475569]' };

export function AdminSurveys() {
  const [days, setDays] = useState(90);
  const [data, setData] = useState<{ summary: Summary; assessment: Assessment } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<'all' | 'detractors' | 'promoters'>('all');

  const load = async (d = days) => {
    setLoading(true); setError('');
    const { data: res, error: err } = await supabase.functions.invoke('survey-assess', { body: { days: d, lang: language() } });
    if (err || !res?.summary) {
      // Without the function (not deployed locally), still show the numbers.
      const { data: s, error: e2 } = await supabase.rpc('survey_summary', { p_days: d });
      if (e2 || !s) { setError('Survey results are unavailable. Run “MboaExpress: Update” and try again.'); setLoading(false); return; }
      setData({ summary: s as Summary, assessment: { headline: 'AI analysis is unavailable right now; the numbers below are live.', model: 'none', findings: [], themes: [], actions: [] } });
    } else setData(res as { summary: Summary; assessment: Assessment });
    setLoading(false);
  };
  useEffect(() => { load(); }, []);

  const s = data?.summary;
  const a = data?.assessment;
  const comments = (s?.comments ?? []).filter((c) => filter === 'all' || (filter === 'detractors' ? c.nps <= 6 : c.nps >= 9));
  const npsTone = (s?.nps ?? 0) >= 30 ? 'text-[#047857]' : (s?.nps ?? 0) >= 0 ? 'text-[#CA8A04]' : 'text-[#DC2626]';

  return (
    <>
      <PageHeader title="Surveys & feedback" subtitle="What riders and drivers tell us, sorted by an AI assistant into findings and improvements. Answers are anonymous in this view."
        action={
          <div className="flex items-center gap-2">
            <select value={days} onChange={(e) => { const d = Number(e.target.value); setDays(d); load(d); }} className="rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-sm">
              <option value={30}>Last 30 days</option><option value={90}>Last 90 days</option><option value={365}>Last 12 months</option>
            </select>
            <button onClick={() => load()} className="flex items-center gap-1.5 rounded-xl bg-[#0F172A] px-3 py-2 text-sm font-semibold text-white"><RefreshCw size={14} className={loading ? 'animate-spin' : ''} /> Analyse</button>
          </div>
        } />
      {loading && !data ? <Spinner /> : error ? <Card className="p-6 text-sm text-[#B91C1C]">{error}</Card> : s && a && (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Card className="p-4"><p className="text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">Net promoter score</p><p className={`mt-1 font-display text-3xl font-bold ${npsTone}`}>{s.nps === null ? '—' : `${s.nps > 0 ? '+' : ''}${s.nps}`}</p><p className="text-[11px] text-[#64748B]">−100 to +100</p></Card>
            <Card className="p-4"><p className="text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">Answers</p><p className="mt-1 font-display text-3xl font-bold text-[#0F172A]">{s.responses}</p><p className="text-[11px] text-[#64748B]">{Object.entries(s.by_role).length === 0 ? 'none yet' : Object.entries(s.by_role).map(([r, n], i) => <span key={r}>{i ? ' · ' : ''}<span>{`${n} ${r === 'customer' ? 'riders' : r + 's'}`}</span></span>)}</p></Card>
            <Card className="p-4"><p className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]"><TrendingUp size={12} /> Promoters</p><p className="mt-1 font-display text-3xl font-bold text-[#047857]">{s.promoters}</p><p className="text-[11px] text-[#64748B]">scored 9–10 · {s.passives} passives</p></Card>
            <Card className="p-4"><p className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]"><TrendingDown size={12} /> Detractors</p><p className="mt-1 font-display text-3xl font-bold text-[#DC2626]">{s.detractors}</p><p className="text-[11px] text-[#64748B]">scored 0–6</p></Card>
          </div>

          <Card className="overflow-hidden">
            <div className="bg-gradient-to-r from-[#0F172A] to-[#1E293B] px-5 py-4 text-white">
              <p className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-[#A7F3D0]"><Sparkles size={13} /> AI assessment {a.model !== 'none' && <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] normal-case tracking-normal text-[#CBD5E1]">{a.model === 'rules' ? 'rules' : 'Claude'}</span>}</p>
              <p className="mt-1 text-base font-semibold">{a.headline}</p>
            </div>
            <div className="grid gap-5 p-5 lg:grid-cols-2">
              <div>
                <p className="mb-2 text-xs font-bold uppercase tracking-wider text-[#94A3B8]">Findings</p>
                {a.findings.length ? <ul className="space-y-2">{a.findings.map((f, i) => <li key={i} className="flex gap-2 text-sm text-[#334155]"><span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#047857]" />{f}</li>)}</ul> : <p className="text-sm text-[#94A3B8]">Not enough answers yet.</p>}
              </div>
              <div>
                <p className="mb-2 text-xs font-bold uppercase tracking-wider text-[#94A3B8]">Suggested improvements</p>
                {a.actions.length ? (
                  <ol className="space-y-2">
                    {a.actions.map((x, i) => (
                      <li key={i} className="rounded-xl border border-[#E2E8F0] p-3">
                        <div className="flex items-start justify-between gap-2"><p className="flex items-start gap-2 text-sm font-semibold text-[#0F172A]"><Lightbulb size={15} className="mt-0.5 shrink-0 text-[#CA8A04]" />{x.title}</p><span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${IMPACT[x.impact]}`}>{x.impact}</span></div>
                        <p className="mt-1 pl-6 text-[11px] text-[#64748B]">{x.why}</p>
                      </li>
                    ))}
                  </ol>
                ) : <p className="text-sm text-[#94A3B8]">No action suggested yet.</p>}
              </div>
            </div>
            <p className="border-t border-[#F1F5F9] px-5 py-2 text-[10px] text-[#94A3B8]">Suggestions to discuss, not decisions. Names are never sent to the assistant and phone numbers in comments are masked.</p>
          </Card>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card className="p-5">
              <p className="mb-3 text-sm font-semibold text-[#0F172A]">Average rating by area <span className="font-normal text-[#94A3B8]">(1–5)</span></p>
              {Object.keys(s.averages).length ? <RankBars rows={Object.entries(s.averages).sort((x, y) => y[1] - x[1]).map(([k, v]) => ({ label: AREA[k] ?? k, value: v }))} format={(v) => v.toFixed(1)} total={0} /> : <p className="text-sm text-[#94A3B8]">No ratings yet.</p>}
            </Card>
            <Card className="p-5">
              <p className="mb-3 text-sm font-semibold text-[#0F172A]">What comments talk about</p>
              {a.themes.length ? <RankBars rows={a.themes.map((t) => ({ label: t.label, value: t.mentions, sub: t.negative ? `${t.negative} negative` : undefined }))} format={(v) => String(v)} /> : <p className="text-sm text-[#94A3B8]">No comments yet.</p>}
            </Card>
          </div>

          <Card className="p-0">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F1F5F9] px-5 py-3">
              <p className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]"><MessageCircle size={15} /> Comments</p>
              <div className="flex rounded-xl bg-[#F1F5F9] p-1 text-[11px] font-semibold">
                {(['all', 'detractors', 'promoters'] as const).map((f) => <button key={f} onClick={() => setFilter(f)} className={`rounded-lg px-2.5 py-1 capitalize ${filter === f ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#64748B]'}`}>{f}</button>)}
              </div>
            </div>
            {comments.length === 0 ? <div className="p-6"><EmptyState icon={<MessageCircle size={20} />} title="No comments" subtitle="Comments appear here as people answer the survey." /></div> : (
              <ul className="max-h-96 divide-y divide-[#F1F5F9] overflow-y-auto">
                {comments.map((c, i) => (
                  <li key={i} className="flex gap-3 px-5 py-3">
                    <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[11px] font-bold text-white ${c.nps >= 9 ? 'bg-[#047857]' : c.nps >= 7 ? 'bg-[#CA8A04]' : 'bg-[#DC2626]'}`}>{c.nps}</span>
                    <div className="min-w-0"><p className="text-sm text-[#334155]">{c.text}</p><p className="text-[10px] text-[#94A3B8]">{c.role === 'customer' ? 'Rider' : 'Driver'}</p></div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
