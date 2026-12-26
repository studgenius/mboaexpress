// The trip PIN, on every page: it opens when the driver is two minutes away and stays on
// the screen, large or folded at the top, until the driver has typed it.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { pollMs } from '@/lib/connectivity';
import { RIDE_CHANGED } from '@/lib/planned';
import { DriverFace } from '@/components/DriverFace';
import { CallButton } from '@/components/TripActions';

interface Watch { ride: string; status: string; minutes: number | null; driver_id: string; driver: string; plate: string | null; rider: string | null; pin: string | null }

export function PinPopup() {
  const [w, setW] = useState<Watch | null>(null);
  const [folded, setFolded] = useState(false);
  const known = useRef<string | null>(null);
  const load = useCallback(async () => {
    if (document.visibilityState !== 'visible') return;
    const { data, error } = await supabase.rpc('pin_watch');
    if (!error) setW((data as Watch | null) ?? null); // no network: the PIN stays readable
  }, []);
  const waiting = Boolean(w);
  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), pollMs(waiting ? 5000 : 25_000));
    const now = () => void load();
    window.addEventListener('focus', now); window.addEventListener(RIDE_CHANGED, now);
    return () => { window.clearInterval(t); window.removeEventListener('focus', now); window.removeEventListener(RIDE_CHANGED, now); };
  }, [load, waiting]);
  const pin = w?.pin ?? null;
  // Once per trip, and again when the driver is there.
  const step = w && pin ? `${w.ride}${w.status}` : null;
  useEffect(() => {
    if (!step || known.current === step) return;
    known.current = step; setFolded(false); navigator.vibrate?.([200, 100, 200]);
  }, [step]);
  if (!w || !pin) return null;

  const here = w.status === 'arrived';
  const title = here ? (w.driver ? `${w.driver} has arrived` : 'Your driver has arrived') : 'Your driver is almost there';
  if (folded) return (
    <button onClick={() => setFolded(false)} aria-label="Show the PIN" className="fixed inset-x-3 z-[1070] mx-auto flex max-w-md items-center gap-3 rounded-2xl bg-[#0F172A] px-4 py-2.5 text-left text-white shadow-2xl" style={{ top: 'calc(66px + env(safe-area-inset-top))' }}>
      <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-semibold">{here ? 'Your driver is here' : 'Your driver is almost there'}</span><span className="block text-xs text-[#CBD5E1]">PIN for the driver</span></span>
      <span translate="no" className="font-display text-2xl font-bold tracking-[0.18em] text-[#FACC15]">{pin}</span><ChevronDown size={18} className="shrink-0 text-[#94A3B8]" />
    </button>
  );
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="pin-title" className="fixed inset-0 z-[2000] flex items-end justify-center bg-[#0F172A]/60 sm:items-center sm:p-4">
      <div className="w-full max-w-md animate-[tourin_.25s_ease-out] rounded-t-3xl bg-white px-5 pt-5 text-center shadow-2xl motion-reduce:animate-none sm:rounded-3xl" style={{ paddingBottom: 'calc(1.25rem + env(safe-area-inset-bottom))' }}>
        <div className="flex items-center gap-3.5 text-left">
          <DriverFace driverId={w.driver_id} name={w.driver} size={64} />
          <div className="min-w-0 flex-1">
            <h2 id="pin-title" className="font-display text-lg font-semibold leading-tight text-[#0F172A]">{title}</h2>
            <p className="mt-0.5 text-[13px] text-[#475569]">{here ? 'Waiting at the pickup' : `About ${w.minutes ?? 2} min`}</p>
            {w.plate && <p className="mt-1.5"><span translate="no" className="rounded-lg border border-[#C9A227] bg-[#FDFBF4] px-2.5 py-1 text-sm font-bold text-[#0F172A]">{w.plate}</span></p>}
          </div>
        </div>
        <p className="mt-4 text-sm font-semibold text-[#0F172A]">Your PIN for the driver</p>
        <div className="mt-2 flex gap-2" role="img" aria-label={`PIN ${pin.split('').join(' ')}`}>
          {pin.split('').map((d, i) => <span key={i} translate="no" className="flex h-[68px] flex-1 items-center justify-center rounded-2xl bg-[#0F172A] font-display text-4xl font-bold text-[#FACC15]">{d}</span>)}
        </div>
        <p className="mt-3 text-[13px] text-[#475569]">{w.rider ? `${w.rider} also received it by SMS.` : 'Check the plate and the face first, then say the PIN out loud. The driver types it to start the trip.'}</p>
        <p className="mt-1 text-xs text-[#5B6B82]">Wrong car or driver? Do not give the PIN. Cancel and contact support.</p>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <CallButton rideId={w.ride} />
          <button onClick={() => setFolded(true)} className="mbx-line flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl text-[13px] font-semibold text-[#0F172A]"><ChevronUp size={16} /> <span>Keep it at the top</span></button>
        </div>
      </div>
    </div>
  );
}
