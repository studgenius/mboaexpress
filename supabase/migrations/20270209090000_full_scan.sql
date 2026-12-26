-- After a full read of the app: what could be abused, contradicted itself, or kept data
-- longer (or shorter) than announced.

-- 1. A fee needs a proof. "I have arrived" was accepted without a position; it still is, but
--    a waiting or no-show fee is taken only if the driver was really seen near the pickup.
ALTER TABLE public.no_shows ADD COLUMN IF NOT EXISTS proven boolean NOT NULL DEFAULT true;
CREATE OR REPLACE FUNCTION public.seen_at_pickup(r ride_requests) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM ride_near WHERE ride_id = r.id) OR EXISTS (SELECT 1 FROM user_locations l WHERE l.user_id = r.driver_id AND l.updated_at > now() - interval '10 minutes'
    AND r.pickup_lat IS NOT NULL AND geo_distance_m(l.latitude, l.longitude, r.pickup_lat, r.pickup_lng) <= greatest(600, handover_setting('arrival_radius_m', 400))); $$;
CREATE OR REPLACE FUNCTION public.cancel_call(r ride_requests, p_by text, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE a ride_approach%ROWTYPE; l user_locations%ROWTYPE; moved int; mins numeric; f int := 0; n int; w timestamptz;
  excused constant text[] := ARRAY['Breakdown', 'Accident', 'I do not feel safe', 'Luggage does not fit', 'Insurance or car not in order', 'The passenger asked me to cancel'];
BEGIN
  IF no_show_setting('enabled', 0) = 0 THEN RETURN '{"why": "off", "fee": 0}'; END IF;
  IF r.driver_id IS NULL OR r.status NOT IN ('accepted', 'arrived') THEN RETURN '{"why": "no_driver", "fee": 0}'; END IF;
  mins := extract(epoch FROM now() - coalesce(r.accepted_at, now())) / 60;
  IF p_by = 'driver' THEN
    IF mins < no_show_setting('driver_free_min', 2) THEN RETURN '{"why": "just_accepted", "fee": 0}'; END IF;
    IF r.scheduled_time > now() + interval '2 hours' THEN RETURN '{"why": "early", "fee": 0}'; END IF;
    IF p_reason = ANY (excused) THEN
      -- Believed at first; a reason that comes back too often is looked at like the others.
      SELECT count(*) INTO n FROM driver_cancels c WHERE c.driver_id = r.driver_id AND c.why = 'excused' AND c.waived_at IS NULL AND c.created_at > now() - interval '30 days';
      IF n < no_show_setting('excuses', 2) THEN RETURN '{"why": "excused", "fee": 0}'; END IF;
    END IF;
    f := least(greatest(round(r.fare * no_show_setting('driver_pct', 20) / 100 / 50) * 50, no_show_setting('driver_min', 200)), no_show_setting('driver_max', 1000), floor(r.fare / 100.0) * 50)::int;
    RETURN jsonb_build_object('why', 'driver_fault', 'fee', greatest(f, 0));
  END IF;
  -- The passenger.
  IF p_reason = 'driver_asked' THEN
    SELECT count(*) INTO n FROM driver_drops d JOIN ride_requests q ON q.id = d.job_id WHERE d.job_kind = 'ride' AND d.asked AND q.user_id = r.user_id AND d.created_at > now() - interval '30 days';
    IF n < no_show_setting('excuses', 2) THEN RETURN '{"why": "driver_asked", "fee": 0}'; END IF;
  END IF;
  IF r.status = 'arrived' THEN
    w := wait_start(r) + make_interval(mins => no_show_setting('cancel_free_min', 5)::int);
    IF w > now() THEN RETURN jsonb_build_object('why', 'arrived_free', 'fee', 0, 'until', w); END IF;
    IF NOT seen_at_pickup(r) THEN RETURN '{"why": "no_proof", "fee": 0}'; END IF;
    RETURN jsonb_build_object('why', 'waiting', 'fee', no_show_fee(r.fare));
  END IF;
  IF r.service_type = 'coride' THEN RETURN '{"why": "shared", "fee": 0}'; END IF;
  IF r.scheduled_time > now() + interval '60 minutes' THEN RETURN '{"why": "early", "fee": 0}'; END IF;
  IF mins < no_show_setting('way_free_min', 3) THEN RETURN jsonb_build_object('why', 'just_booked', 'fee', 0, 'until', r.accepted_at + make_interval(mins => no_show_setting('way_free_min', 3)::int)); END IF;
  SELECT * INTO a FROM ride_approach WHERE ride_id = r.id AND driver_id = r.driver_id;
  SELECT * INTO l FROM user_locations WHERE user_id = r.driver_id AND updated_at > now() - interval '10 minutes';
  IF a.ride_id IS NULL OR l.user_id IS NULL OR r.pickup_lat IS NULL THEN RETURN '{"why": "no_proof", "fee": 0}'; END IF;
  -- Late: more than the time of the road in town, plus a margin.
  IF now() > greatest(a.at + make_interval(secs => (a.start_m * 1.3 / 22000 * 3600)::float8), coalesce(r.scheduled_time, a.at)) + make_interval(mins => no_show_setting('late_min', 10)::int) THEN RETURN '{"why": "driver_late", "fee": 0}'; END IF;
  moved := a.start_m - round(geo_distance_m(l.latitude, l.longitude, r.pickup_lat, r.pickup_lng))::int;
  -- Faster than any car in town: the position was not a real one.
  IF moved > 1500 * greatest(1, extract(epoch FROM now() - a.at) / 60) THEN RETURN '{"why": "no_proof", "fee": 0}'; END IF;
  IF moved < least(no_show_setting('way_moved_m', 500), greatest(a.start_m * 0.5, 100)) THEN RETURN '{"why": "driver_not_moving", "fee": 0}'; END IF;
  f := round(least(greatest(least(no_show_setting('way_base', 200) + no_show_setting('way_km', 100) * moved * 1.3 / 1000, r.fare * no_show_setting('way_pct', 20) / 100), no_show_setting('way_base', 200)), no_show_setting('way_max', 2000), r.fare * 0.5) / 50) * 50;
  -- Never more than for a driver who came and waited.
  IF no_show_fee(r.fare) > 0 THEN f := least(f, no_show_fee(r.fare)); END IF;
  RETURN jsonb_build_object('why', 'on_the_way', 'fee', greatest(f, 0), 'km', round((moved * 1.3 / 1000)::numeric, 1));
END $function$;

CREATE OR REPLACE FUNCTION public.no_show_settle()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE proof boolean; by_passenger boolean := auth.uid() = NEW.user_id OR (auth.uid() IS NULL AND coalesce(current_setting('mboa.cancel_by', true), '') = 'passenger'); c jsonb; k text; paid boolean; f int := 0; en boolean; route text := split_part(NEW.pickup, ',', 1) || ' → ' || split_part(NEW.destination, ',', 1);
BEGIN
  IF NEW.status <> 'cancelled' OR OLD.status NOT IN ('accepted', 'arrived') OR NEW.driver_id IS NULL OR (OLD.status = 'arrived' AND NEW.arrived_at IS NULL) OR NEW.user_id IS NULL THEN RETURN NULL; END IF;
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

CREATE OR REPLACE FUNCTION public.cash_blocked_until(p_user uuid)
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN no_show_setting('enabled', 0) = 1 AND no_show_setting('cash_limit', 2) > 0 THEN
    (SELECT n.created_at + interval '30 days' FROM no_shows n WHERE n.user_id = p_user AND n.waived_at IS NULL AND n.proven AND n.created_at > now() - interval '30 days'
       AND n.created_at >= coalesce((SELECT (value ->> 'enabled_at')::timestamptz FROM app_settings WHERE key = 'no_show'), now())
     ORDER BY n.created_at DESC OFFSET greatest(no_show_setting('cash_limit', 2)::int - 1, 0) LIMIT 1) END;
$function$;

CREATE OR REPLACE FUNCTION public.driver_cancel_settle()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE c jsonb; f int; en boolean; route text := split_part(OLD.pickup, ',', 1) || ' → ' || split_part(OLD.destination, ',', 1); ref text := upper(substr(replace(OLD.id::text, '-', ''), 1, 12)) || '-' || upper(substr(replace(OLD.driver_id::text, '-', ''), 1, 6));
  why text := nullif(current_setting('mboa.release_reason', true), '');
BEGIN
  IF NEW.status <> 'searching' OR OLD.status NOT IN ('accepted', 'arrived') OR OLD.driver_id IS NULL OR auth.uid() IS DISTINCT FROM OLD.driver_id THEN RETURN NULL; END IF;
  c := cancel_call(OLD, 'driver', why); f := CASE WHEN is_isolated(OLD.user_id) THEN 0 ELSE (c ->> 'fee')::int END;
  DELETE FROM ride_approach WHERE ride_id = OLD.id;
  IF c ->> 'why' = 'off' THEN RETURN NULL; END IF;
  INSERT INTO driver_cancels (ride_id, driver_id, user_id, why, reason, fee) VALUES (OLD.id, OLD.driver_id, OLD.user_id, c ->> 'why', left(why, 200), f) ON CONFLICT DO NOTHING;
  IF NOT FOUND OR f = 0 OR OLD.user_id IS NULL THEN RETURN NULL; END IF;
  UPDATE profiles SET wallet_balance = wallet_balance - f WHERE id = OLD.driver_id AND wallet_balance >= f;
  -- Nothing to take: it still counts in the follow-up of drivers.
  IF NOT FOUND THEN UPDATE driver_cancels SET fee = 0 WHERE ride_id = OLD.id AND driver_id = OLD.driver_id; RETURN NULL; END IF;
  INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description, ride_id) VALUES (OLD.driver_id, 'debit', 'Cancellation fee', f, 'completed', 'DCF-' || ref, left('You gave the trip back: ' || route, 300), OLD.id);
  UPDATE profiles SET wallet_balance = coalesce(wallet_balance, 0) + f WHERE id = OLD.user_id;
  INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description, ride_id) VALUES (OLD.user_id, 'credit', 'Cancellation fee', f, 'completed', 'DCP-' || ref, left('Your driver cancelled: ' || route, 300), OLD.id);
  BEGIN
    en := user_is_english(OLD.user_id);
    PERFORM push_notify(OLD.user_id, CASE WHEN en THEN 'Sorry: ' || f || ' FCFA for you' ELSE 'Désolés : ' || f || ' FCFA pour vous' END, CASE WHEN en THEN 'Your driver cancelled. We are looking for another one, and this credit is in your wallet.' ELSE 'Votre chauffeur a annulé. Nous en cherchons un autre, et ce crédit est dans votre portefeuille.' END, '/?open=journey', 'dcp-' || left(OLD.id::text, 8), 30);
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'cancel push: %', SQLERRM; END;
  RETURN NULL;
