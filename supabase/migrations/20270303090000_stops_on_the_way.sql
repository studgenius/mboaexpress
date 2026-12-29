-- Stops on the way, for ordinary trips too: by the passenger, or by the driver as they are told.
-- The price of a stop is the detour and five minutes there, at the rates of the trip. What the
-- driver writes waits for the passenger's yes. The road, the map and the time follow the next stop.
INSERT INTO public.app_settings (key, value) VALUES ('stops', '{"wait_min": 5, "max": 3, "answer_min": 10, "near_m": 120, "left_m": 180}') ON CONFLICT (key) DO NOTHING;
ALTER TABLE public.ride_stops ADD COLUMN IF NOT EXISTS seq float8, ADD COLUMN IF NOT EXISTS state text NOT NULL DEFAULT 'ok', ADD COLUMN IF NOT EXISTS extra_fare int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS extra_km numeric, ADD COLUMN IF NOT EXISTS extra_min int, ADD COLUMN IF NOT EXISTS arrived_at timestamptz;
UPDATE public.ride_stops SET seq = extract(epoch FROM created_at) WHERE seq IS NULL;
ALTER TABLE public.ride_stops ALTER COLUMN seq SET DEFAULT extract(epoch FROM clock_timestamp()), ALTER COLUMN seq SET NOT NULL;
DO $$ BEGIN ALTER TABLE public.ride_stops ADD CONSTRAINT ride_stops_state_check CHECK (state IN ('ask', 'ok') AND extra_fare >= 0); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER TABLE public.trip_routes ADD COLUMN IF NOT EXISTS goal text;

CREATE OR REPLACE FUNCTION public.stops_setting(p_key text, p_default numeric) RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT (value ->> p_key)::numeric FROM app_settings WHERE key = 'stops'), p_default);
$$;
-- The place being driven to: the first stop agreed and not done yet.
CREATE OR REPLACE FUNCTION public.next_stop_of(p_ride uuid) RETURNS ride_stops LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s.* FROM ride_stops s WHERE s.ride_id = p_ride AND s.state = 'ok' AND s.done_at IS NULL ORDER BY s.seq LIMIT 1;
$$;
-- Trips with one agreed price and one destination. The others have their own rules.
CREATE OR REPLACE FUNCTION public.stops_fit(r ride_requests) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT r.pickup_lat IS NOT NULL AND r.destination_lat IS NOT NULL AND coalesce(r.booking_mode, '') <> 'hourly' AND coalesce(r.fare, 0) > 0
    AND coalesce(r.service_type, 'standard') IN ('standard', 'moto', 'airport', 'private_driver', 'intercity') AND coalesce(r.long_trip ->> 'back', 'one_way') = 'one_way'
    AND NOT EXISTS (SELECT 1 FROM border_relays b WHERE r.id IN (b.leg1, b.leg2));
$$;

