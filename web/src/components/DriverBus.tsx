// The driver's bus line: start, seats left, turn round, end. Made to be used
// at a stop, with large buttons, never while driving.
import { useCallback, useEffect, useState } from 'react';
import { ArrowLeftRight, BusFront, Loader2, MapPin, Square } from 'lucide-react';
import { Card, EmptyState, PageHeader, SectionHeader, Spinner } from '@/components/ui';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { announceBusRun, useBusShare, type BusShare, type MyBus, type Seats } from '@/lib/bus';

const SHARE: Record<BusShare, { text: string; tone: string }> = {
  waiting: { text: 'Looking for your position…', tone: 'bg-[#F1F5F9] text-[#475569]' },
  ok: { text: 'Passengers see your bus on the map.', tone: 'bg-[#ECFDF5] text-[#047857]' },
  far: { text: 'You are far from the line, so the bus is not on the map.', tone: 'bg-[#FFFBEB] text-[#B45309]' },
  off: { text: 'Location is off. Turn it on so that passengers see your bus.', tone: 'bg-[#FEF2F2] text-[#B91C1C]' },
  offline: { text: 'No connection. Your position is sent again as soon as it is back.', tone: 'bg-[#FFFBEB] text-[#B45309]' },
};
const SEAT_BUTTONS: Array<{ id: Seats; label: string; on: string }> = [
  { id: 'free', label: 'Seats free', on: 'border-[#047857] bg-[#047857] text-white' },
  { id: 'few', label: 'Few seats', on: 'border-[#B45309] bg-[#B45309] text-white' },
  { id: 'full', label: 'Full', on: 'border-[#B91C1C] bg-[#B91C1C] text-white' },
];
const why = (m: string) => (m.includes('TRIP_RUNNING') ? 'Finish your current trip first.' : m.includes('NOT_YOUR_LINE') ? 'You may not drive this line. Ask the team.' : m.includes('NO_RUN') ? 'This run has already ended.' : 'No connection, try again');

export function DriverBus() {
  const { profile, refreshProfile } = useAuth();
  const [data, setData] = useState<MyBus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const share = useBusShare();
  const load = useCallback(async () => {
    const { data: d, error: e } = await supabase.rpc('my_bus');
    if (e) { setError(why('')); return; }
    setData(d as MyBus);
  }, []);
  useEffect(() => { void load(); }, [load, profile?.is_online]);

  const act = async (fn: string, args: Record<string, unknown> = {}) => {
    if (busy) return;
    setBusy(true); setError('');
    const { error: e } = await supabase.rpc(fn, args);
    if (e) setError(why(e.message));
    if (fn === 'bus_start' && !e) { await refreshProfile(); announceBusRun(true); }
    if (fn === 'bus_stop' && !e) announceBusRun(false);
    await load();
    setBusy(false);
  };

  if (!data) return error ? <Card className="p-5"><p role="alert" className="text-sm font-semibold text-[#B91C1C]">{error}</p><button onClick={() => { setError(''); void load(); }} className="mt-3 min-h-[44px] rounded-xl bg-[#0F172A] px-4 text-sm font-semibold text-white">Try again</button></Card> : <Spinner />;
  const { run } = data;
  const line = run && data.lines.find((l) => l.id === run.line_id);
  return (
    <>
      <PageHeader title="My bus line" subtitle="Put your bus on the map. Passengers see where it is and if there are seats, not who drives." tone="sky" />
      <div className="mx-auto max-w-2xl space-y-4">
        {error && <p role="alert" className="rounded-xl bg-[#FEF2F2] px-4 py-3 text-sm font-semibold text-[#B91C1C]">{error}</p>}
        {run ? (
          <>
            <Card className="p-5">
              <div className="flex items-center gap-4">
                <span translate="no" className="flex h-14 min-w-14 items-center justify-center rounded-xl bg-[#1D4ED8] px-2 font-display text-2xl font-bold text-white">{line?.code ?? '–'}</span>
                <p className="min-w-0"><span className="block text-[11px] text-[#64748B]">Towards</span><b translate="no" className="block font-display text-lg text-[#0F172A]">{run.direction ? line?.from : line?.to}</b></p>
              </div>
              <p role="status" className={`mt-4 flex items-start gap-2 rounded-xl px-3.5 py-2.5 text-xs font-semibold ${SHARE[share].tone}`}><MapPin size={14} className="mt-0.5 shrink-0" /> <span>{SHARE[share].text}</span></p>
            </Card>
            <Card className="p-5">
              <SectionHeader title="Seats left" subtitle="Tap at a stop, never while driving." />
              <div className="grid grid-cols-3 gap-2.5">
                {SEAT_BUTTONS.map((s) => <button key={s.id} disabled={busy} aria-pressed={run.seats === s.id} onClick={() => act('bus_update', { p_seats: s.id })} className={`min-h-[72px] rounded-2xl border-2 px-1 text-sm font-bold transition disabled:opacity-70 ${run.seats === s.id ? s.on : 'border-[#E2E8F0] bg-white text-[#334155]'}`}>{s.label}</button>)}
              </div>
            </Card>
            <div className="grid grid-cols-2 gap-2.5">
              <button disabled={busy} onClick={() => act('bus_update', { p_direction: run.direction ? 0 : 1 })} className="flex min-h-[56px] items-center justify-center gap-2 rounded-2xl border border-[#E2E8F0] bg-white text-sm font-semibold text-[#0F172A] disabled:opacity-60"><ArrowLeftRight size={17} /> Turn round</button>
              <button disabled={busy} onClick={() => act('bus_stop')} className="flex min-h-[56px] items-center justify-center gap-2 rounded-2xl bg-[#0F172A] text-sm font-semibold text-white disabled:opacity-60">{busy ? <Loader2 size={17} className="animate-spin" /> : <Square size={15} />} End the line</button>
            </div>
          </>
        ) : data.lines.length === 0 ? (
          <Card><EmptyState icon={<BusFront size={22} />} title="No line yet" subtitle="The MboaExpress team chooses the drivers of each line." /></Card>
        ) : (
          <Card className="p-5">
            <SectionHeader title="Start a line" subtitle="Ride requests stop while you drive a line." />
            <div className="space-y-4">
              {data.lines.map((l) => (
                <div key={l.id} className="rounded-2xl border border-[#E2E8F0] p-4">
                  <p className="flex items-center gap-2.5 text-sm font-semibold"><span translate="no" className="flex h-9 min-w-9 items-center justify-center rounded-lg bg-[#1D4ED8] px-1.5 font-display text-white">{l.code}</span><span translate="no">{l.name}</span></p>
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    {([[0, l.to], [1, l.from]] as const).map(([d, to]) => <button key={d} disabled={busy} onClick={() => act('bus_start', { p_line: l.id, p_direction: d })} className="min-h-[52px] rounded-xl bg-[#1D4ED8] px-3 text-sm font-semibold text-white disabled:opacity-60"><span>Towards</span> <span translate="no">{to}</span></button>)}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        )}
        <p className="px-1 text-xs text-[#64748B]">Your position is only used while you drive the line. It is erased when you end it.</p>
      </div>
    </>
  );
}
