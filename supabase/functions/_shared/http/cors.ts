// CORS for functions the app calls. APP_ORIGIN may list several addresses,
// comma-separated, with * for one name part (e.g.
// "https://mboaexpress.vercel.app,https://mboaexpress-*.vercel.app").
export function originAllowed(origin: string, allowed: string[]): boolean {
  if (!origin) return false;
  return allowed.some((a) => {
    if (a === '*' || a === origin) return true;
    // "https://*.vercel.app" style patterns (Vercel preview addresses).
    if (!a.includes('*')) return false;
    const re = new RegExp(`^${a.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\/]/g, '\\$&')).join('[a-z0-9-]+')}$`, 'i');
    return re.test(origin);
  });
}

// Headers the Supabase SDK may send (newer versions add retry and tracing ones).
const SDK_HEADERS = 'authorization, x-client-info, apikey, content-type, x-retry-count, traceparent, tracestate, baggage, x-supabase-api-version, x-region';

/**
 * Vercel serves one project on several addresses (production, branch alias,
 * each deployment): https://<name>.vercel.app and https://<name>-<anything>.vercel.app.
 * When APP_ORIGIN lists a .vercel.app address, the project's other addresses are allowed too.
 */
export function vercelSibling(origin: string, allowed: string[]): boolean {
  const m = /^https:\/\/([a-z0-9-]+)\.vercel\.app$/i.exec(origin);
  if (!m) return false;
  return allowed.some((a) => {
    const base = /^https:\/\/([a-z0-9]+)(?:-[a-z0-9-]+)?\.vercel\.app$/i.exec(a)?.[1];
    return Boolean(base) && (m[1] === base || m[1].startsWith(`${base}-`));
  });
}

export function corsHeaders(request: Request, appOrigin: string | undefined): Record<string, string> {
  const origins = (appOrigin ?? '*').split(',').map((o) => o.trim().replace(/\/$/, '')).filter(Boolean);
  const origin = request.headers.get('origin') ?? '';
  // Local development always works, whatever APP_ORIGIN says.
  const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  const ok = local || originAllowed(origin, origins) || vercelSibling(origin, origins);
  // Answer the browser's preflight with the headers it says it will send (calls
  // are authorised by the bearer token, not by these headers).
  const asked = (request.headers.get('access-control-request-headers') ?? '').toLowerCase().split(',').map((h) => h.trim()).filter((h) => /^[a-z0-9-]{1,64}$/.test(h));
  const headers = [...new Set([...SDK_HEADERS.split(', '), ...asked])].join(', ');
  return {
    'Access-Control-Allow-Origin': origins.includes('*') ? '*' : ok ? origin : origins[0] ?? '*',
    'Access-Control-Allow-Headers': headers,
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin, Access-Control-Request-Headers',
  };
}

/** The first address of APP_ORIGIN, for links back to the app. */
export const appUrl = (appOrigin: string | undefined) =>
  ((appOrigin ?? '').split(',').map((o) => o.trim()).find((o) => o && !o.includes('*')) ?? '').replace(/\/$/, '');

/**
 * The address written in our own messages. The caller's address is used only when
 * it is one of ours: otherwise a message signed MboaExpress could carry any link.
 */
export function linkOrigin(caller: string | null, publicUrl: string | undefined, appOrigin: string | undefined): string {
  if (publicUrl) return publicUrl.replace(/\/$/, '');
  const list = (appOrigin ?? '').split(',').map((o) => o.trim().replace(/\/$/, '')).filter((o) => o && o !== '*');
  if (caller && (originAllowed(caller, list) || vercelSibling(caller, list))) return caller;
  return appUrl(appOrigin) || 'https://mboaexpress.vercel.app';
}
