-- People picked up in the street by a yellow taxi, without the app: the driver writes where they get
-- out, and the stops they ask for on the way. The route is put in order again, and the passengers of
-- the app who share the taxi see their new time at once. A place and a number of people, nothing about who.
CREATE TABLE IF NOT EXISTS public.taxi_street_riders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  run_id uuid NOT NULL REFERENCES public.taxi_runs(id) ON DELETE CASCADE,
  people smallint NOT NULL CHECK (people BETWEEN 1 AND 8), whole boolean NOT NULL DEFAULT false,
  label text NOT NULL CHECK (length(btrim(label)) BETWEEN 3 AND 120 AND label !~ '[<>]'),
  plat float8 NOT NULL, plng float8 NOT NULL, lat float8 NOT NULL, lng float8 NOT NULL,
  via jsonb NOT NULL DEFAULT '[]', fare int NOT NULL DEFAULT 0, direct_min numeric NOT NULL DEFAULT 0, due_at timestamptz NOT NULL,
  there_at timestamptz, created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE INDEX IF NOT EXISTS taxi_street_riders_driver ON public.taxi_street_riders (driver_id);
CREATE INDEX IF NOT EXISTS taxi_street_riders_run ON public.taxi_street_riders (run_id);
ALTER TABLE public.taxi_street_riders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.taxi_street_riders FROM PUBLIC, anon, authenticated; GRANT ALL ON public.taxi_street_riders TO service_role;

-- A yellow taxi: a car that is not a private car with its driver.
CREATE OR REPLACE FUNCTION public.yellow_taxi_only() RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE d uuid := taxi_driver_only();
BEGIN
  IF (SELECT deluxe_approved FROM profiles WHERE id = d) THEN RAISE EXCEPTION 'TAXI_ONLY: Only yellow taxis pick people up in the street.' USING ERRCODE = '42501'; END IF;
  RETURN d;
END $$;

/* Price and time of a way made of several places. One seat: a taxi fare for each part. The whole taxi: the tariff of the taxi. */
CREATE OR REPLACE FUNCTION public.street_way(p_points jsonb, p_people int, p_whole boolean) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE i int; a jsonb; b jsonb; km numeric := 0; mins numeric := 0; k numeric; fares int := 0; f int;
BEGIN
  FOR i IN 0 .. jsonb_array_length(p_points) - 2 LOOP
    a := p_points -> i; b := p_points -> (i + 1);
    k := (distance_km((a ->> 0)::float8, (a ->> 1)::float8, (b ->> 0)::float8, (b ->> 1)::float8) * 1.35)::numeric; km := km + k;
    fares := fares + CASE WHEN k < 0.1 THEN 1 ELSE coalesce(seat_fares((a ->> 0)::float8, (a ->> 1)::float8, (b ->> 0)::float8, (b ->> 1)::float8), 1) END;
  END LOOP;
  IF km > 60 THEN RAISE EXCEPTION 'STREET_FAR: This place is too far for a trip in town.'; END IF;
  mins := ceil(km / 22 * 60) + 5 * greatest(jsonb_array_length(p_points) - 2, 0);
  f := CASE WHEN p_whole THEN service_fare('standard', round(km, 1), mins) ELSE seat_price() * fares * p_people END;
  RETURN jsonb_build_object('fare', f, 'km', round(km, 1), 'minutes', mins);
END $$;
CREATE OR REPLACE FUNCTION public.street_points(s taxi_street_riders) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_array(jsonb_build_array(s.plat, s.plng)) || coalesce((SELECT jsonb_agg(jsonb_build_array(v -> 'lat', v -> 'lng') ORDER BY n) FROM jsonb_array_elements(s.via) WITH ORDINALITY y(v, n)), '[]') || jsonb_build_array(jsonb_build_array(s.lat, s.lng));
$$;

