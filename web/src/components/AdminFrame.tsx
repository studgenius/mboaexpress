// What every page of the team has: one search for everything (Ctrl K), the way through long pages, the file of a person.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CornerDownLeft, FileText, Loader2, Search, Shield, Siren, UserRound } from 'lucide-react';
import { CaseDesk, useCase } from '@/components/CaseFile';
import { getNavItems } from '@/components/Sidebar';
import { translate } from '@/i18n';
import { nameOf, type Kind } from '@/lib/case';
import { job } from '@/lib/jobs';

export function AdminFrame({ view, children }: { view: string; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  return <CaseDesk><div ref={box} className="adm"><PageWay key={view} box={box} />{children}</div></CaseDesk>;
}

/** On a long page, the names of its parts stay at hand. They are read from the page itself. */
function PageWay({ box }: { box: React.RefObject<HTMLDivElement | null> }) {
  const [parts, setParts] = useState<{ t: string; el: HTMLElement }[]>([]), [on, setOn] = useState(0), bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = box.current; if (!root) return;
    let timer = 0;
    const read = () => {
      const seen = new Set<string>(), next = [...root.querySelectorAll<HTMLElement>('[data-card], section > div h2, .adm > h2, .adm h2')].flatMap((el) => {
        if (el.closest('[role=dialog]') || el.matches('[data-page-title]') || (el.matches('[data-card]') && el.parentElement?.closest('[data-card]')) || !el.offsetHeight) return [];
        const h = el.matches('h2') ? el : el.querySelector<HTMLElement>('h2, h3, p.font-semibold'), t = h?.textContent?.trim() ?? '';
        if (!t || t.length > 44 || /\d{3}|FCFA/.test(t) || seen.has(t) || h?.closest('button, a, li, header')) return [];
        seen.add(t); return [{ t, el: h as HTMLElement }];
      });
      setParts((old) => (old.length === next.length && old.every((o, i) => o.t === next[i].t && o.el === next[i].el) ? old : next));
    };
    const watch = new MutationObserver(() => { window.clearTimeout(timer); timer = window.setTimeout(read, 250); }); watch.observe(root, { childList: true, subtree: true }); read();
    return () => { watch.disconnect(); window.clearTimeout(timer); };
  }, [box]);
  const tall = parts.length >= 5 && (box.current?.offsetHeight ?? 0) > 1500;
  // The part that was tapped stays lit until the person scrolls: the last parts of a page cannot reach the top,
  // and on a computer several stand on the same line.
  const held = useRef(''), now = useRef(parts); now.current = parts;
  const under = () => { const nav = bar.current?.parentElement; return nav ? (parseFloat(getComputedStyle(nav).top) || 0) + nav.offsetHeight + 20 : 140; };
  useEffect(() => {
    if (!tall) return;
    const move = () => {
      const tapped = parts.findIndex((p) => p.t === held.current);
      if (tapped >= 0) { setOn(tapped); return; }
      let k = 0; const line = under() + 30; parts.forEach((p, i) => { if (p.el.getBoundingClientRect().top < line) k = i; });
      if (window.scrollY > 0 && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) k = parts.length - 1;
      setOn(k);
    };
    const free = (e: Event) => { if (e.type !== 'pointerdown' || e.target === document.documentElement) held.current = ''; };
    const by = ['wheel', 'touchmove', 'keydown', 'pointerdown'] as const;
    move(); window.addEventListener('scroll', move, { passive: true }); by.forEach((n) => window.addEventListener(n, free, { passive: true }));
    return () => { window.removeEventListener('scroll', move); by.forEach((n) => window.removeEventListener(n, free)); };
  }, [parts, tall]);
  const go = (i: number) => {
    const t = parts[i].t; held.current = t; setOn(i);
    const aim = (again: boolean) => {
      const el = now.current.find((p) => p.t === t)?.el; if (!el || held.current !== t) return;
      const off = el.getBoundingClientRect().top - under(), end = document.documentElement.scrollHeight - window.innerHeight - window.scrollY;
      if (!again || (Math.abs(off) > 24 && (off < 0 || end > 4))) window.scrollTo({ top: off + window.scrollY, behavior: 'smooth' });
    };
    aim(false);
    // Figures that arrive during the way push the page: aim once more. The part then glows for a moment.
    window.setTimeout(() => aim(true), 750);
    (parts[i].el.closest('[data-card], section') as HTMLElement | null)?.animate?.([{ outline: '3px solid rgba(4,120,87,.45)', outlineOffset: '3px' }, { outline: '3px solid rgba(4,120,87,0)', outlineOffset: '3px' }], { duration: 1600, easing: 'ease-in' });
  };
  useEffect(() => { const b = bar.current?.children[on] as HTMLElement | undefined; if (b && bar.current) bar.current.scrollTo({ left: b.offsetLeft - 40, behavior: 'smooth' }); }, [on]);
  if (!tall) return null;
  return <nav aria-label="On this page" className="sticky top-[calc(env(safe-area-inset-top)+60px)] z-30 -mx-4 mb-4 bg-[#F8FAFC]/90 px-4 py-2 backdrop-blur sm:top-0 sm:mx-0 sm:px-0"><div ref={bar} className="relative flex gap-1 overflow-x-auto">{parts.map((p, i) => <button key={p.t} onClick={() => go(i)} aria-current={i === on || undefined} className={`min-h-[40px] shrink-0 whitespace-nowrap rounded-full px-3.5 text-[13px] font-semibold transition ${i === on ? 'bg-[#0B1A15] text-white' : 'text-[#5B6B82] hover:bg-white'}`}><span data-part>{p.t}</span></button>)}</div></nav>;
}