END $function$;

CREATE OR REPLACE FUNCTION public.guard_isolated_account()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE who uuid;
BEGIN
  IF public.is_admin() THEN RETURN NEW; END IF;
  -- Record fields are resolved at run time, so each table gets its own branch.
  IF TG_TABLE_NAME = 'ride_requests' THEN
    IF TG_OP = 'UPDATE' THEN
      IF NEW.driver_id IS NOT DISTINCT FROM OLD.driver_id THEN RETURN NEW; END IF;
      who := NEW.driver_id;
    ELSE
      who := NEW.user_id;
    END IF;
  ELSIF TG_TABLE_NAME = 'wallet_transactions' THEN
    IF NEW.direction <> 'credit' OR NEW.method = 'Refund' THEN RETURN NEW; END IF; -- a refund goes back to a frozen wallet; without it a paid trip could not even be cancelled
    who := NEW.user_id;
  ELSE
    who := NEW.user_id;
  END IF;
  IF public.is_isolated(who) THEN
    RAISE EXCEPTION 'ACCOUNT_RESTRICTED: this account is under security review. Contact support.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.channel_cancel(p_phone text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE q ride_requests%ROWTYPE; c jsonb; uid uuid := public.channel_user(p_phone); rid uuid; st text;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'UNKNOWN_NUMBER'; END IF;
  SELECT id, status INTO rid, st FROM ride_requests WHERE user_id = uid AND status IN ('searching', 'accepted', 'arrived')
  ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  IF rid IS NULL THEN RETURN jsonb_build_object('cancelled', false); END IF;
  -- The same rule as in the app. A fee must be read before it is agreed to: that is done in the app.
  SELECT * INTO q FROM ride_requests WHERE id = rid;
  c := cancel_call(q, 'passenger');
  IF q.payment_status = 'paid' AND (c ->> 'fee')::int > 0 THEN RETURN jsonb_build_object('cancelled', false, 'ride_id', rid, 'was', st, 'fee', (c ->> 'fee')::int); END IF;
  PERFORM set_config('mboa.cancel_by', 'passenger', true);
  UPDATE ride_requests SET status = 'cancelled', cancellation_reason = 'Cancelled by the passenger by phone channel' WHERE id = rid;
  RETURN jsonb_build_object('cancelled', true, 'ride_id', rid, 'was', st);
