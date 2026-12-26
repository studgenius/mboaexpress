-- The shared yellow taxi ("ramassage"): a price per person, up to four people, and one
-- route worked out for all of them. Prepared for the ministry; every number is a setting.
--
-- Price. The order of 26 February 2024 gives 350 FCFA by day and 400 by night (from
-- 22:00) for one pickup, as a ceiling. A long trip counts as two fares, in practice: no
-- text sets the limit, so it is a rule of ours (one fare for each 6 km of road, three at
-- most) with named routes that come first (Akwa - Bonamoussadi: two fares).
--
-- Matching. Each passenger has an ordinary ride (PIN, payment, SOS, rating); taxi_seats
-- links it to the run of the driver. A new passenger is taken only if there is a seat,
-- nobody spends more than 10 minutes over his direct trip, and nobody already on board
-- arrives after the time he was promised. With four people there are at most 2,520
-- orders of stops: all of them are compared, no guess and no AI.
-- Safe to run twice.

INSERT INTO app_settings (key, value) VALUES ('shared_taxi', '{"day": 350, "night": 400, "night_from": "22:00", "night_to": "05:00", "km_per_fare": 6, "max_fares": 3, "seats": 4, "max_detour_min": 10, "max_wait_min": 20, "near_km": 3, "free_wait_min": 3, "routes": [{"a": "Akwa", "b": "Bonamoussadi", "city": "Douala", "fares": 2}]}')
ON CONFLICT (key) DO NOTHING;
UPDATE service_config SET label = 'Shared taxi (one seat)', max_passengers = 4, commission_rate = 10 WHERE service_type = 'coride' AND label <> 'Shared taxi (one seat)';

