// One service picker for the home screen and the booking page, so customers
// see the same choices, in the same groups, with the same icons everywhere.
import { CarFront, Clock, Package, Plane, Users } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { serviceOpen, useContent, type Service } from '@/lib/place';

export type ServiceKey = 'ride' | 'schedule' | 'coride' | 'airport' | 'delivery';

interface ServiceItem { key: ServiceKey; label: string; sub: string; Icon: LucideIcon; badge?: string }

export const SERVICE_GROUPS: { title: string; items: ServiceItem[] }[] = [
  {
    title: 'Get around',
    items: [
      { key: 'ride', label: 'Ride now', sub: 'Car or moto', Icon: CarFront },
      { key: 'schedule', label: 'Schedule', sub: 'Book for later', Icon: Clock },
      { key: 'coride', label: 'Co-Ride', sub: 'Share the trip', Icon: Users, badge: '-30%' },
    ],
  },
  {
    title: 'Trips & delivery',
    items: [
      { key: 'airport', label: 'Airport & intercity', sub: 'Flights, long distance', Icon: Plane },
      { key: 'delivery', label: 'Delivery', sub: 'Inside Cameroon', Icon: Package },
    ],
  },
];

const OPEN: Record<ServiceKey, Service[]> = { ride: ['ride', 'moto'], schedule: ['ride', 'moto'], coride: ['coride'], airport: ['intercity'], delivery: ['delivery'] };

// The home screen hands the chosen service to the booking page.
const INTENT_KEY = 'mboa.bookIntent';
export function setBookIntent(key: ServiceKey) {
  try { sessionStorage.setItem(INTENT_KEY, key); } catch { /* storage unavailable */ }
}
// A route to pre-fill on the booking page ("Book again", saved places).
const ROUTE_KEY = 'mboa.routeIntent';
export function setRouteIntent(route: { pickup?: string; destination?: string; /** clock time in the trip's city, "2026-12-24T16:30" */ at?: string }) {
  try { sessionStorage.setItem(ROUTE_KEY, JSON.stringify(route)); } catch { /* storage unavailable */ }
}
export function takeRouteIntent(): { pickup?: string; destination?: string; at?: string } | null {
  try {
    const raw = sessionStorage.getItem(ROUTE_KEY);
    sessionStorage.removeItem(ROUTE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function takeBookIntent(): ServiceKey | null {
  try {
    const value = sessionStorage.getItem(INTENT_KEY) as ServiceKey | null;
    sessionStorage.removeItem(INTENT_KEY);
    return value;
  } catch {
    return null;
  }
}

export function ServicePicker({ active, onSelect }: { active?: ServiceKey | null; onSelect: (key: ServiceKey) => void }) {
  const c = useContent();
  const groups = SERVICE_GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => OPEN[i.key].some((s) => serviceOpen(c, s))) })).filter((g) => g.items.length > 0);
  return (
    <div className="space-y-4">
      {groups.map((group) => (
        <section key={group.title}>
          <p className="mb-2 text-[12px] font-bold uppercase tracking-wider text-[#5B6B82]">{group.title}</p>
          <div className={`grid gap-2.5 ${group.items.length === 3 ? 'grid-cols-3' : group.items.length === 1 ? 'grid-cols-1' : 'grid-cols-2'}`}>
            {group.items.map(({ key, label, sub, Icon, badge }) => {
              const selected = active === key;
              return (
                <button
                  key={key}
                  onClick={() => onSelect(key)}
                  aria-pressed={selected}
                  className={`relative flex flex-col items-center gap-2 rounded-2xl border bg-white px-2 py-3.5 text-center transition hover:-translate-y-0.5 hover:shadow-card ${selected ? 'border-[#0F172A] shadow-card' : 'border-[#E2E8F0] hover:border-[#CBD5E1]'}`}
                >
                  {badge && <span className="absolute right-2 top-2 rounded-full bg-[#FACC15] px-1.5 py-0.5 text-[11px] font-bold text-[#0F172A]">{badge}</span>}
                  <span className={`flex h-12 w-12 items-center justify-center rounded-2xl transition ${selected ? 'bg-[#0F172A] text-[#FACC15]' : 'bg-[#ECFDF5] text-[#047857]'}`}>
                    <Icon size={24} />
                  </span>
                  <span className="text-xs font-semibold leading-tight text-[#0F172A]">{label}</span>
                  <span className="hidden text-[11px] leading-tight text-[#5B6B82] sm:block">{sub}</span>
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
