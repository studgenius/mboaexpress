-- 27 December: reviews on several points, points for passengers, the parcel code from the
-- first day, and what a loyalty tier really saved the driver.

-- 1. Reviews. One star line said little. Now up to four points, and their average is the note.
ALTER TABLE public.ride_reviews ADD COLUMN IF NOT EXISTS punctual smallint, ADD COLUMN IF NOT EXISTS courtesy smallint, ADD COLUMN IF NOT EXISTS driving smallint,
  ADD COLUMN IF NOT EXISTS vehicle smallint, ADD COLUMN IF NOT EXISTS care smallint, ADD COLUMN IF NOT EXISTS score numeric(3,2);
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS rating_count integer NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS rating_parts jsonb NOT NULL DEFAULT '{}';
UPDATE public.ride_reviews SET score = rating WHERE score IS NULL;

CREATE OR REPLACE FUNCTION public.score_ride_review() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a numeric; x smallint;
BEGIN
  FOREACH x IN ARRAY ARRAY[NEW.punctual, NEW.courtesy, NEW.driving, NEW.vehicle, NEW.care] LOOP
    IF x IS NOT NULL AND x NOT BETWEEN 1 AND 5 THEN RAISE EXCEPTION 'INVALID_RATING: choose 1 to 5 stars'; END IF;
  END LOOP;
  SELECT avg(v) INTO a FROM unnest(ARRAY[NEW.punctual, NEW.courtesy, NEW.driving, NEW.vehicle, NEW.care]) v;
  -- The average is worked out here, never taken from the phone.
  NEW.score := round(coalesce(a, NEW.rating), 2);
  NEW.rating := greatest(1, least(5, round(NEW.score)))::int;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS score_ride_review ON public.ride_reviews;
CREATE TRIGGER score_ride_review BEFORE INSERT OR UPDATE OF rating, punctual, courtesy, driving, vehicle, care, score ON public.ride_reviews FOR EACH ROW EXECUTE FUNCTION public.score_ride_review();

-- The note on the profile: the last 50 reviews, from the third one. It was never updated before.
CREATE OR REPLACE FUNCTION public.refresh_rating(p_driver uuid) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE profiles p SET rating_count = x.n, rating = CASE WHEN x.n >= 3 THEN x.s ELSE 5.0 END,
    rating_parts = CASE WHEN x.n >= 3 THEN jsonb_strip_nulls(jsonb_build_object('punctual', x.a, 'courtesy', x.b, 'driving', x.c, 'vehicle', x.d, 'care', x.e)) ELSE '{}' END
  FROM (SELECT count(*)::int AS n, round(avg(score), 1) AS s, round(avg(punctual), 1) AS a, round(avg(courtesy), 1) AS b, round(avg(driving), 1) AS c, round(avg(vehicle), 1) AS d, round(avg(care), 1) AS e
          FROM (SELECT * FROM ride_reviews WHERE driver_id = p_driver ORDER BY created_at DESC LIMIT 50) l) x
  WHERE p.id = p_driver $$;
CREATE OR REPLACE FUNCTION public.review_to_profile() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP <> 'INSERT' AND OLD.driver_id IS NOT NULL THEN PERFORM refresh_rating(OLD.driver_id); END IF;
  IF TG_OP <> 'DELETE' AND NEW.driver_id IS NOT NULL THEN PERFORM refresh_rating(NEW.driver_id); END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS review_to_profile ON public.ride_reviews;
CREATE TRIGGER review_to_profile AFTER INSERT OR UPDATE OR DELETE ON public.ride_reviews FOR EACH ROW EXECUTE FUNCTION public.review_to_profile();
DO $$ DECLARE d uuid; BEGIN FOR d IN SELECT DISTINCT driver_id FROM ride_reviews WHERE driver_id IS NOT NULL LOOP PERFORM refresh_rating(d); END LOOP; END $$;

CREATE OR REPLACE FUNCTION public.protect_profile_columns()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF NOT public.is_client_request() OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    -- Direct inserts (normally the signup trigger does this) get safe values.
    NEW.role := CASE WHEN NEW.role IN ('customer', 'driver', 'owner') THEN NEW.role ELSE 'customer' END;
    NEW.wallet_balance := 0;
    NEW.rating := 5.0; NEW.rating_count := 0; NEW.rating_parts := '{}';
    NEW.total_trips := 0;
    NEW.provider_status := 'pending';
    NEW.provider_activated_at := NULL;
    NEW.provider_quality_tier := 'pending';
    RETURN NEW;
  END IF;

  IF NEW.role IS DISTINCT FROM OLD.role
     OR NEW.wallet_balance IS DISTINCT FROM OLD.wallet_balance
     OR NEW.rating IS DISTINCT FROM OLD.rating OR NEW.rating_count IS DISTINCT FROM OLD.rating_count OR NEW.rating_parts IS DISTINCT FROM OLD.rating_parts
     OR NEW.total_trips IS DISTINCT FROM OLD.total_trips
     OR NEW.provider_activated_at IS DISTINCT FROM OLD.provider_activated_at
     OR NEW.provider_quality_tier IS DISTINCT FROM OLD.provider_quality_tier THEN
    RAISE EXCEPTION 'PROTECTED_FIELD: this profile field can only be changed by an administrator'
      USING ERRCODE = '42501';
  END IF;

  -- Providers may move themselves forward in onboarding, never to approved.
  IF NEW.provider_status IS DISTINCT FROM OLD.provider_status
     AND NEW.provider_status NOT IN ('documents_required', 'under_review') THEN
    RAISE EXCEPTION 'PROTECTED_FIELD: provider status % requires an administrator', NEW.provider_status
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$function$;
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
    (SELECT round(avg(x.rating), 2) FROM (SELECT r.score AS rating FROM ride_reviews r WHERE r.driver_id = p_driver ORDER BY r.created_at DESC LIMIT 50) x),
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
    FROM (SELECT score AS rating FROM ride_reviews WHERE driver_id = me ORDER BY created_at DESC LIMIT 50) r;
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

