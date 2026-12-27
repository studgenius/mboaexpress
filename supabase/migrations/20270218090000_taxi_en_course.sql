-- "Taxi en course" (asked on 27 December 2026): hired by the hour, stops added on the way, and
-- each half hour started after the time booked adds half the price of an hour, by itself.
-- One total, paid at the last stop. The server keeps the clock, not the phones.
INSERT INTO public.app_settings (key, value) VALUES ('course', '{"grace_min": 5, "warn_min": 10, "radius_km": 30, "close_min": 10}') ON CONFLICT (key) DO NOTHING;
CREATE OR REPLACE FUNCTION public.course_setting(p_key text, p_default numeric) RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT (value ->> p_key)::numeric FROM app_settings WHERE key = 'course'), p_default) $$;

CREATE TABLE IF NOT EXISTS public.ride_courses (
  ride_id uuid PRIMARY KEY REFERENCES public.ride_requests(id) ON DELETE CASCADE,
  base_fare int NOT NULL, base_min int NOT NULL, half_fare int NOT NULL,
  blocks int NOT NULL DEFAULT 0 CHECK (blocks BETWEEN 0 AND 24),   -- half hours counted so far
  cap int,                                                         -- the driver cannot go further than this
  plan int NOT NULL DEFAULT 0,                                     -- half hours the passenger announced
  warned int NOT NULL DEFAULT -1, closed_at timestamptz, contested int NOT NULL DEFAULT 0);
ALTER TABLE public.ride_courses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ride_courses FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.ride_courses TO service_role;
CREATE TABLE IF NOT EXISTS public.ride_stops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid NOT NULL REFERENCES public.ride_requests(id) ON DELETE CASCADE,
  label text NOT NULL CHECK (length(btrim(label)) BETWEEN 3 AND 120 AND label !~ '[<>]'), lat double precision, lng double precision,
  added_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(), done_at timestamptz);
CREATE INDEX IF NOT EXISTS ride_stops_ride ON public.ride_stops (ride_id, created_at);
ALTER TABLE public.ride_stops ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ride_stops FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.ride_stops TO service_role;

-- Booked by the hour: paid at the end, so no card (it is charged before) and enough in the wallet for the first part.
CREATE OR REPLACE FUNCTION public.guard_course_pay() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.booking_mode IS DISTINCT FROM 'hourly' OR auth.uid() IS NULL OR NEW.user_id IS DISTINCT FROM auth.uid() THEN RETURN NEW; END IF;
  IF NEW.payment_method ILIKE '%card%' THEN RAISE EXCEPTION 'COURSE_CARD: By the hour, the total is known at the end: choose cash, Mobile Money or your wallet.'; END IF;
  IF NEW.payment_method ILIKE '%wallet%' AND coalesce((SELECT wallet_balance FROM profiles WHERE id = NEW.user_id), 0) < NEW.fare THEN RAISE EXCEPTION 'COURSE_BALANCE: Your wallet balance is too low. Top up or pick another payment method.'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_course_pay ON public.ride_requests;
CREATE TRIGGER guard_course_pay BEFORE INSERT ON public.ride_requests FOR EACH ROW EXECUTE FUNCTION public.guard_course_pay();

