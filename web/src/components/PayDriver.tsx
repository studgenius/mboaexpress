// Paying the driver's own mobile money number, from both sides, and the driver's numbers.
import { useCallback, useEffect, useState } from 'react';
import { Banknote, CheckCircle2, ChevronLeft, ChevronRight, Copy, Loader2, Smartphone, TriangleAlert } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { job, plainError } from '@/lib/jobs';
import { pollMs } from '@/lib/connectivity';
import { formatXaf } from '@/lib/utils';
import { OPERATOR, showPhone, type DirectOperator, type PayNumber, type PayWays } from '@/lib/pay-ways';
import { Card } from '@/components/ui';

const Badge = ({ op }: { op: DirectOperator }) => <span translate="no" className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[11px] font-bold ${OPERATOR[op].cls}`}>{OPERATOR[op].short}</span>;
const android = /android/i.test(navigator.userAgent);

/** The passenger: send it to the driver, or cash. */
export function DirectPay({ rideId, amount, driver, ways, reload, cashToo }: { rideId: string; amount: number; driver: string; ways: PayWays | null; reload: () => Promise<void>; cashToo: boolean }) {
  const [pick, setPick] = useState<PayNumber | null>(null);
  const [cash, setCash] = useState(false);
  const [ref, setRef] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const d = ways?.direct ?? null;
  const send = async () => {
    if (!pick) return;
    setBusy(true); setError('');
    try { await job('paid_driver_direct', { p_ride: rideId, p_operator: pick.operator, p_ref: ref.trim() || null }); setPick(null); await reload(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    setBusy(false);
  };
  const copy = async () => { try { await navigator.clipboard.writeText(pick!.phone.replace(/^237/, '')); setCopied(true); window.setTimeout(() => setCopied(false), 2000); } catch { /* not allowed: the number is on the screen */ } };

  if (d?.state === 'sent') return <p role="status" className="mt-3 flex items-start gap-2.5 rounded-2xl bg-[#FDFBF4] p-4 text-sm text-[#475569] ring-1 ring-[#E9DDB4]"><Loader2 size={17} className="mt-0.5 shrink-0 animate-spin text-[#A8861B]" /><span>{`${driver} is checking the money on their phone. You can go on: this updates by itself.`}</span></p>;
  if (d?.state === 'checking' || d?.state === 'not_paid') return <p role="status" className="mt-3 rounded-2xl bg-[#FFFBEB] p-4 text-sm text-[#854D0E] ring-1 ring-[#FDE68A]">{`${driver} has not received the money. Our team is checking with both of you. Keep the SMS from your operator.`}</p>;

  if (pick) return (
    <div className="mt-3">
      <button type="button" onClick={() => setPick(null)} className="-ml-2 flex min-h-[44px] items-center gap-1 px-2 text-[13px] font-semibold text-[#475569]"><ChevronLeft size={16} /> <span>Other ways to pay</span></button>
      <div className="rounded-2xl border border-[#E9DDB4] bg-[#FDFBF4] p-4">
        <div className="flex items-center gap-3"><Badge op={pick.operator} /><span className="min-w-0 flex-1"><b translate="no" className="block text-lg tabular-nums leading-tight text-[#0F172A]">{showPhone(pick.phone)}</b><span translate="no" className="block truncate text-[13px] text-[#475569]">{pick.holder}</span></span>
          <button type="button" onClick={() => void copy()} className="flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-[#E9DDB4] bg-white px-3 text-[13px] font-semibold text-[#0F172A]"><Copy size={14} /> <span>{copied ? 'Copied' : 'Copy'}</span></button></div>
        <p className="mt-3 flex items-baseline justify-between border-t border-[#E9DDB4] pt-3 text-sm"><span className="text-[#475569]">Amount to send</span><b translate="no" className="text-xl text-[#0F172A]">{formatXaf(amount)}</b></p>
      </div>
      <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-[13px] leading-relaxed text-[#334155]">
        <li><span>Open your mobile money app, or dial</span> {android ? <a translate="no" href={`tel:${encodeURIComponent(OPERATOR[pick.operator].dial)}`} className="font-bold text-[#047857] underline">{OPERATOR[pick.operator].dial}</a> : <b translate="no">{OPERATOR[pick.operator].dial}</b>}</li>
        <li><span>Before your code, check that this name appears:</span> <b translate="no">{pick.holder}</b></li>
        <li>Come back here and tell us it is sent.</li>
      </ol>
      <label className="mt-3 block text-xs font-semibold text-[#5B6B82]"><span>Number of the transaction, in the SMS (optional)</span>
        <input value={ref} onChange={(e) => setRef(e.target.value.slice(0, 40))} autoComplete="off" autoCapitalize="characters" className="mt-1 w-full rounded-xl border border-[#E2E8F0] bg-white p-3 text-base font-normal text-[#0F172A] outline-none focus:border-[#047857]" /></label>
      {error && <p role="alert" className="mt-2 text-xs font-semibold text-[#B91C1C]">{error}</p>}
      <button type="button" onClick={() => void send()} disabled={busy} className="mt-3 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#0F172A] text-sm font-semibold text-white disabled:opacity-50">{busy && <Loader2 size={16} className="animate-spin" />}<span>I have sent it</span></button>
      <p className="mt-2 text-xs text-[#5B6B82]">Your operator may charge its usual fee. MboaExpress never asks for your secret code.</p>
    </div>
  );

  const numbers = ways?.numbers ?? [];
  if (numbers.length === 0 && !cashToo) return null;
  return (
    <div className="mt-3">
      {d?.state === 'refused' && <p role="alert" className="mb-3 flex items-start gap-2 rounded-2xl bg-[#FEF2F2] p-3.5 text-[13px] text-[#991B1B] ring-1 ring-[#FECACA]"><TriangleAlert size={16} className="mt-0.5 shrink-0" /><span>{`${driver} has not received it. Check the number and the name in the SMS from your operator, then try again or pay in cash.`}</span></p>}
      <p className="text-[13px] font-semibold text-[#0F172A]">{cashToo ? 'Other ways to pay' : 'Or send it to your driver'}</p>
      <ul className="mt-1.5 space-y-2">
        {numbers.map((n) => (
          <li key={n.operator}><button type="button" onClick={() => { setError(''); setCash(false); setPick(n); }} className="flex min-h-[60px] w-full items-center gap-3 rounded-2xl border border-[#ECE8DD] bg-white px-3 py-2 text-left hover:bg-[#FDFBF4]"><Badge op={n.operator} /><span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-[#0F172A]">{`${OPERATOR[n.operator].name} of your driver`}</span><span className="block text-xs text-[#5B6B82]">Straight to their phone</span></span><ChevronRight size={17} className="shrink-0 text-[#A8861B]" /></button></li>
        ))}
        {cashToo && <li><button type="button" onClick={() => setCash(!cash)} aria-expanded={cash} className="flex min-h-[60px] w-full items-center gap-3 rounded-2xl border border-[#ECE8DD] bg-white px-3 py-2 text-left hover:bg-[#FDFBF4]"><span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#FDFBF4] text-[#A8861B] ring-1 ring-[#E9DDB4]"><Banknote size={18} /></span><span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-[#0F172A]">Cash</span><span className="block text-xs text-[#5B6B82]">{cash ? `Give ${formatXaf(amount)} to ${driver}, who confirms it on their phone.` : 'Your driver confirms it on their phone'}</span></span></button></li>}
      </ul>
    </div>
  );
}

interface Waiting { ride_id: string; operator: DirectOperator; phone: string; amount: number; ref: string | null; sent_at: string }
/** The driver: money a passenger says they have sent. Stays until answered. */
export function DirectToAnswer({ userId }: { userId: string }) {
  const [list, setList] = useState<Waiting[]>([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    const { data } = await supabase.from('direct_payments').select('ride_id, operator, phone, amount, ref, sent_at').eq('driver_id', userId).eq('state', 'sent').order('sent_at');
    if (data) setList(data as Waiting[]);
  }, [userId]);
  useEffect(() => {
    void load();
    const look = () => { if (document.visibilityState === 'visible') void load(); };
    const t = window.setInterval(look, pollMs(8000)); window.addEventListener('focus', look);
    return () => { window.clearInterval(t); window.removeEventListener('focus', look); };
  }, [load]);
  const answer = async (w: Waiting, yes: boolean) => {
    setBusy(w.ride_id); setError('');
    const { error: e } = await supabase.rpc('answer_direct_payment', { p_ride: w.ride_id, p_received: yes });
    if (e) setError(plainError(e.message)); else setList((l) => l.filter((x) => x.ride_id !== w.ride_id));
    setBusy('');
  };
  if (list.length === 0) return null;
  return (
    <section aria-label="Did you receive this money?" className="mb-4 space-y-3">
      {list.map((w) => (
        <div key={w.ride_id} className="rounded-2xl border border-[#E9DDB4] bg-[#FDFBF4] p-4">
          <div className="flex items-start gap-3"><Badge op={w.operator} />
            <div className="min-w-0 flex-1"><p className="text-sm font-semibold text-[#0F172A]">{`Did you receive ${formatXaf(w.amount)}?`}</p>
              <p className="mt-0.5 text-[13px] text-[#475569]"><span>Your passenger says it is sent to</span> <b translate="no">{showPhone(w.phone)}</b>{w.ref && <span translate="no" className="block text-xs text-[#5B6B82]">Ref. {w.ref}</span>}</p>
              <p className="mt-1.5 text-xs font-semibold text-[#92400E]">Look at your own balance, not at the passenger's screen: an SMS can be faked.</p></div></div>
          {error && <p role="alert" className="mt-2 text-xs font-semibold text-[#B91C1C]">{error}</p>}
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button onClick={() => void answer(w, false)} disabled={Boolean(busy)} className="min-h-[48px] rounded-xl border border-[#E2E8F0] bg-white px-2 text-sm font-semibold text-[#B91C1C] disabled:opacity-50">Not received</button>
            <button onClick={() => void answer(w, true)} disabled={Boolean(busy)} className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#047857] px-2 text-sm font-semibold text-white disabled:opacity-50">{busy === w.ride_id ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}<span>Received</span></button>
          </div>
        </div>
      ))}
    </section>
  );
}

/** The driver's wallet page: where passengers can pay them directly. */
export function PayNumbers({ userId, name }: { userId: string; name: string }) {
  const [list, setList] = useState<PayNumber[] | null>(null);
  const [edit, setEdit] = useState<DirectOperator | null>(null);
  const [phone, setPhone] = useState('');
  const [holder, setHolder] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(async () => { const { data } = await supabase.from('driver_pay_numbers').select('operator, phone, holder').eq('driver_id', userId); if (data) setList(data as PayNumber[]); }, [userId]);
  useEffect(() => { void load(); }, [load]);
  if (!list) return null;
  const save = async (remove = false) => {
    if (!edit) return;
    setBusy(true); setError('');
    const { error: e } = await supabase.rpc('save_pay_number', { p_operator: edit, p_phone: remove ? '' : phone, p_holder: holder });
    setBusy(false);
    if (e) setError(/INVALID_PHONE/.test(e.message) ? 'Check the number: nine digits, starting with 6.' : plainError(e.message)); else { setEdit(null); await load(); }
  };
  const input = 'mt-1 w-full rounded-xl border border-[#E2E8F0] bg-white p-3 text-base font-normal text-[#0F172A] outline-none focus:border-[#047857]';
  return (
    <Card className="p-5">
      <p className="flex items-center gap-2 text-sm font-semibold"><Smartphone size={16} className="text-[#A8861B]" /> <span>Be paid directly by your passengers</span></p>
      <p className="mt-1 text-[13px] text-[#5B6B82]">They see these numbers at the end of the trip. The money goes straight to you; the commission is noted, as with cash.</p>
      <ul className="mt-2 divide-y divide-[#F1EEE5]">
        {(['mtn', 'orange'] as const).map((op) => {
          const n = list.find((x) => x.operator === op);
          return (
            <li key={op} className="py-2.5">
              <div className="flex items-center gap-3"><Badge op={op} />
                <span translate="no" className="min-w-0 flex-1"><b className="block text-sm font-semibold text-[#0F172A]">{n ? showPhone(n.phone) : OPERATOR[op].name}</b>{n && <span className="block truncate text-xs text-[#5B6B82]">{n.holder}</span>}</span>
                {edit !== op && <button onClick={() => { setError(''); setEdit(op); setPhone(n ? showPhone(n.phone) : ''); setHolder(n?.holder ?? name); }} className="min-h-[44px] rounded-xl px-3 text-[13px] font-semibold text-[#047857]">{n ? 'Change' : 'Add'}</button>}</div>
              {edit === op && (
                <form onSubmit={(e) => { e.preventDefault(); void save(); }} className="mt-2 rounded-2xl bg-[#FDFBF4] p-3.5">
                  <label className="block text-xs font-semibold text-[#5B6B82]"><span>Your number</span><input value={phone} onChange={(e) => setPhone(e.target.value.replace(/[^\d\s+]/g, ''))} inputMode="tel" autoComplete="tel-national" placeholder="6 70 00 00 00" className={input} /></label>
                  <label className="mt-2 block text-xs font-semibold text-[#5B6B82]"><span>Name shown on this account</span><input value={holder} onChange={(e) => setHolder(e.target.value.slice(0, 60))} className={input} /></label>
                  <p className="mt-1.5 text-xs text-[#5B6B82]">Passengers check this name before they pay: write it exactly as your operator shows it.</p>
                  {error && <p role="alert" className="mt-2 text-xs font-semibold text-[#B91C1C]">{error}</p>}
                  <div className="mt-3 flex flex-wrap gap-2"><button type="submit" disabled={busy || phone.replace(/\D/g, '').length < 9 || holder.trim().length < 3} className="min-h-[44px] flex-1 rounded-xl bg-[#047857] px-4 text-sm font-semibold text-white disabled:opacity-50">Save</button>
                    <button type="button" onClick={() => setEdit(null)} className="min-h-[44px] rounded-xl border border-[#E2E8F0] bg-white px-4 text-sm font-semibold text-[#475569]">Cancel</button>
                    {n && <button type="button" onClick={() => void save(true)} disabled={busy} className="min-h-[44px] rounded-xl px-3 text-sm font-semibold text-[#B91C1C]">Remove</button>}</div>
                </form>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
