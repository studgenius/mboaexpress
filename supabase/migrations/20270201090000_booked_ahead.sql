-- Trips booked ahead, the PIN on the screen, and two people on a moto.
-- * Drivers are told of a booked trip at once and can take it days ahead. Both sides are
--   told, then reminded the day before and an hour before; the driver is told when to
--   set off, from where the phone is.
-- * The passenger's PIN shows two minutes before the driver arrives (pin_watch), and a
--   notification says so when the app is closed.
-- * Passengers on a moto: one everywhere, unless the team allows two in a country. The
--   test project shows two in Cameroon, to be confirmed with the ministry (decree
--   2008/3447/PM describes a moto-taxi with two seats and two helmets).
ALTER TABLE public.ride_plans ADD COLUMN IF NOT EXISTS announced_at timestamptz, ADD COLUMN IF NOT EXISTS day_for timestamptz, ADD COLUMN IF NOT EXISTS leave_for timestamptz;
CREATE TABLE IF NOT EXISTS public.ride_near (ride_id uuid PRIMARY KEY REFERENCES public.ride_requests(id) ON DELETE CASCADE, at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.ride_near ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ride_near FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.ride_near TO service_role;

CREATE OR REPLACE FUNCTION public.moto_people(p_country text DEFAULT NULL) RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT (value ->> c.code)::int FROM app_settings WHERE key = 'moto_people'),
    CASE WHEN c.code = 'CM' AND EXISTS (SELECT 1 FROM app_settings WHERE key = 'demo_wallet_topups' AND value = 'true'::jsonb) THEN 2 ELSE 1 END)
  FROM (SELECT upper(coalesce(p_country, home_country() ->> 'code')) AS code) c;
$$;
CREATE OR REPLACE FUNCTION public.admin_set_moto_people(p_country text, p_people int) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF p_people IS NULL OR p_people NOT IN (1, 2) OR NOT EXISTS (SELECT 1 FROM countries WHERE code = upper(p_country)) THEN RAISE EXCEPTION 'INVALID'; END IF;
  INSERT INTO app_settings (key, value) VALUES ('moto_people', jsonb_build_object(upper(p_country), p_people))
  ON CONFLICT (key) DO UPDATE SET value = app_settings.value || EXCLUDED.value;
  RETURN moto_people(p_country);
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
  v_paid boolean := EXISTS (SELECT 1 FROM ride_pay_requests x WHERE x.requester_id = auth.uid() AND x.status = 'paid' AND x.paid_at > now() - interval '48 hours');
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF p_distance_km IS NULL OR p_distance_km <= 0 OR p_distance_km > 2000 THEN RAISE EXCEPTION 'INVALID_DISTANCE'; END IF;
  IF p_duration_min IS NULL OR p_duration_min < 0 OR p_duration_min > 2880 THEN RAISE EXCEPTION 'INVALID_DURATION'; END IF;
  IF p_passengers IS NULL OR p_passengers < 1 OR p_passengers > 8 THEN RAISE EXCEPTION 'TOO_MANY_PASSENGERS'; END IF;
  IF p_when IS NOT NULL AND (p_when < now() - interval '10 minutes' OR p_when > now() + interval '90 days') THEN RAISE EXCEPTION 'INVALID_TIME'; END IF;

  RETURN QUERY
  WITH regular AS (
    SELECT sc.service_type AS st, CASE WHEN sc.service_type LIKE 'moto%' THEN public.moto_people(v_country) ELSE sc.max_passengers END AS cap,
           public.service_fare(sc.service_type, p_distance_km, p_duration_min) AS amount
    FROM service_config sc
    WHERE sc.is_active AND sc.service_type <> 'own_car'
      AND CASE WHEN sc.service_type LIKE 'moto%' THEN public.moto_people(v_country) ELSE sc.max_passengers END >= p_passengers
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
    UNION ALL
    -- A seat in a shared taxi: the official price, for each fare and each person, never raised.
    SELECT p.st, p.cap, x.n, x.n, 0::numeric, NULL::text FROM priced p, LATERAL (SELECT seat_price(p_when)
      * coalesce(nullif(current_setting('mboa.seat_fares', true), '')::int, fares_by_km(p_distance_km)) * p_passengers AS n) x WHERE p.st = 'coride'
  ), ins AS (
    INSERT INTO ride_quotes (user_id, country_code, service_type, total, capacity, distance_km, duration_min, is_intercity, expires_at, base_total, busy_pct, for_time)
    SELECT v_user, v_country, st, final, cap, p_distance_km, p_duration_min, coalesce(p_is_intercity, false), v_expires, amount, pct, p_when FROM with_transfer
    RETURNING id, ride_quotes.service_type, ride_quotes.total, ride_quotes.capacity, ride_quotes.expires_at, ride_quotes.base_total, ride_quotes.busy_pct
  )
  SELECT ins.id, ins.service_type, ins.total, ins.capacity, ins.expires_at, ins.base_total, ins.busy_pct, p.reason FROM ins JOIN with_transfer p ON p.st = ins.service_type;
END $function$;

CREATE OR REPLACE FUNCTION public.vehicle_fits(p_driver uuid, p_luggage integer, p_passengers integer)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce((SELECT coalesce(s.own_bags, m.bags) >= coalesce(p_luggage, 0) AND CASE WHEN m.kind = 'moto' THEN public.moto_people() ELSE coalesce(s.own_seats, m.seats) END >= coalesce(p_passengers, 1)
                     FROM vehicle_space s JOIN vehicle_models m ON m.key = s.model_key WHERE s.driver_id = p_driver),
                  coalesce(p_luggage, 0) = 0);
$function$;

