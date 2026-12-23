// How pickup and destination are shown everywhere. Addresses are split into
// a place name ("Rond-point Deïdo") and the area ("Douala") so long names
// stay readable.
import { ArrowRight } from 'lucide-react';

export function splitPlace(address: string | null | undefined): { name: string; area: string } {
  const text = (address ?? '').trim();
  if (!text) return { name: '—', area: '' };
  const i = text.indexOf(',');
  return i < 0 ? { name: text, area: '' } : { name: text.slice(0, i).trim(), area: text.slice(i + 1).trim() };
}

/** Short form for one-line places: "Rond-point Deïdo → Aéroport International de Douala". */
export function shortRoute(pickup: string, destination: string) {
  return `${splitPlace(pickup).name} → ${splitPlace(destination).name}`;
}

/** Two stops on a small timeline, for trip details. */
export function RouteStops({ pickup, destination, className = '' }: { pickup: string; destination: string; className?: string }) {
  const stops = [
    { label: 'Pickup', ...splitPlace(pickup), dot: 'bg-[#047857] ring-[#D1FAE5]' },
    { label: 'Drop-off', ...splitPlace(destination), dot: 'bg-[#F97316] ring-[#FFEDD5]' },
  ];
  return (
    <ol className={`flex flex-col ${className}`}>
      {stops.map((s, i) => (
        <li key={s.label} className={`relative flex gap-3 ${i === 0 ? 'pb-4' : ''}`}>
          {i === 0 && <span className="absolute -bottom-1.5 left-[5px] top-[22px] border-l-2 border-dashed border-[#CBD5E1]" aria-hidden="true" />}
          <span className={`relative z-10 mt-1.5 h-3 w-3 shrink-0 rounded-full ring-4 ${s.dot}`} aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">{s.label}</p>
            <p className="break-words text-sm font-semibold leading-snug text-[#0F172A]">{s.name}</p>
            {s.area && <p className="text-xs text-[#64748B]">{s.area}</p>}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Compact form for lists: place names only (the area is dropped); full address on hover. */
export function RouteLine({ pickup, destination, size = 'sm', muted = false }: { pickup: string; destination: string; size?: 'xs' | 'sm'; muted?: boolean }) {
  const a = splitPlace(pickup);
  const b = splitPlace(destination);
  return (
    <p className={`flex flex-wrap items-center gap-x-1.5 gap-y-0.5 leading-snug ${size === 'xs' ? 'text-xs' : 'text-sm'} ${muted ? 'text-[#64748B]' : 'font-semibold text-[#0F172A]'}`} title={`${pickup} → ${destination}`}>
      <span className="break-words">{a.name}</span>
      <ArrowRight size={size === 'xs' ? 12 : 14} className="shrink-0 text-[#94A3B8]" aria-label="to" />
      <span className="break-words">{b.name}</span>
    </p>
  );
}
