// One finger across the page on a phone: to the right goes back, to the left goes forward
// again. The edges are left to the phone's own gesture; lists that slide, maps, fields and
// open sheets keep their own movements.
import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

const EDGE = 28, FAR = 84;
function busy(el: Element | null): boolean {
  if (!el || el.closest('input, textarea, select, .mbx-map, .leaflet-container, [role="dialog"], [role="slider"], [data-noswipe]') || document.querySelector('[aria-modal="true"]')) return true;
  for (let x: Element | null = el; x && x !== document.body; x = x.parentElement) {
    if (x.scrollWidth > x.clientWidth + 4 && /auto|scroll/.test(getComputedStyle(x).overflowX)) return true;
  }
  return false;
}
export function SwipePages({ canBack, canForward, onBack, onForward }: { canBack: boolean; canForward: boolean; onBack: () => void; onForward: () => void }) {
  const [pull, setPull] = useState(0);
  const now = useRef({ canBack, canForward, onBack, onForward });
  now.current = { canBack, canForward, onBack, onForward };
  useEffect(() => {
    let from: { x: number; y: number; at: number } | null = null, dx = 0;
    const stop = () => { from = null; dx = 0; setPull(0); };
    const start = (e: TouchEvent) => {
      const t = e.touches[0];
      if (e.touches.length !== 1 || window.innerWidth >= 1024 || t.clientX < EDGE || t.clientX > window.innerWidth - EDGE || busy(e.target as Element | null)) { stop(); return; }
      from = { x: t.clientX, y: t.clientY, at: Date.now() }; dx = 0;
    };
    const move = (e: TouchEvent) => {
      if (!from) return;
      const t = e.touches[0], dy = Math.abs(t.clientY - from.y);
      dx = t.clientX - from.x;
      // Reading up and down is never a page turn.
      if (e.touches.length !== 1 || dy > 40 || (dy > 14 && dy > Math.abs(dx))) { stop(); return; }
      if (Math.abs(dx) > 24) setPull(dx > 0 ? (now.current.canBack ? dx : 0) : now.current.canForward ? dx : 0);
    };
    const end = () => {
      const d = dx, quick = from && Date.now() - from.at < 900;
      stop();
      if (!quick || Math.abs(d) < FAR) return;
      if (d > 0 && now.current.canBack) now.current.onBack(); else if (d < 0 && now.current.canForward) now.current.onForward();
    };
    const o = { passive: true } as const;
    document.addEventListener('touchstart', start, o); document.addEventListener('touchmove', move, o); document.addEventListener('touchend', end, o); document.addEventListener('touchcancel', stop, o);
    return () => { document.removeEventListener('touchstart', start); document.removeEventListener('touchmove', move); document.removeEventListener('touchend', end); document.removeEventListener('touchcancel', stop); };
  }, []);
  if (!pull) return null;
  const ready = Math.abs(pull) >= FAR, Icon = pull > 0 ? ChevronLeft : ChevronRight;
  return <span aria-hidden="true" className={`pointer-events-none fixed top-1/2 z-[1060] flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full shadow-card transition-colors ${pull > 0 ? 'left-2' : 'right-2'} ${ready ? 'bg-[#047857] text-white' : 'bg-white text-[#047857]'}`} style={{ opacity: Math.min(1, Math.abs(pull) / FAR) }}><Icon size={22} /></span>;
}