/* Where it goes among the stops ahead (the shortest detour), how far, how long, how much. */
CREATE OR REPLACE FUNCTION public.stop_price(r ride_requests, p_lat float8, p_lng float8) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE l record; lat float8[]; lng float8[]; sq float8[]; s record; i int; n int; d float8; best float8; pos int; km numeric; mins int; e record; sv text; f int; kmh numeric;
BEGIN
  SELECT latitude, longitude INTO l FROM user_locations WHERE user_id = r.driver_id AND updated_at > now() - interval '5 minutes';
  IF r.status = 'in_progress' AND l.latitude IS NOT NULL THEN lat := ARRAY[l.latitude::float8]; lng := ARRAY[l.longitude::float8]; ELSE lat := ARRAY[r.pickup_lat::float8]; lng := ARRAY[r.pickup_lng::float8]; END IF;
  sq := ARRAY[0::float8];
  FOR s IN SELECT * FROM ride_stops x WHERE x.ride_id = r.id AND x.state = 'ok' AND x.done_at IS NULL AND x.lat IS NOT NULL ORDER BY x.seq LOOP lat := lat || s.lat; lng := lng || s.lng; sq := sq || s.seq; END LOOP;
  lat := lat || r.destination_lat::float8; lng := lng || r.destination_lng::float8; n := array_length(lat, 1);
  -- Not before a stop where the car already is.
  FOR i IN 1 .. n - 1 LOOP
    CONTINUE WHEN i = 1 AND EXISTS (SELECT 1 FROM next_stop_of(r.id) x WHERE x.arrived_at IS NOT NULL);
    d := distance_km(lat[i], lng[i], p_lat, p_lng) + distance_km(p_lat, p_lng, lat[i + 1], lng[i + 1]) - distance_km(lat[i], lng[i], lat[i + 1], lng[i + 1]);
    IF best IS NULL OR d < best THEN best := d; pos := i; END IF;
  END LOOP;
  SELECT * INTO e FROM trip_estimate(r.pickup_lat::float8, r.pickup_lng::float8, r.destination_lat::float8, r.destination_lng::float8);
  km := round((greatest(best, 0) * 1.35)::numeric, 1); kmh := CASE WHEN e.is_intercity THEN 40 ELSE 22 END;
  mins := ceil(km / kmh * 60)::int + stops_setting('wait_min', 5)::int;
  sv := CASE WHEN r.service_type = 'airport' THEN 'standard' ELSE coalesce(r.service_type, 'standard') END;
  -- The difference between the trip with and without the detour, by the same tariff.
  f := service_fare(sv, e.distance_km + 20 + km, e.duration_min + 60 + mins) - service_fare(sv, e.distance_km + 20, e.duration_min + 60);
  f := size_fare(f, r.vehicle_size);
  f := CASE WHEN course_step() = 25 THEN greatest(100, (round(f / 50.0) * 50)::int) ELSE greatest(1, f) END;
  RETURN jsonb_build_object('extra', f, 'km', km, 'minutes', mins, 'total', coalesce(r.fare, 0) + f,
    'seq', CASE WHEN pos = n - 1 THEN extract(epoch FROM clock_timestamp()) + 1e6 ELSE (sq[pos + 1] + CASE WHEN pos = 1 THEN sq[2] - 1000 ELSE sq[pos] END) / 2 END);
END $$;

CREATE OR REPLACE FUNCTION public.trip_stops(p_ride uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests; drv boolean;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND auth.uid() IN (user_id, driver_id);
  IF r.id IS NULL THEN RETURN NULL; END IF;
  drv := auth.uid() = r.driver_id;
  RETURN jsonb_build_object('fare', r.fare, 'paid', r.payment_status = 'paid', 'wait_min', stops_setting('wait_min', 5),
    'can_add', stops_fit(r) AND r.status IN ('accepted', 'arrived', 'in_progress') AND (SELECT count(*) FROM ride_stops WHERE ride_id = r.id) < stops_setting('max', 3),
    'stops', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'label', s.label, 'lat', s.lat, 'lng', s.lng, 'done', s.done_at IS NOT NULL, 'there', s.arrived_at IS NOT NULL AND s.done_at IS NULL, 'asked', s.state = 'ask', 'mine', s.added_by = auth.uid(),
      'extra', s.extra_fare, 'km', s.extra_km, 'minutes', s.extra_min) ORDER BY s.done_at NULLS LAST, s.seq) FROM ride_stops s
      WHERE s.ride_id = r.id AND (s.state = 'ok' OR (r.status NOT IN ('completed', 'cancelled') AND s.created_at > now() - make_interval(mins => stops_setting('answer_min', 10)::int)))), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.stop_check(p_ride uuid, p_lat float8, p_lng float8) RETURNS ride_requests LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND auth.uid() IN (user_id, driver_id) FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF NOT stops_fit(r) THEN RAISE EXCEPTION 'STOP_NOT_HERE: This kind of trip has no extra stops.'; END IF;
  IF r.status NOT IN ('accepted', 'arrived', 'in_progress') THEN RAISE EXCEPTION 'STOP_NOT_NOW: Stops are added once a driver has accepted, until the end of the trip.'; END IF;
  IF p_lat IS NULL OR p_lng IS NULL OR abs(p_lat) > 90 OR abs(p_lng) > 180 THEN RAISE EXCEPTION 'STOP_PLACE: Choose the place from the list.'; END IF;
  -- A driver's question left without an answer does not keep the place.
  DELETE FROM ride_stops WHERE ride_id = r.id AND state = 'ask' AND created_at < now() - make_interval(mins => stops_setting('answer_min', 10)::int);
  IF (SELECT count(*) FROM ride_stops WHERE ride_id = r.id) >= stops_setting('max', 3) THEN RAISE EXCEPTION 'STOP_MANY: Three stops at most. For more, book by the hour.'; END IF;
  IF crosses_border(r.pickup_lat::float8, r.pickup_lng::float8, p_lat, p_lng) THEN RAISE EXCEPTION 'STOP_FAR: This place is in another country.'; END IF;
  IF r.service_type = 'moto' AND moto_closed(p_lat, p_lng, now()) IS NOT NULL THEN RAISE EXCEPTION 'STOP_MOTO: Motos are not allowed there.'; END IF;
  IF (stop_price(r, p_lat, p_lng) ->> 'km')::numeric > course_setting('radius_km', 30) THEN RAISE EXCEPTION 'STOP_FAR: This place is too far from your way. Book another trip.'; END IF;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.trip_stop_price(p_ride uuid, p_lat float8, p_lng float8) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests := stop_check(p_ride, p_lat, p_lng);
