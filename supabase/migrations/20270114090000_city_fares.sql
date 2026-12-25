-- New city fares, approved on 25 December 2026: moto cheapest, then shared
-- ride, then car; 10% commission on moto and car; prices rounded up to 50 FCFA.
-- Safe to run twice.

UPDATE service_config SET base_fare = 150, per_km_rate = 75, per_minute_rate = 12, min_fare = 350, commission_rate = 10 WHERE service_type = 'moto';
UPDATE service_config SET base_fare = 200, per_km_rate = 90, per_minute_rate = 18, min_fare = 500, commission_rate = 10 WHERE service_type = 'coride';
UPDATE service_config SET base_fare = 300, per_km_rate = 130, per_minute_rate = 25, min_fare = 700, commission_rate = 10 WHERE service_type = 'standard';
UPDATE service_config SET base_fare = 300, per_km_rate = 90, per_minute_rate = 12, min_fare = 500 WHERE service_type = 'delivery';
UPDATE countries SET base_fare_car = 300, per_km_car = 130, base_fare_moto = 150, per_km_moto = 75, commission_rate = 10 WHERE code = 'CM';

-- Passes and loyalty follow the lower commission. A pass saves 5 points of 10,
-- so 2,000 FCFA a day would need 40,000 FCFA of fares; and 6 points off 10%
-- would leave less than a trip costs us.
UPDATE app_settings SET value = value || '{"day_price": 500, "week_price": 2500}', updated_at = now() WHERE key = 'driver_plans';
UPDATE app_settings SET value = jsonb_set(value, '{tiers}', '[{"key": "silver", "jobs": 60, "points": 1}, {"key": "gold", "jobs": 150, "points": 2}, {"key": "platinum", "jobs": 300, "points": 3}]'), updated_at = now() WHERE key = 'loyalty';

-- The official price of a shared taxi seat is 350 FCFA (400 at night). Closed
-- until the ministry says whether the shared ride falls under it.
UPDATE country_services SET status = 'preparing', note = 'Waiting for the ministry: does the official shared taxi price (350 FCFA by day, 400 at night) apply?', updated_at = now() WHERE country_code = 'CM' AND service = 'coride';

-- One formula for the app, WhatsApp, SMS and the checks below.
CREATE OR REPLACE FUNCTION public.service_fare(p_service text, p_km numeric, p_min numeric)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT CASE WHEN service_type IN ('moto', 'coride', 'standard', 'delivery') THEN (ceil(amount / 50.0) * 50)::int ELSE round(amount)::int END
  FROM (SELECT service_type, greatest(min_fare, base_fare + per_km_rate * p_km + coalesce(per_minute_rate, 0) * p_min) AS amount FROM service_config WHERE service_type = p_service) x;