-- The order of the stops. The whole taxi for somebody: exactly the order they asked for.
CREATE OR REPLACE FUNCTION public.taxi_plan(p_driver uuid, p_lat float8, p_lng float8) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE w taxi_street_riders; v jsonb; t numeric := 0; la float8 := p_lat; ln float8 := p_lng; o jsonb := '[]'; items jsonb;
BEGIN
  SELECT * INTO w FROM taxi_street_riders WHERE driver_id = p_driver AND whole LIMIT 1;
  IF w.id IS NULL THEN items := taxi_items(p_driver); RETURN CASE WHEN jsonb_array_length(items) > 0 THEN taxi_best_route(p_lat, p_lng, items) END; END IF;
  FOR v IN SELECT x FROM jsonb_array_elements(w.via) WITH ORDINALITY y(x, n) WHERE NOT coalesce((x ->> 'done')::boolean, false) ORDER BY n LOOP
    t := t + coalesce(distance_km(la, ln, (v ->> 'lat')::float8, (v ->> 'lng')::float8) * 1.35 / 22 * 60, 0)::numeric; la := (v ->> 'lat')::float8; ln := (v ->> 'lng')::float8;
    o := o || jsonb_build_object('id', w.id, 'kind', 'pickup', 'lat', la, 'lng', ln, 'eta', round(t, 1), 'label', v ->> 'label', 'n', v ->> 'n'); t := t + 5;
  END LOOP;
  t := t + coalesce(distance_km(la, ln, w.lat, w.lng) * 1.35 / 22 * 60, 0)::numeric;
  RETURN jsonb_build_object('late', 0, 'minutes', round(t, 1), 'stops', o || jsonb_build_object('id', w.id, 'kind', 'drop', 'lat', w.lat, 'lng', w.lng, 'eta', round(t, 1)));
END $$;

-- One more place must not make those already in the taxi late.
CREATE OR REPLACE FUNCTION public.street_nobody_late(p_driver uuid, p_before numeric) RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE l record; now_late numeric;
BEGIN
  SELECT latitude, longitude INTO l FROM user_locations WHERE user_id = p_driver AND updated_at > now() - interval '30 minutes';
  now_late := (taxi_plan(p_driver, l.latitude, l.longitude) ->> 'late')::numeric;
  IF now_late > coalesce(p_before, 0) + 0.5 THEN RAISE EXCEPTION 'DETOUR: This place would make your other passengers late.'; END IF;
END $$;
CREATE OR REPLACE FUNCTION public.street_late(p_driver uuid) RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((taxi_plan(p_driver, l.latitude, l.longitude) ->> 'late')::numeric, 0) FROM (SELECT 1) o LEFT JOIN user_locations l ON l.user_id = p_driver AND l.updated_at > now() - interval '30 minutes';
$$;
CREATE OR REPLACE FUNCTION public.street_label(p text) RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE t text := left(btrim(regexp_replace(coalesce(p, ''), '[<>[:cntrl:]]', '', 'g')), 120);
BEGIN IF length(t) < 3 THEN RAISE EXCEPTION 'STREET_PLACE: Choose the place from the list.'; END IF; RETURN t; END $$;

