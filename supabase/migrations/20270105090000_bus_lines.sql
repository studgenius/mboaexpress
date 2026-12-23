-- Bus lines: minibuses and shared taxis on fixed routes (Grenada first).
-- Step A: lines, stops, fares and live buses. No payment and no booking yet.
--
-- * bus_lines / bus_line_stops: what passengers see. Fares are whole numbers
--   of the smallest unit of the LINE'S country (EC$2.50 is 250), counted from
--   the first stop.
-- * bus_drivers: which driver may run which line, decided by the team.
-- * bus_runs: a bus on its line now. Only the last position is kept, it is
--   erased at the end, and passengers never see who drives.
CREATE TABLE IF NOT EXISTS public.bus_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  country_code text NOT NULL REFERENCES public.countries(code) ON DELETE CASCADE,
  code text NOT NULL CHECK (length(btrim(code)) BETWEEN 1 AND 8),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 80),
  zone text CHECK (length(zone) <= 40),
  first_bus time, last_bus time,
  every_min int CHECK (every_min BETWEEN 1 AND 240),
  holiday_extra int NOT NULL DEFAULT 0 CHECK (holiday_extra BETWEEN 0 AND 100000),
  fares_from date, fares_until date,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  UNIQUE (country_code, code, name)
);
CREATE TABLE IF NOT EXISTS public.bus_line_stops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  line_id uuid NOT NULL REFERENCES public.bus_lines(id) ON DELETE CASCADE,
  seq smallint NOT NULL CHECK (seq BETWEEN 1 AND 60),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 80),
  lat double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  fare int CHECK (fare BETWEEN 0 AND 1000000),
  UNIQUE (line_id, seq)
);
CREATE TABLE IF NOT EXISTS public.bus_drivers (
  driver_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  line_id uuid NOT NULL REFERENCES public.bus_lines(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (driver_id, line_id)
);
CREATE TABLE IF NOT EXISTS public.bus_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  line_id uuid NOT NULL REFERENCES public.bus_lines(id) ON DELETE CASCADE,
  driver_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  direction smallint NOT NULL DEFAULT 0 CHECK (direction IN (0, 1)),
  seats text NOT NULL DEFAULT 'free' CHECK (seats IN ('free', 'few', 'full')),
  lat double precision, lng double precision, heading real,
  demo boolean NOT NULL DEFAULT false,
  started_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  CHECK (demo = (driver_id IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS bus_runs_one_per_driver ON public.bus_runs (driver_id) WHERE ended_at IS NULL AND driver_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS bus_runs_active ON public.bus_runs (line_id) WHERE ended_at IS NULL;

ALTER TABLE public.bus_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bus_line_stops ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bus_drivers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bus_runs ENABLE ROW LEVEL SECURITY;
-- Everything goes through the functions below.
REVOKE ALL ON public.bus_lines, public.bus_line_stops, public.bus_drivers, public.bus_runs FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.bus_lines, public.bus_line_stops, public.bus_drivers, public.bus_runs TO service_role;

-- A country's lines show once it is open; in a test project, straight away.
CREATE OR REPLACE FUNCTION public.bus_country_open(p_code text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM countries WHERE code = p_code AND launch_status IN ('pilot', 'live'))
      OR coalesce((SELECT value = 'true'::jsonb FROM app_settings WHERE key = 'demo_wallet_topups'), false);
$$;

CREATE OR REPLACE FUNCTION public.bus_network(p_all boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE staff boolean := p_all AND is_admin();
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', l.id, 'country', l.country_code, 'country_name', c.name, 'currency', c.currency_code, 'code', l.code, 'name', l.name, 'zone', l.zone,
      'first_bus', to_char(l.first_bus, 'HH24:MI'), 'last_bus', to_char(l.last_bus, 'HH24:MI'), 'every_min', l.every_min, 'holiday_extra', l.holiday_extra,
      'fares_from', l.fares_from, 'fares_until', l.fares_until, 'status', l.status,
      'fares_ok', (l.fares_until IS NULL OR l.fares_until >= (now() AT TIME ZONE coalesce(c.timezone, 'UTC'))::date) AND (l.fares_from IS NULL OR l.fares_from <= (now() AT TIME ZONE coalesce(c.timezone, 'UTC'))::date),
      'stops', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', s.name, 'lat', s.lat, 'lng', s.lng, 'fare', s.fare) ORDER BY s.seq), '[]') FROM bus_line_stops s WHERE s.line_id = l.id))
      ORDER BY c.name, length(l.code), l.code, l.name)
    FROM bus_lines l JOIN countries c ON c.code = l.country_code
    WHERE staff OR (l.status = 'published' AND bus_country_open(l.country_code))), '[]');
END $$;

-- Buses seen in the last 2 minutes. A test bus moves by itself, one stop a
-- minute, and always says that it is one.
CREATE OR REPLACE FUNCTION public.live_buses() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(b) FROM (
    SELECT r.id, r.line_id, r.direction, r.seats, round(r.lat::numeric, 5) AS lat, round(r.lng::numeric, 5) AS lng, r.heading, false AS demo, extract(epoch FROM now() - r.updated_at)::int AS age
    FROM bus_runs r JOIN bus_lines l ON l.id = r.line_id
    WHERE r.ended_at IS NULL AND NOT r.demo AND r.lat IS NOT NULL AND r.updated_at > now() - interval '2 minutes' AND l.status = 'published' AND bus_country_open(l.country_code)
    UNION ALL
    SELECT r.id, r.line_id, CASE WHEN k.t < k.n - 1 THEN 0 ELSE 1 END, 'free', round((a.lat + (b.lat - a.lat) * k.f)::numeric, 5), round((a.lng + (b.lng - a.lng) * k.f)::numeric, 5),
           (degrees(atan2((b.lng - a.lng) * cos(radians(a.lat)), b.lat - a.lat)) + 360)::numeric % 360, true, 0
    FROM bus_runs r JOIN bus_lines l ON l.id = r.line_id
      CROSS JOIN LATERAL (SELECT n, floor(e / 60)::int % (2 * (n - 1)) AS t, (e % 60) / 60 AS f
        FROM (SELECT (SELECT count(*)::int FROM bus_line_stops s WHERE s.line_id = r.line_id) AS n, extract(epoch FROM now() - r.started_at)::numeric AS e) z WHERE n > 1) k
      JOIN bus_line_stops a ON a.line_id = r.line_id AND a.seq = CASE WHEN k.t < k.n - 1 THEN k.t + 1 ELSE 2 * (k.n - 1) - k.t + 1 END
      JOIN bus_line_stops b ON b.line_id = r.line_id AND b.seq = CASE WHEN k.t < k.n - 1 THEN k.t + 2 ELSE 2 * (k.n - 1) - k.t END
    WHERE r.ended_at IS NULL AND r.demo AND r.started_at > now() - interval '2 hours' AND l.status = 'published' AND bus_country_open(l.country_code)) b), '[]');
