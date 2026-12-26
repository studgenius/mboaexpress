-- 1. Discounts given by the app itself, shown on the price of each vehicle.
--    Who: a first trip; someone back after a month; every tenth trip; a trip at a quiet
--    hour. One at a time, never added to a code. MboaExpress pays it: the driver earns the
--    full price (same path as the codes: ride_requests.promo_amount). A monthly budget
--    stops them all. Off until the team turns them on (on in the test project).
-- 2. The weather of the cities, kept three hours, and how busy the roads are at each hour,
--    from our own finished trips. Nobody's position is sent anywhere.
-- Safe to run twice.

ALTER TABLE promotions ADD COLUMN IF NOT EXISTS auto_rule text UNIQUE CHECK (auto_rule IN ('first', 'back', 'regular', 'quiet'));
INSERT INTO promotions (code, title, discount_type, discount_value, max_redemptions, is_active, auto_rule)
VALUES ('AUTO-FIRST', 'First trip', 'percentage', 0, 2147483647, false, 'first'), ('AUTO-BACK', 'Back after a break', 'percentage', 0, 2147483647, false, 'back'),
       ('AUTO-REGULAR', 'Loyal passenger', 'percentage', 0, 2147483647, false, 'regular'), ('AUTO-QUIET', 'Quiet hours', 'percentage', 0, 2147483647, false, 'quiet') ON CONFLICT DO NOTHING;
