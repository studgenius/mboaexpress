// How pickup and destination are shown everywhere. Addresses are split into
// a place name ("Rond-point Deïdo") and the area ("Douala") so long names
// stay readable.
import { ArrowRight } from 'lucide-react';
import { LiveDot, type Live } from '@/components/LiveLine';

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
export function RouteStops({ pickup, destination, className = '', live }: { pickup: string; destination: string; className?: string; /** During a trip: where the vehicle is between the two. */ live?: Live | null }) {
  const stops = [
    { label: 'Pickup', ...splitPlace(pickup), dot: live ? 'bg-[#A7D8C4] ring-[#ECFDF5]' : 'bg-[#047857] ring-[#D1FAE5]' },
    { label: live?.done ? 'Arrived' : 'Drop-off', ...splitPlace(destination), dot: live?.done ? 'bg-[#047857] ring-[#D1FAE5]' : 'bg-[#F97316] ring-[#FEF3C7]' },
  ];
  // The first line is as tall as the way between the two dots: the green dot goes down along it.
  const at = live ? `${Math.round((live.done ? 1 : Math.max(0, Math.min(1, live.at))) * 1000) / 10}%` : '0%';
  return (
    <ol className={`flex flex-col ${className}`}>
      {stops.map((s, i) => (
        <li key={i} className={`relative flex gap-3 ${i === 0 ? (live ? 'min-h-[104px] pb-4' : 'pb-4') : ''}`}>
          {i === 0 && !live && <span className="absolute -bottom-1.5 left-[5px] top-[22px] border-l-2 border-dashed border-[#CBD5E1]" aria-hidden="true" />}
          {i === 0 && live && (
            <span className="absolute left-[6px] top-3 h-full w-0" aria-hidden="true">
              <span className="absolute -left-px top-0 h-full border-l-2 border-dashed border-[#D8D2C2]" />
              <span data-done={live.done || undefined} className="mbx-move absolute -left-[1.5px] top-0 w-[3px] rounded-full bg-[#047857]" style={{ height: at }} />
              <LiveDot live={live} className="left-0 -translate-x-1/2 -translate-y-1/2" style={{ top: at }} />
            </span>
          )}
          <span className={`relative mt-1.5 h-3 w-3 shrink-0 rounded-full ring-4 ${s.dot}`} aria-hidden="true" />
          <div className="min-w-0">
            <p className={`text-[11px] font-semibold uppercase tracking-wider ${i === 1 && live?.done ? 'text-[#047857]' : 'text-[#5B6B82]'}`}>{s.label}</p>
            <p className="break-words text-sm font-semibold leading-snug text-[#0F172A]">{s.name}</p>
            {s.area && <p className="text-xs text-[#5B6B82]">{s.area}</p>}
            {i === 0 && live?.left && !live.done && <p className="mt-1.5 text-[13px] font-semibold text-[#047857]">{live.left}</p>}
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
    <p className={`flex flex-wrap items-center gap-x-1.5 gap-y-0.5 leading-snug ${size === 'xs' ? 'text-xs' : 'text-sm'} ${muted ? 'text-[#5B6B82]' : 'font-semibold text-[#0F172A]'}`} title={`${pickup} → ${destination}`}>
      <span className="break-words">{a.name}</span>
      <ArrowRight size={size === 'xs' ? 12 : 14} className="shrink-0 text-[#5B6B82]" aria-label="to" />
      <span className="break-words">{b.name}</span>
    </p>
  );
}
