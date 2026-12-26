// Two-step verification (TOTP: Google Authenticator, Microsoft Authenticator,
// Authy…) with Supabase Auth MFA. Settings card to turn it on/off, and the
// code screen shown after the password when the account has it.
import { useEffect, useState } from 'react';
import { CheckCircle2, KeyRound, Loader2, LogOut, ShieldAlert, ShieldCheck, Smartphone, Trash2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/auth';

type Factor = { id: string; friendly_name?: string | null; status: string; created_at?: string };

const friendly = (m: string) =>
  /disabled|not enabled|mfa_.*disabled/i.test(m) ? 'Two-step verification is not switched on for this server yet. Contact the MboaExpress team.'
    : /invalid|expired|code/i.test(m) ? 'That code is not valid. Check the 6 digits in your app and try again.'
      : /aal2|assurance/i.test(m) ? 'For your security, sign in with your code first, then try again.'
        : 'Something went wrong. Please try again.';

/** 'ok' = nothing more needed; 'challenge' = the account has a second step to pass. */
export function useMfaGate(): 'checking' | 'ok' | 'challenge' {
  const { user } = useAuth();
  const [state, setState] = useState<'checking' | 'ok' | 'challenge'>('checking');
  useEffect(() => {
    if (!user) { setState('ok'); return; }
    let live = true;
    const check = async () => {
      const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      if (!live) return;
      if (error || !data) { setState('ok'); return; }
      setState(data.nextLevel === 'aal2' && data.currentLevel !== 'aal2' ? 'challenge' : 'ok');
    };
    check();
    const { data: sub } = supabase.auth.onAuthStateChange((event) => { if (event === 'MFA_CHALLENGE_VERIFIED' || event === 'TOKEN_REFRESHED') check(); });
    return () => { live = false; sub.subscription.unsubscribe(); };
  }, [user]);
  return state;
}

export function MfaChallenge({ onDone }: { onDone: () => void }) {
  const { signOut, user } = useAuth();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (code.length !== 6) return;
    setBusy(true); setError('');
    const { data: factors, error: fe } = await supabase.auth.mfa.listFactors();
    const totp = factors?.totp?.find((f) => f.status === 'verified');
    if (fe || !totp) { setBusy(false); setError(friendly(fe?.message ?? '')); return; }
    const { error: ve } = await supabase.auth.mfa.challengeAndVerify({ factorId: totp.id, code });
    setBusy(false);
    if (ve) { setError(friendly(ve.message)); setCode(''); return; }
    onDone();
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC] px-5">
      <form onSubmit={verify} className="w-full max-w-sm rounded-3xl bg-white p-7 shadow-[0_20px_60px_-20px_rgba(15,23,42,0.25)] ring-1 ring-[#E2E8F0]">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#0F172A] text-[#FACC15]"><KeyRound size={22} /></span>
        <h1 className="mt-5 font-display text-2xl font-bold text-[#0F172A]">Two-step verification</h1>
        <p className="mt-1.5 text-sm text-[#5B6B82]">Enter the 6-digit code from your authenticator app for <strong className="text-[#0F172A]">{user?.email}</strong>.</p>
        <input
          value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          inputMode="numeric" autoComplete="one-time-code" autoFocus aria-label="6-digit code"
          className="mt-5 w-full rounded-2xl border border-[#E2E8F0] bg-[#F8FAFC] py-3.5 text-center font-mono text-2xl tracking-[0.5em] outline-none focus:border-[#047857] focus:bg-white focus:ring-4 focus:ring-[#047857]/10"
          placeholder="••••••"
        />
        {error && <p role="alert" className="mt-3 rounded-xl bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#B91C1C]">{error}</p>}
        <button type="submit" disabled={busy || code.length !== 6} className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-[#047857] py-3.5 text-sm font-semibold text-white disabled:opacity-50">{busy && <Loader2 size={16} className="animate-spin" />} Verify</button>
        <button type="button" onClick={signOut} className="mt-3 flex w-full items-center justify-center gap-1.5 text-xs font-semibold text-[#5B6B82] hover:text-[#0F172A]"><LogOut size={13} /> Use another account</button>
        <p className="mt-5 text-[12px] leading-relaxed text-[#5B6B82]">Lost your phone? Contact our team from another account or by email; we confirm your identity before removing the second step.</p>
      </form>
    </div>
  );
}

