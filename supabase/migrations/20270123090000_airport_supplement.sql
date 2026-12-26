-- The airport transfer: the price of the car on the same trip, plus one supplement
-- (approved on 26 December 2026). It pays the longer wait: 45 minutes after landing
-- instead of 10. Before, it had its own price, six times the car on a short trip.
-- The supplement is the base fare of the "airport" service: the team changes it in
-- Pricing & commissions. Safe to run twice.

UPDATE service_config SET base_fare = 2500, per_km_rate = 0, per_minute_rate = 0, min_fare = 0 WHERE service_type = 'airport' AND per_km_rate = 400;
UPDATE countries SET base_fare_airport = 2500 WHERE code = 'CM' AND base_fare_airport = 8000;

CREATE OR REPLACE FUNCTION public.airport_supplement()
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT coalesce((SELECT base_fare FROM service_config WHERE service_type = 'airport'), 0);
$f$;
REVOKE ALL ON FUNCTION public.airport_supplement() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.airport_supplement() TO service_role;

CREATE OR REPLACE FUNCTION public.service_fare(p_service text, p_km numeric, p_min numeric)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT CASE WHEN service_type IN ('moto', 'coride', 'standard', 'delivery', 'airport') THEN (ceil(amount / 50.0) * 50)::int ELSE round(amount)::int END
  FROM (SELECT x.service_type, greatest(x.min_fare, x.base_fare + x.per_km_rate * p_km + coalesce(x.per_minute_rate, 0) * p_min)
          + CASE WHEN p_service = 'airport' THEN coalesce((SELECT greatest(s.min_fare, s.base_fare + s.per_km_rate * p_km + coalesce(s.per_minute_rate, 0) * p_min) FROM service_config s WHERE s.service_type = 'standard'), 0) ELSE 0 END AS amount
        FROM service_config x WHERE x.service_type = p_service) y;
$f$;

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
    SELECT r.st, r.cap, r.amount, b.total AS final, b.pct, b.reason FROM regular r, LATERAL busy_fare(r.amount, v_country, r.st, p_is_intercity, p_when, v_paid, p_distance_km) b
  ), with_transfer AS (
    -- The transfer costs what the car costs on the same page, plus the supplement.
    SELECT p.st, p.cap, CASE WHEN p.st = 'airport' AND s.st IS NOT NULL THEN s.amount + airport_supplement() ELSE p.amount END AS amount,
           CASE WHEN p.st = 'airport' AND s.st IS NOT NULL THEN s.final + airport_supplement() ELSE p.final END AS final,
           CASE WHEN p.st = 'airport' AND s.st IS NOT NULL THEN greatest(s.pct, 0) ELSE p.pct END AS pct,
           CASE WHEN p.st = 'airport' AND s.st IS NOT NULL THEN s.reason ELSE p.reason END AS reason
    FROM priced p LEFT JOIN priced s ON s.st = 'standard'
  ), ins AS (
    INSERT INTO ride_quotes (user_id, country_code, service_type, total, capacity, distance_km, duration_min, is_intercity, expires_at, base_total, busy_pct, for_time)
    SELECT v_user, v_country, st, final, cap, p_distance_km, p_duration_min, coalesce(p_is_intercity, false), v_expires, amount, pct, p_when FROM with_transfer
    RETURNING id, ride_quotes.service_type, ride_quotes.total, ride_quotes.capacity, ride_quotes.expires_at, ride_quotes.base_total, ride_quotes.busy_pct
  )
  SELECT ins.id, ins.service_type, ins.total, ins.capacity, ins.expires_at, ins.base_total, ins.busy_pct, p.reason FROM ins JOIN with_transfer p ON p.st = ins.service_type;
END $function$;
