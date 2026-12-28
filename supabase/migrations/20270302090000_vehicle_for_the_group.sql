-- The right vehicle for the group: the number of people and of suitcases decides the size,
-- the size decides the vehicles asked and the fare. One rule, here, for every booking.
--   moto: no suitcase · car: 4 people, 2 suitcases · big: large boot, 4 and 4 · van: 6 and 7 · minibus: 12 and 10.
INSERT INTO public.app_settings (key, value) VALUES ('vehicle_sizes', '{"car": {"seats": 4, "bags": 2, "pct": 0}, "big": {"seats": 4, "bags": 4, "pct": 25}, "van": {"seats": 6, "bags": 7, "pct": 60}, "minibus": {"seats": 12, "bags": 10, "pct": 110}}') ON CONFLICT (key) DO NOTHING;
ALTER TABLE public.ride_quotes ADD COLUMN IF NOT EXISTS size text, ADD COLUMN IF NOT EXISTS bags int NOT NULL DEFAULT 0;
ALTER TABLE public.ride_requests ADD COLUMN IF NOT EXISTS vehicle_size text;

CREATE OR REPLACE FUNCTION public.size_value(p_size text, p_key text) RETURNS int LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT (value -> p_size ->> p_key)::int FROM app_settings WHERE key = 'vehicle_sizes';
$$;
CREATE OR REPLACE FUNCTION public.size_rank(p_size text) RETURNS int LANGUAGE sql IMMUTABLE AS $$ SELECT array_position(ARRAY['car', 'big', 'van', 'minibus'], p_size); $$;
-- The smallest size that takes them all; nothing when even the largest is too small.
CREATE OR REPLACE FUNCTION public.size_for(p_people int, p_bags int) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s FROM unnest(ARRAY['car', 'big', 'van', 'minibus']) s WHERE size_value(s, 'seats') >= coalesce(p_people, 1) AND size_value(s, 'bags') >= coalesce(p_bags, 0) ORDER BY size_rank(s) LIMIT 1;
$$;
CREATE OR REPLACE FUNCTION public.size_fare(p_amount numeric, p_size text) RETURNS int LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN coalesce(size_value(p_size, 'pct'), 0) = 0 THEN round(p_amount)::int ELSE (round(p_amount * (100 + size_value(p_size, 'pct')) / 100.0 / 50) * 50)::int END;
$$;
-- What this request asks a price for (set by the *_for functions below).
CREATE OR REPLACE FUNCTION public.asked_bags() RETURNS int LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('mboa.bags', true), '')::int, 0); $$;
CREATE OR REPLACE FUNCTION public.ask_for(p_people int, p_bags int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF coalesce(p_people, 1) NOT BETWEEN 1 AND 8 THEN RAISE EXCEPTION 'TOO_MANY_PASSENGERS'; END IF;
  IF coalesce(p_bags, 0) NOT BETWEEN 0 AND 10 THEN RAISE EXCEPTION 'INVALID_LUGGAGE'; END IF;
  PERFORM set_config('mboa.bags', coalesce(p_bags, 0)::text, true), set_config('mboa.people', coalesce(p_people, 1)::text, true);
END $$;

CREATE OR REPLACE FUNCTION public.quote_rides(p_country_code text, p_distance_km numeric, p_duration_min numeric, p_passengers integer, p_is_intercity boolean DEFAULT false, p_when timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE(quote_id uuid, service_type text, total integer, capacity integer, expires_at timestamp with time zone, base_total integer, busy_pct numeric, busy_reason text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_expires timestamptz := now() + interval '10 minutes';
  v_premium boolean := public.is_premium(auth.uid());
  v_country text := upper(coalesce(p_country_code, 'CM'));
  -- A relative already paid the price that was asked: keep it.
  v_bags int := asked_bags();
  v_size text := size_for(p_passengers, asked_bags());
  v_paid boolean := EXISTS (SELECT 1 FROM ride_pay_requests x WHERE x.requester_id = auth.uid() AND x.status = 'paid' AND x.paid_at > now() - interval '48 hours');
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF p_distance_km IS NULL OR p_distance_km <= 0 OR p_distance_km > 2000 THEN RAISE EXCEPTION 'INVALID_DISTANCE'; END IF;
  IF p_duration_min IS NULL OR p_duration_min < 0 OR p_duration_min > 2880 THEN RAISE EXCEPTION 'INVALID_DURATION'; END IF;
  IF p_passengers IS NULL OR p_passengers < 1 OR p_passengers > 8 THEN RAISE EXCEPTION 'TOO_MANY_PASSENGERS'; END IF;
  IF p_when IS NOT NULL AND (p_when < now() - interval '10 minutes' OR p_when > now() + interval '90 days') THEN RAISE EXCEPTION 'INVALID_TIME'; END IF;

  IF v_size IS NULL THEN RAISE EXCEPTION 'GROUP_TOO_BIG: share the group between two vehicles'; END IF;

  RETURN QUERY
  WITH regular AS (
    SELECT sc.service_type AS st, CASE WHEN sc.service_type LIKE 'moto%' THEN p_passengers WHEN sc.service_type IN ('standard', 'airport', 'private_driver', 'intercity') THEN size_value(v_size, 'seats') ELSE sc.max_passengers END AS cap,
           CASE WHEN sc.service_type LIKE 'moto%' AND p_passengers > 1 THEN (round(public.service_fare(sc.service_type, p_distance_km, p_duration_min) * (1 + public.moto_second_pct() / 100.0) / 50) * 50)::int
                WHEN sc.service_type IN ('standard', 'private_driver', 'intercity') THEN size_fare(public.service_fare(sc.service_type, p_distance_km, p_duration_min), v_size)
                ELSE public.service_fare(sc.service_type, p_distance_km, p_duration_min) END AS amount
    FROM service_config sc
    WHERE sc.is_active AND sc.service_type <> 'own_car'
      AND CASE WHEN sc.service_type LIKE 'moto%' THEN public.moto_people(v_country) WHEN sc.service_type IN ('standard', 'airport', 'private_driver', 'intercity') THEN size_value(v_size, 'seats') ELSE sc.max_passengers END >= p_passengers
      -- A suitcase: never on a moto, nor in a taxi shared with others.
      AND NOT (v_bags > 0 AND (sc.service_type LIKE 'moto%' OR sc.service_type = 'coride'))
      AND (sc.service_type NOT LIKE 'deluxe%' OR v_premium)
      AND (CASE WHEN coalesce(p_is_intercity, false)
                THEN sc.service_type IN ('intercity', 'private_driver') OR sc.service_type LIKE 'deluxe%'
                ELSE sc.service_type <> 'intercity' END)
  ), priced AS (
    SELECT r.st, r.cap, r.amount, b.total AS final, b.pct, b.reason FROM regular r, LATERAL busy_fare(r.amount, v_country, r.st, p_is_intercity, p_when, v_paid, p_distance_km) b
  ), with_transfer AS (
    -- The transfer costs what the car costs on the same page, plus the supplement.
    SELECT p.st, p.cap, CASE WHEN p.st = 'airport' AND s.st IS NOT NULL THEN s.amount + airport_supplement() ELSE p.amount END AS amount,
           CASE WHEN p.st = 'airport' AND s.st IS NOT NULL THEN s.final + airport_supplement() ELSE p.final END AS final,
           CASE WHEN p.st = 'airport' AND s.st IS NOT NULL THEN greatest(s.pct, 0) ELSE p.pct END AS pct,
           CASE WHEN p.st = 'airport' AND s.st IS NOT NULL THEN s.reason ELSE p.reason END AS reason
    FROM priced p LEFT JOIN priced s ON s.st = 'standard' WHERE p.st <> 'coride'
      -- A yellow taxi is a saloon car: a bigger group goes in a private vehicle.
      AND (p.st <> 'standard' OR v_size = 'car')
    UNION ALL
    -- A seat in a shared taxi: the official price, for each fare and each person, never raised.
    SELECT p.st, p.cap, x.n, x.n, 0::numeric, NULL::text FROM priced p, LATERAL (SELECT seat_price(p_when)
      * coalesce(nullif(current_setting('mboa.seat_fares', true), '')::int, fares_by_km(p_distance_km)) * p_passengers AS n) x WHERE p.st = 'coride'
  ), ins AS (
    INSERT INTO ride_quotes (user_id, country_code, service_type, total, capacity, distance_km, duration_min, is_intercity, expires_at, base_total, busy_pct, for_time, size, bags)
    SELECT v_user, v_country, st, final, cap, p_distance_km, p_duration_min, coalesce(p_is_intercity, false), v_expires, amount, pct, p_when, CASE WHEN st IN ('standard', 'airport', 'private_driver', 'intercity') THEN v_size END, v_bags FROM with_transfer
    RETURNING id, ride_quotes.service_type, ride_quotes.total, ride_quotes.capacity, ride_quotes.expires_at, ride_quotes.base_total, ride_quotes.busy_pct
  )
  SELECT ins.id, ins.service_type, ins.total, ins.capacity, ins.expires_at, ins.base_total, ins.busy_pct, p.reason FROM ins JOIN with_transfer p ON p.st = ins.service_type;
END $function$;

CREATE OR REPLACE FUNCTION public.long_trip_price_for(p_service text, p_km numeric, p_min numeric, p_back text, p_nights int, p_lodged boolean, p_size text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE p jsonb := long_trip_price(p_service, p_km, p_min, p_back, p_nights, p_lodged); a int; b int; c int;
BEGIN
  IF p_service <> 'intercity' OR coalesce(p_size, 'car') = 'car' THEN RETURN p; END IF;
  a := size_fare((p ->> 'trip')::int, p_size); b := size_fare((p ->> 'return')::int, p_size); c := size_fare((p ->> 'stay')::int, p_size);
  RETURN p || jsonb_build_object('total', a + b + c, 'trip', a, 'return', b, 'stay', c, 'size', p_size);
END $$;

CREATE OR REPLACE FUNCTION public.quote_long_trip(p_country_code text, p_pickup_lat double precision, p_pickup_lng double precision, p_dest_lat double precision, p_dest_lng double precision, p_passengers integer DEFAULT 1, p_back text DEFAULT 'one_way'::text, p_nights integer DEFAULT 0, p_lodged boolean DEFAULT false)
 RETURNS TABLE(quote_id uuid, service_type text, total integer, capacity integer, expires_at timestamp with time zone, distance_km numeric, duration_min integer, is_intercity boolean, parts jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
DECLARE est record; sv text; pr jsonb; cap int; qid uuid; ends timestamptz := now() + interval '10 minutes'; sz text := size_for(p_passengers, asked_bags());
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF p_passengers IS NULL OR p_passengers < 1 OR p_passengers > 8 THEN RAISE EXCEPTION 'TOO_MANY_PASSENGERS'; END IF;
  IF crosses_border(p_pickup_lat, p_pickup_lng, p_dest_lat, p_dest_lng) THEN RAISE EXCEPTION 'CROSS_BORDER: this trip crosses a border, book the ride to the border post'; END IF;
  SELECT * INTO est FROM long_trip_estimate(p_pickup_lat, p_pickup_lng, p_dest_lat, p_dest_lng);
  IF NOT est.is_intercity THEN RAISE EXCEPTION 'NOT_INTERCITY: this trip is within one city, book a normal ride'; END IF;
  FOREACH sv IN ARRAY ARRAY['intercity', 'own_car'] LOOP
    SELECT c.max_passengers INTO cap FROM service_config c WHERE c.service_type = sv AND c.is_active;
    -- Their own car carries what it carries; ours is chosen for the group.
    IF sv = 'intercity' AND cap IS NOT NULL THEN cap := size_value(sz, 'seats'); END IF;
    CONTINUE WHEN cap IS NULL OR cap < p_passengers;
    pr := long_trip_price_for(sv, est.distance_km, est.duration_min, p_back, p_nights, p_lodged, sz);
    INSERT INTO ride_quotes (user_id, country_code, service_type, total, capacity, distance_km, duration_min, is_intercity, expires_at, base_total, size, bags, details)
    VALUES (auth.uid(), upper(coalesce(p_country_code, 'CM')), sv, (pr ->> 'total')::int, cap, est.distance_km, est.duration_min, true, ends, (pr ->> 'total')::int, CASE WHEN sv = 'intercity' THEN sz END, asked_bags(),
      jsonb_build_object('back', p_back, 'nights', pr -> 'nights', 'lodged', coalesce(p_lodged, false) AND p_back = 'stay', 'parts', pr)) RETURNING id INTO qid;
    RETURN QUERY SELECT qid, sv, (pr ->> 'total')::int, cap, ends, est.distance_km, est.duration_min, true, pr;
  END LOOP;
END $function$;

CREATE OR REPLACE FUNCTION public.stay_change(r ride_requests, p_nights integer, p_lodged boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE old jsonb := r.long_trip; new jsonb; was int; will int; n int;
BEGIN
  IF p_nights IS NULL OR p_nights < 1 THEN RAISE EXCEPTION 'NIGHTS: one night at least'; END IF;
  n := coalesce((old ->> 'nights')::int, 0) + p_nights;
  was := (long_trip_price_for(r.service_type, (old ->> 'km')::numeric, (old ->> 'min')::numeric, old ->> 'back', coalesce((old ->> 'nights')::int, 0), (old ->> 'lodged')::boolean, r.vehicle_size) ->> 'total')::int;
  new := long_trip_price_for(r.service_type, (old ->> 'km')::numeric, (old ->> 'min')::numeric, 'stay', n, p_lodged, r.vehicle_size);
  will := (new ->> 'total')::int;
  RETURN jsonb_build_object('amount', greatest(will - was, 0), 'details', old || jsonb_build_object('back', 'stay', 'nights', n, 'lodged', coalesce(p_lodged, false), 'parts', new));
END $function$;

CREATE OR REPLACE FUNCTION public.relay_leg(p_a_lat double precision, p_a_lng double precision, p_b_lat double precision, p_b_lng double precision)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE e record; far boolean; pr int; sz text := size_for(coalesce(nullif(current_setting('mboa.people', true), '')::int, 1), asked_bags());
BEGIN
  SELECT * INTO e FROM trip_estimate(p_a_lat, p_a_lng, p_b_lat, p_b_lng);
  far := e.distance_km > 60;
  pr := CASE WHEN far THEN (long_trip_price_for('intercity', e.distance_km, e.duration_min, 'one_way', 0, false, sz) ->> 'total')::int ELSE size_fare(ceil(service_fare('private_driver', e.distance_km, e.duration_min) / 50.0) * 50, sz) END;
  RETURN jsonb_build_object('km', e.distance_km, 'min', e.duration_min, 'fare', pr, 'service', CASE WHEN far THEN 'intercity' ELSE 'private_driver' END);
END $function$;

CREATE OR REPLACE FUNCTION public.relay_book(p_pickup text, p_from_lat double precision, p_from_lng double precision, p_destination text, p_to_lat double precision, p_to_lng double precision, p_when timestamp with time zone, p_passengers integer, p_luggage integer, p_payment text, p_total integer, p_papers boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE q jsonb; me uuid := auth.uid(); b border_crossings%ROWTYPE; l record; r1 uuid := gen_random_uuid(); r2 uuid := gen_random_uuid(); rel uuid := gen_random_uuid(); t2 timestamptz; one jsonb; two jsonb; out_ boolean; cash boolean := p_payment = 'Cash'; d record; en boolean; post1 text; post2 text;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF (SELECT role FROM profiles WHERE id = me) IS DISTINCT FROM 'customer' OR is_isolated(me) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('relay:' || me::text, 0));
  IF p_payment IS NULL OR p_payment NOT IN ('Cash', 'MboaExpress Wallet') THEN RAISE EXCEPTION 'PAYMENT: choose cash or your wallet'; END IF;
  IF NOT coalesce(p_papers, false) THEN RAISE EXCEPTION 'PAPERS_FIRST: confirm that everyone has their papers'; END IF;
  IF length(btrim(coalesce(p_pickup, ''))) < 3 OR length(btrim(coalesce(p_destination, ''))) < 3 THEN RAISE EXCEPTION 'MISSING_ADDRESS'; END IF;
  IF coalesce(p_passengers, 0) NOT BETWEEN 1 AND 8 THEN RAISE EXCEPTION 'TOO_MANY_PASSENGERS'; END IF;
  IF coalesce(p_luggage, 0) NOT BETWEEN 0 AND 10 THEN RAISE EXCEPTION 'INVALID_LUGGAGE'; END IF;
  IF p_when IS NULL OR p_when > now() + interval '30 days' THEN RAISE EXCEPTION 'INVALID_TIME'; END IF;
  PERFORM ask_for(p_passengers, p_luggage);
  q := relay_quote(p_from_lat, p_from_lng, p_to_lat, p_to_lng);
  PERFORM ask_for(1, 0);
  IF q IS NULL THEN RAISE EXCEPTION 'RELAY_OFF: this trip is not offered yet'; END IF;
  -- Two drivers have to say yes first.
  IF p_when < now() + make_interval(mins => CASE WHEN q ->> 'state' = 'test' THEN 25 ELSE relay_setting('lead_min', 360)::int END) THEN RAISE EXCEPTION 'TOO_SOON: choose a later time, two drivers have to accept first'; END IF;
  IF p_total IS DISTINCT FROM (q ->> 'total')::int THEN RAISE EXCEPTION 'QUOTE_EXPIRED: the price has changed, look at it again'; END IF;
  IF EXISTS (SELECT 1 FROM border_relays x JOIN ride_requests a ON a.id = x.leg1 JOIN ride_requests z ON z.id = x.leg2 WHERE x.user_id = me AND x.refused_at IS NULL AND a.status <> 'cancelled' AND z.status NOT IN ('completed', 'cancelled'))
    THEN RAISE EXCEPTION 'RELAY_ACTIVE: you already have a trip across a border'; END IF;
  SELECT * INTO b FROM border_crossings WHERE id = q ->> 'crossing';
  SELECT latitude, longitude INTO l FROM cameroonian_locations WHERE name || ', ' || city = b.place;
  out_ := q ->> 'direction' = 'out'; one := q -> 'one'; two := q -> 'two';
  t2 := p_when + make_interval(mins => (one ->> 'min')::int + (q ->> 'cross_min')::int);
  post1 := CASE WHEN out_ THEN b.place ELSE b.far_place END; post2 := CASE WHEN out_ THEN b.far_place ELSE b.place END;
  -- 'pending' until both are tied together, so that no half is ever shown as an ordinary trip.
  INSERT INTO ride_requests (id, pickup, destination, pickup_lat, pickup_lng, destination_lat, destination_lng, vehicle_type, service_type, payment_method, payment_status, fare, status, user_id, passenger_count, luggage_count, scheduled_time, trip_type, intercity_mode, private_driver_scope, driver_service_option, long_trip)
  SELECT x.id, x.a, x.z, x.alat, x.alng, x.zlat, x.zlng, 'Car', x.leg ->> 'service', x.pay, CASE WHEN x.pay = 'Cash' THEN 'pay_on_arrival' ELSE 'pending' END, (x.leg ->> 'fare')::int, 'pending', me, p_passengers, coalesce(p_luggage, 0), x.at, 'one_way',
    CASE WHEN x.leg ->> 'service' = 'intercity' THEN 'private' END, CASE WHEN x.leg ->> 'service' = 'private_driver' THEN 'city' END, 'driver_and_vehicle',
    CASE WHEN x.leg ->> 'service' = 'intercity' THEN jsonb_build_object('back', 'one_way', 'nights', 0, 'lodged', false, 'km', x.leg -> 'km', 'min', x.leg -> 'min') END
  FROM (VALUES (r1, btrim(p_pickup), post1, p_from_lat, p_from_lng, CASE WHEN out_ THEN l.latitude ELSE b.far_lat END, CASE WHEN out_ THEN l.longitude ELSE b.far_lng END, one, p_payment, p_when),
               (r2, post2, btrim(p_destination), CASE WHEN out_ THEN b.far_lat ELSE l.latitude END, CASE WHEN out_ THEN b.far_lng ELSE l.longitude END, p_to_lat, p_to_lng, two, 'MboaExpress Wallet', t2)) x(id, a, z, alat, alng, zlat, zlng, leg, pay, at);
  INSERT INTO border_relays (id, user_id, crossing_id, direction, leg1, leg2, cross_min) VALUES (rel, me, b.id, q ->> 'direction', r1, r2, (q ->> 'cross_min')::int);
  IF NOT cash THEN PERFORM wallet_charge_ride(me, r1, (one ->> 'fare')::int, 'Border trip, first half: ' || split_part(p_pickup, ',', 1) || ' → ' || split_part(post1, ',', 1)); END IF;
  PERFORM wallet_charge_ride(me, r2, (two ->> 'fare')::int, 'Border trip, second half: ' || split_part(post2, ',', 1) || ' → ' || split_part(p_destination, ',', 1));
  UPDATE ride_requests SET status = 'searching' WHERE id IN (r1, r2);
  PERFORM relay_call_drivers(r1); PERFORM relay_call_drivers(r2);
  PERFORM call_function('push-send');
  RETURN rel;
END $function$;

CREATE OR REPLACE FUNCTION public.price_at(r ride_requests, p_when timestamp with time zone)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE e record; c text; s text := CASE WHEN r.service_type = 'airport' THEN 'standard' ELSE r.service_type END; a int; b record;
BEGIN
  IF coalesce(r.booking_mode, 'single') = 'hourly' OR s NOT IN ('standard', 'moto', 'coride') OR r.pickup_lat IS NULL OR r.destination_lat IS NULL THEN RETURN 0; END IF;
  SELECT * INTO e FROM trip_estimate(r.pickup_lat::float8, r.pickup_lng::float8, r.destination_lat::float8, r.destination_lng::float8);
  IF e.is_intercity THEN RETURN 0; END IF;
  IF s = 'coride' THEN RETURN seat_price(p_when) * coalesce(seat_fares(r.pickup_lat::float8, r.pickup_lng::float8, r.destination_lat::float8, r.destination_lng::float8), fares_by_km(e.distance_km)) * coalesce(r.passenger_count, 1); END IF;
  c := coalesce((SELECT country_code FROM ride_quotes WHERE id = r.quote_id), home_country() ->> 'code');
  a := service_fare(s, e.distance_km, e.duration_min);
  IF s = 'standard' THEN a := size_fare(a, r.vehicle_size); END IF;
  IF s = 'moto' AND coalesce(r.passenger_count, 1) > 1 THEN a := (round(a * (1 + moto_second_pct() / 100.0) / 50) * 50)::int; END IF;
  SELECT * INTO b FROM busy_fare(a, c, s, false, p_when, false, e.distance_km);
  RETURN b.total;
END $function$;

CREATE OR REPLACE FUNCTION public.guard_client_fare()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE sz text := size_for(NEW.passenger_count, NEW.luggage_count); base text; floor_fare integer; rate integer; h integer; c text; e record; km numeric := 8; mins numeric := 22;
BEGIN
  IF NOT public.is_client_request() OR public.is_admin() THEN RETURN NEW; END IF;
  IF NEW.service_type = 'own_car' AND NEW.quote_id IS NULL AND coalesce(NEW.booking_mode, 'single') <> 'hourly' THEN
    RAISE EXCEPTION 'USE_QUOTE: this trip is booked with its price' USING ERRCODE = '42501';
  END IF;
  IF NEW.service_type IN ('airport', 'intercity') OR NEW.airport_id IS NOT NULL THEN
    RAISE EXCEPTION 'USE_QUOTE: airport and intercity trips are booked with book_special_trip' USING ERRCODE = '42501';
  END IF;
  base := CASE WHEN NEW.service_type LIKE 'private_driver%' THEN 'private_driver'
               WHEN NEW.service_type LIKE 'moto%' THEN 'moto'
               ELSE NEW.service_type END;
  SELECT min_fare INTO floor_fare FROM service_config WHERE service_type = base;
  -- Booked without a quote: our price for the distance, not the phone's.
  IF NEW.quote_id IS NULL AND base IN ('delivery', 'standard', 'moto', 'coride') AND coalesce(NEW.booking_mode, 'single') <> 'hourly'
     AND (base = 'delivery' OR (NEW.pickup_lat IS NOT NULL AND NEW.destination_lat IS NOT NULL)) THEN
    IF NEW.pickup_lat IS NOT NULL AND NEW.pickup_lng IS NOT NULL AND NEW.destination_lat IS NOT NULL AND NEW.destination_lng IS NOT NULL THEN
      SELECT * INTO e FROM trip_estimate(NEW.pickup_lat, NEW.pickup_lng, NEW.destination_lat, NEW.destination_lng);
      km := e.distance_km; mins := e.duration_min;
    END IF;
    floor_fare := service_fare(CASE WHEN base = 'delivery' AND coalesce(NEW.delivery_vehicle, 'moto') <> 'moto' THEN 'standard' ELSE base END, km, mins);
    IF base = 'delivery' THEN NEW.fare := floor_fare; END IF;
  END IF;
  IF base IN ('standard', 'private_driver') THEN floor_fare := size_fare(floor_fare, sz); END IF;
  IF floor_fare IS NOT NULL AND coalesce(NEW.fare, 0) < floor_fare THEN NEW.fare := floor_fare; END IF;
  -- Booked by the hour: our own hourly price, whatever the phone sent.
  IF NEW.booking_mode = 'hourly' THEN
    h := least(greatest(coalesce(NEW.approved_hours, NEW.requested_hours, 1), 1), 12);
    c := coalesce((SELECT country_code FROM profiles WHERE id = auth.uid()), 'CM');
    SELECT CASE WHEN NEW.vehicle_type ILIKE '%moto%' THEN hourly_rate_moto WHEN base = 'standard' THEN coalesce(nullif(hourly_rate_taxi, 0), hourly_rate_car) WHEN base = 'own_car' THEN coalesce(nullif(hourly_rate_driver, 0), hourly_rate_car) ELSE hourly_rate_car END INTO rate FROM countries WHERE code = c;
    IF base <> 'own_car' AND NEW.vehicle_type NOT ILIKE '%moto%' THEN rate := size_fare(rate, sz); END IF;
    NEW.requested_hours := h; NEW.approved_hours := h; NEW.hourly_rate := coalesce(nullif(rate, 0), NEW.hourly_rate);
    IF coalesce(rate, 0) > 0 THEN
      NEW.fare := least(rate * 9, round(rate * h * (1 - CASE WHEN h >= 8 THEN 15 WHEN h >= 4 THEN 10 WHEN h >= 2 THEN 5 ELSE 0 END / 100.0)))::int;
    END IF;
  END IF;
  RETURN NEW;
END $function$;

-- The prices, with the suitcases. The older functions stay for the phones that have the page open.
CREATE OR REPLACE FUNCTION public.quote_trip_for(p_country_code text, p_pickup_lat float8, p_pickup_lng float8, p_dest_lat float8, p_dest_lng float8, p_passengers int DEFAULT 1, p_luggage int DEFAULT 0, p_when timestamptz DEFAULT NULL)
RETURNS TABLE(quote_id uuid, service_type text, total int, capacity int, expires_at timestamptz, distance_km numeric, duration_min int, is_intercity boolean, base_total int, busy_pct numeric, busy_reason text, discount int, discount_rule text, discount_pct int)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM ask_for(p_passengers, p_luggage);
  RETURN QUERY SELECT * FROM quote_trip(p_country_code, p_pickup_lat, p_pickup_lng, p_dest_lat, p_dest_lng, p_passengers, p_when);
  PERFORM ask_for(1, 0);
END $$;
CREATE OR REPLACE FUNCTION public.quote_long_trip_for(p_country_code text, p_pickup_lat float8, p_pickup_lng float8, p_dest_lat float8, p_dest_lng float8, p_passengers int DEFAULT 1, p_luggage int DEFAULT 0, p_back text DEFAULT 'one_way', p_nights int DEFAULT 0, p_lodged boolean DEFAULT false)
RETURNS TABLE(quote_id uuid, service_type text, total int, capacity int, expires_at timestamptz, distance_km numeric, duration_min int, is_intercity boolean, parts jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM ask_for(p_passengers, p_luggage);
  RETURN QUERY SELECT * FROM quote_long_trip(p_country_code, p_pickup_lat, p_pickup_lng, p_dest_lat, p_dest_lng, p_passengers, p_back, p_nights, p_lodged);
  PERFORM ask_for(1, 0);
END $$;
CREATE OR REPLACE FUNCTION public.relay_quote_for(p_from_lat float8, p_from_lng float8, p_to_lat float8, p_to_lng float8, p_passengers int DEFAULT 1, p_luggage int DEFAULT 0) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE q jsonb;
BEGIN
  PERFORM ask_for(p_passengers, p_luggage);
  q := relay_quote(p_from_lat, p_from_lng, p_to_lat, p_to_lng);
  PERFORM ask_for(1, 0);
  RETURN q;
END $$;

-- The size of a trip follows its people and suitcases; a quote covers one size and the smaller ones.
CREATE OR REPLACE FUNCTION public.ride_size() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE q ride_quotes%ROWTYPE; s text := lower(coalesce(NEW.service_type, 'standard')); sz text;
BEGIN
  IF s IN ('delivery', 'coride', 'own_car') OR s LIKE 'moto%' OR s LIKE 'deluxe%' OR ride_needs_moto(NEW.service_type, NEW.vehicle_type, NEW.delivery_vehicle, NEW.moto_pro) THEN NEW.vehicle_size := NULL; RETURN NEW; END IF;
  IF NEW.quote_id IS NOT NULL THEN SELECT * INTO q FROM ride_quotes WHERE id = NEW.quote_id; END IF;
  -- The suitcases of the price asked go with the trip from its first second: drivers are chosen with them.
  IF TG_OP = 'INSERT' AND coalesce(NEW.luggage_count, 0) = 0 AND coalesce(q.bags, 0) > 0 THEN NEW.luggage_count := q.bags; END IF;
  sz := size_for(NEW.passenger_count, NEW.luggage_count);
  IF size_rank(sz) IS NULL AND (q.size IS NOT NULL OR coalesce(NEW.booking_mode, '') = 'hourly') THEN RAISE EXCEPTION 'GROUP_TOO_BIG: share the group between two vehicles'; END IF;
  IF size_rank(sz) > size_rank(coalesce(q.size, CASE WHEN TG_OP = 'UPDATE' THEN OLD.vehicle_size END)) THEN RAISE EXCEPTION 'NEW_PRICE: this group needs a bigger vehicle, ask for the price again'; END IF;
  -- A bigger vehicle already paid for stays promised.
  NEW.vehicle_size := CASE WHEN q.size IS NOT NULL THEN q.size ELSE sz END;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS zz0_ride_size ON public.ride_requests;
CREATE TRIGGER zz0_ride_size BEFORE INSERT OR UPDATE OF passenger_count, luggage_count, service_type, quote_id ON public.ride_requests FOR EACH ROW EXECUTE FUNCTION public.ride_size();

-- For the booking pages: the size, what it carries, and whether such a vehicle works with us today.
CREATE OR REPLACE FUNCTION public.vehicle_advice(p_passengers int, p_luggage int) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE n int := least(greatest(coalesce(p_passengers, 1), 1), 8); b int := least(greatest(coalesce(p_luggage, 0), 0), 10); sz text; f jsonb; h jsonb; hn int; hb int;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  sz := size_for(n, b); f := cars_for_group(b, n); hn := (n + 1) / 2; hb := (b + 1) / 2;
  IF sz IS NULL OR NOT (f ->> 'fits')::boolean THEN h := CASE WHEN n > 1 THEN cars_for_group(hb, hn) END; END IF;
  RETURN jsonb_build_object('size', sz, 'seats', size_value(sz, 'seats'), 'bags', size_value(sz, 'bags'), 'pct', coalesce(size_value(sz, 'pct'), 0), 'ready', sz IS NOT NULL AND (f ->> 'fits')::boolean, 'online', (f ->> 'online')::boolean,
    'moto', b = 0 AND n <= moto_people(),
    -- Two cars: each takes about half, when such cars exist.
    'split', CASE WHEN (h ->> 'fits')::boolean THEN jsonb_build_array(jsonb_build_object('people', hn, 'bags', hb), jsonb_build_object('people', n - hn, 'bags', b - hb)) END);
END $$;

-- The public table of sizes, for the price pages.
CREATE OR REPLACE FUNCTION public.vehicle_sizes() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_agg(jsonb_build_object('size', s, 'seats', size_value(s, 'seats'), 'bags', size_value(s, 'bags'), 'pct', size_value(s, 'pct')) ORDER BY size_rank(s)) FROM unnest(ARRAY['car', 'big', 'van', 'minibus']) s;
$$;
CREATE OR REPLACE FUNCTION public.admin_vehicle_sizes() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT jsonb_agg(jsonb_build_object('size', s, 'seats', size_value(s, 'seats'), 'bags', size_value(s, 'bags'), 'pct', size_value(s, 'pct'),
    'example', size_fare(service_fare('private_driver', 10, 25), s),
    'vehicles', (SELECT count(*) FROM vehicle_space v JOIN vehicle_models m ON m.key = v.model_key JOIN profiles p ON p.id = v.driver_id WHERE m.kind = 'car' AND p.role IN ('driver', 'owner') AND p.provider_status IN ('approved', 'active')
      AND size_rank(coalesce((SELECT x FROM unnest(ARRAY['minibus', 'van', 'big']) x WHERE coalesce(v.own_seats, m.seats) >= CASE x WHEN 'big' THEN 1 WHEN 'van' THEN 5 ELSE size_value('van', 'seats') + 1 END AND coalesce(v.own_bags, m.bags) > size_value('car', 'bags') ORDER BY size_rank(x) DESC LIMIT 1), 'car')) = size_rank(s)),
    'trips_30d', (SELECT count(*) FROM ride_requests r WHERE r.vehicle_size = s AND r.status = 'completed' AND r.created_at > now() - interval '30 days')) ORDER BY size_rank(s)) FROM unnest(ARRAY['car', 'big', 'van', 'minibus']) s);
END $$;
CREATE OR REPLACE FUNCTION public.admin_set_vehicle_sizes(p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s text; prev text; clean jsonb := '{}'; se int; ba int; pc int;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  FOREACH s IN ARRAY ARRAY['car', 'big', 'van', 'minibus'] LOOP
    se := (p -> s ->> 'seats')::int; ba := (p -> s ->> 'bags')::int; pc := (p -> s ->> 'pct')::int;
    IF se IS NULL OR ba IS NULL OR pc IS NULL OR se NOT BETWEEN 1 AND 30 OR ba NOT BETWEEN 0 AND 20 OR pc NOT BETWEEN 0 AND 300 THEN RAISE EXCEPTION 'OUT_OF_RANGE: 1 to 30 people, 0 to 20 suitcases, 0 to 300 percent'; END IF;
    IF s = 'car' AND pc <> 0 THEN RAISE EXCEPTION 'OUT_OF_RANGE: the car is the base price, without a supplement'; END IF;
    IF prev IS NOT NULL AND (se < (clean -> prev ->> 'seats')::int OR ba < (clean -> prev ->> 'bags')::int OR pc < (clean -> prev ->> 'pct')::int) THEN RAISE EXCEPTION 'OUT_OF_RANGE: each size must carry at least as much, and cost at least as much, as the one before'; END IF;
    clean := clean || jsonb_build_object(s, jsonb_build_object('seats', se, 'bags', ba, 'pct', pc)); prev := s;
  END LOOP;
  IF (clean #>> '{minibus,seats}')::int < 8 OR (clean #>> '{minibus,bags}')::int < 10 THEN RAISE EXCEPTION 'OUT_OF_RANGE: the largest must take 8 people and 10 suitcases'; END IF;
  UPDATE app_settings SET value = clean, updated_at = now() WHERE key = 'vehicle_sizes';
  PERFORM siem_log('admin_action', 'low', auth.uid(), 'Vehicle sizes and supplements changed', clean, 'audit');
  RETURN admin_vehicle_sizes();
END $$;

DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['size_value(text,text)', 'size_rank(text)', 'size_for(int,int)', 'size_fare(numeric,text)', 'asked_bags()', 'ask_for(int,int)', 'long_trip_price_for(text,numeric,numeric,text,int,boolean,text)', 'ride_size()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f); EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['quote_trip_for(text,float8,float8,float8,float8,int,int,timestamptz)', 'quote_long_trip_for(text,float8,float8,float8,float8,int,int,text,int,boolean)', 'relay_quote_for(float8,float8,float8,float8,int,int)', 'vehicle_advice(int,int)', 'vehicle_sizes()', 'admin_vehicle_sizes()', 'admin_set_vehicle_sizes(jsonb)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f); EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f);
  END LOOP;
  -- Read by the guard that runs as the passenger: they only tell the public prices.
  GRANT EXECUTE ON FUNCTION public.size_for(int, int), public.size_fare(numeric, text) TO authenticated;
END $$;

-- To try each size on the test project: driver 3 has a RAV4, driver 4 a HiAce.
DO $$
BEGIN
  IF NOT is_test_project() THEN RETURN; END IF;
  UPDATE driver_applications a SET vehicle_model = CASE u.email WHEN 'tester.driver03@mboa.test' THEN 'Toyota RAV4 (test)' ELSE 'Toyota HiAce (test)' END
    FROM auth.users u WHERE u.id = a.driver_id AND u.email IN ('tester.driver03@mboa.test', 'tester.driver04@mboa.test') AND a.vehicle_model = 'Toyota Corolla (test)';
END $$;
