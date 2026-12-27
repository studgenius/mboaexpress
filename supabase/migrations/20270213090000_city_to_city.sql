-- Other cities (tester feedback, 27 December 2026): one price from city to city, with the
-- drop-off anywhere in the city of arrival, and the exact place agreed in writing.

-- The city a point belongs to: the nearest one within 20 km of its centre.
CREATE OR REPLACE FUNCTION public.city_at(p_lat double precision, p_lng double precision)
RETURNS TABLE(name text, lat double precision, lng double precision, km double precision)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT c.name, c.latitude, c.longitude, geo_distance_m(p_lat, p_lng, c.latitude, c.longitude)::float8 / 1000
  FROM country_cities c WHERE c.latitude IS NOT NULL AND abs(c.latitude - p_lat) < 0.3 AND abs(c.longitude - p_lng) < 0.4
    AND geo_distance_m(p_lat, p_lng, c.latitude, c.longitude) <= 20000
  ORDER BY geo_distance_m(p_lat, p_lng, c.latitude, c.longitude) LIMIT 1
$$;

-- Distance of a long trip: between the two city centres when both ends are in a known city,
-- so that the district never changes the price. Otherwise between the two points.
CREATE OR REPLACE FUNCTION public.long_trip_estimate(p_pickup_lat double precision, p_pickup_lng double precision, p_dest_lat double precision, p_dest_lng double precision)
RETURNS TABLE(distance_km numeric, duration_min integer, is_intercity boolean, from_city text, to_city text, city_drop boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
#variable_conflict use_column
DECLARE a record; b record; e record; raw record;
BEGIN
  SELECT * INTO raw FROM trip_estimate(p_pickup_lat, p_pickup_lng, p_dest_lat, p_dest_lng);
  SELECT * INTO a FROM city_at(p_pickup_lat, p_pickup_lng);
  SELECT * INTO b FROM city_at(p_dest_lat, p_dest_lng);
  IF a.name IS NULL OR b.name IS NULL OR a.name = b.name THEN
    RETURN QUERY SELECT raw.distance_km, raw.duration_min, raw.is_intercity, a.name, b.name, false; RETURN;
  END IF;
  SELECT * INTO e FROM trip_estimate(a.lat, a.lng, b.lat, b.lng);
  RETURN QUERY SELECT e.distance_km, e.duration_min, (e.is_intercity OR raw.is_intercity), a.name, b.name, b.km < 1;
END $$;
REVOKE ALL ON FUNCTION public.city_at(double precision, double precision) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.long_trip_estimate(double precision, double precision, double precision, double precision) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.city_at(double precision, double precision) TO service_role;
GRANT EXECUTE ON FUNCTION public.long_trip_estimate(double precision, double precision, double precision, double precision) TO service_role;

CREATE OR REPLACE FUNCTION public.quote_long_trip(p_country_code text, p_pickup_lat double precision, p_pickup_lng double precision, p_dest_lat double precision, p_dest_lng double precision, p_passengers integer DEFAULT 1, p_back text DEFAULT 'one_way'::text, p_nights integer DEFAULT 0, p_lodged boolean DEFAULT false)
 RETURNS TABLE(quote_id uuid, service_type text, total integer, capacity integer, expires_at timestamp with time zone, distance_km numeric, duration_min integer, is_intercity boolean, parts jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
DECLARE est record; sv text; pr jsonb; cap int; qid uuid; ends timestamptz := now() + interval '10 minutes';
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF p_passengers IS NULL OR p_passengers < 1 OR p_passengers > 8 THEN RAISE EXCEPTION 'TOO_MANY_PASSENGERS'; END IF;
  IF crosses_border(p_pickup_lat, p_pickup_lng, p_dest_lat, p_dest_lng) THEN RAISE EXCEPTION 'CROSS_BORDER: this trip crosses a border, book the ride to the border post'; END IF;
  SELECT * INTO est FROM long_trip_estimate(p_pickup_lat, p_pickup_lng, p_dest_lat, p_dest_lng);
  IF NOT est.is_intercity THEN RAISE EXCEPTION 'NOT_INTERCITY: this trip is within one city, book a normal ride'; END IF;
  FOREACH sv IN ARRAY ARRAY['intercity', 'own_car'] LOOP
    SELECT c.max_passengers INTO cap FROM service_config c WHERE c.service_type = sv AND c.is_active;
    CONTINUE WHEN cap IS NULL OR cap < p_passengers;
    pr := long_trip_price(sv, est.distance_km, est.duration_min, p_back, p_nights, p_lodged);
    INSERT INTO ride_quotes (user_id, country_code, service_type, total, capacity, distance_km, duration_min, is_intercity, expires_at, base_total, details)
    VALUES (auth.uid(), upper(coalesce(p_country_code, 'CM')), sv, (pr ->> 'total')::int, cap, est.distance_km, est.duration_min, true, ends, (pr ->> 'total')::int,
      jsonb_build_object('back', p_back, 'nights', pr -> 'nights', 'lodged', coalesce(p_lodged, false) AND p_back = 'stay', 'parts', pr)) RETURNING id INTO qid;
    RETURN QUERY SELECT qid, sv, (pr ->> 'total')::int, cap, ends, est.distance_km, est.duration_min, true, pr;
  END LOOP;
END $function$;

CREATE OR REPLACE FUNCTION public.book_long_trip(p_quote_id uuid, p_pickup text, p_destination text, p_pickup_lat double precision, p_pickup_lng double precision, p_dest_lat double precision, p_dest_lng double precision, p_payment_method text, p_passengers integer DEFAULT 1, p_scheduled_time timestamp with time zone DEFAULT NULL::timestamp with time zone, p_luggage integer DEFAULT 0, p_pickup_note text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE q ride_quotes%ROWTYPE; est record; ride uuid; b text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO q FROM ride_quotes WHERE id = p_quote_id AND user_id = auth.uid();
  IF q.id IS NULL THEN RAISE EXCEPTION 'QUOTE_NOT_FOUND'; END IF;
  IF q.service_type NOT IN ('intercity', 'own_car') OR NOT q.is_intercity THEN RAISE EXCEPTION 'WRONG_QUOTE'; END IF;
  IF NOT service_open('intercity') THEN RAISE EXCEPTION 'SERVICE_CLOSED: this service is not open in this country yet' USING ERRCODE = '42501'; END IF;
  IF p_scheduled_time IS NULL THEN RAISE EXCEPTION 'TIME_REQUIRED: choose when to leave'; END IF;
  IF p_scheduled_time < now() - interval '10 minutes' OR p_scheduled_time > now() + interval '60 days' THEN RAISE EXCEPTION 'INVALID_TIME'; END IF;
  IF coalesce(p_luggage, 0) NOT BETWEEN 0 AND 10 THEN RAISE EXCEPTION 'INVALID_LUGGAGE'; END IF;
  SELECT * INTO est FROM long_trip_estimate(p_pickup_lat, p_pickup_lng, p_dest_lat, p_dest_lng);
  IF abs(est.distance_km - q.distance_km) > 1 THEN RAISE EXCEPTION 'QUOTE_MISMATCH'; END IF;
  b := coalesce(q.details ->> 'back', 'one_way');
  ride := book_ride_from_quote(p_quote_id, p_pickup, p_destination, p_payment_method, coalesce(p_passengers, 1), p_scheduled_time, NULL, nullif(trim(coalesce(p_pickup_note, '')), ''), NULL,
    CASE WHEN q.service_type = 'own_car' THEN 'driver_only' ELSE 'driver_and_vehicle' END, NULL, false);
  UPDATE ride_requests SET vehicle_type = 'Car', luggage_count = coalesce(p_luggage, 0), intercity_mode = 'private', trip_type = CASE b WHEN 'one_way' THEN 'one_way' WHEN 'same_day' THEN 'round_trip' ELSE 'multi_day' END,
    long_trip = coalesce(q.details, jsonb_build_object('back', 'one_way', 'nights', 0, 'lodged', false)) || jsonb_build_object('km', est.distance_km, 'min', est.duration_min, 'from_city', est.from_city, 'to_city', est.to_city, 'city_drop', est.city_drop),
    pickup_lat = p_pickup_lat, pickup_lng = p_pickup_lng, destination_lat = p_dest_lat, destination_lng = p_dest_lng WHERE id = ride;
  RETURN ride;
END $function$;

CREATE OR REPLACE FUNCTION public.trip_geofence()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  r record;
  arrive_m numeric := trip_setting('arrive_radius_m', 120);
  drop_m numeric := trip_setting('dropoff_radius_m', 150);
  min_s numeric := trip_setting('min_trip_seconds', 30);
BEGIN
  IF NEW.latitude IS NULL OR NEW.longitude IS NULL THEN RETURN NULL; END IF;
  FOR r IN
    SELECT id, status, pickup_lat, pickup_lng, destination_lat, destination_lng, started_at, created_at, booking_mode, service_type, long_trip
    FROM ride_requests
    WHERE driver_id = NEW.user_id AND (status = 'in_progress' OR (status = 'accepted' AND coalesce(scheduled_time, now()) <= now() + interval '20 minutes'))
  LOOP
    IF r.status = 'accepted' AND r.pickup_lat IS NOT NULL
       AND distance_km(NEW.latitude::float8, NEW.longitude::float8, r.pickup_lat::float8, r.pickup_lng::float8) * 1000 <= arrive_m THEN
      UPDATE ride_requests SET status = 'arrived' WHERE id = r.id AND status = 'accepted';
    ELSIF r.status = 'in_progress' AND r.destination_lat IS NOT NULL
       -- The driver brings the passenger back, or stays: arriving there is not the end.
       AND coalesce(r.long_trip ->> 'back', 'one_way') = 'one_way'
       -- The destination is a whole city: passing by its centre is not the end either.
       AND NOT coalesce((r.long_trip ->> 'city_drop')::boolean, false)
       AND coalesce(r.booking_mode, '') <> 'hourly' AND coalesce(r.service_type, '') NOT LIKE 'private_driver%'
       AND coalesce(r.started_at, r.created_at) <= now() - make_interval(secs => min_s)
       AND distance_km(NEW.latitude::float8, NEW.longitude::float8, r.destination_lat::float8, r.destination_lng::float8) * 1000 <= drop_m THEN
      UPDATE ride_requests SET status = 'completed', completed_by = 'auto' WHERE id = r.id AND status = 'in_progress';
    END IF;
  END LOOP;
  RETURN NULL;
END $function$;

-- The exact drop-off, written by one of the two and accepted by the other. It never changes the price.
CREATE OR REPLACE FUNCTION public.set_drop_place(p_ride uuid, p_place text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests%ROWTYPE; me text; t text := left(btrim(regexp_replace(coalesce(p_place, ''), '[<>[:cntrl:]]', '', 'g')), 120); other uuid; en boolean; lt jsonb;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND auth.uid() IN (user_id, driver_id) FOR UPDATE;
  IF r.id IS NULL OR auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF r.long_trip IS NULL OR r.long_trip ->> 'to_city' IS NULL THEN RAISE EXCEPTION 'NOT_A_CITY_TRIP: only for a trip to another city'; END IF;
  IF r.driver_id IS NULL OR r.status NOT IN ('accepted', 'arrived', 'in_progress') THEN RAISE EXCEPTION 'TRIP_NOT_READY: the place is agreed once a driver has accepted'; END IF;
  me := CASE WHEN auth.uid() = r.user_id THEN 'passenger' ELSE 'driver' END;
  IF p_place IS NULL THEN
    -- Accept what the other one wrote.
    IF r.long_trip ->> 'drop_place' IS NULL OR r.long_trip ->> 'drop_by' = me THEN RAISE EXCEPTION 'NOTHING_TO_ACCEPT: wait for the answer of the other person'; END IF;
    lt := r.long_trip || jsonb_build_object('drop_ok', true);
  ELSE
    IF length(t) < 3 THEN RAISE EXCEPTION 'PLACE_TOO_SHORT: write a district or a landmark'; END IF;
    IF t = r.long_trip ->> 'drop_place' THEN RETURN r.long_trip; END IF;
    IF coalesce((r.long_trip ->> 'drop_n')::int, 0) >= 20 THEN RAISE EXCEPTION 'TOO_MANY_CHANGES: agree by message or by phone'; END IF;
    lt := r.long_trip || jsonb_build_object('drop_place', t, 'drop_by', me, 'drop_ok', false, 'city_drop', true, 'drop_n', coalesce((r.long_trip ->> 'drop_n')::int, 0) + 1);
  END IF;
  UPDATE ride_requests SET long_trip = lt WHERE id = r.id;
  other := CASE me WHEN 'passenger' THEN r.driver_id ELSE r.user_id END; en := user_is_english(other);
  PERFORM push_notify(other, CASE WHEN p_place IS NULL THEN CASE WHEN en THEN 'Drop-off agreed' ELSE 'Point de dépose accepté' END ELSE CASE WHEN en THEN 'Drop-off place to confirm' ELSE 'Point de dépose à confirmer' END END,
    coalesce(lt ->> 'drop_place', ''), CASE me WHEN 'passenger' THEN '/?open=navigation' ELSE '/?open=journey' END, 'drop-' || left(r.id::text, 8), 720);
  RETURN lt;
END $$;
REVOKE ALL ON FUNCTION public.set_drop_place(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_drop_place(uuid, text) TO authenticated, service_role;

-- When the exact points of an old trip are erased, so is the place written here.
CREATE OR REPLACE FUNCTION public.wipe_drop_place() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN NEW.long_trip := NEW.long_trip - 'drop_place'; RETURN NEW; END $$;
REVOKE ALL ON FUNCTION public.wipe_drop_place() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS wipe_drop_place ON public.ride_requests;
CREATE TRIGGER wipe_drop_place BEFORE UPDATE OF pickup_lat ON public.ride_requests FOR EACH ROW
  WHEN (OLD.pickup_lat IS NOT NULL AND NEW.pickup_lat IS NULL AND NEW.long_trip ? 'drop_place') EXECUTE FUNCTION public.wipe_drop_place();

-- The scheduled trips show the drop-off too: it is agreed before the day.
CREATE OR REPLACE FUNCTION public.planned_trips()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'at', r.scheduled_time, 'status', r.status, 'pickup', r.pickup, 'destination', r.destination, 'service', r.service_type, 'vehicle', r.vehicle_type,
      'fare', r.fare, 'value', r.fare + coalesce(r.promo_amount, 0), 'payment', r.payment_method, 'mine', r.driver_id = auth.uid(), 'city', CASE WHEN r.long_trip ->> 'to_city' IS NOT NULL THEN jsonb_build_object('to_city', r.long_trip -> 'to_city', 'drop_place', r.long_trip -> 'drop_place', 'drop_by', r.long_trip -> 'drop_by', 'drop_ok', r.long_trip -> 'drop_ok', 'drop_n', r.long_trip -> 'drop_n') END,
      'passenger', CASE WHEN r.driver_id = auth.uid() THEN split_part(coalesce(nullif(r.rider_name, ''), u.full_name, ''), ' ', 1) END,
      'driver', CASE WHEN r.driver_id IS NOT NULL AND r.driver_id <> auth.uid() THEN jsonb_build_object('id', d.id, 'name', split_part(coalesce(d.full_name, ''), ' ', 1), 'plate', d.vehicle_plate, 'vehicle', d.vehicle_type, 'rating', CASE WHEN d.rating_count >= 3 THEN d.rating END, 'trips', d.total_trips) END)
    ORDER BY r.scheduled_time), '[]')
  FROM ride_requests r JOIN profiles u ON u.id = r.user_id LEFT JOIN profiles d ON d.id = r.driver_id
  WHERE auth.uid() IN (r.user_id, r.driver_id) AND r.scheduled_time > now() + interval '20 minutes'
    AND (r.status = 'accepted' OR (r.status = 'searching' AND r.user_id = auth.uid()));
$function$;
