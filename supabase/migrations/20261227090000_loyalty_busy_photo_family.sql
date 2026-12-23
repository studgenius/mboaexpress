-- Loyal drivers pay less commission, prices at busy times under an official
-- ceiling, the driver's photo, documents asked right after sign-up, and a ride
-- paid by a relative who may be anywhere in the world. Safe to run twice.

-- Replaces one piece of an existing function, once.
CREATE OR REPLACE FUNCTION pg_temp.patch(p_fn text, p_old text, p_new text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text := (SELECT pg_get_functiondef(oid) FROM pg_proc WHERE proname = p_fn AND pronamespace = 'public'::regnamespace);
BEGIN
  IF position(p_new IN d) > 0 THEN RETURN; END IF;
  IF position(p_old IN d) = 0 THEN RAISE EXCEPTION 'patch: % has changed, "%" not found', p_fn, left(p_old, 60); END IF;
  EXECUTE replace(d, p_old, p_new);
END $$;

-- ===========================================================================
-- 1. Loyalty: Silver, Gold, Platinum
-- ===========================================================================
INSERT INTO app_settings (key, value) VALUES ('loyalty', '{"enabled": true, "min_rating": 4.5, "max_cancel_pct": 10, "tiers": [
  {"key": "silver", "jobs": 60, "points": 2}, {"key": "gold", "jobs": 150, "points": 4}, {"key": "platinum", "jobs": 300, "points": 6}]}') ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS driver_loyalty (
  driver_id uuid PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  tier text NOT NULL DEFAULT 'bronze' CHECK (tier IN ('bronze', 'silver', 'gold', 'platinum')),
  until timestamptz,               -- a tier is kept 30 days after it was last earned
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE driver_loyalty ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Own loyalty" ON driver_loyalty;
CREATE POLICY "Own loyalty" ON driver_loyalty FOR SELECT TO authenticated USING (driver_id = auth.uid() OR public.is_admin());
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON driver_loyalty FROM anon, authenticated;

-- What the last 30 days say about a driver (rides, errands and parcels).
CREATE OR REPLACE FUNCTION public.loyalty_stats(p_driver uuid, OUT jobs int, OUT cancels int, OUT rating numeric, OUT incidents int)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT (SELECT count(*) FROM ride_requests WHERE driver_id = p_driver AND status = 'completed' AND created_at > now() - interval '30 days')::int
       + (SELECT count(*) FROM errands WHERE driver_id = p_driver AND status = 'delivered' AND delivered_at > now() - interval '30 days')::int
       + (SELECT count(*) FROM parcel_shipments WHERE courier_id = p_driver AND status = 'delivered' AND delivered_at > now() - interval '30 days')::int,
    (SELECT count(*) FROM ride_requests WHERE driver_id = p_driver AND status = 'cancelled' AND coalesce(cancellation_reason, '') ILIKE 'driver%' AND created_at > now() - interval '30 days')::int,
    (SELECT round(avg(x.rating), 2) FROM (SELECT r.rating FROM ride_reviews r WHERE r.driver_id = p_driver ORDER BY r.created_at DESC LIMIT 50) x),
    (SELECT count(*) FROM incident_reports WHERE provider_id = p_driver AND risk_level IN ('high', 'critical') AND created_at > now() - interval '90 days'
        AND NOT (category = 'accident' AND reporter_id = p_driver))::int;
$$;

CREATE OR REPLACE FUNCTION public.refresh_loyalty(p_driver uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s jsonb := (SELECT value FROM app_settings WHERE key = 'loyalty'); st record; now_tier text := 'bronze'; cur driver_loyalty%ROWTYPE; t jsonb;
  ranks constant text[] := ARRAY['bronze', 'silver', 'gold', 'platinum'];
BEGIN
  SELECT * INTO st FROM loyalty_stats(p_driver);
  IF st.incidents = 0 AND coalesce(st.rating, 5) >= (s ->> 'min_rating')::numeric
     AND 100.0 * st.cancels / greatest(1, st.jobs + st.cancels) <= (s ->> 'max_cancel_pct')::numeric THEN
    FOR t IN SELECT x FROM jsonb_array_elements(s -> 'tiers') x ORDER BY (x ->> 'jobs')::int LOOP
      IF st.jobs >= (t ->> 'jobs')::int THEN now_tier := t ->> 'key'; END IF;
    END LOOP;
  END IF;
  SELECT * INTO cur FROM driver_loyalty WHERE driver_id = p_driver FOR UPDATE;
  -- A quiet month does not take the tier away at once; a serious incident does.
  IF cur.driver_id IS NOT NULL AND st.incidents = 0 AND cur.until > now() AND array_position(ranks, cur.tier) > array_position(ranks, now_tier) THEN RETURN cur.tier; END IF;
  INSERT INTO driver_loyalty (driver_id, tier, until) VALUES (p_driver, now_tier, CASE WHEN now_tier <> 'bronze' THEN now() + interval '30 days' END)
  ON CONFLICT (driver_id) DO UPDATE SET tier = EXCLUDED.tier, until = EXCLUDED.until, updated_at = now();
  RETURN now_tier;
END $$;

CREATE OR REPLACE FUNCTION public.loyalty_sweep() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d uuid; n int := 0;
BEGIN
  FOR d IN SELECT id FROM profiles WHERE role = 'driver' AND provider_status IN ('approved', 'active') LOOP PERFORM refresh_loyalty(d); n := n + 1; END LOOP;
  RETURN n;
END $$;

-- Percentage points taken off the commission.
CREATE OR REPLACE FUNCTION public.loyalty_points(p_driver uuid, p_at timestamptz DEFAULT now()) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT (t ->> 'points')::numeric FROM driver_loyalty l, app_settings s, jsonb_array_elements(s.value -> 'tiers') t
    WHERE l.driver_id = p_driver AND l.until > p_at AND s.key = 'loyalty' AND (s.value ->> 'enabled')::boolean AND t ->> 'key' = l.tier), 0);
$$;

-- The one place that sets a trip's commission: the best of the pass and the tier.
CREATE OR REPLACE FUNCTION public.driver_commission_rate(p_driver uuid, p_service text, p_at timestamptz DEFAULT now()) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH base AS (
    SELECT coalesce((SELECT commission_rate FROM service_config WHERE service_type = CASE WHEN p_service LIKE 'private_driver%' THEN 'private_driver' ELSE p_service END), 15)::numeric AS pct
  )
  SELECT least(pct, greatest(pct - loyalty_points(p_driver, p_at), 0),
    CASE WHEN EXISTS (SELECT 1 FROM driver_plans WHERE driver_id = p_driver AND started_at <= p_at AND expires_at > p_at) THEN driver_plan_setting('pass_commission', 5) END)
  FROM base;
$$;

-- Errands and parcels: the same points off the delivery fee.
SELECT pg_temp.patch('complete_errand', 'share := e.delivery_fee - round(e.delivery_fee * pct / 100.0)::int',
  'share := e.delivery_fee - round(e.delivery_fee * greatest(0, pct - public.loyalty_points(e.driver_id)) / 100.0)::int');
SELECT pg_temp.patch('deliver_parcel', 'round(s.delivery_fee * public.parcel_setting(''courier_commission_pct'', 15) / 100.0)',
  'round(s.delivery_fee * greatest(0, public.parcel_setting(''courier_commission_pct'', 15) - public.loyalty_points(auth.uid())) / 100.0)');

CREATE OR REPLACE FUNCTION public.my_loyalty() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s jsonb := (SELECT value FROM app_settings WHERE key = 'loyalty'); st record; t text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'driver') THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  t := refresh_loyalty(auth.uid());
  SELECT * INTO st FROM loyalty_stats(auth.uid());
  RETURN jsonb_build_object('enabled', (s ->> 'enabled')::boolean, 'tier', t, 'points', loyalty_points(auth.uid()), 'until', (SELECT until FROM driver_loyalty WHERE driver_id = auth.uid()),
    'jobs', st.jobs, 'rating', st.rating, 'cancel_pct', round(100.0 * st.cancels / greatest(1, st.jobs + st.cancels)), 'incidents', st.incidents,
    'min_rating', s -> 'min_rating', 'max_cancel_pct', s -> 'max_cancel_pct', 'tiers', s -> 'tiers',
    'rates', (SELECT jsonb_object_agg(service_type, jsonb_build_object('normal', commission_rate, 'yours', driver_commission_rate(auth.uid(), service_type))) FROM service_config WHERE is_active AND service_type IN ('moto', 'standard')));
