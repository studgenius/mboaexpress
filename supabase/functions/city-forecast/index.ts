// POST /functions/v1/city-forecast  { country, city? }
// The weather of the next hours and the pace of the roads in a city of the app. The same
// answer for everyone: no account, no position, nothing kept about who asks.
import { database } from '../_shared/payments/db.ts';
import { corsHeaders } from '../_shared/http/cors.ts';
import { askMet } from '../_shared/forecast/met.ts';

const env = (name: string) => Deno.env.get(name);
Deno.serve(async (request: Request) => {
  const headers = { ...corsHeaders(request, env('APP_ORIGIN')), 'Content-Type': 'application/json' };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
  if (request.method === 'OPTIONS') return new Response('ok', { headers });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const body = await request.json().catch(() => ({}));
  const country = typeof body.country === 'string' && /^[A-Za-z]{2}$/.test(body.country) ? body.country.toUpperCase() : 'CM';
  const city = typeof body.city === 'string' ? body.city.slice(0, 60) : null;
  try {
    const db = database(env);
    const w = await db.rpcService('weather_turn', { p_country: country, p_city: city }) as { id: string; city: string; lat: number; lng: number; timezone: string; ask: boolean; hours: unknown[]; at: string | null; roads: unknown } | null;
    if (!w) return json({ error: 'No city' }, 404);
    if (w.ask) {
      const fresh = await askMet(Number(w.lat), Number(w.lng)).catch(() => null);
      if (fresh) { w.hours = fresh.hours; w.at = new Date().toISOString(); await db.rpcService('keep_weather', { p_city: w.id, p_hours: fresh.hours, p_expires: fresh.expires }); }
    }
    return json({ city: w.city, timezone: w.timezone, hours: w.hours, at: w.at, roads: w.roads });
  } catch (error) {
    console.error('city-forecast failed', error);
    return json({ error: 'Not available' }, 503);
  }
});
