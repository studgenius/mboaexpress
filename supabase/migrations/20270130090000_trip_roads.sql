-- The road of a trip: from the driver to the pickup, then to the destination. Asked once per
-- part of the trip by the trip-route function and kept for the two people of the trip; asked
-- again only when the driver leaves that road. Limits: one question a second, a number a day.
-- Safe to run twice.

INSERT INTO app_settings (key, value) VALUES ('routing', '{"daily_max": 1500}') ON CONFLICT (key) DO NOTHING;
CREATE TABLE IF NOT EXISTS trip_routes (
  ride_id uuid NOT NULL REFERENCES ride_requests(id) ON DELETE CASCADE,
  leg text NOT NULL CHECK (leg IN ('approach', 'trip')),
  driver_id uuid, points jsonb, km numeric, minutes numeric,
  asks integer NOT NULL DEFAULT 0, asked_at timestamptz, made_at timestamptz,
  PRIMARY KEY (ride_id, leg)
);
CREATE INDEX IF NOT EXISTS trip_routes_asked ON trip_routes (asked_at);
CREATE TABLE IF NOT EXISTS route_gate (one boolean PRIMARY KEY DEFAULT true CHECK (one), last_at timestamptz NOT NULL DEFAULT '-infinity', day date NOT NULL DEFAULT current_date, n integer NOT NULL DEFAULT 0);
INSERT INTO route_gate DEFAULT VALUES ON CONFLICT DO NOTHING;
ALTER TABLE trip_routes ENABLE ROW LEVEL SECURITY;
ALTER TABLE route_gate ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON trip_routes, route_gate FROM PUBLIC, anon, authenticated;
GRANT ALL ON trip_routes, route_gate TO service_role;

