-- Border relay (prototype): one booking and one price for a trip to a neighbouring country, with a driver on
-- each side. No car crosses: driver 1 drives to the border post, the passenger crosses on foot with their own
-- papers, driver 2 drives on. Each half is an ordinary trip of ours (PIN, SOS, receipt, commission, tax); this
-- file holds them together: who may drive, the order, the time of the second half, a refusal at the border.
-- 'test' works on a test project only. 'open' needs a confirmed post and a licensed partner on the other side.

ALTER TABLE public.border_crossings ADD COLUMN IF NOT EXISTS relay text NOT NULL DEFAULT 'off';
ALTER TABLE public.border_crossings DROP CONSTRAINT IF EXISTS border_crossings_relay_check;
ALTER TABLE public.border_crossings ADD CONSTRAINT border_crossings_relay_check CHECK (relay IN ('off', 'test', 'open'));
ALTER TABLE public.border_crossings ADD COLUMN IF NOT EXISTS far_place text, ADD COLUMN IF NOT EXISTS far_lat float8, ADD COLUMN IF NOT EXISTS far_lng float8,
  ADD COLUMN IF NOT EXISTS near_meet text, ADD COLUMN IF NOT EXISTS far_meet text;

-- The village on the Gabonese side of Kyé-Ossi. Position to be confirmed on the spot before any real trip.
INSERT INTO public.cameroonian_locations (name, city, region, latitude, longitude, category, country_code) VALUES
  ('Meyo-Kyé border post', 'Meyo-Kyé', 'Gabon', 2.1580, 11.3560, 'abroad', 'GA') ON CONFLICT (name, city) DO NOTHING;
UPDATE public.border_crossings SET far_place = 'Meyo-Kyé border post, Meyo-Kyé', far_lat = 2.1580, far_lng = 11.3560 WHERE id = 'kye-ossi-bitam' AND far_place IS NULL;

CREATE TABLE IF NOT EXISTS public.relay_drivers (
  crossing_id text NOT NULL REFERENCES public.border_crossings(id) ON DELETE CASCADE,
  driver_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  side text NOT NULL CHECK (side IN ('near', 'far')),        -- near: Cameroon
  added_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (crossing_id, driver_id)                        -- one side only
);
CREATE INDEX IF NOT EXISTS relay_drivers_driver ON public.relay_drivers (driver_id);
CREATE INDEX IF NOT EXISTS relay_drivers_added ON public.relay_drivers (added_by);

CREATE TABLE IF NOT EXISTS public.border_relays (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  crossing_id text NOT NULL REFERENCES public.border_crossings(id),
  direction text NOT NULL CHECK (direction IN ('out', 'in')), -- out: leaves Cameroon
  leg1 uuid NOT NULL UNIQUE REFERENCES public.ride_requests(id) ON DELETE CASCADE,
  leg2 uuid NOT NULL UNIQUE REFERENCES public.ride_requests(id) ON DELETE CASCADE,
  back_ride uuid REFERENCES public.ride_requests(id) ON DELETE SET NULL,
  cross_min int NOT NULL,
  -- What the passenger says at the border. Everything else is read from the two trips.
  crossing_at timestamptz, refused_at timestamptz,
  travel_fee int NOT NULL DEFAULT 0,                          -- to driver 2, when the border said no
  notes jsonb NOT NULL DEFAULT '[]',                          -- the last ready-made messages: who, what, when
  come_at timestamptz, asked_at timestamptz, team_at timestamptz, lost_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS border_relays_user ON public.border_relays (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS border_relays_crossing ON public.border_relays (crossing_id);
CREATE INDEX IF NOT EXISTS border_relays_back ON public.border_relays (back_ride);
ALTER TABLE public.relay_drivers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.border_relays ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.relay_drivers, public.border_relays FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.relay_drivers, public.border_relays TO service_role;

CREATE OR REPLACE FUNCTION public.relay_setting(p_key text, p_default numeric) RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT (value ->> p_key)::numeric FROM app_settings WHERE key = 'border_relay'), p_default);
$$;
CREATE OR REPLACE FUNCTION public.is_test_project() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT value = 'true'::jsonb FROM app_settings WHERE key = 'demo_wallet_topups'), false);
$$;
-- 'open', 'test' or 'off' today.
CREATE OR REPLACE FUNCTION public.relay_state(b public.border_crossings) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN b.far_lat IS NULL OR b.status = 'closed' OR b.currency <> 'XAF' THEN 'off'
    WHEN b.relay = 'open' AND crossing_state(b.status, b.checked_at) = 'open' AND nullif(btrim(coalesce(b.partner, '')), '') IS NOT NULL THEN 'open'
    WHEN b.relay = 'test' AND is_test_project() THEN 'test' ELSE 'off' END;
$$;

-- Who may drive a half: a driver chosen by the team for that side; on the other side, one registered in that country.
CREATE OR REPLACE FUNCTION public.relay_driver_ok(p_ride uuid, p_driver uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT EXISTS (SELECT 1 FROM relay_drivers d JOIN profiles p ON p.id = d.driver_id JOIN border_crossings b ON b.id = d.crossing_id
      WHERE d.crossing_id = x.crossing_id AND d.driver_id = p_driver AND d.side = CASE WHEN (x.leg1 = p_ride) = (x.direction = 'out') THEN 'near' ELSE 'far' END
        AND (is_test_project() OR p.country_code = CASE d.side WHEN 'near' THEN b.near_country ELSE b.far_country END))
    FROM border_relays x WHERE p_ride IN (x.leg1, x.leg2)), true);