$f$;
REVOKE ALL ON FUNCTION public.service_fare(text, numeric, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.service_fare(text, numeric, numeric) TO authenticated, service_role;

-- Price of a small delivery. By car it costs the same as a car ride.
CREATE OR REPLACE FUNCTION public.delivery_price(p_from_lat double precision, p_from_lng double precision, p_to_lat double precision, p_to_lng double precision, p_vehicle text DEFAULT 'moto')
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE e record;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF crosses_border(p_from_lat, p_from_lng, p_to_lat, p_to_lng) THEN RAISE EXCEPTION 'CROSS_BORDER: this trip crosses a border'; END IF;
  SELECT * INTO e FROM trip_estimate(p_from_lat, p_from_lng, p_to_lat, p_to_lng);
  IF e.is_intercity THEN RAISE EXCEPTION 'TOO_FAR: small deliveries stay in the city'; END IF;
  RETURN jsonb_build_object('total', service_fare(CASE WHEN p_vehicle = 'moto' THEN 'delivery' ELSE 'standard' END, e.distance_km, e.duration_min), 'distance_km', e.distance_km, 'duration_min', e.duration_min);
END $f$;
REVOKE ALL ON FUNCTION public.delivery_price(double precision, double precision, double precision, double precision, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delivery_price(double precision, double precision, double precision, double precision, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.quote_rides(p_country_code text, p_distance_km numeric, p_duration_min numeric, p_passengers integer, p_is_intercity boolean DEFAULT false, p_when timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE(quote_id uuid, service_type text, total integer, capacity integer, expires_at timestamp with time zone, base_total integer, busy_pct numeric, busy_reason text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
           public.service_fare(sc.service_type, p_distance_km, p_duration_min) AS amount
    FROM service_config sc
    WHERE sc.is_active
      AND sc.max_passengers >= p_passengers
      AND (sc.service_type NOT LIKE 'deluxe%' OR v_premium)
      AND (CASE WHEN coalesce(p_is_intercity, false)
                THEN sc.service_type IN ('intercity', 'private_driver') OR sc.service_type LIKE 'deluxe%'
                ELSE sc.service_type <> 'intercity' END)
  ), priced AS (
    SELECT r.st, r.cap, r.amount, b.total AS final, b.pct, b.reason FROM regular r, busy_fare(r.amount, v_country, r.st, p_is_intercity, p_when, v_paid, p_distance_km) b
  ), ins AS (
    INSERT INTO ride_quotes (user_id, country_code, service_type, total, capacity, distance_km, duration_min, is_intercity, expires_at, base_total, busy_pct, for_time)
    SELECT v_user, v_country, st, final, cap, p_distance_km, p_duration_min, coalesce(p_is_intercity, false), v_expires, amount, pct, p_when FROM priced
    RETURNING id, ride_quotes.service_type, ride_quotes.total, ride_quotes.capacity, ride_quotes.expires_at, ride_quotes.base_total, ride_quotes.busy_pct
  )
  SELECT ins.id, ins.service_type, ins.total, ins.capacity, ins.expires_at, ins.base_total, ins.busy_pct, p.reason FROM ins JOIN priced p ON p.st = ins.service_type;
END $function$;

CREATE OR REPLACE FUNCTION public.channel_quote(p_from_lat double precision, p_from_lng double precision, p_to_lat double precision, p_to_lng double precision)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE est record;
BEGIN
  IF crosses_border(p_from_lat, p_from_lng, p_to_lat, p_to_lng) THEN RAISE EXCEPTION 'INTERCITY_USE_APP'; END IF;
  SELECT * INTO est FROM trip_estimate(p_from_lat, p_from_lng, p_to_lat, p_to_lng);
  IF est.is_intercity THEN RAISE EXCEPTION 'INTERCITY_USE_APP'; END IF;
  RETURN (
    SELECT jsonb_build_object('distance_km', est.distance_km, 'duration_min', est.duration_min, 'busy_pct', coalesce(max(b.pct), 0),
      'prices', coalesce(jsonb_object_agg(sc.service_type, b.total), '{}'::jsonb), 'busy', coalesce(jsonb_object_agg(sc.service_type, b.pct), '{}'::jsonb))
    FROM service_config sc, busy_fare(service_fare(sc.service_type, est.distance_km, est.duration_min), 'CM', sc.service_type, false, p_km => est.distance_km) b
    WHERE sc.is_active AND sc.service_type IN ('moto', 'standard'));
END $function$;

CREATE OR REPLACE FUNCTION public.busy_fare(p_amount integer, p_country text, p_service text, p_intercity boolean, p_when timestamp with time zone DEFAULT NULL::timestamp with time zone, p_exempt boolean DEFAULT false, p_km numeric DEFAULT NULL::numeric, OUT total integer, OUT pct numeric, OUT reason text)
 RETURNS record
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE s jsonb := (SELECT value FROM app_settings WHERE key = 'busy_pricing');
  loc timestamp := coalesce(p_when, now()) AT TIME ZONE coalesce((SELECT timezone FROM countries WHERE code = upper(p_country)), 'Africa/Douala');
  cap numeric; top int; h numeric; d numeric := 0; dem record;
BEGIN
  total := p_amount; pct := 0;
  IF coalesce(p_intercity, false) THEN RETURN; END IF;
  SELECT min(c.max_increase_pct), min(CASE WHEN p_service = ANY (c.services) AND (c.max_km IS NULL OR p_km IS NULL OR p_km <= c.max_km) THEN CASE WHEN loc::time >= '22:00' OR loc::time < '05:00' THEN c.max_fare_night ELSE c.max_fare_day END END)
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
    -- Rounded down to 50 FCFA, so the ceiling is never passed.
    total := greatest(p_amount, (floor(p_amount * (1 + pct / 100) / 50) * 50)::int);
  END IF;
  IF top IS NOT NULL AND total > top THEN total := top; reason := 'ceiling'; END IF;
  IF total <= p_amount THEN pct := 0; reason := CASE WHEN total < p_amount THEN 'ceiling' END; ELSE pct := round(100.0 * (total - p_amount) / p_amount, 2); END IF;
END $function$;

CREATE OR REPLACE FUNCTION public.guard_client_fare()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE base text; floor_fare integer; rate integer; h integer; c text; e record; km numeric := 8; mins numeric := 22;
BEGIN
  IF NOT public.is_client_request() OR public.is_admin() THEN RETURN NEW; END IF;
  IF NEW.service_type IN ('airport', 'intercity') OR NEW.airport_id IS NOT NULL THEN
    RAISE EXCEPTION 'USE_QUOTE: airport and intercity trips are booked with book_special_trip' USING ERRCODE = '42501';
  END IF;
  base := CASE WHEN NEW.service_type LIKE 'private_driver%' THEN 'private_driver'
               WHEN NEW.service_type LIKE 'moto%' THEN 'moto'
               ELSE NEW.service_type END;
  SELECT min_fare INTO floor_fare FROM service_config WHERE service_type = base;
  -- Booked without a quote: our price for the distance, not the phone's.
  IF NEW.quote_id IS NULL AND base IN ('delivery', 'standard', 'moto', 'coride') AND coalesce(NEW.booking_mode, 'single') <> 'hourly'
     AND (base = 'delivery' OR (NEW.pickup_lat IS NOT NULL AND NEW.destination_lat IS NOT NULL)) THEN
    IF NEW.pickup_lat IS NOT NULL AND NEW.pickup_lng IS NOT NULL AND NEW.destination_lat IS NOT NULL AND NEW.destination_lng IS NOT NULL THEN
      SELECT * INTO e FROM trip_estimate(NEW.pickup_lat, NEW.pickup_lng, NEW.destination_lat, NEW.destination_lng);
      km := e.distance_km; mins := e.duration_min;
    END IF;
    floor_fare := service_fare(CASE WHEN base = 'delivery' AND coalesce(NEW.delivery_vehicle, 'moto') <> 'moto' THEN 'standard' ELSE base END, km, mins);
    IF base = 'delivery' THEN NEW.fare := floor_fare; END IF;
  END IF;
  IF floor_fare IS NOT NULL AND coalesce(NEW.fare, 0) < floor_fare THEN NEW.fare := floor_fare; END IF;
  -- Booked by the hour: our own hourly price, whatever the phone sent.
  IF NEW.booking_mode = 'hourly' THEN
    h := least(greatest(coalesce(NEW.approved_hours, NEW.requested_hours, 1), 1), 12);
    c := coalesce((SELECT country_code FROM profiles WHERE id = auth.uid()), 'CM');
    SELECT CASE WHEN NEW.vehicle_type ILIKE '%moto%' THEN hourly_rate_moto ELSE hourly_rate_car END INTO rate FROM countries WHERE code = c;
    NEW.requested_hours := h; NEW.approved_hours := h; NEW.hourly_rate := coalesce(nullif(rate, 0), NEW.hourly_rate);
    IF coalesce(rate, 0) > 0 THEN
      NEW.fare := greatest(coalesce(NEW.fare, 0), least(rate * 9, round(rate * h * (1 - CASE WHEN h >= 8 THEN 15 WHEN h >= 4 THEN 10 WHEN h >= 2 THEN 5 ELSE 0 END / 100.0)))::int);
    END IF;
  END IF;
  RETURN NEW;
END $function$;

-- Receipts keep the prices that applied when the ride was booked.
ALTER TABLE ride_requests ADD COLUMN IF NOT EXISTS price_rates jsonb;
CREATE OR REPLACE FUNCTION public.keep_price_rates()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
BEGIN
  IF TG_OP = 'UPDATE' THEN NEW.price_rates := OLD.price_rates; RETURN NEW; END IF;
  NEW.price_rates := (SELECT jsonb_build_object('base', base_fare, 'km', per_km_rate, 'min', coalesce(per_minute_rate, 0), 'least', min_fare) FROM service_config
    WHERE service_type = CASE WHEN NEW.service_type LIKE 'private_driver%' THEN 'private_driver'
      WHEN NEW.service_type = 'delivery' AND coalesce(NEW.delivery_vehicle, 'moto') <> 'moto' THEN 'standard' ELSE coalesce(NEW.service_type, 'standard') END);
  RETURN NEW;
END $f$;
REVOKE ALL ON FUNCTION public.keep_price_rates() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS keep_price_rates ON ride_requests;
CREATE TRIGGER keep_price_rates BEFORE INSERT OR UPDATE ON ride_requests FOR EACH ROW EXECUTE FUNCTION public.keep_price_rates();

-- Prices, commission and tax of today, for the driver's Finance and tax page.
CREATE OR REPLACE FUNCTION public.driver_rates()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE t jsonb := (SELECT value FROM app_settings WHERE key = 'driver_tax');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'driver') THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('service', service_type, 'base', base_fare, 'km', per_km_rate, 'min', coalesce(per_minute_rate, 0), 'least', min_fare,
      'normal', commission_rate, 'yours', driver_commission_rate(auth.uid(), service_type), 'example', service_fare(service_type, 5, 14),
      'tax_pct', CASE WHEN (t ->> 'enabled')::boolean AND NOT (coalesce(t -> 'not_for', '[]') ? service_type) THEN round((t ->> 'rate')::numeric * (t ->> 'base')::numeric * (1 + coalesce((t ->> 'cac')::numeric, 0) / 100) / 100, 2) ELSE 0 END)
      ORDER BY array_position(ARRAY['moto', 'standard', 'delivery'], service_type)), '[]') FROM service_config WHERE is_active AND service_type IN ('moto', 'standard', 'delivery'));