END $$;

-- Driver -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.my_bus() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'code', l.code, 'name', l.name, 'from', (SELECT name FROM bus_line_stops WHERE line_id = l.id ORDER BY seq LIMIT 1),
        'to', (SELECT name FROM bus_line_stops WHERE line_id = l.id ORDER BY seq DESC LIMIT 1)) ORDER BY l.code, l.name)
      FROM bus_drivers d JOIN bus_lines l ON l.id = d.line_id WHERE d.driver_id = auth.uid() AND l.status = 'published' AND bus_country_open(l.country_code)), '[]'),
    'run', (SELECT jsonb_build_object('id', r.id, 'line_id', r.line_id, 'direction', r.direction, 'seats', r.seats, 'started_at', r.started_at, 'updated_at', CASE WHEN r.lat IS NULL THEN NULL ELSE r.updated_at END)
      FROM bus_runs r WHERE r.driver_id = auth.uid() AND r.ended_at IS NULL));
$$;

CREATE OR REPLACE FUNCTION public.bus_start(p_line uuid, p_direction int) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid := auth.uid();
BEGIN
  IF NOT EXISTS (SELECT 1 FROM bus_drivers d JOIN bus_lines l ON l.id = d.line_id JOIN profiles p ON p.id = d.driver_id
                 WHERE d.driver_id = me AND d.line_id = p_line AND p.role = 'driver' AND p.provider_status::text IN ('approved', 'active') AND l.status = 'published' AND bus_country_open(l.country_code)) THEN
    RAISE EXCEPTION 'NOT_YOUR_LINE' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM ride_requests WHERE driver_id = me AND status IN ('accepted', 'arrived', 'in_progress')) THEN RAISE EXCEPTION 'TRIP_RUNNING'; END IF;
  UPDATE bus_runs SET ended_at = now(), lat = NULL, lng = NULL, heading = NULL WHERE driver_id = me AND ended_at IS NULL;
  -- One service at a time: no ride requests while driving a line.
  UPDATE profiles SET is_online = false WHERE id = me AND is_online;
  INSERT INTO bus_runs (line_id, driver_id, direction) VALUES (p_line, me, CASE WHEN p_direction = 1 THEN 1 ELSE 0 END);