INSERT INTO app_settings (key, value) SELECT 'discounts', jsonb_build_object('enabled', EXISTS (SELECT 1 FROM app_settings WHERE key = 'demo_wallet_topups' AND value = 'true'::jsonb), 'month_budget', 100000, 'rules',
  '{"first": {"on": true, "pct": 20, "max": 500}, "back": {"on": true, "pct": 15, "max": 500, "days": 30}, "regular": {"on": true, "pct": 20, "max": 500, "every": 10}, "quiet": {"on": true, "pct": 5, "max": 300, "from": "10:00", "to": "15:00", "days": [1, 2, 3, 4, 5]}}'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.discounts_spent()
RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT coalesce(sum(u.amount), 0) FROM promotion_uses u JOIN promotions p ON p.id = u.promotion_id WHERE p.auto_rule IS NOT NULL AND u.state <> 'released' AND u.created_at >= date_trunc('month', now());
$f$;

-- The best discount of the moment for this person and this price; no row when there is none.
-- p_only: the rule kept with a price less than ten minutes old; its hour is not looked at again.
CREATE OR REPLACE FUNCTION public.auto_discount(p_user uuid, p_service text, p_fare integer, p_when timestamptz DEFAULT NULL, p_country text DEFAULT NULL, p_only text DEFAULT NULL)
RETURNS TABLE(promo uuid, rule text, amount integer, pct integer, most integer) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE s jsonb := (SELECT value FROM app_settings WHERE key = 'discounts'); r jsonb := s -> 'rules'; done int; last timestamptz; loc timestamp; ok text[] := '{}';
BEGIN
  IF NOT coalesce((s ->> 'enabled')::boolean, false) OR p_service NOT IN ('moto', 'standard') OR p_fare < 600 THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM profiles WHERE id = p_user AND role = 'customer') THEN RETURN; END IF;
  SELECT count(*), max(coalesce(q.completed_at, q.created_at)) INTO done, last FROM ride_requests q WHERE q.user_id = p_user AND q.status = 'completed';
  loc := coalesce(p_when, now()) AT TIME ZONE coalesce((SELECT timezone FROM countries WHERE code = upper(p_country)), 'Africa/Douala');
  IF done = 0 AND NOT EXISTS (SELECT 1 FROM promotion_uses u JOIN promotions p ON p.id = u.promotion_id WHERE p.auto_rule = 'first' AND u.state <> 'released' AND (u.user_id = p_user OR share_a_device(u.user_id, p_user))) THEN ok := ok || 'first'::text; END IF;
  IF done > 0 AND last < now() - make_interval(days => (r #>> '{back,days}')::int)
     AND NOT EXISTS (SELECT 1 FROM promotion_uses u JOIN promotions p ON p.id = u.promotion_id WHERE p.auto_rule = 'back' AND u.state <> 'released' AND u.user_id = p_user AND u.created_at > last) THEN ok := ok || 'back'::text; END IF;
  IF done > 0 AND done % (r #>> '{regular,every}')::int = (r #>> '{regular,every}')::int - 1
     AND NOT EXISTS (SELECT 1 FROM promotion_uses u JOIN promotions p ON p.id = u.promotion_id WHERE p.auto_rule = 'regular' AND u.state = 'held' AND u.user_id = p_user) THEN ok := ok || 'regular'::text; END IF;
  IF (p_only = 'quiet' OR ((r #> '{quiet,days}') @> to_jsonb(extract(isodow FROM loc)::int) AND loc::time >= (r #>> '{quiet,from}')::time AND loc::time < (r #>> '{quiet,to}')::time))
     AND NOT EXISTS (SELECT 1 FROM promotion_uses u JOIN promotions p ON p.id = u.promotion_id WHERE p.auto_rule = 'quiet' AND u.state <> 'released' AND u.user_id = p_user AND u.created_at > now() - interval '20 hours') THEN ok := ok || 'quiet'::text; END IF;
  -- To the nearest 50 FCFA, 50 at least.
  RETURN QUERY SELECT p.id, p.auto_rule, x.n, (r -> p.auto_rule ->> 'pct')::int, (r -> p.auto_rule ->> 'max')::int
    FROM promotions p, LATERAL (SELECT least(greatest(50, round(p_fare * (r -> p.auto_rule ->> 'pct')::numeric / 100 / 50)::int * 50), (r -> p.auto_rule ->> 'max')::int) AS n) x
   WHERE p.auto_rule = ANY (ok) AND (p_only IS NULL OR p.auto_rule = p_only) AND coalesce((r -> p.auto_rule ->> 'on')::boolean, false)
     AND discounts_spent() + x.n <= (s ->> 'month_budget')::bigint
   ORDER BY x.n DESC, (r -> p.auto_rule ->> 'pct')::int DESC LIMIT 1;
END $f$;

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

CREATE OR REPLACE FUNCTION public.apply_promo(p_quote uuid, p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE q ride_quotes%ROWTYPE; p promotions%ROWTYPE; d integer; a record;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO q FROM ride_quotes WHERE id = p_quote AND user_id = auth.uid() AND used_at IS NULL FOR UPDATE;
  IF q.id IS NULL THEN RAISE EXCEPTION 'QUOTE_NOT_FOUND'; END IF;
  -- Without a code, the discount of the moment, if there is one. The two are never added.
  SELECT * INTO a FROM auto_discount(auth.uid(), q.service_type, q.total, q.for_time, q.country_code);
  UPDATE ride_quotes SET promo_id = a.promo, promo_amount = coalesce(a.amount, 0) WHERE id = q.id;
  IF coalesce(btrim(p_code), '') = '' THEN RETURN jsonb_build_object('discount', 0, 'total', q.total); END IF;
  SELECT * INTO p FROM promotions WHERE code = upper(btrim(p_code)) AND auto_rule IS NULL;
  d := promo_discount(p.id, auth.uid(), q.service_type, q.total);
  IF coalesce(a.amount, 0) >= d THEN RAISE EXCEPTION 'PROMO_LESS: your discount on this trip is already better'; END IF;
  UPDATE ride_quotes SET promo_id = p.id, promo_amount = d WHERE id = q.id;
  RETURN jsonb_build_object('discount', d, 'total', q.total - d, 'code', p.code);
END $function$;

DROP FUNCTION IF EXISTS public.quote_trip(text, double precision, double precision, double precision, double precision, integer, timestamptz);
CREATE OR REPLACE FUNCTION public.quote_trip(p_country_code text, p_pickup_lat double precision, p_pickup_lng double precision, p_dest_lat double precision, p_dest_lng double precision, p_passengers integer DEFAULT 1, p_when timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE(quote_id uuid, service_type text, total integer, capacity integer, expires_at timestamp with time zone, distance_km numeric, duration_min integer, is_intercity boolean, base_total integer, busy_pct numeric, busy_reason text, discount integer, discount_rule text, discount_pct integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE est record; q record; a record;
  v_paid boolean := EXISTS (SELECT 1 FROM ride_pay_requests x WHERE x.requester_id = auth.uid() AND x.status = 'paid' AND x.paid_at > now() - interval '48 hours'); closed text := coalesce(moto_closed(p_pickup_lat, p_pickup_lng, p_when), moto_closed(p_dest_lat, p_dest_lng, p_when));
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF crosses_border(p_pickup_lat, p_pickup_lng, p_dest_lat, p_dest_lng) THEN RAISE EXCEPTION 'CROSS_BORDER: this trip crosses a border, book the ride to the border post'; END IF;
  SELECT * INTO est FROM trip_estimate(p_pickup_lat, p_pickup_lng, p_dest_lat, p_dest_lng);
  PERFORM set_config('mboa.seat_fares', CASE WHEN est.is_intercity THEN '' ELSE seat_fares(p_pickup_lat, p_pickup_lng, p_dest_lat, p_dest_lng)::text END, true);
  FOR q IN SELECT * FROM quote_rides(p_country_code, est.distance_km, est.duration_min, p_passengers, est.is_intercity, p_when) x WHERE NOT (x.service_type = 'moto' AND closed IS NOT NULL) LOOP
    quote_id := q.quote_id; service_type := q.service_type; total := q.total; capacity := q.capacity; expires_at := q.expires_at; distance_km := est.distance_km; duration_min := est.duration_min;
    is_intercity := est.is_intercity; base_total := q.base_total; busy_pct := q.busy_pct; busy_reason := q.busy_reason; discount := 0; discount_rule := NULL; discount_pct := NULL;
    IF NOT v_paid AND NOT est.is_intercity THEN
      SELECT * INTO a FROM auto_discount(auth.uid(), q.service_type, q.total, p_when, p_country_code);
      IF a.amount > 0 THEN
        UPDATE ride_quotes r SET promo_id = a.promo, promo_amount = a.amount WHERE r.id = q.quote_id;
        discount := a.amount; discount_rule := a.rule; discount_pct := a.pct;
      END IF;
    END IF;
    RETURN NEXT;
  END LOOP;
  IF closed IS NOT NULL THEN DELETE FROM ride_quotes d WHERE d.user_id = auth.uid() AND d.service_type = 'moto' AND d.created_at = now(); END IF;
END $function$;

-- For the home page: what the next trip gets, before any address.
CREATE OR REPLACE FUNCTION public.my_discount(p_country text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT jsonb_build_object('rule', a.rule, 'pct', a.pct, 'max', a.most) FROM auto_discount(auth.uid(), 'standard', 3000, NULL, p_country) a;
$f$;

CREATE OR REPLACE FUNCTION public.admin_discounts()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT value FROM app_settings WHERE key = 'discounts') || jsonb_build_object('spent', discounts_spent(), 'uses', (SELECT coalesce(jsonb_object_agg(p.auto_rule, (SELECT jsonb_build_object('n', count(*), 'amount', coalesce(sum(u.amount), 0))
    FROM promotion_uses u WHERE u.promotion_id = p.id AND u.state <> 'released' AND u.created_at >= date_trunc('month', now()))), '{}') FROM promotions p WHERE p.auto_rule IS NOT NULL));
END $f$;

CREATE OR REPLACE FUNCTION public.admin_set_discounts(p_enabled boolean, p_month_budget integer, p_rules jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE k text; old jsonb := (SELECT value FROM app_settings WHERE key = 'discounts'); n jsonb := old -> 'rules'; v jsonb;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF p_month_budget IS NULL OR p_month_budget NOT BETWEEN 0 AND 20000000 THEN RAISE EXCEPTION 'BUDGET: between 0 and 20 000 000 FCFA'; END IF;
  FOREACH k IN ARRAY ARRAY['first', 'back', 'regular', 'quiet'] LOOP
    v := p_rules -> k; CONTINUE WHEN v IS NULL;
    IF coalesce((v ->> 'pct')::int, 0) NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'PERCENT: between 1 and 50'; END IF;
    IF coalesce((v ->> 'max')::int, 0) NOT BETWEEN 50 AND 5000 OR (v ->> 'max')::int % 50 <> 0 THEN RAISE EXCEPTION 'MAXIMUM: between 50 and 5 000 FCFA, by steps of 50'; END IF;
    n := jsonb_set(n, ARRAY[k], (n -> k) || jsonb_build_object('on', coalesce((v ->> 'on')::boolean, false), 'pct', (v ->> 'pct')::int, 'max', (v ->> 'max')::int));
  END LOOP;
  UPDATE app_settings SET value = jsonb_build_object('enabled', coalesce(p_enabled, false), 'month_budget', p_month_budget, 'rules', n) WHERE key = 'discounts';
  PERFORM siem_log('admin_action', 'medium', auth.uid(), 'Automatic discounts changed', jsonb_build_object('enabled', p_enabled, 'month_budget', p_month_budget), 'audit', NULL, NULL);
END $f$;

-- ---- Weather and roads ------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS city_weather (
  city_id uuid PRIMARY KEY REFERENCES country_cities(id) ON DELETE CASCADE,
  hours jsonb NOT NULL DEFAULT '[]', fetched_at timestamptz, expires_at timestamptz NOT NULL DEFAULT now(), asked_at timestamptz
);
ALTER TABLE city_weather ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON city_weather FROM PUBLIC, anon, authenticated;
GRANT ALL ON city_weather TO service_role;

-- How long a kilometre takes at each hour, against the quiet hours, from our finished trips.
-- An hour with fewer than 30 trips says nothing: the app then uses the usual rush hours.
CREATE OR REPLACE FUNCTION public.city_roads(p_city uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  WITH c AS (SELECT x.latitude AS la, x.longitude AS lo, coalesce(k.timezone, 'Africa/Douala') AS tz FROM country_cities x JOIN countries k ON k.code = x.country_code WHERE x.id = p_city),
  t AS (SELECT extract(hour FROM r.started_at AT TIME ZONE c.tz)::int AS h, extract(isodow FROM r.started_at AT TIME ZONE c.tz) > 5 AS we,
               extract(epoch FROM r.completed_at - r.started_at) / 60 / greatest(0.5, 111 * sqrt(power(r.destination_lat - r.pickup_lat, 2) + power((r.destination_lng - r.pickup_lng) * cos(radians(r.pickup_lat)), 2))) AS pace
          FROM ride_requests r, c WHERE r.status = 'completed' AND r.started_at > now() - interval '60 days' AND r.completed_at > r.started_at + interval '2 minutes' AND r.completed_at < r.started_at + interval '3 hours'
           AND r.booking_mode IS DISTINCT FROM 'hourly' AND abs(r.pickup_lat - c.la) < 0.25 AND abs(r.pickup_lng - c.lo) < 0.25 AND abs(r.destination_lat - c.la) < 0.25 AND abs(r.destination_lng - c.lo) < 0.25),
  b AS (SELECT percentile_cont(0.25) WITHIN GROUP (ORDER BY pace) AS calm FROM t),
  h AS (SELECT we, h, round((percentile_cont(0.5) WITHIN GROUP (ORDER BY pace) / nullif((SELECT calm FROM b), 0))::numeric, 2) AS f FROM t GROUP BY we, h HAVING count(*) >= 30)
  SELECT coalesce(jsonb_object_agg(CASE WHEN we THEN 'w' ELSE 'd' END || h, f), '{}') FROM h;
$f$;

-- For the server only: the city, what is kept, and whether it is this call's turn to ask again.
CREATE OR REPLACE FUNCTION public.weather_turn(p_country text, p_city text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE c country_cities%ROWTYPE; w city_weather%ROWTYPE; mine boolean := false;
BEGIN
  SELECT * INTO c FROM country_cities WHERE country_code = upper(p_country) AND (p_city IS NULL OR name = p_city) ORDER BY wave, created_at, name LIMIT 1;
  IF c.id IS NULL THEN SELECT * INTO c FROM country_cities WHERE country_code = upper(p_country) ORDER BY wave, created_at, name LIMIT 1; END IF;
  IF c.id IS NULL THEN RETURN NULL; END IF;
  INSERT INTO city_weather (city_id) VALUES (c.id) ON CONFLICT DO NOTHING;
  -- One call at a time, and not more than one every ten minutes when the service is down.
  UPDATE city_weather SET asked_at = now() WHERE city_id = c.id AND expires_at <= now() AND (asked_at IS NULL OR asked_at < now() - interval '10 minutes');
  mine := FOUND;
  SELECT * INTO w FROM city_weather WHERE city_id = c.id;
  RETURN jsonb_build_object('id', c.id, 'city', c.name, 'lat', round(c.latitude::numeric, 3), 'lng', round(c.longitude::numeric, 3), 'timezone', (SELECT timezone FROM countries WHERE code = c.country_code),
    'ask', mine, 'hours', w.hours, 'at', w.fetched_at, 'roads', city_roads(c.id));
END $f$;
CREATE OR REPLACE FUNCTION public.keep_weather(p_city uuid, p_hours jsonb, p_expires timestamptz)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $f$
  UPDATE city_weather SET hours = p_hours, fetched_at = now(), expires_at = greatest(p_expires, now() + interval '3 hours') WHERE city_id = p_city;
$f$;

REVOKE ALL ON FUNCTION public.discounts_spent(), public.auto_discount(uuid, text, integer, timestamptz, text, text), public.my_discount(text), public.admin_discounts(), public.admin_set_discounts(boolean, integer, jsonb),
  public.city_roads(uuid), public.weather_turn(text, text), public.keep_weather(uuid, jsonb, timestamptz), public.quote_trip(text, double precision, double precision, double precision, double precision, integer, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.my_discount(text), public.admin_discounts(), public.admin_set_discounts(boolean, integer, jsonb), public.quote_trip(text, double precision, double precision, double precision, double precision, integer, timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.weather_turn(text, text), public.keep_weather(uuid, jsonb, timestamptz), public.quote_trip(text, double precision, double precision, double precision, double precision, integer, timestamptz) TO service_role;
