// One conversation: used in the Messages page and in the window opened from a
// trip or a delivery, so both always behave the same way.
import { useEffect, useRef, useState } from 'react';
import { Check, CheckCheck, ChevronLeft, Lock, MessageSquare, Phone, Send, ShieldCheck, X } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { CallButton } from '@/components/TripActions';
import { Spinner } from '@/components/ui';
import { QUICK, isOurs, loadConversations, plain, useThread, type Conversation, type JobKind } from '@/lib/messages';

const time = (d: string) => new Date(d).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const day = (d: string) => new Date(d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
export const personName = (c: Conversation) => c.name ?? (c.i_drive ? 'Customer' : c.kind === 'ride' ? 'Your driver' : 'Your courier');

export function MessageThread({ c, onBack, onClose, onReport }: { c: Conversation; onBack?: () => void; onClose?: () => void; onReport?: () => void }) {
  const { user } = useAuth();
  const { messages, failed, send, reload } = useThread(c.kind, c.id);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const box = useRef<HTMLDivElement | null>(null);
  const count = messages?.length ?? 0;
  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight }); }, [count]);

  const go = async (text: string, typed: boolean) => {
    if (!text.trim() || busy) return;
    setBusy(true); setError('');
    // What was typed stays in the box when it could not be sent.
    try { await send(text.trim()); if (typed) setBody(''); } catch (e) { setError(e instanceof Error ? e.message : 'Not sent. Check your connection and try again.'); }
    setBusy(false);
  };
  const ended = Boolean(c.closes_at);
  const quick = ended ? (c.i_drive ? [QUICK.after[1], QUICK.after[2]] : [QUICK.after[0], QUICK.after[2]]) : c.i_drive ? QUICK.driver : QUICK.customer;
  const callable = c.kind === 'ride' && ['accepted', 'arrived', 'in_progress'].includes(c.status);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-3 border-b border-[#F1F5F9] p-3 sm:px-4">
        {onBack && <button onClick={onBack} aria-label="Back to conversations" className="flex h-11 w-9 shrink-0 items-center justify-center rounded-xl text-[#475569] hover:bg-[#F1F5F9] lg:hidden"><ChevronLeft size={20} /></button>}
        <div translate="no" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#FACC15] text-sm font-bold text-[#0F172A]">{personName(c).charAt(0).toUpperCase()}</div>
        <div className="min-w-0 flex-1">
          {c.name ? <p translate="no" className="truncate text-sm font-semibold">{c.name}</p> : <p className="truncate text-sm font-semibold">{personName(c)}</p>}
          <p translate="no" className="truncate text-[12px] text-[#5B6B82]">{c.title}</p>
        </div>
        {callable && <CallButton rideId={c.id} label="Call" className="w-24 shrink-0" />}
        {c.phone && <a href={`tel:${c.phone.replace(/[^\d+]/g, '')}`} className="flex w-24 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[#E2E8F0] py-2.5 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC]"><Phone size={14} /> Call</a>}
        {onClose && <button onClick={onClose} aria-label="Close" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#F1F5F9] text-[#475569] hover:bg-[#E2E8F0]"><X size={18} /></button>}
      </div>

      {c.i_drive && c.traveller && <p className="bg-[#F1F5F9] px-4 py-2 text-xs text-[#334155]"><span>Booked for</span> <strong translate="no">{c.traveller}</strong>. <span>Your messages go to the person who booked. Call the traveller.</span></p>}

      <div ref={box} aria-live="polite" className="min-h-0 flex-1 space-y-2.5 overflow-y-auto overscroll-contain p-4">
        {failed && <button onClick={() => void reload()} className="mx-auto block rounded-xl bg-[#FEF2F2] px-3 py-2 text-xs font-semibold text-[#B91C1C]">No connection. Tap to try again.</button>}
        {!messages && !failed ? <Spinner /> : count === 0 && !failed ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F8FAFC] text-[#5B6B82]"><MessageSquare size={22} /></span>
            <p className="text-sm font-semibold text-[#334155]">No messages yet</p>
            {c.open && <p className="mt-1 text-xs text-[#5B6B82]">Tap a ready message below, or write your own.</p>}
          </div>
        ) : messages?.map((m, i) => {
          const mine = m.sender_id === user?.id;
          const newDay = i === 0 || day(messages[i - 1].created_at) !== day(m.created_at);
          return (
            <div key={m.id}>
              {newDay && <p className="mb-2.5 mt-1 text-center text-[12px] font-semibold text-[#5B6B82]">{day(m.created_at)}</p>}
              {m.automatic ? (
                <div className="flex justify-center"><p className="max-w-[88%] rounded-xl bg-[#FFFBEB] px-3 py-2 text-center text-xs text-[#854D0E] ring-1 ring-[#FDE68A]"><span>{plain(m.body)}</span> <span className="text-[#B45309]">· {time(m.created_at)}</span></p></div>
              ) : (
                <div className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                  <div className={`max-w-[80%] rounded-2xl px-3.5 py-2.5 text-sm ${mine ? 'rounded-br-md bg-[#047857] text-white' : 'rounded-bl-md bg-[#F1F5F9] text-[#0F172A]'}`}>
                    <p translate={isOurs(m) ? undefined : 'no'} className="whitespace-pre-wrap break-words">{m.body}</p>
                    <p className={`mt-1 flex items-center justify-end gap-1 text-[11px] ${mine ? 'text-[#D1FAE5]' : 'text-[#5B6B82]'}`}>{time(m.created_at)}{mine && (m.read_at ? <CheckCheck size={13} aria-label="Seen" /> : <Check size={13} aria-label="Sent" />)}</p>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {error && <p role="alert" className="px-4 pb-2 text-xs font-medium text-[#B91C1C]">{error}</p>}
      {c.open ? (
        <div className="border-t border-[#F1F5F9]">
          {ended && c.closes_at && <p className="px-4 pt-2.5 text-[12px] text-[#5B6B82]"><span>Open for lost items until</span> <span>{day(c.closes_at)}, {time(c.closes_at)}</span></p>}
          <div className="no-scrollbar flex gap-2 overflow-x-auto px-3 pt-2.5">{quick.map((q) => <button key={q} onClick={() => void go(q, false)} disabled={busy} className="shrink-0 whitespace-nowrap rounded-full border border-[#D1FAE5] bg-[#F0FDF4] px-3 py-2 text-xs font-semibold text-[#065F46] hover:bg-[#D1FAE5] disabled:opacity-50">{q}</button>)}</div>
          <form onSubmit={(e) => { e.preventDefault(); void go(body, true); }} className="flex items-center gap-2 p-3">
            <input value={body} onChange={(e) => setBody(e.target.value.slice(0, 1000))} placeholder="Type a message..." aria-label="Message" className="min-w-0 flex-1 rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-4 py-2.5 text-base outline-none focus:border-[#047857] sm:text-sm" />
            <button type="submit" aria-label="Send" disabled={busy || !body.trim()} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#047857] text-white transition hover:bg-[#065F46] disabled:opacity-50"><Send size={17} /></button>
          </form>
          <p className="flex items-start gap-1.5 px-4 pb-3 text-[12px] text-[#5B6B82]"><ShieldCheck size={13} className="mt-px shrink-0 text-[#047857]" /><span>Never send a Mobile Money code or a card number here.</span></p>
        </div>
      ) : (
        <div className="border-t border-[#F1F5F9] p-4 text-center">
          <p className="flex items-center justify-center gap-1.5 text-xs font-semibold text-[#475569]"><Lock size={13} /> <span>{c.by_phone && !c.closes_at ? 'Booked by WhatsApp or SMS: please call this customer.' : 'This conversation is closed.'}</span></p>
          {onReport && !(c.by_phone && !c.closes_at) && <button onClick={onReport} className="mt-1 min-h-[44px] text-xs font-semibold text-[#047857]">Still a problem? Contact our team</button>}
        </div>
      )}
    </div>
  );
}

/** The conversation of one trip or delivery, over the page. */
export function MessageModal({ kind, id, onClose }: { kind: JobKind; id: string; onClose: () => void }) {
  const [c, setC] = useState<Conversation | null | undefined>(undefined);
  useEffect(() => { loadConversations().then((l) => setC(l.find((x) => x.kind === kind && x.id === id) ?? null)).catch(() => setC(null)); }, [kind, id]);
  return (
    <div role="dialog" aria-modal="true" aria-label="Messages" className="fixed inset-0 z-[1100] flex items-end justify-center bg-[#0F172A]/50 backdrop-blur-sm sm:items-center sm:p-5" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className="h-[85dvh] w-full max-w-lg overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:h-[72vh] sm:rounded-3xl">
        {c ? <MessageThread c={c} onClose={onClose} /> : c === undefined ? <Spinner /> : <div className="p-8 text-center"><p className="text-sm font-semibold">Messages open once somebody has accepted.</p><button onClick={onClose} className="mt-4 rounded-xl bg-[#0F172A] px-5 py-3 text-sm font-semibold text-white">Close</button></div>}
      </div>
    </div>
  );
}

export function MessageButton({ kind, id, label, className = '' }: { kind: JobKind; id: string; label: string; className?: string }) {
  const [open, setOpen] = useState(false);
  return <>
    <button onClick={() => setOpen(true)} className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3 text-xs font-semibold text-[#334155] transition hover:bg-[#F8FAFC] ${className}`}><MessageSquare size={14} /> {label}</button>
    {open && <MessageModal kind={kind} id={id} onClose={() => setOpen(false)} />}
  </>;
}
