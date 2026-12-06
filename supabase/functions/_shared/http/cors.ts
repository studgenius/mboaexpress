// CORS for functions the app calls. APP_ORIGIN may list several addresses,
// comma-separated (e.g. "https://mboaexpress.vercel.app,http://localhost:5173").
export function corsHeaders(request: Request, appOrigin: string | undefined): Record<string, string> {
  const origins = (appOrigin ?? '*').split(',').map((o) => o.trim().replace(/\/$/, '')).filter(Boolean);
  const origin = request.headers.get('origin') ?? '';
  return {
    'Access-Control-Allow-Origin': origins.includes('*') ? '*' : origins.includes(origin) ? origin : origins[0] ?? '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
}

/** The first address of APP_ORIGIN, for links back to the app. */
export const appUrl = (appOrigin: string | undefined) => (appOrigin ?? '').split(',')[0].trim().replace(/\/$/, '');
