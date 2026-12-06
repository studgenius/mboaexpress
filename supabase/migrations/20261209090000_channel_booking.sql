-- Booking by WhatsApp, SMS, USSD and phone (voice).
-- The Edge Functions channel-whatsapp, channel-sms, channel-ussd and
-- channel-voice talk to the operators; everything that touches data goes
-- through the server-only functions below (service role). A passenger is
-- recognised by the phone number the operator gives us; new numbers can
-- register in the conversation (name + acceptance of the terms).

-- 1. Where a booking came from, and its coordinates for pricing/dispatch.
ALTER TABLE public.ride_requests
  ADD COLUMN IF NOT EXISTS booking_channel text NOT NULL DEFAULT 'app';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ride_requests_booking_channel_check') THEN
    ALTER TABLE public.ride_requests ADD CONSTRAINT ride_requests_booking_channel_check
      CHECK (booking_channel IN ('app', 'whatsapp', 'sms', 'ussd', 'voice', 'agent'));
  END IF;
END $$;

-- 2. Conversation state per channel and number (server only).
CREATE TABLE IF NOT EXISTS public.channel_sessions (
  channel text NOT NULL CHECK (channel IN ('whatsapp', 'sms', 'ussd', 'voice')),
  phone text NOT NULL,
  state jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (channel, phone)
);
ALTER TABLE public.channel_sessions ENABLE ROW LEVEL SECURITY;  -- no policies: service role only

