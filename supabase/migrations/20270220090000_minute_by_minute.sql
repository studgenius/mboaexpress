-- After the hour, each minute counts (asked on 27 December 2026): the hourly price divided by 60,
-- from the first full minute. The total is always shown as it will be paid: in francs, rounded
-- down to 25, the smallest coin people carry.
ALTER TABLE public.ride_courses ADD COLUMN IF NOT EXISTS minutes int NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS cap_min int, ADD COLUMN IF NOT EXISTS hour_rate int, ADD COLUMN IF NOT EXISTS told int NOT NULL DEFAULT -1;
UPDATE public.ride_courses SET hour_rate = half_fare * 2, minutes = blocks * 30, cap_min = cap * 30 WHERE hour_rate IS NULL;
CREATE OR REPLACE FUNCTION public.course_minutes(c ride_courses, p_started timestamptz, p_at timestamptz, p_paid boolean) RETURNS int LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN p_paid THEN c.minutes ELSE greatest(0, least(floor(extract(epoch FROM least(p_at, coalesce(c.closed_at, p_at)) - p_started) / 60 - c.base_min)::int, 720 - c.base_min, coalesce(c.cap_min, 720))) END $$;
CREATE OR REPLACE FUNCTION public.course_step() RETURNS int LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN coalesce((home_country() #>> '{money,decimals}')::int, 0) = 0 THEN 25 ELSE 1 END $$;
CREATE OR REPLACE FUNCTION public.course_sum(c ride_courses, p_minutes int) RETURNS int LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT (c.base_fare + floor(p_minutes * c.hour_rate / 60.0 / course_step()) * course_step())::int $$;

CREATE OR REPLACE FUNCTION public.course_start() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO ride_courses (ride_id, base_fare, base_min, half_fare, hour_rate) VALUES (NEW.id, coalesce(NEW.fare, 0), greatest(1, coalesce(NEW.approved_hours, NEW.requested_hours, 1)) * 60, round(coalesce(NEW.hourly_rate, 0) / 2.0)::int, coalesce(NEW.hourly_rate, 0)) ON CONFLICT DO NOTHING;
  RETURN NULL;
END $$;
CREATE OR REPLACE FUNCTION public.course_bill() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c ride_courses; n int; last text;
BEGIN
  SELECT * INTO c FROM ride_courses WHERE ride_id = NEW.id FOR UPDATE;
  IF c.ride_id IS NULL THEN RETURN NEW; END IF;
  n := course_minutes(c, coalesce(NEW.started_at, NEW.completed_at), NEW.completed_at, NEW.payment_status = 'paid');
  UPDATE ride_courses SET minutes = n, closed_at = coalesce(closed_at, NEW.completed_at) WHERE ride_id = NEW.id;
  IF NEW.payment_status <> 'paid' THEN NEW.fare := course_sum(c, n); END IF;
  SELECT label INTO last FROM ride_stops WHERE ride_id = NEW.id ORDER BY (done_at IS NULL), done_at DESC, created_at LIMIT 1;
  NEW.destination := coalesce(last, NEW.destination);
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION public.course_state(p_ride uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests; c ride_courses; n int; up timestamptz; paid boolean;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND auth.uid() IN (user_id, driver_id);
  IF r.id IS NULL OR r.booking_mode IS DISTINCT FROM 'hourly' THEN RETURN NULL; END IF;
  SELECT * INTO c FROM ride_courses WHERE ride_id = r.id; paid := r.payment_status = 'paid';
  IF c.ride_id IS NOT NULL THEN
    n := CASE WHEN r.status = 'completed' THEN c.minutes ELSE greatest(c.minutes, course_minutes(c, r.started_at, now(), paid)) END;
    up := r.started_at + make_interval(mins => c.base_min);
  END IF;
  RETURN jsonb_build_object('status', r.status, 'now', now(), 'started_at', r.started_at, 'hours', coalesce(r.approved_hours, 1), 'base_fare', coalesce(c.base_fare, r.fare), 'hour_rate', coalesce(c.hour_rate, r.hourly_rate, 0), 'step', course_step(),
    'minutes', coalesce(n, 0), 'until', up, 'total', CASE WHEN c.ride_id IS NULL OR r.status = 'completed' OR paid THEN r.fare ELSE course_sum(c, n) END,
    'going_on', coalesce(c.plan > 0 AND n = 0, false), 'last', c.cap_min IS NOT NULL OR paid OR coalesce(n >= 720 - c.base_min, false), 'driver_stops', c.cap_min IS NOT NULL, 'paid', paid, 'closed_at', c.closed_at,
    'wallet_short', r.payment_method ILIKE '%wallet%' AND NOT paid AND auth.uid() = r.user_id AND (SELECT wallet_balance FROM profiles WHERE id = r.user_id) < course_sum(c, n + 30),
    'stops', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'label', s.label, 'lat', s.lat, 'lng', s.lng, 'done', s.done_at IS NOT NULL) ORDER BY s.done_at NULLS LAST, s.created_at) FROM ride_stops s WHERE s.ride_id = r.id), '[]'::jsonb));
