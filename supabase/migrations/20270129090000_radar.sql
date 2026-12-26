-- The map around the pickup: taxis, private cars and motos drawn apart, and the real circle
-- in which drivers are being asked. Positions stay rounded to about 100 m, without a name;
-- where the law forbids it (hide_nearby) nothing is shown. Safe to run twice.

CREATE OR REPLACE FUNCTION public.nearby_drivers(p_lat double precision, p_lng double precision)
 RETURNS TABLE(lat double precision, lng double precision, kind text, heading double precision, distance_km double precision)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  radius numeric := public.live_map_setting('radius_km', 6);
  stale numeric := public.live_map_setting('stale_minutes', 5);
  max_rows int := public.live_map_setting('max_vehicles', 25);
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  -- Forbidden before a booking in some countries (France).
  IF public.market_value('hide_nearby') IS NOT NULL THEN RETURN; END IF;
  IF p_lat IS NULL OR p_lng IS NULL OR abs(p_lat) > 90 OR abs(p_lng) > 180 THEN RETURN; END IF;
  RETURN QUERY
    SELECT round(l.latitude::numeric, 3)::double precision,
           round(l.longitude::numeric, 3)::double precision,
           CASE WHEN public.vehicle_kind(p.vehicle_type) = 'car' AND p.deluxe_approved THEN 'private' ELSE public.vehicle_kind(p.vehicle_type) END,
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
END $function$;

-- The passenger's own search: how far drivers are asked now, and how many were.
CREATE OR REPLACE FUNCTION public.ride_search(p_ride uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT jsonb_build_object('km', CASE coalesce(d.wave, 1) WHEN 2 THEN dispatch_setting('wide_km', 6) WHEN 3 THEN dispatch_setting('max_km', 15) ELSE dispatch_setting('near_km', 3) END,
    'asked', (SELECT count(*) FROM job_offers o WHERE o.kind = 'ride' AND o.job_id = r.id))
    FROM ride_requests r LEFT JOIN job_dispatch d ON d.kind = 'ride' AND d.job_id = r.id
   WHERE r.id = p_ride AND r.user_id = auth.uid() AND r.status = 'searching';
$f$;
REVOKE ALL ON FUNCTION public.ride_search(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ride_search(uuid) TO authenticated;
