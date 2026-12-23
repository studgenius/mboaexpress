-- 1. Waiting at the pickup and passengers who do not come: one set of rules,
--    a visible countdown, proof that the driver tried to reach the passenger,
--    and a fee that the team switches on. Off by default.
-- 2. The team can read a trip chat only for an open complaint; it is recorded.
-- Safe to run twice.

INSERT INTO public.app_settings (key, value) VALUES ('no_show', jsonb_build_object(
  'enabled', false, 'enabled_at', null,
  'moto_min', 5, 'city_min', 10, 'long_min', 15, 'airport_min', 45,   -- free waiting, in minutes
  'cancel_free_min', 5,                                               -- cancelling stays free this long after arrival
  'pct', 25, 'min_fee', 500, 'max_fee', 5000,                         -- fee on a ride already paid
  'cash_limit', 2                                                     -- then rides are paid in advance for 30 days
)) ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.no_show_setting(p_key text, p_default numeric) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT CASE jsonb_typeof(value -> p_key) WHEN 'number' THEN (value ->> p_key)::numeric WHEN 'boolean' THEN CASE WHEN (value ->> p_key)::boolean THEN 1 ELSE 0 END END
                   FROM app_settings WHERE key = 'no_show'), p_default);
$$;
REVOKE ALL ON FUNCTION public.no_show_setting(text, numeric) FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.no_shows (
  ride_id uuid PRIMARY KEY REFERENCES public.ride_requests(id) ON DELETE CASCADE,
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  driver_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN ('no_show', 'late_cancel')),
  prepaid boolean NOT NULL, fee int NOT NULL DEFAULT 0 CHECK (fee >= 0),
  waited_min int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  waived_at timestamptz, waived_by uuid, waive_note text
);
CREATE INDEX IF NOT EXISTS no_shows_user_idx ON public.no_shows (user_id, created_at DESC);
ALTER TABLE public.no_shows ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.no_shows FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.no_shows TO authenticated;
DROP POLICY IF EXISTS "Own no-shows" ON public.no_shows;
CREATE POLICY "Own no-shows" ON public.no_shows FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()) OR driver_id = (SELECT auth.uid()) OR is_admin());

CREATE TABLE IF NOT EXISTS public.wait_warnings (ride_id uuid PRIMARY KEY REFERENCES public.ride_requests(id) ON DELETE CASCADE, sent_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.wait_warnings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wait_warnings FROM PUBLIC, anon, authenticated;

/** Free waiting for this kind of trip, in minutes. */
CREATE OR REPLACE FUNCTION public.wait_minutes(r public.ride_requests) RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT (CASE
    WHEN r.airport_id IS NOT NULL AND r.airport_direction = 'pickup' THEN no_show_setting('airport_min', 45)
    WHEN r.service_type IN ('intercity', 'private_driver') OR r.service_type LIKE 'deluxe%' OR r.deluxe_details IS NOT NULL THEN no_show_setting('long_min', 15)
    WHEN r.vehicle_type = 'Moto' OR r.service_type LIKE 'moto%' THEN no_show_setting('moto_min', 5)
    ELSE no_show_setting('city_min', 10) END)::int;
$$;
REVOKE ALL ON FUNCTION public.wait_minutes(public.ride_requests) FROM PUBLIC, anon, authenticated;

/** The clock starts when the driver is there, never before the booked time or the landing. */
CREATE OR REPLACE FUNCTION public.wait_start(r public.ride_requests) RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT greatest(r.arrived_at, coalesce(r.scheduled_time, r.arrived_at), CASE WHEN r.airport_direction = 'pickup' THEN coalesce(r.flight_time, r.arrived_at) ELSE r.arrived_at END);
$$;
REVOKE ALL ON FUNCTION public.wait_start(public.ride_requests) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.no_show_fee(p_fare numeric) RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN no_show_setting('enabled', 0) = 0 OR coalesce(p_fare, 0) <= 0 THEN 0
    ELSE least(p_fare, no_show_setting('max_fee', 5000), greatest(no_show_setting('min_fee', 500), round(p_fare * no_show_setting('pct', 25) / 100 / 50) * 50))::int END;
$$;
REVOKE ALL ON FUNCTION public.no_show_fee(numeric) FROM PUBLIC, anon, authenticated;

/** Did the driver call or write since arriving? */
CREATE OR REPLACE FUNCTION public.driver_tried_contact(r public.ride_requests) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM ride_messages m WHERE m.ride_id = r.id AND m.sender_id = r.driver_id AND NOT m.automatic AND m.created_at >= r.arrived_at)
      OR EXISTS (SELECT 1 FROM call_sessions c WHERE c.ride_id = r.id AND c.caller_id = r.driver_id AND c.created_at >= r.arrived_at);