END $f$;
REVOKE ALL ON FUNCTION public.driver_rates() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_rates() TO authenticated;

CREATE OR REPLACE FUNCTION public.build_trip_receipt(p_ride uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  r ride_requests%ROWTYPE; q ride_quotes%ROWTYPE; sc service_config%ROWTYPE;
  dist numeric; dur numeric; est boolean := false; earn int; base_part int; dist_part int; time_part int; computed int; topup int := 0;
  svc text; pct numeric; pass boolean; busy int := 0; tax int := 0;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride;
  IF r.id IS NULL OR r.status <> 'completed' OR EXISTS (SELECT 1 FROM trip_receipts WHERE ride_id = p_ride) THEN RETURN; END IF;
  SELECT amount, tax_withheld INTO earn, tax FROM driver_earnings WHERE ride_id = p_ride;
  IF earn IS NULL THEN RETURN; END IF;
  IF r.quote_id IS NOT NULL THEN SELECT * INTO q FROM ride_quotes WHERE id = r.quote_id; END IF;
  IF q.id IS NOT NULL THEN
    dist := q.distance_km; dur := q.duration_min;
  ELSIF r.pickup_lat IS NOT NULL AND r.destination_lat IS NOT NULL THEN
    SELECT distance_km, duration_min INTO dist, dur FROM trip_estimate(r.pickup_lat, r.pickup_lng, r.destination_lat, r.destination_lng);
    est := true;
  ELSE
    est := true;
  END IF;
  svc := CASE WHEN coalesce(r.service_type, '') LIKE 'private_driver%' THEN 'private_driver' ELSE coalesce(r.service_type, 'standard') END;
  SELECT * INTO sc FROM service_config WHERE service_type = svc;
  -- The prices of the day it was booked, not of the day it ended.
  IF r.price_rates IS NOT NULL THEN
    sc.base_fare := (r.price_rates ->> 'base')::int; sc.per_km_rate := (r.price_rates ->> 'km')::int;
    sc.per_minute_rate := (r.price_rates ->> 'min')::int; sc.min_fare := (r.price_rates ->> 'least')::int;
  END IF;
  base_part := coalesce(sc.base_fare, 0);
  dist_part := round(coalesce(sc.per_km_rate, 0) * coalesce(dist, 0));
  time_part := round(coalesce(sc.per_minute_rate, 0) * coalesce(dur, 0));
  computed := base_part + dist_part + time_part;
  IF dist IS NULL THEN
    -- Nothing to rebuild the fare from: show it as one line.
    base_part := 0; dist_part := 0; time_part := 0; computed := 0;
  ELSIF computed < coalesce(sc.min_fare, 0) THEN
    topup := sc.min_fare - computed;
  END IF;
  busy := CASE WHEN r.busy_pct > 0 THEN round(r.fare - r.fare / (1 + r.busy_pct / 100)) ELSE 0 END;
  pct := CASE WHEN coalesce(r.fare, 0) > 0 THEN round(100.0 * (r.fare - earn - tax) / r.fare, 2) ELSE 0 END;
  pass := EXISTS (SELECT 1 FROM driver_plans WHERE driver_id = r.driver_id AND started_at <= coalesce(r.completed_at, now()) AND expires_at > coalesce(r.completed_at, now()) - interval '1 minute');
  INSERT INTO trip_receipts (ride_id, receipt_no, driver_id, passenger_id, issued_at, service_type, payment_method, distance_km, duration_min,
                             base_fare, per_km_rate, per_minute_rate, min_fare, distance_amount, time_amount, minimum_topup, adjustment,
                             fare, commission_pct, commission, pass_applied, driver_earning, estimated, busy_pct, busy_amount, loyalty_tier, tax_withheld)
  VALUES (p_ride, 'MBX-' || to_char(coalesce(r.completed_at, now()), 'YYYY') || '-' || lpad(nextval('trip_receipt_seq')::text, 6, '0'),
          r.driver_id, r.user_id, coalesce(r.completed_at, now()), r.service_type, r.payment_method, round(dist, 2), round(dur, 1),
          base_part, coalesce(sc.per_km_rate, 0), coalesce(sc.per_minute_rate, 0), coalesce(sc.min_fare, 0), dist_part, time_part, topup,
          coalesce(r.fare, 0) - (computed + topup) - busy, coalesce(r.fare, 0), pct, coalesce(r.fare, 0) - earn - tax, pass, earn, est, r.busy_pct, busy,
          CASE WHEN NOT pass AND public.loyalty_points(r.driver_id, coalesce(r.completed_at, now())) > 0 THEN (SELECT tier FROM driver_loyalty WHERE driver_id = r.driver_id) END, tax)
  ON CONFLICT (ride_id) DO NOTHING;
END $function$;
