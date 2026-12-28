// The airport: where a stay begins and where it ends. One page for both ways, what happens
// step by step, and small things that make it easier: the board with the name, the list of
// what to take, the message to the family.
import { useState } from 'react';
import { BadgeCheck, Check, ChevronRight, Clock, HeartHandshake, Luggage, Plane, Smartphone, Store } from 'lucide-react';
import { Card } from '@/components/ui';
import { Scene } from '@/components/Scenes';
import { useAuth } from '@/lib/auth';
import { useAirports } from '@/lib/airports';
import { airportLabel } from '@/lib/trip-shape';
import { language } from '@/i18n';
import { useWorkMode } from '@/lib/mode';
import { useContent } from '@/lib/place';
import { inDiaspora } from '@/lib/abroad';
import { setBookIntent, setRouteIntent } from '@/components/ServicePicker';
import { AIRPORT_LIST, useTicks } from '@/lib/airport-list';

type Way = 'in' | 'out';
const STEPS: Record<Way, { icon: typeof Plane; title: string; text: string }[]> = {
  in: [
    { icon: Plane, title: 'Before you fly', text: 'Book from anywhere. Choose Airport transfer and give your flight number: if the plane is late, your driver knows.' },
    { icon: Luggage, title: 'You land', text: 'Take your time: passport, then baggage. With Airport transfer, the driver waits 45 minutes after landing at no cost.' },
    { icon: Smartphone, title: 'Your name at the exit', text: 'Your driver holds up a phone with your first name on the MboaExpress board.' },
    { icon: BadgeCheck, title: 'Check, then get in', text: 'Compare the plate and the face with your app, then say your PIN. Nobody else from MboaExpress will come up to you or ask for money.' },
    { icon: HeartHandshake, title: 'The family knows', text: 'One tap tells them you have landed, with a link to follow the road home.' },
  ],
  out: [
    { icon: Clock, title: 'We work out when to leave', text: 'Give the time of your flight: we count the road, the traffic and the check-in.' },
    { icon: Store, title: 'One last taste of home', text: 'Order bread, spices or a dish from a shop near you and leave with it.' },
    { icon: Luggage, title: 'Room for the suitcases', text: 'Say how many you have: the car sent to you has the space.' },
    { icon: HeartHandshake, title: 'The family follows', text: 'Share the trip in one tap: they see on the map that you have arrived, without calling.' },
  ],
};

