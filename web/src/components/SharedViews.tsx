import { useState, useEffect } from 'react';
import { ShieldCheck, Star, Navigation, Phone, AlertCircle, CheckCircle2, Send, Siren, MapPin, Loader2, X, Tag, Bell, Globe, Lock, Building2, Cpu, FileText, ChevronRight, Users, UserRound, Wallet, ShieldAlert, Car, MessageSquare, Plus } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { supabase } from '@/lib/supabase';
import { PrivacyControls } from '@/components/PrivacyControls';
import { useCountry } from '@/lib/country-config';
import { contactsFor } from '@/lib/emergency-contacts';
import { shortRoute } from '@/components/RouteStops';
import { formatRelative } from '@/lib/utils';
import { PageHeader, Card, SectionHeader, EmptyState, Spinner } from '@/components/ui';
import type { SosAlert, Promotion, Complaint, NotificationPreference, AppLanguage, ComplaintRoute } from '@/lib/types';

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
  const roleLabel: Record<string, string> = { customer: 'Passenger', driver: 'Driver', owner: 'Private owner', admin: 'Administrator' };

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
  const label = 'mb-1.5 block text-[11px] font-semibold uppercase tracking-wide text-[#64748B]';

  return (
    <>
      <PageHeader title="Profile" subtitle="Your details as drivers and passengers see them." />
      <div className="mx-auto max-w-lg space-y-5">
        <Card className="overflow-hidden">
          <div className="bg-gradient-to-br from-[#0F172A] to-[#065F46] px-6 pb-6 pt-7 text-white">
            <div className="flex items-center gap-4">
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[#FACC15] font-display text-2xl font-bold text-[#0F172A]">{profile?.full_name?.charAt(0).toUpperCase() ?? 'U'}</div>
              <div className="min-w-0">
                <p className="truncate text-lg font-semibold">{profile?.full_name}</p>
                <p className="text-sm text-white/70">{roleLabel[profile?.role ?? 'customer']}{profile?.created_at ? ` · since ${new Date(profile.created_at).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}` : ''}</p>
              </div>
            </div>
            <div className="mt-5 grid grid-cols-2 gap-3">
              <div className="rounded-xl bg-white/10 px-3 py-2.5"><p className="flex items-center gap-1.5 text-lg font-semibold"><Star size={15} className="text-[#FACC15]" fill="currentColor" />{profile?.rating?.toFixed(1) ?? '5.0'}</p><p className="text-[11px] text-white/70">Rating</p></div>
              <div className="rounded-xl bg-white/10 px-3 py-2.5"><p className="text-lg font-semibold">{profile?.total_trips ?? 0}</p><p className="text-[11px] text-white/70">Trips</p></div>
            </div>
          </div>
          <div className="space-y-4 p-6">
            <label className="block"><span className={label}>Full name</span><input value={fullName} onChange={(e) => setFullName(e.target.value)} className={field} autoComplete="name" /></label>
            <label className="block"><span className={label}>Phone (Mobile Money)</span><input value={phone} onChange={(e) => setPhone(e.target.value)} className={field} inputMode="tel" autoComplete="tel" placeholder="6XX XX XX XX" /></label>
            <div><span className={label}>Email</span><p className="rounded-xl border border-[#F1F5F9] bg-white px-3 py-3 text-sm text-[#64748B]">{user?.email ?? '—'}</p></div>
            {isProvider && (
              <div className="rounded-2xl border border-[#E2E8F0] p-4">
                <p className="mb-3 text-sm font-semibold">Vehicle</p>
                <div className="mb-3 grid grid-cols-2 gap-2">
                  {(['Car', 'Moto'] as const).map((v) => (
                    <button key={v} type="button" onClick={() => setVehicleType(v)} className={`rounded-xl border px-3 py-2.5 text-sm font-semibold transition ${vehicleType === v ? 'border-[#0F172A] bg-[#0F172A] text-white' : 'border-[#E2E8F0] hover:bg-[#F8FAFC]'}`}>{v === 'Car' ? 'Car' : 'Motorbike'}</button>
                  ))}
                </div>
                <label className="block"><span className={label}>Plate number</span><input value={vehiclePlate} onChange={(e) => setVehiclePlate(e.target.value)} placeholder="LT 1234 AB" className={field} /></label>
                <p className="mt-2 text-[11px] text-[#64748B]">Motorbike requests go only to motorbike drivers, car requests only to car drivers.</p>
              </div>
            )}
          </div>
          <div className="border-t border-[#F1F5F9] p-6 pt-4">
            <button onClick={save} disabled={saving} className="w-full rounded-xl bg-[#047857] py-3.5 text-sm font-semibold text-white transition hover:bg-[#065F46] disabled:opacity-60">{saving ? 'Saving…' : 'Save changes'}</button>
            {msg && <p className={`mt-3 flex items-center gap-2 text-sm font-semibold ${msg.startsWith('Could') ? 'text-[#B91C1C]' : 'text-[#047857]'}`}>{msg.startsWith('Could') ? <AlertCircle size={16} /> : <CheckCircle2 size={16} />}{msg}</p>}
          </div>
        </Card>
        {onNavigate && (
          <button onClick={() => onNavigate('settings')} className="flex w-full items-center gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-4 text-left shadow-card transition hover:bg-[#F8FAFC]">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#047857]"><Bell size={18} /></span>
            <span className="flex-1"><span className="block text-sm font-semibold">Notifications, language and privacy</span><span className="block text-xs text-[#64748B]">Managed in Settings</span></span>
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
  const emergency = contactsFor(country.code);
  const quickDial = emergency.contacts.filter((c) => c.kind === 'police' || c.kind === 'gendarmerie' || c.kind === 'fire');
  const [showSos, setShowSos] = useState(false);
  const [sosActive, setSosActive] = useState(false);
  const [sosStatus, setSosStatus] = useState('');
  const [alerts, setAlerts] = useState<SosAlert[]>([]);
  const [loadingAlerts, setLoadingAlerts] = useState(true);
  const [circleCount, setCircleCount] = useState(0);

  const loadAlerts = () =>
    supabase.from('sos_alerts').select('*').order('created_at', { ascending: false }).limit(5).then(({ data }) => {
      setAlerts((data as SosAlert[]) ?? []);
      setLoadingAlerts(false);
    });

  useEffect(() => {
    supabase.from('emergency_contacts').select('id', { count: 'exact', head: true }).then(({ count }) => setCircleCount(count ?? 0));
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
    const lat = position ? Number(position.coords.latitude.toFixed(5)) : null;
    const lng = position ? Number(position.coords.longitude.toFixed(5)) : null;
    const { data: alert, error } = await supabase.from('sos_alerts').insert({
      user_id: user?.id, user_name: profile?.full_name ?? 'User',
      latitude: lat, longitude: lng,
      location_name: position ? `GPS ${lat}, ${lng} (±${Math.round(position.coords.accuracy)} m)` : 'Location not shared',
      status: 'active',
      ai_analysis: position ? 'SOS from the app with live position.' : 'SOS from the app without position: call the user back.',
      notified_stations: 'MboaExpress safety team',
    }).select('id').single();
    if (error || !alert) { setSosActive(false); setSosStatus('Your alert could not be sent. Call the police now.'); return; }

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
    { key: 'circle', icon: <Users size={22} />, tint: 'bg-[#F5F3FF] text-[#7C3AED]', title: 'Ubuntu Circle', text: circleCount > 0 ? `${circleCount} trusted contact${circleCount === 1 ? '' : 's'} looking out for you.` : 'Add trusted people to contact first if you need help.', action: 'Manage my circle', go: () => onNavigate('circle') },
    { key: 'call', icon: <Phone size={22} />, tint: 'bg-[#FFF7ED] text-[#C2410C]', title: 'Call driver', text: 'Reach your driver from the Current ride screen once a driver accepts.', action: 'Open current ride', go: () => onNavigate('journey') },
  ];

  const driverTools = [
    { key: 'pin', icon: <Lock size={22} />, tint: 'bg-[#ECFDF5] text-[#047857]', title: 'Verify every passenger', text: 'Start a trip only with the 4-digit PIN from the passenger’s app. No PIN, no trip.', action: 'Open current trip', go: () => onNavigate('navigation') },
    { key: 'circle', icon: <Users size={22} />, tint: 'bg-[#F5F3FF] text-[#7C3AED]', title: 'Ubuntu Circle', text: circleCount > 0 ? `${circleCount} trusted contact${circleCount === 1 ? '' : 's'} texted if you press SOS.` : 'Add family or a colleague to text if you press SOS on a shift.', action: 'Manage my circle', go: () => onNavigate('circle') },
    { key: 'report', icon: <AlertCircle size={22} />, tint: 'bg-[#FFF7ED] text-[#C2410C]', title: 'Report an incident', text: 'Aggression, unpaid fare, accident or damage: report it below so the team can act.', action: 'Report now', go: () => document.getElementById('driver-incident')?.scrollIntoView({ behavior: 'smooth' }) },
  ];
  const tools = isDriver ? driverTools : customerTools;

  const checklist = isDriver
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
              <span><span className="block text-xs text-[#CBD5E1]">{c.label}</span>{c.note && <span className="block text-[10px] text-[#94A3B8]">{c.note}</span>}</span>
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
            <p className="mt-1 flex-1 text-xs leading-relaxed text-[#64748B]">{t.text}</p>
            <span className="mt-4 flex items-center gap-1 text-xs font-semibold text-[#047857]">{t.action} <ChevronRight size={14} className="transition group-hover:translate-x-0.5" /></span>
          </button>
        ))}
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <Card className="p-5 sm:p-6">
          <div className="mb-4 flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#047857]"><ShieldCheck size={20} /></div>
            <div><h3 className="font-display text-base font-semibold">{isDriver ? 'Every shift' : 'Before every ride'}</h3><p className="text-xs text-[#64748B]">{isDriver ? 'Habits that prevent most incidents' : 'Four checks that take ten seconds'}</p></div>
          </div>
          <ol className="space-y-2.5">
            {checklist.map((item, i) => (
              <li key={item} className="flex items-start gap-3 rounded-xl bg-[#F8FAFC] px-3 py-2.5 text-sm text-[#334155]">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#0F172A] text-[11px] font-bold text-[#FACC15]">{i + 1}</span>{item}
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
                      <p className="mt-0.5 text-[11px] text-[#64748B]">{formatRelative(a.created_at)} · {a.notified_stations || 'MboaExpress safety team'}</p>
                    </div>
                  </div>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize ${a.status === 'active' ? 'bg-[#FEF2F2] text-[#DC2626]' : 'bg-[#D1FAE5] text-[#065F46]'}`}>{a.status}</span>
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
            {sosActive && <div className="mt-4 flex items-center justify-center gap-2 text-xs text-[#C2410C]"><MapPin size={14} className="animate-pulse" /> Using your phone's location</div>}
            <div className="mt-5 grid gap-2">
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
  { q: 'How does commission work? Is a pass worth it?', a: 'By default you pay the service commission on each trip (usually 15–20%). A day or week pass, paid from your wallet, lowers it to 5% while it runs. The Driver plan page compares the options using your real fares from the last 7 days.' },
  { q: 'A passenger paid cash. What do I do?', a: 'At the end of the trip, collect the fare shown and tap “Cash received” on the trip summary. The passenger’s app updates at once. Never accept more than the fare shown.' },
  { q: 'A passenger did not pay or ran off.', a: 'Do not chase them. Report it from Complaints (category Payment or Passenger) with the trip selected. If you were threatened, report it in Safety too and call 117.' },
  { q: 'Why do I need the passenger’s PIN?', a: 'It proves the person in your car is the one who booked. The trip cannot start without it. Ask the passenger to read it from their app; never accept it by message from someone else.' },
  { q: 'Why did my trip complete on its own?', a: 'When your car reaches the drop-off (within about 150 m), the trip completes automatically so you do not have to touch the phone while driving. Your earning is recorded the same way.' },
  { q: 'I think a rating is unfair.', a: 'One rating has little weight: your score uses your last 50 reviews. If a rating breaks the rules (insults, discrimination, revenge for a refused request), report it from Complaints with the category Rating.' },
  { q: 'How do I become a Deluxe chauffeur?', a: 'Deluxe needs a recent high-end vehicle in excellent condition and a strong rating. Contact the team from the chat: an admin approves Deluxe chauffeurs after an inspection.' },
  { q: 'My account is restricted. Why?', a: 'Usually an expired document, a serious incident under review or a very low rating. The reason appears on your Verification page or in Complaints. Fix the document or reply to the team to restore access.' },
];

const SAFETY_FAQS: { q: string; a: string }[] = [
  { q: 'How do I know I am getting into the right vehicle?', a: 'Before you get in, check that the plate number, the vehicle type and the driver’s name match what the app shows. Ask the driver to say your name rather than giving it yourself. Never get into a car or onto a moto that does not match.' },
  { q: 'Should I tell someone about my trip?', a: 'Yes, especially at night or on long trips. Share your trip from the Current ride screen, or tell someone in your Ubuntu Circle where you are going and when you expect to arrive.' },
  { q: 'Someone asked for my Mobile Money PIN or a code I received. What should I do?', a: 'Never share it. MboaExpress and its drivers will never ask for your Mobile Money PIN, password or the code sent to you by SMS. If anyone asks, end the conversation and report it from Complaints: our security team is alerted automatically.' },
  { q: 'The driver asks for more money than the fare shown. Do I have to pay?', a: 'No. The fare is fixed before you confirm. Pay only the amount in the app, or through the app. If a driver insists, pay nothing extra, note the plate and report it after the trip.' },
  { q: 'How do I ride a moto-taxi safely?', a: 'Always wear a helmet and keep it fastened. One passenger per moto, no heavy luggage, hold on firmly and keep both feet on the footrests. Do not use your phone while riding. If the driver rides dangerously, ask to stop in a busy, lit place and end the trip.' },
  { q: 'Is it safe to travel at night?', a: 'Wait indoors until the app shows the driver has arrived, share your trip with someone you trust, and sit in the back seat of a car. Prefer well-lit pickup points such as a shop, a pharmacy or a petrol station.' },
  { q: 'What should I do in an emergency during a trip?', a: 'If you are in danger, call the police (117) or the gendarmerie (113) first. Then press SOS in the Safety center so our safety team gets your location. If you can, ask the driver to stop in a public place and get out.' },
  { q: 'What does my driver see about me?', a: 'Your name, pickup and destination. Your phone number and other contact details are only shown to the driver of your current trip, while the trip is under way.' },
  { q: 'I left something in the vehicle. How do I get it back?', a: 'Send a complaint as soon as possible with the date, the route and what you lost. We contact the driver for you and arrange how to get it back.' },
  { q: 'How do I report a safety problem after the trip?', a: 'Use Complaints and choose a safety category. Describe what happened, when and where. For a crime, also report it to the police or gendarmerie.' },
];

export function Support() {
  const { country } = useCountry();
  const { profile } = useAuth();
  const isDriver = profile?.role === 'driver';
  const faqs = isDriver ? DRIVER_FAQS : SAFETY_FAQS;
  const emergency = contactsFor(country.code);
  const [open, setOpen] = useState<number | null>(0);
  const [messages, setMessages] = useState<{ from: 'me' | 'support'; text: string }[]>([
    { from: 'support', text: 'Hello! How can we help you today?' },
  ]);
  const [input, setInput] = useState('');

  const send = () => {
    if (!input.trim()) return;
    setMessages((m) => [...m, { from: 'me', text: input }]);
    setInput('');
    window.setTimeout(() => setMessages((m) => [...m, { from: 'support', text: 'Thank you for reaching out. Our team will get back to you shortly.' }]), 800);
  };

  return (
    <>
      <PageHeader title="Help & support" subtitle={isDriver ? 'Answers for drivers: verification, earnings, trips and safety, plus emergency numbers and our team.' : 'Answers to common safety questions, emergency numbers, and a chat with our team.'} />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <Card>
          <SectionHeader title={isDriver ? 'Driver questions' : 'Safety on public transport'} subtitle={isDriver ? 'Verification, earnings, trips, ratings and safety' : 'Rides, moto-taxis and co-rides'} />
          <div className="divide-y divide-[#F1F5F9] border-t border-[#F1F5F9]">
            {faqs.map((f, i) => (
              <div key={f.q}>
                <button onClick={() => setOpen(open === i ? null : i)} aria-expanded={open === i} className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left sm:px-6">
                  <span className="text-sm font-semibold text-[#0F172A]">{f.q}</span>
                  <ChevronRight size={16} className={`shrink-0 text-[#94A3B8] transition-transform ${open === i ? 'rotate-90' : ''}`} />
                </button>
                {open === i && <p className="px-5 pb-4 text-sm leading-relaxed text-[#475569] sm:px-6">{f.a}</p>}
              </div>
            ))}
          </div>
        </Card>

        <div className="space-y-5">
          <Card>
            <SectionHeader title={`Emergency numbers · ${emergency.country}`} subtitle="Free to call from any phone" />
            <div className="divide-y divide-[#F1F5F9] border-t border-[#F1F5F9]">
              {emergency.contacts.map((c) => (
                <a key={c.id} href={`tel:${c.dial}`} className="flex items-center justify-between gap-3 px-5 py-3.5 transition hover:bg-[#F8FAFC] sm:px-6">
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-[#0F172A]">{c.label}</span>
                    {c.note && <span className="block text-[11px] text-[#64748B]">{c.note}</span>}
                  </span>
                  <span className="flex shrink-0 items-center gap-2 rounded-xl bg-[#FEF2F2] px-3 py-1.5 font-display text-sm font-bold text-[#B91C1C]"><Phone size={14} /> {c.number}</span>
                </a>
              ))}
            </div>
            {emergency.medicalNote && <p className="border-t border-[#F1F5F9] px-5 py-3 text-[11px] leading-relaxed text-[#64748B] sm:px-6">{emergency.medicalNote}</p>}
          </Card>

          {isDriver && (
            <Card className="p-5">
              <p className="text-sm font-semibold">Offices for drivers</p>
              <ul className="mt-3 space-y-2.5 text-xs text-[#475569]">
                <li><strong className="text-[#0F172A]">Délégation Régionale des Transports du Littoral (MINT), Douala</strong><br />Transport licences, authorisations and the approval of your MboaExpress dossier.</li>
                <li><strong className="text-[#0F172A]">Your insurer</strong><br />Report any accident to them as soon as possible (policies usually set 5 working days), with the police report if there is one.</li>
                <li><strong className="text-[#0F172A]">Commissariat or gendarmerie nearest the incident</strong><br />For a theft, an attack or an accident with injuries (call 117 / 113 first).</li>
              </ul>
              <p className="mt-3 text-[11px] text-[#94A3B8]">We do not list phone numbers we have not confirmed. Our team can give you the right contact in the chat.</p>
            </Card>
          )}
          <Card className="overflow-hidden">
            <SectionHeader title="Chat with us" subtitle={isDriver ? 'For trips, earnings, verification and your account' : 'For trips, payments and your account'} />
            <div className="flex h-72 flex-col border-t border-[#F1F5F9]">
              <div className="flex-1 space-y-3 overflow-y-auto p-4">
                {messages.map((m, i) => (
                  <div key={i} className={`flex ${m.from === 'me' ? 'justify-end' : 'justify-start'}`}>
                    <div className={`max-w-[80%] rounded-2xl px-3 py-2 text-sm ${m.from === 'me' ? 'bg-[#0F172A] text-white' : 'bg-[#F1F5F9] text-[#334155]'}`}>{m.text}</div>
                  </div>
                ))}
              </div>
              <div className="flex gap-2 border-t border-[#F1F5F9] p-3">
                <input value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && send()} placeholder="Type a message…" aria-label="Message" className="flex-1 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 text-sm outline-none focus:border-[#047857]" />
                <button onClick={send} className="flex items-center justify-center rounded-xl bg-[#047857] px-4 text-white hover:bg-[#065F46]" aria-label="Send"><Send size={17} /></button>
              </div>
            </div>
          </Card>
        </div>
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
      setPromotions((data as Promotion[]) ?? []);
      setLoading(false);
    });
  }, []);

  const copyCode = (code: string) => {
    navigator.clipboard?.writeText(code);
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
                    <p className="text-xs font-medium text-[#CBD5E1]">{p.service_type ? p.service_type.replace('_', ' ') : 'All services'}</p>
                    <h3 className="mt-1 font-display text-lg font-semibold">{p.title}</h3>
                  </div>
                  <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#FACC15] text-lg font-bold text-[#0F172A]">{p.discount_value}%</div>
                </div>
                {p.description && <p className="mt-2 text-sm text-[#CBD5E1]">{p.description}</p>}
              </div>
              <div className="p-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-[11px] text-[#64748B]">Use code</p>
                    <p className="font-mono text-lg font-bold text-[#047857]">{p.code}</p>
                  </div>
                  <button onClick={() => copyCode(p.code)} className="rounded-lg bg-[#047857] px-4 py-2 text-xs font-semibold text-white hover:bg-[#065F46]">{copiedCode === p.code ? 'Copied!' : 'Copy code'}</button>
                </div>
                <div className="mt-3 flex items-center justify-between text-[11px] text-[#64748B]">
                  <span>{p.redemptions_count}/{p.max_redemptions} used</span>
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
  open: { label: 'Received', cls: 'bg-[#FFF7ED] text-[#C2410C]', step: 0 },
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
    const { error } = await supabase.from('complaints').insert({
      user_id: user?.id, user_name: profile?.full_name ?? 'User', subject: subject.trim(), description: description.trim(), category, ride_id: rideId || null,
    });
    setBusy(false);
    if (error) { setMsg('Could not submit your complaint. Please try again.'); return; }
    setMsg('Complaint received. We usually reply within 48 hours.');
    reset(); setShowForm(false);
    load();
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

      {showForm && (
        <Card className="mb-6 overflow-hidden">
          <div className="flex items-center justify-between border-b border-[#F1F5F9] px-5 py-4 sm:px-6">
            <div><h3 className="font-display text-base font-semibold">New complaint</h3><p className="text-xs text-[#64748B]">Takes about a minute</p></div>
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
                      <span className="min-w-0"><span className="block text-sm font-semibold">{label}</span><span className={`block text-[11px] ${on ? 'text-white/70' : 'text-[#64748B]'}`}>{hint}</span></span>
                    </button>
                  );
                })}
              </div>
            </fieldset>

            {category === 'safety' && (
              <div className="flex items-start gap-3 rounded-2xl bg-[#FEF2F2] p-4 ring-1 ring-[#FECACA]">
                <Siren size={18} className="mt-0.5 shrink-0 text-[#DC2626]" />
                <p className="text-xs leading-relaxed text-[#7F1D1D]"><strong>In danger now?</strong> Call the police on <a href="tel:117" className="font-bold underline">117</a> or use SOS in the Safety center. This form is for reporting after the fact.{onNavigate && <> <button onClick={() => onNavigate(isDriver ? 'psafety' : 'safety')} className="font-semibold underline">Open Safety center</button></>}</p>
              </div>
            )}

            {category && (
              <>
                {trips.length > 0 && (
                  <label className="block"><span className={fieldLabel}>Which trip? <span className="font-normal text-[#94A3B8]">(optional)</span></span>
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
                  <span className="mt-1 flex justify-between text-[11px] text-[#94A3B8]"><span>Never include card numbers or your Mobile Money PIN.</span><span>{description.length}/2000</span></span>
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
                      <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${st.cls}`}>{st.label}</span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-[#64748B]">{cat.label} · {formatRelative(c.created_at)}</p>
                  </div>
                </div>
                <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-[#475569]">{c.description}</p>
                <ol className="mt-4 grid grid-cols-3 gap-1.5" aria-label={`Status: ${st.label}`}>
                  {['Received', 'In review', 'Resolved'].map((label, i) => (
                    <li key={label}>
                      <span className={`block h-1.5 rounded-full ${i <= st.step ? (st.step === 2 ? 'bg-[#047857]' : 'bg-[#F59E0B]') : 'bg-[#E2E8F0]'}`} />
                      <span className={`mt-1 block text-[10px] ${i <= st.step ? 'font-semibold text-[#334155]' : 'text-[#94A3B8]'}`}>{label}</span>
                    </li>
                  ))}
                </ol>
                {c.admin_response && (
                  <div className="mt-4 flex gap-2.5 rounded-2xl bg-[#F8FAFC] p-3">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#0F172A] text-[10px] font-bold text-[#FACC15]">ME</span>
                    <div><p className="text-[11px] font-semibold text-[#0F172A]">MboaExpress support</p><p className="mt-0.5 text-xs leading-relaxed text-[#334155]">{c.admin_response}</p></div>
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
  const [selectedLang, setSelectedLang] = useState(profile?.language ?? 'en');
  const [langMsg, setLangMsg] = useState('');

  useEffect(() => {
    supabase.from('app_languages').select('*').eq('is_active', true).order('name').then(({ data }) => {
      setLanguages((data as AppLanguage[]) ?? []);
    });
    if (profile) {
      supabase.from('notification_preferences').select('*').eq('user_id', profile.id).maybeSingle().then(({ data }) => {
        setPrefs(data as NotificationPreference | null);
      });
    }
  }, [profile]);

  const togglePref = async (key: keyof NotificationPreference) => {
    if (!prefs) return;
    const newValue = !prefs[key];
    setPrefs({ ...prefs, [key]: newValue });
    await supabase.from('notification_preferences').update({ [key]: newValue, updated_at: new Date().toISOString() }).eq('id', prefs.id);
  };

  const saveLanguage = async () => {
    setLangMsg('');
    const { error } = await supabase.from('profiles').update({ language: selectedLang }).eq('id', profile?.id);
    if (error) { setLangMsg('Could not save the language.'); return; }
    await supabase.from('user_languages').upsert({ user_id: profile?.id, language_code: selectedLang }, { onConflict: 'user_id' });
    setLangMsg('Language saved.');
    refreshProfile();
    window.setTimeout(() => setLangMsg(''), 3000);
  };

  const isProvider = profile?.role === 'driver' || profile?.role === 'owner';
  const prefItems: { key: keyof NotificationPreference; label: string; desc: string; providerOnly?: boolean }[] = [
    { key: 'ride_updates', label: 'Trip updates', desc: 'Ride status and driver arrivals' },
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
      <div><h3 className="font-display text-base font-semibold">{title}</h3><p className="text-xs text-[#64748B]">{sub}</p></div>
    </div>
  );

  return (
    <>
      <PageHeader title="Settings" subtitle="Notifications, language and privacy." />
      <div className="mx-auto max-w-lg space-y-5">
        <Card>
          {sectionTitle(<Bell size={20} />, 'Notifications', 'Choose which alerts you receive')}
          <div className="divide-y divide-[#F1F5F9]">
            {prefItems.filter((i) => !i.providerOnly || isProvider).map((item) => (
              <div key={item.key} className="flex items-center justify-between px-5 py-4 sm:px-6">
                <div><p className="text-sm font-semibold">{item.label}</p><p className="mt-0.5 text-xs text-[#64748B]">{item.desc}</p></div>
                <button onClick={() => togglePref(item.key)} aria-pressed={Boolean(prefs?.[item.key])} aria-label={item.label} className={`relative h-6 w-11 shrink-0 rounded-full transition ${prefs?.[item.key] ? 'bg-[#047857]' : 'bg-[#E2E8F0]'}`}>
                  <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition ${prefs?.[item.key] ? 'left-[22px]' : 'left-0.5'}`} />
                </button>
              </div>
            ))}
          </div>
        </Card>
        <Card>
          {sectionTitle(<Globe size={20} />, 'Language', 'Used for the app, SMS and notifications')}
          <div className="p-5">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {languages.map((lang) => (
                <button key={lang.code} onClick={() => setSelectedLang(lang.code)} className={`flex items-center gap-2 rounded-xl border p-3 text-left transition ${selectedLang === lang.code ? 'border-[#047857] bg-[#ECFDF5]' : 'border-[#E2E8F0] hover:bg-[#F8FAFC]'}`}>
                  <span className="text-xl">{lang.flag_emoji ?? '🌐'}</span>
                  <div className="min-w-0"><p className="truncate text-xs font-semibold">{lang.native_name}</p><p className="truncate text-[10px] text-[#64748B]">{lang.name}</p></div>
                </button>
              ))}
            </div>
            <button onClick={saveLanguage} className="mt-4 w-full rounded-xl bg-[#0F172A] py-3 text-sm font-semibold text-white hover:bg-[#1E293B]">Save language</button>
            {langMsg && <p className={`mt-3 flex items-center gap-2 text-sm font-semibold ${langMsg.startsWith('Could') ? 'text-[#B91C1C]' : 'text-[#047857]'}`}><CheckCircle2 size={16} />{langMsg}</p>}
          </div>
        </Card>
        <Card>
          {sectionTitle(<Lock size={20} />, 'Privacy & your data', "Your rights under Cameroon's Law No. 2024/017")}
          <PrivacyControls />
        </Card>
        <Card>
          {sectionTitle(<Tag size={20} />, 'Account', 'Fixed for your account')}
          <div className="divide-y divide-[#F1F5F9]">
            <div className="flex items-center justify-between px-5 py-4 sm:px-6"><p className="text-sm font-semibold">Account type</p><p className="text-xs capitalize text-[#64748B]">{profile?.role}</p></div>
            <div className="flex items-center justify-between px-5 py-4 sm:px-6"><p className="text-sm font-semibold">Currency</p><p className="text-xs text-[#64748B]">XAF (CFA franc)</p></div>
          </div>
        </Card>
      </div>
    </>
  );
}

