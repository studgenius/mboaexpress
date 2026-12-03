/*
  Objects the web app uses that no committed migration creates.

  The live Supabase project was changed outside these migration files (Bolt
  edits). This migration recreates what the code needs so a fresh project
  works, WITHOUT overwriting anything that already exists:
    - tables and columns: CREATE ... IF NOT EXISTS / ADD COLUMN IF NOT EXISTS
    - quote_rides, book_ride_from_quote, cancel_ride: created only if no
      function of that name exists yet
  The wallet functions are handled in 20261203110000_security_hardening.sql,
  which deliberately replaces them.

  Before applying to the LIVE project, export its schema and compare
  (supabase db dump --schema public), especially the three functions above.
*/

BEGIN;

-- ---------------------------------------------------------------------------
-- Columns the code reads/writes
-- ---------------------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS wallet_balance integer NOT NULL DEFAULT 0;

ALTER TABLE public.ride_requests
  ADD COLUMN IF NOT EXISTS payment_status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS pickup_landmark text,
  ADD COLUMN IF NOT EXISTS pickup_note text,
  ADD COLUMN IF NOT EXISTS cash_change_for integer,
  ADD COLUMN IF NOT EXISTS cancellation_reason text,
  ADD COLUMN IF NOT EXISTS quote_id uuid;

-- The app books 'private_driver_city' / 'private_driver_intercity', which the
-- committed CHECK rejects. Widen it only if it does not already allow them.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.ride_requests'::regclass
      AND conname = 'ride_requests_service_type_check'
      AND pg_get_constraintdef(oid) LIKE '%private_driver_city%'
  ) THEN
    ALTER TABLE public.ride_requests DROP CONSTRAINT IF EXISTS ride_requests_service_type_check;
    ALTER TABLE public.ride_requests ADD CONSTRAINT ride_requests_service_type_check
      CHECK (service_type = ANY (ARRAY[
        'standard', 'coride', 'moto', 'moto_pro', 'private_driver',
        'private_driver_city', 'private_driver_intercity', 'airport',
        'intercity', 'delivery'
      ])) NOT VALID;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- countries: per-market configuration (currency, payment methods, fares)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.countries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  dial_code text NOT NULL DEFAULT '',
  currency_code text NOT NULL,
  currency_symbol text NOT NULL DEFAULT '',
  currency_locale text NOT NULL DEFAULT 'fr-FR',
  payment_methods text[] NOT NULL DEFAULT '{}',
  primary_language text NOT NULL DEFAULT 'fr',
  languages text[] NOT NULL DEFAULT '{fr,en}',
  flag_emoji text,
  base_fare_car integer NOT NULL DEFAULT 0,
  base_fare_moto integer NOT NULL DEFAULT 0,
  base_fare_moto_pro integer NOT NULL DEFAULT 0,
  base_fare_private_driver integer NOT NULL DEFAULT 0,
  base_fare_airport integer NOT NULL DEFAULT 0,
  per_km_car integer NOT NULL DEFAULT 0,
  per_km_moto integer NOT NULL DEFAULT 0,
  per_km_private_driver integer NOT NULL DEFAULT 0,
  per_km_airport integer NOT NULL DEFAULT 0,
  hourly_rate_moto integer NOT NULL DEFAULT 0,
  hourly_rate_car integer NOT NULL DEFAULT 0,
  daily_rate integer NOT NULL DEFAULT 0,
  commission_rate numeric NOT NULL DEFAULT 15,
  is_active boolean NOT NULL DEFAULT true,
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.countries ENABLE ROW LEVEL SECURITY;

-- Same values as DEFAULT_CONFIG in web/src/lib/country-config.tsx.
INSERT INTO public.countries (
  code, name, dial_code, currency_code, currency_symbol, currency_locale,
  payment_methods, primary_language, languages, flag_emoji,
  base_fare_car, base_fare_moto, base_fare_moto_pro, base_fare_private_driver,
  base_fare_airport, per_km_car, per_km_moto, per_km_private_driver,
  per_km_airport, hourly_rate_moto, hourly_rate_car, daily_rate,
  commission_rate, is_active, is_default
) VALUES (
  'CM', 'Cameroon', '+237', 'XAF', 'FCFA', 'fr-FR',
  '{MTN MoMo,Orange Money,Cash}', 'fr', '{fr,en}', '🇨🇲',
  2000, 2400, 3500, 7000, 8000, 150, 200, 500, 400, 2500, 7000, 50000,
  15, true, true
) ON CONFLICT (code) DO NOTHING;

-- ---------------------------------------------------------------------------
-- cameroonian_locations: landmarks for address autocomplete
-- (coordinates left empty on purpose: fill from a verified source)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cameroonian_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  city text NOT NULL,
  region text NOT NULL DEFAULT '',
  latitude double precision,
  longitude double precision,
  category text NOT NULL DEFAULT 'landmark',
  is_popular boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (name, city)
);
ALTER TABLE public.cameroonian_locations ENABLE ROW LEVEL SECURITY;

