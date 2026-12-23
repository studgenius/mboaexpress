import { useState, useEffect } from 'react';
import { CarFront, Bike, Users, ArrowRight, Mail, Lock, User, Phone, Loader2, ShieldCheck, Globe, Eye, EyeOff, Check, BadgeCheck, Wallet, ChevronDown, KeyRound, Store } from 'lucide-react';
import { LegalModal, type LegalDoc } from '@/components/Legal';
import { SteeringWheel } from '@/components/icons';
import { useAuth, SOCIAL_PROVIDERS, type SocialProvider } from '@/lib/auth';
import { Logo, LogoMark } from '@/components/Logo';
import { useCountry } from '@/lib/country-config';
import type { UserRole } from '@/lib/types';
import { LanguageSwitch } from '@/components/LanguageSwitch';
import { supabase } from '@/lib/supabase';

// Administrator accounts are granted by an existing admin, never chosen at
// sign-up (the database also refuses it).
const roles: { id: UserRole; label: string; desc: string; icon: typeof CarFront }[] = [
  { id: 'customer', label: 'Passenger', desc: 'Book rides', icon: Users },
  { id: 'driver', label: 'Driver', desc: 'Car or moto, earn', icon: SteeringWheel },
  { id: 'owner', label: 'Private owner', desc: 'Share seats', icon: CarFront },
  { id: 'partner', label: 'Business', desc: 'Shop, restaurant, bar…', icon: Store },
];

const features = [
  { icon: Wallet, title: 'Fixed fare', text: 'Know the price before you confirm.' },
  { icon: BadgeCheck, title: 'Verified drivers', text: 'Licence and ID checked before they drive.' },
  { icon: Bike, title: 'Car or moto', text: 'Pick the ride that fits your trip.' },
];