-- A new driver has no note yet: said so, instead of a 5.0 nobody gave.
CREATE OR REPLACE FUNCTION public.planned_trips()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'at', r.scheduled_time, 'status', r.status, 'pickup', r.pickup, 'destination', r.destination, 'service', r.service_type, 'vehicle', r.vehicle_type,
      'fare', r.fare, 'value', r.fare + coalesce(r.promo_amount, 0), 'payment', r.payment_method, 'mine', r.driver_id = auth.uid(),
      'passenger', CASE WHEN r.driver_id = auth.uid() THEN split_part(coalesce(nullif(r.rider_name, ''), u.full_name, ''), ' ', 1) END,
      'driver', CASE WHEN r.driver_id IS NOT NULL AND r.driver_id <> auth.uid() THEN jsonb_build_object('id', d.id, 'name', split_part(coalesce(d.full_name, ''), ' ', 1), 'plate', d.vehicle_plate, 'vehicle', d.vehicle_type, 'rating', CASE WHEN d.rating_count >= 3 THEN d.rating END, 'trips', d.total_trips) END)
    ORDER BY r.scheduled_time), '[]')
  FROM ride_requests r JOIN profiles u ON u.id = r.user_id LEFT JOIN profiles d ON d.id = r.driver_id
  WHERE auth.uid() IN (r.user_id, r.driver_id) AND r.scheduled_time > now() + interval '20 minutes'
    AND (r.status = 'accepted' OR (r.status = 'searching' AND r.user_id = auth.uid()));
$function$;

-- An order rated in the app, point by point.
CREATE OR REPLACE FUNCTION public.rate_errand_points(p_errand uuid, p_scores jsonb, p_comment text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r jsonb;
BEGIN
  r := rate_errand(p_errand, coalesce((p_scores ->> 'courtesy')::int, 5), p_comment);
  IF NOT (r ->> 'already')::boolean THEN
    UPDATE ride_reviews SET punctual = (p_scores ->> 'punctual')::smallint, courtesy = (p_scores ->> 'courtesy')::smallint, care = (p_scores ->> 'care')::smallint WHERE errand_id = p_errand AND reviewer_id = auth.uid();
  END IF;
  RETURN r;
END $$;

-- 2. Points. Earned on what the passenger paid, used to lower the price of a trip.
--    MboaExpress pays the difference: the driver earns the full fare.
CREATE TABLE IF NOT EXISTS public.passenger_points (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE, ride_id uuid REFERENCES public.ride_requests(id) ON DELETE SET NULL,
  points integer NOT NULL CHECK (points <> 0), kind text NOT NULL CHECK (kind IN ('trip', 'expired')), created_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS passenger_points_ride ON public.passenger_points (ride_id) WHERE ride_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS passenger_points_user ON public.passenger_points (user_id, created_at DESC);
ALTER TABLE public.passenger_points ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.passenger_points FROM PUBLIC, anon, authenticated; GRANT ALL ON public.passenger_points TO service_role;
INSERT INTO app_settings (key, value) SELECT 'points', jsonb_build_object('enabled', EXISTS (SELECT 1 FROM app_settings WHERE key = 'demo_wallet_topups' AND value = 'true'::jsonb),
  'per_100', 2, 'trip_max', 500, 'min_use', 100, 'max_pct', 50, 'max_use', 1000, 'months', 6) ON CONFLICT (key) DO NOTHING;
ALTER TABLE public.promotions DROP CONSTRAINT IF EXISTS promotions_auto_rule_check;
ALTER TABLE public.promotions ADD CONSTRAINT promotions_auto_rule_check CHECK (auto_rule = ANY (ARRAY['first', 'back', 'regular', 'quiet', 'points']));
INSERT INTO promotions (code, title, discount_type, discount_value, max_redemptions, is_active, auto_rule) SELECT 'AUTO-POINTS', 'Points', 'percentage', 0, 2000000000, false, 'points' WHERE NOT EXISTS (SELECT 1 FROM promotions WHERE auto_rule = 'points');

CREATE OR REPLACE FUNCTION public.points_setting(p_key text, p_default numeric) RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT CASE WHEN jsonb_typeof(value -> p_key) = 'boolean' THEN (value ->> p_key)::boolean::int ELSE (value ->> p_key)::numeric END FROM app_settings WHERE key = 'points'), p_default) $$;
-- Points put on a trip count as spent at once, and come back if the trip is cancelled.
CREATE OR REPLACE FUNCTION public.points_balance(p_user uuid) RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT greatest(0, coalesce((SELECT sum(points) FROM passenger_points WHERE user_id = p_user), 0)
    - coalesce((SELECT sum(u.amount) FROM promotion_uses u JOIN promotions p ON p.id = u.promotion_id WHERE p.auto_rule = 'points' AND u.user_id = p_user AND u.state <> 'released'), 0))::int $$;