END $function$;

-- 2. Teenagers: the hours of the country, not of Douala.
CREATE OR REPLACE FUNCTION public.check_ride_care(r ride_requests, p_kind text)
 RETURNS void
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE h numeric := extract(hour FROM coalesce(r.scheduled_time, now()) AT TIME ZONE coalesce(home_country() ->> 'timezone', 'Africa/Douala'));
BEGIN
  IF p_kind = 'teen' AND r.service_type IN ('intercity', 'private_driver_intercity', 'own_car') THEN
    RAISE EXCEPTION 'CARE_CITY: a teenager travels alone inside the city only'; END IF;
  IF r.service_type NOT IN ('standard', 'airport', 'private_driver', 'private_driver_city', 'intercity', 'private_driver_intercity', 'own_car') OR r.moto_pro OR r.vehicle_type ILIKE 'moto%' THEN
    RAISE EXCEPTION 'CARE_CAR: this trip is made by car only, without other passengers'; END IF;
  IF p_kind = 'teen' AND (h < care_setting('teen_from', 5) OR h >= care_setting('teen_to', 21)) THEN
    RAISE EXCEPTION 'CARE_HOURS: a teenager travels alone between 5 am and 9 pm only'; END IF;
END $function$;

-- 3. Carpool: an offer cannot lie about its owner, its seats or its price; only the coming
--    departures are public; the plate and the phone come with a confirmed seat.
CREATE OR REPLACE FUNCTION public.guard_coride()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT is_admin() THEN
    IF is_isolated(auth.uid()) THEN RAISE EXCEPTION 'ACCOUNT_RESTRICTED: this account is under security review. Contact support.' USING ERRCODE = '42501'; END IF;
    NEW.owner_id := auth.uid(); NEW.status := 'open'; NEW.available_seats := NEW.total_seats; NEW.reminded_at := NULL; NEW.created_at := now();
    NEW.owner_name := coalesce((SELECT split_part(btrim(full_name), ' ', 1) || coalesce(' ' || left(nullif(split_part(btrim(full_name), ' ', 2), ''), 1) || '.', '') FROM profiles WHERE id = auth.uid()), 'Driver');
    NEW.pickup := left(btrim(regexp_replace(NEW.pickup, '[<>[:cntrl:]]', '', 'g')), 120); NEW.destination := left(btrim(regexp_replace(NEW.destination, '[<>[:cntrl:]]', '', 'g')), 120);
    NEW.vehicle_info := left(btrim(regexp_replace(NEW.vehicle_info, '[<>[:cntrl:]]', '', 'g')), 80);
    IF NEW.total_seats NOT BETWEEN 1 AND 8 THEN RAISE EXCEPTION 'SEATS: from 1 to 8 seats'; END IF;
    IF NEW.price_per_seat NOT BETWEEN 0 AND 100000 THEN RAISE EXCEPTION 'PRICE: check the price of a seat'; END IF;
    IF length(NEW.pickup) < 2 OR length(NEW.destination) < 2 THEN RAISE EXCEPTION 'PLACES: write the meeting point and the arrival'; END IF;
    IF NEW.departure_time < now() + interval '15 minutes' OR NEW.departure_time > now() + interval '90 days' THEN RAISE EXCEPTION 'WHEN: choose a departure within 90 days'; END IF;
    IF (SELECT count(*) FROM corides WHERE owner_id = auth.uid() AND status IN ('open', 'full') AND departure_time > now()) >= 10 THEN RAISE EXCEPTION 'TOO_MANY_TRIPS: ten open trips at most'; END IF;
  END IF;
  IF auth.uid() IS NULL OR is_admin() OR NOT coalesce((SELECT (value ->> 'approval_required')::boolean FROM app_settings WHERE key = 'owners'), true) THEN RETURN NEW; END IF;
  -- A driver approved by the authority may share seats too.
  IF NOT EXISTS (SELECT 1 FROM owner_files WHERE owner_id = NEW.owner_id AND status = 'active')
     AND NOT EXISTS (SELECT 1 FROM profiles WHERE id = NEW.owner_id AND role = 'driver' AND provider_status IN ('approved', 'active')) THEN
    RAISE EXCEPTION 'OWNER_NOT_APPROVED: send your documents first; you can share seats once they are approved' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.take_coride_seats()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE c corides%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  IF is_isolated(NEW.passenger_id) THEN RAISE EXCEPTION 'ACCOUNT_RESTRICTED: this account is under security review. Contact support.' USING ERRCODE = '42501'; END IF;
  -- A seat gives a phone number: nobody collects them by booking and giving back.
  IF (SELECT count(*) FROM coride_bookings WHERE passenger_id = NEW.passenger_id AND created_at > now() - interval '24 hours') >= 6 THEN RAISE EXCEPTION 'TOO_MANY_BOOKINGS: try again tomorrow'; END IF;
  NEW.created_at := now(); NEW.payment_method := left(NEW.payment_method, 40);
  SELECT * INTO c FROM corides WHERE id = NEW.coride_id FOR UPDATE;
  IF c.id IS NULL OR c.status <> 'open' OR c.departure_time < now() THEN RAISE EXCEPTION 'CORIDE_CLOSED: this co-ride is no longer open'; END IF;
  IF c.owner_id = NEW.passenger_id THEN RAISE EXCEPTION 'OWN: this is your own co-ride'; END IF;
  IF EXISTS (SELECT 1 FROM coride_bookings WHERE coride_id = c.id AND passenger_id = NEW.passenger_id AND status = 'confirmed') THEN RAISE EXCEPTION 'ALREADY: you already have a seat in this car'; END IF;
  NEW.status := 'confirmed';
  IF NEW.seats_booked < 1 OR NEW.seats_booked > c.available_seats THEN RAISE EXCEPTION 'SEATS: not enough seats left'; END IF;
  NEW.passenger_name := coalesce((SELECT split_part(full_name, ' ', 1) FROM profiles WHERE id = NEW.passenger_id), 'Passenger');
  UPDATE corides SET available_seats = available_seats - NEW.seats_booked, status = CASE WHEN available_seats = NEW.seats_booked THEN 'full' ELSE status END WHERE id = c.id;
  PERFORM push_notify(c.owner_id, NEW.passenger_name || CASE WHEN user_is_english(c.owner_id) THEN ' booked ' || NEW.seats_booked || ' seat(s)' ELSE ' a réservé ' || NEW.seats_booked || ' place(s)' END,
    split_part(c.pickup, ',', 1) || ' → ' || split_part(c.destination, ',', 1) || ' · ' || to_char(c.departure_time AT TIME ZONE 'Africa/Douala', 'DD/MM HH24:MI'), '/?open=bookings', 'cob-' || left(c.id::text, 8), 720);
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.coride_people()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(jsonb_agg(jsonb_build_object('booking', b.id, 'phone', CASE WHEN c.owner_id = auth.uid() THEN pp.phone ELSE op.phone END, 'plate', CASE WHEN c.owner_id = auth.uid() THEN NULL ELSE op.vehicle_plate END)), '[]')
    FROM coride_bookings b JOIN corides c ON c.id = b.coride_id LEFT JOIN profiles op ON op.id = c.owner_id LEFT JOIN profiles pp ON pp.id = b.passenger_id
   WHERE b.status = 'confirmed' AND c.status <> 'cancelled' AND c.departure_time > now() - interval '6 hours' AND auth.uid() IN (b.passenger_id, c.owner_id); $function$;

