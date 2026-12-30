// Terms of use and privacy policy, readable before sign-up and from Settings,
// plus a gate that asks signed-in users to accept a new version.
import { useEffect, useState } from 'react';
import { FileText, Loader2, Lock, ShieldCheck, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { PRIVACY_NOTICE_VERSION, useAuth } from '@/lib/auth';
import { LEGAL, legalFor, legalText, noticeVersion } from '@/lib/legal-countries';
import { countryName, say } from '@/lib/place';
import { CONTACT_EMAIL } from '@/lib/contact';
import { useCountry } from '@/lib/country-config';

export type LegalDoc = 'terms' | 'privacy';

interface Section { h: string; p: string[] }

export const TERMS: Section[] = [
  { h: '1. Who we are', p: ['MboaExpress is a platform that connects passengers with independent drivers for rides, carpools, airport and intercity trips, private drivers, Deluxe chauffeurs and deliveries; runs errands (market baskets, gas and water, moving); and lets partner businesses (shops, restaurants, bars, pharmacies) sell for delivery by MboaExpress couriers, starting in Douala, Cameroon.', 'These terms form a contract between you and MboaExpress when you create an account or use the service. If you do not accept them, do not use the service.'] },
  { h: '2. Your account', p: ['You must be at least 18 years old and give accurate information (name, phone number, email). One person, one personal account; a business uses its own Business account.', 'Keep your password and codes secret. Turn on two-step verification in Settings. You are responsible for activity on your account until you tell us it was compromised.', 'Never share your Mobile Money PIN, card details or SMS codes with anyone, including drivers or people claiming to be MboaExpress staff.'] },
  { h: '3. Booking and fares', p: ['The fare is shown before you confirm and is fixed for the route chosen. At busy times it can be higher: the increase is shown before you confirm and never exceeds the maximum set by the competent authorities; without such a maximum there is no increase. The fare does not change afterwards, except for waiting time, stops or route changes you ask for, which are shown in the app.', 'A trip starts only when the passenger gives the driver their trip PIN. Cancelling is free until a driver accepts, for a few minutes after that, and whenever the driver is late, does not come towards you or asks you to cancel. Once the driver is well on the way, a fee based on the distance already driven may be kept from a ride paid in advance; it is shown before you confirm. The driver then waits for the free time shown in the app, and must call or write to you before leaving. If you do not come, or cancel after the free time, a fee shown when you book may be kept from a ride paid in advance; it goes entirely to the driver and the rest returns to your wallet. After several missed rides, cash is not accepted for 30 days. You can contest a fee with a complaint; a person decides.', 'Promotions have their own conditions (validity, number of uses, services) shown with the code.'] },
  { h: '4. Payments', p: ['You can pay with MTN Mobile Money, Orange Money, your MboaExpress Wallet, cash, or for wallet top-ups a Visa or Mastercard card. Payments are processed by licensed payment partners; card details are entered on their secure page and never stored by MboaExpress. Cards also work from abroad for top-ups and gifts.', 'Your wallet balance changes only through a confirmed transaction. Refunds owed to you are credited to your wallet unless the law requires another method.', 'Tips are optional and go 100% to the driver.', "You can also send the fare straight to your driver on their own mobile money: that money does not pass through MboaExpress, and we cannot refund it ourselves. The driver sees the amount and the transaction number you type; you see the driver's number and the name on the account."] },
  { h: '5. Drivers', p: ['Drivers are independent providers. Before taking trips they must pass identity, licence, vehicle, insurance and safety checks, and the vehicle file is submitted to the competent transport authority for approval.', 'On cash trips the driver keeps the cash; the commission and the tax are taken from the driver’s wallet. Over the limit shown in the wallet, cash trips pause until it is topped up.', 'Trips given back or cancelled after acceptance are counted, with the reason and whether the driver is later at the destination (up to 90 minutes, from the position already shared while online). It serves only to find trips done outside the app, is kept 12 months, and never closes an account by itself: a person contacts the driver first.', 'A driver who gives a trip back without a good reason, after the first minutes, may pay a fee shown before confirming; it goes entirely to the passenger. Any fee can be contested with a complaint, and a person decides.', 'Drivers pay a commission per trip, or buy a day or week pass that lowers it, as shown on the Driver plan page. Drivers who complete many trips with good ratings and few cancellations reach a loyalty tier (Silver, Gold, Platinum) that lowers the commission; the conditions and the tier reached are shown on that page. A recent photo of the driver is required. Earnings, commissions and passes are recorded in the driver’s statement.', 'Accounts may be restricted or suspended for expired documents, serious safety incidents, fraud, or repeated low ratings, after review by a person. The driver is told why and can reply.'] },
  { h: '6. Errands and shop orders', p: ['For an errand or a shop order, the estimate is held from your wallet when you order. For a market basket you approve the real prices (with photos) before paying; only the real total is charged and the rest comes back. Shop orders are priced by the shop. The courier hands over the order only with your 4-digit delivery code.', 'Products marked 18+ (alcohol, tobacco) are sold only to adults: you confirm your age when ordering and the courier checks an ID at the door, and does not hand them over otherwise. Prescription medicines are not sold through the app.'] },
  { h: '7. Partner businesses', p: ['Businesses sell through a Business account, which runs the shop only (no rides or errands). Each partner signs a partnership contract in the app that sets its commission, payouts and obligations (quality and hygiene, data protection, the rules for its kind of business). The partner is responsible for the products it sells; MboaExpress for delivery from collection to hand-over.'] },
  { h: '8. Wallet and gifts', p: ['You can top up the wallet of someone else with a Cameroonian number, from your wallet, by mobile money or by card, including from abroad. Wallet credit pays rides, errands, shop orders and tips in MboaExpress; customers cannot withdraw it as cash. A passenger can also ask a relative to pay for a ride with a link: the money is credited to the passenger’s wallet for that ride and stays there if the ride is cancelled. A gift to a number with no account waits for that person to sign up and returns to the sender after 90 days if unclaimed.', 'Wallet top-ups and gifts of credit are not open yet for people in Europe. They can still pay for a ride for a relative by card, and use a balance they already hold.', 'After each completed trip or delivered order we can email you a summary as a backup and give you a summary page link. You can turn the emails off in Settings.'] },
  { h: '9. Safety and conduct', p: ['Respect the law, the driver or passenger, and the vehicle. Violence, harassment, discrimination, weapons, illegal goods and driving under the influence are forbidden and lead to account closure and, where needed, a report to the police or gendarmerie.', 'In an emergency call the police (117) or the gendarmerie (113) first, then use SOS in the Safety center.', 'Moto passengers must wear the helmet provided.'] },
  { h: '10. Complaints and disputes', p: ['Report a problem from the Complaints page. An AI assistant helps sort complaints by topic and urgency; a person always reviews and decides. We usually reply within 48 hours, sooner for safety.', 'You keep all your rights under Cameroon’s consumer protection law (Law No. 2011/012). If we cannot settle a dispute amicably, the competent courts of Douala have jurisdiction, unless the law gives you another choice.'] },
  { h: '11. Liability', p: ['We do our best to keep the service available and accurate, but maps, traffic and network coverage can fail. We are not liable for indirect losses. Nothing in these terms limits liability that the law does not allow to be limited, including for death or personal injury caused by negligence.'] },
  { h: '12. Changes and closing your account', p: ['We may update these terms; we will tell you in the app and ask you to accept important changes before you continue. You can close your account at any time from Settings; some records are kept as explained in the privacy policy.'] },
];

export const PRIVACY: Section[] = [
  { h: '1. Our commitment', p: ['We process personal data in line with Cameroon’s Law No. 2024/017 on the protection of personal data, Law No. 2010/012 on cybersecurity and cybercrime, and Law No. 2010/021 on electronic commerce. We collect only what we need, keep it only as long as needed, and protect it.'] },
  { h: '2. What we collect', p: ['Phone notifications, only if you switch them on: an address given by your browser, kept until you switch them off or sign out. Messages are encrypted and pass through your browser’s service (Google, Apple, Mozilla or Microsoft).', 'Account: name, phone, email, account type, country. Trips: pickup, destination, route, times, fare, rating, messages with your driver or passenger. Location: while you book, ride or drive (drivers: while online). Payments: method, amount, reference and status (never your card number or PIN). Drivers and private owners: identity, licence, vehicle, insurance, and a portrait photo. The portrait is an ordinary photo looked at by a person: we do not use face recognition on it. Birthday, only if you give it: the day and the month, never the year, for a gift once a year; you can remove it at any time. Passengers who ask a relative to pay: the link shows their first name, the areas of the trip and the price. Support: complaints, chat messages and survey answers. Security: device and sign-in events used to protect accounts. For each device you use: a random ID made by the app (stored only as a code that cannot be reversed, never your phone’s serial number, IMEI or advertising ID), the type of device and browser, and an approximate area of about 10 km when you have already allowed location. We do not store your IP address for this. You can see and sign out your devices in Settings › Your devices; unused devices are deleted after 180 days. Our security team can block a device used for fraud or account theft.', 'Bus lines: when a driver runs a bus line, the position of the bus and the seats left are shown to passengers, never the driver’s name. The last position only is kept, it is erased when the line ends, and the record of the run is deleted after 90 days.'] },
  { h: '2b. Errands, shops, businesses and gifts', p: ['Errands and shop orders: items, prices, receipt and delivery photos, delivery address, the recipient’s name and phone when you order for someone else (they receive SMS with the code and a tracking link). Partner businesses: business name, address, contact person, trade register and tax numbers, licences needed for the activity (for example a drinks licence or a pharmacist’s registration), products, orders, balance and payouts, and the contract with its acceptance record (name, title, typed signature, time and browser). Gifts: the sender, the recipient’s phone and name, the amount and message. Summary emails: your email address and the summary sent, kept 90 days in our send log. If you choose "Rate later", we email you a link to the questions; it works once, for 14 days. Diaspora parcels: when a partner freight forwarder registers a parcel for you, it gives us your name, phone, delivery address, the contents, weight, value and duties; we text you the amount to pay, a tracking link and your 4-digit code. The forwarder sees your name, phone and address to hand the parcel over; the courier sees them only once they accept the delivery. The tracking page never shows your phone or your code.'] },
  { h: '2c. Carpool, loved ones and cancellations', p: ['Carpool: your first name and phone number are shown to the driver, and the driver’s number and plate to you, from the booking until six hours after departure; the trip is deleted after 12 months. Older people: only the help you tick, never an illness. Teenagers from 13 to 17: only the fact that a teenager travels, with the agreement of a parent or guardian; we do not ask for the age. The driver sees both after accepting only, and they are erased 30 days after the trip. Cancellations: how far the driver was from the pickup when setting off, as a distance, kept 30 days to decide who pays a fee.'] },
  { h: '3. Why we use it', p: ['To provide trips and payments (contract); to keep people safe and prevent fraud (legitimate interest and legal duty); to meet tax and accounting rules (legal duty); to improve the service from anonymous survey and usage statistics; and, only with your consent, for marketing and for sharing your trip with trusted contacts. You can change these choices in Settings › Privacy.'] },
  { h: '4. AI assistants', p: ['Some features use an AI assistant: sorting complaints, the support chat robot, checking vehicle photos, summarising surveys, reading shopping lists, voice notes and photos for errands, estimating a move from a video, and drafting partner contracts (always reviewed and approved by our team). They suggest; a person decides anything that affects you (for example a refund, a suspension or a report to an authority). Names are not sent to the survey assistant and phone numbers are masked.'] },
  { h: '5. Who sees it', p: ['If you press SOS, your name, phone, position and trip go to our safety team, and your first name, position and trip to your trusted contacts. A nearby police station gets them only if it has agreed in writing to receive our alerts. Your position is followed until you say you are safe, our team closes the alert, or 12 hours pass.', 'Your driver or passenger sees only what the trip needs, and contact details only during the trip. The driver’s photo is shown to the customers of a trip, from acceptance until a day after it ends. A partner business sees what it needs to prepare your order, and may not use it for its own marketing. Couriers see the delivery address and the recipient’s first name (for a parcel, also the phone, once they accept it). A summary page shows first names only, never phone numbers, to anyone you give the link to (it expires after a year). Payment partners receive what they need to process a payment. Transport authorities receive driver verification files. The police or courts receive data only when the law requires it. We do not sell personal data.'] },
  { h: '6. How long we keep it', p: ['Payment and accounting records: 10 years (OHADA accounting rules). Messages about a trip or a delivery: 180 days; our team can read them only for an open complaint about that trip, and each reading is recorded. Trip records: shown in your history, moved to Archives after 180 days; the exact points of a trip are erased 90 days after it. Survey answers: 2 years. Security logs: as long as needed to investigate, then deleted. When you close your account, other data is deleted or anonymised unless the law requires us to keep it.'] },
  { h: '7. Your rights', p: ['You can access, correct, download, or ask us to delete your data, object to some uses, and withdraw consent at any time, from Settings › Privacy or by writing to our team from Help & support. You can also complain to Cameroon’s personal data protection authority.'] },
  { h: '8. Security', p: ['Data is encrypted in transit, access is limited by role, sensitive actions are logged, and accounts can use two-step verification. To keep working during power cuts and network loss, the app keeps a small copy of a few essentials on your phone only: your current trip PIN and driver, recent delivery codes, your emergency contacts (to send SOS by SMS) and actions waiting to be sent. Each item expires on its own (12 hours to 7 days) and all of it is erased when you sign out. Without network, SOS opens your phone’s messaging app; nothing is sent until you press send. If a shop’s device goes silent, the shop closes automatically and waiting orders are refunded; trips and errands waiting too long for a driver are cancelled and refunded, with an SMS. If a breach is likely to put you at risk, we will tell you and the authority as the law requires.'] },
];

const NAMES: Record<string, string> = { CM: 'Cameroon', GD: 'Grenada', BB: 'Barbados', CI: 'Côte d’Ivoire', BF: 'Burkina Faso', SN: 'Senegal', GA: 'Gabon', CG: 'Congo', FR: 'France' };
/** The country of the account; before sign-in, the one of the link or of the page. */
export function useLegalCountry(): string {
  const { profile } = useAuth();
  const { country } = useCountry();
  const asked = new URLSearchParams(window.location.search).get('country')?.toUpperCase();
  return legalFor(profile?.country_code ?? (asked && LEGAL[asked] ? asked : country.code)).code;
}
export function LegalContent({ doc }: { doc: LegalDoc }) {
  const mine = useLegalCountry();
  const [picked, setPicked] = useState<string | null>(null);
  const code = picked ?? mine, { legal } = legalFor(code);
  const sections = legalText(doc, doc === 'terms' ? TERMS : PRIVACY, code);
  return (
    <div className="space-y-5">
      <label className="flex items-center gap-3 text-sm font-semibold text-[#0F172A]"><span>Country</span>
        <select value={code} onChange={(e) => setPicked(e.target.value)} className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-[#E2E8F0] bg-white px-3 text-base sm:text-sm">
          {Object.keys(LEGAL).map((k) => <option key={k} value={k} translate="no">{countryName({ code: k, name: NAMES[k] })}</option>)}
        </select></label>
      {code === 'CM' ? <p className="rounded-xl bg-[#F8FAFC] px-3 py-2 text-[12px] text-[#5B6B82]">Version {PRIVACY_NOTICE_VERSION} · Applies in Cameroon. Plain-language summary; the French version prevails where both exist.</p>
        : <p className="rounded-xl bg-[#F8FAFC] px-3 py-2 text-[12px] text-[#5B6B82]"><span translate="no">{noticeVersion(PRIVACY_NOTICE_VERSION, code)}</span> · {legal.prevails === 'fr' ? <span>Plain-language summary; the French version prevails.</span> : <span>Plain-language summary; the English version prevails.</span>}</p>}
      {!legal.reviewed && <p className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs font-semibold text-[#854D0E]">Draft: a lawyer of this country still has to check this text.</p>}
      {sections.map((s) => (
        <section key={s.h}>
          <h3 className="text-sm font-bold text-[#0F172A]">{s.h}</h3>
          {s.p.map((t, i) => (typeof t === 'string' ? <p key={i} className="mt-1.5 text-[13px] leading-relaxed text-[#475569]">{t}</p> : <p key={i} translate="no" className="mt-1.5 text-[13px] leading-relaxed text-[#475569]">{say(t)}</p>))}
        </section>
      ))}
      <section>
        <h3 className="text-sm font-bold text-[#0F172A]">Write to us</h3>
        <p className="mt-1.5 text-[13px] leading-relaxed text-[#475569]">For any question about this text or your data:</p>
        <a translate="no" href={`mailto:${CONTACT_EMAIL}`} className="inline-flex min-h-[44px] items-center break-all text-[13px] font-semibold text-[#047857] hover:underline">{CONTACT_EMAIL}</a>
      </section>
    </div>
  );
}

export function LegalModal({ doc: initial, onClose }: { doc: LegalDoc; onClose: () => void }) {
  const [doc, setDoc] = useState<LegalDoc>(initial);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[1200] flex items-end justify-center bg-black/50 sm:items-center sm:p-4" onClick={onClose} role="dialog" aria-modal="true" aria-label={doc === 'terms' ? 'Terms of use' : 'Privacy policy'}>
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl bg-white sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-3 border-b border-[#F1F5F9] px-5 py-4">
          <div className="flex rounded-xl bg-[#F1F5F9] p-1 text-xs font-semibold">
            <button onClick={() => setDoc('terms')} className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 ${doc === 'terms' ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#5B6B82]'}`}><FileText size={13} /> Terms of use</button>
            <button onClick={() => setDoc('privacy')} className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 ${doc === 'privacy' ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#5B6B82]'}`}><Lock size={13} /> Privacy policy</button>
          </div>
          <button onClick={onClose} aria-label="Close" className="text-[#5B6B82] hover:text-[#0F172A]"><X size={20} /></button>
        </div>
        <div className="overflow-y-auto px-5 py-5"><LegalContent doc={doc} /></div>
      </div>
    </div>
  );
}

/** Public pages: /terms, /privacy and /delete-account (asked for by the app stores and sent by WhatsApp). */
export function LegalPage({ page }: { page: LegalDoc | 'delete' }) {
  const title = page === 'terms' ? 'Terms of use' : page === 'privacy' ? 'Privacy policy' : 'Delete my account';
  return (
    <main className="mx-auto min-h-screen max-w-2xl bg-white px-5 py-8">
      <a href="/" className="text-sm font-semibold text-[#047857]" translate="no">MboaExpress</a>
      <h1 className="mb-5 mt-3 font-display text-2xl font-semibold text-[#0F172A]">{title}</h1>
      {page !== 'delete' ? <LegalContent doc={page} /> : (
        <div className="space-y-4 text-sm leading-relaxed text-[#475569]">
          <ol className="list-decimal space-y-2 pl-5">
            <li>Sign in to MboaExpress.</li>
            <li>Open Settings.</li>
            <li>Under Privacy & your data, press Delete my account and confirm.</li>
          </ol>
          <p>Your data is deleted or anonymised after 7 days; until then you can cancel. Payment and accounting records are kept for 10 years, because the law requires it.</p>
          <p>You cannot sign in any more? Write to our team on WhatsApp or call us from the number of your account.</p>
          <a href="/" className="inline-flex min-h-[44px] items-center rounded-xl bg-[#0F172A] px-6 font-semibold text-white">Sign in</a>
        </div>
      )}
      <nav className="mt-8 flex flex-wrap gap-x-5 gap-y-2 border-t border-[#F1F5F9] pt-4 text-xs font-semibold text-[#047857]"><a href="/terms">Terms of use</a><a href="/privacy">Privacy policy</a><a href="/delete-account">Delete my account</a></nav>
    </main>
  );
}

/** Signed-in users who have not accepted the current version are asked once. */
export function ConsentGate() {
  const { user, profile } = useAuth();
  const country = legalFor(profile?.country_code).code, version = noticeVersion(PRIVACY_NOTICE_VERSION, country);
  const [needed, setNeeded] = useState(false);
  const [doc, setDoc] = useState<LegalDoc | null>(null);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!user || !profile) return;
    supabase.from('consents').select('purpose, version, granted, created_at').eq('user_id', user.id).in('purpose', ['terms', 'privacy_notice']).order('created_at', { ascending: false })
      .then(({ data, error: e }) => {
        if (e) return; // table missing locally: never block the app
        const latest = (p: string) => (data ?? []).find((r) => r.purpose === p);
        const ok = (p: string) => { const r = latest(p); return Boolean(r?.granted && r.version === version); };
        setNeeded(!(ok('terms') && ok('privacy_notice')));
      });
  }, [user, Boolean(profile), version]);

  if (!needed) return null;
  const accept = async () => {
    setBusy(true); setError('');
    const r = await Promise.all([
      supabase.rpc('record_consent', { p_purpose: 'terms', p_version: version, p_granted: true }),
      supabase.rpc('record_consent', { p_purpose: 'privacy_notice', p_version: version, p_granted: true }),
    ]);
    setBusy(false);
    if (r.some((x) => x.error)) { setError('Could not save your acceptance. Please try again.'); return; }
    setNeeded(false);
  };
  return (
    <>
      <div className="fixed inset-0 z-[1150] flex items-center justify-center bg-[#0F172A]/60 p-4">
        <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#ECFDF5] text-[#047857]"><ShieldCheck size={22} /></span>
          <h2 className="mt-4 font-display text-xl font-bold text-[#0F172A]">Our terms and privacy policy</h2>
          <p className="mt-1.5 text-sm leading-relaxed text-[#475569]">Please read and accept the current version ({version}) to keep using MboaExpress. It explains how trips, payments, safety and your personal data work.</p>
          <div className="mt-4 flex gap-2">
            <button onClick={() => setDoc('terms')} className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#E2E8F0] py-2.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"><FileText size={14} /> Terms of use</button>
            <button onClick={() => setDoc('privacy')} className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#E2E8F0] py-2.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"><Lock size={14} /> Privacy policy</button>
          </div>
          <label className="mt-4 flex cursor-pointer items-start gap-2.5 text-xs leading-relaxed text-[#475569]">
            <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-[#047857]" />
            {`I have read and accept the terms of use and the privacy policy (${say(legalFor(country).legal.law)}).`}
          </label>
          {error && <p role="alert" className="mt-2 text-xs font-semibold text-[#B91C1C]">{error}</p>}
          <button onClick={accept} disabled={!checked || busy} className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-[#047857] py-3 text-sm font-semibold text-white disabled:opacity-50">{busy && <Loader2 size={15} className="animate-spin" />} Accept and continue</button>
        </div>
      </div>
      {doc && <LegalModal doc={doc} onClose={() => setDoc(null)} />}
    </>
  );
}

/** Accounts made with Google, Microsoft… arrive without a phone number,
 *  which Mobile Money, drivers and SOS contacts need. Asked once per visit. */
export function PhoneGate() {
  const { profile, refreshProfile } = useAuth();
  const [phone, setPhone] = useState('');
  const [later, setLater] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!profile || later || profile.role === 'admin' || (profile.phone ?? '').trim()) return null;

  const save = async () => {
    const value = phone.replace(/[^\d+]/g, '');
    if (value.replace(/\D/g, '').length < 8) { setError('Enter a valid phone number.'); return; }
    setBusy(true); setError('');
    const { error: e } = await supabase.from('profiles').update({ phone: value }).eq('id', profile.id);
    setBusy(false);
    if (e) { setError('Could not save your number. Please try again.'); return; }
    refreshProfile();
  };

  return (
    <div className="fixed inset-0 z-[1140] flex items-center justify-center bg-[#0F172A]/60 p-4">
      <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl">
        <h2 className="font-display text-xl font-bold text-[#0F172A]">Add your phone number</h2>
        <p className="mt-1.5 text-sm leading-relaxed text-[#475569]">{(profile.country_code ?? 'CM') === 'CM' ? 'Drivers call this number at pickup, and it is the one used for Mobile Money payments.' : 'Drivers call this number at pickup.'}</p>
        <input
          type="tel" autoComplete="tel" inputMode="tel" placeholder={({ GD: '+1 473 4XX XXXX', BB: '+1 246 2XX XXXX', CI: '+225 07 XX XX XX XX', BF: '+226 7X XX XX XX' } as Record<string, string>)[profile.country_code ?? ''] ?? '6XX XX XX XX'} value={phone}
          onChange={(e) => setPhone(e.target.value)}
          className="mt-4 w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-3 text-sm outline-none transition focus:border-[#047857] focus:bg-white"
        />
        {error && <p role="alert" className="mt-2 text-xs font-semibold text-[#B91C1C]">{error}</p>}
        <button onClick={save} disabled={busy} className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-[#047857] py-3 text-sm font-semibold text-white disabled:opacity-50">{busy && <Loader2 size={15} className="animate-spin" />} Save</button>
        <button onClick={() => setLater(true)} className="mt-2 w-full py-2 text-xs font-semibold text-[#5B6B82] hover:text-[#0F172A]">Later</button>
      </div>
    </div>
  );
}
