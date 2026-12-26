import { useState, useEffect, useRef } from 'react';
import { Building2, MapPin, Navigation, LocateFixed, Loader2, Plane, X } from 'lucide-react';
import { language } from '@/i18n';
import { useAirports } from '@/lib/airports';
import { airportLabel, airportOf, fold, suggestTrips } from '@/lib/trip-shape';
import { supabase } from '@/lib/supabase';

export interface CameroonianLocation {
  id: string;
  name: string;
  city: string;
  region: string;
  latitude: number | null;
  longitude: number | null;
  category: string;
  is_popular: boolean;
}

interface LocationAutocompleteProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  icon?: 'pickup' | 'destination';
  placeholder?: string;
  showGeolocate?: boolean;
  onGeolocate?: () => void;
  detecting?: boolean;
  excludeValue?: string;
  /** One line of a route box: no label, no frame. */
  compact?: boolean;
  onActive?: () => void;
  /** Also offer the airports and the other cities. */
  far?: boolean;
}

export function LocationAutocomplete({
  label,
  value,
  onChange,
  icon = 'destination',
  placeholder = 'Search location...',
  showGeolocate = false,
  onGeolocate,
  detecting = false,
  excludeValue,
  compact = false,
  onActive,
  far = false,
}: LocationAutocompleteProps) {
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [popularLocations, setPopularLocations] = useState<CameroonianLocation[]>([]);
  const [searchResults, setSearchResults] = useState<CameroonianLocation[]>([]);
  const [loading, setLoading] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    supabase
      .from('cameroonian_locations')
      .select('*')
      .eq('is_popular', true)
      .order('city')
      .then(({ data }) => {
        setPopularLocations((data as CameroonianLocation[]) ?? []);
      });
  }, []);

  useEffect(() => {
    if (!value.trim() || value.trim().length < 2) {
      setSearchResults([]);
      return;
    }
    setLoading(true);
    const timer = setTimeout(() => {
      supabase
        .from('cameroonian_locations')
        .select('*')
        .or(`name.ilike.%${value.trim()}%,city.ilike.%${value.trim()}%,region.ilike.%${value.trim()}%`)
        .order('is_popular', { ascending: false })
        .limit(10)
        .then(({ data }) => {
          setSearchResults((data as CameroonianLocation[]) ?? []);
          setLoading(false);
        });
    }, 200);
    return () => clearTimeout(timer);
  }, [value]);

  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  const formatLocation = (loc: CameroonianLocation) => `${loc.name}, ${loc.city}`;

  const excludeNorm = excludeValue?.trim().toLowerCase() ?? '';
  const notExcluded = (loc: CameroonianLocation) => !excludeNorm || formatLocation(loc).toLowerCase() !== excludeNorm;

  const airports = useAirports(far);
  const trips = far ? suggestTrips(value, airports) : { airports: [], cities: [] };
  // Chosen from the list: the phone keyboard closes and leaves the room to the prices.
  const choose = (text: string) => { onChange(text); setShowSuggestions(false); window.setTimeout(() => { if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur(); }, 0); };
  // An airport is listed once, by its own line.
  const displayResults = value.trim().length >= 2 ? searchResults.filter(notExcluded).filter((l) => !(trips.airports.length && airportOf(formatLocation(l), airports))) : [];
  const special = [
    ...trips.cities.map((c) => ({ key: c, Icon: Building2, text: c, sub: 'City centre', own: false })),
    ...trips.airports.map((a) => ({ key: a.iata_code, Icon: Plane, text: airportLabel(a.city, language() === 'fr'), sub: `${a.name} · ${a.iata_code}`, own: true })),
  ].filter((x) => fold(x.text) !== fold(value) && fold(x.text) !== fold(excludeValue ?? ''));
  const filteredPopular = popularLocations.filter(notExcluded);
  // A route box has its own list of places underneath.
  const showPopular = !compact && value.trim().length < 2 && showSuggestions;

  return (
    <div className="relative" ref={containerRef}>
      {!compact && <span className="mb-1.5 block text-[12px] font-semibold uppercase tracking-wide text-[#5B6B82]">{label}</span>}
      {compact ? null : icon === 'pickup' ? (
        <Navigation size={16} className="absolute left-3 top-[33px] text-[#047857]" />
      ) : (
        <MapPin size={16} className="absolute left-3 top-[33px] text-[#F97316]" />
      )}
      <input
        value={value}
        onChange={(e) => { onChange(e.target.value); setShowSuggestions(true); }}
        onFocus={() => { setShowSuggestions(true); onActive?.(); }}
        placeholder={placeholder}
        aria-label={compact ? label : undefined}
        className={compact ? 'min-h-[46px] w-full bg-transparent text-[15px] font-semibold text-[#0F172A] outline-none placeholder:font-medium placeholder:text-[#5B6B82]' : 'w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] py-3 pl-10 text-sm outline-none transition focus:border-[#047857]'}
        style={{ paddingRight: showGeolocate || compact ? 44 : 12 }}
        autoComplete="off"
      />
      {showGeolocate && (
        <button
          onClick={onGeolocate}
          disabled={detecting}
          title="Use my location"
          aria-label="Use my location"
          className={`absolute flex items-center ${compact ? 'right-0 top-px h-11 w-11' : 'right-3 top-[31px] h-7 w-7'} justify-center rounded-lg bg-[#ECFDF5] text-[#047857] transition hover:bg-[#E2E8F0] disabled:opacity-60`}
        >
          {detecting ? <Loader2 size={14} className="animate-spin" /> : <LocateFixed size={14} />}
        </button>
      )}
      {value && !showGeolocate && (
        <button
          onClick={() => onChange('')}
          aria-label="Clear"
          className={`absolute flex items-center justify-center rounded-lg text-[#5B6B82] transition hover:bg-[#F1F5F9] ${compact ? 'right-0 top-px h-11 w-11' : 'right-3 top-[31px] h-7 w-7'}`}
        >
          <X size={14} />
        </button>
      )}
      {showSuggestions && (displayResults.length > 0 || special.length > 0 || showPopular) && (
        <div className={`absolute z-30 mt-1 max-h-72 overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white shadow-lg ${compact ? '-left-10 -right-1' : 'w-full'}`}>
          {special.map(({ key, Icon, text, sub, own }) => (
            <button key={key} onMouseDown={() => choose(text)} className="flex w-full items-center gap-2.5 border-b border-[#F1F5F9] px-4 py-3 text-left transition last:border-0 hover:bg-[#F8FAFC]">
              <Icon size={15} strokeWidth={1.8} className="shrink-0 text-[#A8861B]" />
              <span className="min-w-0 flex-1"><span translate="no" className="block truncate text-xs font-semibold text-[#0F172A]">{text}</span><span {...(own ? { translate: 'no' as const } : {})} className="block truncate text-[11px] text-[#5B6B82]">{sub}</span></span>
            </button>
          ))}
          {loading && (
            <div className="flex items-center justify-center py-4">
              <Loader2 size={18} className="animate-spin text-[#047857]" />
            </div>
          )}
          {!loading && displayResults.length > 0 && displayResults.map((loc) => (
            <button
              key={loc.id}
              onMouseDown={() => choose(formatLocation(loc))}
              className="flex w-full items-center gap-2.5 border-b border-[#F1F5F9] px-4 py-3 text-left transition last:border-0 hover:bg-[#F8FAFC]"
            >
              <MapPin size={14} className="shrink-0 text-[#5B6B82]" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold text-[#0F172A]">{loc.name}</p>
                <p className="truncate text-[11px] text-[#5B6B82]">{loc.city}, {loc.region}</p>
              </div>
              {loc.is_popular && <span className="shrink-0 rounded-full bg-[#ECFDF5] px-1.5 py-0.5 text-[11px] font-bold text-[#047857]">POPULAR</span>}
            </button>
          ))}
          {!loading && showPopular && filteredPopular.length > 0 && (
            <>
              <div className="px-4 py-2 text-[11px] font-bold uppercase tracking-wider text-[#5B6B82]">Popular locations</div>
              {filteredPopular.map((loc) => (
                <button
                  key={loc.id}
                  onMouseDown={() => choose(formatLocation(loc))}
                  className="flex w-full items-center gap-2.5 border-b border-[#F1F5F9] px-4 py-3 text-left transition last:border-0 hover:bg-[#F8FAFC]"
                >
                  <MapPin size={14} className="shrink-0 text-[#5B6B82]" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-[#0F172A]">{loc.name}</p>
                    <p className="truncate text-[11px] text-[#5B6B82]">{loc.city}, {loc.region}</p>
                  </div>
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}