CREATE TABLE IF NOT EXISTS taxi_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  street smallint NOT NULL DEFAULT 0 CHECK (street BETWEEN 0 AND 4),
  street_at timestamptz,
  street_total integer NOT NULL DEFAULT 0,
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz
);
COMMENT ON COLUMN taxi_runs.street IS 'People picked up in the street, counted by the driver so that the free seats are true';
CREATE UNIQUE INDEX IF NOT EXISTS taxi_runs_one_open ON taxi_runs (driver_id) WHERE closed_at IS NULL;
CREATE TABLE IF NOT EXISTS taxi_seats (
  ride_id uuid PRIMARY KEY REFERENCES ride_requests(id) ON DELETE CASCADE,
  run_id uuid NOT NULL REFERENCES taxi_runs(id) ON DELETE CASCADE,
  direct_min numeric NOT NULL,
  due_at timestamptz NOT NULL,
  joined_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS taxi_seats_run ON taxi_seats (run_id);
ALTER TABLE taxi_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE taxi_seats ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON taxi_runs, taxi_seats FROM PUBLIC, anon, authenticated;
GRANT ALL ON taxi_runs, taxi_seats TO service_role;

CREATE OR REPLACE FUNCTION public.shared_setting(p_key text, p_default numeric)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT coalesce((SELECT nullif(value ->> p_key, '')::numeric FROM app_settings WHERE key = 'shared_taxi'), p_default);
$f$;

-- One fare, by day or by night.
CREATE OR REPLACE FUNCTION public.seat_price(p_when timestamptz DEFAULT NULL)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT CASE WHEN x.t >= x.a OR x.t < x.b THEN shared_setting('night', 400) ELSE shared_setting('day', 350) END::int
  FROM (SELECT (coalesce(p_when, now()) AT TIME ZONE 'Africa/Douala')::time AS t,
               coalesce((SELECT (value ->> 'night_from')::time FROM app_settings WHERE key = 'shared_taxi'), '22:00') AS a,
               coalesce((SELECT (value ->> 'night_to')::time FROM app_settings WHERE key = 'shared_taxi'), '05:00') AS b) x;
$f$;

CREATE OR REPLACE FUNCTION public.fares_by_km(p_km numeric)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT least(greatest(ceil(p_km / greatest(shared_setting('km_per_fare', 6), 1)), 1), greatest(shared_setting('max_fares', 3), 1))::int;
$f$;

-- How many fares a trip counts for: a named route first (either way), else the distance.
CREATE OR REPLACE FUNCTION public.seat_fares(p_lat double precision, p_lng double precision, p_dlat double precision, p_dlng double precision)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT coalesce((
    SELECT (r ->> 'fares')::int FROM app_settings s, jsonb_array_elements(s.value -> 'routes') r
      JOIN LATERAL (SELECT latitude, longitude FROM cameroonian_locations l WHERE lower(l.name) = lower(r ->> 'a') AND lower(l.city) = lower(coalesce(r ->> 'city', l.city)) AND l.latitude IS NOT NULL LIMIT 1) a ON true
      JOIN LATERAL (SELECT latitude, longitude FROM cameroonian_locations l WHERE lower(l.name) = lower(r ->> 'b') AND lower(l.city) = lower(coalesce(r ->> 'city', l.city)) AND l.latitude IS NOT NULL LIMIT 1) b ON true
     WHERE s.key = 'shared_taxi'
       AND ((distance_km(p_lat, p_lng, a.latitude, a.longitude) <= 1.2 AND distance_km(p_dlat, p_dlng, b.latitude, b.longitude) <= 1.2)
         OR (distance_km(p_lat, p_lng, b.latitude, b.longitude) <= 1.2 AND distance_km(p_dlat, p_dlng, a.latitude, a.longitude) <= 1.2))
     ORDER BY 1 LIMIT 1),
    fares_by_km((SELECT e.distance_km FROM trip_estimate(p_lat, p_lng, p_dlat, p_dlng) e)));
$f$;

CREATE OR REPLACE FUNCTION public.service_fare(p_service text, p_km numeric, p_min numeric)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN service_type = 'coride' THEN seat_price() * fares_by_km(p_km) WHEN service_type IN ('moto', 'coride', 'standard', 'delivery', 'airport') THEN (ceil(amount / 50.0) * 50)::int ELSE round(amount)::int END
  FROM (SELECT x.service_type, greatest(x.min_fare, x.base_fare + x.per_km_rate * p_km + coalesce(x.per_minute_rate, 0) * p_min)
          + CASE WHEN p_service = 'airport' THEN coalesce((SELECT greatest(s.min_fare, s.base_fare + s.per_km_rate * p_km + coalesce(s.per_minute_rate, 0) * p_min) FROM service_config s WHERE s.service_type = 'standard'), 0) ELSE 0 END AS amount
        FROM service_config x WHERE x.service_type = p_service) y;
$function$;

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
    SELECT sc.service_type AS st, sc.max_passengers AS cap,
           public.service_fare(sc.service_type, p_distance_km, p_duration_min) AS amount
    FROM service_config sc
    WHERE sc.is_active
      AND sc.max_passengers >= p_passengers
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

CREATE OR REPLACE FUNCTION public.quote_trip(p_country_code text, p_pickup_lat double precision, p_pickup_lng double precision, p_dest_lat double precision, p_dest_lng double precision, p_passengers integer DEFAULT 1, p_when timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE(quote_id uuid, service_type text, total integer, capacity integer, expires_at timestamp with time zone, distance_km numeric, duration_min integer, is_intercity boolean, base_total integer, busy_pct numeric, busy_reason text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE est record; closed text := coalesce(moto_closed(p_pickup_lat, p_pickup_lng, p_when), moto_closed(p_dest_lat, p_dest_lng, p_when));
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF crosses_border(p_pickup_lat, p_pickup_lng, p_dest_lat, p_dest_lng) THEN RAISE EXCEPTION 'CROSS_BORDER: this trip crosses a border, book the ride to the border post'; END IF;
  SELECT * INTO est FROM trip_estimate(p_pickup_lat, p_pickup_lng, p_dest_lat, p_dest_lng);
  PERFORM set_config('mboa.seat_fares', CASE WHEN est.is_intercity THEN '' ELSE seat_fares(p_pickup_lat, p_pickup_lng, p_dest_lat, p_dest_lng)::text END, true);
  RETURN QUERY
  SELECT q.quote_id, q.service_type, q.total, q.capacity, q.expires_at, est.distance_km, est.duration_min, est.is_intercity, q.base_total, q.busy_pct, q.busy_reason
  FROM quote_rides(p_country_code, est.distance_km, est.duration_min, p_passengers, est.is_intercity, p_when) q
  WHERE NOT (q.service_type = 'moto' AND closed IS NOT NULL);
  IF closed IS NOT NULL THEN DELETE FROM ride_quotes d WHERE d.user_id = auth.uid() AND d.service_type = 'moto' AND d.created_at = now(); END IF;
END $function$;


-- ---- The best order of stops ---------------------------------------------------------
-- p_items: [{id, on (already in the car), plat, plng, dlat, dlng, due (minutes from now;
-- null for the person who wants to join), direct}]. Every order is compared; the one
-- kept breaks no promise, then brings everybody home soonest.
CREATE OR REPLACE FUNCTION public.taxi_best_route(p_lat double precision, p_lng double precision, p_items jsonb)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  WITH RECURSIVE it AS (
    SELECT i::int, x ->> 'id' AS id, coalesce((x ->> 'on')::boolean, false) AS onb, (x ->> 'plat')::float8 AS plat, (x ->> 'plng')::float8 AS plng,
           (x ->> 'dlat')::float8 AS dlat, (x ->> 'dlng')::float8 AS dlng, (x ->> 'due')::numeric AS due, (x ->> 'direct')::numeric AS direct
      FROM jsonb_array_elements(p_items) WITH ORDINALITY y(x, i) WHERE i <= 4
  ), st AS (
    SELECT row_number() OVER (ORDER BY k DESC, i)::int AS s, z.* FROM (
      SELECT i, id, 'p' AS k, plat AS lat, plng AS lng, due, direct, onb FROM it WHERE NOT onb
      UNION ALL SELECT i, id, 'd', dlat, dlng, due, direct, onb FROM it) z
  ), leg AS (
    -- Town traffic at 22 km/h on roads 1.35 times the straight line, one minute a stop.
    SELECT a.s AS a, b.s AS b, (distance_km(a.lat, a.lng, b.lat, b.lng) * 1.35 / 22 * 60 + 1)::numeric AS m FROM st a JOIN st b ON a.s <> b.s
    UNION ALL
    SELECT 0, b.s, coalesce(distance_km(p_lat, p_lng, b.lat, b.lng) * 1.35 / 22 * 60 + 1, 0)::numeric FROM st b
  ), walk AS (
    SELECT 0 AS last, ARRAY[]::int[] AS seq, ARRAY[]::numeric[] AS at, 0::numeric AS t, 0::numeric AS late, 0::numeric AS sum, 0::numeric AS boarded
    UNION ALL
    SELECT n.s, w.seq || n.s, w.at || round(w.t + l.m, 1), w.t + l.m,
           w.late + CASE WHEN n.k = 'p' THEN CASE WHEN n.due IS NULL THEN greatest(0, w.t + l.m - shared_setting('max_wait_min', 20)) ELSE 0 END
                         ELSE greatest(0, w.t + l.m - coalesce(n.due, w.boarded + n.direct + 1 + shared_setting('max_detour_min', 10))) END,
           w.sum + CASE WHEN n.k = 'd' THEN w.t + l.m ELSE 0 END,
           CASE WHEN n.k = 'p' AND n.due IS NULL THEN w.t + l.m ELSE w.boarded END
      FROM walk w JOIN leg l ON l.a = w.last JOIN st n ON n.s = l.b
     WHERE NOT (n.s = ANY (w.seq)) AND (n.k = 'p' OR n.onb OR EXISTS (SELECT 1 FROM st p WHERE p.i = n.i AND p.k = 'p' AND p.s = ANY (w.seq)))
  ), best AS (
    SELECT * FROM walk WHERE cardinality(seq) = (SELECT count(*) FROM st) ORDER BY round(late, 1), t + sum / greatest((SELECT count(*) FROM it), 1) LIMIT 1
  )
  SELECT jsonb_build_object('late', round(b.late, 1), 'minutes', round(b.t, 1), 'stops', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', s.id, 'kind', CASE s.k WHEN 'p' THEN 'pickup' ELSE 'drop' END, 'lat', s.lat, 'lng', s.lng, 'eta', b.at[o.n]) ORDER BY o.n)
      FROM unnest(b.seq) WITH ORDINALITY o(s, n) JOIN st s ON s.s = o.s), '[]')) FROM best b;
$f$;

-- The people of a run who are waited for or on board.
CREATE OR REPLACE FUNCTION public.taxi_items(p_driver uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'on', r.status = 'in_progress', 'plat', r.pickup_lat, 'plng', r.pickup_lng, 'dlat', r.destination_lat, 'dlng', r.destination_lng,
      'due', round(extract(epoch FROM s.due_at - now()) / 60, 1), 'direct', s.direct_min) ORDER BY s.joined_at), '[]')
    FROM taxi_seats s JOIN taxi_runs n ON n.id = s.run_id AND n.closed_at IS NULL JOIN ride_requests r ON r.id = s.ride_id AND r.driver_id = n.driver_id
   WHERE n.driver_id = p_driver AND r.status IN ('accepted', 'arrived', 'in_progress') AND r.pickup_lat IS NOT NULL AND r.destination_lat IS NOT NULL;
