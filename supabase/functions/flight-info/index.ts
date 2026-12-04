// POST /functions/v1/flight-info  { ride_id }   (driver's or passenger's JWT)
// Flight status and a short briefing for an airport trip. The database
// checks that the caller is on this ride; results are cached 10 minutes per
// flight and day to limit paid API calls.

import { database, DbError } from '../_shared/payments/db.ts';
import { briefing, fetchFlight, type FlightContext, type FlightInfo } from '../_shared/flights/flights.ts';

const env = (name: string) => Deno.env.get(name);
const cors = {
  'Access-Control-Allow-Origin': env('APP_ORIGIN') ?? '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const userJwt = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!userJwt) return json({ error: 'Sign in first.' }, 401);
  const { ride_id } = await request.json().catch(() => ({}));
  if (typeof ride_id !== 'string') return json({ error: 'ride_id required' }, 400);

  const db = database(env);
  try {
    const ctx = await db.rpcAsUser('flight_lookup_context', { p_ride: ride_id }, userJwt) as FlightContext;
    let info = await db.rpcService('flight_cache_get', { p_flight: ctx.flight_number, p_date: ctx.flight_date, p_max_age_min: 10 }) as FlightInfo | null;
    let cached = Boolean(info);
    if (!info) {
      info = await fetchFlight(env, ctx);
      cached = false;
      if (info) await db.rpcService('flight_cache_put', { p_flight: ctx.flight_number, p_date: ctx.flight_date, p_data: info });
    }
    const brief = await briefing(env, ctx, info);
    return json({ context: ctx, info, briefing: brief, live: Boolean(info), cached, checked_at: new Date().toISOString() });
  } catch (error) {
    if (error instanceof DbError && /NO_FLIGHT/.test(error.message)) return json({ error: 'No flight number on this trip.' }, 404);
    if (error instanceof DbError && (error.status === 401 || error.status === 403 || /NOT_ALLOWED/.test(error.message))) return json({ error: 'Not your trip.' }, 403);
    console.error('flight-info failed', error);
    return json({ error: 'Could not get flight details.' }, 500);
  }
});