CREATE OR REPLACE FUNCTION public.my_vehicle_space()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object('kind', m.kind, 'label', m.label, 'body', m.body, 'seats', CASE WHEN m.kind = 'moto' THEN public.moto_people() ELSE coalesce(s.own_seats, m.seats) END, 'bags', coalesce(s.own_bags, m.bags),
    'model_seats', m.seats, 'model_bags', m.bags, 'source', coalesce(s.set_by, m.source))
  FROM vehicle_space s JOIN vehicle_models m ON m.key = s.model_key WHERE s.driver_id = auth.uid();
$function$;

CREATE OR REPLACE FUNCTION public.set_my_vehicle_space(p_seats integer, p_bags integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE m vehicle_models%ROWTYPE;
BEGIN
  SELECT v.* INTO m FROM vehicle_space s JOIN vehicle_models v ON v.key = s.model_key WHERE s.driver_id = auth.uid();
  IF m.key IS NULL THEN RAISE EXCEPTION 'NO_VEHICLE: register your vehicle first'; END IF;
  IF m.kind = 'moto' THEN RAISE EXCEPTION 'MOTO: a moto carries no large bags'; END IF;
  IF p_seats IS NULL OR p_bags IS NULL OR p_seats < 1 OR p_bags < 0 THEN RAISE EXCEPTION 'INVALID'; END IF;
  IF p_seats > m.seats OR p_bags > m.bags + 2 THEN RAISE EXCEPTION 'TOO_MANY: ask support to check your vehicle for more than % passengers or % bags', m.seats, m.bags + 2; END IF;
  UPDATE vehicle_space SET own_seats = p_seats, own_bags = p_bags, set_by = 'driver', updated_at = now() WHERE driver_id = auth.uid();
  RETURN public.my_vehicle_space();
END $function$;

CREATE OR REPLACE FUNCTION public.check_ride_vehicle_rules()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF public.ride_needs_moto(NEW.service_type, NEW.vehicle_type, NEW.delivery_vehicle, NEW.moto_pro) AND coalesce(NEW.service_type, '') <> 'delivery' THEN
    IF coalesce(NEW.luggage_count, 0) > 0 THEN RAISE EXCEPTION 'MOTO_NOT_ALLOWED_WITH_LUGGAGE: choose a car for trips with luggage'; END IF;
    IF (TG_OP = 'INSERT' OR NEW.passenger_count IS DISTINCT FROM OLD.passenger_count) AND coalesce(NEW.passenger_count, 1) > public.moto_people() THEN RAISE EXCEPTION 'MOTO_ONE_PASSENGER: too many passengers for a moto'; END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.driver_id IS NOT NULL AND public.is_client_request()
     AND (NEW.luggage_count IS DISTINCT FROM OLD.luggage_count OR NEW.passenger_count IS DISTINCT FROM OLD.passenger_count) THEN
    RAISE EXCEPTION 'TOO_LATE: a driver already accepted this trip';
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.book_special_trip(p_quote_id uuid, p_kind text, p_pickup text, p_destination text, p_pickup_lat double precision, p_pickup_lng double precision, p_dest_lat double precision, p_dest_lng double precision, p_payment_method text, p_passengers integer DEFAULT 1, p_scheduled_time timestamp with time zone DEFAULT NULL::timestamp with time zone, p_luggage integer DEFAULT 0, p_airport_id uuid DEFAULT NULL::uuid, p_airport_direction text DEFAULT NULL::text, p_flight_number text DEFAULT NULL::text, p_flight_time timestamp with time zone DEFAULT NULL::timestamp with time zone, p_flight_international boolean DEFAULT NULL::boolean, p_pickup_note text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  q ride_quotes;
  ap airports;
  est record;
  flight text := public.normalise_flight_number(p_flight_number);
  pickup_text text := trim(coalesce(p_pickup, ''));
  dest_text text := trim(coalesce(p_destination, ''));
  plat double precision := p_pickup_lat; plng double precision := p_pickup_lng;
  dlat double precision := p_dest_lat;   dlng double precision := p_dest_lng;
  is_moto boolean;
  ride uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF p_kind NOT IN ('airport', 'intercity') THEN RAISE EXCEPTION 'INVALID_KIND'; END IF;
  SELECT * INTO q FROM ride_quotes WHERE id = p_quote_id AND user_id = auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'QUOTE_NOT_FOUND'; END IF;
  is_moto := q.service_type = 'moto';
  IF coalesce(p_luggage, 0) NOT BETWEEN 0 AND 10 THEN RAISE EXCEPTION 'INVALID_LUGGAGE'; END IF;
  IF flight = 'INVALID' THEN RAISE EXCEPTION 'INVALID_FLIGHT_NUMBER'; END IF;
  IF p_scheduled_time IS NOT NULL AND (p_scheduled_time < now() - interval '10 minutes' OR p_scheduled_time > now() + interval '60 days') THEN
    RAISE EXCEPTION 'INVALID_TIME';
  END IF;

  IF p_kind = 'airport' THEN
    SELECT * INTO ap FROM airports WHERE id = p_airport_id AND is_active;
    IF NOT FOUND THEN RAISE EXCEPTION 'AIRPORT_NOT_FOUND'; END IF;
    IF p_airport_direction NOT IN ('pickup', 'dropoff') THEN RAISE EXCEPTION 'INVALID_DIRECTION'; END IF;
    -- The airport side is always the real airport, whatever the app sent.
    IF p_airport_direction = 'pickup' THEN
      plat := ap.latitude; plng := ap.longitude; pickup_text := ap.name || ' (' || ap.iata_code || ')';
    ELSE
      dlat := ap.latitude; dlng := ap.longitude; dest_text := ap.name || ' (' || ap.iata_code || ')';
    END IF;
    IF q.service_type NOT IN ('airport', 'moto', 'intercity', 'private_driver') THEN RAISE EXCEPTION 'WRONG_QUOTE'; END IF;
    IF is_moto AND (coalesce(p_luggage, 0) > 0 OR coalesce(p_passengers, 1) > public.moto_people()) THEN
      RAISE EXCEPTION 'MOTO_NOT_ALLOWED_WITH_LUGGAGE: choose a car for airport trips with luggage or passengers';
    END IF;
  ELSE
    IF NOT q.is_intercity THEN RAISE EXCEPTION 'NOT_INTERCITY: this trip is within one city, book a normal ride'; END IF;
    IF q.service_type NOT IN ('intercity', 'private_driver') THEN RAISE EXCEPTION 'WRONG_QUOTE'; END IF;
    IF p_scheduled_time IS NULL THEN RAISE EXCEPTION 'TIME_REQUIRED: choose when to leave'; END IF;
  END IF;

  -- The quote must be for this trip (same distance within 1 km).
  SELECT * INTO est FROM trip_estimate(plat, plng, dlat, dlng);
  IF abs(est.distance_km - q.distance_km) > 1 THEN RAISE EXCEPTION 'QUOTE_MISMATCH'; END IF;

  ride := public.book_ride_from_quote(
    p_quote_id, pickup_text, dest_text, p_payment_method, coalesce(p_passengers, 1), p_scheduled_time,
    NULL, nullif(trim(coalesce(p_pickup_note, '')), ''), NULL,
    CASE WHEN q.service_type = 'private_driver' THEN 'driver_and_vehicle' END,
    CASE WHEN q.service_type = 'private_driver' THEN 'intercity' END,
    false);

  UPDATE ride_requests SET
    service_type = CASE WHEN p_kind = 'airport' THEN 'airport' ELSE service_type END,
    luggage_count = coalesce(p_luggage, 0),
    airport_id = CASE WHEN p_kind = 'airport' THEN ap.id END,
    airport_direction = CASE WHEN p_kind = 'airport' THEN p_airport_direction END,
    flight_number = CASE WHEN p_kind = 'airport' THEN flight END,
    flight_time = CASE WHEN p_kind = 'airport' THEN p_flight_time END,
    flight_international = CASE WHEN p_kind = 'airport' THEN p_flight_international END,
    -- 'private' = the whole vehicle (allowed values: private, shared);
    -- a private driver is told apart by service_type.
    intercity_mode = CASE WHEN p_kind = 'intercity' THEN 'private' END,
    pickup_lat = plat, pickup_lng = plng, destination_lat = dlat, destination_lng = dlng
  WHERE id = ride;
  RETURN ride;
END $function$;

CREATE OR REPLACE FUNCTION public.app_content(p_country text DEFAULT NULL::text, p_city text DEFAULT NULL::text, p_abroad boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE c countries%ROWTYPE; me profiles%ROWTYPE; fresh boolean; today date; who text;
BEGIN
  SELECT * INTO me FROM profiles WHERE id = auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO c FROM countries WHERE code = upper(p_country) AND bus_country_open(code);
  IF NOT FOUND THEN SELECT * INTO c FROM countries WHERE code = home_country() ->> 'code'; END IF;
  today := (now() AT TIME ZONE coalesce(c.timezone, 'UTC'))::date;
  fresh := me.created_at > now() - interval '14 days';
  who := CASE WHEN me.role::text IN ('driver', 'partner') THEN me.role::text ELSE 'customer' END;
  RETURN jsonb_build_object(
    'country', jsonb_build_object('code', c.code, 'name', c.name, 'flag', c.flag_emoji, 'open', c.launch_status IN ('pilot', 'live'), 'emergency', c.emergency,
        'payments', to_jsonb(c.payment_methods), 'law', c.data_law, 'motos', c.has_motos, 'moto_people', moto_people(c.code), 'vehicle', market_value('vehicle_limits', c.code), 'services', (SELECT jsonb_object_agg(s.service, service_open(s.service, c.code)) FROM country_services s WHERE s.country_code = c.code)),
    'rules', (SELECT coalesce(jsonb_agg(jsonb_build_object('area', m.area, 'status', m.status, 'app', m.how = 'app', 'body', jsonb_build_object('en', m.body_en, 'fr', m.body_fr), 'source', m.source, 'url', m.url) ORDER BY m.position), '[]')
        FROM market_rules m WHERE m.country_code = c.code AND m.status IN ('in_force', 'announced') AND m.who IN ('all', CASE WHEN me.role::text = 'driver' THEN 'driver' ELSE 'passenger' END)),
    'countries', (SELECT jsonb_agg(jsonb_build_object('code', k.code, 'name', k.name, 'flag', k.flag_emoji) ORDER BY k.name) FROM countries k WHERE bus_country_open(k.code)),
    'places', (SELECT coalesce(jsonb_agg(jsonb_build_array(cc.country_code, cc.name, cc.latitude, cc.longitude)), '[]') FROM country_cities cc WHERE cc.latitude IS NOT NULL AND bus_country_open(cc.country_code)),
    'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'kind', i.kind, 'title', jsonb_build_object('en', i.title_en, 'fr', i.title_fr), 'body', jsonb_build_object('en', i.body_en, 'fr', i.body_fr), 'action', i.action)
          ORDER BY cardinality(i.countries) = 0, i.city IS NULL, i.position, i.title_en), '[]')
        FROM content_items i WHERE i.status = 'published' AND i.role = who AND (i.countries = '{}' OR c.code = ANY (i.countries))
          AND (i.city IS NULL OR lower(i.city) = lower(coalesce(p_city, ''))) AND coalesce(i.starts_on, today) <= today AND coalesce(i.ends_on, today) >= today
          AND CASE i.audience WHEN 'new' THEN fresh WHEN 'abroad' THEN coalesce(p_abroad, false) WHEN 'local' THEN NOT coalesce(p_abroad, false) ELSE true END));
