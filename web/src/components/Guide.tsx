// Awa, the app guide: greets once, offers a tour of less than a minute, and can be
// called again from Help & support. She wears what our couriers and drivers wear.
// The tour shows only what is open in the country. It is drawn here instead of being a video file:
// no download, both languages, and it works on a slow connection.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Bell, Bike, BusFront, CarFront, Check, CheckCircle2, HeartHandshake, IdCard, KeyRound, LifeBuoy, MapPin, Package, Pause, Plane, Play, RotateCcw, Share2, ShieldAlert, ShoppingBasket, Star, Store, Volume2, VolumeX, Wallet, X } from 'lucide-react';
import { formatMoney } from '@/lib/money';
import { language, translate } from '@/i18n';
import { greeted, OPEN_TOUR, shouldGreet, tourFor, type Scene, type TourRole } from '@/lib/tour';
import type { Place } from '@/lib/place';
import { isAbroad } from '@/lib/abroad';

/** Our own character: helmet, green riding jacket and reflective bands, like the people who drive and deliver. */
export function Awa({ size = 72, talking = false }: { size?: number; talking?: boolean }) {
  return (
    <svg viewBox="0 0 120 120" width={size} height={size} aria-hidden="true" className="overflow-visible">
      <circle cx="60" cy="60" r="58" fill="#D1FAE5" />
      <clipPath id="awa-clip"><circle cx="60" cy="60" r="58" /></clipPath>
      <g clipPath="url(#awa-clip)">
        <path d="M0 104 H120 V120 H0 Z" fill="#A7F3D0" />
        <g className="origin-[60px_110px] motion-safe:animate-[botfloat_3.2s_ease-in-out_infinite]">
          <path d="M20 124 C20 98 40 91 60 91 C80 91 100 98 100 124 Z" fill="#047857" />
          <path d="M33 97 L41 124 H49 L41 94 Z M87 97 L79 124 H71 L79 94 Z" fill="#FACC15" />
          <path d="M47 91 Q60 102 73 91 L70 87 H50 Z" fill="#065F46" />
          <path d="M60 97 V124" stroke="#065F46" strokeWidth="2" />
          <rect x="52" y="76" width="16" height="17" rx="7" fill="#7C4A2D" />
          <ellipse cx="60" cy="62" rx="22" ry="24" fill="#8D5636" />
          <path d="M33 60 C28 20 92 20 87 60 C87 52 82 47 77 46 H43 C38 47 33 52 33 60 Z" fill="#FACC15" />
          <path d="M55 30.5 h10 l2 15.5 h-14 Z" fill="#047857" />
          <path d="M39 47 Q60 38 81 47 L80 41 Q60 32 40 41 Z" fill="#0F172A" />
          <path d="M45 42.5 Q56 38.5 62 38.7" stroke="#94A3B8" strokeWidth="1.6" fill="none" strokeLinecap="round" />
          <path d="M34.5 58 Q36 78 47 85 M85.5 58 Q84 78 73 85" stroke="#0F172A" strokeWidth="2.4" fill="none" strokeLinecap="round" />
          <ellipse cx="51" cy="61" rx="2.9" ry="3.5" fill="#1C1917" /><ellipse cx="69" cy="61" rx="2.9" ry="3.5" fill="#1C1917" />
          <path d="M46.5 54 q4.5 -2.6 8.5 0 M65 54 q4.5 -2.6 8.5 0" stroke="#1C1917" strokeWidth="2" fill="none" strokeLinecap="round" />
          <path d={talking ? 'M52 71 Q60 83 68 71 Z' : 'M52 71 Q60 78 68 71'} fill={talking ? '#ffffff' : 'none'} stroke="#ffffff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      </g>
      <g className="origin-[100px_104px] motion-safe:animate-[awawave_.8s_ease-in-out_3]"><rect x="94" y="72" width="13" height="34" rx="6.5" fill="#047857" /><rect x="94" y="80" width="13" height="5" fill="#FACC15" /><path d="M95.5 66 V54 M99.3 65 V50.5 M103.2 65 V51.5 M106.8 66 V55 M94 69 L88.5 62.5" stroke="#8D5636" strokeWidth="3.6" strokeLinecap="round" /><rect x="93.6" y="62" width="15" height="12.5" rx="5.5" fill="#8D5636" /></g>
    </svg>
  );
}

