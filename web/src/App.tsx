import { lazy, Suspense, useState, useEffect, useRef, type ComponentType } from 'react';
import { Bell, ChevronLeft, ChevronDown, LogOut, UserRound, Settings, X } from 'lucide-react';
import { AuthProvider, useAuth } from '@/lib/auth';
import { CountryProvider, useCountry } from '@/lib/country-config';
import { Sidebar, canOpen, pageTitle } from '@/components/Sidebar';
import Login from '@/components/Login';
import { NewPassword } from '@/components/PasswordReset';
import { chosen as passwordChosen, mustChoose } from '@/lib/recovery';
import { supabase } from '@/lib/supabase';
import { WeatherTrafficChip } from '@/components/WeatherTrafficChip';
import { AdminSetUp, MfaChallenge, useAdminSetUp, useMfaGate } from '@/components/Mfa';
import { ConsentGate, LegalPage, PhoneGate } from '@/components/Legal';
import { roleLabel } from '@/lib/roles';
import { useBell } from '@/lib/notifications';
import { ConnectivityBanner } from '@/components/ConnectivityBanner';
import { LanguageSwitch } from '@/components/LanguageSwitch';
import { NewVersion } from '@/components/NewVersion';
import { DirectToAnswer } from '@/components/PayDriver';
import { useWorkMode } from '@/lib/mode';
import { ModeTag } from '@/components/Mode';
import { RelayCard } from '@/components/Relay';
import { SecondCarCard } from '@/components/VehicleAdvice';
import { useRelay } from '@/lib/relay';
import { TripEndAsk } from '@/components/TripEnd';
import { useTripEnd } from '@/lib/trip-end';
import { pendingPayLink } from '@/lib/abroad';
import { chosenLanguage, loadAdminFrench, setLanguage } from '@/i18n';
import { PageBoundary } from '@/components/PageBoundary';
import { PageTitle, UnderHeader, Spinner } from '@/components/ui';
import { useShareDriverLocation } from '@/lib/live-map';
import { useShareBusPosition } from '@/lib/bus';
import { isTourRole } from '@/lib/tour';
import { useContent } from '@/lib/place';
import { ServiceClosed, viewOpen } from '@/components/ForYou';
import { isCfa } from '@/lib/money';
import { CourierAlerts } from '@/components/CourierAlerts';
import { BackgroundLocationNotice } from '@/components/BackgroundLocationNotice';
import { NATIVE_BACK } from '@/lib/native';
import { MessageAlert } from '@/components/MessageAlert';
import { useUnreadMessages } from '@/lib/messages';
import { isTab, MobileTabBar, VIEWS_WITH_OWN_BAR } from '@/components/MobileTabBar';
import type { SetKey } from '@/lib/cube-sets';
import { AwaHelp } from '@/components/AwaHelp';
import { nowOn } from '@/lib/faults';
import { useInviteOfLink } from '@/lib/invites';
import { openAsk } from '@/lib/ask';
import { usePageName } from '@/lib/page-name';
import { AwaBarButton } from '@/components/AwaHelp';
import { useViewHistory } from '@/lib/history';
import { useLiveTrip } from '@/lib/planned';
import { stillNeedsHelp, useOnTrip, useSos, useSosFollow } from '@/lib/sos';
import { SosAfterTrip, SosPill, SosSheet } from '@/components/Sos';
import { SosTeamBar } from '@/components/SosTeamBar';
import { SwipePages } from '@/components/SwipePages';
import { PinPopup } from '@/components/PinPopup';

