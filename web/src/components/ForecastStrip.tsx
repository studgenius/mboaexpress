// "This evening": the weather and the roads of the city, shown before the usual trips
// or when rain is near, then gone. One line for the driver, one for the passenger.
import { useEffect, useState } from 'react';
import { Cloud, CloudLightning, CloudRain, Route, Sun, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useContent } from '@/lib/place';
import { nearestPlace } from '@/lib/place-core';
import { outlook, type Forecast } from '@/lib/forecast';

const KEPT = 'mbx:forecast', HIDDEN = 'mbx:forecast-off';
const read = <T,>(k: string): T | null => { try { return JSON.parse(localStorage.getItem(k) ?? 'null') as T | null; } catch { return null; } };
const keep = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full */ } };
type Kept = Forecast & { country: string; asked: number };
const RUSH: Forecast = { city: '', timezone: 'Africa/Douala', hours: [], at: null, roads: {} };

/** The city, found on the phone when its position is already allowed; else the main city. */
async function myCity(places: Parameters<typeof nearestPlace>[0], country: string): Promise<string | null> {
  try {
    if ((await navigator.permissions?.query({ name: 'geolocation' as PermissionName }))?.state !== 'granted') return null;
    const p = await new Promise<GeolocationPosition | null>((ok) => navigator.geolocation.getCurrentPosition(ok, () => ok(null), { maximumAge: 1_800_000, timeout: 6000 }));
    const near = p && nearestPlace(places, { lat: p.coords.latitude, lng: p.coords.longitude });
    return near && near.country === country ? near.city : null;
  } catch { return null; }
}

export function ForecastStrip({ userId, driver = false, onLater }: { userId?: string; driver?: boolean; onLater?: () => void }) {
  const c = useContent(userId);
  const [f, setF] = useState<Kept | null>(() => read<Kept>(KEPT));
  const [off, setOff] = useState<string | null>(() => read<string>(HIDDEN));
  const [now, setNow] = useState(() => Date.now());
  const country = c?.country.code;
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 300_000); return () => window.clearInterval(t); }, []);
  useEffect(() => {
    if (!country) return;
    const old = read<Kept>(KEPT);
    if (old && old.country === country && Date.now() - old.asked < 3600_000) return;
    let alive = true;
    void (async () => {
      const city = await myCity(c?.places ?? [], country);
      const { data } = await supabase.functions.invoke('city-forecast', { body: { country, city } }).catch(() => ({ data: null }));
      if (!alive || !(data as Forecast | null)?.timezone) return;
      const v = { ...(data as Forecast), country, asked: Date.now() }; keep(KEPT, v); setF(v);
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [country, now]);
  // Without network: the usual hours of the city last seen, never an old weather.
  const mine = f && f.country === country ? f : null;
  const o = mine ? outlook(mine, now) : country === 'CM' ? outlook(RUSH, now) : null;
  if (!o || off === o.key) return null;
  const w = o.weather, r = o.roads;
  const Sky = !w ? null : w.kind === 'storm' ? CloudLightning : w.kind === 'rain' ? CloudRain : w.kind === 'clear' ? Sun : Cloud;
  const wet = w && (w.kind === 'rain' || w.kind === 'storm');
  const busy = r?.level === 'busy';
  const advice = driver
    ? wet ? 'More people look for a car in the rain. Slow down and keep your distance.' : busy ? 'More requests at this time: be near the offices and the markets.' : ''
    : wet && busy ? 'Leave earlier, and choose a car to stay dry.' : wet ? 'Choose a car to stay dry.' : busy ? (r!.now ? 'Allow about 15 min more.' : `Leave before ${r!.from}, or allow about 15 min more.`) : '';
  return (
    <section aria-label="Weather and roads" className="relative mb-3.5 rounded-2xl border border-[#ECE8DD] bg-[#FDFBF4] py-3 pl-4 pr-12">
      <p className="text-[11px] font-semibold text-[#7A5F0B]"><span>{o.moment === 'morning' ? 'This morning' : o.moment === 'evening' ? 'End of the day' : 'Soon'}</span>{mine?.city && <span translate="no"> · {mine.city}</span>}</p>
      <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] font-semibold text-[#0F172A]">
        {w && Sky && <span className="flex items-center gap-1.5"><Sky size={17} strokeWidth={1.8} className={wet ? 'text-[#1D4ED8]' : 'text-[#A8861B]'} /><span translate="no">{w.temp}°</span><span>{w.kind === 'storm' ? (w.at ? `Storm around ${w.at}` : 'Storm now') : w.kind === 'rain' ? (w.at ? `Rain around ${w.at}` : 'Rain now') : w.kind === 'clear' ? 'Sunny or clear' : 'Cloudy, no rain'}</span></span>}
        {r && <span className="flex items-center gap-1.5"><Route size={16} strokeWidth={1.8} className={busy ? 'text-[#B45309]' : 'text-[#047857]'} /><span>{busy ? (r.now ? `Busy roads until ${r.to}` : `Busy roads from ${r.from} to ${r.to}`) : 'Clear roads'}</span></span>}
      </div>
      {advice && <p className="mt-1 text-xs text-[#5B6B82]">{advice}{!driver && busy && !r!.now && onLater ? <> <button onClick={onLater} className="inline !min-h-0 py-1 font-semibold text-[#047857] underline underline-offset-2">Book now for later</button></> : null}</p>}
      {w && <p className="mt-1 text-[11px] text-[#5B6B82]"><span>Weather:</span> <a href="https://api.met.no" target="_blank" rel="noreferrer" translate="no" className="underline underline-offset-2">MET Norway</a> <span translate="no">(CC BY 4.0)</span></p>}
      <button onClick={() => { keep(HIDDEN, o.key); setOff(o.key); }} aria-label="Hide" className="absolute right-1 top-1 flex h-10 w-10 items-center justify-center rounded-full text-[#5B6B82]"><X size={16} /></button>
    </section>
  );
}