interface Hit { kind: 'person' | 'complaint' | 'sos' | 'event'; id: string; title: string; sub: string; more: string | null }
const plainWords = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const ICON = { person: UserRound, complaint: AlertCircle, sos: Siren, event: Shield }, WHAT = { person: 'Person', complaint: 'Complaint', sos: 'SOS alert', event: 'Incident' }, ROLE: Record<string, string> = { customer: 'Passenger', driver: 'Driver', business: 'Business', owner: 'Owner', partner: 'Partner' };

export function AdminFind({ onGo }: { onGo: (view: string) => void }) {
  const [open, setOpen] = useState(false);
  useEffect(() => { const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setOpen((o) => !o); } }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, []);
  return <><button onClick={() => setOpen(true)} aria-label="Search everything" className="flex h-11 items-center gap-2 rounded-xl border border-[#E2E8F0] px-3 text-[#334155] hover:bg-[#F8FAFC]"><Search size={18} /><span className="hidden text-sm text-[#5B6B82] xl:inline">Search everything</span><kbd translate="no" className="hidden rounded-md bg-[#F1F5F9] px-1.5 py-0.5 text-[11px] font-semibold text-[#5B6B82] xl:inline">Ctrl K</kbd></button>{open && <CaseDesk><Finder onClose={() => setOpen(false)} onGo={onGo} /></CaseDesk>}</>;
}
function Finder({ onClose, onGo }: { onClose: () => void; onGo: (v: string) => void }) {
  const openCase = useCase(), [q, setQ] = useState(''), [hits, setHits] = useState<Hit[]>([]), [busy, setBusy] = useState(false), [at, setAt] = useState(0), last = useRef(0), list = useRef<HTMLDivElement>(null), [bad, setBad] = useState('');
  const pages = useMemo(() => { const { primary, secondary } = getNavItems('admin'); return [...primary, ...secondary]; }, []);
  const found = useMemo(() => { const w = plainWords(q.trim()); return w ? pages.filter((p) => plainWords(`${p.label} ${translate(p.label)}`).includes(w)).slice(0, 6) : pages.slice(0, 6); }, [q, pages]);
  useEffect(() => {
    setAt(0); const mine = ++last.current; if (q.trim().length < 2) { setHits([]); setBusy(false); return; }
    setBusy(true); const t = window.setTimeout(() => { job<Hit[]>('admin_find', { p_q: q.trim() }).then((h) => { if (mine === last.current) { setHits(h); setBad(''); setBusy(false); } }, (e: Error) => { if (mine === last.current) { setBad(e.message); setBusy(false); } }); }, 220);
    return () => window.clearTimeout(t);
  }, [q]);
  const rows = [...hits.map((h) => ({ key: h.kind + h.id, go: () => openCase(h.kind as Kind, h.id) })), ...found.map((p) => ({ key: p.id, go: () => { onGo(p.id); onClose(); } }))];
  const key = useCallback((e: React.KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = Math.max(0, Math.min(rows.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1))); setAt(n); list.current?.querySelectorAll('button')[n]?.scrollIntoView({ block: 'nearest' }); } else if (e.key === 'Enter') { e.preventDefault(); rows[at]?.go(); } }, [rows, at, onClose]);
  const line = (i: number) => `flex min-h-[56px] w-full items-center gap-3 rounded-2xl px-3 text-left ${i === at ? 'bg-white/10' : ''}`;
  return (
    <div className="fixed inset-0 z-[1090] flex items-start justify-center bg-[#06120D]/60 px-3 pt-[max(14px,env(safe-area-inset-top))] backdrop-blur-sm sm:pt-[12vh]" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Search everything" onClick={(e) => e.stopPropagation()} onKeyDown={key} className="obs flex max-h-[82dvh] w-full max-w-xl flex-col overflow-hidden rounded-3xl shadow-2xl">
        <label className="flex items-center gap-3 border-b border-white/10 px-5"><Search size={19} className="shrink-0 text-[#E9C46A]" /><input autoFocus value={q} onChange={(e) => setQ(e.target.value.slice(0, 60))} placeholder="A name, a plate, a phone, a page…" aria-label="A name, a plate, a phone, a page…" className="find-input min-h-[60px] w-full bg-transparent text-base text-white outline-none placeholder:text-[#8FA79C]" />{busy && <Loader2 size={17} className="animate-spin text-[#9FB5AB]" />}</label>
        <div ref={list} className="overflow-y-auto p-2.5">
          {bad && <p role="alert" className="px-3 py-2 text-[13px] text-[#F0A98C]">{bad}</p>}
          {hits.length > 0 && <p className="px-3 pb-1 pt-2 text-xs font-semibold text-[#9FB5AB]">People and incidents</p>}
          {hits.map((h, i) => { const I = ICON[h.kind]; return <button key={h.kind + h.id} onMouseEnter={() => setAt(i)} onClick={() => openCase(h.kind as Kind, h.id)} className={line(i)}><span className="obs-glass flex h-10 w-10 shrink-0 items-center justify-center rounded-full"><I size={17} /></span><span className="min-w-0 flex-1"><b className="block truncate text-sm font-semibold">{h.kind === 'event' ? nameOf(h.title) : <span translate="no">{h.title}</span>}</b><span className="block truncate text-xs text-[#C7D6CE]"><span>{h.kind === 'person' ? ROLE[h.sub] ?? h.sub : WHAT[h.kind]}</span>{h.more && <> · <span>{h.more}</span></>}</span></span></button>; })}
          {found.length > 0 && <p className="px-3 pb-1 pt-2 text-xs font-semibold text-[#9FB5AB]">Pages</p>}
          {found.map((p, k) => { const i = hits.length + k, I = p.icon ?? FileText; return <button key={p.id} onMouseEnter={() => setAt(i)} onClick={() => { onGo(p.id); onClose(); }} className={line(i)}><span className="flex h-10 w-10 shrink-0 items-center justify-center text-[#E9C46A]"><I size={18} /></span><span className="flex-1 text-sm font-semibold">{p.label}</span>{i === at && <CornerDownLeft size={15} className="hidden text-[#9FB5AB] sm:block" />}</button>; })}
          {!rows.length && !busy && <p className="px-4 py-8 text-center text-sm text-[#C7D6CE]">Nothing found. Try fewer letters.</p>}
        </div>
      </div>
    </div>
  );
}
