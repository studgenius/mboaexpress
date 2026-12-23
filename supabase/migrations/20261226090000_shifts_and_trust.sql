/*
  1. Booked shifts for couriers: the team opens slots (zone, hours, places,
     guaranteed pay per hour), couriers book them, get deliveries first during
     the shift, and are topped up to the guarantee at the end. Shifts are always
     optional: working without one stays possible at any time.
  2. Booking a ride for someone else (name and phone of the person travelling).
  3. Two-way ratings: the driver rates the passenger.
  4. Change paid to the passenger's wallet when the driver has no coins.
*/

INSERT INTO public.app_settings (key, value) VALUES ('shifts', '{"enabled": true, "free_cancel_min": 120, "late_min": 20, "min_presence_pct": 80, "max_declined": 2, "max_hours_day": 10, "max_missed_30d": 3, "max_guarantee_hour": 3000, "book_days": 7}'::jsonb) ON CONFLICT (key) DO NOTHING;
CREATE OR REPLACE FUNCTION public.shift_setting(p_key text, p_default numeric) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT CASE value ->> p_key WHEN 'true' THEN 1 WHEN 'false' THEN 0 ELSE (value ->> p_key)::numeric END FROM app_settings WHERE key = 'shifts'), p_default);
$$;
REVOKE ALL ON FUNCTION public.shift_setting(text, numeric) FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.courier_shifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  zone text NOT NULL, lat double precision NOT NULL, lng double precision NOT NULL, radius_km numeric NOT NULL DEFAULT 4 CHECK (radius_km BETWEEN 1 AND 60),
  starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
  places int NOT NULL CHECK (places BETWEEN 1 AND 200),
  guarantee_hour int NOT NULL DEFAULT 0 CHECK (guarantee_hour >= 0),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'cancelled', 'done')),
  created_by uuid, created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at AND ends_at <= starts_at + interval '10 hours'),
  UNIQUE (zone, starts_at)
);
CREATE INDEX IF NOT EXISTS courier_shifts_time_idx ON public.courier_shifts (starts_at, ends_at);
CREATE TABLE IF NOT EXISTS public.shift_bookings (
  shift_id uuid NOT NULL REFERENCES public.courier_shifts(id) ON DELETE CASCADE,
  driver_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'active', 'done', 'missed', 'cancelled')),
  booked_at timestamptz NOT NULL DEFAULT now(), cancelled_at timestamptz, late_cancel boolean NOT NULL DEFAULT false,
  started_at timestamptz, minutes_present int NOT NULL DEFAULT 0, last_tick_at timestamptz,
  jobs int, declined int, earned int, top_up int, why text, reminded_at timestamptz,
  PRIMARY KEY (shift_id, driver_id)
);
CREATE INDEX IF NOT EXISTS shift_bookings_driver_idx ON public.shift_bookings (driver_id, status);
ALTER TABLE public.courier_shifts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shift_bookings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.courier_shifts, public.shift_bookings FROM PUBLIC, anon, authenticated;

/** Is this courier on a running shift (whose zone covers this point, if given)? */
CREATE OR REPLACE FUNCTION public.on_shift(p_driver uuid, p_lat double precision DEFAULT NULL, p_lng double precision DEFAULT NULL) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM shift_bookings b JOIN courier_shifts s ON s.id = b.shift_id
    WHERE b.driver_id = p_driver AND b.status = 'active' AND s.status = 'open' AND now() BETWEEN s.starts_at AND s.ends_at
      AND (p_lat IS NULL OR public.geo_distance_m(p_lat, p_lng, s.lat, s.lng) <= s.radius_km * 1000));
$$;
REVOKE ALL ON FUNCTION public.on_shift(uuid, double precision, double precision) FROM PUBLIC, anon, authenticated;

/** What a courier earned and refused between two moments (tips not counted). */
CREATE OR REPLACE FUNCTION public.shift_work(p_driver uuid, p_from timestamptz, p_to timestamptz, OUT jobs int, OUT earned int, OUT declined int)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT (e.n + p.n + r.n)::int, (e.s + p.s + r.s)::int,
    ((SELECT count(*) FROM courier_offers o WHERE o.driver_id = p_driver AND o.wave > 0 AND o.declined_at BETWEEN p_from AND p_to)
     + (SELECT count(*) FROM job_offers o WHERE o.kind = 'parcel' AND o.driver_id = p_driver AND o.wave > 0 AND o.declined_at BETWEEN p_from AND p_to))::int
  FROM (SELECT count(*) AS n, coalesce(sum(driver_earning), 0) AS s FROM errands WHERE driver_id = p_driver AND status = 'delivered' AND delivered_at BETWEEN p_from AND p_to) e,
       (SELECT count(*) AS n, coalesce(sum(courier_earning), 0) AS s FROM parcel_shipments WHERE courier_id = p_driver AND status = 'delivered' AND delivered_at BETWEEN p_from AND p_to) p,
       (SELECT count(*) AS n, coalesce(sum(amount), 0) AS s FROM driver_earnings WHERE driver_id = p_driver AND created_at BETWEEN p_from AND p_to) r;
