// Pure helpers for offline storage and the outbox (no browser or network
// access here, so they can be tested on the server).

export interface Stored<T> { v: T; exp: number }

/** Actions that may be recorded offline and sent later. Each one is safe to
 *  send twice: the server answers "already done" instead of repeating it. */
export const OUTBOX_ALLOWED = ['complete_trip_offline', 'complete_errand_offline'] as const;
export type OutboxFn = (typeof OUTBOX_ALLOWED)[number];

export interface OutboxItem { id: string; fn: OutboxFn; args: Record<string, unknown>; label: string; created: number; tries: number }
export interface OutboxFailure { id: string; label: string; error: string; at: number }

export const OUTBOX_MAX_AGE_MS = 48 * 3600_000;
export const key = (uid: string, name: string) => `mbx:${uid}:${name}`;

export function wrap<T>(v: T, ttlHours: number, now = Date.now()): Stored<T> {
  return { v, exp: now + ttlHours * 3600_000 };
}

export function unwrap<T>(raw: string | null, now = Date.now()): T | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as Stored<T>;
    return s && typeof s.exp === 'number' && s.exp > now ? s.v : null;
  } catch { return null; }
}

/** A network failure (keep the action) as opposed to an answer from the server (stop retrying). */
export function isNetworkError(e: unknown): boolean {
  const m = String((e as { message?: string })?.message ?? e ?? '').toLowerCase();
  return /failed to fetch|networkerror|network request failed|load failed|fetch failed|timeout|offline|err_internet/.test(m);
}

/** What to do with one queued action after trying to send it. */
export function settle(item: OutboxItem, outcome: { ok: true; data: unknown } | { ok: false; error: unknown }, now = Date.now()):
  { keep: true } | { keep: false; failure?: OutboxFailure } {
  if (outcome.ok) {
    const d = outcome.data as { status?: string; error?: string } | null;
    if (d && d.status === 'failed') return { keep: false, failure: { id: item.id, label: item.label, error: d.error ?? 'Refused by the server', at: now } };
    return { keep: false };
  }
  if (isNetworkError(outcome.error) && now - item.created < OUTBOX_MAX_AGE_MS) return { keep: true };
  const msg = isNetworkError(outcome.error) ? 'Not sent for 48 hours: contact support' : String((outcome.error as { message?: string })?.message ?? outcome.error).replace(/^[A-Z_]+: ?/, '');
  return { keep: false, failure: { id: item.id, label: item.label, error: msg, at: now } };
}

/** The text sent by SMS when SOS cannot reach the server. */
export function sosSmsBody(name: string, pos: { lat: number; lng: number; accuracy?: number } | null, at = new Date(), police = '117'): string {
  const time = at.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const where = pos ? `Position : https://maps.google.com/?q=${pos.lat.toFixed(5)},${pos.lng.toFixed(5)}${pos.accuracy ? ` (±${Math.round(pos.accuracy)} m)` : ''}` : 'Position inconnue';
  return `SOS MboaExpress : ${name || 'Je'} a besoin d'aide (${time}). ${where}. Appelez-moi ou ${police ? `la police (${police})` : 'la police'}.`;
}

/** An sms: link that opens the phone's messaging app (works on Android and iPhone). */
export function smsLink(phones: string[], body: string): string {
  const to = phones.map((p) => p.replace(/[^\d+]/g, '')).filter(Boolean).join(',');
  return `sms:${to}?&body=${encodeURIComponent(body)}`;
}
