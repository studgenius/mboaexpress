import { currency, formatMoney, isCfa } from '@/lib/money';
import { SupportBot, SurveyCard } from '@/components/Feedback';
import { Awa } from '@/components/Guide';
import { isTourRole, openTour } from '@/lib/tour';
import { currentPlace, say, fillAnswer, helpNumber, useContent } from '@/lib/place';
import { CountryAnswers, CountryChoice } from '@/components/ForYou';
import { CountryRules, Withdrawal } from '@/components/CountryRules';
import { Play } from 'lucide-react';
import { MfaSettings } from '@/components/Mfa';
import { LegalModal, type LegalDoc } from '@/components/Legal';
import { legalFor } from '@/lib/legal-countries';
import { roleLabel } from '@/lib/roles';
import { readOffline, saveOffline, type OfflineCircle } from '@/lib/offline';
import { smsLink, sosSmsBody } from '@/lib/offline-core';
import { dataSaverChoice, setDataSaverChoice } from '@/lib/connectivity';
import { approxArea, installId } from '@/lib/device';
import { DonutChart } from '@/components/Charts';
import { LegalSettingsCard, LegalTeamCard, OfficesCard } from '@/components/PublicOffices';
import { useState, useEffect, useCallback, useRef } from 'react';
import { ShieldCheck, Star, Navigation, Phone, AlertCircle, CheckCircle2, Siren, MapPin, Loader2, X, Tag, Bell, Globe, Lock, Building2, Cpu, FileText, ChevronRight, Users, UserRound, Wallet, ShieldAlert, Car, MessageSquare, MessageSquareText, Plus } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { language, setLanguage } from '@/i18n';
import { supabase } from '@/lib/supabase';
import { Sentences } from '@/components/Sentences';
import { PrivacyControls } from '@/components/PrivacyControls';
import { EmailSummariesSetting } from '@/components/Summary';
import { useCountry } from '@/lib/country-config';
import { IdCard } from 'lucide-react';
import { DriverFace } from '@/components/DriverFace';
import { PortraitCard, useStart } from '@/components/StartGuide';
import { contactsFor } from '@/lib/emergency-contacts';
import { shortRoute } from '@/components/RouteStops';
import { formatRelative, formatXaf } from '@/lib/utils';
import { PageHeader, Card, SectionHeader, EmptyState, Spinner } from '@/components/ui';
import type { SosAlert, Promotion, Complaint, NotificationPreference, AppLanguage, ComplaintRoute } from '@/lib/types';
import { copyText } from '@/lib/clipboard';

