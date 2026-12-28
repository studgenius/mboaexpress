// A lost password: ask for the link, then choose a new one. The answer is the same whether
// an account exists or not, so nobody can find out who is registered here.
import { useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, Eye, EyeOff, KeyRound, Loader2, LogOut, Mail, MailCheck } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';
import { chosen } from '@/lib/recovery';
import { CONTACT_EMAIL } from '@/lib/contact';

const WAIT = 60;
const main = 'flex min-h-[50px] w-full items-center justify-center gap-2 rounded-2xl bg-[#047857] px-4 text-[15px] font-semibold text-white disabled:opacity-60';
const quiet = 'min-h-[46px] w-full rounded-2xl border border-[#E6E1D3] bg-white px-4 text-sm font-semibold text-[#334155] disabled:opacity-60';
const box = 'min-h-[50px] w-full rounded-xl border border-[#CBD5E1] bg-white px-3.5 text-base outline-none focus:border-[#047857]';

/** True when the request left; a message only for what the person can act on. */
async function sendLink(email: string): Promise<string | null> {
  if (!navigator.onLine) return 'No network. Try again when you are connected.';
  const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: window.location.origin });
  if (!error) return null;
  if (error.code === 'over_request_rate_limit') return 'Too many attempts. Wait a few minutes and try again.';
  if (error.code === 'validation_failed' || error.code === 'email_address_invalid') return 'Check your email address.';
  if (!error.status) return 'No network. Try again when you are connected.';
  return null;
}

/** On the sign-in page. */
export function ForgotPassword({ email: first, expired, onBack }: { email: string; expired: boolean; onBack: (email: string) => void }) {
  const [email, setEmail] = useState(first), [sent, setSent] = useState(false), [busy, setBusy] = useState(false), [left, setLeft] = useState(0), [error, setError] = useState('');
  useEffect(() => { if (left <= 0) return; const t = window.setTimeout(() => setLeft(left - 1), 1000); return () => window.clearTimeout(t); }, [left]);
  const ask = async () => {
    setBusy(true); setError('');
    const problem = await sendLink(email);
    setBusy(false);
    if (problem) { setError(problem); return; }
    setSent(true); setLeft(WAIT);
  };
  return (
    <div className="rounded-3xl border border-[#E2E8F0] bg-white p-6 shadow-card sm:p-7">
      <button type="button" onClick={() => onBack(email)} className="-ml-1 mb-2 flex min-h-[44px] items-center gap-1.5 px-1 text-[13px] font-semibold text-[#5B6B82]"><ArrowLeft size={15} /> <span>Back to sign in</span></button>
      {sent ? (
        <div role="status" className="text-center">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#FDFBF4] text-[#A8861B] ring-1 ring-[#E9DDB4]"><MailCheck size={25} strokeWidth={1.8} /></span>
          <p className="mt-4 text-sm text-[#475569]">If an account uses this address, a link is on its way to</p>
          <p className="break-words text-base font-semibold" translate="no">{email.trim()}</p>
          <p className="mt-2 text-sm text-[#475569]">Open the link on this phone, then choose a new password. Look in your spam folder too.</p>
          {error && <p role="alert" className="mt-3 text-[13px] font-semibold text-[#B91C1C]">{error}</p>}
          <button type="button" disabled={busy || left > 0} onClick={() => void ask()} className={`${quiet} mt-5`}>{left > 0 ? `Send again in ${left} s` : 'Send again'}</button>
          <button type="button" onClick={() => setSent(false)} className="mt-1 min-h-[44px] w-full text-[13px] font-semibold text-[#047857]">Use another address</button>
        </div>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); void ask(); }} className="space-y-4">
          {expired && <p role="alert" className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-3 text-[13px] text-[#854D0E]">This link is too old or was already used. Ask for a new one.</p>}
          <p className="text-sm text-[#475569]">Write the email of your account. We send you a link to choose a new password.</p>
          <label className="block"><span className="mb-1.5 flex items-center gap-1.5 text-[13px] font-semibold text-[#334155]"><Mail size={15} className="text-[#A8861B]" /> <span>Email</span></span>
            <input type="email" inputMode="email" autoComplete="email" autoCapitalize="none" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" className={box} /></label>
          {error && <p role="alert" className="rounded-xl bg-[#FEF2F2] px-3 py-2.5 text-[13px] font-medium text-[#B91C1C]">{error}</p>}
          <button type="submit" disabled={busy} className={main}>{busy ? <Loader2 size={18} className="animate-spin" /> : 'Send me the link'}</button>
        </form>)}
      <p className="mt-4 border-t border-[#F1EEE5] pt-3 text-center text-xs text-[#5B6B82]"><span>No access to this email any more?</span> <a href={`mailto:${CONTACT_EMAIL}`} className="font-semibold text-[#047857] underline underline-offset-2">Write to us</a></p>
    </div>
  );
}

const why = (code: string | undefined, m: string) =>
  code === 'same_password' || /different from the old/i.test(m) ? 'This is your old password. Choose another one.'
    : code === 'weak_password' || /weak|at least|pwned|characters/i.test(m) ? 'This password is too easy to guess. Make it longer, with letters and numbers.'
      : code === 'session_expired' || code === 'session_not_found' || /session|jwt|expired/i.test(m) ? 'This link is too old or was already used. Ask for a new one.'
        : 'The password was not saved. Please try again.';

