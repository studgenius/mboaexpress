-- Rides booked for later, when things do not go as planned:
-- * the bus or the plane is late: the passenger moves the pickup time, at the
--   same price, instead of cancelling or paying for a missed ride;
-- * the driver took the ride yesterday and has since switched off the phone:
--   reminded an hour before, replaced 25 minutes before if still offline.
CREATE TABLE IF NOT EXISTS public.ride_plans (
  ride_id uuid PRIMARY KEY REFERENCES public.ride_requests(id) ON DELETE CASCADE,
  first_time timestamptz NOT NULL,
  moves smallint NOT NULL DEFAULT 0,
  reminded_for timestamptz
);
ALTER TABLE public.ride_plans ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ride_plans FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.ride_plans TO service_role;

CREATE OR REPLACE FUNCTION public.user_is_english(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT lower(coalesce(language, 'fr')) LIKE 'en%' FROM profiles WHERE id = p_user), false);
$$;
-- The hour on a clock where the trip takes place.
CREATE OR REPLACE FUNCTION public.trip_clock(p_at timestamptz) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT to_char(p_at AT TIME ZONE coalesce((SELECT timezone FROM countries WHERE code = home_country() ->> 'code'), 'Africa/Douala'), 'HH24:MI');
$$;

-- Twice at most, within 3 hours of the first time: the price was made for that
-- time of day. Beyond that, the passenger cancels (free) and books again.
CREATE OR REPLACE FUNCTION public.move_ride_time(p_ride uuid, p_time timestamptz) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests%ROWTYPE; pl ride_plans%ROWTYPE; en boolean;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND user_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'RIDE_NOT_FOUND' USING ERRCODE = '42501'; END IF;
  IF r.scheduled_time IS NULL OR r.status NOT IN ('searching', 'accepted') THEN RAISE EXCEPTION 'TOO_LATE_TO_MOVE'; END IF;
  INSERT INTO ride_plans (ride_id, first_time) VALUES (r.id, r.scheduled_time) ON CONFLICT DO NOTHING;
  SELECT * INTO pl FROM ride_plans WHERE ride_id = r.id FOR UPDATE;
  IF pl.moves >= 2 THEN RAISE EXCEPTION 'MOVED_TWICE'; END IF;
  IF p_time IS NULL OR p_time < now() + interval '10 minutes' OR abs(extract(epoch FROM p_time - pl.first_time)) > 3 * 3600 THEN RAISE EXCEPTION 'TIME_NOT_ALLOWED'; END IF;
  UPDATE ride_plans SET moves = moves + 1, reminded_for = NULL WHERE ride_id = r.id;
  UPDATE ride_requests SET scheduled_time = p_time WHERE id = r.id;
  -- Still open: drivers are asked 90 minutes before the new time.
  UPDATE job_dispatch SET from_at = greatest(now(), p_time - interval '90 minutes'), wave = 0, team_alerted_at = NULL WHERE kind = 'ride' AND job_id = r.id AND r.driver_id IS NULL;
  IF r.driver_id IS NOT NULL THEN
    en := user_is_english(r.driver_id);
    PERFORM push_notify(r.driver_id, CASE WHEN en THEN 'New pickup time: ' ELSE 'Nouvelle heure de départ : ' END || trip_clock(p_time),
      split_part(r.pickup, ',', 1) || CASE WHEN en THEN '. Not possible? Give the trip back in the app.' ELSE '. Impossible ? Rendez la course dans l’application.' END, '/?open=navigation', 'trip-' || left(r.id::text, 8), 60);
    PERFORM call_function('push-send');
  END IF;
  RETURN p_time;