export function AirportPage({ onNavigate }: { onNavigate: (v: string) => void }) {
  const { profile } = useAuth();
  const airports = useAirports();
  const content = useContent(profile?.id);
  const [way, setWay] = useState<Way>(() => (inDiaspora() ? 'in' : 'out'));
  const [code, setCode] = useState('');
  const [ticks, tick] = useTicks();
  const fr = language() === 'fr';
  const airport = airports.find((a) => a.iata_code === code) ?? airports[0];
  const [work] = useWorkMode();
  // Pro: the office and the client instead of the family; no shopping stop.
  const wait = !work ? STEPS[way] : STEPS[way].filter((s) => s.icon !== Store).map((s) => (s.icon === HeartHandshake ? { ...s, title: way === 'in' ? 'Your office knows' : 'Your office follows', text: way === 'in' ? 'One tap tells your office or your client that you have landed, with a link to follow the road.' : 'Share the trip in one tap: your office sees that you have arrived, without calling.' } : s));
  const book = () => {
    const label = airport ? airportLabel(airport.city, fr) : undefined;
    setBookIntent('ride'); setRouteIntent(way === 'in' ? { pickup: label } : { destination: label }); onNavigate('book');
  };
  return (
    <div className="mx-auto max-w-3xl">
      <section className="relative mb-4 h-[214px] overflow-hidden rounded-3xl shadow-[0_8px_22px_rgba(15,23,42,0.16)] sm:h-[280px]">
        <Scene key={way} name={way === 'in' ? 'landing' : 'leaving'} className="mbx-swap" />
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#0B1220]/90 via-[#0B1220]/60 to-transparent px-4 pb-4 pt-14 text-white">
          <h2 className="font-display text-xl font-semibold">{way === 'in' ? 'Welcome to the mboa' : 'Safe journey, come back soon'}</h2>
          <p className="mt-0.5 text-[13px] text-white/90">{way === 'in' ? 'Mboa means home. Somebody is waiting for you at the exit.' : 'Leave at the right time, with nothing forgotten.'}</p>
        </div>
      </section>
      <div role="radiogroup" aria-label="Which way?" className="mb-3 grid grid-cols-2 gap-1 rounded-2xl border border-[#ECE8DD] bg-white p-1">
        {([['in', 'I am arriving'], ['out', 'I am leaving']] as const).map(([k, name]) => <button key={k} role="radio" aria-checked={way === k} onClick={() => setWay(k)} className={`min-h-[44px] rounded-xl text-sm font-semibold transition ${way === k ? 'bg-[#0F172A] text-white' : 'text-[#475569]'}`}>{name}</button>)}
      </div>
      {airports.length > 1 && (
        <label className="mbx-line mb-3 flex min-h-[50px] items-center gap-3 rounded-2xl px-4"><Plane size={17} strokeWidth={1.8} className="shrink-0 text-[#A8861B]" /><span className="sr-only">Airport</span>
          <select value={airport?.iata_code ?? ''} onChange={(e) => setCode(e.target.value)} className="mbx-bare min-h-[48px] min-w-0 flex-1 bg-transparent text-base font-semibold text-[#0F172A] outline-none">{airports.map((a) => <option key={a.iata_code} value={a.iata_code} translate="no">{airportLabel(a.city, fr)} ({a.iata_code})</option>)}</select></label>
      )}
      <button onClick={book} className="mb-4 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-[#047857] text-[15px] font-semibold text-white"><span>{way === 'in' ? 'Book my arrival' : 'Book my departure'}</span><ChevronRight size={17} /></button>
      <Card className="mb-4 p-5">
        <h3 className="font-display text-[15px] font-semibold text-[#0F172A]">Step by step</h3>
        <ol className="mt-3">{wait.map((s, i) => (
          <li key={s.title} className="relative flex gap-3.5 pb-4 last:pb-0">{i < wait.length - 1 && <span aria-hidden="true" className="absolute left-[19px] top-10 h-[calc(100%-40px)] w-px bg-[#E9DDB4]" />}
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#FDFBF4] text-[#A8861B] shadow-[0_0_0_1px_#E9DDB4]"><s.icon size={18} strokeWidth={1.8} /></span>
            <span className="min-w-0 pt-0.5"><span className="block text-sm font-semibold text-[#0F172A]">{s.title}</span><span className="mt-0.5 block text-[13px] leading-snug text-[#475569]">{s.text}</span></span></li>
        ))}</ol>
      </Card>
      {way === 'out' && <>
        <Card className="mb-4 p-5">
          <div className="flex items-baseline justify-between gap-3"><h3 className="font-display text-[15px] font-semibold text-[#0F172A]">Before you close the door</h3><span translate="no" className="text-xs font-semibold text-[#5B6B82]">{ticks.length}/{AIRPORT_LIST.length}</span></div>
          <ul className="mt-2">{AIRPORT_LIST.map((x) => { const on = ticks.includes(x); return (
            <li key={x}><button role="checkbox" aria-checked={on} onClick={() => tick(x)} className="flex min-h-[44px] w-full items-center gap-3 text-left text-sm"><span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-2 ${on ? 'border-[#047857] bg-[#047857] text-white' : 'border-[#94A3B8]'}`}>{on && <Check size={13} strokeWidth={3} />}</span><span className={on ? 'text-[#5B6B82] line-through' : 'text-[#0F172A]'}>{x}</span></button></li>); })}</ul>
          <p className="mt-1 text-xs text-[#5B6B82]">Kept on this phone only. The papers asked for depend on the country: check with your airline.</p>
        </Card>
        {content?.country.services.shops !== false && <button onClick={() => onNavigate('shops')} className="flex min-h-[56px] w-full items-center gap-3 rounded-2xl border border-[#ECE8DD] bg-white px-4 text-left"><Store size={19} strokeWidth={1.8} className="shrink-0 text-[#A8861B]" /><span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-[#0F172A]">Something to take with you</span><span className="block text-xs text-[#5B6B82]">Shops that deliver before you leave</span></span><ChevronRight size={18} className="shrink-0 text-[#5B6B82]" /></button>}
      </>}
    </div>
  );
}
