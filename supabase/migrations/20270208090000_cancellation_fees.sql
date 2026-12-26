-- Who pays when a trip is cancelled on the way: decided on facts (time since acceptance,
-- distance the driver really covered, lateness, who is said to have asked), not on who
-- pressed the button. The passenger's fee goes to the driver, the driver's to the passenger;
-- MboaExpress keeps nothing. One switch for all of it: app_settings.no_show.enabled.

ALTER TABLE public.no_shows DROP CONSTRAINT IF EXISTS no_shows_kind_check;
ALTER TABLE public.no_shows ADD CONSTRAINT no_shows_kind_check CHECK (kind IN ('no_show', 'late_cancel', 'on_the_way'));

-- Where the driver was when the way to the passenger began: a distance only, never a position.
CREATE TABLE IF NOT EXISTS public.ride_approach (
  ride_id uuid PRIMARY KEY REFERENCES public.ride_requests(id) ON DELETE CASCADE, driver_id uuid NOT NULL,
  start_m int NOT NULL, at timestamptz NOT NULL DEFAULT now());
-- A trip given back by its driver, and what it cost.
CREATE TABLE IF NOT EXISTS public.driver_cancels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), ride_id uuid NOT NULL REFERENCES public.ride_requests(id) ON DELETE CASCADE,
  driver_id uuid REFERENCES auth.users(id) ON DELETE CASCADE, user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  why text NOT NULL, reason text, fee int NOT NULL DEFAULT 0 CHECK (fee >= 0), created_at timestamptz NOT NULL DEFAULT now(),
  waived_at timestamptz, waived_by uuid, waive_note text, UNIQUE (ride_id, driver_id));
