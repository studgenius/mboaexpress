import { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { Session, User } from '@supabase/supabase-js';
import { noticeVersion } from '@/lib/legal-countries';
import { supabase } from './supabase';
import type { Profile, UserRole } from './types';
import { clearOfflineData } from '@/lib/offline';
import { registerDevice } from '@/lib/device';
import { disablePush } from '@/lib/push';
import { chosen } from '@/lib/recovery';

/** Bump when the terms or privacy notice change; users are asked again. */
// Bumped when the terms or privacy notice change: everyone accepts the new version once.
export const PRIVACY_NOTICE_VERSION = '2026-12-6';

interface AuthContextValue {
  user: User | null;
  profile: Profile | null;
  session: Session | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signUp: (email: string, password: string, fullName: string, phone: string, role: UserRole, country?: string) => Promise<{ error: string | null; confirm?: boolean }>;
  signInWithProvider: (provider: SocialProvider) => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  /** Set when the Security Center blocked this device: the session was ended. */
  deviceBlocked: boolean;
}

export type SocialProvider = 'google' | 'azure' | 'apple' | 'facebook';

/** Providers switched on in Supabase (Authentication › Sign In / Providers),
 *  listed in VITE_SOCIAL_LOGINS, e.g. "google,azure". Empty = no buttons. */
export const SOCIAL_PROVIDERS: SocialProvider[] = String(import.meta.env.VITE_SOCIAL_LOGINS ?? '')
  .split(',').map((p) => p.trim().toLowerCase())
  .filter((p): p is SocialProvider => ['google', 'azure', 'apple', 'facebook'].includes(p));

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [deviceBlocked, setDeviceBlocked] = useState(false);

  const fetchProfile = async (uid: string) => {
    const { data } = await supabase.from('profiles').select('*').eq('id', uid).maybeSingle();
    if (data) setProfile(data as Profile);
  };

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setUser(data.session?.user ?? null);
      if (data.session?.user) {
        fetchProfile(data.session.user.id).finally(() => setLoading(false));
      } else {
        setLoading(false);
      }
    });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, newSession) => {
      setSession(newSession);
      setUser(newSession?.user ?? null);
      if (!newSession?.user) {
        setProfile(null);
        setLoading(false);
      }
    });

    return () => listener.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (user && !profile) {
      fetchProfile(user.id).finally(() => setLoading(false));
    }
  }, [user, profile]);

  const signIn = async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (!error) return { error: null };
    return { error: error.code === 'invalid_credentials' || /invalid login/i.test(error.message) ? 'Wrong email or password.' : error.code === 'email_not_confirmed' || /not confirmed/i.test(error.message) ? 'Confirm your address first: open the link in the email we sent you.' : /rate limit|too many/i.test(error.message) ? 'Too many attempts. Wait a few minutes and try again.' : error.message };
  };

  const signUp = async (email: string, password: string, fullName: string, phone: string, role: UserRole, country?: string) => {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      // accepted_terms_version: the sign-up form requires the box; the database
      // records it as consent rows when the account is created.
      options: { data: { full_name: fullName, phone, role, country, accepted_terms_version: noticeVersion(PRIVACY_NOTICE_VERSION, country) } },
    });
    if (error) return { error: /registered|exists/i.test(error.message) ? 'An account already uses this email. Sign in instead.' : error.message };
    // Supabase hides an existing address behind an empty answer.
    if (data.user && data.user.identities?.length === 0) return { error: 'An account already uses this email. Sign in instead.' };
    if (!data.session) return { error: null, confirm: true };
    if (data.user) await fetchProfile(data.user.id);
    return { error: null };
  };

  const signInWithProvider = async (provider: SocialProvider) => {
    const { error } = await supabase.auth.signInWithOAuth({
      provider,
      options: {
        // Back to this page; it must be listed in Supabase › URL Configuration.
        redirectTo: window.location.origin,
        // Microsoft only sends the address when asked.
        scopes: provider === 'azure' ? 'email openid profile' : undefined,
        // Always show the account chooser, so a shared phone or a second
        // Gmail account never signs in the wrong person silently.
        queryParams: provider === 'google' || provider === 'azure' ? { prompt: 'select_account' } : undefined,
      },
    });
    if (error && /not enabled|unsupported provider/i.test(error.message)) {
      return { error: 'This sign-in option is not switched on yet. Please use email and password.' };
    }
    return { error: error?.message ?? null };
  };

  // Tell the Security Center which device this session runs on (at sign-in, at
  // start and every 30 minutes). A blocked device is signed out at once.
  useEffect(() => {
    if (!session?.user) return;
    let alive = true;
    const check = async () => {
      const status = await registerDevice();
      if (alive && status === 'blocked') {
        setDeviceBlocked(true);
        clearOfflineData();
        await supabase.auth.signOut();
      }
    };
    check();
    const t = window.setInterval(check, 30 * 60_000);
    return () => { alive = false; window.clearInterval(t); };
  }, [session?.user?.id]);

  const signOut = async () => {
    // Erase what was kept on this phone for offline use (trip PIN, codes, contacts).
    clearOfflineData(); chosen();
    // No more notifications for this account on this phone (at most 3 s, also offline).
    await Promise.race([disablePush(), new Promise((r) => window.setTimeout(r, 3000))]);
    await supabase.auth.signOut();
    setProfile(null);
    setUser(null);
    setSession(null);
  };

  const refreshProfile = async () => {
    if (user) await fetchProfile(user.id);
  };

  return (
    <AuthContext.Provider value={{ user, profile, session, loading, signIn, signUp, signInWithProvider, signOut, refreshProfile, deviceBlocked }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
