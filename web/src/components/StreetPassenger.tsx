// Yellow taxis: somebody hails the taxi in the street, without the app. The driver writes where they
// get out, and the stops they ask for. The price is shown before, and the passenger hears it.
import { useState } from 'react';
import { Hand, Loader2, Minus, Plus } from 'lucide-react';
import { LocationAutocomplete } from '@/components/LocationAutocomplete';
import { splitPlace } from '@/components/RouteStops';
import { geocodeAddress, type LatLng } from '@/lib/geo';
import { job } from '@/lib/jobs';
import { currentPlace } from '@/lib/place';
import { formatXaf } from '@/lib/utils';

interface Way { fare: number; km: number; minutes: number; before?: number }
const line = 'flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-[#E6E1D3] bg-white px-3 text-sm font-semibold text-[#0F172A] disabled:opacity-50';
const green = 'flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-[#047857] px-3 text-sm font-semibold text-white disabled:opacity-50';

/** stopOf: a stop on the way for somebody already in the taxi. counted: already counted with +, the place comes now. */
export function StreetForm({ free, alone, counted = 0, stopOf, onDone, onClose }: { free: number; /** Nobody else is in the taxi. */ alone: boolean; counted?: number; stopOf?: string; onDone: () => Promise<void> | void; onClose: () => void }) {
  const [text, setText] = useState(''), [people, setPeople] = useState(1), [whole, setWhole] = useState(false);
  const [found, setFound] = useState<{ label: string; at: LatLng; way: Way } | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const most = Math.max(1, counted || free);
  const ask = (label: string, at: LatLng, just: boolean) => (stopOf
    ? job<Way>('taxi_street_via', { p_id: stopOf, p_label: label, p_lat: at.lat, p_lng: at.lng, p_try: just })
    : job<Way>('taxi_street_add', { p_label: label, p_lat: at.lat, p_lng: at.lng, p_people: people, p_whole: whole, p_counted: counted > 0, p_try: just }));
  const run = async (fn: () => Promise<void>) => { setBusy(true); setError(''); try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } };
  const look = () => run(async () => {
    const label = text.trim();
    const at = await geocodeAddress(label, currentPlace()?.code ?? 'CM').catch(() => null);
    if (!at) { setError('We cannot find this place. Choose one from the list.'); return; }
    setFound({ label, at, way: await ask(label, at, true) });
  });
  const go = () => run(async () => { if (!found) return; await ask(found.label, found.at, false); await onDone(); onClose(); });
  const round = 'flex h-11 w-11 items-center justify-center rounded-full border border-[#E9DDB4] bg-white text-[#0F172A] disabled:opacity-40';
  return (
    <div className="rounded-2xl border border-[#E9DDB4] bg-[#FDFBF4] p-3.5">
      {found ? (<>
        <p translate="no" className="text-sm font-semibold text-[#0F172A]">{splitPlace(found.label).name}</p>
        <div className="mt-2 flex items-end justify-between gap-3">
          <div><p className="text-xs text-[#5B6B82]">{stopOf ? 'New price, in cash' : 'Price to say, in cash'}</p><p translate="no" className="whitespace-nowrap font-display text-xl font-semibold text-[#0F172A]">{formatXaf(found.way.fare)}</p></div>
          <p translate="no" className="text-sm font-semibold text-[#475569]">{found.way.km} km · {found.way.minutes} min</p>
        </div>
        <p className="mt-2 text-xs text-[#5B6B82]">Say the price before you drive. It is all for you, without commission.</p>
        <div className="mt-3 grid grid-cols-2 gap-2"><button onClick={() => setFound(null)} className={line}>Change</button><button disabled={busy} onClick={() => void go()} className={green}>{busy && <Loader2 size={15} className="animate-spin" />}<span>{stopOf ? 'Add this stop' : 'They agree'}</span></button></div>
      </>) : (
        <form onSubmit={(e) => { e.preventDefault(); void look(); }}>
          <p className="mb-2 text-sm font-semibold text-[#0F172A]">{stopOf ? 'Where do they want to stop?' : 'Where do they get out?'}</p>
          <LocationAutocomplete compact label={stopOf ? 'Stop on the way' : 'Destination'} value={text} onChange={setText} placeholder="District, street or landmark" />
          {!stopOf && <div className="mt-2 flex items-center justify-between gap-3">
            <span className="text-[13px] text-[#334155]">People</span>
            <span className="flex items-center gap-2"><button type="button" className={round} disabled={people <= 1} onClick={() => setPeople(people - 1)} aria-label="One passenger less"><Minus size={16} /></button><b translate="no" className="w-6 text-center text-base text-[#0F172A]">{people}</b><button type="button" className={round} disabled={people >= most} onClick={() => setPeople(people + 1)} aria-label="One passenger more"><Plus size={16} /></button></span>
          </div>}
          {!stopOf && alone && <div className="mt-2 grid grid-cols-2 gap-2" role="group" aria-label="Shared or alone">
            {([[false, 'Shared taxi', 'Per person'], [true, 'Whole taxi', 'For them alone']] as const).map(([v, t, s]) => <button key={t} type="button" aria-pressed={whole === v} onClick={() => setWhole(v)} className={`min-h-[50px] rounded-xl border px-3 text-left ${whole === v ? 'border-[#C9A227] bg-white shadow-[inset_0_0_0_1px_#C9A227]' : 'border-[#E6E1D3] bg-white'}`}><span className="block text-[13px] font-semibold text-[#0F172A]">{t}</span><span className="block text-xs text-[#5B6B82]">{s}</span></button>)}
          </div>}
          <div className="mt-3 grid grid-cols-2 gap-2"><button type="button" onClick={onClose} className={line}>Cancel</button><button disabled={busy || text.trim().length < 3} className={green}>{busy && <Loader2 size={15} className="animate-spin" />}<span>See the price</span></button></div>
        </form>)}
      {error && <p role="alert" className="mt-3 text-xs font-semibold text-[#B91C1C]">{error}</p>}
    </div>
  );
}

export function HailButton({ onClick }: { onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex min-h-[56px] w-full items-center gap-3 rounded-2xl border border-[#E9DDB4] bg-[#FDFBF4] px-4 py-2 text-left">
      <Hand size={20} className="shrink-0 text-[#A8861B]" />
      <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-[#0F172A]">Somebody hails you in the street</span><span className="block text-xs text-[#5B6B82]">Without the app: write where they go, see the price and the way.</span></span>
      <Plus size={18} className="shrink-0 text-[#047857]" />
    </button>
  );
}