END $function$;


-- "tomorrow at 08:15": the day and the hour where the trip takes place.
CREATE OR REPLACE FUNCTION public.trip_when(p_at timestamptz, p_en boolean) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE (p_at AT TIME ZONE z)::date - (now() AT TIME ZONE z)::date WHEN 0 THEN CASE WHEN p_en THEN 'today' ELSE 'aujourd’hui' END
           WHEN 1 THEN CASE WHEN p_en THEN 'tomorrow' ELSE 'demain' END ELSE to_char(p_at AT TIME ZONE z, 'DD/MM') END
         || CASE WHEN p_en THEN ' at ' ELSE ' à ' END || to_char(p_at AT TIME ZONE z, 'HH24:MI')
  FROM (SELECT coalesce((SELECT timezone FROM countries WHERE code = home_country() ->> 'code'), 'Africa/Douala') AS z) t;
$$;
-- From half an hour before a booked trip to half an hour after it, nights included.
CREATE OR REPLACE FUNCTION public.trip_hours(r ride_requests) RETURNS tstzrange
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT tstzrange(r.scheduled_time - interval '30 minutes', r.scheduled_time + interval '30 minutes'
    + CASE WHEN r.booking_mode = 'hourly' THEN make_interval(hours => coalesce(r.approved_hours, r.requested_hours, 1)::int)
           ELSE make_interval(mins => (coalesce(k, 10) / CASE WHEN k > 60 THEN 60 ELSE 22 END * 60 * CASE WHEN coalesce(r.long_trip ->> 'back', 'one_way') = 'one_way' THEN 1 ELSE 2 END)::int) END
    + make_interval(days => coalesce((r.long_trip ->> 'nights')::int, 0)))
  FROM (SELECT distance_km(r.pickup_lat::float8, r.pickup_lng::float8, r.destination_lat::float8, r.destination_lng::float8) * 1.35 AS k) x;
