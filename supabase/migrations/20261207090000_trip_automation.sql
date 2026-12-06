-- Trip automation, calls and trip sharing.
--
-- 1. Arrival at the pickup: when the driver's shared position comes within
--    ~120 m of the pickup (or the driver taps "I'm here"), the ride becomes
--    'arrived' and an automatic "I'm here" message goes into the trip chat.
-- 2. Arrival at the destination: when an in-progress trip comes within
--    ~150 m of the destination (at least 30 s after it started), the ride is
--    completed automatically (completed_by = 'auto'). Earnings are recorded by
--    the existing trigger. Hourly / private-driver bookings are never
--    auto-completed.
-- 3. Cash: the driver confirms the cash was received (confirm_cash_payment).
-- 4. Calls: call_context() gives the other person's number to the two people
--    on an active trip; the call-bridge function uses it to place a masked
--    call when a voice provider is configured.
-- 5. Sharing: the passenger creates a link (create_trip_share) that anyone can
--    open (shared_trip, also for anon) to follow the trip until shortly after
--    it ends. No phone numbers are shared.

ALTER TABLE public.ride_requests ADD COLUMN IF NOT EXISTS arrived_at timestamptz;
ALTER TABLE public.ride_requests ADD COLUMN IF NOT EXISTS started_at timestamptz;
ALTER TABLE public.ride_requests ADD COLUMN IF NOT EXISTS completed_at timestamptz;
ALTER TABLE public.ride_requests ADD COLUMN IF NOT EXISTS completed_by text;
ALTER TABLE public.ride_requests DROP CONSTRAINT IF EXISTS ride_requests_completed_by_check;
ALTER TABLE public.ride_requests ADD CONSTRAINT ride_requests_completed_by_check
  CHECK (completed_by IS NULL OR completed_by IN ('driver', 'auto', 'admin'));