$$;
-- The same, for the person asking: used by the rule of the table, so nothing can be tried for someone else.
CREATE OR REPLACE FUNCTION public.relay_ride_for_me(p_ride uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT relay_driver_ok(p_ride, auth.uid());
$$;
DROP POLICY IF EXISTS "Halves of a border trip are for their drivers" ON public.ride_requests;
CREATE POLICY "Halves of a border trip are for their drivers" ON public.ride_requests AS RESTRICTIVE FOR SELECT TO authenticated
  USING (status <> 'searching' OR user_id = auth.uid() OR is_admin() OR relay_ride_for_me(id));

-- ------------------------------------------------------------------ price
CREATE OR REPLACE FUNCTION public.relay_leg(p_a_lat float8, p_a_lng float8, p_b_lat float8, p_b_lng float8) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE e record; far boolean; pr int;
BEGIN
  SELECT * INTO e FROM trip_estimate(p_a_lat, p_a_lng, p_b_lat, p_b_lng);
  far := e.distance_km > 60;
  pr := CASE WHEN far THEN (long_trip_price('intercity', e.distance_km, e.duration_min, 'one_way', 0, false) ->> 'total')::int ELSE (ceil(service_fare('private_driver', e.distance_km, e.duration_min) / 50.0) * 50)::int END;
  RETURN jsonb_build_object('km', e.distance_km, 'min', e.duration_min, 'fare', pr, 'service', CASE WHEN far THEN 'intercity' ELSE 'private_driver' END);
END $$;

-- The whole trip: null when no relay is offered between these two places.
CREATE OR REPLACE FUNCTION public.relay_quote(p_from_lat float8, p_from_lng float8, p_to_lat float8, p_to_lng float8) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE a text; z text; b border_crossings%ROWTYPE; out_ boolean; l record; one jsonb; two jsonb; best jsonb; t int;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  a := country_at(p_from_lat, p_from_lng); z := country_at(p_to_lat, p_to_lng);
  IF a IS NULL OR z IS NULL OR a = z THEN RETURN NULL; END IF;
  FOR b IN SELECT * FROM border_crossings c WHERE (c.near_country, c.far_country) IN ((a, z), (z, a)) AND relay_state(c) <> 'off' LOOP
    SELECT latitude, longitude INTO l FROM cameroonian_locations WHERE name || ', ' || city = b.place;
    CONTINUE WHEN l.latitude IS NULL;
    out_ := b.near_country = a;
    BEGIN
      one := CASE WHEN out_ THEN relay_leg(p_from_lat, p_from_lng, l.latitude, l.longitude) ELSE relay_leg(p_from_lat, p_from_lng, b.far_lat, b.far_lng) END;
      two := CASE WHEN out_ THEN relay_leg(b.far_lat, b.far_lng, p_to_lat, p_to_lng) ELSE relay_leg(l.latitude, l.longitude, p_to_lat, p_to_lng) END;
    EXCEPTION WHEN raise_exception THEN CONTINUE; END;   -- starts or ends at the post itself: an ordinary ride
    t := (one ->> 'fare')::int + (two ->> 'fare')::int;
    IF best IS NULL OR t < (best ->> 'total')::int THEN
      best := jsonb_build_object('crossing', b.id, 'direction', CASE WHEN out_ THEN 'out' ELSE 'in' END, 'state', relay_state(b), 'post', crossing_state(b.status, b.checked_at), 'far_name', b.far_name, 'far_town', b.far_town,
        'near_place', b.place, 'far_place', b.far_place, 'one', one, 'two', two, 'total', t, 'cross_min', relay_setting('cross_min', 45)::int, 'papers', b.papers, 'advisory', b.advisory,
        'back', (ceil((one ->> 'fare')::int * relay_setting('back_pct', 60) / 100 / 50) * 50)::int, 'travel', (ceil((two ->> 'fare')::int * relay_setting('travel_pct', 50) / 100 / 50) * 50)::int, 'stay_min', relay_setting('stay_min', 60)::int);
    END IF;
  END LOOP;
  RETURN best;
END $$;

-- ------------------------------------------------------------------ booking
-- The first half in cash or by wallet; the second is paid by wallet at once: driver 2 comes to the border for someone who is still far.
CREATE OR REPLACE FUNCTION public.relay_book(p_pickup text, p_from_lat float8, p_from_lng float8, p_destination text, p_to_lat float8, p_to_lng float8, p_when timestamptz, p_passengers int, p_luggage int, p_payment text, p_total int, p_papers boolean)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE q jsonb; me uuid := auth.uid(); b border_crossings%ROWTYPE; l record; r1 uuid := gen_random_uuid(); r2 uuid := gen_random_uuid(); rel uuid := gen_random_uuid(); t2 timestamptz; one jsonb; two jsonb; out_ boolean; cash boolean := p_payment = 'Cash'; d record; en boolean; post1 text; post2 text;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF (SELECT role FROM profiles WHERE id = me) IS DISTINCT FROM 'customer' OR is_isolated(me) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('relay:' || me::text, 0));
  IF p_payment IS NULL OR p_payment NOT IN ('Cash', 'MboaExpress Wallet') THEN RAISE EXCEPTION 'PAYMENT: choose cash or your wallet'; END IF;
  IF NOT coalesce(p_papers, false) THEN RAISE EXCEPTION 'PAPERS_FIRST: confirm that everyone has their papers'; END IF;
  IF length(btrim(coalesce(p_pickup, ''))) < 3 OR length(btrim(coalesce(p_destination, ''))) < 3 THEN RAISE EXCEPTION 'MISSING_ADDRESS'; END IF;
  IF coalesce(p_passengers, 0) NOT BETWEEN 1 AND 4 THEN RAISE EXCEPTION 'TOO_MANY_PASSENGERS'; END IF;
  IF coalesce(p_luggage, 0) NOT BETWEEN 0 AND 10 THEN RAISE EXCEPTION 'INVALID_LUGGAGE'; END IF;
  IF p_when IS NULL OR p_when > now() + interval '30 days' THEN RAISE EXCEPTION 'INVALID_TIME'; END IF;
  q := relay_quote(p_from_lat, p_from_lng, p_to_lat, p_to_lng);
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
END $$;

