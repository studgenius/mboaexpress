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

export function corsHeaders(request: Request, appOrigin: string | undefined): Record<string, string> {
  const origins = (appOrigin ?? '*').split(',').map((o) => o.trim().replace(/\/$/, '')).filter(Boolean);
  const origin = request.headers.get('origin') ?? '';
  // Local development always works, whatever APP_ORIGIN says.
  const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  return {
    'Access-Control-Allow-Origin': origins.includes('*') ? '*' : (local || originAllowed(origin, origins)) ? origin : origins[0] ?? '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
}

/** The first address of APP_ORIGIN, for links back to the app. */
export const appUrl = (appOrigin: string | undefined) =>
  ((appOrigin ?? '').split(',').map((o) => o.trim()).find((o) => o && !o.includes('*')) ?? '').replace(/\/$/, '');