// Profile: who you are (details, vehicle, reputation). Everything about how
// the app behaves for you (notifications, language, privacy) is in Settings.
export function Profile({ onNavigate }: { onNavigate?: (view: string) => void }) {
  const { user, profile, refreshProfile } = useAuth();
  const [fullName, setFullName] = useState(profile?.full_name ?? '');
  const [phone, setPhone] = useState(profile?.phone ?? '');
  const [vehicleType, setVehicleType] = useState(profile?.vehicle_type ?? '');
  const [vehiclePlate, setVehiclePlate] = useState(profile?.vehicle_plate ?? '');
  const [msg, setMsg] = useState('');
  const [saving, setSaving] = useState(false);
  const isProvider = profile?.role === 'driver' || profile?.role === 'owner';
  const [tripCount, setTripCount] = useState<number | null>(null);
  useEffect(() => {
    if (!user || profile?.role !== 'customer') return;
    supabase.from('ride_requests').select('id', { count: 'exact', head: true }).eq('user_id', user.id).eq('status', 'completed').then(({ count }) => setTripCount(count ?? 0));
  }, [user, profile?.role]);
  const isBusiness = profile?.role === 'partner';
  const { start, reload: reloadStart } = useStart(isProvider);

  const save = async () => {
    setMsg('');
    if (!fullName.trim()) { setMsg('Could not save: your name is required.'); return; }
    setSaving(true);
    const { error } = await supabase.from('profiles').update({
      full_name: fullName.trim(), phone: phone.trim(),
      ...(isProvider ? { vehicle_type: vehicleType || null, vehicle_plate: vehiclePlate.trim().toUpperCase() || null } : {}),
    }).eq('id', profile?.id);
    setSaving(false);
    setMsg(error ? 'Could not save your changes. Please try again.' : 'Profile updated.');
    if (!error) refreshProfile();
  };

  const field = 'w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-3 text-sm outline-none transition focus:border-[#047857] focus:bg-white';
  const label = 'mb-1.5 block text-[12px] font-semibold uppercase tracking-wide text-[#5B6B82]';

  return (
    <>
      <PageHeader title="Profile" subtitle={profile?.role === 'admin' ? 'Your administrator account.' : isBusiness ? 'The contact person for your business. Shop details are in My business.' : isProvider ? 'Your details as passengers see them.' : 'Your details as drivers see them.'} />
      <div className="mx-auto max-w-lg space-y-5">
        <Card className="overflow-hidden">
          <div className="bg-gradient-to-br from-[#0F172A] to-[#065F46] px-6 pb-6 pt-7 text-white">
            <div className="flex items-center gap-4">
              <DriverFace driverId={isProvider ? user?.id : null} name={profile?.full_name} size={76} version={start?.photo.status} />
              <div className="min-w-0">
                <p className="truncate text-lg font-semibold">{profile?.full_name}</p>
                <p className="text-sm text-white/70">{roleLabel(profile?.role)}{profile?.created_at ? ` · since ${new Date(profile.created_at).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}` : ''}</p>
              </div>
            </div>
            {/* Drivers see their rating; passengers their trips and wallet; admins their account security. */}
            {isProvider ? (
              <div className="mt-5 grid grid-cols-2 gap-3">
                <div className="rounded-xl bg-white/10 px-3 py-2.5"><p className="flex items-center gap-1.5 text-lg font-semibold"><Star size={15} className="text-[#FACC15]" fill="currentColor" />{profile?.rating?.toFixed(1) ?? '5.0'}</p><p className="text-[12px] text-white/70">Rating from passengers</p></div>
                <div className="rounded-xl bg-white/10 px-3 py-2.5"><p className="text-lg font-semibold">{profile?.total_trips ?? 0}</p><p className="text-[12px] text-white/70">Trips completed</p></div>
              </div>
            ) : isBusiness ? (
              <button onClick={() => onNavigate?.('home')} className="mt-5 flex w-full items-center justify-between rounded-xl bg-white/10 px-3 py-2.5 text-left hover:bg-white/15">
                <span><span className="flex items-center gap-1.5 text-sm font-semibold"><Building2 size={14} className="text-[#FACC15]" /> My business</span><span className="text-[12px] text-white/70">Shop profile, products, orders and payouts</span></span>
                <ChevronRight size={16} className="text-white/60" />
              </button>
            ) : profile?.role === 'admin' ? (
              <button onClick={() => onNavigate?.('settings')} className="mt-5 flex w-full items-center justify-between rounded-xl bg-white/10 px-3 py-2.5 text-left hover:bg-white/15">
                <span><span className="flex items-center gap-1.5 text-sm font-semibold"><Lock size={14} className="text-[#FACC15]" /> Account security</span><span className="text-[12px] text-white/70">Set up 2-step verification in Settings</span></span>
                <ChevronRight size={16} className="text-white/60" />
              </button>
            ) : (
              <div className="mt-5 grid grid-cols-2 gap-3">
                <div className="rounded-xl bg-white/10 px-3 py-2.5"><p className="text-lg font-semibold">{tripCount ?? '—'}</p><p className="text-[12px] text-white/70">Trips</p></div>
                <div className="rounded-xl bg-white/10 px-3 py-2.5"><p className="text-lg font-semibold">{formatMoney(profile?.wallet_balance)}</p><p className="text-[12px] text-white/70">Wallet</p></div>
              </div>
            )}
          </div>
          <div className="space-y-4 p-6">
            <label className="block"><span className={label}>{isBusiness ? 'Contact person' : 'Full name'}</span><input value={fullName} onChange={(e) => setFullName(e.target.value)} className={field} autoComplete="name" /></label>
            <label className="block"><span className={label}>Phone (Mobile Money)</span><input value={phone} onChange={(e) => setPhone(e.target.value)} className={field} inputMode="tel" autoComplete="tel" placeholder="6XX XX XX XX" /></label>
            <div><span className={label}>Email</span><p className="rounded-xl border border-[#F1F5F9] bg-white px-3 py-3 text-sm text-[#5B6B82]">{user?.email ?? '—'}</p></div>
            {isProvider && (
              <div className="rounded-2xl border border-[#E2E8F0] p-4">
                <p className="mb-3 text-sm font-semibold">Vehicle</p>
                <div className="mb-3 grid grid-cols-2 gap-2">
                  {(['Car', 'Moto'] as const).map((v) => (
                    <button key={v} type="button" onClick={() => setVehicleType(v)} className={`rounded-xl border px-3 py-2.5 text-sm font-semibold transition ${vehicleType === v ? 'border-[#0F172A] bg-[#0F172A] text-white' : 'border-[#E2E8F0] hover:bg-[#F8FAFC]'}`}>{v === 'Car' ? 'Car' : 'Motorbike'}</button>
                  ))}
                </div>
                <label className="block"><span className={label}>Plate number</span><input value={vehiclePlate} onChange={(e) => setVehiclePlate(e.target.value)} placeholder="LT 1234 AB" className={field} /></label>
                <p className="mt-2 text-[12px] text-[#5B6B82]">Motorbike requests go only to motorbike drivers, car requests only to car drivers.</p>
              </div>
            )}
          </div>
          <div className="border-t border-[#F1F5F9] p-6 pt-4">
            <button onClick={save} disabled={saving} className="w-full rounded-xl bg-[#047857] py-3.5 text-sm font-semibold text-white transition hover:bg-[#065F46] disabled:opacity-60">{saving ? 'Saving…' : 'Save changes'}</button>
            {msg && <p className={`mt-3 flex items-center gap-2 text-sm font-semibold ${msg.startsWith('Could') ? 'text-[#B91C1C]' : 'text-[#047857]'}`}>{msg.startsWith('Could') ? <AlertCircle size={16} /> : <CheckCircle2 size={16} />}{msg}</p>}
          </div>
        </Card>
        {isProvider && start && <PortraitCard status={start.photo.status} note={start.photo.note} onSent={reloadStart} />}
        {isProvider && onNavigate && (
          <button onClick={() => onNavigate('start')} className="flex w-full items-center gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-4 text-left shadow-card transition hover:bg-[#F8FAFC]">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#047857]"><IdCard size={18} /></span>
            <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">My papers</span><span className="block text-xs text-[#5B6B82]">ID, licence, registration and insurance</span></span>
            <ChevronRight size={18} className="text-[#5B6B82]" />
          </button>
        )}
        {onNavigate && (
          <button onClick={() => onNavigate('settings')} className="flex w-full items-center gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-4 text-left shadow-card transition hover:bg-[#F8FAFC]">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#047857]"><Bell size={18} /></span>
            <span className="flex-1"><span className="block text-sm font-semibold">Notifications, language and privacy</span><span className="block text-xs text-[#5B6B82]">Managed in Settings</span></span>
            <ChevronRight size={18} className="text-[#CBD5E1]" />
          </button>
        )}
      </div>
    </>
  );
}

export function SafetyCenter({ onNavigate }: { onNavigate: (v: string) => void }) {
  const { user, profile } = useAuth();
  const { country } = useCountry();
  const c = useContent(useAuth().user?.id);
  const emergency = c ? contactsFor(c.country.code, c.country.emergency, c.country.name) : contactsFor(country.code, country.emergency, country.name);
  const quickDial = emergency.contacts.filter((c) => c.kind === 'police' || c.kind === 'gendarmerie' || c.kind === 'fire');
  const [showSos, setShowSos] = useState(false);
  const [sosActive, setSosActive] = useState(false);
  const [sosStatus, setSosStatus] = useState('');
  const [alerts, setAlerts] = useState<SosAlert[]>([]);
  const [loadingAlerts, setLoadingAlerts] = useState(true);
  const [circleCount, setCircleCount] = useState(0);
  const [sosSms, setSosSms] = useState<string | null>(null);

  const loadAlerts = () =>
    supabase.from('sos_alerts').select('*').order('created_at', { ascending: false }).limit(5).then(({ data }) => {
      setAlerts((data as SosAlert[]) ?? []);
      setLoadingAlerts(false);
    });

  useEffect(() => {
    // The Ubuntu Circle is also kept on the phone, to text an SOS without internet.
    supabase.from('emergency_contacts').select('name, phone').then(({ data, error }) => {
      if (error) { setCircleCount(readOffline<OfflineCircle[]>(user?.id, 'circle')?.length ?? 0); return; }
      const list = ((data as { name: string; phone: string | null }[]) ?? []).filter((c) => c.phone).map((c) => ({ name: c.name, phone: c.phone as string }));
      setCircleCount(data?.length ?? 0);
      saveOffline<OfflineCircle[]>(user?.id, 'circle', list, 72 * 7);
    });
    loadAlerts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Records the alert with the phone's real position (or none) for the
  // MboaExpress safety team. It does not call the police: the screen tells
  // the person to dial the emergency number themselves.
  const triggerSos = async () => {
    setShowSos(true);
    setSosActive(true);
    setSosStatus('Getting your location…');
    const position = await new Promise<GeolocationPosition | null>((resolve) => {
      if (!('geolocation' in navigator)) { resolve(null); return; }
      navigator.geolocation.getCurrentPosition(resolve, () => resolve(null), { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 });
    });
    setSosStatus('Sending your alert…');
    setSosSms(null);
    const lat = position ? Number(position.coords.latitude.toFixed(5)) : null;
    const lng = position ? Number(position.coords.longitude.toFixed(5)) : null;
    // Without internet (power cut): text the Ubuntu Circle from the phone's own SMS app, and call.
    const circle = readOffline<OfflineCircle[]>(user?.id, 'circle') ?? [];
    const smsFallback = (why: string) => {
      setSosActive(false);
      const body = sosSmsBody(profile?.full_name ?? '', position ? { lat: position.coords.latitude, lng: position.coords.longitude, accuracy: position.coords.accuracy } : null, new Date(), currentPlace() ? helpNumber('police') : undefined);
      setSosSms(circle.length ? smsLink(circle.map((c) => c.phone), body) : null);
      setSosStatus(`${why} Call the police now${circle.length ? ', and text your Ubuntu Circle with the button below (it uses your phone’s SMS, no internet needed)' : ''}.`);
    };
    if (!navigator.onLine) { smsFallback('No internet connection: the alert cannot reach MboaExpress.'); return; }
    const { data: alert, error } = await supabase.from('sos_alerts').insert({
      user_id: user?.id, user_name: profile?.full_name ?? 'User',
      latitude: lat, longitude: lng,
      location_name: position ? `GPS ${lat}, ${lng} (±${Math.round(position.coords.accuracy)} m)` : 'Location not shared',
      status: 'active',
      ai_analysis: position ? 'SOS from the app with live position.' : 'SOS from the app without position: call the user back.',
      notified_stations: 'MboaExpress safety team',
    }).select('id').single();
    if (error || !alert) { smsFallback('Your alert could not be sent to MboaExpress.'); return; }

    // Text the Ubuntu Circle (the server checks the alert is yours and limits repeats).
    let circleLine = '';
    if (circleCount === 0) {
      circleLine = ' Your Ubuntu Circle is empty: add contacts so they are texted next time.';
    } else {
      setSosStatus('Texting your Ubuntu Circle…');
      const { data: sms, error: smsError } = await supabase.functions.invoke('sos-notify', { body: { alert_id: (alert as { id: string }).id } });
      const sent = (sms as { sent?: number } | null)?.sent ?? 0;
      circleLine = smsError || sent === 0
        ? ' We could not text your Ubuntu Circle: call them yourself if you can.'
        : ` ${sent} ${sent === 1 ? 'person' : 'people'} in your Ubuntu Circle ${sent === 1 ? 'was' : 'were'} texted your location.`;
    }
    setSosActive(false);
    setSosStatus((position ? 'Alert sent with your location to the MboaExpress safety team.' : 'Alert sent, but without your location. Turn on location if you can.') + circleLine);
    loadAlerts();
  };

  const isDriver = profile?.role === 'driver';
  const customerTools = [
    { key: 'share', icon: <Navigation size={22} />, tint: 'bg-[#ECFDF5] text-[#047857]', title: 'Share my trip', text: 'Send your live trip to family or friends from the Current ride screen.', action: 'Open current ride', go: () => onNavigate('journey') },
    { key: 'circle', icon: <Users size={22} />, tint: 'bg-[#ECFDF5] text-[#047857]', title: 'Ubuntu Circle', text: circleCount > 0 ? `${circleCount} trusted contact${circleCount === 1 ? '' : 's'} looking out for you.` : 'Add trusted people to contact first if you need help.', action: 'Manage my circle', go: () => onNavigate('circle') },
    { key: 'call', icon: <Phone size={22} />, tint: 'bg-[#FFFBEB] text-[#B45309]', title: 'Call driver', text: 'Reach your driver from the Current ride screen once a driver accepts.', action: 'Open current ride', go: () => onNavigate('journey') },
  ];

  const driverTools = [
    { key: 'pin', icon: <Lock size={22} />, tint: 'bg-[#ECFDF5] text-[#047857]', title: 'Verify every passenger', text: 'Start a trip only with the 4-digit PIN from the passenger’s app. No PIN, no trip.', action: 'Open current trip', go: () => onNavigate('navigation') },
    { key: 'circle', icon: <Users size={22} />, tint: 'bg-[#ECFDF5] text-[#047857]', title: 'Ubuntu Circle', text: circleCount > 0 ? `${circleCount} trusted contact${circleCount === 1 ? '' : 's'} texted if you press SOS.` : 'Add family or a colleague to text if you press SOS on a shift.', action: 'Manage my circle', go: () => onNavigate('circle') },
    { key: 'report', icon: <AlertCircle size={22} />, tint: 'bg-[#FFFBEB] text-[#B45309]', title: 'Report an incident', text: 'Aggression, unpaid fare, accident or damage: report it below so the team can act.', action: 'Report now', go: () => document.getElementById('driver-incident')?.scrollIntoView({ behavior: 'smooth' }) },
  ];
  const isOwner = profile?.role === 'owner';
  const ownerTools = [
    { key: 'bookings', icon: <Users size={22} />, tint: 'bg-[#ECFDF5] text-[#047857]', title: 'Know who rides with you', text: 'Check the names and seats booked before you leave, and wait at the agreed meeting point.', action: 'Open bookings', go: () => onNavigate('bookings') },
    driverTools[1],
    { key: 'help', icon: <Phone size={22} />, tint: 'bg-[#FFFBEB] text-[#B45309]', title: 'Something went wrong?', text: 'An aggressive passenger, an accident or damage: tell our team from Help & support.', action: 'Open Help & support', go: () => onNavigate('support') },
  ];
  const tools = isDriver ? driverTools : isOwner ? ownerTools : customerTools;

  const checklist = isOwner
    ? ['Check tyres, brakes, lights and fuel before you leave', 'Take only the passengers who booked, and only the seats you offered', 'Keep to the price shown in the app; nothing extra in cash', 'Rest 15 minutes every 2 hours on long trips', 'Refuse a passenger who is aggressive or drunk']
    : isDriver
    ? ['Check tyres, brakes, lights and fuel before your shift', 'Start a trip only with the passenger’s PIN', 'Keep doors locked until you have checked the passenger', 'Rest 15 minutes every 2 hours; stop when tired', 'Carry little cash; prefer in-app payment', 'Refuse a trip that feels unsafe or exceeds your seats']
    : ['Match the plate and car before you get in', 'Share your trip with someone you trust', 'Wear your seatbelt, or a helmet on a moto', 'Pay in the app or the fare shown, nothing more'];

  return (
    <>
      <PageHeader title="Safety center" subtitle={isDriver ? 'Help in one tap, and the habits that keep you and your passengers safe on every shift.' : 'Help in one tap, and the habits that keep every trip safe.'} />

      {/* Emergency */}
      <section className="relative mb-6 overflow-hidden rounded-3xl bg-gradient-to-br from-[#0F172A] via-[#1E293B] to-[#7F1D1D] p-6 text-white shadow-card sm:p-8">
        <div className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-[#DC2626]/30 blur-3xl" aria-hidden="true" />
        <div className="relative flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-start gap-4">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-[#DC2626] text-white shadow-[0_0_0_6px_rgba(220,38,38,0.25)]"><Siren size={26} /></div>
            <div>
              <h2 className="font-display text-xl font-bold sm:text-2xl">In danger right now?</h2>
              <p className="mt-1 max-w-md text-sm text-[#CBD5E1]">Call the police first. Then press SOS: our safety team gets your location and your Ubuntu Circle gets a text.</p>
            </div>
          </div>
          <button onClick={triggerSos} className="flex items-center justify-center gap-2 rounded-2xl bg-[#DC2626] px-8 py-4 text-base font-bold text-white shadow-[0_10px_30px_rgba(220,38,38,0.45)] transition hover:bg-[#B91C1C]">
            <Siren size={20} /> Send SOS
          </button>
        </div>
        <div className="relative mt-6 grid gap-2.5 sm:grid-cols-3">
          {quickDial.map((c) => (
            <a key={c.id} href={`tel:${c.dial}`} className="flex items-center justify-between rounded-2xl bg-white/10 px-4 py-3 ring-1 ring-white/15 transition hover:bg-white/15">
              <span><span className="block text-xs text-[#CBD5E1]">{c.label}</span>{c.note && <span className="block text-[11px] text-[#E2E8F0]">{c.note}</span>}</span>
              <span className="flex items-center gap-2 font-display text-2xl font-bold">{c.number}<Phone size={16} className="text-[#FACC15]" /></span>
            </a>
          ))}
        </div>
      </section>

      {/* Tools (same icons as before) */}
      <div className="mb-6 grid gap-4 md:grid-cols-3">
        {tools.map((t) => (
          <button key={t.key} onClick={t.go} className="group flex flex-col rounded-2xl border border-[#E2E8F0] bg-white p-5 text-left shadow-card transition hover:-translate-y-0.5 hover:border-[#CBD5E1]">
            <div className={`mb-4 flex h-11 w-11 items-center justify-center rounded-xl ${t.tint}`}>{t.icon}</div>
            <h3 className="font-display text-base font-semibold text-[#0F172A]">{t.title}</h3>
            <p className="mt-1 flex-1 text-xs leading-relaxed text-[#5B6B82]">{t.text}</p>
            <span className="mt-4 flex items-center gap-1 text-xs font-semibold text-[#047857]">{t.action} <ChevronRight size={14} className="transition group-hover:translate-x-0.5" /></span>
          </button>
        ))}
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <Card className="p-5 sm:p-6">
          <div className="mb-4 flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#047857]"><ShieldCheck size={20} /></div>
            <div><h3 className="font-display text-base font-semibold">{isDriver || isOwner ? 'Every trip you drive' : 'Before every ride'}</h3><p className="text-xs text-[#5B6B82]">{isDriver ? 'Habits that prevent most incidents' : 'Four checks that take ten seconds'}</p></div>
          </div>
          <ol className="space-y-2.5">
            {checklist.map((item, i) => (
              <li key={item} className="flex items-start gap-3 rounded-xl bg-[#F8FAFC] px-3 py-2.5 text-sm text-[#334155]">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#0F172A] text-[12px] font-bold text-[#FACC15]">{i + 1}</span>{item}
              </li>
            ))}
          </ol>
          <button onClick={() => onNavigate('support')} className="mt-4 flex items-center gap-1 text-xs font-semibold text-[#047857] hover:underline">More safety answers in Help & support <ChevronRight size={14} /></button>
        </Card>

        <Card>
          <SectionHeader title="Your SOS alerts" subtitle="Alerts you have sent and their status" />
          {loadingAlerts ? <Spinner /> : alerts.length === 0 ? (
            <EmptyState icon={<ShieldCheck size={24} />} title="No alerts" subtitle="We hope it stays that way." />
          ) : (
            <div className="divide-y divide-[#F1F5F9]">
              {alerts.map((a) => (
                <div key={a.id} className="flex items-start justify-between gap-3 px-5 py-4 sm:px-6">
                  <div className="flex min-w-0 items-start gap-3">
                    <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${a.status === 'active' ? 'bg-[#FEF2F2] text-[#DC2626]' : 'bg-[#D1FAE5] text-[#065F46]'}`}><Siren size={16} /></div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">{a.location_name}</p>
                      <p className="mt-0.5 text-[12px] text-[#5B6B82]">{formatRelative(a.created_at)} · {a.notified_stations || 'MboaExpress safety team'}</p>
                    </div>
                  </div>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold capitalize ${a.status === 'active' ? 'bg-[#FEF2F2] text-[#DC2626]' : 'bg-[#D1FAE5] text-[#065F46]'}`}>{a.status}</span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {showSos && (
        <div className="fixed inset-0 z-[1100] flex items-end justify-center bg-[#0F172A]/60 backdrop-blur-sm sm:items-center sm:p-5" role="dialog" aria-modal="true" aria-label="SOS">
          <div className="relative w-full max-w-md rounded-t-3xl bg-white p-6 text-center shadow-2xl sm:rounded-3xl">
            <button onClick={() => setShowSos(false)} className="absolute right-4 top-4 rounded-full bg-[#F1F5F9] p-2 text-[#475569] hover:bg-[#E2E8F0]" aria-label="Close"><X size={18} /></button>
            <div className={`mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full ${sosActive ? 'bg-[#FEF2F2]' : 'bg-[#D1FAE5]'}`}>
              {sosActive ? <Loader2 size={32} className="animate-spin text-[#DC2626]" /> : <CheckCircle2 size={32} className="text-[#065F46]" />}
            </div>
            <h2 className="font-display text-xl font-semibold">SOS</h2>
            <p className="mt-2 text-sm text-[#475569]" role="status" aria-live="polite">{sosStatus}</p>
            {sosActive && <div className="mt-4 flex items-center justify-center gap-2 text-xs text-[#B45309]"><MapPin size={14} className="animate-pulse" /> Using your phone's location</div>}
            <div className="mt-5 grid gap-2">
              {sosSms && <a href={sosSms} className="flex items-center justify-center gap-2 rounded-xl bg-[#0F172A] py-3 text-sm font-bold text-white"><MessageSquareText size={16} /> Text my Ubuntu Circle (SMS)</a>}
              {quickDial.slice(0, 2).map((c) => (
                <a key={c.id} href={`tel:${c.dial}`} className="flex items-center justify-center gap-2 rounded-xl bg-[#DC2626] py-3 text-sm font-bold text-white hover:bg-[#B91C1C]"><Phone size={16} /> Call {c.label.split(' (')[0]} · {c.number}</a>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

const DRIVER_FAQS: { q: string; a: string }[] = [
  { q: 'How do I get verified, and how long does it take?', a: 'Complete Verification (identity and licence), then My vehicle (details and six photos) and submit. An AI assistant checks the photos within minutes, our compliance team reviews within 1–2 working days, then your dossier is sent to the transport authority. Its decision usually takes a few working days. You can follow every step on the Verification page.' },
  { q: 'Why can I not edit My vehicle any more?', a: 'From the moment you submit, your details are locked so that what the authority approves is exactly what you drive. If something changes (new vehicle, new plate, renewed insurance), use “Request a change” on My vehicle: the team unlocks it and the new version is verified again.' },
  { q: 'How does commission work? Is a pass worth it?', a: 'By default you pay the service commission on each trip (10% on moto and car rides in town, 15–20% on other services). A day or week pass, paid from your wallet, lowers it to 5% while it runs. The Driver plan page compares the options using your real fares from the last 7 days.' },
  { q: 'A passenger paid cash. What do I do?', a: 'At the end of the trip, collect the fare shown and tap “Cash received” on the trip summary. The passenger’s app updates at once. Never accept more than the fare shown. You keep the cash; our commission and the tax are taken from your wallet. If you owe too much, cash trips pause until you top up; trips paid in the app continue.' },
  { q: 'What is the proof of booking?', a: 'A page that shows the ride was booked in advance: when, by whom, from where to where, and your plate. Open the current trip and press Proof of booking if the police or the transport authority checks you. It also opens without network once the trip is on your phone.' },
  { q: 'Can my car be refused because of its age?', a: 'In some countries, yes. The rules of your country are on this page, and the app checks the year and the seats of your vehicle when you send your file.' },
  { q: 'What if I cannot do a trip I accepted?', a: 'Give it back in the app and say why: another driver is called at once. Once in a while is normal. If too many of your trips are given back or cancelled, the team calls you before deciding anything. Never ask a passenger to cancel and pay you outside the app: you both lose the protection of the PIN, SOS and receipt.' },
  { q: "How long do I wait at the pickup?", a: "Until the countdown on your trip ends: it starts when you arrive, or at the booked time if you are early, and at landing for an airport pickup. Call or write to the passenger while you wait. When the time is over, tap “The passenger did not come”: you are free at once for another ride and it does not count against you." },
  { q: 'A passenger did not pay or ran off.', a: 'Do not chase them. Report it from Complaints (category Payment or Passenger) with the trip selected. If you were threatened, report it in Safety too and call [police].' },
  { q: 'Why do I need the passenger’s PIN?', a: 'It proves the person in your car is the one who booked. The trip cannot start without it. Ask the passenger to read it from their app; never accept it by message from someone else.' },
  { q: 'Why did my trip complete on its own?', a: 'When your car reaches the drop-off (within about 150 m), the trip completes automatically so you do not have to touch the phone while driving. Your earning is recorded the same way.' },
  { q: 'I think a rating is unfair.', a: 'One rating has little weight: your score uses your last 50 reviews. If a rating breaks the rules (insults, discrimination, revenge for a refused request), report it from Complaints with the category Rating.' },
  { q: 'How do I become a Deluxe chauffeur?', a: 'Deluxe needs a recent high-end vehicle in excellent condition and a strong rating. Contact the team from the chat: an admin approves Deluxe chauffeurs after an inspection.' },
  { q: 'My account is restricted. Why?', a: 'Usually an expired document, a serious incident under review or a very low rating. The reason appears on your Verification page or in Complaints. Fix the document or reply to the team to restore access.' },
];

const PARTNER_FAQS: { q: string; a: string }[] = [
  { q: 'How do I start selling?', a: 'Set up your business in My business: kind of business, address, contact and the questions for your kind of shop. Our team prepares your partnership contract; you get an SMS when it is ready. Read it, accept it with your signature, add your products and open the shop.' },
  { q: 'How do orders work?', a: 'A new order appears in Orders. Accept it (or say you cannot, and the customer is refunded in full), prepare it within your preparation time, then press Ready for pick-up. An MboaExpress courier collects it and delivers it with the customer’s 4-digit code.' },
  { q: 'When and how am I paid?', a: 'At each delivery your share (the goods minus the commission in your contract) is added to your balance in Money. Ask for a payout to [mobile] from the minimum shown; our team sends it and records the transaction id. Delivery fees are paid by the customer and go to the courier and MboaExpress.' },
  { q: 'I sell alcohol, tobacco or medicines. What are the rules?', a: 'Mark alcohol and tobacco as 18+ in Products: the customer must confirm they are an adult and the courier checks an ID at the door. Pharmacies mark prescription medicines as Rx: they are shown in the app but sold only at the pharmacy, on prescription.' },
  { q: 'Can I close the shop for a while?', a: 'Yes. Use the Shop open switch at the top of My business to close; customers then see the shop as closed. Untick Available on any product that runs out.' },
  { q: 'Who sees my customers’ details?', a: 'You see what you need to prepare the order. You may use customers’ details only for their order, not for your own marketing, and must not keep them longer than needed. The rule: [law].' },
  { q: 'Can I book rides with this account?', a: 'No. A business account runs the shop only. For rides, errands and orders, use a personal MboaExpress account.' },
];

const SAFETY_FAQS: { q: string; a: string }[] = [
  { q: 'How do I know I am getting into the right vehicle?', a: 'Before you get in, check that the plate number, the vehicle type and the driver’s name match what the app shows. Ask the driver to say your name rather than giving it yourself. Never get into a car or onto a moto that does not match.' },
  { q: 'Should I tell someone about my trip?', a: 'Yes, especially at night or on long trips. Share your trip from the Current ride screen, or tell someone in your Ubuntu Circle where you are going and when you expect to arrive.' },
  { q: 'Someone asked for my Mobile Money PIN or a code I received. What should I do?', a: 'Never share it. MboaExpress and its drivers will never ask for your Mobile Money PIN, password or the code sent to you by SMS. If anyone asks, end the conversation and report it from Complaints: our security team is alerted automatically.' },
  { q: 'The driver asks for more money than the fare shown. Do I have to pay?', a: 'No. The fare is fixed before you confirm. Pay only the amount in the app, or through the app. If a driver insists, pay nothing extra, note the plate and report it after the trip.' },
  { q: "Do I pay before or after the ride?", a: "With your wallet or a card you pay when you book, and the money comes back if no driver is found. In cash you pay the driver at the end of the ride." },
  { q: "What happens if I am late or do not come?", a: "The app shows how long your driver waits, and warns you before the end. After that the driver may leave. If the ride was paid in advance, the fee shown when you booked may go to the driver, and the rest returns to your wallet. After several missed rides you pay in advance for 30 days." },
  { q: 'How do I ride a moto-taxi safely?', a: 'Always wear a helmet and keep it fastened. One passenger per moto, no heavy luggage, hold on firmly and keep both feet on the footrests. Do not use your phone while riding. If the driver rides dangerously, ask to stop in a busy, lit place and end the trip.' },
  { q: 'Is it safe to travel at night?', a: 'Wait indoors until the app shows the driver has arrived, share your trip with someone you trust, and sit in the back seat of a car. Prefer well-lit pickup points such as a shop, a pharmacy or a petrol station.' },
  { q: 'What should I do in an emergency during a trip?', a: 'If you are in danger, call for help first: [emergency]. Then press SOS in the Safety center so our safety team gets your location. If you can, ask the driver to stop in a public place and get out.' },
  { q: 'Who checks that MboaExpress follows the law of my country?', a: 'The transport and data authorities of each country. A service opens to the public only after their written agreement. The rules that apply where you are, with their source, are on this page.' },
  { q: 'What does my driver see about me?', a: 'Your name, pickup and destination. Your phone number and other contact details are only shown to the driver of your current trip, while the trip is under way.' },
  { q: 'I left something in the vehicle. How do I get it back?', a: 'Send a complaint as soon as possible with the date, the route and what you lost. We contact the driver for you and arrange how to get it back.' },
  { q: 'How do I report a safety problem after the trip?', a: 'Use Complaints and choose a safety category. Describe what happened, when and where. For a crime, also report it to the police or gendarmerie.' },
];

export const PARCEL_FAQS: { q: string; a: string }[] = [
  { q: "What are parcels from abroad?", a: "A way for family abroad to send you a parcel. The sender books in the app and drops it at the depot of a partner freight forwarder. The forwarder ships it and handles customs. Then an MboaExpress courier brings it to your door, or you collect it at the depot [in]." },
  { q: "How do I send a parcel [to]?", a: "Open Parcels from abroad and press Book a parcel. Choose the forwarder, describe the contents and give the name and phone of the person receiving. Then take the parcel to the depot shown, with the reference written on it." },
  { q: "What does a parcel cost, and who pays?", a: "There are three parts. The sender pays the freight to the forwarder at drop-off, by weight. The delivery and service fee [in] is shown before booking: the sender can pay it at once, or leave it to the person receiving. Customs duties, if any, are paid by the person receiving." },
  { q: "How long does a parcel take?", a: "By air, about a week. By sea, 4 to 8 weeks. These are estimates: the forwarder’s departure days and customs can add time. Both of you can follow each step with the tracking link." },
  { q: "Who handles customs?", a: "The forwarder and its licensed customs broker. MboaExpress does not clear goods. When the parcel arrives, the duties, if any, appear in the app before you pay. Declare the true contents and value: a false declaration can block the parcel." },
  { q: "What can I not send?", a: "Weapons, drugs, currency, medicines without a prescription and dangerous goods such as aerosols, loose lithium batteries and flammable products. The forwarder checks the parcel at drop-off and can refuse it. Ask the forwarder first if you are not sure." },
  { q: "How do I receive my parcel safely?", a: "You get a 4-digit code in the app. Look at the parcel first, then give the code to the courier at your door or at the depot counter. Never send the code by message: whoever has it can collect the parcel." },
  { q: "Can I cancel a parcel I booked?", a: "Yes, until the forwarder has received it. The fees you paid in the app go back to your wallet. After that, contact the forwarder." },
  { q: "My parcel is late, held or damaged. What do I do?", a: "Open the parcel in the app: if it is held, the reason is shown. If it is damaged, take photos before you give the code. Then send us a complaint with the parcel reference. We contact the forwarder with you." },
];

function FaqList({ list, firstOpen = false }: { list: { q: string; a: string }[]; firstOpen?: boolean }) {
  const [open, setOpen] = useState<number | null>(firstOpen ? 0 : null);
  const place = useContent()?.country;
  return (
    <div className="divide-y divide-[#F1F5F9] border-t border-[#F1F5F9]">
      {list.map((f, i) => (
        <div key={f.q}>
          <button onClick={() => setOpen(open === i ? null : i)} aria-expanded={open === i} className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left sm:px-6">
            <span translate="no" className="text-sm font-semibold text-[#0F172A]">{fillAnswer(f.q, place)}</span>
            <ChevronRight size={16} className={`shrink-0 text-[#5B6B82] transition-transform ${open === i ? 'rotate-90' : ''}`} />
          </button>
          {open === i && <p translate="no" className="px-5 pb-4 text-sm leading-relaxed text-[#475569] sm:px-6">{fillAnswer(f.a, place)}</p>}
        </div>
      ))}
    </div>
  );
}

export function Support({ onNavigate }: { onNavigate?: (v: string) => void }) {
  const { country } = useCountry();
  const { profile } = useAuth();
  const c = useContent(profile?.id);
  const isDriver = profile?.role === 'driver';
  const isBusiness = profile?.role === 'partner';
  // No moto-taxis in this country: nothing about helmets.
  const faqs = (isDriver ? DRIVER_FAQS : isBusiness ? PARTNER_FAQS : SAFETY_FAQS).filter((f) => !/moto-taxi/.test(f.q) || (c?.country.motos !== false && c?.country.services.moto !== false));
  const parcels = c?.country.services.parcels !== false;
  const emergency = c ? contactsFor(c.country.code, c.country.emergency, c.country.name) : contactsFor(country.code, country.emergency, country.name);
  const parcelRef = useRef<HTMLDivElement | null>(null);
  const [toParcels] = useState(() => { try { const v = sessionStorage.getItem('mbx:faq') === 'parcels'; sessionStorage.removeItem('mbx:faq'); return v; } catch { return false; } });
  useEffect(() => { if (!toParcels) return; const t = window.setTimeout(() => parcelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 300); return () => window.clearTimeout(t); }, [toParcels]);
  // A business sees the offices for its kind of business (e.g. the Order of pharmacists for a pharmacy).
  const [category, setCategory] = useState<string | null>(null);
  useEffect(() => {
    if (!isBusiness || !profile) return;
    supabase.from('vendor_members').select('vendors(category)').eq('user_id', profile.id).limit(1)
      .then(({ data }) => setCategory(((data as unknown as { vendors: { category: string } | null }[]) ?? [])[0]?.vendors?.category ?? null));
  }, [isBusiness, profile?.id]);
  return (
    <>
      <PageHeader title="Help & support" subtitle={isDriver ? 'Answers for drivers: verification, earnings, trips and safety, plus emergency numbers and our team.' : isBusiness ? 'Answers for partner businesses: orders, payouts, products and rules, plus a chat with our team.' : 'Answers about safety and parcels, emergency numbers, and a chat with our team.'} />
      {c && <CountryChoice c={c} />}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="space-y-5">
        {c && <CountryAnswers key={c.country.code} c={c} onNavigate={onNavigate} />}
        {c && !isBusiness && <CountryRules key={`r${c.country.code}`} c={c} />}
        {!isDriver && !isBusiness && <Withdrawal c={c} onNavigate={onNavigate} />}
        {isTourRole(profile?.role) && (
          <button onClick={openTour} className="flex w-full items-center gap-3.5 rounded-2xl border border-[#A7F3D0] bg-[#F0FDF9] p-4 text-left">
            <Awa size={56} />
            <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-[#0F172A]">Quick tour of the app</span><span className="block text-xs text-[#475569]">Awa shows you the main functions in less than a minute.</span></span>
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#047857] text-white"><Play size={17} /></span>
          </button>
        )}
        <Card>
          <SectionHeader title={isDriver ? 'Driver questions' : isBusiness ? 'Partner questions' : 'Safety on public transport'} subtitle={isDriver ? 'Verification, earnings, trips, ratings and safety' : isBusiness ? 'Orders, payouts, products and rules' : 'Rides, moto-taxis and co-rides'} />
          <FaqList list={faqs} firstOpen={!toParcels} />
        </Card>
        {!isDriver && !isBusiness && parcels && (
          <div ref={parcelRef} className="scroll-mt-24">
            <Card>
              <SectionHeader title="Parcels from abroad" subtitle="Sending, prices, customs and delivery" />
              <FaqList list={PARCEL_FAQS} firstOpen={toParcels} />
            </Card>
          </div>
        )}
        </div>

        <div className="space-y-5">
          {isBusiness ? (
            <Card className="p-4">
              <p className="text-xs font-semibold text-[#0F172A]">Emergency · {emergency.country}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {emergency.contacts.filter((c) => ['police', 'gendarmerie', 'fire'].includes(c.kind)).map((c) => (
                  <a key={c.id} href={`tel:${c.dial}`} className="flex items-center gap-1.5 rounded-xl bg-[#FEF2F2] px-3 py-1.5 text-xs font-bold text-[#B91C1C]"><Phone size={12} /> {c.label} {c.number}</a>
                ))}
              </div>
            </Card>
          ) : (
            <Card>
            <SectionHeader title={`Emergency numbers · ${emergency.country}`} subtitle="Free to call from any phone" />
            <div className="divide-y divide-[#F1F5F9] border-t border-[#F1F5F9]">
              {emergency.contacts.map((c) => (
                <a key={c.id} href={`tel:${c.dial}`} className="flex items-center justify-between gap-3 px-5 py-3.5 transition hover:bg-[#F8FAFC] sm:px-6">
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-[#0F172A]">{c.label}</span>
                    {c.note && <span className="block text-[12px] text-[#5B6B82]">{c.note}</span>}
                  </span>
                  <span className="flex shrink-0 items-center gap-2 rounded-xl bg-[#FEF2F2] px-3 py-1.5 font-display text-sm font-bold text-[#B91C1C]"><Phone size={14} /> {c.number}</span>
                </a>
              ))}
            </div>
            {emergency.medicalNote && <p className="border-t border-[#F1F5F9] px-5 py-3 text-[12px] leading-relaxed text-[#5B6B82] sm:px-6">{emergency.medicalNote}</p>}
          </Card>
          )}
          <SupportBot faqs={[...(c?.items ?? []).filter((i) => i.kind === 'faq').map((i) => ({ q: i.title.en, a: i.body.en })), ...(isDriver || isBusiness || !parcels ? faqs : [...faqs, ...PARCEL_FAQS])].map((f) => ({ q: fillAnswer(f.q, c?.country), a: fillAnswer(f.a, c?.country) }))} isDriver={isDriver} />
          {!isBusiness && <SurveyCard compact />}
        </div>
      </div>
          <div className={`mt-5 grid grid-cols-[minmax(0,1fr)] items-start gap-5 ${isBusiness ? '' : isDriver ? 'lg:grid-cols-3' : 'lg:grid-cols-2'}`}>
          <OfficesCard wide={isBusiness} role={profile?.role} category={category} country={c?.country.code ?? 'CM'} />
          <LegalTeamCard />

          {isDriver && (c?.country.code ?? 'CM') === 'CM' && (
            <Card className="p-5">
              <p className="text-sm font-semibold">Offices for drivers</p>
              <ul className="mt-3 space-y-2.5 text-xs text-[#475569]">
                <li><strong className="text-[#0F172A]">Délégation Régionale des Transports du Littoral (MINT), Douala</strong><br />Transport licences, authorisations and the approval of your MboaExpress dossier.</li>
                <li><strong className="text-[#0F172A]">Your insurer</strong><br />Report any accident to them as soon as possible (policies usually set 5 working days), with the police report if there is one.</li>
                <li><strong className="text-[#0F172A]">Commissariat or gendarmerie nearest the incident</strong><br />For a theft, an attack or an accident with injuries (call 117 / 113 first).</li>
              </ul>
              <p className="mt-3 text-[12px] text-[#5B6B82]">We do not list phone numbers we have not confirmed. Our team can give you the right contact in the chat.</p>
            </Card>
          )}
          </div>
    </>
  );
}

export function Promotions() {
  const { user } = useAuth();
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [loading, setLoading] = useState(true);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  useEffect(() => {
    supabase.from('promotions').select('*').eq('is_active', true).order('created_at', { ascending: false }).then(({ data }) => {
      const now = Date.now();
      setPromotions(((data as Promotion[]) ?? []).filter((p) => p.redemptions_count < p.max_redemptions && new Date(p.valid_from).getTime() <= now && (!p.valid_until || new Date(p.valid_until).getTime() > now)));
      setLoading(false);
    });
  }, []);

  const copyCode = (code: string) => {
    void copyText(code);
    // Filled in by itself on the next booking of this visit.
    try { sessionStorage.setItem('mbx:promo', code); } catch { /* private mode */ }
    setCopiedCode(code);
    window.setTimeout(() => setCopiedCode(null), 2000);
  };

  if (loading) return <Spinner />;

  return (
    <>
      <PageHeader title="Promotions" subtitle="Discount codes and special offers for your rides." />
      {promotions.length === 0 ? (
        <Card><EmptyState icon={<Tag size={24} />} title="No active promotions" subtitle="Check back soon for discount codes and rewards." /></Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {promotions.map((p) => (
            <Card key={p.id} className="overflow-hidden">
              <div className="bg-gradient-to-br from-[#0F172A] to-[#1E293B] p-5 text-white">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="text-xs font-medium text-[#CBD5E1]">{p.service_type ? p.service_type.replace('_', ' ') : 'All city rides'}</p>
                    <h3 className="mt-1 font-display text-lg font-semibold">{p.title}</h3>
                  </div>
                  <div className="flex h-12 min-w-12 shrink-0 items-center justify-center rounded-xl bg-[#FACC15] px-2 text-sm font-bold text-[#0F172A]">−{p.discount_type === 'fixed' ? formatXaf(p.discount_value) : `${p.discount_value}%`}</div>
                </div>
                {p.description && <p className="mt-2 text-sm text-[#CBD5E1]">{p.description}</p>}
              </div>
              <div className="p-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-[12px] text-[#5B6B82]">Use code</p>
                    <p className="font-mono text-lg font-bold text-[#047857]">{p.code}</p>
                  </div>
                  <button onClick={() => copyCode(p.code)} className="rounded-lg bg-[#047857] px-4 py-2 text-xs font-semibold text-white hover:bg-[#065F46]">{copiedCode === p.code ? 'Copied!' : 'Copy code'}</button>
                </div>
                <div className="mt-3 flex items-center justify-between text-[12px] text-[#5B6B82]">
                  <span>{p.first_trip_only ? 'For your first trip' : 'Once per person'}</span>
                  {p.valid_until && <span>Expires {new Date(p.valid_until).toLocaleDateString()}</span>}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}

const DRIVER_COMPLAINT_CATEGORIES: { id: Complaint['category']; label: string; hint: string; icon: typeof AlertCircle }[] = [
  { id: 'passenger', label: 'Passenger', hint: 'Behaviour, damage, no-show', icon: Users },
  { id: 'payment', label: 'Payment', hint: 'Fare not paid, earnings, pass', icon: Wallet },
  { id: 'rating', label: 'Rating', hint: 'Unfair rating or review', icon: Star },
  { id: 'account', label: 'Account', hint: 'Verification, documents, access', icon: FileText },
  { id: 'safety', label: 'Safety', hint: 'Threat, attack, accident', icon: ShieldAlert },
  { id: 'general', label: 'Other', hint: 'App, item found, other', icon: MessageSquare },
];

const COMPLAINT_CATEGORIES: { id: Complaint['category']; label: string; hint: string; icon: typeof AlertCircle }[] = [
  { id: 'trip', label: 'Trip', hint: 'Route, delay, cancellation', icon: Navigation },
  { id: 'driver', label: 'Driver', hint: 'Behaviour, driving', icon: UserRound },
  { id: 'payment', label: 'Payment', hint: 'Fare, refund, wallet', icon: Wallet },
  { id: 'safety', label: 'Safety', hint: 'Felt unsafe, incident', icon: ShieldAlert },
  { id: 'vehicle', label: 'Vehicle', hint: 'Condition, wrong car', icon: Car },
  { id: 'general', label: 'Other', hint: 'Lost item, app, other', icon: MessageSquare },
];
const COMPLAINT_STATUS: Record<Complaint['status'], { label: string; cls: string; step: number }> = {
  open: { label: 'Received', cls: 'bg-[#FFFBEB] text-[#B45309]', step: 0 },
  investigating: { label: 'In review', cls: 'bg-[#FFFBEB] text-[#B45309]', step: 1 },
  resolved: { label: 'Resolved', cls: 'bg-[#D1FAE5] text-[#065F46]', step: 2 },
  closed: { label: 'Closed', cls: 'bg-[#F1F5F9] text-[#475569]', step: 2 },
};

export function ComplaintsView({ onNavigate }: { onNavigate?: (view: string) => void }) {
  const { user, profile } = useAuth();
  const isDriver = profile?.role === 'driver';
  const categories = isDriver ? DRIVER_COMPLAINT_CATEGORIES : COMPLAINT_CATEGORIES;
  const [complaints, setComplaints] = useState<Complaint[]>([]);
  const [trips, setTrips] = useState<{ id: string; pickup: string; destination: string; created_at: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<Complaint['category'] | null>(null);
  const [rideId, setRideId] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [filter, setFilter] = useState<'all' | 'active' | 'done'>('all');

  const load = () => {
    supabase.from('complaints').select('*').eq('user_id', user?.id ?? '').order('created_at', { ascending: false }).then(({ data }) => {
      setComplaints((data as Complaint[]) ?? []);
      setLoading(false);
    });
  };
  useEffect(load, [user]);
  useEffect(() => {
    if (!user) return;
    supabase.from('ride_requests').select('id, pickup, destination, created_at').or(`user_id.eq.${user.id},driver_id.eq.${user.id}`)
      .order('created_at', { ascending: false }).limit(10).then(({ data }) => setTrips((data as typeof trips) ?? []));
  }, [user]);

  const reset = () => { setSubject(''); setDescription(''); setCategory(null); setRideId(''); };
  const submit = async () => {
    if (!category) return;
    setBusy(true); setMsg('');
    const { data: created, error } = await supabase.from('complaints').insert({
      user_id: user?.id, user_name: profile?.full_name ?? 'User', subject: subject.trim(), description: description.trim(), category, ride_id: rideId || null,
    }).select('id').single();
    setBusy(false);
    if (error || !created) { setMsg('Could not submit your complaint. Please try again.'); return; }
    setMsg('Complaint received. We usually reply within 48 hours.');
    reset(); setShowForm(false);
    load();
    // Sort it by nature and urgency (AI or rules); the card updates when done.
    supabase.functions.invoke('complaint-triage', { body: { complaint_id: (created as { id: string }).id, lang: language() } }).then(() => load()).catch(() => null);
    window.setTimeout(() => setMsg(''), 5000);
  };

  if (loading) return <Spinner />;

  const counts = {
    active: complaints.filter((c) => c.status === 'open' || c.status === 'investigating').length,
    done: complaints.filter((c) => c.status === 'resolved' || c.status === 'closed').length,
  };
  const shown = complaints.filter((c) => filter === 'all' || (filter === 'active' ? COMPLAINT_STATUS[c.status].step < 2 : COMPLAINT_STATUS[c.status].step === 2));
  const field = 'w-full rounded-xl border border-[#E2E8F0] bg-white p-3 text-sm outline-none transition focus:border-[#047857] focus:ring-4 focus:ring-[#047857]/10';
  const fieldLabel = 'mb-1.5 block text-xs font-semibold text-[#334155]';

  return (
    <>
      <PageHeader title="Complaints" subtitle={isDriver ? 'A problem with a passenger, a payment, a rating or your account? Tell us and follow our reply here.' : 'Tell us what went wrong. We read every report and reply here.'} action={
        !showForm && <button onClick={() => setShowForm(true)} className="flex w-fit items-center gap-2 rounded-xl bg-[#047857] px-4 py-3 text-sm font-semibold text-white shadow-[0_8px_20px_rgba(4,120,87,0.25)] hover:bg-[#065F46]"><Plus size={16} /> New complaint</button>
      } />
      {msg && <p role="status" className={`mb-4 flex items-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold ${msg.startsWith('Could') ? 'bg-[#FEF2F2] text-[#B91C1C]' : 'bg-[#ECFDF5] text-[#047857]'}`}>{msg.startsWith('Could') ? <AlertCircle size={16} /> : <CheckCircle2 size={16} />}{msg}</p>}

      <details open={complaints.length === 0} className="group mb-5 overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-card">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4">
          <span className="flex items-center gap-3"><span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F1F5F9] text-[#0F172A]"><FileText size={17} /></span><span><span className="block text-sm font-semibold">How we handle your complaint</span><span className="block text-[12px] text-[#5B6B82]">What to include, who reads it, and how your information is used</span></span></span>
          <ChevronRight size={16} className="text-[#5B6B82] transition group-open:rotate-90" />
        </summary>
        <div className="grid gap-4 border-t border-[#F1F5F9] px-5 py-4 text-xs leading-relaxed text-[#475569] md:grid-cols-3">
          <div><p className="mb-1 font-semibold text-[#0F172A]">1 · What to write</p><ul className="list-disc space-y-1 pl-4"><li>What happened, when and where</li><li>The trip concerned (select it), the plate or the person's first name</li><li>What you would like us to do (refund, call back, action)</li><li><strong>Never</strong> card numbers, Mobile Money PINs or passwords</li></ul></div>
          <div><p className="mb-1 font-semibold text-[#0F172A]">2 · What happens next</p><ul className="list-disc space-y-1 pl-4"><li>An AI assistant sorts it by nature and urgency so urgent cases are read first. It never decides alone.</li><li>A member of the MboaExpress team reviews it and replies here, usually within 48 hours</li><li>Safety cases are handled first, the same day</li></ul></div>
          <div><p className="mb-1 font-semibold text-[#0F172A]">3 · Your information</p><ul className="list-disc space-y-1 pl-4"><li>Used only to handle your complaint, improve the service and keep riders safe</li><li>We do not show your name to the other person</li><li>Shared with an authority only if the law requires it, or for a crime with your agreement</li><li>Kept as long as needed for the case and the law</li></ul></div>
        </div>
      </details>

      {showForm && (
        <Card className="mb-6 overflow-hidden">
          <div className="flex items-center justify-between border-b border-[#F1F5F9] px-5 py-4 sm:px-6">
            <div><h3 className="font-display text-base font-semibold">New complaint</h3><p className="text-xs text-[#5B6B82]">Takes about a minute</p></div>
            <button onClick={() => { setShowForm(false); reset(); }} className="rounded-full bg-[#F1F5F9] p-2 text-[#475569] hover:bg-[#E2E8F0]" aria-label="Close"><X size={16} /></button>
          </div>
          <div className="space-y-5 p-5 sm:p-6">
            <fieldset>
              <legend className={fieldLabel}>What is it about?</legend>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {categories.map(({ id, label, hint, icon: Icon }) => {
                  const on = category === id;
                  return (
                    <button key={id} type="button" aria-pressed={on} onClick={() => setCategory(id)} className={`flex items-start gap-3 rounded-2xl border p-3 text-left transition ${on ? 'border-[#0F172A] bg-[#0F172A] text-white' : 'border-[#E2E8F0] hover:border-[#CBD5E1] hover:bg-[#F8FAFC]'}`}>
                      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${on ? 'bg-[#FACC15] text-[#0F172A]' : id === 'safety' ? 'bg-[#FEF2F2] text-[#DC2626]' : 'bg-[#ECFDF5] text-[#047857]'}`}><Icon size={17} /></span>
                      <span className="min-w-0"><span className="block text-sm font-semibold">{label}</span><span className={`block text-[12px] ${on ? 'text-white/70' : 'text-[#5B6B82]'}`}>{hint}</span></span>
                    </button>
                  );
                })}
              </div>
            </fieldset>

            {category === 'safety' && (
              <div className="flex items-start gap-3 rounded-2xl bg-[#FEF2F2] p-4 ring-1 ring-[#FECACA]">
                <Siren size={18} className="mt-0.5 shrink-0 text-[#DC2626]" />
                <p className="text-xs leading-relaxed text-[#7F1D1D]"><strong>In danger now?</strong> Call the police{helpNumber('police') && <> (<a href={`tel:${helpNumber('police')}`} className="font-bold underline">{helpNumber('police')}</a>)</>} or use SOS in the Safety center. This form is for reporting after the fact.{onNavigate && <> <button onClick={() => onNavigate(isDriver ? 'psafety' : 'safety')} className="font-semibold underline">Open Safety center</button></>}</p>
              </div>
            )}

            {category && (
              <>
                {trips.length > 0 && (
                  <label className="block"><span className={fieldLabel}>Which trip? <span className="font-normal text-[#5B6B82]">(optional)</span></span>
                    <select value={rideId} onChange={(e) => setRideId(e.target.value)} className={field}>
                      <option value="">Not about a specific trip</option>
                      {trips.map((t) => <option key={t.id} value={t.id}>{shortRoute(t.pickup, t.destination)} · {new Date(t.created_at).toLocaleDateString()}</option>)}
                    </select>
                  </label>
                )}
                <label className="block"><span className={fieldLabel}>Subject</span>
                  <input value={subject} onChange={(e) => setSubject(e.target.value.slice(0, 120))} placeholder={isDriver ? 'e.g. Passenger did not pay the cash fare' : 'e.g. Driver asked for more than the fare'} className={field} />
                </label>
                <label className="block"><span className={fieldLabel}>What happened?</span>
                  <textarea value={description} onChange={(e) => setDescription(e.target.value.slice(0, 2000))} rows={4} placeholder={isDriver ? 'When and where it happened, the passenger’s first name or the trip, and what you would like us to do.' : 'When and where it happened, the plate number if you have it, and what you would like us to do.'} className={field} />
                  <span className="mt-1 flex justify-between text-[12px] text-[#5B6B82]"><span>Never include card numbers or your Mobile Money PIN.</span><span>{description.length}/2000</span></span>
                </label>
                <button onClick={submit} disabled={busy || !subject.trim() || description.trim().length < 10} className="w-full rounded-xl bg-[#047857] py-3.5 text-sm font-semibold text-white transition hover:bg-[#065F46] disabled:opacity-50">{busy ? 'Sending…' : 'Send complaint'}</button>
              </>
            )}
          </div>
        </Card>
      )}

      {complaints.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-2">
          {([['all', `All · ${complaints.length}`], ['active', `In progress · ${counts.active}`], ['done', `Resolved · ${counts.done}`]] as const).map(([key, text]) => (
            <button key={key} onClick={() => setFilter(key)} className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${filter === key ? 'bg-[#0F172A] text-white' : 'bg-white text-[#475569] ring-1 ring-[#E2E8F0] hover:bg-[#F8FAFC]'}`}>{text}</button>
          ))}
        </div>
      )}

      {complaints.length === 0 ? (
        !showForm && <Card><EmptyState icon={<CheckCircle2 size={24} />} title="No complaints" subtitle={isDriver ? 'If something goes wrong with a passenger, a payment or your account, report it here.' : 'If something goes wrong on a trip, report it here and follow our reply.'} /></Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {shown.map((c) => {
            const cat = [...categories, ...COMPLAINT_CATEGORIES, ...DRIVER_COMPLAINT_CATEGORIES].find((x) => x.id === c.category) ?? COMPLAINT_CATEGORIES[5];
            const st = COMPLAINT_STATUS[c.status];
            const Icon = cat.icon;
            return (
              <Card key={c.id} className="p-5">
                <div className="flex items-start gap-3">
                  <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${c.category === 'safety' ? 'bg-[#FEF2F2] text-[#DC2626]' : 'bg-[#ECFDF5] text-[#047857]'}`}><Icon size={18} /></span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-semibold text-[#0F172A]">{c.subject}</p>
                      <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${st.cls}`}>{st.label}</span>
                    </div>
                    <p className="mt-0.5 text-[12px] text-[#5B6B82]">{cat.label} · {formatRelative(c.created_at)}</p>
                    {c.ai_nature ? (
                      <p className="mt-1.5 inline-flex items-center gap-1.5 rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[11px] font-semibold text-[#047857] ring-1 ring-[#A7F3D0]"><Cpu size={11} /> Sorted as {c.ai_nature}{c.ai_priority && c.ai_priority !== 'normal' ? ` · ${c.ai_priority} priority` : ''}</p>
                    ) : c.status === 'open' ? <p className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] text-[#5B6B82]"><Loader2 size={11} className="animate-spin" /> Being sorted…</p> : null}
                  </div>
                </div>
                <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-[#475569]">{c.description}</p>
                <ol className="mt-4 grid grid-cols-3 gap-1.5" aria-label={`Status: ${st.label}`}>
                  {['Received', 'In review', 'Resolved'].map((label, i) => (
                    <li key={label}>
                      <span className={`block h-1.5 rounded-full ${i <= st.step ? (st.step === 2 ? 'bg-[#047857]' : 'bg-[#F59E0B]') : 'bg-[#E2E8F0]'}`} />
                      <span className={`mt-1 block text-[11px] ${i <= st.step ? 'font-semibold text-[#334155]' : 'text-[#5B6B82]'}`}>{label}</span>
                    </li>
                  ))}
                </ol>
                {c.admin_response && (
                  <div className="mt-4 flex gap-2.5 rounded-2xl bg-[#F8FAFC] p-3">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#0F172A] text-[11px] font-bold text-[#FACC15]">ME</span>
                    <div><p className="text-[12px] font-semibold text-[#0F172A]">MboaExpress support</p><p className="mt-0.5 text-xs leading-relaxed text-[#334155]">{c.admin_response}</p></div>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}

// Settings: how the app behaves for you. Personal details are in Profile.
export function SettingsView() {
  const { profile, refreshProfile } = useAuth();
  const [prefs, setPrefs] = useState<NotificationPreference | null>(null);
  const [languages, setLanguages] = useState<AppLanguage[]>([]);
  const [selectedLang, setSelectedLang] = useState<string>(language());
  const [langMsg, setLangMsg] = useState('');
  const [legal, setLegal] = useState<LegalDoc | null>(null);

  useEffect(() => {
    supabase.from('app_languages').select('*').eq('is_active', true).in('code', ['fr', 'en']).order('name').then(({ data }) => {
      setLanguages((data as AppLanguage[]) ?? []);
    });
    if (profile) {
      supabase.from('notification_preferences').select('*').eq('user_id', profile.id).maybeSingle().then(({ data }) => {
        setPrefs(data as NotificationPreference | null);
      });
    }
  }, [profile]);

  const togglePref = async (key: keyof NotificationPreference) => {
    if (!profile) return;
    const newValue = !(prefs?.[key] ?? true);
    setPrefs({ ...(prefs ?? {}), [key]: newValue } as NotificationPreference);
    // The first change creates the row.
    const { data } = await supabase.from('notification_preferences').upsert({ user_id: profile.id, [key]: newValue, updated_at: new Date().toISOString() }, { onConflict: 'user_id' }).select('*').maybeSingle();
    if (data) setPrefs(data as NotificationPreference);
  };

  const saveLanguage = async () => {
    setLangMsg('');
    const { error } = await supabase.from('profiles').update({ language: selectedLang }).eq('id', profile?.id);
    if (error) { setLangMsg('Could not save the language.'); return; }
    await supabase.from('user_languages').upsert({ user_id: profile?.id, language_code: selectedLang }, { onConflict: 'user_id' });
    setLangMsg('Language saved.');
    refreshProfile();
    window.setTimeout(() => setLanguage(selectedLang === 'fr' ? 'fr' : 'en'), 600);
  };

  const isProvider = profile?.role === 'driver' || profile?.role === 'owner';
  const isBusiness = profile?.role === 'partner';
  const isAdmin = profile?.role === 'admin';
  // Each account type sees the alerts that concern it, in its own words.
  const prefItems: { key: keyof NotificationPreference; label: string; desc: string; providerOnly?: boolean }[] = isBusiness ? [
    { key: 'ride_updates', label: 'Order updates', desc: 'New orders, pick-ups and deliveries' },
    { key: 'earnings_updates', label: 'Payouts', desc: 'Your balance, statements and payouts' },
    { key: 'security_alerts', label: 'Security alerts', desc: 'Sign-ins and suspicious activity' },
    { key: 'account_updates', label: 'Account updates', desc: 'Your contract and changes to your account' },
    { key: 'promotions', label: 'Partner news', desc: 'Offers and features for partner businesses' },
  ] : isAdmin ? [
    { key: 'safety_alerts', label: 'Safety alerts', desc: 'SOS and safety notifications' },
    { key: 'security_alerts', label: 'Security alerts', desc: 'Sign-ins and suspicious activity' },
    { key: 'account_updates', label: 'Account updates', desc: 'Changes to your account' },
  ] : [
    { key: 'ride_updates', label: 'Trip updates', desc: isProvider ? 'Trip status and passenger messages' : 'Ride and errand status, driver arrivals' },
    { key: 'driver_requests', label: 'Ride requests', desc: 'New requests near you', providerOnly: true },
    { key: 'earnings_updates', label: 'Earnings', desc: 'Payouts and earnings', providerOnly: true },
    { key: 'safety_alerts', label: 'Safety alerts', desc: 'SOS and safety notifications' },
    { key: 'security_alerts', label: 'Security alerts', desc: 'Sign-ins and suspicious activity' },
    { key: 'account_updates', label: 'Account updates', desc: 'Changes to your account' },
    { key: 'promotions', label: 'Promotions', desc: 'Discounts and referral rewards' },
  ];

  const sectionTitle = (icon: React.ReactNode, title: string, sub: string) => (
    <div className="flex items-center gap-3 border-b border-[#F1F5F9] p-5">
      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#047857]">{icon}</div>
      <div><h3 className="font-display text-base font-semibold">{title}</h3><p className="text-xs text-[#5B6B82]">{sub}</p></div>
    </div>
  );

  return (
    <>
      <PageHeader title="Settings" subtitle="Notifications, language, sign-in security and privacy." />
      {legal && <LegalModal doc={legal} onClose={() => setLegal(null)} />}
      <div className="mx-auto max-w-lg space-y-5">
        <Card>
          {sectionTitle(<Bell size={20} />, 'Notifications', 'Choose which alerts you receive')}
          <div className="divide-y divide-[#F1F5F9]">
            {prefItems.filter((i) => !i.providerOnly || isProvider).map((item) => (
              <div key={item.key} className="flex items-center justify-between px-5 py-4 sm:px-6">
                <div><p className="text-sm font-semibold">{item.label}</p><p className="mt-0.5 text-xs text-[#5B6B82]">{item.desc}</p></div>
                <button onClick={() => togglePref(item.key)} aria-pressed={Boolean(prefs?.[item.key] ?? true)} aria-label={item.label} className={`relative h-6 w-11 shrink-0 rounded-full transition ${(prefs?.[item.key] ?? true) ? 'bg-[#047857]' : 'bg-[#E2E8F0]'}`}>
                  <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition ${(prefs?.[item.key] ?? true) ? 'left-[22px]' : 'left-0.5'}`} />
                </button>
              </div>
            ))}
            {profile?.role === 'customer' && <EmailSummariesSetting />}
          </div>
        </Card>
        <Card>
          {sectionTitle(<Globe size={20} />, 'Language', 'Used for the app, SMS and notifications')}
          <div className="p-5">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {languages.map((lang) => (
                <button key={lang.code} onClick={() => setSelectedLang(lang.code)} className={`flex items-center gap-2 rounded-xl border p-3 text-left transition ${selectedLang === lang.code ? 'border-[#047857] bg-[#ECFDF5]' : 'border-[#E2E8F0] hover:bg-[#F8FAFC]'}`}>
                  <span className="text-xl">{lang.flag_emoji ?? '🌐'}</span>
                  <div className="min-w-0"><p className="truncate text-xs font-semibold">{lang.native_name}</p><p className="truncate text-[11px] text-[#5B6B82]">{lang.name}</p></div>
                </button>
              ))}
            </div>
            <button onClick={saveLanguage} className="mt-4 w-full rounded-xl bg-[#0F172A] py-3 text-sm font-semibold text-white hover:bg-[#1E293B]">Save language</button>
            {langMsg && <p className={`mt-3 flex items-center gap-2 text-sm font-semibold ${langMsg.startsWith('Could') ? 'text-[#B91C1C]' : 'text-[#047857]'}`}><CheckCircle2 size={16} />{langMsg}</p>}
          </div>
        </Card>
        <Card>
          {sectionTitle(<Globe size={20} />, 'Data and battery', 'For weak networks and power cuts')}
          <DataSaverSetting />
        </Card>
        <Card>
          {sectionTitle(<ShieldCheck size={20} />, 'Sign-in security', 'Two-step verification with an authenticator app')}
          <MfaSettings />
        </Card>
        <Card>
          {sectionTitle(<ShieldCheck size={20} />, 'Your devices', 'Phones and computers signed in to your account')}
          <MyDevices />
        </Card>
        {isAdmin && <LegalSettingsCard />}
        <Card>
          {sectionTitle(<Lock size={20} />, 'Privacy & your data', `Your rights (${say(legalFor(profile?.country_code).legal.law)})`)}
          <PrivacyControls />
          <div className="flex flex-wrap gap-2 border-t border-[#F1F5F9] px-5 py-3 sm:px-6">
            <button onClick={() => setLegal('terms')} className="flex items-center gap-1.5 rounded-lg bg-[#F8FAFC] px-3 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9]"><FileText size={13} /> Terms of use</button>
            <button onClick={() => setLegal('privacy')} className="flex items-center gap-1.5 rounded-lg bg-[#F8FAFC] px-3 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9]"><Lock size={13} /> Privacy policy</button>
          </div>
        </Card>
        <Card>
          {sectionTitle(<Tag size={20} />, 'Account', 'Fixed for your account')}
          <div className="divide-y divide-[#F1F5F9]">
            <div className="flex items-center justify-between px-5 py-4 sm:px-6"><p className="text-sm font-semibold">Account type</p><p className="text-xs text-[#5B6B82]">{roleLabel(profile?.role)}</p></div>
            <div className="flex items-center justify-between px-5 py-4 sm:px-6"><p className="text-sm font-semibold">Currency</p><p className="text-xs text-[#5B6B82]">{isCfa() ? 'FCFA (CFA franc)' : `${currency().symbol} (${currency().code})`}</p></div>
          </div>
        </Card>
      </div>
    </>
  );
}

// Complaint routing console (admins). An AI assistant (or rules) sorts each
// complaint; an admin assigns it to a team or records a referral to an
// authority. Nothing is sent to an authority automatically.
const TEAMS: Record<string, { label: string; tint: string }> = {
  support: { label: 'Customer support', tint: 'bg-[#F1F5F9] text-[#0F172A]' },
  safety_team: { label: 'Safety team', tint: 'bg-[#FEF2F2] text-[#B91C1C]' },
  payments_team: { label: 'Payments team', tint: 'bg-[#FFFBEB] text-[#B45309]' },
  driver_quality: { label: 'Driver quality', tint: 'bg-[#ECFDF5] text-[#047857]' },
  compliance: { label: 'Compliance', tint: 'bg-[#ECFDF5] text-[#047857]' },
  partners_team: { label: 'Partner shops', tint: 'bg-[#ECFDF5] text-[#047857]' },
  police_report_advised: { label: 'Police report advised', tint: 'bg-[#0F172A] text-white' },
};
const AUTHORITIES: { id: string; name: string }[] = [
  { id: 'police', name: 'Police (DGSN), emergency 117' },
  { id: 'gendarmerie', name: 'Gendarmerie nationale, emergency 113' },
  { id: 'ministry_of_transport', name: 'Ministry of Transport (MINT)' },
  { id: 'consumer_protection', name: 'Consumer protection (MINCOMMERCE)' },
  { id: 'health', name: 'Public health and food hygiene (MINSANTE)' },
  { id: 'data_protection', name: 'Personal data protection authority (APDP)' },
];
const PRIO: Record<string, { label: string; rail: string; chip: string; rank: number }> = {
  urgent: { label: 'Urgent', rail: 'bg-[#DC2626]', chip: 'bg-[#DC2626] text-white', rank: 0 },
  high: { label: 'High', rail: 'bg-[#D97706]', chip: 'bg-[#FFFBEB] text-[#B45309]', rank: 1 },
  normal: { label: 'Normal', rail: 'bg-[#64748B]', chip: 'bg-[#F1F5F9] text-[#0F172A]', rank: 2 },
  low: { label: 'Low', rail: 'bg-[#94A3B8]', chip: 'bg-[#F1F5F9] text-[#475569]', rank: 3 },
};

export function AiComplaintRouter() {
  const [complaints, setComplaints] = useState<Complaint[]>([]);
  const [routes, setRoutes] = useState<ComplaintRoute[]>([]);
  const [loading, setLoading] = useState(true);
  const [prio, setPrio] = useState<'all' | 'urgent' | 'high' | 'normal' | 'low'>('all');
  const [status, setStatus] = useState<'open' | 'routed' | 'all'>('open');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [authority, setAuthority] = useState('police');
  const [msg, setMsg] = useState('');
  const [reply, setReply] = useState('');

  const load = useCallback(async () => {
    const [c, r] = await Promise.all([
      supabase.from('complaints').select('*').order('created_at', { ascending: false }).limit(300),
      supabase.from('complaint_routes').select('*').order('routed_at', { ascending: false }),
    ]);
    setComplaints((c.data as Complaint[]) ?? []);
    setRoutes((r.data as ComplaintRoute[]) ?? []);
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  const retriage = async (c: Complaint) => {
    setBusy(c.id);
    await supabase.functions.invoke('complaint-triage', { body: { complaint_id: c.id, lang: language() } }).catch(() => null);
    setBusy(null); load();
  };
  const triageAll = async () => {
    const todo = complaints.filter((c) => !c.triaged_at).slice(0, 20);
    setBusy('all');
    for (const c of todo) await supabase.functions.invoke('complaint-triage', { body: { complaint_id: c.id, lang: language() } }).catch(() => null);
    setBusy(null); setMsg(`${todo.length} complaint(s) sorted.`); load();
  };
  const record = async (c: Complaint, routedTo: string, boardName: string, analysis: string) => {
    setBusy(c.id); setMsg('');
    const { error } = await supabase.from('complaint_routes').insert({
      complaint_id: c.id, user_id: c.user_id, user_name: c.user_name, category: c.category, subject: c.subject, description: c.description,
      routed_to: routedTo, board_name: boardName, ai_analysis: analysis, ai_confidence: c.ai_confidence ?? 0, status: 'routed',
    });
    if (!error && c.status === 'open') await supabase.from('complaints').update({ status: 'investigating' }).eq('id', c.id);
    setBusy(null); setNote('');
    setMsg(error ? 'Could not record the routing.' : `Recorded: ${boardName}.`);
    load();
  };

  const resolve = async (c: Complaint) => {
    if (reply.trim().length < 5) { setMsg('Write a short reply to the complainant first.'); return; }
    setBusy(c.id); setMsg('');
    const { error } = await supabase.from('complaints').update({ status: 'resolved', admin_response: reply.trim(), resolved_at: new Date().toISOString() }).eq('id', c.id);
    setBusy(null); setReply('');
    setMsg(error ? 'Could not mark it resolved.' : 'Marked resolved; the reply is shown to the complainant.');
    load();
  };

  if (loading) return <Spinner />;
  const routed = new Map<string, ComplaintRoute[]>();
  routes.forEach((r) => routed.set(r.complaint_id, [...(routed.get(r.complaint_id) ?? []), r]));
  const isOpen = (c: Complaint) => c.status === 'open' || c.status === 'investigating';
  const list = complaints
    .filter((c) => (status === 'all' ? true : status === 'open' ? isOpen(c) && !routed.has(c.id) : routed.has(c.id) && isOpen(c)))
    .filter((c) => prio === 'all' || (c.ai_priority ?? 'normal') === prio)
    .filter((c) => !query || `${c.subject} ${c.description} ${c.ai_nature ?? ''} ${c.user_name}`.toLowerCase().includes(query.toLowerCase()))
    .sort((x, y) => (PRIO[x.ai_priority ?? 'normal'].rank - PRIO[y.ai_priority ?? 'normal'].rank) || (new Date(y.created_at).getTime() - new Date(x.created_at).getTime()));
  const openList = complaints.filter(isOpen);
  const sel = list.find((c) => c.id === open) ?? list[0] ?? null;
  const natures = Object.entries(openList.reduce<Record<string, number>>((acc, c) => { const k = c.ai_nature || c.category || 'other'; acc[k] = (acc[k] ?? 0) + 1; return acc; }, {}))
    .sort(([a], [b]) => a.localeCompare(b));
  const kpis: [string, number, string][] = [
    ['Urgent', openList.filter((c) => c.ai_priority === 'urgent').length, 'text-[#B91C1C] bg-[#FEF2F2]'],
    ['High', openList.filter((c) => c.ai_priority === 'high').length, 'text-[#B45309] bg-[#FFFBEB]'],
    ['Not sorted', complaints.filter((c) => !c.triaged_at).length, 'text-[#047857] bg-[#ECFDF5]'],
    ['Open', openList.length, 'text-[#0F172A] bg-[#F1F5F9]'],
    ['Referred to authorities', routes.filter((r) => r.routed_to !== 'internal_review').length, 'text-[#0F172A] bg-[#F1F5F9]'],
  ];
  const counts = { open: openList.filter((c) => !routed.has(c.id)).length, routed: openList.filter((c) => routed.has(c.id)).length, all: complaints.length };
  const p = sel ? PRIO[sel.ai_priority ?? 'normal'] : null;
  const team = sel?.ai_route ? TEAMS[sel.ai_route] : null;
  const history = sel ? routed.get(sel.id) ?? [] : [];

  return (
    <>
      <PageHeader title="Complaint routing" subtitle="Sorted by nature and urgency by the assistant. You decide who handles each complaint." action={
        <button onClick={triageAll} disabled={busy !== null} className="flex w-fit items-center gap-2 rounded-xl bg-[#0F172A] px-4 py-3 text-sm font-semibold text-white hover:bg-[#1E293B] disabled:opacity-60">{busy === 'all' ? <Loader2 size={16} className="animate-spin" /> : <Cpu size={16} />} Sort new complaints</button>
      } />

      <div className="mb-5 grid gap-4 xl:grid-cols-[minmax(0,1fr)_420px]">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {kpis.map(([label, value, tone]) => (
            <div key={label} className={`rounded-2xl p-4 ${tone}`}><p className="text-[12px] font-semibold opacity-80">{label}</p><p className="mt-1 font-display text-3xl font-bold">{value}</p></div>
          ))}
        </div>
        <Card className="p-4">
          <p className="text-sm font-semibold">Open complaints by nature</p>
          <div className="mt-2"><DonutChart label="Open complaints by nature" centerLabel="open" format={(v) => String(Math.round(v))} empty="No open complaint"
            slices={natures.map(([k, v]) => ({ key: k, label: k.replace(/_/g, ' '), value: v }))} /></div>
        </Card>
      </div>
      {msg && <p role="status" className="mb-4 rounded-xl bg-[#ECFDF5] px-4 py-3 text-sm font-semibold text-[#047857]">{msg}</p>}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
        {/* Queue */}
        <Card className="overflow-hidden">
          <div className="space-y-3 border-b border-[#F1F5F9] p-3">
            <div className="flex rounded-xl bg-[#F1F5F9] p-1">
              {([['open', 'To route'], ['routed', 'In progress'], ['all', 'All']] as const).map(([k, t]) => (
                <button key={k} onClick={() => setStatus(k)} className={`flex-1 rounded-lg py-1.5 text-xs font-semibold ${status === k ? 'bg-white shadow-sm' : 'text-[#5B6B82]'}`}>{t} <span className="text-[#5B6B82]">{counts[k]}</span></button>
              ))}
            </div>
            <div className="flex gap-2">
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" className="min-w-0 flex-1 rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-sm outline-none focus:border-[#047857]" />
              <select value={prio} onChange={(e) => setPrio(e.target.value as typeof prio)} className="rounded-xl border border-[#E2E8F0] bg-white px-2 text-xs font-semibold">
                {(['all', 'urgent', 'high', 'normal', 'low'] as const).map((x) => <option key={x} value={x}>{x === 'all' ? 'Any priority' : PRIO[x].label}</option>)}
              </select>
            </div>
          </div>
          {list.length === 0 ? <div className="p-6"><EmptyState icon={<CheckCircle2 size={24} />} title="Nothing here" subtitle="New complaints appear here, most urgent first." /></div> : (
            <ul className="max-h-[70vh] divide-y divide-[#F1F5F9] overflow-y-auto">
              {list.map((c) => {
                const pr = PRIO[c.ai_priority ?? 'normal'];
                const on = sel?.id === c.id;
                return (
                  <li key={c.id}>
                    <button onClick={() => { setOpen(c.id); setNote(''); setReply(''); }} className={`relative flex w-full gap-3 px-4 py-3 text-left transition ${on ? 'bg-[#F8FAFC]' : 'hover:bg-[#F8FAFC]'}`}>
                      <span className={`absolute inset-y-2 left-0 w-1 rounded-r ${pr.rail}`} aria-hidden="true" />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2"><span className={`rounded-full px-1.5 py-0.5 text-[11px] font-bold ${pr.chip}`}>{pr.label}</span><span className="truncate text-sm font-semibold">{c.subject}</span></span>
                        <span className="mt-0.5 block truncate text-[12px] text-[#5B6B82]">{c.user_name} · {(c.ai_nature || c.category).replace(/_/g, ' ')} · {formatRelative(c.created_at)}</span>
                        {routed.has(c.id) && <span className="mt-1 inline-block rounded-full bg-[#ECFDF5] px-1.5 py-0.5 text-[11px] font-semibold text-[#047857]">✓ {routed.get(c.id)![0].board_name}</span>}
                      </span>
                      {on && <ChevronRight size={15} className="mt-1 shrink-0 text-[#047857]" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        {/* Detail */}
        {sel && p ? (
          <Card className="overflow-hidden lg:sticky lg:top-4 lg:self-start">
            <div className={`h-1.5 ${p.rail}`} />
            <div className="p-5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="flex items-center gap-2"><span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${p.chip}`}>{p.label}</span><span className="text-[12px] capitalize text-[#5B6B82]">{sel.status} · {sel.category}</span></p>
                  <h3 className="mt-1 font-display text-lg font-semibold">{sel.subject}</h3>
                  <p className="text-xs text-[#5B6B82]">{sel.user_name} · {new Date(sel.created_at).toLocaleString()}</p>
                </div>
                <button onClick={() => retriage(sel)} disabled={busy === sel.id} className="flex items-center gap-1.5 rounded-xl border border-[#E2E8F0] px-3 py-1.5 text-xs font-semibold text-[#047857] hover:bg-[#ECFDF5]">{busy === sel.id ? <Loader2 size={12} className="animate-spin" /> : <Cpu size={12} />} {sel.triaged_at ? 'Sort again' : 'Sort now'}</button>
              </div>
              <p className="mt-4 whitespace-pre-line rounded-xl bg-[#F8FAFC] p-4 text-sm leading-relaxed text-[#334155]">{sel.description}</p>

              {sel.triaged_at && (
                <div className="mt-4 rounded-xl border border-[#D1FAE5] bg-[#ECFDF5] p-4">
                  <p className="flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-wider text-[#047857]"><Cpu size={12} /> Assistant’s reading</p>
                  {sel.ai_summary && <p className="mt-1.5 text-sm text-[#334155]"><Sentences text={sel.ai_summary} /></p>}
                  <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] font-semibold">
                    {sel.ai_nature && <span className="rounded-full bg-white px-2 py-0.5 text-[#047857]">{sel.ai_nature.replace(/_/g, ' ')}</span>}
                    {sel.ai_sentiment && <span className="rounded-full bg-white px-2 py-0.5 capitalize text-[#BE123C]">{sel.ai_sentiment}</span>}
                  </div>
                  {team && (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white p-2.5">
                      <span className="text-xs"><span className="text-[#5B6B82]">Suggested:</span> <b>{team.label}</b>{sel.ai_confidence ? <span className="ml-2 inline-flex items-center gap-1 text-[11px] text-[#5B6B82]"><span className="h-1.5 w-16 overflow-hidden rounded-full bg-[#D1FAE5]"><span className="block h-full rounded-full bg-[#047857]" style={{ width: `${Math.min(100, sel.ai_confidence)}%` }} /></span>{sel.ai_confidence}%</span> : null}</span>
                      {sel.ai_route !== 'police_report_advised' && <button onClick={() => record(sel, 'internal_review', `MboaExpress ${team.label}`, sel.ai_summary ?? '')} disabled={busy === sel.id} className="rounded-lg bg-[#047857] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">Accept suggestion</button>}
                    </div>
                  )}
                  <p className="mt-2 text-[11px] text-[#5B6B82]">{sel.ai_model === 'rules' ? 'Sorted by rules (add an AI key for deeper analysis).' : sel.ai_model ? `Sorted by AI (${sel.ai_model}). A person decides.` : ''}</p>
                </div>
              )}

              <div className="mt-4 grid gap-4 xl:grid-cols-2">
                <div>
                  <p className="text-[12px] font-bold uppercase tracking-wider text-[#5B6B82]">Assign to a team</p>
                  <div className="mt-2 grid grid-cols-2 gap-1.5">
                    {Object.entries(TEAMS).filter(([k]) => k !== 'police_report_advised').map(([k, t]) => (
                      <button key={k} onClick={() => record(sel, 'internal_review', `MboaExpress ${t.label}`, sel.ai_summary ?? '')} disabled={busy === sel.id}
                        className={`rounded-xl px-2.5 py-2 text-left text-xs font-semibold transition hover:brightness-95 disabled:opacity-50 ${t.tint} ${sel.ai_route === k ? 'ring-2 ring-[#047857]' : ''}`}>{t.label}</button>
                    ))}
                  </div>
                </div>
                <div className="rounded-xl bg-[#F8FAFC] p-3">
                  <p className="text-[12px] font-bold uppercase tracking-wider text-[#5B6B82]">Refer to an authority</p>
                  <p className="mt-1 text-[11px] text-[#5B6B82]">Records the referral. Contact the authority through its official channel, with the complainant’s agreement unless the law requires it.</p>
                  <select value={authority} onChange={(e) => setAuthority(e.target.value)} className="mt-2 w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-2 text-xs">{AUTHORITIES.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
                  <input value={note} onChange={(e) => setNote(e.target.value.slice(0, 300))} placeholder="Reason / reference (required)" className="mt-2 w-full rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-2 text-xs" />
                  <button onClick={() => record(sel, authority, AUTHORITIES.find((a) => a.id === authority)?.name ?? authority, note)} disabled={busy === sel.id || note.trim().length < 5} className="mt-2 w-full rounded-lg bg-[#0F172A] py-2 text-xs font-semibold text-white disabled:opacity-50">Record the referral</button>
                </div>
              </div>

              {isOpen(sel) && (
                <div className="mt-4 rounded-xl border border-[#D1FAE5] bg-[#F0FDF4] p-3">
                  <p className="text-[12px] font-bold uppercase tracking-wider text-[#065F46]">Close with a reply</p>
                  <textarea value={reply} onChange={(e) => setReply(e.target.value.slice(0, 1000))} rows={2} placeholder="What was done, shown to the complainant" className="mt-2 w-full rounded-lg border border-[#D1FAE5] bg-white px-2.5 py-2 text-xs" />
                  <button onClick={() => resolve(sel)} disabled={busy === sel.id || reply.trim().length < 5} className="mt-2 flex items-center gap-1.5 rounded-lg bg-[#047857] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"><CheckCircle2 size={13} /> Mark resolved</button>
                </div>
              )}
              {sel.admin_response && <p className="mt-4 rounded-xl bg-[#F8FAFC] p-3 text-xs text-[#334155]"><b>Reply sent:</b> {sel.admin_response}</p>}

              {history.length > 0 && (
                <div className="mt-4">
                  <p className="text-[12px] font-bold uppercase tracking-wider text-[#5B6B82]">Routing history</p>
                  <ol className="mt-2 space-y-1.5 border-l-2 border-[#E2E8F0] pl-3">
                    {history.map((r) => <li key={r.id} className="text-xs"><b>{r.board_name}</b> <span className="text-[#5B6B82]">{formatRelative(r.routed_at)}</span>{r.ai_analysis && r.routed_to !== 'internal_review' ? <span className="block text-[12px] text-[#5B6B82]">{r.ai_analysis}</span> : null}</li>)}
                  </ol>
                </div>
              )}
            </div>
          </Card>
        ) : <Card className="p-8"><EmptyState icon={<CheckCircle2 size={24} />} title="Select a complaint" subtitle="Its details and actions appear here." /></Card>}
      </div>
    </>
  );
}

function DataSaverSetting() {
  const [choice, setChoice] = useState(dataSaverChoice);
  const pick = (v: 'auto' | 'on' | 'off') => { setDataSaverChoice(v); setChoice(v); };
  return (
    <div className="px-5 py-4 sm:px-6">
      <p className="text-sm font-semibold">Data saver</p>
      <p className="mt-0.5 text-xs text-[#5B6B82]">Fewer refreshes, smaller photos, position shared less often. Automatic turns it on with a weak connection, when your phone asks to save data, or below 20% battery.</p>
      <div className="mt-3 inline-flex gap-1 rounded-xl bg-[#F1F5F9] p-1 text-xs font-semibold">
        {([['auto', 'Automatic'], ['on', 'Always on'], ['off', 'Off']] as const).map(([k, l]) => <button key={k} onClick={() => pick(k)} aria-pressed={choice === k} className={`rounded-lg px-3 py-1.5 ${choice === k ? 'bg-white shadow-sm' : 'text-[#5B6B82]'}`}>{l}</button>)}
      </div>
      <p className="mt-3 text-[12px] text-[#5B6B82]">Without connection, the bar at the top shows what still works: emergency calls, SOS by SMS, your trip PIN and delivery codes, booking by SMS or USSD.</p>
    </div>
  );
}

interface MyDevice { id: string; label: string; platform: string; form_factor: string; installed: boolean; approx_lat: number | null; approx_lng: number | null; first_seen: string; last_seen: string; status: 'active' | 'signed_out' | 'blocked'; blocked_reason: string | null }
function MyDevices() {
  const { user, signOut } = useAuth();
  const [list, setList] = useState<MyDevice[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const load = () => supabase.from('user_devices').select('id, label, platform, form_factor, installed, approx_lat, approx_lng, first_seen, last_seen, status, blocked_reason')
    .eq('user_id', user?.id ?? '').order('last_seen', { ascending: false }).limit(20).then(({ data }) => setList((data as MyDevice[]) ?? []));
  useEffect(() => {
    if (!user?.id) return;
    load();
    // Which row is this device: the server tells us when we register.
    supabase.rpc('register_device', { p_device: installId(), p_info: {} }).then(({ data }) => setCurrent((data as { device_id?: string } | null)?.device_id ?? null));
  }, [user?.id]);
  const signOutDevice = async (d: MyDevice) => {
    if (d.id === current) { await signOut(); return; }
    setBusy(d.id);
    await supabase.rpc('sign_out_my_device', { p_device: d.id });
    setBusy(null); load();
  };
  return (
    <div className="px-5 py-4 sm:px-6">
      {list.length === 0 ? <p className="text-xs text-[#5B6B82]">No device recorded yet.</p> : (
        <ul className="divide-y divide-[#F1F5F9]">
          {list.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">{d.label}{d.id === current && <span className="ml-2 rounded-full bg-[#ECFDF5] px-2 py-0.5 text-[11px] font-semibold text-[#047857]">This device</span>}{d.status === 'blocked' && <span className="ml-2 rounded-full bg-[#FEF2F2] px-2 py-0.5 text-[11px] font-semibold text-[#B91C1C]">Blocked</span>}</p>
                <p className="text-xs text-[#5B6B82]">Last used {new Date(d.last_seen).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}{approxArea(d.approx_lat, d.approx_lng) ? ` · ${approxArea(d.approx_lat, d.approx_lng)}` : ''} · first seen {new Date(d.first_seen).toLocaleDateString()}</p>
              </div>
              {d.status === 'active' && <button disabled={busy === d.id} onClick={() => signOutDevice(d)} className="rounded-lg border border-[#E2E8F0] px-3 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-50">Sign out</button>}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-[12px] text-[#5B6B82]">A device you don't recognise? Sign it out, change your password and tell support. We keep only the device type, browser and an area of about 10 km, never your exact position or IP address, and delete unused devices after 180 days.</p>
    </div>
  );
}
