// Who ends a trip: the driver's reasons, the passenger's "I get out here", and the question after it.
import { useState, type ReactNode } from 'react';
import { Ban, DoorOpen, Hand, Loader2, TriangleAlert, WifiOff, Wrench, type LucideIcon } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { job, plainError } from '@/lib/jobs';
import { formatXaf } from '@/lib/utils';
import { type EndReason, type TripEndInfo, type TripEndNow } from '@/lib/trip-end';
import { openSos } from '@/lib/sos';

export interface EndCheck { state: 'exempt' | 'near' | 'far' | 'unseen'; km_left: number | null; stop_fare: number; fare: number; asked: boolean; free_breakdown: boolean }

function Sheet({ title, children, z = 1200 }: { title: string; children: ReactNode; z?: number }) {
  return (
    <div className="fixed inset-0 flex items-end justify-center bg-[#0F172A]/60 sm:items-center sm:p-5" style={{ zIndex: z }} role="dialog" aria-modal="true" aria-label={title}>
      <div className="max-h-[92dvh] w-full max-w-md overflow-y-auto overflow-x-hidden overscroll-contain rounded-t-3xl bg-white px-5 pt-6 shadow-2xl sm:rounded-3xl" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 20px)' }}>
        <h2 className="font-display text-xl font-semibold text-[#0F172A]">{title}</h2>
        {children}
      </div>
    </div>
  );
}
const REASONS: { id: Exclude<EndReason, 'unseen'>; label: string; icon: LucideIcon }[] = [
  { id: 'passenger', label: 'My passenger wants to get out', icon: DoorOpen },
  { id: 'breakdown', label: 'Breakdown or accident', icon: Wrench },
  { id: 'blocked', label: 'The road is blocked', icon: Ban },
  { id: 'no_network', label: 'No network to go on', icon: WifiOff },
  { id: 'danger', label: 'I do not feel safe', icon: TriangleAlert },
];