const pop = (i: number) => ({ animationDelay: `${0.25 + i * 0.7}s` });
const IN = 'opacity-0 animate-[tourin_.45s_ease-out_forwards] motion-reduce:animate-none motion-reduce:opacity-100';
const Line = ({ i, icon, children, right }: { i: number; icon: React.ReactNode; children: React.ReactNode; right?: React.ReactNode }) => (
  <div style={pop(i)} className={`${IN} flex items-center gap-2.5 rounded-xl bg-white px-3 py-2.5 text-left shadow-sm`}>
    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#ECFDF5] text-[#047857]">{icon}</span>
    <span className="min-w-0 flex-1 text-xs font-semibold text-[#0F172A]">{children}</span>{right}
  </div>
);
const Money = ({ v }: { v: number }) => <b translate="no" className="shrink-0 text-xs text-[#0F172A]">{formatMoney(v)}</b>;
const Ok = () => <CheckCircle2 size={17} className="shrink-0 text-[#10B981]" />;
const Digits = () => <div className="flex gap-2">{['4', '8', '2', '7'].map((d, i) => <span key={i} translate="no" style={pop(i * 0.7)} className={`${IN} flex h-14 flex-1 items-center justify-center rounded-xl bg-[#0F172A] font-display text-2xl font-bold text-[#FACC15]`}>{d}</span>)}</div>;

