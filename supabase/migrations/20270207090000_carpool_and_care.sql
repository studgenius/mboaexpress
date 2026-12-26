-- 1. Carpool: search by city, an alert when a car leaves, the driver told of each booking,
--    a call possible between people who travel together, a reminder before departure.
-- 2. Older people and teenagers: rules kept by the server, not only shown on a page.

-- ---- Carpool ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.plain_words(t text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT btrim(regexp_replace(translate(lower(coalesce(t, '')), 'àâäáéèêëîïíôöóùûüúçñ', 'aaaaeeeeiiiooouuuucn'), '[^a-z0-9]+', ' ', 'g')); $$;
-- "Akwa, Douala" is in Douala, and so is "Bonapriso" alone: the same rule as in the app.
CREATE OR REPLACE FUNCTION public.city_of(p_address text) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT plain_words(coalesce(
    (SELECT c FROM unnest(ARRAY['Yaoundé','Douala','Kribi','Limbé','Buea','Edéa','Kumba','Bafoussam','Dschang','Bamenda']) WITH ORDINALITY x(c, n)
      WHERE ' ' || plain_words(p_address) || ' ' LIKE '% ' || plain_words(c) || ' %' ORDER BY n LIMIT 1),
    (SELECT l.city FROM cameroonian_locations l WHERE plain_words(l.name) = plain_words(split_part(p_address, ',', 1)) LIMIT 1),
    reverse(split_part(reverse(coalesce(p_address, '')), ',', 1)))); $$;

CREATE TABLE IF NOT EXISTS public.coride_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  from_city text NOT NULL CHECK (length(from_city) BETWEEN 2 AND 60), to_city text NOT NULL CHECK (length(to_city) BETWEEN 2 AND 60),
  seats int NOT NULL DEFAULT 1 CHECK (seats BETWEEN 1 AND 6),
  ends_at timestamptz NOT NULL DEFAULT now() + interval '14 days', created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, from_city, to_city));
CREATE INDEX IF NOT EXISTS idx_coride_alerts_road ON public.coride_alerts(from_city, to_city);
ALTER TABLE public.coride_alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.coride_alerts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.coride_alerts TO authenticated; GRANT ALL ON public.coride_alerts TO service_role;
DROP POLICY IF EXISTS "Own alerts" ON public.coride_alerts;
CREATE POLICY "Own alerts" ON public.coride_alerts FOR SELECT TO authenticated USING (user_id = auth.uid());

CREATE OR REPLACE FUNCTION public.coride_alert(p_from text, p_to text, p_seats int DEFAULT 1, p_on boolean DEFAULT true) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a text := plain_words(left(p_from, 60)); b text := plain_words(left(p_to, 60));
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  DELETE FROM coride_alerts WHERE user_id = auth.uid() AND (ends_at < now() OR (from_city = a AND to_city = b));
  IF NOT coalesce(p_on, true) THEN RETURN false; END IF;
  IF length(a) < 2 OR length(b) < 2 THEN RAISE EXCEPTION 'CITIES: choose the two cities'; END IF;
  IF (SELECT count(*) FROM coride_alerts WHERE user_id = auth.uid()) >= 5 THEN RAISE EXCEPTION 'TOO_MANY: five alerts at most, remove one first'; END IF;
  INSERT INTO coride_alerts (user_id, from_city, to_city, seats) VALUES (auth.uid(), a, b, greatest(1, least(6, coalesce(p_seats, 1))));
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.tell_coride_alerts() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a record; en boolean;
BEGIN
  IF NEW.status <> 'open' OR NEW.departure_time < now() THEN RETURN NULL; END IF;
  FOR a IN SELECT * FROM coride_alerts WHERE from_city = city_of(NEW.pickup) AND to_city = city_of(NEW.destination) AND ends_at > now()
            AND seats <= NEW.available_seats AND user_id IS DISTINCT FROM NEW.owner_id ORDER BY created_at LIMIT 200 LOOP
    en := user_is_english(a.user_id);
    PERFORM push_notify(a.user_id, CASE WHEN en THEN 'A car is going your way' ELSE 'Une voiture fait votre trajet' END,
      split_part(NEW.pickup, ',', 1) || ' → ' || split_part(NEW.destination, ',', 1) || ' · ' || to_char(NEW.departure_time AT TIME ZONE 'Africa/Douala', 'DD/MM HH24:MI'), '/?open=coride', 'coa-' || left(NEW.id::text, 8), 720);
  END LOOP;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS tell_coride_alerts ON public.corides;