/** An administrator of a real project sets up the code before anything else opens (the server refuses until then). */
export function useAdminSetUp(): boolean {
  const { profile } = useAuth();
  const [need, setNeed] = useState(false);
  const admin = profile?.role === 'admin';
  useEffect(() => {
    if (!admin) { setNeed(false); return; }
    let live = true;
    const check = () => { void supabase.rpc('my_admin_gate').then(({ data }) => { if (live) setNeed(data === 'set_up'); }); };
    check();
    const { data: sub } = supabase.auth.onAuthStateChange((event) => { if (event === 'MFA_CHALLENGE_VERIFIED') window.setTimeout(check, 0); });
    return () => { live = false; sub.subscription.unsubscribe(); };
  }, [admin]);
  return need;
}

export function AdminSetUp() {
  const { signOut } = useAuth();
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC] px-4 py-8">
      <div className="w-full max-w-md rounded-3xl bg-white ring-1 ring-[#E2E8F0]">
        <div className="px-5 pt-6"><h1 className="font-display text-2xl font-bold text-[#0F172A]">Protect the team account</h1>
          <p className="mt-1.5 text-sm text-[#475569]">This app has real customers. The administration opens once two-step verification is on.</p></div>
        <MfaSettings />
        <div className="px-5 pb-6"><button onClick={signOut} className="flex min-h-[44px] w-full items-center justify-center gap-1.5 text-sm font-semibold text-[#475569]"><LogOut size={15} /> Use another account</button></div>
      </div>
    </div>
  );
}