BEGIN RETURN stop_price(r, p_lat, p_lng) - 'seq'; END $$;

-- The stop is agreed: the price moves, and what was paid in advance is completed from the wallet.
CREATE OR REPLACE FUNCTION public.stop_agree(r ride_requests, p_extra int, p_label text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM payment_attempts WHERE ride_id = r.id AND status = 'pending' AND created_at > now() - interval '15 minutes') THEN RAISE EXCEPTION 'STOP_PAYING: A payment is under way. Try again in a moment.'; END IF;
  UPDATE ride_requests SET fare = coalesce(fare, 0) + p_extra WHERE id = r.id;
  IF r.payment_status = 'paid' AND p_extra > 0 THEN
    BEGIN PERFORM wallet_charge_ride(r.user_id, r.id, p_extra, 'Stop on the way: ' || split_part(p_label, ',', 1));
    EXCEPTION WHEN raise_exception THEN RAISE EXCEPTION 'STOP_BALANCE: This trip is already paid. The stop is paid from the wallet, which is too low.'; END;
  END IF;
END $$;
-- Taken back: the price goes down, and what was paid returns to the wallet.
CREATE OR REPLACE FUNCTION public.stop_back(r ride_requests, p_extra int) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_extra <= 0 OR r.payment_status IS DISTINCT FROM 'paid' OR r.user_id IS NULL THEN RETURN; END IF;
  UPDATE profiles SET wallet_balance = coalesce(wallet_balance, 0) + p_extra WHERE id = r.user_id;
  INSERT INTO wallet_transactions (user_id, direction, method, amount, status, description, ride_id) VALUES (r.user_id, 'credit', 'Refund', p_extra, 'completed', 'Stop not made: refund', r.id);
END $$;

