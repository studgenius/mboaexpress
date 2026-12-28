// What the customer (or the person receiving) sees from order to delivery:
// the delivery slot, the steps, what is happening now, and for a shop order
// how long the shop keeps the goods before they go back on the shelves.
import { useEffect, useState, type ReactNode } from 'react';
import { BadgeCheck, CalendarClock, Check, ClipboardCheck, Home, Hourglass, PackageCheck, ShoppingBasket, Star, Store, Truck, UserCheck } from 'lucide-react';
import { LogoMark } from '@/components/Logo';
import type { ErrandKind, ErrandStatus } from '@/lib/errands';

export type TrackLang = 'en' | 'fr';
export interface TrackInfo {
  kind: ErrandKind; status: ErrandStatus; shopStatus?: string | null; shop?: string | null; courier?: string | null;
  slotFrom?: string | null; slotTo?: string | null; holdUntil?: string | null; atDoor?: boolean;
}
type StepKey = 'ordered' | 'preparing' | 'ready' | 'courier' | 'shopping' | 'ok' | 'way' | 'delivered';

const ICON: Record<StepKey, typeof Check> = { ordered: ClipboardCheck, preparing: Store, ready: PackageCheck, courier: UserCheck, shopping: ShoppingBasket, ok: BadgeCheck, way: Truck, delivered: Home };
const LABEL: Record<TrackLang, Record<StepKey, string>> = {
  en: { ordered: 'Ordered', preparing: 'Being prepared', ready: 'Ready at the shop', courier: 'Courier found', shopping: 'Shopping', ok: 'Your OK', way: 'On the way', delivered: 'Delivered' },
  fr: { ordered: 'Commandé', preparing: 'En préparation', ready: 'Prêt en boutique', courier: 'Livreur trouvé', shopping: 'Achats en cours', ok: 'Validation', way: 'En route', delivered: 'Livré' },
};

function stepsOf(t: TrackInfo): { steps: StepKey[]; now: number } {
  if (t.kind === 'vendor') {
    const now = t.status === 'delivered' ? 4 : t.status === 'delivering' ? 3 : t.shopStatus === 'ready' ? 2 : t.shopStatus === 'accepted' ? 1 : 0;
    return { steps: ['ordered', 'preparing', 'ready', 'way', 'delivered'], now };
  }
  if (t.kind === 'market') {
    const at: Partial<Record<ErrandStatus, number>> = { searching: 0, accepted: 1, shopping: 2, awaiting_approval: 3, approved: 3, delivering: 4, delivered: 5 };
    return { steps: ['ordered', 'courier', 'shopping', 'ok', 'way', 'delivered'], now: at[t.status] ?? 0 };
  }
  const at: Partial<Record<ErrandStatus, number>> = { searching: 0, accepted: 1, delivering: 2, delivered: 3 };
  return { steps: ['ordered', 'courier', 'way', 'delivered'], now: at[t.status] ?? 0 };
}

/** The current time, refreshed often enough for a countdown in minutes. */
export function useNow(active = true, every = 15_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = window.setInterval(() => setNow(Date.now()), every);
    return () => window.clearInterval(t);
  }, [active, every]);
  return now;
}

