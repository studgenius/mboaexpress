// Messages between the two people of a trip or a delivery. The server decides
// who may write and until when; this file reads, sends and counts.
import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { pollMs } from '@/lib/connectivity';
import type { Profile } from '@/lib/types';

export type JobKind = 'ride' | 'errand';
export interface Conversation {
  kind: JobKind; id: string; name: string | null; i_drive: boolean; title: string; status: string;
  open: boolean; closes_at: string | null; by_phone: boolean; traveller: string | null; phone: string | null;
  last: string | null; last_at: string; last_mine: boolean; last_auto: boolean; unread: number;
}
export interface TripMessage { id: string; sender_id: string; sender_role: 'customer' | 'driver'; body: string; automatic: boolean; read_at: string | null; created_at: string }

const CHANGED = 'mbx-messages';
const PREFIX = '[Automatic] ';
export const plain = (body: string) => (body.startsWith(PREFIX) ? body.slice(PREFIX.length) : body);

/** Kept in English when sent: each person reads them in their own language. */
export const QUICK = {
  driver: ['I am on my way', 'I am stuck in traffic', 'Where exactly are you?', 'I am at the entrance', 'Please call me'],
  customer: ['I am coming', 'Give me 2 minutes', 'Where are you?', 'I am at the entrance', 'Please call me'],
  after: ['Did I leave something behind?', 'I found something you left', 'Thank you'],
};
const FIXED = new Set([...QUICK.driver, ...QUICK.customer, ...QUICK.after]);
/** Only our own ready-made texts are translated, never what a person wrote. */
export const isOurs = (m: { body: string; automatic: boolean }) => m.automatic || FIXED.has(m.body);

export async function loadConversations(): Promise<Conversation[]> {
  const { data, error } = await supabase.rpc('my_conversations');
  if (error) throw error;
  return (data as Conversation[] | null) ?? [];
}

const COL = { ride: 'ride_id', errand: 'errand_id' } as const;
export function sendError(message: string): string {
  if (message.includes('CHAT_CLOSED')) return 'This conversation is closed.';
  if (message.includes('TOO_MANY')) return 'Too many messages. Wait a minute.';
  if (message.includes('TOO_LONG')) return 'This message is too long.';
  if (message.includes('NOT_ALLOWED')) return 'You are no longer part of this trip.';
  return 'Not sent. Check your connection and try again.';
}

export function useThread(kind: JobKind, id: string) {
  const [messages, setMessages] = useState<TripMessage[] | null>(null);
  const [failed, setFailed] = useState(false);
  const alive = useRef(true);
  const load = useCallback(async () => {
    const { data, error } = await supabase.from('ride_messages').select('id, sender_id, sender_role, body, automatic, read_at, created_at').eq(COL[kind], id).order('created_at', { ascending: false }).limit(200);
    if (!alive.current) return;
    setFailed(Boolean(error));
    if (error) return;
    setMessages(((data as TripMessage[]) ?? []).slice().reverse());
    // Read only when it is really on the screen.
    if (document.visibilityState === 'visible') {
      const { data: n } = await supabase.rpc('read_trip_messages', { p_kind: kind, p_id: id });
      if (Number(n) > 0) window.dispatchEvent(new Event(CHANGED));
    }
  }, [kind, id]);
  useEffect(() => {
    alive.current = true; setMessages(null); void load();
    const ch = supabase.channel(`thread-${kind}-${id}`).on('postgres_changes', { event: '*', schema: 'public', table: 'ride_messages', filter: `${COL[kind]}=eq.${id}` }, () => void load()).subscribe();
    // A weak connection can drop the live line: ask again regularly.
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, pollMs(10_000));
    const back = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', back);
    return () => { alive.current = false; window.clearInterval(t); document.removeEventListener('visibilitychange', back); void supabase.removeChannel(ch); };
  }, [kind, id, load]);
  const send = useCallback(async (body: string) => {
    const { error } = await supabase.rpc('send_trip_message', { p_kind: kind, p_id: id, p_body: body });
    if (error) throw new Error(sendError(error.message));
    window.dispatchEvent(new Event(CHANGED));
    await load();
  }, [kind, id, load]);
  return { messages, failed, send, reload: load };
}

/** Unread messages, for the menu, the bell and the small alert. */
export function useUnreadMessages(profile: Profile | null): number {
  const [n, setN] = useState(0);
  const uses = profile?.role === 'customer' || profile?.role === 'driver';
  useEffect(() => {
    if (!uses || !profile?.id) { setN(0); return; }
    let alive = true;
    const load = () => { void supabase.rpc('my_unread_messages').then(({ data, error }) => { if (alive && !error) setN(Number(data) || 0); }); };
    load();
    const ch = supabase.channel(`inbox-${profile.id}`).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'ride_messages' }, load).subscribe();
    const t = window.setInterval(load, pollMs(30_000));
    window.addEventListener(CHANGED, load);
    return () => { alive = false; window.clearInterval(t); window.removeEventListener(CHANGED, load); void supabase.removeChannel(ch); };
  }, [uses, profile?.id]);
  return n;
}
export const onMessagesChanged = (f: () => void) => { window.addEventListener(CHANGED, f); return () => window.removeEventListener(CHANGED, f); };