$$;
REVOKE ALL ON FUNCTION public.shift_work(uuid, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;

/** The courier's page: my shifts and the slots I can book. */
CREATE OR REPLACE FUNCTION public.my_shifts() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH me AS (SELECT auth.uid() AS id), s AS (
    SELECT s.*, (SELECT count(*) FROM shift_bookings b WHERE b.shift_id = s.id AND b.status IN ('booked', 'active', 'done')) AS taken,
           b.status AS mine, b.started_at, b.minutes_present, b.jobs, b.earned, b.declined, b.top_up, b.why
      FROM courier_shifts s LEFT JOIN shift_bookings b ON b.shift_id = s.id AND b.driver_id = auth.uid()
     WHERE s.starts_at < now() + make_interval(days => public.shift_setting('book_days', 7)::int) AND s.ends_at > now() - interval '14 days')
  SELECT jsonb_build_object('allowed', public.errand_driver_ok('vendor'),
    'rules', (SELECT value FROM app_settings WHERE key = 'shifts'),
    'missed', (SELECT count(*) FROM shift_bookings b JOIN courier_shifts x ON x.id = b.shift_id WHERE b.driver_id = auth.uid() AND (b.status = 'missed' OR b.late_cancel) AND x.starts_at > now() - interval '30 days'),
    'mine', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'zone', m.zone, 'starts_at', m.starts_at, 'ends_at', m.ends_at, 'guarantee_hour', m.guarantee_hour, 'status', m.mine, 'started_at', m.started_at, 'present', m.minutes_present,
        'jobs', coalesce(m.jobs, w.jobs), 'earned', coalesce(m.earned, w.earned), 'declined', coalesce(m.declined, w.declined), 'top_up', m.top_up, 'why', m.why) ORDER BY m.starts_at), '[]'::jsonb)
      FROM (SELECT s.id, s.zone, s.starts_at, s.ends_at, s.guarantee_hour, s.mine, s.started_at, s.minutes_present, s.jobs, s.earned, s.declined, s.top_up, s.why FROM s WHERE mine IS NOT NULL AND mine <> 'cancelled') m
      LEFT JOIN LATERAL public.shift_work(auth.uid(), m.starts_at, now()) w(jobs, earned, declined) ON m.mine = 'active'),
    'open', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'zone', zone, 'starts_at', starts_at, 'ends_at', ends_at, 'guarantee_hour', guarantee_hour, 'left', greatest(places - taken, 0)) ORDER BY starts_at, zone), '[]'::jsonb)
      FROM s WHERE status = 'open' AND ends_at > now() + interval '30 minutes' AND (mine IS NULL OR mine = 'cancelled')));
$$;

