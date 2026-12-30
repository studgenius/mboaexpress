// The end of a trip or an errand: payment if still due, a rating, a tip.
// FeedbackPrompt opens it by itself on any page, and again later if the
// passenger was busy (twice at most).
import { useCallback, useEffect, useRef, useState } from 'react';
import { Banknote, CheckCircle2, Loader2, Mail, Smartphone, TriangleAlert, Star, Wallet, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { plainError } from '@/lib/jobs';
import { useAuth } from '@/lib/auth';
import { operatorFor, startMobilePayment, waitForPayment } from '@/lib/payments';
import { pollMs } from '@/lib/connectivity';
import { formatXaf } from '@/lib/utils';
import { sendTip, TipPicker, type TipChoice, type TipTarget } from '@/components/TipPicker';
import type { RideRequest } from '@/lib/types';
import { DirectPay } from '@/components/PayDriver';
import { isDirect, isDown, payLabel, usePayWays } from '@/lib/pay-ways';
import { EndedEarly } from '@/components/TripEnd';
import { useTripEndInfo } from '@/lib/trip-end';
import { KeepDriver } from '@/components/MyDrivers';
import { TripEndLine } from '@/components/TripEndLine';
import { RatingSlides } from '@/components/RatingSlides';
import { average, ORDER_CRITERIA, RIDE_CRITERIA, type Scores } from '@/lib/criteria';

export const FEEDBACK_CHECK = 'mbx:feedback-check';
export const FEEDBACK_DONE = 'mbx:feedback-done';

// Later: once after 3 hours, then never again for that trip.
const KEY = (id: string) => `mbx:feedback:${id}`;
const snoozed = (id: string) => { try { return Number(localStorage.getItem(KEY(id)) ?? 0) > Date.now(); } catch { return false; } };
function tell(id: string, what: 'later' | 'sent') {
  try { localStorage.setItem(KEY(id), String(what === 'later' && !localStorage.getItem(KEY(id)) ? Date.now() + 3 * 3600_000 : 8e15)); } catch { /* storage unavailable */ }
}

/** One point per slide, then a comment and a tip, sent with one button. */
export function FeedbackForm({ rideId, errandId, driverName, onSent, onLater }: TipTarget & { driverName: string; onSent: (rating: number) => void; onLater: () => void }) {
  const { user, refreshProfile } = useAuth();
  const [scores, setScores] = useState<Scores>({});
  const rating = average(scores);
  const low = Object.values(scores).some((n) => n <= 2);
  const [comment, setComment] = useState('');
  const [showTip, setShowTip] = useState(false);
  const [tip, setTip] = useState<TipChoice>({ value: 0, method: 'wallet', ok: true });
  const [rated, setRated] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [sentTo, setSentTo] = useState('');
  const tipping = rating >= 4 || showTip;
  const amount = tipping ? tip.value : 0;

  const submit = async () => {
    setBusy(true); setNote('');
    if (!rated) {
      const { error } = errandId ? await supabase.rpc('rate_errand_points', { p_errand: errandId, p_scores: scores, p_comment: comment.trim() || null })
        : await supabase.from('ride_reviews').insert({ ride_id: rideId, reviewer_id: user?.id, rating: Math.round(rating), ...scores, comment: comment.trim() || null });
      // 23505: already rated, from another phone for instance.
      if (error && error.code !== '23505') { setBusy(false); setNote(error.message.includes('TOO_LATE') ? 'This trip can no longer be rated.' : 'Could not send your rating. Check your connection and try again.'); return; }
      setRated(true);
    }
    if (amount > 0) {
      const problem = await sendTip({ rideId, errandId }, amount, tip.method);
      if (problem) { setBusy(false); setNote(problem); return; }
      if (tip.method === 'wallet') await refreshProfile();
    }
    setBusy(false);
    onSent(rating);
  };

  // Later: the questions wait in the passenger's email. Said only when they really left for it.
  const later = async () => {
    setBusy(true);
    const r = await Promise.race([
      supabase.functions.invoke('summary-mailer', { body: { kind: 'rate', what: errandId ? 'errand' : 'ride', id: errandId ?? rideId } }).then(({ data }) => data as { queued?: boolean; email?: string } | null).catch(() => null),
      new Promise<null>((ok) => window.setTimeout(() => ok(null), 6000)),
    ]);
    setBusy(false);
    if (r?.queued && r.email) setSentTo(r.email); else onLater();
  };

  if (sentTo) return (
    <div className="pt-4 text-center" role="status">
      <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-b from-white to-[#F6F3EA] shadow-[0_0_0_1px_#E9DDB4]"><Mail size={24} strokeWidth={1.6} className="text-[#A8861B]" /></span>
      <p className="mt-3 font-display text-lg font-semibold text-[#0F172A]">The questions are in your email</p>
      <p className="mt-1 text-sm text-[#5B6B82]"><span>Open the link when you have a minute. It works for 14 days.</span> <b translate="no" className="block text-[#334155]">{sentTo}</b></p>
      <button type="button" onClick={onLater} className="mt-5 min-h-[48px] w-full rounded-xl bg-[#0F172A] text-sm font-semibold text-white">Close</button>
    </div>
  );

  return (
    <>
      <RatingSlides criteria={errandId ? ORDER_CRITERIA : RIDE_CRITERIA} value={scores} disabled={rated} onChange={setScores}>
        {!rated && <textarea value={comment} onChange={(e) => setComment(e.target.value.slice(0, 500))} rows={2} placeholder={low ? 'What went wrong? (optional, helps us act)' : 'What went well? (optional)'} aria-label="Comment" className="mt-3 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-base outline-none focus:border-[#047857]" />}
        {tipping ? <div className="mt-3"><TipPicker rideId={rideId} errandId={errandId} driverName={driverName} onChoice={setTip} /></div>
          : <button type="button" onClick={() => setShowTip(true)} className="mt-2 min-h-[40px] text-xs font-semibold text-[#047857] hover:underline">Add a tip anyway</button>}
        {note && <p role="alert" className="mt-3 text-xs font-semibold text-[#B91C1C]">{note}</p>}
        <button type="button" onClick={submit} disabled={busy || rating === 0 || (amount > 0 && !tip.ok) || (rated && amount === 0)} className="mt-4 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#0F172A] px-3 text-sm font-semibold text-white disabled:opacity-50">
          {busy && <Loader2 size={16} className="animate-spin" />} <span>{amount > 0 && tip.ok ? (rated ? `Send ${formatXaf(amount)} tip` : `Send rating and ${formatXaf(amount)} tip`) : 'Send rating'}</span>
        </button>
      </RatingSlides>
      <button type="button" disabled={busy} onClick={rated ? () => onSent(rating) : () => void later()} className="mt-1 min-h-[44px] w-full text-[13px] disabled:opacity-50 font-semibold text-[#5B6B82]">{rated ? 'No tip' : 'Rate later'}</button>
    </>
  );
}

/** End of trip: pay (if still due), then rate. Follows the ride live, so a cash
 *  confirmation by the driver or a mobile-money success shows at once. */
export function FinishTripModal({ ride, driverName, onClose, onBookAgain, onOffer, startAt = 'pay' }: { ride: RideRequest; driverName: string; onClose: () => void; onBookAgain: () => void; onOffer?: (view: 'deluxe' | 'club') => void; startAt?: 'pay' | 'review' }) {
  const { user, profile, refreshProfile } = useAuth();
  const [step, setStep] = useState<'pay' | 'review' | 'done'>(ride.payment_status === 'paid' ? 'review' : startAt);
  const [paid, setPaid] = useState(ride.payment_status === 'paid');
  const [phone, setPhone] = useState(profile?.phone ?? '');
  const [happy, setHappy] = useState(false);
  const [paidBy, setPaidBy] = useState(ride.payment_method ?? '');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const first = driverName.split(' ')[0];
  const operator = operatorFor(ride.payment_method ?? '');
  const isCash = /cash/i.test(ride.payment_method ?? '');
  const endInfo = useTripEndInfo(ride.id, true);
  const { ways, reload } = usePayWays(ride.id, step === 'pay' && !paid);
  const down = isDown(ways?.down ?? [], ride.payment_method ?? '');
  // The money is on its way to the driver, or being checked: nothing else to ask.
  const sent = Boolean(ways?.direct && ['sent', 'checking', 'not_paid'].includes(ways.direct.state));
  useEffect(() => { if (ride.payment_status === 'paid') setPaid(true); }, [ride.payment_status]);
  useEffect(() => { if (ways?.direct?.state === 'received') setPaid(true); }, [ways?.direct?.state]);

  const payWallet = async () => {
    setBusy(true); setNote('');
    const { error } = await supabase.rpc('wallet_pay', { p_amount: ride.fare, p_description: `Ride: ${ride.pickup} → ${ride.destination}`, p_ride_id: ride.id });
    if (error) setNote(/INSUFFICIENT/.test(error.message) ? 'Your wallet balance is too low.' : plainError(error.message)); else { setPaidBy('MboaExpress Wallet'); setPaid(true); void refreshProfile(); }
    setBusy(false);
  };

  const payNow = async () => {
    if (!operator) return;
    setBusy(true); setNote('');
    try {
      const started = await startMobilePayment({ purpose: 'ride', operator, phone, ride_id: ride.id });
      if (started.action?.type === 'redirect') { window.location.assign(started.action.url); return; }
      setNote(started.action?.type === 'approve_on_phone' && started.action.ussdCode ? `Approve on your phone (or dial ${started.action.ussdCode}).` : 'Approve the payment on your phone.');
      const state = started.state === 'success' ? 'success' : await waitForPayment(started.reference);
      if (state === 'success') { setPaid(true); setNote(''); } else setNote(state === 'failed' ? 'The payment did not go through. Try again or pay in cash.' : 'Still waiting for the payment. You can continue; it will update by itself.');
    } catch (e) {
      setNote((e as Error).message || 'Could not start the payment.');
    }
    setBusy(false);
  };

  return (
    <div className="fixed inset-0 z-[1100] flex items-end justify-center bg-[#0F172A]/50 backdrop-blur-sm sm:items-center sm:p-5" role="dialog" aria-modal="true" aria-label="Trip completed">
      <div className="w-full max-h-[92dvh] max-w-md overflow-y-auto rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl">
        <div className="relative bg-gradient-to-br from-[#047857] to-[#065F46] px-6 pb-5 pt-6 text-white">
          <button onClick={onClose} className="absolute right-4 top-4 rounded-full bg-white/10 p-2 hover:bg-white/20" aria-label="Close"><X size={16} /></button>
          <CheckCircle2 size={28} className="text-[#FACC15]" />
          <h2 className="mt-2 font-display text-2xl font-semibold">{endInfo ? 'Your trip has ended' : 'You have arrived'}</h2>
          <p className="mt-0.5 text-sm text-[#D1FAE5]">{ride.destination.split(',')[0]} · {ride.fare === 0 && (ride.promo_amount ?? 0) > 0 ? <span>Free ride</span> : formatXaf(ride.fare)}</p>
          <div className="mt-4 flex gap-1.5" aria-hidden="true">
            {(['pay', 'review', 'done'] as const).map((s, i) => <span key={s} className={`h-1 flex-1 rounded-full ${i <= ['pay', 'review', 'done'].indexOf(step) ? 'bg-[#FACC15]' : 'bg-white/25'}`} />)}
          </div>
        </div>

        <div className="p-6">
          {step === 'pay' && (
            <>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#047857]">Payment</p>
              {endInfo && <EndedEarly info={endInfo} place={ride.destination.split(',')[0]} />}
              {paid ? (
                <div className="mt-3 flex items-center gap-3 rounded-2xl bg-[#F0FDF4] p-4 ring-1 ring-[#BBF7D0]">
                  <CheckCircle2 size={22} className="shrink-0 text-[#047857]" />
                  <p className="text-sm font-semibold text-[#065F46]">{ride.fare === 0 ? 'Nothing to pay: this ride is our gift.' : isDirect(ride.payment_method) || ways?.direct?.state === 'received' ? `${formatXaf(ride.fare)} received by ${first}.` : isCash ? `${formatXaf(ride.fare)} paid in cash, confirmed by ${first}.` : `${formatXaf(ride.fare)} paid with ${paidBy}.`}</p>
                </div>
              ) : sent || isDirect(ride.payment_method) ? null : isCash ? (
                <div className="mt-3 rounded-2xl bg-[#FFFBEB] p-4 ring-1 ring-[#FDE68A]">
                  <p className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]"><Banknote size={18} className="text-[#B45309]" /> {`Please pay ${formatXaf(ride.fare)} in cash to ${first}.`}</p>
                  <p className="mt-1.5 flex items-center gap-1.5 text-xs text-[#854D0E]"><Loader2 size={12} className="animate-spin" /> Waiting for {first} to confirm the cash.</p>
                </div>
              ) : operator && down ? (
                <p role="alert" className="mt-3 flex items-start gap-2.5 rounded-2xl bg-[#FFFBEB] p-4 text-sm text-[#854D0E] ring-1 ring-[#FDE68A]"><TriangleAlert size={18} className="mt-0.5 shrink-0" /><span>{`${ride.payment_method} is not answering at the moment. Choose another way below.`}</span></p>
              ) : operator ? (
                <div className="mt-3 space-y-3">
                  <p className="flex items-center gap-2 text-sm font-semibold"><Smartphone size={18} className="text-[#B45309]" /> {`Pay ${formatXaf(ride.fare)} with ${ride.payment_method}`}</p>
                  <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="Mobile money number" className="w-full rounded-xl border border-[#E2E8F0] p-3 text-sm outline-none focus:border-[#047857]" />
                  <button onClick={payNow} disabled={busy || phone.replace(/\D/g, '').length < 9} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#0F172A] py-3 text-sm font-semibold text-white disabled:opacity-50">{busy ? <Loader2 size={16} className="animate-spin" /> : <Wallet size={16} />} Pay now</button>
                </div>
              ) : (
                <p className="mt-3 rounded-2xl bg-[#F8FAFC] p-4 text-sm text-[#334155]">Payment: {ride.payment_method}. {ride.payment_status === 'pending' ? 'Waiting for confirmation.' : ''}</p>
              )}
              {!paid && <DirectPay rideId={ride.id} amount={ride.fare} driver={first} ways={ways} reload={reload} cashToo={!isCash || isDirect(ride.payment_method)} />}
              {!paid && !sent && !isCash && (profile?.wallet_balance ?? 0) >= ride.fare && <button onClick={payWallet} disabled={busy} className="mt-3 min-h-[44px] w-full rounded-xl border border-[#CBD5E1] py-3 text-sm font-semibold text-[#0F172A] disabled:opacity-50">{`Pay from my wallet · ${formatXaf(profile?.wallet_balance ?? 0)} available`}</button>}
              {note && <p role="status" className="mt-3 text-xs text-[#475569]">{note}</p>}
              <button onClick={() => { setNote(''); setStep('review'); }} className="mt-5 w-full rounded-xl bg-[#047857] py-3.5 text-sm font-semibold text-white hover:bg-[#065F46]">
                {!paid && isCash && !isDirect(ride.payment_method) ? "I've paid · continue" : 'Continue'}
              </button>
            </>
          )}

          {step === 'review' && (
            <>
              <p className="text-[13px] font-semibold text-[#047857]">{`How was your trip with ${first}?`}</p>
              <FeedbackForm rideId={ride.id} driverName={driverName} onLater={onClose} onSent={(n) => { tell(ride.id, 'sent'); setHappy(n >= 4); setStep('done'); }} />
            </>
          )}

          {step === 'done' && (
            <div className="text-center">
              <p className="font-display text-xl font-semibold">Thank you!</p>
              <p className="mt-1 text-sm text-[#5B6B82]">Your review helps keep MboaExpress safe and reliable.</p>
              {happy && <KeepDriver driverId={ride.driver_id} name={first} />}
              <TripEndLine rideId={ride.id} happy={happy} onOpen={onOffer} />
              <div className="mt-5 grid grid-cols-2 gap-2">
                <button onClick={onClose} className="rounded-xl border border-[#E2E8F0] py-3 text-sm font-semibold text-[#475569]">Close</button>
                <button onClick={onBookAgain} className="rounded-xl bg-[#047857] py-3 text-sm font-semibold text-white">Book another ride</button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** The same, for a delivered errand or order (already paid). */
function ErrandFeedbackModal({ id, driverName, code, onClose }: { id: string; driverName: string; code: string; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[1100] flex items-end justify-center bg-[#0F172A]/50 backdrop-blur-sm sm:items-center sm:p-5" role="dialog" aria-modal="true" aria-label="Delivered">
      <div className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white p-6 shadow-2xl sm:rounded-3xl">
        <div className="flex items-start justify-between gap-3">
          <div><p className="text-xs font-semibold text-[#047857]"><span>Delivered</span> <span translate="no">· {code}</span></p><h2 className="mt-1 font-display text-xl font-semibold">{`How was ${driverName}?`}</h2></div>
          <button onClick={onClose} aria-label="Close" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#F1F5F9] text-[#475569]"><X size={16} /></button>
        </div>
        <FeedbackForm errandId={id} driverName={driverName} onLater={onClose} onSent={() => { tell(id, 'sent'); onClose(); }} />
      </div>
    </div>
  );
}

type Pending = { kind: 'ride'; ride: RideRequest } | { kind: 'errand'; id: string; code: string; driver: string };

/** Watches for a trip or errand that has just ended. `hold`: the person is busy on this page. */
export function FeedbackPrompt({ userId, hold, onBookAgain, onOffer }: { userId: string; hold: boolean; onBookAgain: () => void; onOffer: (view: 'deluxe' | 'club') => void }) {
  const [p, setP] = useState<Pending | null>(null);
  const open = useRef<string | null>(null);
  const seen = useRef<string | null>(null);
  const load = useCallback(async () => {
    if (open.current) {
      // Follow the payment while the window is open.
      const { data } = await supabase.from('ride_requests').select('*').eq('id', open.current).maybeSingle();
      if (data) setP((c) => (c?.kind === 'ride' && c.ride.id === (data as RideRequest).id ? { kind: 'ride', ride: data as RideRequest } : c));
      return;
    }
    const { data } = await supabase.rpc('pending_feedback');
    const f = data as { kind: 'ride' | 'errand'; id: string; at: string; code?: string; driver?: string } | null;
    if (!f || snoozed(f.id) || (hold && Date.now() - new Date(f.at).getTime() > 5 * 60_000)) return;
    // A trip that has just ended: the green dot reaches the destination first.
    if (seen.current !== f.id) { seen.current = f.id; window.setTimeout(() => void latest.current(), 3500); return; }
    if (f.kind === 'errand') { open.current = f.id; setP({ kind: 'errand', id: f.id, code: f.code ?? '', driver: f.driver || 'your courier' }); return; }
    const { data: ride } = await supabase.from('ride_requests').select('*').eq('id', f.id).maybeSingle();
    if (ride && !open.current) { open.current = f.id; setP({ kind: 'ride', ride: ride as RideRequest }); }
  }, [hold]);
  const latest = useRef(load); latest.current = load;
  useEffect(() => {
    const check = () => { if (document.visibilityState === 'visible') void latest.current(); };
    check();
    const channel = supabase.channel('end-of-trip').on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'ride_requests', filter: `user_id=eq.${userId}` }, check).subscribe();
    const t = window.setInterval(check, pollMs(30_000));
    window.addEventListener('focus', check); window.addEventListener(FEEDBACK_CHECK, check);
    return () => { supabase.removeChannel(channel); window.clearInterval(t); window.removeEventListener('focus', check); window.removeEventListener(FEEDBACK_CHECK, check); };
  }, [userId]);

  if (!p) return null;
  const id = p.kind === 'ride' ? p.ride.id : p.id;
  const close = () => { if (!snoozed(id)) tell(id, 'later'); open.current = null; setP(null); window.dispatchEvent(new CustomEvent(FEEDBACK_DONE, { detail: id })); };
  return p.kind === 'ride'
    ? <FinishTripModal ride={p.ride} driverName={p.ride.driver_name ?? 'your driver'} onClose={close} onOffer={(v) => { close(); onOffer(v); }} onBookAgain={() => { close(); onBookAgain(); }} />
    : <ErrandFeedbackModal id={p.id} code={p.code} driverName={p.driver} onClose={close} />;
}