END $$;

CREATE OR REPLACE FUNCTION public.bus_ping(p_lat double precision, p_lng double precision, p_heading real DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r bus_runs%ROWTYPE; near double precision;
BEGIN
  SELECT * INTO r FROM bus_runs WHERE driver_id = auth.uid() AND ended_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'NO_RUN'; END IF;
  -- Suspended while driving: the bus leaves the map.
  IF NOT EXISTS (SELECT 1 FROM profiles WHERE id = r.driver_id AND provider_status::text IN ('approved', 'active')) THEN RAISE EXCEPTION 'NOT_YOUR_LINE' USING ERRCODE = '42501'; END IF;
  IF p_lat IS NULL OR p_lng IS NULL OR abs(p_lat) > 90 OR abs(p_lng) > 180 THEN RAISE EXCEPTION 'BAD_POSITION'; END IF;
  SELECT min(sqrt(power((lat - p_lat) * 111, 2) + power((lng - p_lng) * 111 * cos(radians(p_lat)), 2))) INTO near FROM bus_line_stops WHERE line_id = r.line_id;
  IF near IS NULL OR near > 15 THEN RAISE EXCEPTION 'FAR_FROM_LINE'; END IF;
  UPDATE bus_runs SET lat = p_lat, lng = p_lng, heading = CASE WHEN p_heading BETWEEN 0 AND 360 THEN p_heading ELSE heading END, updated_at = now() WHERE id = r.id;
END $$;

CREATE OR REPLACE FUNCTION public.bus_update(p_seats text DEFAULT NULL, p_direction int DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_seats IS NOT NULL AND p_seats NOT IN ('free', 'few', 'full') OR p_direction IS NOT NULL AND p_direction NOT IN (0, 1) THEN RAISE EXCEPTION 'BAD_VALUE'; END IF;
  UPDATE bus_runs SET seats = coalesce(p_seats, CASE WHEN p_direction IS NOT NULL THEN 'free' END, seats), direction = coalesce(p_direction, direction) WHERE driver_id = auth.uid() AND ended_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'NO_RUN'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.bus_stop() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE bus_runs SET ended_at = now(), lat = NULL, lng = NULL, heading = NULL WHERE driver_id = auth.uid() AND ended_at IS NULL;
$$;
-- Going online for rides ends the bus run.
CREATE OR REPLACE FUNCTION public.bus_end_when_online() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.is_online AND NOT coalesce(OLD.is_online, false) THEN
    UPDATE bus_runs SET ended_at = now(), lat = NULL, lng = NULL, heading = NULL WHERE driver_id = NEW.id AND ended_at IS NULL;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS bus_end_when_online ON public.profiles;
CREATE TRIGGER bus_end_when_online AFTER UPDATE OF is_online ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.bus_end_when_online();

-- Team ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_save_bus_line(p_line jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid := nullif(p_line ->> 'id', '')::uuid; s jsonb; n int := 0; stops jsonb := coalesce(p_line -> 'stops', '[]'); st text := coalesce(p_line ->> 'status', 'draft');
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF jsonb_typeof(stops) <> 'array' OR jsonb_array_length(stops) > 60 THEN RAISE EXCEPTION 'BAD_STOPS'; END IF;
  IF st = 'published' AND jsonb_array_length(stops) < 2 THEN RAISE EXCEPTION 'TWO_STOPS_NEEDED'; END IF;
  IF v IS NULL THEN
    INSERT INTO bus_lines (country_code, code, name) VALUES (p_line ->> 'country', btrim(p_line ->> 'code'), btrim(p_line ->> 'name')) RETURNING id INTO v;
  ELSIF NOT EXISTS (SELECT 1 FROM bus_lines WHERE id = v) THEN RAISE EXCEPTION 'NOT_FOUND';
  END IF;
  UPDATE bus_lines SET code = btrim(p_line ->> 'code'), name = btrim(p_line ->> 'name'), zone = nullif(btrim(coalesce(p_line ->> 'zone', '')), ''),
    first_bus = nullif(p_line ->> 'first_bus', '')::time, last_bus = nullif(p_line ->> 'last_bus', '')::time, every_min = nullif(p_line ->> 'every_min', '')::int,
    holiday_extra = coalesce(nullif(p_line ->> 'holiday_extra', '')::int, 0), fares_from = nullif(p_line ->> 'fares_from', '')::date, fares_until = nullif(p_line ->> 'fares_until', '')::date,
    status = st, updated_at = now(), updated_by = auth.uid() WHERE id = v;
  DELETE FROM bus_line_stops WHERE line_id = v;
  FOR s IN SELECT * FROM jsonb_array_elements(stops) LOOP
    n := n + 1;
    INSERT INTO bus_line_stops (line_id, seq, name, lat, lng, fare) VALUES (v, n, btrim(s ->> 'name'), (s ->> 'lat')::double precision, (s ->> 'lng')::double precision, nullif(s ->> 'fare', '')::int);
  END LOOP;
  PERFORM siem_log('admin_action', 'low', NULL, format('Bus line %s %s saved (%s, %s stops)', p_line ->> 'code', p_line ->> 'name', st, n), jsonb_build_object('line', v), 'audit', NULL, NULL);
  RETURN v;
END $$;
CREATE OR REPLACE FUNCTION public.admin_delete_bus_line(p_line uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE nm text;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  DELETE FROM bus_lines WHERE id = p_line AND status = 'draft' RETURNING code || ' ' || name INTO nm;
  IF nm IS NULL THEN RAISE EXCEPTION 'UNPUBLISH_FIRST'; END IF;
  PERFORM siem_log('admin_action', 'low', NULL, 'Bus line deleted: ' || nm, '{}', 'audit', NULL, NULL);
END $$;
-- Drivers of a line, buses running on it.
CREATE OR REPLACE FUNCTION public.admin_bus_team(p_line uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'drivers', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'running', EXISTS (SELECT 1 FROM bus_runs r WHERE r.driver_id = p.id AND r.line_id = p_line AND r.ended_at IS NULL)) ORDER BY p.full_name)
      FROM bus_drivers d JOIN profiles p ON p.id = d.driver_id WHERE d.line_id = p_line), '[]'),
    'demo', EXISTS (SELECT 1 FROM bus_runs WHERE line_id = p_line AND demo AND ended_at IS NULL AND started_at > now() - interval '2 hours'));
