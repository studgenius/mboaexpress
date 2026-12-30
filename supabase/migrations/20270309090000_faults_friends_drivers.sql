/* Three things of 30 December: the team learns when a page fails, a passenger brings a friend, a passenger keeps a driver. */

-- ===== 1. Faults of the app =====
CREATE TABLE IF NOT EXISTS public.app_errors (
  hash text PRIMARY KEY, message text NOT NULL, page text, stack text, times int NOT NULL DEFAULT 1, first_at timestamptz NOT NULL DEFAULT now(), last_at timestamptz NOT NULL DEFAULT now(),
  version text, phones jsonb NOT NULL DEFAULT '{}', roles jsonb NOT NULL DEFAULT '{}', solved_at timestamptz, told_at timestamptz);
CREATE TABLE IF NOT EXISTS public.app_error_people (hash text NOT NULL REFERENCES public.app_errors(hash) ON DELETE CASCADE, user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE, day date NOT NULL DEFAULT current_date, n int NOT NULL DEFAULT 1, PRIMARY KEY (hash, user_id, day));
CREATE INDEX IF NOT EXISTS app_error_people_day ON public.app_error_people (user_id, day);
ALTER TABLE public.app_errors ENABLE ROW LEVEL SECURITY; ALTER TABLE public.app_error_people ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_errors, public.app_error_people FROM PUBLIC, anon, authenticated; GRANT ALL ON public.app_errors, public.app_error_people TO service_role;

/* Names, numbers and addresses that an error message may carry are taken out before it is kept. */
CREATE OR REPLACE FUNCTION public.clean_error(p text, p_max int) RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT left(regexp_replace(regexp_replace(regexp_replace(regexp_replace(coalesce(p, ''), '[0-9a-f]{8}-[0-9a-f-]{27}', '<id>', 'gi'), '[^\s@]+@[^\s@]+', '<mail>', 'g'), '(eyJ|Bearer )[A-Za-z0-9._-]+', '<key>', 'g'), '\+?[0-9][0-9 .]{6,}[0-9]', '<number>', 'g'), p_max); $$;
CREATE OR REPLACE FUNCTION public.report_app_error(p_message text, p_page text, p_stack text DEFAULT NULL, p_version text DEFAULT NULL, p_phone text DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE u uuid := auth.uid(); m text := clean_error(p_message, 300); h text; pg text := left(regexp_replace(coalesce(p_page, ''), '[^a-z_-]', '', 'gi'), 30); ph text := CASE WHEN p_phone IN ('iphone', 'android', 'computer') THEN p_phone ELSE 'other' END;
  r text := coalesce((SELECT role FROM profiles WHERE id = auth.uid()), 'visitor'); e app_errors%ROWTYPE; a record;
BEGIN
  IF u IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  -- Twenty a day for one person: a fault in a loop does not fill the table.
  IF btrim(m) = '' OR (SELECT coalesce(sum(n), 0) FROM app_error_people WHERE user_id = u AND day = current_date) >= 20 THEN RETURN; END IF;
  h := md5(regexp_replace(m, '[0-9]+', '#', 'g') || '|' || pg);
  IF NOT EXISTS (SELECT 1 FROM app_errors WHERE hash = h) AND (SELECT count(*) FROM app_errors WHERE first_at > now() - interval '1 day') >= 300 THEN RETURN; END IF;
  INSERT INTO app_errors (hash, message, page, stack, version, phones, roles) VALUES (h, m, pg, clean_error(p_stack, 1200), left(regexp_replace(coalesce(p_version, ''), '[^0-9a-z.+-]', '', 'gi'), 20), jsonb_build_object(ph, 1), jsonb_build_object(r, 1))
  ON CONFLICT (hash) DO UPDATE SET times = app_errors.times + 1, last_at = now(), version = excluded.version, stack = coalesce(nullif(excluded.stack, ''), app_errors.stack),
    phones = app_errors.phones || jsonb_build_object(ph, coalesce((app_errors.phones ->> ph)::int, 0) + 1), roles = app_errors.roles || jsonb_build_object(r, coalesce((app_errors.roles ->> r)::int, 0) + 1)
  RETURNING * INTO e;
  INSERT INTO app_error_people (hash, user_id) VALUES (h, u) ON CONFLICT (hash, user_id, day) DO UPDATE SET n = app_error_people.n + 1;
  -- A new fault, or one that was said to be solved: the team is told, once a day at most for each.
  IF (e.told_at IS NULL OR e.solved_at IS NOT NULL) AND coalesce(e.told_at, '-infinity') < now() - interval '1 day' THEN
    UPDATE app_errors SET told_at = now(), solved_at = NULL WHERE hash = h;
    FOR a IN SELECT DISTINCT p.id, lower(p.language) LIKE 'en%' AS en FROM profiles p JOIN push_subscriptions s ON s.user_id = p.id WHERE p.role = 'admin' LOOP
      PERFORM push_notify(a.id, CASE WHEN a.en THEN 'A page failed' ELSE 'Une page a échoué' END, coalesce(nullif(pg, ''), 'app') || ': ' || left(m, 100), '/?open=aiscanner', 'fault-' || left(h, 8), 240);
    END LOOP;
  ELSIF e.solved_at IS NOT NULL THEN UPDATE app_errors SET solved_at = NULL WHERE hash = h;
  END IF;
END $$;
CREATE OR REPLACE FUNCTION public.admin_app_errors() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object('week', (SELECT coalesce(sum(n), 0) FROM app_error_people WHERE day > current_date - 7), 'people', (SELECT count(DISTINCT user_id) FROM app_error_people WHERE day > current_date - 7),
    'daily', (SELECT jsonb_agg(jsonb_build_object('day', g::date, 'n', (SELECT coalesce(sum(n), 0) FROM app_error_people WHERE day = g::date)) ORDER BY g) FROM generate_series(current_date - 13, current_date, interval '1 day') g),
    'list', (SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.solved_at NULLS FIRST, x.people DESC, x.last_at DESC), '[]') FROM (SELECT e.hash, e.message, e.page, e.stack, e.times, e.first_at, e.last_at, e.version, e.phones, e.roles, e.solved_at, (SELECT count(DISTINCT user_id) FROM app_error_people p WHERE p.hash = e.hash) AS people
      FROM app_errors e ORDER BY e.solved_at NULLS FIRST, e.last_at DESC LIMIT 60) x));