$f$;

CREATE OR REPLACE FUNCTION public.taxi_free_seats(p_driver uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT greatest(shared_setting('seats', 4)::int - coalesce((SELECT street FROM taxi_runs WHERE driver_id = p_driver AND closed_at IS NULL), 0)
    - coalesce((SELECT sum(coalesce(passenger_count, 1)) FROM ride_requests WHERE driver_id = p_driver AND service_type = 'coride' AND status IN ('accepted', 'arrived', 'in_progress')), 0)::int, 0);
$f$;

-- Can this driver take this passenger now, and what does it cost the others?
CREATE OR REPLACE FUNCTION public.taxi_fit(p_driver uuid, p_ride uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE r ride_requests%ROWTYPE; la float8; ln float8; items jsonb; was jsonb; plan jsonb; direct numeric; up numeric; down numeric;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride;
  IF r.id IS NULL OR r.service_type IS DISTINCT FROM 'coride' THEN RETURN jsonb_build_object('ok', false, 'why', 'NOT_SHARED'); END IF;
  -- Another kind of job under way: a hired car is not shared.
  IF EXISTS (SELECT 1 FROM ride_requests x WHERE x.driver_id = p_driver AND x.id <> p_ride AND x.service_type IS DISTINCT FROM 'coride'
               AND (x.status IN ('arrived', 'in_progress') OR (x.status = 'accepted' AND coalesce(x.scheduled_time, now()) < now() + interval '60 minutes')))
     OR EXISTS (SELECT 1 FROM errands WHERE driver_id = p_driver AND status NOT IN ('searching', 'delivered', 'cancelled'))
     OR EXISTS (SELECT 1 FROM parcel_shipments WHERE courier_id = p_driver AND status IN ('assigned', 'out_for_delivery')) THEN RETURN jsonb_build_object('ok', false, 'why', 'BUSY'); END IF;
  IF taxi_free_seats(p_driver) < coalesce(r.passenger_count, 1) THEN RETURN jsonb_build_object('ok', false, 'why', 'FULL'); END IF;
  IF r.pickup_lat IS NULL OR r.destination_lat IS NULL THEN RETURN jsonb_build_object('ok', false, 'why', 'NO_PLACE'); END IF;
  SELECT latitude, longitude INTO la, ln FROM user_locations WHERE user_id = p_driver AND updated_at > now() - interval '30 minutes';
  direct := round((distance_km(r.pickup_lat, r.pickup_lng, r.destination_lat, r.destination_lng) * 1.35 / 22 * 60)::numeric, 1);
  items := taxi_items(p_driver);
  IF jsonb_array_length(items) >= 4 THEN RETURN jsonb_build_object('ok', false, 'why', 'FULL'); END IF;
  was := CASE WHEN jsonb_array_length(items) > 0 THEN taxi_best_route(la, ln, items) END;
  plan := taxi_best_route(la, ln, items || jsonb_build_object('id', r.id, 'on', false, 'plat', r.pickup_lat, 'plng', r.pickup_lng, 'dlat', r.destination_lat, 'dlng', r.destination_lng, 'due', NULL, 'direct', direct));
  SELECT max((s ->> 'eta')::numeric) FILTER (WHERE s ->> 'kind' = 'pickup'), max((s ->> 'eta')::numeric) FILTER (WHERE s ->> 'kind' = 'drop') INTO up, down
    FROM jsonb_array_elements(plan -> 'stops') s WHERE s ->> 'id' = r.id::text;
  RETURN jsonb_build_object('ok', (plan ->> 'late')::numeric <= 0, 'why', CASE WHEN (plan ->> 'late')::numeric > 0 THEN 'DETOUR' END,
    'pickup_min', up, 'drop_min', down, 'direct_min', direct, 'added_min', round((plan ->> 'minutes')::numeric - coalesce((was ->> 'minutes')::numeric, 0), 0), 'stops', plan -> 'stops');
END $f$;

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

CREATE OR REPLACE FUNCTION public.courier_busy(p_user uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM errands WHERE driver_id = p_user AND status NOT IN ('searching', 'delivered', 'cancelled'))
      OR EXISTS (SELECT 1 FROM ride_requests WHERE driver_id = p_user AND (status IN ('arrived', 'in_progress')
                   OR (status = 'accepted' AND coalesce(scheduled_time, now()) < now() + interval '60 minutes')))
      OR EXISTS (SELECT 1 FROM parcel_shipments WHERE courier_id = p_user AND status IN ('assigned', 'out_for_delivery'))
      -- People picked up in the street are on board of a shared taxi.
      OR EXISTS (SELECT 1 FROM taxi_runs WHERE driver_id = p_user AND closed_at IS NULL AND street > 0);
$function$;

CREATE OR REPLACE FUNCTION public.dispatch_job(p_kind text, p_job uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE d job_dispatch%ROWTYPE; r record; w int; n int := 0; mins numeric; radius double precision; lim int;
  la double precision; ln double precision; pay int; a text; b text; bags int := 0; pax int := 1; at_time timestamptz; ref text;
  hour int := extract(hour FROM now() AT TIME ZONE 'Africa/Douala');
BEGIN
  IF public.dispatch_setting('enabled', 1) <= 0 THEN RETURN 0; END IF;
  SELECT * INTO d FROM job_dispatch WHERE kind = p_kind AND job_id = p_job FOR UPDATE;
  IF d.job_id IS NULL OR d.from_at > now() THEN RETURN 0; END IF;
  IF p_kind = 'ride' THEN
    SELECT q.pickup_lat, q.pickup_lng, q.fare, split_part(q.pickup, ',', 1), split_part(q.destination, ',', 1), coalesce(q.luggage_count, 0), coalesce(q.passenger_count, 1), q.scheduled_time, 'Ride'
      INTO la, ln, pay, a, b, bags, pax, at_time, ref FROM ride_requests q WHERE q.id = p_job AND q.status = 'searching' AND q.driver_id IS NULL;
  ELSE
    SELECT v.lat, v.lng, (s.delivery_fee - round(s.delivery_fee * public.parcel_setting('courier_commission_pct', 15) / 100.0))::int, v.name, split_part(s.address, ',', 1), 0, 1, NULL::timestamptz, s.ref
      INTO la, ln, pay, a, b, bags, pax, at_time, ref FROM parcel_shipments s JOIN vendors v ON v.id = s.forwarder_id
     WHERE s.id = p_job AND s.status = 'ready' AND s.delivery_mode = 'home' AND s.courier_id IS NULL;
  END IF;
  IF NOT FOUND THEN DELETE FROM job_dispatch WHERE kind = p_kind AND job_id = p_job; RETURN 0; END IF;
  IF p_kind = 'ride' AND EXISTS (SELECT 1 FROM ride_requests x WHERE x.id = p_job AND public.waits_for_card(x.payment_method, x.payment_status)) THEN RETURN 0; END IF;
  mins := extract(epoch FROM now() - d.from_at) / 60;

  w := d.wave;
  LOOP
    w := least(w + 1, 3);
    radius := 1000 * CASE w WHEN 1 THEN public.dispatch_setting('near_km', 3) WHEN 2 THEN public.dispatch_setting('wide_km', 6) ELSE public.dispatch_setting('max_km', 15) END;
    lim := CASE w WHEN 1 THEN public.dispatch_setting('near_couriers', 5) WHEN 2 THEN public.dispatch_setting('wide_couriers', 15) ELSE 100 END;
    INSERT INTO job_offers (kind, job_id, driver_id, wave, distance_m)
    SELECT p_kind, p_job, c.id, w, round(c.dist)::int FROM (
      SELECT p.id, CASE WHEN l.updated_at > now() - interval '30 minutes' THEN public.geo_distance_m(l.latitude, l.longitude, la, ln) END AS dist, p_kind = 'parcel' AND public.on_shift(p.id, la, ln) AS shift
        FROM profiles p LEFT JOIN user_locations l ON l.user_id = p.id
       WHERE p.role IN ('driver', 'owner') AND p.provider_status IN ('approved', 'active')
         AND (p.is_online OR (w = 3 AND NOT p.offline_by_choice AND hour BETWEEN 6 AND 21 AND EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = p.id)))
         AND NOT EXISTS (SELECT 1 FROM job_offers o WHERE o.kind = p_kind AND o.job_id = p_job AND o.driver_id = p.id)
         AND public.job_driver_ok(p_kind, p_job, p.id) AND CASE WHEN p_kind = 'ride' AND EXISTS (SELECT 1 FROM ride_requests q WHERE q.id = p_job AND q.service_type = 'coride') THEN (public.taxi_fit(p.id, p_job) ->> 'ok')::boolean ELSE NOT public.courier_busy(p.id) END AND NOT public.is_isolated(p.id)
         -- Couriers on a shift are kept for deliveries; they get rides only when nobody else is found.
         AND (p_kind <> 'ride' OR w = 3 OR NOT public.on_shift(p.id))) c
     WHERE c.shift OR c.dist <= radius OR (w = 3 AND c.dist IS NULL)
     ORDER BY c.shift DESC, c.dist NULLS LAST LIMIT lim
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    EXIT WHEN n > 0 OR w = 3;
  END LOOP;

  FOR r IN SELECT o.driver_id, o.distance_m, lower(coalesce(p.language, 'fr')) LIKE 'en%' AS en FROM job_offers o JOIN profiles p ON p.id = o.driver_id
            WHERE o.kind = p_kind AND o.job_id = p_job AND o.declined_at IS NULL AND o.created_at = now() LOOP
    PERFORM public.push_notify(r.driver_id,
      CASE WHEN p_kind = 'ride' THEN CASE WHEN r.en THEN 'Ride request: ' ELSE 'Course : ' END ELSE CASE WHEN r.en THEN 'Parcel: earn ' ELSE 'Colis : gagnez ' END END || pay || ' FCFA',
      concat_ws(' · ', a || ' → ' || b,
        CASE WHEN r.distance_m < 50000 THEN round(r.distance_m / 1000.0, 1) || CASE WHEN r.en THEN ' km away' ELSE ' km de vous' END END,
        CASE WHEN bags > 0 THEN bags || CASE WHEN r.en THEN ' bags' ELSE ' bagages' END END,
        CASE WHEN at_time > now() + interval '20 minutes' THEN to_char(at_time AT TIME ZONE 'Africa/Douala', 'DD/MM HH24:MI') END),
      CASE WHEN p_kind = 'ride' THEN '/?open=home' ELSE '/?open=derrands' END, p_kind || '-' || left(p_job::text, 8), 5);
  END LOOP;

  IF d.team_alerted_at IS NULL AND mins >= public.dispatch_setting('team_alert_min', 10) THEN
    UPDATE job_dispatch SET team_alerted_at = now() WHERE kind = p_kind AND job_id = p_job;
    FOR r IN SELECT DISTINCT p.id FROM profiles p JOIN push_subscriptions s ON s.user_id = p.id WHERE p.role = 'admin' LOOP
      PERFORM public.push_notify(r.id, CASE WHEN p_kind = 'ride' THEN 'Ride without a driver' ELSE 'Parcel without a courier' END,
        ref || ': ' || a || ' → ' || b || ' has waited ' || floor(mins) || ' min.', CASE WHEN p_kind = 'ride' THEN '/?open=atrips' ELSE '/?open=aerrands' END, 'team-' || left(p_job::text, 8), 15);
    END LOOP;
  END IF;
  UPDATE job_dispatch SET wave = w, last_run_at = now() WHERE kind = p_kind AND job_id = p_job;
  RETURN n;
END $function$;

CREATE OR REPLACE FUNCTION public.my_current_job()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT j FROM (
    SELECT 1 AS k, CASE status WHEN 'in_progress' THEN 0 WHEN 'arrived' THEN 1 ELSE 2 END AS o, coalesce(scheduled_time, created_at) AS at,
           jsonb_build_object('job', 'ride', 'shared', service_type = 'coride', 'id', id, 'status', status, 'from', split_part(pickup, ',', 1), 'to', split_part(destination, ',', 1), 'since', coalesce(scheduled_time, created_at)) AS j
      FROM ride_requests WHERE driver_id = auth.uid() AND (status IN ('arrived', 'in_progress')
           OR (status = 'accepted' AND coalesce(scheduled_time, now()) < now() + interval '60 minutes'))
    UNION ALL
    SELECT 2, 3, coalesce(accepted_at, created_at),
           jsonb_build_object('job', 'errand', 'id', id, 'status', status, 'from', coalesce(split_part(market_name, ',', 1), ''), 'to', split_part(address, ',', 1), 'since', coalesce(accepted_at, created_at))
      FROM errands WHERE driver_id = auth.uid() AND status NOT IN ('searching', 'delivered', 'cancelled')
    UNION ALL
    SELECT 3, 3, s.created_at, jsonb_build_object('job', 'parcel', 'id', s.id, 'status', s.status, 'from', coalesce(v.name, ''), 'to', split_part(s.address, ',', 1), 'since', s.created_at)
      FROM parcel_shipments s LEFT JOIN vendors v ON v.id = s.forwarder_id WHERE s.courier_id = auth.uid() AND s.status IN ('assigned', 'out_for_delivery')
  ) x ORDER BY o, at LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.wait_minutes(r ride_requests)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT (CASE
    WHEN r.airport_id IS NOT NULL AND r.airport_direction = 'pickup' THEN no_show_setting('airport_min', 45)
    WHEN r.service_type IN ('intercity', 'private_driver') OR r.service_type LIKE 'deluxe%' OR r.deluxe_details IS NOT NULL THEN no_show_setting('long_min', 15)
    WHEN r.vehicle_type = 'Moto' OR r.service_type LIKE 'moto%' THEN no_show_setting('moto_min', 5)
    WHEN r.service_type = 'coride' THEN shared_setting('free_wait_min', 3)
    ELSE no_show_setting('city_min', 10) END)::int;
$function$;


-- ---- What the driver sees and does ----------------------------------------------------
CREATE OR REPLACE FUNCTION public.taxi_driver_only()
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE p profiles%ROWTYPE;
BEGIN
  SELECT * INTO p FROM profiles WHERE id = auth.uid();
  IF p.id IS NULL OR p.role NOT IN ('driver', 'owner') OR p.provider_status IS NULL OR p.provider_status NOT IN ('approved', 'active') OR vehicle_kind(p.vehicle_type) IS DISTINCT FROM 'car' THEN
    RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN p.id;
END $f$;

-- The run, the stops in order, the people waiting who fit, and the cash still to collect.
CREATE OR REPLACE FUNCTION public.my_shared_taxi()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE d uuid := taxi_driver_only(); run taxi_runs%ROWTYPE; la float8; ln float8; items jsonb; plan jsonb; free int; stops jsonb; near jsonb := '[]'; cash jsonb;
BEGIN
  IF NOT service_open('coride') THEN RETURN jsonb_build_object('open', false); END IF;
  -- Counted two hours ago and never changed: those people have left.
  UPDATE taxi_runs SET street = 0 WHERE driver_id = d AND closed_at IS NULL AND street > 0 AND street_at < now() - interval '2 hours';
  SELECT * INTO run FROM taxi_runs WHERE driver_id = d AND closed_at IS NULL;
  SELECT latitude, longitude INTO la, ln FROM user_locations WHERE user_id = d AND updated_at > now() - interval '30 minutes';
  items := taxi_items(d); free := taxi_free_seats(d);
  IF jsonb_array_length(items) > 0 THEN plan := taxi_best_route(la, ln, items); END IF;
  SELECT coalesce(jsonb_agg(s || jsonb_build_object('place', split_part(CASE s ->> 'kind' WHEN 'pickup' THEN r.pickup ELSE r.destination END, ',', 1), 'name', split_part(coalesce(r.rider_name, p.full_name, ''), ' ', 1),
           'people', coalesce(r.passenger_count, 1), 'status', r.status, 'fare', r.fare, 'cash', coalesce(r.payment_method, 'Cash') ILIKE 'cash%', 'late', now() + make_interval(mins => (s ->> 'eta')::numeric::int) > x.due_at) ORDER BY o), '[]')
    INTO stops FROM jsonb_array_elements(coalesce(plan -> 'stops', '[]')) WITH ORDINALITY y(s, o) JOIN ride_requests r ON r.id = (s ->> 'id')::uuid JOIN taxi_seats x ON x.ride_id = r.id LEFT JOIN profiles p ON p.id = r.user_id;
  IF free > 0 THEN
    SELECT coalesce(jsonb_agg(j ORDER BY (j ->> 'added_min')::numeric), '[]') INTO near FROM (
      SELECT (f - 'stops') || jsonb_build_object('id', c.id, 'from', split_part(c.pickup, ',', 1), 'to', split_part(c.destination, ',', 1), 'people', coalesce(c.passenger_count, 1), 'fare', c.fare, 'payment', c.payment_method) AS j
        FROM (SELECT * FROM ride_requests r WHERE r.status = 'searching' AND r.driver_id IS NULL AND r.service_type = 'coride' AND r.pickup_lat IS NOT NULL AND r.created_at > now() - interval '60 minutes'
                 AND NOT waits_for_card(r.payment_method, r.payment_status) AND r.user_id IS DISTINCT FROM d AND job_driver_ok('ride', r.id, d)
                 AND NOT EXISTS (SELECT 1 FROM job_offers o WHERE o.kind = 'ride' AND o.job_id = r.id AND o.driver_id = d AND o.declined_at IS NOT NULL)
                 AND (la IS NULL OR distance_km(la, ln, r.pickup_lat, r.pickup_lng) <= shared_setting('near_km', 3) * 2)
               ORDER BY CASE WHEN la IS NULL THEN 0 ELSE distance_km(la, ln, r.pickup_lat, r.pickup_lng) END, r.created_at LIMIT 6) c, LATERAL taxi_fit(d, c.id) f WHERE (f ->> 'ok')::boolean) z;
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'name', split_part(coalesce(r.rider_name, p.full_name, ''), ' ', 1), 'fare', r.fare) ORDER BY r.completed_at), '[]') INTO cash
    FROM ride_requests r LEFT JOIN profiles p ON p.id = r.user_id WHERE r.driver_id = d AND r.service_type = 'coride' AND r.status = 'completed' AND r.payment_status IS DISTINCT FROM 'paid'
     AND r.payment_method ILIKE 'cash%' AND r.completed_at > now() - interval '12 hours';
  RETURN jsonb_build_object('open', true, 'seats', shared_setting('seats', 4), 'free', free, 'street', coalesce(run.street, 0), 'running', run.id IS NOT NULL AND (jsonb_array_length(items) > 0 OR run.street > 0),
    'stops', stops, 'near', near, 'collect', cash, 'price', seat_price(), 'max_detour', shared_setting('max_detour_min', 10),
    'earned', coalesce((SELECT sum(e.amount) FROM driver_earnings e JOIN taxi_seats x ON x.ride_id = e.ride_id JOIN taxi_runs n ON n.id = x.run_id WHERE n.driver_id = d AND e.created_at > now() - interval '12 hours'), 0));
