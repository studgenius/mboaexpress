// Offline support: a small per-account store on the phone (what is needed
// during a power cut: trip PIN, delivery codes, Ubuntu Circle, how to book
// by SMS/USSD) and an outbox for actions done without network.
//
// Data protection (Law No. 2024/017): only what the person needs offline,
// each item expires on its own (12-72 h), it is kept per account, and all of
// it is erased at sign-out. Nothing about other people is kept beyond the
// active trip (first name and plate) and the person's own trusted contacts.
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { key, OUTBOX_ALLOWED, settle, unwrap, wrap, type OutboxFailure, type OutboxFn, type OutboxItem } from '@/lib/offline-core';

const ls = () => { try { return window.localStorage; } catch { return null; } };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((f) => f());

export function saveOffline<T>(uid: string | undefined, name: string, value: T, ttlHours = 24) {
  if (!uid) return;
  try { ls()?.setItem(key(uid, name), JSON.stringify(wrap(value, ttlHours))); emit(); } catch { /* storage full or blocked */ }
}
export function readOffline<T>(uid: string | undefined, name: string): T | null {
  if (!uid) return null;
  return unwrap<T>(ls()?.getItem(key(uid, name)) ?? null);
}
export function dropOffline(uid: string | undefined, name: string) {
  if (!uid) return;
  try { ls()?.removeItem(key(uid, name)); emit(); } catch { /* ignore */ }
}

/** Erases everything this app kept on the phone for every account (sign-out). */
export function clearOfflineData() {
  const s = ls();
  if (!s) return;
  for (let i = s.length - 1; i >= 0; i--) {
    const k = s.key(i);
    if (k && k.startsWith('mbx:')) s.removeItem(k);
  }
  emit();
}

export function useOffline<T>(uid: string | undefined, name: string): T | null {
  const [v, setV] = useState<T | null>(() => readOffline<T>(uid, name));
  useEffect(() => {
    const f = () => setV(readOffline<T>(uid, name));
    f(); listeners.add(f);
    return () => { listeners.delete(f); };
  }, [uid, name]);
  return v;
}

// ---------------------------------------------------------------------------
// Outbox
// ---------------------------------------------------------------------------
const items = (uid: string) => readOffline<OutboxItem[]>(uid, 'outbox') ?? [];
const failures = (uid: string) => readOffline<OutboxFailure[]>(uid, 'outbox_failed') ?? [];

export function queueAction(uid: string | undefined, fn: OutboxFn, args: Record<string, unknown>, label: string) {
  if (!uid || !OUTBOX_ALLOWED.includes(fn)) return;
  const id = `${fn}:${String(args.p_ride ?? args.p_errand ?? Date.now())}`;
  const list = items(uid).filter((x) => x.id !== id);
  saveOffline(uid, 'outbox', [...list, { id, fn, args, label, created: Date.now(), tries: 0 }], 72);
}

let flushing = false;
/** Sends what was recorded offline. Returns how many actions went through. */
export async function flushOutbox(uid: string | undefined): Promise<number> {
  if (!uid || flushing) return 0;
  const list = items(uid);
  if (!list.length) return 0;
  flushing = true;
  let sent = 0;
  const keep: OutboxItem[] = [];
  const failed = failures(uid);
  try {
    for (const item of list) {
      let outcome: { ok: true; data: unknown } | { ok: false; error: unknown };
      try {
        const { data, error } = await supabase.rpc(item.fn, item.args);
        outcome = error ? { ok: false, error } : { ok: true, data };
      } catch (e) { outcome = { ok: false, error: e }; }
      const r = settle(item, outcome);
      if (r.keep) keep.push({ ...item, tries: item.tries + 1 });
      else { if (r.failure) failed.push(r.failure); else sent++; }
    }
  } finally {
    saveOffline(uid, 'outbox', keep, 72);
    saveOffline(uid, 'outbox_failed', failed.slice(-20), 72);
    flushing = false;
  }
  return sent;
}

export function useOutbox(uid: string | undefined) {
  const pending = useOffline<OutboxItem[]>(uid, 'outbox') ?? [];
  const failed = useOffline<OutboxFailure[]>(uid, 'outbox_failed') ?? [];
  return { pending, failed, dismissFailures: () => dropOffline(uid, 'outbox_failed') };
}

// ---------------------------------------------------------------------------
// Shapes of what is kept
// ---------------------------------------------------------------------------
export interface OfflineTrip { rideId: string; driver: string | null; plate: string | null; vehicle: string | null; pin: string | null; pickup: string; destination: string; status: string }
export interface OfflineCode { errandId: string; ref: string; code: string; address: string }
export interface OfflineCircle { name: string; phone: string }
export interface OfflineChannels { sms?: string; ussd?: string; whatsapp?: string; voice?: string }