CREATE OR REPLACE FUNCTION public.points_off(p_user uuid, p_service text, p_fare integer) RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN points_setting('enabled', 0) = 0 OR p_service NOT IN ('moto', 'standard', 'coride', 'private_driver') OR b < points_setting('min_use', 100) THEN 0
    ELSE greatest(0, floor(least(b, points_setting('max_use', 1000), p_fare * points_setting('max_pct', 50) / 100, p_fare - 100) / 50) * 50)::int END FROM (SELECT points_balance(p_user) AS b) x $$;

CREATE OR REPLACE FUNCTION public.earn_points() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n int;
BEGIN
  IF NEW.status <> 'completed' OR NEW.payment_status IS DISTINCT FROM 'paid' OR (OLD.status = 'completed' AND OLD.payment_status = 'paid') OR NEW.user_id IS NULL OR NEW.driver_id IS NULL
     OR NEW.user_id = NEW.driver_id OR points_setting('enabled', 0) = 0 THEN RETURN NULL; END IF;
  n := least(floor(coalesce(NEW.fare, 0) * points_setting('per_100', 2) / 100), points_setting('trip_max', 500))::int;
  IF n > 0 AND EXISTS (SELECT 1 FROM profiles WHERE id = NEW.user_id AND role = 'customer') THEN
    INSERT INTO passenger_points (user_id, ride_id, points, kind) VALUES (NEW.user_id, NEW.id, n, 'trip') ON CONFLICT DO NOTHING;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS zz_earn_points ON public.ride_requests;
CREATE TRIGGER zz_earn_points AFTER UPDATE OF status, payment_status ON public.ride_requests FOR EACH ROW EXECUTE FUNCTION public.earn_points();

CREATE OR REPLACE FUNCTION public.my_points() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('enabled', points_setting('enabled', 0) = 1, 'balance', points_balance(auth.uid()), 'per_100', points_setting('per_100', 2), 'min_use', points_setting('min_use', 100),
    'max_pct', points_setting('max_pct', 50), 'max_use', points_setting('max_use', 1000), 'months', points_setting('months', 6),
    'until', (SELECT max(created_at) + make_interval(months => points_setting('months', 6)::int) FROM passenger_points WHERE user_id = auth.uid() AND kind = 'trip'),
    'moves', (SELECT coalesce(jsonb_agg(jsonb_build_object('points', m.n, 'kind', m.k, 'at', m.at, 'to', m.dest) ORDER BY m.at DESC), '[]') FROM (
      SELECT * FROM (SELECT x.points AS n, x.kind AS k, x.created_at AS at, split_part(r.destination, ',', 1) AS dest FROM passenger_points x LEFT JOIN ride_requests r ON r.id = x.ride_id WHERE x.user_id = auth.uid()
        UNION ALL SELECT -u.amount, 'used', u.created_at, split_part(r.destination, ',', 1) FROM promotion_uses u JOIN promotions p ON p.id = u.promotion_id JOIN ride_requests r ON r.id = u.ride_id WHERE p.auto_rule = 'points' AND u.user_id = auth.uid() AND u.state <> 'released') y
      ORDER BY at DESC LIMIT 12) m)) $$;

CREATE OR REPLACE FUNCTION public.use_points(p_quote uuid, p_on boolean DEFAULT true) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE q ride_quotes%ROWTYPE; a record; d int;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO q FROM ride_quotes WHERE id = p_quote AND user_id = auth.uid() AND used_at IS NULL FOR UPDATE;
  IF q.id IS NULL THEN RAISE EXCEPTION 'QUOTE_NOT_FOUND'; END IF;
  SELECT * INTO a FROM auto_discount(auth.uid(), q.service_type, q.total, q.for_time, q.country_code);
  UPDATE ride_quotes SET promo_id = a.promo, promo_amount = coalesce(a.amount, 0) WHERE id = q.id;
  IF NOT coalesce(p_on, false) THEN RETURN jsonb_build_object('discount', 0, 'total', q.total); END IF;
  d := points_off(auth.uid(), q.service_type, q.total);
  IF d <= 0 THEN RAISE EXCEPTION 'POINTS_NONE: not enough points for this trip yet'; END IF;
  IF coalesce(a.amount, 0) >= d THEN RAISE EXCEPTION 'POINTS_LESS: your discount on this trip is already better, keep your points'; END IF;
  UPDATE ride_quotes SET promo_id = (SELECT id FROM promotions WHERE auto_rule = 'points'), promo_amount = d WHERE id = q.id;
  RETURN jsonb_build_object('discount', d, 'total', q.total - d);
END $$;

-- Six months without a trip: the points end.
CREATE OR REPLACE FUNCTION public.points_sweep() RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  WITH gone AS (INSERT INTO passenger_points (user_id, points, kind)
    SELECT x.user_id, -points_balance(x.user_id), 'expired' FROM (SELECT user_id FROM passenger_points WHERE kind = 'trip' GROUP BY user_id HAVING max(created_at) < now() - make_interval(months => points_setting('months', 6)::int)) x
     WHERE points_balance(x.user_id) > 0 RETURNING 1) SELECT count(*)::int FROM gone $$;
CREATE OR REPLACE FUNCTION public.loyalty_sweep()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE d uuid; n int := 0;
BEGIN
  FOR d IN SELECT id FROM profiles WHERE role = 'driver' AND provider_status IN ('approved', 'active') LOOP PERFORM refresh_loyalty(d); n := n + 1; END LOOP;
  PERFORM points_sweep();
  RETURN n;