export const clock = (iso: string, lang: TrackLang = 'en') => new Date(iso).toLocaleTimeString(lang === 'fr' ? 'fr-FR' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
const dayLabel = (iso: string, lang: TrackLang) => {
  const d = new Date(iso), today = new Date();
  if (d.toDateString() === today.toDateString()) return lang === 'fr' ? 'Aujourd’hui' : 'Today';
  const s = d.toLocaleDateString(lang === 'fr' ? 'fr-FR' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  return s.charAt(0).toUpperCase() + s.slice(1);
};

function message(t: TrackInfo, lang: TrackLang): string {
  const fr = lang === 'fr';
  const who = t.courier ?? (fr ? 'Le livreur' : 'Your courier');
  const shop = t.shop ?? (fr ? 'la boutique' : 'the shop');
  if (t.status === 'delivered') return fr ? 'Commande livrée. Merci !' : 'Delivered. Thank you!';
  if (t.atDoor) return fr ? `${who} est à la porte.` : `${who} is at the door.`;
  if (t.status === 'delivering') return fr ? `${who} est en route vers vous.` : `${who} is on the way to you.`;
  if (t.kind === 'vendor' && t.shopStatus === 'pending') return fr ? `Nous attendons la réponse de ${shop}.` : `Waiting for ${shop} to accept the order.`;
  if (t.status === 'searching') return fr ? 'Nous cherchons un livreur disponible. Vous serez prévenu dès qu’il est en route.' : 'We are looking for an available courier. We will tell you as soon as one is on the way.';
  if (t.kind === 'vendor') return t.shopStatus === 'ready' ? (fr ? `${who} va récupérer la commande chez ${shop}.` : `${who} is going to collect your order at ${shop}.`)
    : (fr ? `${who} a accepté. ${shop} prépare la commande.` : `${who} has accepted. ${shop} is preparing the order.`);
  if (t.status === 'shopping') return fr ? `${who} fait les achats.` : `${who} is shopping for you.`;
  if (t.status === 'awaiting_approval') return fr ? 'Les prix attendent une validation.' : 'Check the photos and prices, then give your OK.';
  if (t.status === 'approved') return fr ? `${who} paie et se met en route.` : `${who} is paying and will set off.`;
  return fr ? `${who} a accepté votre demande.` : `${who} has accepted your request.`;
}

/** "The shop keeps it until 14:35 (12 min left)". Red in the last 10 minutes. */
export function HoldNotice({ until, now, children }: { until: string; now: number; children: (left: number) => ReactNode }) {
  const left = Math.max(0, Math.ceil((new Date(until).getTime() - now) / 60_000));
  return (
    <p className={`flex items-start gap-2 rounded-xl px-3 py-2.5 text-xs font-medium ${left <= 10 ? 'bg-[#FEF2F2] text-[#991B1B]' : 'bg-[#FFFBEB] text-[#92400E]'}`}>
      <Hourglass size={14} className="mt-0.5 shrink-0" /><span>{children(left)}</span>
    </p>
  );
}

export function OrderTracker({ info: t, lang = 'en' }: { info: TrackInfo; lang?: TrackLang }) {
  const live = !['delivered', 'cancelled'].includes(t.status);
  const now = useNow(live);
  const fr = lang === 'fr';
  if (t.status === 'cancelled') return null;
  const { steps, now: at } = stepsOf(t);
  const late = live && t.slotTo ? now > new Date(t.slotTo).getTime() : false;
  const searching = t.status === 'searching' && !(t.kind === 'vendor' && t.shopStatus === 'pending');
  return (
    <section className="mb-4 space-y-3" aria-label={fr ? 'Suivi de la commande' : 'Order progress'}>
      {live && t.slotFrom && t.slotTo && (
        <div className="flex items-center gap-3 rounded-2xl border border-[#E2E8F0] p-3.5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#047857]"><CalendarClock size={20} /></span>
          <div className="min-w-0">
            <p className="text-xs text-[#5B6B82]">{fr ? 'Livraison prévue' : 'Expected delivery'} · {dayLabel(t.slotFrom, lang)}</p>
            <p className="font-display text-lg font-bold text-[#0F172A]">{clock(t.slotFrom, lang)} – {clock(t.slotTo, lang)}</p>
            {late && <p className="text-xs font-semibold text-[#B45309]">{fr ? 'Un peu plus long que prévu, la commande est toujours en cours.' : 'Taking a little longer than planned. Your order is still under way.'}</p>}
          </div>
        </div>
      )}
      <div className="rounded-2xl border border-[#E2E8F0] p-4">
        <ol className="flex items-center">
          {steps.map((s, i) => {
            const Icon = i < at ? Check : ICON[s];
            const state = i === at ? (fr ? 'en cours' : 'current') : i < at ? (fr ? 'fait' : 'done') : (fr ? 'à venir' : 'to come');
            return (
              <li key={s} aria-current={i === at ? 'step' : undefined} className={`flex items-center ${i > 0 ? 'flex-1' : ''}`}>
                {i > 0 && <span className={`h-0.5 flex-1 ${i <= at ? 'bg-[#047857]' : 'bg-[#E6E1D3]'}`} />}
                <span className={`mx-1 flex shrink-0 rotate-45 items-center justify-center ${i === at ? 'h-9 w-9 rounded-[11px] bg-[#C9A227] text-white shadow-[0_0_0_4px_#F7EFD3]' : i < at ? 'h-6 w-6 rounded-[7px] bg-[#047857] text-white' : 'h-6 w-6 rounded-[7px] border-2 border-[#D9D2BF] bg-white text-[#5B6B82]'}`}><Icon size={i === at ? 18 : 12} aria-hidden className="-rotate-45" /></span>
                <span className="sr-only">{LABEL[lang][s]} ({state})</span>
              </li>
            );
          })}
        </ol>
        <p className="mt-3 text-sm font-bold text-[#047857]">{LABEL[lang][steps[at]]}</p>
        <p role="status" aria-live="polite" className="mt-0.5 flex items-center gap-3 text-sm text-[#334155]">{searching && <LogoMark size={40} mode="loop" title="" />}<span>{message(t, lang)}</span></p>
      </div>
      {live && t.holdUntil && (
        <HoldNotice until={t.holdUntil} now={now}>
          {(left) => (fr
            ? `${t.shop ?? 'La boutique'} garde la commande jusqu’à ${clock(t.holdUntil!, 'fr')} (encore ${left} min). Si aucun livreur ne la récupère, les articles retournent en rayon et le client est remboursé en totalité.`
            : `${t.shop ?? 'The shop'} keeps your order until ${clock(t.holdUntil!)} (${left} min left). If no courier collects it by then, the items go back on the shelves and you get a full refund.`)}
        </HoldNotice>
      )}
    </section>
  );
}

/** Five stars and an optional comment. */
export function RateCourier({ courier, lang = 'en', onSend }: { courier: string; lang?: TrackLang; onSend: (rating: number, comment: string) => Promise<void> }) {
  const fr = lang === 'fr';
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState('');
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  const [error, setError] = useState('');
  if (state === 'done') return <p role="status" className="rounded-2xl bg-[#ECFDF5] p-4 text-sm font-semibold text-[#065F46]">{fr ? 'Merci pour votre avis !' : 'Thank you for your review!'}</p>;
  const send = async () => {
    setState('busy'); setError('');
    try { await onSend(stars, comment); setState('done'); } catch (e) { setState('idle'); setError(e instanceof Error ? e.message : String(e)); }
  };
  return (
    <div className="rounded-2xl border border-[#E2E8F0] p-4">
      <p className="text-sm font-semibold text-[#0F172A]">{fr ? `Qu’avez-vous pensé de ${courier} ?` : `How was ${courier}?`}</p>
      <div className="mt-2 flex gap-1" role="group" aria-label={fr ? 'Note sur 5' : 'Rating out of 5'}>
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" onClick={() => setStars(n)} aria-pressed={stars === n} aria-label={fr ? `${n} sur 5` : `${n} out of 5`} className="flex h-11 w-11 items-center justify-center rounded-xl hover:bg-[#F8FAFC]">
            <Star size={26} className={n <= stars ? 'text-[#F59E0B]' : 'text-[#CBD5E1]'} fill={n <= stars ? 'currentColor' : 'none'} />
          </button>
        ))}
      </div>
      {stars > 0 && (
        <>
          <textarea value={comment} onChange={(e) => setComment(e.target.value)} maxLength={500} rows={2} placeholder={fr ? 'Un commentaire (facultatif)' : 'A comment (optional)'} className="mt-2 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 text-sm outline-none focus:border-[#047857]" />
          <button type="button" onClick={send} disabled={state === 'busy'} className="mt-2 w-full rounded-xl bg-[#047857] py-3 text-sm font-semibold text-white disabled:opacity-50">{fr ? 'Envoyer mon avis' : 'Send my review'}</button>
        </>
      )}
      {error && <p role="alert" className="mt-2 text-xs font-medium text-[#B91C1C]">{error}</p>}
    </div>
  );
}