END $$;
CREATE OR REPLACE FUNCTION public.admin_find_bus_driver(p_search text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF length(btrim(coalesce(p_search, ''))) < 2 THEN RETURN '[]'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'name', full_name)) FROM (SELECT id, full_name FROM profiles
    WHERE role = 'driver' AND provider_status::text IN ('approved', 'active') AND position(lower(btrim(p_search)) IN lower(coalesce(full_name, ''))) > 0 ORDER BY full_name LIMIT 8) q), '[]');
END $$;
CREATE OR REPLACE FUNCTION public.admin_set_bus_driver(p_line uuid, p_driver uuid, p_on boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF p_on THEN
    IF NOT EXISTS (SELECT 1 FROM profiles WHERE id = p_driver AND role = 'driver' AND provider_status::text IN ('approved', 'active')) THEN RAISE EXCEPTION 'DRIVER_NOT_APPROVED'; END IF;
    INSERT INTO bus_drivers (driver_id, line_id) VALUES (p_driver, p_line) ON CONFLICT DO NOTHING;
  ELSE
    DELETE FROM bus_drivers WHERE driver_id = p_driver AND line_id = p_line;
    UPDATE bus_runs SET ended_at = now(), lat = NULL, lng = NULL, heading = NULL WHERE driver_id = p_driver AND line_id = p_line AND ended_at IS NULL;
  END IF;
  PERFORM siem_log('admin_action', 'low', p_driver, CASE WHEN p_on THEN 'Driver allowed on a bus line' ELSE 'Driver removed from a bus line' END, jsonb_build_object('line', p_line), 'audit', NULL, NULL);
END $$;
CREATE OR REPLACE FUNCTION public.admin_bus_demo(p_line uuid, p_on boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  -- Invented buses belong to test projects, never in front of real passengers.
  IF p_on AND NOT coalesce((SELECT value = 'true'::jsonb FROM app_settings WHERE key = 'demo_wallet_topups'), false) THEN RAISE EXCEPTION 'TEST_PROJECT_ONLY'; END IF;
  UPDATE bus_runs SET ended_at = now() WHERE line_id = p_line AND demo AND ended_at IS NULL;
  IF p_on THEN INSERT INTO bus_runs (line_id, demo) VALUES (p_line, true); END IF;
END $$;

-- Forgotten runs stop after 30 minutes without a position; old ones go after 90 days.
CREATE OR REPLACE FUNCTION public.bus_sweep() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE bus_runs SET ended_at = now(), lat = NULL, lng = NULL, heading = NULL
    WHERE ended_at IS NULL AND ((NOT demo AND updated_at < now() - interval '30 minutes') OR (demo AND started_at < now() - interval '2 hours'));
  DELETE FROM bus_runs WHERE ended_at < now() - interval '90 days';
  DELETE FROM bus_drivers d USING profiles p WHERE p.id = d.driver_id AND p.role <> 'driver';
$$;
-- Account deletion and the copy of one's data include the buses.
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
                           'notification_preferences', 'user_languages', 'ride_quotes'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('DELETE FROM public.%I WHERE user_id = $1', t) USING p_user;
    END IF;
  END LOOP;

  -- Records kept for legal / accounting reasons: identity stripped.
  UPDATE ride_requests SET pickup_note = NULL, pickup_landmark = NULL,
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
      ('shift_bookings', 'driver_id', 'courier_shifts'), ('passenger_ratings', 'driver_id', 'passenger_ratings_given'), ('vehicle_space', 'driver_id', 'vehicle_space'), ('driver_photos', 'driver_id', 'profile_photo'), ('driver_loyalty', 'driver_id', 'loyalty'), ('driver_tax', 'driver_id', 'tax_withheld'), ('tax_attestations', 'driver_id', 'tax_attestations'), ('owner_files', 'owner_id', 'owner_file'), ('ride_pay_requests', 'requester_id', 'ride_payment_requests')
    ) AS t(tbl, col, label)
  LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = src.tbl AND column_name = src.col) THEN
      EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) FROM public.%I t WHERE t.%I = $1',
                     src.tbl, src.col) INTO rows USING v_user;
      result := result || jsonb_build_object(src.label, rows);
    END IF;
  END LOOP;
  RETURN result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.ensure_timers()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE t record; n int := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN RETURN 0; END IF;
  FOR t IN SELECT * FROM (VALUES
    ('mboa-dispatch', '* * * * *', 'SELECT public.dispatch_sweep(); SELECT public.job_sweep()'),
    ('mboa-shifts', '* * * * *', 'SELECT public.shift_sweep()'),
    ('mboa-vehicle-scan', '*/10 * * * *', 'SELECT public.vehicle_scan()'),
    ('mboa-send', '* * * * *', 'SELECT public.call_function(''push-send''); SELECT public.call_function(''summary-mailer'')'),
    ('mboa-shelf-hold', '* * * * *', 'SELECT public.shelf_hold_sweep()'),
    ('mboa-resilience-sweep', '*/5 * * * *', 'SELECT public.resilience_sweep()'),
    ('mboa-security-scan', '7 * * * *', 'SELECT public.run_security_scan()'),
    ('mboaexpress-privacy-daily', '30 2 * * *', 'SELECT public.process_due_deletions(); SELECT public.purge_expired_personal_data()'),
    ('mboa-device-retention', '17 3 * * *', 'SELECT public.device_retention()'),
    ('mboa-expire-gifts', '20 3 * * *', 'SELECT public.expire_gifts()'),
    ('mboa-clean-summaries', '40 3 * * *', 'SELECT public.clean_summaries()'),
    ('mboa-loyalty', '45 2 * * *', 'SELECT public.loyalty_sweep()'),
    ('mboa-rules', '10 5 * * *', 'SELECT public.rules_sweep()'),
    ('mboa-buses', '*/10 * * * *', 'SELECT public.bus_sweep()'),
    ('mboa-dispatch-clean', '50 3 * * *', 'SELECT public.dispatch_clean()'),
    ('mboa-household-reminders', '0 8 * * *', 'SELECT public.queue_household_reminders()')) x(name, at, cmd) LOOP
    PERFORM cron.schedule(t.name, t.at, t.cmd);
    n := n + 1;
  END LOOP;
  RETURN n;
