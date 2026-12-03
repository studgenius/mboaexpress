/*
  Unified app: server-side trip pricing from coordinates.

  The web booking flow priced trips from a distance the browser made up
  (journey-ai.ts used Math.random), and quote_rides trusted whatever distance
  the client sent. quote_trip brings over the native app's server-side
  pricing approach: the client sends pickup/destination coordinates, the
  database computes the distance and duration itself, then prices with
  service_config through quote_rides.

  After this migration clients can no longer call quote_rides directly.
  Deploy the web client from this branch together with it.
*/

BEGIN;

CREATE OR REPLACE FUNCTION public.trip_estimate(
  p_pickup_lat double precision, p_pickup_lng double precision,
  p_dest_lat double precision, p_dest_lng double precision
) RETURNS TABLE (distance_km numeric, duration_min integer, is_intercity boolean)
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  straight double precision;
  road double precision;
  intercity boolean;
BEGIN
  IF p_pickup_lat IS NULL OR p_pickup_lng IS NULL OR p_dest_lat IS NULL OR p_dest_lng IS NULL
     OR abs(p_pickup_lat) > 90 OR abs(p_dest_lat) > 90
     OR abs(p_pickup_lng) > 180 OR abs(p_dest_lng) > 180 THEN
    RAISE EXCEPTION 'INVALID_COORDINATES';
  END IF;

  -- Haversine (km), same formula as lib/server/pricing.ts in the native app.
  straight := 2 * 6371.0088 * asin(least(1, sqrt(
      sin(radians(p_dest_lat - p_pickup_lat) / 2) ^ 2
    + cos(radians(p_pickup_lat)) * cos(radians(p_dest_lat))
      * sin(radians(p_dest_lng - p_pickup_lng) / 2) ^ 2)));

  IF straight < 0.05 THEN RAISE EXCEPTION 'TRIP_TOO_SHORT'; END IF;

  road := straight * 1.35;            -- straight line -> typical road distance
  IF road > 2000 THEN RAISE EXCEPTION 'TRIP_TOO_LONG'; END IF;
  intercity := road > 60;

  distance_km := round(road::numeric, 1);
  -- City traffic ~22 km/h; highway between cities ~60 km/h.
  duration_min := greatest(1, ceil(road / CASE WHEN intercity THEN 60 ELSE 22 END * 60))::integer;
  is_intercity := intercity;
  RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.quote_trip(
  p_country_code text,
  p_pickup_lat double precision, p_pickup_lng double precision,
  p_dest_lat double precision, p_dest_lng double precision,
  p_passengers integer DEFAULT 1
) RETURNS TABLE (
  quote_id uuid, service_type text, total integer, capacity integer,
  expires_at timestamptz, distance_km numeric, duration_min integer, is_intercity boolean
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE est record;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;

  SELECT * INTO est FROM trip_estimate(p_pickup_lat, p_pickup_lng, p_dest_lat, p_dest_lng);

  RETURN QUERY
  SELECT q.quote_id, q.service_type, q.total, q.capacity, q.expires_at,
         est.distance_km, est.duration_min, est.is_intercity
  FROM quote_rides(p_country_code, est.distance_km, est.duration_min, p_passengers, est.is_intercity) q;
END;
$$;

REVOKE ALL ON FUNCTION public.quote_trip(text, double precision, double precision, double precision, double precision, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.quote_trip(text, double precision, double precision, double precision, double precision, integer) TO authenticated;

-- Clients may no longer pick their own distance. quote_trip (SECURITY
-- DEFINER) still calls quote_rides as the function owner.
DO $$
DECLARE f regprocedure;
BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p
           WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'quote_rides'
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
END $$;

-- Where the passenger is, so drivers can be dispatched (filled by the app).
ALTER TABLE public.ride_requests
  ADD COLUMN IF NOT EXISTS pickup_lat double precision,
  ADD COLUMN IF NOT EXISTS pickup_lng double precision,
  ADD COLUMN IF NOT EXISTS destination_lat double precision,
  ADD COLUMN IF NOT EXISTS destination_lng double precision;

-- Coordinates for the seeded landmarks can be added here by an admin; the web
-- app uses them before falling back to Google geocoding.

COMMIT;