CREATE OR REPLACE FUNCTION public.on_coride(p uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM coride_bookings WHERE coride_id = p AND passenger_id = auth.uid()); $$;
DROP POLICY IF EXISTS "Authenticated can view corides" ON public.corides;
DROP POLICY IF EXISTS "Coming departures, or mine" ON public.corides;
CREATE POLICY "Coming departures, or mine" ON public.corides FOR SELECT TO authenticated
  USING ((status = 'open' AND departure_time > now()) OR owner_id = (SELECT auth.uid()) OR on_coride(id) OR (SELECT is_admin()));

-- 4. Reviews: they tied a passenger to a driver and a trip, for every signed-in person.
DROP POLICY IF EXISTS "Authenticated can view reviews" ON public.ride_reviews;
DROP POLICY IF EXISTS "Mine, about me, or the team" ON public.ride_reviews;
CREATE POLICY "Mine, about me, or the team" ON public.ride_reviews FOR SELECT TO authenticated USING (reviewer_id = (SELECT auth.uid()) OR driver_id = (SELECT auth.uid()) OR (SELECT is_admin()));
-- First name and initial only: nothing needs the full name of every driver.
CREATE OR REPLACE VIEW public.public_driver_profiles WITH (security_barrier = true) AS
  SELECT id, split_part(btrim(full_name), ' ', 1) || coalesce(' ' || left(nullif(split_part(btrim(full_name), ' ', 2), ''), 1) || '.', '') AS full_name, rating, total_trips, vehicle_type
    FROM profiles WHERE role = 'driver' AND provider_status IN ('approved', 'active');