$$;
CREATE OR REPLACE FUNCTION public.one_job_at_a_time()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE fit jsonb; run uuid; o jsonb := to_jsonb(OLD); n jsonb := to_jsonb(NEW); who uuid; col text := CASE TG_TABLE_NAME WHEN 'parcel_shipments' THEN 'courier_id' ELSE 'driver_id' END;
BEGIN
  who := (n ->> col)::uuid;
  IF who IS NULL OR (o ->> col) IS NOT NULL OR who IS DISTINCT FROM auth.uid() OR public.is_admin() THEN RETURN NEW; END IF;
  -- Two offers accepted in the same second wait for each other here.
  PERFORM pg_advisory_xact_lock(hashtextextended('job:' || who::text, 0));
  IF TG_TABLE_NAME = 'ride_requests' THEN
    IF public.driver_papers_block(who) THEN RAISE EXCEPTION 'PAPERS: a transport paper is missing or out of date, open My file' USING ERRCODE = '42501'; END IF;
    IF (n ->> 'user_id')::uuid = who THEN RAISE EXCEPTION 'OWN_RIDE: you cannot drive your own booking'; END IF;
    IF (n ->> 'scheduled_time')::timestamptz IS NOT NULL AND EXISTS (SELECT 1 FROM ride_requests x, ride_requests me WHERE me.id = (n ->> 'id')::uuid AND x.driver_id = who AND x.id <> me.id
         AND x.status IN ('accepted', 'arrived') AND x.scheduled_time IS NOT NULL AND trip_hours(x) && trip_hours(me)) THEN
      RAISE EXCEPTION 'PLANNED: you already have a trip booked at that time';
    END IF;
    IF (n ->> 'scheduled_time')::timestamptz > now() + interval '60 minutes' THEN RETURN NEW; END IF;
  END IF;
  -- A seat in a shared taxi: up to four people at once, if the route suits everybody.
  IF TG_TABLE_NAME = 'ride_requests' AND n ->> 'service_type' = 'coride' THEN
    fit := public.taxi_fit(who, (n ->> 'id')::uuid);
    IF NOT (fit ->> 'ok')::boolean THEN
      RAISE EXCEPTION '%', CASE fit ->> 'why' WHEN 'FULL' THEN 'SEATS_FULL: there is no seat left for this booking'
        WHEN 'DETOUR' THEN 'DETOUR: this pickup would make your other passengers late'
        WHEN 'NO_PLACE' THEN 'NOT_READY: the address is not placed on the map yet, try again'
        ELSE 'BUSY: finish your current trip or delivery first' END;
    END IF;
    INSERT INTO taxi_runs (driver_id) VALUES (who) ON CONFLICT (driver_id) WHERE closed_at IS NULL DO NOTHING;
    SELECT id INTO run FROM taxi_runs WHERE driver_id = who AND closed_at IS NULL;
    INSERT INTO taxi_seats (ride_id, run_id, direct_min, due_at) VALUES ((n ->> 'id')::uuid, run, (fit ->> 'direct_min')::numeric,
      now() + make_interval(secs => (((fit ->> 'pickup_min')::numeric + (fit ->> 'direct_min')::numeric + 1 + shared_setting('max_detour_min', 10)) * 60)::float8))
    ON CONFLICT (ride_id) DO UPDATE SET run_id = EXCLUDED.run_id, direct_min = EXCLUDED.direct_min, due_at = EXCLUDED.due_at, joined_at = now();
    RETURN NEW;
  END IF;
  IF public.courier_busy(who) THEN RAISE EXCEPTION 'BUSY: finish your current trip or delivery first'; END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.ride_push()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE en boolean; nm text; plate text; ahead boolean := NEW.scheduled_time > now() + interval '60 minutes'; t text; b text;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NULL; END IF;
  BEGIN
    SELECT lower(coalesce(language, 'fr')) LIKE 'en%' INTO en FROM profiles WHERE id = NEW.user_id;
    SELECT split_part(coalesce(full_name, ''), ' ', 1), vehicle_plate INTO nm, plate FROM profiles WHERE id = NEW.driver_id;
    IF NEW.status = 'accepted' THEN
      t := CASE WHEN ahead THEN CASE WHEN en THEN nm || ' is your driver' ELSE nm || ' sera votre chauffeur' END WHEN en THEN nm || ' is coming' ELSE nm || ' arrive' END;
      IF ahead THEN
        b := concat_ws(' · ', initcap(left(trip_when(NEW.scheduled_time, en), 1)) || substr(trip_when(NEW.scheduled_time, en), 2), plate, CASE WHEN en THEN 'We remind you the day before and an hour before' ELSE 'Nous vous le rappelons la veille et une heure avant' END);
        PERFORM public.push_notify(NEW.driver_id, CASE WHEN user_is_english(NEW.driver_id) THEN 'Trip booked: ' ELSE 'Course réservée : ' END || trip_when(NEW.scheduled_time, user_is_english(NEW.driver_id)),
          split_part(NEW.pickup, ',', 1) || ' → ' || split_part(NEW.destination, ',', 1) || CASE WHEN user_is_english(NEW.driver_id) THEN '. We tell you when to set off.' ELSE '. Nous vous dirons quand partir.' END, '/?open=home', 'plan-' || left(NEW.id::text, 8), 720);
      ELSE b := concat_ws(' · ', plate, CASE WHEN en THEN 'Open to see your PIN and follow the driver' ELSE 'Ouvrez pour voir votre code PIN et suivre le chauffeur' END); END IF;
    ELSIF NEW.status = 'arrived' THEN
      t := CASE WHEN en THEN 'Your driver is here' ELSE 'Votre chauffeur est là' END;
      b := concat_ws(' · ', plate, CASE WHEN en THEN 'Check the plate, then give your PIN' ELSE 'Vérifiez la plaque, puis donnez votre code PIN' END);
    ELSIF NEW.status = 'searching' THEN
      -- Given back: the other drivers are told, and the reminders start again.
      UPDATE ride_plans SET announced_at = NULL, day_for = NULL, reminded_for = NULL, leave_for = NULL WHERE ride_id = NEW.id;
      t := CASE WHEN en THEN 'We are finding you another driver' ELSE 'Nous cherchons un autre chauffeur' END;
      b := CASE WHEN en THEN 'Your driver could not come. Nothing to do on your side.' ELSE 'Votre chauffeur ne peut pas venir. Vous n''avez rien à faire.' END;
    ELSIF NEW.status = 'cancelled' AND coalesce(NEW.cancellation_reason, '') IN ('No driver was available', 'Passenger did not come') THEN
      t := CASE WHEN en THEN 'Ride cancelled' ELSE 'Course annulée' END;
      b := CASE WHEN NEW.cancellation_reason = 'No driver was available' THEN CASE WHEN en THEN 'No driver was available.' ELSE 'Aucun chauffeur disponible.' END
                ELSE CASE WHEN en THEN 'The driver waited at the pickup and left.' ELSE 'Le chauffeur a attendu au point de départ puis est reparti.' END END
           || CASE WHEN en THEN ' Anything paid is back in your wallet.' ELSE ' Tout paiement est remboursé sur votre portefeuille.' END;
    END IF;
    IF t IS NOT NULL THEN PERFORM public.push_notify(NEW.user_id, t, b, '/?open=journey', 'trip-' || left(NEW.id::text, 8), CASE WHEN ahead THEN 720 ELSE 15 END); END IF;
    IF NEW.status = 'cancelled' AND NEW.driver_id IS NOT NULL AND coalesce(NEW.cancellation_reason, '') <> 'Passenger did not come' THEN
      SELECT lower(coalesce(language, 'fr')) LIKE 'en%' INTO en FROM profiles WHERE id = NEW.driver_id;
      PERFORM public.push_notify(NEW.driver_id, CASE WHEN en THEN 'The passenger cancelled' ELSE 'Le passager a annulé' END,
        split_part(NEW.pickup, ',', 1) || ' → ' || split_part(NEW.destination, ',', 1), '/?open=home', 'trip-' || left(NEW.id::text, 8), 15);
      t := 'x';
    END IF;
    IF t IS NOT NULL THEN PERFORM public.call_function('push-send'); END IF;
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'ride push: %', SQLERRM;
  END;
  RETURN NULL;