END $$;
CREATE OR REPLACE FUNCTION public.course_act(p_ride uuid, p_action text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests; c ride_courses; n int; drv boolean;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND auth.uid() IN (user_id, driver_id) FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO c FROM ride_courses WHERE ride_id = r.id FOR UPDATE;
  IF r.status <> 'in_progress' OR c.ride_id IS NULL THEN RAISE EXCEPTION 'COURSE_OVER: This trip is over.'; END IF;
  drv := auth.uid() = r.driver_id; n := greatest(c.minutes, course_minutes(c, r.started_at, now(), r.payment_status = 'paid'));
  IF p_action = 'continue' AND NOT drv THEN
    IF c.cap_min IS NOT NULL THEN RAISE EXCEPTION 'COURSE_CAP: Your driver cannot continue after this time.'; END IF;
    UPDATE ride_courses SET plan = 1, closed_at = NULL WHERE ride_id = r.id;
    PERFORM course_tell(r.driver_id, r.id, 'Your passenger continues', 'Votre passager continue', 'Each minute after the time booked is added. Say it in the app if you cannot.', 'Chaque minute après le temps réservé est ajoutée. Dites-le dans l’app si vous ne pouvez pas.', true);
  ELSIF p_action = 'end' AND NOT drv THEN
    UPDATE ride_courses SET closed_at = now(), plan = 0 WHERE ride_id = r.id AND closed_at IS NULL;
    PERFORM course_tell(r.driver_id, r.id, 'Your passenger says the trip is over', 'Votre passager dit que la course est finie', 'Confirm the end, or say that you are still driving.', 'Confirmez la fin, ou dites que vous roulez encore.', true);
  ELSIF p_action = 'cannot' AND drv THEN
    UPDATE ride_courses SET cap_min = n, minutes = n, plan = 0 WHERE ride_id = r.id;
    PERFORM course_tell(r.user_id, r.id, 'Your driver cannot continue', 'Votre chauffeur ne peut pas continuer', 'The trip ends at the time already counted. Nothing more is added.', 'La course se termine à l’heure déjà comptée. Rien de plus n’est ajouté.', false);
  ELSIF p_action = 'can' AND drv THEN
    -- From now on only: the time driven while "I cannot" was on is not charged afterwards.
    IF c.cap_min IS NOT NULL AND now() > r.started_at + make_interval(mins => c.base_min + c.cap_min + 1) THEN RAISE EXCEPTION 'COURSE_LATE: The time counted is over. End the trip.'; END IF;
    UPDATE ride_courses SET cap_min = NULL WHERE ride_id = r.id;
    PERFORM course_tell(r.user_id, r.id, 'Your driver can continue', 'Votre chauffeur peut continuer', 'Each minute after the time booked is added.', 'Chaque minute après le temps réservé est ajoutée.', false);
  ELSIF p_action = 'still' AND drv THEN
    IF c.closed_at IS NULL THEN RETURN course_state(r.id); END IF;
    UPDATE ride_courses SET closed_at = NULL, contested = contested + 1 WHERE ride_id = r.id;
    PERFORM course_tell(r.user_id, r.id, 'Your driver says the trip goes on', 'Votre chauffeur dit que la course continue', 'Not right? Tell us from Help and support.', 'Ce n’est pas exact ? Dites-le-nous dans Aide et assistance.', false);
  ELSE RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN course_state(r.id);
END $$;

-- told: 0 a word before the end, 1 the hour is over, then once every half hour. The screens count by themselves.
CREATE OR REPLACE FUNCTION public.course_sweep() RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE x record; n int; up timestamptz; done int := 0; last boolean; t text; k int; half text;
BEGIN
  FOR x IN SELECT r.id, r.user_id, r.driver_id, r.started_at, r.fare, r.payment_status = 'paid' AS paid, c FROM ride_courses c JOIN ride_requests r ON r.id = c.ride_id WHERE r.status = 'in_progress' FOR UPDATE OF r SKIP LOCKED LOOP
    BEGIN
      IF (x.c).closed_at < now() - make_interval(mins => course_setting('close_min', 10)::int) THEN
        UPDATE ride_requests SET status = 'completed', completed_by = 'auto' WHERE id = x.id; done := done + 1; CONTINUE;
      END IF;
      IF (x.c).closed_at IS NOT NULL THEN CONTINUE; END IF;
      n := greatest((x.c).minutes, course_minutes(x.c, x.started_at, now(), x.paid)); up := x.started_at + make_interval(mins => (x.c).base_min);
      last := (x.c).cap_min IS NOT NULL OR x.paid OR n >= 720 - (x.c).base_min; half := round((x.c).hour_rate / 2.0) || ' FCFA'; t := course_sum(x.c, n) || ' FCFA';
      IF n > (x.c).minutes THEN
        UPDATE ride_courses SET minutes = n WHERE ride_id = x.id;
        IF x.fare IS DISTINCT FROM course_sum(x.c, n) THEN UPDATE ride_requests SET fare = course_sum(x.c, n) WHERE id = x.id; END IF;
      END IF;
      k := CASE WHEN now() >= up AND NOT last THEN 1 + n / 30 WHEN now() >= up - make_interval(mins => course_setting('warn_min', 10)::int) THEN 0 ELSE -1 END;
      IF k > (x.c).told THEN
        UPDATE ride_courses SET told = k WHERE ride_id = x.id; done := done + 1;
        IF k = 0 AND last THEN
          PERFORM course_tell(x.user_id, x.id, 'Your time ends soon', 'Votre temps se termine bientôt', 'Your driver stops at the time shown in the app.', 'Votre chauffeur s’arrête à l’heure affichée dans l’app.', false);
          PERFORM course_tell(x.driver_id, x.id, 'The time counted ends soon', 'Le temps compté se termine bientôt', 'Go to the last stop: nothing more is added.', 'Allez au dernier arrêt : rien de plus n’est ajouté.', true);
        ELSIF k = 0 THEN
          PERFORM course_tell(x.user_id, x.id, 'Your time ends soon', 'Votre temps se termine bientôt', 'After it, each minute is added: ' || half || ' for 30 minutes.', 'Ensuite, chaque minute est ajoutée : ' || half || ' pour 30 minutes.', false);
          PERFORM course_tell(x.driver_id, x.id, 'The time counted ends soon', 'Le temps compté se termine bientôt', 'After it, each minute is added. Cannot continue? Say it in the app.', 'Ensuite, chaque minute est ajoutée. Vous ne pouvez pas ? Dites-le dans l’app.', true);
        ELSIF k = 1 THEN
          PERFORM course_tell(x.user_id, x.id, 'The time booked is over', 'Le temps réservé est terminé', 'Each minute is now added. Follow the total in the app.', 'Chaque minute est maintenant ajoutée. Suivez le total dans l’app.', false);
          PERFORM course_tell(x.driver_id, x.id, 'The time booked is over', 'Le temps réservé est terminé', 'Each minute is now added. Follow the total in the app.', 'Chaque minute est maintenant ajoutée. Suivez le total dans l’app.', true);
        ELSE
          PERFORM course_tell(x.user_id, x.id, 'Total so far: ' || t, 'Total pour l’instant : ' || t, 'Each minute is added until the last stop.', 'Chaque minute est ajoutée jusqu’au dernier arrêt.', false);
          PERFORM course_tell(x.driver_id, x.id, 'Total so far: ' || t, 'Total pour l’instant : ' || t, 'Each minute is added until the last stop.', 'Chaque minute est ajoutée jusqu’au dernier arrêt.', true);
        END IF;
      END IF;
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'course %: %', x.id, SQLERRM; END;
  END LOOP;
  IF done > 0 THEN BEGIN PERFORM call_function('push-send'); EXCEPTION WHEN OTHERS THEN NULL; END; END IF;
  RETURN done;
END $$;
REVOKE ALL ON FUNCTION public.course_minutes(ride_courses, timestamptz, timestamptz, boolean), public.course_step(), public.course_sum(ride_courses, int) FROM PUBLIC, anon, authenticated;

-- A private car for one trip: a little above the taxi, no longer dearer than a whole hour.
-- 3 km about 1,500 FCFA, 10 km about 3,000. Only the former starting price is replaced.
UPDATE public.service_config SET base_fare = 600, per_km_rate = 180, per_minute_rate = 25, min_fare = 1500 WHERE service_type = 'private_driver' AND base_fare = 7000 AND per_km_rate = 500;
UPDATE public.countries SET base_fare_private_driver = 600, per_km_private_driver = 180 WHERE code = 'CM' AND base_fare_private_driver = 7000;
