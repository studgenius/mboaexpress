// Messages: write to the driver, courier or customer of a trip or a delivery.
// Not for our team (Help & support) and not a general chat.
import { useCallback, useEffect, useState } from 'react';
import { CarFront, LifeBuoy, MessageSquare, ShoppingBasket } from 'lucide-react';
import { Card, PageHeader, Spinner } from '@/components/ui';
import { MessageThread, personName } from '@/components/MessageThread';
import { useAuth } from '@/lib/auth';
import { pollMs } from '@/lib/connectivity';
import { formatRelative } from '@/lib/utils';
import { usePlannedTrips, whenText } from '@/lib/planned';
import { isOurs, loadConversations, onMessagesChanged, plain, type Conversation } from '@/lib/messages';

const key = (c: Conversation) => `${c.kind}:${c.id}`;

export function MessagesPage({ onNavigate }: { onNavigate: (v: string) => void }) {
  const { profile } = useAuth();
  const driver = profile?.role === 'driver';
  const [list, setList] = useState<Conversation[] | null>(null);
  const [failed, setFailed] = useState(false);
  const booked = usePlannedTrips(profile?.id).list;
  const [picked, setPicked] = useState<string | null>(null);
  const load = useCallback(() => loadConversations().then((l) => { setList(l); setFailed(false); }).catch(() => setFailed(true)), []);
  useEffect(() => {
    void load();
    const off = onMessagesChanged(() => void load());
    const t = window.setInterval(() => void load(), pollMs(20_000));
    return () => { off(); window.clearInterval(t); };
  }, [load]);
  // One conversation waiting: open it straight away. On a wide screen, the first one is shown.
  useEffect(() => { if (list && picked === null) { const u = list.filter((c) => c.unread > 0 && c.open); if (u.length === 1) setPicked(key(u[0])); else if (list[0]?.open && window.innerWidth >= 1024) setPicked(key(list[0])); } }, [list, picked]);

  if (!list && !failed) return <Spinner />;
  // Booked by phone, finished, nothing written: nothing to show.
  const all = (list ?? []).filter((c) => !(c.by_phone && c.closes_at && !c.open && (!c.last || c.last_auto)));
  const chosen = all.find((c) => key(c) === picked) ?? null;
  // Booked for another day: not "in progress", and the date matters more than when it was booked.
  const day = (c: Conversation) => (c.kind === 'ride' && c.status === 'accepted' ? booked.find((b) => b.id === c.id)?.at : undefined);
  const groups = [
    { title: 'In progress', items: all.filter((c) => !day(c) && (c.open && !c.closes_at || c.by_phone && !c.closes_at && c.status !== 'cancelled')) },
    { title: 'Booked ahead', items: all.filter((c) => day(c)).sort((a, b) => Date.parse(day(a)!) - Date.parse(day(b)!)) },
    { title: 'Just finished', items: all.filter((c) => c.open && c.closes_at) },
  ];
  const shown = new Set(groups.flatMap((g) => g.items.map(key)));
  groups.push({ title: 'Closed conversations', items: all.filter((c) => !shown.has(key(c))) });

  return (
    <>
      <div className={chosen ? 'hidden lg:block' : ''}><PageHeader title="Messages" subtitle={driver ? 'Write to the customer of a trip or an errand, from the moment you accept until a day after.' : 'Write to your driver or courier, from the moment they accept until a day after.'} /></div>
      {failed && <button onClick={() => void load()} className="mb-4 w-full rounded-xl bg-[#FEF2F2] px-4 py-3 text-sm font-semibold text-[#B91C1C]">No connection. Tap to try again.</button>}
      {all.length === 0 ? (
        <Card className="mx-auto max-w-2xl p-6 text-center">
          <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#ECFDF5] text-[#047857]"><MessageSquare size={22} /></span>
          <p className="mt-3 text-base font-semibold">No conversations yet</p>
          <p className="mt-1 text-sm text-[#5B6B82]">{driver ? 'A conversation opens by itself when you accept a trip or an errand.' : 'A conversation opens by itself when a driver or a courier accepts your request.'}</p>
          <button onClick={() => onNavigate(driver ? 'home' : 'book')} className="mt-5 w-full rounded-xl bg-[#0F172A] py-3 text-sm font-semibold text-white hover:bg-[#1E293B] sm:w-auto sm:px-8">{driver ? 'See requests' : 'Book a ride'}</button>
        </Card>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
          <Card className={`overflow-hidden lg:h-[70vh] lg:overflow-y-auto ${chosen ? 'hidden lg:block' : ''}`}>
            {groups.filter((g) => g.items.length).map((g) => (
              <div key={g.title}>
                <p className="bg-[#F8FAFC] px-4 py-2 text-[12px] font-semibold uppercase tracking-wide text-[#5B6B82]">{g.title}</p>
                <div className="divide-y divide-[#F1F5F9]">{g.items.map((c) => {
                  const Icon = c.kind === 'ride' ? CarFront : ShoppingBasket;
                  return (
                    <button key={key(c)} onClick={() => setPicked(key(c))} aria-current={picked === key(c) ? 'true' : undefined} className={`flex w-full items-center gap-3 px-4 py-3.5 text-left transition hover:bg-[#F8FAFC] ${picked === key(c) ? 'bg-[#ECFDF5]' : ''}`}>
                      <span className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#FACC15] text-sm font-bold text-[#0F172A]"><span translate="no">{personName(c).charAt(0).toUpperCase()}</span>
                        <span className="absolute -bottom-0.5 -right-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-[#0F172A] text-white ring-2 ring-white"><Icon size={11} /></span></span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-2"><span translate={c.name ? 'no' : undefined} className="truncate text-sm font-semibold">{personName(c)}</span><span translate={day(c) ? 'no' : undefined} className={`shrink-0 text-[12px] ${day(c) ? 'font-semibold text-[#7A5F0B]' : 'text-[#5B6B82]'}`}>{day(c) ? whenText(day(c)!) : formatRelative(c.last_at)}</span></span>
                        <span translate="no" className="block truncate text-[12px] text-[#5B6B82]">{c.title}</span>
                        <span className={`flex gap-1 text-xs ${c.unread ? 'font-semibold text-[#0F172A]' : 'text-[#5B6B82]'}`}>{c.last ? <>{c.last_mine && !c.last_auto && <span className="shrink-0">You:</span>}<span translate={isOurs({ body: c.last, automatic: c.last_auto }) ? undefined : 'no'} className="truncate">{plain(c.last)}</span></> : <span>No messages yet</span>}</span>
                      </span>
                      {c.unread > 0 && <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-[#F97316] px-1.5 text-[12px] font-bold text-white">{c.unread}</span>}
                    </button>
                  );
                })}</div>
              </div>
            ))}
          </Card>
          <Card className={`h-[calc(100dvh-190px)] min-h-[420px] overflow-hidden lg:h-[70vh] ${chosen ? '' : 'hidden lg:block'}`}>
            {chosen ? <MessageThread key={key(chosen)} c={chosen} onBack={() => setPicked('')} onReport={() => onNavigate('complaints')} />
              : <div className="flex h-full flex-col items-center justify-center p-6 text-center"><span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F8FAFC] text-[#5B6B82]"><MessageSquare size={22} /></span><p className="mt-3 text-sm font-semibold">Choose a conversation</p></div>}
          </Card>
        </div>
      )}
      {!chosen && <button onClick={() => onNavigate('support')} className="mx-auto mt-5 flex min-h-[44px] items-center gap-2 text-xs font-semibold text-[#047857]"><LifeBuoy size={15} /> A question for MboaExpress? Go to Help & support</button>}
    </>
  );
}