END $f$;

-- "+1" and "-1": somebody got in from the street, or got out.
CREATE OR REPLACE FUNCTION public.taxi_street(p_change integer)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE d uuid := taxi_driver_only(); n int;
BEGIN
  IF p_change NOT IN (-1, 1) OR p_change IS NULL THEN RAISE EXCEPTION 'INVALID_CHANGE'; END IF;
  IF NOT service_open('coride') THEN RAISE EXCEPTION 'SERVICE_CLOSED: this service is not open in this country yet' USING ERRCODE = '42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('job:' || d::text, 0));
  INSERT INTO taxi_runs (driver_id) VALUES (d) ON CONFLICT (driver_id) WHERE closed_at IS NULL DO NOTHING;
  SELECT street INTO n FROM taxi_runs WHERE driver_id = d AND closed_at IS NULL FOR UPDATE;
  IF p_change = 1 THEN
    IF n = 0 AND courier_busy(d) AND jsonb_array_length(taxi_items(d)) = 0 THEN RAISE EXCEPTION 'BUSY: finish your current trip or delivery first'; END IF;
    IF taxi_free_seats(d) < 1 THEN RAISE EXCEPTION 'SEATS_FULL: there is no seat left for this booking'; END IF;
  ELSIF n = 0 THEN RETURN 0; END IF;
  UPDATE taxi_runs SET street = n + p_change, street_total = street_total + greatest(p_change, 0), street_at = now() WHERE driver_id = d AND closed_at IS NULL;
  RETURN n + p_change;