CREATE TRIGGER tell_coride_alerts AFTER INSERT ON public.corides FOR EACH ROW EXECUTE FUNCTION public.tell_coride_alerts();

ALTER TABLE public.corides ADD COLUMN IF NOT EXISTS reminded_at timestamptz;
CREATE OR REPLACE FUNCTION public.take_coride_seats()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE c corides%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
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

-- The phone numbers of people who travel together: only for a confirmed seat, and only
-- until six hours after departure.
CREATE OR REPLACE FUNCTION public.coride_people() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('booking', b.id, 'phone', CASE WHEN c.owner_id = auth.uid() THEN pp.phone ELSE op.phone END)), '[]')
    FROM coride_bookings b JOIN corides c ON c.id = b.coride_id LEFT JOIN profiles op ON op.id = c.owner_id LEFT JOIN profiles pp ON pp.id = b.passenger_id
   WHERE b.status = 'confirmed' AND c.status <> 'cancelled' AND c.departure_time > now() - interval '6 hours' AND auth.uid() IN (b.passenger_id, c.owner_id); $$;

CREATE OR REPLACE FUNCTION public.coride_sweep() RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c record; w uuid; n int := 0;
BEGIN
  FOR c IN UPDATE corides SET reminded_at = now() WHERE status IN ('open', 'full') AND reminded_at IS NULL AND departure_time BETWEEN now() AND now() + interval '65 minutes' RETURNING * LOOP
    FOR w IN SELECT passenger_id FROM coride_bookings WHERE coride_id = c.id AND status = 'confirmed'
             UNION SELECT c.owner_id WHERE EXISTS (SELECT 1 FROM coride_bookings WHERE coride_id = c.id AND status = 'confirmed') LOOP
      PERFORM push_notify(w, CASE WHEN user_is_english(w) THEN 'Your carpool leaves at ' ELSE 'Votre covoiturage part à ' END || to_char(c.departure_time AT TIME ZONE 'Africa/Douala', 'HH24:MI'),
        c.pickup || ' → ' || split_part(c.destination, ',', 1), CASE WHEN w = c.owner_id THEN '/?open=bookings' ELSE '/?open=coride' END, 'cor-' || left(c.id::text, 8), 60);
      n := n + 1;
    END LOOP;
  END LOOP;
  UPDATE corides SET status = 'departed' WHERE status IN ('open', 'full') AND departure_time < now() - interval '30 minutes';
  DELETE FROM coride_alerts WHERE ends_at < now();
  RETURN n;
END $$;

-- ---- Older people and teenagers -------------------------------------------------
-- What the person booking says about the next trip; it lives for a few minutes only.
CREATE TABLE IF NOT EXISTS public.care_next (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('senior', 'teen')), needs text[] NOT NULL DEFAULT '{}', at timestamptz NOT NULL DEFAULT now());
-- No age and no health detail: only the help asked for. Erased 30 days after the trip.
CREATE TABLE IF NOT EXISTS public.ride_care (
  ride_id uuid PRIMARY KEY REFERENCES public.ride_requests(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('senior', 'teen')), needs text[] NOT NULL DEFAULT '{}', agreed_at timestamptz, created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.care_next ENABLE ROW LEVEL SECURITY; ALTER TABLE public.ride_care ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.care_next, public.ride_care FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.care_next, public.ride_care TO service_role;

INSERT INTO app_settings (key, value) VALUES ('care', '{"teen_from": 5, "teen_to": 21, "driver_rating": 4.5, "driver_trips": 30}') ON CONFLICT (key) DO NOTHING;
CREATE OR REPLACE FUNCTION public.care_setting(p_key text, p_default numeric) RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT (value ->> p_key)::numeric FROM app_settings WHERE key = 'care'), p_default); $$;