CREATE OR REPLACE FUNCTION public.trip_stop_add(p_ride uuid, p_label text, p_lat float8, p_lng float8, p_extra int DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests := stop_check(p_ride, p_lat, p_lng); t text := left(btrim(regexp_replace(coalesce(p_label, ''), '[<>[:cntrl:]]', '', 'g')), 120); p jsonb; x int; drv boolean := auth.uid() = r.driver_id;
BEGIN
  IF length(t) < 3 THEN RAISE EXCEPTION 'STOP_PLACE: Choose the place from the list.'; END IF;
  IF EXISTS (SELECT 1 FROM ride_stops WHERE ride_id = r.id AND state = 'ask') THEN RAISE EXCEPTION 'STOP_ASKED: Another stop is waiting for an answer.'; END IF;
  p := stop_price(r, p_lat, p_lng); x := (p ->> 'extra')::int;
  -- The passenger pays what the screen said, never more.
  IF NOT drv THEN IF p_extra IS NULL OR x > p_extra + 100 THEN RAISE EXCEPTION 'STOP_PRICE: The price has changed. Look at it again.'; END IF; x := least(x, p_extra); END IF;
  IF NOT drv THEN PERFORM stop_agree(r, x, t); END IF;
  INSERT INTO ride_stops (ride_id, label, lat, lng, added_by, seq, state, extra_fare, extra_km, extra_min) VALUES (r.id, t, p_lat, p_lng, auth.uid(), (p ->> 'seq')::float8, CASE WHEN drv THEN 'ask' ELSE 'ok' END, x, (p ->> 'km')::numeric, (p ->> 'minutes')::int);
  IF drv THEN PERFORM course_tell(r.user_id, r.id, 'Your driver adds a stop: ' || split_part(t, ',', 1), 'Votre chauffeur ajoute un arrêt : ' || split_part(t, ',', 1), 'See the time and the price, then say yes or no.', 'Voyez le temps et le prix, puis dites oui ou non.', false);
  ELSE PERFORM course_tell(r.driver_id, r.id, 'New stop: ' || split_part(t, ',', 1), 'Nouvel arrêt : ' || split_part(t, ',', 1), 'It is paid in the price of the trip. The way is updated.', 'Il est payé dans le prix de la course. Le trajet est mis à jour.', true); END IF;
  RETURN trip_stops(r.id);
END $$;

CREATE OR REPLACE FUNCTION public.trip_stop_act(p_stop uuid, p_action text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s ride_stops; r ride_requests; drv boolean; name text;
BEGIN
  SELECT * INTO s FROM ride_stops WHERE id = p_stop;
  SELECT * INTO r FROM ride_requests WHERE id = s.ride_id AND auth.uid() IN (user_id, driver_id) FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO s FROM ride_stops WHERE id = p_stop FOR UPDATE; -- as it is now, after the other phone
  IF s.id IS NULL THEN RETURN trip_stops(r.id); END IF;
  IF r.status NOT IN ('accepted', 'arrived', 'in_progress') THEN RAISE EXCEPTION 'STOP_OVER: This trip is over.'; END IF;
  drv := auth.uid() = r.driver_id; name := split_part(s.label, ',', 1);
  IF p_action IN ('yes', 'no') AND NOT drv AND s.state = 'ask' THEN
    IF p_action = 'yes' THEN
      IF s.created_at < now() - make_interval(mins => stops_setting('answer_min', 10)::int) THEN DELETE FROM ride_stops WHERE id = s.id; RETURN trip_stops(r.id); END IF;
      PERFORM stop_agree(r, s.extra_fare, s.label); UPDATE ride_stops SET state = 'ok' WHERE id = s.id;
      PERFORM course_tell(r.driver_id, r.id, 'Stop accepted: ' || name, 'Arrêt accepté : ' || name, 'The way and the price are updated.', 'Le trajet et le prix sont mis à jour.', true);
    ELSE DELETE FROM ride_stops WHERE id = s.id;
      PERFORM course_tell(r.driver_id, r.id, 'Stop refused: ' || name, 'Arrêt refusé : ' || name, 'Keep the way agreed.', 'Gardez le trajet prévu.', true); END IF;
  ELSIF p_action = 'done' AND drv AND r.status = 'in_progress' AND s.state = 'ok' THEN UPDATE ride_stops SET done_at = now(), arrived_at = coalesce(arrived_at, now()) WHERE id = s.id AND done_at IS NULL;
  -- The driver takes back a question; an agreed stop is removed by either, before the car is there.
  ELSIF p_action = 'remove' AND s.done_at IS NULL AND s.arrived_at IS NULL AND (s.state = 'ok' OR drv) THEN
    DELETE FROM ride_stops WHERE id = s.id;
    IF s.state = 'ok' AND s.extra_fare > 0 THEN
      UPDATE ride_requests SET fare = greatest(0, fare - s.extra_fare) WHERE id = r.id; PERFORM stop_back(r, s.extra_fare);
    END IF;
    IF s.state = 'ok' THEN PERFORM course_tell(CASE WHEN drv THEN r.user_id ELSE r.driver_id END, r.id, 'Stop removed: ' || name, 'Arrêt retiré : ' || name, 'The way and the price are updated.', 'Le trajet et le prix sont mis à jour.', NOT drv); END IF;
  ELSE RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN trip_stops(r.id);
END $$;

-- The position tells it: there, then gone. The driver has nothing to tap.
CREATE OR REPLACE FUNCTION public.stop_geofence() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; s ride_stops; m float8;
BEGIN
  IF NEW.latitude IS NULL OR NEW.longitude IS NULL THEN RETURN NULL; END IF;
  FOR r IN SELECT id FROM ride_requests WHERE driver_id = NEW.user_id AND status = 'in_progress' LOOP
    s := next_stop_of(r.id);
    CONTINUE WHEN s.id IS NULL OR s.lat IS NULL;
    m := distance_km(NEW.latitude::float8, NEW.longitude::float8, s.lat, s.lng) * 1000;
    IF s.arrived_at IS NULL AND m <= stops_setting('near_m', 120) THEN UPDATE ride_stops SET arrived_at = now() WHERE id = s.id;
    ELSIF s.arrived_at IS NOT NULL AND m >= stops_setting('left_m', 180) THEN UPDATE ride_stops SET done_at = now() WHERE id = s.id; END IF;
  END LOOP;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS a_stop_geofence ON public.user_locations;
CREATE TRIGGER a_stop_geofence AFTER INSERT OR UPDATE ON public.user_locations FOR EACH ROW EXECUTE FUNCTION public.stop_geofence();

-- A stop agreed and never reached is not paid.
CREATE OR REPLACE FUNCTION public.stops_not_made() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE x int;
BEGIN
  SELECT coalesce(sum(extra_fare), 0) INTO x FROM ride_stops WHERE ride_id = NEW.id AND state = 'ok' AND done_at IS NULL AND arrived_at IS NULL;
  IF x = 0 OR EXISTS (SELECT 1 FROM trip_early_ends WHERE ride_id = NEW.id) THEN RETURN NEW; END IF;
  NEW.fare := greatest(0, NEW.fare - x); PERFORM stop_back(NEW, x);
  UPDATE ride_stops SET extra_fare = 0 WHERE ride_id = NEW.id AND done_at IS NULL AND arrived_at IS NULL;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS zz1_stops_not_made ON public.ride_requests;
CREATE TRIGGER zz1_stops_not_made BEFORE UPDATE OF status ON public.ride_requests FOR EACH ROW WHEN (NEW.status = 'completed' AND OLD.status = 'in_progress') EXECUTE FUNCTION public.stops_not_made();

CREATE OR REPLACE FUNCTION public.trip_route_context(p_ride uuid, p_off boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r ride_requests%ROWTYPE; x trip_routes%ROWTYPE; l record; part text; a_lat double precision; a_lng double precision; b_lat double precision; b_lng double precision; ask boolean := false; st ride_stops; goal_now text;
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
  goal_now := coalesce(st.id::text, 'end');
  IF x.ride_id IS NOT NULL AND part = 'trip' AND coalesce(x.goal, 'end') <> goal_now THEN
    UPDATE trip_routes SET points = NULL, goal = goal_now, asked_at = NULL WHERE ride_id = r.id AND leg = part; x.points := NULL; x.km := NULL; x.minutes := NULL; x.asked_at := NULL; p_off := true;
  END IF;
  IF goal_now <> 'end' OR EXISTS (SELECT 1 FROM ride_stops WHERE ride_id = r.id AND done_at IS NOT NULL) THEN p_off := p_off OR x.points IS NULL; END IF;
  IF part = 'trip' THEN
    b_lat := coalesce(st.lat, r.destination_lat); b_lng := coalesce(st.lng, r.destination_lng);
    a_lat := CASE WHEN p_off THEN coalesce(l.latitude, r.pickup_lat) ELSE r.pickup_lat END; a_lng := CASE WHEN p_off THEN coalesce(l.longitude, r.pickup_lng) ELSE r.pickup_lng END;
  ELSE a_lat := l.latitude; a_lng := l.longitude; b_lat := r.pickup_lat; b_lng := r.pickup_lng; END IF;
  IF a_lat IS NOT NULL AND a_lng IS NOT NULL AND b_lat IS NOT NULL AND b_lng IS NOT NULL
     AND (x.points IS NULL OR (p_off AND x.made_at < now() - interval '60 seconds'))
     AND coalesce(x.asks, 0) < 8 + 3 * least((SELECT count(*) FROM ride_stops WHERE ride_id = r.id), 8) AND (x.asked_at IS NULL OR x.asked_at < now() - interval '30 seconds') THEN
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
       -- A stop is still to be made: passing by the destination is not the end.
       AND (next_stop_of(r.id)).id IS NULL
       AND coalesce(r.booking_mode, '') <> 'hourly' AND coalesce(r.service_type, '') NOT LIKE 'private_driver%'
       AND coalesce(r.started_at, r.created_at) <= now() - make_interval(secs => min_s)
       AND distance_km(NEW.latitude::float8, NEW.longitude::float8, r.destination_lat::float8, r.destination_lng::float8) * 1000 <= drop_m THEN
      UPDATE ride_requests SET status = 'completed', completed_by = 'auto' WHERE id = r.id AND status = 'in_progress';
    END IF;
  END LOOP;
  RETURN NULL;
END $function$;
CREATE OR REPLACE FUNCTION public.course_state(p_ride uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r ride_requests; c ride_courses; n int; up timestamptz; paid boolean;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND auth.uid() IN (user_id, driver_id);
  IF r.id IS NULL OR r.booking_mode IS DISTINCT FROM 'hourly' THEN RETURN NULL; END IF;
  SELECT * INTO c FROM ride_courses WHERE ride_id = r.id; paid := r.payment_status = 'paid';
  IF c.ride_id IS NOT NULL THEN
    n := CASE WHEN r.status = 'completed' THEN c.minutes ELSE greatest(c.minutes, course_minutes(c, r.started_at, now(), paid)) END;
    up := r.started_at + make_interval(mins => c.base_min);
  END IF;
  RETURN jsonb_build_object('status', r.status, 'now', now(), 'started_at', r.started_at, 'hours', coalesce(r.approved_hours, 1), 'base_fare', coalesce(c.base_fare, r.fare), 'hour_rate', coalesce(c.hour_rate, r.hourly_rate, 0), 'step', course_step(),
    'minutes', coalesce(n, 0), 'until', up, 'total', CASE WHEN c.ride_id IS NULL OR r.status = 'completed' OR paid THEN r.fare ELSE course_sum(c, n) END,
    'going_on', coalesce(c.plan > 0 AND n = 0, false), 'last', c.cap_min IS NOT NULL OR paid OR coalesce(n >= 720 - c.base_min, false), 'driver_stops', c.cap_min IS NOT NULL, 'paid', paid, 'closed_at', c.closed_at,
    'next_at', CASE WHEN auth.uid() = r.driver_id THEN (SELECT min(o.scheduled_time) FROM ride_requests o WHERE o.driver_id = r.driver_id AND o.id <> r.id AND o.status = 'accepted' AND o.scheduled_time BETWEEN now() AND coalesce(up, now()) + interval '90 minutes') END,
    'wallet_short', r.payment_method ILIKE '%wallet%' AND NOT paid AND auth.uid() = r.user_id AND (SELECT wallet_balance FROM profiles WHERE id = r.user_id) < course_sum(c, n + 30),
    'stops', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'label', s.label, 'lat', s.lat, 'lng', s.lng, 'done', s.done_at IS NOT NULL, 'there', s.arrived_at IS NOT NULL AND s.done_at IS NULL) ORDER BY s.done_at NULLS LAST, s.seq) FROM ride_stops s WHERE s.ride_id = r.id), '[]'::jsonb));
