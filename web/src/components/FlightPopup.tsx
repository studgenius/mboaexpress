// Flight details for the driver of an airport trip: status, times and a
// short briefing (written by AI when configured, otherwise by rules).
import { useCallback, useEffect, useState } from 'react';
import { Loader2, Plane, PlaneLanding, PlaneTakeoff, RefreshCw, Sparkles, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';

interface Leg { iata: string | null; airport: string | null; scheduled: string | null; estimated: string | null; terminal: string | null; gate: string | null; baggage?: string | null; delayMin: number | null }
interface FlightResponse {
  context: { flight_number: string; direction: 'pickup' | 'dropoff' | null; airport_iata: string | null };
  info: { airline: string | null; status: string | null; departure: Leg; arrival: Leg } | null;
  briefing: { headline: string; advice: string; beThereAt: string | null; model: string };
  live: boolean;
  checked_at: string;
}

const hhmm = (s: string | null) => (s && /T(\d{2}:\d{2})/.exec(s)?.[1]) || '—';
const STATUS: Record<string, { label: string; cls: string }> = {
  scheduled: { label: 'Scheduled', cls: 'bg-[#EFF6FF] text-[#1D4ED8]' },
  active: { label: 'In the air', cls: 'bg-[#ECFDF5] text-[#047857]' },
  landed: { label: 'Landed', cls: 'bg-[#ECFDF5] text-[#047857]' },
  cancelled: { label: 'Cancelled', cls: 'bg-[#FEF2F2] text-[#B91C1C]' },
  diverted: { label: 'Diverted', cls: 'bg-[#FFF7ED] text-[#C2410C]' },
  incident: { label: 'Incident', cls: 'bg-[#FEF2F2] text-[#B91C1C]' },
};

export function useFlightDetails(rideId: string | null) {
  const [data, setData] = useState<FlightResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    if (!rideId) return;
    setLoading(true); setError('');
    const { data: res, error: err } = await supabase.functions.invoke('flight-info', { body: { ride_id: rideId } });
    setLoading(false);
    if (err || !res || (res as { error?: string }).error) { setError('Flight details are not available right now.'); return; }
    setData(res as FlightResponse);
  }, [rideId]);
  return { data, loading, error, load };
}

export function FlightPopup({ rideId, flightNumber, onClose }: { rideId: string; flightNumber: string; onClose: () => void }) {
  const { data, loading, error, load } = useFlightDetails(rideId);
  useEffect(() => { load(); }, [load]);
  const status = data?.info?.status ? STATUS[data.info.status] ?? { label: data.info.status, cls: 'bg-[#F1F5F9] text-[#475569]' } : null;
  const pickup = data?.context.direction !== 'dropoff';

  return (
    <div className="fixed inset-0 z-[1100] flex items-end justify-center bg-[#0F172A]/60 backdrop-blur-sm sm:items-center sm:p-5" role="dialog" aria-modal="true" aria-label={`Flight ${flightNumber}`}>
      <div className="w-full max-w-md overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl">
        <div className="relative bg-gradient-to-br from-[#0F172A] to-[#1E3A8A] px-5 pb-5 pt-5 text-white">
          <button onClick={onClose} className="absolute right-4 top-4 rounded-full bg-white/10 p-2 hover:bg-white/20" aria-label="Close"><X size={16} /></button>
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#FACC15] text-[#0F172A]">{pickup ? <PlaneLanding size={22} /> : <PlaneTakeoff size={22} />}</span>
            <div>
              <p className="font-display text-xl font-bold tracking-tight">{flightNumber}</p>
              <p className="text-xs text-[#CBD5E1]">{data?.info?.airline ?? (pickup ? 'Passenger arriving' : 'Passenger departing')}{data?.context.airport_iata ? ` · ${data.context.airport_iata}` : ''}</p>
            </div>
            {status && <span className={`ml-auto mr-10 rounded-full px-2.5 py-1 text-[11px] font-semibold ${status.cls}`}>{status.label}</span>}
          </div>
          {data?.info && (
            <div className="mt-5 grid grid-cols-[1fr_auto_1fr] items-center gap-3">
              <div>
                <p className="text-[10px] uppercase tracking-wider text-[#94A3B8]">{data.info.departure.iata ?? 'From'}</p>
                <p className="font-display text-2xl font-bold">{hhmm(data.info.departure.estimated ?? data.info.departure.scheduled)}</p>
                {data.info.departure.terminal && <p className="text-[11px] text-[#CBD5E1]">Terminal {data.info.departure.terminal}</p>}
              </div>
              <Plane size={18} className="text-[#FACC15]" />
              <div className="text-right">
                <p className="text-[10px] uppercase tracking-wider text-[#94A3B8]">{data.info.arrival.iata ?? 'To'}</p>
                <p className="font-display text-2xl font-bold">{hhmm(data.info.arrival.estimated ?? data.info.arrival.scheduled)}</p>
                {(data.info.arrival.terminal || data.info.arrival.baggage) && <p className="text-[11px] text-[#CBD5E1]">{[data.info.arrival.terminal && `Terminal ${data.info.arrival.terminal}`, data.info.arrival.baggage && `Belt ${data.info.arrival.baggage}`].filter(Boolean).join(' · ')}</p>}
              </div>
            </div>
          )}
        </div>

        <div className="p-5">
          {loading && !data ? (
            <p className="flex items-center gap-2 text-sm text-[#64748B]"><Loader2 size={16} className="animate-spin" /> Checking the flight…</p>
          ) : error ? (
            <p className="rounded-xl bg-[#FEF2F2] p-3 text-sm text-[#B91C1C]">{error}</p>
          ) : data && (
            <>
              <div className="rounded-2xl bg-[#FFFBEB] p-4 ring-1 ring-[#FDE68A]">
                <p className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]"><Sparkles size={16} className="text-[#B45309]" /> {data.briefing.headline}</p>
                <p className="mt-1.5 text-sm leading-relaxed text-[#334155]">{data.briefing.advice}</p>
                {data.briefing.beThereAt && (
                  <p className="mt-3 inline-flex items-center gap-2 rounded-xl bg-[#0F172A] px-3 py-2 text-xs font-semibold text-white">
                    {pickup ? 'Be at arrivals by' : 'Drop off by'} <span className="font-display text-base text-[#FACC15]">{data.briefing.beThereAt}</span>
                  </p>
                )}
              </div>
              <p className="mt-3 text-[11px] text-[#94A3B8]">
                {data.live ? 'Live flight status' : 'No live status: based on what the passenger entered'} · {data.briefing.model === 'rules' ? 'standard advice' : 'written by AI'} · checked {new Date(data.checked_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </p>
            </>
          )}
          <div className="mt-4 grid grid-cols-2 gap-2">
            <button onClick={load} disabled={loading} className="flex items-center justify-center gap-2 rounded-xl border border-[#E2E8F0] py-2.5 text-sm font-semibold text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-60"><RefreshCw size={15} className={loading ? 'animate-spin' : ''} /> Refresh</button>
            <button onClick={onClose} className="rounded-xl bg-[#047857] py-2.5 text-sm font-semibold text-white hover:bg-[#065F46]">Got it</button>
          </div>
        </div>
      </div>
    </div>
  );
}
