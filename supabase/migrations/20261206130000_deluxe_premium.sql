/*
  MboaExpress Deluxe: a premium membership that unlocks chauffeured luxury
  rides (executive sedan, luxury SUV, luxury van).

  - premium_memberships + enroll_premium(): paid from the MboaExpress Wallet
    (topped up with MTN MoMo / Orange Money); renewing extends the end date.
  - Deluxe prices come from quote_trip like any ride, but only for members.
  - book_deluxe_trip(): members only, booked at least 45 minutes ahead,
    occasion, amenities, extra stops (flat fee each), chauffeur notes.
    Deluxe rides cannot be created any other way.
  - Only drivers approved for Deluxe by an admin see Deluxe requests.

  Prices live in app_settings.premium and service_config (admin editable).
  Safe to run more than once.
*/

-- ---------------------------------------------------------------------------
-- Settings and vehicle classes
-- ---------------------------------------------------------------------------
INSERT INTO public.app_settings (key, value) VALUES ('premium', jsonb_build_object(
  'monthly_price', 15000, 'yearly_price', 150000, 'stop_fee', 3000, 'min_lead_minutes', 45))
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.service_config (service_type, label, base_fare, per_km_rate, min_fare, max_passengers, allows_scheduling, allows_hourly, max_hours, commission_rate, icon_name, is_active)
VALUES
  ('deluxe_sedan', 'Executive sedan', 12000, 700, 20000, 3, true, false, 0, 20, 'car', true),
  ('deluxe_suv',   'Luxury SUV',      15000, 850, 25000, 4, true, false, 0, 20, 'car', true),
  ('deluxe_van',   'Luxury van',      18000, 950, 30000, 6, true, false, 0, 20, 'bus', true)
ON CONFLICT (service_type) DO NOTHING;

-- Allow the Deluxe service types on rides.
ALTER TABLE public.ride_requests DROP CONSTRAINT IF EXISTS ride_requests_service_type_check;
ALTER TABLE public.ride_requests ADD CONSTRAINT ride_requests_service_type_check
  CHECK (service_type = ANY (ARRAY[
    'standard', 'coride', 'moto', 'moto_pro', 'private_driver',
    'private_driver_city', 'private_driver_intercity', 'airport',
    'intercity', 'delivery', 'deluxe_sedan', 'deluxe_suv', 'deluxe_van'
  ])) NOT VALID;

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS deluxe_approved boolean NOT NULL DEFAULT false;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS deluxe_vehicle text;
ALTER TABLE public.ride_requests ADD COLUMN IF NOT EXISTS deluxe_details jsonb;

-- Drivers cannot approve themselves for Deluxe.
CREATE OR REPLACE FUNCTION public.protect_deluxe_flag() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF public.is_client_request() AND NOT public.is_admin()
     AND NEW.deluxe_approved IS DISTINCT FROM (CASE WHEN TG_OP = 'INSERT' THEN false ELSE OLD.deluxe_approved END) THEN
    NEW.deluxe_approved := CASE WHEN TG_OP = 'INSERT' THEN false ELSE OLD.deluxe_approved END;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS protect_deluxe_flag ON public.profiles;
CREATE TRIGGER protect_deluxe_flag BEFORE INSERT OR UPDATE OF deluxe_approved ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_deluxe_flag();

