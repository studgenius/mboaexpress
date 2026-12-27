// What follows the country and the person: suggestions on the home page, the
// answers of the country in Help & support, and the page of a closed service.
import { useState } from 'react';
import { ArrowRight, BusFront, CarFront, ChevronRight, Globe2, HeartHandshake, LifeBuoy, Lock, MapPin, MessageCircle, Package, ShieldCheck, ShoppingBasket, Store, Users, Wallet } from 'lucide-react';
import { Card, SectionHeader } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { choosePlace, countryName, say, serviceOpen, useContent, type Content, type Service } from '@/lib/place';

const ICON: Record<string, typeof CarFront> = { book: CarFront, coaches: BusFront, buses: BusFront, coride: Users, errands: ShoppingBasket, shops: Store, parcels: Package, wallet: Wallet, channels: MessageCircle, borders: Globe2, safety: ShieldCheck, support: LifeBuoy };
/** The service behind each page; pages without one are open everywhere. */
export const VIEW_SERVICE: Record<string, Service> = { visits: 'visits', dvisits: 'visits', airport: 'ride', send: 'delivery', market: 'errands', essentials: 'errands', moving: 'errands', meals: 'shops', bakery: 'shops', groceries: 'shops', pharmacy: 'shops', drinks: 'shops', coride: 'coride', corides: 'coride', create: 'coride', deluxe: 'deluxe', errands: 'errands', derrands: 'errands', shops: 'shops', partner: 'shops', parcels: 'parcels', coaches: 'coaches', buses: 'buses', mybus: 'buses' };
export const viewOpen = (c: Content | null, view: string): boolean => (view === 'book' || view === 'channels' ? (['ride', 'moto', 'intercity', 'delivery'] as Service[]).some((s) => serviceOpen(c, s)) : serviceOpen(c, VIEW_SERVICE[view]));

export function ForYou({ onNavigate }: { onNavigate: (v: string) => void }) {
  const { profile } = useAuth();
  const c = useContent(profile?.id);
  const cards = (c?.items ?? []).filter((i) => i.kind === 'card' && (!i.action || viewOpen(c, i.action))).slice(0, 3);
  if (cards.length === 0) return null;
  return (
    <section aria-label="For you" className="mb-7">
      <p className="mb-3 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#5B6B82]"><MapPin size={13} /> <span>For you</span> <span translate="no" className="font-semibold normal-case tracking-normal">· {c?.country.flag} {c && countryName(c.country)}</span></p>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {cards.map((i) => {
          const Icon = ICON[i.action ?? ''] ?? HeartHandshake;
          const inside = <><span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#FEF9C3] text-[#854D0E]"><Icon size={20} /></span><span className="min-w-0 flex-1"><span translate="no" className="block text-sm font-semibold text-[#0F172A]">{say(i.title)}</span><span translate="no" className="block text-xs text-[#475569]">{say(i.body)}</span></span></>;
          const box = 'flex w-full items-center gap-3 rounded-2xl border border-[#FDE68A] bg-[#FFFDF5] p-4 text-left';
          return i.action ? <button key={i.id} onClick={() => { onNavigate(i.action!); window.scrollTo({ top: 0 }); }} className={`${box} transition hover:-translate-y-0.5`}>{inside}<ChevronRight size={18} className="shrink-0 text-[#D4A72C]" /></button> : <div key={i.id} className={box}>{inside}</div>;
        })}
      </div>
    </section>
  );
}

/** The country shown, to change by hand. */
export function CountryChoice({ c }: { c: Content }) {
  const [busy, setBusy] = useState(false);
  if (c.countries.length < 2) return null;
  return (
    <label className="mb-5 flex flex-wrap items-center gap-3 rounded-2xl border border-[#E2E8F0] bg-white px-4 py-3">
      <span className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]"><MapPin size={16} className="text-[#047857]" /> Services and answers for</span>
      <select value={c.country.code} disabled={busy} onChange={async (e) => { setBusy(true); await choosePlace(e.target.value); setBusy(false); }} className="min-h-[44px] min-w-[170px] flex-1 rounded-xl border border-[#E2E8F0] bg-white px-3 text-base font-semibold sm:text-sm">
        {c.countries.map((k) => <option key={k.code} value={k.code} translate="no">{k.flag} {countryName(k)}</option>)}
      </select>
    </label>
  );
}
export function CountryAnswers({ c, onNavigate }: { c: Content; onNavigate?: (v: string) => void }) {
  const list = c.items.filter((i) => i.kind === 'faq');
  const [open, setOpen] = useState<string | null>(null);
  if (list.length === 0) return null;
  return (
    <Card>
      <SectionHeader title={`${c.country.flag ?? ''} ${countryName(c.country)}`.trim()} subtitle="Questions about this country" />
      <div className="divide-y divide-[#F1F5F9] border-t border-[#F1F5F9]">{list.map((i) => (
        <div key={i.id}>
          <button onClick={() => setOpen(open === i.id ? null : i.id)} aria-expanded={open === i.id} className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left sm:px-6"><span translate="no" className="text-sm font-semibold text-[#0F172A]">{say(i.title)}</span><ChevronRight size={16} className={`shrink-0 text-[#5B6B82] transition-transform ${open === i.id ? 'rotate-90' : ''}`} /></button>
          {open === i.id && <div className="px-5 pb-4 sm:px-6"><p translate="no" className="text-sm leading-relaxed text-[#475569]">{say(i.body)}</p>{i.action && onNavigate && viewOpen(c, i.action) && <button onClick={() => onNavigate(i.action!)} className="mt-2 flex min-h-[40px] items-center gap-1.5 text-xs font-semibold text-[#047857]">Open <ArrowRight size={14} /></button>}</div>}
        </div>
      ))}</div>
    </Card>
  );
}

export function ServiceClosed({ c, onNavigate }: { c: Content; onNavigate: (v: string) => void }) {
  return (
    <div className="mx-auto max-w-xl">
      <CountryChoice c={c} />
      <Card className="p-8 text-center">
        <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-[#F1F5F9] text-[#475569]"><Lock size={26} /></span>
        <h2 className="mt-4 font-display text-xl font-semibold text-[#0F172A]"><span>Not open here yet</span></h2>
        <p className="mt-1 text-sm font-semibold text-[#475569]" translate="no">{c.country.flag} {countryName(c.country)}</p>
        <p className="mt-3 text-sm text-[#475569]">Each service opens once the agreement with the authorities of the country is in place.</p>
        <button onClick={() => onNavigate('home')} className="mt-6 min-h-[50px] w-full rounded-xl bg-[#047857] text-sm font-semibold text-white">See what is open</button>
      </Card>
    </div>
  );
}
