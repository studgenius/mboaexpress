/*
  Rides and parcels find the right driver.

  1. Money: a cancelled ride that was already paid is always refunded, whoever
     cancelled it (passenger, no driver found, no-show, team), and only once.
  2. Vehicle space: passengers and large bags each registered vehicle can take.
     Known per model (rules first, then an AI check of the model name only, or
     the team), adjustable by the driver. A ride is shown, offered and given
     only to vehicles with room for its passengers and luggage.
  3. Alerts for rides and parcels, like orders: nearest first, then wider, then
     by phone notification, then the team.
  4. A driver can give a ride back or report a no-show; the passenger can
     cancel until the trip starts. One job at a time.
*/

-- ---------------------------------------------------------------------------
-- 1. Refunds
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.wallet_refund_ride(p_user uuid, p_ride uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE amt int; r ride_requests%ROWTYPE;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride FOR UPDATE;
  IF r.id IS NULL OR r.payment_status = 'refunded' THEN RETURN; END IF;
  SELECT sum(CASE WHEN direction = 'debit' THEN amount ELSE -amount END) INTO amt FROM wallet_transactions
   WHERE user_id = p_user AND ride_id = p_ride AND status = 'completed' AND (direction = 'debit' OR method = 'Refund');
  -- Paid by mobile money: the money comes back to the wallet.
  IF amt IS NULL THEN SELECT sum(amount) INTO amt FROM payment_attempts WHERE ride_id = p_ride AND user_id = p_user AND purpose = 'ride' AND status = 'success'; END IF;
  IF coalesce(amt, 0) <= 0 THEN RETURN; END IF;
  UPDATE ride_requests SET payment_status = 'refunded' WHERE id = p_ride;
  UPDATE profiles SET wallet_balance = wallet_balance + amt WHERE id = p_user;
  INSERT INTO wallet_transactions (user_id, direction, method, amount, status, description, ride_id)
  VALUES (p_user, 'credit', 'Refund', amt, 'completed', 'Ride cancelled: refund', p_ride);
END $$;
REVOKE ALL ON FUNCTION public.wallet_refund_ride(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.refund_cancelled_ride() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- Also when a mobile money payment is confirmed after the cancellation.
  IF NEW.status = 'cancelled' AND NEW.payment_status = 'paid' THEN PERFORM public.wallet_refund_ride(NEW.user_id, NEW.id); END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.refund_cancelled_ride() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS refund_cancelled_ride ON public.ride_requests;
CREATE TRIGGER refund_cancelled_ride AFTER UPDATE OF status, payment_status ON public.ride_requests
  FOR EACH ROW EXECUTE FUNCTION public.refund_cancelled_ride();

-- Rides cancelled before this fix without their refund.
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT id, user_id FROM ride_requests WHERE status = 'cancelled' AND payment_status = 'paid' AND user_id IS NOT NULL LOOP
    PERFORM public.wallet_refund_ride(r.user_id, r.id);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 2. Vehicle space
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.vehicle_models (
  key text PRIMARY KEY,                       -- 'car:toyota corolla'
  kind text NOT NULL CHECK (kind IN ('moto', 'car')),
  label text NOT NULL,
  body text NOT NULL DEFAULT 'unknown',
  seats int NOT NULL CHECK (seats BETWEEN 1 AND 30),  -- passengers, driver not counted
  bags int NOT NULL CHECK (bags BETWEEN 0 AND 20),    -- suitcases, passenger seats in use
  source text NOT NULL DEFAULT 'rules' CHECK (source IN ('rules', 'ai', 'team')),
  confidence numeric, note text, tries int NOT NULL DEFAULT 0,
  checked_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.vehicle_space (
  driver_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  model_key text NOT NULL REFERENCES public.vehicle_models(key),
  own_seats int CHECK (own_seats BETWEEN 1 AND 30), own_bags int CHECK (own_bags BETWEEN 0 AND 20),
  set_by text CHECK (set_by IN ('driver', 'team')), updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.vehicle_models ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_space ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.vehicle_models, public.vehicle_space FROM PUBLIC, anon, authenticated;

/** First answer from the model name; careful (small) when unknown. */
CREATE OR REPLACE FUNCTION public.vehicle_space_rule(p_kind text, p_label text, OUT body text, OUT seats int, OUT bags int)
LANGUAGE sql IMMUTABLE AS $$
  SELECT x.body, x.seats, x.bags FROM (SELECT lower(coalesce(p_label, '')) AS l) v, LATERAL (SELECT * FROM (VALUES
    (1, p_kind = 'moto', 'moto', 1, 0),
    (2, l ~ '\m(coaster|minibus|sprinter|crafter|rosa)\M', 'minibus', 12, 10),
    (3, l ~ '\m(hiace|hi-ace|h1|starex|staria|vito|viano|v-?class|classe v|transporter|caravelle|transit|trafic|van|fourgon|noah|voxy|sienna|carnival|alphard|previa|town ace|liteace|urvan|caravan|quest|odyssey)\M', 'van', 6, 7),
    (4, l ~ '\m(hilux|ranger|l200|navara|d-?max|amarok|pick-?up|pickup|truck|camion)\M', 'pickup', 4, 6),
    (5, l ~ '\m(prado|land ?cruiser|fortuner|pajero|patrol|highlander|4runner|sequoia|gx ?\d*|lx ?\d*|gle|gls|x5|x7|q7|range rover|discovery|defender|explorer|suv|santa ?fe|sorento|pathfinder|pilot|cx-?9)\M', 'large SUV', 4, 5),
    (6, l ~ '\m(rav ?4|cr-?v|tucson|sportage|x-?trail|qashqai|duster|cx-?5|forester|venza|harrier|rx ?\d*|glc|x3|q5|tiguan|3008|5008|ix35|juke|creta|kicks|captur|2008|wagon|break|estate|touring)\M', 'SUV or estate', 4, 4),
    (7, l ~ '\m(yaris|starlet|vitz|picanto|i10|i20|micra|march|swift|spark|alto|celerio|aygo|corsa|clio|polo|fiesta|208|207|206|c1|c3|sandero|kwid|rio|passo|matiz|atos|jazz|fit)\M', 'small car', 4, 2),
    (8, l ~ '\m(corolla|camry|avensis|carina|corona|matrix|prius|avalon|elantra|accent|sonata|civic|accord|cerato|optima|passat|jetta|golf|308|307|406|407|508|c4|c5|megane|logan|fluence|sentra|altima|almera|primera|sunny|c-?class|classe c|e-?class|classe e|s-?class|classe s|series|a4|a6|a8|mazda ?[36]|lancer|galant|focus|mondeo|es ?\d*|ls ?\d*|sedan|berline)\M', 'saloon car', 4, 3),
    (9, true, 'unknown', 4, 2)) t(n, hit, body, seats, bags) WHERE t.hit ORDER BY t.n LIMIT 1) x;
$$;
REVOKE ALL ON FUNCTION public.vehicle_space_rule(text, text) FROM PUBLIC, anon;

/** The make and model a driver registered. Never the plate or anything personal. */
CREATE OR REPLACE FUNCTION public.vehicle_label(p_driver uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT left(btrim(regexp_replace(regexp_replace(translate(lower(coalesce(
    (SELECT nullif(btrim(concat_ws(' ', v.make, v.model)), '') FROM provider_vehicles v WHERE v.provider_id = p_driver ORDER BY v.created_at DESC LIMIT 1),
    (SELECT nullif(btrim(a.vehicle_model), '') FROM driver_applications a WHERE a.driver_id = p_driver ORDER BY a.created_at DESC LIMIT 1),
    (SELECT nullif(btrim(p.deluxe_vehicle), '') FROM profiles p WHERE p.id = p_driver), '')), 'éèêëàâîïôûùç', 'eeeeaaiiouuc'),
    '\([^)]*\)|[a-z]{2} ?\d{3,4} ?[a-z]{1,2}\M|[^a-z0-9 -]', ' ', 'g'), '\s+', ' ', 'g')), 50);
$$;
REVOKE ALL ON FUNCTION public.vehicle_label(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.register_vehicle_space(p_driver uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE knd text; lbl text; k text; r record;
BEGIN
  SELECT public.vehicle_kind(vehicle_type) INTO knd FROM profiles WHERE id = p_driver AND role IN ('driver', 'owner');
  IF knd IS NULL THEN DELETE FROM vehicle_space WHERE driver_id = p_driver; RETURN; END IF;
  lbl := public.vehicle_label(p_driver);
  k := knd || ':' || lbl;
  SELECT * INTO r FROM public.vehicle_space_rule(knd, lbl);
  INSERT INTO vehicle_models (key, kind, label, body, seats, bags) VALUES (k, knd, lbl, r.body, r.seats, r.bags) ON CONFLICT (key) DO NOTHING;
  -- Another vehicle: the driver's own figures no longer apply.
  INSERT INTO vehicle_space (driver_id, model_key) VALUES (p_driver, k)
  ON CONFLICT (driver_id) DO UPDATE SET model_key = EXCLUDED.model_key, own_seats = NULL, own_bags = NULL, set_by = NULL, updated_at = now()
   WHERE vehicle_space.model_key <> EXCLUDED.model_key;
END $$;
REVOKE ALL ON FUNCTION public.register_vehicle_space(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.vehicle_changed() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  BEGIN
    PERFORM public.register_vehicle_space(CASE TG_TABLE_NAME WHEN 'profiles' THEN (to_jsonb(NEW) ->> 'id')::uuid
      WHEN 'provider_vehicles' THEN (to_jsonb(NEW) ->> 'provider_id')::uuid ELSE (to_jsonb(NEW) ->> 'driver_id')::uuid END);
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'vehicle space: %', SQLERRM;
  END;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.vehicle_changed() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS vehicle_changed ON public.profiles;
CREATE TRIGGER vehicle_changed AFTER INSERT OR UPDATE OF vehicle_type, deluxe_vehicle, role ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.vehicle_changed();
DROP TRIGGER IF EXISTS vehicle_changed ON public.provider_vehicles;
CREATE TRIGGER vehicle_changed AFTER INSERT OR UPDATE OF make, model ON public.provider_vehicles FOR EACH ROW EXECUTE FUNCTION public.vehicle_changed();
DROP TRIGGER IF EXISTS vehicle_changed ON public.driver_applications;
CREATE TRIGGER vehicle_changed AFTER INSERT OR UPDATE OF vehicle_model ON public.driver_applications FOR EACH ROW EXECUTE FUNCTION public.vehicle_changed();
SELECT public.register_vehicle_space(id) FROM public.profiles WHERE role IN ('driver', 'owner');

CREATE OR REPLACE FUNCTION public.vehicle_fits(p_driver uuid, p_luggage int, p_passengers int) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT coalesce(s.own_bags, m.bags) >= coalesce(p_luggage, 0) AND coalesce(s.own_seats, m.seats) >= coalesce(p_passengers, 1)
                     FROM vehicle_space s JOIN vehicle_models m ON m.key = s.model_key WHERE s.driver_id = p_driver),
                  coalesce(p_luggage, 0) = 0);
$$;
REVOKE ALL ON FUNCTION public.vehicle_fits(uuid, int, int) FROM PUBLIC, anon, authenticated;

/** The driver's page: what their vehicle can take. */
CREATE OR REPLACE FUNCTION public.my_vehicle_space() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('kind', m.kind, 'label', m.label, 'body', m.body, 'seats', coalesce(s.own_seats, m.seats), 'bags', coalesce(s.own_bags, m.bags),
    'model_seats', m.seats, 'model_bags', m.bags, 'source', coalesce(s.set_by, m.source))
  FROM vehicle_space s JOIN vehicle_models m ON m.key = s.model_key WHERE s.driver_id = auth.uid();
$$;
REVOKE ALL ON FUNCTION public.my_vehicle_space() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_vehicle_space() TO authenticated;

/** Drivers know their boot: less is free, more only a little above the model. */
CREATE OR REPLACE FUNCTION public.set_my_vehicle_space(p_seats int, p_bags int) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m vehicle_models%ROWTYPE;
BEGIN
  SELECT v.* INTO m FROM vehicle_space s JOIN vehicle_models v ON v.key = s.model_key WHERE s.driver_id = auth.uid();
  IF m.key IS NULL THEN RAISE EXCEPTION 'NO_VEHICLE: register your vehicle first'; END IF;
  IF m.kind = 'moto' THEN RAISE EXCEPTION 'MOTO: a moto carries one passenger and no large bags'; END IF;
  IF p_seats IS NULL OR p_bags IS NULL OR p_seats < 1 OR p_bags < 0 THEN RAISE EXCEPTION 'INVALID'; END IF;
  IF p_seats > m.seats OR p_bags > m.bags + 2 THEN RAISE EXCEPTION 'TOO_MANY: ask support to check your vehicle for more than % passengers or % bags', m.seats, m.bags + 2; END IF;
  UPDATE vehicle_space SET own_seats = p_seats, own_bags = p_bags, set_by = 'driver', updated_at = now() WHERE driver_id = auth.uid();
  RETURN public.my_vehicle_space();
END $$;
REVOKE ALL ON FUNCTION public.set_my_vehicle_space(int, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_my_vehicle_space(int, int) TO authenticated;

/** Booking page: is there a car for this group? Counts only, no driver details. */
CREATE OR REPLACE FUNCTION public.cars_for_group(p_luggage int, p_passengers int) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('fits', coalesce(bool_or(fit), false), 'online', coalesce(bool_or(fit AND is_online), false), 'max_bags', coalesce(max(bags), 0))
  FROM (SELECT p.is_online, coalesce(s.own_bags, m.bags) AS bags, public.vehicle_fits(p.id, p_luggage, p_passengers) AS fit
          FROM profiles p JOIN vehicle_space s ON s.driver_id = p.id JOIN vehicle_models m ON m.key = s.model_key
         WHERE m.kind = 'car' AND p.role IN ('driver', 'owner') AND p.provider_status IN ('approved', 'active') AND auth.uid() IS NOT NULL) x;
$$;
REVOKE ALL ON FUNCTION public.cars_for_group(int, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cars_for_group(int, int) TO authenticated;

-- The AI check reads model names only (never a driver, a plate or a photo).
CREATE OR REPLACE FUNCTION public.vehicle_models_to_check(p_limit int DEFAULT 25) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r jsonb;
BEGIN
  WITH t AS (UPDATE vehicle_models SET tries = tries + 1 WHERE key IN (
      SELECT key FROM vehicle_models WHERE source = 'rules' AND kind = 'car' AND checked_at IS NULL AND tries < 5 AND length(label) > 2 ORDER BY tries, created_at LIMIT least(p_limit, 50))
    RETURNING key, label, body, seats, bags)
  SELECT coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) INTO r FROM t;
  RETURN r;
END $$;
CREATE OR REPLACE FUNCTION public.vehicle_models_save(p_rows jsonb) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r jsonb; n int := 0; c numeric; s int; b int;
BEGIN
  FOR r IN SELECT * FROM jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) LOOP
    c := least(greatest((r ->> 'confidence')::numeric, 0), 1); s := (r ->> 'seats')::int; b := (r ->> 'bags')::int;
    CONTINUE WHEN s IS NULL OR b IS NULL OR s NOT BETWEEN 1 AND 16 OR b NOT BETWEEN 0 AND 12;
    -- Not sure: keep the careful figure and let the team look.
    UPDATE vehicle_models SET checked_at = now(), confidence = c, note = left(r ->> 'note', 160),
      source = CASE WHEN c >= 0.6 THEN 'ai' ELSE source END, seats = CASE WHEN c >= 0.6 THEN s ELSE seats END,
      bags = CASE WHEN c >= 0.6 THEN b ELSE bags END, body = CASE WHEN c >= 0.6 THEN left(coalesce(r ->> 'body', body), 40) ELSE body END
     WHERE key = r ->> 'key' AND source = 'rules' AND kind = 'car';
    IF FOUND THEN n := n + 1; END IF;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.vehicle_models_to_check(int), public.vehicle_models_save(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.vehicle_models_to_check(int), public.vehicle_models_save(jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.vehicle_scan() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM vehicle_models WHERE source = 'rules' AND kind = 'car' AND checked_at IS NULL AND tries < 5 AND length(label) > 2) THEN
    PERFORM public.call_function('vehicle-space');
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.vehicle_scan() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_vehicle_models() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('key', m.key, 'kind', m.kind, 'label', m.label, 'body', m.body, 'seats', m.seats, 'bags', m.bags, 'source', m.source,
      'confidence', m.confidence, 'note', m.note, 'checked', m.checked_at IS NOT NULL, 'drivers', d.n, 'own', d.own) ORDER BY (m.source = 'rules') DESC, d.n DESC, m.label), '[]'::jsonb)
    FROM vehicle_models m JOIN (SELECT model_key, count(*) AS n, count(own_bags) AS own FROM vehicle_space GROUP BY 1) d ON d.model_key = m.key);
END $$;
CREATE OR REPLACE FUNCTION public.admin_set_vehicle_model(p_key text, p_seats int, p_bags int) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  UPDATE vehicle_models SET seats = p_seats, bags = p_bags, source = 'team', checked_at = now() WHERE key = p_key;
END $$;
REVOKE ALL ON FUNCTION public.admin_vehicle_models(), public.admin_set_vehicle_model(text, int, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_vehicle_models(), public.admin_set_vehicle_model(text, int, int) TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. Who may take a ride
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.driver_takes(p_driver uuid, p_service text, p_vehicle text, p_delivery_vehicle text, p_moto_pro boolean, p_luggage int, p_passengers int) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM profiles p
    WHERE p.id = p_driver AND p.role IN ('driver', 'owner') AND p.provider_status IN ('approved', 'active')
      AND public.vehicle_kind(p.vehicle_type) = CASE WHEN public.ride_needs_moto(p_service, p_vehicle, p_delivery_vehicle, p_moto_pro) THEN 'moto' ELSE 'car' END
      AND (coalesce(p_service, '') NOT LIKE 'deluxe%' OR p.deluxe_approved)
      AND (lower(coalesce(p_service, '')) = 'delivery' OR public.vehicle_fits(p.id, p_luggage, p_passengers)));
$$;
REVOKE ALL ON FUNCTION public.driver_takes(uuid, text, text, text, boolean, int, int) FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.driver_can_take(p_service text, p_vehicle text, p_delivery_vehicle text, p_moto_pro boolean, p_luggage int, p_passengers int) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.driver_takes(auth.uid(), p_service, p_vehicle, p_delivery_vehicle, p_moto_pro, p_luggage, p_passengers);
$$;
REVOKE ALL ON FUNCTION public.driver_can_take(text, text, text, boolean, int, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_can_take(text, text, text, boolean, int, int) TO authenticated;

DROP POLICY IF EXISTS "Participants and drivers can view ride requests" ON public.ride_requests;
CREATE POLICY "Participants and drivers can view ride requests" ON public.ride_requests FOR SELECT TO authenticated USING (
  user_id = auth.uid() OR driver_id = auth.uid() OR public.is_admin()
  OR (status = 'searching' AND driver_id IS NULL AND public.driver_can_take(service_type, vehicle_type, delivery_vehicle, moto_pro, luggage_count, passenger_count)));
DROP POLICY IF EXISTS "Drivers can claim open ride requests" ON public.ride_requests;
CREATE POLICY "Drivers can claim open ride requests" ON public.ride_requests FOR UPDATE TO authenticated
  USING (status = 'searching' AND driver_id IS NULL AND public.driver_can_take(service_type, vehicle_type, delivery_vehicle, moto_pro, luggage_count, passenger_count))
  WITH CHECK (driver_id = auth.uid());

-- No large bags on a moto, whatever the trip; and no changes once a driver came.
CREATE OR REPLACE FUNCTION public.check_ride_vehicle_rules() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF public.ride_needs_moto(NEW.service_type, NEW.vehicle_type, NEW.delivery_vehicle, NEW.moto_pro) AND coalesce(NEW.service_type, '') <> 'delivery' THEN
    IF coalesce(NEW.luggage_count, 0) > 0 THEN RAISE EXCEPTION 'MOTO_NOT_ALLOWED_WITH_LUGGAGE: choose a car for trips with luggage'; END IF;
    IF coalesce(NEW.passenger_count, 1) > 1 THEN RAISE EXCEPTION 'MOTO_ONE_PASSENGER: a moto carries one passenger'; END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.driver_id IS NOT NULL AND public.is_client_request()
     AND (NEW.luggage_count IS DISTINCT FROM OLD.luggage_count OR NEW.passenger_count IS DISTINCT FROM OLD.passenger_count) THEN
    RAISE EXCEPTION 'TOO_LATE: a driver already accepted this trip';
  END IF;
  RETURN NEW;
END $$;

-- A trip booked for later does not keep the driver from working until then.
CREATE OR REPLACE FUNCTION public.courier_busy(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM errands WHERE driver_id = p_user AND status NOT IN ('searching', 'delivered', 'cancelled'))
      OR EXISTS (SELECT 1 FROM ride_requests WHERE driver_id = p_user AND (status IN ('arrived', 'in_progress')
                   OR (status = 'accepted' AND coalesce(scheduled_time, now()) < now() + interval '60 minutes')))
      OR EXISTS (SELECT 1 FROM parcel_shipments WHERE courier_id = p_user AND status IN ('assigned', 'out_for_delivery'));
$$;
REVOKE ALL ON FUNCTION public.courier_busy(uuid) FROM PUBLIC, anon, authenticated;

/** One job at a time, however the job is taken. */
CREATE OR REPLACE FUNCTION public.one_job_at_a_time() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE o jsonb := to_jsonb(OLD); n jsonb := to_jsonb(NEW); who uuid; col text := CASE TG_TABLE_NAME WHEN 'parcel_shipments' THEN 'courier_id' ELSE 'driver_id' END;
BEGIN
  who := (n ->> col)::uuid;
  IF who IS NULL OR (o ->> col) IS NOT NULL OR who IS DISTINCT FROM auth.uid() OR public.is_admin() THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'ride_requests' THEN
    IF (n ->> 'user_id')::uuid = who THEN RAISE EXCEPTION 'OWN_RIDE: you cannot drive your own booking'; END IF;
    IF (n ->> 'scheduled_time')::timestamptz > now() + interval '60 minutes' THEN RETURN NEW; END IF;
  END IF;
  IF public.courier_busy(who) THEN RAISE EXCEPTION 'BUSY: finish your current trip or delivery first'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.one_job_at_a_time() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS one_job_at_a_time ON public.ride_requests;
CREATE TRIGGER one_job_at_a_time BEFORE UPDATE OF driver_id ON public.ride_requests FOR EACH ROW EXECUTE FUNCTION public.one_job_at_a_time();
DROP TRIGGER IF EXISTS one_job_at_a_time ON public.errands;
CREATE TRIGGER one_job_at_a_time BEFORE UPDATE OF driver_id ON public.errands FOR EACH ROW EXECUTE FUNCTION public.one_job_at_a_time();
DROP TRIGGER IF EXISTS one_job_at_a_time ON public.parcel_shipments;
CREATE TRIGGER one_job_at_a_time BEFORE UPDATE OF courier_id ON public.parcel_shipments FOR EACH ROW EXECUTE FUNCTION public.one_job_at_a_time();

-- ---------------------------------------------------------------------------
-- 4. Alerts for rides and parcels
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.job_dispatch (
  kind text NOT NULL CHECK (kind IN ('ride', 'parcel')), job_id uuid NOT NULL,
  from_at timestamptz NOT NULL, wave int NOT NULL DEFAULT 0, last_run_at timestamptz, team_alerted_at timestamptz,
  PRIMARY KEY (kind, job_id)
);
CREATE TABLE IF NOT EXISTS public.job_offers (
  kind text NOT NULL, job_id uuid NOT NULL, driver_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  wave int NOT NULL, distance_m int, created_at timestamptz NOT NULL DEFAULT now(), declined_at timestamptz, note text,
  PRIMARY KEY (kind, job_id, driver_id)
);
CREATE INDEX IF NOT EXISTS job_offers_driver_idx ON public.job_offers (driver_id, created_at DESC);
ALTER TABLE public.job_dispatch ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.job_offers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.job_dispatch, public.job_offers FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.job_offers TO authenticated;
DROP POLICY IF EXISTS "Drivers see their offers" ON public.job_offers;
CREATE POLICY "Drivers see their offers" ON public.job_offers FOR SELECT TO authenticated USING (driver_id = auth.uid() OR public.is_admin());
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'job_offers') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.job_offers;
  END IF;
END $$;

/** Can this person do this job? (vehicle, room, approval, service, region) */
CREATE OR REPLACE FUNCTION public.job_driver_ok(p_kind text, p_job uuid, p_driver uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE p_kind
    WHEN 'ride' THEN EXISTS (SELECT 1 FROM ride_requests r JOIN profiles p ON p.id = p_driver LEFT JOIN airports a ON a.id = r.airport_id
      WHERE r.id = p_job AND r.status = 'searching' AND r.driver_id IS NULL AND r.user_id IS DISTINCT FROM p_driver
        AND public.driver_takes(p_driver, r.service_type, r.vehicle_type, r.delivery_vehicle, r.moto_pro, r.luggage_count, r.passenger_count)
        AND (a.region IS NULL OR p.region IS NULL OR a.region = p.region)
        AND NOT EXISTS (SELECT 1 FROM provider_services s WHERE s.provider_id = p_driver AND s.service_type = coalesce(r.service_type, 'standard') AND NOT (s.is_active AND s.eligibility_status = 'eligible')))
    ELSE EXISTS (SELECT 1 FROM parcel_shipments s JOIN profiles p ON p.id = p_driver
      WHERE s.id = p_job AND s.status = 'ready' AND s.delivery_mode = 'home' AND s.courier_id IS NULL
        AND s.recipient_user_id IS DISTINCT FROM p_driver AND public.errand_driver_ok('vendor', p_driver)
        -- A moto takes two pieces and 20 kg at most.
        AND (public.vehicle_kind(p.vehicle_type) = 'car' OR (coalesce(s.weight_kg, 1) <= 20 AND coalesce(s.pieces, 1) <= 2))) END;
$$;
REVOKE ALL ON FUNCTION public.job_driver_ok(text, uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.dispatch_job(p_kind text, p_job uuid) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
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
  mins := extract(epoch FROM now() - d.from_at) / 60;

  w := d.wave;
  LOOP
    w := least(w + 1, 3);
    radius := 1000 * CASE w WHEN 1 THEN public.dispatch_setting('near_km', 3) WHEN 2 THEN public.dispatch_setting('wide_km', 6) ELSE public.dispatch_setting('max_km', 15) END;
    lim := CASE w WHEN 1 THEN public.dispatch_setting('near_couriers', 5) WHEN 2 THEN public.dispatch_setting('wide_couriers', 15) ELSE 100 END;
    INSERT INTO job_offers (kind, job_id, driver_id, wave, distance_m)
    SELECT p_kind, p_job, c.id, w, round(c.dist)::int FROM (
      SELECT p.id, CASE WHEN l.updated_at > now() - interval '30 minutes' THEN public.geo_distance_m(l.latitude, l.longitude, la, ln) END AS dist
        FROM profiles p LEFT JOIN user_locations l ON l.user_id = p.id
       WHERE p.role IN ('driver', 'owner') AND p.provider_status IN ('approved', 'active')
         AND (p.is_online OR (w = 3 AND NOT p.offline_by_choice AND hour BETWEEN 6 AND 21 AND EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = p.id)))
         AND NOT EXISTS (SELECT 1 FROM job_offers o WHERE o.kind = p_kind AND o.job_id = p_job AND o.driver_id = p.id)
         AND public.job_driver_ok(p_kind, p_job, p.id) AND NOT public.courier_busy(p.id) AND NOT public.is_isolated(p.id)) c
     WHERE c.dist <= radius OR (w = 3 AND c.dist IS NULL)
     ORDER BY c.dist NULLS LAST LIMIT lim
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
END $$;
REVOKE ALL ON FUNCTION public.dispatch_job(text, uuid) FROM PUBLIC, anon, authenticated;

/** Runs when the booking is saved in full (luggage and pickup included). Never blocks it. */
CREATE OR REPLACE FUNCTION public.dispatch_job_on_open() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n jsonb := to_jsonb(NEW); o jsonb := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) END; k text; who text; is_open boolean; was boolean; start timestamptz := now();
BEGIN
  IF TG_TABLE_NAME = 'ride_requests' THEN
    k := 'ride'; who := 'driver_id';
    is_open := n ->> 'status' = 'searching' AND n ->> who IS NULL; was := coalesce(o ->> 'status' = 'searching' AND o ->> who IS NULL, false);
    -- Booked for later: drivers are alerted 90 minutes before (they see it in the list at once).
    start := greatest(CASE WHEN o ->> who IS NULL THEN (n ->> 'created_at')::timestamptz ELSE now() END, (n ->> 'scheduled_time')::timestamptz - interval '90 minutes');
  ELSE
    k := 'parcel'; who := 'courier_id';
    is_open := n ->> 'status' = 'ready' AND n ->> 'delivery_mode' = 'home' AND n ->> who IS NULL;
    was := coalesce(o ->> 'status' = 'ready' AND o ->> 'delivery_mode' = 'home' AND o ->> who IS NULL, false);
  END IF;
  IF NOT is_open THEN RETURN NULL; END IF;
  IF was AND NOT (k = 'ride' AND o ->> 'pickup_lat' IS NULL AND n ->> 'pickup_lat' IS NOT NULL) THEN RETURN NULL; END IF;
  BEGIN
    INSERT INTO job_dispatch (kind, job_id, from_at) VALUES (k, NEW.id, start)
    ON CONFLICT (kind, job_id) DO UPDATE SET from_at = EXCLUDED.from_at, wave = 0, team_alerted_at = NULL;
    IF TG_OP = 'UPDATE' AND NOT was THEN
      -- Given back: ask the others again, not the same one.
      DELETE FROM job_offers WHERE kind = k AND job_id = NEW.id AND declined_at IS NULL;
      IF o ->> who IS NOT NULL THEN
        INSERT INTO job_offers (kind, job_id, driver_id, wave, declined_at, note) VALUES (k, NEW.id, (o ->> who)::uuid, 0, now(), 'gave it back')
        ON CONFLICT (kind, job_id, driver_id) DO UPDATE SET declined_at = now(), note = 'gave it back';
      END IF;
    END IF;
    -- The app saves the pickup point a moment later: wait for it (or for the next minute).
    IF start <= now() AND NOT (k = 'ride' AND n ->> 'pickup_lat' IS NULL) THEN
      PERFORM public.dispatch_job(k, NEW.id);
      PERFORM public.call_function('push-send');
    END IF;
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'dispatch % %: %', k, NEW.id, SQLERRM;
  END;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.dispatch_job_on_open() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS dispatch_job_on_open ON public.ride_requests;
CREATE CONSTRAINT TRIGGER dispatch_job_on_open AFTER INSERT OR UPDATE OF status, driver_id, pickup_lat ON public.ride_requests
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.dispatch_job_on_open();
DROP TRIGGER IF EXISTS dispatch_job_on_open ON public.parcel_shipments;
CREATE CONSTRAINT TRIGGER dispatch_job_on_open AFTER INSERT OR UPDATE OF status, courier_id ON public.parcel_shipments
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.dispatch_job_on_open();

CREATE OR REPLACE FUNCTION public.job_sweep() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; n int := 0;
BEGIN
  FOR r IN SELECT kind, job_id FROM job_dispatch WHERE from_at <= now() AND (last_run_at IS NULL OR last_run_at < now() - interval '40 seconds')
            ORDER BY from_at LIMIT 200 FOR UPDATE SKIP LOCKED LOOP
    n := n + public.dispatch_job(r.kind, r.job_id);
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.job_sweep() FROM PUBLIC, anon, authenticated;

/** The driver's open offers. No passenger name or phone. */
CREATE OR REPLACE FUNCTION public.my_job_offers() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(x.j ORDER BY x.at DESC), '[]'::jsonb) FROM (
    SELECT o.created_at AS at, jsonb_build_object('job', 'ride', 'id', r.id, 'from', split_part(r.pickup, ',', 1), 'to', split_part(r.destination, ',', 1), 'distance_m', CASE WHEN o.distance_m < 50000 THEN o.distance_m END,
        'trip_km', round((public.distance_km(r.pickup_lat, r.pickup_lng, r.destination_lat, r.destination_lng) * 1.35)::numeric, 1), 'pay', r.fare, 'payment', r.payment_method, 'service', r.service_type,
        'luggage', r.luggage_count, 'passengers', r.passenger_count, 'scheduled', r.scheduled_time, 'offered_at', o.created_at) AS j
      FROM job_offers o JOIN ride_requests r ON r.id = o.job_id
     WHERE o.kind = 'ride' AND o.driver_id = auth.uid() AND o.declined_at IS NULL AND r.status = 'searching' AND public.job_driver_ok('ride', r.id, auth.uid())
    UNION ALL
    SELECT o.created_at, jsonb_build_object('job', 'parcel', 'id', s.id, 'from', v.name, 'to', split_part(s.address, ',', 1), 'distance_m', CASE WHEN o.distance_m < 50000 THEN o.distance_m END, 'trip_km', s.distance_km,
        'pay', (s.delivery_fee - round(s.delivery_fee * public.parcel_setting('courier_commission_pct', 15) / 100.0))::int, 'weight', s.weight_kg, 'pieces', s.pieces, 'offered_at', o.created_at)
      FROM job_offers o JOIN parcel_shipments s ON s.id = o.job_id JOIN vendors v ON v.id = s.forwarder_id
     WHERE o.kind = 'parcel' AND o.driver_id = auth.uid() AND o.declined_at IS NULL AND s.status = 'ready' AND public.job_driver_ok('parcel', s.id, auth.uid())
  ) x WHERE NOT public.courier_busy(auth.uid());
$$;
REVOKE ALL ON FUNCTION public.my_job_offers() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_job_offers() TO authenticated;

CREATE OR REPLACE FUNCTION public.decline_job_offer(p_kind text, p_job uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE job_offers SET declined_at = coalesce(declined_at, now()) WHERE kind = p_kind AND job_id = p_job AND driver_id = auth.uid();
$$;
REVOKE ALL ON FUNCTION public.decline_job_offer(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.decline_job_offer(text, uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 5. Accept, give back, no-show, cancel
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.accept_ride(p_ride uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests%ROWTYPE; p profiles%ROWTYPE;
BEGIN
  SELECT * INTO p FROM profiles WHERE id = auth.uid();
  IF p.id IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF p.provider_status NOT IN ('approved', 'active') OR p.provider_status IS NULL THEN RAISE EXCEPTION 'NOT_APPROVED: your driver account must be approved first' USING ERRCODE = '42501'; END IF;
  SELECT * INTO r FROM ride_requests WHERE id = p_ride FOR UPDATE;
  IF r.id IS NULL OR r.status <> 'searching' OR r.driver_id IS NOT NULL THEN RAISE EXCEPTION 'TAKEN: another driver already took this ride, or it was cancelled'; END IF;
  IF r.user_id = p.id THEN RAISE EXCEPTION 'OWN_RIDE: you cannot drive your own booking'; END IF;
  IF NOT public.job_driver_ok('ride', r.id, p.id) THEN RAISE EXCEPTION 'NOT_SUITABLE: your vehicle or approved services do not match this ride'; END IF;
  UPDATE ride_requests SET driver_id = p.id, driver_name = p.full_name, status = 'accepted' WHERE id = r.id;
  RETURN jsonb_build_object('status', 'accepted');
END $$;

/** The driver cannot come: the ride goes back to the others at once. */
CREATE OR REPLACE FUNCTION public.release_ride(p_ride uuid, p_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests%ROWTYPE;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND driver_id = auth.uid() FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'RIDE_NOT_FOUND'; END IF;
  IF r.status NOT IN ('accepted', 'arrived') THEN RAISE EXCEPTION 'TOO_LATE: the trip has started; complete it or call support'; END IF;
  UPDATE ride_requests SET driver_id = NULL, driver_name = NULL, status = 'searching', arrived_at = NULL WHERE id = r.id;
  INSERT INTO job_offers (kind, job_id, driver_id, wave, declined_at, note) VALUES ('ride', r.id, auth.uid(), 0, now(), left('gave it back: ' || coalesce(p_reason, '-'), 200))
  ON CONFLICT (kind, job_id, driver_id) DO UPDATE SET declined_at = now(), note = EXCLUDED.note;
  RETURN jsonb_build_object('status', 'searching');
END $$;

/** The passenger never came: possible 10 minutes after arrival. Refunded in full. */
CREATE OR REPLACE FUNCTION public.passenger_no_show(p_ride uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests%ROWTYPE; wait int := public.dispatch_setting('no_show_min', 10)::int;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND driver_id = auth.uid() FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'RIDE_NOT_FOUND'; END IF;
  IF r.status <> 'arrived' OR r.arrived_at IS NULL THEN RAISE EXCEPTION 'NOT_ARRIVED: go to the pickup first'; END IF;
  IF greatest(r.arrived_at, coalesce(r.scheduled_time, r.arrived_at)) > now() - make_interval(mins => wait) THEN RAISE EXCEPTION 'TOO_EARLY: wait % minutes at the pickup and call the passenger', wait; END IF;
  UPDATE ride_requests SET status = 'cancelled', cancellation_reason = 'Passenger did not come' WHERE id = r.id;
  RETURN jsonb_build_object('status', 'cancelled');
END $$;

CREATE OR REPLACE FUNCTION public.cancel_ride(p_ride_id uuid, p_reason text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO r FROM ride_requests WHERE id = p_ride_id AND user_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'RIDE_NOT_FOUND'; END IF;
  IF r.status NOT IN ('searching', 'pending', 'accepted', 'arrived') THEN RAISE EXCEPTION 'RIDE_NOT_CANCELLABLE'; END IF;
  -- The refund follows the cancellation (refund_cancelled_ride).
  UPDATE ride_requests SET status = 'cancelled', cancellation_reason = left(p_reason, 500) WHERE id = p_ride_id;
END $$;
REVOKE ALL ON FUNCTION public.accept_ride(uuid), public.release_ride(uuid, text), public.passenger_no_show(uuid), public.cancel_ride(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_ride(uuid), public.release_ride(uuid, text), public.passenger_no_show(uuid), public.cancel_ride(uuid, text) TO authenticated;

/** Phone notifications for the passenger and the driver at each step. */
CREATE OR REPLACE FUNCTION public.ride_push() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE en boolean; nm text; plate text; t text; b text;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NULL; END IF;
  BEGIN
    SELECT lower(coalesce(language, 'fr')) LIKE 'en%' INTO en FROM profiles WHERE id = NEW.user_id;
    SELECT split_part(coalesce(full_name, ''), ' ', 1), vehicle_plate INTO nm, plate FROM profiles WHERE id = NEW.driver_id;
    IF NEW.status = 'accepted' THEN
      t := CASE WHEN en THEN nm || ' is coming' ELSE nm || ' arrive' END;
      b := concat_ws(' · ', plate, CASE WHEN en THEN 'Open to see your PIN and follow the driver' ELSE 'Ouvrez pour voir votre code PIN et suivre le chauffeur' END);
    ELSIF NEW.status = 'arrived' THEN
      t := CASE WHEN en THEN 'Your driver is here' ELSE 'Votre chauffeur est là' END;
      b := concat_ws(' · ', plate, CASE WHEN en THEN 'Check the plate, then give your PIN' ELSE 'Vérifiez la plaque, puis donnez votre code PIN' END);
    ELSIF NEW.status = 'searching' THEN
      t := CASE WHEN en THEN 'We are finding you another driver' ELSE 'Nous cherchons un autre chauffeur' END;
      b := CASE WHEN en THEN 'Your driver could not come. Nothing to do on your side.' ELSE 'Votre chauffeur ne peut pas venir. Vous n''avez rien à faire.' END;
    ELSIF NEW.status = 'cancelled' AND coalesce(NEW.cancellation_reason, '') IN ('No driver was available', 'Passenger did not come') THEN
      t := CASE WHEN en THEN 'Ride cancelled' ELSE 'Course annulée' END;
      b := CASE WHEN NEW.cancellation_reason = 'No driver was available' THEN CASE WHEN en THEN 'No driver was available.' ELSE 'Aucun chauffeur disponible.' END
                ELSE CASE WHEN en THEN 'The driver waited at the pickup and left.' ELSE 'Le chauffeur a attendu au point de départ puis est reparti.' END END
           || CASE WHEN en THEN ' Anything paid is back in your wallet.' ELSE ' Tout paiement est remboursé sur votre portefeuille.' END;
    END IF;
    IF t IS NOT NULL THEN PERFORM public.push_notify(NEW.user_id, t, b, '/?open=journey', 'trip-' || left(NEW.id::text, 8), 15); END IF;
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
END $$;
REVOKE ALL ON FUNCTION public.ride_push() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS ride_push ON public.ride_requests;
CREATE TRIGGER ride_push AFTER UPDATE OF status ON public.ride_requests FOR EACH ROW EXECUTE FUNCTION public.ride_push();

/** Admin › Trips: rides waiting for a driver, and whether any vehicle fits. */
CREATE OR REPLACE FUNCTION public.admin_waiting_rides() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'from', split_part(r.pickup, ',', 1), 'to', split_part(r.destination, ',', 1), 'service', r.service_type, 'luggage', r.luggage_count,
      'passengers', r.passenger_count, 'scheduled', r.scheduled_time, 'minutes', greatest(floor(extract(epoch FROM now() - d.from_at) / 60), 0),
      'alerted', (SELECT count(*) FROM job_offers o WHERE o.kind = 'ride' AND o.job_id = r.id AND o.wave > 0), 'declined', (SELECT count(*) FROM job_offers o WHERE o.kind = 'ride' AND o.job_id = r.id AND o.declined_at IS NOT NULL),
      'suitable', (SELECT count(*) FROM profiles p WHERE p.role IN ('driver', 'owner') AND public.job_driver_ok('ride', r.id, p.id))) ORDER BY d.from_at), '[]'::jsonb)
    FROM ride_requests r JOIN job_dispatch d ON d.kind = 'ride' AND d.job_id = r.id WHERE r.status = 'searching' AND r.driver_id IS NULL);
END $$;
REVOKE ALL ON FUNCTION public.admin_waiting_rides() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_waiting_rides() TO authenticated;

-- ---------------------------------------------------------------------------
-- 6. Clean-up and timers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.dispatch_clean() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  DELETE FROM push_outbox WHERE created_at < now() - interval '2 days';
  DELETE FROM courier_offers WHERE created_at < now() - interval '30 days';
  DELETE FROM job_offers WHERE created_at < now() - interval '30 days';
$$;
REVOKE ALL ON FUNCTION public.dispatch_clean() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.forget_push_on_deletion() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.kind = 'deletion' AND NEW.status = 'completed' THEN
    DELETE FROM push_subscriptions WHERE user_id = NEW.user_id;
    DELETE FROM courier_offers WHERE driver_id = NEW.user_id;
    DELETE FROM job_offers WHERE driver_id = NEW.user_id;
    DELETE FROM vehicle_space WHERE driver_id = NEW.user_id;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.forget_push_on_deletion() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.resilience_sweep()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE n_drivers int := 0; n_shops int := 0; n_vendor int := 0; n_errands int := 0; n_rides int := 0; r record;
BEGIN
  -- Drivers online without a position for a while, and not on a trip or delivery.
  UPDATE profiles p SET is_online = false
  WHERE p.role = 'driver' AND p.is_online
    AND NOT EXISTS (SELECT 1 FROM user_locations l WHERE l.user_id = p.id AND l.updated_at > now() - make_interval(mins => public.resilience_setting('driver_stale_minutes', 10)::int))
    AND NOT EXISTS (SELECT 1 FROM ride_requests rr WHERE rr.driver_id = p.id AND rr.status IN ('accepted', 'arrived', 'in_progress'))
    AND NOT EXISTS (SELECT 1 FROM errands e WHERE e.driver_id = p.id AND e.status NOT IN ('searching', 'delivered', 'cancelled'))
    AND NOT EXISTS (SELECT 1 FROM parcel_shipments s WHERE s.courier_id = p.id AND s.status IN ('assigned', 'out_for_delivery'));
  GET DIAGNOSTICS n_drivers = ROW_COUNT;

  -- Shops open but silent: close them and tell the owner by SMS.
  FOR r IN UPDATE vendors SET is_open = false, auto_closed_at = now()
           WHERE is_open AND last_seen_at IS NOT NULL AND last_seen_at < now() - make_interval(mins => public.resilience_setting('shop_autoclose_minutes', 30)::int)
           RETURNING id, name, phone LOOP
    n_shops := n_shops + 1;
    INSERT INTO channel_outbox (channel, phone, body)
    SELECT 'sms', public.channel_phone(r.phone), format('MboaExpress: %s a été fermée automatiquement (plus de connexion depuis 30 min). Rouvrez-la dans l''application dès que le courant ou le réseau revient.', r.name)
    WHERE length(regexp_replace(coalesce(r.phone, ''), '\D', '', 'g')) >= 8;
  END LOOP;

  -- Shop orders the shop never accepted: refund the customer (SMS by errand_notify).
  FOR r IN SELECT id FROM errands
           WHERE kind = 'vendor' AND vendor_status = 'pending' AND status = 'searching'
             AND created_at < now() - make_interval(mins => public.resilience_setting('vendor_accept_minutes', 15)::int) LOOP
    PERFORM public.errand_refund(r.id, 'The shop did not answer in time: full refund');
    UPDATE errands SET vendor_status = 'rejected' WHERE id = r.id;
    PERFORM public.errand_log(r.id, 'cancelled', 'Automatic: the shop did not answer');
    n_vendor := n_vendor + 1;
  END LOOP;

  -- Errands no courier took (not scheduled for later): refund. A shop order that
  -- is ready follows its own deadline (shelf_hold_sweep); one still being
  -- prepared gets at least the shop's preparation time.
  FOR r IN SELECT e.id, e.kind FROM errands e LEFT JOIN vendors v ON v.id = e.vendor_id
           WHERE e.status = 'searching' AND e.driver_id IS NULL AND (e.kind <> 'vendor' OR e.vendor_status = 'accepted')
             AND coalesce(e.scheduled_for, e.created_at) < now() - make_interval(mins => greatest(public.resilience_setting('errand_search_minutes', 45)::int,
                                                                                    CASE WHEN e.kind = 'vendor' THEN coalesce(v.prep_minutes, 0) + 15 ELSE 0 END))
           FOR UPDATE OF e SKIP LOCKED LOOP
    IF r.kind = 'vendor' THEN
      PERFORM public.return_to_shelf(r.id, 'No courier was available: full refund');
    ELSE
      PERFORM public.errand_refund(r.id, 'No courier was available: full refund');
      PERFORM public.errand_log(r.id, 'cancelled', 'Automatic: no courier available');
    END IF;
    n_errands := n_errands + 1;
  END LOOP;

  -- Ride requests no driver accepted (not scheduled for later).
  -- Counted again from the moment a driver gave the ride back.
  FOR r IN UPDATE ride_requests q SET status = 'cancelled', cancellation_reason = 'No driver was available'
           WHERE status = 'searching' AND driver_id IS NULL
             AND greatest(coalesce(scheduled_time, created_at), (SELECT d.from_at FROM job_dispatch d WHERE d.kind = 'ride' AND d.job_id = q.id)) < now() - make_interval(mins => public.resilience_setting('ride_search_minutes', 20)::int)
           RETURNING id, user_id, booking_channel LOOP
    n_rides := n_rides + 1;
    -- App bookings get an SMS too (channel bookings are told by channel_notify_status).
    IF coalesce(r.booking_channel, 'app') NOT IN ('whatsapp', 'sms', 'ussd', 'voice') AND public.resilience_setting('sms_backup_app_rides', 1) > 0 THEN
      INSERT INTO channel_outbox (channel, phone, body, ride_id)
      SELECT 'sms', public.channel_phone(p.phone), 'MboaExpress: aucun chauffeur n''était disponible, votre demande est annulée. Tout paiement est remboursé sur votre portefeuille. Réessayez, ou réservez par SMS/USSD.', r.id
      FROM profiles p WHERE p.id = r.user_id AND length(regexp_replace(coalesce(p.phone, ''), '\D', '', 'g')) >= 8;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('drivers_offline', n_drivers, 'shops_closed', n_shops, 'shop_orders_refunded', n_vendor, 'errands_refunded', n_errands, 'rides_cancelled', n_rides);
END $function$;
REVOKE ALL ON FUNCTION public.resilience_sweep() FROM PUBLIC, anon, authenticated;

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
    ('mboa-dispatch', '* * * * *', 'SELECT public.dispatch_sweep(); SELECT public.job_sweep()'),
    ('mboa-vehicle-scan', '*/10 * * * *', 'SELECT public.vehicle_scan()'),
    ('mboa-send', '* * * * *', 'SELECT public.call_function(''push-send''); SELECT public.call_function(''summary-mailer'')'),
    ('mboa-shelf-hold', '* * * * *', 'SELECT public.shelf_hold_sweep()'),
    ('mboa-resilience-sweep', '*/5 * * * *', 'SELECT public.resilience_sweep()'),
    ('mboa-security-scan', '7 * * * *', 'SELECT public.run_security_scan()'),
    ('mboaexpress-privacy-daily', '30 2 * * *', 'SELECT public.process_due_deletions(); SELECT public.purge_expired_personal_data()'),
    ('mboa-device-retention', '17 3 * * *', 'SELECT public.device_retention()'),
    ('mboa-expire-gifts', '20 3 * * *', 'SELECT public.expire_gifts()'),
    ('mboa-clean-summaries', '40 3 * * *', 'SELECT public.clean_summaries()'),
    ('mboa-dispatch-clean', '50 3 * * *', 'SELECT public.dispatch_clean()'),
    ('mboa-household-reminders', '0 8 * * *', 'SELECT public.queue_household_reminders()')) x(name, at, cmd) LOOP
    PERFORM cron.schedule(t.name, t.at, t.cmd);
    n := n + 1;
  END LOOP;
  RETURN n;
END $function$;
REVOKE ALL ON FUNCTION public.ensure_timers() FROM PUBLIC, anon, authenticated;
SELECT public.ensure_timers();

-- Rides and parcels already waiting join the search.
INSERT INTO public.job_dispatch (kind, job_id, from_at)
SELECT 'ride', id, greatest(now(), scheduled_time - interval '90 minutes') FROM public.ride_requests WHERE status = 'searching' AND driver_id IS NULL
UNION ALL SELECT 'parcel', id, now() FROM public.parcel_shipments WHERE status = 'ready' AND delivery_mode = 'home' AND courier_id IS NULL
ON CONFLICT (kind, job_id) DO NOTHING;