END $function$;
CREATE OR REPLACE FUNCTION public.promo_discount(p_promo uuid, p_user uuid, p_service text, p_fare integer)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE p promotions%ROWTYPE; d integer;
BEGIN
  SELECT * INTO p FROM promotions WHERE id = p_promo;
  -- An automatic discount is looked at again when the ride is booked.
  IF p.auto_rule = 'points' THEN
    d := points_off(p_user, p_service, p_fare);
    IF d <= 0 THEN RAISE EXCEPTION 'QUOTE_EXPIRED: your points have changed, here is the new price'; END IF;
    RETURN d;
  END IF;
  IF p.auto_rule IS NOT NULL THEN
    SELECT a.amount INTO d FROM auto_discount(p_user, p_service, p_fare, NULL, NULL, p.auto_rule) a;
    IF coalesce(d, 0) <= 0 THEN RAISE EXCEPTION 'QUOTE_EXPIRED: the discount has ended, here is the new price'; END IF;
    RETURN d;
  END IF;
  IF p.id IS NULL OR NOT p.is_active OR p.valid_from > now() OR (p.valid_until IS NOT NULL AND p.valid_until < now()) THEN RAISE EXCEPTION 'PROMO_UNKNOWN: this code is not valid'; END IF;
  IF p_service NOT IN ('moto', 'standard', 'coride', 'private_driver') OR (p.service_type IS NOT NULL AND p.service_type <> p_service) THEN RAISE EXCEPTION 'PROMO_SERVICE: this code is for another service'; END IF;
  IF EXISTS (SELECT 1 FROM promotion_uses u WHERE u.promotion_id = p.id AND u.user_id = p_user AND u.state <> 'released')
     OR EXISTS (SELECT 1 FROM promotion_uses u WHERE u.promotion_id = p.id AND u.state <> 'released' AND u.user_id <> p_user AND share_a_device(u.user_id, p_user)) THEN RAISE EXCEPTION 'PROMO_USED: you already used this code'; END IF;
  IF p.first_trip_only AND EXISTS (SELECT 1 FROM ride_requests r WHERE r.user_id = p_user AND r.status = 'completed') THEN RAISE EXCEPTION 'PROMO_FIRST: this code is for a first trip'; END IF;
  IF p.redemptions_count >= p.max_redemptions THEN RAISE EXCEPTION 'PROMO_FULL: this code has been used up'; END IF;
  d := CASE WHEN p.discount_type = 'fixed' THEN p.discount_value ELSE floor(p_fare * least(p.discount_value, 90) / 100.0 / 50) * 50 END;
  -- The passenger always pays at least 100 FCFA.
  d := least(d, p_fare - 100);
  IF d <= 0 THEN RAISE EXCEPTION 'PROMO_SMALL: this trip is too cheap for the code'; END IF;
  RETURN d;
END $function$;
-- Points are owed to people: they do not eat the monthly budget of the discounts.
CREATE OR REPLACE FUNCTION public.discounts_spent()
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(sum(u.amount), 0) FROM promotion_uses u JOIN promotions p ON p.id = u.promotion_id WHERE p.auto_rule <> 'points' AND u.state <> 'released' AND u.created_at >= date_trunc('month', now());
$function$;
CREATE OR REPLACE FUNCTION public.admin_discounts()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT value FROM app_settings WHERE key = 'discounts') || jsonb_build_object('spent', discounts_spent(), 'points', (SELECT value FROM app_settings WHERE key = 'points') || jsonb_build_object('waiting', (SELECT coalesce(sum(points_balance(z.user_id)), 0) FROM (SELECT DISTINCT user_id FROM passenger_points) z),
      'used', (SELECT coalesce(sum(u.amount), 0) FROM promotion_uses u JOIN promotions p ON p.id = u.promotion_id WHERE p.auto_rule = 'points' AND u.state <> 'released' AND u.created_at >= date_trunc('month', now()))), 'uses', (SELECT coalesce(jsonb_object_agg(p.auto_rule, (SELECT jsonb_build_object('n', count(*), 'amount', coalesce(sum(u.amount), 0))
    FROM promotion_uses u WHERE u.promotion_id = p.id AND u.state <> 'released' AND u.created_at >= date_trunc('month', now()))), '{}') FROM promotions p WHERE p.auto_rule IS NOT NULL));
END $function$;

CREATE OR REPLACE FUNCTION public.admin_set_points(p_enabled boolean, p_per_100 numeric, p_max_pct integer, p_max_use integer) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  -- Never more than half of the commission of a car.
  IF p_per_100 IS NULL OR p_per_100 NOT BETWEEN 0.5 AND 5 THEN RAISE EXCEPTION 'POINTS: between 0.5 and 5 for 100 FCFA'; END IF;
  IF p_max_pct IS NULL OR p_max_pct NOT BETWEEN 5 AND 100 THEN RAISE EXCEPTION 'PERCENT: between 5 and 100'; END IF;
  IF p_max_use IS NULL OR p_max_use NOT BETWEEN 100 AND 10000 THEN RAISE EXCEPTION 'MAXIMUM: between 100 and 10 000 points'; END IF;
  UPDATE app_settings SET value = value || jsonb_build_object('enabled', coalesce(p_enabled, false), 'per_100', p_per_100, 'max_pct', p_max_pct, 'max_use', p_max_use) WHERE key = 'points';
  PERFORM siem_log('admin_action', 'medium', auth.uid(), 'Points changed', jsonb_build_object('enabled', p_enabled, 'per_100', p_per_100, 'max_pct', p_max_pct, 'max_use', p_max_use), 'audit', NULL, NULL);
