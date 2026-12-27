// Awa or Bato on every page: a round button in the corner opens the chat. The chat itself is
// downloaded on the first tap, and stays open to where it was from page to page.
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { MessageCircle, X } from 'lucide-react';
import { Awa } from '@/components/Awa';
import { useGuide } from '@/lib/guide';
import { OPEN_ASK, openAsk } from '@/lib/ask';
import { Spinner } from '@/components/ui';

const AwaChat = lazy(() => import('@/components/AwaChat').then((m) => ({ default: m.AwaChat })));

/** above: what the page keeps at the bottom of a phone screen. */
export function AwaHelp({ visitor = false, above = 'nothing' }: { visitor?: boolean; above?: 'tabs' | 'bar' | 'nothing' }) {
  const guide = useGuide();
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(false);
  const [typing, setTyping] = useState(false);
  const [moving, setMoving] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const show = () => { setOpened(true); setOpen(true); };
  const hide = () => { setOpen(false); window.setTimeout(() => button.current?.focus({ preventScroll: true }), 0); };

  useEffect(() => { window.addEventListener(OPEN_ASK, show); return () => window.removeEventListener(OPEN_ASK, show); }, []);
  useEffect(() => {
    if (!open) return;
    sheet.current?.focus({ preventScroll: true });
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') hide(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [open]);
  // While someone types on a phone, the keyboard leaves little room: she steps aside.
  useEffect(() => {
    const field = (t: EventTarget | null) => t instanceof HTMLElement && t.matches('textarea, input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file])');
    const on = (e: FocusEvent) => { if (field(e.target)) setTyping(true); };
    const off = () => setTyping(false);
    document.addEventListener('focusin', on); document.addEventListener('focusout', off);
    return () => { document.removeEventListener('focusin', on); document.removeEventListener('focusout', off); };
  }, []);

  // While the page moves under her she fades, so that the text stays readable.
  useEffect(() => {
    let t = 0;
    const on = () => { setMoving(true); window.clearTimeout(t); t = window.setTimeout(() => setMoving(false), 450); };
    window.addEventListener('scroll', on, { passive: true });
    return () => { window.removeEventListener('scroll', on); window.clearTimeout(t); };
  }, []);

  const bottom = above === 'tabs' ? 'bottom-[calc(70px+env(safe-area-inset-bottom))] lg:bottom-6' : above === 'bar' ? 'bottom-[calc(92px+env(safe-area-inset-bottom))] xl:bottom-6' : 'bottom-[calc(16px+env(safe-area-inset-bottom))] lg:bottom-6';
  return (
    <>
      <button ref={button} onClick={show} aria-label={guide === 'bato' ? 'Ask Bato a question' : 'Ask Awa a question'} aria-expanded={open}
        className={`fixed right-3 z-[1039] h-12 w-12 rounded-full bg-white shadow-[0_0_0_2px_#fff,0_0_0_3px_#E9DDB4,0_6px_16px_-4px_rgba(15,23,42,0.22)] print:hidden lg:right-6 ${bottom} ${above === 'bar' ? 'hidden xl:block' : ''} ${open ? 'invisible' : ''} ${typing ? 'max-lg:pointer-events-none max-lg:opacity-0' : moving ? 'max-lg:translate-x-3 max-lg:opacity-40' : ''}`}>
        <Awa size={48} still />
        <span className="absolute -left-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full bg-white text-[#A8861B] shadow-[0_0_0_1px_#E9DDB4]"><MessageCircle size={11} strokeWidth={2.4} /></span>
      </button>
      {opened && (
        <div className={open ? '' : 'hidden'}>
          <div className="fixed inset-0 z-[1095] bg-[#0F172A]/45 lg:hidden" onClick={hide} />
          <div ref={sheet} tabIndex={-1} role="dialog" aria-label={guide === 'bato' ? 'Chat with Bato' : 'Chat with Awa'}
            className="fixed inset-x-0 bottom-0 z-[1096] flex h-[min(86dvh,680px)] flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl outline-none lg:inset-x-auto lg:bottom-6 lg:right-6 lg:h-[min(80vh,620px)] lg:w-[390px] lg:rounded-3xl lg:ring-1 lg:ring-[#E2E8F0]">
            <button onClick={hide} aria-label="Close" className="absolute right-2 top-2 z-10 flex h-11 w-11 items-center justify-center rounded-full text-white hover:bg-white/10"><X size={20} /></button>
            <Suspense fallback={<div className="flex flex-1 items-center justify-center"><Spinner /></div>}><AwaChat visitor={visitor} /></Suspense>
          </div>
        </div>
      )}
    </>
  );
}

/** The same button in the top bar, for the pages where the corner belongs to the prices. */
export function AwaBarButton() {
  const guide = useGuide();
  return <button onClick={openAsk} aria-label={guide === 'bato' ? 'Ask Bato a question' : 'Ask Awa a question'} className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white shadow-[0_0_0_1px_#E9DDB4] xl:hidden"><Awa size={38} still /><span className="absolute -bottom-0.5 -left-1 flex h-[18px] w-[18px] items-center justify-center rounded-full bg-white text-[#A8861B] shadow-[0_0_0_1px_#E9DDB4]"><MessageCircle size={10} strokeWidth={2.4} /></span></button>;
}