/** The driver ends far from the destination, or without a position. */
export function EndTripSheet({ rideId, place, check, onArrived, onDone, onClose }: { rideId: string; place: string; check: EndCheck; onArrived: () => void; onDone: () => void; onClose: () => void }) {
  const [here, setHere] = useState(check.state === 'far');
  const [pick, setPick] = useState<EndReason | null>(check.asked ? 'passenger' : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const price = pick === 'passenger' ? check.fare : pick === 'breakdown' && check.free_breakdown ? 0 : check.stop_fare;
  const end = async () => {
    setBusy(true); setError('');
    try { await job('end_trip_early', { p_ride: rideId, p_reason: pick }); onDone(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
  };
  if (!here) return (
    <Sheet title={`Have you reached ${place}?`}>
      <p className="mt-2 text-sm leading-relaxed text-[#475569]">We cannot see your position. Your passenger is asked to confirm.</p>
      <div className="mt-5 space-y-2">
        <button onClick={onArrived} className="min-h-[52px] w-full rounded-xl bg-[#047857] text-[15px] font-semibold text-white">Yes, we have arrived</button>
        <button onClick={() => setHere(true)} className="min-h-[52px] w-full rounded-xl border border-[#E2E8F0] text-[15px] font-semibold text-[#0F172A]">No, the trip stops here</button>
        <button onClick={onClose} className="min-h-[44px] w-full text-[13px] font-semibold text-[#475569]">Go on with the trip</button>
      </div>
    </Sheet>
  );
  return (
    <Sheet title="Why does the trip end here?">
      <p className="mt-1.5 text-sm text-[#475569]"><span>{check.km_left != null ? `${place} is still ${check.km_left} km away.` : `The trip stops before ${place}.`}</span> {!check.asked && <span>Your passenger is asked to confirm.</span>}</p>
      <ul className="mt-4 space-y-2">{REASONS.filter(({ id }) => !check.asked || id === 'passenger').map(({ id, label, icon: Icon }) => (
        <li key={id}><button onClick={() => setPick(id)} aria-pressed={pick === id} disabled={busy} className={`flex min-h-[52px] w-full items-center gap-3 rounded-2xl border px-3.5 text-left text-sm font-semibold disabled:opacity-40 ${pick === id ? 'border-[#047857] bg-[#ECFDF5] text-[#065F46]' : 'border-[#ECE8DD] bg-white text-[#0F172A]'}`}><Icon size={18} strokeWidth={1.8} className={pick === id ? 'text-[#047857]' : 'text-[#A8861B]'} /><span>{label}</span></button></li>))}</ul>
      {pick && <div className="mt-4 rounded-2xl bg-[#FDFBF4] p-3.5 ring-1 ring-[#E9DDB4]"><p className="flex items-baseline justify-between gap-3 text-sm"><span className="text-[#475569]">The passenger pays</span><b translate="no" className="shrink-0 whitespace-nowrap text-lg text-[#0F172A]">{formatXaf(price)}</b></p>
        <p className="mt-0.5 text-xs text-[#5B6B82]">{pick === 'passenger' ? 'Their choice: the full agreed price.' : price === 0 ? 'Nothing for a trip that stops in its first minutes.' : 'Only the distance covered.'}</p></div>}
      {error && <p role="alert" className="mt-3 text-xs font-semibold text-[#B91C1C]">{error}</p>}
      <button onClick={() => void end()} disabled={!pick || busy} className="mt-4 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-[#0F172A] text-[15px] font-semibold text-white disabled:opacity-40">{busy && <Loader2 size={16} className="animate-spin" />}<span>End the trip here</span></button>
      <button onClick={onClose} disabled={busy} className="mt-1 min-h-[44px] w-full text-[13px] font-semibold text-[#475569]">Go on with the trip</button>
    </Sheet>
  );
}

/** The passenger, during the trip. */
export function GetOut({ rideId, place, fare, driver, asked, setAsked }: { rideId: string; place: string; fare: number; driver: string; asked: boolean; setAsked: (v: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const tell = async (yes: boolean) => {
    setBusy(true); setError('');
    const { error: e } = await supabase.rpc('ask_to_get_out', { p_ride: rideId, p_yes: yes });
    setBusy(false);
    if (e) setError(plainError(e.message)); else { setAsked(yes); setOpen(false); }
  };
  if (asked) return (
    <div role="status" className="mt-4 rounded-2xl bg-[#FDFBF4] p-3.5 ring-1 ring-[#E9DDB4]">
      <p className="text-sm font-semibold text-[#0F172A]">{`${driver} knows that you want to get out.`}</p>
      <p className="mt-0.5 text-[13px] text-[#475569]">Stay seated until the car has stopped in a safe place.</p>
      {error && <p role="alert" className="mt-1 text-xs font-semibold text-[#B91C1C]">{error}</p>}
      <button onClick={() => void tell(false)} disabled={busy} className="mt-1 min-h-[44px] text-[13px] font-semibold text-[#047857] disabled:opacity-50">I stay in the car</button>
    </div>
  );
  return (
    <>
      <button onClick={() => { setError(''); setOpen(true); }} className="mt-3 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#ECE8DD] text-[13px] font-semibold text-[#475569]"><Hand size={15} className="text-[#A8861B]" /><span>I want to get out here</span></button>
      {open && <Sheet title="Get out before the destination?">
        <p className="mt-2 text-sm leading-relaxed text-[#475569]"><span>{`Your trip ends before ${place}.`}</span> <span>{driver} <span>will stop where it is safe.</span></span></p>
        <p className="mt-3 flex items-baseline justify-between gap-3 rounded-2xl bg-[#FDFBF4] p-3.5 text-sm ring-1 ring-[#E9DDB4]"><span className="text-[#475569]">You still pay the full agreed price</span><b translate="no" className="shrink-0 whitespace-nowrap text-lg text-[#0F172A]">{formatXaf(fare)}</b></p>
        {error && <p role="alert" className="mt-3 text-xs font-semibold text-[#B91C1C]">{error}</p>}
        <button onClick={() => void tell(true)} disabled={busy} className="mt-4 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-[#0F172A] text-[15px] font-semibold text-white disabled:opacity-50">{busy && <Loader2 size={16} className="animate-spin" />}<span>Tell my driver</span></button>
        <button onClick={() => setOpen(false)} className="mt-1 min-h-[44px] w-full text-[13px] font-semibold text-[#475569]">Go on with the trip</button>
        <p className="mt-1 text-center text-xs text-[#5B6B82]">Do you feel in danger? Use the SOS button instead.</p>
      </Sheet>}
    </>
  );
}

const WHY: Record<EndReason, string> = {
  passenger: 'Your driver says that you asked to get out.', breakdown: 'Your driver reports a breakdown or an accident.', blocked: 'Your driver says that the road is blocked.',
  no_network: 'Your driver has no network to go on.', danger: 'Your driver did not feel safe.', unseen: 'Your driver says that you have arrived.',
};
/** The question to the passenger, over every page. */
export function TripEndAsk({ end, reload, onBook }: { end: TripEndNow | null; reload: () => Promise<void>; onBook: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [closed, setClosed] = useState<string | null>(null);
  const [next, setNext] = useState<TripEndNow | null>(null);
  const answer = async (right: boolean) => {
    if (!end) return;
    setBusy(true); setError('');
    const { error: e } = await supabase.rpc('answer_trip_end', { p_ride: end.ride, p_right: right });
    setBusy(false);
    if (e) { setError('Could not send your answer. Check your connection and try again.'); return; }
    if (right && end.reason !== 'passenger' && end.reason !== 'unseen') setNext(end);
    await reload();
  };
  if (next) return (
    <Sheet title="Do you need another driver?" z={1380}>
      <p className="mt-2 text-sm text-[#475569]">{`We can look for another car to ${next.place}.`}</p>
      <button onClick={() => { setNext(null); onBook(); }} className="mt-5 min-h-[52px] w-full rounded-xl bg-[#047857] text-[15px] font-semibold text-white">Book another car</button>
      <button onClick={() => setNext(null)} className="mt-1 min-h-[44px] w-full text-[13px] font-semibold text-[#475569]">No, thank you</button>
    </Sheet>
  );
  if (!end) return null;
  if (end.ask) return (
    <Sheet title={end.reason === 'unseen' ? `Have you arrived at ${end.place}?` : `Your trip has ended before ${end.place}`} z={1380}>
      <p className="mt-2 text-sm leading-relaxed text-[#475569]"><span>{WHY[end.reason]}</span>{end.reason !== 'unseen' && <> <b className="text-[#0F172A]">Is that right?</b></>}</p>
      {end.fare < end.full && <p className="mt-3 flex items-baseline justify-between gap-3 rounded-2xl bg-[#FDFBF4] p-3.5 text-sm ring-1 ring-[#E9DDB4]"><span className="text-[#475569]">{end.fare === 0 ? 'You pay nothing' : 'You pay only the distance covered'}</span><b translate="no" className="shrink-0 whitespace-nowrap text-lg text-[#0F172A]">{formatXaf(end.fare)}</b></p>}
      {end.refunded > 0 && <p className="mt-2 text-xs font-semibold text-[#047857]">{`${formatXaf(end.refunded)} are back in your wallet.`}</p>}
      {error && <p role="alert" className="mt-3 text-xs font-semibold text-[#B91C1C]">{error}</p>}
      <button onClick={() => void answer(true)} disabled={busy} className="mt-5 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-[#047857] text-[15px] font-semibold text-white disabled:opacity-60">{busy && <Loader2 size={16} className="animate-spin" />}<span>{end.reason === 'unseen' ? 'Yes, I have arrived' : 'Yes, and I am safe'}</span></button>
      <button onClick={() => void answer(false)} disabled={busy} className="mt-2 min-h-[52px] w-full rounded-xl border border-[#FECACA] text-[15px] font-semibold text-[#B91C1C] disabled:opacity-60">No</button>
      {end.reason !== 'unseen' && <p className="mt-2 text-center text-xs text-[#5B6B82]">Without an answer in 3 minutes, our team is told.</p>}
    </Sheet>
  );
  if (end.said_no && closed !== end.ride) return (
    <Sheet title="Our team has been told" z={1380}>
      <p className="mt-2 text-sm leading-relaxed text-[#475569]">Keep your phone with you. The SOS button stays at the top of the screen for 10 minutes.</p>
      <button onClick={() => { setClosed(end.ride); openSos(); }} className="mt-5 min-h-[52px] w-full rounded-xl bg-[#DC2626] text-[15px] font-semibold text-white">I am in danger: SOS</button>
      <button onClick={() => setClosed(end.ride)} className="mt-2 min-h-[52px] w-full rounded-xl border border-[#E2E8F0] text-[15px] font-semibold text-[#0F172A]">I am safe</button>
    </Sheet>
  );
  return null;
}

/** One line in the summary of a trip that ended early. */
export function EndedEarly({ info, place }: { info: TripEndInfo; place: string }) {
  return <p className="mt-3 rounded-xl bg-[#FDFBF4] px-3.5 py-2.5 text-[13px] text-[#475569] ring-1 ring-[#E9DDB4]"><span>{`Ended before ${place}.`}</span> <span>{info.reason === 'passenger' ? 'The passenger got out: full agreed price.' : `Only the distance covered: ${formatXaf(info.fare)} instead of ${formatXaf(info.full)}.`}</span>{info.refunded > 0 && <> <span>{`${formatXaf(info.refunded)} given back to the wallet.`}</span></>}</p>;
}