/** After the link of the email: nothing else opens before the new password. */
export function NewPassword({ onDone }: { onDone: () => void }) {
  const { user, signOut } = useAuth();
  const [one, setOne] = useState(''), [two, setTwo] = useState(''), [show, setShow] = useState(false), [busy, setBusy] = useState(false), [done, setDone] = useState(false), [error, setError] = useState('');
  const long = one.length >= 8, same = two.length > 0 && one === two;
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setError('');
    if (!long) { setError('Choose a password of at least 8 characters.'); return; }
    if (!same) { setError('The two passwords are not the same.'); return; }
    if (one.toLowerCase() === (user?.email ?? '').toLowerCase()) { setError('This password is too easy to guess. Make it longer, with letters and numbers.'); return; }
    setBusy(true);
    const { error: e1 } = await supabase.auth.updateUser({ password: one });
    if (e1) { setBusy(false); setError(why(e1.code, e1.message)); return; }
    chosen();
    // Whoever knew the old password is signed out everywhere else.
    await supabase.auth.signOut({ scope: 'others' }).catch(() => undefined);
    setBusy(false); setDone(true);
  };
  const Mark = done ? CheckCircle2 : KeyRound;
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#F6F3EA] px-5 py-8">
      <div className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-[0_20px_60px_-20px_rgba(15,23,42,0.25)] ring-1 ring-[#ECE8DD]">
        <span className={`flex h-12 w-12 items-center justify-center rounded-full ring-1 ${done ? 'bg-[#ECFDF5] text-[#047857] ring-[#A7F3D0]' : 'bg-[#FDFBF4] text-[#A8861B] ring-[#E9DDB4]'}`}><Mark size={22} strokeWidth={1.8} /></span>
        <h1 className="mt-4 font-display text-2xl font-semibold text-[#0F172A]">{done ? 'Your password is changed' : 'Choose a new password'}</h1>
        {done ? <>
          <p role="status" className="mt-1.5 text-sm text-[#475569]">Your other phones and computers are signed out. Use the new password to sign in there.</p>
          <button type="button" onClick={onDone} className={`${main} mt-5`}>Open MboaExpress</button>
        </> : <>
          <p className="mt-1.5 break-words text-sm text-[#475569]"><span>For the account</span> <b translate="no" className="text-[#0F172A]">{user?.email}</b></p>
          <form onSubmit={save} className="mt-5 space-y-3.5">
            <input type="email" name="username" autoComplete="username" value={user?.email ?? ''} readOnly hidden />
            <label className="block"><span className="mb-1.5 block text-[13px] font-semibold text-[#334155]">New password</span>
              <span className="relative block"><input type={show ? 'text' : 'password'} autoComplete="new-password" autoCapitalize="none" required value={one} onChange={(e) => setOne(e.target.value.slice(0, 72))} className={`${box} pr-12`} />
                <button type="button" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'} className="absolute right-1 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center text-[#5B6B82]">{show ? <EyeOff size={17} /> : <Eye size={17} />}</button></span>
              <span className={`mt-1 block text-xs ${long ? 'text-[#047857]' : 'text-[#5B6B82]'}`}>At least 8 characters</span></label>
            <label className="block"><span className="mb-1.5 block text-[13px] font-semibold text-[#334155]">Once more</span>
              <input type={show ? 'text' : 'password'} autoComplete="new-password" autoCapitalize="none" required value={two} onChange={(e) => setTwo(e.target.value.slice(0, 72))} className={box} /></label>
            {error && <p role="alert" className="rounded-xl bg-[#FEF2F2] px-3 py-2.5 text-[13px] font-medium text-[#B91C1C]">{error}</p>}
            <button type="submit" disabled={busy || !one || !two} className={main}>{busy ? <Loader2 size={18} className="animate-spin" /> : 'Save'}</button>
          </form>
          <button type="button" onClick={() => { chosen(); void signOut(); }} className="mt-2 flex min-h-[44px] w-full items-center justify-center gap-1.5 text-[13px] font-semibold text-[#5B6B82]"><LogOut size={14} /> <span>Not now, sign out</span></button>
        </>}
      </div>
    </main>
  );
}

/** Settings: the same link, sent to the address of the account. */
export function ChangePassword() {
  const { user } = useAuth();
  const [state, setState] = useState<'idle' | 'busy' | 'sent'>('idle'), [error, setError] = useState('');
  if (!user?.email) return null;
  const ask = async () => { setState('busy'); setError(''); const p = await sendLink(user.email!); if (p) { setError(p); setState('idle'); } else setState('sent'); };
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 border-b border-[#F1EEE5] px-5 py-4 sm:px-6">
      <KeyRound size={19} strokeWidth={1.8} className="shrink-0 text-[#A8861B]" />
      <span className="min-w-0 flex-1 basis-[150px]"><span className="block text-sm font-semibold text-[#0F172A]">Password</span>
        <span role="status" className={`block text-xs ${error ? 'text-[#B91C1C]' : 'text-[#5B6B82]'}`}>{error || (state === 'sent' ? 'The link is sent. Open it on this phone.' : 'We send you a link by email to choose a new one.')}</span></span>
      <button type="button" disabled={state !== 'idle'} onClick={() => void ask()} className="min-h-[44px] rounded-2xl border border-[#E6E1D3] bg-white px-5 text-[13px] font-semibold text-[#334155] disabled:opacity-60">{state === 'busy' ? <Loader2 size={16} className="animate-spin" /> : state === 'sent' ? 'Sent' : 'Change'}</button>
    </div>
  );
}
