// What changes when the site runs inside the store app (mobile/, Capacitor).
// No Capacitor package here: the app puts window.Capacitor in the page, and in
// a browser it is simply missing.
type Callback = (data: unknown, error?: { message?: string; code?: string }) => void;
interface Bridge {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  nativePromise: (plugin: string, method: string, options?: unknown) => Promise<unknown>;
  nativeCallback: (plugin: string, method: string, options: unknown, callback: Callback) => string;
}
const bridge = () => (window as unknown as { Capacitor?: Bridge }).Capacitor;
export const isNative = () => bridge()?.isNativePlatform?.() === true;

/** Asks the page to go back; prevented when it did. */
export const NATIVE_BACK = 'mbx:native-back';

// ---- Driver's position, also with the screen off -----------------------------
export interface NativeFix { latitude: number; longitude: number; bearing: number | null }
export function startNativeLocation(title: string, message: string, onFix: (f: NativeFix) => void, onProblem: (code: string) => void): () => void {
  const b = bridge()!;
  let alive = true;
  b.nativeCallback('BackgroundGeolocation', 'start', { backgroundTitle: title, backgroundMessage: message, requestPermissions: true, stale: false, distanceFilter: 0 }, (fix, error) => {
    if (!alive) return;
    if (error) onProblem(error.code ?? error.message ?? 'ERROR'); else if (fix) onFix(fix as NativeFix);
  });
  return () => { alive = false; void b.nativePromise('BackgroundGeolocation', 'stop', {}).catch(() => null); };
}

/** Android slows the page's own requests when the screen is off; this one is not. */
export async function nativePost(url: string, headers: Record<string, string>, data: unknown): Promise<number> {
  const r = await bridge()!.nativePromise('CapacitorHttp', 'request', { method: 'POST', url, headers, data, connectTimeout: 15_000, readTimeout: 15_000 }) as { status: number };
  return r.status;
}

// ---- Documents, sharing, back button and links ---------------------------------
/** The app has no browser tabs: receipts and certificates open over the page. */
function showDocument(src: { html: string } | { url: string }) {
  const box = document.createElement('div');
  box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true');
  box.style.cssText = 'position:fixed;inset:0;z-index:2000;background:#fff;display:flex;flex-direction:column;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)';
  const close = document.createElement('button');
  close.type = 'button'; close.setAttribute('aria-label', 'Close'); close.textContent = '✕';
  close.style.cssText = 'align-self:flex-end;width:48px;height:48px;font-size:20px;color:#0F172A';
  close.onclick = () => box.remove();
  const frame = document.createElement('iframe');
  frame.style.cssText = 'flex:1;width:100%;border:0';
  frame.setAttribute('sandbox', ''); // shown, not run: the documents only try to print themselves
  if ('html' in src) frame.srcdoc = src.html; else frame.src = src.url;
  box.append(close, frame); document.body.append(box);
}
/** Anything outside the app goes to the phone's browser. */
const goOut = (url: string) => { window.location.assign(url); };

function openInApp(url?: string | URL): Window | null {
  const to = String(url ?? '');
  if (to.startsWith('blob:')) { void fetch(to).then((r) => r.text()).then((html) => showDocument({ html })); return null; }
  if (to) { goOut(to); return null; }
  // window.open('', '_blank'), then an address or a text is given to the new tab.
  let html = '';
  const location = { set href(u: string) { goOut(u); } };
  return { location, close() { /* nothing was opened */ }, focus() { /* same */ }, document: { write: (t: string) => { html += t; }, close: () => showDocument({ html }) } } as unknown as Window;
}

export function setupNative() {
  if (!isNative()) return;
  const b = bridge()!;
  window.open = openInApp as typeof window.open;
  if (typeof navigator.share !== 'function') {
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: (d: ShareData) => b.nativePromise('Share', 'share', { title: d.title, text: d.text, url: d.url }).catch((e: { message?: string }) => {
        throw new DOMException(e?.message ?? 'Not shared', /cancel/i.test(e?.message ?? '') ? 'AbortError' : 'NotAllowedError');
      }),
    });
  }
  b.nativeCallback('App', 'addListener', { eventName: 'backButton' }, () => {
    // The window on top first, then the page, then out of the app (it keeps running).
    const windows = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].filter((d) => d.offsetParent !== null || getComputedStyle(d).position === 'fixed');
    const close = windows.pop()?.querySelector<HTMLElement>('button[aria-label="Close"], button[aria-label="Fermer"]');
    if (close) { close.click(); return; }
    if (window.dispatchEvent(new Event(NATIVE_BACK, { cancelable: true }))) void b.nativePromise('App', 'minimizeApp', {}).catch(() => null);
  });
  // A link to the site, or the return from a payment or a sign-in page.
  b.nativeCallback('App', 'addListener', { eventName: 'appUrlOpen' }, (data) => {
    try {
      const u = new URL((data as { url: string }).url);
      if (u.host === window.location.host && u.href !== window.location.href) window.location.assign(u.pathname + u.search + u.hash);
      if (u.hash) window.location.reload();
    } catch { /* not an address */ }
  });
}
