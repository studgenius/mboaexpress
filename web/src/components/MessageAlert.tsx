// A small alert when a message arrives while another page is open.
import { useEffect, useRef, useState } from 'react';
import { MessageSquare, X } from 'lucide-react';

export function MessageAlert({ unread, hidden, onOpen }: { unread: number; hidden: boolean; onOpen: () => void }) {
  const before = useRef<number | null>(null);
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (before.current !== null && unread > before.current && !hidden) setShow(true);
    if (unread === 0 || hidden) setShow(false);
    before.current = unread;
  }, [unread, hidden]);
  if (!show) return null;
  return (
    <div role="status" className="fixed inset-x-3 top-[calc(env(safe-area-inset-top)+68px)] z-[1090] mx-auto flex max-w-sm items-center gap-1 rounded-2xl bg-[#0F172A] p-1.5 text-white shadow-2xl">
      <button onClick={() => { setShow(false); onOpen(); }} className="flex min-h-[44px] min-w-0 flex-1 items-center gap-3 px-2.5 text-left"><MessageSquare size={18} className="shrink-0 text-[#FACC15]" /><span className="flex-1 text-sm font-semibold">New message</span><span className="rounded-lg bg-white/15 px-3 py-1.5 text-xs font-semibold">Read</span></button>
      <button onClick={() => setShow(false)} aria-label="Close" className="flex h-11 w-11 shrink-0 items-center justify-center text-white/70"><X size={16} /></button>
    </div>
  );
}
