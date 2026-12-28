import { Logo, LogoMark } from '@/components/Logo';
import { useParcelSides } from '@/lib/parcel-sides';
import { APP_VERSION } from '@/lib/version';
import { Plane, Smartphone, MapPinned, LayoutGrid, BusFront, Navigation, LayoutDashboard, Map, Users, CarFront, Wallet, TrendingUp, Plus, ShieldCheck, MessageSquare, X, Clock3, Star, LogOut, Route, Tag, Clock, AlertCircle, BarChart3, Shield, Cpu, Building2, Briefcase, Award, ChevronDown, LifeBuoy, UserRound, Settings, FileCheck, Megaphone, Crown, BadgePercent, Coins, ClipboardList, Globe2, Siren, Banknote, Landmark, ShoppingBasket, Store, CalendarClock, Package, Eye, PanelLeftClose, PanelLeftOpen, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { ROLE_LABEL } from '@/lib/roles';
import { useAuth } from '@/lib/auth';
import { useBusAccess } from '@/lib/bus';
import { useWorkMode } from '@/lib/mode';
import { ModeSwitch, ModeTag } from '@/components/Mode';
import { useCoaches } from '@/lib/coaches';
import { useContent } from '@/lib/place';
import { viewOpen } from '@/components/ForYou';
import { SteeringWheel } from '@/components/icons';
import type { UserRole } from '@/lib/types';

export interface NavItem {
  id: string;
  label: string;
  icon: typeof Map;
  badge?: string;
}

// Each role sees only its own pages. Profile and Settings are shown for
// everyone in the Account section at the bottom of the sidebar.
export function getNavItems(role: UserRole, work = false): { primary: NavItem[]; secondary: NavItem[] } {
  if (role === 'customer' && work) {
    // Pro: the work trips, the company and the money. Household and family pages stay in Everyday.
    return {
      primary: [
        { id: 'home', label: 'Home', icon: LayoutDashboard },
        { id: 'services', label: 'Services', icon: LayoutGrid },
        { id: 'book', label: 'Book a ride', icon: Map },
        { id: 'journey', label: 'Scheduled trips', icon: CalendarClock },
        { id: 'airport', label: 'Airport', icon: Plane },
        { id: 'borders', label: 'Neighbouring countries', icon: Globe2 },
        { id: 'deluxe', label: 'Deluxe', icon: Crown },
        { id: 'send', label: 'Send documents', icon: Package },
        { id: 'company', label: 'Company account', icon: Building2 },
        { id: 'history', label: 'Trips and receipts', icon: Clock3 },
        { id: 'wallet', label: 'Wallet', icon: Wallet },
        { id: 'messages', label: 'Messages', icon: MessageSquare },
        { id: 'channels', label: 'WhatsApp / SMS', icon: MessageSquare },
      ],
      secondary: [
        { id: 'safety', label: 'Safety', icon: ShieldCheck },
        { id: 'support', label: 'Help & support', icon: LifeBuoy },
        { id: 'complaints', label: 'Complaints', icon: AlertCircle },
      ],
    };
  }
  if (role === 'customer') {
    return {
      primary: [
        { id: 'home', label: 'Home', icon: LayoutDashboard },
        { id: 'services', label: 'Services', icon: LayoutGrid },
        { id: 'book', label: 'Book a ride', icon: Map },
        { id: 'coride', label: 'Carpool', icon: Users },
        { id: 'coaches', label: 'Intercity buses', icon: BusFront },
        { id: 'borders', label: 'Neighbouring countries', icon: Globe2 },
        { id: 'deluxe', label: 'Deluxe', icon: Crown },
        { id: 'errands', label: 'My orders', icon: ShoppingBasket },
        { id: 'shops', label: 'Shops', icon: Store },
        { id: 'parcels', label: 'Parcels from abroad', icon: Package },
        { id: 'messages', label: 'Messages', icon: MessageSquare },
        { id: 'channels', label: 'WhatsApp / SMS', icon: MessageSquare },
        { id: 'journey', label: 'Scheduled trips', icon: CalendarClock },
        { id: 'history', label: 'Trip history', icon: Clock3 },
        { id: 'wallet', label: 'Wallet', icon: Wallet },
        { id: 'promotions', label: 'Points and offers', icon: Sparkles },
      ],
      secondary: [
        { id: 'safety', label: 'Safety', icon: ShieldCheck },
        { id: 'support', label: 'Help & support', icon: LifeBuoy },
        { id: 'complaints', label: 'Complaints', icon: AlertCircle },
        { id: 'onboarding', label: 'Become a driver', icon: Briefcase },
      ],
    };
  }
  if (role === 'partner') {
    // Business accounts run their shop only: no rides, errands or driving.
    return {
      primary: [
        { id: 'home', label: 'My business', icon: Store },
      ],
      secondary: [
        { id: 'support', label: 'Help & support', icon: LifeBuoy },
      ],
    };
  }
  if (role === 'driver') {
    return {
      primary: [
        { id: 'home', label: 'Requests', icon: LayoutDashboard },
        { id: 'navigation', label: 'My trips', icon: Navigation },
        { id: 'derrands', label: 'Errands', icon: ShoppingBasket },
        { id: 'shifts', label: 'Shifts', icon: CalendarClock },
        { id: 'dvisits', label: 'Group visits', icon: MapPinned },
        { id: 'messages', label: 'Messages', icon: MessageSquare },
        { id: 'earnings', label: 'Earnings', icon: TrendingUp },
        { id: 'plan', label: 'Driver plan', icon: BadgePercent },
        { id: 'tips', label: 'Tips & savings', icon: Coins },
        { id: 'wallet', label: 'Wallet', icon: Wallet },
        { id: 'dhistory', label: 'Trip history', icon: Clock3 },
        { id: 'dfinances', label: 'Finances & tax', icon: Landmark },
      ],
      secondary: [
        { id: 'application', label: 'My vehicle', icon: CarFront },
        { id: 'onboarding', label: 'Verification', icon: FileCheck },
        { id: 'ratings', label: 'Ratings', icon: Star },
        { id: 'pquality', label: 'Quality score', icon: Award },
        { id: 'psafety', label: 'Safety', icon: ShieldCheck },
        { id: 'accident', label: 'Accident report', icon: Siren },
        { id: 'support', label: 'Help & support', icon: LifeBuoy },
        { id: 'complaints', label: 'Complaints', icon: AlertCircle },
      ],
    };
  }
  if (role === 'admin') {
    return {
      primary: [
        { id: 'home', label: 'Dashboard', icon: LayoutDashboard },
        { id: 'asos', label: 'SOS alerts', icon: Siren },
        { id: 'atrips', label: 'Trips', icon: Route },
        { id: 'adrivers', label: 'Drivers', icon: CarFront },
        { id: 'apay', label: 'Ways to pay', icon: Smartphone },
        { id: 'awatch', label: 'Drivers to watch', icon: Eye },
        { id: 'averification', label: 'Driver verification', icon: ShieldCheck },
        { id: 'apassengers', label: 'Passengers', icon: Users },
        { id: 'acomplaints', label: 'Complaints', icon: AlertCircle },
        { id: 'siem', label: 'Security Center', icon: Shield },
      ],
      secondary: [
        { id: 'apricing', label: 'Pricing', icon: Tag },
        { id: 'arules', label: 'Rules & licences', icon: Landmark },
        { id: 'acoaches', label: 'Intercity buses', icon: BusFront },
        { id: 'abuses', label: 'Bus lines', icon: BusFront },
        { id: 'acountries', label: 'Countries & rollout', icon: Globe2 },
        { id: 'adriverservices', label: 'Payouts & training', icon: Banknote },
        { id: 'aerrands', label: 'Errands', icon: ShoppingBasket },
        { id: 'apartners', label: 'Partners', icon: Store },
        { id: 'acontent', label: 'Content by country', icon: ClipboardList },
        { id: 'avisits', label: 'Guided visits', icon: MapPinned },
        { id: 'apromotions', label: 'Promotions', icon: Megaphone },
        { id: 'aanalytics', label: 'Analytics', icon: BarChart3 },
        { id: 'aiscanner', label: 'Scans & isolation', icon: Cpu },
        { id: 'complaintai', label: 'Complaint routing', icon: Building2 },
        { id: 'asurveys', label: 'Surveys & feedback', icon: ClipboardList },
      ],
    };
  }
  return {
    primary: [
      { id: 'home', label: 'Dashboard', icon: LayoutDashboard },
      { id: 'corides', label: 'My carpools', icon: CarFront },
      { id: 'create', label: 'Create carpool', icon: Plus },
      { id: 'bookings', label: 'Bookings', icon: Users },
    ],
    secondary: [
      { id: 'safety', label: 'Safety', icon: ShieldCheck },
      { id: 'support', label: 'Help & support', icon: LifeBuoy },
    ],
  };
}

// Pages a role may open: its menu, the account menu, and pages linked from
// inside its own screens. Anything else falls back to the home page.
const LINKED_PAGES: Record<UserRole, string[]> = {
  customer: ['relay', 'visits', 'airport', 'circle', 'application', 'buses', 'send', 'market', 'essentials', 'moving', 'meals', 'bakery', 'groceries', 'pharmacy', 'drinks'],
  driver: ['circle', 'mybus'],
  owner: ['circle'],
  admin: [],
  partner: [],
};
const ACCOUNT_PAGES: Record<string, string> = { relay: 'Border relay', visits: 'Guided visits', airport: 'Airport', send: 'Parcel in the city', market: 'Market basket', essentials: 'Gas and water', moving: 'Moving', meals: 'Meals', bakery: 'Bakery', groceries: 'Groceries', pharmacy: 'Pharmacy', drinks: 'Drinks', buses: 'Buses', mybus: 'My bus line', profile: 'Profile', settings: 'Settings', partner: 'My shop', circle: 'Ubuntu Circle', start: 'My file' };

export function canOpen(role: UserRole, view: string): boolean {
  const { primary, secondary } = getNavItems(role);
  return view === 'start' || view === 'profile' || view === 'settings' || view === 'partner' || LINKED_PAGES[role].includes(view)
    || primary.some((i) => i.id === view) || secondary.some((i) => i.id === view);
}

export function pageTitle(role: UserRole, view: string): string {
  const { primary, secondary } = getNavItems(role);
  return [...primary, ...secondary].find((i) => i.id === view)?.label ?? ACCOUNT_PAGES[view] ?? 'Home';
}

// The long menus read in three short parts; an entry not listed here stays at the top.
const GROUPS: Partial<Record<UserRole, [string, string[]][]>> = {
  customer: [
    ['Travel', ['book', 'journey', 'coride', 'coaches', 'buses', 'borders', 'deluxe', 'history']],
    ['Send and buy', ['shops', 'errands', 'parcels']],
    ['My account', ['wallet', 'promotions', 'messages', 'channels']],
  ],
  driver: [
    ['Work', ['navigation', 'mybus', 'derrands', 'shifts', 'dvisits', 'messages', 'dhistory']],
    ['My money', ['earnings', 'wallet', 'tips', 'plan', 'dfinances']],
  ],
};

const WORK_GROUPS: [string, string[]][] = [
  ['Work trips', ['book', 'journey', 'airport', 'borders', 'deluxe']],
  ['My company', ['send', 'company', 'history', 'wallet']],
  ['Messages', ['messages', 'channels']],
];

function useWide() {
  const [wide, setWide] = useState(() => window.innerWidth >= 1024);
  useEffect(() => {
    const look = () => setWide(window.innerWidth >= 1024);
    look(); window.addEventListener('resize', look);
    return () => window.removeEventListener('resize', look);
  }, []);
  return wide;
}

export function Sidebar({ unread = 0, activeView, onNavigate, menuOpen, setMenuOpen, onSignOut, mini: icons, setMini }: { /** Icons only. */ mini: boolean; setMini: (v: boolean) => void; unread?: number; activeView: string; onNavigate: (id: string) => void; menuOpen: boolean; setMenuOpen: (v: boolean) => void; onSignOut: () => void }) {
  const { profile } = useAuth();
  const role = profile?.role ?? 'customer';
  // Icons only: a strip beside the page. On a phone, opening it shows the names over the page.
  const wide = useWide();
  const mini = icons && (wide || !menuOpen);
  // The page behind stays still while the menu is open, and a swipe to the left closes it.
  useEffect(() => {
    if (!menuOpen || wide) return;
    const html = document.documentElement, was = html.style.overflow;
    html.style.overflow = 'hidden';
    return () => { html.style.overflow = was; };
  }, [menuOpen, wide]);
  const from = useRef<{ x: number; y: number } | null>(null);
  const [work, setWork] = useWorkMode();
  const pro = work && role === 'customer';
  // The menu stays open and changes under the eyes. A page that the other menu does not have gives way to the home page.
  const leave = (next: boolean) => {
    const n = getNavItems(role, next), was = menuOpen;
    if (![...n.primary, ...n.secondary].some((x) => x.id === activeView) && !['profile', 'settings'].includes(activeView)) { onNavigate('home'); setMenuOpen(was); }
  };
  const change = (next: boolean) => { setWork(next); leave(next); };
  const all = getNavItems(role, pro);
  const coaches = (useCoaches(role === 'customer').companies ?? []).length > 0;
  const content = useContent(profile?.id);
  const parcels = useParcelSides(role === 'customer' ? profile?.id : undefined);
  const nav = { primary: all.primary.filter((i) => (i.id !== 'coaches' || coaches) && (i.id !== 'parcels' || parcels.show) && viewOpen(content, i.id)), secondary: all.secondary.filter((i) => viewOpen(content, i.id)) };
  const { secondary } = nav;
  // Buses only where there are lines, and for the drivers who run one.
  const lines = useBusAccess(role, profile?.id);
  const buses = lines && !pro && viewOpen(content, 'buses');
  const primary = !buses ? nav.primary : role === 'driver' ? [nav.primary[0], { id: 'mybus', label: 'My bus line', icon: BusFront }, ...nav.primary.slice(1)] : [...nav.primary.slice(0, 2), { id: 'buses', label: 'Buses', icon: BusFront }, ...nav.primary.slice(2)];
  const roleLabel = ROLE_LABEL[role] ?? 'Passenger';
  const [moreOpen, setMoreOpen] = useState(false);
  // Anyone who runs a partner shop (whatever their account type) gets "My shop".
  const [hasShop, setHasShop] = useState(false);
  useEffect(() => {
    if (!profile?.id) return;
    supabase.from('vendor_members').select('vendor_id', { count: 'exact', head: true }).eq('user_id', profile.id)
      .then(({ count }) => setHasShop((count ?? 0) > 0));
  }, [profile?.id]);
  const activeInSecondary = secondary.some((i) => i.id === activeView);
  const showSecondary = moreOpen || activeInSecondary;

  const groups = (pro ? WORK_GROUPS : GROUPS[role] ?? []).map(([name, ids]) => [name, ids.map((id) => primary.find((i) => i.id === id)).filter((i): i is NavItem => Boolean(i))] as const).filter(([, items]) => items.length > 0);
  const grouped = groups.flatMap(([, items]) => items.map((i) => i.id));
  const loose = primary.filter((i) => !grouped.includes(i.id));
  const label = 'px-3 text-[12px] font-semibold text-[#94A3B8]';
  const entry = (item: NavItem) => <NavButton key={item.id} item={item.id === 'messages' && unread > 0 ? { ...item, badge: String(unread) } : item} mini={mini} active={activeView === item.id} onClick={() => onNavigate(item.id)} />;

  return (
    <aside style={{ touchAction: 'pan-y', paddingTop: 'calc(env(safe-area-inset-top) + 20px)' }}
      onTouchStart={(e) => { from.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }}
      onTouchEnd={(e) => { const f = from.current, t = e.changedTouches[0]; from.current = null; if (f && f.x - t.clientX > 60 && Math.abs(f.y - t.clientY) < 50) { if (mini && !wide) setMini(false); else setMenuOpen(false); } }}
      className={`fixed inset-y-0 left-0 z-[1060] flex ${mini ? 'w-14 px-1.5 lg:w-[72px] lg:px-3' : 'w-[min(288px,86vw)] px-4 lg:w-[248px] lg:px-5'} flex-col overflow-y-auto overflow-x-hidden overscroll-contain bg-[#0F172A] pb-6 text-white transition-[transform,width,visibility] duration-200 no-scrollbar lg:visible lg:translate-x-0 ${menuOpen || mini ? 'visible translate-x-0' : 'invisible -translate-x-full'}`}>
      <div className={`flex items-center ${mini ? 'mb-4 flex-col gap-3' : 'mb-7 justify-between pl-2'}`}>
        {mini ? <LogoMark size={32} title="MboaExpress" /> : <Logo size={34} mode="once" tone="dark" />}
        <span className={`flex items-center ${mini ? 'flex-col' : ''}`}>
          <button onClick={() => { if (wide) setMini(!mini); else if (mini) setMenuOpen(true); else { setMini(true); setMenuOpen(false); } }} aria-expanded={!mini} aria-label={mini ? 'Show the names in the menu' : 'Show icons only'} title={mini ? 'Show the names in the menu' : 'Show icons only'} className="flex h-11 w-11 items-center justify-center rounded-xl text-[#94A3B8] transition hover:bg-white/[0.08] hover:text-white">{mini ? <PanelLeftOpen size={19} strokeWidth={1.8} /> : <PanelLeftClose size={19} strokeWidth={1.8} />}</button>
          {!mini && <button onClick={() => setMenuOpen(false)} aria-label="Close the menu" className="flex h-11 w-11 rounded-xl text-[#CBD5E1] items-center justify-center lg:hidden"><X size={20} /></button>}
          {mini && <button onClick={() => setMini(false)} aria-label="Hide the menu" title="Hide the menu" className="flex h-11 w-11 items-center justify-center rounded-xl text-[#94A3B8] hover:text-white lg:hidden"><X size={19} /></button>}
        </span>
      </div>

      <div className={`mb-5 ${mini ? '' : 'rounded-xl border border-white/10 bg-white/[0.06] p-3'}`} title={mini ? profile?.full_name ?? undefined : undefined}>
        <div className={`flex items-center gap-3 ${mini ? 'justify-center' : ''}`}>
          <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold text-[#0F172A] ${pro ? 'bg-[#E9D48A]' : 'bg-[#FACC15]'}`}>
            {profile?.full_name?.charAt(0).toUpperCase() ?? 'U'}
          </div>
          {!mini && <div className="min-w-0 flex-1">
            <p className="flex items-center gap-2"><span translate="no" className="min-w-0 truncate text-sm font-semibold">{profile?.full_name ?? 'User'}</span>{role === 'customer' && <ModeTag dark />}</p>
            <p className="text-[11px] text-[#CBD5E1]">{role !== 'customer' ? roleLabel : pro ? 'Work profile' : 'Personal profile'}</p>
          </div>}
        </div>
        {role === 'customer' && (mini
          ? <button onClick={() => change(!pro)} aria-label={pro ? 'Pro. Switch to Everyday' : 'Everyday. Switch to Pro'} className="mt-1 flex min-h-[44px] w-full items-center justify-center"><ModeTag dark /></button>
          : <div className="mt-3"><ModeSwitch dark onChange={leave} /></div>)}
      </div>

      {!groups.length && !mini && <p className={label}>Menu</p>}
      <nav className={`space-y-1 ${groups.length ? '' : 'mt-3'}`}>{loose.map(entry)}</nav>
      {groups.map(([name, items]) => (
        <div key={name} className={mini ? 'mt-3 border-t border-white/10 pt-1' : 'mt-6'}>
          {!mini && <p className={label}>{name}</p>}
          <nav className="mt-2 space-y-0.5">{items.map(entry)}</nav>
        </div>
      ))}
      <button onClick={() => setMoreOpen(!moreOpen)} aria-expanded={showSecondary} aria-label={mini ? 'More' : undefined} title={mini ? 'More' : undefined} className={`flex w-full items-center rounded-lg text-[12px] font-semibold text-[#94A3B8] transition hover:text-[#CBD5E1] ${mini ? 'mt-3 min-h-[44px] justify-center border-t border-white/10' : 'mt-7 justify-between px-3 py-1'}`}>
        <span className={mini ? 'hidden' : ''}>{role === 'admin' ? 'Settings & tools' : role === 'driver' ? 'Account & tools' : 'More'}</span>
        <ChevronDown size={14} className={`transition-transform ${showSecondary ? 'rotate-180' : ''}`} />
      </button>
      <nav className={`grid transition-all duration-300 ${showSecondary ? 'mt-3 grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'}`}>
        <div className="space-y-1 overflow-hidden">
          {secondary.map((item) => <NavButton key={item.id} item={item} mini={mini} active={activeView === item.id} onClick={() => onNavigate(item.id)} />)}
        </div>
      </nav>

      <div className={`mt-auto space-y-1 ${mini ? 'pb-2' : 'pb-20'} lg:pb-0`}>
        {mini ? <div className="mt-3 border-t border-white/10" /> : <p className="px-3 pt-6 text-[12px] font-semibold text-[#94A3B8]">Account</p>}
        <nav className="space-y-1">
          <NavButton item={{ id: 'profile', label: 'Profile', icon: UserRound }} mini={mini} active={activeView === 'profile'} onClick={() => onNavigate('profile')} />
          <NavButton item={{ id: 'settings', label: 'Settings', icon: Settings }} mini={mini} active={activeView === 'settings'} onClick={() => onNavigate('settings')} />
          {hasShop && role !== 'partner' && <NavButton item={{ id: 'partner', label: 'My shop', icon: Store }} mini={mini} active={activeView === 'partner'} onClick={() => onNavigate('partner')} />}
        </nav>
        <button onClick={onSignOut} aria-label="Sign out" title={mini ? 'Sign out' : undefined} className={`flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3 text-sm text-[#CBD5E1] transition hover:bg-white/[0.08] hover:text-white ${mini ? 'justify-center' : ''}`}>
          <LogOut size={18} /> {!mini && <span>Sign out</span>}
        </button>
        {!mini && <p className="border-t border-white/10 px-3 pt-3.5 text-[11px] leading-relaxed text-[#94A3B8]"><span translate="no">© {new Date().getFullYear()} MboaExpress</span>. <span>All rights reserved.</span><br /><span>Version</span> <span translate="no">{APP_VERSION}</span></p>}
      </div>
    </aside>
  );
}

function NavButton({ item, active, onClick, mini }: { item: NavItem; active: boolean; onClick: () => void; mini?: boolean }) {
  const Icon = item.icon;
  return (
    <button onClick={onClick} aria-label={mini ? item.label : undefined} title={mini ? item.label : undefined} aria-current={active ? 'page' : undefined} className={`group relative flex w-full items-center rounded-xl text-sm transition ${mini ? 'min-h-[44px] justify-center' : 'min-h-[44px] justify-between px-3 py-2 lg:min-h-0 lg:py-2.5'} ${active ? 'bg-[#FACC15] font-semibold text-[#0F172A]' : 'text-[#CBD5E1] hover:bg-white/[0.08] hover:text-white'}`}>
      <span className="flex min-w-0 items-center gap-3 text-left"><Icon size={mini ? 20 : 18} className={`shrink-0 ${active ? '' : 'text-[#94A3B8] transition group-hover:text-white'}`} />{!mini && <span className="truncate">{item.label}</span>}</span>
      {item.badge && (mini ? <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-[#EF4444]" /> : <span className={`rounded-full px-1.5 py-0.5 text-[11px] font-bold ${active ? 'bg-[#0F172A] text-white' : item.id === 'messages' ? 'bg-[#B91C1C] text-white' : 'bg-white/10 text-[#E2E8F0]'}`}>{item.badge}</span>)}
    </button>
  );
}
