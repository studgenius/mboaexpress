-- The second passenger on a moto pays a part of the fare: 50 % more to start with, set by
-- the team (Rules and licences). A price made for one person never carries two.
CREATE OR REPLACE FUNCTION public.moto_second_pct() RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT (value ->> 'second_pct')::int FROM app_settings WHERE key = 'moto_price'), 50);
$$;
CREATE OR REPLACE FUNCTION public.admin_set_moto_second(p_pct int) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF p_pct IS NULL OR p_pct NOT BETWEEN 0 AND 100 THEN RAISE EXCEPTION 'INVALID'; END IF;
  INSERT INTO app_settings (key, value) VALUES ('moto_price', jsonb_build_object('second_pct', p_pct)) ON CONFLICT (key) DO UPDATE SET value = app_settings.value || EXCLUDED.value;
  RETURN p_pct;
END $$;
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
    SELECT sc.service_type AS st, CASE WHEN sc.service_type LIKE 'moto%' THEN p_passengers ELSE sc.max_passengers END AS cap,
           CASE WHEN sc.service_type LIKE 'moto%' AND p_passengers > 1 THEN (round(public.service_fare(sc.service_type, p_distance_km, p_duration_min) * (1 + public.moto_second_pct() / 100.0) / 50) * 50)::int
                ELSE public.service_fare(sc.service_type, p_distance_km, p_duration_min) END AS amount
    FROM service_config sc
    WHERE sc.is_active AND sc.service_type <> 'own_car'
      AND CASE WHEN sc.service_type LIKE 'moto%' THEN public.moto_people(v_country) ELSE sc.max_passengers END >= p_passengers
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
    FROM priced p LEFT JOIN priced s ON s.st = 'standard' WHERE p.st <> 'coride'
    UNION ALL
    -- A seat in a shared taxi: the official price, for each fare and each person, never raised.
    SELECT p.st, p.cap, x.n, x.n, 0::numeric, NULL::text FROM priced p, LATERAL (SELECT seat_price(p_when)
      * coalesce(nullif(current_setting('mboa.seat_fares', true), '')::int, fares_by_km(p_distance_km)) * p_passengers AS n) x WHERE p.st = 'coride'
  ), ins AS (
    INSERT INTO ride_quotes (user_id, country_code, service_type, total, capacity, distance_km, duration_min, is_intercity, expires_at, base_total, busy_pct, for_time)
    SELECT v_user, v_country, st, final, cap, p_distance_km, p_duration_min, coalesce(p_is_intercity, false), v_expires, amount, pct, p_when FROM with_transfer
    RETURNING id, ride_quotes.service_type, ride_quotes.total, ride_quotes.capacity, ride_quotes.expires_at, ride_quotes.base_total, ride_quotes.busy_pct
  )
  SELECT ins.id, ins.service_type, ins.total, ins.capacity, ins.expires_at, ins.base_total, ins.busy_pct, p.reason FROM ins JOIN with_transfer p ON p.st = ins.service_type;
END $function$;

