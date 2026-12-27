// Pro mode: the hotels and restaurants of the country for a business trip. A tap prepares a
// private car to that door. They are not partners: names from public guides, kept by the team.
import { useEffect, useState } from 'react';
import { ServiceArt } from '@/components/ServiceArt';
import { setBookIntent, setRouteIntent } from '@/components/ServicePicker';
import { samePlace, type Spot } from '@/lib/fine-match';
import { geocodeAddress, haversineKm, knowsPlace, rememberCoordinates } from '@/lib/geo';
import { supabase } from '@/lib/supabase';
import { fold } from '@/lib/trip-shape';

export interface Fine { id: string; country_code: string; city: string; kind: 'hotel' | 'restaurant'; name: string; area: string | null; lat: number | null; lng: number | null }

/** Where the place is: our own position, else the map's if it is surely the same place. */
async function locate(p: Fine): Promise<{ lat: number; lng: number } | null> {
  if (p.lat != null && p.lng != null) return { lat: p.lat, lng: p.lng };
  const centre = await geocodeAddress(p.city, p.country_code).catch(() => null);
  const ask = async (again: boolean): Promise<Spot[]> => {
    const { data } = await supabase.functions.invoke('place-search', { body: { q: `${p.name} ${p.city}`.slice(0, 60), country: p.country_code } }).catch(() => ({ data: null }));
    const r = data as { places?: Spot[]; later?: boolean } | null;
    if (r?.later && again) { await new Promise((ok) => window.setTimeout(ok, 1200)); return ask(false); }
    return r?.places ?? [];
  };
  return samePlace(p.name, p.city, await ask(true), centre, haversineKm);
}

export function FinePlaces({ country, city, onNavigate }: { country: string; city: string; onNavigate: (v: string) => void }) {
  const [list, setList] = useState<Fine[]>([]);
  const [chosen, setChosen] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void supabase.from('fine_places').select('id, country_code, city, kind, name, area, lat, lng').eq('country_code', country).eq('status', 'published').order('position').limit(80).then(({ data }) => { if (live) setList((data as Fine[] | null) ?? []); });
    return () => { live = false; };
  }, [country]);
  if (list.length === 0) return null;
  const cities: string[] = Array.from(new Set(list.map((p) => p.city)));
  const here = cities.find((c) => c === chosen) ?? cities.find((c) => fold(c) === fold(city)) ?? cities[0];
  const go = async (p: Fine) => {
    if (busy) return;
    const label = `${p.name}, ${p.city}`;
    if (!knowsPlace(label)) {
      setBusy(p.id);
      // Eight seconds at most: without a position, the booking page asks for the exact address.
      const at = await Promise.race([locate(p).catch(() => null), new Promise<null>((ok) => window.setTimeout(() => ok(null), 8000))]);
      if (at) rememberCoordinates(label, { lat: at.lat, lng: at.lng }, true);
      setBusy(null);
    }
    setBookIntent('private'); setRouteIntent({ destination: label }); onNavigate('book');
  };
  return (
    <section aria-label="Hotels and restaurants" className="mb-5">
      <h2 className="flex min-h-[44px] items-center gap-3 px-1 font-display text-[15px] font-semibold text-[#0F172A]"><span>Hotels and restaurants</span><span aria-hidden="true" className="h-px flex-1 bg-gradient-to-r from-[#E9DDB4] to-transparent" /></h2>
      {cities.length > 1 && <div role="radiogroup" aria-label="City" className="no-scrollbar -mx-4 mb-2 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:px-0">{cities.map((c) => <button key={c} role="radio" aria-checked={c === here} onClick={() => setChosen(c)} translate="no" className={`min-h-[44px] shrink-0 rounded-full px-4 text-[13px] font-semibold ${c === here ? 'bg-[#0F172A] text-white' : 'border border-[#E6E1D3] bg-white text-[#334155]'}`}>{c}</button>)}</div>}
      <div className="no-scrollbar -mx-4 flex gap-1 overflow-x-auto px-3 pb-1 pt-1.5 sm:mx-0 sm:px-0">
        {list.filter((p) => p.city === here).map((p) => (
          <button key={p.id} onClick={() => void go(p)} aria-busy={busy === p.id} className="flex w-[96px] shrink-0 flex-col items-center px-1 text-center">
            <span className={`flex h-[66px] w-[66px] items-center justify-center rounded-full bg-gradient-to-b from-white to-[#F6F3EA] shadow-[0_0_0_1px_#E9DDB4] ${busy === p.id ? 'animate-pulse' : ''}`}><ServiceArt name={p.kind === 'hotel' ? 'hotel' : 'plate'} width={p.kind === 'hotel' ? 36 : 40} /></span>
            <span translate="no" className="mt-2 line-clamp-3 text-[12px] font-semibold leading-tight text-[#0F172A]">{p.name}</span>
            <span className="mt-0.5 text-[11px] text-[#5B6B82]">{busy === p.id ? 'One moment…' : p.kind === 'hotel' ? 'Hotel' : 'Restaurant'}</span>
          </button>
        ))}
      </div>
      <p className="mt-2 px-1 text-xs text-[#5B6B82]">Tap a place to go there by private car. These places are not partners of MboaExpress.</p>
    </section>
  );
}