REVOKE ALL ON public.public_driver_profiles FROM PUBLIC, anon, authenticated; GRANT SELECT ON public.public_driver_profiles TO authenticated;

-- 5. Kept as long as announced, exported and erased with the account.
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
      ('saved_places', 'user_id', 'saved_places'), ('wallet_transactions', 'user_id', 'wallet_transactions'), ('payment_attempts', 'user_id', 'payment_attempts'),
      ('sos_alerts', 'user_id', 'sos_alerts'), ('emergency_contacts', 'user_id', 'emergency_contacts'), ('complaints', 'user_id', 'complaints'),
      ('notification_preferences', 'user_id', 'notification_preferences'), ('user_languages', 'user_id', 'user_languages'), ('user_locations', 'user_id', 'user_locations'),
      ('provider_applications', 'user_id', 'provider_applications'), ('driver_applications', 'driver_id', 'driver_applications'),
      ('provider_documents', 'provider_id', 'provider_documents'), ('provider_vehicles', 'provider_id', 'provider_vehicles'),
      ('driver_earnings', 'driver_id', 'driver_earnings'), ('ride_reviews', 'reviewer_id', 'ride_reviews'), ('corides', 'owner_id', 'corides'),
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
      ('shift_bookings', 'driver_id', 'courier_shifts'), ('owner_cars', 'user_id', 'my_cars'), ('ride_owner_cars', 'user_id', 'my_cars_by_trip'), ('own_car_drivers', 'user_id', 'licence_since'), ('business_accounts', 'owner_id', 'my_company'), ('business_contracts', 'signed_by', 'my_company_contracts'), ('business_members', 'user_id', 'company_i_travel_for'), ('cash_dues', 'driver_id', 'cash_commission'), ('driver_drops', 'driver_id', 'trips_not_done'), ('driver_pay_months', 'driver_id', 'minimum_income'), ('passenger_ratings', 'driver_id', 'passenger_ratings_given'), ('vehicle_space', 'driver_id', 'vehicle_space'), ('driver_photos', 'driver_id', 'profile_photo'), ('driver_loyalty', 'driver_id', 'loyalty'), ('driver_tax', 'driver_id', 'tax_withheld'), ('tax_attestations', 'driver_id', 'tax_attestations'), ('owner_files', 'owner_id', 'owner_file'), ('ride_pay_requests', 'requester_id', 'ride_payment_requests'), ('business_trips', 'user_id', 'business_trips'), ('coride_alerts', 'user_id', 'carpool_alerts'), ('driver_cancels', 'driver_id', 'trips_given_back'), ('no_shows', 'user_id', 'missed_or_cancelled_late')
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

