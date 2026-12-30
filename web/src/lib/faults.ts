// When a page fails, the team learns it: the message, the page and the kind of phone. The server takes
// out names, numbers and keys, and keeps twenty a day at most for one person.
import { supabase } from '@/lib/supabase';
import { APP_VERSION } from '@/lib/version';

let page = 'home';
/** The last steps before a fault: a page, a tap, the network, a refusal of the server. Never a word that was typed or shown. */
interface Crumb { k: 'page' | 'tap' | 'net' | 'server'; v: string; t: number }
let crumbs: Crumb[] = [];
export const leave = (k: Crumb['k'], v: string) => { crumbs = [...crumbs.slice(-14), { k, v, t: Date.now() }]; };
export const nowOn = (view: string) => { page = view; leave('page', view); };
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
  const ua = navigator.userAgent, phone = /iPhone|iPad/.test(ua) ? 'iphone' : /Android/.test(ua) ? 'android' : 'computer', now = Date.now();
  const way = crumbs.map((c) => ({ k: c.k, v: c.v, s: Math.round((now - c.t) / 1000) })), net = (navigator as { connection?: { effectiveType?: string } }).connection?.effectiveType ?? '';
  void supabase.rpc('report_app_error', { p_message: message, p_page: page, p_stack: String(e?.stack ?? '').replace(/https?:\/\/[^/\s]+/g, '').slice(0, 1200), p_version: APP_VERSION, p_phone: phone }).then(() => supabase.rpc('report_app_moment', { p_message: message, p_page: page, p_version: APP_VERSION, p_phone: phone, p_net: net, p_crumbs: way })).then(() => undefined, () => undefined);
}
export function watchFaults(): void {
  window.addEventListener('error', (e) => reportFault(e.error ?? e.message));
  window.addEventListener('unhandledrejection', (e) => reportFault(e.reason));
  window.addEventListener('offline', () => leave('net', 'offline')); window.addEventListener('online', () => leave('net', 'online'));
  // What kind of thing was touched, not its words: they can hold a name.
  document.addEventListener('click', (e) => { const el = (e.target as Element | null)?.closest?.('button, a, input, select, textarea, [role=button]'); if (el) leave('tap', el.tagName === 'A' ? 'link' : el.tagName.toLowerCase() === 'input' ? `field ${(el as HTMLInputElement).type}` : el.tagName.toLowerCase()); }, { capture: true, passive: true });
}