END $function$;
CREATE OR REPLACE FUNCTION public.simulated_step(p_ride uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE p record; d uuid;
BEGIN
  SELECT driver_id INTO d FROM ride_requests WHERE id = p_ride AND auth.uid() IN (user_id, driver_id);
  IF d IS NULL THEN RETURN; END IF;
  SELECT * INTO p FROM trip_driver_position(p_ride);
  IF NOT coalesce(p.simulated, false) THEN RETURN; END IF;
  -- The test driver sets off again by itself after half a minute at a stop.
  UPDATE ride_stops SET done_at = now() WHERE ride_id = p_ride AND state = 'ok' AND done_at IS NULL AND arrived_at < now() - interval '30 seconds';
  -- The date stays old: the phone itself still sends nothing.
  UPDATE user_locations SET latitude = p.lat, longitude = p.lng, heading = p.heading WHERE user_id = d;
END $function$;

CREATE OR REPLACE FUNCTION public.shared_trip(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE s trip_shares; r ride_requests; d profiles; pax profiles; loc user_locations; live boolean;
BEGIN
  IF p_token IS NULL OR length(p_token) < 32 THEN RETURN NULL; END IF;
  SELECT * INTO s FROM trip_shares WHERE token = p_token AND expires_at > now();
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO r FROM ride_requests WHERE id = s.ride_id;
  IF NOT FOUND OR (r.status IN ('completed', 'cancelled') AND coalesce(r.completed_at, r.created_at) < now() - interval '1 hour') THEN
    RETURN NULL;
  END IF;
  SELECT * INTO d FROM profiles WHERE id = r.driver_id;
  SELECT * INTO pax FROM profiles WHERE id = r.user_id;
  live := r.status IN ('accepted', 'arrived', 'in_progress');
  IF live THEN SELECT * INTO loc FROM user_locations WHERE user_id = r.driver_id; END IF;
  RETURN jsonb_build_object(
    'status', r.status,
    'passenger', split_part(coalesce(pax.full_name, ''), ' ', 1),
    'driver', CASE WHEN d.id IS NULL THEN NULL ELSE split_part(coalesce(d.full_name, ''), ' ', 1) END,
    'vehicle', coalesce(d.deluxe_vehicle, d.vehicle_type),
    'plate', d.vehicle_plate,
    'pickup', r.pickup, 'destination', r.destination,
    'pickup_lat', r.pickup_lat, 'pickup_lng', r.pickup_lng,
    'destination_lat', r.destination_lat, 'destination_lng', r.destination_lng,
    'stops', coalesce((SELECT jsonb_agg(jsonb_build_object('label', x.label, 'lat', x.lat, 'lng', x.lng, 'done', x.done_at IS NOT NULL) ORDER BY x.done_at NULLS LAST, x.seq) FROM ride_stops x WHERE x.ride_id = r.id AND x.state = 'ok'), '[]'::jsonb),
    'driver_lat', CASE WHEN live THEN loc.latitude END,
    'driver_lng', CASE WHEN live THEN loc.longitude END,
    'driver_heading', CASE WHEN live THEN loc.heading END,
    'position_at', CASE WHEN live THEN loc.updated_at END,
    'arrived_at', r.arrived_at, 'started_at', r.started_at, 'completed_at', r.completed_at);
END $function$;
DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['stops_setting(text,numeric)', 'next_stop_of(uuid)', 'stops_fit(ride_requests)', 'stop_price(ride_requests,float8,float8)', 'stop_check(uuid,float8,float8)', 'stop_agree(ride_requests,int,text)', 'stop_back(ride_requests,int)', 'stop_geofence()', 'stops_not_made()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f); EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['trip_stops(uuid)', 'trip_stop_price(uuid,float8,float8)', 'trip_stop_add(uuid,text,float8,float8,int)', 'trip_stop_act(uuid,text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f); EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f);
  END LOOP;
END $$;