INSERT INTO public.cameroonian_locations (name, city, region, category, is_popular) VALUES
  ('Aéroport International de Douala', 'Douala', 'Littoral', 'airport', true),
  ('Akwa', 'Douala', 'Littoral', 'neighbourhood', true),
  ('Bonanjo', 'Douala', 'Littoral', 'neighbourhood', true),
  ('Bonapriso', 'Douala', 'Littoral', 'neighbourhood', true),
  ('Marché Central', 'Douala', 'Littoral', 'market', true),
  ('Rond-point Deïdo', 'Douala', 'Littoral', 'landmark', true),
  ('Aéroport International de Yaoundé-Nsimalen', 'Yaoundé', 'Centre', 'airport', true),
  ('Poste Centrale', 'Yaoundé', 'Centre', 'landmark', true),
  ('Bastos', 'Yaoundé', 'Centre', 'neighbourhood', true),
  ('Mvog-Mbi', 'Yaoundé', 'Centre', 'neighbourhood', true),
  ('Carrefour Warda', 'Yaoundé', 'Centre', 'landmark', true),
  ('Marché Mokolo', 'Yaoundé', 'Centre', 'market', true)
ON CONFLICT (name, city) DO NOTHING;

-- ---------------------------------------------------------------------------
-- saved_places: a user's home / work / favourite addresses
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.saved_places (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  label text NOT NULL,
  address text NOT NULL,
  landmark text,
  note text,
  type text NOT NULL DEFAULT 'other' CHECK (type IN ('home', 'work', 'other')),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.saved_places ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS saved_places_user_id_idx ON public.saved_places (user_id);

-- ---------------------------------------------------------------------------
-- wallet_transactions: ledger behind profiles.wallet_balance.
-- Written only by SECURITY DEFINER functions, never directly by clients.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.wallet_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  direction text NOT NULL CHECK (direction IN ('credit', 'debit')),
  method text NOT NULL DEFAULT '',
  amount integer NOT NULL CHECK (amount > 0),
  status text NOT NULL DEFAULT 'completed' CHECK (status IN ('pending', 'completed', 'failed')),
  reference text UNIQUE,
  description text,
  ride_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.wallet_transactions ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS wallet_transactions_user_idx
  ON public.wallet_transactions (user_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- ride_quotes: server-priced, short-lived quotes (quote_rides ->
-- book_ride_from_quote), so the client cannot choose its own fare.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ride_quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  country_code text NOT NULL,
  service_type text NOT NULL,
  total integer NOT NULL CHECK (total > 0),
  capacity integer NOT NULL,
  distance_km numeric NOT NULL,
  duration_min numeric NOT NULL,
  is_intercity boolean NOT NULL DEFAULT false,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.ride_quotes ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- app_settings: server-side switches (e.g. demo wallet top-ups)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.app_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
INSERT INTO public.app_settings (key, value)
VALUES ('demo_wallet_topups', 'false'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Ride functions (created only when missing)
-- ---------------------------------------------------------------------------
DO $do$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'quote_rides'
                 AND pronamespace = 'public'::regnamespace) THEN
    EXECUTE $fn$
    CREATE FUNCTION public.quote_rides(
      p_country_code text,
      p_distance_km numeric,
      p_duration_min numeric,
      p_passengers integer,
      p_is_intercity boolean DEFAULT false
    ) RETURNS TABLE (quote_id uuid, service_type text, total integer, capacity integer, expires_at timestamptz)
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $body$
    DECLARE
      v_user uuid := auth.uid();
      v_expires timestamptz := now() + interval '10 minutes';
    BEGIN
      IF v_user IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
      IF p_distance_km IS NULL OR p_distance_km <= 0 OR p_distance_km > 2000 THEN RAISE EXCEPTION 'INVALID_DISTANCE'; END IF;
      IF p_duration_min IS NULL OR p_duration_min < 0 OR p_duration_min > 2880 THEN RAISE EXCEPTION 'INVALID_DURATION'; END IF;
      IF p_passengers IS NULL OR p_passengers < 1 OR p_passengers > 8 THEN RAISE EXCEPTION 'TOO_MANY_PASSENGERS'; END IF;

      RETURN QUERY
      WITH priced AS (
        SELECT sc.service_type AS st, sc.max_passengers AS cap,
               greatest(sc.min_fare,
                        round(sc.base_fare + sc.per_km_rate * p_distance_km
                              + sc.per_minute_rate * p_duration_min))::integer AS amount
        FROM service_config sc
        WHERE sc.is_active
          AND sc.max_passengers >= p_passengers
          AND (CASE WHEN coalesce(p_is_intercity, false)
                    THEN sc.service_type IN ('intercity', 'private_driver')
                    ELSE sc.service_type <> 'intercity' END)
      ), ins AS (
        INSERT INTO ride_quotes (user_id, country_code, service_type, total, capacity,
                                 distance_km, duration_min, is_intercity, expires_at)
        SELECT v_user, upper(coalesce(p_country_code, 'CM')), st, amount, cap,
               p_distance_km, p_duration_min, coalesce(p_is_intercity, false), v_expires
        FROM priced
        RETURNING id, ride_quotes.service_type, ride_quotes.total, ride_quotes.capacity, ride_quotes.expires_at
      )
      SELECT ins.id, ins.service_type, ins.total, ins.capacity, ins.expires_at FROM ins;
    END $body$;
    $fn$;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'book_ride_from_quote'
                 AND pronamespace = 'public'::regnamespace) THEN
    EXECUTE $fn$
    CREATE FUNCTION public.book_ride_from_quote(
      p_quote_id uuid,
      p_pickup text,
      p_destination text,
      p_payment_method text,
      p_passenger_count integer DEFAULT 1,
      p_scheduled_time timestamptz DEFAULT NULL,
      p_pickup_landmark text DEFAULT NULL,
      p_pickup_note text DEFAULT NULL,
      p_cash_change_for integer DEFAULT NULL,
      p_driver_service_option text DEFAULT NULL,
      p_private_driver_scope text DEFAULT NULL,
      p_moto_pro boolean DEFAULT false
    ) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $body$
    DECLARE
      v_user uuid := auth.uid();
      v_quote ride_quotes%ROWTYPE;
      v_ride uuid;
      v_wallet boolean := p_payment_method ILIKE '%wallet%';
      v_cash boolean := p_payment_method ILIKE '%cash%';
    BEGIN
      IF v_user IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
      IF coalesce(trim(p_pickup), '') = '' OR coalesce(trim(p_destination), '') = '' THEN
        RAISE EXCEPTION 'MISSING_ADDRESS';
      END IF;

      SELECT * INTO v_quote FROM ride_quotes
      WHERE id = p_quote_id AND user_id = v_user FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'QUOTE_NOT_FOUND'; END IF;
      IF v_quote.used_at IS NOT NULL THEN RAISE EXCEPTION 'QUOTE_ALREADY_USED'; END IF;
      IF v_quote.expires_at < now() THEN RAISE EXCEPTION 'QUOTE_EXPIRED'; END IF;
      IF coalesce(p_passenger_count, 1) > v_quote.capacity THEN RAISE EXCEPTION 'TOO_MANY_PASSENGERS'; END IF;

      INSERT INTO ride_requests (
        pickup, destination, vehicle_type, payment_method, fare, status, user_id,
        service_type, payment_status, booking_mode, passenger_count, scheduled_time,
        pickup_landmark, pickup_note, cash_change_for, driver_service_option,
        private_driver_scope, moto_pro, quote_id
      ) VALUES (
        trim(p_pickup), trim(p_destination), v_quote.service_type, p_payment_method,
        v_quote.total, 'searching', v_user, v_quote.service_type,
        CASE WHEN v_cash THEN 'pay_on_arrival' ELSE 'pending' END, 'single',
        coalesce(p_passenger_count, 1), p_scheduled_time, p_pickup_landmark,
        p_pickup_note, CASE WHEN v_cash THEN p_cash_change_for END,
        p_driver_service_option, p_private_driver_scope, coalesce(p_moto_pro, false),
        v_quote.id
      ) RETURNING id INTO v_ride;

      UPDATE ride_quotes SET used_at = now() WHERE id = v_quote.id;

      IF v_wallet THEN
        -- Raises INSUFFICIENT_WALLET_BALANCE and rolls everything back.
        PERFORM public.wallet_charge_ride(v_user, v_ride, v_quote.total,
          'Ride: ' || trim(p_pickup) || ' → ' || trim(p_destination));
      END IF;

      RETURN v_ride;
    END $body$;
    $fn$;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'cancel_ride'
                 AND pronamespace = 'public'::regnamespace) THEN
    EXECUTE $fn$
    CREATE FUNCTION public.cancel_ride(p_ride_id uuid, p_reason text DEFAULT NULL)
    RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $body$
    DECLARE
      v_user uuid := auth.uid();
      v_ride ride_requests%ROWTYPE;
    BEGIN
      IF v_user IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;

      SELECT * INTO v_ride FROM ride_requests WHERE id = p_ride_id AND user_id = v_user FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'RIDE_NOT_FOUND'; END IF;
      IF v_ride.status NOT IN ('searching', 'pending', 'accepted') THEN
        RAISE EXCEPTION 'RIDE_NOT_CANCELLABLE';
      END IF;

      UPDATE ride_requests
      SET status = 'cancelled', cancellation_reason = left(p_reason, 500)
      WHERE id = p_ride_id;

      -- Give wallet payments back.
      IF v_ride.payment_status = 'paid' AND v_ride.payment_method ILIKE '%wallet%' THEN
        PERFORM public.wallet_refund_ride(v_user, p_ride_id);
      END IF;
    END $body$;
    $fn$;
  END IF;
END $do$;

COMMIT;
