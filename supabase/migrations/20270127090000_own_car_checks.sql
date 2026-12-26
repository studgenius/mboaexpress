-- A driver for the passenger's car: two checks.
-- 1. The driver has held his licence for three years at least (setting licence_years). He
--    gives the date, the team compares it with the licence in his file. Until then he does
--    not see these requests.
-- 2. The passenger declares, for each trip, that the car is his or lent to him, and that
--    its insurance is valid and covers another driver: plate, insurer, end date. The driver
--    looks at the paper and the plate before the PIN can start the trip.
-- Safe to run twice.

UPDATE app_settings SET value = value || '{"licence_years": 3}' WHERE key = 'long_trips' AND NOT value ? 'licence_years';

CREATE TABLE IF NOT EXISTS own_car_drivers (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  licence_since date NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified', 'rejected')),
  reason text CHECK (length(reason) <= 200),
  asked_at timestamptz NOT NULL DEFAULT now(),
  checked_at timestamptz, checked_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS own_car_drivers_by ON own_car_drivers (checked_by);
CREATE TABLE IF NOT EXISTS owner_cars (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  plate text NOT NULL, insurer text NOT NULL, valid_until date NOT NULL,
  statement text NOT NULL, declared_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ride_owner_cars (
  ride_id uuid PRIMARY KEY REFERENCES ride_requests(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  plate text NOT NULL, insurer text NOT NULL, valid_until date NOT NULL,
  statement text NOT NULL, declared_at timestamptz NOT NULL,
  seen_at timestamptz, seen_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS ride_owner_cars_user ON ride_owner_cars (user_id);
CREATE INDEX IF NOT EXISTS ride_owner_cars_seen ON ride_owner_cars (seen_by);
ALTER TABLE own_car_drivers ENABLE ROW LEVEL SECURITY;
ALTER TABLE owner_cars ENABLE ROW LEVEL SECURITY;
ALTER TABLE ride_owner_cars ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON own_car_drivers, owner_cars, ride_owner_cars FROM PUBLIC, anon, authenticated;
GRANT ALL ON own_car_drivers, owner_cars, ride_owner_cars TO service_role;

-- ---- 1. The driver ------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.own_car_driver_ok(p_driver uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT EXISTS (SELECT 1 FROM own_car_drivers o WHERE o.user_id = p_driver AND o.status = 'verified' AND o.licence_since <= current_date - make_interval(years => long_setting('licence_years', 3)::int));
$f$;

-- The licence sent in the file, or its photo from the registration.
CREATE OR REPLACE FUNCTION public.licence_file(p_driver uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT coalesce((SELECT d.document_file_path FROM provider_documents d WHERE d.provider_id = p_driver AND d.document_type = 'driving_licence' AND d.document_file_path IS NOT NULL ORDER BY d.created_at DESC LIMIT 1),
    (SELECT v.storage_path FROM driver_vehicle_photos v WHERE v.driver_id = p_driver AND v.photo_type = 'license_document' AND v.storage_path IS NOT NULL ORDER BY v.created_at DESC LIMIT 1));
$f$;

CREATE OR REPLACE FUNCTION public.own_car_mine()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT jsonb_build_object('years', long_setting('licence_years', 3), 'ok', own_car_driver_ok(auth.uid()),
    'may', EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role IN ('driver', 'owner') AND vehicle_kind(p.vehicle_type) = 'car'),
    'status', (SELECT status FROM own_car_drivers WHERE user_id = auth.uid()), 'since', (SELECT licence_since FROM own_car_drivers WHERE user_id = auth.uid()), 'reason', (SELECT reason FROM own_car_drivers WHERE user_id = auth.uid()));
$f$;

CREATE OR REPLACE FUNCTION public.own_car_apply(p_since date)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE y int := long_setting('licence_years', 3)::int;
BEGIN
  IF NOT (own_car_mine() ->> 'may')::boolean THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF p_since IS NULL OR p_since > current_date OR p_since < current_date - interval '70 years' THEN RAISE EXCEPTION 'DATE: write the date shown on your licence'; END IF;
  IF p_since > current_date - make_interval(years => y) THEN RAISE EXCEPTION 'TOO_RECENT: you need % years of licence to drive a passenger''s car', y; END IF;
  INSERT INTO own_car_drivers (user_id, licence_since) VALUES (auth.uid(), p_since)
  ON CONFLICT (user_id) DO UPDATE SET licence_since = EXCLUDED.licence_since, status = CASE WHEN own_car_drivers.status = 'verified' AND own_car_drivers.licence_since = EXCLUDED.licence_since THEN 'verified' ELSE 'pending' END, reason = NULL, asked_at = now();
END $f$;

CREATE OR REPLACE FUNCTION public.admin_own_car_drivers()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', o.user_id, 'name', p.full_name, 'since', o.licence_since, 'status', o.status, 'asked_at', o.asked_at,
      'licence', licence_file(o.user_id)) ORDER BY o.asked_at), '[]')
    FROM own_car_drivers o JOIN profiles p ON p.id = o.user_id WHERE o.status = 'pending');
END $f$;

CREATE OR REPLACE FUNCTION public.admin_check_own_car_driver(p_driver uuid, p_ok boolean, p_reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE en boolean;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF p_ok AND licence_file(p_driver) IS NULL THEN RAISE EXCEPTION 'LICENCE_MISSING: the licence is not in the file of this driver'; END IF;
  UPDATE own_car_drivers SET status = CASE WHEN p_ok THEN 'verified' ELSE 'rejected' END, reason = CASE WHEN NOT p_ok THEN left(nullif(btrim(coalesce(p_reason, '')), ''), 200) END, checked_at = now(), checked_by = auth.uid() WHERE user_id = p_driver;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  en := user_is_english(p_driver);
  PERFORM push_notify(p_driver, CASE WHEN en THEN 'Driving passengers'' cars' ELSE 'Conduire la voiture des passagers' END,
    CASE WHEN p_ok THEN CASE WHEN en THEN 'Accepted: you now receive these requests.' ELSE 'Accepté : vous recevez maintenant ces demandes.' END ELSE CASE WHEN en THEN 'Not accepted. Open the app to see why.' ELSE 'Non accepté. Ouvrez l’application pour voir pourquoi.' END END, '/?open=home', 'owncar', 60);
  PERFORM siem_log('admin_action', 'low', p_driver, format('Licence date for passengers'' cars: %s', CASE WHEN p_ok THEN 'verified' ELSE 'rejected' END), '{}'::jsonb, 'audit', NULL, NULL);
END $f$;

-- ---- 2. The car ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.declare_my_car(p_plate text, p_insurer text, p_valid_until date, p_statement text, p_agree boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE pl text := upper(regexp_replace(btrim(coalesce(p_plate, '')), '\s+', ' ', 'g')); ins text := left(btrim(regexp_replace(coalesce(p_insurer, ''), '[<>[:cntrl:]]', '', 'g')), 80);
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF NOT coalesce(p_agree, false) OR length(coalesce(p_statement, '')) NOT BETWEEN 40 AND 500 THEN RAISE EXCEPTION 'DECLARATION: confirm that the insurance covers another driver'; END IF;
  IF pl !~ '^[A-Z0-9][A-Z0-9 -]{2,14}$' THEN RAISE EXCEPTION 'PLATE: write the number plate of the car'; END IF;
  IF length(ins) < 2 THEN RAISE EXCEPTION 'INSURER: write the name of the insurance company'; END IF;
  IF p_valid_until IS NULL OR p_valid_until < current_date THEN RAISE EXCEPTION 'INSURANCE: the insurance of the car has ended'; END IF;
  INSERT INTO owner_cars (user_id, plate, insurer, valid_until, statement) VALUES (auth.uid(), pl, ins, p_valid_until, p_statement)
  ON CONFLICT (user_id) DO UPDATE SET plate = EXCLUDED.plate, insurer = EXCLUDED.insurer, valid_until = EXCLUDED.valid_until, statement = EXCLUDED.statement, declared_at = now();
END $f$;

CREATE OR REPLACE FUNCTION public.my_declared_car()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT jsonb_build_object('plate', plate, 'insurer', insurer, 'valid_until', valid_until) FROM owner_cars WHERE user_id = auth.uid();
$f$;

-- No trip without a declaration made for it, whatever the way of booking.
CREATE OR REPLACE FUNCTION public.guard_owner_car()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE c owner_cars%ROWTYPE; last_day date;
BEGIN
  IF NEW.service_type IS DISTINCT FROM 'own_car' THEN RETURN NEW; END IF;
  SELECT * INTO c FROM owner_cars WHERE user_id = NEW.user_id AND declared_at > now() - interval '30 minutes';
  IF c.user_id IS NULL THEN RAISE EXCEPTION 'DECLARATION: confirm that the insurance covers another driver'; END IF;
  last_day := (coalesce(NEW.scheduled_time, now()) + make_interval(hours => ceil(coalesce(NEW.requested_hours, 0))::int))::date + coalesce((SELECT (q.details ->> 'nights')::int FROM ride_quotes q WHERE q.id = NEW.quote_id), 0);
  IF c.valid_until < last_day THEN RAISE EXCEPTION 'INSURANCE: the insurance of the car ends before the trip does'; END IF;
  IF TG_WHEN = 'AFTER' THEN
    INSERT INTO ride_owner_cars (ride_id, user_id, plate, insurer, valid_until, statement, declared_at) VALUES (NEW.id, c.user_id, c.plate, c.insurer, c.valid_until, c.statement, c.declared_at) ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS guard_owner_car ON ride_requests;
CREATE TRIGGER guard_owner_car AFTER INSERT ON ride_requests FOR EACH ROW EXECUTE FUNCTION guard_owner_car();

-- The two people of the trip, nobody else.
CREATE OR REPLACE FUNCTION public.owner_car(p_ride uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT jsonb_build_object('plate', o.plate, 'insurer', o.insurer, 'valid_until', o.valid_until, 'seen', o.seen_at IS NOT NULL)
    FROM ride_owner_cars o JOIN ride_requests r ON r.id = o.ride_id WHERE o.ride_id = p_ride AND (auth.uid() IN (r.user_id, r.driver_id) OR is_admin());
$f$;

CREATE OR REPLACE FUNCTION public.confirm_owner_car(p_ride uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM ride_requests WHERE id = p_ride AND driver_id = auth.uid() AND status IN ('arrived', 'accepted')) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  UPDATE ride_owner_cars SET seen_at = now(), seen_by = auth.uid() WHERE ride_id = p_ride;
  IF NOT FOUND THEN RAISE EXCEPTION 'RIDE_NOT_FOUND'; END IF;
END $f$;
-- Another driver looks for himself.
CREATE OR REPLACE FUNCTION public.forget_owner_car_check()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
BEGIN
  IF NEW.service_type = 'own_car' AND NEW.driver_id IS DISTINCT FROM OLD.driver_id THEN UPDATE ride_owner_cars SET seen_at = NULL, seen_by = NULL WHERE ride_id = NEW.id; END IF;
  RETURN NULL;
END $f$;
DROP TRIGGER IF EXISTS forget_owner_car_check ON ride_requests;
CREATE TRIGGER forget_owner_car_check AFTER UPDATE OF driver_id ON ride_requests FOR EACH ROW EXECUTE FUNCTION forget_owner_car_check();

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
      AND (lower(coalesce(p_service, '')) <> 'own_car' OR public.own_car_driver_ok(p.id))
      AND (lower(coalesce(p_service, '')) IN ('delivery', 'own_car') OR public.vehicle_fits(p.id, p_luggage, p_passengers)));
$function$;

CREATE OR REPLACE FUNCTION public.start_trip_with_pin(p_ride uuid, p_pin text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r ride_requests; p ride_pins;
  max_tries int := public.handover_setting('max_attempts', 5)::int;
  lock_min int := public.handover_setting('lock_minutes', 10)::int;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride FOR UPDATE;
  IF NOT FOUND OR (r.driver_id IS DISTINCT FROM auth.uid() AND NOT public.is_admin()) THEN
    RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501';
  END IF;
  IF r.status = 'in_progress' THEN RETURN jsonb_build_object('ok', true, 'already', true); END IF;
  IF r.status = 'accepted' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'NOT_ARRIVED', 'message', 'Tap "I''ve arrived" at the pickup first: the passenger is then asked for the PIN.');
  END IF;
  IF r.status <> 'arrived' THEN RAISE EXCEPTION 'NOT_STARTABLE'; END IF;

  -- The passenger's car: the driver looks at the insurance paper and the plate first.
  IF r.service_type = 'own_car' AND NOT EXISTS (SELECT 1 FROM ride_owner_cars o WHERE o.ride_id = p_ride AND o.seen_at IS NOT NULL) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'CAR_CHECK', 'message', 'Check the plate and the insurance of the car first, then confirm above.');
  END IF;
  SELECT * INTO p FROM ride_pins WHERE ride_id = p_ride FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO ride_pins (ride_id, pin) VALUES (p_ride, public.new_handover_code());
    RETURN jsonb_build_object('ok', false, 'reason', 'PIN_RESET', 'message', 'A new PIN was sent to the passenger''s app.');
  END IF;
  IF p.locked_until IS NOT NULL AND p.locked_until > now() THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'LOCKED', 'retry_in_s', ceil(extract(epoch FROM p.locked_until - now())));
  END IF;

  IF regexp_replace(coalesce(p_pin, ''), '\D', '', 'g') = p.pin THEN
    UPDATE ride_pins SET verified_at = now(), attempts = 0, locked_until = NULL WHERE ride_id = p_ride;
    UPDATE ride_requests SET status = 'in_progress' WHERE id = p_ride;
    RETURN jsonb_build_object('ok', true);
  END IF;

  IF p.attempts + 1 >= max_tries THEN
    UPDATE ride_pins SET attempts = 0, locked_until = now() + make_interval(mins => lock_min) WHERE ride_id = p_ride;
    PERFORM public.siem_log('suspicious_activity', 'high', r.driver_id,
      format('Driver entered %s wrong trip PINs in a row', max_tries),
      jsonb_build_object('ride_id', p_ride), 'detector', 'pin_failures:' || p_ride,
      'Call the passenger to check they are with the right driver; isolate the driver if it repeats.');
    RETURN jsonb_build_object('ok', false, 'reason', 'LOCKED', 'retry_in_s', lock_min * 60);
  END IF;
  UPDATE ride_pins SET attempts = attempts + 1 WHERE ride_id = p_ride;
  RETURN jsonb_build_object('ok', false, 'reason', 'WRONG_PIN', 'remaining', max_tries - p.attempts - 1);
END $function$;

CREATE OR REPLACE FUNCTION public.ask_stay(p_ride uuid, p_nights integer, p_lodged boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r ride_requests%ROWTYPE; x jsonb; en boolean;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND user_id = auth.uid() AND long_trip IS NOT NULL FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'RIDE_NOT_FOUND'; END IF;
  IF r.driver_id IS NULL OR r.status NOT IN ('accepted', 'arrived', 'in_progress') THEN RAISE EXCEPTION 'NOT_NOW: ask once your driver has accepted'; END IF;
  IF EXISTS (SELECT 1 FROM trip_stays WHERE ride_id = r.id AND status = 'pending') THEN RAISE EXCEPTION 'WAITING: your driver has not answered yet'; END IF;
  x := stay_change(r, p_nights, p_lodged);
  IF r.service_type = 'own_car' AND EXISTS (SELECT 1 FROM ride_owner_cars o WHERE o.ride_id = r.id AND o.valid_until < (coalesce(r.scheduled_time, r.created_at))::date + (x #>> '{details,nights}')::int) THEN
    RAISE EXCEPTION 'INSURANCE: the insurance of the car ends before that date'; END IF;
  IF r.payment_method NOT ILIKE 'cash%' AND r.payment_status = 'paid' AND (SELECT wallet_balance FROM profiles WHERE id = r.user_id) < (x ->> 'amount')::int THEN RAISE EXCEPTION 'BALANCE: the nights are paid from your wallet, top it up first'; END IF;
  INSERT INTO trip_stays (ride_id, driver_id, details, amount) VALUES (r.id, r.driver_id, x -> 'details', (x ->> 'amount')::int);
  en := user_is_english(r.driver_id);
  PERFORM push_notify(r.driver_id, CASE WHEN en THEN 'Can you stay ' || p_nights || CASE WHEN p_nights = 1 THEN ' more night?' ELSE ' more nights?' END ELSE 'Pouvez-vous rester ' || p_nights || CASE WHEN p_nights = 1 THEN ' nuit de plus ?' ELSE ' nuits de plus ?' END END,
    CASE WHEN en THEN 'Open to accept or decline.' ELSE 'Ouvrez pour accepter ou refuser.' END, '/?open=navigation', 'stay-' || left(r.id::text, 8), 30);
  RETURN jsonb_build_object('amount', x -> 'amount');
END $function$;

CREATE OR REPLACE FUNCTION public.anonymize_user(p_user uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE t text;
BEGIN
  UPDATE profiles SET full_name = 'Deleted user', phone = '', vehicle_type = NULL, vehicle_plate = NULL,
                      city = NULL, region = NULL, is_online = false
  WHERE id = p_user;

  DELETE FROM driver_photos WHERE driver_id = p_user;
  DELETE FROM driver_loyalty WHERE driver_id = p_user;
  DELETE FROM bus_runs WHERE driver_id = p_user;
  DELETE FROM bus_drivers WHERE driver_id = p_user;
  DELETE FROM owner_files WHERE owner_id = p_user;
  DELETE FROM ride_pay_requests WHERE requester_id = p_user;
  -- Data with no retention duty: deleted.
  FOREACH t IN ARRAY ARRAY['saved_places', 'user_locations', 'emergency_contacts',
                           'notification_preferences', 'user_languages', 'ride_quotes', 'business_trips', 'owner_cars', 'ride_owner_cars', 'own_car_drivers'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('DELETE FROM public.%I WHERE user_id = $1', t) USING p_user;
    END IF;
  END LOOP;

  -- Records kept for legal / accounting reasons: identity stripped.
  UPDATE ride_requests SET rider_name = NULL, rider_phone = NULL, pickup_note = NULL, pickup_landmark = NULL,
                           pickup_lat = NULL, pickup_lng = NULL, destination_lat = NULL, destination_lng = NULL
  WHERE user_id = p_user;
  UPDATE ride_requests SET driver_name = 'Deleted driver' WHERE driver_id = p_user;
  UPDATE payment_attempts SET phone = 'deleted' WHERE user_id = p_user;
  UPDATE sos_alerts SET user_name = 'Deleted user' WHERE user_id = p_user;
  UPDATE ride_reviews SET reviewer_name = 'Deleted user' WHERE reviewer_id = p_user;
  IF to_regclass('public.driver_applications') IS NOT NULL THEN
    UPDATE driver_applications SET full_name = 'Deleted user', phone = '' WHERE driver_id = p_user;
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.export_my_data()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid := auth.uid();
  result jsonb := jsonb_build_object('generated_at', now(), 'user_id', v_user);
  src record;
  rows jsonb;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;

  -- Every table that holds rows about a person, the column that links them,
  -- and the name used in the file.
  FOR src IN SELECT * FROM (VALUES
      ('profiles', 'id', 'profiles'), ('ride_requests', 'user_id', 'ride_requests'), ('ride_requests', 'driver_id', 'ride_requests_as_driver'),
      ('saved_places', 'user_id', 'saved_places'), ('wallet_transactions', 'user_id', 'wallet_transactions'), ('payment_attempts', 'user_id', 'payment_attempts'),
      ('sos_alerts', 'user_id', 'sos_alerts'), ('emergency_contacts', 'user_id', 'emergency_contacts'), ('complaints', 'user_id', 'complaints'),
      ('notification_preferences', 'user_id', 'notification_preferences'), ('user_languages', 'user_id', 'user_languages'), ('user_locations', 'user_id', 'user_locations'),
      ('provider_applications', 'user_id', 'provider_applications'), ('driver_applications', 'driver_id', 'driver_applications'),
      ('provider_documents', 'provider_id', 'provider_documents'), ('provider_vehicles', 'provider_id', 'provider_vehicles'),
      ('driver_earnings', 'driver_id', 'driver_earnings'), ('ride_reviews', 'reviewer_id', 'ride_reviews'), ('corides', 'owner_id', 'corides'),
      ('coride_bookings', 'passenger_id', 'coride_bookings'),
      ('incident_reports', 'reporter_id', 'incident_reports'), ('consents', 'user_id', 'consents'), ('data_requests', 'user_id', 'data_requests'),
      ('ride_tips', 'passenger_id', 'ride_tips_given'), ('ride_tips', 'driver_id', 'ride_tips_received'),
      ('errands', 'customer_id', 'errands'), ('errands', 'driver_id', 'errands_as_courier'),
      ('errand_tips', 'customer_id', 'errand_tips_given'), ('errand_tips', 'driver_id', 'errand_tips_received'),
      ('bus_drivers', 'driver_id', 'bus_lines_allowed'), ('bus_runs', 'driver_id', 'bus_runs'),
      ('household_cycles', 'user_id', 'household_reminders'),
      ('wallet_gifts', 'sender_id', 'gifts_sent'), ('wallet_gifts', 'recipient_id', 'gifts_received'),
      ('summary_links', 'user_id', 'summary_links'), ('email_outbox', 'user_id', 'summary_emails'),
      ('vendor_members', 'user_id', 'business_memberships'), ('vendors', 'owner_id', 'businesses'),
      ('vendor_contracts', 'accepted_by', 'contracts_accepted'),
      ('shift_bookings', 'driver_id', 'courier_shifts'), ('owner_cars', 'user_id', 'my_cars'), ('ride_owner_cars', 'user_id', 'my_cars_by_trip'), ('own_car_drivers', 'user_id', 'licence_since'), ('cash_dues', 'driver_id', 'cash_commission'), ('driver_drops', 'driver_id', 'trips_not_done'), ('driver_pay_months', 'driver_id', 'minimum_income'), ('passenger_ratings', 'driver_id', 'passenger_ratings_given'), ('vehicle_space', 'driver_id', 'vehicle_space'), ('driver_photos', 'driver_id', 'profile_photo'), ('driver_loyalty', 'driver_id', 'loyalty'), ('driver_tax', 'driver_id', 'tax_withheld'), ('tax_attestations', 'driver_id', 'tax_attestations'), ('owner_files', 'owner_id', 'owner_file'), ('ride_pay_requests', 'requester_id', 'ride_payment_requests'), ('business_trips', 'user_id', 'business_trips')
    ) AS t(tbl, col, label)
  LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = src.tbl AND column_name = src.col) THEN
      EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) FROM public.%I t WHERE t.%I = $1',
                     src.tbl, src.col) INTO rows USING v_user;
      result := result || jsonb_build_object(src.label, rows);
    END IF;
  END LOOP;
  -- What a passenger said stays with the team: the driver could recognise them.
  result := jsonb_set(result, '{trips_not_done}', (SELECT coalesce(jsonb_agg(
      CASE WHEN x->>'kind' LIKE 'cancelled%' THEN x - 'asked' - 'reason' ELSE x - 'asked' END), '[]'::jsonb)
    FROM jsonb_array_elements(coalesce(result->'trips_not_done', '[]'::jsonb)) x));
  RETURN result;
END;
$function$;

REVOKE ALL ON FUNCTION public.own_car_driver_ok(uuid), public.licence_file(uuid), public.own_car_mine(), public.own_car_apply(date), public.admin_own_car_drivers(), public.admin_check_own_car_driver(uuid, boolean, text), public.declare_my_car(text, text, date, text, boolean),
  public.my_declared_car(), public.guard_owner_car(), public.owner_car(uuid), public.confirm_owner_car(uuid), public.forget_owner_car_check() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.own_car_mine(), public.own_car_apply(date), public.admin_own_car_drivers(), public.admin_check_own_car_driver(uuid, boolean, text), public.declare_my_car(text, text, date, text, boolean),
  public.my_declared_car(), public.owner_car(uuid), public.confirm_owner_car(uuid) TO authenticated;

-- The test drivers of the test project (never elsewhere): ready to try the service. The
-- fourth one is left out, to try the request and the check by the team.
INSERT INTO own_car_drivers (user_id, licence_since, status, checked_at)
SELECT u.id, '2018-01-15', 'verified', now() FROM auth.users u WHERE u.email IN ('tester.driver01@mboa.test', 'tester.driver02@mboa.test', 'tester.driver03@mboa.test')
   AND EXISTS (SELECT 1 FROM app_settings WHERE key = 'demo_wallet_topups' AND value = 'true'::jsonb) ON CONFLICT DO NOTHING;