CREATE OR REPLACE FUNCTION public.set_deluxe_driver(p_driver uuid, p_approved boolean, p_vehicle text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  UPDATE profiles SET deluxe_approved = p_approved, deluxe_vehicle = coalesce(nullif(trim(p_vehicle), ''), deluxe_vehicle)
   WHERE id = p_driver AND role IN ('driver', 'owner');
  IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_NOT_FOUND'; END IF;
  PERFORM public.siem_log('admin_action', 'low', p_driver,
    CASE WHEN p_approved THEN 'Driver approved for Deluxe' ELSE 'Driver removed from Deluxe' END,
    jsonb_build_object('by', auth.uid()), 'audit', NULL, NULL);
END $$;
REVOKE ALL ON FUNCTION public.set_deluxe_driver(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_deluxe_driver(uuid, boolean, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- Membership
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.premium_memberships (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  plan text NOT NULL CHECK (plan IN ('monthly', 'yearly')),
  started_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  last_paid integer NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.premium_memberships ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Own membership" ON public.premium_memberships;
CREATE POLICY "Own membership" ON public.premium_memberships FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_admin());
REVOKE INSERT, UPDATE, DELETE ON public.premium_memberships FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.is_premium(p_user uuid DEFAULT auth.uid())
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM premium_memberships WHERE user_id = p_user AND expires_at > now());
$$;
GRANT EXECUTE ON FUNCTION public.is_premium(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.premium_setting(p_key text, p_default numeric)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE((SELECT (value ->> p_key)::numeric FROM app_settings WHERE key = 'premium'), p_default);
$$;
GRANT EXECUTE ON FUNCTION public.premium_setting(text, numeric) TO authenticated;

-- Pays from the wallet and starts (or extends) the membership.
CREATE OR REPLACE FUNCTION public.enroll_premium(p_plan text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  price integer;
  length interval;
  cur premium_memberships;
  new_end timestamptz;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF p_plan NOT IN ('monthly', 'yearly') THEN RAISE EXCEPTION 'INVALID_PLAN'; END IF;
  IF public.is_isolated(uid) THEN RAISE EXCEPTION 'ACCOUNT_RESTRICTED' USING ERRCODE = '42501'; END IF;
  price := CASE WHEN p_plan = 'monthly' THEN public.premium_setting('monthly_price', 15000) ELSE public.premium_setting('yearly_price', 150000) END;
  length := CASE WHEN p_plan = 'monthly' THEN interval '1 month' ELSE interval '1 year' END;

  UPDATE profiles SET wallet_balance = wallet_balance - price WHERE id = uid AND wallet_balance >= price;
  IF NOT FOUND THEN RAISE EXCEPTION 'INSUFFICIENT_WALLET_BALANCE'; END IF;
  INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description)
  VALUES (uid, 'debit', 'wallet', price, 'completed', 'premium-' || uid || '-' || extract(epoch FROM now())::bigint,
          'MboaExpress Deluxe membership (' || p_plan || ')');

  SELECT * INTO cur FROM premium_memberships WHERE user_id = uid FOR UPDATE;
  new_end := greatest(coalesce(cur.expires_at, now()), now()) + length;
  INSERT INTO premium_memberships (user_id, plan, started_at, expires_at, last_paid)
  VALUES (uid, p_plan, now(), new_end, price)
  ON CONFLICT (user_id) DO UPDATE SET plan = EXCLUDED.plan, expires_at = new_end, last_paid = price, updated_at = now(),
    started_at = CASE WHEN premium_memberships.expires_at < now() THEN now() ELSE premium_memberships.started_at END;
  RETURN jsonb_build_object('plan', p_plan, 'expires_at', new_end, 'paid', price);
END $$;
REVOKE ALL ON FUNCTION public.enroll_premium(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enroll_premium(text) TO authenticated;

-- ---------------------------------------------------------------------------
-- Prices: Deluxe quotes only for members (city and intercity)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.quote_rides(
  p_country_code text, p_distance_km numeric, p_duration_min numeric, p_passengers integer, p_is_intercity boolean DEFAULT false
) RETURNS TABLE (quote_id uuid, service_type text, total integer, capacity integer, expires_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $body$
DECLARE
  v_user uuid := auth.uid();
  v_expires timestamptz := now() + interval '10 minutes';
  v_premium boolean := public.is_premium(auth.uid());
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF p_distance_km IS NULL OR p_distance_km <= 0 OR p_distance_km > 2000 THEN RAISE EXCEPTION 'INVALID_DISTANCE'; END IF;
  IF p_duration_min IS NULL OR p_duration_min < 0 OR p_duration_min > 2880 THEN RAISE EXCEPTION 'INVALID_DURATION'; END IF;
  IF p_passengers IS NULL OR p_passengers < 1 OR p_passengers > 8 THEN RAISE EXCEPTION 'TOO_MANY_PASSENGERS'; END IF;

  RETURN QUERY
  WITH priced AS (
    SELECT sc.service_type AS st, sc.max_passengers AS cap,
           greatest(sc.min_fare, round(sc.base_fare + sc.per_km_rate * p_distance_km + sc.per_minute_rate * p_duration_min))::integer AS amount
    FROM service_config sc
    WHERE sc.is_active
      AND sc.max_passengers >= p_passengers
      AND (sc.service_type NOT LIKE 'deluxe%' OR v_premium)
      AND (CASE WHEN coalesce(p_is_intercity, false)
                THEN sc.service_type IN ('intercity', 'private_driver') OR sc.service_type LIKE 'deluxe%'
                ELSE sc.service_type <> 'intercity' END)
  ), ins AS (
    INSERT INTO ride_quotes (user_id, country_code, service_type, total, capacity, distance_km, duration_min, is_intercity, expires_at)
    SELECT v_user, upper(coalesce(p_country_code, 'CM')), st, amount, cap, p_distance_km, p_duration_min, coalesce(p_is_intercity, false), v_expires
    FROM priced
    RETURNING id, ride_quotes.service_type, ride_quotes.total, ride_quotes.capacity, ride_quotes.expires_at
  )
  SELECT ins.id, ins.service_type, ins.total, ins.capacity, ins.expires_at FROM ins;
END $body$;
DO $$
DECLARE f regprocedure;
BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'quote_rides'
  LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f); END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- Booking (the only way to create a Deluxe ride)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_deluxe_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.service_type LIKE 'deluxe%' AND NOT public.is_admin()
     AND coalesce(current_setting('mboa.deluxe_booking', true), '') <> 'on' THEN
    RAISE EXCEPTION 'USE_DELUXE_BOOKING: Deluxe rides are booked with book_deluxe_trip' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_deluxe_insert ON public.ride_requests;
CREATE TRIGGER guard_deluxe_insert BEFORE INSERT ON public.ride_requests
  FOR EACH ROW EXECUTE FUNCTION public.guard_deluxe_insert();

CREATE OR REPLACE FUNCTION public.book_deluxe_trip(
  p_quote_id uuid,
  p_pickup text, p_destination text,
  p_pickup_lat double precision, p_pickup_lng double precision,
  p_dest_lat double precision, p_dest_lng double precision,
  p_payment_method text,
  p_scheduled_time timestamptz,
  p_passengers integer DEFAULT 1,
  p_luggage integer DEFAULT 0,
  p_occasion text DEFAULT 'other',
  p_amenities text[] DEFAULT '{}',
  p_sign_name text DEFAULT NULL,
  p_stops text[] DEFAULT '{}',
  p_notes text DEFAULT NULL,
  p_flight_number text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  q ride_quotes; est record; ride uuid;
  lead_min int := public.premium_setting('min_lead_minutes', 45);
  stop_fee int := public.premium_setting('stop_fee', 3000);
  stops text[] := ARRAY(SELECT left(trim(s), 200) FROM unnest(coalesce(p_stops, '{}')) s WHERE trim(s) <> '' LIMIT 3);
  allowed_amenities constant text[] := ARRAY['water', 'chargers', 'wifi', 'quiet', 'child_seat', 'meet_greet', 'umbrella'];
  flight text := public.normalise_flight_number(p_flight_number);
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF NOT public.is_premium(auth.uid()) THEN RAISE EXCEPTION 'PREMIUM_REQUIRED: join MboaExpress Deluxe to book' USING ERRCODE = '42501'; END IF;
  SELECT * INTO q FROM ride_quotes WHERE id = p_quote_id AND user_id = auth.uid();
  IF NOT FOUND OR q.service_type NOT LIKE 'deluxe%' THEN RAISE EXCEPTION 'WRONG_QUOTE'; END IF;
  IF p_scheduled_time IS NULL OR p_scheduled_time < now() + make_interval(mins => lead_min) OR p_scheduled_time > now() + interval '90 days' THEN
    RAISE EXCEPTION 'BOOK_AHEAD: Deluxe rides are booked at least % minutes ahead', lead_min;
  END IF;
  IF p_occasion NOT IN ('airport', 'business', 'wedding', 'event', 'tour', 'other') THEN RAISE EXCEPTION 'INVALID_OCCASION'; END IF;
  IF EXISTS (SELECT 1 FROM unnest(coalesce(p_amenities, '{}')) a WHERE a <> ALL (allowed_amenities)) THEN RAISE EXCEPTION 'INVALID_AMENITY'; END IF;
  IF coalesce(p_luggage, 0) NOT BETWEEN 0 AND 12 THEN RAISE EXCEPTION 'INVALID_LUGGAGE'; END IF;
  IF flight = 'INVALID' THEN RAISE EXCEPTION 'INVALID_FLIGHT_NUMBER'; END IF;
  SELECT * INTO est FROM trip_estimate(p_pickup_lat, p_pickup_lng, p_dest_lat, p_dest_lng);
  IF abs(est.distance_km - q.distance_km) > 1 THEN RAISE EXCEPTION 'QUOTE_MISMATCH'; END IF;

  PERFORM set_config('mboa.deluxe_booking', 'on', true);
  ride := public.book_ride_from_quote(p_quote_id, p_pickup, p_destination, p_payment_method, coalesce(p_passengers, 1),
                                      p_scheduled_time, NULL, nullif(left(trim(coalesce(p_notes, '')), 500), ''), NULL, NULL, NULL, false);
  PERFORM set_config('mboa.deluxe_booking', '', true);

  UPDATE ride_requests SET
    fare = fare + stop_fee * coalesce(array_length(stops, 1), 0),
    luggage_count = coalesce(p_luggage, 0),
    flight_number = flight,
    pickup_lat = p_pickup_lat, pickup_lng = p_pickup_lng, destination_lat = p_dest_lat, destination_lng = p_dest_lng,
    deluxe_details = jsonb_build_object(
      'occasion', p_occasion,
      'amenities', to_jsonb(coalesce(p_amenities, '{}')),
      'sign_name', nullif(left(trim(coalesce(p_sign_name, '')), 60), ''),
      'stops', to_jsonb(stops),
      'stop_fee', stop_fee)
  WHERE id = ride;
  RETURN ride;
END $$;
REVOKE ALL ON FUNCTION public.book_deluxe_trip(uuid, text, text, double precision, double precision, double precision, double precision, text, timestamptz, integer, integer, text, text[], text, text[], text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.book_deluxe_trip(uuid, text, text, double precision, double precision, double precision, double precision, text, timestamptz, integer, integer, text, text[], text, text[], text, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- Dispatch: Deluxe requests go only to Deluxe-approved car drivers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.driver_can_take(
  p_service text, p_vehicle text, p_delivery_vehicle text, p_moto_pro boolean
) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM profiles p
    WHERE p.id = auth.uid()
      AND p.role IN ('driver', 'owner')
      AND p.provider_status IN ('approved', 'active')
      AND vehicle_kind(p.vehicle_type) IS NOT NULL
      AND vehicle_kind(p.vehicle_type) =
          CASE WHEN ride_needs_moto(p_service, p_vehicle, p_delivery_vehicle, p_moto_pro) THEN 'moto' ELSE 'car' END
      AND (coalesce(p_service, '') NOT LIKE 'deluxe%' OR p.deluxe_approved)
  );
$$;