/** Settings card: turn two-step verification on or off. */
export function MfaSettings() {
  const { profile } = useAuth();
  const [factors, setFactors] = useState<Factor[] | null>(null);
  const [enrolling, setEnrolling] = useState<{ id: string; qr: string; secret: string } | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const isAdmin = profile?.role === 'admin';

  const load = async () => {
    const { data, error } = await supabase.auth.mfa.listFactors();
    if (error) { setFactors([]); return; }
    setFactors((data?.all ?? []).filter((f) => f.factor_type === 'totp') as Factor[]);
  };
  useEffect(() => { load(); }, []);

  const verified = (factors ?? []).filter((f) => f.status === 'verified');

  const start = async () => {
    setBusy(true); setMsg(null);
    // Clear a half-finished set-up first (an unverified factor blocks a new one).
    for (const f of (factors ?? []).filter((x) => x.status !== 'verified')) await supabase.auth.mfa.unenroll({ factorId: f.id });
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: `MboaExpress ${new Date().toISOString().slice(0, 10)}` });
    setBusy(false);
    if (error || !data) { setMsg({ ok: false, text: friendly(error?.message ?? '') }); return; }
    setEnrolling({ id: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
  };

  const confirm = async () => {
    if (!enrolling || code.length !== 6) return;
    setBusy(true); setMsg(null);
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: enrolling.id, code });
    setBusy(false);
    if (error) { setMsg({ ok: false, text: friendly(error.message) }); return; }
    setEnrolling(null); setCode('');
    setMsg({ ok: true, text: 'Two-step verification is on. You will be asked for a code when you sign in.' });
    load();
  };

  const remove = async (id: string) => {
    setBusy(true); setMsg(null);
    const { error } = await supabase.auth.mfa.unenroll({ factorId: id });
    setBusy(false);
    if (error) { setMsg({ ok: false, text: friendly(error.message) }); return; }
    await supabase.auth.refreshSession();
    setMsg({ ok: true, text: 'Two-step verification is off.' });
    load();
  };

  return (
    <div className="p-5">
      <div className={`flex items-start gap-3 rounded-2xl p-4 ${verified.length ? 'bg-[#ECFDF5] ring-1 ring-[#A7F3D0]' : isAdmin ? 'bg-[#FEF2F2] ring-1 ring-[#FECACA]' : 'bg-[#FFFBEB] ring-1 ring-[#FDE68A]'}`}>
        {verified.length ? <ShieldCheck size={20} className="mt-0.5 shrink-0 text-[#047857]" /> : <ShieldAlert size={20} className={`mt-0.5 shrink-0 ${isAdmin ? 'text-[#B91C1C]' : 'text-[#B45309]'}`} />}
        <div>
          <p className="text-sm font-semibold text-[#0F172A]">{verified.length ? 'Two-step verification is on' : 'Two-step verification is off'}</p>
          <p className="mt-0.5 text-xs leading-relaxed text-[#475569]">
            {verified.length ? 'Signing in needs your password and a code from your phone.'
              : isAdmin ? 'Admin accounts can suspend drivers and see personal data: turn this on now. Once on, admin tools only open after the code.'
                : 'Add a code from an authenticator app (Google Authenticator, Microsoft Authenticator, Authy) so a stolen password is not enough.'}
          </p>
        </div>
      </div>

      {factors === null ? <div className="mt-4 flex justify-center"><Loader2 size={18} className="animate-spin text-[#5B6B82]" /></div> : (
        <>
          {verified.map((f) => (
            <div key={f.id} className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] px-4 py-3">
              <span className="flex min-w-0 items-center gap-2 text-sm text-[#0F172A]"><Smartphone size={16} className="text-[#047857]" /><span className="truncate">{f.friendly_name || 'Authenticator app'}</span></span>
              <button onClick={() => remove(f.id)} disabled={busy} className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-[#B91C1C] hover:bg-[#FEF2F2] disabled:opacity-50"><Trash2 size={13} /> Remove</button>
            </div>
          ))}

          {!verified.length && !enrolling && (
            <button onClick={start} disabled={busy} className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-[#0F172A] py-3 text-sm font-semibold text-white hover:bg-[#1E293B] disabled:opacity-60">{busy ? <Loader2 size={15} className="animate-spin" /> : <KeyRound size={15} />} Turn on two-step verification</button>
          )}

          {enrolling && (
            <div className="mt-4 rounded-2xl border border-[#E2E8F0] p-4">
              <ol className="space-y-1 text-xs text-[#475569]">
                <li><strong className="text-[#0F172A]">1.</strong> Open your authenticator app and scan this code.</li>
                <li><strong className="text-[#0F172A]">2.</strong> Type the 6-digit code it shows.</li>
              </ol>
              <div className="mt-3 flex flex-col items-center gap-3 sm:flex-row sm:items-start">
                <img src={enrolling.qr} alt="QR code to add MboaExpress to your authenticator app" className="h-40 w-40 rounded-xl bg-white p-2 ring-1 ring-[#E2E8F0]" />
                <div className="min-w-0 flex-1">
                  <p className="text-[12px] text-[#5B6B82]">Can’t scan? Enter this key:</p>
                  <p className="mt-1 break-all rounded-lg bg-[#F8FAFC] px-2 py-1.5 font-mono text-xs text-[#0F172A]">{enrolling.secret}</p>
                  <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" placeholder="6-digit code" aria-label="6-digit code" className="mt-3 w-full rounded-xl border border-[#E2E8F0] px-3 py-2.5 text-center font-mono text-lg tracking-[0.35em] outline-none focus:border-[#047857]" />
                  <div className="mt-2 flex gap-2">
                    <button onClick={confirm} disabled={busy || code.length !== 6} className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#047857] py-2.5 text-sm font-semibold text-white disabled:opacity-50">{busy && <Loader2 size={14} className="animate-spin" />} Confirm</button>
                    <button onClick={() => { if (enrolling) supabase.auth.mfa.unenroll({ factorId: enrolling.id }); setEnrolling(null); setCode(''); }} className="rounded-xl px-3 text-sm font-semibold text-[#5B6B82] hover:bg-[#F1F5F9]">Cancel</button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      )}
      {msg && <p role="status" className={`mt-3 flex items-start gap-2 text-xs font-semibold ${msg.ok ? 'text-[#047857]' : 'text-[#B91C1C]'}`}>{msg.ok && <CheckCircle2 size={14} className="mt-0.5 shrink-0" />}{msg.text}</p>}
    </div>
  );
}