END $function$;

CREATE OR REPLACE FUNCTION public.sms_backup_app_ride()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE ph text; drv text; plate text; pin text; body text;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status OR NEW.status NOT IN ('accepted', 'arrived')
     OR coalesce(NEW.booking_channel, 'app') IN ('whatsapp', 'sms', 'ussd', 'voice') THEN RETURN NULL; END IF;
  IF public.resilience_setting('sms_backup_app_rides', 1) <= 0 THEN RETURN NULL; END IF;
  SELECT phone INTO ph FROM profiles WHERE id = NEW.user_id;
  IF length(regexp_replace(coalesce(ph, ''), '\D', '', 'g')) < 8 THEN RETURN NULL; END IF;
  SELECT split_part(coalesce(full_name, ''), ' ', 1), vehicle_plate INTO drv, plate FROM profiles WHERE id = NEW.driver_id;
  SELECT rp.pin INTO pin FROM ride_pins rp WHERE rp.ride_id = NEW.id;
  body := CASE WHEN NEW.status = 'accepted' AND NEW.scheduled_time > now() + interval '60 minutes' THEN
      format('MboaExpress: %s sera votre chauffeur %s%s. Code PIN du trajet : %s (à donner au chauffeur au départ). Rappel une heure avant.',
        coalesce(nullif(drv, ''), 'Un chauffeur'), trip_when(NEW.scheduled_time, false), CASE WHEN coalesce(plate, '') <> '' THEN ' (' || plate || ')' ELSE '' END, coalesce(pin, '----'))
    ELSE CASE NEW.status
    WHEN 'accepted' THEN format('MboaExpress: %s arrive%s. Code PIN du trajet : %s (à donner au chauffeur à la prise en charge). Urgence : police 117, gendarmerie 113.',
      coalesce(nullif(drv, ''), 'Votre chauffeur'), CASE WHEN coalesce(plate, '') <> '' THEN ' (' || plate || ')' ELSE '' END, coalesce(pin, '----'))
    ELSE format('MboaExpress: votre chauffeur est arrivé%s. Vérifiez la plaque, puis donnez-lui votre code PIN %s.',
      CASE WHEN coalesce(plate, '') <> '' THEN ' (' || plate || ')' ELSE '' END, coalesce(pin, '----')) END END;
  INSERT INTO channel_outbox (channel, phone, body, ride_id) VALUES ('sms', public.channel_phone(ph), body, NEW.id);
  RETURN NULL;
