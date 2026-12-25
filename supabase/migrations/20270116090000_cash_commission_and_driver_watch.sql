-- Commission on cash trips, and drivers whose trips are cancelled too often.
-- Safe to run twice.

INSERT INTO app_settings (key, value) VALUES
  ('cash_commission', '{"enabled": true, "limit": 2000, "limit_trusted": 5000, "trusted_trips": 50, "trusted_rating": 4.5, "warn_pct": 50}'),
  ('driver_watch', '{"enabled": true, "days": 30, "min_trips": 10, "watch_pct": 20, "alert_pct": 35, "signs_watch": 2, "signs_alert": 3}')
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 1. Cash trips: the driver keeps the cash and owes our share. It is taken from
--    the wallet as soon as there is money in it (the wallet never goes below 0).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cash_dues (
  job_kind text NOT NULL CHECK (job_kind IN ('ride', 'errand')),
  job_id uuid NOT NULL,
  driver_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  amount integer NOT NULL CHECK (amount > 0),
  collected integer NOT NULL DEFAULT 0 CHECK (collected BETWEEN 0 AND amount),
  forgiven_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (job_kind, job_id)
);
CREATE INDEX IF NOT EXISTS cash_dues_open ON cash_dues (driver_id, created_at) WHERE collected < amount AND forgiven_at IS NULL;
ALTER TABLE cash_dues ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON cash_dues FROM anon, authenticated;
GRANT SELECT ON cash_dues TO authenticated;
DROP POLICY IF EXISTS cash_dues_read ON cash_dues;
CREATE POLICY cash_dues_read ON cash_dues FOR SELECT TO authenticated USING (driver_id = auth.uid() OR public.is_admin());