/* Where they get out. p_try: the price and the time only, nothing is written. */
CREATE OR REPLACE FUNCTION public.taxi_street_add(p_label text, p_lat float8, p_lng float8, p_people int DEFAULT 1, p_whole boolean DEFAULT false, p_counted boolean DEFAULT false, p_try boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d uuid := yellow_taxi_only(); t text := street_label(p_label); run taxi_runs; l record; w jsonb; was numeric; known int; n int := coalesce(p_people, 1); direct numeric; late boolean := false;
BEGIN
  IF NOT service_open('coride') THEN RAISE EXCEPTION 'SERVICE_CLOSED: this service is not open in this country yet' USING ERRCODE = '42501'; END IF;
  IF p_lat IS NULL OR p_lng IS NULL OR abs(p_lat) > 90 OR abs(p_lng) > 180 THEN RAISE EXCEPTION 'STREET_PLACE: Choose the place from the list.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('job:' || d::text, 0));
  SELECT latitude, longitude INTO l FROM user_locations WHERE user_id = d;
  IF l.latitude IS NULL THEN RAISE EXCEPTION 'NO_POSITION: Turn on your location first, to know where they got in.'; END IF;
  IF crosses_border(l.latitude, l.longitude, p_lat, p_lng) THEN RAISE EXCEPTION 'STREET_FAR: This place is in another country.'; END IF;
  INSERT INTO taxi_runs (driver_id) VALUES (d) ON CONFLICT (driver_id) WHERE closed_at IS NULL DO NOTHING;
  SELECT * INTO run FROM taxi_runs WHERE driver_id = d AND closed_at IS NULL FOR UPDATE;
  SELECT coalesce(sum(people), 0) INTO known FROM taxi_street_riders WHERE driver_id = d;
  IF run.street = 0 AND courier_busy(d) AND jsonb_array_length(taxi_items(d)) = 0 THEN RAISE EXCEPTION 'BUSY: finish your current trip or delivery first'; END IF;
  IF EXISTS (SELECT 1 FROM taxi_street_riders WHERE driver_id = d AND whole) THEN RAISE EXCEPTION 'WHOLE: The taxi is taken by one passenger alone.'; END IF;
  IF n < 1 OR n > shared_setting('seats', 4) THEN RAISE EXCEPTION 'SEATS_FULL: there is no seat left for this booking'; END IF;
  IF p_whole THEN
    IF known > 0 OR jsonb_array_length(taxi_items(d)) > 0 OR (run.street > 0 AND NOT p_counted) THEN RAISE EXCEPTION 'WHOLE_NOT: Somebody is already in the taxi: count seats instead.'; END IF;
    n := shared_setting('seats', 4)::int;
  ELSIF p_counted THEN
    IF n > run.street - known THEN RAISE EXCEPTION 'SEATS_FULL: there is no seat left for this booking'; END IF;
  ELSIF taxi_free_seats(d) < n THEN RAISE EXCEPTION 'SEATS_FULL: there is no seat left for this booking'; END IF;
  w := street_way(jsonb_build_array(jsonb_build_array(l.latitude, l.longitude), jsonb_build_array(p_lat, p_lng)), n, p_whole);
  direct := (w ->> 'minutes')::numeric; was := street_late(d);
  BEGIN
    INSERT INTO taxi_street_riders (driver_id, run_id, people, whole, label, plat, plng, lat, lng, fare, direct_min, due_at)
      VALUES (d, run.id, n, p_whole, t, l.latitude, l.longitude, p_lat, p_lng, (w ->> 'fare')::int, direct, now() + make_interval(mins => (direct + 2 + shared_setting('max_detour_min', 10))::int));
    IF NOT p_whole THEN PERFORM street_nobody_late(d, was); END IF;
    IF p_try THEN RAISE EXCEPTION 'ONLY_TRY'; END IF;
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'ONLY_TRY' THEN RAISE; END IF; RETURN w; END;
  UPDATE taxi_runs SET street = CASE WHEN p_whole THEN n WHEN p_counted THEN street ELSE street + n END, street_total = street_total + CASE WHEN p_counted THEN 0 WHEN p_whole THEN coalesce(p_people, 1) ELSE n END, street_at = now() WHERE id = run.id;
  RETURN w;
END $$;

/* A stop on the way, as they ask for it. */
CREATE OR REPLACE FUNCTION public.taxi_street_via(p_id uuid, p_label text, p_lat float8, p_lng float8, p_try boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d uuid := yellow_taxi_only(); t text := street_label(p_label); s taxi_street_riders; w jsonb; was numeric; open_ int;
BEGIN
  IF p_lat IS NULL OR p_lng IS NULL OR abs(p_lat) > 90 OR abs(p_lng) > 180 THEN RAISE EXCEPTION 'STREET_PLACE: Choose the place from the list.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('job:' || d::text, 0));
  SELECT * INTO s FROM taxi_street_riders WHERE id = p_id AND driver_id = d FOR UPDATE;
  IF s.id IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF crosses_border(s.plat, s.plng, p_lat, p_lng) THEN RAISE EXCEPTION 'STREET_FAR: This place is in another country.'; END IF;
  SELECT count(*) INTO open_ FROM jsonb_array_elements(s.via) v WHERE NOT coalesce((v ->> 'done')::boolean, false);
  IF NOT s.whole AND open_ > 0 THEN RAISE EXCEPTION 'VIA_ONE: In a shared taxi, one stop at a time for each passenger.'; END IF;
  IF jsonb_array_length(s.via) >= 5 THEN RAISE EXCEPTION 'VIA_MANY: Five stops at most.'; END IF;
  was := street_late(d);
  s.via := s.via || jsonb_build_object('n', coalesce((SELECT max((v ->> 'n')::int) FROM jsonb_array_elements(s.via) v), 0) + 1, 'label', t, 'lat', p_lat, 'lng', p_lng);
  w := street_way(street_points(s), s.people, s.whole);
  BEGIN
    -- Who asks for the stop accepts to arrive later; the others do not.
    UPDATE taxi_street_riders SET via = s.via, fare = greatest(fare, (w ->> 'fare')::int), direct_min = (w ->> 'minutes')::numeric, there_at = NULL,
      due_at = greatest(due_at, created_at + make_interval(mins => ((w ->> 'minutes')::numeric + 2 + shared_setting('max_detour_min', 10))::int), now() + make_interval(mins => ((w ->> 'minutes')::numeric + 2)::int)) WHERE id = s.id;
    IF NOT s.whole THEN PERFORM street_nobody_late(d, was); END IF;
    IF p_try THEN RAISE EXCEPTION 'ONLY_TRY'; END IF;
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'ONLY_TRY' THEN RAISE; END IF; RETURN w || jsonb_build_object('before', s.fare); END;
  UPDATE taxi_runs SET street_at = now() WHERE id = s.run_id;
  RETURN w;
END $$;

-- They got out: the seats are free and the place is forgotten.
CREATE OR REPLACE FUNCTION public.street_out(p_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s taxi_street_riders;
BEGIN
  DELETE FROM taxi_street_riders WHERE id = p_id RETURNING * INTO s;
  IF s.id IS NOT NULL THEN UPDATE taxi_runs SET street = greatest(0, street - s.people), street_at = now() WHERE id = s.run_id; END IF;
END $$;
CREATE OR REPLACE FUNCTION public.street_via_end(p_id uuid, p_drop boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s taxi_street_riders; k text;
BEGIN
  SELECT * INTO s FROM taxi_street_riders WHERE id = p_id FOR UPDATE;
  SELECT v ->> 'n' INTO k FROM jsonb_array_elements(s.via) WITH ORDINALITY y(v, o) WHERE NOT coalesce((v ->> 'done')::boolean, false) ORDER BY o LIMIT 1;
  IF k IS NULL THEN RETURN; END IF;
  s.via := coalesce((SELECT jsonb_agg(CASE WHEN v ->> 'n' = k THEN v || '{"done": true}' ELSE v END ORDER BY o) FROM jsonb_array_elements(s.via) WITH ORDINALITY y(v, o) WHERE NOT (p_drop AND v ->> 'n' = k)), '[]');
  UPDATE taxi_street_riders SET via = s.via, there_at = NULL, fare = CASE WHEN p_drop THEN (street_way(street_points(s), s.people, s.whole) ->> 'fare')::int ELSE fare END WHERE id = p_id;
  UPDATE taxi_runs SET street_at = now() WHERE id = s.run_id;
END $$;
CREATE OR REPLACE FUNCTION public.taxi_street_act(p_id uuid, p_action text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d uuid := taxi_driver_only();
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('job:' || d::text, 0));
  -- Tapped twice, or already told by the position.
  IF NOT EXISTS (SELECT 1 FROM taxi_street_riders WHERE id = p_id AND driver_id = d) THEN RETURN; END IF;
  IF p_action = 'out' THEN PERFORM street_out(p_id); ELSIF p_action = 'via_done' THEN PERFORM street_via_end(p_id, false); ELSIF p_action = 'via_remove' THEN PERFORM street_via_end(p_id, true);
  ELSE RAISE EXCEPTION 'INVALID_CHANGE'; END IF;
END $$;

-- The position tells it when the driver forgets: a minute there, then gone.
CREATE OR REPLACE FUNCTION public.street_geofence() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s taxi_street_riders; v jsonb; m float8;
BEGIN
  IF NEW.latitude IS NULL OR NEW.longitude IS NULL THEN RETURN NULL; END IF;
  FOR s IN SELECT * FROM taxi_street_riders WHERE driver_id = NEW.user_id LOOP
    SELECT x INTO v FROM jsonb_array_elements(s.via) WITH ORDINALITY y(x, o) WHERE NOT coalesce((x ->> 'done')::boolean, false) ORDER BY o LIMIT 1;
    m := distance_km(NEW.latitude::float8, NEW.longitude::float8, coalesce((v ->> 'lat')::float8, s.lat), coalesce((v ->> 'lng')::float8, s.lng)) * 1000;
    IF s.there_at IS NULL AND m <= 120 THEN UPDATE taxi_street_riders SET there_at = now() WHERE id = s.id;
    ELSIF s.there_at IS NOT NULL AND m >= 180 THEN
      IF s.there_at > now() - interval '1 minute' THEN UPDATE taxi_street_riders SET there_at = NULL WHERE id = s.id; -- only passing by
      ELSIF v IS NOT NULL THEN PERFORM street_via_end(s.id, false); ELSE PERFORM street_out(s.id); END IF;
    END IF;
  END LOOP;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS b_street_geofence ON public.user_locations;
CREATE TRIGGER b_street_geofence AFTER INSERT OR UPDATE ON public.user_locations FOR EACH ROW EXECUTE FUNCTION public.street_geofence();

CREATE OR REPLACE FUNCTION public.taxi_items(p_driver uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce((SELECT jsonb_agg(z.j ORDER BY z.o) FROM (SELECT jsonb_build_object('id', r.id, 'on', r.status = 'in_progress', 'plat', r.pickup_lat, 'plng', r.pickup_lng, 'dlat', r.destination_lat, 'dlng', r.destination_lng,
      'due', round(extract(epoch FROM s.due_at - now()) / 60, 1), 'direct', s.direct_min) AS j, s.joined_at AS o
    FROM taxi_seats s JOIN taxi_runs n ON n.id = s.run_id AND n.closed_at IS NULL JOIN ride_requests r ON r.id = s.ride_id AND r.driver_id = n.driver_id
   WHERE n.driver_id = p_driver AND r.status IN ('accepted', 'arrived', 'in_progress') AND r.pickup_lat IS NOT NULL AND r.destination_lat IS NOT NULL
  UNION ALL
  -- From the street: on board; with a stop to make, through it first.
  SELECT jsonb_build_object('id', x.id, 'on', v.v IS NULL, 'plat', coalesce((v.v ->> 'lat')::float8, x.plat), 'plng', coalesce((v.v ->> 'lng')::float8, x.plng), 'dlat', x.lat, 'dlng', x.lng,
      'due', round(extract(epoch FROM x.due_at - now()) / 60, 1), 'direct', x.direct_min), x.created_at
    FROM taxi_street_riders x LEFT JOIN LATERAL (SELECT y.v FROM jsonb_array_elements(x.via) WITH ORDINALITY y(v, o) WHERE NOT coalesce((y.v ->> 'done')::boolean, false) ORDER BY y.o LIMIT 1) v ON true
   WHERE x.driver_id = p_driver) z), '[]');
$function$;
CREATE OR REPLACE FUNCTION public.taxi_street(p_change integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE d uuid := yellow_taxi_only(); n int;
BEGIN
  IF p_change NOT IN (-1, 1) OR p_change IS NULL THEN RAISE EXCEPTION 'INVALID_CHANGE'; END IF;
  IF NOT service_open('coride') THEN RAISE EXCEPTION 'SERVICE_CLOSED: this service is not open in this country yet' USING ERRCODE = '42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('job:' || d::text, 0));
  INSERT INTO taxi_runs (driver_id) VALUES (d) ON CONFLICT (driver_id) WHERE closed_at IS NULL DO NOTHING;
  SELECT street INTO n FROM taxi_runs WHERE driver_id = d AND closed_at IS NULL FOR UPDATE;
  IF p_change = 1 THEN
    IF n = 0 AND courier_busy(d) AND jsonb_array_length(taxi_items(d)) = 0 THEN RAISE EXCEPTION 'BUSY: finish your current trip or delivery first'; END IF;
    IF taxi_free_seats(d) < 1 THEN RAISE EXCEPTION 'SEATS_FULL: there is no seat left for this booking'; END IF;
  ELSIF n = 0 THEN RETURN 0;
  -- Those whose place is known get out from their own line.
  ELSIF n <= (SELECT coalesce(sum(people), 0) FROM taxi_street_riders WHERE driver_id = d) THEN RETURN n; END IF;
  UPDATE taxi_runs SET street = n + p_change, street_total = street_total + greatest(p_change, 0), street_at = now() WHERE driver_id = d AND closed_at IS NULL;
  RETURN n + p_change;
END $function$;
CREATE OR REPLACE FUNCTION public.my_shared_taxi()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE d uuid := taxi_driver_only(); run taxi_runs%ROWTYPE; la float8; ln float8; items jsonb; plan jsonb; free int; stops jsonb; near jsonb := '[]'; cash jsonb;
BEGIN
  IF NOT service_open('coride') THEN RETURN jsonb_build_object('open', false); END IF;
  -- Counted two hours ago and never changed: those people have left.
  DELETE FROM taxi_street_riders x USING taxi_runs n WHERE x.driver_id = d AND n.id = x.run_id AND (n.closed_at IS NOT NULL OR n.street_at < now() - interval '2 hours');
  UPDATE taxi_runs SET street = 0 WHERE driver_id = d AND closed_at IS NULL AND street > 0 AND street_at < now() - interval '2 hours';
  SELECT * INTO run FROM taxi_runs WHERE driver_id = d AND closed_at IS NULL;
  SELECT latitude, longitude INTO la, ln FROM user_locations WHERE user_id = d AND updated_at > now() - interval '30 minutes';
  items := taxi_items(d); free := taxi_free_seats(d);
  plan := taxi_plan(d, la, ln);
  SELECT coalesce(jsonb_agg(s || jsonb_build_object('place', split_part(CASE s ->> 'kind' WHEN 'pickup' THEN r.pickup ELSE r.destination END, ',', 1), 'name', split_part(coalesce(r.rider_name, p.full_name, ''), ' ', 1),
           'people', coalesce(r.passenger_count, 1), 'status', r.status, 'fare', r.fare, 'cash', coalesce(r.payment_method, 'Cash') ILIKE 'cash%', 'late', now() + make_interval(mins => (s ->> 'eta')::numeric::int) > x.due_at) ORDER BY o), '[]')
    INTO stops FROM jsonb_array_elements(coalesce(plan -> 'stops', '[]')) WITH ORDINALITY y(s, o) JOIN ride_requests r ON r.id = (s ->> 'id')::uuid JOIN taxi_seats x ON x.ride_id = r.id LEFT JOIN profiles p ON p.id = r.user_id;
  -- And those from the street, each at their place in the order.
  SELECT coalesce(jsonb_agg(z.j ORDER BY z.o), '[]') INTO stops FROM (
    SELECT e.j, o.n AS o FROM jsonb_array_elements(stops) e(j) JOIN LATERAL (SELECT y.n FROM jsonb_array_elements(plan -> 'stops') WITH ORDINALITY y(s, n) WHERE y.s ->> 'id' = e.j ->> 'id' AND y.s ->> 'kind' = e.j ->> 'kind') o ON true
    UNION ALL
    SELECT y.s || jsonb_build_object('kind', CASE WHEN y.s ->> 'kind' = 'pickup' THEN 'via' ELSE 'drop' END, 'street', true, 'name', '', 'people', x.people, 'whole', x.whole, 'status', 'in_progress', 'fare', x.fare, 'cash', true,
        'place', split_part(CASE WHEN y.s ->> 'kind' = 'drop' THEN x.label ELSE coalesce(y.s ->> 'label', (SELECT v ->> 'label' FROM jsonb_array_elements(x.via) WITH ORDINALITY q(v, o) WHERE NOT coalesce((v ->> 'done')::boolean, false) ORDER BY o LIMIT 1)) END, ',', 1),
        'there', x.there_at IS NOT NULL, 'late', now() + make_interval(mins => (y.s ->> 'eta')::numeric::int) > x.due_at), y.n
      FROM jsonb_array_elements(coalesce(plan -> 'stops', '[]')) WITH ORDINALITY y(s, n) JOIN taxi_street_riders x ON x.id = (y.s ->> 'id')::uuid) z;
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
  RETURN jsonb_build_object('open', true, 'seats', shared_setting('seats', 4), 'free', free, 'street', coalesce(run.street, 0), 'unplaced', greatest(coalesce(run.street, 0) - (SELECT coalesce(sum(people), 0) FROM taxi_street_riders WHERE driver_id = d), 0), 'yellow', NOT coalesce((SELECT deluxe_approved FROM profiles WHERE id = d), false), 'at', CASE WHEN la IS NOT NULL THEN jsonb_build_object('lat', la, 'lng', ln) END, 'running', run.id IS NOT NULL AND (jsonb_array_length(items) > 0 OR run.street > 0),
    'stops', stops, 'near', near, 'collect', cash, 'price', seat_price(), 'max_detour', shared_setting('max_detour_min', 10),
    'earned', coalesce((SELECT sum(e.amount) FROM driver_earnings e JOIN taxi_seats x ON x.ride_id = e.ride_id JOIN taxi_runs n ON n.id = x.run_id WHERE n.driver_id = d AND e.created_at > now() - interval '12 hours'), 0));
END $function$;
CREATE OR REPLACE FUNCTION public.shared_taxi_ride(p_ride uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    'stops_before', greatest(CASE WHEN r.status = 'in_progress' THEN down ELSE up END - 1, 0), 'latest', s.due_at,
    -- On board: where the taxi stops before my place, to about a hundred metres, without a name.
    'via', CASE WHEN r.status = 'in_progress' THEN coalesce((SELECT jsonb_agg(jsonb_build_object('id', md5((x ->> 'id') || (x ->> 'kind') || r.id::text), 'lat', round((x ->> 'lat')::numeric, 3), 'lng', round((x ->> 'lng')::numeric, 3)) ORDER BY o)
      FROM jsonb_array_elements(plan -> 'stops') WITH ORDINALITY y(x, o) WHERE o < down), '[]') ELSE '[]' END);
END $function$;
CREATE OR REPLACE FUNCTION public.trip_route_context(p_ride uuid, p_off boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r ride_requests%ROWTYPE; x trip_routes%ROWTYPE; l record; part text; a_lat double precision; a_lng double precision; b_lat double precision; b_lng double precision; ask boolean := false; st ride_stops; goal_now text; nxt jsonb;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND auth.uid() IN (user_id, driver_id);
  IF r.id IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF r.driver_id IS NULL OR r.status NOT IN ('accepted', 'arrived', 'in_progress') THEN RETURN NULL; END IF;
  part := CASE WHEN r.status = 'in_progress' THEN 'trip' ELSE 'approach' END;
  SELECT latitude, longitude INTO l FROM user_locations WHERE user_id = r.driver_id;
  SELECT * INTO x FROM trip_routes WHERE ride_id = r.id AND leg = part;
  -- Another driver: another road.
  IF x.ride_id IS NOT NULL AND x.driver_id IS DISTINCT FROM r.driver_id THEN DELETE FROM trip_routes WHERE ride_id = r.id AND leg = part; x := NULL; END IF;
  -- With stops, the road goes to the next one; the goal has changed: a new road, from where the car is.
  IF part = 'trip' THEN st := next_stop_of(r.id); IF st.lat IS NULL THEN st := NULL; END IF; END IF;
  -- A shared taxi goes to the next stop of the run, whoever it is for.
  IF part = 'trip' AND r.service_type = 'coride' THEN
    SELECT CASE WHEN y ->> 'id' <> r.id::text THEN y END INTO nxt FROM (SELECT taxi_plan(r.driver_id, l.latitude, l.longitude) -> 'stops' -> 0 AS y) z;
    IF nxt IS NOT NULL THEN st.lat := round((nxt ->> 'lat')::numeric, 3); st.lng := round((nxt ->> 'lng')::numeric, 3); END IF;
  END IF;
  goal_now := coalesce((nxt ->> 'id') || (nxt ->> 'kind'), st.id::text, 'end');
  IF x.ride_id IS NOT NULL AND part = 'trip' AND coalesce(x.goal, 'end') <> goal_now THEN
    UPDATE trip_routes SET points = NULL, goal = goal_now, asked_at = NULL WHERE ride_id = r.id AND leg = part; x.points := NULL; x.km := NULL; x.minutes := NULL; x.asked_at := NULL; p_off := true;
  END IF;
  IF goal_now <> 'end' OR r.service_type = 'coride' OR EXISTS (SELECT 1 FROM ride_stops WHERE ride_id = r.id AND done_at IS NOT NULL) THEN p_off := p_off OR x.points IS NULL; END IF;
  IF part = 'trip' THEN
    b_lat := coalesce(st.lat, r.destination_lat); b_lng := coalesce(st.lng, r.destination_lng);
    a_lat := CASE WHEN p_off THEN coalesce(l.latitude, r.pickup_lat) ELSE r.pickup_lat END; a_lng := CASE WHEN p_off THEN coalesce(l.longitude, r.pickup_lng) ELSE r.pickup_lng END;
  ELSE a_lat := l.latitude; a_lng := l.longitude; b_lat := r.pickup_lat; b_lng := r.pickup_lng; END IF;
  IF a_lat IS NOT NULL AND a_lng IS NOT NULL AND b_lat IS NOT NULL AND b_lng IS NOT NULL
     AND (x.points IS NULL OR (p_off AND x.made_at < now() - interval '60 seconds'))
     AND coalesce(x.asks, 0) < (CASE WHEN r.service_type = 'coride' THEN 24 ELSE 8 + 3 * least((SELECT count(*) FROM ride_stops WHERE ride_id = r.id), 8) END) AND (x.asked_at IS NULL OR x.asked_at < now() - interval '30 seconds') THEN
    UPDATE route_gate SET last_at = clock_timestamp(), n = CASE WHEN day = current_date THEN n + 1 ELSE 1 END, day = current_date
     WHERE last_at < clock_timestamp() - interval '1 second' AND (day <> current_date OR n < coalesce((SELECT (value ->> 'daily_max')::int FROM app_settings WHERE key = 'routing'), 1500));
    ask := FOUND;
    IF ask THEN
      INSERT INTO trip_routes (ride_id, leg, driver_id, asks, asked_at, goal) VALUES (r.id, part, r.driver_id, 1, now(), goal_now)
      ON CONFLICT (ride_id, leg) DO UPDATE SET asks = trip_routes.asks + 1, asked_at = now(), goal = excluded.goal;
      DELETE FROM trip_routes WHERE asked_at < now() - interval '2 days';
    END IF;
  END IF;
  -- To about ten metres: enough for a street, and nothing says who travels.
  RETURN jsonb_build_object('leg', part, 'points', x.points, 'km', x.km, 'minutes', x.minutes, 'ask', ask)
    || CASE WHEN ask THEN jsonb_build_object('from', jsonb_build_array(round(a_lat::numeric, 4), round(a_lng::numeric, 4)), 'to', jsonb_build_array(round(b_lat::numeric, 4), round(b_lng::numeric, 4))) ELSE '{}'::jsonb END;
END $function$;
DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['yellow_taxi_only()', 'street_way(jsonb,int,boolean)', 'street_points(taxi_street_riders)', 'taxi_plan(uuid,float8,float8)', 'street_nobody_late(uuid,numeric)', 'street_late(uuid)', 'street_label(text)', 'street_out(uuid)', 'street_via_end(uuid,boolean)', 'street_geofence()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f); EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['taxi_street_add(text,float8,float8,int,boolean,boolean,boolean)', 'taxi_street_via(uuid,text,float8,float8,boolean)', 'taxi_street_act(uuid,text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f); EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f);
  END LOOP;
END $$;
