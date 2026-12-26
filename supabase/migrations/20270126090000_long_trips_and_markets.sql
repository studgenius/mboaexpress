-- Trips to another city, in two ways: a driver with his car, or a driver for the car of
-- the passenger. One way, back the same day, or the driver stays: up to 14 nights, his
-- room and meals paid in the price, or given by the passenger. More nights can be asked
-- during the trip; the driver says yes or no.
--
-- Prices for Cameroon, 26 December 2026. A car with driver, Douala - Kribi: 36,000 one way,
-- 43,200 back the same day, 71,200 with one night (published offers that day: 42,500 and
-- 68,500; ours was 63,660 one way). A driver alone: no published price found; the day and
-- the night below are estimates to check with drivers.
--
-- Every market has the same services with its own prices (trip_prices). They start as
-- estimates (price of Cameroon x price level x exchange rate) and must be confirmed before
-- a service opens there. Safe to run twice.

UPDATE service_config SET base_fare = 10000, per_km_rate = 160, min_fare = 15000 WHERE service_type = 'intercity' AND base_fare = 15000 AND per_km_rate = 300;
INSERT INTO service_config (service_type, label, base_fare, per_km_rate, per_minute_rate, min_fare, max_passengers, allows_scheduling, allows_hourly, max_hours, commission_rate, is_active, icon_name)
VALUES ('own_car', 'Driver for your car', 0, 0, 0, 0, 8, true, true, 12, 15, true, 'UserRound') ON CONFLICT (service_type) DO NOTHING;
INSERT INTO app_settings (key, value) VALUES ('long_trips', '{"return_pct": 20, "car_night": 28000, "driver_day": 12000, "driver_night": 8000, "driver_back_km": 20, "max_nights": 14, "day_minutes": 600, "same_day_minutes": 720}') ON CONFLICT (key) DO NOTHING;
ALTER TABLE countries ADD COLUMN IF NOT EXISTS hourly_rate_driver integer NOT NULL DEFAULT 0 CHECK (hourly_rate_driver >= 0);
COMMENT ON COLUMN countries.hourly_rate_driver IS 'A driver for the car of the passenger, by the hour';
UPDATE countries SET hourly_rate_driver = 2000 WHERE code = 'CM' AND hourly_rate_driver = 0;
ALTER TABLE ride_quotes ADD COLUMN IF NOT EXISTS details jsonb;
ALTER TABLE ride_requests ADD COLUMN IF NOT EXISTS long_trip jsonb;
COMMENT ON COLUMN ride_requests.long_trip IS '{back: one_way|same_day|stay, nights, lodged (the passenger gives the room and meals), parts}; written by the server only';

