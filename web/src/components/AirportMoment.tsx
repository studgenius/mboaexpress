// During an airport ride: the welcome on arrival, the goodbye on departure, and the board
// with the first name that the driver holds up at the exit.
import { useEffect, useState } from 'react';
import { Check, Plane, Send, X } from 'lucide-react';
import { Card } from '@/components/ui';
import { Scene } from '@/components/Scenes';
import { LogoMark } from '@/components/Logo';
import { shareOrCopy } from '@/lib/clipboard';
import { translate } from '@/i18n';
import { supabase } from '@/lib/supabase';
import type { RideRequest } from '@/lib/types';

const AIRPORT = /a[ée]roport|airport/i;
/** Arriving, leaving, or not an airport ride. */
export function airportWay(r: Pick<RideRequest, 'pickup' | 'destination' | 'airport_direction' | 'service_type'>): 'in' | 'out' | null {
  if (r.service_type === 'delivery') return null;
  if (r.airport_direction) return r.airport_direction === 'pickup' ? 'in' : 'out';
  return AIRPORT.test(r.pickup.split(',')[0]) && !/^(rue|avenue|route)\b/i.test(r.pickup) ? 'in' : AIRPORT.test(r.destination.split(',')[0]) && !/^(rue|avenue|route)\b/i.test(r.destination) ? 'out' : null;
}

export function AirportMoment({ ride, phase, name }: { ride: RideRequest; phase: string; name: string }) {
  const [sent, setSent] = useState(false);
  const way = airportWay(ride);
  if (!way || !['accepted', 'arriving', 'in_progress', 'completed'].includes(phase)) return null;
  const first = ride.driver_name?.split(' ')[0] ?? '';
  const waiting = phase === 'accepted' || phase === 'arriving', done = phase === 'completed';
  const title = way === 'in' ? (waiting ? 'Your name is on the board' : done ? 'Welcome home' : 'Welcome to the mboa') : done ? 'Safe journey, come back soon' : waiting ? 'Nothing forgotten?' : 'On the way to your flight';
  const text = way === 'in'
    ? (waiting ? 'At the exit, look for the phone with your first name. Check the plate, then say your PIN.' : done ? 'We hope your stay is a beautiful one.' : 'Sit back and look at the road: you are home.')
    : done ? 'Tell the family in one tap. See you soon.' : waiting ? 'Passport, ticket, vaccination card, phone. Take one last look before you close the door.' : 'Keep your passport and ticket at hand. Your family can follow the road.';
  const tell = async () => {
    const msg = translate(way === 'in' ? 'I have landed. MboaExpress is bringing me home.' : 'I am at the airport. Thank you for everything, see you soon.');
    // While the trip runs, the message carries the link to follow it.
    const { data } = done ? { data: null } : await supabase.rpc('create_trip_share', { p_ride: ride.id });
    const token = typeof data === 'string' ? data : null;
    const r = await shareOrCopy({ text: token ? `${msg} ${window.location.origin}/?track=${token}` : msg });
    if (r !== 'failed') setSent(true);
  };
  return (
    <Card className="overflow-hidden p-0">
      <div className="relative h-[132px]"><Scene name={way === 'in' ? 'landing' : 'leaving'} /></div>
      <div className="p-4">
        <p className="font-display text-[15px] font-semibold text-[#0F172A]">{title}</p>
        <p className="mt-1 text-[13px] leading-snug text-[#475569]">{text}</p>
        {way === 'in' && waiting && <p className="mt-3 flex items-center gap-3 rounded-xl bg-[#0F172A] px-3.5 py-2.5 text-white"><LogoMark size={22} title="" /><b translate="no" className="min-w-0 flex-1 truncate text-lg">{name}</b>{first && <span className="shrink-0 text-xs text-white/75"><span>held by</span> <span translate="no">{first}</span></span>}</p>}
        {(way === 'in' || done) && <button onClick={() => void tell()} className="mt-3 flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border border-[#C9A227] text-[13px] font-semibold text-[#0F172A]">{sent ? <Check size={16} className="text-[#047857]" /> : <Send size={15} />} <span>{way === 'in' ? 'Tell the family I have landed' : 'Say goodbye to the family'}</span></button>}
      </div>
    </Card>
  );
}

/** The driver's phone becomes the board: the first name, as large as it can be. */
export function NameBoard({ name, flight }: { name: string; flight?: string | null }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    let lock: { release: () => Promise<void> } | null = null;
    const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } };
    void nav.wakeLock?.request('screen').then((l) => { lock = l; }).catch(() => null);
    return () => { void lock?.release().catch(() => null); };
  }, [open]);
  return (
    <>
      <button onClick={() => setOpen(true)} className="mt-3 flex min-h-[50px] w-full items-center gap-3 rounded-xl border border-[#C9A227] bg-[#FDFBF4] px-3.5 text-left"><Plane size={18} strokeWidth={1.8} className="shrink-0 text-[#A8861B]" /><span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-[#0F172A]">Show the name board</span><span className="block text-xs text-[#5B6B82]">Hold your phone up at the arrivals exit</span></span></button>
      {open && (
        <div role="dialog" aria-modal="true" aria-label="Name board" onClick={() => setOpen(false)} className="fixed inset-0 z-[1200] flex flex-col items-center justify-center bg-[#065F46] text-white">
          <button aria-label="Close" className="absolute right-3 top-[calc(env(safe-area-inset-top)+12px)] flex h-12 w-12 items-center justify-center rounded-full bg-white/10"><X size={24} /></button>
          {/* On a phone held upright the name runs along the long side: read from further away. */}
          <div className="flex items-center justify-center portrait:h-[100vw] portrait:w-[92vh] portrait:rotate-90 landscape:w-[92vw]">
            <div className="w-full text-center"><p className="flex items-center justify-center gap-3 text-xl font-semibold text-[#E9D48A]"><LogoMark size={34} title="" /><span translate="no">MboaExpress</span></p>
              <p translate="no" className="font-display font-bold uppercase leading-none" style={{ fontSize: `min(38vmin, ${Math.round(125 / Math.max(3, name.length))}vmax)`, marginTop: '4vmin' }}>{name}</p>
              {flight && <p translate="no" className="mt-[4vmin] text-xl text-white/85">{flight}</p>}</div>
          </div>
        </div>
      )}
    </>
  );
}
