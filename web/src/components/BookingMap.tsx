import { MapPin, LocateFixed, Clock, Route, Loader2, CarFront, Bike, Gem } from 'lucide-react';
import { LiveMap } from '@/components/LiveMap';
import type { LatLng } from '@/lib/geo';
import type { MapVehicle } from '@/lib/live-map';

export type BookingStage = 'route' | 'ride' | 'payment' | 'ready';

const STAGE_LABEL: Record<BookingStage, string> = {
  route: 'Set your pickup and destination',
  ride: 'Choosing your ride',
  payment: 'Choosing how to pay',
  ready: 'Ready to confirm',
};

function formatDuration(min?: number): string | null {
  if (!min || min <= 0) return null;
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

interface BookingMapProps {
  pickup: string;
  destination: string;
  stage: BookingStage;
  distanceKm?: number;
  durationMin?: number;
  detecting?: boolean;
  onUseCurrentLocation?: () => void;
  pickupCoords?: LatLng | null;
  destinationCoords?: LatLng | null;
  vehicles?: MapVehicle[];
  /** The nearest vehicles are being looked for: the radar turns. */
  searching?: boolean;
  etaMin?: number | null;
}

export function BookingMap({ pickup, destination, stage, distanceKm, durationMin, detecting, onUseCurrentLocation, pickupCoords, destinationCoords, vehicles = [], searching = false, etaMin = null }: BookingMapProps) {
  const duration = formatDuration(durationMin);
  const cars = vehicles.filter((v) => v.kind === 'car').length;
  const priv = vehicles.filter((v) => v.kind === 'private').length;
  const motos = vehicles.filter((v) => v.kind === 'moto').length;

  return (
    <div className="relative isolate h-[168px] overflow-hidden rounded-2xl border border-[#ECE8DD] sm:h-[300px] shadow-card xl:h-[520px]">
      <LiveMap pickup={pickupCoords} destination={destinationCoords} vehicles={vehicles} radarKm={searching && pickupCoords ? 2 : null} etaMin={searching ? null : etaMin} />

      {/* Status and live vehicles */}
      <div className="pointer-events-none absolute bottom-2 left-2 right-14 z-[500] flex sm:bottom-auto sm:left-3 sm:right-16 sm:top-3 flex-wrap items-center gap-2">
        <div className={`${searching ? 'flex' : 'hidden sm:flex'} items-center gap-2 rounded-full bg-white/95 px-3 py-1.5 shadow-card backdrop-blur`}>
          <span className={`h-2 w-2 rounded-full ${stage === 'ready' ? 'bg-[#16A34A]' : 'animate-pulse bg-[#F59E0B]'}`} />
          <span className="text-[12px] font-semibold text-[#0F172A]">{searching ? 'Looking around you' : STAGE_LABEL[stage]}</span>
        </div>
        {vehicles.length > 0 && (
          <div className={`${searching ? 'hidden sm:flex' : 'flex'} items-center gap-2.5 rounded-full bg-[#0F172A]/90 px-3 py-1.5 text-[12px] font-semibold text-white shadow-card backdrop-blur`}>
            {cars > 0 && <span className="flex items-center gap-1"><CarFront size={13} className="text-[#FACC15]" />{cars}</span>}
            {priv > 0 && <span className="flex items-center gap-1"><Gem size={13} className="text-[#E9D48A]" />{priv}</span>}
            {motos > 0 && <span className="flex items-center gap-1"><Bike size={13} className="text-[#FACC15]" />{motos}</span>}
            <span className="text-white/70">nearby</span>
          </div>
        )}
      </div>

      {onUseCurrentLocation && (
        <button
          onClick={onUseCurrentLocation}
          disabled={detecting}
          className="absolute right-3 top-3 z-[500] flex h-10 w-10 items-center justify-center rounded-full bg-white text-[#047857] shadow-card transition hover:bg-[#ECFDF5] disabled:opacity-60"
          title="Use my current location"
          aria-label="Use my current location"
        >
          {detecting ? <Loader2 size={18} className="animate-spin" /> : <LocateFixed size={18} />}
        </button>
      )}

      {/* Route card (leaves room for the zoom buttons on the right) */}
      {(pickup.trim() || destination.trim()) && <div className="absolute bottom-3 left-3 right-14 z-[500] hidden sm:block max-w-md rounded-2xl bg-white/95 p-3 shadow-card backdrop-blur">
        <div className="flex items-start gap-2.5">
          <div className="mt-1 flex flex-col items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-full bg-[#047857] ring-2 ring-[#D1FAE5]" />
            <span className="h-4 w-px bg-[#CBD5E1]" />
            <MapPin size={12} className="text-[#F97316]" />
          </div>
          <div className="min-w-0 flex-1 space-y-1.5">
            <p className="truncate text-xs font-semibold text-[#0F172A]">{pickup.trim() || 'Choose your pickup'}</p>
            <p className="truncate text-xs font-semibold text-[#0F172A]">{destination.trim() || 'Where are you going?'}</p>
          </div>
          {(distanceKm || duration) && (
            <div className="shrink-0 space-y-1 text-right text-[11px] font-semibold text-[#334155]">
              {distanceKm ? <p className="flex items-center justify-end gap-1"><Route size={11} className="text-[#047857]" />~{distanceKm} km</p> : null}
              {duration ? <p className="flex items-center justify-end gap-1"><Clock size={11} className="text-[#047857]" />~{duration}</p> : null}
            </div>
          )}
        </div>
      </div>}
    </div>
  );
}