-- Tells the drivers of that side that a half is free.
CREATE OR REPLACE FUNCTION public.relay_call_drivers(p_ride uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests%ROWTYPE; d record; en boolean;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND status = 'searching' AND driver_id IS NULL;
  IF r.id IS NULL THEN RETURN; END IF;
  FOR d IN SELECT x.driver_id FROM border_relays b JOIN relay_drivers x ON x.crossing_id = b.crossing_id WHERE p_ride IN (b.leg1, b.leg2) AND job_driver_ok('ride', p_ride, x.driver_id) AND NOT is_isolated(x.driver_id) LOOP
    en := user_is_english(d.driver_id);
    PERFORM push_notify(d.driver_id, CASE WHEN en THEN 'Border trip: ' ELSE 'Course frontière : ' END || trip_when(r.scheduled_time, en), split_part(r.pickup, ',', 1) || ' → ' || split_part(r.destination, ',', 1) || ' · ' || r.fare || ' FCFA', '/?open=home', 'relay-' || left(p_ride::text, 8), 180);
  END LOOP;
END $$;

-- ------------------------------------------------------------------ the order of things
CREATE OR REPLACE FUNCTION public.guard_relay_ride() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE x border_relays%ROWTYPE;
BEGIN
  SELECT * INTO x FROM border_relays WHERE NEW.id IN (leg1, leg2);
  IF x.id IS NULL THEN RETURN NEW; END IF;
  IF NEW.driver_id IS NOT NULL AND NEW.driver_id IS DISTINCT FROM OLD.driver_id AND NOT relay_driver_ok(NEW.id, NEW.driver_id) THEN
    RAISE EXCEPTION 'NOT_SUITABLE: this half of the trip is for the drivers of that side of the border' USING ERRCODE = '42501'; END IF;
  -- At the border the way out is relay_refused: driver 2 may have come for nothing.
  IF NEW.status = 'cancelled' AND NEW.id = x.leg2 AND x.refused_at IS NULL AND auth.uid() = NEW.user_id AND EXISTS (SELECT 1 FROM ride_requests WHERE id = x.leg1 AND status = 'completed') THEN
    RAISE EXCEPTION 'RELAY_STOP: use "I cannot go on" on the page of the border trip'; END IF;
  IF NEW.status = 'in_progress' AND OLD.status <> 'in_progress' THEN
    -- Nobody leaves for the border before someone is there on the other side.
    IF NEW.id = x.leg1 AND NOT EXISTS (SELECT 1 FROM ride_requests WHERE id = x.leg2 AND driver_id IS NOT NULL AND status IN ('accepted', 'arrived')) THEN
      RAISE EXCEPTION 'RELAY_WAIT: the driver on the other side is not confirmed yet'; END IF;
    IF NEW.id = x.leg2 AND (x.refused_at IS NOT NULL OR NOT EXISTS (SELECT 1 FROM ride_requests WHERE id = x.leg1 AND status = 'completed')) THEN
      RAISE EXCEPTION 'RELAY_ORDER: your passenger has not finished the first half yet'; END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS b_guard_relay_ride ON public.ride_requests;
CREATE TRIGGER b_guard_relay_ride BEFORE UPDATE OF status, driver_id ON public.ride_requests FOR EACH ROW EXECUTE FUNCTION public.guard_relay_ride();

CREATE OR REPLACE FUNCTION public.relay_on_ride() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE x border_relays%ROWTYPE; o ride_requests%ROWTYPE; en boolean; tag text;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NULL; END IF;
  SELECT * INTO x FROM border_relays WHERE NEW.id IN (leg1, leg2);
  IF x.id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO o FROM ride_requests WHERE id = CASE WHEN NEW.id = x.leg1 THEN x.leg2 ELSE x.leg1 END;
  tag := 'relay-' || left(x.id::text, 8);
  -- One half alone makes no sense before the road: both are cancelled, each with its own refund.
  IF NEW.status = 'cancelled' AND o.status IN ('searching', 'pending', 'accepted', 'arrived') AND x.refused_at IS NULL THEN
    UPDATE ride_requests SET status = 'cancelled', cancellation_reason = NEW.cancellation_reason WHERE id = o.id;
    RETURN NULL;
  END IF;
  BEGIN
    IF NEW.status = 'accepted' AND OLD.status = 'searching' AND o.driver_id IS NOT NULL THEN
      UPDATE border_relays SET lost_at = NULL, team_at = NULL WHERE id = x.id;
      en := user_is_english(x.user_id);
      PERFORM push_notify(x.user_id, CASE WHEN en THEN 'Your two drivers are confirmed' ELSE 'Vos deux chauffeurs sont confirmés' END, CASE WHEN en THEN 'One on each side of the border. Prepare your papers.' ELSE 'Un de chaque côté de la frontière. Préparez vos papiers.' END, '/?open=journey', tag, 720);
    ELSIF NEW.status = 'searching' AND OLD.status IN ('accepted', 'arrived') THEN
      UPDATE border_relays SET lost_at = now(), come_at = CASE WHEN NEW.id = x.leg2 THEN NULL ELSE come_at END WHERE id = x.id;
      PERFORM relay_call_drivers(NEW.id);
      en := user_is_english(x.user_id);
      PERFORM push_notify(x.user_id, CASE WHEN en THEN 'We are replacing a driver' ELSE 'Nous remplaçons un chauffeur' END, CASE WHEN en THEN 'The other drivers of that side have been asked. We tell you as soon as one accepts.' ELSE 'Les autres chauffeurs de ce côté sont prévenus. Nous vous disons dès que l’un accepte.' END, '/?open=journey', tag, 120);
      IF o.status IN ('in_progress', 'completed') THEN PERFORM relay_tell_team(x.id, 'the passenger is on the road and the second driver gave the trip back'); END IF;
    ELSIF NEW.id = x.leg1 AND NEW.status = 'completed' AND o.driver_id IS NOT NULL THEN
      en := user_is_english(o.driver_id);
      PERFORM push_notify(o.driver_id, CASE WHEN en THEN 'Your passenger is at the border' ELSE 'Votre passager est à la frontière' END, CASE WHEN en THEN 'Be at the meeting point. Waiting is counted only after the crossing.' ELSE 'Soyez au point de rencontre. L’attente ne compte qu’après le passage.' END, '/?open=navigation', tag, 120);
    ELSIF NEW.id = x.leg2 AND NEW.status = 'in_progress' AND o.driver_id IS NOT NULL THEN
      en := user_is_english(o.driver_id);
      PERFORM push_notify(o.driver_id, CASE WHEN en THEN 'Your passenger has crossed' ELSE 'Votre passager a traversé' END, CASE WHEN en THEN 'They are with the second driver. You can go, thank you.' ELSE 'Il est avec le deuxième chauffeur. Vous pouvez partir, merci.' END, '/?open=home', tag, 60);
    END IF;
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'relay message %: %', x.id, SQLERRM; END;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS zz_relay_on_ride ON public.ride_requests;
CREATE TRIGGER zz_relay_on_ride AFTER UPDATE OF status ON public.ride_requests FOR EACH ROW EXECUTE FUNCTION public.relay_on_ride();

CREATE OR REPLACE FUNCTION public.relay_tell_team(p_relay uuid, p_why text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record;
BEGIN
  UPDATE border_relays SET team_at = now() WHERE id = p_relay AND team_at IS NULL;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM siem_log('admin_action', 'high', NULL, 'Border trip: ' || p_why, jsonb_build_object('relay', p_relay), 'detector', 'relay:' || p_relay, 'Call the passenger and the two drivers.');
  FOR r IN SELECT id FROM profiles WHERE role = 'admin' LOOP PERFORM push_notify(r.id, 'Border trip needs you', p_why, '/?open=arules', 'relay-' || left(p_relay::text, 8), 120); END LOOP;
END $$;

-- ------------------------------------------------------------------ at the border
-- "I am crossing now".
CREATE OR REPLACE FUNCTION public.relay_crossing(p_relay uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE x border_relays%ROWTYPE; o ride_requests%ROWTYPE; en boolean;
BEGIN
  SELECT * INTO x FROM border_relays WHERE id = p_relay AND user_id = auth.uid() FOR UPDATE;
  IF x.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = '42501'; END IF;
  IF x.crossing_at IS NOT NULL THEN RETURN; END IF;
  SELECT * INTO o FROM ride_requests WHERE id = x.leg2;
  IF x.refused_at IS NOT NULL OR o.status NOT IN ('searching', 'accepted', 'arrived') OR NOT EXISTS (SELECT 1 FROM ride_requests WHERE id = x.leg1 AND status = 'completed') THEN RAISE EXCEPTION 'RELAY_ORDER: finish the first half first'; END IF;
  UPDATE border_relays SET crossing_at = now() WHERE id = x.id;
  UPDATE ride_requests SET scheduled_time = now() WHERE id = x.leg2;   -- from here it is the current trip of both
  IF o.driver_id IS NOT NULL THEN
    en := user_is_english(o.driver_id);
    PERFORM push_notify(o.driver_id, CASE WHEN en THEN 'Your passenger is crossing now' ELSE 'Votre passager traverse maintenant' END, CASE WHEN en THEN 'Ask for the PIN when you meet.' ELSE 'Demandez le code PIN à la rencontre.' END, '/?open=navigation', 'relay-' || left(x.id::text, 8), 120);
    PERFORM call_function('push-send');
  END IF;
END $$;

-- "They did not let me through". The second half is given back, less the travel of a driver who was seen there.
CREATE OR REPLACE FUNCTION public.relay_refused(p_relay uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE x border_relays%ROWTYPE; o ride_requests%ROWTYPE; a ride_requests%ROWTYPE; f int := 0; en boolean; ref text; w uuid;
BEGIN
  SELECT * INTO x FROM border_relays WHERE id = p_relay AND user_id = auth.uid() FOR UPDATE;
  IF x.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = '42501'; END IF;
  IF x.refused_at IS NOT NULL THEN RETURN jsonb_build_object('fee', x.travel_fee); END IF;
  SELECT * INTO a FROM ride_requests WHERE id = x.leg1; SELECT * INTO o FROM ride_requests WHERE id = x.leg2 FOR UPDATE;
  IF a.status <> 'completed' OR o.status NOT IN ('searching', 'accepted', 'arrived') THEN RAISE EXCEPTION 'RELAY_ORDER: finish the first half first'; END IF;
  IF o.status = 'arrived' AND seen_at_pickup(o) AND NOT is_isolated(o.driver_id) THEN f := (ceil(o.fare * relay_setting('travel_pct', 50) / 100 / 50) * 50)::int; END IF;
  UPDATE border_relays SET refused_at = now(), travel_fee = f WHERE id = x.id;
  UPDATE ride_requests SET status = 'cancelled', cancellation_reason = 'Refused at the border' WHERE id = x.leg2;   -- the refund follows
  IF f > 0 THEN
    UPDATE profiles SET wallet_balance = wallet_balance - f WHERE id = x.user_id AND wallet_balance >= f;
    IF FOUND THEN
      ref := upper(substr(replace(x.id::text, '-', ''), 1, 12));
      INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description, ride_id) VALUES (x.user_id, 'debit', 'No-show fee', f, 'completed', 'RLP-' || ref, 'Border refused: travel of the second driver', x.leg2);
      UPDATE profiles SET wallet_balance = coalesce(wallet_balance, 0) + f WHERE id = o.driver_id;
      INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description, ride_id) VALUES (o.driver_id, 'credit', 'No-show fee', f, 'completed', 'RLD-' || ref, 'Border refused: your travel', x.leg2);
    ELSE f := 0; UPDATE border_relays SET travel_fee = 0 WHERE id = x.id; END IF;
  END IF;
  FOREACH w IN ARRAY ARRAY[a.driver_id, o.driver_id] LOOP
    CONTINUE WHEN w IS NULL;
    en := user_is_english(w);
    PERFORM push_notify(w, CASE WHEN en THEN 'The border said no' ELSE 'Passage refusé à la frontière' END, CASE WHEN w = a.driver_id THEN CASE WHEN en THEN 'Stay near: your passenger may ask you to drive back.' ELSE 'Restez près : votre passager peut vous demander le retour.' END
      ELSE CASE WHEN en THEN 'The second half is cancelled.' ELSE 'La deuxième partie est annulée.' END || CASE WHEN f > 0 THEN CASE WHEN en THEN ' For your travel: ' ELSE ' Pour votre déplacement : ' END || f || ' FCFA.' ELSE '' END END, '/?open=home', 'relay-' || left(x.id::text, 8), 60);
  END LOOP;
  PERFORM call_function('push-send');
  RETURN jsonb_build_object('fee', f);
END $$;

-- The way back with driver 1, who agreed to stay for a while. Later, or if he is busy, any suitable driver.
CREATE OR REPLACE FUNCTION public.relay_back(p_relay uuid, p_payment text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE x border_relays%ROWTYPE; a ride_requests%ROWTYPE; r uuid; f int; d profiles%ROWTYPE; en boolean;
BEGIN
  SELECT * INTO x FROM border_relays WHERE id = p_relay AND user_id = auth.uid() FOR UPDATE;
  IF x.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = '42501'; END IF;
  IF x.refused_at IS NULL OR x.refused_at < now() - interval '6 hours' THEN RAISE EXCEPTION 'RELAY_ORDER: this is for a refusal at the border'; END IF;
  IF p_payment IS NULL OR p_payment NOT IN ('Cash', 'MboaExpress Wallet') THEN RAISE EXCEPTION 'PAYMENT: choose cash or your wallet'; END IF;
  IF x.back_ride IS NOT NULL AND EXISTS (SELECT 1 FROM ride_requests WHERE id = x.back_ride AND status <> 'cancelled') THEN RETURN x.back_ride; END IF;
  SELECT * INTO a FROM ride_requests WHERE id = x.leg1;
  f := (ceil(a.fare * relay_setting('back_pct', 60) / 100 / 50) * 50)::int;
  INSERT INTO ride_requests (pickup, destination, pickup_lat, pickup_lng, destination_lat, destination_lng, vehicle_type, service_type, payment_method, payment_status, fare, status, user_id, passenger_count, luggage_count, trip_type, intercity_mode, private_driver_scope, driver_service_option, long_trip)
  VALUES (a.destination, a.pickup, a.destination_lat, a.destination_lng, a.pickup_lat, a.pickup_lng, a.vehicle_type, a.service_type, p_payment, CASE WHEN p_payment = 'Cash' THEN 'pay_on_arrival' ELSE 'pending' END, f, 'searching', a.user_id, a.passenger_count, a.luggage_count, 'one_way', a.intercity_mode, a.private_driver_scope, a.driver_service_option, a.long_trip) RETURNING id INTO r;
  UPDATE border_relays SET back_ride = r WHERE id = x.id;
  IF p_payment <> 'Cash' THEN PERFORM wallet_charge_ride(a.user_id, r, f, 'Way back from the border'); END IF;
  SELECT * INTO d FROM profiles WHERE id = a.driver_id;
  IF a.completed_at > now() - make_interval(mins => relay_setting('stay_min', 60)::int) AND NOT courier_busy(d.id) AND NOT is_isolated(d.id) AND d.provider_status IN ('approved', 'active') THEN
    -- He brought these people here: the commission he owes on the first half in cash does not stop him.
    UPDATE ride_requests SET driver_id = d.id, driver_name = d.full_name, status = 'accepted' WHERE id = r;
    en := user_is_english(d.id);
    PERFORM push_notify(d.id, CASE WHEN en THEN 'Drive your passenger back' ELSE 'Ramenez votre passager' END, split_part(a.destination, ',', 1) || ' → ' || split_part(a.pickup, ',', 1) || ' · ' || f || ' FCFA', '/?open=navigation', 'relay-' || left(x.id::text, 8), 60);
    PERFORM call_function('push-send');
  END IF;
  RETURN r;
END $$;

-- Ready-made messages between the three: no free text, no phone number.
CREATE OR REPLACE FUNCTION public.relay_say(p_relay uuid, p_what text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE x border_relays%ROWTYPE; d1 uuid; d2 uuid; who text; w uuid; en boolean; t_en text; t_fr text;
BEGIN
  SELECT b.* INTO x FROM border_relays b JOIN ride_requests a ON a.id = b.leg1 JOIN ride_requests z ON z.id = b.leg2 WHERE b.id = p_relay AND auth.uid() IN (b.user_id, a.driver_id, z.driver_id) FOR UPDATE OF b;
  IF x.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = '42501'; END IF;
  IF p_what IS NULL OR p_what NOT IN ('late', 'control', 'here', 'queue') THEN RAISE EXCEPTION 'MESSAGE: choose one of the messages'; END IF;
  SELECT driver_id INTO d1 FROM ride_requests WHERE id = x.leg1; SELECT driver_id INTO d2 FROM ride_requests WHERE id = x.leg2;
  IF EXISTS (SELECT 1 FROM ride_requests WHERE id = x.leg2 AND status IN ('completed', 'cancelled')) THEN RAISE EXCEPTION 'RELAY_ORDER: this trip is over'; END IF;
  who := CASE auth.uid() WHEN x.user_id THEN 'passenger' WHEN d1 THEN 'one' ELSE 'two' END;
  -- The same message twice in five minutes says nothing new.
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(x.notes) n WHERE n ->> 'who' = who AND n ->> 'what' = p_what AND (n ->> 'at')::timestamptz > now() - interval '5 minutes') THEN RETURN; END IF;
  IF (SELECT count(*) FROM jsonb_array_elements(x.notes) n WHERE n ->> 'who' = who AND (n ->> 'at')::timestamptz > now() - interval '10 minutes') >= 4 THEN RAISE EXCEPTION 'TOO_MANY: wait a few minutes'; END IF;
  UPDATE border_relays SET notes = (SELECT coalesce(jsonb_agg(n ORDER BY n ->> 'at'), '[]') FROM (SELECT n FROM jsonb_array_elements(x.notes || jsonb_build_object('who', who, 'what', p_what, 'at', now())) n ORDER BY n ->> 'at' DESC LIMIT 12) t) WHERE id = x.id;
  t_en := CASE p_what WHEN 'late' THEN '30 minutes late' WHEN 'control' THEN 'Stopped at a control' WHEN 'here' THEN 'At the meeting point' ELSE 'Long queue at the border' END;
  t_fr := CASE p_what WHEN 'late' THEN '30 minutes de retard' WHEN 'control' THEN 'Arrêt à un contrôle' WHEN 'here' THEN 'Au point de rencontre' ELSE 'Longue file à la frontière' END;
  FOREACH w IN ARRAY ARRAY[x.user_id, d1, d2] LOOP
    CONTINUE WHEN w IS NULL OR w = auth.uid();
    en := user_is_english(w);
    PERFORM push_notify(w, CASE WHEN en THEN t_en ELSE t_fr END, CASE WHEN en THEN CASE who WHEN 'passenger' THEN 'From your passenger' WHEN 'one' THEN 'From the first driver' ELSE 'From the second driver' END ELSE CASE who WHEN 'passenger' THEN 'De votre passager' WHEN 'one' THEN 'Du premier chauffeur' ELSE 'Du deuxième chauffeur' END END,
      CASE WHEN w = x.user_id THEN '/?open=journey' ELSE '/?open=navigation' END, 'relay-' || left(x.id::text, 8), 60);
  END LOOP;
  PERFORM call_function('push-send');
END $$;

-- ------------------------------------------------------------------ what each one sees
CREATE OR REPLACE FUNCTION public.my_relay() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE x border_relays%ROWTYPE; a ride_requests%ROWTYPE; z ride_requests%ROWTYPE; b border_crossings%ROWTYPE; me text; st text; bk ride_requests%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NULL; END IF;
  SELECT r.* INTO x FROM border_relays r JOIN ride_requests p ON p.id = r.leg1 JOIN ride_requests q ON q.id = r.leg2 LEFT JOIN ride_requests k ON k.id = r.back_ride
   WHERE auth.uid() IN (r.user_id, p.driver_id, q.driver_id) AND r.created_at > now() - interval '45 days' AND q.status <> 'completed'
     AND ((r.refused_at IS NULL AND q.status <> 'cancelled') OR (r.refused_at > now() - interval '6 hours' AND (k.id IS NULL OR k.status = 'cancelled') AND auth.uid() = r.user_id))
     -- Driver 1 is free when the passenger is with driver 2, or after the time he agreed to stay.
     AND (auth.uid() IS DISTINCT FROM p.driver_id OR p.status <> 'completed' OR (q.status <> 'in_progress' AND p.completed_at > now() - make_interval(mins => relay_setting('stay_min', 60)::int)))
   ORDER BY p.scheduled_time LIMIT 1;
  IF x.id IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO a FROM ride_requests WHERE id = x.leg1; SELECT * INTO z FROM ride_requests WHERE id = x.leg2; SELECT * INTO b FROM border_crossings WHERE id = x.crossing_id;
  me := CASE auth.uid() WHEN x.user_id THEN 'passenger' WHEN a.driver_id THEN 'one' ELSE 'two' END;
  st := CASE WHEN x.refused_at IS NOT NULL THEN 'refused' WHEN z.status = 'in_progress' THEN 'riding' WHEN x.crossing_at IS NOT NULL THEN 'crossing' WHEN a.status = 'completed' THEN 'at_post' WHEN a.status = 'in_progress' THEN 'to_border'
    WHEN a.driver_id IS NOT NULL AND z.driver_id IS NOT NULL THEN 'ready' ELSE 'seeking' END;
  RETURN jsonb_build_object('id', x.id, 'me', me, 'step', st, 'test', relay_state(b) = 'test', 'direction', x.direction, 'leg1', x.leg1, 'leg2', x.leg2, 'from', a.pickup, 'post1', a.destination, 'post2', z.pickup, 'to', z.destination,
      'leave', a.scheduled_time, 'meet', z.scheduled_time, 'cross_min', x.cross_min, 'crossing_at', x.crossing_at, 'lost', x.lost_at IS NOT NULL, 'papers', b.papers, 'advisory', b.advisory, 'notes', x.notes,
      'meet1', CASE WHEN x.direction = 'out' THEN b.near_meet ELSE b.far_meet END, 'meet2', CASE WHEN x.direction = 'out' THEN b.far_meet ELSE b.near_meet END, 'stay_min', relay_setting('stay_min', 60)::int, 'two_there', z.status = 'arrived',
      'one', (SELECT jsonb_build_object('id', p.id, 'name', split_part(coalesce(p.full_name, ''), ' ', 1), 'plate', p.vehicle_plate, 'vehicle', p.vehicle_type) FROM profiles p WHERE p.id = a.driver_id),
      'two', (SELECT jsonb_build_object('id', p.id, 'name', split_part(coalesce(p.full_name, ''), ' ', 1), 'plate', p.vehicle_plate, 'vehicle', p.vehicle_type) FROM profiles p WHERE p.id = z.driver_id))
    -- Prices, code and fee: the passenger's own. A driver sees the price of his half on his trip.
    || CASE WHEN me = 'passenger' THEN jsonb_build_object('total', a.fare + z.fare, 'cash', CASE WHEN a.payment_method ILIKE 'cash%' THEN a.fare ELSE 0 END, 'pin', CASE WHEN a.status = 'completed' THEN (SELECT pin FROM ride_pins WHERE ride_id = z.id) END,
        'fee', x.travel_fee, 'back', (ceil(a.fare * relay_setting('back_pct', 60) / 100 / 50) * 50)::int, 'travel', (ceil(z.fare * relay_setting('travel_pct', 50) / 100 / 50) * 50)::int) ELSE '{}'::jsonb END;
END $$;

-- ------------------------------------------------------------------ every minute
CREATE OR REPLACE FUNCTION public.relay_sweep() RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; l user_locations%ROWTYPE; m int; t timestamptz; n int := 0; en boolean;
BEGIN
  -- The second half follows the first: driver 2 is told when to be there from where driver 1 really is.
  FOR r IN SELECT x.id, x.leg2, x.cross_min, x.come_at, a.driver_id AS d1, a.destination_lat, a.destination_lng, z.driver_id AS d2, z.scheduled_time AS meet, z.pickup FROM border_relays x JOIN ride_requests a ON a.id = x.leg1 JOIN ride_requests z ON z.id = x.leg2
            WHERE a.status = 'in_progress' AND z.status IN ('searching', 'accepted', 'arrived') LOOP
    BEGIN
      SELECT * INTO l FROM user_locations WHERE user_id = r.d1 AND updated_at > now() - interval '15 minutes';
      IF l.user_id IS NOT NULL THEN
        m := ceil(distance_km(l.latitude::float8, l.longitude::float8, r.destination_lat, r.destination_lng) * 1.35)::int;   -- 60 km an hour: a minute for each km
        t := now() + make_interval(mins => m + r.cross_min);
        IF abs(extract(epoch FROM t - r.meet)) > 900 THEN UPDATE ride_requests SET scheduled_time = t WHERE id = r.leg2; r.meet := t; n := n + 1; END IF;
      ELSE m := greatest(0, ceil(extract(epoch FROM r.meet - now()) / 60) - r.cross_min)::int; END IF;
      IF r.come_at IS NULL AND r.d2 IS NOT NULL AND m <= relay_setting('call_min', 45) THEN
        UPDATE border_relays SET come_at = now() WHERE id = r.id;
        en := user_is_english(r.d2);
        PERFORM push_notify(r.d2, CASE WHEN en THEN 'Go to the border' ELSE 'Allez à la frontière' END, CASE WHEN en THEN 'Your passenger reaches the post in about ' ELSE 'Votre passager arrive au poste dans environ ' END || greatest(m, 5) || ' min. ' || split_part(r.pickup, ',', 1), '/?open=navigation', 'relay-' || left(r.id::text, 8), 60);
        n := n + 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'relay %: %', r.id, SQLERRM; END;
  END LOOP;
  -- Nobody is left alone at a border: the passenger is asked, then the team is told.
  FOR r IN SELECT x.id, x.user_id, x.asked_at, x.crossing_at, x.cross_min FROM border_relays x JOIN ride_requests z ON z.id = x.leg2 JOIN ride_requests a ON a.id = x.leg1
            WHERE x.refused_at IS NULL AND x.team_at IS NULL AND a.status = 'completed' AND z.status IN ('searching', 'accepted', 'arrived') AND coalesce(x.crossing_at, a.completed_at) < now() - make_interval(mins => x.cross_min * 2) LOOP
    IF r.asked_at IS NULL THEN
      UPDATE border_relays SET asked_at = now() WHERE id = r.id;
      en := user_is_english(r.user_id);
      PERFORM push_notify(r.user_id, CASE WHEN en THEN 'Is everything all right at the border?' ELSE 'Tout va bien à la frontière ?' END, CASE WHEN en THEN 'Open the app: crossed, still waiting, or refused.' ELSE 'Ouvrez l’application : passé, en attente ou refusé.' END, '/?open=journey', 'relay-' || left(r.id::text, 8), 60);
      n := n + 1;
    ELSIF r.asked_at < now() - interval '30 minutes' THEN PERFORM relay_tell_team(r.id, 'no news of a passenger at the border for more than two hours'); n := n + 1; END IF;
  END LOOP;
  -- Two hours before, still a driver missing.
  FOR r IN SELECT x.id FROM border_relays x JOIN ride_requests a ON a.id = x.leg1 JOIN ride_requests z ON z.id = x.leg2 WHERE x.team_at IS NULL AND a.status IN ('searching', 'accepted', 'arrived') AND 'searching' IN (a.status, z.status) AND a.scheduled_time BETWEEN now() - interval '6 hours' AND now() + interval '2 hours' AND x.created_at < now() - interval '15 minutes' LOOP
    PERFORM relay_tell_team(r.id, 'a driver is still missing less than two hours before the departure'); n := n + 1;
  END LOOP;
  IF n > 0 THEN PERFORM call_function('push-send'); END IF;
  RETURN n;
END $$;

-- ------------------------------------------------------------------ the team
CREATE OR REPLACE FUNCTION public.admin_relays() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object('test_project', is_test_project(),
    'crossings', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'near', b.place, 'far', b.far_place, 'far_name', b.far_name, 'far_country', b.far_country, 'relay', b.relay, 'state', relay_state(b), 'post', crossing_state(b.status, b.checked_at), 'partner', b.partner, 'near_meet', b.near_meet, 'far_meet', b.far_meet,
        'drivers', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'side', d.side, 'country', p.country_code) ORDER BY d.side DESC, p.full_name), '[]') FROM relay_drivers d JOIN profiles p ON p.id = d.driver_id WHERE d.crossing_id = b.id)) ORDER BY b.id), '[]') FROM border_crossings b WHERE b.far_lat IS NOT NULL),
    'choice', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'country', p.country_code, 'city', p.city) ORDER BY p.full_name), '[]') FROM (SELECT * FROM profiles WHERE role IN ('driver', 'owner') AND provider_status IN ('approved', 'active') AND vehicle_kind(vehicle_type) = 'car' ORDER BY full_name LIMIT 300) p),
    'trips', (SELECT coalesce(jsonb_agg(t.j ORDER BY t.at DESC), '[]') FROM (SELECT x.created_at AS at, jsonb_build_object('id', x.id, 'from', split_part(a.pickup, ',', 1), 'to', split_part(z.destination, ',', 1), 'leave', a.scheduled_time, 'one', a.status, 'two', z.status, 'name1', a.driver_name, 'name2', z.driver_name,
        'crossing', x.crossing_at, 'refused', x.refused_at, 'alert', x.team_at) AS j FROM border_relays x JOIN ride_requests a ON a.id = x.leg1 JOIN ride_requests z ON z.id = x.leg2 ORDER BY x.created_at DESC LIMIT 20) t));
