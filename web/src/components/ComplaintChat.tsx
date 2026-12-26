// Team: the chat of the trip a complaint is about. Only while the complaint is
// open, and every opening is written in the security log.
import { DriverCancels } from '@/components/CancelFee';
import { useEffect, useState } from 'react';
import { Loader2, MessageSquare, Phone, ShieldCheck } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { job } from '@/lib/jobs';
import { formatXaf } from '@/lib/utils';
import { isOurs, plain } from '@/lib/messages';

interface Chat { messages: { id: string; from: 'customer' | 'driver'; automatic: boolean; body: string; at: string }[]; calls: { from: 'customer' | 'driver'; at: string }[]; arrived_at: string | null; status: string }
interface NoShowRow { kind: 'no_show' | 'late_cancel' | 'on_the_way'; prepaid: boolean; fee: number; waited_min: number; waived_at: string | null }
const at = (d: string) => new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export function ComplaintChat({ complaintId, rideId }: { complaintId: string; rideId: string }) {
  const [chat, setChat] = useState<Chat | null>(null);
  const [miss, setMiss] = useState<NoShowRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const loadMiss = () => { void supabase.from('no_shows').select('kind, prepaid, fee, waited_min, waived_at').eq('ride_id', rideId).maybeSingle().then(({ data }) => setMiss((data as NoShowRow | null) ?? null)); };
  useEffect(loadMiss, [rideId]);
  const run = async (f: () => Promise<void>) => { setBusy(true); setError(''); try { await f(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } setBusy(false); };
  const who = (f: 'customer' | 'driver') => (f === 'driver' ? 'Driver' : 'Passenger');
  const lines = chat ? [...chat.messages.map((m) => ({ ...m, call: false })), ...chat.calls.map((c, i) => ({ id: `c${i}`, from: c.from, at: c.at, body: '', automatic: false, call: true }))].sort((a, b) => a.at.localeCompare(b.at)) : [];
  return (
    <div className="mt-3 space-y-2">
      <DriverCancels rideId={rideId} />
      {miss && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#FFFBEB] p-3 text-xs text-[#854D0E]">
          <span><span className="font-semibold">{miss.kind === 'no_show' ? 'Passenger did not come' : miss.kind === 'on_the_way' ? 'Cancelled while the driver was coming' : 'Cancelled after the free time'}</span> · <span>{`driver waited ${miss.waited_min} min`}</span> · <span>{miss.fee > 0 ? `fee ${formatXaf(miss.fee)}` : 'no fee'}</span></span>
          {miss.waived_at ? <span className="font-semibold text-[#047857]">Cancelled by the team</span> : <button disabled={busy} onClick={() => { const note = window.prompt('Why cancel this missed ride? The passenger gets the fee back; the driver keeps it.'); if (note) void run(async () => { await job('admin_waive_no_show', { p_ride: rideId, p_note: note }); loadMiss(); }); }} className="min-h-[36px] rounded-lg border border-[#FDE68A] bg-white px-3 font-semibold">Cancel and refund</button>}
        </div>
      )}
      {!chat ? <button disabled={busy} onClick={() => void run(async () => setChat(await job<Chat>('admin_complaint_chat', { p_complaint: complaintId })))} className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#E2E8F0] text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC]">{busy ? <Loader2 size={14} className="animate-spin" /> : <MessageSquare size={14} />} Read the chat of this trip</button> : (
        <div className="rounded-xl bg-[#F8FAFC] p-3">
          <p className="flex items-center gap-1.5 text-[12px] text-[#5B6B82]"><ShieldCheck size={13} className="shrink-0 text-[#047857]" /> <span>This reading is recorded in the Security Center.</span></p>
          {lines.length === 0 ? <p className="mt-2 text-xs text-[#5B6B82]">No message and no call on this trip.</p> : <ul className="mt-2 max-h-72 space-y-2 overflow-y-auto">{lines.map((m) => (
            <li key={m.id} className="text-xs"><span className="font-semibold">{who(m.from)}</span> <span className="text-[#5B6B82]">{at(m.at)}</span>
              {m.call ? <span className="flex items-center gap-1 text-[#475569]"><Phone size={12} /> Called</span> : <span translate={isOurs(m) ? undefined : 'no'} className="block whitespace-pre-wrap break-words text-[#334155]">{plain(m.body)}</span>}</li>
          ))}</ul>}
        </div>
      )}
      {error && <p role="alert" className="text-xs font-medium text-[#B91C1C]">{error}</p>}
    </div>
  );
}