export default function Login() {
  const { signIn, signUp, signInWithProvider } = useAuth();
  const { country, setCountryCode } = useCountry();
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [role, setRole] = useState<UserRole>('customer');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [legal, setLegal] = useState<LegalDoc | null>(null);
  const [countries, setCountries] = useState<{ code: string; name: string; flag_emoji: string | null; payment_methods: string[] }[]>([]);
  const [showCountries, setShowCountries] = useState(false);

  useEffect(() => {
    supabase.from('countries').select('code, name, flag_emoji, payment_methods').eq('is_active', true).order('name').then(({ data }) => {
      if (data) setCountries(data as { code: string; name: string; flag_emoji: string | null; payment_methods: string[] }[]);
    });
  }, []);

  const switchMode = (m: 'signin' | 'signup') => { setMode(m); setError(''); };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    if (mode === 'signin') {
      const { error } = await signIn(email, password);
      if (error) setError(error);
    } else {
      if (!acceptedTerms) { setError('Please accept the terms and privacy notice.'); setBusy(false); return; }
      const { error } = await signUp(email, password, fullName, phone, role);
      if (error) setError(error);
    }
    setBusy(false);
  };

  const social = async (provider: SocialProvider) => {
    setError('');
    setBusy(true);
    // Remembered across the provider's page; the account is switched to Business on return.
    try {
      if (mode === 'signup' && role === 'partner') window.localStorage.setItem('mbx_account_type', 'partner');
      else window.localStorage.removeItem('mbx_account_type');
    } catch { /* storage blocked */ }
    const { error } = await signInWithProvider(provider);
    // On success the browser leaves for the provider's page.
    if (error) { setError(error); setBusy(false); }
  };

  const chip = (m: string) =>
    m === 'MTN MoMo' ? 'bg-[#FFCC00] text-[#0F172A]' : m === 'Orange Money' ? 'bg-[#FF7900] text-white' : 'bg-white/10 text-white ring-1 ring-white/15';

  return (
    <div className="flex min-h-screen flex-col bg-[#F8FAFC] lg:flex-row">
      {/* Brand side */}
      <section className="relative overflow-hidden bg-[#0F172A] px-6 py-7 text-white lg:flex lg:w-[52%] lg:flex-col lg:justify-between lg:px-14 lg:py-12">
        {/* Decorative: a huge, faint road M and two soft glows */}
        <div className="pointer-events-none absolute -bottom-24 -right-24 hidden opacity-[0.07] lg:block" aria-hidden="true"><LogoMark size={620} mode="static" tone="dark" title="" /></div>
        <div className="pointer-events-none absolute -left-32 -top-32 h-96 w-96 rounded-full bg-[#047857]/25 blur-3xl" aria-hidden="true" />
        <div className="pointer-events-none absolute bottom-0 right-1/3 h-72 w-72 rounded-full bg-[#FACC15]/10 blur-3xl" aria-hidden="true" />

        <div className="relative flex items-center justify-between">
          <Logo size={50} mode="loop" tone="dark" textClassName="text-[26px] lg:text-3xl" />
          <LanguageSwitch short />
        </div>

        <div className="relative mt-8 hidden max-w-xl lg:mt-0 lg:block">
          <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 text-xs font-semibold text-[#E2E8F0] ring-1 ring-white/15">
            <span className="h-1.5 w-1.5 rounded-full bg-[#FACC15]" /> Starting in Douala
          </span>
          <h1 className="mt-5 font-display text-5xl font-bold leading-[1.05] tracking-tight xl:text-6xl">
            Move {country.name}<br /><span className="text-[#FACC15]">forward.</span>
          </h1>
          <p className="mt-5 max-w-md text-base leading-relaxed text-[#CBD5E1]">
            Rides, airport trips, co-rides and deliveries in one app, paid the way you already pay.
          </p>

          <div className="mt-8 grid gap-3 sm:grid-cols-3">
            {features.map(({ icon: Icon, title, text }) => (
              <div key={title} className="rounded-2xl bg-white/[0.06] p-4 ring-1 ring-white/10 backdrop-blur">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#FACC15] text-[#0F172A]"><Icon size={18} /></span>
                <p className="mt-3 text-sm font-semibold">{title}</p>
                <p className="mt-1 text-xs leading-relaxed text-[#94A3B8]">{text}</p>
              </div>
            ))}
          </div>

          <div className="mt-8 flex flex-wrap items-center gap-2.5">
            <span className="mr-1 text-xs font-medium text-[#94A3B8]">Pay with</span>
            {country.payment_methods.map((m) => <span key={m} className={`rounded-lg px-3 py-1.5 text-xs font-bold ${chip(m)}`}>{m}</span>)}
          </div>
        </div>

        <p className="relative mt-10 hidden items-center gap-2 text-xs text-[#94A3B8] lg:flex">
          <ShieldCheck size={15} className="text-[#34D399]" /> Your personal data is protected under Cameroon's Law No. 2024/017.
        </p>
      </section>

      {/* Form side */}
      <section className="flex flex-1 items-start justify-center px-5 py-8 sm:items-center sm:px-8 lg:py-12">
        <div className="w-full max-w-[440px]">
          <div className="mb-6 flex items-start justify-between gap-4">
            <div>
              <h2 className="font-display text-2xl font-bold tracking-tight text-[#0F172A] sm:text-3xl">{mode === 'signin' ? 'Welcome back' : 'Create your account'}</h2>
              <p className="mt-1.5 text-sm text-[#64748B]">{mode === 'signin' ? 'Sign in to book or drive.' : 'It takes less than a minute.'}</p>
            </div>
            {countries.length > 1 && (
              <div className="relative shrink-0">
                <button onClick={() => setShowCountries(!showCountries)} aria-expanded={showCountries} className="flex items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-semibold text-[#334155] shadow-sm transition hover:bg-[#F8FAFC]">
                  <Globe size={14} /> {country.flag_emoji} {country.name} <ChevronDown size={13} className={`transition ${showCountries ? 'rotate-180' : ''}`} />
                </button>
                {showCountries && (
                  <div className="absolute right-0 top-full z-50 mt-1 w-48 overflow-hidden rounded-xl border border-[#E2E8F0] bg-white shadow-lg">
                    {countries.map((c) => (
                      <button key={c.code} onClick={() => { setCountryCode(c.code); setShowCountries(false); }} className={`flex w-full items-center gap-2 border-b border-[#F1F5F9] px-3 py-2.5 text-left text-xs font-semibold transition last:border-0 hover:bg-[#F8FAFC] ${c.code === country.code ? 'text-[#047857]' : 'text-[#334155]'}`}>
                        <span>{c.flag_emoji}</span> {c.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div role="tablist" className="mb-5 grid grid-cols-2 rounded-2xl bg-[#E2E8F0]/70 p-1">
            {(['signin', 'signup'] as const).map((m) => (
              <button key={m} role="tab" aria-selected={mode === m} onClick={() => switchMode(m)} className={`rounded-xl py-2.5 text-sm font-semibold transition ${mode === m ? 'bg-white text-[#0F172A] shadow-sm' : 'text-[#64748B] hover:text-[#0F172A]'}`}>
                {m === 'signin' ? 'Sign in' : 'Create account'}
              </button>
            ))}
          </div>

          <div className="rounded-3xl border border-[#E2E8F0] bg-white p-6 shadow-card sm:p-7">
            <form onSubmit={submit} className="space-y-4">
              {mode === 'signup' && (
                <fieldset>
                  <legend className="mb-2 text-xs font-semibold text-[#334155]">I want to</legend>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {roles.map((r) => {
                      const Icon = r.icon;
                      const on = role === r.id;
                      return (
                        <button key={r.id} type="button" aria-pressed={on} onClick={() => setRole(r.id)} className={`relative rounded-2xl border p-3 text-center transition ${on ? 'border-[#0F172A] bg-[#0F172A] text-white' : 'border-[#E2E8F0] text-[#334155] hover:border-[#CBD5E1] hover:bg-[#F8FAFC]'}`}>
                          {on && <span className="absolute right-1.5 top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-[#FACC15] text-[#0F172A]"><Check size={10} strokeWidth={3} /></span>}
                          <Icon size={20} className={`mx-auto ${on ? 'text-[#FACC15]' : 'text-[#047857]'}`} />
                          <span className="mt-1.5 block text-xs font-semibold">{r.label}</span>
                          <span className={`block text-[10px] ${on ? 'text-white/70' : 'text-[#64748B]'}`}>{r.desc}</span>
                        </button>
                      );
                    })}
                  </div>
                </fieldset>
              )}

              {mode === 'signup' && (
                <>
                  <Field label={role === 'partner' ? 'Your name (contact person)' : 'Full name'} icon={<User size={16} />} placeholder="Amina Ngo" value={fullName} onChange={setFullName} autoComplete="name" required />
                  <Field label="Phone (Mobile Money)" icon={<Phone size={16} />} placeholder="6XX XX XX XX" value={phone} onChange={setPhone} type="tel" autoComplete="tel" required />
                </>
              )}
              <Field label="Email" icon={<Mail size={16} />} placeholder="you@example.com" type="email" value={email} onChange={setEmail} autoComplete="email" required />
              <Field
                label="Password"
                icon={<Lock size={16} />}
                placeholder={mode === 'signup' ? 'At least 8 characters' : 'Your password'}
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={setPassword}
                autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                required
                trailing={
                  <button type="button" onClick={() => setShowPassword(!showPassword)} className="flex h-8 w-8 items-center justify-center rounded-lg text-[#64748B] hover:bg-[#F1F5F9]" aria-label={showPassword ? 'Hide password' : 'Show password'}>
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                }
              />

              {mode === 'signup' && (
                <label className="flex cursor-pointer items-start gap-2.5 rounded-xl bg-[#F8FAFC] p-3 text-xs leading-relaxed text-[#475569]">
                  <input type="checkbox" checked={acceptedTerms} onChange={(e) => setAcceptedTerms(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-[#047857]" required />
                  <span>I accept the <button type="button" onClick={(e) => { e.preventDefault(); setLegal('terms'); }} className="font-semibold text-[#047857] underline underline-offset-2">terms of use</button> and the <button type="button" onClick={(e) => { e.preventDefault(); setLegal('privacy'); }} className="font-semibold text-[#047857] underline underline-offset-2">privacy policy</button>. MboaExpress uses my data to provide rides and payments, under Cameroon's Law No. 2024/017.</span>
                </label>
              )}

              {error && <p role="alert" className="rounded-xl bg-[#FEF2F2] px-3 py-2.5 text-xs font-medium text-[#B91C1C]">{error}</p>}

              <button type="submit" disabled={busy} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#047857] py-3.5 text-sm font-semibold text-white shadow-[0_8px_20px_rgba(4,120,87,0.25)] transition hover:bg-[#065F46] disabled:opacity-60">
                {busy ? <Loader2 size={18} className="animate-spin" /> : <>{mode === 'signin' ? 'Sign in' : 'Create account'} <ArrowRight size={17} /></>}
              </button>
            </form>

            {SOCIAL_PROVIDERS.length > 0 && (
              <div className="mt-5">
                <div className="flex items-center gap-3 text-[11px] font-medium uppercase tracking-wide text-[#94A3B8]">
                  <span className="h-px flex-1 bg-[#E2E8F0]" /> or continue with <span className="h-px flex-1 bg-[#E2E8F0]" />
                </div>
                <div className={`mt-4 grid gap-2 ${SOCIAL_PROVIDERS.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}`}>
                  {SOCIAL_PROVIDERS.map((p) => (
                    <button key={p} type="button" disabled={busy} onClick={() => social(p)} className="flex items-center justify-center gap-2 rounded-xl border border-[#E2E8F0] bg-white py-3 text-sm font-semibold text-[#0F172A] transition hover:bg-[#F8FAFC] disabled:opacity-60">
                      <ProviderIcon provider={p} /> {providerLabel[p]}
                    </button>
                  ))}
                </div>
                {mode === 'signup' && role === 'partner' && (
                  <p className="mt-3 text-[11px] leading-relaxed text-[#64748B]">Continuing with Google or Microsoft creates a <span className="font-semibold">business account</span>: you set up your shop right after. A business account is for the shop only; use a personal account for rides.</p>
                )}
                {mode === 'signup' && role !== 'customer' && role !== 'partner' && (
                  <p className="mt-3 text-[11px] leading-relaxed text-[#64748B]">These options create a passenger account. To drive or share seats, choose <span className="font-semibold">Become a driver</span> in your account afterwards, or sign up with email above.</p>
                )}
                {mode === 'signup' && (
                  <p className="mt-2 text-[11px] leading-relaxed text-[#64748B]">By continuing you accept the terms of use and privacy policy; we ask you to confirm them once inside.</p>
                )}
              </div>
            )}

            <p className="mt-5 text-center text-xs text-[#64748B]">
              {mode === 'signin' ? "New to MboaExpress? " : 'Already have an account? '}
              <button onClick={() => switchMode(mode === 'signin' ? 'signup' : 'signin')} className="font-semibold text-[#047857] hover:underline">
                {mode === 'signin' ? 'Create an account' : 'Sign in'}
              </button>
            </p>
          </div>

          <p className="mt-5 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] text-[#94A3B8]">
            <button onClick={() => setLegal('terms')} className="hover:text-[#0F172A] hover:underline">Terms of use</button>
            <span aria-hidden>·</span>
            <button onClick={() => setLegal('privacy')} className="hover:text-[#0F172A] hover:underline">Privacy policy</button>
            <span aria-hidden>·</span>
            <span className="flex items-center gap-1"><KeyRound size={11} /> Two-step verification available</span>
          </p>
          {legal && <LegalModal doc={legal} onClose={() => setLegal(null)} />}
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2 lg:hidden">
            {country.payment_methods.map((m) => <span key={m} className={`rounded-lg px-2.5 py-1 text-[11px] font-bold ${m === 'MTN MoMo' ? 'bg-[#FFCC00] text-[#0F172A]' : m === 'Orange Money' ? 'bg-[#FF7900] text-white' : 'bg-[#E2E8F0] text-[#334155]'}`}>{m}</span>)}
          </div>
        </div>
      </section>
    </div>
  );
}

const providerLabel: Record<SocialProvider, string> = {
  google: 'Google',
  azure: 'Microsoft',
  apple: 'Apple',
  facebook: 'Facebook',
};

/** Brand marks drawn inline (no external images). */
function ProviderIcon({ provider }: { provider: SocialProvider }) {
  if (provider === 'google') return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
  if (provider === 'azure') return (
    <svg width="16" height="16" viewBox="0 0 21 21" aria-hidden="true">
      <rect x="1" y="1" width="9" height="9" fill="#F25022" /><rect x="11" y="1" width="9" height="9" fill="#7FBA00" />
      <rect x="1" y="11" width="9" height="9" fill="#00A4EF" /><rect x="11" y="11" width="9" height="9" fill="#FFB900" />
    </svg>
  );
  if (provider === 'apple') return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="#0F172A">
      <path d="M16.4 12.6c0-2.4 2-3.6 2.1-3.7-1.1-1.7-2.9-1.9-3.5-1.9-1.5-.2-2.9.9-3.7.9-.8 0-1.9-.9-3.2-.8-1.6 0-3.1 1-4 2.4-1.7 3-.4 7.4 1.2 9.8.8 1.2 1.8 2.5 3 2.4 1.2 0 1.7-.8 3.1-.8 1.5 0 1.9.8 3.2.8 1.3 0 2.2-1.2 3-2.4.9-1.4 1.3-2.7 1.3-2.8-.1 0-2.5-1-2.5-3.9zM14 5.4c.7-.8 1.1-1.9 1-3-1 0-2.1.6-2.8 1.4-.6.7-1.2 1.8-1 2.9 1 .1 2.1-.5 2.8-1.3z" />
    </svg>
  );
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#1877F2" d="M24 12a12 12 0 1 0-13.9 11.9v-8.4H7.1V12h3V9.4c0-3 1.8-4.7 4.5-4.7 1.3 0 2.7.2 2.7.2v3h-1.5c-1.5 0-2 .9-2 1.9V12h3.4l-.5 3.5h-2.9v8.4A12 12 0 0 0 24 12z" />
    </svg>
  );
}

function Field({ label, icon, placeholder, value, onChange, type = 'text', required, autoComplete, trailing }: {
  label: string; icon: React.ReactNode; placeholder: string; value: string; onChange: (v: string) => void;
  type?: string; required?: boolean; autoComplete?: string; trailing?: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-semibold text-[#334155]">{label}</span>
      <span className="relative block">
        <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#94A3B8]">{icon}</span>
        <input
          type={type}
          placeholder={placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          required={required}
          autoComplete={autoComplete}
          className={`w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] py-3 pl-10 text-sm text-[#0F172A] outline-none transition placeholder:text-[#94A3B8] focus:border-[#047857] focus:bg-white focus:ring-4 focus:ring-[#047857]/10 ${trailing ? 'pr-11' : 'pr-3'}`}
        />
        {trailing && <span className="absolute right-1.5 top-1/2 -translate-y-1/2">{trailing}</span>}
      </span>
    </label>
  );
}
