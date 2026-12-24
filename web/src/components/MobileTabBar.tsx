// Bottom tab bar for phones: the 4 places each role uses most, one thumb away,
// and "More" for the full menu. Hidden from large screens (the sidebar shows).
import { LayoutDashboard, Map, ShoppingBasket, Wallet, Menu, Navigation, TrendingUp, Store, LifeBuoy, Shield, Route, AlertCircle } from 'lucide-react';
import type { UserRole } from '@/lib/types';
import { useContent } from '@/lib/place';
import { viewOpen } from '@/components/ForYou';

type Tab = { id: string; label: string; icon: typeof Map };

const TABS: Partial<Record<UserRole, Tab[]>> = {
  customer: [
    { id: 'home', label: 'Home', icon: LayoutDashboard },
    { id: 'book', label: 'Ride', icon: Map },
    { id: 'errands', label: 'Errands', icon: ShoppingBasket },
    { id: 'wallet', label: 'Wallet', icon: Wallet },
  ],
  driver: [
    { id: 'home', label: 'Requests', icon: LayoutDashboard },
    { id: 'navigation', label: 'Trip', icon: Navigation },
    { id: 'derrands', label: 'Errands', icon: ShoppingBasket },
    { id: 'earnings', label: 'Earnings', icon: TrendingUp },
  ],
  partner: [
    { id: 'home', label: 'Business', icon: Store },
    { id: 'support', label: 'Help', icon: LifeBuoy },
  ],
  admin: [
    { id: 'home', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'siem', label: 'Security', icon: Shield },
    { id: 'atrips', label: 'Trips', icon: Route },
    { id: 'acomplaints', label: 'Complaints', icon: AlertCircle },
  ],
};

/** Views that have their own bottom action bar on phones. */
export const VIEWS_WITH_OWN_BAR = ['book'];

export function MobileTabBar({ unread = 0, role, view, onNavigate, onMore }: { unread?: number; role: UserRole; view: string; onNavigate: (id: string) => void; onMore: () => void }) {
  const c = useContent();
  const tabs = (TABS[role] ?? [{ id: 'home', label: 'Home', icon: LayoutDashboard } as Tab]).filter((t) => viewOpen(c, t.id));
  if (VIEWS_WITH_OWN_BAR.includes(view)) return null;
  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-[1040] border-t border-[#E2E8F0] bg-white/95 backdrop-blur-md safe-bottom lg:hidden">
      <ul className="mx-auto flex max-w-lg items-stretch justify-around">
        {tabs.map((t) => {
          const active = view === t.id;
          const Icon = t.icon;
          return (
            <li key={t.id} className="flex-1">
              <button onClick={() => onNavigate(t.id)} aria-current={active ? 'page' : undefined}
                className={`flex h-[58px] w-full flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition ${active ? 'text-[#047857]' : 'text-[#64748B]'}`}>
                <span className={`flex h-7 w-12 items-center justify-center rounded-full ${active ? 'bg-[#ECFDF5]' : ''}`}><Icon size={20} /></span>
                {t.label}
              </button>
            </li>
          );
        })}
        <li className="flex-1">
          <button onClick={onMore} className="flex h-[58px] w-full flex-col items-center justify-center gap-0.5 text-[11px] font-semibold text-[#64748B]">
            <span className="relative flex h-7 w-12 items-center justify-center rounded-full"><Menu size={20} />{unread > 0 && <span className="absolute right-2 top-0 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#F97316] px-1 text-[10px] font-bold text-white">{unread}</span>}</span>
            More
          </button>
        </li>
      </ul>
    </nav>
  );
}