CREATE OR REPLACE FUNCTION public.prepare_ride_care(p_kind text, p_needs text[] DEFAULT '{}', p_guardian boolean DEFAULT false) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  DELETE FROM care_next WHERE user_id = auth.uid();
  IF p_kind IS NULL THEN RETURN; END IF;
  IF p_kind NOT IN ('senior', 'teen') THEN RAISE EXCEPTION 'KIND'; END IF;
  -- Law No. 2024/017: the data of someone under 18 needs the agreement of a parent or guardian.
  IF p_kind = 'teen' AND NOT coalesce(p_guardian, false) THEN RAISE EXCEPTION 'GUARDIAN: a parent or guardian must agree first'; END IF;
  INSERT INTO care_next (user_id, kind, needs) VALUES (auth.uid(), p_kind,
    CASE WHEN p_kind = 'senior' THEN ARRAY(SELECT DISTINCT x FROM unnest(coalesce(p_needs, '{}')) x WHERE x IN ('door', 'seat', 'aid', 'call')) ELSE '{}' END);
END $$;

CREATE OR REPLACE FUNCTION public.check_ride_care(r ride_requests, p_kind text) RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE h numeric := extract(hour FROM coalesce(r.scheduled_time, now()) AT TIME ZONE 'Africa/Douala');
BEGIN
  IF p_kind = 'teen' AND r.service_type IN ('intercity', 'private_driver_intercity', 'own_car') THEN
    RAISE EXCEPTION 'CARE_CITY: a teenager travels alone inside the city only'; END IF;
  IF r.service_type NOT IN ('standard', 'airport', 'private_driver', 'private_driver_city', 'intercity', 'private_driver_intercity', 'own_car') OR r.moto_pro OR r.vehicle_type ILIKE 'moto%' THEN
    RAISE EXCEPTION 'CARE_CAR: this trip is made by car only, without other passengers'; END IF;
  IF p_kind = 'teen' AND (h < care_setting('teen_from', 5) OR h >= care_setting('teen_to', 21)) THEN
    RAISE EXCEPTION 'CARE_HOURS: a teenager travels alone between 5 am and 9 pm only'; END IF;
END $$;

-- In the same instant as the booking: no driver can see the request before its rules.
CREATE OR REPLACE FUNCTION public.take_ride_care() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c care_next%ROWTYPE; k text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    SELECT kind INTO k FROM ride_care WHERE ride_id = NEW.id;
    IF k IS NOT NULL THEN PERFORM check_ride_care(NEW, k); END IF;
    RETURN NULL;
  END IF;
  DELETE FROM care_next WHERE user_id = NEW.user_id RETURNING * INTO c;
  IF c.user_id IS NULL OR c.at < now() - interval '5 minutes' OR NEW.service_type = 'delivery' THEN RETURN NULL; END IF;
  PERFORM check_ride_care(NEW, c.kind);
  INSERT INTO ride_care (ride_id, kind, needs, agreed_at) VALUES (NEW.id, c.kind, c.needs, CASE WHEN c.kind = 'teen' THEN c.at END);
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS a_take_ride_care ON public.ride_requests;
CREATE TRIGGER a_take_ride_care AFTER INSERT OR UPDATE OF scheduled_time, service_type, vehicle_type ON public.ride_requests FOR EACH ROW EXECUTE FUNCTION public.take_ride_care();