-- Messages to send back (driver found, arrived, trip finished...).
CREATE TABLE IF NOT EXISTS public.channel_outbox (
  id bigserial PRIMARY KEY,
  channel text NOT NULL,
  phone text NOT NULL,
  body text NOT NULL,
  ride_id uuid REFERENCES public.ride_requests(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  attempts int NOT NULL DEFAULT 0,
  last_error text
);
CREATE INDEX IF NOT EXISTS channel_outbox_pending_idx ON public.channel_outbox (created_at) WHERE sent_at IS NULL;
ALTER TABLE public.channel_outbox ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins read channel outbox" ON public.channel_outbox;
CREATE POLICY "Admins read channel outbox" ON public.channel_outbox FOR SELECT TO authenticated USING (public.is_admin());

-- Digits only, with the country code (237 by default): +237 6 90 00 00 02 -> 237690000002.
CREATE OR REPLACE FUNCTION public.channel_phone(p_phone text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN length(d) = 9 THEN '237' || d WHEN d LIKE '00%' THEN substr(d, 3) ELSE d END
  FROM (SELECT regexp_replace(coalesce(p_phone, ''), '\D', '', 'g') AS d) x;
$$;

CREATE OR REPLACE FUNCTION public.channel_user(p_phone text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT id FROM profiles
  WHERE public.channel_phone(phone) = public.channel_phone(p_phone) AND public.channel_phone(p_phone) <> ''
  ORDER BY (role = 'customer') DESC, created_at LIMIT 1;
$$;

-- 3. Session state.
CREATE OR REPLACE FUNCTION public.channel_session(p_channel text, p_phone text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE s channel_sessions%ROWTYPE; uid uuid := public.channel_user(p_phone); nm text;
BEGIN
  SELECT * INTO s FROM channel_sessions WHERE channel = p_channel AND phone = public.channel_phone(p_phone);
  SELECT full_name INTO nm FROM profiles WHERE id = uid;
  RETURN jsonb_build_object(
    -- a conversation left alone for 20 minutes starts again
    'state', CASE WHEN s.updated_at > now() - interval '20 minutes' THEN s.state ELSE '{}'::jsonb END,
    'user_id', uid, 'name', nm);
END $$;

CREATE OR REPLACE FUNCTION public.channel_save_session(p_channel text, p_phone text, p_state jsonb)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO channel_sessions (channel, phone, state, updated_at)
  VALUES (p_channel, public.channel_phone(p_phone), coalesce(p_state, '{}'::jsonb), now())
  ON CONFLICT (channel, phone) DO UPDATE SET state = EXCLUDED.state, updated_at = now();
$$;

-- 4. Places typed in a message: known landmarks with coordinates first.
CREATE OR REPLACE FUNCTION public.channel_find_place(p_text text, p_city text DEFAULT NULL)
RETURNS TABLE (name text, city text, lat double precision, lng double precision)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT l.name, l.city, l.latitude, l.longitude
  FROM cameroonian_locations l
  WHERE l.latitude IS NOT NULL AND l.longitude IS NOT NULL
    AND length(btrim(coalesce(p_text, ''))) >= 3
    AND (l.name ILIKE '%' || btrim(p_text) || '%' OR btrim(p_text) ILIKE '%' || l.name || '%')
    AND (p_city IS NULL OR l.city ILIKE p_city)
  ORDER BY (lower(l.name) = lower(btrim(p_text))) DESC, l.is_popular DESC, length(l.name)
  LIMIT 3;
$$;

-- 5. Prices for Moto and Car between two points (no quote is stored).
CREATE OR REPLACE FUNCTION public.channel_quote(p_from_lat double precision, p_from_lng double precision, p_to_lat double precision, p_to_lng double precision)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE est record;
BEGIN
  SELECT * INTO est FROM trip_estimate(p_from_lat, p_from_lng, p_to_lat, p_to_lng);
  IF est.is_intercity THEN RAISE EXCEPTION 'INTERCITY_USE_APP'; END IF;
  RETURN (
    SELECT jsonb_build_object('distance_km', est.distance_km, 'duration_min', est.duration_min,
      'prices', coalesce(jsonb_object_agg(sc.service_type,
        greatest(sc.min_fare, round(sc.base_fare + sc.per_km_rate * est.distance_km + coalesce(sc.per_minute_rate, 0) * est.duration_min))::int), '{}'::jsonb))
    FROM service_config sc WHERE sc.is_active AND sc.service_type IN ('moto', 'standard'));
END $$;

-- 6. Book: priced on the server from the coordinates; returns the trip PIN.
CREATE OR REPLACE FUNCTION public.channel_book(
  p_channel text, p_phone text, p_service text,
  p_pickup text, p_pickup_lat double precision, p_pickup_lng double precision,
  p_destination text, p_dest_lat double precision, p_dest_lng double precision,
  p_note text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := public.channel_user(p_phone);
  q jsonb; fare int; rid uuid; pin text;
BEGIN
  IF p_channel NOT IN ('whatsapp', 'sms', 'ussd', 'voice') THEN RAISE EXCEPTION 'BAD_CHANNEL'; END IF;
  IF p_service NOT IN ('moto', 'standard') THEN RAISE EXCEPTION 'BAD_SERVICE'; END IF;
  IF uid IS NULL THEN RAISE EXCEPTION 'UNKNOWN_NUMBER'; END IF;
  IF EXISTS (SELECT 1 FROM isolated_users WHERE user_id = uid AND status <> 'released') THEN RAISE EXCEPTION 'ACCOUNT_RESTRICTED'; END IF;
  IF EXISTS (SELECT 1 FROM ride_requests WHERE user_id = uid AND status IN ('searching', 'accepted', 'arrived', 'in_progress')) THEN RAISE EXCEPTION 'ACTIVE_RIDE'; END IF;
  q := public.channel_quote(p_pickup_lat, p_pickup_lng, p_dest_lat, p_dest_lng);
  fare := (q -> 'prices' ->> p_service)::int;
  IF fare IS NULL THEN RAISE EXCEPTION 'SERVICE_UNAVAILABLE'; END IF;
  INSERT INTO ride_requests (pickup, destination, vehicle_type, payment_method, fare, status, user_id, service_type,
                             payment_status, booking_mode, passenger_count, pickup_note, booking_channel,
                             pickup_lat, pickup_lng, destination_lat, destination_lng)
  VALUES (left(btrim(p_pickup), 200), left(btrim(p_destination), 200), CASE WHEN p_service = 'moto' THEN 'Moto' ELSE 'Car' END,
          'Cash', fare, 'searching', uid, p_service, 'pay_on_arrival', 'single', 1,
          left(coalesce(nullif(btrim(p_note), ''), 'Booked by ' || p_channel), 300), p_channel,
          p_pickup_lat, p_pickup_lng, p_dest_lat, p_dest_lng)
  RETURNING id INTO rid;
  SELECT rp.pin INTO pin FROM ride_pins rp WHERE rp.ride_id = rid;
  RETURN jsonb_build_object('ride_id', rid, 'fare', fare, 'pin', pin, 'distance_km', q -> 'distance_km', 'service', p_service);
END $$;

-- 7. The number's current (or last) trip, and cancelling it.
CREATE OR REPLACE FUNCTION public.channel_ride_status(p_phone text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.channel_user(p_phone); r record;
BEGIN
  IF uid IS NULL THEN RETURN NULL; END IF;
  SELECT rr.id, rr.status, rr.pickup, rr.destination, rr.fare, rr.vehicle_type, rr.created_at,
         split_part(coalesce(d.full_name, ''), ' ', 1) AS driver, rp.pin,
         (SELECT trim(concat_ws(' ', v.color, v.make, v.model, '·', v.registration_number)) FROM provider_vehicles v WHERE v.provider_id = rr.driver_id ORDER BY v.created_at DESC LIMIT 1) AS vehicle
  INTO r
  FROM ride_requests rr
  LEFT JOIN profiles d ON d.id = rr.driver_id
  LEFT JOIN ride_pins rp ON rp.ride_id = rr.id
  WHERE rr.user_id = uid
  ORDER BY (rr.status IN ('searching', 'accepted', 'arrived', 'in_progress')) DESC, rr.created_at DESC
  LIMIT 1;
  IF r.id IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('ride_id', r.id, 'status', r.status, 'pickup', r.pickup, 'destination', r.destination, 'fare', r.fare,
    'vehicle_type', r.vehicle_type, 'driver', nullif(r.driver, ''), 'vehicle', nullif(r.vehicle, ''),
    'pin', CASE WHEN r.status IN ('searching', 'accepted', 'arrived') THEN r.pin END,
    'active', r.status IN ('searching', 'accepted', 'arrived', 'in_progress'));
END $$;

CREATE OR REPLACE FUNCTION public.channel_cancel(p_phone text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.channel_user(p_phone); rid uuid; st text;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'UNKNOWN_NUMBER'; END IF;
  SELECT id, status INTO rid, st FROM ride_requests WHERE user_id = uid AND status IN ('searching', 'accepted', 'arrived')
  ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  IF rid IS NULL THEN RETURN jsonb_build_object('cancelled', false); END IF;
  UPDATE ride_requests SET status = 'cancelled', cancellation_reason = 'Cancelled by the passenger by phone channel' WHERE id = rid;
  RETURN jsonb_build_object('cancelled', true, 'ride_id', rid, 'was', st);
END $$;

-- Phone calls: book the number's last completed trip again (same places).
CREATE OR REPLACE FUNCTION public.channel_rebook(p_phone text, p_channel text DEFAULT 'voice')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.channel_user(p_phone); r ride_requests%ROWTYPE; b jsonb;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'UNKNOWN_NUMBER'; END IF;
  SELECT * INTO r FROM ride_requests
  WHERE user_id = uid AND status = 'completed' AND service_type IN ('moto', 'standard')
    AND pickup_lat IS NOT NULL AND destination_lat IS NOT NULL
  ORDER BY created_at DESC LIMIT 1;
  IF r.id IS NULL THEN RETURN NULL; END IF;
  b := public.channel_book(p_channel, p_phone, r.service_type, r.pickup, r.pickup_lat, r.pickup_lng, r.destination, r.destination_lat, r.destination_lng, 'Booked again by phone call');
  RETURN b || jsonb_build_object('pickup', r.pickup, 'destination', r.destination);
END $$;

-- 8. Status messages for channel bookings go to the outbox (USSD and phone
--    bookings get them by SMS, WhatsApp bookings on WhatsApp).
CREATE OR REPLACE FUNCTION public.channel_notify_status() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ph text; drv text; veh text; pin text; msg text; ch text;
BEGIN
  IF NEW.booking_channel NOT IN ('whatsapp', 'sms', 'ussd', 'voice') OR NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NULL; END IF;
  SELECT phone INTO ph FROM profiles WHERE id = NEW.user_id;
  IF coalesce(ph, '') = '' THEN RETURN NULL; END IF;
  SELECT split_part(coalesce(full_name, ''), ' ', 1) INTO drv FROM profiles WHERE id = NEW.driver_id;
  SELECT trim(concat_ws(' ', v.make, v.model, v.registration_number)) INTO veh FROM provider_vehicles v WHERE v.provider_id = NEW.driver_id ORDER BY v.created_at DESC LIMIT 1;
  SELECT rp.pin INTO pin FROM ride_pins rp WHERE rp.ride_id = NEW.id;
  msg := CASE NEW.status
    WHEN 'accepted' THEN format('MboaExpress: %s is coming%s. Your trip PIN is %s: give it to the driver at pickup.', coalesce(nullif(drv, ''), 'Your driver'), CASE WHEN veh <> '' THEN ' (' || veh || ')' ELSE '' END, coalesce(pin, '----'))
    WHEN 'arrived' THEN format('MboaExpress: your driver has arrived at %s. PIN %s.', split_part(NEW.pickup, ',', 1), coalesce(pin, '----'))
    WHEN 'in_progress' THEN 'MboaExpress: your trip has started. Have a good ride. Emergency: police 117, gendarmerie 113.'
    WHEN 'completed' THEN format('MboaExpress: you have arrived. Fare %s FCFA (cash). Thank you!', NEW.fare)
    WHEN 'cancelled' THEN 'MboaExpress: your trip was cancelled. Book again any time.'
    ELSE NULL END;
  IF msg IS NULL THEN RETURN NULL; END IF;
  ch := CASE WHEN NEW.booking_channel = 'whatsapp' THEN 'whatsapp' ELSE 'sms' END;
  INSERT INTO channel_outbox (channel, phone, body, ride_id) VALUES (ch, public.channel_phone(ph), msg, NEW.id);
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS channel_notify_status ON public.ride_requests;
CREATE TRIGGER channel_notify_status AFTER UPDATE OF status ON public.ride_requests
  FOR EACH ROW EXECUTE FUNCTION public.channel_notify_status();

-- Taking messages to send, and marking them.
CREATE OR REPLACE FUNCTION public.channel_outbox_take(p_limit int DEFAULT 50)
RETURNS SETOF public.channel_outbox LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE channel_outbox SET attempts = attempts + 1
  WHERE id IN (SELECT id FROM channel_outbox WHERE sent_at IS NULL AND attempts < 5 ORDER BY created_at LIMIT greatest(1, least(p_limit, 200)) FOR UPDATE SKIP LOCKED)
  RETURNING *;
$$;
CREATE OR REPLACE FUNCTION public.channel_outbox_done(p_id bigint, p_ok boolean, p_error text DEFAULT NULL)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE channel_outbox SET sent_at = CASE WHEN p_ok THEN now() END, last_error = left(p_error, 300) WHERE id = p_id;
$$;

-- The in-app "try it here" chat runs the same conversation for the signed-in
-- user's own number (channel-try function, called with the user's token).
CREATE OR REPLACE FUNCTION public.my_channel_phone() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT nullif(public.channel_phone(phone), '') FROM profiles WHERE id = auth.uid();
$$;
REVOKE ALL ON FUNCTION public.my_channel_phone() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_channel_phone() TO authenticated;

-- Only the Edge Functions (service role) may call these.
DO $$ DECLARE f text; BEGIN
  FOR f IN SELECT p.oid::regprocedure::text FROM pg_proc p
           WHERE p.pronamespace = 'public'::regnamespace
             AND p.proname IN ('channel_user', 'channel_session', 'channel_save_session', 'channel_find_place', 'channel_quote',
                               'channel_book', 'channel_rebook', 'channel_ride_status', 'channel_cancel', 'channel_outbox_take', 'channel_outbox_done')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $$;