INSERT INTO public.app_settings (key, value)
VALUES ('trip_automation', '{"arrive_radius_m": 120, "dropoff_radius_m": 150, "min_trip_seconds": 30, "share_hours": 12}'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.trip_setting(p_key text, p_default numeric)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT (value ->> p_key)::numeric FROM app_settings WHERE key = 'trip_automation'), p_default);
$$;
REVOKE ALL ON FUNCTION public.trip_setting(text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.trip_setting(text, numeric) TO authenticated;

-- Timestamps for each step (the client cannot set them).
CREATE OR REPLACE FUNCTION public.stamp_ride_status() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status = 'arrived' THEN NEW.arrived_at := now(); END IF;
    IF NEW.status = 'in_progress' THEN NEW.started_at := now(); END IF;
    IF NEW.status = 'completed' THEN
      NEW.completed_at := now();
      NEW.completed_by := CASE WHEN NEW.completed_by = 'auto' AND NOT public.is_client_request() THEN 'auto'
                               WHEN public.is_admin() AND NEW.driver_id IS DISTINCT FROM auth.uid() THEN 'admin'
                               ELSE 'driver' END;
    END IF;
  ELSIF TG_OP = 'UPDATE' AND public.is_client_request() THEN
    NEW.arrived_at := OLD.arrived_at; NEW.started_at := OLD.started_at;
    NEW.completed_at := OLD.completed_at; NEW.completed_by := OLD.completed_by;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS stamp_ride_status ON public.ride_requests;
CREATE TRIGGER stamp_ride_status BEFORE UPDATE ON public.ride_requests
  FOR EACH ROW EXECUTE FUNCTION public.stamp_ride_status();

-- Automatic chat messages, sent in the driver's name, for both the automatic
-- and the manual paths.
CREATE OR REPLACE FUNCTION public.ride_status_messages() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v text; first text;
BEGIN
  IF NEW.driver_id IS NULL OR NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NULL; END IF;
  SELECT nullif(trim(concat_ws(' ', coalesce(p.deluxe_vehicle, p.vehicle_type), p.vehicle_plate)), ''),
         split_part(coalesce(p.full_name, 'Your driver'), ' ', 1)
    INTO v, first FROM profiles p WHERE p.id = NEW.driver_id;
  IF NEW.status = 'arrived' THEN
    INSERT INTO ride_messages (ride_id, sender_id, sender_role, body)
    VALUES (NEW.id, NEW.driver_id, 'driver',
            left(format('[Automatic] I''m here at the pickup (%s).%s Check the plate, then give me your trip PIN.',
                        split_part(NEW.pickup, ',', 1), CASE WHEN v IS NULL THEN '' ELSE ' Look for ' || v || '.' END), 500));
  ELSIF NEW.status = 'completed' THEN
    INSERT INTO ride_messages (ride_id, sender_id, sender_role, body)
    VALUES (NEW.id, NEW.driver_id, 'driver',
            left(format('[Automatic] We have arrived at %s. Thank you for riding with %s. Please check you have all your belongings.',
                        split_part(NEW.destination, ',', 1), coalesce(first, 'us')), 500));
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS ride_status_messages ON public.ride_requests;
CREATE TRIGGER ride_status_messages AFTER UPDATE OF status ON public.ride_requests
  FOR EACH ROW EXECUTE FUNCTION public.ride_status_messages();

-- Geofence: runs whenever a driver's position is saved.
CREATE OR REPLACE FUNCTION public.trip_geofence() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r record;
  arrive_m numeric := trip_setting('arrive_radius_m', 120);
  drop_m numeric := trip_setting('dropoff_radius_m', 150);
  min_s numeric := trip_setting('min_trip_seconds', 30);
BEGIN
  IF NEW.latitude IS NULL OR NEW.longitude IS NULL THEN RETURN NULL; END IF;
  FOR r IN
    SELECT id, status, pickup_lat, pickup_lng, destination_lat, destination_lng, started_at, created_at, booking_mode, service_type
    FROM ride_requests
    WHERE driver_id = NEW.user_id AND status IN ('accepted', 'in_progress')
  LOOP
    IF r.status = 'accepted' AND r.pickup_lat IS NOT NULL
       AND distance_km(NEW.latitude::float8, NEW.longitude::float8, r.pickup_lat::float8, r.pickup_lng::float8) * 1000 <= arrive_m THEN
      UPDATE ride_requests SET status = 'arrived' WHERE id = r.id AND status = 'accepted';
    ELSIF r.status = 'in_progress' AND r.destination_lat IS NOT NULL
       AND coalesce(r.booking_mode, '') <> 'hourly' AND coalesce(r.service_type, '') NOT LIKE 'private_driver%'
       AND coalesce(r.started_at, r.created_at) <= now() - make_interval(secs => min_s)
       AND distance_km(NEW.latitude::float8, NEW.longitude::float8, r.destination_lat::float8, r.destination_lng::float8) * 1000 <= drop_m THEN
      UPDATE ride_requests SET status = 'completed', completed_by = 'auto' WHERE id = r.id AND status = 'in_progress';
    END IF;
  END LOOP;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trip_geofence ON public.user_locations;
CREATE TRIGGER trip_geofence AFTER INSERT OR UPDATE OF latitude, longitude ON public.user_locations
  FOR EACH ROW EXECUTE FUNCTION public.trip_geofence();

-- "I'm here" button, for when GPS is poor.
CREATE OR REPLACE FUNCTION public.driver_arrived(p_ride uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE ride_requests SET status = 'arrived'
  WHERE id = p_ride AND driver_id = auth.uid() AND status = 'accepted';
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.driver_arrived(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_arrived(uuid) TO authenticated;

-- The driver confirms the passenger paid in cash.
CREATE OR REPLACE FUNCTION public.confirm_cash_payment(p_ride uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE ride_requests SET payment_status = 'paid'
  WHERE id = p_ride AND driver_id = auth.uid() AND status = 'completed'
    AND payment_method ILIKE 'cash%' AND payment_status IN ('pay_on_arrival', 'pending');
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.confirm_cash_payment(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_cash_payment(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- Calls
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.call_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL REFERENCES public.ride_requests(id) ON DELETE CASCADE,
  caller_id uuid NOT NULL,
  callee_phone text NOT NULL,
  provider text NOT NULL,
  status text NOT NULL DEFAULT 'started',
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.call_sessions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins read call sessions" ON public.call_sessions;
CREATE POLICY "Admins read call sessions" ON public.call_sessions FOR SELECT TO authenticated USING (public.is_admin());

-- The other person's number, only while the trip is active (or 30 min after,
-- for lost items).
CREATE OR REPLACE FUNCTION public.call_context(p_ride uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests; me profiles; other profiles;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride;
  IF NOT FOUND OR r.driver_id IS NULL OR auth.uid() NOT IN (r.user_id, r.driver_id) THEN
    RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501';
  END IF;
  IF NOT (r.status IN ('accepted', 'arrived', 'in_progress')
          OR (r.status = 'completed' AND r.completed_at > now() - interval '30 minutes')) THEN
    RAISE EXCEPTION 'CALL_CLOSED';
  END IF;
  SELECT * INTO me FROM profiles WHERE id = auth.uid();
  SELECT * INTO other FROM profiles WHERE id = CASE WHEN auth.uid() = r.user_id THEN r.driver_id ELSE r.user_id END;
  RETURN jsonb_build_object(
    'caller_phone', me.phone,
    'callee_phone', other.phone,
    'callee_name', split_part(coalesce(other.full_name, ''), ' ', 1),
    'callee_role', CASE WHEN auth.uid() = r.user_id THEN 'driver' ELSE 'passenger' END);
END $$;
REVOKE ALL ON FUNCTION public.call_context(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.call_context(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- Trip sharing
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.trip_shares (
  token text PRIMARY KEY DEFAULT replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  ride_id uuid NOT NULL REFERENCES public.ride_requests(id) ON DELETE CASCADE,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS trip_shares_ride_idx ON public.trip_shares (ride_id);
ALTER TABLE public.trip_shares ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Own trip shares" ON public.trip_shares;
CREATE POLICY "Own trip shares" ON public.trip_shares FOR SELECT TO authenticated USING (created_by = auth.uid());

CREATE OR REPLACE FUNCTION public.create_trip_share(p_ride uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests; t text;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride;
  IF NOT FOUND OR r.user_id IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF r.status IN ('completed', 'cancelled') THEN RAISE EXCEPTION 'TRIP_ENDED'; END IF;
  SELECT token INTO t FROM trip_shares WHERE ride_id = p_ride AND created_by = auth.uid() AND expires_at > now() LIMIT 1;
  IF t IS NULL THEN
    INSERT INTO trip_shares (ride_id, created_by, expires_at)
    VALUES (p_ride, auth.uid(), now() + make_interval(hours => trip_setting('share_hours', 12)::int))
    RETURNING token INTO t;
  END IF;
  RETURN t;
END $$;
REVOKE ALL ON FUNCTION public.create_trip_share(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_trip_share(uuid) TO authenticated;

-- What a shared link shows: first names, vehicle, route, status and, while the
-- trip is under way, the driver's position. Nothing once it has ended for 1 h.
CREATE OR REPLACE FUNCTION public.shared_trip(p_token text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE s trip_shares; r ride_requests; d profiles; pax profiles; loc user_locations; live boolean;
BEGIN
  IF p_token IS NULL OR length(p_token) < 32 THEN RETURN NULL; END IF;
  SELECT * INTO s FROM trip_shares WHERE token = p_token AND expires_at > now();
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO r FROM ride_requests WHERE id = s.ride_id;
  IF NOT FOUND OR (r.status IN ('completed', 'cancelled') AND coalesce(r.completed_at, r.created_at) < now() - interval '1 hour') THEN
    RETURN NULL;
  END IF;
  SELECT * INTO d FROM profiles WHERE id = r.driver_id;
  SELECT * INTO pax FROM profiles WHERE id = r.user_id;
  live := r.status IN ('accepted', 'arrived', 'in_progress');
  IF live THEN SELECT * INTO loc FROM user_locations WHERE user_id = r.driver_id; END IF;
  RETURN jsonb_build_object(
    'status', r.status,
    'passenger', split_part(coalesce(pax.full_name, ''), ' ', 1),
    'driver', CASE WHEN d.id IS NULL THEN NULL ELSE split_part(coalesce(d.full_name, ''), ' ', 1) END,
    'vehicle', coalesce(d.deluxe_vehicle, d.vehicle_type),
    'plate', d.vehicle_plate,
    'pickup', r.pickup, 'destination', r.destination,
    'pickup_lat', r.pickup_lat, 'pickup_lng', r.pickup_lng,
    'destination_lat', r.destination_lat, 'destination_lng', r.destination_lng,
    'driver_lat', CASE WHEN live THEN loc.latitude END,
    'driver_lng', CASE WHEN live THEN loc.longitude END,
    'driver_heading', CASE WHEN live THEN loc.heading END,
    'position_at', CASE WHEN live THEN loc.updated_at END,
    'arrived_at', r.arrived_at, 'started_at', r.started_at, 'completed_at', r.completed_at);
END $$;
REVOKE ALL ON FUNCTION public.shared_trip(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.shared_trip(text) TO anon, authenticated;

-- Masked calls (call-bridge function): the user starts a session; the voice
-- provider calls the user first, then the server tells it whom to dial.
CREATE OR REPLACE FUNCTION public.start_call_session(p_ride uuid, p_provider text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ctx jsonb; sid uuid; recent int;
BEGIN
  ctx := call_context(p_ride);
  SELECT count(*) INTO recent FROM call_sessions WHERE caller_id = auth.uid() AND created_at > now() - interval '10 minutes';
  IF recent >= 5 THEN RAISE EXCEPTION 'RATE_LIMITED'; END IF;
  IF coalesce(ctx ->> 'callee_phone', '') = '' OR coalesce(ctx ->> 'caller_phone', '') = '' THEN RAISE EXCEPTION 'NO_PHONE'; END IF;
  INSERT INTO call_sessions (ride_id, caller_id, callee_phone, provider)
  VALUES (p_ride, auth.uid(), ctx ->> 'callee_phone', left(coalesce(p_provider, 'direct'), 30))
  RETURNING id INTO sid;
  RETURN ctx || jsonb_build_object('session_id', sid);
END $$;
REVOKE ALL ON FUNCTION public.start_call_session(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_call_session(uuid, text) TO authenticated;

-- Server only: the number to dial for a session started in the last 10 min.
CREATE OR REPLACE FUNCTION public.call_session_number(p_session uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n text;
BEGIN
  UPDATE call_sessions SET status = 'connected'
  WHERE id = p_session AND created_at > now() - interval '10 minutes' AND status = 'started'
  RETURNING callee_phone INTO n;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.call_session_number(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.call_session_number(uuid) TO service_role;