END $function$;

CREATE OR REPLACE FUNCTION public.scheduled_sweep()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r record; d record; en boolean; n int := 0; mins int; hour int := left(trip_clock(now()), 2)::int;
BEGIN
  -- Booked ahead and still free: the nearest suitable drivers are told, once.
  FOR r IN SELECT q.* FROM ride_requests q LEFT JOIN ride_plans p ON p.ride_id = q.id
           WHERE q.status = 'searching' AND q.driver_id IS NULL AND q.scheduled_time > now() + interval '95 minutes' AND q.pickup_lat IS NOT NULL
             AND p.announced_at IS NULL AND NOT waits_for_card(q.payment_method, q.payment_status) LIMIT 50 LOOP
    INSERT INTO ride_plans (ride_id, first_time, announced_at) VALUES (r.id, r.scheduled_time, now()) ON CONFLICT (ride_id) DO UPDATE SET announced_at = now();
    BEGIN
      FOR d IN SELECT p.id FROM profiles p LEFT JOIN user_locations l ON l.user_id = p.id
                WHERE p.role IN ('driver', 'owner') AND p.provider_status IN ('approved', 'active') AND (p.is_online OR (NOT p.offline_by_choice AND hour BETWEEN 6 AND 21))
                  AND EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = p.id) AND job_driver_ok('ride', r.id, p.id) AND NOT is_isolated(p.id)
                  AND NOT EXISTS (SELECT 1 FROM job_offers o WHERE o.kind = 'ride' AND o.job_id = r.id AND o.driver_id = p.id AND o.declined_at IS NOT NULL)
                ORDER BY geo_distance_m(l.latitude, l.longitude, r.pickup_lat, r.pickup_lng) NULLS LAST LIMIT 30 LOOP
        en := user_is_english(d.id);
        PERFORM push_notify(d.id, CASE WHEN en THEN 'Trip to book: ' ELSE 'Course à réserver : ' END || trip_when(r.scheduled_time, en),
          split_part(r.pickup, ',', 1) || ' → ' || split_part(r.destination, ',', 1) || ' · ' || (r.fare + coalesce(r.promo_amount, 0)) || ' FCFA', '/?open=home', 'plan-' || left(r.id::text, 8), 180);
      END LOOP;
      n := n + 1;
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'booked trip %: %', r.id, SQLERRM; END;
  END LOOP;
  -- The day before, to both: who, when, where.
  FOR r IN SELECT q.id, q.user_id, q.driver_id, q.pickup, q.destination, q.scheduled_time, split_part(coalesce(d1.full_name, ''), ' ', 1) AS nm, d1.vehicle_plate AS plate
           FROM ride_requests q JOIN profiles d1 ON d1.id = q.driver_id LEFT JOIN ride_plans p ON p.ride_id = q.id
           WHERE q.status = 'accepted' AND q.scheduled_time BETWEEN now() + interval '3 hours' AND now() + interval '24 hours'
             AND p.day_for IS DISTINCT FROM q.scheduled_time AND coalesce(q.accepted_at, q.created_at) < q.scheduled_time - interval '24 hours' LIMIT 100 LOOP
    INSERT INTO ride_plans (ride_id, first_time, day_for) VALUES (r.id, r.scheduled_time, r.scheduled_time) ON CONFLICT (ride_id) DO UPDATE SET day_for = EXCLUDED.day_for;
    BEGIN
      en := user_is_english(r.driver_id);
      PERFORM push_notify(r.driver_id, CASE WHEN en THEN 'Reminder: trip ' ELSE 'Rappel : course ' END || trip_when(r.scheduled_time, en),
        split_part(r.pickup, ',', 1) || ' → ' || split_part(r.destination, ',', 1) || CASE WHEN en THEN '. Not possible? Give it back now.' ELSE '. Impossible ? Rendez-la maintenant.' END, '/?open=home', 'plan-' || left(r.id::text, 8), 720);
      en := user_is_english(r.user_id);
      PERFORM push_notify(r.user_id, CASE WHEN en THEN 'Your trip ' ELSE 'Votre course ' END || trip_when(r.scheduled_time, en),
        concat_ws(' · ', CASE WHEN en THEN 'With ' ELSE 'Avec ' END || r.nm, r.plate, split_part(r.pickup, ',', 1) || ' → ' || split_part(r.destination, ',', 1)), '/?open=journey', 'plan-' || left(r.id::text, 8), 720);
      n := n + 1;
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'day reminder %: %', r.id, SQLERRM; END;
  END LOOP;
  -- Time to set off, from where the phone is: the drive plus ten minutes. Without a position, half an hour before.
  FOR r IN SELECT q.id, q.driver_id, q.pickup, q.scheduled_time, CASE WHEN l.updated_at > now() - interval '20 minutes' THEN distance_km(l.latitude::float8, l.longitude::float8, q.pickup_lat::float8, q.pickup_lng::float8) * 1.35 END AS km
           FROM ride_requests q LEFT JOIN ride_plans p ON p.ride_id = q.id LEFT JOIN user_locations l ON l.user_id = q.driver_id
           WHERE q.status = 'accepted' AND q.driver_id IS NOT NULL AND q.scheduled_time BETWEEN now() AND now() + interval '6 hours' AND p.leave_for IS DISTINCT FROM q.scheduled_time LIMIT 200 LOOP
    mins := CASE WHEN r.km IS NULL THEN 20 ELSE ceil(r.km / CASE WHEN r.km > 60 THEN 60 ELSE 22 END * 60) END;
    CONTINUE WHEN now() < r.scheduled_time - make_interval(mins => mins + 10);
    INSERT INTO ride_plans (ride_id, first_time, leave_for) VALUES (r.id, r.scheduled_time, r.scheduled_time) ON CONFLICT (ride_id) DO UPDATE SET leave_for = EXCLUDED.leave_for;
    BEGIN
      en := user_is_english(r.driver_id);
      PERFORM push_notify(r.driver_id, CASE WHEN en THEN 'Time to set off' ELSE 'C’est l’heure de partir' END,
        concat_ws(' · ', split_part(r.pickup, ',', 1), CASE WHEN r.km IS NOT NULL THEN CASE WHEN en THEN 'about ' ELSE 'environ ' END || mins || ' min' END, CASE WHEN en THEN 'pickup at ' ELSE 'départ à ' END || trip_clock(r.scheduled_time)), '/?open=navigation', 'plan-' || left(r.id::text, 8), 30);
      n := n + 1;
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'set off %: %', r.id, SQLERRM; END;
  END LOOP;
  -- An hour before: the driver is told to go online, the passenger that it stands.
  FOR r IN SELECT q.id, q.user_id, q.driver_id, q.pickup, q.destination, q.scheduled_time FROM ride_requests q LEFT JOIN ride_plans p ON p.ride_id = q.id
           WHERE q.status = 'accepted' AND q.driver_id IS NOT NULL AND q.scheduled_time BETWEEN now() + interval '26 minutes' AND now() + interval '60 minutes'
             AND p.reminded_for IS DISTINCT FROM q.scheduled_time LIMIT 100 LOOP
    INSERT INTO ride_plans (ride_id, first_time, reminded_for) VALUES (r.id, r.scheduled_time, r.scheduled_time) ON CONFLICT (ride_id) DO UPDATE SET reminded_for = EXCLUDED.reminded_for;
    BEGIN
      en := user_is_english(r.driver_id);
      PERFORM push_notify(r.driver_id, CASE WHEN en THEN 'Your trip at ' ELSE 'Votre course de ' END || trip_clock(r.scheduled_time),
        CASE WHEN en THEN 'Go online now, or the trip goes to another driver. ' ELSE 'Mettez-vous en ligne, sinon la course passe à un autre chauffeur. ' END || split_part(r.pickup, ',', 1), '/?open=home', 'plan-' || left(r.id::text, 8), 30);
      en := user_is_english(r.user_id);
      PERFORM push_notify(r.user_id, CASE WHEN en THEN 'Your ride at ' ELSE 'Votre course de ' END || trip_clock(r.scheduled_time),
        CASE WHEN en THEN 'Your driver is confirmed. Running late? Change the time in the app.' ELSE 'Votre chauffeur est confirmé. En retard ? Changez l’heure dans l’application.' END, '/?open=journey', 'plan-' || left(r.id::text, 8), 30);
      n := n + 1;
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'ride reminder %: %', r.id, SQLERRM; END;
  END LOOP;
  -- 25 minutes before and no sign of the driver for 10 minutes, without another
  -- trip: someone else is asked. (Test projects: being online is enough, since
  -- testers abroad share no position.)
  FOR r IN SELECT q.id, q.driver_id FROM ride_requests q JOIN profiles p ON p.id = q.driver_id JOIN ride_plans w ON w.ride_id = q.id AND w.reminded_for = q.scheduled_time
           WHERE q.status = 'accepted' AND q.scheduled_time BETWEEN now() - interval '10 minutes' AND now() + interval '25 minutes' AND (NOT coalesce(p.is_online, false) OR NOT coalesce((SELECT value = 'true'::jsonb FROM app_settings WHERE key = 'demo_wallet_topups'), false))
             AND NOT EXISTS (SELECT 1 FROM ride_requests o WHERE o.driver_id = q.driver_id AND o.id <> q.id AND o.status IN ('arrived', 'in_progress'))
             AND NOT EXISTS (SELECT 1 FROM user_locations l WHERE l.user_id = q.driver_id AND l.updated_at > now() - interval '10 minutes')
           FOR UPDATE OF q SKIP LOCKED LIMIT 50 LOOP
    BEGIN
      -- The usual path of a trip given back: other drivers are asked, the passenger is told.
      UPDATE ride_requests SET status = 'searching', driver_id = NULL, driver_name = NULL WHERE id = r.id;
      INSERT INTO job_offers (kind, job_id, driver_id, wave, declined_at, note) VALUES ('ride', r.id, r.driver_id, 0, now(), 'not there before the pickup')
        ON CONFLICT (kind, job_id, driver_id) DO UPDATE SET declined_at = now(), note = EXCLUDED.note;
      en := user_is_english(r.driver_id);
      PERFORM push_notify(r.driver_id, CASE WHEN en THEN 'Your trip went to another driver' ELSE 'Votre course est passée à un autre chauffeur' END,
        CASE WHEN en THEN 'You were offline 25 minutes before the pickup.' ELSE 'Vous étiez hors ligne 25 minutes avant le départ.' END, '/?open=home', 'plan-' || left(r.id::text, 8), 120);
      n := n + 1;
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'ride replaced %: %', r.id, SQLERRM; END;
  END LOOP;
  IF n > 0 THEN PERFORM call_function('push-send'); END IF;
  RETURN n;
