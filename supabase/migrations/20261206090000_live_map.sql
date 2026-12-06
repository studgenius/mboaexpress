/*
  Live map: drivers share their position while online; customers see

  - nearby_drivers(): approximate positions (about 100 m) and vehicle kind of
    online, approved drivers near a point, with no names or ids. Used to draw
    vehicles on the booking map and show availability.
  - assigned_driver_location(): the exact position of the driver assigned to
    the caller's own ride, only while that ride is under way.

  Positions live in user_locations (already purged after 30 days by
  purge_expired_personal_data). Safe to run more than once.
*/

ALTER TABLE public.user_locations ADD COLUMN IF NOT EXISTS heading double precision;
CREATE INDEX IF NOT EXISTS idx_user_locations_updated ON public.user_locations (updated_at);

INSERT INTO public.app_settings (key, value)
VALUES ('live_map', jsonb_build_object('stale_minutes', 5, 'radius_km', 6, 'max_vehicles', 25))
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.live_map_setting(p_key text, p_default numeric)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE((SELECT (value ->> p_key)::numeric FROM app_settings WHERE key = 'live_map'), p_default);
$$;

CREATE OR REPLACE FUNCTION public.distance_km(lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision)
RETURNS double precision LANGUAGE sql IMMUTABLE AS $$
  SELECT 6371 * 2 * asin(sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2) +
    cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)));
$$;

CREATE OR REPLACE FUNCTION public.nearby_drivers(p_lat double precision, p_lng double precision)
RETURNS TABLE (lat double precision, lng double precision, kind text, heading double precision, distance_km double precision)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  radius numeric := public.live_map_setting('radius_km', 6);
  stale numeric := public.live_map_setting('stale_minutes', 5);
  max_rows int := public.live_map_setting('max_vehicles', 25);
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF p_lat IS NULL OR p_lng IS NULL OR abs(p_lat) > 90 OR abs(p_lng) > 180 THEN RETURN; END IF;
  RETURN QUERY
    SELECT round(l.latitude::numeric, 3)::double precision,
           round(l.longitude::numeric, 3)::double precision,
           public.vehicle_kind(p.vehicle_type),
           round((l.heading / 15)::numeric) * 15::double precision,
           round(public.distance_km(p_lat, p_lng, l.latitude, l.longitude)::numeric, 1)::double precision
      FROM user_locations l
      JOIN profiles p ON p.id = l.user_id
     WHERE p.role IN ('driver', 'owner')
       AND p.is_online
       AND p.provider_status IN ('approved', 'active')
       AND public.vehicle_kind(p.vehicle_type) IS NOT NULL
       AND NOT public.is_isolated(p.id)
       AND p.id <> auth.uid()
       AND l.updated_at > now() - make_interval(mins => stale::int)
       AND public.distance_km(p_lat, p_lng, l.latitude, l.longitude) <= radius
       AND NOT EXISTS (SELECT 1 FROM ride_requests r WHERE r.driver_id = p.id
                        AND r.status NOT IN ('searching', 'completed', 'cancelled', 'expired'))
     ORDER BY 5
     LIMIT max_rows;
END $$;
REVOKE ALL ON FUNCTION public.nearby_drivers(double precision, double precision) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nearby_drivers(double precision, double precision) TO authenticated;

CREATE OR REPLACE FUNCTION public.assigned_driver_location(p_ride uuid)
RETURNS TABLE (lat double precision, lng double precision, heading double precision, kind text, updated_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN QUERY
    SELECT l.latitude, l.longitude, l.heading, public.vehicle_kind(p.vehicle_type), l.updated_at
      FROM ride_requests r
      JOIN profiles p ON p.id = r.driver_id
      JOIN user_locations l ON l.user_id = r.driver_id
     WHERE r.id = p_ride
       AND (r.user_id = auth.uid() OR public.is_admin())
       AND r.status NOT IN ('searching', 'completed', 'cancelled', 'expired');
END $$;
REVOKE ALL ON FUNCTION public.assigned_driver_location(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assigned_driver_location(uuid) TO authenticated;