/** A small phone screen per step. The figures are examples. */
function Picture({ scene, cfa }: { scene: Scene; cfa: boolean }) {
  const m = (v: number) => <Money v={cfa ? v : Math.round(v / 2)} />;
  switch (scene) {
    case 'car':
    case 'price': return <><Line i={0} icon={<MapPin size={16} />}>Where are you going?</Line><Line i={1} icon={<CarFront size={16} />} right={m(1800)}>Car</Line>{scene === 'price' && <Line i={2} icon={<Bike size={16} />} right={m(900)}>Moto</Line>}<div style={pop(3)} className={`${IN} rounded-xl bg-[#047857] py-2.5 text-center text-xs font-bold text-white`}>Book</div></>;
    case 'pin': return <><Line i={0} icon={<Check size={16} />} right={<b translate="no" className="text-xs">LT 482 AB</b>}>Check</Line><Digits /></>;
    case 'share': return <><Line i={0} icon={<Share2 size={16} />} right={<Ok />}>Family follows the trip</Line><Line i={1} icon={<MapPin size={16} />} right={<Ok />}>Live position</Line><div style={pop(2)} className={`${IN} mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-[#DC2626] text-sm font-black text-white shadow-lg`} translate="no">SOS</div></>;
    case 'errand': return <><Line i={0} icon={<ShoppingBasket size={16} />} right={<Ok />}>Shopping list</Line><Line i={1} icon={<Store size={16} />} right={<Ok />}>Bought, with the receipt</Line><Line i={2} icon={<KeyRound size={16} />} right={<Ok />}>Delivered with a code</Line></>;
    case 'bus': return <><Line i={0} icon={<BusFront size={16} />} right={<b translate="no" className="text-xs">14:00</b>}>Bus departure</Line><Line i={1} icon={<CarFront size={16} />} right={<b translate="no" className="text-xs">12:30</b>}>Ride to the station</Line><Line i={2} icon={<MapPin size={16} />} right={<b translate="no" className="text-xs">18:30</b>}>Arrival</Line></>;
    case 'send': return <><Line i={0} icon={<Package size={16} />} right={<Ok />}>Booked in the app</Line><Line i={1} icon={<Store size={16} />} right={<Ok />}>Left at the depot</Line><Line i={2} icon={<Plane size={16} />} right={<Ok />}>On its way</Line><Line i={3} icon={<KeyRound size={16} />} right={<Ok />}>Delivered with a code</Line></>;
    case 'parcel': return <><Line i={0} icon={<Plane size={16} />} right={<Ok />}>Sent by family abroad</Line><Line i={1} icon={<Wallet size={16} />} right={<Ok />}>What is due, shown first</Line><Digits /></>;
    case 'deliver': return <><Line i={0} icon={<Package size={16} />} right={m(1500)}>Parcel to deliver</Line><Line i={1} icon={<MapPin size={16} />} right={<Ok />}>At the door</Line><Digits /></>;
    case 'lines': return <><Line i={0} icon={<BusFront size={16} />} right={<b translate="no" className="text-xs">1</b>}>Line</Line><Line i={1} icon={<MapPin size={16} />} right={<b translate="no" className="text-xs">6 min</b>}>Next bus</Line><Line i={2} icon={<Check size={16} />} right={<Ok />}>Seats free</Line></>;
    case 'help': return <><Line i={0} icon={<Wallet size={16} />} right={<Ok />}>Cash, mobile money or wallet</Line><Line i={1} icon={<LifeBuoy size={16} />} right={<Ok />}>Help & support</Line><Line i={2} icon={<ShieldAlert size={16} />} right={<Ok />}>Safety</Line></>;
    case 'papers': return <><Line i={0} icon={<IdCard size={16} />} right={<Ok />}>Your photo</Line><Line i={1} icon={<IdCard size={16} />} right={<Ok />}>Driving licence</Line><Line i={2} icon={<CarFront size={16} />} right={<Ok />}>Vehicle papers</Line></>;
    case 'online': return <><div style={pop(0)} className={`${IN} flex items-center justify-between rounded-full bg-white py-2 pl-4 pr-2 shadow-sm`}><b className="text-sm">Online</b><span className="relative h-8 w-14 rounded-full bg-[#047857]"><span className="absolute right-1 top-1 h-6 w-6 rounded-full bg-white" /></span></div><Line i={1} icon={<Bell size={16} />}>New request near you</Line></>;
    case 'request': return <><Line i={0} icon={<MapPin size={16} />} right={<b translate="no" className="text-xs">600 m</b>}>Pickup</Line><Line i={1} icon={<Wallet size={16} />} right={m(1500)}>You earn</Line><div className="grid grid-cols-2 gap-2"><div style={pop(2)} className={`${IN} rounded-xl bg-white py-2.5 text-center text-xs font-bold text-[#475569]`}>Refuse</div><div style={pop(2)} className={`${IN} rounded-xl bg-[#047857] py-2.5 text-center text-xs font-bold text-white`}>Accept</div></div></>;
    case 'arrive': return <><div style={pop(0)} className={`${IN} rounded-xl bg-[#0F172A] py-2.5 text-center text-xs font-bold text-white`}>I’ve arrived</div><Digits /></>;
    case 'money': return <><Line i={0} icon={<CarFront size={16} />} right={m(2000)}>Trip</Line><Line i={1} icon={<Wallet size={16} />} right={<Ok />}>Commission and tax shown</Line><Line i={2} icon={<HeartHandshake size={16} />} right={m(300)}>Tip</Line></>;
    case 'shop': return <><Line i={0} icon={<Store size={16} />} right={<Ok />}>Shop open</Line><Line i={1} icon={<ShoppingBasket size={16} />} right={m(500)}>Fresh bread</Line><Line i={2} icon={<Star size={16} />} right={<b translate="no" className="text-xs">4,8</b>}>Customers rate you</Line></>;
    case 'order': return <><Line i={0} icon={<Bell size={16} />} right={m(3500)}>New order</Line><Line i={1} icon={<Check size={16} />} right={<Ok />}>Accepted</Line><Line i={2} icon={<ShoppingBasket size={16} />} right={<Ok />}>Ready to collect</Line></>;
    case 'payout': return <><Line i={0} icon={<Store size={16} />} right={m(45000)}>Sales</Line><Line i={1} icon={<Wallet size={16} />} right={<Ok />}>Paid out</Line></>;
  }
}

const SECONDS = 7;
const speech = () => (typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null);