END $function$;

SELECT public.ensure_timers();

REVOKE ALL ON FUNCTION public.bus_country_open(text), public.bus_network(boolean), public.live_buses(), public.my_bus(), public.bus_start(uuid, int), public.bus_ping(double precision, double precision, real),
  public.bus_update(text, int), public.bus_stop(), public.bus_end_when_online(), public.admin_save_bus_line(jsonb), public.admin_delete_bus_line(uuid), public.admin_bus_team(uuid), public.admin_find_bus_driver(text),
  public.admin_set_bus_driver(uuid, uuid, boolean), public.admin_bus_demo(uuid, boolean), public.bus_sweep(), public.ensure_timers() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bus_network(boolean), public.live_buses(), public.my_bus(), public.bus_start(uuid, int), public.bus_ping(double precision, double precision, real),
  public.bus_update(text, int), public.bus_stop(), public.admin_save_bus_line(jsonb), public.admin_delete_bus_line(uuid), public.admin_bus_team(uuid), public.admin_find_bus_driver(text),
  public.admin_set_bus_driver(uuid, uuid, boolean), public.admin_bus_demo(uuid, boolean) TO authenticated;

-- Grenada: main routes and last known fares (Grenada Transport Commission site,
-- grenadabus.com). New official fares apply from 1 January 2027, so these stop
-- showing on 31 December 2026 until the team enters the new ones. Positions of
-- the stops are approximate: to be checked with the bus association.
DO $$ DECLARE x record; v uuid; BEGIN
  IF NOT EXISTS (SELECT 1 FROM countries WHERE code = 'GD') OR EXISTS (SELECT 1 FROM bus_lines WHERE country_code = 'GD') THEN RETURN; END IF;
  FOR x IN SELECT * FROM (VALUES
  ('1', 'Grand Anse and Calliste via Lagoon', 'Zone 1', '[{"name": "St. George''s bus terminal", "lat": 12.0537, "lng": -61.754, "fare": null}, {"name": "Lagoon Road", "lat": 12.043, "lng": -61.748, "fare": 250}, {"name": "Grand Anse", "lat": 12.0205, "lng": -61.76, "fare": 250}, {"name": "Calliste", "lat": 12.008, "lng": -61.774, "fare": 250}]'::jsonb),
  ('1', 'Grand Anse and Calliste via Belmont', 'Zone 1', '[{"name": "St. George''s bus terminal", "lat": 12.0537, "lng": -61.754, "fare": null}, {"name": "Belmont", "lat": 12.038, "lng": -61.7475, "fare": 250}, {"name": "Grand Anse", "lat": 12.0205, "lng": -61.76, "fare": 250}, {"name": "Calliste", "lat": 12.008, "lng": -61.774, "fare": 250}]'::jsonb),
  ('2', 'Woburn via Springs', 'Zone 2', '[{"name": "St. George''s bus terminal", "lat": 12.0537, "lng": -61.754, "fare": null}, {"name": "Springs", "lat": 12.036, "lng": -61.742, "fare": 250}, {"name": "Woodlands", "lat": 12.024, "lng": -61.733, "fare": 250}, {"name": "Woburn", "lat": 12.012, "lng": -61.73, "fare": 250}]'::jsonb),
  ('2', 'Grenville via Westerhall', 'Zone 2', '[{"name": "St. George''s bus terminal", "lat": 12.0537, "lng": -61.754, "fare": null}, {"name": "Calivigny", "lat": 12.019, "lng": -61.715, "fare": null}, {"name": "Westerhall", "lat": 12.023, "lng": -61.703, "fare": 300}, {"name": "Grenville", "lat": 12.1228, "lng": -61.625, "fare": 600}]'::jsonb),
  ('3', 'Marian via Morne Jaloux', 'Zone 3', '[{"name": "St. George''s bus terminal", "lat": 12.0537, "lng": -61.754, "fare": null}, {"name": "Richmond Hill", "lat": 12.046, "lng": -61.739, "fare": 250}, {"name": "Morne Jaloux", "lat": 12.036, "lng": -61.732, "fare": 250}, {"name": "Marian", "lat": 12.027, "lng": -61.721, "fare": 250}]'::jsonb),
  ('4', 'Vincennes via St. Paul''s', 'Zone 4', '[{"name": "St. George''s bus terminal", "lat": 12.0537, "lng": -61.754, "fare": null}, {"name": "St. Paul''s", "lat": 12.053, "lng": -61.713, "fare": 250}, {"name": "Perdmontemps", "lat": 12.047, "lng": -61.693, "fare": 300}, {"name": "Vincennes", "lat": 12.048, "lng": -61.68, "fare": 350}]'::jsonb),
  ('5', 'Sauteurs via Gouyave', 'Zone 5', '[{"name": "St. George''s bus terminal", "lat": 12.0537, "lng": -61.754, "fare": null}, {"name": "Gouyave", "lat": 12.1646, "lng": -61.7297, "fare": 450}, {"name": "Victoria", "lat": 12.1902, "lng": -61.7066, "fare": 450}, {"name": "Sauteurs", "lat": 12.2186, "lng": -61.6392, "fare": 600}]'::jsonb),
  ('5', 'Gouyave via Concord', 'Zone 5', '[{"name": "St. George''s bus terminal", "lat": 12.0537, "lng": -61.754, "fare": null}, {"name": "Concord", "lat": 12.116, "lng": -61.728, "fare": 350}, {"name": "Grand Roy", "lat": 12.133, "lng": -61.74, "fare": 450}, {"name": "Gouyave", "lat": 12.1646, "lng": -61.7297, "fare": 450}]'::jsonb),
  ('6', 'Grenville via Grand Etang', 'Zone 6', '[{"name": "St. George''s bus terminal", "lat": 12.0537, "lng": -61.754, "fare": null}, {"name": "Grand Etang", "lat": 12.095, "lng": -61.696, "fare": 300}, {"name": "Birch Grove", "lat": 12.111, "lng": -61.669, "fare": 400}, {"name": "Grenville", "lat": 12.1228, "lng": -61.625, "fare": 600}]'::jsonb),
  ('7', 'New Hampshire via Annandale', 'Zone 7', '[{"name": "St. George''s bus terminal", "lat": 12.0537, "lng": -61.754, "fare": null}, {"name": "Annandale", "lat": 12.088, "lng": -61.715, "fare": null}, {"name": "New Hampshire", "lat": 12.085, "lng": -61.727, "fare": null}]'::jsonb),
  ('8', 'Happy Hill via Fontenoy', 'Zone 8', '[{"name": "St. George''s bus terminal", "lat": 12.0537, "lng": -61.754, "fare": null}, {"name": "Cherry Hill", "lat": 12.064, "lng": -61.748, "fare": null}, {"name": "Fontenoy", "lat": 12.073, "lng": -61.751, "fare": null}, {"name": "Happy Hill", "lat": 12.086, "lng": -61.748, "fare": null}]'::jsonb),
  ('9', 'Grenville to Sauteurs via Tivoli', 'Zone 9', '[{"name": "Grenville", "lat": 12.1228, "lng": -61.625, "fare": null}, {"name": "Paradise", "lat": 12.139, "lng": -61.621, "fare": null}, {"name": "Tivoli", "lat": 12.165, "lng": -61.617, "fare": null}, {"name": "Hermitage", "lat": 12.179, "lng": -61.628, "fare": null}, {"name": "Sauteurs", "lat": 12.2186, "lng": -61.6392, "fare": null}]'::jsonb)
  ) t(code, name, zone, stops) LOOP
    INSERT INTO bus_lines (country_code, code, name, zone, fares_until, status) VALUES ('GD', x.code, x.name, x.zone, '2026-12-31', 'published') RETURNING id INTO v;
    INSERT INTO bus_line_stops (line_id, seq, name, lat, lng, fare)
      SELECT v, o, s ->> 'name', (s ->> 'lat')::double precision, (s ->> 'lng')::double precision, (s ->> 'fare')::int FROM jsonb_array_elements(x.stops) WITH ORDINALITY e(s, o);
  END LOOP;
END $$;
