// When a page fails, the team learns it: the message, the page and the kind of phone. The server takes
// out names, numbers and keys, and keeps twenty a day at most for one person.
import { supabase } from '@/lib/supabase';
import { APP_VERSION } from '@/lib/version';

let page = 'home';
export const nowOn = (view: string) => { page = view; };
const sent = new Set<string>();
// The network, an old tab, an extension of the browser: nothing the team can repair.
const NOISE = /failed to fetch|load failed|networkerror|network request|dynamically imported module|importing a module|ResizeObserver|AbortError|aborted|chrome-extension|moz-extension|Script error|QUOTE_|NOT_AUTHENTICATED/i;
export function reportFault(error: unknown): void {
  const e = error as { message?: string; stack?: string } | null;
  const message = String(e?.message ?? error ?? '').slice(0, 300);
  if (!message || NOISE.test(message) || NOISE.test(String(e?.stack ?? '')) || !navigator.onLine || !import.meta.env.PROD) return;
  const key = `${page}|${message}`;
  if (sent.has(key) || sent.size > 15) return;
  sent.add(key);
  const ua = navigator.userAgent;
  void supabase.rpc('report_app_error', { p_message: message, p_page: page, p_stack: String(e?.stack ?? '').replace(/https?:\/\/[^/\s]+/g, '').slice(0, 1200), p_version: APP_VERSION, p_phone: /iPhone|iPad/.test(ua) ? 'iphone' : /Android/.test(ua) ? 'android' : 'computer' }).then(() => undefined, () => undefined);
}
export function watchFaults(): void {
  window.addEventListener('error', (e) => reportFault(e.error ?? e.message));
  window.addEventListener('unhandledrejection', (e) => reportFault(e.reason));
}