END $$;
CREATE OR REPLACE FUNCTION public.admin_relay_set(p_crossing text, p_mode text, p_near_meet text, p_far_meet text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE b border_crossings%ROWTYPE;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO b FROM border_crossings WHERE id = p_crossing AND far_lat IS NOT NULL;
  IF b.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND: this crossing does not exist'; END IF;
  IF p_mode IS NULL OR p_mode NOT IN ('off', 'test', 'open') THEN RAISE EXCEPTION 'STATUS: choose off, test or open'; END IF;
  IF p_mode = 'test' AND NOT is_test_project() THEN RAISE EXCEPTION 'STATUS: the test mode is for the test project only'; END IF;
  IF p_mode = 'open' THEN
    IF crossing_state(b.status, b.checked_at) <> 'open' THEN RAISE EXCEPTION 'POST: confirm first that the border post is open'; END IF;
    IF nullif(btrim(coalesce(b.partner, '')), '') IS NULL THEN RAISE EXCEPTION 'PARTNER: write the licensed partner on the other side first'; END IF;
    IF nullif(btrim(coalesce(p_near_meet, '')), '') IS NULL OR nullif(btrim(coalesce(p_far_meet, '')), '') IS NULL THEN RAISE EXCEPTION 'MEETING: write both meeting points first'; END IF;
    IF (SELECT count(DISTINCT side) FROM relay_drivers WHERE crossing_id = p_crossing) < 2 THEN RAISE EXCEPTION 'DRIVERS: choose at least one driver on each side'; END IF;
  END IF;
  UPDATE border_crossings SET relay = p_mode, near_meet = left(nullif(btrim(p_near_meet), ''), 160), far_meet = left(nullif(btrim(p_far_meet), ''), 160) WHERE id = p_crossing;
  PERFORM siem_log('admin_action', 'medium', auth.uid(), 'Border relay ' || p_crossing || ' set to ' || p_mode, '{}'::jsonb, 'audit');
END $$;
-- p_side null: taken off.
CREATE OR REPLACE FUNCTION public.admin_relay_driver(p_crossing text, p_driver uuid, p_side text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE b border_crossings%ROWTYPE; p profiles%ROWTYPE;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF p_side IS NULL THEN DELETE FROM relay_drivers WHERE crossing_id = p_crossing AND driver_id = p_driver; RETURN; END IF;
  IF p_side NOT IN ('near', 'far') THEN RAISE EXCEPTION 'SIDE: choose a side'; END IF;
  SELECT * INTO b FROM border_crossings WHERE id = p_crossing; SELECT * INTO p FROM profiles WHERE id = p_driver AND role IN ('driver', 'owner') AND provider_status IN ('approved', 'active');
  IF b.id IS NULL OR p.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND: choose an approved driver'; END IF;
  IF NOT is_test_project() AND p.country_code IS DISTINCT FROM (CASE p_side WHEN 'near' THEN b.near_country ELSE b.far_country END) THEN RAISE EXCEPTION 'COUNTRY: this driver is approved in another country'; END IF;
  INSERT INTO relay_drivers (crossing_id, driver_id, side, added_by) VALUES (p_crossing, p_driver, p_side, auth.uid()) ON CONFLICT (crossing_id, driver_id) DO UPDATE SET side = EXCLUDED.side, added_by = EXCLUDED.added_by, added_at = now();
  PERFORM siem_log('admin_action', 'low', auth.uid(), 'Border relay driver on ' || p_crossing, jsonb_build_object('driver', p_driver, 'side', p_side), 'audit');
END $$;

-- ------------------------------------------------------------------ older functions that must know
CREATE OR REPLACE FUNCTION public.job_driver_ok(p_kind text, p_job uuid, p_driver uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT CASE p_kind
    WHEN 'ride' THEN EXISTS (SELECT 1 FROM ride_requests r JOIN profiles p ON p.id = p_driver LEFT JOIN airports a ON a.id = r.airport_id
      WHERE r.id = p_job AND r.status = 'searching' AND r.driver_id IS NULL AND r.user_id IS DISTINCT FROM p_driver
        AND public.care_driver_ok(r.id, p_driver) AND public.relay_driver_ok(r.id, p_driver)
        AND NOT (coalesce(r.payment_method, 'Cash') ILIKE 'cash%' AND public.cash_blocked(p_driver))
        AND public.driver_takes(p_driver, r.service_type, r.vehicle_type, r.delivery_vehicle, r.moto_pro, r.luggage_count, r.passenger_count)
        AND (a.region IS NULL OR p.region IS NULL OR a.region = p.region)
        AND NOT EXISTS (SELECT 1 FROM provider_services s WHERE s.provider_id = p_driver AND s.service_type = coalesce(r.service_type, 'standard') AND NOT (s.is_active AND s.eligibility_status = 'eligible')))
    ELSE EXISTS (SELECT 1 FROM parcel_shipments s JOIN profiles p ON p.id = p_driver
      WHERE s.id = p_job AND s.status = 'ready' AND s.delivery_mode = 'home' AND s.courier_id IS NULL
        AND s.recipient_user_id IS DISTINCT FROM p_driver AND public.errand_driver_ok('vendor', p_driver)
        AND public.courier_zone(p_driver, NULL, NULL, s.lat, s.lng) IS NULL
        -- A moto takes two pieces and 20 kg at most.
        AND (public.vehicle_kind(p.vehicle_type) = 'car' OR (coalesce(s.weight_kg, 1) <= 20 AND coalesce(s.pieces, 1) <= 2))) END;
$function$;

-- At a border the driver's waiting starts when the time to cross is over, not when he arrives.
CREATE OR REPLACE FUNCTION public.wait_start(r ride_requests)
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT greatest((SELECT coalesce(x.crossing_at, now()) + make_interval(mins => x.cross_min) FROM border_relays x WHERE x.leg2 = r.id), r.arrived_at, coalesce(r.scheduled_time, r.arrived_at), CASE WHEN r.airport_direction = 'pickup' THEN coalesce(r.flight_time, r.arrived_at) ELSE r.arrived_at END);
$function$;

CREATE OR REPLACE FUNCTION public.no_show_settle()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE proof boolean; by_passenger boolean := auth.uid() = NEW.user_id OR (auth.uid() IS NULL AND coalesce(current_setting('mboa.cancel_by', true), '') = 'passenger'); c jsonb; k text; paid boolean; f int := 0; en boolean; route text := split_part(NEW.pickup, ',', 1) || ' → ' || split_part(NEW.destination, ',', 1);
BEGIN
  IF NEW.status <> 'cancelled' OR OLD.status NOT IN ('accepted', 'arrived') OR NEW.driver_id IS NULL OR (OLD.status = 'arrived' AND NEW.arrived_at IS NULL) OR NEW.user_id IS NULL THEN RETURN NULL; END IF;
  -- Refused at the border: relay_refused settles it.
  IF EXISTS (SELECT 1 FROM border_relays WHERE leg2 = NEW.id AND refused_at IS NOT NULL) THEN RETURN NULL; END IF;
  IF OLD.status = 'accepted' THEN
    -- Only the passenger's own cancellation; what the team or the system does costs nothing.
    IF NOT coalesce(by_passenger, false) THEN RETURN NULL; END IF;
    c := cancel_call(OLD, 'passenger', CASE WHEN coalesce(current_setting('mboa.driver_asked', true), '') = '1' THEN 'driver_asked' END);
    IF c ->> 'why' = 'on_the_way' THEN k := 'on_the_way'; END IF;
  ELSE k := CASE WHEN NEW.cancellation_reason = 'Passenger did not come' AND auth.uid() = NEW.driver_id THEN 'no_show'
            WHEN by_passenger AND wait_start(NEW) < now() - make_interval(mins => no_show_setting('cancel_free_min', 5)::int) THEN 'late_cancel' END;
    IF k = 'late_cancel' AND cancel_call(OLD, 'passenger', CASE WHEN coalesce(current_setting('mboa.driver_asked', true), '') = '1' THEN 'driver_asked' END) ->> 'why' = 'driver_asked' THEN RETURN NULL; END IF;
  END IF;
  IF k IS NULL THEN RETURN NULL; END IF;
  proof := k = 'on_the_way' OR seen_at_pickup(OLD);
  IF NOT proof AND k = 'late_cancel' THEN RETURN NULL; END IF;
  paid := EXISTS (SELECT 1 FROM ride_requests WHERE id = NEW.id AND payment_status = 'refunded');
  IF paid THEN f := CASE WHEN k = 'on_the_way' THEN (c ->> 'fee')::int ELSE no_show_fee(NEW.fare) END; END IF;
  -- Nothing seen, or a frozen account on the other side: recorded, not charged.
  IF NOT proof OR is_isolated(NEW.driver_id) THEN f := 0; END IF;
  INSERT INTO no_shows (ride_id, user_id, driver_id, kind, prepaid, proven, fee, waited_min)
  VALUES (NEW.id, NEW.user_id, NEW.driver_id, k, paid, proof, f, greatest(0, floor(extract(epoch FROM now() - coalesce(NEW.arrived_at, now())) / 60))::int) ON CONFLICT DO NOTHING;
  IF NOT FOUND OR f = 0 THEN RETURN NULL; END IF;
  UPDATE profiles SET wallet_balance = wallet_balance - f WHERE id = NEW.user_id AND wallet_balance >= f;
  IF NOT FOUND THEN UPDATE no_shows SET fee = 0 WHERE ride_id = NEW.id; RETURN NULL; END IF;
  INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description, ride_id)
  VALUES (NEW.user_id, 'debit', 'No-show fee', f, 'completed', 'NSF-' || upper(substr(replace(NEW.id::text, '-', ''), 1, 12)), left(CASE WHEN k = 'on_the_way' THEN 'Cancelled while the driver was coming: ' ELSE 'Waiting fee for the driver: ' END || route, 300), NEW.id);
  UPDATE profiles SET wallet_balance = coalesce(wallet_balance, 0) + f WHERE id = NEW.driver_id;
  INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description, ride_id)
  VALUES (NEW.driver_id, 'credit', 'No-show fee', f, 'completed', 'NSD-' || upper(substr(replace(NEW.id::text, '-', ''), 1, 12)), left(CASE WHEN k = 'no_show' THEN 'The passenger did not come: ' ELSE 'The passenger cancelled: ' END || route, 300), NEW.id);
  BEGIN
    SELECT lower(coalesce(language, 'fr')) LIKE 'en%' INTO en FROM profiles WHERE id = NEW.user_id;
    PERFORM push_notify(NEW.user_id, CASE WHEN k = 'on_the_way' THEN CASE WHEN en THEN 'Cancellation fee: ' ELSE 'Frais d’annulation : ' END WHEN en THEN 'Waiting fee: ' ELSE 'Frais d’attente : ' END || f || ' FCFA', CASE WHEN en THEN 'The rest is back in your wallet. Not right? Send a complaint.' ELSE 'Le reste est revenu sur votre portefeuille. Une erreur ? Envoyez une réclamation.' END, '/?open=wallet', 'fee-' || left(NEW.id::text, 8), 60);
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'no-show push: %', SQLERRM; END;
  RETURN NULL;
END $function$;

CREATE OR REPLACE FUNCTION public.ensure_timers()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE t record; n int := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN RETURN 0; END IF;
  FOR t IN SELECT * FROM (VALUES
    ('mboa-driver-watch', '*/5 * * * *', 'SELECT public.driver_watch_sweep()'),
    ('mboa-dispatch', '* * * * *', 'SELECT public.dispatch_sweep(); SELECT public.job_sweep()'),
    ('mboa-payments', '*/2 * * * *', 'SELECT public.payments_sweep()'),
    ('mboa-shifts', '* * * * *', 'SELECT public.shift_sweep()'),
    ('mboa-vehicle-scan', '*/10 * * * *', 'SELECT public.vehicle_scan()'),
    ('mboa-send', '* * * * *', 'SELECT public.call_function(''push-send''); SELECT public.call_function(''summary-mailer'')'),
    ('mboa-shelf-hold', '* * * * *', 'SELECT public.shelf_hold_sweep()'),
    ('mboa-resilience-sweep', '*/5 * * * *', 'SELECT public.resilience_sweep()'),
    ('mboa-attack-test', '25 3 * * *', 'SELECT public.attack_test_due()'),
    ('mboa-attack-test', '25 3 * * *', 'SELECT public.attack_test_due()'),
    ('mboa-attack-test', '25 3 * * *', 'SELECT public.attack_test_due()'),
    ('mboa-attack-test', '25 3 * * *', 'SELECT public.attack_test_due()'),
    ('mboa-security-scan', '7 * * * *', 'SELECT public.run_security_scan()'),
    ('mboaexpress-privacy-daily', '30 2 * * *', 'SELECT public.process_due_deletions(); SELECT public.purge_expired_personal_data()'),
    ('mboa-device-retention', '17 3 * * *', 'SELECT public.device_retention()'),
    ('mboa-expire-gifts', '20 3 * * *', 'SELECT public.expire_gifts()'),
    ('mboa-clean-summaries', '40 3 * * *', 'SELECT public.clean_summaries()'),
    ('mboa-loyalty', '45 2 * * *', 'SELECT public.loyalty_sweep()'),
    ('mboa-rules', '10 5 * * *', 'SELECT public.rules_sweep()'),
    ('mboa-scheduled', '* * * * *', 'SELECT public.scheduled_sweep(); SELECT public.approach_sweep(); SELECT public.course_sweep(); SELECT public.trip_end_sweep(); SELECT public.relay_sweep()'),
    ('mboa-buses', '*/10 * * * *', 'SELECT public.bus_sweep()'),
    ('mboa-dispatch-clean', '50 3 * * *', 'SELECT public.dispatch_clean()'),
    ('mboa-parcel-forget', '55 3 * * *', 'SELECT public.parcel_forget(); SELECT public.care_forget(); SELECT public.forget_course_stops()'),
    ('mboa-direct-pay', '*/5 * * * *', 'SELECT public.direct_pay_sweep()'),
    ('mboa-coride', '*/5 * * * *', 'SELECT public.coride_sweep()'),
    ('mboa-visits', '*/10 * * * *', 'SELECT public.visit_sweep()'),
    ('mboa-household-reminders', '0 8 * * *', 'SELECT public.queue_household_reminders()')) x(name, at, cmd) LOOP
    PERFORM cron.schedule(t.name, t.at, t.cmd);
    n := n + 1;
  END LOOP;
  RETURN n;
END $function$;

CREATE OR REPLACE FUNCTION public.export_my_data()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid := auth.uid();
  result jsonb := jsonb_build_object('generated_at', now(), 'user_id', v_user);
  src record;
  rows jsonb;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;

  -- Every table that holds rows about a person, the column that links them,
  -- and the name used in the file.
  FOR src IN SELECT * FROM (VALUES
      ('profiles', 'id', 'profiles'), ('ride_requests', 'user_id', 'ride_requests'), ('ride_requests', 'driver_id', 'ride_requests_as_driver'),
      ('saved_places', 'user_id', 'saved_places'), ('wallet_transactions', 'user_id', 'wallet_transactions'), ('payment_attempts', 'user_id', 'payment_attempts'), ('direct_payments', 'user_id', 'paid_to_drivers'), ('border_relays', 'user_id', 'border_trips'), ('relay_drivers', 'driver_id', 'border_posts_as_driver'), ('trip_early_ends', 'user_id', 'trips_ended_early'), ('direct_payments', 'driver_id', 'paid_to_me'), ('driver_pay_numbers', 'driver_id', 'my_payment_numbers'),
      ('sos_alerts', 'user_id', 'sos_alerts'), ('ride_stops', 'added_by', 'ride_stops'), ('emergency_contacts', 'user_id', 'emergency_contacts'), ('complaints', 'user_id', 'complaints'),
      ('notification_preferences', 'user_id', 'notification_preferences'), ('user_languages', 'user_id', 'user_languages'), ('user_locations', 'user_id', 'user_locations'),
      ('provider_applications', 'user_id', 'provider_applications'), ('driver_applications', 'driver_id', 'driver_applications'),
      ('provider_documents', 'provider_id', 'provider_documents'), ('provider_vehicles', 'provider_id', 'provider_vehicles'),
      ('driver_earnings', 'driver_id', 'driver_earnings'), ('ride_reviews', 'reviewer_id', 'ride_reviews'), ('passenger_points', 'user_id', 'points'), ('corides', 'owner_id', 'corides'),
      ('coride_bookings', 'passenger_id', 'coride_bookings'),
      ('incident_reports', 'reporter_id', 'incident_reports'), ('consents', 'user_id', 'consents'), ('data_requests', 'user_id', 'data_requests'),
      ('ride_tips', 'passenger_id', 'ride_tips_given'), ('ride_tips', 'driver_id', 'ride_tips_received'),
      ('errands', 'customer_id', 'errands'), ('errands', 'driver_id', 'errands_as_courier'),
      ('errand_tips', 'customer_id', 'errand_tips_given'), ('errand_tips', 'driver_id', 'errand_tips_received'),
      ('bus_drivers', 'driver_id', 'bus_lines_allowed'), ('bus_runs', 'driver_id', 'bus_runs'),
      ('household_cycles', 'user_id', 'household_reminders'),
      ('wallet_gifts', 'sender_id', 'gifts_sent'), ('wallet_gifts', 'recipient_id', 'gifts_received'),
      ('summary_links', 'user_id', 'summary_links'), ('email_outbox', 'user_id', 'summary_emails'),
      ('vendor_members', 'user_id', 'business_memberships'), ('vendors', 'owner_id', 'businesses'),
      ('vendor_contracts', 'accepted_by', 'contracts_accepted'),
      ('shift_bookings', 'driver_id', 'courier_shifts'), ('owner_cars', 'user_id', 'my_cars'), ('ride_owner_cars', 'user_id', 'my_cars_by_trip'), ('own_car_drivers', 'user_id', 'licence_since'), ('business_accounts', 'owner_id', 'my_company'), ('business_contracts', 'signed_by', 'my_company_contracts'), ('business_members', 'user_id', 'company_i_travel_for'), ('cash_dues', 'driver_id', 'cash_commission'), ('driver_drops', 'driver_id', 'trips_not_done'), ('driver_pay_months', 'driver_id', 'minimum_income'), ('passenger_ratings', 'driver_id', 'passenger_ratings_given'), ('vehicle_space', 'driver_id', 'vehicle_space'), ('driver_photos', 'driver_id', 'profile_photo'), ('driver_loyalty', 'driver_id', 'loyalty'), ('driver_tax', 'driver_id', 'tax_withheld'), ('tax_attestations', 'driver_id', 'tax_attestations'), ('owner_files', 'owner_id', 'owner_file'), ('ride_pay_requests', 'requester_id', 'ride_payment_requests'), ('business_trips', 'user_id', 'business_trips'), ('coride_alerts', 'user_id', 'carpool_alerts'), ('driver_cancels', 'driver_id', 'trips_given_back'), ('no_shows', 'user_id', 'missed_or_cancelled_late'), ('visit_bookings', 'user_id', 'guided_visits'), ('visit_cars', 'driver_id', 'visits_driven')
    ) AS t(tbl, col, label)
  LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = src.tbl AND column_name = src.col) THEN
      EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) FROM public.%I t WHERE t.%I = $1',
                     src.tbl, src.col) INTO rows USING v_user;
      result := result || jsonb_build_object(src.label, rows);
    END IF;
  END LOOP;
  -- What a passenger said stays with the team: the driver could recognise them.
  result := jsonb_set(result, '{trips_not_done}', (SELECT coalesce(jsonb_agg(
      CASE WHEN x->>'kind' LIKE 'cancelled%' THEN x - 'asked' - 'reason' ELSE x - 'asked' END), '[]'::jsonb)
    FROM jsonb_array_elements(coalesce(result->'trips_not_done', '[]'::jsonb)) x));
  RETURN result;