CREATE OR REPLACE FUNCTION public.book_shift(p_shift uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s courier_shifts%ROWTYPE; me uuid := auth.uid(); n int; h numeric; d date;
BEGIN
  IF public.shift_setting('enabled', 1) <= 0 THEN RAISE EXCEPTION 'CLOSED: shifts are not open at the moment'; END IF;
  IF NOT public.errand_driver_ok('vendor') THEN RAISE EXCEPTION 'NOT_READY: switch on Errands first (approved drivers only)' USING ERRCODE = '42501'; END IF;
  IF public.is_isolated(me) THEN RAISE EXCEPTION 'RESTRICTED: your account is under review' USING ERRCODE = '42501'; END IF;
  -- One booking at a time per courier, so the daily limit cannot be raced.
  PERFORM pg_advisory_xact_lock(hashtextextended('shift:' || me, 0));
  SELECT * INTO s FROM courier_shifts WHERE id = p_shift FOR UPDATE;
  IF s.id IS NULL OR s.status <> 'open' OR s.ends_at < now() + interval '30 minutes' THEN RAISE EXCEPTION 'CLOSED: this shift can no longer be booked'; END IF;
  IF s.starts_at > now() + make_interval(days => public.shift_setting('book_days', 7)::int) THEN RAISE EXCEPTION 'TOO_EARLY: this shift opens later'; END IF;
  IF EXISTS (SELECT 1 FROM shift_bookings WHERE shift_id = s.id AND driver_id = me AND status = 'missed') THEN RAISE EXCEPTION 'CLOSED: you missed the start of this shift'; END IF;
  IF (SELECT count(*) FROM shift_bookings b JOIN courier_shifts x ON x.id = b.shift_id WHERE b.driver_id = me AND (b.status = 'missed' OR b.late_cancel) AND x.starts_at > now() - interval '30 days') >= public.shift_setting('max_missed_30d', 3) THEN
    RAISE EXCEPTION 'PAUSED: too many missed shifts this month. You can still work without a shift';
  END IF;
  IF EXISTS (SELECT 1 FROM shift_bookings b JOIN courier_shifts x ON x.id = b.shift_id WHERE b.driver_id = me AND b.status IN ('booked', 'active') AND x.id <> s.id AND x.starts_at < s.ends_at AND x.ends_at > s.starts_at) THEN
    RAISE EXCEPTION 'OVERLAP: you already have a shift at that time';
  END IF;
  d := (s.starts_at AT TIME ZONE 'Africa/Douala')::date;
  SELECT coalesce(sum(extract(epoch FROM x.ends_at - x.starts_at)), 0) / 3600 + extract(epoch FROM s.ends_at - s.starts_at) / 3600 INTO h
    FROM shift_bookings b JOIN courier_shifts x ON x.id = b.shift_id WHERE b.driver_id = me AND b.status IN ('booked', 'active', 'done') AND x.id <> s.id AND (x.starts_at AT TIME ZONE 'Africa/Douala')::date = d;
  IF h > public.shift_setting('max_hours_day', 10) THEN RAISE EXCEPTION 'REST: % hours a day at most, for your safety', public.shift_setting('max_hours_day', 10)::int; END IF;
  SELECT count(*) INTO n FROM shift_bookings WHERE shift_id = s.id AND driver_id <> me AND status IN ('booked', 'active', 'done');
  IF n >= s.places THEN RAISE EXCEPTION 'FULL: every place is taken'; END IF;
  INSERT INTO shift_bookings (shift_id, driver_id) VALUES (s.id, me)
  ON CONFLICT (shift_id, driver_id) DO UPDATE SET status = 'booked', booked_at = now(), cancelled_at = NULL, late_cancel = false WHERE shift_bookings.status = 'cancelled';
  RETURN jsonb_build_object('status', 'booked');
END $$;

CREATE OR REPLACE FUNCTION public.cancel_shift_booking(p_shift uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s courier_shifts%ROWTYPE; late boolean;
BEGIN
  SELECT x.* INTO s FROM courier_shifts x JOIN shift_bookings b ON b.shift_id = x.id WHERE x.id = p_shift AND b.driver_id = auth.uid() AND b.status = 'booked' FOR UPDATE OF b;
  IF s.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND: this shift has started or is not yours'; END IF;
  late := s.starts_at < now() + make_interval(mins => public.shift_setting('free_cancel_min', 120)::int);
  UPDATE shift_bookings SET status = 'cancelled', cancelled_at = now(), late_cancel = late WHERE shift_id = s.id AND driver_id = auth.uid();
  RETURN jsonb_build_object('status', 'cancelled', 'late', late);
END $$;
REVOKE ALL ON FUNCTION public.my_shifts(), public.book_shift(uuid), public.cancel_shift_booking(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_shifts(), public.book_shift(uuid), public.cancel_shift_booking(uuid) TO authenticated;

/** Every minute: reminders, starts, presence, no-shows, and the pay at the end. */
CREATE OR REPLACE FUNCTION public.shift_sweep() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; w record; started int := 0; missed int := 0; ended int := 0; paid int := 0; mins int; pct numeric; due int; reason text; hhmm text;
BEGIN
  FOR r IN SELECT b.shift_id, b.driver_id, s.zone, s.starts_at, lower(coalesce(p.language, 'fr')) LIKE 'en%' AS en FROM shift_bookings b JOIN courier_shifts s ON s.id = b.shift_id JOIN profiles p ON p.id = b.driver_id
            WHERE b.status = 'booked' AND b.reminded_at IS NULL AND s.status = 'open' AND s.starts_at BETWEEN now() AND now() + interval '60 minutes' FOR UPDATE OF b SKIP LOCKED LOOP
    UPDATE shift_bookings SET reminded_at = now() WHERE shift_id = r.shift_id AND driver_id = r.driver_id;
    hhmm := to_char(r.starts_at AT TIME ZONE 'Africa/Douala', 'HH24:MI');
    PERFORM public.push_notify(r.driver_id, CASE WHEN r.en THEN 'Your shift starts at ' ELSE 'Votre créneau commence à ' END || hhmm,
      r.zone || CASE WHEN r.en THEN ' · Go online there to start' ELSE ' · Passez en ligne sur place pour commencer' END, '/?open=shifts', 'shift-' || left(r.shift_id::text, 8), 60);
  END LOOP;

  -- Online in the zone (or already on a job): the shift starts by itself, up to 10 minutes early.
  UPDATE shift_bookings b SET status = 'active', started_at = now() FROM courier_shifts s, profiles p
   WHERE s.id = b.shift_id AND p.id = b.driver_id AND b.status = 'booked' AND s.status = 'open' AND now() BETWEEN s.starts_at - interval '10 minutes' AND s.ends_at
     AND (public.courier_busy(b.driver_id) OR (p.is_online AND public.near_zone(b.driver_id, s.lat, s.lng, s.radius_km)));
  GET DIAGNOSTICS started = ROW_COUNT;

  -- Present: online, or busy with a job. One count a minute, whatever the number of runs.
  UPDATE shift_bookings b SET minutes_present = minutes_present + 1, last_tick_at = now() FROM courier_shifts s, profiles p
   WHERE s.id = b.shift_id AND p.id = b.driver_id AND b.status = 'active' AND now() BETWEEN s.starts_at AND s.ends_at
     AND (b.last_tick_at IS NULL OR b.last_tick_at < now() - interval '45 seconds') AND (p.is_online OR public.courier_busy(b.driver_id));

  UPDATE shift_bookings b SET status = 'missed', why = 'Not online in the zone at the start' FROM courier_shifts s
   WHERE s.id = b.shift_id AND b.status = 'booked' AND s.status = 'open' AND s.starts_at < now() - make_interval(mins => public.shift_setting('late_min', 20)::int);
  GET DIAGNOSTICS missed = ROW_COUNT;

  -- The end: a job under way is finished first (up to 90 minutes).
  FOR r IN SELECT b.*, s.zone, s.starts_at, s.ends_at, s.guarantee_hour, lower(coalesce(p.language, 'fr')) LIKE 'en%' AS en FROM shift_bookings b JOIN courier_shifts s ON s.id = b.shift_id JOIN profiles p ON p.id = b.driver_id
            WHERE b.status = 'active' AND s.ends_at <= now() AND (s.ends_at < now() - interval '90 minutes' OR NOT public.courier_busy(b.driver_id)) FOR UPDATE OF b SKIP LOCKED LOOP
    SELECT * INTO w FROM public.shift_work(r.driver_id, r.starts_at, greatest(now(), r.ends_at));
    mins := greatest(extract(epoch FROM r.ends_at - r.starts_at) / 60, 1)::int;
    pct := least(100.0 * r.minutes_present / mins, 100);
    due := 0; reason := NULL;
    IF r.guarantee_hour > 0 THEN
      IF pct < public.shift_setting('min_presence_pct', 80) THEN reason := format('Online %s%% of the shift (%s%% needed)', round(pct), public.shift_setting('min_presence_pct', 80));
      ELSIF w.declined > public.shift_setting('max_declined', 2) THEN reason := format('%s deliveries refused (%s at most)', w.declined, public.shift_setting('max_declined', 2));
      ELSIF public.is_isolated(r.driver_id) THEN reason := 'Account under review';
      ELSE
        due := greatest(round(least(r.guarantee_hour, public.shift_setting('max_guarantee_hour', 3000)) * mins / 60.0)::int - w.earned, 0);
        IF due = 0 THEN reason := 'You earned more than the guarantee'; END IF;
      END IF;
    END IF;
    UPDATE shift_bookings SET status = 'done', jobs = w.jobs, earned = w.earned, declined = w.declined, top_up = due, why = reason WHERE shift_id = r.shift_id AND driver_id = r.driver_id;
    IF due > 0 THEN
      PERFORM public.errand_wallet(r.driver_id, NULL, 'credit', due, 'SHF-' || upper(left(md5(r.shift_id::text || r.driver_id::text), 12)), 'Shift guarantee',
        format('Shift %s %s: guarantee, on top of %s FCFA earned', r.zone, to_char(r.starts_at AT TIME ZONE 'Africa/Douala', 'DD/MM HH24:MI'), w.earned));
      paid := paid + due;
    END IF;
    PERFORM public.push_notify(r.driver_id, CASE WHEN r.en THEN 'Shift finished: ' ELSE 'Créneau terminé : ' END || (w.earned + due) || ' FCFA',
      w.jobs || CASE WHEN r.en THEN ' jobs' ELSE ' courses' END || CASE WHEN due > 0 THEN CASE WHEN r.en THEN ' · includes ' ELSE ' · dont ' END || due || CASE WHEN r.en THEN ' FCFA guarantee' ELSE ' FCFA de garantie' END ELSE '' END,
      '/?open=shifts', 'shift-' || left(r.shift_id::text, 8), 120);
    ended := ended + 1;
  END LOOP;
  UPDATE courier_shifts s SET status = 'done' WHERE status = 'open' AND ends_at < now() - interval '2 hours' AND NOT EXISTS (SELECT 1 FROM shift_bookings b WHERE b.shift_id = s.id AND b.status IN ('booked', 'active'));
  RETURN jsonb_build_object('started', started, 'missed', missed, 'ended', ended, 'guarantee_paid', paid);
END $$;

/** Position in the zone. Unknown position (outside Cameroon, no GPS): accepted only on test projects. */
CREATE OR REPLACE FUNCTION public.near_zone(p_driver uuid, p_lat double precision, p_lng double precision, p_km numeric) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT public.geo_distance_m(l.latitude, l.longitude, p_lat, p_lng) <= p_km * 1000 FROM user_locations l WHERE l.user_id = p_driver AND l.updated_at > now() - interval '15 minutes'),
    coalesce((SELECT value::text = 'true' FROM app_settings WHERE key = 'demo_wallet_topups'), false));
$$;
REVOKE ALL ON FUNCTION public.shift_sweep(), public.near_zone(uuid, double precision, double precision, numeric) FROM PUBLIC, anon, authenticated;

/** Admin: open the same slot on several days. */
CREATE OR REPLACE FUNCTION public.admin_create_shifts(p_zone text, p_lat double precision, p_lng double precision, p_radius_km numeric, p_days date[], p_from time, p_to time, p_places int, p_guarantee int) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d date; a timestamptz; b timestamptz; n int := 0;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF length(btrim(coalesce(p_zone, ''))) < 2 OR p_lat IS NULL OR p_lng IS NULL THEN RAISE EXCEPTION 'ZONE: choose a zone'; END IF;
  IF p_guarantee > public.shift_setting('max_guarantee_hour', 3000) THEN RAISE EXCEPTION 'TOO_HIGH: the guarantee is limited to % FCFA an hour', public.shift_setting('max_guarantee_hour', 3000)::int; END IF;
  IF coalesce(array_length(p_days, 1), 0) NOT BETWEEN 1 AND 31 THEN RAISE EXCEPTION 'DAYS: choose at least one day'; END IF;
  FOREACH d IN ARRAY p_days LOOP
    a := (d + p_from) AT TIME ZONE 'Africa/Douala';
    b := (CASE WHEN p_to > p_from THEN d ELSE d + 1 END + p_to) AT TIME ZONE 'Africa/Douala';
    CONTINUE WHEN b < now() + interval '30 minutes';
    IF b > a + interval '10 hours' THEN RAISE EXCEPTION 'TOO_LONG: 10 hours at most'; END IF;
    INSERT INTO courier_shifts (zone, lat, lng, radius_km, starts_at, ends_at, places, guarantee_hour, created_by) VALUES (btrim(p_zone), p_lat, p_lng, p_radius_km, a, b, p_places, greatest(p_guarantee, 0), auth.uid())
    ON CONFLICT (zone, starts_at) DO UPDATE SET ends_at = EXCLUDED.ends_at, places = EXCLUDED.places, guarantee_hour = EXCLUDED.guarantee_hour, status = 'open'
      WHERE NOT EXISTS (SELECT 1 FROM shift_bookings x WHERE x.shift_id = courier_shifts.id AND x.status IN ('booked', 'active', 'done'));
    IF FOUND THEN n := n + 1; END IF;
  END LOOP;
  RETURN n;
END $$;

/** Admin: the plan, who booked, and how many orders that slot usually gets. */
CREATE OR REPLACE FUNCTION public.admin_shifts() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object('paid_30d', (SELECT coalesce(sum(b.top_up), 0) FROM shift_bookings b JOIN courier_shifts s ON s.id = b.shift_id WHERE s.starts_at > now() - interval '30 days'),
    'max_guarantee', public.shift_setting('max_guarantee_hour', 3000),
    'shifts', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'zone', s.zone, 'starts_at', s.starts_at, 'ends_at', s.ends_at, 'places', s.places, 'guarantee_hour', s.guarantee_hour, 'status', s.status,
        'usual_orders', (SELECT round(count(*) / 4.0, 1) FROM errands e WHERE e.created_at > now() - interval '28 days' AND public.geo_distance_m(coalesce(e.market_lat, e.lat), coalesce(e.market_lng, e.lng), s.lat, s.lng) <= s.radius_km * 1000
            AND extract(isodow FROM e.created_at AT TIME ZONE 'Africa/Douala') = extract(isodow FROM s.starts_at AT TIME ZONE 'Africa/Douala')
            AND (e.created_at AT TIME ZONE 'Africa/Douala')::time BETWEEN (s.starts_at AT TIME ZONE 'Africa/Douala')::time AND CASE WHEN (s.ends_at AT TIME ZONE 'Africa/Douala')::time > (s.starts_at AT TIME ZONE 'Africa/Douala')::time THEN (s.ends_at AT TIME ZONE 'Africa/Douala')::time ELSE '23:59:59'::time END),
        'couriers', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', p.full_name, 'status', b.status, 'present', b.minutes_present, 'jobs', b.jobs, 'earned', b.earned, 'top_up', b.top_up) ORDER BY b.booked_at), '[]'::jsonb) FROM shift_bookings b JOIN profiles p ON p.id = b.driver_id WHERE b.shift_id = s.id AND b.status <> 'cancelled')) ORDER BY s.starts_at, s.zone), '[]'::jsonb)
      FROM courier_shifts s WHERE s.ends_at > now() - interval '24 hours' AND s.starts_at < now() + interval '14 days' AND s.status <> 'cancelled'));
