// The pages opened, in the phone's own history: the back gesture of Safari and Chrome, the
// Android button and our swipe all go to the page before, and forward again.
import { useCallback, useEffect, useRef, useState } from 'react';

let returned = false;
/** This page was reached by going back or forward, not by a link. */
export const cameBack = () => returned;
interface Entry { mbx: string; n: number }
const entry = (x: unknown): Entry | null => (x && typeof x === 'object' && typeof (x as Entry).mbx === 'string' ? x as Entry : null);

export function useViewHistory(first: string) {
  const [view, setView] = useState(first);
  const [at, setAt] = useState({ n: 0, top: 0 });
  const now = useRef({ view: first, n: 0, top: 0 });
  useEffect(() => {
    window.history.replaceState({ mbx: now.current.view, n: 0 } satisfies Entry, '', window.location.search.includes('open=') ? '/' : undefined);
    const onPop = (e: PopStateEvent) => {
      const x = entry(e.state);
      if (!x) return;
      returned = true;
      now.current = { ...now.current, view: x.mbx, n: x.n, top: Math.max(now.current.top, x.n) };
      setAt({ n: x.n, top: now.current.top }); setView(x.mbx);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const go = useCallback((next: string | ((v: string) => string)) => {
    const v = typeof next === 'function' ? next(now.current.view) : next;
    if (v === now.current.view) return;
    returned = false;
    const n = now.current.n + 1;
    now.current = { view: v, n, top: n };
    window.history.pushState({ mbx: v, n } satisfies Entry, '');
    setAt({ n, top: n }); setView(v); window.scrollTo({ top: 0 });
  }, []);
  const back = useCallback(() => { if (now.current.n > 0) window.history.back(); else go('home'); }, [go]);
  const forward = useCallback(() => { if (now.current.n < now.current.top) window.history.forward(); }, []);
  return { view, go, back, forward, canBack: at.n > 0 || view !== 'home', canForward: at.n < at.top };
}