CREATE OR REPLACE FUNCTION public.anonymize_user(p_user uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE t text;
BEGIN
  UPDATE profiles SET full_name = 'Deleted user', phone = '', vehicle_type = NULL, vehicle_plate = NULL,
                      city = NULL, region = NULL, is_online = false
  WHERE id = p_user;

  DELETE FROM driver_photos WHERE driver_id = p_user;
  DELETE FROM driver_loyalty WHERE driver_id = p_user;
  DELETE FROM bus_runs WHERE driver_id = p_user;
  DELETE FROM bus_drivers WHERE driver_id = p_user;
  DELETE FROM owner_files WHERE owner_id = p_user;
  -- Carpool: people who counted on this person are told, and the names go.
  UPDATE corides SET status = 'cancelled' WHERE owner_id = p_user AND status IN ('open', 'full') AND departure_time > now() AND NOT EXISTS (SELECT 1 FROM coride_bookings b WHERE b.coride_id = corides.id AND b.status = 'confirmed');
  UPDATE corides SET owner_name = 'Deleted user', vehicle_info = '' WHERE owner_id = p_user;
  UPDATE coride_bookings SET passenger_name = 'Deleted user' WHERE passenger_id = p_user;
  DELETE FROM coride_alerts WHERE user_id = p_user; DELETE FROM care_next WHERE user_id = p_user;
  DELETE FROM ride_care c USING ride_requests r WHERE r.id = c.ride_id AND r.user_id = p_user;
  UPDATE driver_cancels SET reason = NULL WHERE driver_id = p_user;
  DELETE FROM ride_pay_requests WHERE requester_id = p_user;
  -- Data with no retention duty: deleted.
  FOREACH t IN ARRAY ARRAY['saved_places', 'user_locations', 'emergency_contacts',
                           'notification_preferences', 'user_languages', 'ride_quotes', 'business_trips', 'owner_cars', 'ride_owner_cars', 'own_car_drivers'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('DELETE FROM public.%I WHERE user_id = $1', t) USING p_user;
    END IF;
  END LOOP;

  -- Records kept for legal / accounting reasons: identity stripped.
  UPDATE ride_requests SET rider_name = NULL, rider_phone = NULL, pickup_note = NULL, pickup_landmark = NULL,
                           pickup_lat = NULL, pickup_lng = NULL, destination_lat = NULL, destination_lng = NULL
  WHERE user_id = p_user;
  UPDATE ride_requests SET driver_name = 'Deleted driver' WHERE driver_id = p_user;
  UPDATE payment_attempts SET phone = 'deleted' WHERE user_id = p_user;
  UPDATE sos_alerts SET user_name = 'Deleted user' WHERE user_id = p_user;
  UPDATE ride_reviews SET reviewer_name = 'Deleted user' WHERE reviewer_id = p_user;
  IF to_regclass('public.driver_applications') IS NOT NULL THEN
    UPDATE driver_applications SET full_name = 'Deleted user', phone = '' WHERE driver_id = p_user;
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.process_due_deletions(p_grace interval DEFAULT '7 days'::interval)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r record; n integer := 0;
BEGIN
  FOR r IN SELECT * FROM data_requests
           WHERE kind = 'deletion' AND status = 'pending' AND requested_at <= now() - p_grace
           FOR UPDATE SKIP LOCKED
  LOOP
    -- Money on its way or a trip under way: wait until it is over.
    CONTINUE WHEN EXISTS (SELECT 1 FROM driver_payouts WHERE driver_id = r.user_id AND status NOT IN ('paid', 'rejected', 'cancelled'))
               OR EXISTS (SELECT 1 FROM payment_attempts WHERE user_id = r.user_id AND status IN ('initiated', 'pending'))
               OR EXISTS (SELECT 1 FROM ride_requests WHERE (user_id = r.user_id OR driver_id = r.user_id) AND status IN ('accepted', 'arrived', 'in_progress'))
               OR EXISTS (SELECT 1 FROM coride_bookings b JOIN corides c ON c.id = b.coride_id WHERE b.status = 'confirmed' AND c.departure_time > now() AND r.user_id IN (b.passenger_id, c.owner_id))
               OR courier_busy(r.user_id);
    PERFORM anonymize_user(r.user_id);
    UPDATE data_requests
    SET status = 'completed', completed_at = now(),
        follow_up = 'Ban the auth account and replace its email (Auth admin API); delete files in storage buckets driver-documents/ and profile-photos/' || r.user_id
          || coalesce((SELECT '. Wallet balance to give back: ' || wallet_balance FROM profiles WHERE id = r.user_id AND wallet_balance > 0), '')
    WHERE id = r.id;
    n := n + 1;
  END LOOP;
  RETURN n;
END;
$function$;

CREATE OR REPLACE FUNCTION public.purge_expired_personal_data()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  cfg jsonb := coalesce((SELECT value FROM app_settings WHERE key = 'retention'), '{}'::jsonb);
  days int;
  n int;
  report jsonb := '{}'::jsonb;
BEGIN
  DELETE FROM driver_drops WHERE created_at < now() - interval '12 months';
  DELETE FROM driver_cancels WHERE created_at < now() - interval '12 months';
  DELETE FROM corides WHERE departure_time < now() - interval '12 months';
  days := coalesce((cfg->>'location_days')::int, 30);
  DELETE FROM user_locations WHERE updated_at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT; report := report || jsonb_build_object('user_locations', n);

  days := coalesce((cfg->>'ride_quotes_days')::int, 7);
  DELETE FROM ride_quotes WHERE created_at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT; report := report || jsonb_build_object('ride_quotes', n);

  days := coalesce((cfg->>'ride_messages_days')::int, 180);
  DELETE FROM ride_messages WHERE created_at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT; report := report || jsonb_build_object('ride_messages', n);

  days := coalesce((cfg->>'sos_days')::int, 365);
  DELETE FROM sos_alerts WHERE created_at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT; report := report || jsonb_build_object('sos_alerts', n);

  days := coalesce((cfg->>'trip_coordinates_days')::int, 90);
  UPDATE ride_requests SET pickup_lat = NULL, pickup_lng = NULL, destination_lat = NULL, destination_lng = NULL
  -- From the day of the trip: one booked months ahead still needs its addresses.
  WHERE greatest(created_at, scheduled_time) < now() - make_interval(days => days) AND pickup_lat IS NOT NULL;
  GET DIAGNOSTICS n = ROW_COUNT; report := report || jsonb_build_object('ride_coordinates', n);

  days := coalesce((cfg->>'payment_phone_days')::int, 90);
  UPDATE payment_attempts SET phone = 'redacted'
  WHERE created_at < now() - make_interval(days => days) AND phone NOT IN ('redacted', 'deleted');
  GET DIAGNOSTICS n = ROW_COUNT; report := report || jsonb_build_object('payment_phones', n);

  DELETE FROM waitlist WHERE created_at < now() - interval '12 months';
  GET DIAGNOSTICS n = ROW_COUNT; report := report || jsonb_build_object('waitlist', n);
  DELETE FROM waitlist_limits WHERE day < current_date - 1;

  days := coalesce((cfg->>'security_events_days')::int, 365);
  DELETE FROM siem_events WHERE created_at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT; report := report || jsonb_build_object('siem_events', n);

  RETURN report;
END;
$function$;

CREATE INDEX IF NOT EXISTS fk_ride_quotes_promo_id ON public.ride_quotes(promo_id);
CREATE INDEX IF NOT EXISTS fk_market_rules_updated_by ON public.market_rules(updated_by);
CREATE INDEX IF NOT EXISTS idx_coride_bookings_recent ON public.coride_bookings(passenger_id, created_at DESC);

REVOKE ALL ON FUNCTION public.seen_at_pickup(ride_requests), public.cancel_call(ride_requests, text, text), public.no_show_settle(), public.cash_blocked_until(uuid), public.driver_cancel_settle(), public.guard_isolated_account(), public.channel_cancel(text),
  public.check_ride_care(ride_requests, text), public.guard_coride(), public.take_coride_seats(), public.coride_people(), public.on_coride(uuid), public.export_my_data(), public.anonymize_user(uuid),
  public.process_due_deletions(interval), public.purge_expired_personal_data() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.coride_people(), public.on_coride(uuid), public.export_my_data() TO authenticated;
GRANT EXECUTE ON FUNCTION public.channel_cancel(text), public.anonymize_user(uuid), public.process_due_deletions(interval), public.purge_expired_personal_data() TO service_role;