END $$;

CREATE OR REPLACE FUNCTION public.admin_cancel_shift(p_shift uuid) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s courier_shifts%ROWTYPE; r record; n int := 0;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO s FROM courier_shifts WHERE id = p_shift FOR UPDATE;
  IF s.id IS NULL OR s.status <> 'open' THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF s.starts_at <= now() AND EXISTS (SELECT 1 FROM shift_bookings WHERE shift_id = s.id AND status = 'active') THEN RAISE EXCEPTION 'STARTED: couriers are working on it. It ends by itself'; END IF;
  UPDATE courier_shifts SET status = 'cancelled' WHERE id = s.id;
  FOR r IN UPDATE shift_bookings b SET status = 'cancelled', cancelled_at = now() FROM profiles p WHERE p.id = b.driver_id AND b.shift_id = s.id AND b.status = 'booked' RETURNING b.driver_id, lower(coalesce(p.language, 'fr')) LIKE 'en%' AS en LOOP
    PERFORM public.push_notify(r.driver_id, CASE WHEN r.en THEN 'Shift cancelled by MboaExpress' ELSE 'Créneau annulé par MboaExpress' END,
      s.zone || ' · ' || to_char(s.starts_at AT TIME ZONE 'Africa/Douala', 'DD/MM HH24:MI'), '/?open=shifts', 'shift-' || left(s.id::text, 8), 240);
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.admin_create_shifts(text, double precision, double precision, numeric, date[], time, time, int, int), public.admin_shifts(), public.admin_cancel_shift(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_create_shifts(text, double precision, double precision, numeric, date[], time, time, int, int), public.admin_shifts(), public.admin_cancel_shift(uuid) TO authenticated;

-- An erased account leaves its coming shifts and its shift history.
CREATE OR REPLACE FUNCTION public.forget_shifts_on_deletion() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.kind = 'deletion' AND NEW.status = 'completed' THEN
    DELETE FROM shift_bookings WHERE driver_id = NEW.user_id;
    UPDATE ride_requests SET rider_name = NULL, rider_phone = NULL WHERE user_id = NEW.user_id;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.forget_shifts_on_deletion() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS forget_shifts_on_deletion ON public.data_requests;
CREATE TRIGGER forget_shifts_on_deletion AFTER UPDATE OF status ON public.data_requests FOR EACH ROW EXECUTE FUNCTION public.forget_shifts_on_deletion();

-- ---------------------------------------------------------------------------
-- 2. A ride for someone else
-- ---------------------------------------------------------------------------
ALTER TABLE public.ride_requests ADD COLUMN IF NOT EXISTS rider_name text CHECK (length(rider_name) <= 60), ADD COLUMN IF NOT EXISTS rider_phone text CHECK (rider_phone ~ '^\+?[0-9]{8,15}$');

CREATE OR REPLACE FUNCTION public.set_ride_rider(p_ride uuid, p_name text, p_phone text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ph text := regexp_replace(coalesce(p_phone, ''), '[^0-9+]', '', 'g'); nm text := left(btrim(regexp_replace(coalesce(p_name, ''), '[<>[:cntrl:]]', '', 'g')), 60);
BEGIN
  IF length(nm) < 2 THEN RAISE EXCEPTION 'NAME: write the name of the person travelling'; END IF;
  IF ph ~ '^6[0-9]{8}$' THEN ph := '+237' || ph; END IF;
  IF ph !~ '^\+?[0-9]{8,15}$' THEN RAISE EXCEPTION 'PHONE: check the phone number of the person travelling'; END IF;
  UPDATE ride_requests SET rider_name = nm, rider_phone = ph WHERE id = p_ride AND user_id = auth.uid() AND status IN ('searching', 'accepted') AND rider_name IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'TOO_LATE: this cannot be changed any more'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.set_ride_rider(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_ride_rider(uuid, text, text) TO authenticated;

/** The traveller gets the driver, the plate and the PIN by text (they have no app). */
CREATE OR REPLACE FUNCTION public.rider_sms() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d record; pin text;
BEGIN
  IF NEW.rider_phone IS NULL OR NEW.status IS NOT DISTINCT FROM OLD.status OR NEW.status NOT IN ('accepted', 'arrived') THEN RETURN NULL; END IF;
  SELECT split_part(coalesce(full_name, ''), ' ', 1) AS nm, vehicle_plate AS plate INTO d FROM profiles WHERE id = NEW.driver_id;
  SELECT rp.pin INTO pin FROM ride_pins rp WHERE rp.ride_id = NEW.id;
  INSERT INTO channel_outbox (channel, phone, body, ride_id) VALUES ('sms', public.channel_phone(NEW.rider_phone),
    CASE NEW.status WHEN 'accepted' THEN format('MboaExpress: une course est réservée pour vous (%s > %s). Chauffeur %s, plaque %s. Code PIN à lui donner après avoir vérifié la plaque : %s.', split_part(NEW.pickup, ',', 1), split_part(NEW.destination, ',', 1), coalesce(d.nm, '-'), coalesce(d.plate, '-'), coalesce(pin, '----'))
      ELSE format('MboaExpress: votre chauffeur %s est arrivé (plaque %s). Code PIN : %s.', coalesce(d.nm, ''), coalesce(d.plate, '-'), coalesce(pin, '----')) END, NEW.id);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.rider_sms() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS rider_sms ON public.ride_requests;
CREATE TRIGGER rider_sms AFTER UPDATE OF status ON public.ride_requests FOR EACH ROW EXECUTE FUNCTION public.rider_sms();

-- The driver calls the person travelling, not the one who booked.
CREATE OR REPLACE FUNCTION public.call_context(p_ride uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    'callee_phone', CASE WHEN auth.uid() = r.driver_id THEN coalesce(r.rider_phone, other.phone) ELSE other.phone END,
    'callee_name', split_part(coalesce(CASE WHEN auth.uid() = r.driver_id THEN r.rider_name END, other.full_name, ''), ' ', 1),
    'callee_role', CASE WHEN auth.uid() = r.user_id THEN 'driver' ELSE 'passenger' END);
END $function$;

-- ---------------------------------------------------------------------------
-- 3. The driver rates the passenger
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.passenger_ratings (
  ride_id uuid PRIMARY KEY REFERENCES public.ride_requests(id) ON DELETE CASCADE,
  driver_id uuid NOT NULL, passenger_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  rating int NOT NULL CHECK (rating BETWEEN 1 AND 5), reason text CHECK (reason IN ('late', 'rude', 'damage', 'unsafe', 'payment', 'other')), created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.passenger_ratings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.passenger_ratings FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.rate_passenger(p_ride uuid, p_rating int, p_reason text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests%ROWTYPE;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND driver_id = auth.uid() AND status = 'completed';
  IF r.id IS NULL OR r.completed_at < now() - interval '3 days' THEN RAISE EXCEPTION 'CLOSED: this trip can no longer be rated'; END IF;
  INSERT INTO passenger_ratings (ride_id, driver_id, passenger_id, rating, reason) VALUES (r.id, auth.uid(), r.user_id, p_rating, p_reason) ON CONFLICT (ride_id) DO NOTHING;
  IF FOUND AND p_reason = 'unsafe' THEN
    PERFORM public.siem_log('suspicious_activity', 'medium', r.user_id, 'A driver felt unsafe with this passenger', jsonb_build_object('ride_id', r.id), 'detector', 'unsafe_passenger:' || r.id, 'Call the driver, then decide whether the passenger can keep booking.');
  END IF;
END $$;
/** Everyone can see their own average (from 5 ratings), never who gave it. */
CREATE OR REPLACE FUNCTION public.my_passenger_rating() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('count', count(*), 'average', CASE WHEN count(*) >= 5 THEN round(avg(rating), 1) END) FROM passenger_ratings WHERE passenger_id = auth.uid();
$$;
/** The driver of a trip sees the passenger's average, once it means something. */
CREATE OR REPLACE FUNCTION public.trip_passenger(p_ride uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('name', coalesce(r.rider_name, split_part(coalesce(p.full_name, ''), ' ', 1)), 'for_someone', r.rider_name IS NOT NULL,
    'booked_by', CASE WHEN r.rider_name IS NOT NULL THEN split_part(coalesce(p.full_name, ''), ' ', 1) END,
    'rating', (SELECT CASE WHEN count(*) >= 5 THEN round(avg(rating), 1) END FROM passenger_ratings x WHERE x.passenger_id = r.user_id),
    'rated', EXISTS (SELECT 1 FROM passenger_ratings x WHERE x.ride_id = r.id), 'change_given', (SELECT sum(amount) FROM wallet_transactions w WHERE w.ride_id = r.id AND w.method = 'Change' AND w.direction = 'credit'))
  FROM ride_requests r LEFT JOIN profiles p ON p.id = r.user_id WHERE r.id = p_ride AND r.driver_id = auth.uid();
$$;

-- ---------------------------------------------------------------------------
-- 4. Change to the wallet: no coins, no argument
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.give_change(p_ride uuid, p_amount int) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests%ROWTYPE; nm text; en boolean;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND driver_id = auth.uid() FOR UPDATE;
  IF r.id IS NULL OR r.status <> 'completed' OR r.payment_method NOT ILIKE '%cash%' OR r.completed_at < now() - interval '3 hours' THEN RAISE EXCEPTION 'CLOSED: change can be sent just after a trip paid in cash'; END IF;
  IF p_amount IS NULL OR p_amount < 25 OR p_amount > 10000 THEN RAISE EXCEPTION 'AMOUNT: between 25 and 10 000 FCFA'; END IF;
  IF EXISTS (SELECT 1 FROM wallet_transactions WHERE ride_id = r.id AND method = 'Change') THEN RAISE EXCEPTION 'DONE: the change was already sent for this trip'; END IF;
  UPDATE profiles SET wallet_balance = wallet_balance - p_amount WHERE id = auth.uid() AND wallet_balance >= p_amount RETURNING split_part(coalesce(full_name, ''), ' ', 1) INTO nm;
  IF NOT FOUND THEN RAISE EXCEPTION 'BALANCE: your wallet does not have enough. Give the change in cash'; END IF;
  UPDATE profiles SET wallet_balance = coalesce(wallet_balance, 0) + p_amount WHERE id = r.user_id RETURNING lower(coalesce(language, 'fr')) LIKE 'en%' INTO en;
  INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description, ride_id) VALUES
    (auth.uid(), 'debit', 'Change', p_amount, 'completed', 'CHG-' || upper(left(md5(r.id::text), 10)) || '-D', 'Change sent to the passenger (cash kept)', r.id),
    (r.user_id, 'credit', 'Change', p_amount, 'completed', 'CHG-' || upper(left(md5(r.id::text), 10)) || '-C', 'Change from your trip with ' || nm, r.id);
  PERFORM public.push_notify(r.user_id, CASE WHEN en THEN 'Your change: ' ELSE 'Votre monnaie : ' END || p_amount || ' FCFA', CASE WHEN en THEN 'Added to your MboaExpress wallet by ' ELSE 'Ajoutée à votre portefeuille MboaExpress par ' END || nm, '/?open=wallet', 'change-' || left(r.id::text, 8), 60);
  RETURN jsonb_build_object('sent', p_amount);
END $$;
REVOKE ALL ON FUNCTION public.rate_passenger(uuid, int, text), public.my_passenger_rating(), public.trip_passenger(uuid), public.give_change(uuid, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rate_passenger(uuid, int, text), public.my_passenger_rating(), public.trip_passenger(uuid), public.give_change(uuid, int) TO authenticated;

-- Deliveries go first to couriers on a shift in that zone.
CREATE OR REPLACE FUNCTION public.dispatch_errand(p_errand uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE e errands%ROWTYPE; d errand_dispatch%ROWTYPE; r record; w int; n int := 0; mins numeric; bonus int; raised boolean;
  la double precision; ln double precision; radius double precision; lim int; fr boolean;
  hour int := extract(hour FROM now() AT TIME ZONE 'Africa/Douala');
BEGIN
  IF public.dispatch_setting('enabled', 1) <= 0 THEN RETURN 0; END IF;
  SELECT * INTO e FROM errands WHERE id = p_errand FOR UPDATE;
  SELECT * INTO d FROM errand_dispatch WHERE errand_id = p_errand;
  IF e.id IS NULL OR d.errand_id IS NULL OR NOT public.errand_needs_courier(e) OR d.from_at > now() THEN RETURN 0; END IF;
  la := coalesce(e.market_lat, e.lat); ln := coalesce(e.market_lng, e.lng);
  mins := extract(epoch FROM now() - d.from_at) / 60;

  bonus := greatest(e.courier_bonus, least(public.dispatch_setting('bonus_max', 300),
    public.dispatch_setting('bonus_step', 150) * floor(mins / greatest(public.dispatch_setting('bonus_after_min', 4), 1)))::int);
  raised := bonus > e.courier_bonus;
  IF raised THEN
    UPDATE errands SET courier_bonus = bonus WHERE id = e.id;
    PERFORM public.errand_log(e.id, 'courier_bonus', bonus || ' FCFA');
  END IF;

  w := d.wave;
  LOOP
    w := least(w + 1, 3);
    radius := 1000 * CASE w WHEN 1 THEN public.dispatch_setting('near_km', 3) WHEN 2 THEN public.dispatch_setting('wide_km', 6) ELSE public.dispatch_setting('max_km', 15) END;
    lim := CASE w WHEN 1 THEN public.dispatch_setting('near_couriers', 5) WHEN 2 THEN public.dispatch_setting('wide_couriers', 15) ELSE 100 END;
    INSERT INTO courier_offers (errand_id, driver_id, wave, distance_m)
    SELECT e.id, c.id, w, round(c.dist)::int FROM (
      SELECT p.id, CASE WHEN l.updated_at > now() - interval '30 minutes' THEN public.geo_distance_m(l.latitude, l.longitude, la, ln) END AS dist, public.on_shift(p.id, la, ln) AS shift
        FROM profiles p LEFT JOIN user_locations l ON l.user_id = p.id
       WHERE p.errands_enabled AND p.id <> e.customer_id AND public.errand_driver_ok(e.kind, p.id)
         AND (p.is_online OR (w = 3 AND NOT p.offline_by_choice AND hour BETWEEN 6 AND 21 AND EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = p.id)))
         AND NOT EXISTS (SELECT 1 FROM courier_offers o WHERE o.errand_id = e.id AND o.driver_id = p.id)
         AND NOT public.courier_busy(p.id) AND NOT public.is_isolated(p.id)) c
     WHERE c.shift OR (c.dist <= radius) OR (w = 3 AND c.dist IS NULL)
     ORDER BY c.shift DESC, c.dist NULLS LAST LIMIT lim
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    EXIT WHEN n > 0 OR w = 3;
  END LOOP;

  FOR r IN SELECT o.driver_id, o.distance_m, o.created_at = now() AS fresh, lower(coalesce(p.language, 'fr')) LIKE 'en%' AS en
             FROM courier_offers o JOIN profiles p ON p.id = o.driver_id
            WHERE o.errand_id = e.id AND o.declined_at IS NULL AND (raised OR o.created_at = now()) AND NOT public.courier_busy(o.driver_id) LOOP
    PERFORM public.push_notify(r.driver_id,
      CASE WHEN r.en THEN 'Delivery: earn ' ELSE 'Livraison : gagnez ' END || public.courier_pay(e.delivery_fee, bonus) || ' FCFA',
      concat_ws(' · ', CASE WHEN r.distance_m < 50000 THEN CASE WHEN r.en THEN 'Pick-up ' ELSE 'Retrait à ' END || round(r.distance_m / 1000.0, 1) || CASE WHEN r.en THEN ' km away' ELSE ' km' END END,
        CASE WHEN bonus > 0 THEN CASE WHEN r.en THEN 'includes a ' || bonus || ' FCFA bonus' ELSE 'dont ' || bonus || ' FCFA de bonus' END END,
        CASE WHEN r.en THEN 'Open to accept' ELSE 'Ouvrez pour accepter' END),
      '/?open=derrands', 'errand-' || left(e.id::text, 8), 5);
  END LOOP;

  IF d.team_alerted_at IS NULL AND mins >= public.dispatch_setting('team_alert_min', 10) THEN
    UPDATE errand_dispatch SET team_alerted_at = now() WHERE errand_id = e.id;
    PERFORM public.errand_log(e.id, 'team_alerted', 'No courier after ' || floor(mins) || ' min');
    FOR r IN SELECT DISTINCT p.id FROM profiles p JOIN push_subscriptions s ON s.user_id = p.id WHERE p.role = 'admin' LOOP
      PERFORM public.push_notify(r.id, 'Order without a courier', e.code || ' has waited ' || floor(mins) || ' min. Call a courier or the customer.', '/?open=aerrands', 'team-' || left(e.id::text, 8), 15);
    END LOOP;
  END IF;
  UPDATE errand_dispatch SET wave = w, last_run_at = now() WHERE errand_id = e.id;
  RETURN n;
END $function$;
REVOKE ALL ON FUNCTION public.dispatch_errand(uuid) FROM PUBLIC, anon, authenticated;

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
  mins := extract(epoch FROM now() - d.from_at) / 60;

  w := d.wave;
  LOOP
    w := least(w + 1, 3);
    radius := 1000 * CASE w WHEN 1 THEN public.dispatch_setting('near_km', 3) WHEN 2 THEN public.dispatch_setting('wide_km', 6) ELSE public.dispatch_setting('max_km', 15) END;
    lim := CASE w WHEN 1 THEN public.dispatch_setting('near_couriers', 5) WHEN 2 THEN public.dispatch_setting('wide_couriers', 15) ELSE 100 END;
    INSERT INTO job_offers (kind, job_id, driver_id, wave, distance_m)
    SELECT p_kind, p_job, c.id, w, round(c.dist)::int FROM (
      SELECT p.id, CASE WHEN l.updated_at > now() - interval '30 minutes' THEN public.geo_distance_m(l.latitude, l.longitude, la, ln) END AS dist, p_kind = 'parcel' AND public.on_shift(p.id, la, ln) AS shift
        FROM profiles p LEFT JOIN user_locations l ON l.user_id = p.id
       WHERE p.role IN ('driver', 'owner') AND p.provider_status IN ('approved', 'active')
         AND (p.is_online OR (w = 3 AND NOT p.offline_by_choice AND hour BETWEEN 6 AND 21 AND EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = p.id)))
         AND NOT EXISTS (SELECT 1 FROM job_offers o WHERE o.kind = p_kind AND o.job_id = p_job AND o.driver_id = p.id)
         AND public.job_driver_ok(p_kind, p_job, p.id) AND NOT public.courier_busy(p.id) AND NOT public.is_isolated(p.id)
         -- Couriers on a shift are kept for deliveries; they get rides only when nobody else is found.
         AND (p_kind <> 'ride' OR w = 3 OR NOT public.on_shift(p.id))) c
     WHERE c.shift OR c.dist <= radius OR (w = 3 AND c.dist IS NULL)
     ORDER BY c.shift DESC, c.dist NULLS LAST LIMIT lim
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
REVOKE ALL ON FUNCTION public.dispatch_job(text, uuid) FROM PUBLIC, anon, authenticated;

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
      ('household_cycles', 'user_id', 'household_reminders'),
      ('wallet_gifts', 'sender_id', 'gifts_sent'), ('wallet_gifts', 'recipient_id', 'gifts_received'),
      ('summary_links', 'user_id', 'summary_links'), ('email_outbox', 'user_id', 'summary_emails'),
      ('vendor_members', 'user_id', 'business_memberships'), ('vendors', 'owner_id', 'businesses'),
      ('vendor_contracts', 'accepted_by', 'contracts_accepted'),
      ('shift_bookings', 'driver_id', 'courier_shifts'), ('passenger_ratings', 'driver_id', 'passenger_ratings_given'), ('vehicle_space', 'driver_id', 'vehicle_space')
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
REVOKE ALL ON FUNCTION public.export_my_data() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.export_my_data() TO authenticated;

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
    ('mboa-dispatch-clean', '50 3 * * *', 'SELECT public.dispatch_clean()'),
    ('mboa-household-reminders', '0 8 * * *', 'SELECT public.queue_household_reminders()')) x(name, at, cmd) LOOP
    PERFORM cron.schedule(t.name, t.at, t.cmd);
    n := n + 1;
  END LOOP;
  RETURN n;
END $function$;
REVOKE ALL ON FUNCTION public.ensure_timers() FROM PUBLIC, anon, authenticated;
SELECT public.ensure_timers();
