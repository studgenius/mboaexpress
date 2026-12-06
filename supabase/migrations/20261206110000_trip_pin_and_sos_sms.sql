/*
  1. Trip PIN
     Every ride gets a 4-digit PIN that only its passenger can read. The
     driver starts the trip with start_trip_with_pin(); the app can no longer
     set a ride to in_progress directly, and only an in-progress trip can be
     completed. Five wrong PINs lock starting for two minutes and alert the
     Security Center. The PIN is deleted when the ride ends.

  2. SOS text messages to the Ubuntu Circle
     claim_sos_alert() (the alert's owner, once, rate-limited) then
     sos_notify_context() and record_sos_notifications() (service role, used
     by the sos-notify Edge Function, which sends the SMS).

  Safe to run more than once.
*/

-- ---------------------------------------------------------------------------
-- 1. Trip PIN
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ride_pins (
  ride_id uuid PRIMARY KEY REFERENCES public.ride_requests(id) ON DELETE CASCADE,
  pin text NOT NULL CHECK (pin ~ '^\d{4}$'),
  attempts integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.ride_pins ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Passenger reads own trip PIN" ON public.ride_pins;
CREATE POLICY "Passenger reads own trip PIN" ON public.ride_pins FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.ride_requests r WHERE r.id = ride_id AND r.user_id = auth.uid()));
REVOKE INSERT, UPDATE, DELETE ON public.ride_pins FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.new_trip_pin() RETURNS text
LANGUAGE sql VOLATILE AS $$
  SELECT lpad(floor(random() * 10000)::int::text, 4, '0');
$$;

CREATE OR REPLACE FUNCTION public.create_trip_pin() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO ride_pins (ride_id, pin) VALUES (NEW.id, public.new_trip_pin()) ON CONFLICT (ride_id) DO NOTHING;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS create_trip_pin ON public.ride_requests;
CREATE TRIGGER create_trip_pin AFTER INSERT ON public.ride_requests
  FOR EACH ROW EXECUTE FUNCTION public.create_trip_pin();

-- Rides already waiting or accepted get a PIN too.
INSERT INTO public.ride_pins (ride_id, pin)
SELECT id, public.new_trip_pin() FROM public.ride_requests
 WHERE status IN ('searching', 'accepted', 'arrived')
ON CONFLICT (ride_id) DO NOTHING;

-- The app cannot start a trip itself; it must go through the PIN check.
CREATE OR REPLACE FUNCTION public.guard_trip_start() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF public.is_client_request() AND NOT public.is_admin()
     AND NEW.status = 'in_progress' AND OLD.status IS DISTINCT FROM 'in_progress' THEN
    RAISE EXCEPTION 'PIN_REQUIRED: enter the passenger''s trip PIN to start' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_trip_start ON public.ride_requests;
CREATE TRIGGER guard_trip_start BEFORE UPDATE OF status ON public.ride_requests
  FOR EACH ROW EXECUTE FUNCTION public.guard_trip_start();

-- Only a started trip can be completed (so the PIN cannot be skipped).
CREATE OR REPLACE FUNCTION public.check_ride_completion() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF public.is_client_request() AND NOT public.is_admin()
     AND NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed' THEN
    IF NEW.driver_id IS DISTINCT FROM auth.uid() OR OLD.status <> 'in_progress' THEN
      RAISE EXCEPTION 'NOT_ALLOWED: only the assigned driver can complete a started trip' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- Returns a result instead of raising on a wrong PIN, so the attempt count
-- is kept.
CREATE OR REPLACE FUNCTION public.start_trip_with_pin(p_ride uuid, p_pin text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests; p ride_pins; max_tries constant int := 5;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride FOR UPDATE;
  IF NOT FOUND OR (r.driver_id IS DISTINCT FROM auth.uid() AND NOT public.is_admin()) THEN
    RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501';
  END IF;
  IF r.status = 'in_progress' THEN RETURN jsonb_build_object('ok', true, 'already', true); END IF;
  IF r.status NOT IN ('accepted', 'arrived') THEN RAISE EXCEPTION 'NOT_STARTABLE'; END IF;

  SELECT * INTO p FROM ride_pins WHERE ride_id = p_ride FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO ride_pins (ride_id, pin) VALUES (p_ride, public.new_trip_pin());
    RETURN jsonb_build_object('ok', false, 'reason', 'PIN_RESET', 'message', 'A new PIN was sent to the passenger''s app.');
  END IF;
  IF p.locked_until IS NOT NULL AND p.locked_until > now() THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'LOCKED', 'retry_in_s', ceil(extract(epoch FROM p.locked_until - now())));
  END IF;

  IF coalesce(trim(p_pin), '') = p.pin THEN
    UPDATE ride_pins SET verified_at = now(), attempts = 0, locked_until = NULL WHERE ride_id = p_ride;
    UPDATE ride_requests SET status = 'in_progress' WHERE id = p_ride;
    RETURN jsonb_build_object('ok', true);
  END IF;

  IF p.attempts + 1 >= max_tries THEN
    UPDATE ride_pins SET attempts = 0, locked_until = now() + interval '2 minutes' WHERE ride_id = p_ride;
    PERFORM public.siem_log('suspicious_activity', 'high', r.driver_id,
      'Driver entered 5 wrong trip PINs in a row',
      jsonb_build_object('ride_id', p_ride), 'detector', 'pin_failures:' || p_ride,
      'Call the passenger to check they are with the right driver; isolate the driver if it repeats.');
    RETURN jsonb_build_object('ok', false, 'reason', 'LOCKED', 'retry_in_s', 120);
  END IF;
  UPDATE ride_pins SET attempts = attempts + 1 WHERE ride_id = p_ride;
  RETURN jsonb_build_object('ok', false, 'reason', 'WRONG_PIN', 'remaining', max_tries - p.attempts - 1);