-- For the passenger and the driver of the trip: the road kept, or the two ends to ask for.
CREATE OR REPLACE FUNCTION public.trip_route_context(p_ride uuid, p_off boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE r ride_requests%ROWTYPE; x trip_routes%ROWTYPE; l record; part text; a_lat double precision; a_lng double precision; b_lat double precision; b_lng double precision; ask boolean := false;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND auth.uid() IN (user_id, driver_id);
  IF r.id IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF r.driver_id IS NULL OR r.status NOT IN ('accepted', 'arrived', 'in_progress') THEN RETURN NULL; END IF;
  part := CASE WHEN r.status = 'in_progress' THEN 'trip' ELSE 'approach' END;
  SELECT latitude, longitude INTO l FROM user_locations WHERE user_id = r.driver_id;
  SELECT * INTO x FROM trip_routes WHERE ride_id = r.id AND leg = part;
  -- Another driver: another road.
  IF x.ride_id IS NOT NULL AND x.driver_id IS DISTINCT FROM r.driver_id THEN DELETE FROM trip_routes WHERE ride_id = r.id AND leg = part; x := NULL; END IF;
  IF part = 'trip' THEN
    b_lat := r.destination_lat; b_lng := r.destination_lng;
    a_lat := CASE WHEN p_off THEN coalesce(l.latitude, r.pickup_lat) ELSE r.pickup_lat END; a_lng := CASE WHEN p_off THEN coalesce(l.longitude, r.pickup_lng) ELSE r.pickup_lng END;
  ELSE a_lat := l.latitude; a_lng := l.longitude; b_lat := r.pickup_lat; b_lng := r.pickup_lng; END IF;
  IF a_lat IS NOT NULL AND a_lng IS NOT NULL AND b_lat IS NOT NULL AND b_lng IS NOT NULL
     AND (x.points IS NULL OR (p_off AND x.made_at < now() - interval '60 seconds'))
     AND coalesce(x.asks, 0) < 8 AND (x.asked_at IS NULL OR x.asked_at < now() - interval '30 seconds') THEN
    UPDATE route_gate SET last_at = clock_timestamp(), n = CASE WHEN day = current_date THEN n + 1 ELSE 1 END, day = current_date
     WHERE last_at < clock_timestamp() - interval '1 second' AND (day <> current_date OR n < coalesce((SELECT (value ->> 'daily_max')::int FROM app_settings WHERE key = 'routing'), 1500));
    ask := FOUND;
    IF ask THEN
      INSERT INTO trip_routes (ride_id, leg, driver_id, asks, asked_at) VALUES (r.id, part, r.driver_id, 1, now())
      ON CONFLICT (ride_id, leg) DO UPDATE SET asks = trip_routes.asks + 1, asked_at = now();
      DELETE FROM trip_routes WHERE asked_at < now() - interval '2 days';
    END IF;
  END IF;
  -- To about ten metres: enough for a street, and nothing says who travels.
  RETURN jsonb_build_object('leg', part, 'points', x.points, 'km', x.km, 'minutes', x.minutes, 'ask', ask)
    || CASE WHEN ask THEN jsonb_build_object('from', jsonb_build_array(round(a_lat::numeric, 4), round(a_lng::numeric, 4)), 'to', jsonb_build_array(round(b_lat::numeric, 4), round(b_lng::numeric, 4))) ELSE '{}'::jsonb END;
END $f$;

CREATE OR REPLACE FUNCTION public.keep_trip_route(p_ride uuid, p_leg text, p_points jsonb, p_km numeric, p_minutes numeric)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $f$
  UPDATE trip_routes SET points = p_points, km = p_km, minutes = p_minutes, made_at = now() WHERE ride_id = p_ride AND leg = p_leg AND jsonb_typeof(p_points) = 'array' AND jsonb_array_length(p_points) BETWEEN 2 AND 2000;
$f$;

-- The driver's position, for the passenger and now for the driver's own map.
-- Test project only: a test driver whose phone sends nothing (testing from abroad) follows the
-- road at 40 km/h, and the answer says that it is simulated.
CREATE OR REPLACE FUNCTION public.trip_driver_position(p_ride uuid)
RETURNS TABLE(lat double precision, lng double precision, heading double precision, kind text, updated_at timestamptz, simulated boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE pts jsonb; left_m double precision; seg double precision; a_lat double precision; a_lng double precision; b_lat double precision; b_lng double precision; i int; f double precision;
BEGIN
  SELECT l.latitude, l.longitude, l.heading, public.vehicle_kind(p.vehicle_type), l.updated_at, false INTO lat, lng, heading, kind, updated_at, simulated
    FROM ride_requests r JOIN profiles p ON p.id = r.driver_id JOIN user_locations l ON l.user_id = r.driver_id
   WHERE r.id = p_ride AND (auth.uid() IN (r.user_id, r.driver_id) OR public.is_admin()) AND r.status NOT IN ('searching', 'completed', 'cancelled', 'expired');
  IF NOT FOUND THEN RETURN; END IF;
  IF updated_at < now() - interval '1 minute' AND EXISTS (SELECT 1 FROM app_settings WHERE key = 'demo_wallet_topups' AND value = 'true'::jsonb) THEN
    SELECT t.points, extract(epoch FROM now() - t.made_at) * 11.1 INTO pts, left_m
      FROM ride_requests r JOIN auth.users u ON u.id = r.driver_id JOIN trip_routes t ON t.ride_id = r.id AND t.leg = CASE WHEN r.status = 'in_progress' THEN 'trip' ELSE 'approach' END
     WHERE r.id = p_ride AND u.email LIKE 'tester.%@mboa.test' AND t.points IS NOT NULL;
    IF pts IS NOT NULL THEN
      a_lat := (pts #>> '{0,0}')::float8; a_lng := (pts #>> '{0,1}')::float8;
      FOR i IN 1 .. jsonb_array_length(pts) - 1 LOOP
        b_lat := (pts -> i ->> 0)::float8; b_lng := (pts -> i ->> 1)::float8;
        seg := public.geo_distance_m(a_lat, a_lng, b_lat, b_lng);
        IF seg > 0 THEN
          f := least(1, left_m / seg);
          lat := a_lat + (b_lat - a_lat) * f; lng := a_lng + (b_lng - a_lng) * f;
          heading := (degrees(atan2((b_lng - a_lng) * cos(radians(a_lat)), b_lat - a_lat)) + 360)::numeric % 360;
          left_m := left_m - seg; EXIT WHEN left_m <= 0;
        END IF;
        a_lat := b_lat; a_lng := b_lng;
      END LOOP;
      updated_at := now(); simulated := true;
    END IF;
  END IF;
  RETURN NEXT;
END $f$;

REVOKE ALL ON FUNCTION public.trip_route_context(uuid, boolean), public.keep_trip_route(uuid, text, jsonb, numeric, numeric), public.trip_driver_position(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trip_route_context(uuid, boolean), public.trip_driver_position(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.keep_trip_route(uuid, text, jsonb, numeric, numeric) TO service_role;