CREATE OR REPLACE FUNCTION public.cash_rule(p_key text)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$ SELECT (value ->> p_key)::numeric FROM app_settings WHERE key = 'cash_commission' $f$;
CREATE OR REPLACE FUNCTION public.driver_owes(p_driver uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT (SELECT coalesce(sum(amount - collected), 0) FROM cash_dues WHERE driver_id = p_driver AND forgiven_at IS NULL AND collected < amount)::int
       + (SELECT coalesce(sum(amount), 0) FROM driver_tax WHERE driver_id = p_driver AND status = 'due' AND cash)::int;
$f$;
CREATE OR REPLACE FUNCTION public.driver_trusted(p_driver uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT (SELECT count(*) FROM (SELECT 1 FROM ride_requests WHERE driver_id = p_driver AND status = 'completed' LIMIT cash_rule('trusted_trips')::int) x) >= cash_rule('trusted_trips')
     AND coalesce((SELECT avg(rating) FROM (SELECT rating FROM ride_reviews WHERE driver_id = p_driver ORDER BY created_at DESC LIMIT 50) y), 0) >= cash_rule('trusted_rating');
$f$;
CREATE OR REPLACE FUNCTION public.cash_limit(p_driver uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$ SELECT CASE WHEN driver_trusted(p_driver) THEN cash_rule('limit_trusted') ELSE cash_rule('limit') END::int $f$;
CREATE OR REPLACE FUNCTION public.cash_blocked(p_driver uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT coalesce((SELECT (value ->> 'enabled')::boolean FROM app_settings WHERE key = 'cash_commission'), false) AND driver_owes(p_driver) >= cash_limit(p_driver);
$f$;
REVOKE ALL ON FUNCTION public.cash_rule(text), public.driver_owes(uuid), public.driver_trusted(uuid), public.cash_limit(uuid), public.cash_blocked(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.collect_driver_tax(p_driver uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE t driver_tax%ROWTYPE; n int := 0; c cash_dues%ROWTYPE; part int; taken int := 0;
BEGIN
  FOR t IN SELECT * FROM driver_tax WHERE driver_id = p_driver AND status = 'due' AND cash ORDER BY created_at FOR UPDATE LOOP
    UPDATE profiles SET wallet_balance = wallet_balance - t.amount WHERE id = p_driver AND wallet_balance >= t.amount;
    EXIT WHEN NOT FOUND;
    UPDATE driver_tax SET status = 'collected', collected_at = now() WHERE ride_id = t.ride_id;
    INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description, ride_id)
    VALUES (p_driver, 'debit', 'Tax', t.amount, 'completed', 'TAX-' || upper(substr(replace(t.ride_id::text, '-', ''), 1, 12)), 'Driver tax on a cash ride, paid to the tax office for you', t.ride_id);
    n := n + t.amount;
  END LOOP;
  -- Then our share of the cash trips, oldest first, in parts if needed.
  FOR c IN SELECT * FROM cash_dues WHERE driver_id = p_driver AND forgiven_at IS NULL AND collected < amount ORDER BY created_at FOR UPDATE LOOP
    part := least(c.amount - c.collected, (SELECT coalesce(wallet_balance, 0) FROM profiles WHERE id = p_driver FOR UPDATE));
    EXIT WHEN part <= 0;
    UPDATE profiles SET wallet_balance = wallet_balance - part WHERE id = p_driver;
    UPDATE cash_dues SET collected = collected + part WHERE job_kind = c.job_kind AND job_id = c.job_id;
    taken := taken + part;
  END LOOP;
  IF taken > 0 THEN
    INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description)
    VALUES (p_driver, 'debit', 'Commission', taken, 'completed', 'COM-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)), 'MboaExpress commission on cash trips');
  END IF;
  RETURN n + taken;
END $function$;

-- Money arrives in a driver's wallet, whatever the way: what is owed is taken first.
CREATE OR REPLACE FUNCTION public.collect_on_credit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
BEGIN
  IF EXISTS (SELECT 1 FROM cash_dues WHERE driver_id = NEW.id AND forgiven_at IS NULL AND collected < amount) THEN PERFORM collect_driver_tax(NEW.id); END IF;
  RETURN NULL;
END $f$;
REVOKE ALL ON FUNCTION public.collect_on_credit() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS collect_on_credit ON profiles;
CREATE TRIGGER collect_on_credit AFTER UPDATE OF wallet_balance ON profiles FOR EACH ROW WHEN (NEW.wallet_balance > OLD.wallet_balance) EXECUTE FUNCTION public.collect_on_credit();

CREATE OR REPLACE FUNCTION public.add_cash_due(p_kind text, p_job uuid, p_driver uuid, p_amount integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE was int; now_owes int; lim int; warn numeric; en boolean;
BEGIN
  IF p_driver IS NULL OR coalesce(p_amount, 0) <= 0 OR NOT coalesce((SELECT (value ->> 'enabled')::boolean FROM app_settings WHERE key = 'cash_commission'), false) THEN RETURN; END IF;
  was := driver_owes(p_driver);
  INSERT INTO cash_dues (job_kind, job_id, driver_id, amount) VALUES (p_kind, p_job, p_driver, p_amount) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM collect_driver_tax(p_driver);
  now_owes := driver_owes(p_driver); lim := cash_limit(p_driver); warn := lim * cash_rule('warn_pct') / 100;
  SELECT lower(coalesce(language, 'fr')) LIKE 'en%' INTO en FROM profiles WHERE id = p_driver;
  BEGIN
    IF now_owes >= lim AND was < lim THEN
      PERFORM push_notify(p_driver, CASE WHEN en THEN 'Cash trips are paused' ELSE 'Courses en espèces en pause' END,
        CASE WHEN en THEN 'You owe ' || now_owes || ' FCFA. Top up your wallet to get them back at once.' ELSE 'Vous devez ' || now_owes || ' FCFA. Rechargez votre portefeuille pour les retrouver tout de suite.' END, '/?open=wallet', 'cash-due', 1440);
    ELSIF now_owes >= warn AND was < warn THEN
      PERFORM push_notify(p_driver, CASE WHEN en THEN 'Commission to pay' ELSE 'Commission à régler' END,
        CASE WHEN en THEN 'You owe ' || now_owes || ' FCFA on cash trips. At ' || lim || ', cash trips stop.' ELSE 'Vous devez ' || now_owes || ' FCFA sur vos courses en espèces. À ' || lim || ', elles s’arrêtent.' END, '/?open=wallet', 'cash-due', 1440);
    END IF;
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'cash due push: %', SQLERRM; END;
END $f$;
REVOKE ALL ON FUNCTION public.add_cash_due(text, uuid, uuid, integer) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.note_cash_commission()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE e driver_earnings%ROWTYPE;
BEGIN
  IF TG_TABLE_NAME = 'errands' THEN
    -- The courier kept the goods money, our fees and the bonus already paid to the wallet.
    IF NEW.status = 'delivered' AND OLD.status IS DISTINCT FROM 'delivered' AND NEW.payment_method = 'cash' AND NEW.kind <> 'vendor' THEN
      PERFORM add_cash_due('errand', NEW.id, NEW.driver_id, (NEW.delivery_fee - coalesce(NEW.driver_earning, 0) + NEW.courier_bonus + NEW.service_fee)::int);
    END IF;
    RETURN NULL;
  END IF;
  IF NEW.status = 'completed' AND NEW.driver_id IS NOT NULL AND coalesce(NEW.payment_method, 'Cash') ILIKE 'cash%' THEN
    SELECT * INTO e FROM driver_earnings WHERE ride_id = NEW.id;
    IF e.ride_id IS NOT NULL THEN PERFORM add_cash_due('ride', NEW.id, NEW.driver_id, (coalesce(NEW.fare, 0) + NEW.promo_amount - e.amount - e.tax_withheld)::int); END IF;
  END IF;
  RETURN NULL;
END $f$;
REVOKE ALL ON FUNCTION public.note_cash_commission() FROM PUBLIC, anon, authenticated;
-- After the earning is written (record_driver_earning) and before the discount is paid (zy_promo_on_ride).
DROP TRIGGER IF EXISTS zx_note_cash_commission ON ride_requests;
CREATE TRIGGER zx_note_cash_commission AFTER UPDATE OF status, payment_method ON ride_requests FOR EACH ROW EXECUTE FUNCTION public.note_cash_commission();
DROP TRIGGER IF EXISTS zx_note_cash_commission ON errands;
CREATE TRIGGER zx_note_cash_commission AFTER UPDATE OF status ON errands FOR EACH ROW EXECUTE FUNCTION public.note_cash_commission();

CREATE OR REPLACE FUNCTION public.my_cash_status()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE s jsonb := (SELECT value FROM app_settings WHERE key = 'cash_commission'); me uuid := auth.uid();
BEGIN
  IF NOT EXISTS (SELECT 1 FROM profiles WHERE id = me AND role IN ('driver', 'owner')) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object('enabled', (s ->> 'enabled')::boolean, 'owed', driver_owes(me), 'limit', cash_limit(me), 'warn', round(cash_limit(me) * (s ->> 'warn_pct')::numeric / 100), 'blocked', cash_blocked(me),
    'trusted', driver_trusted(me), 'limit_trusted', s -> 'limit_trusted', 'trusted_trips', s -> 'trusted_trips', 'trusted_rating', s -> 'trusted_rating',
    'paid_30', (SELECT coalesce(sum(amount), 0) FROM wallet_transactions WHERE user_id = me AND method = 'Commission' AND created_at > now() - interval '30 days'));
END $f$;
REVOKE ALL ON FUNCTION public.my_cash_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_cash_status() TO authenticated;

CREATE OR REPLACE FUNCTION public.job_driver_ok(p_kind text, p_job uuid, p_driver uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT CASE p_kind
    WHEN 'ride' THEN EXISTS (SELECT 1 FROM ride_requests r JOIN profiles p ON p.id = p_driver LEFT JOIN airports a ON a.id = r.airport_id
      WHERE r.id = p_job AND r.status = 'searching' AND r.driver_id IS NULL AND r.user_id IS DISTINCT FROM p_driver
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

CREATE OR REPLACE FUNCTION public.accept_ride(p_ride uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r ride_requests%ROWTYPE; p profiles%ROWTYPE;
BEGIN
  SELECT * INTO p FROM profiles WHERE id = auth.uid();
  IF p.id IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF p.provider_status NOT IN ('approved', 'active') OR p.provider_status IS NULL THEN RAISE EXCEPTION 'NOT_APPROVED: your driver account must be approved first' USING ERRCODE = '42501'; END IF;
  IF p.role = 'driver' AND public.driver_papers_block(p.id) THEN RAISE EXCEPTION 'PAPERS: a transport paper is missing or out of date, open My file' USING ERRCODE = '42501'; END IF;
  SELECT * INTO r FROM ride_requests WHERE id = p_ride FOR UPDATE;
  IF r.id IS NULL OR r.status <> 'searching' OR r.driver_id IS NOT NULL THEN RAISE EXCEPTION 'TAKEN: another driver already took this ride, or it was cancelled'; END IF;
  IF public.waits_for_card(r.payment_method, r.payment_status) THEN RAISE EXCEPTION 'NOT_PAID: the card payment is not confirmed yet'; END IF;
  IF r.user_id = p.id THEN RAISE EXCEPTION 'OWN_RIDE: you cannot drive your own booking'; END IF;
  IF r.promo_amount > 0 AND share_a_device(r.user_id, p.id) THEN RAISE EXCEPTION 'OWN_RIDE: you cannot drive a discounted ride booked on your own phone'; END IF;
  IF coalesce(r.payment_method, 'Cash') ILIKE 'cash%' AND cash_blocked(p.id) THEN RAISE EXCEPTION 'CASH_PAUSED: cash trips are paused until you top up your wallet'; END IF;
  IF NOT public.job_driver_ok('ride', r.id, p.id) THEN RAISE EXCEPTION 'NOT_SUITABLE: your vehicle or approved services do not match this ride'; END IF;
  UPDATE ride_requests SET driver_id = p.id, driver_name = p.full_name, status = 'accepted' WHERE id = r.id;
  RETURN jsonb_build_object('status', 'accepted');
END $function$;

CREATE OR REPLACE FUNCTION public.accept_errand(p_errand uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE e errands%ROWTYPE;
BEGIN
  SELECT * INTO e FROM errands WHERE id = p_errand FOR UPDATE;
  IF e.id IS NULL OR e.status <> 'searching' THEN RAISE EXCEPTION 'ERRAND_TAKEN: someone else took it'; END IF;
  IF e.kind = 'vendor' AND e.vendor_status NOT IN ('accepted', 'ready') THEN RAISE EXCEPTION 'NOT_READY: the shop has not accepted this order yet'; END IF;
  IF e.customer_id = auth.uid() THEN RAISE EXCEPTION 'OWN_ERRAND'; END IF;
  IF NOT public.errand_driver_ok(e.kind) THEN RAISE EXCEPTION 'NOT_ALLOWED: switch on Errands (approved drivers)' USING ERRCODE = '42501'; END IF;
  IF e.payment_method = 'cash' AND cash_blocked(auth.uid()) THEN RAISE EXCEPTION 'CASH_PAUSED: cash trips are paused until you top up your wallet'; END IF;
  IF courier_zone(auth.uid(), e.market_lat, e.market_lng, e.lat, e.lng) IS NOT NULL THEN RAISE EXCEPTION 'MOTO_ZONE: motos are not allowed in %', courier_zone(auth.uid(), e.market_lat, e.market_lng, e.lat, e.lng); END IF;
  IF EXISTS (SELECT 1 FROM errands WHERE driver_id = auth.uid() AND status NOT IN ('delivered', 'cancelled')) THEN
    RAISE EXCEPTION 'ACTIVE_ERRAND: finish your current errand first';
  END IF;
  UPDATE errands SET driver_id = auth.uid(), status = 'accepted', accepted_at = now(), updated_at = now() WHERE id = e.id;
  PERFORM public.errand_log(e.id, 'accepted', (SELECT split_part(full_name, ' ', 1) FROM profiles WHERE id = auth.uid()));
  RETURN jsonb_build_object('status', 'accepted');
END $function$;

CREATE OR REPLACE FUNCTION public.dispatch_errand(p_errand uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE e errands%ROWTYPE; d errand_dispatch%ROWTYPE; r record; w int; n int := 0; mins numeric; bonus int; raised boolean;
  la double precision; ln double precision; radius double precision; lim int; fr boolean;
  hour int := extract(hour FROM now() AT TIME ZONE 'Africa/Douala');
BEGIN
  IF public.dispatch_setting('enabled', 1) <= 0 THEN RETURN 0; END IF;
  SELECT * INTO e FROM errands WHERE id = p_errand FOR UPDATE;
  SELECT * INTO d FROM errand_dispatch WHERE errand_id = p_errand;
  IF e.id IS NULL OR d.errand_id IS NULL OR NOT public.errand_needs_courier(e) OR d.from_at > now() THEN RETURN 0; END IF;
  la := coalesce(e.market_lat, e.lat); ln := coalesce(e.market_lng, e.lng);
  mins := extract(epoch FROM now() - d.from_at) / 60;

  bonus := greatest(e.courier_bonus, least(public.dispatch_setting('bonus_max', 300),
    public.dispatch_setting('bonus_step', 150) * floor(mins / greatest(public.dispatch_setting('bonus_after_min', 4), 1)))::int);
  raised := bonus > e.courier_bonus;
  IF raised THEN
    UPDATE errands SET courier_bonus = bonus WHERE id = e.id;
    PERFORM public.errand_log(e.id, 'courier_bonus', bonus || ' FCFA');
  END IF;

  w := d.wave;
  LOOP
    w := least(w + 1, 3);
    radius := 1000 * CASE w WHEN 1 THEN public.dispatch_setting('near_km', 3) WHEN 2 THEN public.dispatch_setting('wide_km', 6) ELSE public.dispatch_setting('max_km', 15) END;
    lim := CASE w WHEN 1 THEN public.dispatch_setting('near_couriers', 5) WHEN 2 THEN public.dispatch_setting('wide_couriers', 15) ELSE 100 END;
    INSERT INTO courier_offers (errand_id, driver_id, wave, distance_m)
    SELECT e.id, c.id, w, round(c.dist)::int FROM (
      SELECT p.id, CASE WHEN l.updated_at > now() - interval '30 minutes' THEN public.geo_distance_m(l.latitude, l.longitude, la, ln) END AS dist, public.on_shift(p.id, la, ln) AS shift
        FROM profiles p LEFT JOIN user_locations l ON l.user_id = p.id
       WHERE p.errands_enabled AND p.id <> e.customer_id AND public.errand_driver_ok(e.kind, p.id) AND public.courier_zone(p.id, e.market_lat, e.market_lng, e.lat, e.lng) IS NULL AND NOT (e.payment_method = 'cash' AND public.cash_blocked(p.id))
         AND (p.is_online OR (w = 3 AND NOT p.offline_by_choice AND hour BETWEEN 6 AND 21 AND EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = p.id)))
         AND NOT EXISTS (SELECT 1 FROM courier_offers o WHERE o.errand_id = e.id AND o.driver_id = p.id)
         AND NOT public.courier_busy(p.id) AND NOT public.is_isolated(p.id)) c
     WHERE c.shift OR (c.dist <= radius) OR (w = 3 AND c.dist IS NULL)
     ORDER BY c.shift DESC, c.dist NULLS LAST LIMIT lim
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    EXIT WHEN n > 0 OR w = 3;
  END LOOP;

  FOR r IN SELECT o.driver_id, o.distance_m, o.created_at = now() AS fresh, lower(coalesce(p.language, 'fr')) LIKE 'en%' AS en
             FROM courier_offers o JOIN profiles p ON p.id = o.driver_id
            WHERE o.errand_id = e.id AND o.declined_at IS NULL AND (raised OR o.created_at = now()) AND NOT public.courier_busy(o.driver_id) LOOP
    PERFORM public.push_notify(r.driver_id,
      CASE WHEN r.en THEN 'Delivery: earn ' ELSE 'Livraison : gagnez ' END || public.courier_pay(e.delivery_fee, bonus) || ' FCFA',
      concat_ws(' · ', CASE WHEN r.distance_m < 50000 THEN CASE WHEN r.en THEN 'Pick-up ' ELSE 'Retrait à ' END || round(r.distance_m / 1000.0, 1) || CASE WHEN r.en THEN ' km away' ELSE ' km' END END,
        CASE WHEN bonus > 0 THEN CASE WHEN r.en THEN 'includes a ' || bonus || ' FCFA bonus' ELSE 'dont ' || bonus || ' FCFA de bonus' END END,
        CASE WHEN r.en THEN 'Open to accept' ELSE 'Ouvrez pour accepter' END),
      '/?open=derrands', 'errand-' || left(e.id::text, 8), 5);
  END LOOP;

  IF d.team_alerted_at IS NULL AND mins >= public.dispatch_setting('team_alert_min', 10) THEN
    UPDATE errand_dispatch SET team_alerted_at = now() WHERE errand_id = e.id;
    PERFORM public.errand_log(e.id, 'team_alerted', 'No courier after ' || floor(mins) || ' min');
    FOR r IN SELECT DISTINCT p.id FROM profiles p JOIN push_subscriptions s ON s.user_id = p.id WHERE p.role = 'admin' LOOP
      PERFORM public.push_notify(r.id, 'Order without a courier', e.code || ' has waited ' || floor(mins) || ' min. Call a courier or the customer.', '/?open=aerrands', 'team-' || left(e.id::text, 8), 15);
    END LOOP;
  END IF;
  UPDATE errand_dispatch SET wave = w, last_run_at = now() WHERE errand_id = e.id;
  RETURN n;
END $function$;

CREATE OR REPLACE FUNCTION public.my_courier_offers()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'code', e.code, 'kind', e.kind, 'from', split_part(e.market_name, ',', 1), 'to', split_part(e.address, ',', 1),
      'distance_m', CASE WHEN o.distance_m < 50000 THEN o.distance_m END, 'trip_km', e.distance_km, 'pay', public.courier_pay(e.delivery_fee, e.courier_bonus), 'bonus', e.courier_bonus,
      'cash', e.payment_method = 'cash', 'goods', CASE WHEN e.kind = 'market' THEN e.estimate END, 'ready', e.vendor_status = 'ready', 'hold_until', e.vendor_hold_until, 'offered_at', o.created_at)
      ORDER BY o.created_at DESC), '[]'::jsonb)
  FROM courier_offers o JOIN errands e ON e.id = o.errand_id
  WHERE o.driver_id = auth.uid() AND o.declined_at IS NULL AND public.errand_needs_courier(e) AND public.errand_driver_ok(e.kind) AND public.courier_zone(auth.uid(), e.market_lat, e.market_lng, e.lat, e.lng) IS NULL AND NOT (e.payment_method = 'cash' AND public.cash_blocked(auth.uid())) AND NOT public.courier_busy(auth.uid());
$function$;

-- ---------------------------------------------------------------------------
-- 2. Trips that end before they start: who gave them back or saw them cancelled
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS driver_drops (
  job_kind text NOT NULL CHECK (job_kind IN ('ride', 'errand')),
  job_id uuid NOT NULL,
  driver_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('given_back', 'cancelled_before', 'cancelled_at_pickup', 'no_show')),
  reason text,
  asked boolean NOT NULL DEFAULT false,      -- the passenger says the driver asked them to cancel
  watch_until timestamptz,                   -- look at the driver's position until then
  seen_at_destination boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (job_kind, job_id, driver_id)
);
CREATE INDEX IF NOT EXISTS driver_drops_driver ON driver_drops (driver_id, created_at);
CREATE INDEX IF NOT EXISTS driver_drops_open ON driver_drops (watch_until) WHERE NOT seen_at_destination AND watch_until IS NOT NULL;
CREATE TABLE IF NOT EXISTS driver_watch (
  driver_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  level text NOT NULL DEFAULT 'ok' CHECK (level IN ('ok', 'watch', 'alert')),
  level_at timestamptz NOT NULL DEFAULT now(),
  decision text CHECK (decision IN ('fine', 'warned')), note text CHECK (length(note) <= 500),
  reviewed_at timestamptz, reviewed_by uuid
);
ALTER TABLE driver_drops ENABLE ROW LEVEL SECURITY; ALTER TABLE driver_watch ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON driver_drops, driver_watch FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.note_driver_drop()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE k text; d uuid := OLD.driver_id; why text; far boolean := false; o jsonb := to_jsonb(OLD); l user_locations%ROWTYPE;
BEGIN
  BEGIN
    -- What the team does is not held against the driver.
    IF d IS NULL OR (auth.uid() IS NOT NULL AND auth.uid() <> d AND is_admin()) THEN RETURN NULL; END IF;
    IF NEW.driver_id IS NULL AND NEW.status = 'searching' THEN
      k := 'given_back'; why := coalesce(nullif(current_setting('mboa.release_reason', true), ''), CASE WHEN auth.uid() IS NULL THEN 'Did not confirm in time' END);
    ELSIF TG_TABLE_NAME = 'ride_requests' AND NEW.status = 'cancelled' AND OLD.status IN ('accepted', 'arrived') THEN
      why := to_jsonb(NEW) ->> 'cancellation_reason';
      k := CASE WHEN why = 'Passenger did not come' THEN 'no_show' WHEN OLD.status = 'arrived' THEN 'cancelled_at_pickup' ELSE 'cancelled_before' END;
      IF k <> 'no_show' THEN why := coalesce(nullif(current_setting('mboa.cancel_why', true), ''), why); END IF;
    END IF;
    IF k IS NULL THEN RETURN NULL; END IF;
    IF TG_TABLE_NAME = 'ride_requests' AND o ->> 'destination_lat' IS NOT NULL AND o ->> 'pickup_lat' IS NOT NULL THEN
      SELECT * INTO l FROM user_locations WHERE user_id = d;
      -- Only a real distance to travel means something.
      far := geo_distance_m((o ->> 'pickup_lat')::float8, (o ->> 'pickup_lng')::float8, (o ->> 'destination_lat')::float8, (o ->> 'destination_lng')::float8) >= 1500
         AND (l.user_id IS NULL OR geo_distance_m(l.latitude, l.longitude, (o ->> 'destination_lat')::float8, (o ->> 'destination_lng')::float8) >= 1000);
    END IF;
    INSERT INTO driver_drops (job_kind, job_id, driver_id, kind, reason, asked, watch_until)
    VALUES (CASE WHEN TG_TABLE_NAME = 'errands' THEN 'errand' ELSE 'ride' END, OLD.id, d, k, left(why, 200), k LIKE 'cancelled%' AND coalesce(current_setting('mboa.driver_asked', true), '') = '1', CASE WHEN far THEN now() + interval '90 minutes' END)
    ON CONFLICT (job_kind, job_id, driver_id) DO NOTHING;
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'driver drop: %', SQLERRM; END;
  RETURN NULL;
END $f$;
REVOKE ALL ON FUNCTION public.note_driver_drop() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS note_driver_drop ON ride_requests;
CREATE TRIGGER note_driver_drop AFTER UPDATE OF status, driver_id ON ride_requests FOR EACH ROW EXECUTE FUNCTION public.note_driver_drop();
DROP TRIGGER IF EXISTS note_driver_drop ON errands;
CREATE TRIGGER note_driver_drop AFTER UPDATE OF status, driver_id ON errands FOR EACH ROW EXECUTE FUNCTION public.note_driver_drop();

-- The figures of one driver since the last review. A person decides, never this function.
CREATE OR REPLACE FUNCTION public.driver_watch_stats(p_driver uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE s jsonb := (SELECT value FROM app_settings WHERE key = 'driver_watch'); since timestamptz; done int; g int; b int; a int; n int; seen int; asked_n int; total int; pct numeric; signs int;
BEGIN
  since := greatest(now() - make_interval(days => (s ->> 'days')::int), (SELECT reviewed_at FROM driver_watch WHERE driver_id = p_driver));
  SELECT (SELECT count(*) FROM ride_requests WHERE driver_id = p_driver AND status = 'completed' AND completed_at > since)
       + (SELECT count(*) FROM errands WHERE driver_id = p_driver AND status = 'delivered' AND delivered_at > since) INTO done;
  SELECT count(*) FILTER (WHERE kind = 'given_back'), count(*) FILTER (WHERE kind = 'cancelled_before'), count(*) FILTER (WHERE kind = 'cancelled_at_pickup'), count(*) FILTER (WHERE kind = 'no_show'),
         count(*) FILTER (WHERE seen_at_destination), count(*) FILTER (WHERE asked)
    INTO g, b, a, n, seen, asked_n FROM driver_drops WHERE driver_id = p_driver AND created_at > since;
  signs := (SELECT count(*) FROM driver_drops WHERE driver_id = p_driver AND created_at > since AND (seen_at_destination OR asked));
  total := done + g + b + a + n;
  -- A passenger who does not come is not the driver's doing: shown, not counted.
  pct := CASE WHEN total > 0 THEN round(100.0 * (g + b + a) / total) ELSE 0 END;
  RETURN jsonb_build_object('since', since, 'done', done, 'given_back', g, 'cancelled_before', b, 'cancelled_at_pickup', a, 'no_show', n, 'seen', seen, 'asked', asked_n, 'total', total, 'pct', pct,
    'level', CASE WHEN NOT (s ->> 'enabled')::boolean THEN 'ok'
      WHEN signs >= (s ->> 'signs_alert')::int OR (total >= (s ->> 'min_trips')::int AND pct >= (s ->> 'alert_pct')::numeric) THEN 'alert'
      WHEN signs >= (s ->> 'signs_watch')::int OR (total >= (s ->> 'min_trips')::int AND pct >= (s ->> 'watch_pct')::numeric) THEN 'watch' ELSE 'ok' END);
END $f$;
REVOKE ALL ON FUNCTION public.driver_watch_stats(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.driver_watch_sweep()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE d record; s jsonb; was text; n int := 0; en boolean; r record;
BEGIN
  -- The trip was cancelled, yet the driver is at the destination, without another trip in between.
  UPDATE driver_drops x SET seen_at_destination = true
    FROM ride_requests q, user_locations l
   WHERE x.job_kind = 'ride' AND NOT x.seen_at_destination AND x.watch_until > now() - interval '10 minutes' AND q.id = x.job_id AND l.user_id = x.driver_id
     AND l.updated_at BETWEEN x.created_at + interval '2 minutes' AND x.watch_until
     AND geo_distance_m(l.latitude, l.longitude, q.destination_lat, q.destination_lng) <= 400
     AND NOT EXISTS (SELECT 1 FROM ride_requests o WHERE o.driver_id = x.driver_id AND o.id <> x.job_id AND coalesce(o.completed_at, now()) > x.created_at AND o.status IN ('accepted', 'arrived', 'in_progress', 'completed'))
     AND NOT EXISTS (SELECT 1 FROM errands o WHERE o.driver_id = x.driver_id AND coalesce(o.delivered_at, now()) > x.created_at AND o.status NOT IN ('searching', 'cancelled'));
  FOR d IN SELECT driver_id AS id FROM driver_drops WHERE created_at > now() - interval '31 days' UNION SELECT driver_id FROM driver_watch WHERE level <> 'ok' LOOP
    s := driver_watch_stats(d.id); was := coalesce((SELECT level FROM driver_watch WHERE driver_id = d.id), 'ok');
    CONTINUE WHEN s ->> 'level' = was;
    INSERT INTO driver_watch (driver_id, level) VALUES (d.id, s ->> 'level') ON CONFLICT (driver_id) DO UPDATE SET level = EXCLUDED.level, level_at = now();
    n := n + 1;
    BEGIN
      IF s ->> 'level' <> 'ok' AND was = 'ok' THEN
        SELECT lower(coalesce(language, 'fr')) LIKE 'en%' INTO en FROM profiles WHERE id = d.id;
        PERFORM push_notify(d.id, CASE WHEN en THEN 'Many of your trips do not take place' ELSE 'Beaucoup de vos courses n’ont pas lieu' END,
          CASE WHEN en THEN 'Accept only trips you can do, and keep them in the app. A problem? Write to support.' ELSE 'Acceptez seulement les courses que vous pouvez faire, et gardez-les dans l’application. Un problème ? Écrivez à l’assistance.' END, '/?open=pquality', 'watch', 1440);
      END IF;
      IF s ->> 'level' = 'alert' THEN
        PERFORM siem_log('policy_violation', 'medium', d.id, format('Trips cancelled too often: %s of %s, %s with signs of a trip outside the app', (s ->> 'given_back')::int + (s ->> 'cancelled_before')::int + (s ->> 'cancelled_at_pickup')::int, s ->> 'total', (s ->> 'seen')::int + (s ->> 'asked')::int),
          s, 'detector', 'driver_watch:' || d.id || ':' || to_char(now(), 'IYYYIW'), 'Open Drivers to watch, call the driver, then record your decision.');
        FOR r IN SELECT DISTINCT p.id FROM profiles p JOIN push_subscriptions x ON x.user_id = p.id WHERE p.role = 'admin' LOOP
          PERFORM push_notify(r.id, 'Chauffeur à surveiller', 'Beaucoup de courses annulées. Voyez le détail avant de décider.', '/?open=awatch', 'watch-' || left(d.id::text, 8), 1440);
        END LOOP;
      END IF;
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'driver watch: %', SQLERRM; END;
  END LOOP;
  RETURN n;
END $f$;
REVOKE ALL ON FUNCTION public.driver_watch_sweep() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_driver_watch()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object('cash', (SELECT value FROM app_settings WHERE key = 'cash_commission'), 'watch', (SELECT value FROM app_settings WHERE key = 'driver_watch'),
    'owed_total', (SELECT coalesce(sum(amount - collected), 0) FROM cash_dues WHERE forgiven_at IS NULL),
    'collected_30', (SELECT coalesce(sum(amount), 0) FROM wallet_transactions WHERE method = 'Commission' AND created_at > now() - interval '30 days'),
    'debts', (SELECT coalesce(jsonb_agg(jsonb_build_object('driver', x.id, 'name', p.full_name, 'phone', p.phone, 'owed', x.owed, 'limit', cash_limit(x.id), 'blocked', cash_blocked(x.id), 'oldest', x.oldest) ORDER BY x.owed DESC), '[]')
      FROM (SELECT driver_id AS id, driver_owes(driver_id) AS owed, min(created_at) AS oldest FROM cash_dues WHERE forgiven_at IS NULL AND collected < amount GROUP BY driver_id) x JOIN profiles p ON p.id = x.id),
    'drivers', (SELECT coalesce(jsonb_agg(jsonb_build_object('driver', w.driver_id, 'name', p.full_name, 'phone', p.phone, 'level', w.level, 'since', w.level_at, 'decision', w.decision, 'note', w.note, 'reviewed_at', w.reviewed_at, 'stats', driver_watch_stats(w.driver_id),
        'drops', (SELECT coalesce(jsonb_agg(to_jsonb(q) - 'driver_id' ORDER BY q.created_at DESC), '[]') FROM (SELECT z.kind, z.reason, z.asked, z.seen_at_destination, z.created_at, split_part(r.pickup, ',', 1) AS "from", split_part(r.destination, ',', 1) AS "to"
            FROM driver_drops z LEFT JOIN ride_requests r ON z.job_kind = 'ride' AND r.id = z.job_id WHERE z.driver_id = w.driver_id ORDER BY z.created_at DESC LIMIT 15) q))
        ORDER BY (w.level = 'alert') DESC, (w.level = 'watch') DESC, w.level_at DESC), '[]')
      FROM driver_watch w JOIN profiles p ON p.id = w.driver_id WHERE w.level <> 'ok' OR w.reviewed_at > now() - interval '30 days'));
END $f$;
CREATE OR REPLACE FUNCTION public.admin_review_driver(p_driver uuid, p_decision text, p_note text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE en boolean;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF p_decision NOT IN ('fine', 'warned') OR p_decision IS NULL THEN RAISE EXCEPTION 'BAD_DECISION'; END IF;
  UPDATE driver_watch SET decision = p_decision, note = left(nullif(btrim(p_note), ''), 500), reviewed_at = now(), reviewed_by = auth.uid(), level = 'ok', level_at = now() WHERE driver_id = p_driver;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND: this driver is not on the list'; END IF;
  PERFORM siem_log('admin_action', 'low', p_driver, 'Cancelled trips reviewed: ' || p_decision, jsonb_build_object('by', auth.uid(), 'note', left(p_note, 200)), 'admin', NULL, NULL);
  IF p_decision = 'warned' THEN
    SELECT lower(coalesce(language, 'fr')) LIKE 'en%' INTO en FROM profiles WHERE id = p_driver;
    PERFORM push_notify(p_driver, CASE WHEN en THEN 'Warning from MboaExpress' ELSE 'Avertissement de MboaExpress' END,
      CASE WHEN en THEN 'Trips booked in the app must stay in the app. If it goes on, your account may be paused. You can answer in Help & support.' ELSE 'Une course réservée dans l’application doit y rester. Si cela continue, votre compte peut être suspendu. Répondez dans Aide et assistance.' END, '/?open=support', 'watch', 1440);
  END IF;
END $f$;
CREATE OR REPLACE FUNCTION public.admin_forgive_cash(p_driver uuid, p_reason text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE n int;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF length(btrim(coalesce(p_reason, ''))) < 3 THEN RAISE EXCEPTION 'REASON: write why'; END IF;
  SELECT coalesce(sum(amount - collected), 0) INTO n FROM cash_dues WHERE driver_id = p_driver AND forgiven_at IS NULL;
  UPDATE cash_dues SET forgiven_at = now() WHERE driver_id = p_driver AND forgiven_at IS NULL AND collected < amount;
  PERFORM siem_log('admin_action', 'low', p_driver, format('Cash commission cancelled: %s FCFA', n), jsonb_build_object('by', auth.uid(), 'reason', left(p_reason, 200)), 'admin', NULL, NULL);
  RETURN n;
END $f$;
CREATE OR REPLACE FUNCTION public.admin_set_driver_rules(p_cash jsonb DEFAULT NULL, p_watch jsonb DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE c jsonb; w jsonb;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF p_cash IS NOT NULL THEN
    c := (SELECT value FROM app_settings WHERE key = 'cash_commission') || p_cash;
    IF jsonb_typeof(c -> 'enabled') <> 'boolean' OR NOT (c ->> 'limit')::numeric BETWEEN 200 AND 100000 OR NOT (c ->> 'limit_trusted')::numeric BETWEEN (c ->> 'limit')::numeric AND 200000
       OR NOT (c ->> 'trusted_trips')::int BETWEEN 1 AND 5000 OR NOT (c ->> 'trusted_rating')::numeric BETWEEN 1 AND 5 OR NOT (c ->> 'warn_pct')::numeric BETWEEN 10 AND 90 THEN RAISE EXCEPTION 'BAD_FIGURES: check the figures'; END IF;
    UPDATE app_settings SET value = c, updated_at = now() WHERE key = 'cash_commission';
  END IF;
  IF p_watch IS NOT NULL THEN
    w := (SELECT value FROM app_settings WHERE key = 'driver_watch') || p_watch;
    IF jsonb_typeof(w -> 'enabled') <> 'boolean' OR NOT (w ->> 'min_trips')::int BETWEEN 3 AND 200 OR NOT (w ->> 'watch_pct')::numeric BETWEEN 5 AND 90 OR NOT (w ->> 'alert_pct')::numeric BETWEEN (w ->> 'watch_pct')::numeric AND 95
       OR NOT (w ->> 'signs_watch')::int BETWEEN 1 AND 20 OR NOT (w ->> 'signs_alert')::int BETWEEN (w ->> 'signs_watch')::int AND 50 OR NOT (w ->> 'days')::int BETWEEN 7 AND 90 THEN RAISE EXCEPTION 'BAD_FIGURES: check the figures'; END IF;
    UPDATE app_settings SET value = w, updated_at = now() WHERE key = 'driver_watch';
  END IF;
  PERFORM siem_log('admin_action', 'low', auth.uid(), 'Driver rules changed', jsonb_build_object('cash', p_cash, 'watch', p_watch), 'admin', NULL, NULL);
END $f$;
REVOKE ALL ON FUNCTION public.admin_driver_watch(), public.admin_review_driver(uuid, text, text), public.admin_forgive_cash(uuid, text), public.admin_set_driver_rules(jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_driver_watch(), public.admin_review_driver(uuid, text, text), public.admin_forgive_cash(uuid, text), public.admin_set_driver_rules(jsonb, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.cancel_ride(p_ride_id uuid, p_reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r ride_requests%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO r FROM ride_requests WHERE id = p_ride_id AND user_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'RIDE_NOT_FOUND'; END IF;
  IF r.status NOT IN ('searching', 'pending', 'accepted', 'arrived') THEN RAISE EXCEPTION 'RIDE_NOT_CANCELLABLE'; END IF;
  -- Kept for the team only: the driver can read the reason of the ride.
  PERFORM set_config('mboa.driver_asked', CASE WHEN p_reason = 'driver_asked' THEN '1' ELSE '' END, true);
  PERFORM set_config('mboa.cancel_why', left(coalesce(p_reason, ''), 60), true);
  IF p_reason IN ('driver_asked', 'too_long', 'other') THEN p_reason := 'customer_cancelled'; END IF;
  -- The refund follows the cancellation (refund_cancelled_ride).
  UPDATE ride_requests SET status = 'cancelled', cancellation_reason = left(p_reason, 500) WHERE id = p_ride_id;
END $function$;

CREATE OR REPLACE FUNCTION public.release_ride(p_ride uuid, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r ride_requests%ROWTYPE;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND driver_id = auth.uid() FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'RIDE_NOT_FOUND'; END IF;
  IF r.status NOT IN ('accepted', 'arrived') THEN RAISE EXCEPTION 'TOO_LATE: the trip has started; complete it or call support'; END IF;
  PERFORM set_config('mboa.release_reason', coalesce(left(p_reason, 200), ''), true);
  UPDATE ride_requests SET driver_id = NULL, driver_name = NULL, status = 'searching', arrived_at = NULL WHERE id = r.id;
  INSERT INTO job_offers (kind, job_id, driver_id, wave, declined_at, note) VALUES ('ride', r.id, auth.uid(), 0, now(), left('gave it back: ' || coalesce(p_reason, '-'), 200))
  ON CONFLICT (kind, job_id, driver_id) DO UPDATE SET declined_at = now(), note = EXCLUDED.note;
  RETURN jsonb_build_object('status', 'searching');
END $function$;

CREATE OR REPLACE FUNCTION public.loyalty_stats(p_driver uuid, OUT jobs integer, OUT cancels integer, OUT rating numeric, OUT incidents integer)
 RETURNS record
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT (SELECT count(*) FROM ride_requests WHERE driver_id = p_driver AND status = 'completed' AND created_at > now() - interval '30 days')::int
       + (SELECT count(*) FROM errands WHERE driver_id = p_driver AND status = 'delivered' AND delivered_at > now() - interval '30 days')::int
       + (SELECT count(*) FROM parcel_shipments WHERE courier_id = p_driver AND status = 'delivered' AND delivered_at > now() - interval '30 days')::int,
    (SELECT count(*) FROM ride_requests WHERE driver_id = p_driver AND status = 'cancelled' AND coalesce(cancellation_reason, '') ILIKE 'driver%' AND created_at > now() - interval '30 days')::int
     + (SELECT count(*) FROM driver_drops WHERE driver_id = p_driver AND kind = 'given_back' AND created_at > now() - interval '30 days')::int,
    (SELECT round(avg(x.rating), 2) FROM (SELECT r.rating FROM ride_reviews r WHERE r.driver_id = p_driver ORDER BY r.created_at DESC LIMIT 50) x),
    (SELECT count(*) FROM incident_reports WHERE provider_id = p_driver AND risk_level IN ('high', 'critical') AND created_at > now() - interval '90 days'
        AND NOT (category = 'accident' AND reporter_id = p_driver))::int;
$function$;

CREATE OR REPLACE FUNCTION public.driver_quality()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  me uuid := auth.uid();
  avg_rating numeric; n_reviews int;
  n_completed int; driver_cancels int;
  verified boolean; valid_until date; training boolean; certs int; total_modules int; t_points int;
  incidents int;
  s_rating numeric; s_reliability numeric; s_compliance numeric; s_safety numeric; total int; tier text;
  tips jsonb := '[]'::jsonb;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  SELECT avg(rating), count(*) INTO avg_rating, n_reviews
    FROM (SELECT rating FROM ride_reviews WHERE driver_id = me ORDER BY created_at DESC LIMIT 50) r;
  SELECT count(*) FILTER (WHERE status = 'completed'),
         count(*) FILTER (WHERE status = 'cancelled' AND coalesce(cancellation_reason, '') ILIKE 'driver%')
    INTO n_completed, driver_cancels
    FROM ride_requests WHERE driver_id = me AND created_at > now() - interval '30 days';
  driver_cancels := driver_cancels + (SELECT count(*) FROM driver_drops WHERE driver_id = me AND kind = 'given_back' AND created_at > now() - interval '30 days');
  SELECT c.status = 'approved' AND (c.valid_until IS NULL OR c.valid_until >= current_date), c.valid_until
    INTO verified, valid_until
    FROM verification_cases c WHERE c.driver_id = me ORDER BY c.created_at DESC LIMIT 1;
  SELECT coalesce(bool_or(t.completed), false) INTO training FROM safety_trainings t WHERE t.provider_id = me;
  SELECT count(*) INTO certs FROM training_progress p JOIN training_modules m ON m.id = p.module_id WHERE p.driver_id = me AND p.certified_at IS NOT NULL AND m.is_active;
  SELECT count(*) INTO total_modules FROM training_modules WHERE is_active;
  -- Accidents a driver reports themselves do not lower the score: reporting is what we want.
  SELECT count(*) INTO incidents FROM incident_reports
    WHERE provider_id = me AND risk_level IN ('high', 'critical') AND created_at > now() - interval '90 days'
      AND NOT (category = 'accident' AND reporter_id = me);

  t_points := least(5, (CASE WHEN training THEN 1 ELSE 0 END) + certs);
  s_rating := round(40 * coalesce(avg_rating, 4.5) / 5, 1);
  s_reliability := round(25 * CASE WHEN n_completed + driver_cancels = 0 THEN 0.9 ELSE n_completed::numeric / (n_completed + driver_cancels) END, 1);
  s_compliance := (CASE WHEN coalesce(verified, false) THEN 15 ELSE 0 END) + t_points;
  s_safety := greatest(0, 15 - 5 * incidents);
  total := least(100, round(s_rating + s_reliability + s_compliance + s_safety))::int;
  tier := CASE WHEN total >= 85 THEN 'trusted' WHEN total >= 70 THEN 'active' WHEN total >= 50 THEN 'verified' ELSE 'restricted' END;

  IF coalesce(avg_rating, 5) < 4.6 THEN tips := tips || to_jsonb('Ratings below 4.6: greet by name, confirm the route, keep the car clean and cool.'::text); END IF;
  IF driver_cancels > 0 THEN tips := tips || to_jsonb(format('%s trip%s cancelled by you this month: accept only trips you can reach.', driver_cancels, CASE WHEN driver_cancels > 1 THEN 's' ELSE '' END)); END IF;
  IF NOT coalesce(verified, false) THEN tips := tips || to_jsonb('Finish your verification: it is worth 15 points.'::text); END IF;
  IF valid_until IS NOT NULL AND valid_until < current_date + 30 THEN tips := tips || to_jsonb(format('Your certificate ends on %s: renew your documents before then.', to_char(valid_until, 'DD/MM/YYYY'))); END IF;
  IF t_points < 5 THEN tips := tips || to_jsonb(format('Earn training certificates below: each one adds a point (%s/5 so far).', t_points)); END IF;
  IF incidents > 0 THEN tips := tips || to_jsonb('Serious incidents lower the score for 90 days.'::text); END IF;
  IF jsonb_array_length(tips) = 0 THEN tips := to_jsonb(ARRAY['Great work. Keep the same standard to stay Trusted.']); END IF;

  RETURN jsonb_build_object(
    'score', total, 'tier', tier, 'certificates', certs, 'modules', total_modules, 'training_points', t_points,
    'parts', jsonb_build_array(
      jsonb_build_object('key', 'rating', 'label', 'Passenger rating', 'points', s_rating, 'max', 40,
        'detail', CASE WHEN n_reviews = 0 THEN 'No reviews yet (counted as 4.5)' ELSE format('%s / 5 over %s review%s', round(avg_rating, 2), n_reviews, CASE WHEN n_reviews > 1 THEN 's' ELSE '' END) END),
      jsonb_build_object('key', 'reliability', 'label', 'Reliability', 'points', s_reliability, 'max', 25,
        'detail', format('%s completed, %s cancelled by you (30 days)', n_completed, driver_cancels)),
      jsonb_build_object('key', 'compliance', 'label', 'Documents & training', 'points', s_compliance, 'max', 20,
        'detail', concat_ws(' · ', CASE WHEN coalesce(verified, false) THEN 'verified (15)' ELSE 'not verified' END, format('training %s/5 (%s certificate%s)', t_points, certs, CASE WHEN certs = 1 THEN '' ELSE 's' END))),
      jsonb_build_object('key', 'safety', 'label', 'Safety', 'points', s_safety, 'max', 15,
        'detail', CASE WHEN incidents = 0 THEN 'No serious incidents (90 days)' ELSE format('%s serious incident%s (90 days)', incidents, CASE WHEN incidents > 1 THEN 's' ELSE '' END) END)),
    'tips', tips);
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
      ('shift_bookings', 'driver_id', 'courier_shifts'), ('cash_dues', 'driver_id', 'cash_commission'), ('driver_drops', 'driver_id', 'trips_not_done'), ('passenger_ratings', 'driver_id', 'passenger_ratings_given'), ('vehicle_space', 'driver_id', 'vehicle_space'), ('driver_photos', 'driver_id', 'profile_photo'), ('driver_loyalty', 'driver_id', 'loyalty'), ('driver_tax', 'driver_id', 'tax_withheld'), ('tax_attestations', 'driver_id', 'tax_attestations'), ('owner_files', 'owner_id', 'owner_file'), ('ride_pay_requests', 'requester_id', 'ride_payment_requests')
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
  WHERE created_at < now() - make_interval(days => days) AND pickup_lat IS NOT NULL;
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

SELECT public.ensure_timers();