END $f$;

-- ---- What the passenger sees -----------------------------------------------------------
-- Before booking: the price in detail, and the taxis with free seats around. Counts only.
CREATE OR REPLACE FUNCTION public.shared_taxi_around(p_lat double precision, p_lng double precision, p_dlat double precision, p_dlng double precision)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  WITH x AS (
    SELECT taxi_free_seats(l.user_id) AS f FROM user_locations l JOIN profiles p ON p.id = l.user_id
     WHERE l.updated_at > now() - interval '10 minutes' AND p.role IN ('driver', 'owner') AND p.is_online AND p.provider_status IN ('approved', 'active') AND vehicle_kind(p.vehicle_type) = 'car'
       AND abs(l.latitude - p_lat) < 0.04 AND abs(l.longitude - p_lng) < 0.04 AND distance_km(l.latitude, l.longitude, p_lat, p_lng) <= shared_setting('near_km', 3)
       AND (NOT courier_busy(l.user_id) OR EXISTS (SELECT 1 FROM taxi_runs n WHERE n.driver_id = l.user_id AND n.closed_at IS NULL AND (n.street > 0 OR jsonb_array_length(taxi_items(l.user_id)) > 0)))
     LIMIT 40)
  SELECT CASE WHEN auth.uid() IS NULL OR NOT service_open('coride') THEN jsonb_build_object('open', false) ELSE
    jsonb_build_object('open', true, 'price', seat_price(), 'fares', seat_fares(p_lat, p_lng, p_dlat, p_dlng), 'max_detour', shared_setting('max_detour_min', 10),
      'taxis', (SELECT count(*) FROM x WHERE f > 0), 'free', (SELECT max(f) FROM x)) END;