CREATE INDEX IF NOT EXISTS idx_driver_cancels_driver ON public.driver_cancels(driver_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_driver_cancels_user ON public.driver_cancels(user_id);
ALTER TABLE public.ride_approach ENABLE ROW LEVEL SECURITY; ALTER TABLE public.driver_cancels ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ride_approach, public.driver_cancels FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.driver_cancels TO authenticated; GRANT ALL ON public.ride_approach, public.driver_cancels TO service_role;
DROP POLICY IF EXISTS "Own cancellations" ON public.driver_cancels;
-- The passenger sees the credit in the wallet; the reason given stays between the driver and the team.
CREATE POLICY "Own cancellations" ON public.driver_cancels FOR SELECT TO authenticated USING (driver_id = (SELECT auth.uid()) OR (SELECT is_admin()));

UPDATE app_settings SET value = '{"way_free_min": 3, "way_base": 200, "way_km": 100, "way_pct": 20, "way_max": 2000, "way_moved_m": 500, "late_min": 10, "driver_free_min": 2, "driver_pct": 20, "driver_min": 200, "driver_max": 1000, "excuses": 2}'::jsonb || value WHERE key = 'no_show';
-- On in the test project so that it can be tried; off elsewhere until the conditions are approved.
UPDATE app_settings SET value = value || jsonb_build_object('enabled', true, 'enabled_at', now())
 WHERE key = 'no_show' AND NOT coalesce((value ->> 'enabled')::boolean, false) AND EXISTS (SELECT 1 FROM app_settings WHERE key = 'demo_wallet_topups' AND value = 'true'::jsonb);

CREATE OR REPLACE FUNCTION public.note_approach(r ride_requests) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE l user_locations%ROWTYPE;
BEGIN
  IF r.driver_id IS NULL OR r.pickup_lat IS NULL OR r.scheduled_time > now() + interval '60 minutes' THEN RETURN; END IF;
  SELECT * INTO l FROM user_locations WHERE user_id = r.driver_id AND updated_at > now() - interval '10 minutes';
  IF l.user_id IS NULL THEN RETURN; END IF;
  INSERT INTO ride_approach (ride_id, driver_id, start_m) VALUES (r.id, r.driver_id, round(geo_distance_m(l.latitude, l.longitude, r.pickup_lat, r.pickup_lng))::int)
  ON CONFLICT (ride_id) DO UPDATE SET driver_id = EXCLUDED.driver_id, start_m = EXCLUDED.start_m, at = now() WHERE ride_approach.driver_id <> EXCLUDED.driver_id;
END $$;
CREATE OR REPLACE FUNCTION public.start_approach() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status = 'accepted' AND OLD.status IS DISTINCT FROM 'accepted' THEN PERFORM note_approach(NEW); END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN RAISE WARNING 'approach: %', SQLERRM; RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS start_approach ON public.ride_requests;
CREATE TRIGGER start_approach AFTER UPDATE OF status ON public.ride_requests FOR EACH ROW EXECUTE FUNCTION public.start_approach();
-- A trip accepted days ahead: the way begins an hour before.
CREATE OR REPLACE FUNCTION public.approach_sweep() RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests%ROWTYPE; n int := 0;
BEGIN
  FOR r IN SELECT q.* FROM ride_requests q WHERE q.status = 'accepted' AND q.scheduled_time BETWEEN now() - interval '1 hour' AND now() + interval '60 minutes' AND NOT EXISTS (SELECT 1 FROM ride_approach a WHERE a.ride_id = q.id AND a.driver_id = q.driver_id) LIMIT 500 LOOP
    PERFORM note_approach(r); n := n + 1;
  END LOOP;
  DELETE FROM ride_approach WHERE at < now() - interval '30 days';
  RETURN n;
END $$;

-- The one place that decides. Any doubt (no position, no proof) is free for the one who cancels.
CREATE OR REPLACE FUNCTION public.cancel_call(r ride_requests, p_by text, p_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE a ride_approach%ROWTYPE; l user_locations%ROWTYPE; moved int; mins numeric; f int := 0; n int; w timestamptz;
  excused constant text[] := ARRAY['Breakdown', 'Accident', 'I do not feel safe', 'Luggage does not fit', 'Insurance or car not in order', 'The passenger asked me to cancel'];
BEGIN
  IF no_show_setting('enabled', 0) = 0 THEN RETURN '{"why": "off", "fee": 0}'; END IF;
  IF r.driver_id IS NULL OR r.status NOT IN ('accepted', 'arrived') THEN RETURN '{"why": "no_driver", "fee": 0}'; END IF;
  mins := extract(epoch FROM now() - coalesce(r.accepted_at, now())) / 60;
  IF p_by = 'driver' THEN
    IF mins < no_show_setting('driver_free_min', 2) THEN RETURN '{"why": "just_accepted", "fee": 0}'; END IF;
    IF r.scheduled_time > now() + interval '2 hours' THEN RETURN '{"why": "early", "fee": 0}'; END IF;
    IF p_reason = ANY (excused) THEN
      -- Believed at first; a reason that comes back too often is looked at like the others.
      SELECT count(*) INTO n FROM driver_cancels c WHERE c.driver_id = r.driver_id AND c.why = 'excused' AND c.waived_at IS NULL AND c.created_at > now() - interval '30 days';
      IF n < no_show_setting('excuses', 2) THEN RETURN '{"why": "excused", "fee": 0}'; END IF;
    END IF;
    f := least(greatest(round(r.fare * no_show_setting('driver_pct', 20) / 100 / 50) * 50, no_show_setting('driver_min', 200)), no_show_setting('driver_max', 1000), floor(r.fare / 100.0) * 50)::int;
    RETURN jsonb_build_object('why', 'driver_fault', 'fee', greatest(f, 0));
  END IF;
  -- The passenger.
  IF p_reason = 'driver_asked' THEN
    SELECT count(*) INTO n FROM driver_drops d JOIN ride_requests q ON q.id = d.job_id WHERE d.job_kind = 'ride' AND d.asked AND q.user_id = r.user_id AND d.created_at > now() - interval '30 days';
    IF n < no_show_setting('excuses', 2) THEN RETURN '{"why": "driver_asked", "fee": 0}'; END IF;
  END IF;
  IF r.status = 'arrived' THEN
    w := wait_start(r) + make_interval(mins => no_show_setting('cancel_free_min', 5)::int);
    IF w > now() THEN RETURN jsonb_build_object('why', 'arrived_free', 'fee', 0, 'until', w); END IF;
    RETURN jsonb_build_object('why', 'waiting', 'fee', no_show_fee(r.fare));
  END IF;
  IF r.service_type = 'coride' THEN RETURN '{"why": "shared", "fee": 0}'; END IF;
  IF r.scheduled_time > now() + interval '60 minutes' THEN RETURN '{"why": "early", "fee": 0}'; END IF;
  IF mins < no_show_setting('way_free_min', 3) THEN RETURN jsonb_build_object('why', 'just_booked', 'fee', 0, 'until', r.accepted_at + make_interval(mins => no_show_setting('way_free_min', 3)::int)); END IF;
  SELECT * INTO a FROM ride_approach WHERE ride_id = r.id AND driver_id = r.driver_id;
  SELECT * INTO l FROM user_locations WHERE user_id = r.driver_id AND updated_at > now() - interval '10 minutes';
  IF a.ride_id IS NULL OR l.user_id IS NULL OR r.pickup_lat IS NULL THEN RETURN '{"why": "no_proof", "fee": 0}'; END IF;
  -- Late: more than the time of the road in town, plus a margin.
  IF now() > greatest(a.at + make_interval(secs => (a.start_m * 1.3 / 22000 * 3600)::float8), coalesce(r.scheduled_time, a.at)) + make_interval(mins => no_show_setting('late_min', 10)::int) THEN RETURN '{"why": "driver_late", "fee": 0}'; END IF;
  moved := a.start_m - round(geo_distance_m(l.latitude, l.longitude, r.pickup_lat, r.pickup_lng))::int;
  IF moved < least(no_show_setting('way_moved_m', 500), greatest(a.start_m * 0.5, 100)) THEN RETURN '{"why": "driver_not_moving", "fee": 0}'; END IF;
  f := round(least(greatest(least(no_show_setting('way_base', 200) + no_show_setting('way_km', 100) * moved * 1.3 / 1000, r.fare * no_show_setting('way_pct', 20) / 100), no_show_setting('way_base', 200)), no_show_setting('way_max', 2000), r.fare * 0.5) / 50) * 50;
  -- Never more than for a driver who came and waited.
  IF no_show_fee(r.fare) > 0 THEN f := least(f, no_show_fee(r.fare)); END IF;
  RETURN jsonb_build_object('why', 'on_the_way', 'fee', greatest(f, 0), 'km', round((moved * 1.3 / 1000)::numeric, 1));
END $$;

-- Shown before the person confirms: nobody discovers a fee afterwards.
CREATE OR REPLACE FUNCTION public.cancel_preview(p_ride uuid, p_reason text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests%ROWTYPE; c jsonb; paid boolean;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND auth.uid() IN (user_id, driver_id);
  IF r.id IS NULL THEN RAISE EXCEPTION 'RIDE_NOT_FOUND' USING ERRCODE = '42501'; END IF;
  c := cancel_call(r, CASE WHEN r.driver_id = auth.uid() THEN 'driver' ELSE 'passenger' END, left(p_reason, 200));
  IF r.driver_id = auth.uid() THEN RETURN c; END IF;
  paid := r.payment_status = 'paid';
  -- In cash nothing can be kept: it counts, and after a few times trips are paid in advance.
  RETURN c || jsonb_build_object('paid', paid, 'counts', c ->> 'why' IN ('on_the_way', 'waiting'), 'limit', no_show_setting('cash_limit', 2)) || CASE WHEN paid THEN '{}'::jsonb ELSE '{"fee": 0}'::jsonb END;
END $$;

CREATE OR REPLACE FUNCTION public.no_show_settle()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE c jsonb; k text; paid boolean; f int := 0; en boolean; route text := split_part(NEW.pickup, ',', 1) || ' → ' || split_part(NEW.destination, ',', 1);
BEGIN
  IF NEW.status <> 'cancelled' OR OLD.status NOT IN ('accepted', 'arrived') OR NEW.driver_id IS NULL OR (OLD.status = 'arrived' AND NEW.arrived_at IS NULL) OR NEW.user_id IS NULL THEN RETURN NULL; END IF;
  IF OLD.status = 'accepted' THEN
    -- Only the passenger's own cancellation; what the team or the system does costs nothing.
    IF auth.uid() IS DISTINCT FROM NEW.user_id THEN RETURN NULL; END IF;
    c := cancel_call(OLD, 'passenger', CASE WHEN coalesce(current_setting('mboa.driver_asked', true), '') = '1' THEN 'driver_asked' END);
    IF c ->> 'why' = 'on_the_way' THEN k := 'on_the_way'; END IF;
  ELSE k := CASE WHEN NEW.cancellation_reason = 'Passenger did not come' AND auth.uid() = NEW.driver_id THEN 'no_show'
            WHEN auth.uid() = NEW.user_id AND wait_start(NEW) < now() - make_interval(mins => no_show_setting('cancel_free_min', 5)::int) THEN 'late_cancel' END;
    IF k = 'late_cancel' AND cancel_call(OLD, 'passenger', CASE WHEN coalesce(current_setting('mboa.driver_asked', true), '') = '1' THEN 'driver_asked' END) ->> 'why' = 'driver_asked' THEN RETURN NULL; END IF;
  END IF;
  IF k IS NULL THEN RETURN NULL; END IF;
  paid := EXISTS (SELECT 1 FROM ride_requests WHERE id = NEW.id AND payment_status = 'refunded');
  IF paid THEN f := CASE WHEN k = 'on_the_way' THEN (c ->> 'fee')::int ELSE no_show_fee(NEW.fare) END; END IF;
  INSERT INTO no_shows (ride_id, user_id, driver_id, kind, prepaid, fee, waited_min)
  VALUES (NEW.id, NEW.user_id, NEW.driver_id, k, paid, f, greatest(0, floor(extract(epoch FROM now() - coalesce(NEW.arrived_at, now())) / 60))::int) ON CONFLICT DO NOTHING;
  IF NOT FOUND OR f = 0 THEN RETURN NULL; END IF;
  UPDATE profiles SET wallet_balance = wallet_balance - f WHERE id = NEW.user_id AND wallet_balance >= f;
  IF NOT FOUND THEN UPDATE no_shows SET fee = 0 WHERE ride_id = NEW.id; RETURN NULL; END IF;
  INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description, ride_id)
  VALUES (NEW.user_id, 'debit', 'No-show fee', f, 'completed', 'NSF-' || upper(substr(replace(NEW.id::text, '-', ''), 1, 12)), left(CASE WHEN k = 'on_the_way' THEN 'Cancelled while the driver was coming: ' ELSE 'Waiting fee for the driver: ' END || route, 300), NEW.id);
  UPDATE profiles SET wallet_balance = coalesce(wallet_balance, 0) + f WHERE id = NEW.driver_id;
  INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description, ride_id)
  VALUES (NEW.driver_id, 'credit', 'No-show fee', f, 'completed', 'NSD-' || upper(substr(replace(NEW.id::text, '-', ''), 1, 12)), left(CASE WHEN k = 'no_show' THEN 'The passenger did not come: ' ELSE 'The passenger cancelled: ' END || route, 300), NEW.id);
  BEGIN
    SELECT lower(coalesce(language, 'fr')) LIKE 'en%' INTO en FROM profiles WHERE id = NEW.user_id;
    PERFORM push_notify(NEW.user_id, CASE WHEN k = 'on_the_way' THEN CASE WHEN en THEN 'Cancellation fee: ' ELSE 'Frais d’annulation : ' END WHEN en THEN 'Waiting fee: ' ELSE 'Frais d’attente : ' END || f || ' FCFA', CASE WHEN en THEN 'The rest is back in your wallet. Not right? Send a complaint.' ELSE 'Le reste est revenu sur votre portefeuille. Une erreur ? Envoyez une réclamation.' END, '/?open=wallet', 'fee-' || left(NEW.id::text, 8), 60);
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'no-show push: %', SQLERRM; END;
  RETURN NULL;
END $function$;

CREATE OR REPLACE FUNCTION public.driver_cancel_settle() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c jsonb; f int; en boolean; route text := split_part(OLD.pickup, ',', 1) || ' → ' || split_part(OLD.destination, ',', 1); ref text := upper(substr(replace(OLD.id::text, '-', ''), 1, 12)) || '-' || upper(substr(replace(OLD.driver_id::text, '-', ''), 1, 6));
  why text := nullif(current_setting('mboa.release_reason', true), '');
BEGIN
  IF NEW.status <> 'searching' OR OLD.status NOT IN ('accepted', 'arrived') OR OLD.driver_id IS NULL OR auth.uid() IS DISTINCT FROM OLD.driver_id THEN RETURN NULL; END IF;
  c := cancel_call(OLD, 'driver', why); f := (c ->> 'fee')::int;
  DELETE FROM ride_approach WHERE ride_id = OLD.id;
  IF c ->> 'why' = 'off' THEN RETURN NULL; END IF;
  INSERT INTO driver_cancels (ride_id, driver_id, user_id, why, reason, fee) VALUES (OLD.id, OLD.driver_id, OLD.user_id, c ->> 'why', left(why, 200), f) ON CONFLICT DO NOTHING;
  IF NOT FOUND OR f = 0 OR OLD.user_id IS NULL THEN RETURN NULL; END IF;
  UPDATE profiles SET wallet_balance = wallet_balance - f WHERE id = OLD.driver_id AND wallet_balance >= f;
  -- Nothing to take: it still counts in the follow-up of drivers.
  IF NOT FOUND THEN UPDATE driver_cancels SET fee = 0 WHERE ride_id = OLD.id AND driver_id = OLD.driver_id; RETURN NULL; END IF;
  INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description, ride_id) VALUES (OLD.driver_id, 'debit', 'Cancellation fee', f, 'completed', 'DCF-' || ref, left('You gave the trip back: ' || route, 300), OLD.id);
  UPDATE profiles SET wallet_balance = coalesce(wallet_balance, 0) + f WHERE id = OLD.user_id;
  INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description, ride_id) VALUES (OLD.user_id, 'credit', 'Cancellation fee', f, 'completed', 'DCP-' || ref, left('Your driver cancelled: ' || route, 300), OLD.id);
  BEGIN
    en := user_is_english(OLD.user_id);
    PERFORM push_notify(OLD.user_id, CASE WHEN en THEN 'Sorry: ' || f || ' FCFA for you' ELSE 'Désolés : ' || f || ' FCFA pour vous' END, CASE WHEN en THEN 'Your driver cancelled. We are looking for another one, and this credit is in your wallet.' ELSE 'Votre chauffeur a annulé. Nous en cherchons un autre, et ce crédit est dans votre portefeuille.' END, '/?open=journey', 'dcp-' || left(OLD.id::text, 8), 30);
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'cancel push: %', SQLERRM; END;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS zz_driver_cancel_settle ON public.ride_requests;
CREATE TRIGGER zz_driver_cancel_settle AFTER UPDATE OF status ON public.ride_requests FOR EACH ROW EXECUTE FUNCTION public.driver_cancel_settle();