// Each page is downloaded when it is first opened, so the app starts fast on a
// weak connection. After an update the old files are gone: reload once.
function page<M, K extends keyof M>(load: () => Promise<M>, key: K) {
  return lazy(() => load().then((m) => {
    try { sessionStorage.removeItem('mbx:reload'); } catch { /* storage unavailable */ }
    return { default: m[key] as unknown as ComponentType<any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  }).catch((e) => {
    try { if (navigator.onLine && !sessionStorage.getItem('mbx:reload')) { sessionStorage.setItem('mbx:reload', '1'); window.location.reload(); } } catch { /* storage unavailable */ }
    throw e;
  }));
}
const files = {
  Shifts: () => import('@/components/Shifts'),
  AccidentReport: () => import('@/components/AccidentReport'),
  AdminCountries: () => import('@/components/AdminCountries'),
  AdminRules: () => import('@/components/AdminRules'),
  AdminFrame: () => import('@/components/AdminFrame'),
  ComplaintBoard: () => import('@/components/ComplaintBoard'),
  AdminDriverWatch: () => import('@/components/AdminDriverWatch'),
  Borders: () => import('@/components/Borders'),
  RelayPage: () => import('@/components/RelayPage'),
  AdminDriverServices: () => import('@/components/AdminDriverServices'),
  AdminErrands: () => import('@/components/AdminErrands'),
  AdminPartners: () => import('@/components/AdminPartners'),
  AdminViews: () => import('@/components/AdminViews'),
  AdminHome: () => import('@/components/AdminHome'),
  Observatory: () => import('@/components/Observatory'),
  ChannelBooking: () => import('@/components/ChannelBooking'),
  CustomerViews: () => import('@/components/CustomerViews'),
  CustomerHome: () => import('@/components/CustomerHome'),
  ClubPage: () => import('@/components/ClubPage'),
  DeluxeViews: () => import('@/components/DeluxeViews'),
  DriverFinances: () => import('@/components/DriverFinances'),
  DriverMoney: () => import('@/components/DriverMoney'),
  DriverPlans: () => import('@/components/DriverPlans'),
  DriverRegistration: () => import('@/components/DriverRegistration'),
  DriverTips: () => import('@/components/DriverTips'),
  Messages: () => import('@/components/Messages'),
  DriverViews: () => import('@/components/DriverViews'),
  Errands: () => import('@/components/Errands'),
  ErrandsDriver: () => import('@/components/ErrandsDriver'),
  Feedback: () => import('@/components/Feedback'),
  JourneyViews: () => import('@/components/JourneyViews'),
  OwnerViews: () => import('@/components/OwnerViews'),
  ParcelsPage: () => import('@/components/ParcelsPage'),
  AirportPage: () => import('@/components/AirportPage'),
  ServicesPage: () => import('@/components/ServicesPage'),
  CompanyPage: () => import('@/components/CompanyPage'),
  CoachesPage: () => import('@/components/CoachesPage'),
  CoRidePage: () => import('@/components/CoRidePage'),
  AdminCoaches: () => import('@/components/AdminCoaches'),
  AdminContent: () => import('@/components/AdminContent'),
  AdminSos: () => import('@/components/AdminSos'),
  AdminPayWays: () => import('@/components/AdminPayWays'),
  VisitsPage: () => import('@/components/VisitsPage'),
  DriverVisits: () => import('@/components/DriverVisits'),
  AdminVisits: () => import('@/components/AdminVisits'),
  BusesPage: () => import('@/components/BusesPage'),
  DriverBus: () => import('@/components/DriverBus'),
  AdminBuses: () => import('@/components/AdminBuses'),
  Parcels: () => import('@/components/Parcels'),
  Partners: () => import('@/components/Partners'),
  ProviderOnboarding: () => import('@/components/ProviderOnboarding'),
  SecurityViews: () => import('@/components/SecurityViews'),
  SharedViews: () => import('@/components/SharedViews'),
  StartGuide: () => import('@/components/StartGuide'),
  FamilyRide: () => import('@/components/FamilyRide'),
  Summary: () => import('@/components/Summary'),
  TrackTrip: () => import('@/components/TrackTrip'),
  UbuntuCircle: () => import('@/components/UbuntuCircle'),
  WalletViews: () => import('@/components/WalletViews'),
};
const CustomerHome = page(files.CustomerHome, 'CustomerHome');
const BookRide = page(files.CustomerViews, 'BookRide');
const FindCoRides = page(files.CoRidePage, 'CoRidePage');
const SendInCity = page(files.CustomerViews, 'SendInCity');
const ErrandPage = page(files.Errands, 'ErrandPage');
const TripHistory = page(files.CustomerViews, 'TripHistory');
const ChannelBooking = page(files.ChannelBooking, 'ChannelBooking');
const WalletCenter = page(files.WalletViews, 'WalletCenter');
const UbuntuCircle = page(files.UbuntuCircle, 'UbuntuCircle');
const AdminSos = page(files.AdminSos, 'AdminSos');
const AdminPayWays = page(files.AdminPayWays, 'AdminPayWays');
const VisitsPage = page(files.VisitsPage, 'VisitsPage');
const DriverVisits = page(files.DriverVisits, 'DriverVisits');
const AdminVisits = page(files.AdminVisits, 'AdminVisits');
const DriverHome = page(files.DriverViews, 'DriverHome');
const DriverEarnings = page(files.DriverViews, 'DriverEarnings');
const MessagesPage = page(files.Messages, 'MessagesPage');
const DriverTripHistory = page(files.DriverViews, 'DriverTripHistory');
const DriverRatings = page(files.DriverViews, 'DriverRatings');
const DriverNavigation = page(files.DriverViews, 'DriverNavigation');
const OwnerHome = page(files.OwnerViews, 'OwnerHome');
const MyCoRides = page(files.OwnerViews, 'MyCoRides');
const CreateCoRide = page(files.OwnerViews, 'CreateCoRide');
const OwnerBookings = page(files.OwnerViews, 'OwnerBookings');
const Profile = page(files.SharedViews, 'Profile');
const SafetyCenter = page(files.SharedViews, 'SafetyCenter');
const Support = page(files.SharedViews, 'Support');
const SettingsView = page(files.SharedViews, 'SettingsView');
const Promotions = page(files.SharedViews, 'Promotions');
const ComplaintsView = page(files.SharedViews, 'ComplaintsView');
const AdminFind = page(files.AdminFrame, 'AdminFind');
const AdminFrame = page(files.AdminFrame, 'AdminFrame');
const AiComplaintRouter = page(files.ComplaintBoard, 'AiComplaintRouter');
const ActiveJourney = page(files.JourneyViews, 'ActiveJourney');
const AdminHome = page(files.AdminHome, 'AdminHome');
const Observatory = page(files.Observatory, 'Observatory');
/** The subjects of the observatory under the title of each page of the team. */
const OBSERVED: Record<string, SetKey[]> = { adrivers: ['trips', 'reviews', 'papers'], acomplaints: ['complaints'], complaintai: ['complaints'], apay: ['money'], apassengers: ['people', 'trips'], apricing: ['trips', 'offers'], arules: ['papers', 'training'], acoaches: ['coaches'], abuses: ['buses'], adriverservices: ['payouts', 'training', 'reviews'], aerrands: ['errands', 'shops'], apartners: ['shops', 'errands'], acontent: ['content'], apromotions: ['offers', 'people'], aiscanner: ['security'], asurveys: ['surveys', 'reviews'], averification: ['papers', 'training'] };
const AdminDrivers = page(files.AdminViews, 'AdminDrivers');
const AdminPassengers = page(files.AdminViews, 'AdminPassengers');
const AdminTrips = page(files.AdminViews, 'AdminTrips');
const AdminPricing = page(files.AdminViews, 'AdminPricing');
const AdminVerification = page(files.AdminViews, 'AdminVerification');
const AdminPromotions = page(files.AdminViews, 'AdminPromotions');
const AdminAnalytics = page(files.AdminViews, 'AdminAnalytics');
const ClubPage = page(files.ClubPage, 'ClubPage');
const DeluxePage = page(files.DeluxeViews, 'DeluxePage');
const AdminSurveys = page(files.Feedback, 'AdminSurveys');
const AdminCountries = page(files.AdminCountries, 'AdminCountries');
const DriverWallet = page(files.DriverMoney, 'DriverWallet');
const AdminDriverServices = page(files.AdminDriverServices, 'AdminDriverServices');
const ParcelsPage = page(files.ParcelsPage, 'ParcelsPage');
const AirportPage = page(files.AirportPage, 'AirportPage');
const ServicesPage = page(files.ServicesPage, 'ServicesPage');
const CompanyPage = page(files.CompanyPage, 'CompanyPage');
const CoachesPage = page(files.CoachesPage, 'CoachesPage');
const AdminCoaches = page(files.AdminCoaches, 'AdminCoaches');
const Guide = lazy(() => import('@/components/Guide').then((m) => ({ default: m.Guide })));
const AdminContent = page(files.AdminContent, 'AdminContent');
const BusesPage = page(files.BusesPage, 'BusesPage');
const DriverBus = page(files.DriverBus, 'DriverBus');
const AdminBuses = page(files.AdminBuses, 'AdminBuses');
const AdminRules = page(files.AdminRules, 'AdminRules');
const AdminDriverWatch = page(files.AdminDriverWatch, 'AdminDriverWatch');
const BordersPage = page(files.Borders, 'BordersPage');
const RelayPage = page(files.RelayPage, 'RelayPage');
const DriverAccident = page(files.AccidentReport, 'DriverAccident');
const AccidentPublic = page(files.AccidentReport, 'AccidentPublic');
const DriverFinances = page(files.DriverFinances, 'DriverFinances');
const StatementVerify = page(files.DriverFinances, 'StatementVerify');
const CustomerErrands = page(files.Errands, 'CustomerErrands');
const PublicErrand = page(files.Errands, 'PublicErrand');
const PublicReview = page(files.Errands, 'PublicReview');
const RateByLink = page(() => import('@/components/RateByLink'), 'RateByLink');
const DriverErrands = page(files.ErrandsDriver, 'DriverErrands');
const AdminErrands = page(files.AdminErrands, 'AdminErrands');
const PartnerHub = page(files.Partners, 'PartnerHub');
const PendingAccountType = page(files.Partners, 'PendingAccountType');
const Shops = page(files.Partners, 'Shops');
const AdminPartners = page(files.AdminPartners, 'AdminPartners');
const SummaryPage = page(files.Summary, 'SummaryPage');
const TrackTrip = page(files.TrackTrip, 'TrackTrip');
const DriverPlans = page(files.DriverPlans, 'DriverPlans');
const DriverTips = page(files.DriverTips, 'DriverTips');
const SiemDashboard = page(files.SecurityViews, 'SiemDashboard');
const AiSecurityScanner = page(files.SecurityViews, 'AiSecurityScanner');
const DriverRegistration = page(files.DriverRegistration, 'default');
const ProviderOnboarding = page(files.ProviderOnboarding, 'default');
const ProviderSafetyCenter = page(files.ProviderOnboarding, 'ProviderSafetyCenter');
const ProviderQuality = page(files.ProviderOnboarding, 'ProviderQuality');
const PublicParcel = page(files.Parcels, 'PublicParcel');
const CourierShifts = page(files.Shifts, 'CourierShifts');
// Without a connection it simply does not open; the page must not fail.
const FeedbackPrompt = lazy(() => import('@/components/EndOfTrip').then((m) => ({ default: m.FeedbackPrompt as ComponentType<any> })).catch(() => ({ default: (() => null) as ComponentType<any> }))); // eslint-disable-line @typescript-eslint/no-explicit-any
const StartGuide = page(files.StartGuide, 'StartGuide');
const PayForPublic = page(files.FamilyRide, 'PayForPublic');
const PayFor = page(files.FamilyRide, 'PayFor');
// Fetched quietly in the background: the pages people need when the network drops.
const ESSENTIAL: Record<string, (() => Promise<unknown>)[]> = {
  customer: [files.ServicesPage, files.CustomerViews, files.JourneyViews, files.Errands],
  driver: [files.DriverViews, files.ErrandsDriver],
  partner: [files.Partners], owner: [files.OwnerViews], admin: [files.AdminViews],
};

function Dashboard() {
  const { profile, signOut } = useAuth();
  // A notification opens its page: /?open=derrands, or a message when the app is already open.
  const [mini, setMini] = useState(() => { try { return localStorage.getItem('mbx:menu') === 'icons'; } catch { return false; } });
  const keepMini = (v: boolean) => { setMini(v); try { localStorage.setItem('mbx:menu', v ? 'icons' : 'names'); } catch { /* storage unavailable */ } };
  // The strip of icons takes its own room on a phone: the page and the bars at the bottom start beside it.
  // The strip of icons is for large screens. On a phone the page keeps the whole width.
  useEffect(() => { document.documentElement.style.setProperty('--rail', '0px'); }, []);
  const [firstView] = useState(() => new URLSearchParams(window.location.search).get('open') ?? 'home');
  const pages = useViewHistory(firstView);
  const { view: activeView, go: setActiveView } = pages;
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const onMessage = (e: MessageEvent) => { const v = (e.data as { open?: unknown } | null)?.open; if (typeof v === 'string') setActiveView(v); };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [setActiveView]);
  const goBack = pages.back;
  const [menuOpen, setMenuOpen] = useState(false);
  const [work] = useWorkMode();
  // Android's back button: close the menu, then the page before.
  useEffect(() => {
    const onBack = (e: Event) => { if (menuOpen) { e.preventDefault(); setMenuOpen(false); } else if (activeView !== 'home') { e.preventDefault(); goBack(); } };
    window.addEventListener(NATIVE_BACK, onBack);
    return () => window.removeEventListener(NATIVE_BACK, onBack);
  }, [menuOpen, activeView, goBack]);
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

  const unreadMessages = useUnreadMessages(profile);
  const bell = useBell(profile, unreadMessages);

  // A new account opens on what it needs; only once on this phone.
  const [payFor, setPayFor] = useState(pendingPayLink);
  const isNew = Boolean(profile?.created_at && Date.now() - new Date(profile.created_at).getTime() < 24 * 3600_000);
  const newId = isNew && profile?.role !== 'admin' && profile?.role !== 'customer' && !['approved', 'active'].includes(String(profile?.provider_status)) && !payFor ? profile?.id : undefined;
  useEffect(() => {
    if (!newId) return;
    try { if (localStorage.getItem('mbx:started') === newId) return; localStorage.setItem('mbx:started', newId); } catch { return; }
    setActiveView((v) => (v === 'home' ? 'start' : v));
  }, [newId, profile?.role]);

  // French chosen on another phone: use it here too.
  const saved = profile?.language;
  useEffect(() => { if (saved === 'fr' && !chosenLanguage()) setLanguage('fr'); }, [saved]);

  const myRole = profile?.role;
  // The French of the admin pages is a separate download, for administrators only.
  const [adminTexts, setAdminTexts] = useState(false);
  useEffect(() => { if (myRole === 'admin') void loadAdminFrench().finally(() => setAdminTexts(true)); }, [myRole]);
  useEffect(() => {
    if (!myRole) return;
    const t = window.setTimeout(() => { (ESSENTIAL[myRole] ?? []).forEach((load) => { load().catch(() => null); }); }, 4000);
    return () => window.clearTimeout(t);
  }, [myRole]);

  // Drivers share their position while online, on every page.
  const locationProblem = useShareDriverLocation(profile?.id, profile?.role === 'driver' && Boolean(profile?.is_online));
  const content = useContent(profile?.id);
  const pageName = usePageName();
  const liveTrip = useLiveTrip();
  const riding = useOnTrip(profile?.id, profile?.role);
  const relay = useRelay(profile?.id, profile?.role);
  const tripEnd = useTripEnd(profile?.id, profile?.role, riding);
  // After a trip that ended early, SOS stays 10 minutes unless the passenger says that all is well.
  const onTrip = riding || Boolean(tripEnd.end?.sos);
  const sos = useSos();
  // Only during a trip; an alert sent outside a trip, or still needed after it, stays until it is answered.
  const showSos = onTrip || Boolean(sos.alert && (!sos.alert.trip_over || stillNeedsHelp(sos.alert.id)));
  useInviteOfLink(profile?.id, profile?.role);
  useEffect(() => { nowOn(activeView); }, [activeView]);
  useSosFollow(profile?.role === 'admin' ? undefined : profile?.id);
  const onTheBus = useShareBusPosition(profile?.id, profile?.role === 'driver', Boolean(profile?.is_online));
  if (!profile || (profile.role === 'admin' && !adminTexts)) return <Spinner />;

  const role = profile.role;

  // A role can only open its own pages; anything else shows its home page.
  const view = canOpen(role, activeView) ? activeView : 'home';
  const barTitle = view === 'home' ? (role === 'customer' ? 'Home' : role === 'driver' ? 'Requests' : role === 'partner' ? 'My business' : 'Dashboard') : (view === 'journey' && liveTrip) || (view === 'navigation' && onTrip) ? 'Your trip' : (view === 'book' && pageName) || (work && role === 'customer' && view === 'history' ? 'Trips and receipts' : pageTitle(role, view));
  const renderView = () => {
    // Closed in this country: said clearly, whatever link led here.
    if (content && !viewOpen(content, view)) return <ServiceClosed c={content} onNavigate={setActiveView} />;
    switch (view) {
      case 'home': return role === 'customer' ? <CustomerHome onNavigate={setActiveView} /> : role === 'driver' ? <DriverHome onNavigate={setActiveView} /> : role === 'admin' ? <AdminHome onNavigate={setActiveView} /> : role === 'partner' ? <PartnerHub onNavigate={setActiveView} /> : <OwnerHome onNavigate={setActiveView} />;
      case 'start': return <StartGuide key={role} onNavigate={setActiveView} />;
      case 'book': return <BookRide onNavigate={setActiveView} />;
      case 'journey': return <ActiveJourney onNavigate={setActiveView} />;
      case 'airport': return <AirportPage onNavigate={setActiveView} />;
      case 'parcels': return <ParcelsPage onNavigate={setActiveView} />;
      case 'services': return <ServicesPage onNavigate={setActiveView} />;
      case 'company': return <CompanyPage onNavigate={setActiveView} />;
      case 'coaches': return <CoachesPage onNavigate={setActiveView} />;
      case 'acoaches': return <AdminCoaches />;
      case 'acontent': return <AdminContent />;
      case 'visits': return <VisitsPage onNavigate={setActiveView} />;
      case 'dvisits': return <DriverVisits />;
      case 'avisits': return <AdminVisits />;
      case 'asos': return <AdminSos />;
      case 'apay': return <AdminPayWays />;
      case 'buses': return <BusesPage />;
      case 'mybus': return <DriverBus />;
      case 'abuses': return <AdminBuses />;
      case 'relay': return <RelayPage onNavigate={setActiveView} relay={relay.relay} />;
      case 'borders': return <BordersPage onNavigate={setActiveView} />;
      case 'coride': return <FindCoRides onNavigate={setActiveView} />;
      case 'send': return <SendInCity onNavigate={setActiveView} />;
      case 'club': return <ClubPage onNavigate={setActiveView} />;
      case 'deluxe': return <DeluxePage onNavigate={setActiveView} />;
      case 'errands': return <CustomerErrands onNavigate={setActiveView} />;
      case 'market': case 'essentials': case 'moving': return <ErrandPage key={view} kind={view} onNavigate={setActiveView} />;
      case 'derrands': return <DriverErrands onNavigate={setActiveView} />;
      case 'shifts': return <CourierShifts onNavigate={setActiveView} />;
      case 'aerrands': return <AdminErrands />;
      case 'shops': case 'meals': case 'bakery': case 'groceries': case 'pharmacy': case 'drinks': return <Shops key={view} page={view} onNavigate={setActiveView} />;
      case 'partner': return <PartnerHub />;
      case 'apartners': return <AdminPartners />;
      case 'channels': return <ChannelBooking onNavigate={setActiveView} />;
      case 'wallet': return role === 'driver' ? <DriverWallet /> : <WalletCenter />;
      case 'circle': return <UbuntuCircle />;
      case 'history': return <TripHistory onNavigate={setActiveView} />;
      case 'promotions': return <Promotions onNavigate={setActiveView} />;
      case 'requests': return <DriverHome onNavigate={setActiveView} />;
      case 'navigation': return <DriverNavigation onNavigate={setActiveView} />;
      case 'earnings': return <DriverEarnings />;
      case 'plan': return <DriverPlans onNavigate={setActiveView} />;
      case 'tips': return <DriverTips onNavigate={setActiveView} />;
      case 'messages': return <MessagesPage onNavigate={setActiveView} />;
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
      case 'awatch': return <AdminDriverWatch onNavigate={setActiveView} />;
      case 'apassengers': return <AdminPassengers />;
      case 'atrips': return <AdminTrips />;
      case 'apricing': return <AdminPricing />;
      case 'acomplaints': return <AiComplaintRouter />;
      case 'averification': return <AdminVerification />;
      case 'apromotions': return <AdminPromotions />;
      case 'aanalytics': return <AdminAnalytics />;
      case 'siem': return <SiemDashboard />;
      case 'aiscanner': return <AiSecurityScanner />;
      case 'complaintai': return <AiComplaintRouter />;
      case 'asurveys': return <AdminSurveys />;
      case 'acountries': return <AdminCountries />;
      case 'arules': return <AdminRules />;
      case 'adriverservices': return <AdminDriverServices />;
      case 'accident': return <DriverAccident onNavigate={setActiveView} />;
      case 'dfinances': return <DriverFinances />;
      case 'profile': return <Profile onNavigate={setActiveView} />;
      case 'safety': return <SafetyCenter onNavigate={setActiveView} />;
      case 'support': return <Support onNavigate={setActiveView} />;
      case 'complaints': return <ComplaintsView onNavigate={setActiveView} />;
      case 'settings': return <SettingsView />;
      default: return role === 'customer' ? <CustomerHome onNavigate={setActiveView} /> : role === 'driver' ? <DriverHome onNavigate={setActiveView} /> : role === 'admin' ? <AdminHome onNavigate={setActiveView} /> : role === 'partner' ? <PartnerHub onNavigate={setActiveView} /> : <OwnerHome onNavigate={setActiveView} />;
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      <Sidebar mini={mini} setMini={keepMini} unread={unreadMessages} activeView={view} onNavigate={(v) => { setActiveView(v); setMenuOpen(false); }} menuOpen={menuOpen} setMenuOpen={setMenuOpen} onSignOut={signOut} />
      {menuOpen && <div className="fixed inset-0 z-[1055] bg-black/40 lg:hidden" onClick={() => setMenuOpen(false)} />}
      <main className={`transition-[margin] duration-200 ${mini ? 'lg:ml-[72px]' : 'lg:ml-[248px]'}`}>
        <ConnectivityBanner />
        {role === 'admin' && <SosTeamBar onOpen={() => setActiveView('asos')} hidden={view === 'asos'} />}
        <header style={{ paddingTop: 'env(safe-area-inset-top)' }} className={`sticky top-0 z-[1050] grid min-h-[60px] ${role === 'admin' ? 'grid-cols-[minmax(0,1fr)_auto_auto]' : 'grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]'} items-center gap-2 border-b border-[#E2E8F0] bg-white px-3 sm:relative sm:min-h-[64px] sm:px-8 lg:px-[max(2.5rem,calc((100%_-_1450px)/2_+_2.5rem))]`}>
          <div className="flex min-w-0 items-center gap-3 sm:gap-4">
            {/* The menu opens from "More" only; a page that is not in the bar shows the way back. */}
            {!isTab(role, work, view) && <button className="-ml-2 -mr-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[#334155] lg:hidden" aria-label="Back" onClick={goBack}><ChevronLeft size={24} strokeWidth={1.9} /></button>}
            <div className="min-w-0">
              <p className="hidden text-sm font-medium text-[#475569] sm:block">{new Date().toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long' })}</p>
              <h1 className="line-clamp-2 font-display text-base font-semibold leading-tight tracking-tight sm:hidden">{barTitle}</h1>
            </div>
            <span className="hidden sm:block"><WeatherTrafficChip /></span>
          </div>
          {showSos ? <SosPill /> : <span />}
          <div className="flex shrink-0 items-center justify-end gap-2 sm:gap-3">
            {/* On a phone she stays up here, so that she covers no price and no button. */}
            {role === 'admin' && <AdminFind onGo={(v: string) => { setActiveView(v); window.scrollTo({ top: 0 }); }} />}
            <AwaBarButton />
            {/* Notifications */}
            <div ref={notifRef} className="relative">
              <button onClick={() => { setNotifOpen(!notifOpen); if (!notifOpen) window.setTimeout(bell.markSeen, 1500); }} aria-label="Notifications" className="relative rounded-xl border border-[#E2E8F0] p-2.5 text-[#334155] hover:bg-[#F8FAFC]">
                <Bell size={18} />
                {bell.unread > 0 && <span className="absolute right-2 top-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#B91C1C] px-1 text-[11px] font-bold text-white">{bell.unread}</span>}
              </button>
              {notifOpen && (
                <div role="dialog" aria-label="Notifications" className="fixed inset-x-3 top-[calc(env(safe-area-inset-top)+66px)] z-50 flex max-h-[calc(100dvh-160px-env(safe-area-inset-top))] flex-col overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:max-h-[30rem] sm:w-[22rem]">
                  <div className="flex shrink-0 items-center justify-between border-b border-[#F1F5F9] py-1.5 pl-4 pr-1.5">
                    <p className="text-sm font-semibold">Notifications</p>
                    <button onClick={() => setNotifOpen(false)} aria-label="Close" className="flex h-11 w-11 items-center justify-center text-[#5B6B82] hover:text-[#334155]"><X size={18} /></button>
                  </div>
                  <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                    {bell.items.length === 0 && <p className="p-5 text-center text-xs text-[#5B6B82]">Nothing needs your attention right now.</p>}
                    {bell.items.map((n) => (
                      <button key={n.id} onClick={() => { if (n.view) setActiveView(n.view); setNotifOpen(false); }} className={`flex w-full items-start gap-3 border-b border-[#F1F5F9] p-4 text-left transition hover:bg-[#F8FAFC] ${!bell.seen.includes(n.id) ? 'bg-[#ECFDF5]' : ''}`}>
                        <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.urgent ? 'bg-[#B91C1C]' : 'bg-[#047857]'}`} />
                        <span className="min-w-0 flex-1">
                          <span className="block break-words text-sm font-semibold">{n.title}</span>
                          <span className="mt-0.5 block break-words text-xs text-[#5B6B82]">{n.desc}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                  <button onClick={() => { setActiveView('settings'); setNotifOpen(false); }} className="min-h-[48px] w-full shrink-0 border-t border-[#F1F5F9] p-3 text-xs font-semibold text-[#047857] hover:bg-[#F8FAFC]">Manage notification preferences</button>
                </div>
              )}
            </div>

            <div className="hidden h-8 w-px bg-[#E2E8F0] sm:block" />

            {/* User Dropdown */}
            <div ref={dropdownRef} className={`relative ${showSos && VIEWS_WITH_OWN_BAR.includes(view) ? 'hidden sm:block' : ''}`}>
              <button onClick={() => setDropdownOpen(!dropdownOpen)} className={`${role === 'admin' ? 'hidden sm:flex' : 'flex'} items-center gap-2 rounded-xl py-1.5 pl-1.5 pr-2 hover:bg-[#F8FAFC]`}>
                <span className={`flex h-8 w-8 items-center justify-center rounded-full text-xs font-semibold ${work && role === 'customer' ? 'bg-[#E9D48A] text-[#0F172A]' : 'bg-[#E2E8F0] text-[#064E3B]'}`}>{profile.full_name?.charAt(0).toUpperCase() ?? 'U'}</span>
                <span className="hidden text-left sm:block"><span className="flex items-center gap-2"><span translate="no" className="text-xs font-semibold">{profile.full_name}</span>{role === 'customer' && <ModeTag />}</span><span className="block text-[11px] text-[#5B6B82]">{roleLabel(role)}</span></span>
                <ChevronDown size={15} className={`text-[#5B6B82] transition ${dropdownOpen ? 'rotate-180' : ''}`} />
              </button>
              {dropdownOpen && (
                <div className="absolute right-0 top-full z-50 mt-2 w-56 overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-2xl">
                  <div className="border-b border-[#F1F5F9] p-4">
                    <div className="flex items-center gap-3">
                      <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#E2E8F0] text-sm font-semibold text-[#064E3B]">{profile.full_name?.charAt(0).toUpperCase() ?? 'U'}</span>
                      <div className="min-w-0"><p className="flex items-center gap-2"><span translate="no" className="min-w-0 truncate text-sm font-semibold">{profile.full_name}</span>{role === 'customer' && <ModeTag />}</p><p className="text-[11px] text-[#5B6B82]">{roleLabel(role)}</p></div>
                    </div>
                  </div>
                  <div className="p-2">
                    <button onClick={() => { setActiveView('profile'); setDropdownOpen(false); }} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-[#334155] hover:bg-[#F8FAFC]"><UserRound size={16} /> Profile</button>
                    <div className="px-3 py-2"><LanguageSwitch userId={profile.id} /></div>
                    <button onClick={() => { setActiveView('settings'); setDropdownOpen(false); }} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-[#334155] hover:bg-[#F8FAFC]"><Settings size={16} /> Settings</button>
                    <div className="my-1 h-px bg-[#F1F5F9]" />
                    <button onClick={signOut} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-red-600 hover:bg-red-50"><LogOut size={16} /> Sign out</button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>
        <div className={`mx-auto max-w-[1450px] px-4 py-4 sm:px-8 sm:py-7 lg:px-10 lg:py-8 ${VIEWS_WITH_OWN_BAR.includes(view) ? '' : 'pb-36 lg:pb-24'}`}>
          <NewVersion />
          {role === 'driver' && (view === 'home' || view === 'wallet') && <DirectToAnswer userId={profile.id} />}
          {role === 'driver' && profile.is_online && locationProblem && (view === 'home' || view === 'navigation') && (
            <p className="mb-4 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-4 py-2.5 text-xs font-semibold text-[#B45309]">{locationProblem}</p>
          )}
          {relay.relay && (role === 'customer' ? ['home', 'journey', 'relay'] : ['home', 'navigation']).includes(view) && <RelayCard relay={relay.relay} reload={relay.reload} offline={relay.offline} />}
          {role === 'customer' && (view === 'home' || view === 'journey') && <SecondCarCard onNavigate={setActiveView} />}
          <PageTitle.Provider value={barTitle}><UnderHeader.Provider value={role === 'admin' && OBSERVED[view] ? <Observatory key={view} sets={OBSERVED[view]} compact /> : null}><PageBoundary key={view}><Suspense fallback={<Spinner />}>{role === 'admin' ? <AdminFrame view={view}>{renderView()}</AdminFrame> : renderView()}</Suspense></PageBoundary></UnderHeader.Provider></PageTitle.Provider>
        </div>
      </main>
      {payFor && <Suspense fallback={null}><PayFor token={payFor} onDone={() => setPayFor(null)} /></Suspense>}
      {role === 'customer' && !payFor && <Suspense fallback={null}><FeedbackPrompt userId={profile.id} hold={['book', 'send', 'market', 'essentials', 'moving', 'safety'].includes(view)} onOffer={(v: string) => { setActiveView(v); window.scrollTo({ top: 0 }); }} onBookAgain={() => { setActiveView('book'); window.scrollTo({ top: 0 }); }} /></Suspense>}
      {role === 'driver' && <BackgroundLocationNotice online={Boolean(profile.is_online) || onTheBus} />}
      {isTourRole(role) && !payFor && <Suspense fallback={null}><Guide userId={profile.id} role={role} name={profile.full_name?.split(' ')[0] ?? ''} cfa={isCfa()} place={content?.country} quiet={!['home', 'start'].includes(view) || Boolean(profile.is_online) || menuOpen} onHelp={openAsk} /></Suspense>}
      {role === 'customer' && !payFor && <PinPopup />}
      {role !== 'admin' && <SosAfterTrip onTrip={onTrip} />}
      {role === 'customer' && !sos.open && <TripEndAsk end={tripEnd.end} reload={tripEnd.reload} onBook={() => setActiveView('book')} />}
      {role !== 'admin' && <SosSheet onCircle={() => { setActiveView('circle'); window.scrollTo({ top: 0 }); }} />}
      {!menuOpen && <SwipePages canBack={pages.canBack} canForward={pages.canForward} onBack={pages.back} onForward={pages.forward} />}
      <AwaHelp above="bar" />
      <CourierAlerts onOpen={(v) => { setActiveView(v); window.scrollTo({ top: 0 }); }} />
      <MessageAlert unread={unreadMessages} hidden={view === 'messages'} onOpen={() => { setActiveView('messages'); window.scrollTo({ top: 0 }); }} />
      <MobileTabBar unread={unreadMessages} role={role} view={view} onNavigate={(v) => { setActiveView(v); setMenuOpen(false); window.scrollTo({ top: 0 }); }} onMore={() => setMenuOpen(true)} />
    </div>
  );
}

/** Chosen at sign-up, applied after the first sign-in. */
const chosenType = () => { try { return Boolean(window.localStorage.getItem('mbx_account_type')); } catch { return false; } };

function AppInner() {
  const { user, loading, deviceBlocked } = useAuth();
  const mfa = useMfaGate();
  const [mfaPassed, setMfaPassed] = useState(false);
  const adminSetUp = useAdminSetUp();
  const [newPassword, setNewPassword] = useState(mustChoose);
  useEffect(() => { const { data } = supabase.auth.onAuthStateChange((e) => { if (e === 'PASSWORD_RECOVERY') setNewPassword(true); if (e === 'SIGNED_OUT') setNewPassword(false); }); return () => data.subscription.unsubscribe(); }, []);
  useEffect(() => { if (!user) setMfaPassed(false); }, [user]);
  // Signed in no more: the ordinary sign-in is enough again.
  useEffect(() => { if (!loading && !user) { passwordChosen(); setNewPassword(false); } }, [loading, user]);
  if (loading || (user && mfa === 'checking')) return <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC]"><Spinner /></div>;
  if (deviceBlocked && !user) return <><DeviceBlocked /><AwaHelp visitor /></>;
  if (!user) return <><Login /><AwaHelp visitor /></>;
  // The password was right; accounts with two-step verification enter the code.
  if (mfa === 'challenge' && !mfaPassed) return <><MfaChallenge onDone={() => setMfaPassed(true)} /><AwaHelp visitor /></>;
  // The link of a lost password opens this page only, after the second step when there is one.
  if (newPassword) return <NewPassword onDone={() => setNewPassword(false)} />;
  if (adminSetUp) return <AdminSetUp />;
  return <><Dashboard /><PhoneGate /><ConsentGate />{chosenType() && <Suspense fallback={null}><PendingAccountType /></Suspense>}</>;
}

/** Links opened without signing in, then the app itself. */
function App() {
  return <PageBoundary><Suspense fallback={<div className="flex min-h-screen items-center justify-center bg-[#F8FAFC]"><Spinner /></div>}><Routes /></Suspense></PageBoundary>;
}

function Routes() {
  const [paying, setPaying] = useState(false);
  // Shared trip links (/?track=…) open without signing in.
  const params = new URLSearchParams(window.location.search);
  const legal = ({ '/terms': 'terms', '/privacy': 'privacy', '/delete-account': 'delete' } as const)[window.location.pathname.replace(/\/+$/, '') as '/terms'];
  if (legal) return <><LegalPage page={legal} /><AwaHelp visitor /></>;
  const trackToken = params.get('track');
  if (trackToken) return <><TrackTrip token={trackToken} /><AwaHelp visitor /></>;
  // Accident reports shared with an insurer or the police (no sign-in).
  const accidentToken = params.get('accident');
  if (accidentToken) return <><AccidentPublic token={accidentToken} /><AwaHelp visitor /></>;
  // Income statements a driver gives to the tax office.
  const statementToken = params.get('statement');
  if (statementToken) return <><StatementVerify token={statementToken} /><AwaHelp visitor /></>;
  // Errands sent to someone (e.g. paid by family abroad): the recipient follows them.
  const reviewToken = params.get('review');
  if (reviewToken) return <><PublicReview token={reviewToken} /><AwaHelp visitor /></>;
  const rateToken = params.get('rate');
  if (rateToken) return <><RateByLink token={rateToken} /><AwaHelp visitor /></>;
  const errandToken = params.get('errand') ?? params.get('o');
  if (errandToken) return <><PublicErrand token={errandToken} /><AwaHelp visitor /></>;
  const parcelToken = params.get('parcel');
  if (parcelToken) return <><PublicParcel token={parcelToken} /><AwaHelp visitor /></>;
  // Summary of a trip or errand (live while under way, then the receipt).
  const payToken = params.get('payfor');
  if (payToken && !paying) return <><PayForPublic token={payToken} onContinue={() => { window.history.replaceState(null, '', '/'); setPaying(true); }} /><AwaHelp visitor /></>;
  const summaryToken = params.get('summary');
  if (summaryToken) return <><SummaryPage token={summaryToken} /><AwaHelp visitor /></>;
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
