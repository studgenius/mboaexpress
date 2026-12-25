// Call and Share for an active trip.
// Call: the call-bridge function decides. With a voice provider configured
// (Africa's Talking) it calls you and connects you without showing numbers;
// otherwise it returns the other person's number and the phone's dialler opens.
// Share: a private link anyone can open to follow the trip live, sent with the
// phone's share menu, or WhatsApp / SMS / copy on computers.
import { useState } from 'react';
import { Check, Copy, Loader2, MessageCircle, Phone, Share2, Smartphone, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { copyText } from '@/lib/clipboard';

const btn = 'flex items-center justify-center gap-1.5 rounded-xl border border-[#E2E8F0] py-2.5 text-xs font-semibold text-[#334155] transition hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-40';

async function functionError(error: unknown): Promise<string> {
  const ctx = (error as { context?: Response }).context;
  try { const body = ctx ? await ctx.json() : null; if (body?.error) return String(body.error); } catch { /* keep default */ }
  return 'Could not start the call. Please try again.';
}

export function CallButton({ rideId, disabled, label = 'Call', className = '' }: { rideId: string; disabled?: boolean; label?: string; className?: string }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  const call = async () => {
    setBusy(true); setNote('');
    const { data, error } = await supabase.functions.invoke('call-bridge', { body: { ride_id: rideId } });
    setBusy(false);
    window.dispatchEvent(new Event('mbx-messages')); // the waiting countdown notes the call
    if (error) { setNote(await functionError(error)); return; }
    const res = data as { mode: 'direct' | 'bridge'; phone?: string; name?: string; note?: string };
    if (res.mode === 'bridge') { setNote(`We're calling your phone now to connect you with ${res.name || 'them'}.`); return; }
    if (res.phone) {
      if (res.note) setNote(res.note);
      window.location.href = `tel:${res.phone.replace(/[^\d+]/g, '')}`;
    }
  };

  return (
    <div className={`relative ${className}`}>
      <button onClick={call} disabled={disabled || busy} className={`${btn} w-full`}>
        {busy ? <Loader2 size={14} className="animate-spin" /> : <Phone size={14} />} {label}
      </button>
      {note && (
        <p role="status" className="absolute left-0 right-0 top-full z-10 mt-1 rounded-lg bg-[#0F172A] px-2.5 py-1.5 text-[11px] font-medium text-white shadow-card">
          {note} <button onClick={() => setNote('')} className="ml-1 underline">OK</button>
        </p>
      )}
    </div>
  );
}

interface ShareInfo { driverName?: string | null; vehicle?: string | null; plate?: string | null; pickup: string; destination: string }

export function ShareTripButton({ rideId, info, disabled }: { rideId: string; info: ShareInfo; disabled?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<{ url: string; text: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  const share = async () => {
    setBusy(true); setError('');
    const { data, error: err } = await supabase.rpc('create_trip_share', { p_ride: rideId });
    setBusy(false);
    if (err || !data) { setError(err?.message.includes('TRIP_ENDED') ? 'This trip has ended.' : 'Could not create the link.'); return; }
    const url = `${window.location.origin}/?track=${data as string}`;
    const place = (s: string) => s.split(',')[0];
    const car = [info.vehicle, info.plate].filter(Boolean).join(' ');
    const text = `I'm on a MboaExpress ride${info.driverName ? ` with ${info.driverName.split(' ')[0]}` : ''}${car ? ` (${car})` : ''} from ${place(info.pickup)} to ${place(info.destination)}. Follow my trip live:`;
    if (typeof navigator.share === 'function') {
      try { await navigator.share({ title: 'My MboaExpress trip', text, url }); return; } catch (e) { if ((e as Error).name === 'AbortError') return; }
    }
    setSheet({ url, text });
  };

  const copy = async () => {
    if (!sheet) return;
    if (await copyText(`${sheet.text} ${sheet.url}`)) { setCopied(true); window.setTimeout(() => setCopied(false), 2000); }
  };

  return (
    <>
      <button onClick={share} disabled={disabled || busy} className={btn}>
        {busy ? <Loader2 size={14} className="animate-spin" /> : <Share2 size={14} />} Share
      </button>
      {error && <p className="col-span-3 text-[12px] text-[#DC2626]">{error}</p>}
      {sheet && (
        <div className="fixed inset-0 z-[1100] flex items-end justify-center bg-[#0F172A]/50 backdrop-blur-sm sm:items-center sm:p-5" role="dialog" aria-modal="true" aria-label="Share your trip">
          <div className="w-full max-w-md rounded-t-3xl bg-white p-6 shadow-2xl sm:rounded-3xl">
            <div className="mb-4 flex items-start justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#047857]">Share your trip</p>
                <p className="mt-1 text-sm text-[#475569]">Anyone with this link can follow your trip live until it ends. No phone numbers are shown.</p>
              </div>
              <button onClick={() => setSheet(null)} className="rounded-full bg-[#F1F5F9] p-2 text-[#475569] hover:bg-[#E2E8F0]" aria-label="Close"><X size={18} /></button>
            </div>
            <p className="mb-4 break-all rounded-xl bg-[#F8FAFC] p-3 text-xs text-[#334155]">{sheet.text} {sheet.url}</p>
            <div className="grid grid-cols-3 gap-2">
              <a href={`https://wa.me/?text=${encodeURIComponent(`${sheet.text} ${sheet.url}`)}`} target="_blank" rel="noreferrer" className={`${btn} border-[#BBF7D0] bg-[#F0FDF4] text-[#15803D]`}><MessageCircle size={14} /> WhatsApp</a>
              <a href={`sms:?&body=${encodeURIComponent(`${sheet.text} ${sheet.url}`)}`} className={btn}><Smartphone size={14} /> SMS</a>
              <button onClick={copy} className={btn}>{copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copied' : 'Copy'}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