END $$;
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
  DELETE FROM driver_loyalty WHERE driver_id = p_user; DELETE FROM passenger_points WHERE user_id = p_user;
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

-- 3. Drivers: commission is their reward. The page says what the tier really saved.
CREATE OR REPLACE FUNCTION public.my_loyalty()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE s jsonb := (SELECT value FROM app_settings WHERE key = 'loyalty'); st record; t text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'driver') THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  t := refresh_loyalty(auth.uid());
  SELECT * INTO st FROM loyalty_stats(auth.uid());
  RETURN jsonb_build_object('enabled', (s ->> 'enabled')::boolean, 'tier', t, 'points', loyalty_points(auth.uid()), 'until', (SELECT until FROM driver_loyalty WHERE driver_id = auth.uid()),
    'jobs', st.jobs, 'saved', (SELECT coalesce(sum(greatest(0, round((r.fare + r.promo_amount) * c.commission_rate / 100) - ((r.fare + r.promo_amount) - e.amount - e.tax_withheld))), 0)::int
      FROM driver_earnings e JOIN ride_requests r ON r.id = e.ride_id JOIN service_config c ON c.service_type = r.service_type WHERE e.driver_id = auth.uid() AND e.created_at > now() - interval '30 days'), 'rating', st.rating, 'cancel_pct', round(100.0 * st.cancels / greatest(1, st.jobs + st.cancels)), 'incidents', st.incidents,
    'min_rating', s -> 'min_rating', 'max_cancel_pct', s -> 'max_cancel_pct', 'tiers', s -> 'tiers',
    'rates', (SELECT jsonb_object_agg(service_type, jsonb_build_object('normal', commission_rate, 'yours', driver_commission_rate(auth.uid(), service_type))) FROM service_config WHERE is_active AND service_type IN ('moto', 'standard')));
END $function$;

-- 4. Parcels from abroad: the code exists as soon as the forwarder has the parcel, and the
--    person receiving is told at each step.
CREATE OR REPLACE FUNCTION public.parcel_code_ready() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE en boolean; t text; b text;
BEGIN
  IF NEW.status IN ('received_origin', 'in_transit', 'awaiting_payment', 'ready', 'assigned', 'out_for_delivery') THEN
    INSERT INTO parcel_codes (shipment_id, code) VALUES (NEW.id, new_handover_code()) ON CONFLICT (shipment_id) DO NOTHING;
  END IF;
  IF NEW.recipient_user_id IS NULL OR (TG_OP = 'UPDATE' AND NEW.status = OLD.status AND NEW.recipient_user_id IS NOT DISTINCT FROM OLD.recipient_user_id) THEN RETURN NULL; END IF;
  -- The code itself is never on a locked screen.
  BEGIN
    SELECT lower(coalesce(language, 'fr')) LIKE 'en%' INTO en FROM profiles WHERE id = NEW.recipient_user_id;
    t := CASE NEW.status WHEN 'received_origin' THEN CASE WHEN en THEN 'A parcel is registered for you' ELSE 'Un colis est enregistré pour vous' END
      WHEN 'in_transit' THEN CASE WHEN en THEN 'Your parcel is on its way' ELSE 'Votre colis est en route' END
      WHEN 'awaiting_payment' THEN CASE WHEN en THEN 'Your parcel has arrived' ELSE 'Votre colis est arrivé' END
      WHEN 'ready' THEN CASE WHEN en THEN 'Your parcel is ready' ELSE 'Votre colis est prêt' END
      WHEN 'out_for_delivery' THEN CASE WHEN en THEN 'Your parcel is coming to you' ELSE 'Votre colis arrive chez vous' END
      WHEN 'delivered' THEN CASE WHEN en THEN 'Parcel delivered' ELSE 'Colis remis' END END;
    b := NEW.ref || '. ' || CASE WHEN NEW.status = 'awaiting_payment' THEN CASE WHEN en THEN 'See what is due in the app.' ELSE 'Voyez le montant à payer dans l’application.' END
      WHEN NEW.status = 'delivered' THEN CASE WHEN en THEN 'Was it not you? Tell us.' ELSE 'Ce n’était pas vous ? Dites-le-nous.' END
      ELSE CASE WHEN en THEN 'Follow it and see your code in the app.' ELSE 'Suivez-le et voyez votre code dans l’application.' END END;
    IF t IS NOT NULL THEN PERFORM push_notify(NEW.recipient_user_id, t, b, '/?open=parcels', 'parcel-' || left(NEW.id::text, 8), 1440); PERFORM call_function('push-send'); END IF;
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'parcel push: %', SQLERRM; END;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS parcel_code_ready ON public.parcel_shipments;
CREATE TRIGGER parcel_code_ready AFTER INSERT OR UPDATE OF status, recipient_user_id ON public.parcel_shipments FOR EACH ROW EXECUTE FUNCTION public.parcel_code_ready();
INSERT INTO parcel_codes (shipment_id, code) SELECT id, new_handover_code() FROM parcel_shipments WHERE status IN ('received_origin', 'in_transit', 'awaiting_payment', 'ready', 'assigned', 'out_for_delivery') ON CONFLICT (shipment_id) DO NOTHING;
DROP POLICY IF EXISTS "Recipient reads the parcel code" ON public.parcel_codes;
CREATE POLICY "Recipient reads the parcel code" ON public.parcel_codes FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM parcel_shipments s WHERE s.id = parcel_codes.shipment_id AND s.recipient_user_id = (SELECT auth.uid())
  AND s.status IN ('received_origin', 'in_transit', 'awaiting_payment', 'ready', 'assigned', 'out_for_delivery')));

