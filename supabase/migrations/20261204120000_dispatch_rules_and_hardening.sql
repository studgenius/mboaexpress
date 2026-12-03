/*
  Dispatch rules and fixes found while testing.

  1. Earnings: drivers could insert, edit and delete their own earnings rows.
     Now only the server writes them, once per ride, when the trip is
     completed, net of the service's commission.
  2. Vehicle matching: a moto request is offered only to drivers whose
     registered vehicle is a motorcycle, and car requests only to car drivers.
     A driver with no registered vehicle, or not yet approved, sees no open
     requests and cannot claim one.
  3. Airport trips with luggage cannot use a moto; a moto carries one passenger.
  4. Profiles (names, phone numbers) are visible only to the person, admins,
     and the other party of a shared ride. A public driver list exposes only
     name, rating, trip count and vehicle type.
*/

BEGIN;

-- ---------------------------------------------------------------------------
-- Vehicle helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ride_needs_moto(
  p_service text, p_vehicle text, p_delivery_vehicle text, p_moto_pro boolean
) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT lower(coalesce(p_service, '')) IN ('moto', 'moto_pro')
      OR lower(coalesce(p_vehicle, '')) LIKE 'moto%'
      OR (lower(coalesce(p_service, '')) = 'delivery' AND lower(coalesce(p_delivery_vehicle, '')) = 'moto')
      OR coalesce(p_moto_pro, false);
$$;

-- 'moto', 'car', or NULL when the driver has not registered a vehicle.
CREATE OR REPLACE FUNCTION public.vehicle_kind(p_vehicle_type text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN coalesce(trim(p_vehicle_type), '') = '' THEN NULL
    WHEN lower(p_vehicle_type) ~ '(moto|bike|motorcycle|scooter)' THEN 'moto'
    ELSE 'car'
  END;
$$;

-- Can the signed-in driver take a ride with these characteristics?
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
  );
$$;

DROP POLICY IF EXISTS "Participants and drivers can view ride requests" ON public.ride_requests;
CREATE POLICY "Participants and drivers can view ride requests" ON public.ride_requests
  FOR SELECT TO authenticated USING (
    user_id = auth.uid()
    OR driver_id = auth.uid()
    OR public.is_admin()
    OR (status = 'searching' AND driver_id IS NULL
        AND public.driver_can_take(service_type, vehicle_type, delivery_vehicle, moto_pro))
  );

DROP POLICY IF EXISTS "Drivers can claim open ride requests" ON public.ride_requests;
CREATE POLICY "Drivers can claim open ride requests" ON public.ride_requests
  FOR UPDATE TO authenticated
  USING (status = 'searching' AND driver_id IS NULL
         AND public.driver_can_take(service_type, vehicle_type, delivery_vehicle, moto_pro))
  WITH CHECK (driver_id = auth.uid());

-- ---------------------------------------------------------------------------
-- Luggage and moto rules (for every writer, server functions included)
-- ---------------------------------------------------------------------------
ALTER TABLE public.ride_requests
  ADD COLUMN IF NOT EXISTS luggage_count integer NOT NULL DEFAULT 0;
-- The original default ('Moto') silently turned rides without a stated
-- vehicle into moto rides; every booking path sets it explicitly anyway.
ALTER TABLE public.ride_requests ALTER COLUMN vehicle_type SET DEFAULT 'Car';
DO $$ BEGIN
  ALTER TABLE public.ride_requests ADD CONSTRAINT ride_requests_luggage_count_check
    CHECK (luggage_count BETWEEN 0 AND 10);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE OR REPLACE FUNCTION public.check_ride_vehicle_rules() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF ride_needs_moto(NEW.service_type, NEW.vehicle_type, NEW.delivery_vehicle, NEW.moto_pro) THEN
    IF NEW.service_type = 'airport' AND coalesce(NEW.luggage_count, 0) > 0 THEN
      RAISE EXCEPTION 'MOTO_NOT_ALLOWED_WITH_LUGGAGE: choose a car for airport trips with luggage';
    END IF;
    IF coalesce(NEW.passenger_count, 1) > 1 THEN
      RAISE EXCEPTION 'MOTO_ONE_PASSENGER: a moto carries one passenger';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS check_ride_vehicle_rules ON public.ride_requests;
CREATE TRIGGER check_ride_vehicle_rules
  BEFORE INSERT OR UPDATE OF service_type, vehicle_type, delivery_vehicle, moto_pro, luggage_count, passenger_count
  ON public.ride_requests FOR EACH ROW EXECUTE FUNCTION public.check_ride_vehicle_rules();

