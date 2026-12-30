// The control room: what needs a hand now, the city, then everything there is to understand.
import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CarFront, ChevronRight, Radio, Route, ShoppingBasket, Siren, TrendingUp, Users } from 'lucide-react';
import { AppFaults } from '@/components/AppFaults';
import { ControlMap, useLive, type Live } from '@/components/ControlMap';
import { Observatory } from '@/components/Observatory';
import { say } from '@/lib/cube-sets';
import { formatXaf } from '@/lib/utils';

/** What changed since the last look, told as it happens. */
function usePulse(live: Live | null) {
  const last = useRef<Live | null>(null), [news, setNews] = useState<{ id: string; at: Date; kind: 'new' | 'go' | 'end' | 'on'; name: string; what: string }[]>([]);
  useEffect(() => {
    if (!live) return; const was = last.current; last.current = live; if (!was) return;
    const add: typeof news = [], at = new Date(), old = new Map(was.trips.map((t) => [t.id, t]));
    for (const t of live.trips) { const o = old.get(t.id), name = `${t.from} → ${t.to}`; if (!o) add.push({ id: `n${t.id}`, at, kind: 'new', name, what: say('service', t.service) }); else if (o.status === 'searching' && t.status !== 'searching') add.push({ id: `g${t.id}`, at, kind: 'go', name, what: 'A driver accepted' }); }
    for (const o of was.trips) if (!live.trips.some((t) => t.id === o.id)) add.push({ id: `e${o.id}`, at, kind: 'end', name: `${o.from} → ${o.to}`, what: 'Trip closed' });
    for (const d of live.drivers) if (!was.drivers.some((x) => x.id === d.id)) add.push({ id: `d${d.id}${at.getTime()}`, at, kind: 'on', name: d.name, what: 'Driver online' });
    if (add.length) setNews((n) => [...add, ...n].slice(0, 6));
  }, [live]);
  return news;
}

export function AdminHome({ onNavigate }: { onNavigate: (v: string) => void }) {
  const { live, failed } = useLive(), news = usePulse(live);
  const waiting = live?.trips.filter((t) => t.status === 'searching') ?? [], long = waiting.filter((t) => t.min >= 5).length, free = live?.drivers.filter((d) => d.state === 'free').length ?? 0;
  const todo = live ? [
    ...(live.sos ? [{ k: 'asos', Icon: Siren, title: live.sos === 1 ? '1 SOS is open' : `${live.sos} SOS are open`, sub: 'Call the person now', hot: true }] : []),
    ...(long ? [{ k: 'atrips', Icon: Route, title: long === 1 ? '1 person waits for more than 5 minutes' : `${long} people wait for more than 5 minutes`, sub: 'No driver has accepted yet', hot: true }] : []),
    ...(live.complaints ? [{ k: 'acomplaints', Icon: AlertTriangle, title: live.complaints === 1 ? '1 complaint to answer' : `${live.complaints} complaints to answer`, sub: 'Oldest first', hot: false }] : []),
    ...(live.errands ? [{ k: 'aerrands', Icon: ShoppingBasket, title: live.errands === 1 ? '1 errand under way' : `${live.errands} errands under way`, sub: 'Baskets, gas, moves, shop orders', hot: false }] : []),
  ] : [];
  const tiles = [{ k: 'atrips', label: 'Requests today', v: live?.today.asked, Icon: Route }, { k: 'atrips', label: 'Fares today', v: live ? formatXaf(live.today.fare) : undefined, Icon: TrendingUp }, { k: 'adrivers', label: 'Drivers online', v: live?.drivers.length, Icon: CarFront, sub: live ? `${free} free` : '' }, { k: 'apassengers', label: 'People waiting', v: live ? waiting.length : undefined, Icon: Users }];
  return (
    <>
      <section className="obs relative mb-6 overflow-hidden rounded-[28px] p-3 sm:p-5">
        <div className="flex items-center justify-between gap-3 px-1"><h1 className="font-display text-xl font-semibold sm:text-2xl">Control room</h1>
          <p className={`flex items-center gap-1.5 text-xs font-semibold ${failed ? 'text-[#FDA58A]' : 'text-[#6EE7B7]'}`}><Radio size={14} className={failed ? '' : 'animate-pulse'} /><span>{failed ? 'Connection lost' : 'Live'}</span>{live && <span translate="no" className="font-normal text-[#A9BDB3]">{new Date(live.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>}</p></div>
        <div className="mt-3 grid grid-cols-2 gap-2 lg:grid-cols-4">{tiles.map((t) => <button key={t.label} type="button" onClick={() => onNavigate(t.k)} className="obs-glass rounded-2xl px-4 py-3 text-left hover:bg-white/10"><span className="flex items-center justify-between text-xs text-[#B9CBC2]"><span>{t.label}</span><t.Icon size={15} className="text-[#E9C46A]" /></span><span translate="no" className="mt-0.5 block whitespace-nowrap font-display text-[min(22px,5vw)] font-bold tabular-nums">{t.v ?? '–'}</span><span className="block min-h-[16px] text-[11px] text-[#6EE7B7]">{t.sub}</span></button>)}</div>
        {live && <ul className="mt-2 grid gap-2 md:grid-cols-2">{todo.length === 0 ? <li className="obs-glass rounded-2xl px-4 py-3 text-[13px] text-[#C9D8D0] md:col-span-2">Nothing waits for you right now.</li> : todo.map((t) => <li key={t.k + t.title}><button type="button" onClick={() => onNavigate(t.k)} className={`flex min-h-[56px] w-full items-center gap-3 rounded-2xl px-4 py-2 text-left ring-1 ${t.hot ? 'bg-[#F0845C]/20 ring-[#F0845C]/45' : 'bg-white/[0.06] ring-white/10'}`}><t.Icon size={19} className={`shrink-0 ${t.hot ? 'text-[#FDA58A]' : 'text-[#E9C46A]'}`} /><span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{t.title}</span><span className="block text-xs text-[#A9BDB3]">{t.sub}</span></span><ChevronRight size={17} className="shrink-0 text-[#A9BDB3]" /></button></li>)}</ul>}
        <div className="mt-3"><ControlMap live={live} /></div>
        {news.length > 0 && <ul className="mt-3 space-y-1 border-t border-white/10 pt-3">{news.map((n) => <li key={n.id} className="obs-in flex items-center gap-2.5 px-1 text-xs"><i className={`h-2 w-2 shrink-0 rounded-full ${n.kind === 'new' ? 'bg-[#F0845C]' : n.kind === 'go' ? 'bg-[#4B8BF4]' : n.kind === 'on' ? 'bg-[#34D399]' : 'bg-[#8FA79C]'}`} /><span translate="no" className="shrink-0 tabular-nums text-[#8FA79C]">{n.at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span><span translate="no" className="min-w-0 truncate font-semibold">{n.name}</span><span className="shrink-0 text-[#A9BDB3]">{n.what}</span></li>)}</ul>}
      </section>
      <Observatory sets={['trips', 'people', 'errands', 'money', 'shops', 'reviews', 'complaints', 'security']} />
      <AppFaults />
    </>
  );
}