END $$;
CREATE OR REPLACE FUNCTION public.ride_plan(p_ride uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('time', r.scheduled_time, 'moves_left', 2 - coalesce(p.moves, 0),
      'from', greatest(now() + interval '10 minutes', coalesce(p.first_time, r.scheduled_time) - interval '3 hours'), 'until', coalesce(p.first_time, r.scheduled_time) + interval '3 hours')
  FROM ride_requests r LEFT JOIN ride_plans p ON p.ride_id = r.id WHERE r.id = p_ride AND r.user_id = auth.uid() AND r.scheduled_time IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION public.scheduled_sweep() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; en boolean; n int := 0;
BEGIN
  -- An hour before: the driver is told to go online, the passenger that it stands.
  FOR r IN SELECT q.id, q.user_id, q.driver_id, q.pickup, q.destination, q.scheduled_time FROM ride_requests q LEFT JOIN ride_plans p ON p.ride_id = q.id
           WHERE q.status = 'accepted' AND q.driver_id IS NOT NULL AND q.scheduled_time BETWEEN now() + interval '26 minutes' AND now() + interval '60 minutes'
             AND p.reminded_for IS DISTINCT FROM q.scheduled_time LIMIT 100 LOOP
    INSERT INTO ride_plans (ride_id, first_time, reminded_for) VALUES (r.id, r.scheduled_time, r.scheduled_time) ON CONFLICT (ride_id) DO UPDATE SET reminded_for = EXCLUDED.reminded_for;
    BEGIN
      en := user_is_english(r.driver_id);
      PERFORM push_notify(r.driver_id, CASE WHEN en THEN 'Your trip at ' ELSE 'Votre course de ' END || trip_clock(r.scheduled_time),
        CASE WHEN en THEN 'Go online now, or the trip goes to another driver. ' ELSE 'Mettez-vous en ligne, sinon la course passe à un autre chauffeur. ' END || split_part(r.pickup, ',', 1), '/?open=home', 'plan-' || left(r.id::text, 8), 30);
      en := user_is_english(r.user_id);
      PERFORM push_notify(r.user_id, CASE WHEN en THEN 'Your ride at ' ELSE 'Votre course de ' END || trip_clock(r.scheduled_time),
        CASE WHEN en THEN 'Your driver is confirmed. Running late? Change the time in the app.' ELSE 'Votre chauffeur est confirmé. En retard ? Changez l’heure dans l’application.' END, '/?open=journey', 'plan-' || left(r.id::text, 8), 30);
      n := n + 1;
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'ride reminder %: %', r.id, SQLERRM; END;
  END LOOP;
  -- 25 minutes before and no sign of the driver for 10 minutes, without another
  -- trip: someone else is asked. (Test projects: being online is enough, since
  -- testers abroad share no position.)
  FOR r IN SELECT q.id, q.driver_id FROM ride_requests q JOIN profiles p ON p.id = q.driver_id JOIN ride_plans w ON w.ride_id = q.id AND w.reminded_for = q.scheduled_time
           WHERE q.status = 'accepted' AND q.scheduled_time BETWEEN now() - interval '10 minutes' AND now() + interval '25 minutes' AND (NOT coalesce(p.is_online, false) OR NOT coalesce((SELECT value = 'true'::jsonb FROM app_settings WHERE key = 'demo_wallet_topups'), false))
             AND NOT EXISTS (SELECT 1 FROM ride_requests o WHERE o.driver_id = q.driver_id AND o.id <> q.id AND o.status IN ('arrived', 'in_progress'))
             AND NOT EXISTS (SELECT 1 FROM user_locations l WHERE l.user_id = q.driver_id AND l.updated_at > now() - interval '10 minutes')
           FOR UPDATE OF q SKIP LOCKED LIMIT 50 LOOP
    BEGIN
      -- The usual path of a trip given back: other drivers are asked, the passenger is told.
      UPDATE ride_requests SET status = 'searching', driver_id = NULL, driver_name = NULL WHERE id = r.id;
      INSERT INTO job_offers (kind, job_id, driver_id, wave, declined_at, note) VALUES ('ride', r.id, r.driver_id, 0, now(), 'not there before the pickup')
        ON CONFLICT (kind, job_id, driver_id) DO UPDATE SET declined_at = now(), note = EXCLUDED.note;
      en := user_is_english(r.driver_id);
      PERFORM push_notify(r.driver_id, CASE WHEN en THEN 'Your trip went to another driver' ELSE 'Votre course est passée à un autre chauffeur' END,
        CASE WHEN en THEN 'You were offline 25 minutes before the pickup.' ELSE 'Vous étiez hors ligne 25 minutes avant le départ.' END, '/?open=home', 'plan-' || left(r.id::text, 8), 120);
      n := n + 1;
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'ride replaced %: %', r.id, SQLERRM; END;
  END LOOP;
  IF n > 0 THEN PERFORM call_function('push-send'); END IF;
  RETURN n;
END $$;
-- A ride for later must not count as the current one:
-- * passing near the pickup hours before is not an arrival;
CREATE OR REPLACE FUNCTION public.trip_geofence()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  r record;
  arrive_m numeric := trip_setting('arrive_radius_m', 120);
  drop_m numeric := trip_setting('dropoff_radius_m', 150);
  min_s numeric := trip_setting('min_trip_seconds', 30);
BEGIN
  IF NEW.latitude IS NULL OR NEW.longitude IS NULL THEN RETURN NULL; END IF;
  FOR r IN
    SELECT id, status, pickup_lat, pickup_lng, destination_lat, destination_lng, started_at, created_at, booking_mode, service_type
    FROM ride_requests
    WHERE driver_id = NEW.user_id AND (status = 'in_progress' OR (status = 'accepted' AND coalesce(scheduled_time, now()) <= now() + interval '20 minutes'))
  LOOP
    IF r.status = 'accepted' AND r.pickup_lat IS NOT NULL
       AND distance_km(NEW.latitude::float8, NEW.longitude::float8, r.pickup_lat::float8, r.pickup_lng::float8) * 1000 <= arrive_m THEN
      UPDATE ride_requests SET status = 'arrived' WHERE id = r.id AND status = 'accepted';
    ELSIF r.status = 'in_progress' AND r.destination_lat IS NOT NULL
       AND coalesce(r.booking_mode, '') <> 'hourly' AND coalesce(r.service_type, '') NOT LIKE 'private_driver%'
       AND coalesce(r.started_at, r.created_at) <= now() - make_interval(secs => min_s)
       AND distance_km(NEW.latitude::float8, NEW.longitude::float8, r.destination_lat::float8, r.destination_lng::float8) * 1000 <= drop_m THEN
      UPDATE ride_requests SET status = 'completed', completed_by = 'auto' WHERE id = r.id AND status = 'in_progress';
    END IF;
  END LOOP;
  RETURN NULL;
END $function$;

-- * a phone switched off since yesterday does not stay "online" because of it;
CREATE OR REPLACE FUNCTION public.resilience_sweep()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE n_drivers int := 0; n_shops int := 0; n_vendor int := 0; n_errands int := 0; n_rides int := 0; r record;
BEGIN
  -- Drivers online without a position for a while, and not on a trip or delivery.
  UPDATE profiles p SET is_online = false
  WHERE p.role = 'driver' AND p.is_online
    AND NOT EXISTS (SELECT 1 FROM user_locations l WHERE l.user_id = p.id AND l.updated_at > now() - make_interval(mins => public.resilience_setting('driver_stale_minutes', 10)::int))
    AND NOT EXISTS (SELECT 1 FROM ride_requests rr WHERE rr.driver_id = p.id AND (rr.status IN ('arrived', 'in_progress') OR (rr.status = 'accepted' AND coalesce(rr.scheduled_time, now()) <= now())))
    AND NOT EXISTS (SELECT 1 FROM errands e WHERE e.driver_id = p.id AND e.status NOT IN ('searching', 'delivered', 'cancelled'))
    AND NOT EXISTS (SELECT 1 FROM parcel_shipments s WHERE s.courier_id = p.id AND s.status IN ('assigned', 'out_for_delivery'));
  GET DIAGNOSTICS n_drivers = ROW_COUNT;

  -- Shops open but silent: close them and tell the owner by SMS.
  FOR r IN UPDATE vendors SET is_open = false, auto_closed_at = now()
           WHERE is_open AND last_seen_at IS NOT NULL AND last_seen_at < now() - make_interval(mins => public.resilience_setting('shop_autoclose_minutes', 30)::int)
           RETURNING id, name, phone LOOP
    n_shops := n_shops + 1;
    INSERT INTO channel_outbox (channel, phone, body)
    SELECT 'sms', public.channel_phone(r.phone), format('MboaExpress: %s a été fermée automatiquement (plus de connexion depuis 30 min). Rouvrez-la dans l''application dès que le courant ou le réseau revient.', r.name)
    WHERE length(regexp_replace(coalesce(r.phone, ''), '\D', '', 'g')) >= 8;
  END LOOP;

  -- Shop orders the shop never accepted: refund the customer (SMS by errand_notify).
  FOR r IN SELECT id FROM errands
           WHERE kind = 'vendor' AND vendor_status = 'pending' AND status = 'searching'
             AND created_at < now() - make_interval(mins => public.resilience_setting('vendor_accept_minutes', 15)::int) LOOP
    PERFORM public.errand_refund(r.id, 'The shop did not answer in time: full refund');
    UPDATE errands SET vendor_status = 'rejected' WHERE id = r.id;
    PERFORM public.errand_log(r.id, 'cancelled', 'Automatic: the shop did not answer');
    n_vendor := n_vendor + 1;
  END LOOP;

  -- Errands no courier took (not scheduled for later): refund. A shop order that
  -- is ready follows its own deadline (shelf_hold_sweep); one still being
  -- prepared gets at least the shop's preparation time.
  FOR r IN SELECT e.id, e.kind FROM errands e LEFT JOIN vendors v ON v.id = e.vendor_id
           WHERE e.status = 'searching' AND e.driver_id IS NULL AND (e.kind <> 'vendor' OR e.vendor_status = 'accepted')
             AND coalesce(e.scheduled_for, e.created_at) < now() - make_interval(mins => greatest(public.resilience_setting('errand_search_minutes', 45)::int,
                                                                                    CASE WHEN e.kind = 'vendor' THEN coalesce(v.prep_minutes, 0) + 15 ELSE 0 END))
           FOR UPDATE OF e SKIP LOCKED LOOP
    IF r.kind = 'vendor' THEN
      PERFORM public.return_to_shelf(r.id, 'No courier was available: full refund');
    ELSE
      PERFORM public.errand_refund(r.id, 'No courier was available: full refund');
      PERFORM public.errand_log(r.id, 'cancelled', 'Automatic: no courier available');
    END IF;
    n_errands := n_errands + 1;
  END LOOP;

  -- Ride requests no driver accepted (not scheduled for later).
  -- Counted again from the moment a driver gave the ride back.
  FOR r IN UPDATE ride_requests q SET status = 'cancelled', cancellation_reason = 'No driver was available'
           WHERE status = 'searching' AND driver_id IS NULL
             AND greatest(coalesce(scheduled_time, created_at), (SELECT d.from_at FROM job_dispatch d WHERE d.kind = 'ride' AND d.job_id = q.id)) < now() - make_interval(mins => public.resilience_setting('ride_search_minutes', 20)::int)
           RETURNING id, user_id, booking_channel LOOP
    n_rides := n_rides + 1;
    -- App bookings get an SMS too (channel bookings are told by channel_notify_status).
    IF coalesce(r.booking_channel, 'app') NOT IN ('whatsapp', 'sms', 'ussd', 'voice') AND public.resilience_setting('sms_backup_app_rides', 1) > 0 THEN
      INSERT INTO channel_outbox (channel, phone, body, ride_id)
      SELECT 'sms', public.channel_phone(p.phone), 'MboaExpress: aucun chauffeur n''était disponible, votre demande est annulée. Tout paiement est remboursé sur votre portefeuille. Réessayez, ou réservez par SMS/USSD.', r.id
      FROM profiles p WHERE p.id = r.user_id AND length(regexp_replace(coalesce(p.phone, ''), '\D', '', 'g')) >= 8;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('drivers_offline', n_drivers, 'shops_closed', n_shops, 'shop_orders_refunded', n_vendor, 'errands_refunded', n_errands, 'rides_cancelled', n_rides);
END $function$;

-- * and it does not stop a driver from running a bus line today.
CREATE OR REPLACE FUNCTION public.bus_start(p_line uuid, p_direction integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE me uuid := auth.uid();
BEGIN
  IF NOT EXISTS (SELECT 1 FROM bus_drivers d JOIN bus_lines l ON l.id = d.line_id JOIN profiles p ON p.id = d.driver_id
                 WHERE d.driver_id = me AND d.line_id = p_line AND p.role = 'driver' AND p.provider_status::text IN ('approved', 'active') AND l.status = 'published' AND bus_country_open(l.country_code)) THEN
    RAISE EXCEPTION 'NOT_YOUR_LINE' USING ERRCODE = '42501';
  END IF;
  IF courier_busy(me) THEN RAISE EXCEPTION 'TRIP_RUNNING'; END IF;
  UPDATE bus_runs SET ended_at = now(), lat = NULL, lng = NULL, heading = NULL WHERE driver_id = me AND ended_at IS NULL;
  -- One service at a time: no ride requests while driving a line.
  UPDATE profiles SET is_online = false WHERE id = me AND is_online;
  INSERT INTO bus_runs (line_id, driver_id, direction) VALUES (p_line, me, CASE WHEN p_direction = 1 THEN 1 ELSE 0 END);
END $function$;

CREATE OR REPLACE FUNCTION public.driver_arrived(p_ride uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r ride_requests; dist double precision; radius int := public.handover_setting('arrival_radius_m', 400)::int;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride FOR UPDATE;
  IF NOT FOUND OR r.driver_id IS DISTINCT FROM auth.uid() OR r.status <> 'accepted' THEN
    RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501';
  END IF;
  IF r.scheduled_time > now() + interval '45 minutes' THEN RAISE EXCEPTION 'TOO_EARLY: this trip is at %.', trip_clock(r.scheduled_time); END IF;
  dist := public.my_distance_to(r.pickup_lat, r.pickup_lng);
  IF dist IS NOT NULL AND dist > radius THEN
    RAISE EXCEPTION 'TOO_FAR: you are about % m from the pickup. Tap again when you are there.', (round(dist / 50) * 50)::int;
  END IF;
  UPDATE ride_requests SET status = 'arrived' WHERE id = p_ride;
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
    ('mboa-scheduled', '* * * * *', 'SELECT public.scheduled_sweep()'),
    ('mboa-buses', '*/10 * * * *', 'SELECT public.bus_sweep()'),
    ('mboa-dispatch-clean', '50 3 * * *', 'SELECT public.dispatch_clean()'),
    ('mboa-household-reminders', '0 8 * * *', 'SELECT public.queue_household_reminders()')) x(name, at, cmd) LOOP
    PERFORM cron.schedule(t.name, t.at, t.cmd);
    n := n + 1;
  END LOOP;
  RETURN n;
END $function$;

SELECT public.ensure_timers();
REVOKE ALL ON FUNCTION public.user_is_english(uuid), public.trip_clock(timestamptz), public.move_ride_time(uuid, timestamptz), public.ride_plan(uuid), public.scheduled_sweep(), public.ensure_timers() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.move_ride_time(uuid, timestamptz), public.ride_plan(uuid) TO authenticated;