CREATE TABLE IF NOT EXISTS trip_stays (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL REFERENCES ride_requests(id) ON DELETE CASCADE,
  driver_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  details jsonb NOT NULL,
  amount integer NOT NULL CHECK (amount >= 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined')),
  created_at timestamptz NOT NULL DEFAULT now(),
  answered_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS trip_stays_one_pending ON trip_stays (ride_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS trip_stays_driver ON trip_stays (driver_id);
ALTER TABLE trip_stays ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON trip_stays FROM PUBLIC, anon, authenticated;
GRANT ALL ON trip_stays TO service_role;

CREATE OR REPLACE FUNCTION public.long_setting(p_key text, p_default numeric)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT coalesce((SELECT nullif(value ->> p_key, '')::numeric FROM app_settings WHERE key = 'long_trips'), p_default);
$f$;

-- One place for the price, before the trip and when nights are added.
CREATE OR REPLACE FUNCTION public.long_trip_price(p_service text, p_km numeric, p_min numeric, p_back text, p_nights integer, p_lodged boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE s service_config%ROWTYPE; trip numeric; back numeric := 0; stay numeric; days int := 1; n int := CASE WHEN p_back = 'stay' THEN coalesce(p_nights, 1) ELSE 0 END; up int := 50;
BEGIN
  IF p_back NOT IN ('one_way', 'same_day', 'stay') OR p_service NOT IN ('intercity', 'own_car') THEN RAISE EXCEPTION 'INVALID_TRIP'; END IF;
  IF p_back = 'stay' AND n NOT BETWEEN 1 AND long_setting('max_nights', 14)::int THEN RAISE EXCEPTION 'NIGHTS: 1 to % nights', long_setting('max_nights', 14)::int; END IF;
  IF p_back = 'same_day' AND p_min * 2 > long_setting('same_day_minutes', 720) THEN RAISE EXCEPTION 'TOO_FAR_FOR_ONE_DAY: the driver needs to rest, choose at least one night'; END IF;
  SELECT * INTO s FROM service_config WHERE service_type = p_service AND is_active;
  IF s.id IS NULL THEN RAISE EXCEPTION 'SERVICE_CLOSED: this service is not open in this country yet'; END IF;
  IF p_service = 'intercity' THEN
    trip := greatest(s.min_fare, s.base_fare + s.per_km_rate * p_km);
    IF p_back <> 'one_way' THEN back := trip * long_setting('return_pct', 20) / 100; END IF;
    stay := n * greatest(long_setting('car_night', 28000) - CASE WHEN p_lodged THEN long_setting('driver_night', 8000) ELSE 0 END, 0);
  ELSE
    -- His days of work; the bus home when he does not drive the car back.
    days := greatest(ceil(p_min * CASE WHEN p_back = 'one_way' THEN 1 ELSE 2 END / long_setting('day_minutes', 600)), n + 1)::int;
    trip := days * long_setting('driver_day', 12000);
    IF p_back = 'one_way' THEN back := p_km * long_setting('driver_back_km', 20); END IF;
    stay := n * CASE WHEN p_lodged THEN 0 ELSE long_setting('driver_night', 8000) END;
  END IF;
  trip := ceil(trip / up) * up; back := ceil(back / up) * up; stay := ceil(stay / up) * up;
  RETURN jsonb_build_object('total', (trip + back + stay)::int, 'trip', trip::int, 'return', back::int, 'stay', stay::int, 'days', days, 'nights', n);
END $f$;

CREATE OR REPLACE FUNCTION public.quote_long_trip(p_country_code text, p_pickup_lat double precision, p_pickup_lng double precision, p_dest_lat double precision, p_dest_lng double precision,
  p_passengers integer DEFAULT 1, p_back text DEFAULT 'one_way', p_nights integer DEFAULT 0, p_lodged boolean DEFAULT false)
RETURNS TABLE (quote_id uuid, service_type text, total integer, capacity integer, expires_at timestamptz, distance_km numeric, duration_min integer, is_intercity boolean, parts jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
#variable_conflict use_column
DECLARE est record; sv text; pr jsonb; cap int; qid uuid; ends timestamptz := now() + interval '10 minutes';
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF p_passengers IS NULL OR p_passengers < 1 OR p_passengers > 8 THEN RAISE EXCEPTION 'TOO_MANY_PASSENGERS'; END IF;
  IF crosses_border(p_pickup_lat, p_pickup_lng, p_dest_lat, p_dest_lng) THEN RAISE EXCEPTION 'CROSS_BORDER: this trip crosses a border, book the ride to the border post'; END IF;
  SELECT * INTO est FROM trip_estimate(p_pickup_lat, p_pickup_lng, p_dest_lat, p_dest_lng);
  IF NOT est.is_intercity THEN RAISE EXCEPTION 'NOT_INTERCITY: this trip is within one city, book a normal ride'; END IF;
  FOREACH sv IN ARRAY ARRAY['intercity', 'own_car'] LOOP
    SELECT c.max_passengers INTO cap FROM service_config c WHERE c.service_type = sv AND c.is_active;
    CONTINUE WHEN cap IS NULL OR cap < p_passengers;
    pr := long_trip_price(sv, est.distance_km, est.duration_min, p_back, p_nights, p_lodged);
    INSERT INTO ride_quotes (user_id, country_code, service_type, total, capacity, distance_km, duration_min, is_intercity, expires_at, base_total, details)
    VALUES (auth.uid(), upper(coalesce(p_country_code, 'CM')), sv, (pr ->> 'total')::int, cap, est.distance_km, est.duration_min, true, ends, (pr ->> 'total')::int,
      jsonb_build_object('back', p_back, 'nights', pr -> 'nights', 'lodged', coalesce(p_lodged, false) AND p_back = 'stay', 'parts', pr)) RETURNING id INTO qid;
    RETURN QUERY SELECT qid, sv, (pr ->> 'total')::int, cap, ends, est.distance_km, est.duration_min, true, pr;
  END LOOP;
END $f$;

CREATE OR REPLACE FUNCTION public.book_long_trip(p_quote_id uuid, p_pickup text, p_destination text, p_pickup_lat double precision, p_pickup_lng double precision, p_dest_lat double precision, p_dest_lng double precision,
  p_payment_method text, p_passengers integer DEFAULT 1, p_scheduled_time timestamptz DEFAULT NULL, p_luggage integer DEFAULT 0, p_pickup_note text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE q ride_quotes%ROWTYPE; est record; ride uuid; b text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO q FROM ride_quotes WHERE id = p_quote_id AND user_id = auth.uid();
  IF q.id IS NULL THEN RAISE EXCEPTION 'QUOTE_NOT_FOUND'; END IF;
  IF q.service_type NOT IN ('intercity', 'own_car') OR NOT q.is_intercity THEN RAISE EXCEPTION 'WRONG_QUOTE'; END IF;
  IF NOT service_open('intercity') THEN RAISE EXCEPTION 'SERVICE_CLOSED: this service is not open in this country yet' USING ERRCODE = '42501'; END IF;
  IF p_scheduled_time IS NULL THEN RAISE EXCEPTION 'TIME_REQUIRED: choose when to leave'; END IF;
  IF p_scheduled_time < now() - interval '10 minutes' OR p_scheduled_time > now() + interval '60 days' THEN RAISE EXCEPTION 'INVALID_TIME'; END IF;
  IF coalesce(p_luggage, 0) NOT BETWEEN 0 AND 10 THEN RAISE EXCEPTION 'INVALID_LUGGAGE'; END IF;
  SELECT * INTO est FROM trip_estimate(p_pickup_lat, p_pickup_lng, p_dest_lat, p_dest_lng);
  IF abs(est.distance_km - q.distance_km) > 1 THEN RAISE EXCEPTION 'QUOTE_MISMATCH'; END IF;
  b := coalesce(q.details ->> 'back', 'one_way');
  ride := book_ride_from_quote(p_quote_id, p_pickup, p_destination, p_payment_method, coalesce(p_passengers, 1), p_scheduled_time, NULL, nullif(trim(coalesce(p_pickup_note, '')), ''), NULL,
    CASE WHEN q.service_type = 'own_car' THEN 'driver_only' ELSE 'driver_and_vehicle' END, NULL, false);
  UPDATE ride_requests SET vehicle_type = 'Car', luggage_count = coalesce(p_luggage, 0), intercity_mode = 'private', trip_type = CASE b WHEN 'one_way' THEN 'one_way' WHEN 'same_day' THEN 'round_trip' ELSE 'multi_day' END,
    long_trip = coalesce(q.details, jsonb_build_object('back', 'one_way', 'nights', 0, 'lodged', false)) || jsonb_build_object('km', est.distance_km, 'min', est.duration_min),
    pickup_lat = p_pickup_lat, pickup_lng = p_pickup_lng, destination_lat = p_dest_lat, destination_lng = p_dest_lng WHERE id = ride;
  RETURN ride;
END $f$;

-- ---- "Can you stay one more night?" ------------------------------------------------------
CREATE OR REPLACE FUNCTION public.stay_change(r ride_requests, p_nights integer, p_lodged boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE old jsonb := r.long_trip; new jsonb; was int; will int; n int;
BEGIN
  IF p_nights IS NULL OR p_nights < 1 THEN RAISE EXCEPTION 'NIGHTS: one night at least'; END IF;
  n := coalesce((old ->> 'nights')::int, 0) + p_nights;
  was := (long_trip_price(r.service_type, (old ->> 'km')::numeric, (old ->> 'min')::numeric, old ->> 'back', coalesce((old ->> 'nights')::int, 0), (old ->> 'lodged')::boolean) ->> 'total')::int;
  new := long_trip_price(r.service_type, (old ->> 'km')::numeric, (old ->> 'min')::numeric, 'stay', n, p_lodged);
  will := (new ->> 'total')::int;
  RETURN jsonb_build_object('amount', greatest(will - was, 0), 'details', old || jsonb_build_object('back', 'stay', 'nights', n, 'lodged', coalesce(p_lodged, false), 'parts', new));
END $f$;

CREATE OR REPLACE FUNCTION public.my_long_trip(p_ride uuid)
RETURNS ride_requests LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE r ride_requests%ROWTYPE;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND auth.uid() IN (user_id, driver_id) AND long_trip IS NOT NULL;
  IF r.id IS NULL THEN RAISE EXCEPTION 'RIDE_NOT_FOUND'; END IF;
  RETURN r;
END $f$;

-- The stay as both see it, and the price of p_more nights for the passenger.
CREATE OR REPLACE FUNCTION public.trip_stay(p_ride uuid, p_more integer DEFAULT 1, p_lodged boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE r ride_requests%ROWTYPE := my_long_trip(p_ride); x jsonb; live boolean;
BEGIN
  live := r.driver_id IS NOT NULL AND r.status IN ('accepted', 'arrived', 'in_progress');
  IF live AND coalesce((r.long_trip ->> 'nights')::int, 0) + coalesce(p_more, 1) <= long_setting('max_nights', 14) THEN x := stay_change(r, coalesce(p_more, 1), p_lodged); END IF;
  RETURN jsonb_build_object('back', r.long_trip ->> 'back', 'nights', coalesce((r.long_trip ->> 'nights')::int, 0), 'lodged', coalesce((r.long_trip ->> 'lodged')::boolean, false), 'own_car', r.service_type = 'own_car',
    'max_more', CASE WHEN live THEN long_setting('max_nights', 14)::int - coalesce((r.long_trip ->> 'nights')::int, 0) ELSE 0 END, 'amount', x -> 'amount',
    'return_on', CASE WHEN r.long_trip ->> 'back' <> 'one_way' THEN (coalesce(r.scheduled_time, r.created_at) AT TIME ZONE coalesce(home_country() ->> 'timezone', 'Africa/Douala'))::date + coalesce((r.long_trip ->> 'nights')::int, 0) END,
    'asked', (SELECT jsonb_build_object('id', s.id, 'status', s.status, 'amount', s.amount, 'nights', (s.details ->> 'nights')::int - coalesce((r.long_trip ->> 'nights')::int, 0), 'lodged', s.details -> 'lodged')
                FROM trip_stays s WHERE s.ride_id = r.id ORDER BY s.created_at DESC LIMIT 1));
END $f$;

CREATE OR REPLACE FUNCTION public.ask_stay(p_ride uuid, p_nights integer, p_lodged boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE r ride_requests%ROWTYPE; x jsonb; en boolean;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND user_id = auth.uid() AND long_trip IS NOT NULL FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'RIDE_NOT_FOUND'; END IF;
  IF r.driver_id IS NULL OR r.status NOT IN ('accepted', 'arrived', 'in_progress') THEN RAISE EXCEPTION 'NOT_NOW: ask once your driver has accepted'; END IF;
  IF EXISTS (SELECT 1 FROM trip_stays WHERE ride_id = r.id AND status = 'pending') THEN RAISE EXCEPTION 'WAITING: your driver has not answered yet'; END IF;
  x := stay_change(r, p_nights, p_lodged);
  IF r.payment_method NOT ILIKE 'cash%' AND r.payment_status = 'paid' AND (SELECT wallet_balance FROM profiles WHERE id = r.user_id) < (x ->> 'amount')::int THEN RAISE EXCEPTION 'BALANCE: the nights are paid from your wallet, top it up first'; END IF;
  INSERT INTO trip_stays (ride_id, driver_id, details, amount) VALUES (r.id, r.driver_id, x -> 'details', (x ->> 'amount')::int);
  en := user_is_english(r.driver_id);
  PERFORM push_notify(r.driver_id, CASE WHEN en THEN 'Can you stay ' || p_nights || CASE WHEN p_nights = 1 THEN ' more night?' ELSE ' more nights?' END ELSE 'Pouvez-vous rester ' || p_nights || CASE WHEN p_nights = 1 THEN ' nuit de plus ?' ELSE ' nuits de plus ?' END END,
    CASE WHEN en THEN 'Open to accept or decline.' ELSE 'Ouvrez pour accepter ou refuser.' END, '/?open=navigation', 'stay-' || left(r.id::text, 8), 30);
  RETURN jsonb_build_object('amount', x -> 'amount');
END $f$;

CREATE OR REPLACE FUNCTION public.answer_stay(p_id uuid, p_accept boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE s trip_stays%ROWTYPE; r ride_requests%ROWTYPE; en boolean; n int;
BEGIN
  SELECT * INTO s FROM trip_stays WHERE id = p_id AND driver_id = auth.uid() FOR UPDATE;
  IF s.id IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF s.status <> 'pending' THEN RAISE EXCEPTION 'ANSWERED: you already answered this request'; END IF;
  SELECT * INTO r FROM ride_requests WHERE id = s.ride_id FOR UPDATE;
  IF r.driver_id IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  n := (s.details ->> 'nights')::int - coalesce((r.long_trip ->> 'nights')::int, 0);
  IF p_accept THEN
    IF r.status NOT IN ('accepted', 'arrived', 'in_progress') THEN RAISE EXCEPTION 'TOO_LATE: this trip is over'; END IF;
    IF s.amount > 0 AND r.payment_status = 'paid' THEN
      BEGIN PERFORM wallet_charge_ride(r.user_id, r.id, s.amount, 'Driver stays: ' || n || ' night(s)');
      EXCEPTION WHEN raise_exception THEN RAISE EXCEPTION 'BALANCE: the passenger''s wallet is too low for the extra time'; END;
    END IF;
    UPDATE ride_requests SET long_trip = s.details, trip_type = 'multi_day', fare = coalesce(fare, 0) + s.amount WHERE id = r.id;
  END IF;
  UPDATE trip_stays SET status = CASE WHEN p_accept THEN 'accepted' ELSE 'declined' END, answered_at = now() WHERE id = s.id;
  en := user_is_english(r.user_id);
  PERFORM push_notify(r.user_id, CASE WHEN p_accept THEN CASE WHEN en THEN 'Your driver stays' ELSE 'Votre chauffeur reste' END ELSE CASE WHEN en THEN 'Your driver cannot stay' ELSE 'Votre chauffeur ne peut pas rester' END END,
    CASE WHEN p_accept THEN CASE WHEN en THEN n || ' more night(s)' ELSE n || ' nuit(s) de plus' END ELSE CASE WHEN en THEN 'The trip stays as agreed.' ELSE 'Le trajet reste comme convenu.' END END, '/?open=journey', 'stay-' || left(r.id::text, 8), 30);
  RETURN jsonb_build_object('status', CASE WHEN p_accept THEN 'accepted' ELSE 'declined' END);
END $f$;

-- ---- The same services in every market -----------------------------------------------------
CREATE TABLE IF NOT EXISTS trip_prices (
  country_code text PRIMARY KEY REFERENCES countries(code) ON DELETE CASCADE,
  prices jsonb NOT NULL,          -- in the currency of the country, main unit (2.50 = Bds$2.50)
  price_level numeric NOT NULL,   -- against Cameroon = 1, our own guess
  confirmed_at timestamptz, confirmed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS trip_prices_by ON trip_prices (confirmed_by);
ALTER TABLE trip_prices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON trip_prices FROM PUBLIC, anon, authenticated;
GRANT ALL ON trip_prices TO service_role;

CREATE OR REPLACE FUNCTION public.round_price(p numeric)
RETURNS numeric LANGUAGE sql IMMUTABLE AS $f$
  -- Two figures that count, by steps of 5 for the second one: 1,234 -> 1,250; 0.37 -> 0.35.
  SELECT CASE WHEN p <= 0 THEN 0 ELSE round(p / x) * x END FROM (SELECT power(10::numeric, floor(log(greatest(p, 0.0001))) - 1) * 5 AS x) y;
$f$;

INSERT INTO trip_prices (country_code, price_level, prices)
SELECT m.code, m.lvl, (SELECT jsonb_object_agg(b.k, trim_scale(round_price(b.v * m.lvl * m.fx))) FROM (VALUES ('seat_day', 350), ('seat_night', 400), ('hour_taxi', 3500), ('hour_car', 7000), ('hour_driver', 2000), ('airport_extra', 2500),
    ('long_base', 10000), ('long_km', 160), ('long_min', 15000), ('car_night', 28000), ('driver_day', 12000), ('driver_night', 8000), ('driver_back_km', 20)) b(k, v))
  FROM (VALUES ('GA', 1.6, 1.0), ('CG', 1.3, 1.0), ('CI', 1.15, 1.0), ('SN', 1.15, 1.0), ('BF', 0.9, 1.0), ('GD', 3.0, 0.0046), ('BB', 4.5, 0.0034),
               ('FR', 7.0, 0.0015245), ('BE', 7.0, 0.0015245), ('DE', 7.0, 0.0015245), ('IT', 6.0, 0.0015245), ('ES', 5.0, 0.0015245), ('PT', 4.5, 0.0015245),
               ('US', 7.0, 0.0017), ('BR', 2.0, 0.0092), ('CO', 1.6, 6.8), ('CL', 2.5, 1.6)) m(code, lvl, fx)
  JOIN countries c ON c.code = m.code
ON CONFLICT (country_code) DO NOTHING;

-- A new country database takes the prices of its country.
CREATE OR REPLACE FUNCTION public.apply_trip_prices(p_code text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE p jsonb := (SELECT prices FROM trip_prices WHERE country_code = upper(p_code)); u numeric := power(10, coalesce((SELECT k.decimals FROM countries c JOIN currencies k ON k.code = c.currency_code WHERE c.code = upper(p_code)), 0));
BEGIN
  IF p IS NULL THEN RETURN; END IF;
  UPDATE service_config SET base_fare = ((p ->> 'long_base')::numeric * u)::int, per_km_rate = ((p ->> 'long_km')::numeric * u)::int, min_fare = ((p ->> 'long_min')::numeric * u)::int WHERE service_type = 'intercity';
  UPDATE service_config SET base_fare = ((p ->> 'airport_extra')::numeric * u)::int WHERE service_type = 'airport';
  UPDATE countries SET hourly_rate_taxi = ((p ->> 'hour_taxi')::numeric * u)::int, hourly_rate_car = ((p ->> 'hour_car')::numeric * u)::int, hourly_rate_driver = ((p ->> 'hour_driver')::numeric * u)::int WHERE code = upper(p_code);
  UPDATE app_settings SET value = value || jsonb_build_object('car_night', ((p ->> 'car_night')::numeric * u)::int, 'driver_day', ((p ->> 'driver_day')::numeric * u)::int, 'driver_night', ((p ->> 'driver_night')::numeric * u)::int, 'driver_back_km', ((p ->> 'driver_back_km')::numeric * u)::int) WHERE key = 'long_trips';
  UPDATE app_settings SET value = value || jsonb_build_object('day', ((p ->> 'seat_day')::numeric * u)::int, 'night', ((p ->> 'seat_night')::numeric * u)::int) || CASE WHEN upper(p_code) = 'CM' THEN '{}'::jsonb ELSE '{"routes": []}'::jsonb END WHERE key = 'shared_taxi';
END $f$;

CREATE OR REPLACE FUNCTION public.admin_trip_prices(p_country text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE cc text := upper(p_country); home boolean := cc = home_country() ->> 'code'; u numeric := power(10, coalesce((home_country() #>> '{money,decimals}')::int, 0)); t trip_prices%ROWTYPE; live jsonb;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO t FROM trip_prices WHERE country_code = cc;
  -- The country of this database: the prices really asked today.
  IF home THEN
    SELECT jsonb_build_object('seat_day', shared_setting('day', 0), 'seat_night', shared_setting('night', 0), 'hour_taxi', c.hourly_rate_taxi, 'hour_car', c.hourly_rate_car, 'hour_driver', c.hourly_rate_driver, 'airport_extra', airport_supplement(),
        'long_base', s.base_fare, 'long_km', s.per_km_rate, 'long_min', s.min_fare, 'car_night', long_setting('car_night', 0), 'driver_day', long_setting('driver_day', 0), 'driver_night', long_setting('driver_night', 0), 'driver_back_km', long_setting('driver_back_km', 0))
      INTO live FROM countries c, service_config s WHERE c.code = cc AND s.service_type = 'intercity';
    SELECT jsonb_object_agg(k, round(v::numeric / u, 2)) INTO live FROM jsonb_each_text(live) e(k, v);
  END IF;
  RETURN jsonb_build_object('home', home, 'currency', (SELECT currency_code FROM countries WHERE code = cc), 'prices', coalesce(live, t.prices), 'level', t.price_level, 'confirmed_at', t.confirmed_at,
    'seats_sold', market_value('licensed_taxis_only', cc) IS NULL AND (SELECT status FROM country_services WHERE country_code = cc AND service = 'coride') IS DISTINCT FROM 'off',
    -- Islands where no road reaches 60 km: a driver by the hour, no trip to another city.
    'long_trips', cc NOT IN ('GD', 'BB'));
END $f$;

CREATE OR REPLACE FUNCTION public.admin_set_trip_prices(p_country text, p_prices jsonb, p_confirm boolean DEFAULT false)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE cc text := upper(p_country); clean jsonb := '{}'; k text; v numeric; keys constant text[] := ARRAY['seat_day', 'seat_night', 'hour_taxi', 'hour_car', 'hour_driver', 'airport_extra', 'long_base', 'long_km', 'long_min', 'car_night', 'driver_day', 'driver_night', 'driver_back_km'];
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  FOREACH k IN ARRAY keys LOOP
    v := (p_prices ->> k)::numeric;
    IF v IS NULL OR v < 0 OR v > 10000000 THEN RAISE EXCEPTION 'PRICE: check every price'; END IF;
    clean := clean || jsonb_build_object(k, round(v, 2));
  END LOOP;
  IF (clean ->> 'driver_night')::numeric > (clean ->> 'car_night')::numeric THEN RAISE EXCEPTION 'PRICE: the night with a car includes the room of the driver, it cannot cost less'; END IF;
  INSERT INTO trip_prices (country_code, prices, price_level) VALUES (cc, clean, 1) ON CONFLICT (country_code) DO UPDATE SET prices = EXCLUDED.prices, updated_at = now();
  UPDATE trip_prices SET confirmed_at = CASE WHEN p_confirm THEN now() END, confirmed_by = CASE WHEN p_confirm THEN auth.uid() END WHERE country_code = cc;
  IF cc = home_country() ->> 'code' THEN PERFORM apply_trip_prices(cc); END IF;
  PERFORM siem_log('admin_action', 'medium', NULL, format('Prices of the services in %s: %s', cc, CASE WHEN p_confirm THEN 'confirmed' ELSE 'changed' END), jsonb_build_object('country', cc, 'prices', clean), 'audit', NULL, NULL);
END $f$;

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
    WHERE sc.is_active AND sc.service_type <> 'own_car'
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

CREATE OR REPLACE FUNCTION public.driver_takes(p_driver uuid, p_service text, p_vehicle text, p_delivery_vehicle text, p_moto_pro boolean, p_luggage integer, p_passengers integer)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM profiles p
    WHERE p.id = p_driver AND p.role IN ('driver', 'owner') AND p.provider_status IN ('approved', 'active')
      AND public.vehicle_kind(p.vehicle_type) = CASE WHEN public.ride_needs_moto(p_service, p_vehicle, p_delivery_vehicle, p_moto_pro) THEN 'moto' ELSE 'car' END
      AND (coalesce(p_service, '') NOT LIKE 'deluxe%' OR p.deluxe_approved)
      AND (lower(coalesce(p_service, '')) IN ('delivery', 'own_car') OR public.vehicle_fits(p.id, p_luggage, p_passengers)));
$function$;

CREATE OR REPLACE FUNCTION public.trip_geofence()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  r record;
  arrive_m numeric := trip_setting('arrive_radius_m', 120);
  drop_m numeric := trip_setting('dropoff_radius_m', 150);
  min_s numeric := trip_setting('min_trip_seconds', 30);
BEGIN
  IF NEW.latitude IS NULL OR NEW.longitude IS NULL THEN RETURN NULL; END IF;
  FOR r IN
    SELECT id, status, pickup_lat, pickup_lng, destination_lat, destination_lng, started_at, created_at, booking_mode, service_type, long_trip
    FROM ride_requests
    WHERE driver_id = NEW.user_id AND (status = 'in_progress' OR (status = 'accepted' AND coalesce(scheduled_time, now()) <= now() + interval '20 minutes'))
  LOOP
    IF r.status = 'accepted' AND r.pickup_lat IS NOT NULL
       AND distance_km(NEW.latitude::float8, NEW.longitude::float8, r.pickup_lat::float8, r.pickup_lng::float8) * 1000 <= arrive_m THEN
      UPDATE ride_requests SET status = 'arrived' WHERE id = r.id AND status = 'accepted';
    ELSIF r.status = 'in_progress' AND r.destination_lat IS NOT NULL
       -- The driver brings the passenger back, or stays: arriving there is not the end.
       AND coalesce(r.long_trip ->> 'back', 'one_way') = 'one_way'
       AND coalesce(r.booking_mode, '') <> 'hourly' AND coalesce(r.service_type, '') NOT LIKE 'private_driver%'
       AND coalesce(r.started_at, r.created_at) <= now() - make_interval(secs => min_s)
       AND distance_km(NEW.latitude::float8, NEW.longitude::float8, r.destination_lat::float8, r.destination_lng::float8) * 1000 <= drop_m THEN
      UPDATE ride_requests SET status = 'completed', completed_by = 'auto' WHERE id = r.id AND status = 'in_progress';
    END IF;
  END LOOP;
  RETURN NULL;
END $function$;

CREATE OR REPLACE FUNCTION public.wait_minutes(r ride_requests)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT (CASE
    WHEN r.airport_id IS NOT NULL AND r.airport_direction = 'pickup' THEN no_show_setting('airport_min', 45)
    WHEN r.service_type IN ('intercity', 'private_driver', 'own_car') OR r.service_type LIKE 'deluxe%' OR r.deluxe_details IS NOT NULL THEN no_show_setting('long_min', 15)
    WHEN r.vehicle_type = 'Moto' OR r.service_type LIKE 'moto%' THEN no_show_setting('moto_min', 5)
    WHEN r.service_type = 'coride' THEN shared_setting('free_wait_min', 3)
    ELSE no_show_setting('city_min', 10) END)::int;
$function$;

CREATE OR REPLACE FUNCTION public.protect_ride_request()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE uid uuid := auth.uid(); free text[] := ARRAY['status', 'driver_id', 'driver_name', 'cancellation_reason', 'pickup_note', 'pickup_landmark', 'arrived_at', 'started_at', 'completed_at', 'completed_by', 'busy_pct'];
BEGIN
  IF NOT public.is_client_request() OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.user_id := uid;
    NEW.driver_id := NULL;
    NEW.status := 'searching';
    NEW.promo_amount := 0;
    NEW.long_trip := NULL;
    IF NEW.payment_status IS DISTINCT FROM 'pay_on_arrival' THEN
      NEW.payment_status := 'pending';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.fare IS DISTINCT FROM OLD.fare
     OR NEW.payment_status IS DISTINCT FROM OLD.payment_status
     OR NEW.payment_method IS DISTINCT FROM OLD.payment_method
     OR NEW.hourly_rate IS DISTINCT FROM OLD.hourly_rate
     OR NEW.quote_id IS DISTINCT FROM OLD.quote_id THEN
    RAISE EXCEPTION 'PROTECTED_FIELD: fare and payment fields are set by the server'
      USING ERRCODE = '42501';
  END IF;

  -- A driver may only assign themselves to an open ride, or step off their own.
  IF NEW.driver_id IS DISTINCT FROM OLD.driver_id
     AND NOT (OLD.driver_id IS NULL AND NEW.driver_id = uid)
     AND NOT (OLD.driver_id = uid AND NEW.driver_id IS NULL) THEN
    RAISE EXCEPTION 'PROTECTED_FIELD: cannot assign another driver' USING ERRCODE = '42501';
  END IF;

  -- What was agreed stays agreed: the route, the vehicle, the time and the hours
  -- change only through their own functions. Just after booking, the app adds the
  -- exact points once.
  IF OLD.status = 'searching' AND OLD.driver_id IS NULL AND OLD.pickup_lat IS NULL THEN
    free := free || ARRAY['pickup_lat', 'pickup_lng', 'destination_lat', 'destination_lng', 'luggage_count'];
  END IF;
  IF (to_jsonb(NEW) - free) IS DISTINCT FROM (to_jsonb(OLD) - free) THEN
    RAISE EXCEPTION 'PROTECTED_FIELD: a booked trip cannot be changed this way' USING ERRCODE = '42501';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.user_id = uid AND NEW.driver_id IS DISTINCT FROM uid THEN
      -- The passenger may only cancel, and only before the trip starts.
      IF NEW.status <> 'cancelled' THEN RAISE EXCEPTION 'PROTECTED_FIELD: passengers can only cancel a ride' USING ERRCODE = '42501'; END IF;
      IF OLD.status NOT IN ('searching', 'pending', 'accepted', 'arrived') THEN RAISE EXCEPTION 'RIDE_NOT_CANCELLABLE: this trip has started or is over' USING ERRCODE = '42501'; END IF;
    ELSIF (OLD.status, NEW.status) NOT IN (('searching', 'accepted'), ('accepted', 'arrived'), ('in_progress', 'completed')) THEN
      RAISE EXCEPTION 'PROTECTED_FIELD: a trip only moves forward' USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.guard_client_fare()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE base text; floor_fare integer; rate integer; h integer; c text; e record; km numeric := 8; mins numeric := 22;
BEGIN
  IF NOT public.is_client_request() OR public.is_admin() THEN RETURN NEW; END IF;
  IF NEW.service_type = 'own_car' AND NEW.quote_id IS NULL AND coalesce(NEW.booking_mode, 'single') <> 'hourly' THEN
    RAISE EXCEPTION 'USE_QUOTE: this trip is booked with its price' USING ERRCODE = '42501';
  END IF;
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
    SELECT CASE WHEN NEW.vehicle_type ILIKE '%moto%' THEN hourly_rate_moto WHEN base = 'standard' THEN coalesce(nullif(hourly_rate_taxi, 0), hourly_rate_car) WHEN base = 'own_car' THEN coalesce(nullif(hourly_rate_driver, 0), hourly_rate_car) ELSE hourly_rate_car END INTO rate FROM countries WHERE code = c;
    NEW.requested_hours := h; NEW.approved_hours := h; NEW.hourly_rate := coalesce(nullif(rate, 0), NEW.hourly_rate);
    IF coalesce(rate, 0) > 0 THEN
      NEW.fare := greatest(coalesce(NEW.fare, 0), least(rate * 9, round(rate * h * (1 - CASE WHEN h >= 8 THEN 15 WHEN h >= 4 THEN 10 WHEN h >= 2 THEN 5 ELSE 0 END / 100.0)))::int);
    END IF;
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.admin_set_country_service(p_country text, p_service text, p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE st text := p ->> 'status'; au text := nullif(btrim(coalesce(p ->> 'authority', '')), ''); rf text := nullif(btrim(coalesce(p ->> 'reference', '')), ''); u date := nullif(p ->> 'valid_until', '')::date;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  -- Nothing opens without a trace of the agreement (test projects excepted).
  IF st = 'on' AND (au IS NULL OR rf IS NULL) AND NOT coalesce((SELECT value = 'true'::jsonb FROM app_settings WHERE key = 'demo_wallet_topups'), false) THEN RAISE EXCEPTION 'AGREEMENT_NEEDED'; END IF;
  IF st = 'on' AND u < current_date THEN RAISE EXCEPTION 'AGREEMENT_ENDED'; END IF;
  IF st = 'on' AND p_service = 'coride' AND market_value('licensed_taxis_only', upper(p_country)) IS NOT NULL THEN RAISE EXCEPTION 'TAXIS_ONLY: only licensed taxis may carry passengers here'; END IF;
  IF st = 'on' AND p_service = 'ride' AND upper(p_country) = home_country() ->> 'code' AND EXISTS (SELECT 1 FROM service_config s, market_value('min_driver_pay', upper(p_country)) m
       WHERE s.service_type = 'standard' AND m IS NOT NULL AND (s.min_fare * (100 - s.commission_rate) < (m ->> 'per_ride')::int * 100 OR s.per_km_rate * (100 - s.commission_rate) < (m ->> 'per_km')::int * 100)) THEN
    RAISE EXCEPTION 'DRIVER_PAY: the fares leave the driver less than the legal minimum'; END IF;
  -- The prices of the country are estimates until the team has checked them there.
  IF st = 'on' AND p_service IN ('ride', 'coride', 'intercity') AND EXISTS (SELECT 1 FROM trip_prices t WHERE t.country_code = upper(p_country) AND t.confirmed_at IS NULL)
     AND NOT coalesce((SELECT value = 'true'::jsonb FROM app_settings WHERE key = 'demo_wallet_topups'), false) THEN RAISE EXCEPTION 'PRICES_FIRST: check the prices of this country first'; END IF;
  UPDATE country_services SET status = st, authority = au, reference = rf, agreed_on = nullif(p ->> 'agreed_on', '')::date, valid_until = u, note = nullif(btrim(coalesce(p ->> 'note', '')), ''), updated_at = now(), updated_by = auth.uid()
    WHERE country_code = upper(p_country) AND service = p_service;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  PERFORM siem_log('admin_action', 'medium', NULL, format('Service %s in %s: %s', p_service, upper(p_country), st), jsonb_build_object('country', upper(p_country), 'service', p_service, 'status', st, 'reference', rf), 'audit', NULL, NULL);
END $function$;

CREATE OR REPLACE FUNCTION public.country_database_setup(p_code text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE cc text := upper(btrim(p_code)); home text := (SELECT value FROM internal_config WHERE key = 'home_country');
BEGIN
  IF home = cc THEN RETURN 'ready'; END IF;
  IF home IS NOT NULL THEN RAISE EXCEPTION 'THIS_DATABASE_BELONGS_TO_%', home; END IF;
  IF NOT EXISTS (SELECT 1 FROM countries WHERE code = cc) THEN RAISE EXCEPTION 'UNKNOWN_COUNTRY'; END IF;
  IF EXISTS (SELECT 1 FROM profiles) OR EXISTS (SELECT 1 FROM ride_requests WHERE user_id IS NOT NULL) THEN RAISE EXCEPTION 'DATABASE_NOT_EMPTY'; END IF;
  -- Nobody has an account yet: what is here are the samples of the first migrations.
  DELETE FROM ride_requests; DELETE FROM ride_reviews; DELETE FROM corides;
  INSERT INTO internal_config (key, value) VALUES ('home_country', cc);
  UPDATE country_cities SET status = 'planned', opened_on = NULL WHERE country_code <> cc AND status IN ('pilot', 'open');
  UPDATE countries SET is_default = false, launch_status = 'planned', launched_at = NULL WHERE code <> cc;
  UPDATE countries SET is_default = false, launch_status = 'preparing', launched_at = NULL WHERE code = cc;
  -- Decisions of Cameroonian authorities do not follow.
  IF cc <> 'CM' THEN
    DELETE FROM fare_caps WHERE country_code = 'CM';
    UPDATE app_settings SET value = value || '{"enabled": false}' WHERE key IN ('driver_tax', 'busy_pricing', 'no_show');
    UPDATE app_settings SET value = value || jsonb_build_object('authority_name', coalesce((SELECT regulator FROM countries WHERE code = cc), ''), 'authority_city', '') WHERE key = 'verification';
  END IF;
  -- Its own prices: shared seat, by the hour, airport, long trips.
  IF cc <> 'CM' THEN PERFORM apply_trip_prices(cc); END IF;
  -- No motorcycle taxis in Grenada and Barbados.
  IF cc IN ('GD', 'BB') THEN UPDATE service_config SET is_active = false WHERE service_type = 'moto'; END IF;
  -- Every service waits for its own agreement here.
  UPDATE country_services SET status = CASE WHEN service = 'moto' AND NOT (SELECT has_motos FROM countries WHERE code = country_code) THEN 'off' ELSE 'preparing' END, note = NULL;
  RETURN 'prepared';
END $function$;

REVOKE ALL ON FUNCTION public.long_setting(text, numeric), public.long_trip_price(text, numeric, numeric, text, integer, boolean), public.quote_long_trip(text, double precision, double precision, double precision, double precision, integer, text, integer, boolean),
  public.book_long_trip(uuid, text, text, double precision, double precision, double precision, double precision, text, integer, timestamptz, integer, text), public.stay_change(ride_requests, integer, boolean), public.my_long_trip(uuid),
  public.trip_stay(uuid, integer, boolean), public.ask_stay(uuid, integer, boolean), public.answer_stay(uuid, boolean), public.round_price(numeric), public.apply_trip_prices(text), public.admin_trip_prices(text), public.admin_set_trip_prices(text, jsonb, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.quote_long_trip(text, double precision, double precision, double precision, double precision, integer, text, integer, boolean),
  public.book_long_trip(uuid, text, text, double precision, double precision, double precision, double precision, text, integer, timestamptz, integer, text),
  public.trip_stay(uuid, integer, boolean), public.ask_stay(uuid, integer, boolean), public.answer_stay(uuid, boolean), public.admin_trip_prices(text), public.admin_set_trip_prices(text, jsonb, boolean) TO authenticated;