END;
$function$;


REVOKE ALL ON FUNCTION public.relay_quote(float8, float8, float8, float8), public.relay_book(text, float8, float8, text, float8, float8, timestamptz, int, int, text, int, boolean), public.relay_crossing(uuid), public.relay_refused(uuid), public.relay_back(uuid, text), public.relay_say(uuid, text), public.my_relay(), public.relay_ride_for_me(uuid), public.admin_relays(), public.admin_relay_set(text, text, text, text), public.admin_relay_driver(text, uuid, text), public.relay_setting(text, numeric), public.is_test_project(), public.relay_state(public.border_crossings), public.relay_driver_ok(uuid, uuid), public.relay_leg(float8, float8, float8, float8), public.relay_call_drivers(uuid), public.guard_relay_ride(), public.relay_on_ride(), public.relay_tell_team(uuid, text), public.relay_sweep() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.relay_quote(float8, float8, float8, float8), public.relay_book(text, float8, float8, text, float8, float8, timestamptz, int, int, text, int, boolean), public.relay_crossing(uuid), public.relay_refused(uuid), public.relay_back(uuid, text), public.relay_say(uuid, text), public.my_relay(), public.relay_ride_for_me(uuid), public.admin_relays(), public.admin_relay_set(text, text, text, text), public.admin_relay_driver(text, uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.relay_setting(text, numeric), public.is_test_project(), public.relay_state(public.border_crossings), public.relay_driver_ok(uuid, uuid), public.relay_leg(float8, float8, float8, float8), public.relay_call_drivers(uuid), public.guard_relay_ride(), public.relay_on_ride(), public.relay_tell_team(uuid, text), public.relay_sweep() TO service_role;

INSERT INTO public.app_settings (key, value) VALUES ('border_relay', '{"cross_min": 45, "lead_min": 360, "call_min": 45, "stay_min": 60, "back_pct": 60, "travel_pct": 50}') ON CONFLICT (key) DO NOTHING;
-- Ready to try on the test project, with the tester accounts: drivers 1 and 3 in Cameroon, 2 and 4 on the other side.
DO $$
BEGIN
  IF NOT is_test_project() THEN RETURN; END IF;
  UPDATE border_crossings SET relay = 'test', near_meet = coalesce(near_meet, 'Test: car park before the barrier'), far_meet = coalesce(far_meet, 'Test: first station after the post') WHERE id = 'kye-ossi-bitam' AND relay = 'off';
  INSERT INTO relay_drivers (crossing_id, driver_id, side)
  SELECT 'kye-ossi-bitam', u.id, CASE WHEN u.email IN ('tester.driver01@mboa.test', 'tester.driver03@mboa.test') THEN 'near' ELSE 'far' END
    FROM auth.users u JOIN profiles p ON p.id = u.id WHERE u.email IN ('tester.driver01@mboa.test', 'tester.driver02@mboa.test', 'tester.driver03@mboa.test', 'tester.driver04@mboa.test') AND p.role = 'driver' ON CONFLICT DO NOTHING;
END $$;
SELECT public.ensure_timers();
