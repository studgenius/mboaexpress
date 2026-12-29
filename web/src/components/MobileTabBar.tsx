// Bottom tab bar for phones: the 4 places each role uses most, one thumb away,
// and "More" for the full menu. Hidden from large screens (the sidebar shows).
import { ReceiptText, CalendarClock, LayoutGrid, LayoutDashboard, Map, ShoppingBasket, Wallet, Menu, Navigation, TrendingUp, Store, LifeBuoy, Shield, Route, AlertCircle } from 'lucide-react';
import type { UserRole } from '@/lib/types';
import { useContent } from '@/lib/place';
import { useWorkMode } from '@/lib/mode';
import { viewOpen } from '@/components/ForYou';

type Tab = { id: string; label: string; icon: typeof Map };

const TABS: Partial<Record<UserRole, Tab[]>> = {
  customer: [
    { id: 'home', label: 'Home', icon: LayoutDashboard },
    { id: 'services', label: 'Services', icon: LayoutGrid },
    { id: 'journey', label: 'Trips', icon: CalendarClock },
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
    { id: 'home', label: 'Home', icon: LayoutDashboard },
    { id: 'siem', label: 'Security', icon: Shield },
    { id: 'atrips', label: 'Trips', icon: Route },
    { id: 'acomplaints', label: 'Claims', icon: AlertCircle },
  ],
};

const WORK_TABS: Tab[] = [
  { id: 'home', label: 'Home', icon: LayoutDashboard },
  { id: 'services', label: 'Services', icon: LayoutGrid },
  { id: 'journey', label: 'Trips', icon: CalendarClock },
  { id: 'history', label: 'Receipts', icon: ReceiptText },
];

/** Views that have their own bottom action bar on phones. */
export const VIEWS_WITH_OWN_BAR = ['book', 'send'];

export function MobileTabBar({ unread = 0, role, view, onNavigate, onMore }: { unread?: number; role: UserRole; view: string; onNavigate: (id: string) => void; onMore: () => void }) {
  const c = useContent();
  const [work] = useWorkMode();
  const tabs = (work && role === 'customer' ? WORK_TABS : TABS[role] ?? [{ id: 'home', label: 'Home', icon: LayoutDashboard } as Tab]).filter((t) => viewOpen(c, t.id));
  if (VIEWS_WITH_OWN_BAR.includes(view)) return null;
  const at = tabs.findIndex((t) => t.id === view), share = 100 / (tabs.length + 1);
  const cell = 'relative z-10 flex h-[54px] w-full min-w-0 flex-col items-center justify-center gap-[3px] rounded-full text-[clamp(10px,2.95vw,11.5px)] font-semibold leading-none tracking-tight transition-colors duration-200';
  return (
    // A floating pill: the page goes on behind it, to the edge of the screen.
    <nav aria-label="Main" className="pointer-events-none fixed inset-x-0 bottom-0 z-[1040] px-3 lg:hidden print:hidden" style={{ paddingBottom: 'max(10px, calc(env(safe-area-inset-bottom) - 8px))' }}>
      <div className="mbx-pill pointer-events-auto relative mx-auto max-w-md rounded-full border border-[#E6E1D3] p-1 backdrop-blur-xl backdrop-saturate-150">
        <span aria-hidden="true" className={`absolute inset-y-1 left-1 right-1 transition-[transform,opacity] duration-300 ease-out motion-reduce:transition-none ${at < 0 ? 'opacity-0' : ''}`} style={{ transform: `translateX(${Math.max(at, 0) * share}%)` }}><span className="block h-full rounded-full bg-gradient-to-b from-[#FBF9F2] to-[#F1EEE5] shadow-[inset_0_0_0_1px_#E9DDB4]" style={{ width: `${share}%` }} /></span>
        <ul className="relative flex items-stretch">
          {tabs.map((t) => {
            const active = view === t.id, Icon = t.icon;
            return (
              <li key={t.id} className="min-w-0 flex-1 basis-0">
                <button onClick={() => onNavigate(t.id)} aria-current={active ? 'page' : undefined} className={`${cell} ${active ? 'text-[#047857]' : 'text-[#5B6B82]'}`}>
                  <Icon size={21} strokeWidth={active ? 2.2 : 1.8} /><span className="max-w-full truncate py-px">{t.label}</span>
                </button>
              </li>
            );
          })}
          <li className="min-w-0 flex-1 basis-0">
            <button onClick={onMore} aria-haspopup="dialog" className={`${cell} text-[#5B6B82]`}>
              <span className="relative"><Menu size={21} strokeWidth={1.8} />{unread > 0 && <span className="absolute -right-2.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#B91C1C] px-1 text-[11px] font-bold leading-none text-white">{unread}</span>}</span><span className="max-w-full truncate py-px">More</span>
            </button>
          </li>
        </ul>
      </div>
    </nav>
  );
}

/** The pages of the bar: anywhere else on a phone, the header shows a way back. */
export const isTab = (role: UserRole, work: boolean, view: string) => (work && role === 'customer' ? WORK_TABS : TABS[role] ?? []).some((t) => t.id === view) || view === 'home';