CREATE OR REPLACE FUNCTION public.check_ride_vehicle_rules()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF public.ride_needs_moto(NEW.service_type, NEW.vehicle_type, NEW.delivery_vehicle, NEW.moto_pro) AND coalesce(NEW.service_type, '') <> 'delivery' THEN
    IF coalesce(NEW.luggage_count, 0) > 0 THEN RAISE EXCEPTION 'MOTO_NOT_ALLOWED_WITH_LUGGAGE: choose a car for trips with luggage'; END IF;
    IF (TG_OP = 'INSERT' OR NEW.passenger_count IS DISTINCT FROM OLD.passenger_count) AND coalesce(NEW.passenger_count, 1) > public.moto_people() THEN RAISE EXCEPTION 'MOTO_ONE_PASSENGER: too many passengers for a moto'; END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND public.is_client_request() AND coalesce(NEW.service_type, '') LIKE 'moto%' AND coalesce(NEW.passenger_count, 1) > coalesce(OLD.passenger_count, 1) THEN
    RAISE EXCEPTION 'NEW_PRICE: book again for two passengers, the price is different';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.driver_id IS NOT NULL AND public.is_client_request()
     AND (NEW.luggage_count IS DISTINCT FROM OLD.luggage_count OR NEW.passenger_count IS DISTINCT FROM OLD.passenger_count) THEN
    RAISE EXCEPTION 'TOO_LATE: a driver already accepted this trip';
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.app_content(p_country text DEFAULT NULL::text, p_city text DEFAULT NULL::text, p_abroad boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE c countries%ROWTYPE; me profiles%ROWTYPE; fresh boolean; today date; who text;
BEGIN
  SELECT * INTO me FROM profiles WHERE id = auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO c FROM countries WHERE code = upper(p_country) AND bus_country_open(code);
  IF NOT FOUND THEN SELECT * INTO c FROM countries WHERE code = home_country() ->> 'code'; END IF;
  today := (now() AT TIME ZONE coalesce(c.timezone, 'UTC'))::date;
  fresh := me.created_at > now() - interval '14 days';
  who := CASE WHEN me.role::text IN ('driver', 'partner') THEN me.role::text ELSE 'customer' END;
  RETURN jsonb_build_object(
    'country', jsonb_build_object('code', c.code, 'name', c.name, 'flag', c.flag_emoji, 'open', c.launch_status IN ('pilot', 'live'), 'emergency', c.emergency,
        'payments', to_jsonb(c.payment_methods), 'law', c.data_law, 'motos', c.has_motos, 'moto_people', moto_people(c.code), 'moto_second_pct', moto_second_pct(), 'vehicle', market_value('vehicle_limits', c.code), 'services', (SELECT jsonb_object_agg(s.service, service_open(s.service, c.code)) FROM country_services s WHERE s.country_code = c.code)),
    'rules', (SELECT coalesce(jsonb_agg(jsonb_build_object('area', m.area, 'status', m.status, 'app', m.how = 'app', 'body', jsonb_build_object('en', m.body_en, 'fr', m.body_fr), 'source', m.source, 'url', m.url) ORDER BY m.position), '[]')
        FROM market_rules m WHERE m.country_code = c.code AND m.status IN ('in_force', 'announced') AND m.who IN ('all', CASE WHEN me.role::text = 'driver' THEN 'driver' ELSE 'passenger' END)),
    'countries', (SELECT jsonb_agg(jsonb_build_object('code', k.code, 'name', k.name, 'flag', k.flag_emoji) ORDER BY k.name) FROM countries k WHERE bus_country_open(k.code)),
    'places', (SELECT coalesce(jsonb_agg(jsonb_build_array(cc.country_code, cc.name, cc.latitude, cc.longitude)), '[]') FROM country_cities cc WHERE cc.latitude IS NOT NULL AND bus_country_open(cc.country_code)),
    'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'kind', i.kind, 'title', jsonb_build_object('en', i.title_en, 'fr', i.title_fr), 'body', jsonb_build_object('en', i.body_en, 'fr', i.body_fr), 'action', i.action)
          ORDER BY cardinality(i.countries) = 0, i.city IS NULL, i.position, i.title_en), '[]')
        FROM content_items i WHERE i.status = 'published' AND i.role = who AND (i.countries = '{}' OR c.code = ANY (i.countries))
          AND (i.city IS NULL OR lower(i.city) = lower(coalesce(p_city, ''))) AND coalesce(i.starts_on, today) <= today AND coalesce(i.ends_on, today) >= today
          AND CASE i.audience WHEN 'new' THEN fresh WHEN 'abroad' THEN coalesce(p_abroad, false) WHEN 'local' THEN NOT coalesce(p_abroad, false) ELSE true END));
END $function$;

REVOKE ALL ON FUNCTION public.moto_second_pct(), public.admin_set_moto_second(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.moto_second_pct() TO service_role;
GRANT EXECUTE ON FUNCTION public.moto_second_pct(), public.admin_set_moto_second(int) TO authenticated;