END $function$;

-- Booked trips of the person who asks, as a passenger or as a driver, soonest first.
CREATE OR REPLACE FUNCTION public.planned_trips() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'at', r.scheduled_time, 'status', r.status, 'pickup', r.pickup, 'destination', r.destination, 'service', r.service_type, 'vehicle', r.vehicle_type,
      'fare', r.fare, 'value', r.fare + coalesce(r.promo_amount, 0), 'payment', r.payment_method, 'mine', r.driver_id = auth.uid(),
      'passenger', CASE WHEN r.driver_id = auth.uid() THEN split_part(coalesce(nullif(r.rider_name, ''), u.full_name, ''), ' ', 1) END,
      'driver', CASE WHEN r.driver_id IS NOT NULL AND r.driver_id <> auth.uid() THEN jsonb_build_object('id', d.id, 'name', split_part(coalesce(d.full_name, ''), ' ', 1), 'plate', d.vehicle_plate, 'vehicle', d.vehicle_type, 'rating', d.rating, 'trips', d.total_trips) END)
    ORDER BY r.scheduled_time), '[]')
  FROM ride_requests r JOIN profiles u ON u.id = r.user_id LEFT JOIN profiles d ON d.id = r.driver_id
  WHERE auth.uid() IN (r.user_id, r.driver_id) AND r.scheduled_time > now() + interval '20 minutes'
    AND (r.status = 'accepted' OR (r.status = 'searching' AND r.user_id = auth.uid()));
