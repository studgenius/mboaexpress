// POST /functions/v1/trip-route  { ride_id, off? }   (passenger's or driver's JWT)
// The road of the current part of the trip. The database checks who asks and how often;
// the road service gets two points and nothing about the people.
import { database, DbError } from '../_shared/payments/db.ts';
import { corsHeaders } from '../_shared/http/cors.ts';
import { askRoad, type Point } from '../_shared/routing/osrm.ts';

const env = (name: string) => Deno.env.get(name);
Deno.serve(async (request: Request) => {
  const headers = { ...corsHeaders(request, env('APP_ORIGIN')), 'Content-Type': 'application/json' };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
  if (request.method === 'OPTIONS') return new Response('ok', { headers });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const jwt = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!jwt) return json({ error: 'Sign in first.' }, 401);
  const body = await request.json().catch(() => ({}));
  if (typeof body.ride_id !== 'string') return json({ error: 'ride_id required' }, 400);
  const db = database(env);
  try {
    const c = await db.rpcAsUser('trip_route_context', { p_ride: body.ride_id, p_off: body.off === true }, jwt) as { leg: string; points: Point[] | null; km: number | null; minutes: number | null; ask: boolean; from?: Point; to?: Point } | null;
    if (!c) return json({ leg: null, points: null });
    if (c.ask && c.from && c.to) {
      const road = await askRoad(env, c.from, c.to).catch(() => null);
      if (road) {
        await db.rpcService('keep_trip_route', { p_ride: body.ride_id, p_leg: c.leg, p_points: road.points, p_km: road.km, p_minutes: road.minutes });
        return json({ leg: c.leg, ...road });
      }
    }
    return json({ leg: c.leg, points: c.points, km: c.km, minutes: c.minutes });
  } catch (error) {
    if (error instanceof DbError && error.status < 500) return json({ error: 'Not allowed' }, 403);
    console.error('trip-route failed', error instanceof Error ? error.message : 'unknown');
    return json({ error: 'Not available' }, 503);
  }
});