-- ---------------------------------------------------------------------------
-- Earnings: written by the server on completion only
-- ---------------------------------------------------------------------------
ALTER TABLE public.driver_earnings ADD COLUMN IF NOT EXISTS ride_id uuid;
CREATE UNIQUE INDEX IF NOT EXISTS driver_earnings_ride_id_key
  ON public.driver_earnings (ride_id) WHERE ride_id IS NOT NULL;

DROP POLICY IF EXISTS "Drivers can insert own earnings" ON public.driver_earnings;
DROP POLICY IF EXISTS "Drivers can update own earnings" ON public.driver_earnings;
DROP POLICY IF EXISTS "Drivers can delete own earnings" ON public.driver_earnings;
DROP POLICY IF EXISTS "Admins can view earnings" ON public.driver_earnings;
CREATE POLICY "Admins can view earnings" ON public.driver_earnings
  FOR SELECT TO authenticated USING (public.is_admin());

CREATE OR REPLACE FUNCTION public.record_driver_earning() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  rate numeric;
  base_service text := CASE WHEN NEW.service_type LIKE 'private_driver%' THEN 'private_driver' ELSE NEW.service_type END;
BEGIN
  IF NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed' AND NEW.driver_id IS NOT NULL THEN
    SELECT commission_rate INTO rate FROM service_config WHERE service_type = base_service;
    INSERT INTO driver_earnings (driver_id, amount, payment_method, description, ride_id)
    VALUES (NEW.driver_id,
            round(coalesce(NEW.fare, 0) * (100 - coalesce(rate, 15)) / 100)::integer,
            NEW.payment_method,
            left(NEW.pickup || ' → ' || NEW.destination, 300),
            NEW.id)
    ON CONFLICT (ride_id) WHERE ride_id IS NOT NULL DO NOTHING;
    UPDATE profiles SET total_trips = total_trips + 1 WHERE id = NEW.driver_id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS record_driver_earning ON public.ride_requests;
CREATE TRIGGER record_driver_earning
  AFTER UPDATE OF status ON public.ride_requests
  FOR EACH ROW EXECUTE FUNCTION public.record_driver_earning();

-- Only the assigned driver can complete a ride, and only once it was accepted.
CREATE OR REPLACE FUNCTION public.check_ride_completion() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF public.is_client_request() AND NOT public.is_admin()
     AND NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed' THEN
    IF NEW.driver_id IS DISTINCT FROM auth.uid() OR OLD.status NOT IN ('accepted', 'in_progress', 'arrived') THEN
      RAISE EXCEPTION 'NOT_ALLOWED: only the assigned driver can complete an accepted ride' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS check_ride_completion ON public.ride_requests;
CREATE TRIGGER check_ride_completion
  BEFORE UPDATE OF status ON public.ride_requests
  FOR EACH ROW EXECUTE FUNCTION public.check_ride_completion();

-- ---------------------------------------------------------------------------
-- Profiles: self, admins, trip partners; public driver list without contacts
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_trip_partner(p_profile uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM ride_requests r
    WHERE (r.user_id = auth.uid() AND r.driver_id = p_profile)
       OR (r.driver_id = auth.uid() AND r.user_id = p_profile)
  );
$$;

DROP POLICY IF EXISTS "Authenticated can view profiles" ON public.profiles;
DROP POLICY IF EXISTS "Profiles visible to self, admins and trip partners" ON public.profiles;
CREATE POLICY "Profiles visible to self, admins and trip partners" ON public.profiles
  FOR SELECT TO authenticated USING (id = auth.uid() OR public.is_admin() OR public.is_trip_partner(id));

-- Runs with the owner's rights (not the caller's), so it only ever shows
-- these columns of approved drivers.
CREATE OR REPLACE VIEW public.public_driver_profiles AS
  SELECT id, full_name, rating, total_trips, vehicle_type
  FROM public.profiles
  WHERE role = 'driver' AND provider_status IN ('approved', 'active');
REVOKE ALL ON public.public_driver_profiles FROM PUBLIC, anon;
GRANT SELECT ON public.public_driver_profiles TO authenticated;

REVOKE ALL ON FUNCTION public.driver_can_take(text, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_can_take(text, text, text, boolean) TO authenticated;
REVOKE ALL ON FUNCTION public.is_trip_partner(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_trip_partner(uuid) TO authenticated;

COMMIT;