$$;

-- Two minutes away at town speed (20 km/h by road): the passenger gets the PIN ready.
CREATE OR REPLACE FUNCTION public.near_pickup() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; en boolean; done uuid;
BEGIN
  IF NEW.latitude IS NULL OR NEW.longitude IS NULL THEN RETURN NULL; END IF;
  FOR r IN SELECT q.id, q.user_id, p.vehicle_plate AS plate FROM ride_requests q JOIN profiles p ON p.id = q.driver_id
            WHERE q.driver_id = NEW.user_id AND q.status = 'accepted' AND q.pickup_lat IS NOT NULL AND coalesce(q.scheduled_time, now()) <= now() + interval '20 minutes'
              AND distance_km(NEW.latitude::float8, NEW.longitude::float8, q.pickup_lat::float8, q.pickup_lng::float8) * 1.35 <= 0.66 LOOP
    BEGIN
      INSERT INTO ride_near (ride_id) VALUES (r.id) ON CONFLICT DO NOTHING RETURNING ride_id INTO done;
      CONTINUE WHEN done IS NULL;
      en := user_is_english(r.user_id);
      PERFORM push_notify(r.user_id, CASE WHEN en THEN 'Your driver is 2 minutes away' ELSE 'Votre chauffeur est à 2 minutes' END,
        concat_ws(' · ', r.plate, CASE WHEN en THEN 'Open the app: your PIN is ready' ELSE 'Ouvrez l’application : votre code PIN est prêt' END), '/?open=journey', 'trip-' || left(r.id::text, 8), 10);
      PERFORM call_function('push-send');
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'near pickup %: %', r.id, SQLERRM; END;
  END LOOP;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS near_pickup ON public.user_locations;
CREATE TRIGGER near_pickup AFTER INSERT OR UPDATE ON public.user_locations FOR EACH ROW EXECUTE FUNCTION public.near_pickup();

-- What the passenger's phone asks on every page: is the driver close, and the PIN if so.
CREATE OR REPLACE FUNCTION public.pin_watch() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; pos record; mins int;
BEGIN
  SELECT q.id, q.status, q.driver_id, q.pickup_lat, q.pickup_lng, q.rider_name, split_part(coalesce(p.full_name, ''), ' ', 1) AS nm, p.vehicle_plate AS plate, k.pin INTO r
    FROM ride_requests q JOIN profiles p ON p.id = q.driver_id JOIN ride_pins k ON k.ride_id = q.id
   WHERE q.user_id = auth.uid() AND q.status IN ('accepted', 'arrived') AND coalesce(q.scheduled_time, now()) <= now() + interval '30 minutes'
   ORDER BY q.status = 'arrived' DESC, coalesce(q.scheduled_time, q.created_at) LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF r.status = 'arrived' THEN mins := 0;
  ELSE
    SELECT * INTO pos FROM trip_driver_position(r.id);
    IF pos.updated_at > now() - interval '3 minutes' AND r.pickup_lat IS NOT NULL THEN
      mins := greatest(1, ceil(geo_distance_m(pos.lat, pos.lng, r.pickup_lat, r.pickup_lng) * 1.35 / 330))::int;
    END IF;
  END IF;
  -- The code leaves the server only when it is needed.
  RETURN jsonb_build_object('ride', r.id, 'status', r.status, 'minutes', mins, 'driver_id', r.driver_id, 'driver', r.nm, 'plate', r.plate, 'rider', r.rider_name, 'pin', CASE WHEN mins <= 2 THEN r.pin END);
END $$;

REVOKE ALL ON FUNCTION public.moto_people(text), public.admin_set_moto_people(text, int), public.trip_when(timestamptz, boolean), public.trip_hours(ride_requests), public.planned_trips(), public.near_pickup(), public.pin_watch() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.moto_people(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.moto_people(text), public.admin_set_moto_people(text, int), public.planned_trips(), public.pin_watch() TO authenticated;
