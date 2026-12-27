// POST /functions/v1/place-search  { q, country }   (JWT of the person typing)
// Places for the letters typed. The database checks who asks and how often, and keeps the
// answers; the map service gets the letters and nothing about the person.
import { database, DbError } from '../_shared/payments/db.ts';
import { corsHeaders } from '../_shared/http/cors.ts';
import { askPlaces, askPolice, POLICE, type Found } from '../_shared/places/photon.ts';

const env = (name: string) => Deno.env.get(name);
Deno.serve(async (request: Request) => {
  const headers = { ...corsHeaders(request, env('APP_ORIGIN')), 'Content-Type': 'application/json' };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
  if (request.method === 'OPTIONS') return new Response('ok', { headers });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const jwt = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!jwt) return json({ error: 'Sign in first.' }, 401);
  const body = await request.json().catch(() => ({}));
  if (typeof body.q !== 'string') return json({ error: 'q required' }, 400);
  const db = database(env);
  try {
    const c = await db.rpcAsUser('place_question', { p_q: body.q, p_country: typeof body.country === 'string' ? body.country : 'CM' }, jwt) as { places: Found[]; ask: boolean; later?: boolean; q?: string; country?: string };
    if (c.ask && c.q && c.country) {
      const places = await (POLICE.test(c.q) ? askPolice : askPlaces)(env, c.q, c.country).catch(() => null);
      if (places) { await db.rpcService('keep_places', { p_q: c.q, p_country: c.country, p_places: places }); return json({ places }); }
    }
    return json({ places: c.places, ...(c.later ? { later: true } : {}) });
  } catch (error) {
    if (error instanceof DbError && error.status < 500) return json({ error: 'Not allowed' }, 403);
    console.error('place-search failed', error instanceof Error ? error.message : 'unknown');
    return json({ error: 'Not available' }, 503);
  }
});