-- The same code from the first day to the door; a new one only if somebody tried to guess it.
CREATE OR REPLACE FUNCTION public.parcel_issue_code(p_shipment uuid, p_why text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE c text := public.new_handover_code(); s parcel_shipments;
BEGIN
  INSERT INTO parcel_codes (shipment_id, code) VALUES (p_shipment, c)
  ON CONFLICT (shipment_id) DO UPDATE SET code = CASE WHEN parcel_codes.attempts = 0 AND parcel_codes.locked_until IS NULL THEN parcel_codes.code ELSE EXCLUDED.code END, attempts = 0, locked_until = NULL, issued_at = now()
  RETURNING code INTO c;
  SELECT * INTO s FROM parcel_shipments WHERE id = p_shipment;
  PERFORM public.parcel_sms(p_shipment, CASE p_why
    WHEN 'pickup' THEN format('MboaExpress: votre colis %s est prêt à retirer chez %s. Code de retrait : %s (à donner au guichet seulement).',
      s.ref, (SELECT name FROM vendors WHERE id = s.forwarder_id), c)
    ELSE format('MboaExpress: %s va livrer votre colis %s. Code de livraison : %s, à donner au livreur seulement en recevant le colis.',
      coalesce((SELECT split_part(full_name, ' ', 1) FROM profiles WHERE id = s.courier_id), 'Un livreur'), s.ref, c) END);
  RETURN c;
END $function$;
CREATE OR REPLACE FUNCTION public.release_parcel(p_shipment uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE s parcel_shipments;
BEGIN
  SELECT * INTO s FROM parcel_shipments WHERE id = p_shipment AND courier_id = auth.uid() FOR UPDATE;
  IF s.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF s.status <> 'assigned' THEN RAISE EXCEPTION 'TOO_LATE: you already have the parcel; deliver it or call support'; END IF;
  UPDATE parcel_shipments SET courier_id = NULL, status = 'ready', assigned_at = NULL, updated_at = now() WHERE id = s.id;
  UPDATE parcel_codes SET code = new_handover_code(), attempts = 0, locked_until = NULL, issued_at = now() WHERE shipment_id = s.id;
  PERFORM public.parcel_log(s.id, 'released_by_courier', NULL);
  RETURN jsonb_build_object('status', 'ready');
END $function$;
CREATE OR REPLACE FUNCTION public.forwarder_register_parcel(p_vendor uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v vendors; s parcel_shipments; f jsonb; v_ref text; mode text := CASE WHEN p ->> 'delivery_mode' = 'pickup' THEN 'pickup' ELSE 'home' END;
  phone text := left(regexp_replace(coalesce(p ->> 'recipient_phone', ''), '[^\d+]', '', 'g'), 20);
  w numeric := NULLIF(p ->> 'weight_kg', '')::numeric; pay text := CASE WHEN coalesce((p ->> 'prepaid')::boolean, false) THEN 'prepaid' ELSE 'due' END;
BEGIN
  IF public.parcel_setting('enabled', 1) <= 0 THEN RAISE EXCEPTION 'PARCELS_PAUSED'; END IF;
  v := public.forwarder_check(p_vendor);
  IF length(trim(coalesce(p ->> 'recipient_name', ''))) < 2 THEN RAISE EXCEPTION 'RECIPIENT_REQUIRED: name of the person receiving'; END IF;
  IF length(regexp_replace(phone, '\D', '', 'g')) < 8 THEN RAISE EXCEPTION 'PHONE_REQUIRED: phone of the person receiving'; END IF;
  IF length(trim(coalesce(p ->> 'sender_name', ''))) < 2 THEN RAISE EXCEPTION 'SENDER_REQUIRED: name of the sender'; END IF;
  IF length(trim(coalesce(p ->> 'description', ''))) < 3 THEN RAISE EXCEPTION 'CONTENTS_REQUIRED: describe the contents'; END IF;
  IF w IS NULL OR w <= 0 OR w > 500 THEN RAISE EXCEPTION 'INVALID_WEIGHT: weight in kg, up to 500'; END IF;
  IF mode = 'home' AND length(trim(coalesce(p ->> 'address', ''))) < 3 THEN RAISE EXCEPTION 'ADDRESS_REQUIRED: delivery address'; END IF;
  f := public.parcel_fees(v.id, mode, NULLIF(p ->> 'lat', '')::double precision, NULLIF(p ->> 'lng', '')::double precision, w);
  LOOP
    v_ref := 'P-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 7));
    EXIT WHEN NOT EXISTS (SELECT 1 FROM parcel_shipments x WHERE x.ref = v_ref);
  END LOOP;
  INSERT INTO parcel_shipments (ref, forwarder_id, forwarder_ref, sender_name, sender_country, recipient_name, recipient_phone, recipient_user_id,
    delivery_mode, address, lat, lng, address_note, description, pieces, weight_kg, declared_value, duties_amount, distance_km, delivery_fee, service_fee,
    payment_status, paid_at, status, created_by)
  VALUES (v_ref, v.id, left(nullif(trim(coalesce(p ->> 'forwarder_ref', '')), ''), 60), left(trim(p ->> 'sender_name'), 80),
    left(nullif(trim(coalesce(p ->> 'sender_country', '')), ''), 60), left(trim(p ->> 'recipient_name'), 80), phone, public.channel_user(phone),
    mode, CASE WHEN mode = 'home' THEN left(trim(p ->> 'address'), 200) END,
    CASE WHEN mode = 'home' THEN NULLIF(p ->> 'lat', '')::double precision END, CASE WHEN mode = 'home' THEN NULLIF(p ->> 'lng', '')::double precision END,
    left(nullif(trim(coalesce(p ->> 'address_note', '')), ''), 200), left(trim(p ->> 'description'), 300),
    least(greatest(coalesce(NULLIF(p ->> 'pieces', '')::int, 1), 1), 50), w,
    greatest(coalesce(NULLIF(p ->> 'declared_value', '')::int, 0), 0), greatest(coalesce(NULLIF(p ->> 'duties_amount', '')::int, 0), 0),
    (f ->> 'distance_km')::numeric, (f ->> 'delivery_fee')::int, (f ->> 'service_fee')::int,
    pay, CASE WHEN pay = 'prepaid' THEN now() END, CASE WHEN pay = 'prepaid' THEN 'ready' ELSE 'awaiting_payment' END, auth.uid())
  RETURNING * INTO s;
  PERFORM public.parcel_log(s.id, 'registered', format('At %s depot%s', v.name, CASE WHEN s.forwarder_ref IS NOT NULL THEN ' (' || s.forwarder_ref || ')' ELSE '' END));
  IF pay = 'prepaid' THEN
    PERFORM public.parcel_forwarder_owes(s);
    PERFORM public.parcel_log(s.id, 'prepaid', 'Paid by the sender');
  END IF;
  PERFORM public.parcel_sms(s.id, format('MboaExpress: un colis de %s vous attend (%s, %s kg), via %s. %s Suivi : %s',
    split_part(s.sender_name, ' ', 1), s.ref, trim(to_char(s.weight_kg, 'FM9990.0')), v.name,
    CASE WHEN pay = 'prepaid' THEN CASE WHEN mode = 'home' THEN 'Déjà payé : nous le livrons bientôt.' ELSE 'Déjà payé.' END
         ELSE format('À payer : %s FCFA (droits, livraison, service), dans l''app ou au guichet.', public.parcel_amount_due(s)) END || coalesce((SELECT ' Votre code : ' || c.code || ', à garder jusqu''à la remise.' FROM parcel_codes c WHERE c.shipment_id = s.id), ''),
    public.parcel_track_url(s.track_token)));
  IF s.status = 'ready' AND mode = 'pickup' THEN PERFORM public.parcel_issue_code(s.id, 'pickup'); END IF;
  RETURN jsonb_build_object('id', s.id, 'ref', s.ref, 'status', s.status, 'amount_due', public.parcel_amount_due(s),
    'delivery_fee', s.delivery_fee, 'service_fee', s.service_fee, 'track_token', s.track_token);
END $function$;
CREATE OR REPLACE FUNCTION public.forwarder_advance_booking(p_shipment uuid, p_step text, p_value text DEFAULT NULL::text, p_ref text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE s parcel_shipments; w numeric; f jsonb; amt int; v vendors;
BEGIN
  SELECT * INTO s FROM parcel_shipments WHERE id = p_shipment FOR UPDATE;
  IF s.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  v := public.forwarder_check(s.forwarder_id);
  CASE p_step
  WHEN 'received' THEN
    IF s.status <> 'booked' THEN RAISE EXCEPTION 'INVALID_STEP'; END IF;
    w := NULLIF(replace(coalesce(p_value, ''), ',', '.'), '')::numeric;
    IF w IS NULL OR w <= 0 OR w > 500 THEN RAISE EXCEPTION 'INVALID_WEIGHT: weight in kg, up to 500'; END IF;
    -- Fees not yet paid follow the real weight; fees paid in the app stay as quoted.
    IF NOT s.fees_prepaid_in_app THEN
      f := public.parcel_fees(s.forwarder_id, s.delivery_mode, s.lat, s.lng, w);
      UPDATE parcel_shipments SET delivery_fee = (f ->> 'delivery_fee')::int WHERE id = s.id;
    END IF;
    UPDATE parcel_shipments SET status = 'received_origin', weight_kg = w, received_origin_at = now(), updated_at = now(),
      forwarder_ref = coalesce(left(nullif(trim(coalesce(p_ref, '')), ''), 60), forwarder_ref) WHERE id = s.id;
    PERFORM public.parcel_log(s.id, 'received_origin', format('At %s depot abroad, %s kg', v.name, w));
    PERFORM public.parcel_sms(s.id, format('MboaExpress: le colis %s est arrivé au dépôt de %s (%s kg). Prochaine étape : le départ.%s Suivi : %s', s.ref, v.name, trim(to_char(w, 'FM9990.0')), (SELECT ' Votre code : ' || c.code || ', à garder jusqu''à la remise.' FROM parcel_codes c WHERE c.shipment_id = s.id), public.parcel_track_url(s.track_token)));
  WHEN 'shipped' THEN
    IF s.status <> 'received_origin' THEN RAISE EXCEPTION 'INVALID_STEP'; END IF;
    UPDATE parcel_shipments SET status = 'in_transit', shipped_at = now(), updated_at = now(),
      shipment_ref = left(nullif(trim(coalesce(p_ref, p_value, '')), ''), 60) WHERE id = s.id;
    PERFORM public.parcel_log(s.id, 'shipped', coalesce('Flight or vessel ' || left(nullif(trim(coalesce(p_ref, p_value, '')), ''), 60), 'Shipped'));
    PERFORM public.parcel_sms(s.id, format('MboaExpress: le colis %s est en route vers le Cameroun (%s).', s.ref, CASE s.transport WHEN 'sea' THEN 'bateau' ELSE 'avion' END));
  WHEN 'arrived' THEN
    IF s.status <> 'in_transit' THEN RAISE EXCEPTION 'INVALID_STEP'; END IF;
    amt := greatest(coalesce(NULLIF(regexp_replace(coalesce(p_value, ''), '\D', '', 'g'), '')::int, 0), 0);
    UPDATE parcel_shipments SET duties_amount = amt, arrived_at_depot = now(), updated_at = now() WHERE id = s.id RETURNING * INTO s;
    IF public.parcel_amount_due(s) = 0 THEN
      UPDATE parcel_shipments SET status = 'ready', payment_status = CASE WHEN fees_prepaid_in_app THEN 'paid' ELSE payment_status END, paid_at = coalesce(paid_at, now())
       WHERE id = s.id RETURNING * INTO s;
    ELSE
      UPDATE parcel_shipments SET status = 'awaiting_payment' WHERE id = s.id RETURNING * INTO s;
    END IF;
    PERFORM public.parcel_log(s.id, 'registered', format('Arrived at %s depot in Douala%s', v.name, CASE WHEN amt > 0 THEN ', duties ' || amt || ' FCFA' ELSE '' END));
    PERFORM public.parcel_sms(s.id, format('MboaExpress: votre colis %s est arrivé à Douala. %s Suivi : %s', s.ref,
      CASE WHEN public.parcel_amount_due(s) > 0 THEN format('À payer : %s FCFA, dans l''app ou au guichet.', public.parcel_amount_due(s))
           WHEN s.delivery_mode = 'home' THEN 'Rien à payer : nous le livrons bientôt.' ELSE 'Rien à payer.' END,
      public.parcel_track_url(s.track_token)));
    IF s.status = 'ready' AND s.delivery_mode = 'pickup' THEN PERFORM public.parcel_issue_code(s.id, 'pickup'); END IF;
  ELSE RAISE EXCEPTION 'INVALID_STEP';
  END CASE;
  SELECT * INTO s FROM parcel_shipments WHERE id = p_shipment;
  RETURN jsonb_build_object('status', s.status, 'amount_due', public.parcel_amount_due(s));
END $function$;
-- A parcel joins an account by its phone number: only the first account with that number, and the phone is told.
CREATE OR REPLACE FUNCTION public.claim_my_parcels()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE ph text; n int := 0; x uuid;
BEGIN
  SELECT public.channel_phone(phone) INTO ph FROM profiles WHERE id = auth.uid();
  IF coalesce(ph, '') = '' THEN RETURN 0; END IF;
  IF public.channel_user(ph) IS DISTINCT FROM auth.uid() THEN RETURN 0; END IF;
  FOR x IN UPDATE parcel_shipments SET recipient_user_id = auth.uid()
     WHERE recipient_user_id IS NULL AND public.channel_phone(recipient_phone) = ph AND created_at > now() - interval '60 days' RETURNING id LOOP
    n := n + 1;
    PERFORM public.parcel_sms(x, format('MboaExpress: le colis %s est maintenant suivi dans l''application avec votre numéro. Ce n''est pas vous ? Répondez à ce message.', (SELECT ref FROM parcel_shipments WHERE id = x)));
  END LOOP;
  RETURN n;
END $function$;

-- Which part of the parcel page somebody needs: sending is for people abroad.
CREATE OR REPLACE FUNCTION public.my_parcel_sides() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN '{"coming": 0, "sent": 0}'; END IF;
  PERFORM claim_my_parcels();
  RETURN (SELECT jsonb_build_object('coming', count(*) FILTER (WHERE recipient_user_id = auth.uid() AND (status NOT IN ('delivered', 'collected', 'returned', 'cancelled') OR updated_at > now() - interval '30 days')),
    'sent', count(*) FILTER (WHERE sender_user_id = auth.uid() AND (status NOT IN ('delivered', 'collected', 'returned', 'cancelled') OR updated_at > now() - interval '90 days'))) FROM parcel_shipments WHERE auth.uid() IN (recipient_user_id, sender_user_id));
END $$;

REVOKE ALL ON FUNCTION public.score_ride_review(), public.refresh_rating(uuid), public.review_to_profile(), public.points_setting(text, numeric), public.points_balance(uuid), public.points_off(uuid, text, integer),
  public.earn_points(), public.points_sweep(), public.parcel_code_ready(), public.my_points(), public.use_points(uuid, boolean), public.admin_set_points(boolean, numeric, integer, integer), public.my_parcel_sides(), public.rate_errand_points(uuid, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.my_points(), public.use_points(uuid, boolean), public.admin_set_points(boolean, numeric, integer, integer), public.my_parcel_sides(), public.rate_errand_points(uuid, jsonb, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.refresh_rating(uuid), public.points_balance(uuid), public.points_sweep() TO service_role;