$$;
REVOKE ALL ON FUNCTION public.driver_tried_contact(public.ride_requests) FROM PUBLIC, anon, authenticated;

/** The countdown both people see. */
CREATE OR REPLACE FUNCTION public.trip_wait(p_ride uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests; s timestamptz; m int; paid boolean;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND auth.uid() IN (user_id, driver_id);
  IF r.id IS NULL OR r.status <> 'arrived' OR r.arrived_at IS NULL THEN RETURN NULL; END IF;
  s := wait_start(r); m := wait_minutes(r); paid := r.payment_status = 'paid';
  RETURN jsonb_build_object('now', now(), 'start', s, 'until', s + make_interval(mins => m), 'minutes', m, 'cancel_free_until', s + make_interval(mins => no_show_setting('cancel_free_min', 5)::int),
    'prepaid', paid, 'fee', CASE WHEN paid THEN no_show_fee(r.fare) ELSE 0 END, 'contacted', driver_tried_contact(r));
END $$;
REVOKE ALL ON FUNCTION public.trip_wait(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.trip_wait(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.passenger_no_show(p_ride uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests%ROWTYPE; wait int; dist double precision;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND driver_id = auth.uid() FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'RIDE_NOT_FOUND'; END IF;
  IF r.status <> 'arrived' OR r.arrived_at IS NULL THEN RAISE EXCEPTION 'NOT_ARRIVED: go to the pickup first'; END IF;
  wait := wait_minutes(r);
  IF wait_start(r) > now() - make_interval(mins => wait) THEN RAISE EXCEPTION 'TOO_EARLY: wait % minutes at the pickup and call the passenger', wait; END IF;
  IF NOT driver_tried_contact(r) THEN RAISE EXCEPTION 'CONTACT_FIRST: call or write to the passenger before leaving'; END IF;
  dist := my_distance_to(r.pickup_lat, r.pickup_lng);
  IF dist IS NOT NULL AND dist > greatest(500, handover_setting('arrival_radius_m', 400)) THEN RAISE EXCEPTION 'TOO_FAR: this can only be reported at the pickup'; END IF;
  UPDATE ride_requests SET status = 'cancelled', cancellation_reason = 'Passenger did not come' WHERE id = r.id;
  RETURN jsonb_build_object('status', 'cancelled', 'fee', coalesce((SELECT fee FROM no_shows WHERE ride_id = r.id), 0));
END $$;
REVOKE ALL ON FUNCTION public.passenger_no_show(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.passenger_no_show(uuid) TO authenticated;

-- A driver gives a trip back or reports a no-show; cancelling directly skipped the waiting.
CREATE OR REPLACE FUNCTION public.guard_driver_cancel() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.status = 'cancelled' AND OLD.status IS DISTINCT FROM 'cancelled' AND public.is_client_request() AND auth.uid() = OLD.driver_id
     AND auth.uid() IS DISTINCT FROM OLD.user_id AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'NOT_ALLOWED: give the trip back, or report that the passenger did not come' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_driver_cancel ON public.ride_requests;
CREATE TRIGGER guard_driver_cancel BEFORE UPDATE OF status ON public.ride_requests FOR EACH ROW EXECUTE FUNCTION public.guard_driver_cancel();

-- After the full refund (refund_cancelled_ride), the fee leaves the wallet and goes to the driver, whole.
CREATE OR REPLACE FUNCTION public.no_show_settle() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE k text; paid boolean; f int := 0; en boolean; route text := split_part(NEW.pickup, ',', 1) || ' → ' || split_part(NEW.destination, ',', 1);
BEGIN
  IF NEW.status <> 'cancelled' OR OLD.status <> 'arrived' OR NEW.driver_id IS NULL OR NEW.arrived_at IS NULL OR NEW.user_id IS NULL THEN RETURN NULL; END IF;
  k := CASE WHEN NEW.cancellation_reason = 'Passenger did not come' AND auth.uid() = NEW.driver_id THEN 'no_show'
            WHEN auth.uid() = NEW.user_id AND wait_start(NEW) < now() - make_interval(mins => no_show_setting('cancel_free_min', 5)::int) THEN 'late_cancel' END;
  IF k IS NULL THEN RETURN NULL; END IF;
  paid := EXISTS (SELECT 1 FROM ride_requests WHERE id = NEW.id AND payment_status = 'refunded');
  IF paid THEN f := no_show_fee(NEW.fare); END IF;
  INSERT INTO no_shows (ride_id, user_id, driver_id, kind, prepaid, fee, waited_min)
  VALUES (NEW.id, NEW.user_id, NEW.driver_id, k, paid, f, greatest(0, floor(extract(epoch FROM now() - NEW.arrived_at) / 60))::int) ON CONFLICT DO NOTHING;
  IF NOT FOUND OR f = 0 THEN RETURN NULL; END IF;
  UPDATE profiles SET wallet_balance = wallet_balance - f WHERE id = NEW.user_id AND wallet_balance >= f;
  IF NOT FOUND THEN UPDATE no_shows SET fee = 0 WHERE ride_id = NEW.id; RETURN NULL; END IF;
  INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description, ride_id)
  VALUES (NEW.user_id, 'debit', 'No-show fee', f, 'completed', 'NSF-' || upper(substr(replace(NEW.id::text, '-', ''), 1, 12)), left('Waiting fee for the driver: ' || route, 300), NEW.id);
  UPDATE profiles SET wallet_balance = coalesce(wallet_balance, 0) + f WHERE id = NEW.driver_id;
  INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description, ride_id)
  VALUES (NEW.driver_id, 'credit', 'No-show fee', f, 'completed', 'NSD-' || upper(substr(replace(NEW.id::text, '-', ''), 1, 12)), left('The passenger did not come: ' || route, 300), NEW.id);
  BEGIN
    SELECT lower(coalesce(language, 'fr')) LIKE 'en%' INTO en FROM profiles WHERE id = NEW.user_id;
    PERFORM push_notify(NEW.user_id, CASE WHEN en THEN 'Waiting fee: ' ELSE 'Frais d’attente : ' END || f || ' FCFA', CASE WHEN en THEN 'The rest is back in your wallet. Not right? Send a complaint.' ELSE 'Le reste est revenu sur votre portefeuille. Une erreur ? Envoyez une réclamation.' END, '/?open=wallet', 'fee-' || left(NEW.id::text, 8), 60);
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'no-show push: %', SQLERRM; END;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.no_show_settle() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_no_show_settle ON public.ride_requests;
CREATE TRIGGER zz_no_show_settle AFTER UPDATE OF status ON public.ride_requests FOR EACH ROW EXECUTE FUNCTION public.no_show_settle();

/** Cash is refused until this date, after several no-shows; NULL: cash is fine. */
CREATE OR REPLACE FUNCTION public.cash_blocked_until(p_user uuid) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN no_show_setting('enabled', 0) = 1 AND no_show_setting('cash_limit', 2) > 0 THEN
    (SELECT n.created_at + interval '30 days' FROM no_shows n WHERE n.user_id = p_user AND n.waived_at IS NULL AND n.created_at > now() - interval '30 days'
       AND n.created_at >= coalesce((SELECT (value ->> 'enabled_at')::timestamptz FROM app_settings WHERE key = 'no_show'), now())
     ORDER BY n.created_at DESC OFFSET greatest(no_show_setting('cash_limit', 2)::int - 1, 0) LIMIT 1) END;
$$;
REVOKE ALL ON FUNCTION public.cash_blocked_until(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.guard_cash_after_no_shows() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.payment_method ILIKE 'cash%' AND NEW.booking_channel = 'app' AND NEW.user_id IS NOT NULL AND cash_blocked_until(NEW.user_id) IS NOT NULL THEN
    RAISE EXCEPTION 'PREPAY_ONLY: after several missed rides, pay in advance with your wallet or a card';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_cash_after_no_shows() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS guard_cash_after_no_shows ON public.ride_requests;
CREATE TRIGGER guard_cash_after_no_shows BEFORE INSERT OR UPDATE OF payment_method ON public.ride_requests FOR EACH ROW EXECUTE FUNCTION public.guard_cash_after_no_shows();

/** What the booking page tells the passenger before paying. */
CREATE OR REPLACE FUNCTION public.no_show_rules() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT value - 'enabled_at' || jsonb_build_object('cash_blocked_until', cash_blocked_until(auth.uid())) FROM app_settings WHERE key = 'no_show';
$$;
REVOKE ALL ON FUNCTION public.no_show_rules() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.no_show_rules() TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_set_no_show(p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE k text; v numeric; clean jsonb := '{}'; was boolean; lim constant jsonb := '{"moto_min":[2,60],"city_min":[3,60],"long_min":[5,120],"airport_min":[15,180],"cancel_free_min":[1,60],"pct":[0,100],"min_fee":[0,10000],"max_fee":[0,50000],"cash_limit":[0,10]}';
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  FOR k IN SELECT jsonb_object_keys(lim) LOOP
    IF jsonb_typeof(p -> k) IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'INVALID: fill in every number'; END IF;
    v := (p ->> k)::numeric;
    IF v < (lim -> k ->> 0)::numeric OR v > (lim -> k ->> 1)::numeric OR v <> round(v) THEN RAISE EXCEPTION 'INVALID: one of the numbers is out of range'; END IF;
    clean := clean || jsonb_build_object(k, v);
  END LOOP;
  IF (p ->> 'min_fee')::numeric > (p ->> 'max_fee')::numeric THEN RAISE EXCEPTION 'INVALID: the lowest fee is above the highest'; END IF;
  SELECT coalesce((value ->> 'enabled')::boolean, false) INTO was FROM app_settings WHERE key = 'no_show';
  UPDATE app_settings SET value = value || clean || jsonb_build_object('enabled', coalesce((p ->> 'enabled')::boolean, false))
    -- Nobody is held to account for what happened before the rule existed.
    || CASE WHEN coalesce((p ->> 'enabled')::boolean, false) AND NOT was THEN jsonb_build_object('enabled_at', now()) ELSE '{}'::jsonb END WHERE key = 'no_show';
  PERFORM siem_log('admin_action', 'low', auth.uid(), 'Waiting and no-show rules changed', p, 'audit');
END $$;
REVOKE ALL ON FUNCTION public.admin_set_no_show(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_no_show(jsonb) TO authenticated;

/** A mistake or a good reason: the passenger gets the fee back; the driver keeps it. */
CREATE OR REPLACE FUNCTION public.admin_waive_no_show(p_ride uuid, p_note text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n no_shows%ROWTYPE;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF length(btrim(coalesce(p_note, ''))) < 3 THEN RAISE EXCEPTION 'REASON: write why'; END IF;
  SELECT * INTO n FROM no_shows WHERE ride_id = p_ride FOR UPDATE;
  IF n.ride_id IS NULL OR n.waived_at IS NOT NULL THEN RAISE EXCEPTION 'NOTHING: there is nothing to cancel'; END IF;
  UPDATE no_shows SET waived_at = now(), waived_by = auth.uid(), waive_note = left(p_note, 300) WHERE ride_id = p_ride;
  IF n.fee > 0 THEN
    UPDATE profiles SET wallet_balance = coalesce(wallet_balance, 0) + n.fee WHERE id = n.user_id;
    INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description, ride_id)
    VALUES (n.user_id, 'credit', 'Refund', n.fee, 'completed', 'NSR-' || upper(substr(replace(p_ride::text, '-', ''), 1, 12)), 'Waiting fee refunded', p_ride);
  END IF;
  PERFORM siem_log('admin_action', 'low', auth.uid(), 'No-show cancelled', jsonb_build_object('ride_id', p_ride, 'fee', n.fee, 'note', left(p_note, 300)), 'audit');
END $$;
REVOKE ALL ON FUNCTION public.admin_waive_no_show(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_waive_no_show(uuid, text) TO authenticated;

/** Three minutes before the driver may leave, the passenger is told. */
CREATE OR REPLACE FUNCTION public.wait_sweep() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests%ROWTYPE; en boolean; n int := 0;
BEGIN
  FOR r IN SELECT q.* FROM ride_requests q WHERE q.status = 'arrived' AND q.driver_id IS NOT NULL AND q.arrived_at > now() - interval '6 hours'
             AND NOT EXISTS (SELECT 1 FROM wait_warnings w WHERE w.ride_id = q.id) LOOP
    CONTINUE WHEN now() < wait_start(r) + make_interval(mins => wait_minutes(r) - 3);
    INSERT INTO wait_warnings (ride_id) VALUES (r.id) ON CONFLICT DO NOTHING;
    CONTINUE WHEN NOT FOUND;
    INSERT INTO ride_messages (ride_id, sender_id, sender_role, body) VALUES (r.id, r.driver_id, 'driver', '[Automatic] I will have to leave in a few minutes if I do not see you.');
    SELECT lower(coalesce(language, 'fr')) LIKE 'en%' INTO en FROM profiles WHERE id = r.user_id;
    PERFORM push_notify(r.user_id, CASE WHEN en THEN 'Your driver is about to leave' ELSE 'Votre chauffeur va repartir' END, CASE WHEN en THEN 'They have been waiting at the pickup. Come now or call them.' ELSE 'Il attend au point de départ. Venez maintenant ou appelez-le.' END, '/?open=journey', 'trip-' || left(r.id::text, 8), 5);
    n := n + 1;
  END LOOP;
  IF n > 0 THEN PERFORM call_function('push-send'); END IF;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.wait_sweep() FROM PUBLIC, anon, authenticated;
-- It runs with the search for drivers, every minute.
DO $$
DECLARE d text := (SELECT pg_get_functiondef(oid) FROM pg_proc WHERE proname = 'job_sweep' AND pronamespace = 'public'::regnamespace);
BEGIN
  IF position('wait_sweep' IN d) = 0 THEN
    IF position(E'  RETURN n;\nEND' IN d) = 0 THEN RAISE EXCEPTION 'job_sweep has changed'; END IF;
    EXECUTE replace(d, E'  RETURN n;\nEND', E'  BEGIN PERFORM public.wait_sweep(); EXCEPTION WHEN OTHERS THEN RAISE WARNING ''wait sweep: %'', SQLERRM; END;\n  RETURN n;\nEND');
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- The team reads a trip chat only for an open complaint about that trip
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_complaint_chat(p_complaint uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c complaints%ROWTYPE; r ride_requests%ROWTYPE;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO c FROM complaints WHERE id = p_complaint;
  IF c.id IS NULL OR c.ride_id IS NULL THEN RAISE EXCEPTION 'NO_TRIP: this complaint is not about a trip'; END IF;
  IF c.status NOT IN ('open', 'investigating') THEN RAISE EXCEPTION 'CLOSED: the chat can only be read while the complaint is open'; END IF;
  SELECT * INTO r FROM ride_requests WHERE id = c.ride_id;
  -- Only a trip of the person who complains.
  IF r.id IS NULL OR c.user_id NOT IN (coalesce(r.user_id, '00000000-0000-0000-0000-000000000000'), coalesce(r.driver_id, '00000000-0000-0000-0000-000000000000')) THEN RAISE EXCEPTION 'NO_TRIP: this complaint is not about a trip of this person'; END IF;
  PERFORM siem_log('admin_action', 'low', auth.uid(), 'Trip chat opened for a complaint', jsonb_build_object('complaint_id', c.id, 'ride_id', r.id), 'audit');
  RETURN jsonb_build_object('messages', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'from', m.sender_role, 'automatic', m.automatic, 'body', m.body, 'at', m.created_at) ORDER BY m.created_at), '[]') FROM ride_messages m WHERE m.ride_id = r.id),
    'calls', (SELECT coalesce(jsonb_agg(jsonb_build_object('from', CASE WHEN caller_id = r.driver_id THEN 'driver' ELSE 'customer' END, 'at', created_at) ORDER BY created_at), '[]') FROM call_sessions WHERE ride_id = r.id),
    'arrived_at', r.arrived_at, 'status', r.status);
END $$;
REVOKE ALL ON FUNCTION public.admin_complaint_chat(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_complaint_chat(uuid) TO authenticated;

-- Live updates of rides: never published, so the passenger's page only changed after reopening it.
DO $$
DECLARE t text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH t IN ARRAY ARRAY['ride_requests', 'hourly_booking_extensions'] LOOP
      IF to_regclass('public.' || t) IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
      END IF;
    END LOOP;
  END IF;
END $$;
