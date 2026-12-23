import { useState, useEffect, useRef } from 'react';
import { Menu, Bell, ChevronDown, LogOut, UserRound, Settings, X } from 'lucide-react';
import { AuthProvider, useAuth } from '@/lib/auth';
import { CountryProvider, useCountry } from '@/lib/country-config';
import { Sidebar, canOpen, pageTitle } from '@/components/Sidebar';
import Login from '@/components/Login';
import { CustomerHome, BookRide, FindCoRides, TripHistory } from '@/components/CustomerViews';
import { ChannelBooking } from '@/components/ChannelBooking';
import { WalletCenter } from '@/components/WalletViews';
import { UbuntuCircle } from '@/components/UbuntuCircle';
import { WeatherTrafficChip } from '@/components/WeatherTrafficChip';
import { DriverHome, DriverEarnings, DriverHourlyRates, DriverExtensions, DriverMessages, DriverTripHistory, DriverRatings, DriverNavigation } from '@/components/DriverViews';
import { OwnerHome, MyCoRides, CreateCoRide, OwnerBookings } from '@/components/OwnerViews';
import { Profile, SafetyCenter, Support, SettingsView, Promotions, ComplaintsView, AiComplaintRouter } from '@/components/SharedViews';
import { ActiveJourney, TopDrivers } from '@/components/JourneyViews';
import { AdminHome, AdminDrivers, AdminPassengers, AdminTrips, AdminPricing, AdminComplaints, AdminVerification, AdminPromotions, AdminAnalytics } from '@/components/AdminViews';
import { DeluxePage } from '@/components/DeluxeViews';
import { AdminSurveys } from '@/components/Feedback';
import { AdminCountries } from '@/components/AdminCountries';
import { DriverWallet } from '@/components/DriverMoney';
import { AdminDriverServices } from '@/components/AdminDriverServices';
import { DriverAccident, AccidentPublic } from '@/components/AccidentReport';
import { DriverFinances, StatementVerify } from '@/components/DriverFinances';
import { MfaChallenge, useMfaGate } from '@/components/Mfa';
import { ConsentGate, PhoneGate } from '@/components/Legal';
import { CustomerErrands, PublicErrand, PublicReview } from '@/components/Errands';
import { DriverErrands } from '@/components/ErrandsDriver';
import { AdminErrands } from '@/components/AdminErrands';
import { PartnerHub, PendingAccountType, Shops } from '@/components/Partners';
import { AdminPartners } from '@/components/AdminPartners';
import { SummaryPage } from '@/components/Summary';
import { roleLabel } from '@/lib/roles';
import { useBell } from '@/lib/notifications';
import { ConnectivityBanner } from '@/components/ConnectivityBanner';
import { TrackTrip } from '@/components/TrackTrip';
import { DriverPlans } from '@/components/DriverPlans';
import { DriverTips } from '@/components/DriverTips';
import { SiemDashboard, AiSecurityScanner } from '@/components/SecurityViews';
import DriverRegistration from '@/components/DriverRegistration';
import ProviderOnboarding, { ProviderSafetyCenter, ProviderQuality } from '@/components/ProviderOnboarding';
import { Spinner } from '@/components/ui';
import { useShareDriverLocation } from '@/lib/live-map';
import { PublicParcel } from '@/components/Parcels';
import { CourierAlerts } from '@/components/CourierAlerts';
import { MobileTabBar, VIEWS_WITH_OWN_BAR } from '@/components/MobileTabBar';