END $$;
REVOKE ALL ON FUNCTION public.start_trip_with_pin(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_trip_with_pin(uuid, text) TO authenticated;

-- The PIN is useless once the ride ends: delete it.
CREATE OR REPLACE FUNCTION public.drop_trip_pin() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status IN ('completed', 'cancelled') THEN DELETE FROM ride_pins WHERE ride_id = NEW.id; END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS drop_trip_pin ON public.ride_requests;
CREATE TRIGGER drop_trip_pin AFTER UPDATE OF status ON public.ride_requests
  FOR EACH ROW EXECUTE FUNCTION public.drop_trip_pin();

-- ---------------------------------------------------------------------------
-- 2. SOS text messages
-- ---------------------------------------------------------------------------
ALTER TABLE public.sos_alerts ADD COLUMN IF NOT EXISTS sms_requested_at timestamptz;

CREATE TABLE IF NOT EXISTS public.sos_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_id uuid NOT NULL REFERENCES public.sos_alerts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  contact_id uuid REFERENCES public.emergency_contacts(id) ON DELETE SET NULL,
  contact_name text,
  provider text NOT NULL,
  status text NOT NULL CHECK (status IN ('sent', 'failed')),
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.sos_notifications ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Own SOS notifications" ON public.sos_notifications;
CREATE POLICY "Own SOS notifications" ON public.sos_notifications FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_admin());
REVOKE INSERT, UPDATE, DELETE ON public.sos_notifications FROM anon, authenticated;

-- The alert's owner asks for texts once per alert, at most 3 alerts an hour
-- (text messages cost money and must not be used to spam contacts).
CREATE OR REPLACE FUNCTION public.claim_sos_alert(p_alert uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a sos_alerts; recent int;
BEGIN
  SELECT * INTO a FROM sos_alerts WHERE id = p_alert FOR UPDATE;
  IF NOT FOUND OR a.user_id IS DISTINCT FROM auth.uid() THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'NOT_FOUND');
  END IF;
  IF a.sms_requested_at IS NOT NULL THEN RETURN jsonb_build_object('ok', false, 'reason', 'ALREADY_SENT'); END IF;
  IF a.created_at < now() - interval '15 minutes' THEN RETURN jsonb_build_object('ok', false, 'reason', 'TOO_OLD'); END IF;
  SELECT count(*) INTO recent FROM sos_alerts
   WHERE user_id = auth.uid() AND sms_requested_at > now() - interval '1 hour';
  IF recent >= 3 THEN RETURN jsonb_build_object('ok', false, 'reason', 'RATE_LIMITED'); END IF;
  UPDATE sos_alerts SET sms_requested_at = now() WHERE id = p_alert;
  RETURN jsonb_build_object('ok', true);
END $$;
REVOKE ALL ON FUNCTION public.claim_sos_alert(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_sos_alert(uuid) TO authenticated;

-- Everything the text needs: who, where, which trip and vehicle, whom to text.
CREATE OR REPLACE FUNCTION public.sos_notify_context(p_alert uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'alert_id', a.id,
    'user_id', a.user_id,
    'user_name', coalesce(p.full_name, a.user_name),
    'latitude', a.latitude,
    'longitude', a.longitude,
    'created_at', a.created_at,
    'contacts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'phone', c.phone) ORDER BY c.is_primary DESC, c.created_at)
                            FROM (SELECT * FROM emergency_contacts WHERE user_id = a.user_id ORDER BY is_primary DESC, created_at LIMIT 5) c), '[]'::jsonb),
    'ride', (SELECT jsonb_build_object('pickup', r.pickup, 'destination', r.destination, 'status', r.status,
                                       'driver_name', d.full_name, 'vehicle', d.vehicle_type, 'plate', d.vehicle_plate)
               FROM ride_requests r LEFT JOIN profiles d ON d.id = r.driver_id
              WHERE (r.user_id = a.user_id OR r.driver_id = a.user_id)
                AND r.status IN ('accepted', 'arrived', 'in_progress')
              ORDER BY r.created_at DESC LIMIT 1))
  FROM sos_alerts a LEFT JOIN profiles p ON p.id = a.user_id
  WHERE a.id = p_alert;
$$;
REVOKE ALL ON FUNCTION public.sos_notify_context(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.record_sos_notifications(p_alert uuid, p_results jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE owner uuid; n int;
BEGIN
  SELECT user_id INTO owner FROM sos_alerts WHERE id = p_alert;
  INSERT INTO sos_notifications (alert_id, user_id, contact_id, contact_name, provider, status, error)
  SELECT p_alert, owner, (x ->> 'contact_id')::uuid, left(x ->> 'contact_name', 80), left(x ->> 'provider', 20),
         CASE WHEN (x ->> 'ok')::boolean THEN 'sent' ELSE 'failed' END, left(x ->> 'error', 300)
    FROM jsonb_array_elements(coalesce(p_results, '[]'::jsonb)) x;
  GET DIAGNOSTICS n = ROW_COUNT;
  UPDATE sos_alerts SET notified_stations = trim(both ', ' FROM coalesce(notified_stations, '') || ', ' ||
         format('%s Ubuntu Circle contact(s) texted', (SELECT count(*) FROM jsonb_array_elements(p_results) x WHERE (x ->> 'ok')::boolean)))
   WHERE id = p_alert;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.record_sos_notifications(uuid, jsonb) FROM PUBLIC, anon, authenticated;