END $$;
CREATE OR REPLACE FUNCTION public.admin_solve_error(p_hash text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  UPDATE app_errors SET solved_at = now() WHERE hash = p_hash; RETURN admin_app_errors();
END $$;

-- ===== 2. Bring a friend: points for both, once the friend has paid a first ride =====
INSERT INTO public.app_settings (key, value) VALUES ('invites', '{"on": true, "inviter": 500, "friend": 500, "min_fare": 1000, "per_month": 10, "month_budget": 50000, "days": 60}') ON CONFLICT (key) DO NOTHING;
CREATE TABLE IF NOT EXISTS public.invite_codes (user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE, code text NOT NULL UNIQUE, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS public.invites (friend_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE, inviter_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE, joined_at timestamptz NOT NULL DEFAULT now(),
  state text NOT NULL DEFAULT 'joined' CHECK (state IN ('joined', 'paid', 'refused')), ride_id uuid REFERENCES public.ride_requests(id) ON DELETE SET NULL, paid_at timestamptz, inviter_points int NOT NULL DEFAULT 0, friend_points int NOT NULL DEFAULT 0, why text, CHECK (friend_id <> inviter_id));
CREATE INDEX IF NOT EXISTS invites_inviter ON public.invites (inviter_id);
ALTER TABLE public.invite_codes ENABLE ROW LEVEL SECURITY; ALTER TABLE public.invites ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.invite_codes, public.invites FROM PUBLIC, anon, authenticated; GRANT ALL ON public.invite_codes, public.invites TO service_role;
ALTER TABLE public.passenger_points DROP CONSTRAINT IF EXISTS passenger_points_kind_check;
ALTER TABLE public.passenger_points ADD CONSTRAINT passenger_points_kind_check CHECK (kind = ANY (ARRAY['trip', 'expired', 'invite']));
CREATE OR REPLACE FUNCTION public.invite_setting(p_key text, p_default numeric) RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ SELECT coalesce((SELECT (value ->> p_key)::numeric FROM app_settings WHERE key = 'invites'), p_default); $$;
CREATE OR REPLACE FUNCTION public.invites_open() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ SELECT coalesce((SELECT (value ->> 'on')::boolean FROM app_settings WHERE key = 'invites'), false) AND points_setting('enabled', 0) = 1; $$;
CREATE OR REPLACE FUNCTION public.invites_spent() RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ SELECT coalesce(sum(inviter_points + friend_points), 0) FROM invites WHERE state = 'paid' AND paid_at >= date_trunc('month', now()); $$;
CREATE OR REPLACE FUNCTION public.invite_state(p_user uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('on', invites_open(), 'code', (SELECT code FROM invite_codes WHERE user_id = p_user), 'inviter', invite_setting('inviter', 500), 'friend', invite_setting('friend', 500), 'min_fare', invite_setting('min_fare', 1000), 'per_month', invite_setting('per_month', 10), 'days', invite_setting('days', 60),
    'joined', (SELECT count(*) FROM invites WHERE inviter_id = p_user AND state = 'joined'), 'paid', (SELECT count(*) FROM invites WHERE inviter_id = p_user AND state = 'paid'), 'earned', (SELECT coalesce(sum(inviter_points), 0) FROM invites WHERE inviter_id = p_user),
    'mine', (SELECT state FROM invites WHERE friend_id = p_user),
    'can_enter', NOT EXISTS (SELECT 1 FROM invites WHERE friend_id = p_user) AND NOT EXISTS (SELECT 1 FROM ride_requests WHERE user_id = p_user AND status = 'completed') AND (SELECT created_at > now() - interval '30 days' FROM profiles WHERE id = p_user)); $$;
CREATE OR REPLACE FUNCTION public.my_invites() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE u uuid := auth.uid(); c text; i int := 0;
BEGIN
  IF u IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  -- The code says nothing about the person: no name, no number. Letters that look alike are left out.
  WHILE invites_open() AND i < 8 AND EXISTS (SELECT 1 FROM profiles WHERE id = u AND role = 'customer') AND NOT EXISTS (SELECT 1 FROM invite_codes WHERE user_id = u) LOOP
    SELECT 'MB' || string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', 1 + floor(random() * 31)::int, 1), '') INTO c FROM generate_series(1, 6);
    INSERT INTO invite_codes (user_id, code) VALUES (u, c) ON CONFLICT DO NOTHING; i := i + 1;
  END LOOP;
  RETURN invite_state(u);
END $$;
CREATE OR REPLACE FUNCTION public.use_invite(p_code text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE u uuid := auth.uid(); v uuid;
BEGIN
  IF u IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF NOT invites_open() THEN RAISE EXCEPTION 'INVITE_CLOSED: invitations are closed for now'; END IF;
  IF NOT EXISTS (SELECT 1 FROM profiles WHERE id = u AND role = 'customer') OR NOT (invite_state(u) ->> 'can_enter')::boolean THEN RAISE EXCEPTION 'INVITE_LATE: a code is for a new passenger, before the first ride'; END IF;
  SELECT user_id INTO v FROM invite_codes WHERE code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  -- Same words for a wrong code and for one's own phone: nothing to guess from the answer.
  IF v IS NULL OR v = u OR share_a_device(v, u) THEN RAISE EXCEPTION 'INVITE_UNKNOWN: this code cannot be used here'; END IF;
  INSERT INTO invites (friend_id, inviter_id) VALUES (u, v) ON CONFLICT DO NOTHING;
  RETURN invite_state(u);
END $$;
CREATE OR REPLACE FUNCTION public.invite_on_ride() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE i invites%ROWTYPE; a int; b int; en boolean;
BEGIN
  IF NEW.status <> 'completed' OR NEW.payment_status IS DISTINCT FROM 'paid' OR NEW.driver_id IS NULL OR coalesce(NEW.fare, 0) < invite_setting('min_fare', 1000) THEN RETURN NULL; END IF;
  SELECT * INTO i FROM invites WHERE friend_id = NEW.user_id AND state = 'joined' FOR UPDATE;
  IF i.friend_id IS NULL OR NOT invites_open() OR i.joined_at < now() - make_interval(days => invite_setting('days', 60)::int) THEN RETURN NULL; END IF;
  -- Nobody earns with a second account: not on the same phone, not with the inviter at the wheel.
  IF share_a_device(i.inviter_id, i.friend_id) OR NEW.driver_id = i.inviter_id OR share_a_device(NEW.driver_id, i.friend_id) THEN UPDATE invites SET state = 'refused', why = 'same phone' WHERE friend_id = i.friend_id; RETURN NULL; END IF;
  a := CASE WHEN (SELECT count(*) FROM invites WHERE inviter_id = i.inviter_id AND state = 'paid' AND paid_at >= date_trunc('month', now())) < invite_setting('per_month', 10) THEN invite_setting('inviter', 500)::int ELSE 0 END; b := invite_setting('friend', 500)::int;
  PERFORM pg_advisory_xact_lock(hashtext('invites'));
  IF invites_spent() + a + b > invite_setting('month_budget', 50000) THEN RETURN NULL; END IF; -- next month, with the next ride
  UPDATE invites SET state = 'paid', paid_at = now(), ride_id = NEW.id, inviter_points = a, friend_points = b WHERE friend_id = i.friend_id;
  IF b > 0 THEN INSERT INTO passenger_points (user_id, points, kind) VALUES (i.friend_id, b, 'invite'); END IF;
  IF a > 0 THEN INSERT INTO passenger_points (user_id, points, kind) VALUES (i.inviter_id, a, 'invite');
    en := lower((SELECT language FROM profiles WHERE id = i.inviter_id)) LIKE 'en%';
    PERFORM push_notify(i.inviter_id, CASE WHEN en THEN 'Thank you!' ELSE 'Merci !' END, CASE WHEN en THEN 'A friend took a first ride: ' || a || ' points for you.' ELSE 'Un ami a fait sa première course : ' || a || ' points pour vous.' END, '/?open=promotions', 'invite', 1440);
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS invite_on_ride ON public.ride_requests;
CREATE TRIGGER invite_on_ride AFTER UPDATE OF status, payment_status ON public.ride_requests FOR EACH ROW EXECUTE FUNCTION public.invite_on_ride();
CREATE OR REPLACE FUNCTION public.admin_invites() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT value FROM app_settings WHERE key = 'invites') || jsonb_build_object('stats', jsonb_build_object('codes', (SELECT count(*) FROM invite_codes), 'joined', (SELECT count(*) FROM invites), 'paid', (SELECT count(*) FROM invites WHERE state = 'paid'), 'refused', (SELECT count(*) FROM invites WHERE state = 'refused'), 'spent', invites_spent()));
END $$;
CREATE OR REPLACE FUNCTION public.admin_set_invites(p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c jsonb := (SELECT value FROM app_settings WHERE key = 'invites'); x record; v numeric;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  FOR x IN SELECT * FROM (VALUES ('inviter', 0, 5000), ('friend', 0, 5000), ('min_fare', 500, 20000), ('per_month', 1, 100), ('month_budget', 0, 20000000), ('days', 7, 180)) t(k, lo, hi) LOOP
    CONTINUE WHEN p -> x.k IS NULL; v := (p ->> x.k)::numeric;
    IF v IS NULL OR v <> trunc(v) OR v NOT BETWEEN x.lo AND x.hi THEN RAISE EXCEPTION 'OUT_OF_RANGE: % is between % and %', x.k, x.lo, x.hi; END IF;
    c := jsonb_set(c, ARRAY[x.k], to_jsonb(v::int));
  END LOOP;
  IF p ? 'on' THEN c := jsonb_set(c, '{on}', to_jsonb(coalesce((p ->> 'on')::boolean, false))); END IF;
  UPDATE app_settings SET value = c, updated_at = now() WHERE key = 'invites'; PERFORM siem_log('admin_action', 'low', auth.uid(), 'Invitations changed', c, 'audit'); RETURN admin_invites();
END $$;

-- ===== 3. My drivers: asked first when they are near =====
CREATE TABLE IF NOT EXISTS public.favourite_drivers (user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE, driver_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, driver_id));
CREATE INDEX IF NOT EXISTS favourite_drivers_driver ON public.favourite_drivers (driver_id);
ALTER TABLE public.favourite_drivers ENABLE ROW LEVEL SECURITY; REVOKE ALL ON public.favourite_drivers FROM PUBLIC, anon, authenticated; GRANT ALL ON public.favourite_drivers TO service_role;
CREATE OR REPLACE FUNCTION public.my_drivers() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  -- A first name, never the plate, the number or the position: those come with a trip.
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', split_part(p.full_name, ' ', 1), 'kind', CASE WHEN p.vehicle_type ILIKE '%moto%' THEN 'moto' ELSE 'car' END, 'rating', round(p.rating, 1), 'trips', (SELECT count(*) FROM ride_requests r WHERE r.user_id = f.user_id AND r.driver_id = p.id AND r.status = 'completed'), 'active', p.provider_status IN ('approved', 'active')) ORDER BY f.created_at DESC), '[]')
    FROM favourite_drivers f JOIN profiles p ON p.id = f.driver_id WHERE f.user_id = auth.uid(); $$;
CREATE OR REPLACE FUNCTION public.keep_driver(p_driver uuid, p_on boolean) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF NOT coalesce(p_on, false) THEN DELETE FROM favourite_drivers WHERE user_id = auth.uid() AND driver_id = p_driver; RETURN my_drivers(); END IF;
  IF NOT EXISTS (SELECT 1 FROM ride_requests WHERE user_id = auth.uid() AND driver_id = p_driver AND status = 'completed') THEN RAISE EXCEPTION 'KEEP_AFTER_TRIP: you can keep a driver after a trip together'; END IF;
  IF (SELECT count(*) FROM favourite_drivers WHERE user_id = auth.uid() AND driver_id <> p_driver) >= 10 THEN RAISE EXCEPTION 'KEEP_FULL: ten drivers at most, remove one first'; END IF;
  INSERT INTO favourite_drivers (user_id, driver_id) VALUES (auth.uid(), p_driver) ON CONFLICT DO NOTHING; RETURN my_drivers();
END $$;
/* A driver sees how many people keep them, never who, and only from three. */
CREATE OR REPLACE FUNCTION public.my_fans() RETURNS int LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ SELECT CASE WHEN count(*) >= 3 THEN count(*)::int ELSE 0 END FROM favourite_drivers WHERE driver_id = auth.uid(); $$;
CREATE OR REPLACE FUNCTION public.dispatch_job(p_kind text, p_job uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE d job_dispatch%ROWTYPE; r record; w int; n int := 0; mins numeric; radius double precision; lim int;
  la double precision; ln double precision; pay int; a text; b text; bags int := 0; pax int := 1; at_time timestamptz; ref text;
  hour int := extract(hour FROM now() AT TIME ZONE 'Africa/Douala');
BEGIN
  IF public.dispatch_setting('enabled', 1) <= 0 THEN RETURN 0; END IF;
  SELECT * INTO d FROM job_dispatch WHERE kind = p_kind AND job_id = p_job FOR UPDATE;
  IF d.job_id IS NULL OR d.from_at > now() THEN RETURN 0; END IF;
  IF p_kind = 'ride' THEN
    SELECT q.pickup_lat, q.pickup_lng, q.fare, split_part(q.pickup, ',', 1), split_part(q.destination, ',', 1), coalesce(q.luggage_count, 0), coalesce(q.passenger_count, 1), q.scheduled_time, 'Ride'
      INTO la, ln, pay, a, b, bags, pax, at_time, ref FROM ride_requests q WHERE q.id = p_job AND q.status = 'searching' AND q.driver_id IS NULL;
  ELSE
    SELECT v.lat, v.lng, (s.delivery_fee - round(s.delivery_fee * public.parcel_setting('courier_commission_pct', 15) / 100.0))::int, v.name, split_part(s.address, ',', 1), 0, 1, NULL::timestamptz, s.ref
      INTO la, ln, pay, a, b, bags, pax, at_time, ref FROM parcel_shipments s JOIN vendors v ON v.id = s.forwarder_id
     WHERE s.id = p_job AND s.status = 'ready' AND s.delivery_mode = 'home' AND s.courier_id IS NULL;
  END IF;
  IF NOT FOUND THEN DELETE FROM job_dispatch WHERE kind = p_kind AND job_id = p_job; RETURN 0; END IF;
  IF p_kind = 'ride' AND EXISTS (SELECT 1 FROM ride_requests x WHERE x.id = p_job AND public.waits_for_card(x.payment_method, x.payment_status)) THEN RETURN 0; END IF;
  mins := extract(epoch FROM now() - d.from_at) / 60;

  w := d.wave;
  LOOP
    w := least(w + 1, 3);
    radius := 1000 * CASE w WHEN 1 THEN public.dispatch_setting('near_km', 3) WHEN 2 THEN public.dispatch_setting('wide_km', 6) ELSE public.dispatch_setting('max_km', 15) END;
    lim := CASE w WHEN 1 THEN public.dispatch_setting('near_couriers', 5) WHEN 2 THEN public.dispatch_setting('wide_couriers', 15) ELSE 100 END;
    INSERT INTO job_offers (kind, job_id, driver_id, wave, distance_m)
    SELECT p_kind, p_job, c.id, w, round(c.dist)::int FROM (
      SELECT p.id, CASE WHEN l.updated_at > now() - interval '30 minutes' THEN public.geo_distance_m(l.latitude, l.longitude, la, ln) END AS dist, p_kind = 'parcel' AND public.on_shift(p.id, la, ln) AS shift, p_kind = 'ride' AND EXISTS (SELECT 1 FROM ride_requests q JOIN favourite_drivers f ON f.user_id = q.user_id AND f.driver_id = p.id WHERE q.id = p_job) AS fav
        FROM profiles p LEFT JOIN user_locations l ON l.user_id = p.id
       WHERE p.role IN ('driver', 'owner') AND p.provider_status IN ('approved', 'active')
         AND (p.is_online OR (w = 3 AND NOT p.offline_by_choice AND hour BETWEEN 6 AND 21 AND EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = p.id)))
         AND NOT EXISTS (SELECT 1 FROM job_offers o WHERE o.kind = p_kind AND o.job_id = p_job AND o.driver_id = p.id)
         AND public.job_driver_ok(p_kind, p_job, p.id) AND CASE WHEN p_kind = 'ride' AND EXISTS (SELECT 1 FROM ride_requests q WHERE q.id = p_job AND q.service_type = 'coride') THEN (public.taxi_fit(p.id, p_job) ->> 'ok')::boolean ELSE NOT public.courier_busy(p.id) END AND NOT public.is_isolated(p.id)
         -- Couriers on a shift are kept for deliveries; they get rides only when nobody else is found.
         AND (p_kind <> 'ride' OR w = 3 OR NOT public.on_shift(p.id))) c
     -- A driver the passenger keeps is asked from the first wave, up to the second distance.
     WHERE c.shift OR c.dist <= radius OR (c.fav AND c.dist <= 1000 * public.dispatch_setting('wide_km', 6)) OR (w = 3 AND c.dist IS NULL)
     ORDER BY c.shift DESC, c.fav DESC, c.dist NULLS LAST LIMIT lim
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    EXIT WHEN n > 0 OR w = 3;
  END LOOP;

  FOR r IN SELECT o.driver_id, o.distance_m, lower(coalesce(p.language, 'fr')) LIKE 'en%' AS en FROM job_offers o JOIN profiles p ON p.id = o.driver_id
            WHERE o.kind = p_kind AND o.job_id = p_job AND o.declined_at IS NULL AND o.created_at = now() LOOP
    PERFORM public.push_notify(r.driver_id,
      CASE WHEN p_kind = 'ride' THEN CASE WHEN r.en THEN 'Ride request: ' ELSE 'Course : ' END ELSE CASE WHEN r.en THEN 'Parcel: earn ' ELSE 'Colis : gagnez ' END END || pay || ' FCFA',
      concat_ws(' · ', a || ' → ' || b,
        CASE WHEN r.distance_m < 50000 THEN round(r.distance_m / 1000.0, 1) || CASE WHEN r.en THEN ' km away' ELSE ' km de vous' END END,
        CASE WHEN bags > 0 THEN bags || CASE WHEN r.en THEN ' bags' ELSE ' bagages' END END,
        CASE WHEN at_time > now() + interval '20 minutes' THEN to_char(at_time AT TIME ZONE 'Africa/Douala', 'DD/MM HH24:MI') END),
      CASE WHEN p_kind = 'ride' THEN '/?open=home' ELSE '/?open=derrands' END, p_kind || '-' || left(p_job::text, 8), 5);
  END LOOP;

  IF d.team_alerted_at IS NULL AND mins >= public.dispatch_setting('team_alert_min', 10) THEN
    UPDATE job_dispatch SET team_alerted_at = now() WHERE kind = p_kind AND job_id = p_job;
    FOR r IN SELECT DISTINCT p.id FROM profiles p JOIN push_subscriptions s ON s.user_id = p.id WHERE p.role = 'admin' LOOP
      PERFORM public.push_notify(r.id, CASE WHEN p_kind = 'ride' THEN 'Ride without a driver' ELSE 'Parcel without a courier' END,
        ref || ': ' || a || ' → ' || b || ' has waited ' || floor(mins) || ' min.', CASE WHEN p_kind = 'ride' THEN '/?open=atrips' ELSE '/?open=aerrands' END, 'team-' || left(p_job::text, 8), 15);
    END LOOP;
  END IF;
  UPDATE job_dispatch SET wave = w, last_run_at = now() WHERE kind = p_kind AND job_id = p_job;
  RETURN n;
END $function$;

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
      ('saved_places', 'user_id', 'saved_places'), ('wallet_transactions', 'user_id', 'wallet_transactions'), ('payment_attempts', 'user_id', 'payment_attempts'), ('direct_payments', 'user_id', 'paid_to_drivers'), ('border_relays', 'user_id', 'border_trips'), ('relay_drivers', 'driver_id', 'border_posts_as_driver'), ('trip_early_ends', 'user_id', 'trips_ended_early'), ('direct_payments', 'driver_id', 'paid_to_me'), ('driver_pay_numbers', 'driver_id', 'my_payment_numbers'),
      ('sos_alerts', 'user_id', 'sos_alerts'), ('ride_stops', 'added_by', 'ride_stops'), ('emergency_contacts', 'user_id', 'emergency_contacts'), ('complaints', 'user_id', 'complaints'),
      ('notification_preferences', 'user_id', 'notification_preferences'), ('user_languages', 'user_id', 'user_languages'), ('user_locations', 'user_id', 'user_locations'),
      ('provider_applications', 'user_id', 'provider_applications'), ('driver_applications', 'driver_id', 'driver_applications'),
      ('provider_documents', 'provider_id', 'provider_documents'), ('provider_vehicles', 'provider_id', 'provider_vehicles'),
      ('driver_earnings', 'driver_id', 'driver_earnings'), ('ride_reviews', 'reviewer_id', 'ride_reviews'), ('ride_votes', 'user_id', 'ride_votes'), ('club_memberships', 'user_id', 'mboa_club'), ('birthdays', 'user_id', 'birthday'), ('favourite_drivers', 'user_id', 'drivers_kept'), ('invite_codes', 'user_id', 'my_invitation_code'), ('invites', 'friend_id', 'invited_by'), ('premium_memberships', 'user_id', 'deluxe'), ('promotion_uses', 'user_id', 'discounts'), ('ride_messages', 'sender_id', 'messages_sent'), ('survey_responses', 'user_id', 'survey_answers'), ('driver_payouts', 'driver_id', 'payouts'), ('driver_plans', 'driver_id', 'driver_plan'), ('driver_savings', 'driver_id', 'savings'), ('driver_vehicle_photos', 'driver_id', 'vehicle_photos'), ('training_progress', 'driver_id', 'training'), ('trip_receipts', 'driver_id', 'receipts_as_driver'), ('tax_statements', 'driver_id', 'tax_statements'), ('ownership_interest', 'driver_id', 'ownership_interest'), ('driver_hourly_rates', 'driver_id', 'my_hourly_rates'), ('accident_reports', 'driver_id', 'accident_reports'), ('passenger_points', 'user_id', 'points'), ('corides', 'owner_id', 'corides'),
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
      ('shift_bookings', 'driver_id', 'courier_shifts'), ('owner_cars', 'user_id', 'my_cars'), ('ride_owner_cars', 'user_id', 'my_cars_by_trip'), ('own_car_drivers', 'user_id', 'licence_since'), ('business_accounts', 'owner_id', 'my_company'), ('business_contracts', 'signed_by', 'my_company_contracts'), ('business_members', 'user_id', 'company_i_travel_for'), ('cash_dues', 'driver_id', 'cash_commission'), ('driver_drops', 'driver_id', 'trips_not_done'), ('driver_pay_months', 'driver_id', 'minimum_income'), ('passenger_ratings', 'driver_id', 'passenger_ratings_given'), ('vehicle_space', 'driver_id', 'vehicle_space'), ('driver_photos', 'driver_id', 'profile_photo'), ('driver_loyalty', 'driver_id', 'loyalty'), ('driver_tax', 'driver_id', 'tax_withheld'), ('tax_attestations', 'driver_id', 'tax_attestations'), ('owner_files', 'owner_id', 'owner_file'), ('ride_pay_requests', 'requester_id', 'ride_payment_requests'), ('business_trips', 'user_id', 'business_trips'), ('coride_alerts', 'user_id', 'carpool_alerts'), ('driver_cancels', 'driver_id', 'trips_given_back'), ('no_shows', 'user_id', 'missed_or_cancelled_late'), ('visit_bookings', 'user_id', 'guided_visits'), ('visit_cars', 'driver_id', 'visits_driven')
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
  -- Notes and links of the team, and keys that open a page, are not a copy to keep in a file.
  result := jsonb_set(result, '{payouts}', (SELECT coalesce(jsonb_agg(x - 'admin_note' - 'processed_by'), '[]') FROM jsonb_array_elements(coalesce(result -> 'payouts', '[]')) x));
  result := jsonb_set(result, '{tax_statements}', (SELECT coalesce(jsonb_agg(x - 'token'), '[]') FROM jsonb_array_elements(coalesce(result -> 'tax_statements', '[]')) x));
  result := jsonb_set(result, '{accident_reports}', (SELECT coalesce(jsonb_agg(x - 'share_token'), '[]') FROM jsonb_array_elements(coalesce(result -> 'accident_reports', '[]')) x));
  result := jsonb_set(result, '{receipts_as_driver}', (SELECT coalesce(jsonb_agg(x - 'passenger_id'), '[]') FROM jsonb_array_elements(coalesce(result -> 'receipts_as_driver', '[]')) x));
  result := jsonb_set(result, '{vehicle_photos}', (SELECT coalesce(jsonb_agg(x - 'ai_notes'), '[]') FROM jsonb_array_elements(coalesce(result -> 'vehicle_photos', '[]')) x));
  RETURN result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.anonymize_user(p_user uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE t text;
BEGIN
  DELETE FROM driver_pay_numbers WHERE driver_id = p_user;
  UPDATE direct_payments SET phone = '0', ref = NULL WHERE driver_id = p_user OR user_id = p_user;
  UPDATE profiles SET full_name = 'Deleted user', phone = '', vehicle_type = NULL, vehicle_plate = NULL,
                      city = NULL, region = NULL, is_online = false
  WHERE id = p_user;

  DELETE FROM driver_photos WHERE driver_id = p_user;
  DELETE FROM driver_loyalty WHERE driver_id = p_user; DELETE FROM passenger_points WHERE user_id = p_user; DELETE FROM birthdays WHERE user_id = p_user; DELETE FROM favourite_drivers WHERE p_user IN (user_id, driver_id); DELETE FROM invite_codes WHERE user_id = p_user; DELETE FROM app_error_people WHERE user_id = p_user;
  -- No more messages on the phone, no open rating link, no words or number left in the answers and the payouts.
  DELETE FROM push_subscriptions WHERE user_id = p_user; DELETE FROM rating_links WHERE user_id = p_user;
  UPDATE survey_responses SET comment = NULL WHERE user_id = p_user; UPDATE driver_payouts SET phone = 'deleted' WHERE driver_id = p_user;
  DELETE FROM bus_runs WHERE driver_id = p_user;
  DELETE FROM bus_drivers WHERE driver_id = p_user;
  DELETE FROM owner_files WHERE owner_id = p_user;
  -- Carpool: people who counted on this person are told, and the names go.
  UPDATE corides SET status = 'cancelled' WHERE owner_id = p_user AND status IN ('open', 'full') AND departure_time > now() AND NOT EXISTS (SELECT 1 FROM coride_bookings b WHERE b.coride_id = corides.id AND b.status = 'confirmed');
  UPDATE corides SET owner_name = 'Deleted user', vehicle_info = '' WHERE owner_id = p_user;
  UPDATE coride_bookings SET passenger_name = 'Deleted user' WHERE passenger_id = p_user;
  DELETE FROM coride_alerts WHERE user_id = p_user; DELETE FROM care_next WHERE user_id = p_user;
  DELETE FROM ride_care c USING ride_requests r WHERE r.id = c.ride_id AND r.user_id = p_user;
  UPDATE driver_cancels SET reason = NULL WHERE driver_id = p_user;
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

CREATE OR REPLACE FUNCTION public.purge_expired_personal_data()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  cfg jsonb := coalesce((SELECT value FROM app_settings WHERE key = 'retention'), '{}'::jsonb);
  days int;
  n int;
  report jsonb := '{}'::jsonb;
BEGIN
  DELETE FROM app_error_people WHERE day < current_date - 90; DELETE FROM app_errors WHERE last_at < now() - interval '90 days';
  DELETE FROM driver_drops WHERE created_at < now() - interval '12 months';
  DELETE FROM driver_cancels WHERE created_at < now() - interval '12 months';
  DELETE FROM corides WHERE departure_time < now() - interval '12 months';
  days := coalesce((cfg->>'location_days')::int, 30);
  DELETE FROM user_locations WHERE updated_at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT; report := report || jsonb_build_object('user_locations', n);

  days := coalesce((cfg->>'ride_quotes_days')::int, 7);
  DELETE FROM ride_quotes WHERE created_at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT; report := report || jsonb_build_object('ride_quotes', n);

  days := coalesce((cfg->>'ride_messages_days')::int, 180);
  DELETE FROM ride_messages WHERE created_at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT; report := report || jsonb_build_object('ride_messages', n);

  days := coalesce((cfg->>'sos_days')::int, 365);
  DELETE FROM sos_alerts WHERE created_at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT; report := report || jsonb_build_object('sos_alerts', n);

  days := coalesce((cfg->>'trip_coordinates_days')::int, 90);
  UPDATE ride_requests SET pickup_lat = NULL, pickup_lng = NULL, destination_lat = NULL, destination_lng = NULL
  -- From the day of the trip: one booked months ahead still needs its addresses.
  WHERE greatest(created_at, scheduled_time) < now() - make_interval(days => days) AND pickup_lat IS NOT NULL;
  GET DIAGNOSTICS n = ROW_COUNT; report := report || jsonb_build_object('ride_coordinates', n);

  days := coalesce((cfg->>'payment_phone_days')::int, 90);
  UPDATE payment_attempts SET phone = 'redacted'
  WHERE created_at < now() - make_interval(days => days) AND phone NOT IN ('redacted', 'deleted');
  GET DIAGNOSTICS n = ROW_COUNT; report := report || jsonb_build_object('payment_phones', n);

  DELETE FROM waitlist WHERE created_at < now() - interval '12 months';
  GET DIAGNOSTICS n = ROW_COUNT; report := report || jsonb_build_object('waitlist', n);
  DELETE FROM waitlist_limits WHERE day < current_date - 1;

  days := coalesce((cfg->>'security_events_days')::int, 365);
  DELETE FROM siem_events WHERE created_at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT; report := report || jsonb_build_object('siem_events', n);

  RETURN report;
END;
$function$;

DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['clean_error(text,int)', 'invite_setting(text,numeric)', 'invites_open()', 'invites_spent()', 'invite_state(uuid)', 'invite_on_ride()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f); EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['report_app_error(text,text,text,text,text)', 'admin_app_errors()', 'admin_solve_error(text)', 'my_invites()', 'use_invite(text)', 'admin_invites()', 'admin_set_invites(jsonb)', 'my_drivers()', 'keep_driver(uuid,boolean)', 'my_fans()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f); EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f);
  END LOOP;
END $$;