END $$;

-- ===========================================================================
-- 2. Busy times, never above the ceiling set by the authorities
-- ===========================================================================
-- Off until the team switches it on AND records an official decision.
INSERT INTO app_settings (key, value) VALUES ('busy_pricing', '{"enabled": false, "services": ["moto", "standard", "coride"],
  "hours": [{"days": [1,2,3,4,5], "from": "06:30", "to": "09:00", "pct": 15}, {"days": [1,2,3,4,5], "from": "16:30", "to": "19:30", "pct": 15}],
  "demand": {"enabled": true, "min_waiting": 5, "steps": [{"ratio": 1.5, "pct": 10}, {"ratio": 3, "pct": 20}]}}') ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS fare_caps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  country_code text NOT NULL DEFAULT 'CM',
  authority text NOT NULL,
  reference text NOT NULL,
  decided_on date NOT NULL,
  valid_from date NOT NULL,
  valid_until date,
  max_increase_pct numeric(5,2) CHECK (max_increase_pct BETWEEN 0 AND 100),
  max_fare_day int CHECK (max_fare_day > 0),       -- FCFA, one trip in town, 05:00 to 22:00
  max_fare_night int CHECK (max_fare_night > 0),
  services text[] NOT NULL DEFAULT '{standard}',   -- what the two amounts apply to
  recorded_by uuid REFERENCES profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  CHECK (max_increase_pct IS NOT NULL OR max_fare_day IS NOT NULL OR max_fare_night IS NOT NULL),
  CHECK (valid_until IS NULL OR valid_until >= valid_from)
);
ALTER TABLE fare_caps ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Everyone may read the ceilings in force" ON fare_caps;
CREATE POLICY "Everyone may read the ceilings in force" ON fare_caps FOR SELECT TO authenticated USING (revoked_at IS NULL OR public.is_admin());
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON fare_caps FROM anon, authenticated;

ALTER TABLE ride_quotes ADD COLUMN IF NOT EXISTS base_total int;
ALTER TABLE ride_quotes ADD COLUMN IF NOT EXISTS busy_pct numeric(5,2) NOT NULL DEFAULT 0;
ALTER TABLE ride_quotes ADD COLUMN IF NOT EXISTS for_time timestamptz;
ALTER TABLE ride_requests ADD COLUMN IF NOT EXISTS busy_pct numeric(5,2) NOT NULL DEFAULT 0;
ALTER TABLE trip_receipts ADD COLUMN IF NOT EXISTS busy_pct numeric(5,2) NOT NULL DEFAULT 0;
ALTER TABLE trip_receipts ADD COLUMN IF NOT EXISTS busy_amount int NOT NULL DEFAULT 0;
ALTER TABLE trip_receipts ADD COLUMN IF NOT EXISTS loyalty_tier text;