function Dashboard() {
  const { profile, signOut } = useAuth();
  // A notification opens its page: /?open=derrands, or a message when the app is already open.
  const [activeView, setActiveView] = useState(() => new URLSearchParams(window.location.search).get('open') ?? 'home');
  useEffect(() => {
    if (window.location.search.includes('open=')) window.history.replaceState(null, '', '/');
    if (!('serviceWorker' in navigator)) return;
    const onMessage = (e: MessageEvent) => { const v = (e.data as { open?: unknown } | null)?.open; if (typeof v === 'string') setActiveView(v); };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, []);
  const [menuOpen, setMenuOpen] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const notifRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) setDropdownOpen(false);
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) setNotifOpen(false);
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  const bell = useBell(profile);

  // Drivers share their position while online, on every page.
  const locationProblem = useShareDriverLocation(profile?.id, profile?.role === 'driver' && Boolean(profile?.is_online));
  if (!profile) return <Spinner />;

  const role = profile.role;

  // A role can only open its own pages; anything else shows its home page.
  const view = canOpen(role, activeView) ? activeView : 'home';
  const renderView = () => {
    switch (view) {
      case 'home': return role === 'customer' ? <CustomerHome onNavigate={setActiveView} /> : role === 'driver' ? <DriverHome onNavigate={setActiveView} /> : role === 'admin' ? <AdminHome /> : role === 'partner' ? <PartnerHub /> : <OwnerHome onNavigate={setActiveView} />;
      case 'book': return <BookRide onNavigate={setActiveView} />;
      case 'journey': return <ActiveJourney onNavigate={setActiveView} />;
      case 'topdrivers': return <TopDrivers />;
      case 'coride': return <FindCoRides />;
      case 'deluxe': return <DeluxePage onNavigate={setActiveView} />;
      case 'errands': return <CustomerErrands />;
      case 'derrands': return <DriverErrands />;
      case 'aerrands': return <AdminErrands />;
      case 'shops': return <Shops />;
      case 'partner': return <PartnerHub />;
      case 'apartners': return <AdminPartners />;
      case 'channels': return <ChannelBooking onNavigate={setActiveView} />;
      case 'wallet': return role === 'driver' ? <DriverWallet /> : <WalletCenter />;
      case 'circle': return <UbuntuCircle />;
      case 'history': return <TripHistory onNavigate={setActiveView} />;
      case 'promotions': return <Promotions />;
      case 'requests': return <DriverHome onNavigate={setActiveView} />;
      case 'navigation': return <DriverNavigation onNavigate={setActiveView} />;
      case 'earnings': return <DriverEarnings />;
      case 'plan': return <DriverPlans onNavigate={setActiveView} />;
      case 'tips': return <DriverTips onNavigate={setActiveView} />;
      case 'rates': return <DriverHourlyRates />;
      case 'extensions': return <DriverExtensions />;
      case 'messages': return <DriverMessages />;
      case 'dhistory': return <DriverTripHistory onNavigate={setActiveView} />;
      case 'ratings': return <DriverRatings />;
      case 'application': return <DriverRegistration onNavigate={setActiveView} />;
      case 'onboarding': return <ProviderOnboarding onNavigate={setActiveView} />;
      case 'psafety': return <ProviderSafetyCenter onNavigate={setActiveView} />;
      case 'pquality': return <ProviderQuality />;
      case 'corides': return <MyCoRides />;
      case 'create': return <CreateCoRide />;
      case 'bookings': return <OwnerBookings />;
      case 'adrivers': return <AdminDrivers />;
      case 'apassengers': return <AdminPassengers />;
      case 'atrips': return <AdminTrips />;
      case 'apricing': return <AdminPricing />;
      case 'acomplaints': return <AdminComplaints />;
      case 'averification': return <AdminVerification />;
      case 'apromotions': return <AdminPromotions />;
      case 'aanalytics': return <AdminAnalytics />;
      case 'siem': return <SiemDashboard />;
      case 'aiscanner': return <AiSecurityScanner />;
      case 'complaintai': return <AiComplaintRouter />;
      case 'asurveys': return <AdminSurveys />;
      case 'acountries': return <AdminCountries />;
      case 'adriverservices': return <AdminDriverServices />;
      case 'accident': return <DriverAccident onNavigate={setActiveView} />;
      case 'dfinances': return <DriverFinances />;
      case 'profile': return <Profile onNavigate={setActiveView} />;
      case 'safety': return <SafetyCenter onNavigate={setActiveView} />;
      case 'support': return <Support />;
      case 'complaints': return <ComplaintsView onNavigate={setActiveView} />;
      case 'settings': return <SettingsView />;
      default: return role === 'customer' ? <CustomerHome onNavigate={setActiveView} /> : role === 'driver' ? <DriverHome onNavigate={setActiveView} /> : role === 'admin' ? <AdminHome /> : role === 'partner' ? <PartnerHub /> : <OwnerHome onNavigate={setActiveView} />;
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      <Sidebar activeView={view} onNavigate={(v) => { setActiveView(v); setMenuOpen(false); }} menuOpen={menuOpen} setMenuOpen={setMenuOpen} onSignOut={signOut} />
      {menuOpen && <div className="fixed inset-0 z-[1055] bg-black/40 lg:hidden" onClick={() => setMenuOpen(false)} />}
      <main className="lg:ml-[248px]">
        <ConnectivityBanner />
        <header style={{ paddingTop: 'env(safe-area-inset-top)' }} className="sticky top-0 z-[1050] flex min-h-[60px] items-center justify-between gap-2 border-b border-[#E2E8F0] bg-white/90 px-3 backdrop-blur-md sm:relative sm:min-h-[78px] sm:px-8 lg:px-[max(2.5rem,calc((100%_-_1450px)/2_+_2.5rem))]">
          <div className="flex items-center gap-4">
            <button className="rounded-lg p-2 hover:bg-[#F1F5F9] lg:hidden" onClick={() => setMenuOpen(true)}><Menu size={21} /></button>
            <div>
              <p className="hidden text-xs font-medium text-[#64748B] sm:block">{new Date().toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long' })}</p>
              <h1 className="mt-0.5 font-display text-base font-semibold tracking-tight sm:text-xl">{view === 'home' ? (role === 'customer' ? 'Home' : role === 'driver' ? 'Requests' : role === 'partner' ? 'My business' : 'Dashboard') : pageTitle(role, view)}</h1>
            </div>
            <span className="hidden sm:block"><WeatherTrafficChip /></span>
          </div>
          <div className="flex items-center gap-3">
            {/* Notifications */}
            <div ref={notifRef} className="relative">
              <button onClick={() => { setNotifOpen(!notifOpen); if (!notifOpen) window.setTimeout(bell.markSeen, 1500); }} aria-label="Notifications" className="relative rounded-xl border border-[#E2E8F0] p-2.5 text-[#334155] hover:bg-[#F8FAFC]">
                <Bell size={18} />
                {bell.unread > 0 && <span className="absolute right-2 top-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#F97316] px-1 text-[9px] font-bold text-white">{bell.unread}</span>}
              </button>
              {notifOpen && (
                <div className="absolute right-0 top-full z-50 mt-2 w-[min(20rem,calc(100vw-1.5rem))] overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xl">
                  <div className="flex items-center justify-between border-b border-[#F1F5F9] p-4">
                    <p className="text-sm font-semibold">Notifications</p>
                    <button onClick={() => setNotifOpen(false)} className="text-[#94A3B8] hover:text-[#334155]"><X size={16} /></button>
                  </div>
                  <div className="max-h-80 overflow-y-auto">
                    {bell.items.length === 0 && <p className="p-5 text-center text-xs text-[#64748B]">Nothing needs your attention right now.</p>}
                    {bell.items.map((n) => (
                      <button key={n.id} onClick={() => { if (n.view) setActiveView(n.view); setNotifOpen(false); }} className={`flex w-full items-start gap-3 border-b border-[#F1F5F9] p-4 text-left transition hover:bg-[#F8FAFC] ${!bell.seen.includes(n.id) ? 'bg-[#ECFDF5]' : ''}`}>
                        <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.urgent ? 'bg-[#F97316]' : 'bg-[#047857]'}`} />
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-semibold">{n.title}</span>
                          <span className="mt-0.5 block text-xs text-[#64748B]">{n.desc}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                  <button onClick={() => { setActiveView('settings'); setNotifOpen(false); }} className="w-full border-t border-[#F1F5F9] p-3 text-xs font-semibold text-[#047857] hover:bg-[#F8FAFC]">Manage notification preferences</button>
                </div>
              )}
            </div>

            <div className="h-8 w-px bg-[#E2E8F0]" />

            {/* User Dropdown */}
            <div ref={dropdownRef} className="relative">
              <button onClick={() => setDropdownOpen(!dropdownOpen)} className="flex items-center gap-2 rounded-xl py-1.5 pl-1.5 pr-2 hover:bg-[#F8FAFC]">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#E2E8F0] text-xs font-semibold text-[#064E3B]">{profile.full_name?.charAt(0).toUpperCase() ?? 'U'}</span>
                <span className="hidden text-left sm:block"><span className="block text-xs font-semibold">{profile.full_name}</span><span className="block text-[10px] text-[#64748B]">{roleLabel(role)}</span></span>
                <ChevronDown size={15} className={`text-[#64748B] transition ${dropdownOpen ? 'rotate-180' : ''}`} />
              </button>
              {dropdownOpen && (
                <div className="absolute right-0 top-full z-50 mt-2 w-56 overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xl">
                  <div className="border-b border-[#F1F5F9] p-4">
                    <div className="flex items-center gap-3">
                      <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#E2E8F0] text-sm font-semibold text-[#064E3B]">{profile.full_name?.charAt(0).toUpperCase() ?? 'U'}</span>
                      <div className="min-w-0"><p className="truncate text-sm font-semibold">{profile.full_name}</p><p className="text-[10px] text-[#64748B]">{roleLabel(role)}</p></div>
                    </div>
                  </div>
                  <div className="p-2">
                    <button onClick={() => { setActiveView('profile'); setDropdownOpen(false); }} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-[#334155] hover:bg-[#F8FAFC]"><UserRound size={16} /> Profile</button>
                    <button onClick={() => { setActiveView('settings'); setDropdownOpen(false); }} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-[#334155] hover:bg-[#F8FAFC]"><Settings size={16} /> Settings</button>
                    <div className="my-1 h-px bg-[#F1F5F9]" />
                    <button onClick={signOut} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-red-600 hover:bg-red-50"><LogOut size={16} /> Sign out</button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>
        <div className={`mx-auto max-w-[1450px] px-4 py-5 sm:px-8 sm:py-7 lg:px-10 lg:py-9 ${VIEWS_WITH_OWN_BAR.includes(view) ? '' : 'pb-28 lg:pb-9'}`}>
          {role === 'driver' && profile.is_online && locationProblem && (
            <p className="mb-4 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-4 py-2.5 text-xs font-semibold text-[#B45309]">{locationProblem}</p>
          )}
          {renderView()}
        </div>
      </main>
      <CourierAlerts onOpen={() => { setActiveView('derrands'); window.scrollTo({ top: 0 }); }} />
      <MobileTabBar role={role} view={view} onNavigate={(v) => { setActiveView(v); setMenuOpen(false); window.scrollTo({ top: 0 }); }} onMore={() => setMenuOpen(true)} />
    </div>
  );
}

function AppInner() {
  const { user, loading, deviceBlocked } = useAuth();
  const mfa = useMfaGate();
  const [mfaPassed, setMfaPassed] = useState(false);
  useEffect(() => { if (!user) setMfaPassed(false); }, [user]);
  if (loading || (user && mfa === 'checking')) return <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC]"><Spinner /></div>;
  if (deviceBlocked && !user) return <DeviceBlocked />;
  if (!user) return <Login />;
  // The password was right; accounts with two-step verification enter the code.
  if (mfa === 'challenge' && !mfaPassed) return <MfaChallenge onDone={() => setMfaPassed(true)} />;
  return <><Dashboard /><PhoneGate /><ConsentGate /><PendingAccountType /></>;
}

function App() {
  // Shared trip links (/?track=…) open without signing in.
  const params = new URLSearchParams(window.location.search);
  const trackToken = params.get('track');
  if (trackToken) return <TrackTrip token={trackToken} />;
  // Accident reports shared with an insurer or the police (no sign-in).
  const accidentToken = params.get('accident');
  if (accidentToken) return <AccidentPublic token={accidentToken} />;
  // Income statements a driver gives to the tax office.
  const statementToken = params.get('statement');
  if (statementToken) return <StatementVerify token={statementToken} />;
  // Errands sent to someone (e.g. paid by family abroad): the recipient follows them.
  const reviewToken = params.get('review');
  if (reviewToken) return <PublicReview token={reviewToken} />;
  const errandToken = params.get('errand') ?? params.get('o');
  if (errandToken) return <PublicErrand token={errandToken} />;
  const parcelToken = params.get('parcel');
  if (parcelToken) return <PublicParcel token={parcelToken} />;
  // Summary of a trip or errand (live while under way, then the receipt).
  const summaryToken = params.get('summary');
  if (summaryToken) return <SummaryPage token={summaryToken} />;
  return (
    <AuthProvider>
      <CountryProvider>
        <AppInner />
      </CountryProvider>
    </AuthProvider>
  );
}

export default App;

/** Shown when the Security Center blocked this device: the session was ended. */
function DeviceBlocked() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC] px-4">
      <div role="alert" className="max-w-sm rounded-3xl bg-white p-7 text-center shadow-xl ring-1 ring-[#E2E8F0]">
        <p className="font-display text-xl font-semibold text-[#0F172A]">This device has been blocked</p>
        <p className="mt-2 text-sm text-[#475569]">For your safety, MboaExpress blocked this phone or computer after unusual activity. You have been signed out.</p>
        <p className="mt-3 text-sm text-[#475569]">If this is a mistake, contact support from another device or by phone. Your account, wallet and history are safe.</p>
        <button onClick={() => window.location.reload()} className="mt-5 w-full rounded-xl bg-[#047857] py-3 text-sm font-semibold text-white">OK</button>
      </div>
    </div>
  );
}
