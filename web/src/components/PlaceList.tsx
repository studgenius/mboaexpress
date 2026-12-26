// Under the route box: home and work, the last trips, then the well-known places of the
// city, with the distance from the pickup. A star keeps a place.
import { useEffect, useState } from 'react';
import { Briefcase, Building2, Clock, Hourglass, Home, MapPin, Plane, Star } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { haversineKm, type LatLng } from '@/lib/geo';
import type { RecentRoute } from '@/lib/recent-routes';
import type { SavedPlace } from '@/lib/types';

interface Known { name: string; city: string; latitude: number | null; longitude: number | null }
const main = (a: string) => a.split(',')[0], rest = (a: string) => a.split(',').slice(1).join(',').trim();

export function PlaceList({ places, recent, from, hide, onPick, onAdd, onStar, onAirport, onCity, onHour }: {
  places: SavedPlace[]; recent: RecentRoute[]; from: LatLng | null; hide: string[];
  onPick: (p: { address: string; landmark?: string | null; note?: string | null }) => void; onAdd: (t: 'home' | 'work') => void; onStar: (label: string, address: string) => void;
  /** Shortcuts, where these trips are open. */
  onAirport?: () => void; onCity?: () => void; onHour?: () => void;
}) {
  const [known, setKnown] = useState<Known[]>([]);
  useEffect(() => { let live = true; supabase.from('cameroonian_locations').select('name, city, latitude, longitude').eq('is_popular', true).order('city').then(({ data }) => { if (live) setKnown((data as Known[]) ?? []); }); return () => { live = false; }; }, []);
  const km = (address: string) => { const k = known.find((x) => `${x.name}, ${x.city}` === address); return from && k?.latitude != null && k.longitude != null ? haversineKm(from, { lat: k.latitude, lng: k.longitude }) : null; };
  const starred = (a: string) => places.some((p) => p.address === a);
  const others = places.filter((p) => p.type === 'other');
  const last = [...new Set(recent.flatMap((r) => [r.destination, r.pickup]))].slice(0, 4);
  const list = [
    ...others.slice(0, 3).map((p) => ({ address: p.address, title: p.label, Icon: Star, place: p as { address: string; landmark?: string | null; note?: string | null } })),
    ...last.map((a) => ({ address: a, title: main(a), Icon: Clock, place: { address: a } })),
    ...known.map((k) => `${k.name}, ${k.city}`).sort((a, b) => (km(a) ?? 1e6) - (km(b) ?? 1e6)).map((a) => ({ address: a, title: main(a), Icon: MapPin, place: { address: a } })),
  ].filter((x, i, all) => !hide.includes(x.address) && all.findIndex((y) => y.address === x.address) === i).slice(0, 7);
  const saved = (t: 'home' | 'work') => places.some((x) => x.type === t);
  const spot = (t: 'home' | 'work') => {
          const p = places.find((x) => x.type === t), Icon = t === 'home' ? Home : Briefcase;
          return (
            <button key={t} onClick={() => (p ? onPick(p) : onAdd(t))} className={`flex min-h-[44px] shrink-0 items-center gap-2.5 rounded-xl px-3 text-left ${p ? 'bg-[#ECFDF5]' : 'border border-dashed border-[#CBD5E1]'}`}>
              <Icon size={18} className="shrink-0 text-[#047857]" />
              {p ? <span className="min-w-0" translate="no"><span className="block truncate text-sm font-semibold text-[#0F172A]">{p.label}</span><span className="block max-w-[130px] truncate text-xs text-[#5B6B82]">{main(p.address)}</span></span>
                : <span className="text-sm font-semibold text-[#0F172A]">{t === 'home' ? 'Add home' : 'Add work'}</span>}
            </button>
          );
        };
  return (
    <div className="mt-3">
      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto border-b border-[#F1F5F9] px-4 pb-2.5 sm:-mx-6 sm:px-6">
        {(['home', 'work'] as const).filter(saved).map(spot)}
        {onAirport && <button onClick={onAirport} className="flex min-h-[44px] shrink-0 items-center gap-2 rounded-xl bg-[#F6F3EA] px-3.5 text-sm font-semibold text-[#0F172A]"><Plane size={17} strokeWidth={1.8} className="text-[#A8861B]" /> Airport</button>}
        {onCity && <button onClick={onCity} className="flex min-h-[44px] shrink-0 items-center gap-2 rounded-xl bg-[#F6F3EA] px-3.5 text-sm font-semibold text-[#0F172A]"><Building2 size={17} strokeWidth={1.8} className="text-[#A8861B]" /> Another city</button>}
        {onHour && <button onClick={onHour} className="flex min-h-[44px] shrink-0 items-center gap-2 rounded-xl bg-[#F6F3EA] px-3.5 text-sm font-semibold text-[#0F172A]"><Hourglass size={17} strokeWidth={1.8} className="text-[#A8861B]" /> By the hour</button>}
        {(['home', 'work'] as const).filter((t) => !saved(t)).map(spot)}
      </div>
      <ul className="divide-y divide-[#F1F5F9]">
        {list.map((x) => { const d = km(x.address); return (
          <li key={x.address} className="flex items-center">
            <button onClick={() => onPick(x.place)} className="flex min-h-[50px] min-w-0 flex-1 items-center gap-3 text-left">
              <span className="flex w-12 shrink-0 flex-col items-center text-[#0F172A]"><x.Icon size={18} />{d != null && <span translate="no" className="mt-0.5 text-[11px] font-medium text-[#5B6B82]">{d < 10 ? d.toFixed(1) : Math.round(d)} km</span>}</span>
              <span className="min-w-0 flex-1" translate="no"><span className="block truncate text-sm font-semibold leading-tight text-[#0F172A]">{x.title}</span><span className="block truncate text-xs text-[#5B6B82]">{x.title === main(x.address) ? rest(x.address) : x.address}</span></span>
            </button>
            <button onClick={() => onStar(main(x.address), x.address)} aria-label={starred(x.address) ? 'Remove from my places' : 'Keep this place'} aria-pressed={starred(x.address)} className={`flex h-12 w-11 shrink-0 items-center justify-center ${starred(x.address) ? 'text-[#CA8A04]' : 'text-[#64748B]'}`}><Star size={19} fill={starred(x.address) ? 'currentColor' : 'none'} /></button>
          </li>); })}
      </ul>
    </div>
  );
}