$f$;

-- During the trip: seats left, my place in the order of stops, the latest arrival. Nothing
-- about the other passengers but their number.
CREATE OR REPLACE FUNCTION public.shared_taxi_ride(p_ride uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE r ride_requests%ROWTYPE; la float8; ln float8; plan jsonb; s taxi_seats%ROWTYPE; up int; down int; up_min numeric; down_min numeric; others int;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND user_id = auth.uid() AND service_type = 'coride';
  IF r.id IS NULL THEN RETURN NULL; END IF;
  IF r.driver_id IS NULL OR r.status NOT IN ('accepted', 'arrived', 'in_progress') THEN RETURN jsonb_build_object('status', r.status, 'people', r.passenger_count); END IF;
  SELECT * INTO s FROM taxi_seats WHERE ride_id = r.id;
  SELECT latitude, longitude INTO la, ln FROM user_locations WHERE user_id = r.driver_id AND updated_at > now() - interval '30 minutes';
  plan := taxi_best_route(la, ln, taxi_items(r.driver_id));
  SELECT max(o) FILTER (WHERE x ->> 'kind' = 'pickup'), max(o) FILTER (WHERE x ->> 'kind' = 'drop'), max((x ->> 'eta')::numeric) FILTER (WHERE x ->> 'kind' = 'pickup'), max((x ->> 'eta')::numeric) FILTER (WHERE x ->> 'kind' = 'drop')
    INTO up, down, up_min, down_min FROM jsonb_array_elements(plan -> 'stops') WITH ORDINALITY y(x, o) WHERE x ->> 'id' = r.id::text;
  SELECT coalesce(sum(coalesce(q.passenger_count, 1)), 0) INTO others FROM ride_requests q WHERE q.driver_id = r.driver_id AND q.id <> r.id AND q.service_type = 'coride' AND q.status IN ('accepted', 'arrived', 'in_progress');
  others := others + coalesce((SELECT street FROM taxi_runs WHERE id = s.run_id AND closed_at IS NULL), 0);
  RETURN jsonb_build_object('status', r.status, 'people', r.passenger_count, 'free', taxi_free_seats(r.driver_id), 'others', others, 'pickup_min', ceil(up_min), 'drop_min', ceil(down_min),
    'stops_before', greatest(CASE WHEN r.status = 'in_progress' THEN down ELSE up END - 1, 0), 'latest', s.due_at);
END $f$;

-- ---- The team: every number can follow the decision of the ministry ---------------------
CREATE OR REPLACE FUNCTION public.admin_shared_taxi()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object('rules', (SELECT value FROM app_settings WHERE key = 'shared_taxi'), 'open', service_open('coride'),
    'places', (SELECT coalesce(jsonb_agg(l.name || ', ' || l.city ORDER BY l.city, l.name), '[]') FROM cameroonian_locations l WHERE l.latitude IS NOT NULL AND l.city IN ('Douala', 'Yaoundé')),
    'running', (SELECT count(*) FROM taxi_runs WHERE closed_at IS NULL AND (street > 0 OR jsonb_array_length(taxi_items(driver_id)) > 0)),
    'seats_30d', (SELECT coalesce(sum(coalesce(passenger_count, 1)), 0) FROM ride_requests WHERE service_type = 'coride' AND status = 'completed' AND completed_at > now() - interval '30 days'));
END $f$;

CREATE OR REPLACE FUNCTION public.admin_set_shared_taxi(p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE k text; v numeric; clean jsonb := (SELECT value FROM app_settings WHERE key = 'shared_taxi'); r jsonb; routes jsonb := '[]';
  lim constant jsonb := '{"day":[50,5000],"night":[50,5000],"km_per_fare":[1,50],"max_fares":[1,6],"max_detour_min":[3,30],"max_wait_min":[5,45],"free_wait_min":[1,15]}';
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  FOR k IN SELECT jsonb_object_keys(lim) LOOP
    CONTINUE WHEN p ->> k IS NULL;
    v := (p ->> k)::numeric;
    IF v < (lim -> k ->> 0)::numeric OR v > (lim -> k ->> 1)::numeric THEN RAISE EXCEPTION 'OUT_OF_RANGE: % must be between % and %', k, lim -> k ->> 0, lim -> k ->> 1; END IF;
    clean := clean || jsonb_build_object(k, v);
  END LOOP;
  IF jsonb_typeof(p -> 'routes') = 'array' THEN
    IF jsonb_array_length(p -> 'routes') > 200 THEN RAISE EXCEPTION 'OUT_OF_RANGE: 200 routes at most'; END IF;
    FOR r IN SELECT x FROM jsonb_array_elements(p -> 'routes') x LOOP
      IF (r ->> 'fares')::int IS NULL OR (r ->> 'fares')::int NOT BETWEEN 1 AND 6 OR (SELECT count(*) FROM cameroonian_locations l WHERE lower(l.city) = lower(r ->> 'city') AND lower(l.name) IN (lower(r ->> 'a'), lower(r ->> 'b')) AND l.latitude IS NOT NULL) < 2 THEN
        RAISE EXCEPTION 'UNKNOWN_ROUTE: choose two places of the same town and 1 to 6 fares'; END IF;
      routes := routes || jsonb_build_object('a', r ->> 'a', 'b', r ->> 'b', 'city', r ->> 'city', 'fares', (r ->> 'fares')::int);
    END LOOP;
    clean := clean || jsonb_build_object('routes', routes);
  END IF;
  UPDATE app_settings SET value = clean, updated_at = now() WHERE key = 'shared_taxi';
  RETURN clean;
END $f$;

-- One seat now: no booking for later, no suitcase.
CREATE OR REPLACE FUNCTION public.guard_shared_seat()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
BEGIN
  IF NEW.service_type = 'coride' THEN
    IF NEW.scheduled_time IS NOT NULL THEN RAISE EXCEPTION 'NOW_ONLY: a seat in a shared taxi is for now'; END IF;
    IF coalesce(NEW.passenger_count, 1) NOT BETWEEN 1 AND 4 THEN RAISE EXCEPTION 'TOO_MANY_PASSENGERS'; END IF;
    IF NEW.quote_id IS NULL AND is_client_request() AND NOT is_admin() THEN RAISE EXCEPTION 'USE_QUOTE: a seat is booked with its price' USING ERRCODE = '42501'; END IF;
    NEW.luggage_count := 0;
  END IF;
  RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS guard_shared_seat ON ride_requests;
CREATE TRIGGER guard_shared_seat BEFORE INSERT ON ride_requests FOR EACH ROW EXECUTE FUNCTION guard_shared_seat();

-- The passenger follows the taxi live: a run changes, the ride pages ask again.
REVOKE ALL ON FUNCTION public.shared_setting(text, numeric), public.seat_price(timestamptz), public.fares_by_km(numeric), public.seat_fares(double precision, double precision, double precision, double precision),
  public.taxi_best_route(double precision, double precision, jsonb), public.taxi_items(uuid), public.taxi_free_seats(uuid), public.taxi_fit(uuid, uuid), public.taxi_driver_only(), public.guard_shared_seat(),
  public.my_shared_taxi(), public.taxi_street(integer), public.shared_taxi_around(double precision, double precision, double precision, double precision), public.shared_taxi_ride(uuid),
  public.admin_shared_taxi(), public.admin_set_shared_taxi(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.my_shared_taxi(), public.taxi_street(integer), public.shared_taxi_around(double precision, double precision, double precision, double precision), public.shared_taxi_ride(uuid),
  public.admin_shared_taxi(), public.admin_set_shared_taxi(jsonb) TO authenticated;

-- Open in the test project only, to show it to the ministry. Closed everywhere else until
-- a written answer is recorded.
UPDATE public.country_services SET status = 'on', note = 'Test project only: demonstration for the ministry. Price per seat 350 / 400 FCFA, two fares on long trips: to be confirmed in writing.', updated_at = now()
 WHERE country_code = 'CM' AND service = 'coride' AND status = 'preparing' AND EXISTS (SELECT 1 FROM public.app_settings WHERE key = 'demo_wallet_topups' AND value = 'true'::jsonb);