-- The team gives a driver's fee back; the passenger keeps the credit.
CREATE OR REPLACE FUNCTION public.admin_waive_driver_cancel(p_id uuid, p_note text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c driver_cancels%ROWTYPE;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF length(btrim(coalesce(p_note, ''))) < 3 THEN RAISE EXCEPTION 'REASON: write why'; END IF;
  SELECT * INTO c FROM driver_cancels WHERE id = p_id FOR UPDATE;
  IF c.id IS NULL OR c.waived_at IS NOT NULL THEN RAISE EXCEPTION 'NOTHING: there is nothing to cancel'; END IF;
  UPDATE driver_cancels SET waived_at = now(), waived_by = auth.uid(), waive_note = left(p_note, 300) WHERE id = p_id;
  IF c.fee > 0 THEN
    UPDATE profiles SET wallet_balance = coalesce(wallet_balance, 0) + c.fee WHERE id = c.driver_id;
    INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description, ride_id) VALUES (c.driver_id, 'credit', 'Refund', c.fee, 'completed', 'DCR-' || upper(substr(replace(p_id::text, '-', ''), 1, 14)), 'Cancellation fee refunded', c.ride_id);
  END IF;
  PERFORM siem_log('admin_action', 'low', auth.uid(), 'Driver cancellation waived', jsonb_build_object('id', p_id, 'fee', c.fee, 'note', left(p_note, 300)), 'audit');
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_no_show(p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE k text; v numeric; clean jsonb := '{}'; was boolean; lim constant jsonb := '{"moto_min":[2,60],"city_min":[3,60],"long_min":[5,120],"airport_min":[15,180],"cancel_free_min":[1,60],"pct":[0,100],"min_fee":[0,10000],"max_fee":[0,50000],"cash_limit":[0,10]}';
  more constant jsonb := '{"way_free_min":[0,30],"way_base":[0,5000],"way_km":[0,1000],"way_pct":[0,50],"way_max":[0,20000],"late_min":[3,60],"driver_free_min":[0,30],"driver_pct":[0,50],"driver_min":[0,5000],"driver_max":[0,20000],"excuses":[0,10]}';
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  FOR k IN SELECT jsonb_object_keys(lim) LOOP
    IF jsonb_typeof(p -> k) IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'INVALID: fill in every number'; END IF;
    v := (p ->> k)::numeric;
    IF v < (lim -> k ->> 0)::numeric OR v > (lim -> k ->> 1)::numeric OR v <> round(v) THEN RAISE EXCEPTION 'INVALID: one of the numbers is out of range'; END IF;
    clean := clean || jsonb_build_object(k, v);
  END LOOP;
  -- Cancellation on the way: an older version of the page does not send these.
  FOR k IN SELECT jsonb_object_keys(more) LOOP
    CONTINUE WHEN p -> k IS NULL;
    IF jsonb_typeof(p -> k) <> 'number' THEN RAISE EXCEPTION 'INVALID: fill in every number'; END IF;
    v := (p ->> k)::numeric;
    IF v < (more -> k ->> 0)::numeric OR v > (more -> k ->> 1)::numeric OR v <> round(v) THEN RAISE EXCEPTION 'INVALID: one of the numbers is out of range'; END IF;
    clean := clean || jsonb_build_object(k, v);
  END LOOP;
  IF (p ->> 'min_fee')::numeric > (p ->> 'max_fee')::numeric THEN RAISE EXCEPTION 'INVALID: the lowest fee is above the highest'; END IF;
  SELECT coalesce((value ->> 'enabled')::boolean, false) INTO was FROM app_settings WHERE key = 'no_show';
  UPDATE app_settings SET value = value || clean || jsonb_build_object('enabled', coalesce((p ->> 'enabled')::boolean, false))
    -- Nobody is held to account for what happened before the rule existed.
    || CASE WHEN coalesce((p ->> 'enabled')::boolean, false) AND NOT was THEN jsonb_build_object('enabled_at', now()) ELSE '{}'::jsonb END WHERE key = 'no_show';
  PERFORM siem_log('admin_action', 'low', auth.uid(), 'Waiting and no-show rules changed', p, 'audit');
END $function$;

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
    ('mboa-scheduled', '* * * * *', 'SELECT public.scheduled_sweep(); SELECT public.approach_sweep()'),
    ('mboa-buses', '*/10 * * * *', 'SELECT public.bus_sweep()'),
    ('mboa-dispatch-clean', '50 3 * * *', 'SELECT public.dispatch_clean()'),
    ('mboa-parcel-forget', '55 3 * * *', 'SELECT public.parcel_forget(); SELECT public.care_forget()'),
    ('mboa-coride', '*/5 * * * *', 'SELECT public.coride_sweep()'),
    ('mboa-household-reminders', '0 8 * * *', 'SELECT public.queue_household_reminders()')) x(name, at, cmd) LOOP
    PERFORM cron.schedule(t.name, t.at, t.cmd);
    n := n + 1;
  END LOOP;
  RETURN n;
END $function$;

SELECT public.ensure_timers();
REVOKE ALL ON FUNCTION public.note_approach(ride_requests), public.start_approach(), public.approach_sweep(), public.cancel_call(ride_requests, text, text), public.cancel_preview(uuid, text), public.no_show_settle(), public.driver_cancel_settle(),
  public.admin_waive_driver_cancel(uuid, text), public.admin_set_no_show(jsonb), public.ensure_timers() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_preview(uuid, text), public.admin_waive_driver_cancel(uuid, text), public.admin_set_no_show(jsonb) TO authenticated;