-- A teenager travels with a well-rated and experienced driver. The test project has no
-- experienced drivers yet: there, only the rating counts.
CREATE OR REPLACE FUNCTION public.care_driver_ok(p_ride uuid, p_driver uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT NOT EXISTS (SELECT 1 FROM ride_care WHERE ride_id = p_ride AND kind = 'teen')
    OR EXISTS (SELECT 1 FROM profiles p WHERE p.id = p_driver AND coalesce(p.rating, 0) >= care_setting('driver_rating', 4.5)
      AND (coalesce(p.total_trips, 0) >= care_setting('driver_trips', 30) OR EXISTS (SELECT 1 FROM app_settings WHERE key = 'demo_wallet_topups' AND value = 'true'::jsonb))); $$;
CREATE OR REPLACE FUNCTION public.job_driver_ok(p_kind text, p_job uuid, p_driver uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT CASE p_kind
    WHEN 'ride' THEN EXISTS (SELECT 1 FROM ride_requests r JOIN profiles p ON p.id = p_driver LEFT JOIN airports a ON a.id = r.airport_id
      WHERE r.id = p_job AND r.status = 'searching' AND r.driver_id IS NULL AND r.user_id IS DISTINCT FROM p_driver
        AND public.care_driver_ok(r.id, p_driver)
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

-- A driver who writes to the table directly meets the same rule.
CREATE OR REPLACE FUNCTION public.guard_care_driver() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.driver_id IS NOT NULL AND NEW.driver_id IS DISTINCT FROM OLD.driver_id AND NOT care_driver_ok(NEW.id, NEW.driver_id) THEN
    RAISE EXCEPTION 'NOT_SUITABLE: your vehicle or approved services do not match this ride'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_care_driver ON public.ride_requests;
CREATE TRIGGER guard_care_driver BEFORE UPDATE OF driver_id ON public.ride_requests FOR EACH ROW EXECUTE FUNCTION public.guard_care_driver();

-- The parent, or the family, is told when the trip starts; the arrival has its own message.
CREATE OR REPLACE FUNCTION public.care_push() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE en boolean := user_is_english(NEW.user_id);
BEGIN
  IF NEW.status = 'in_progress' AND OLD.status IS DISTINCT FROM 'in_progress' AND EXISTS (SELECT 1 FROM ride_care WHERE ride_id = NEW.id) THEN
    PERFORM push_notify(NEW.user_id, coalesce(split_part(NEW.rider_name, ' ', 1) || CASE WHEN en THEN ' is on the way' ELSE ' est en route' END, CASE WHEN en THEN 'The trip has started' ELSE 'La course a commencé' END),
      split_part(NEW.pickup, ',', 1) || ' → ' || split_part(NEW.destination, ',', 1), '/?open=journey', 'trip-' || left(NEW.id::text, 8), 30);
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS care_push ON public.ride_requests;
CREATE TRIGGER care_push AFTER UPDATE OF status ON public.ride_requests FOR EACH ROW EXECUTE FUNCTION public.care_push();

-- Told to the person who booked and to the driver who accepted, never to all the drivers.
CREATE OR REPLACE FUNCTION public.ride_care_of(p_ride uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('kind', c.kind, 'needs', c.needs) FROM ride_care c JOIN ride_requests r ON r.id = c.ride_id
   WHERE r.id = p_ride AND (r.user_id = auth.uid() OR (r.driver_id = auth.uid() AND r.status IN ('accepted', 'arrived', 'in_progress'))); $$;
CREATE OR REPLACE FUNCTION public.care_forget() RETURNS int LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  WITH a AS (DELETE FROM care_next WHERE at < now() - interval '1 hour'),
       x AS (DELETE FROM ride_care c USING ride_requests r WHERE r.id = c.ride_id AND (r.status = 'cancelled' OR coalesce(r.completed_at, greatest(r.created_at, r.scheduled_time)) < now() - interval '30 days') RETURNING 1)
  SELECT count(*)::int FROM x; $$;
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
    ('mboa-scheduled', '* * * * *', 'SELECT public.scheduled_sweep()'),
    ('mboa-buses', '*/10 * * * *', 'SELECT public.bus_sweep()'),
    ('mboa-dispatch-clean', '50 3 * * *', 'SELECT public.dispatch_clean()'),
    ('mboa-parcel-forget', '55 3 * * *', 'SELECT public.parcel_forget(); SELECT public.care_forget()'),
    ('mboa-coride', '*/5 * * * *', 'SELECT public.coride_sweep()'),
    ('mboa-household-reminders', '0 8 * * *', 'SELECT public.queue_household_reminders()')) x(name, at, cmd) LOOP
    PERFORM cron.schedule(t.name, t.at, t.cmd);
    n := n + 1;
  END LOOP;
  RETURN n;
END $function$;

SELECT public.ensure_timers();
REVOKE ALL ON FUNCTION public.plain_words(text), public.city_of(text), public.coride_alert(text, text, int, boolean), public.tell_coride_alerts(), public.take_coride_seats(), public.coride_people(), public.coride_sweep(),
  public.care_setting(text, numeric), public.prepare_ride_care(text, text[], boolean), public.check_ride_care(ride_requests, text), public.take_ride_care(), public.care_driver_ok(uuid, uuid), public.guard_care_driver(), public.care_push(),
  public.ride_care_of(uuid), public.care_forget(), public.ensure_timers() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.coride_alert(text, text, int, boolean), public.coride_people(), public.prepare_ride_care(text, text[], boolean), public.ride_care_of(uuid) TO authenticated;