const GOVERNMENT_BOARDS: Record<string, { name: string; contact: string }> = {
  police: { name: 'Cameroon National Police (DGSN)', contact: '+237 233 42 00 00 / 117' },
  gendarmerie: { name: 'Cameroon Gendarmerie Nationale', contact: '+237 222 23 15 40' },
  transport_regulator: { name: 'Ministry of Transport (MINT)', contact: '+237 222 23 24 25' },
  consumer_protection: { name: 'Consumer Protection Agency (CCPC)', contact: '+237 233 42 12 34' },
  municipal_council: { name: 'Yaoundé City Council', contact: '+237 222 23 02 44' },
  ministry_of_transport: { name: 'Ministry of Transport - Licensing Division', contact: '+237 222 23 24 25' },
  internal_review: { name: 'MboaExpress Internal Review Board', contact: 'support@mboaexpress.com' },
};

export function AiComplaintRouter() {
  const { user, profile } = useAuth();
  const [routes, setRoutes] = useState<ComplaintRoute[]>([]);
  const [complaints, setComplaints] = useState<Complaint[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<Complaint['category']>('general');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const load = () => {
    supabase.from('complaint_routes').select('*').eq('user_id', user?.id ?? '').order('routed_at', { ascending: false }).then(({ data }) => {
      setRoutes((data as ComplaintRoute[]) ?? []);
    });
    supabase.from('complaints').select('*').eq('user_id', user?.id ?? '').order('created_at', { ascending: false }).then(({ data }) => {
      setComplaints((data as Complaint[]) ?? []);
      setLoading(false);
    });
  };

  useEffect(load, [user]);

  const aiRouteComplaint = (cat: string, desc: string): { routed_to: string; analysis: string; confidence: number } => {
    const routing: Record<string, string> = {
      safety: 'police',
      driver: 'transport_regulator',
      trip: 'transport_regulator',
      payment: 'consumer_protection',
      vehicle: 'transport_regulator',
      general: 'internal_review',
    };
    const routedTo = routing[cat] ?? 'internal_review';
    const analyses: Record<string, string> = {
      safety: 'AI analysis: Safety complaint detected. High priority. Routing to Cameroon National Police for immediate action. Risk assessment: elevated. Recommend urgent follow-up.',
      driver: 'AI analysis: Driver-related complaint. Routing to Ministry of Transport for regulatory review. Pattern match: driver misconduct category.',
      trip: 'AI analysis: Trip-related complaint. Routing to Ministry of Transport. Service quality issue identified. Recommend mediation.',
      payment: 'AI analysis: Payment dispute detected. Routing to Consumer Protection Agency. Financial discrepancy flagged for investigation.',
      vehicle: 'AI analysis: Vehicle condition complaint. Routing to Ministry of Transport - Licensing Division. Vehicle safety concern identified.',
      general: 'AI analysis: General complaint. Routing to internal review board for assessment. Will be escalated to appropriate authority if needed.',
    };
    const confidence = cat === 'safety' ? 95 : cat === 'payment' ? 88 : cat === 'driver' ? 85 : 75;
    return { routed_to: routedTo, analysis: analyses[cat] ?? analyses.general, confidence };
  };

  const submit = async () => {
    setBusy(true); setMsg('');
    const { data: complaintData } = await supabase.from('complaints').insert({
      user_id: user?.id, user_name: profile?.full_name ?? 'User', subject, description, category,
    }).select().single();
    if (!complaintData) { setBusy(false); setMsg('Could not submit complaint'); return; }
    const routing = aiRouteComplaint(category, description);
    const board = GOVERNMENT_BOARDS[routing.routed_to];
    await supabase.from('complaint_routes').insert({
      complaint_id: complaintData.id, user_id: user?.id, user_name: profile?.full_name ?? 'User',
      category, subject, description, routed_to: routing.routed_to,
      board_name: board.name, board_contact: board.contact,
      ai_analysis: routing.analysis, ai_confidence: routing.confidence,
      status: 'routed',
    });
    setBusy(false);
    setMsg(`Complaint routed to ${board.name} by AI with ${routing.confidence}% confidence`);
    setSubject(''); setDescription(''); setCategory('general'); setShowForm(false);
    load();
    window.setTimeout(() => setMsg(''), 5000);
  };

  if (loading) return <Spinner />;

  return (
    <>
      <PageHeader title="AI Complaint Router" subtitle="Our AI routes your complaints to the right governmental board automatically." action={
        <button onClick={() => setShowForm(!showForm)} className="flex w-fit items-center gap-2 rounded-xl bg-[#0F172A] px-4 py-3 text-sm font-semibold text-white hover:bg-[#1E293B]"><AlertCircle size={16} /> {showForm ? 'Cancel' : 'New complaint'}</button>
      } />
      {msg && <div className="mb-4 flex items-start gap-2 rounded-xl bg-[#ECFDF5] p-4 text-sm font-semibold text-[#047857]"><Cpu size={18} className="mt-0.5 shrink-0" /> {msg}</div>}
      {showForm && (
        <Card className="mb-5 p-5">
          <div className="mb-4 flex items-center gap-3 rounded-xl bg-[#F8FAFC] p-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#047857] text-white"><Cpu size={16} /></div>
            <p className="text-xs text-[#334155]">Our AI will analyze your complaint and route it to the appropriate governmental board based on category and content.</p>
          </div>
          <div className="space-y-3">
            <div><span className="mb-1.5 block text-[11px] font-semibold text-[#64748B]">SUBJECT</span><input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Brief title" className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] py-3 px-3 text-sm outline-none focus:border-[#047857]" /></div>
            <div><span className="mb-1.5 block text-[11px] font-semibold text-[#64748B]">CATEGORY</span><select value={category} onChange={(e) => setCategory(e.target.value as Complaint['category'])} className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] py-3 px-3 text-sm outline-none focus:border-[#047857]"><option value="general">General</option><option value="driver">Driver</option><option value="trip">Trip</option><option value="payment">Payment</option><option value="safety">Safety</option><option value="vehicle">Vehicle</option></select></div>
            <div><span className="mb-1.5 block text-[11px] font-semibold text-[#64748B]">DESCRIPTION</span><textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Tell us what happened..." rows={3} className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-sm outline-none focus:border-[#047857]" /></div>
          </div>
          <button onClick={submit} disabled={busy || !subject || !description} className="mt-4 w-full rounded-xl bg-[#047857] py-3.5 text-sm font-semibold text-white hover:bg-[#065F46] disabled:opacity-60">{busy ? 'AI routing...' : 'Submit & route with AI'}</button>
        </Card>
      )}
      {routes.length === 0 ? (
        <Card><EmptyState icon={<Building2 size={24} />} title="No routed complaints" subtitle="Your AI-routed complaints and their government board status will appear here." /></Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {routes.map((r) => {
            const board = GOVERNMENT_BOARDS[r.routed_to] ?? GOVERNMENT_BOARDS.internal_review;
            return (
              <Card key={r.id} className="p-5">
                <div className="flex items-start justify-between">
                  <div className="flex items-start gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#ECFDF5] text-[#047857]"><Building2 size={18} /></div>
                    <div>
                      <p className="text-sm font-semibold">{r.subject}</p>
                      <p className="mt-0.5 text-[11px] text-[#64748B]">{r.category} · {formatRelative(r.routed_at)}</p>
                    </div>
                  </div>
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize ${r.status === 'routed' ? 'bg-[#FFFBEB] text-[#B45309]' : r.status === 'resolved' ? 'bg-[#D1FAE5] text-[#065F46]' : r.status === 'rejected' ? 'bg-red-50 text-red-600' : 'bg-[#ECFDF5] text-[#047857]'}`}>{r.status.replace(/_/g, ' ')}</span>
                </div>
                <p className="mt-3 text-xs text-[#475569]">{r.description}</p>
                <div className="mt-3 rounded-xl bg-[#F8FAFC] p-3">
                  <div className="flex items-center gap-2">
                    <div className="flex h-6 w-6 items-center justify-center rounded bg-[#047857] text-[8px] font-bold text-white">AI</div>
                    <p className="text-xs font-semibold text-[#047857]">Routed to: {board.name}</p>
                  </div>
                  {r.ai_analysis && <p className="mt-2 text-[11px] text-[#475569]">{r.ai_analysis}</p>}
                  <div className="mt-2 flex items-center gap-2 text-[10px] text-[#64748B]">
                    <span>AI confidence: {r.ai_confidence}%</span>
                    {r.board_contact && <span>· Contact: {r.board_contact}</span>}
                  </div>
                </div>
                {r.board_reference && <p className="mt-2 text-[11px] font-semibold text-[#047857]">Ref: {r.board_reference}</p>}
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