export function Tour({ role, cfa, place, onClose, onHelp }: { role: TourRole; cfa: boolean; place?: Place; onClose: () => void; onHelp: () => void }) {
  const [steps] = useState(() => tourFor(role, place, isAbroad()));
  const calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(!calm);
  const [sound, setSound] = useState(false);
  const [talking, setTalking] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const over = i >= steps.length, step = steps[Math.min(i, steps.length - 1)];
  const next = useCallback(() => setI((n) => Math.min(n + 1, steps.length)), [steps.length]);
  const back = () => setI((n) => Math.max(0, n - 1));

  useEffect(() => { box.current?.focus(); }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); else if (e.key === 'ArrowRight') next(); else if (e.key === 'ArrowLeft') setI((n) => Math.max(0, n - 1)); };
    const hide = () => { if (document.hidden) setPlaying(false); };
    window.addEventListener('keydown', key); document.addEventListener('visibilitychange', hide);
    return () => { window.removeEventListener('keydown', key); document.removeEventListener('visibilitychange', hide); };
  }, [next, onClose]);
  // With the voice on, a scene lasts at least as long as its sentence.
  useEffect(() => {
    if (over || !playing || talking) return;
    const t = window.setTimeout(next, sound ? 1500 : SECONDS * 1000);
    return () => window.clearTimeout(t);
  }, [i, playing, over, next, sound, talking]);
  useEffect(() => {
    const s = speech();
    if (!s || !sound || over || !playing) { setTalking(false); return; }
    const u = new SpeechSynthesisUtterance(`${translate(step.title)}. ${translate(step.text)}`);
    u.lang = language() === 'fr' ? 'fr-FR' : 'en-GB'; u.rate = 0.95;
    let alive = true;
    const end = () => { if (alive) setTalking(false); };
    u.onend = end; u.onerror = end;
    // Some phones never say that they have finished.
    const safety = window.setTimeout(end, 15_000);
    setTalking(true); s.cancel(); s.speak(u);
    return () => { alive = false; window.clearTimeout(safety); s.cancel(); };
  }, [i, sound, playing, over, step]);

  return (
    <div role="dialog" aria-modal="true" aria-label="Quick tour of the app" className="fixed inset-0 z-[1300] flex items-center justify-center bg-[#0F172A]/75 p-3">
      <div ref={box} tabIndex={-1} className="flex max-h-[96vh] w-full max-w-sm flex-col overflow-y-auto rounded-[28px] bg-white shadow-2xl outline-none">
        <div className="bg-gradient-to-b from-[#064E3B] to-[#047857] px-4 pb-5 pt-3 text-white">
          <div className="flex gap-1" aria-hidden="true">{steps.map((s, k) => <span key={s.title} className="h-1 flex-1 overflow-hidden rounded-full bg-white/25"><span key={k === i ? `on-${i}-${playing}` : 'off'} className={`block h-full rounded-full bg-[#FACC15] ${k < i ? 'w-full' : k === i ? (playing && !sound ? 'animate-[tourbar_7s_linear_forwards]' : 'w-1/2') : 'w-0'}`} /></span>)}</div>
          <div className="mt-2 flex items-center justify-between">
            <span className="text-xs font-semibold text-[#A7F3D0]" translate="no">{Math.min(i + 1, steps.length)}/{steps.length}</span>
            <div className="flex">
              {speech() && <button onClick={() => setSound(!sound)} aria-pressed={sound} aria-label={sound ? 'Voice off' : 'Voice on'} className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-white/10">{sound ? <Volume2 size={19} /> : <VolumeX size={19} />}</button>}
              {!over && <button onClick={() => setPlaying(!playing)} aria-label={playing ? 'Pause' : 'Play'} className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-white/10">{playing ? <Pause size={19} /> : <Play size={19} />}</button>}
              <button onClick={onClose} aria-label="Close" className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-white/10"><X size={20} /></button>
            </div>
          </div>
          <div className="mx-auto mt-1 flex h-[262px] w-[244px] flex-col justify-center gap-2 rounded-3xl bg-[#ECFDF5]/95 p-3.5 text-[#0F172A] shadow-inner">
            {over ? <div className="flex flex-col items-center gap-2 text-center"><Awa size={110} talking /></div> : <div key={i} className="flex flex-col gap-2"><Picture scene={step.scene} cfa={cfa} /></div>}
          </div>
        </div>
        <div className="p-5">
          <div aria-live="polite" className="mb-4 flex min-h-[104px] items-start gap-3">
            {!over && <span className="shrink-0"><Awa size={52} talking={talking || playing} /></span>}
            <div className="min-w-0"><h2 className="font-display text-lg font-semibold text-[#0F172A]">{over ? 'You are ready!' : step.title}</h2>
              <p className="mt-1 text-sm leading-relaxed text-[#475569]">{over ? 'You can see this tour again from Help & support.' : step.text}</p></div>
          </div>
          {over ? (
            <div className="space-y-2">
              <button onClick={onClose} className="min-h-[52px] w-full rounded-xl bg-[#047857] text-sm font-semibold text-white">Start</button>
              <div className="grid grid-cols-2 gap-2">
                <button onClick={() => { setI(0); setPlaying(!calm); }} className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-[#E2E8F0] text-xs font-semibold text-[#334155]"><RotateCcw size={15} /> Watch again</button>
                <button onClick={onHelp} className="min-h-[48px] rounded-xl border border-[#E2E8F0] text-xs font-semibold text-[#334155]">Ask a question</button>
              </div>
            </div>
          ) : (
            <div className="flex gap-2">
              <button onClick={back} disabled={i === 0} aria-label="Previous" className="flex min-h-[52px] w-14 items-center justify-center rounded-xl border border-[#E2E8F0] text-[#334155] disabled:opacity-35"><ArrowLeft size={18} /></button>
              <button onClick={next} className="flex min-h-[52px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#047857] text-sm font-semibold text-white">Next <ArrowRight size={17} /></button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Greets on the home page, once, when nothing else is going on. */
export function Guide({ userId, role, name, cfa, place, quiet, onHelp }: { userId: string; role: TourRole; name: string; cfa: boolean; place?: Place; quiet: boolean; onHelp: () => void }) {
  const [hello, setHello] = useState(false);
  const [tour, setTour] = useState(false);
  useEffect(() => {
    if (quiet || tour || !shouldGreet(userId)) { setHello(false); return; }
    // Not over another window (a notice, a review, a PIN).
    const t = window.setInterval(() => { if (!document.querySelector('[role="dialog"],[role="alertdialog"]')) { setHello(true); window.clearInterval(t); } }, 2500);
    return () => window.clearInterval(t);
  }, [userId, quiet, tour]);
  useEffect(() => { const on = () => setTour(true); window.addEventListener(OPEN_TOUR, on); return () => window.removeEventListener(OPEN_TOUR, on); }, []);
  const answer = (later: boolean) => { greeted(userId, later); setHello(false); };
  if (tour) return <Tour role={role} cfa={cfa} place={place} onClose={() => { answer(false); setTour(false); }} onHelp={() => { answer(false); setTour(false); onHelp(); }} />;
  if (!hello || quiet) return null;
  return (
    <section aria-label="App guide" className="fixed inset-x-3 bottom-[calc(70px+env(safe-area-inset-bottom))] z-[1045] mx-auto max-w-sm animate-[tourin_.4s_ease-out] rounded-3xl border border-[#A7F3D0] bg-white p-4 shadow-2xl motion-reduce:animate-none lg:bottom-6 lg:left-auto lg:right-6 lg:mx-0">
      <button onClick={() => answer(true)} aria-label="Close" className="absolute right-2 top-2 flex h-10 w-10 items-center justify-center rounded-full text-[#5B6B82]"><X size={18} /></button>
      <div className="flex items-start gap-3 pr-7">
        <span className="shrink-0"><Awa size={68} /></span>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-[#0F172A]"><span>Hello</span> <span translate="no">{name}</span><span>, I am Awa, your app guide.</span></p>
          <p className="mt-1 text-sm text-[#475569]">Shall I show you how it works? It takes less than a minute.</p>
        </div>
      </div>
      <button onClick={() => { setHello(false); setTour(true); }} className="mt-3 flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-[#047857] text-sm font-semibold text-white"><Play size={16} /> Yes, show me</button>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <button onClick={() => { answer(false); onHelp(); }} className="min-h-[44px] rounded-xl border border-[#E2E8F0] text-xs font-semibold text-[#334155]">Ask a question</button>
        <button onClick={() => answer(false)} className="min-h-[44px] rounded-xl border border-[#E2E8F0] text-xs font-semibold text-[#334155]">No, thank you</button>
      </div>
    </section>
  );
}
