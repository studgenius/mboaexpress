// Bring a friend (the server decides: my_invites, use_invite).
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

export interface Invites { on: boolean; code: string | null; inviter: number; friend: number; min_fare: number; per_month: number; days: number; joined: number; paid: number; earned: number; mine: 'joined' | 'paid' | 'refused' | null; can_enter: boolean }
const KEY = 'mbx:invite';
/** The code of the link stays on the phone until the new account is open. */
export function keepInviteFromLink(): void {
  try {
    const u = new URL(window.location.href), c = u.searchParams.get('invite');
    if (!c) return;
    if (/^[A-Za-z0-9]{6,12}$/.test(c)) localStorage.setItem(KEY, c.toUpperCase());
    u.searchParams.delete('invite'); window.history.replaceState(null, '', `${u.pathname}${u.search}${u.hash}`);
  } catch { /* private mode */ }
}
export const invitedBy = (): string => { try { return localStorage.getItem(KEY) ?? ''; } catch { return ''; } };
export const forgetInvite = () => { try { localStorage.removeItem(KEY); } catch { /* private mode */ } };
export const inviteLink = (code: string) => `${/^https?:/.test(window.location.origin) && !/localhost/.test(window.location.origin) ? window.location.origin : 'https://mboaexpress.vercel.app'}/?invite=${code}`;
export function useInvites() {
  const [v, setV] = useState<Invites | null>(null);
  const load = useCallback(async () => { const { data } = await supabase.rpc('my_invites'); if (data) setV(data as Invites); }, []);
  useEffect(() => { void load(); }, [load]);
  return { v, setV };
}
/** Once, after the first sign-in: the code of the link is used without a question. */
export function useInviteOfLink(userId: string | undefined, role: string | undefined): void {
  useEffect(() => {
    const c = invitedBy();
    if (!userId || role !== 'customer' || !c) return;
    void supabase.rpc('use_invite', { p_code: c }).then(({ error }) => { if (!error || /INVITE_/.test(error.message)) forgetInvite(); });
  }, [userId, role]);
}