-- Requests waiting for each free driver, right now.
CREATE OR REPLACE FUNCTION public.demand_ratio(OUT waiting int, OUT free_drivers int, OUT ratio numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH x AS (SELECT
    (SELECT count(*) FROM ride_requests WHERE status = 'searching' AND scheduled_time IS NULL AND created_at > now() - interval '15 minutes')::int AS w,
    (SELECT count(*) FROM profiles p WHERE p.role = 'driver' AND p.is_online AND p.provider_status IN ('approved', 'active')
       AND NOT EXISTS (SELECT 1 FROM ride_requests r WHERE r.driver_id = p.id AND r.status IN ('accepted', 'arrived', 'in_progress')))::int AS f)
  SELECT w, f, round(w::numeric / greatest(f, 1), 2) FROM x;
$$;

-- The price of a trip: regular price, busy-time increase, official ceilings.
CREATE OR REPLACE FUNCTION public.busy_fare(p_amount int, p_country text, p_service text, p_intercity boolean, p_when timestamptz DEFAULT NULL, p_exempt boolean DEFAULT false,
  OUT total int, OUT pct numeric, OUT reason text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE s jsonb := (SELECT value FROM app_settings WHERE key = 'busy_pricing');
  loc timestamp := coalesce(p_when, now()) AT TIME ZONE coalesce((SELECT timezone FROM countries WHERE code = upper(p_country)), 'Africa/Douala');
  cap numeric; top int; h numeric; d numeric := 0; dem record;
BEGIN
  total := p_amount; pct := 0;
  IF coalesce(p_intercity, false) THEN RETURN; END IF;
  SELECT min(c.max_increase_pct), min(CASE WHEN p_service = ANY (c.services) THEN CASE WHEN loc::time >= '22:00' OR loc::time < '05:00' THEN c.max_fare_night ELSE c.max_fare_day END END)
    INTO cap, top FROM fare_caps c
   WHERE c.country_code = upper(p_country) AND c.revoked_at IS NULL AND loc::date >= c.valid_from AND (c.valid_until IS NULL OR loc::date <= c.valid_until);
  -- No official percentage in force: no increase at all.
  IF coalesce((s ->> 'enabled')::boolean, false) AND coalesce(cap, 0) > 0 AND NOT p_exempt AND (s -> 'services') ? p_service THEN
    SELECT coalesce(max((w ->> 'pct')::numeric), 0) INTO h FROM jsonb_array_elements(s -> 'hours') w
     WHERE (w -> 'days') @> to_jsonb(extract(isodow FROM loc)::int) AND loc::time >= (w ->> 'from')::time AND loc::time < (w ->> 'to')::time;
    IF p_when IS NULL AND coalesce((s #>> '{demand,enabled}')::boolean, false) THEN
      SELECT * INTO dem FROM demand_ratio();
      IF dem.waiting >= (s #>> '{demand,min_waiting}')::int THEN
        SELECT coalesce(max((x ->> 'pct')::numeric), 0) INTO d FROM jsonb_array_elements(s #> '{demand,steps}') x WHERE dem.ratio >= (x ->> 'ratio')::numeric;
      END IF;
    END IF;
    pct := least(greatest(h, d), cap);
    reason := CASE WHEN pct > 0 THEN CASE WHEN d > h THEN 'demand' ELSE 'hours' END END;
    -- Rounded down to 25 FCFA, so the ceiling is never passed.
    total := greatest(p_amount, (floor(p_amount * (1 + pct / 100) / 25) * 25)::int);
  END IF;
  IF top IS NOT NULL AND total > top THEN total := top; END IF;
  IF total <= p_amount THEN pct := 0; reason := NULL; ELSE pct := round(100.0 * (total - p_amount) / p_amount, 2); END IF;
END $$;

-- ===========================================================================
-- 3. A ride paid by someone else, near or abroad
-- ===========================================================================
CREATE TABLE IF NOT EXISTS ride_pay_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token text NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  requester_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  pickup text NOT NULL, destination text NOT NULL, service_type text NOT NULL,
  amount int NOT NULL CHECK (amount > 0),
  message text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'booked', 'cancelled')),
  gift_id uuid REFERENCES wallet_gifts(id) ON DELETE SET NULL,
  payer_id uuid REFERENCES profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '48 hours',
  paid_at timestamptz
);
CREATE INDEX IF NOT EXISTS ride_pay_requests_requester ON ride_pay_requests (requester_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ride_pay_requests_gift ON ride_pay_requests (gift_id);
ALTER TABLE ride_pay_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Own payment requests" ON ride_pay_requests;
CREATE POLICY "Own payment requests" ON ride_pay_requests FOR SELECT TO authenticated USING (requester_id = auth.uid());
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON ride_pay_requests FROM anon, authenticated;

-- Quotes: a price for now, or for the time of a booking made ahead.
DROP FUNCTION IF EXISTS public.quote_trip(text, double precision, double precision, double precision, double precision, integer);
DROP FUNCTION IF EXISTS public.quote_rides(text, numeric, numeric, integer, boolean);
DROP FUNCTION IF EXISTS public.quote_trip(text, double precision, double precision, double precision, double precision, integer, timestamptz);
DROP FUNCTION IF EXISTS public.quote_rides(text, numeric, numeric, integer, boolean, timestamptz);
CREATE FUNCTION public.quote_rides(p_country_code text, p_distance_km numeric, p_duration_min numeric, p_passengers integer, p_is_intercity boolean DEFAULT false, p_when timestamptz DEFAULT NULL)
RETURNS TABLE(quote_id uuid, service_type text, total integer, capacity integer, expires_at timestamptz, base_total integer, busy_pct numeric, busy_reason text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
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
           greatest(sc.min_fare, round(sc.base_fare + sc.per_km_rate * p_distance_km + sc.per_minute_rate * p_duration_min))::integer AS amount
    FROM service_config sc
    WHERE sc.is_active
      AND sc.max_passengers >= p_passengers
      AND (sc.service_type NOT LIKE 'deluxe%' OR v_premium)
      AND (CASE WHEN coalesce(p_is_intercity, false)
                THEN sc.service_type IN ('intercity', 'private_driver') OR sc.service_type LIKE 'deluxe%'
                ELSE sc.service_type <> 'intercity' END)
  ), priced AS (
    SELECT r.st, r.cap, r.amount, b.total AS final, b.pct, b.reason FROM regular r, busy_fare(r.amount, v_country, r.st, p_is_intercity, p_when, v_paid) b
  ), ins AS (
    INSERT INTO ride_quotes (user_id, country_code, service_type, total, capacity, distance_km, duration_min, is_intercity, expires_at, base_total, busy_pct, for_time)
    SELECT v_user, v_country, st, final, cap, p_distance_km, p_duration_min, coalesce(p_is_intercity, false), v_expires, amount, pct, p_when FROM priced
    RETURNING id, ride_quotes.service_type, ride_quotes.total, ride_quotes.capacity, ride_quotes.expires_at, ride_quotes.base_total, ride_quotes.busy_pct
  )
  SELECT ins.id, ins.service_type, ins.total, ins.capacity, ins.expires_at, ins.base_total, ins.busy_pct, p.reason FROM ins JOIN priced p ON p.st = ins.service_type;
END $$;

CREATE FUNCTION public.quote_trip(p_country_code text, p_pickup_lat double precision, p_pickup_lng double precision, p_dest_lat double precision, p_dest_lng double precision, p_passengers integer DEFAULT 1, p_when timestamptz DEFAULT NULL)
RETURNS TABLE(quote_id uuid, service_type text, total integer, capacity integer, expires_at timestamptz, distance_km numeric, duration_min integer, is_intercity boolean, base_total integer, busy_pct numeric, busy_reason text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE est record;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO est FROM trip_estimate(p_pickup_lat, p_pickup_lng, p_dest_lat, p_dest_lng);
  RETURN QUERY
  SELECT q.quote_id, q.service_type, q.total, q.capacity, q.expires_at, est.distance_km, est.duration_min, est.is_intercity, q.base_total, q.busy_pct, q.busy_reason
  FROM quote_rides(p_country_code, est.distance_km, est.duration_min, p_passengers, est.is_intercity, p_when) q;
END $$;

-- A price asked for a later time is only good for that time.
SELECT pg_temp.patch('book_ride_from_quote', 'IF v_quote.expires_at < now() THEN RAISE EXCEPTION ''QUOTE_EXPIRED''; END IF;',
  'IF v_quote.expires_at < now() THEN RAISE EXCEPTION ''QUOTE_EXPIRED''; END IF;
      IF v_quote.for_time IS NOT NULL AND (p_scheduled_time IS NULL OR abs(extract(epoch FROM p_scheduled_time - v_quote.for_time)) > 300) THEN RAISE EXCEPTION ''QUOTE_EXPIRED: the price was for another time''; END IF;');

CREATE OR REPLACE FUNCTION public.ride_busy_pct() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN NEW.busy_pct := OLD.busy_pct;
  ELSIF NEW.quote_id IS NOT NULL THEN NEW.busy_pct := coalesce((SELECT q.busy_pct FROM ride_quotes q WHERE q.id = NEW.quote_id), 0);
  ELSIF NEW.booking_channel = 'app' THEN NEW.busy_pct := 0; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS ride_busy_pct ON ride_requests;
CREATE TRIGGER ride_busy_pct BEFORE INSERT OR UPDATE OF busy_pct ON ride_requests FOR EACH ROW EXECUTE FUNCTION public.ride_busy_pct();

-- WhatsApp, SMS, USSD and phone: the same price as in the app.
CREATE OR REPLACE FUNCTION public.channel_quote(p_from_lat double precision, p_from_lng double precision, p_to_lat double precision, p_to_lng double precision) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE est record;
BEGIN
  SELECT * INTO est FROM trip_estimate(p_from_lat, p_from_lng, p_to_lat, p_to_lng);
  IF est.is_intercity THEN RAISE EXCEPTION 'INTERCITY_USE_APP'; END IF;
  RETURN (
    SELECT jsonb_build_object('distance_km', est.distance_km, 'duration_min', est.duration_min, 'busy_pct', coalesce(max(b.pct), 0),
      'prices', coalesce(jsonb_object_agg(sc.service_type, b.total), '{}'::jsonb), 'busy', coalesce(jsonb_object_agg(sc.service_type, b.pct), '{}'::jsonb))
    FROM service_config sc, busy_fare(greatest(sc.min_fare, round(sc.base_fare + sc.per_km_rate * est.distance_km + coalesce(sc.per_minute_rate, 0) * est.duration_min))::int, 'CM', sc.service_type, false) b
    WHERE sc.is_active AND sc.service_type IN ('moto', 'standard'));
END $$;
SELECT pg_temp.patch('channel_book', 'pickup_lat, pickup_lng, destination_lat, destination_lng)
  VALUES', 'pickup_lat, pickup_lng, destination_lat, destination_lng, busy_pct)
  VALUES');
SELECT pg_temp.patch('channel_book', 'p_pickup_lat, p_pickup_lng, p_dest_lat, p_dest_lng)
  RETURNING', 'p_pickup_lat, p_pickup_lng, p_dest_lat, p_dest_lng, coalesce((q -> ''busy'' ->> p_service)::numeric, 0))
  RETURNING');

-- Receipts name the busy-time part and the tier.
SELECT pg_temp.patch('build_trip_receipt', 'fare, commission_pct, commission, pass_applied, driver_earning, estimated)', 'fare, commission_pct, commission, pass_applied, driver_earning, estimated, busy_pct, busy_amount, loyalty_tier)');
SELECT pg_temp.patch('build_trip_receipt', 'coalesce(r.fare, 0) - (computed + topup), coalesce(r.fare, 0), pct, coalesce(r.fare, 0) - earn, pass, earn, est)',
  'coalesce(r.fare, 0) - (computed + topup) - busy, coalesce(r.fare, 0), pct, coalesce(r.fare, 0) - earn, pass, earn, est, r.busy_pct, busy,
          CASE WHEN NOT pass AND public.loyalty_points(r.driver_id, coalesce(r.completed_at, now())) > 0 THEN (SELECT tier FROM driver_loyalty WHERE driver_id = r.driver_id) END)');
SELECT pg_temp.patch('build_trip_receipt', 'svc text; pct numeric; pass boolean;', 'svc text; pct numeric; pass boolean; busy int := 0;');
SELECT pg_temp.patch('build_trip_receipt', 'pct := CASE WHEN coalesce(r.fare, 0) > 0', 'busy := CASE WHEN r.busy_pct > 0 THEN round(r.fare - r.fare / (1 + r.busy_pct / 100)) ELSE 0 END;
  pct := CASE WHEN coalesce(r.fare, 0) > 0');

-- Team: decisions of the authorities, and the rules under them.
CREATE OR REPLACE FUNCTION public.admin_pricing_rules() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE d record;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO d FROM demand_ratio();
  RETURN jsonb_build_object('loyalty', (SELECT value FROM app_settings WHERE key = 'loyalty'), 'busy', (SELECT value FROM app_settings WHERE key = 'busy_pricing'),
    'caps', (SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.created_at DESC), '[]') FROM fare_caps c WHERE c.revoked_at IS NULL),
    'now', (SELECT jsonb_build_object('pct', b.pct, 'reason', b.reason) FROM busy_fare(1000, 'CM', 'moto', false) b),
    'waiting', d.waiting, 'free_drivers', d.free_drivers,
    'tiers', (SELECT coalesce(jsonb_object_agg(tier, n), '{}') FROM (SELECT tier, count(*) AS n FROM driver_loyalty WHERE tier = 'bronze' OR until > now() GROUP BY 1) t));
END $$;

CREATE OR REPLACE FUNCTION public.admin_record_fare_cap(p_authority text, p_reference text, p_decided_on date, p_valid_from date, p_valid_until date DEFAULT NULL,
  p_max_pct numeric DEFAULT NULL, p_day int DEFAULT NULL, p_night int DEFAULT NULL, p_country text DEFAULT 'CM') RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE x uuid;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF length(btrim(coalesce(p_authority, ''))) < 3 OR length(btrim(coalesce(p_reference, ''))) < 3 THEN RAISE EXCEPTION 'DECISION: write the authority and the reference of its decision'; END IF;
  IF p_decided_on IS NULL OR p_decided_on > current_date THEN RAISE EXCEPTION 'DATE: the decision must already be signed'; END IF;
  IF p_max_pct IS NULL AND p_day IS NULL AND p_night IS NULL THEN RAISE EXCEPTION 'LIMIT: write at least one limit'; END IF;
  INSERT INTO fare_caps (country_code, authority, reference, decided_on, valid_from, valid_until, max_increase_pct, max_fare_day, max_fare_night, recorded_by)
  VALUES (upper(p_country), left(btrim(p_authority), 120), left(btrim(p_reference), 120), p_decided_on, coalesce(p_valid_from, p_decided_on), p_valid_until, p_max_pct, p_day, p_night, auth.uid()) RETURNING id INTO x;
  PERFORM siem_log('admin_action', 'medium', auth.uid(), 'Fare ceiling recorded: ' || left(p_reference, 80), jsonb_build_object('cap', x, 'max_pct', p_max_pct, 'day', p_day, 'night', p_night), 'audit');
  RETURN x;
END $$;

CREATE OR REPLACE FUNCTION public.admin_revoke_fare_cap(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  UPDATE fare_caps SET revoked_at = now() WHERE id = p_id AND revoked_at IS NULL;
  PERFORM siem_log('admin_action', 'medium', auth.uid(), 'Fare ceiling withdrawn', jsonb_build_object('cap', p_id), 'audit');
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_pricing_rules(p_busy jsonb DEFAULT NULL, p_loyalty jsonb DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE x jsonb; last_jobs int := 0; last_points numeric := 0;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF p_busy IS NOT NULL THEN
    IF jsonb_typeof(p_busy -> 'enabled') <> 'boolean' OR jsonb_typeof(p_busy -> 'hours') <> 'array' OR jsonb_array_length(p_busy -> 'hours') > 12 THEN RAISE EXCEPTION 'INVALID: check the hours'; END IF;
    FOR x IN SELECT * FROM jsonb_array_elements(p_busy -> 'hours') LOOP
      IF (x ->> 'from')::time >= (x ->> 'to')::time OR (x ->> 'pct')::numeric NOT BETWEEN 0 AND 100 OR jsonb_array_length(x -> 'days') = 0 THEN RAISE EXCEPTION 'INVALID: check the hours'; END IF;
    END LOOP;
    IF (p_busy ->> 'enabled')::boolean AND NOT EXISTS (SELECT 1 FROM fare_caps WHERE revoked_at IS NULL AND max_increase_pct > 0 AND current_date >= valid_from AND (valid_until IS NULL OR current_date <= valid_until)) THEN
      RAISE EXCEPTION 'CEILING_FIRST: record the official maximum increase before switching this on';
    END IF;
    UPDATE app_settings SET value = value || jsonb_build_object('enabled', p_busy -> 'enabled', 'hours', p_busy -> 'hours')
      || CASE WHEN jsonb_typeof(p_busy #> '{demand,enabled}') = 'boolean' THEN jsonb_build_object('demand', (value -> 'demand') || jsonb_build_object('enabled', p_busy #> '{demand,enabled}')) ELSE '{}' END WHERE key = 'busy_pricing';
  END IF;
  IF p_loyalty IS NOT NULL THEN
    IF jsonb_array_length(p_loyalty -> 'tiers') <> 3 OR (p_loyalty ->> 'min_rating')::numeric NOT BETWEEN 1 AND 5 OR (p_loyalty ->> 'max_cancel_pct')::numeric NOT BETWEEN 0 AND 100 THEN RAISE EXCEPTION 'INVALID: check the tiers'; END IF;
    FOR x IN SELECT t FROM jsonb_array_elements(p_loyalty -> 'tiers') WITH ORDINALITY y(t, i) ORDER BY i LOOP
      IF x ->> 'key' NOT IN ('silver', 'gold', 'platinum') OR (x ->> 'jobs')::int <= last_jobs OR (x ->> 'points')::numeric < last_points OR (x ->> 'points')::numeric > 15 THEN RAISE EXCEPTION 'INVALID: each tier needs more trips than the one before, and at least as many points (15 at most)'; END IF;
      last_jobs := (x ->> 'jobs')::int; last_points := (x ->> 'points')::numeric;
    END LOOP;
    UPDATE app_settings SET value = value || jsonb_build_object('enabled', coalesce(p_loyalty -> 'enabled', 'true'), 'min_rating', p_loyalty -> 'min_rating', 'max_cancel_pct', p_loyalty -> 'max_cancel_pct', 'tiers', p_loyalty -> 'tiers') WHERE key = 'loyalty';
  END IF;
  PERFORM siem_log('admin_action', 'low', auth.uid(), 'Pricing rules changed', jsonb_build_object('busy', p_busy, 'loyalty', p_loyalty), 'audit');
END $$;

-- The traveller asks a relative to pay. The money lands in the traveller's
-- wallet, so nothing is lost if the trip changes, and they leave when ready.
CREATE OR REPLACE FUNCTION public.request_ride_payment(p_quote_id uuid, p_pickup text, p_destination text, p_message text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE q ride_quotes%ROWTYPE; r ride_pay_requests%ROWTYPE; g jsonb := (SELECT value FROM app_settings WHERE key = 'gifts');
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF is_isolated(auth.uid()) THEN RAISE EXCEPTION 'RESTRICTED: this account is under review'; END IF;
  SELECT * INTO q FROM ride_quotes WHERE id = p_quote_id AND user_id = auth.uid() AND expires_at > now();
  IF q.id IS NULL THEN RAISE EXCEPTION 'QUOTE: the price expired, refresh it'; END IF;
  IF length(btrim(coalesce(p_pickup, ''))) < 2 OR length(btrim(coalesce(p_destination, ''))) < 2 THEN RAISE EXCEPTION 'ADDRESS: choose where you leave from and where you go'; END IF;
  IF (SELECT count(*) FROM ride_pay_requests WHERE requester_id = auth.uid() AND created_at > now() - interval '24 hours') >= 10 THEN RAISE EXCEPTION 'TOO_MANY: 10 requests a day at most'; END IF;
  BEGIN PERFORM normalize_cm_phone((SELECT phone FROM profiles WHERE id = auth.uid()));
  EXCEPTION WHEN raise_exception THEN RAISE EXCEPTION 'PHONE: add your Cameroonian phone number in Profile first'; END;
  UPDATE ride_pay_requests SET status = 'cancelled' WHERE requester_id = auth.uid() AND status = 'pending';
  -- The regular price: they leave later, and a paid request keeps that price.
  INSERT INTO ride_pay_requests (requester_id, pickup, destination, service_type, amount, message)
  VALUES (auth.uid(), left(btrim(p_pickup), 200), left(btrim(p_destination), 200), q.service_type, least(greatest(least(q.total, coalesce(q.base_total, q.total)), (g ->> 'min')::int), (g ->> 'max')::int),
          left(nullif(btrim(regexp_replace(coalesce(p_message, ''), '[<>[:cntrl:]]', '', 'g')), ''), 140)) RETURNING * INTO r;
  RETURN jsonb_build_object('id', r.id, 'token', r.token, 'amount', r.amount, 'expires_at', r.expires_at);
END $$;

CREATE OR REPLACE FUNCTION public.cancel_ride_payment(p_id uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE ride_pay_requests SET status = 'cancelled' WHERE id = p_id AND requester_id = auth.uid() AND status IN ('pending', 'paid');
$$;

-- What the link shows: a first name, the areas, the price. No phone, no address.
CREATE OR REPLACE FUNCTION public.ride_payment_info(p_token text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('name', split_part(p.full_name, ' ', 1), 'from', split_part(r.pickup, ',', 1), 'to', split_part(r.destination, ',', 1), 'service', r.service_type,
    'amount', r.amount, 'message', r.message, 'mine', r.requester_id = auth.uid(),
    'status', CASE WHEN r.status = 'pending' AND r.expires_at < now() THEN 'expired' WHEN r.status = 'booked' THEN 'paid' ELSE r.status END)
  FROM ride_pay_requests r JOIN profiles p ON p.id = r.requester_id WHERE length(p_token) = 64 AND r.token = p_token;
$$;

CREATE OR REPLACE FUNCTION public.ride_payment_done(p_gift uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_pay_requests%ROWTYPE; en boolean; who text;
BEGIN
  UPDATE ride_pay_requests SET status = 'paid', paid_at = now(), payer_id = (SELECT sender_id FROM wallet_gifts WHERE id = p_gift)
   WHERE gift_id = p_gift AND status = 'pending' RETURNING * INTO r;
  IF r.id IS NULL THEN RETURN; END IF;
  SELECT lower(coalesce(language, 'fr')) LIKE 'en%' INTO en FROM profiles WHERE id = r.requester_id;
  SELECT split_part(full_name, ' ', 1) INTO who FROM profiles WHERE id = r.payer_id;
  PERFORM push_notify(r.requester_id, CASE WHEN en THEN who || ' paid for your ride' ELSE who || ' a payé votre course' END,
    CASE WHEN en THEN 'Open to call your driver when you are ready.' ELSE 'Ouvrez pour appeler votre chauffeur quand vous êtes prêt.' END, '/?open=home', 'pay-' || left(r.id::text, 8), 1440);
END $$;

CREATE OR REPLACE FUNCTION public.ride_payment_gift() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN PERFORM ride_payment_done(NEW.id); RETURN NULL; END $$;
DROP TRIGGER IF EXISTS ride_payment_gift ON wallet_gifts;
CREATE TRIGGER ride_payment_gift AFTER UPDATE OF status ON wallet_gifts FOR EACH ROW WHEN (NEW.status = 'delivered' AND OLD.status <> 'delivered') EXECUTE FUNCTION public.ride_payment_gift();
-- The gift goes to the account it was made for, not to whoever has the number.
SELECT pg_temp.patch('deliver_gift', 'rid := public.channel_user(g.recipient_phone);', 'rid := coalesce(g.recipient_id, public.channel_user(g.recipient_phone));');

-- p_from: 'wallet' pays at once; 'payment' prepares a card or mobile money payment.
CREATE OR REPLACE FUNCTION public.pay_ride_request(p_token text, p_from text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_pay_requests%ROWTYPE; ph text; gid uuid; nm text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF p_from NOT IN ('wallet', 'payment') THEN RAISE EXCEPTION 'INVALID'; END IF;
  SELECT * INTO r FROM ride_pay_requests WHERE token = p_token FOR UPDATE;
  IF r.id IS NULL OR r.status = 'cancelled' OR (r.status = 'pending' AND r.expires_at < now()) THEN RAISE EXCEPTION 'CLOSED: this request is no longer open'; END IF;
  IF r.status <> 'pending' THEN RAISE EXCEPTION 'PAID: this ride is already paid'; END IF;
  IF r.requester_id = auth.uid() THEN RAISE EXCEPTION 'OWN: send this link to the person who pays'; END IF;
  IF EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'partner') THEN RAISE EXCEPTION 'BUSINESS: use a personal account to pay for a ride'; END IF;
  SELECT phone, split_part(full_name, ' ', 1) INTO ph, nm FROM profiles WHERE id = r.requester_id;
  ph := gift_checks(auth.uid(), ph, r.amount);
  IF p_from = 'wallet' THEN
    UPDATE profiles SET wallet_balance = wallet_balance - r.amount WHERE id = auth.uid() AND wallet_balance >= r.amount;
    IF NOT FOUND THEN RAISE EXCEPTION 'BALANCE: your wallet is too low, pay by card or top up'; END IF;
  END IF;
  INSERT INTO wallet_gifts (sender_id, recipient_phone, recipient_id, recipient_name, amount, message, funding)
  VALUES (auth.uid(), ph, r.requester_id, nm, r.amount, left('Course ' || split_part(r.pickup, ',', 1) || ' → ' || split_part(r.destination, ',', 1), 140), p_from) RETURNING id INTO gid;
  UPDATE ride_pay_requests SET gift_id = gid WHERE id = r.id;
  IF p_from = 'wallet' THEN
    INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description)
    VALUES (auth.uid(), 'debit', 'MboaExpress Wallet', r.amount, 'completed', 'GFS-' || upper(substr(replace(gid::text, '-', ''), 1, 12)), left('Ride paid for ' || nm, 300));
    PERFORM deliver_gift(gid);
  END IF;
  RETURN jsonb_build_object('gift_id', gid, 'amount', r.amount, 'status', CASE WHEN p_from = 'wallet' THEN 'paid' ELSE 'awaiting_payment' END);
END $$;

CREATE OR REPLACE FUNCTION public.ride_payment_used() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE ride_pay_requests SET status = 'booked' WHERE requester_id = NEW.user_id AND status = 'paid';
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS ride_payment_used ON ride_requests;
CREATE TRIGGER ride_payment_used AFTER INSERT ON ride_requests FOR EACH ROW EXECUTE FUNCTION public.ride_payment_used();

-- By card the money comes first: a payer abroad may close the bank's page, and
-- the traveller has nothing to give the driver. Drivers see the ride once paid.
CREATE OR REPLACE FUNCTION public.waits_for_card(p_method text, p_status text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$ SELECT coalesce(p_status = 'pending' AND p_method ILIKE '%card%', false) $$;
SELECT pg_temp.patch('dispatch_job', 'mins := extract(epoch FROM now() - d.from_at) / 60;', 'IF p_kind = ''ride'' AND EXISTS (SELECT 1 FROM ride_requests x WHERE x.id = p_job AND public.waits_for_card(x.payment_method, x.payment_status)) THEN RETURN 0; END IF;
  mins := extract(epoch FROM now() - d.from_at) / 60;');
SELECT pg_temp.patch('accept_ride', 'IF r.user_id = p.id THEN', 'IF public.waits_for_card(r.payment_method, r.payment_status) THEN RAISE EXCEPTION ''NOT_PAID: the card payment is not confirmed yet''; END IF;
  IF r.user_id = p.id THEN');
DROP POLICY IF EXISTS "Participants and drivers can view ride requests" ON ride_requests;
CREATE POLICY "Participants and drivers can view ride requests" ON ride_requests FOR SELECT TO authenticated USING (
  user_id = auth.uid() OR driver_id = auth.uid() OR public.is_admin() OR (status = 'searching' AND driver_id IS NULL AND NOT public.waits_for_card(payment_method, payment_status)
    AND public.driver_can_take(service_type, vehicle_type, delivery_vehicle, moto_pro, luggage_count, passenger_count)));
DROP POLICY IF EXISTS "Drivers can claim open ride requests" ON ride_requests;
CREATE POLICY "Drivers can claim open ride requests" ON ride_requests FOR UPDATE TO authenticated USING (
  status = 'searching' AND driver_id IS NULL AND NOT public.waits_for_card(payment_method, payment_status)
    AND public.driver_can_take(service_type, vehicle_type, delivery_vehicle, moto_pro, luggage_count, passenger_count)) WITH CHECK (driver_id = auth.uid());
CREATE OR REPLACE FUNCTION public.dispatch_when_paid() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  BEGIN
    PERFORM dispatch_job('ride', NEW.id);
    PERFORM call_function('push-send');
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'dispatch when paid %: %', NEW.id, SQLERRM; END;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS zz_dispatch_when_paid ON ride_requests;
CREATE TRIGGER zz_dispatch_when_paid AFTER UPDATE OF payment_status ON ride_requests FOR EACH ROW
  WHEN (NEW.status = 'searching' AND NEW.payment_status = 'paid' AND OLD.payment_status = 'pending' AND NEW.payment_method ILIKE '%card%') EXECUTE FUNCTION public.dispatch_when_paid();

-- The traveller learns whether anything is left to pay.
SELECT pg_temp.patch('rider_sms', 'Code PIN à lui donner après avoir vérifié la plaque : %s.''', 'Code PIN à lui donner après avoir vérifié la plaque : %s.%s''');
SELECT pg_temp.patch('rider_sms', 'coalesce(d.plate, ''-''), coalesce(pin, ''----''))
      ELSE', 'coalesce(d.plate, ''-''), coalesce(pin, ''----''),
        CASE WHEN NEW.payment_status = ''paid'' THEN '' Déjà payée, rien à donner.'' WHEN NEW.payment_status = ''pay_on_arrival'' THEN '' À payer au chauffeur : '' || NEW.fare || '' FCFA.'' ELSE '''' END)
      ELSE');

-- ===========================================================================
-- 4. The driver's photo
-- ===========================================================================
INSERT INTO storage.buckets (id, name, public) VALUES ('profile-photos', 'profile-photos', false) ON CONFLICT (id) DO NOTHING;
UPDATE storage.buckets SET file_size_limit = 2097152, allowed_mime_types = '{image/jpeg}' WHERE id = 'profile-photos';

CREATE TABLE IF NOT EXISTS driver_photos (
  driver_id uuid PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  path text,                       -- approved: the one passengers see
  pending_path text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  note text,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  reviewed_by uuid REFERENCES profiles(id) ON DELETE SET NULL
);
ALTER TABLE driver_photos ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Own photo or team" ON driver_photos;
CREATE POLICY "Own photo or team" ON driver_photos FOR SELECT TO authenticated USING (driver_id = auth.uid() OR public.is_admin());
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON driver_photos FROM anon, authenticated;

-- Who sees it: the driver, the team, and a customer while (and a day after) this driver serves them.
CREATE OR REPLACE FUNCTION public.can_see_photo(p_path text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT split_part(p_path, '/', 1) = auth.uid()::text OR is_admin() OR EXISTS (
    SELECT 1 FROM driver_photos d WHERE d.path = p_path AND auth.uid() IS NOT NULL AND (
      EXISTS (SELECT 1 FROM ride_requests r WHERE r.driver_id = d.driver_id AND r.user_id = auth.uid()
                AND (r.status IN ('accepted', 'arrived', 'in_progress') OR (r.status = 'completed' AND r.completed_at > now() - interval '24 hours')))
      OR EXISTS (SELECT 1 FROM errands e WHERE e.driver_id = d.driver_id AND e.customer_id = auth.uid()
                AND (e.status NOT IN ('delivered', 'cancelled') OR e.delivered_at > now() - interval '24 hours'))
      OR EXISTS (SELECT 1 FROM coride_bookings b JOIN corides c ON c.id = b.coride_id WHERE c.owner_id = d.driver_id AND b.passenger_id = auth.uid()
                AND b.status = 'confirmed' AND c.departure_time > now() - interval '24 hours')));
$$;
CREATE OR REPLACE FUNCTION public.driver_photo(p_driver uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN p_driver = auth.uid() THEN coalesce(pending_path, path) ELSE path END FROM driver_photos
  WHERE driver_id = p_driver AND (p_driver = auth.uid() OR can_see_photo(path));
$$;

DROP POLICY IF EXISTS "Upload own photo" ON storage.objects;
CREATE POLICY "Upload own photo" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'profile-photos' AND (storage.foldername(name))[1] = auth.uid()::text);
DROP POLICY IF EXISTS "See allowed photos" ON storage.objects;
CREATE POLICY "See allowed photos" ON storage.objects FOR SELECT TO authenticated USING (bucket_id = 'profile-photos' AND public.can_see_photo(name));
DROP POLICY IF EXISTS "Delete own photo" ON storage.objects;
CREATE POLICY "Delete own photo" ON storage.objects FOR DELETE TO authenticated USING (bucket_id = 'profile-photos' AND (storage.foldername(name))[1] = auth.uid()::text);

CREATE OR REPLACE FUNCTION public.save_my_photo(p_path text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF p_path !~ ('^' || auth.uid()::text || '/[A-Za-z0-9._-]+$') OR NOT EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'profile-photos' AND name = p_path) THEN RAISE EXCEPTION 'PHOTO: the photo did not arrive, please send it again'; END IF;
  INSERT INTO driver_photos (driver_id, pending_path) VALUES (auth.uid(), p_path)
  ON CONFLICT (driver_id) DO UPDATE SET pending_path = EXCLUDED.pending_path, status = 'pending', note = NULL, submitted_at = now();
END $$;

CREATE OR REPLACE FUNCTION public.admin_review_photo(p_driver uuid, p_ok boolean, p_note text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE en boolean;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF NOT p_ok AND length(btrim(coalesce(p_note, ''))) < 5 THEN RAISE EXCEPTION 'NOTE: tell the driver what to change'; END IF;
  UPDATE driver_photos SET path = CASE WHEN p_ok THEN pending_path ELSE path END, pending_path = CASE WHEN p_ok THEN NULL ELSE pending_path END,
    status = CASE WHEN p_ok THEN 'approved' ELSE 'rejected' END, note = CASE WHEN p_ok THEN NULL ELSE left(btrim(p_note), 300) END, reviewed_at = now(), reviewed_by = auth.uid()
   WHERE driver_id = p_driver AND pending_path IS NOT NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOTHING: no photo is waiting'; END IF;
  INSERT INTO provider_audit_logs (provider_id, actor_id, action, notes) VALUES (p_driver, auth.uid(), CASE WHEN p_ok THEN 'photo_approved' ELSE 'photo_rejected' END, left(p_note, 300));
  IF NOT p_ok THEN
    SELECT lower(coalesce(language, 'fr')) LIKE 'en%' INTO en FROM profiles WHERE id = p_driver;
    PERFORM push_notify(p_driver, CASE WHEN en THEN 'Please take a new photo' ELSE 'Merci de reprendre votre photo' END, left(p_note, 160), '/?open=start', 'photo', 1440);
  END IF;
END $$;

-- ===========================================================================
-- 5. Documents, asked right after the account is created
-- ===========================================================================
UPDATE app_settings SET value = value || '{"required_documents": ["identity_document", "driving_licence", "vehicle_registration", "insurance"]}' WHERE key = 'verification' AND NOT value ? 'required_documents';
CREATE INDEX IF NOT EXISTS provider_documents_person ON provider_documents (provider_id, document_type, created_at DESC);

-- A private owner's file. Kept apart from provider_status, which opens ride
-- requests: owners share seats, they do not drive for hire.
CREATE TABLE IF NOT EXISTS owner_files (
  owner_id uuid PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('under_review', 'documents_required', 'active')),
  note text, sent_at timestamptz NOT NULL DEFAULT now(), reviewed_at timestamptz,
  reviewed_by uuid REFERENCES profiles(id) ON DELETE SET NULL
);
ALTER TABLE owner_files ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Own file or team" ON owner_files;
CREATE POLICY "Own file or team" ON owner_files FOR SELECT TO authenticated USING (owner_id = auth.uid() OR public.is_admin());
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON owner_files FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.save_my_document(p_type text, p_path text, p_number text DEFAULT NULL, p_expiry date DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me profiles%ROWTYPE; x uuid;
BEGIN
  SELECT * INTO me FROM profiles WHERE id = auth.uid();
  IF me.id IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF p_type NOT IN ('identity_document', 'driving_licence', 'vehicle_registration', 'insurance', 'transport_authorization', 'trade_register', 'tax_card', 'business_licence') THEN RAISE EXCEPTION 'INVALID_TYPE'; END IF;
  IF vehicle_locked(me.id) THEN RAISE EXCEPTION 'LOCKED: your file is under review or approved, ask for a change on the Verification page'; END IF;
  IF p_path !~ ('^' || me.id::text || '/papers/[A-Za-z0-9._-]+$') OR NOT EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'driver-documents' AND name = p_path) THEN RAISE EXCEPTION 'FILE: the file did not arrive, please send it again'; END IF;
  IF p_type IN ('driving_licence', 'insurance') AND p_expiry IS NULL THEN RAISE EXCEPTION 'EXPIRY: write the expiry date'; END IF;
  IF p_expiry IS NOT NULL AND p_expiry < current_date THEN RAISE EXCEPTION 'EXPIRED: this document has expired, send a valid one'; END IF;
  -- One waiting copy of each document.
  SELECT id INTO x FROM provider_documents WHERE provider_id = me.id AND document_type = p_type AND verification_status IN ('pending', 'rejected') ORDER BY created_at DESC LIMIT 1;
  IF x IS NOT NULL THEN
    UPDATE provider_documents SET document_file_path = p_path, document_number = coalesce(left(nullif(btrim(p_number), ''), 60), document_number), expiry_date = coalesce(p_expiry, expiry_date),
      verification_status = 'pending', rejection_reason = NULL, created_at = now() WHERE id = x;
  ELSE
    INSERT INTO provider_documents (provider_id, document_type, document_file_path, document_number, expiry_date) VALUES (me.id, p_type, p_path, left(nullif(btrim(p_number), ''), 60), p_expiry);
  END IF;
END $$;

-- What is still to do, for each kind of account.
CREATE OR REPLACE FUNCTION public.my_start() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE me profiles%ROWTYPE; types text[]; optional text[]; items jsonb; ph driver_photos%ROWTYPE; app driver_applications%ROWTYPE; shots int := 0;
BEGIN
  SELECT * INTO me FROM profiles WHERE id = auth.uid();
  IF me.id IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF me.role IN ('customer', 'driver', 'owner') THEN
    types := ARRAY(SELECT jsonb_array_elements_text(verification_setting('required_documents'))); optional := CASE WHEN me.role <> 'owner' THEN ARRAY['transport_authorization'] ELSE '{}' END;
  ELSIF me.role = 'partner' THEN types := ARRAY['trade_register', 'tax_card', 'identity_document']; optional := ARRAY['business_licence'];
  ELSE types := '{}'; optional := '{}'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('key', t.k, 'optional', t.k = ANY (optional), 'number', d.document_number, 'expiry', d.expiry_date, 'note', d.rejection_reason,
      'status', CASE WHEN d.document_file_path IS NULL THEN 'missing' WHEN d.verification_status = 'verified' THEN 'approved' WHEN d.verification_status = 'rejected' THEN 'rejected' ELSE 'sent' END) ORDER BY t.i), '[]')
    INTO items FROM unnest(types || optional) WITH ORDINALITY t(k, i)
    LEFT JOIN LATERAL (SELECT * FROM provider_documents x WHERE x.provider_id = me.id AND x.document_type = t.k ORDER BY (x.document_file_path IS NOT NULL) DESC, x.created_at DESC LIMIT 1) d ON true;
  SELECT * INTO ph FROM driver_photos WHERE driver_id = me.id;
  SELECT * INTO app FROM driver_applications WHERE driver_id = me.id ORDER BY created_at DESC LIMIT 1;
  IF app.id IS NOT NULL THEN SELECT count(DISTINCT photo_type) INTO shots FROM driver_vehicle_photos WHERE application_id = app.id AND photo_type IN ('inside', 'outside_front', 'outside_back', 'outside_side'); END IF;
  RETURN jsonb_build_object('role', me.role, 'provider_status', CASE WHEN me.role = 'owner' THEN coalesce((SELECT status FROM owner_files WHERE owner_id = me.id), 'pending') ELSE me.provider_status END, 'locked', vehicle_locked(me.id), 'documents', items,
    'photo', jsonb_build_object('status', CASE WHEN ph.driver_id IS NULL THEN 'missing' WHEN ph.status = 'pending' THEN 'sent' ELSE ph.status END, 'note', ph.note),
    'details', EXISTS (SELECT 1 FROM provider_applications WHERE user_id = me.id AND id_number IS NOT NULL AND licence_number IS NOT NULL)
               AND EXISTS (SELECT 1 FROM safety_trainings WHERE provider_id = me.id AND completed),
    'vehicle', app.id IS NOT NULL AND shots = 4 AND app.background_check_consent AND app.safety_quiz_confirmed AND app.terms_accepted,
    'business', EXISTS (SELECT 1 FROM vendor_members WHERE user_id = me.id));
END $$;

-- Drivers: the photo and the papers are part of the file. The licence and
-- insurance copies sent at the start are used again, not asked twice.
SELECT pg_temp.patch('submit_verification', '  SELECT array_agg(DISTINCT photo_type) INTO have', '  IF app.id IS NOT NULL THEN
    INSERT INTO driver_vehicle_photos (application_id, driver_id, photo_type, storage_path)
    SELECT DISTINCT ON (m.shot) app.id, me, m.shot, d.document_file_path FROM (VALUES (''driving_licence'', ''license_document''), (''insurance'', ''insurance_document'')) m(doc, shot)
      JOIN provider_documents d ON d.provider_id = me AND d.document_type = m.doc AND d.document_file_path IS NOT NULL
     WHERE NOT EXISTS (SELECT 1 FROM driver_vehicle_photos x WHERE x.application_id = app.id AND x.photo_type = m.shot AND x.created_at >= d.created_at)
     ORDER BY m.shot, d.created_at DESC;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM driver_photos WHERE driver_id = me AND status <> ''rejected'') THEN missing := missing || ''portrait''::text; END IF;
  FOR req IN SELECT jsonb_array_elements_text(coalesce(verification_setting(''required_documents''), ''[]''::jsonb)) LOOP
    IF NOT EXISTS (SELECT 1 FROM provider_documents WHERE provider_id = me AND document_type = req AND document_file_path IS NOT NULL AND verification_status <> ''rejected'')
       AND NOT EXISTS (SELECT 1 FROM driver_vehicle_photos WHERE application_id = app.id AND photo_type = CASE req WHEN ''driving_licence'' THEN ''license_document'' WHEN ''insurance'' THEN ''insurance_document'' END)
    THEN missing := missing || (''document:'' || req); END IF;
  END LOOP;
  SELECT array_agg(DISTINCT photo_type) INTO have');

-- The team looked at the file and approved it: the photo in it is approved too.
CREATE OR REPLACE FUNCTION public.photo_with_case() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE driver_photos SET path = pending_path, pending_path = NULL, status = 'approved', reviewed_at = now(), reviewed_by = auth.uid()
   WHERE driver_id = NEW.driver_id AND status = 'pending' AND pending_path IS NOT NULL;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS photo_with_case ON verification_cases;
CREATE TRIGGER photo_with_case AFTER UPDATE OF status ON verification_cases FOR EACH ROW WHEN (NEW.status = 'approved' AND OLD.status <> 'approved') EXECUTE FUNCTION public.photo_with_case();

-- Private owners carry passengers too: papers first, then they publish seats.
INSERT INTO app_settings (key, value) VALUES ('owners', '{"approval_required": true}') ON CONFLICT (key) DO NOTHING;
CREATE OR REPLACE FUNCTION public.submit_owner_file() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s jsonb := my_start(); missing jsonb;
BEGIN
  IF s ->> 'role' <> 'owner' THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF s ->> 'provider_status' IN ('active', 'under_review') THEN RAISE EXCEPTION 'CLOSED: nothing to send'; END IF;
  SELECT coalesce(jsonb_agg(d ->> 'key'), '[]') INTO missing FROM jsonb_array_elements(s -> 'documents') d WHERE NOT (d ->> 'optional')::boolean AND d ->> 'status' IN ('missing', 'rejected');
  IF s #>> '{photo,status}' IN ('missing', 'rejected') THEN missing := missing || '["portrait"]'; END IF;
  IF jsonb_array_length(missing) > 0 THEN RETURN jsonb_build_object('ok', false, 'missing', missing); END IF;
  INSERT INTO owner_files (owner_id, status) VALUES (auth.uid(), 'under_review') ON CONFLICT (owner_id) DO UPDATE SET status = 'under_review', note = NULL, sent_at = now();
  INSERT INTO provider_audit_logs (provider_id, actor_id, action, to_status) VALUES (auth.uid(), auth.uid(), 'owner_file_sent', 'under_review');
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE OR REPLACE FUNCTION public.admin_review_owner(p_owner uuid, p_ok boolean, p_note text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE en boolean;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF NOT p_ok AND length(btrim(coalesce(p_note, ''))) < 5 THEN RAISE EXCEPTION 'NOTE: tell the owner what to change'; END IF;
  UPDATE owner_files SET status = CASE WHEN p_ok THEN 'active' ELSE 'documents_required' END, note = CASE WHEN p_ok THEN NULL ELSE left(btrim(p_note), 300) END, reviewed_at = now(), reviewed_by = auth.uid()
   WHERE owner_id = p_owner AND status = 'under_review';
  IF NOT FOUND THEN RAISE EXCEPTION 'NOTHING: this file is not waiting for a review'; END IF;
  IF p_ok THEN
    UPDATE provider_documents SET verification_status = 'verified', verified_by = auth.uid(), verified_at = now() WHERE provider_id = p_owner AND verification_status = 'pending';
    UPDATE driver_photos SET path = pending_path, pending_path = NULL, status = 'approved', reviewed_at = now(), reviewed_by = auth.uid() WHERE driver_id = p_owner AND pending_path IS NOT NULL;
  ELSE
    UPDATE provider_documents SET rejection_reason = left(btrim(p_note), 300) WHERE provider_id = p_owner AND verification_status = 'pending';
  END IF;
  INSERT INTO provider_audit_logs (provider_id, actor_id, action, to_status, notes) VALUES (p_owner, auth.uid(), 'owner_file_reviewed', CASE WHEN p_ok THEN 'active' ELSE 'documents_required' END, left(p_note, 300));
  SELECT lower(coalesce(language, 'fr')) LIKE 'en%' INTO en FROM profiles WHERE id = p_owner;
  PERFORM push_notify(p_owner, CASE WHEN p_ok THEN CASE WHEN en THEN 'Your file is approved' ELSE 'Votre dossier est approuvé' END ELSE CASE WHEN en THEN 'Your file needs a change' ELSE 'Votre dossier est à corriger' END END,
    CASE WHEN p_ok THEN CASE WHEN en THEN 'You can now share your seats.' ELSE 'Vous pouvez proposer vos places.' END ELSE left(p_note, 160) END, '/?open=home', 'owner-file', 1440);
END $$;

CREATE OR REPLACE FUNCTION public.guard_coride() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL OR is_admin() OR NOT coalesce((SELECT (value ->> 'approval_required')::boolean FROM app_settings WHERE key = 'owners'), true) THEN RETURN NEW; END IF;
  -- A driver approved by the authority may share seats too.
  IF NOT EXISTS (SELECT 1 FROM owner_files WHERE owner_id = NEW.owner_id AND status = 'active')
     AND NOT EXISTS (SELECT 1 FROM profiles WHERE id = NEW.owner_id AND role = 'driver' AND provider_status IN ('approved', 'active')) THEN
    RAISE EXCEPTION 'OWNER_NOT_APPROVED: send your documents first; you can share seats once they are approved' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_coride ON corides;
CREATE TRIGGER guard_coride BEFORE INSERT ON corides FOR EACH ROW EXECUTE FUNCTION public.guard_coride();

-- Seats are counted by the database: a passenger cannot change the offer, so
-- until now a booked seat stayed for sale.
CREATE OR REPLACE FUNCTION public.take_coride_seats() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c corides%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO c FROM corides WHERE id = NEW.coride_id FOR UPDATE;
  IF c.id IS NULL OR c.status <> 'open' OR c.departure_time < now() THEN RAISE EXCEPTION 'CORIDE_CLOSED: this co-ride is no longer open'; END IF;
  IF NEW.seats_booked < 1 OR NEW.seats_booked > c.available_seats THEN RAISE EXCEPTION 'SEATS: not enough seats left'; END IF;
  NEW.passenger_name := coalesce((SELECT split_part(full_name, ' ', 1) FROM profiles WHERE id = NEW.passenger_id), 'Passenger');
  UPDATE corides SET available_seats = available_seats - NEW.seats_booked, status = CASE WHEN available_seats = NEW.seats_booked THEN 'full' ELSE status END WHERE id = c.id;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS take_coride_seats ON coride_bookings;
CREATE TRIGGER take_coride_seats BEFORE INSERT ON coride_bookings FOR EACH ROW EXECUTE FUNCTION public.take_coride_seats();

-- Files waiting for the team: photos and private owners.
CREATE OR REPLACE FUNCTION public.admin_people_files() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'photos', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.driver_id, 'name', p.full_name, 'role', p.role, 'path', d.pending_path, 'old', d.path, 'at', d.submitted_at) ORDER BY d.submitted_at), '[]')
                 FROM driver_photos d JOIN profiles p ON p.id = d.driver_id WHERE d.status = 'pending' AND d.pending_path IS NOT NULL),
    'owners', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'phone', p.phone, 'since', p.created_at) ORDER BY p.created_at), '[]') FROM profiles p JOIN owner_files f ON f.owner_id = p.id WHERE f.status = 'under_review'),
    'without_photo', (SELECT count(*) FROM profiles p WHERE p.role = 'driver' AND p.provider_status IN ('approved', 'active') AND NOT EXISTS (SELECT 1 FROM driver_photos d WHERE d.driver_id = p.id)));
END $$;

-- Google or Microsoft sign-up: any kind of account while it is still unused.
CREATE OR REPLACE FUNCTION public.set_account_type(p_type text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me profiles%ROWTYPE; used boolean;
BEGIN
  SELECT * INTO me FROM profiles WHERE id = auth.uid() FOR UPDATE;
  IF me.id IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF p_type NOT IN ('customer', 'driver', 'owner', 'partner') THEN RAISE EXCEPTION 'INVALID_TYPE'; END IF;
  IF me.role = p_type THEN RETURN p_type; END IF;
  IF me.role = 'admin' OR me.provider_status NOT IN ('pending', 'documents_required') THEN RAISE EXCEPTION 'NOT_ALLOWED: this account keeps its type' USING ERRCODE = '42501'; END IF;
  used := coalesce(me.wallet_balance, 0) <> 0
    OR EXISTS (SELECT 1 FROM ride_requests WHERE user_id = me.id OR driver_id = me.id) OR EXISTS (SELECT 1 FROM errands WHERE customer_id = me.id OR driver_id = me.id)
    OR EXISTS (SELECT 1 FROM wallet_transactions WHERE user_id = me.id) OR EXISTS (SELECT 1 FROM corides WHERE owner_id = me.id)
    OR EXISTS (SELECT 1 FROM driver_applications WHERE driver_id = me.id) OR EXISTS (SELECT 1 FROM coride_bookings WHERE passenger_id = me.id);
  IF used THEN RAISE EXCEPTION 'ACCOUNT_IN_USE: this account already has activity; create a separate account'; END IF;
  IF EXISTS (SELECT 1 FROM vendor_members WHERE user_id = me.id) THEN RAISE EXCEPTION 'ACCOUNT_IN_USE: this account runs a shop'; END IF;
  UPDATE profiles SET role = p_type WHERE id = me.id;
  RETURN p_type;
END $$;

-- ===========================================================================
-- 6. Data rights, timers, rights
-- ===========================================================================
SELECT pg_temp.patch('export_my_data', '(''vehicle_space'', ''driver_id'', ''vehicle_space'')', '(''vehicle_space'', ''driver_id'', ''vehicle_space''), (''driver_photos'', ''driver_id'', ''profile_photo''), (''driver_loyalty'', ''driver_id'', ''loyalty''), (''owner_files'', ''owner_id'', ''owner_file''), (''ride_pay_requests'', ''requester_id'', ''ride_payment_requests'')');
SELECT pg_temp.patch('anonymize_user', '  -- Data with no retention duty: deleted.', '  DELETE FROM driver_photos WHERE driver_id = p_user;
  DELETE FROM driver_loyalty WHERE driver_id = p_user;
  DELETE FROM owner_files WHERE owner_id = p_user;
  DELETE FROM ride_pay_requests WHERE requester_id = p_user;
  -- Data with no retention duty: deleted.');
SELECT pg_temp.patch('process_due_deletions', 'delete files in storage bucket driver-documents/'' || r.user_id', 'delete files in storage buckets driver-documents/ and profile-photos/'' || r.user_id');
SELECT pg_temp.patch('ensure_timers', '(''mboa-dispatch-clean'',', '(''mboa-loyalty'', ''45 2 * * *'', ''SELECT public.loyalty_sweep()''),
    (''mboa-dispatch-clean'',');
SELECT public.ensure_timers();

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['quote_rides(text,numeric,numeric,int,boolean,timestamptz)', 'loyalty_stats(uuid)', 'refresh_loyalty(uuid)', 'loyalty_sweep()', 'loyalty_points(uuid,timestamptz)', 'driver_commission_rate(uuid,text,timestamptz)', 'demand_ratio()',
    'busy_fare(int,text,text,boolean,timestamptz,boolean)', 'channel_quote(double precision,double precision,double precision,double precision)', 'ride_payment_done(uuid)', 'ride_payment_gift()', 'ride_payment_used()', 'ride_busy_pct()',
    'photo_with_case()', 'dispatch_when_paid()', 'guard_coride()', 'take_coride_seats()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['my_loyalty()', 'quote_trip(text,double precision,double precision,double precision,double precision,int,timestamptz)',
    'admin_pricing_rules()', 'admin_record_fare_cap(text,text,date,date,date,numeric,int,int,text)', 'admin_revoke_fare_cap(uuid)', 'admin_set_pricing_rules(jsonb,jsonb)',
    'request_ride_payment(uuid,text,text,text)', 'cancel_ride_payment(uuid)', 'pay_ride_request(text,text)', 'can_see_photo(text)', 'driver_photo(uuid)', 'save_my_photo(text)', 'admin_review_photo(uuid,boolean,text)',
    'save_my_document(text,text,text,date)', 'my_start()', 'submit_owner_file()', 'admin_review_owner(uuid,boolean,text)', 'admin_people_files()', 'set_account_type(text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.ride_payment_info(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ride_payment_info(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.channel_quote(double precision, double precision, double precision, double precision) TO service_role;
