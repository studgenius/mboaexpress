// For drivers: the group visits that need a car, and those already accepted. The visitors
// show a code; the car is paid when the visit is over.
import { useCallback, useEffect, useState } from 'react';
import { CalendarClock, MapPin, Phone, UserRound, Users } from 'lucide-react';
import { ActionButton } from '@/components/ActionButton';
import { Card, PageHeader, Price, Spinner } from '@/components/ui';
import { supabase } from '@/lib/supabase';
import { say } from '@/lib/place';
import { showTripTime } from '@/lib/abroad';
import { formatXaf } from '@/lib/utils';
import { plainError } from '@/lib/jobs';

type Two = { en: string; fr: string };
interface Offer { id: string; at: string; until: string; title: Two; meet: string; pay: number }
interface Mine extends Offer { stops: Two; status: 'open' | 'confirmed' | 'review' | 'done' | 'cancelled'; car: 'accepted' | 'done'; guide: string | null; phone: string | null; people: number; boarded: number }

export function DriverVisits() {
  const [data, setData] = useState<{ offers: Offer[]; mine: Mine[] } | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState('');
  const [codes, setCodes] = useState<Record<string, string>>({});
  const load = useCallback(async () => { const { data: d, error } = await supabase.rpc('visit_jobs'); if (d) setData(d as { offers: Offer[]; mine: Mine[] }); else if (error) { setMsg({ ok: false, text: 'Could not load the visits.' }); setData((x) => x ?? { offers: [], mine: [] }); } }, []);
  useEffect(() => { void load(); const t = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 30_000); return () => window.clearInterval(t); }, [load]);
  if (!data) return <Spinner />;
  const act = async (fn: string, id: string, ok: string) => {
    setBusy(id); setMsg(null);
    const { data: r, error } = await supabase.rpc(fn, { p_departure: id });
    setBusy(''); setMsg(error ? { ok: false, text: plainError(error.message) } : { ok: true, text: r === 'review' ? 'No visitor was checked in: our team looks at this visit before paying.' : ok }); void load();
  };
  const board = async (id: string) => {
    setBusy(id); setMsg(null);
    const { data: r, error } = await supabase.rpc('visit_board', { p_departure: id, p_code: (codes[id] ?? '').trim() });
    const x = r as { ok: boolean; why?: string; people?: number } | null;
    setBusy(''); setMsg(error ? { ok: false, text: plainError(error.message) } : x?.ok ? { ok: true, text: x.people === 1 ? 'Code correct: 1 person' : `Code correct: ${x.people} people` } : { ok: false, text: x?.why === 'locked' ? 'Too many wrong codes. Contact support.' : 'This code is not right.' });
    if (x?.ok) { setCodes((c) => ({ ...c, [id]: '' })); void load(); }
  };
  const head = (v: Offer) => <div className="flex items-start gap-3"><div className="min-w-0 flex-1"><p translate="no" className="text-[12px] font-semibold text-[#7A5F0B]">{showTripTime(v.at)}</p><p translate="no" className="text-[15px] font-semibold leading-tight text-[#0F172A]">{say(v.title)}</p><p className="mt-1 flex items-start gap-1.5 text-xs text-[#5B6B82]"><MapPin size={13} className="mt-px shrink-0" /><span translate="no">{v.meet}</span></p><p className="mt-0.5 flex items-center gap-1.5 text-xs text-[#5B6B82]"><CalendarClock size={13} /><span>until</span> <span translate="no">{showTripTime(v.until, { hour: '2-digit', minute: '2-digit' })}</span></p></div><Price text={formatXaf(v.pay)} className="text-[15px]" /></div>;
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Group visits" subtitle="Drive visitors to historical places. The price is fixed, with no commission; only the tax is withheld." />
      {msg && <p role="status" className={`mb-4 rounded-2xl px-4 py-3 text-sm font-semibold ${msg.ok ? 'bg-[#F0FDF4] text-[#065F46]' : 'bg-[#FEF2F2] text-[#B91C1C]'}`}>{msg.text}</p>}
      {data.mine.length > 0 && <h2 className="mb-2 px-1 text-sm font-semibold text-[#0F172A]">My visits</h2>}
      <div className="space-y-2.5">{data.mine.map((v) => {
        const now = Date.now(), near = v.status === 'confirmed' && v.car === 'accepted' && now > Date.parse(v.at) - 3600_000, half = now > (Date.parse(v.at) + Date.parse(v.until)) / 2;
        return (
          <Card key={v.id} className="p-4">{head(v)}
            <p className="mt-2 text-xs text-[#475569]">{v.car === 'done' ? 'Finished and paid.' : v.status === 'open' ? 'Waiting: the visit is confirmed 24 hours before.' : v.status === 'confirmed' ? 'Confirmed: be there 15 minutes early.' : 'Our team is looking at this visit.'}</p>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#5B6B82]"><span className="flex items-center gap-1"><Users size={13} /><span>{`${v.people} visitors, ${v.boarded} checked in`}</span></span>{v.guide && <span className="flex items-center gap-1"><UserRound size={13} /><span translate="no">{v.guide}</span></span>}</p>
            {v.phone && <a href={`tel:${v.phone}`} className="mt-1 inline-flex min-h-[44px] items-center gap-2 text-[13px] font-semibold text-[#047857]"><Phone size={15} /> <span>Call the agency</span></a>}
            {near && <form onSubmit={(e) => { e.preventDefault(); void board(v.id); }} className="mt-3 flex gap-2"><input value={codes[v.id] ?? ''} onChange={(e) => setCodes((c) => ({ ...c, [v.id]: e.target.value.replace(/\D/g, '').slice(0, 6) }))} inputMode="numeric" aria-label="Code of the visitor" placeholder="Code of the visitor" className="min-h-[46px] min-w-0 flex-1 rounded-xl border border-[#CBD5E1] px-3 text-base tracking-widest outline-none focus:border-[#047857]" /><button disabled={busy === v.id || (codes[v.id] ?? '').length !== 6} className="min-h-[46px] rounded-xl bg-[#0F172A] px-4 text-sm font-semibold text-white disabled:opacity-50">Check</button></form>}
            {near && half && <ActionButton onClick={() => void act('visit_finish', v.id, 'Visit finished. The amount is in your wallet.')} phase={busy === v.id ? 'busy' : 'idle'} className="mt-3 w-full">The visit is finished</ActionButton>}
            {v.status === 'open' && <button disabled={busy === v.id} onClick={() => void act('visit_leave', v.id, 'Given back. Another driver is asked.')} className="mt-1 min-h-[44px] text-[13px] font-semibold text-[#475569] underline underline-offset-2">I can no longer come</button>}
          </Card>
        ); })}</div>
      <h2 className="mb-2 mt-5 px-1 text-sm font-semibold text-[#0F172A]">Visits looking for a car</h2>
      {data.offers.length === 0 ? <Card className="p-5 text-center text-[13px] text-[#5B6B82]">None for now. We send you a message when a group needs a car and you are free.</Card>
        : <div className="space-y-2.5">{data.offers.map((v) => <Card key={v.id} className="p-4">{head(v)}<ActionButton onClick={() => void act('visit_accept', v.id, 'Accepted. We confirm the visit 24 hours before.')} phase={busy === v.id ? 'busy' : 'idle'} className="mt-3 w-full">I take part with my car</ActionButton></Card>)}</div>}
    </div>
  );
}