-- The clock starts with the PIN.
CREATE OR REPLACE FUNCTION public.course_start() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO ride_courses (ride_id, base_fare, base_min, half_fare) VALUES (NEW.id, coalesce(NEW.fare, 0), greatest(1, coalesce(NEW.approved_hours, NEW.requested_hours, 1)) * 60, round(coalesce(NEW.hourly_rate, 0) / 2.0)::int) ON CONFLICT DO NOTHING;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS course_start ON public.ride_requests;
CREATE TRIGGER course_start AFTER UPDATE OF status ON public.ride_requests FOR EACH ROW WHEN (NEW.booking_mode = 'hourly' AND NEW.status = 'in_progress' AND OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION public.course_start();

-- Half hours used at a moment: one starts five minutes after the time already paid.
CREATE OR REPLACE FUNCTION public.course_blocks(c ride_courses, p_started timestamptz, p_at timestamptz, p_paid boolean) RETURNS int LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN p_paid THEN c.blocks ELSE greatest(0, least(ceil((extract(epoch FROM least(p_at, coalesce(c.closed_at, p_at)) - p_started) / 60 - c.base_min - course_setting('grace_min', 5)) / 30)::int, (720 - c.base_min) / 30, coalesce(c.cap, 24))) END $$;

-- The bill, whoever ends the trip and however late the phone sends it.
CREATE OR REPLACE FUNCTION public.course_bill() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c ride_courses; n int; last text;
BEGIN
  SELECT * INTO c FROM ride_courses WHERE ride_id = NEW.id FOR UPDATE;
  IF c.ride_id IS NULL THEN RETURN NEW; END IF;
  n := course_blocks(c, coalesce(NEW.started_at, NEW.completed_at), NEW.completed_at, NEW.payment_status = 'paid');
  UPDATE ride_courses SET blocks = n, closed_at = coalesce(closed_at, NEW.completed_at) WHERE ride_id = NEW.id;
  IF NEW.payment_status <> 'paid' THEN NEW.fare := c.base_fare + n * c.half_fare; END IF;
  SELECT label INTO last FROM ride_stops WHERE ride_id = NEW.id ORDER BY (done_at IS NULL), done_at DESC, created_at LIMIT 1;
  NEW.destination := coalesce(last, NEW.destination);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS zz_course_bill ON public.ride_requests;
CREATE TRIGGER zz_course_bill BEFORE UPDATE OF status ON public.ride_requests FOR EACH ROW WHEN (NEW.booking_mode = 'hourly' AND NEW.status = 'completed' AND OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION public.course_bill();
-- From the wallet: the whole total at once. Not enough: the usual page for an unpaid trip.
CREATE OR REPLACE FUNCTION public.course_pay() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  BEGIN PERFORM wallet_charge_ride(NEW.user_id, NEW.id, NEW.fare::int, 'Ride: ' || split_part(NEW.pickup, ',', 1) || ' → ' || split_part(NEW.destination, ',', 1));
  EXCEPTION WHEN raise_exception THEN NULL; END;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS s_course_pay ON public.ride_requests;
CREATE TRIGGER s_course_pay AFTER UPDATE OF status ON public.ride_requests FOR EACH ROW WHEN (NEW.booking_mode = 'hourly' AND NEW.status = 'completed' AND OLD.status IS DISTINCT FROM NEW.status AND NEW.payment_method ILIKE '%wallet%' AND NEW.payment_status IN ('pending', 'failed')) EXECUTE FUNCTION public.course_pay();

CREATE OR REPLACE FUNCTION public.course_tell(p_user uuid, p_ride uuid, p_en text, p_fr text, p_en2 text, p_fr2 text, p_driver boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE en boolean := user_is_english(p_user);
BEGIN PERFORM push_notify(p_user, CASE WHEN en THEN p_en ELSE p_fr END, CASE WHEN en THEN p_en2 ELSE p_fr2 END, CASE WHEN p_driver THEN '/?open=navigation' ELSE '/?open=journey' END, 'course-' || left(p_ride::text, 8), 15);
EXCEPTION WHEN OTHERS THEN RAISE WARNING 'course push: %', SQLERRM; END $$;

-- What both screens show.
CREATE OR REPLACE FUNCTION public.course_state(p_ride uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests; c ride_courses; n int; up timestamptz; paid boolean;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND auth.uid() IN (user_id, driver_id);
  IF r.id IS NULL OR r.booking_mode IS DISTINCT FROM 'hourly' THEN RETURN NULL; END IF;
  SELECT * INTO c FROM ride_courses WHERE ride_id = r.id; paid := r.payment_status = 'paid';
  IF c.ride_id IS NOT NULL THEN
    n := CASE WHEN r.status = 'completed' THEN c.blocks ELSE greatest(c.blocks, course_blocks(c, r.started_at, now(), paid)) END;
    up := r.started_at + make_interval(mins => c.base_min + n * 30);
  END IF;
  RETURN jsonb_build_object('status', r.status, 'now', now(), 'started_at', r.started_at, 'hours', coalesce(r.approved_hours, 1), 'base_fare', coalesce(c.base_fare, r.fare), 'half', coalesce(c.half_fare, round(coalesce(r.hourly_rate, 0) / 2.0)),
    'blocks', coalesce(n, 0), 'until', up, 'grace', course_setting('grace_min', 5), 'total', CASE WHEN c.ride_id IS NULL OR r.status = 'completed' OR paid THEN r.fare ELSE c.base_fare + n * c.half_fare END,
    'going_on', coalesce(c.plan > n, false), 'last', c.cap IS NOT NULL OR paid OR coalesce(n >= (720 - c.base_min) / 30, false), 'driver_stops', c.cap IS NOT NULL, 'paid', paid, 'closed_at', c.closed_at,
    'wallet_short', r.payment_method ILIKE '%wallet%' AND NOT paid AND auth.uid() = r.user_id AND (SELECT wallet_balance FROM profiles WHERE id = r.user_id) < c.base_fare + (n + 1) * c.half_fare,
    'stops', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'label', s.label, 'lat', s.lat, 'lng', s.lng, 'done', s.done_at IS NOT NULL) ORDER BY s.done_at NULLS LAST, s.created_at) FROM ride_stops s WHERE s.ride_id = r.id), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.course_add_stop(p_ride uuid, p_label text, p_lat double precision DEFAULT NULL, p_lng double precision DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests; t text := btrim(regexp_replace(coalesce(p_label, ''), '[<>[:cntrl:]]', '', 'g')); mine boolean; o uuid;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND auth.uid() IN (user_id, driver_id) FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF r.booking_mode IS DISTINCT FROM 'hourly' OR r.status NOT IN ('accepted', 'arrived', 'in_progress') THEN RAISE EXCEPTION 'COURSE_NOT_NOW: Stops are added once a driver has accepted, until the end of the trip.'; END IF;
  IF length(t) < 3 THEN RAISE EXCEPTION 'COURSE_STOP: Write the place.'; END IF;
  IF (SELECT count(*) FILTER (WHERE done_at IS NULL) >= 8 OR count(*) >= 30 FROM ride_stops WHERE ride_id = r.id) THEN RAISE EXCEPTION 'COURSE_MANY: Eight stops ahead at most.'; END IF;
  IF p_lat IS NULL OR p_lng IS NULL OR abs(p_lat) > 90 OR abs(p_lng) > 180 THEN p_lat := NULL; p_lng := NULL;
  ELSIF r.pickup_lat IS NOT NULL AND distance_km(r.pickup_lat::float8, r.pickup_lng::float8, p_lat, p_lng) > course_setting('radius_km', 30) THEN RAISE EXCEPTION 'COURSE_FAR: This place is outside the city. For another city, book Other cities.'; END IF;
  INSERT INTO ride_stops (ride_id, label, lat, lng, added_by) VALUES (r.id, left(t, 120), p_lat, p_lng, auth.uid());
  mine := auth.uid() = r.driver_id; o := CASE WHEN mine THEN r.user_id ELSE r.driver_id END;
  PERFORM course_tell(o, r.id, 'New stop', 'Nouvel arrêt', 'Open the trip to see it.', 'Ouvrez la course pour le voir.', NOT mine);
  RETURN course_state(r.id);
END $$;
CREATE OR REPLACE FUNCTION public.course_stop(p_stop uuid, p_action text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s ride_stops; r ride_requests;
BEGIN
  SELECT * INTO s FROM ride_stops WHERE id = p_stop;
  SELECT * INTO r FROM ride_requests WHERE id = s.ride_id AND auth.uid() IN (user_id, driver_id) FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF r.status NOT IN ('accepted', 'arrived', 'in_progress') THEN RAISE EXCEPTION 'COURSE_OVER: This trip is over.'; END IF;
  IF p_action = 'done' AND auth.uid() = r.driver_id AND r.status = 'in_progress' THEN UPDATE ride_stops SET done_at = now() WHERE id = s.id AND done_at IS NULL;
  ELSIF p_action = 'remove' THEN DELETE FROM ride_stops WHERE id = s.id AND done_at IS NULL;
  ELSE RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN course_state(r.id);
END $$;
-- continue / end: the passenger. cannot / can / still: the driver.
CREATE OR REPLACE FUNCTION public.course_act(p_ride uuid, p_action text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests; c ride_courses; n int; drv boolean;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND auth.uid() IN (user_id, driver_id) FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO c FROM ride_courses WHERE ride_id = r.id FOR UPDATE;
  IF r.status <> 'in_progress' OR c.ride_id IS NULL THEN RAISE EXCEPTION 'COURSE_OVER: This trip is over.'; END IF;
  drv := auth.uid() = r.driver_id; n := greatest(c.blocks, course_blocks(c, r.started_at, now(), r.payment_status = 'paid'));
  IF p_action = 'continue' AND NOT drv THEN
    IF c.cap IS NOT NULL THEN RAISE EXCEPTION 'COURSE_CAP: Your driver cannot continue after this time.'; END IF;
    UPDATE ride_courses SET plan = least(24, n + 1), closed_at = NULL WHERE ride_id = r.id;
    PERFORM course_tell(r.driver_id, r.id, 'Your passenger continues', 'Votre passager continue', '30 more minutes. Say it in the app if you cannot.', '30 minutes de plus. Dites-le dans l’app si vous ne pouvez pas.', true);
  ELSIF p_action = 'end' AND NOT drv THEN
    UPDATE ride_courses SET closed_at = now(), plan = 0 WHERE ride_id = r.id AND closed_at IS NULL;
    PERFORM course_tell(r.driver_id, r.id, 'Your passenger says the trip is over', 'Votre passager dit que la course est finie', 'Confirm the end, or say that you are still driving.', 'Confirmez la fin, ou dites que vous roulez encore.', true);
  ELSIF p_action = 'cannot' AND drv THEN
    UPDATE ride_courses SET cap = n, blocks = n, plan = 0 WHERE ride_id = r.id;
    PERFORM course_tell(r.user_id, r.id, 'Your driver cannot continue', 'Votre chauffeur ne peut pas continuer', 'The trip ends at the time already counted. Nothing more is added.', 'La course se termine à l’heure déjà comptée. Rien de plus n’est ajouté.', false);
  ELSIF p_action = 'can' AND drv THEN
    -- From now on only: the time driven while "I cannot" was on is not charged afterwards.
    IF c.cap IS NOT NULL AND now() > r.started_at + make_interval(mins => c.base_min + c.cap * 30 + course_setting('grace_min', 5)::int) THEN RAISE EXCEPTION 'COURSE_LATE: The time counted is over. End the trip.'; END IF;
    UPDATE ride_courses SET cap = NULL WHERE ride_id = r.id;
    PERFORM course_tell(r.user_id, r.id, 'Your driver can continue', 'Votre chauffeur peut continuer', 'Each half hour started is added.', 'Chaque demi-heure commencée est ajoutée.', false);
  ELSIF p_action = 'still' AND drv THEN
    IF c.closed_at IS NULL THEN RETURN course_state(r.id); END IF;
    UPDATE ride_courses SET closed_at = NULL, contested = contested + 1 WHERE ride_id = r.id;
    PERFORM course_tell(r.user_id, r.id, 'Your driver says the trip goes on', 'Votre chauffeur dit que la course continue', 'Not right? Tell us from Help and support.', 'Ce n’est pas exact ? Dites-le-nous dans Aide et assistance.', false);
  ELSE RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN course_state(r.id);
END $$;

-- Every minute: a word before the end, the half hour that starts, and the end nobody confirmed.
CREATE OR REPLACE FUNCTION public.course_sweep() RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE x record; n int; up timestamptz; done int := 0; last boolean; t text; half text;
BEGIN
  FOR x IN SELECT r.id, r.user_id, r.driver_id, r.started_at, r.payment_status = 'paid' AS paid, c FROM ride_courses c JOIN ride_requests r ON r.id = c.ride_id WHERE r.status = 'in_progress' FOR UPDATE OF r SKIP LOCKED LOOP
    BEGIN
      IF (x.c).closed_at < now() - make_interval(mins => course_setting('close_min', 10)::int) THEN
        UPDATE ride_requests SET status = 'completed', completed_by = 'auto' WHERE id = x.id; done := done + 1; CONTINUE;
      END IF;
      IF (x.c).closed_at IS NOT NULL THEN CONTINUE; END IF;
      n := greatest((x.c).blocks, course_blocks(x.c, x.started_at, now(), x.paid)); up := x.started_at + make_interval(mins => (x.c).base_min + n * 30);
      last := (x.c).cap IS NOT NULL OR x.paid OR n >= (720 - (x.c).base_min) / 30; half := (x.c).half_fare || ' FCFA';
      IF n > (x.c).blocks THEN
        UPDATE ride_courses SET blocks = n WHERE ride_id = x.id;
        UPDATE ride_requests SET fare = (x.c).base_fare + n * (x.c).half_fare WHERE id = x.id; done := done + 1;
        t := ((x.c).base_fare + n * (x.c).half_fare) || ' FCFA';
        PERFORM course_tell(x.user_id, x.id, '+30 min: ' || half, '+30 min : ' || half, 'Total so far: ' || t || '.', 'Total pour l’instant : ' || t || '.', false);
        PERFORM course_tell(x.driver_id, x.id, '+30 min: ' || half, '+30 min : ' || half, 'Total so far: ' || t || '.', 'Total pour l’instant : ' || t || '.', true);
      ELSIF (x.c).warned < n AND now() >= up - make_interval(mins => course_setting('warn_min', 10)::int) THEN
        UPDATE ride_courses SET warned = n WHERE ride_id = x.id; done := done + 1;
        IF last THEN
          PERFORM course_tell(x.user_id, x.id, 'Your time ends soon', 'Votre temps se termine bientôt', 'Your driver stops at the time shown in the app.', 'Votre chauffeur s’arrête à l’heure affichée dans l’app.', false);
          PERFORM course_tell(x.driver_id, x.id, 'The time counted ends soon', 'Le temps compté se termine bientôt', 'Go to the last stop: nothing more is added.', 'Allez au dernier arrêt : rien de plus n’est ajouté.', true);
        ELSE
          PERFORM course_tell(x.user_id, x.id, 'Your time ends soon', 'Votre temps se termine bientôt', 'If you go on, 30 minutes are added: ' || half || '.', 'Si vous continuez, 30 minutes sont ajoutées : ' || half || '.', false);
          PERFORM course_tell(x.driver_id, x.id, 'The time counted ends soon', 'Le temps compté se termine bientôt', 'If the trip goes on, 30 minutes are added. Cannot continue? Say it in the app.', 'Si la course continue, 30 minutes sont ajoutées. Vous ne pouvez pas ? Dites-le dans l’app.', true);
        END IF;
      END IF;
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'course %: %', x.id, SQLERRM; END;
  END LOOP;
  IF done > 0 THEN BEGIN PERFORM call_function('push-send'); EXCEPTION WHEN OTHERS THEN NULL; END; END IF;
  RETURN done;
END $$;

-- The places visited are forgotten with the positions of the trip.
CREATE OR REPLACE FUNCTION public.forget_course_stops() RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n int; BEGIN
  DELETE FROM ride_stops WHERE created_at < now() - make_interval(days => coalesce((SELECT (value ->> 'trip_coordinates_days')::int FROM app_settings WHERE key = 'retention'), 90)); GET DIAGNOSTICS n = ROW_COUNT; RETURN n; END $$;

-- The former way (whole hours, one answer each) stays only for a trip that has not started.
CREATE OR REPLACE FUNCTION public.request_extension(p_ride uuid, p_hours integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r ride_requests%ROWTYPE; extra int; en boolean;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND user_id = auth.uid() FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'RIDE_NOT_FOUND'; END IF;
  IF EXISTS (SELECT 1 FROM ride_courses WHERE ride_id = r.id) THEN RAISE EXCEPTION 'NOT_NOW: extra time is added by itself during the trip'; END IF;
  IF r.booking_mode <> 'hourly' OR r.driver_id IS NULL OR r.status NOT IN ('accepted', 'arrived', 'in_progress') THEN RAISE EXCEPTION 'NOT_NOW: ask for more time once your driver has accepted'; END IF;
  IF p_hours IS NULL OR p_hours < 1 OR coalesce(r.approved_hours, 1) + p_hours > 12 THEN RAISE EXCEPTION 'HOURS: 12 hours a day at most'; END IF;
  IF EXISTS (SELECT 1 FROM hourly_booking_extensions WHERE ride_id = r.id AND status = 'pending') THEN RAISE EXCEPTION 'WAITING: your driver has not answered yet'; END IF;
  extra := (coalesce(r.hourly_rate, 0) * p_hours)::int;
  IF r.payment_method NOT ILIKE 'cash%' AND r.payment_status = 'paid' AND (SELECT wallet_balance FROM profiles WHERE id = r.user_id) < extra THEN
    RAISE EXCEPTION 'BALANCE: the extra time is paid from your wallet, top it up first';
  END IF;
  INSERT INTO hourly_booking_extensions (ride_id, customer_id, driver_id, requested_hours) VALUES (r.id, r.user_id, r.driver_id, p_hours);
  UPDATE ride_requests SET extension_requested_hours = p_hours, extension_status = 'pending', extension_requested_at = now() WHERE id = r.id;
  en := user_is_english(r.driver_id);
  PERFORM push_notify(r.driver_id, CASE WHEN en THEN 'Your passenger asks for ' || p_hours || ' h more' ELSE 'Votre passager demande ' || p_hours || ' h de plus' END,
    CASE WHEN en THEN 'Open to accept or decline.' ELSE 'Ouvrez pour accepter ou refuser.' END, '/?open=home', 'ext-' || left(r.id::text, 8), 15);
  RETURN jsonb_build_object('extra', extra);
END $function$;
CREATE OR REPLACE FUNCTION public.answer_extension(p_id uuid, p_accept boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE x hourly_booking_extensions%ROWTYPE; r ride_requests%ROWTYPE; extra int := 0; en boolean;
BEGIN
  SELECT * INTO x FROM hourly_booking_extensions WHERE id = p_id AND driver_id = auth.uid() FOR UPDATE;
  IF x.id IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF x.status <> 'pending' THEN RAISE EXCEPTION 'ANSWERED: you already answered this request'; END IF;
  SELECT * INTO r FROM ride_requests WHERE id = x.ride_id FOR UPDATE;
  IF r.driver_id IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF p_accept THEN
    IF EXISTS (SELECT 1 FROM ride_courses WHERE ride_id = r.id) THEN RAISE EXCEPTION 'NOT_NOW: extra time is added by itself during the trip'; END IF;
    IF r.status NOT IN ('accepted', 'arrived', 'in_progress') THEN RAISE EXCEPTION 'TOO_LATE: this trip is over'; END IF;
    IF coalesce(r.approved_hours, 1) + x.requested_hours > 12 THEN RAISE EXCEPTION 'HOURS: 12 hours a day at most'; END IF;
    extra := (coalesce(r.hourly_rate, 0) * x.requested_hours)::int;
    IF extra > 0 AND r.payment_status = 'paid' THEN
      -- Already paid in the app: the extra time comes from the passenger's wallet.
      BEGIN PERFORM wallet_charge_ride(r.user_id, r.id, extra, 'Extra time: ' || x.requested_hours || ' h');
      EXCEPTION WHEN raise_exception THEN RAISE EXCEPTION 'BALANCE: the passenger''s wallet is too low for the extra time'; END;
    END IF;
    UPDATE ride_requests SET approved_hours = coalesce(approved_hours, 1) + x.requested_hours, fare = coalesce(fare, 0) + extra, extension_status = 'accepted' WHERE id = r.id;
  ELSE
    UPDATE ride_requests SET extension_status = 'declined' WHERE id = r.id;
  END IF;
  UPDATE hourly_booking_extensions SET status = CASE WHEN p_accept THEN 'accepted' ELSE 'declined' END, responded_at = now() WHERE id = x.id;
  en := user_is_english(r.user_id);
  PERFORM push_notify(r.user_id, CASE WHEN p_accept THEN CASE WHEN en THEN 'Extra time accepted' ELSE 'Temps supplémentaire accepté' END ELSE CASE WHEN en THEN 'Extra time declined' ELSE 'Temps supplémentaire refusé' END END,
    CASE WHEN p_accept THEN '+' || x.requested_hours || ' h · ' || extra || ' FCFA' ELSE CASE WHEN en THEN 'Your trip ends at the time agreed.' ELSE 'Votre course se termine à l’heure prévue.' END END, '/?open=journey', 'ext-' || left(r.id::text, 8), 30);
  RETURN jsonb_build_object('extra', extra);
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
      ('saved_places', 'user_id', 'saved_places'), ('wallet_transactions', 'user_id', 'wallet_transactions'), ('payment_attempts', 'user_id', 'payment_attempts'),
      ('sos_alerts', 'user_id', 'sos_alerts'), ('ride_stops', 'added_by', 'ride_stops'), ('emergency_contacts', 'user_id', 'emergency_contacts'), ('complaints', 'user_id', 'complaints'),
      ('notification_preferences', 'user_id', 'notification_preferences'), ('user_languages', 'user_id', 'user_languages'), ('user_locations', 'user_id', 'user_locations'),
      ('provider_applications', 'user_id', 'provider_applications'), ('driver_applications', 'driver_id', 'driver_applications'),
      ('provider_documents', 'provider_id', 'provider_documents'), ('provider_vehicles', 'provider_id', 'provider_vehicles'),
      ('driver_earnings', 'driver_id', 'driver_earnings'), ('ride_reviews', 'reviewer_id', 'ride_reviews'), ('passenger_points', 'user_id', 'points'), ('corides', 'owner_id', 'corides'),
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
    ('mboa-driver-watch', '*/5 * * * *', 'SELECT public.driver_watch_sweep()'),
    ('mboa-dispatch', '* * * * *', 'SELECT public.dispatch_sweep(); SELECT public.job_sweep()'),
    ('mboa-payments', '*/2 * * * *', 'SELECT public.payments_sweep()'),
    ('mboa-shifts', '* * * * *', 'SELECT public.shift_sweep()'),
    ('mboa-vehicle-scan', '*/10 * * * *', 'SELECT public.vehicle_scan()'),
    ('mboa-send', '* * * * *', 'SELECT public.call_function(''push-send''); SELECT public.call_function(''summary-mailer'')'),
    ('mboa-shelf-hold', '* * * * *', 'SELECT public.shelf_hold_sweep()'),
    ('mboa-resilience-sweep', '*/5 * * * *', 'SELECT public.resilience_sweep()'),
    ('mboa-attack-test', '25 3 * * *', 'SELECT public.attack_test_due()'),
    ('mboa-attack-test', '25 3 * * *', 'SELECT public.attack_test_due()'),
    ('mboa-attack-test', '25 3 * * *', 'SELECT public.attack_test_due()'),
    ('mboa-attack-test', '25 3 * * *', 'SELECT public.attack_test_due()'),
    ('mboa-security-scan', '7 * * * *', 'SELECT public.run_security_scan()'),
    ('mboaexpress-privacy-daily', '30 2 * * *', 'SELECT public.process_due_deletions(); SELECT public.purge_expired_personal_data()'),
    ('mboa-device-retention', '17 3 * * *', 'SELECT public.device_retention()'),
    ('mboa-expire-gifts', '20 3 * * *', 'SELECT public.expire_gifts()'),
    ('mboa-clean-summaries', '40 3 * * *', 'SELECT public.clean_summaries()'),
    ('mboa-loyalty', '45 2 * * *', 'SELECT public.loyalty_sweep()'),
    ('mboa-rules', '10 5 * * *', 'SELECT public.rules_sweep()'),
    ('mboa-scheduled', '* * * * *', 'SELECT public.scheduled_sweep(); SELECT public.approach_sweep(); SELECT public.course_sweep()'),
    ('mboa-buses', '*/10 * * * *', 'SELECT public.bus_sweep()'),
    ('mboa-dispatch-clean', '50 3 * * *', 'SELECT public.dispatch_clean()'),
    ('mboa-parcel-forget', '55 3 * * *', 'SELECT public.parcel_forget(); SELECT public.care_forget(); SELECT public.forget_course_stops()'),
    ('mboa-coride', '*/5 * * * *', 'SELECT public.coride_sweep()'),
    ('mboa-visits', '*/10 * * * *', 'SELECT public.visit_sweep()'),
    ('mboa-household-reminders', '0 8 * * *', 'SELECT public.queue_household_reminders()')) x(name, at, cmd) LOOP
    PERFORM cron.schedule(t.name, t.at, t.cmd);
    n := n + 1;
  END LOOP;
  RETURN n;
END $function$;
SELECT public.ensure_timers();

REVOKE ALL ON FUNCTION public.course_setting(text, numeric), public.guard_course_pay(), public.course_start(), public.course_blocks(ride_courses, timestamptz, timestamptz, boolean), public.course_bill(), public.course_pay(), public.course_tell(uuid, uuid, text, text, text, text, boolean),
  public.course_state(uuid), public.course_add_stop(uuid, text, double precision, double precision), public.course_stop(uuid, text), public.course_act(uuid, text), public.course_sweep(), public.forget_course_stops() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.course_state(uuid), public.course_add_stop(uuid, text, double precision, double precision), public.course_stop(uuid, text), public.course_act(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.course_sweep(), public.forget_course_stops() TO service_role;
