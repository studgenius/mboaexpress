-- A trip booked ahead is a request until a driver accepts it. Before that the passenger
-- changes the day and the time as needed; once accepted, it can only be cancelled.

-- What part of the price depends on the hour: the official ceiling by day and by night,
-- busy hours when they are on, and the night seat of a shared taxi. Nothing else moves.
CREATE OR REPLACE FUNCTION public.price_at(r ride_requests, p_when timestamptz) RETURNS int
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE e record; c text; s text := CASE WHEN r.service_type = 'airport' THEN 'standard' ELSE r.service_type END; a int; b record;
BEGIN
  IF coalesce(r.booking_mode, 'single') = 'hourly' OR s NOT IN ('standard', 'moto', 'coride') OR r.pickup_lat IS NULL OR r.destination_lat IS NULL THEN RETURN 0; END IF;
  SELECT * INTO e FROM trip_estimate(r.pickup_lat::float8, r.pickup_lng::float8, r.destination_lat::float8, r.destination_lng::float8);
  IF e.is_intercity THEN RETURN 0; END IF;
  IF s = 'coride' THEN RETURN seat_price(p_when) * coalesce(seat_fares(r.pickup_lat::float8, r.pickup_lng::float8, r.destination_lat::float8, r.destination_lng::float8), fares_by_km(e.distance_km)) * coalesce(r.passenger_count, 1); END IF;
  c := coalesce((SELECT country_code FROM ride_quotes WHERE id = r.quote_id), home_country() ->> 'code');
  a := service_fare(s, e.distance_km, e.duration_min);
  IF s = 'moto' AND coalesce(r.passenger_count, 1) > 1 THEN a := (round(a * (1 + moto_second_pct() / 100.0) / 50) * 50)::int; END IF;
  SELECT * INTO b FROM busy_fare(a, c, s, false, p_when, false, e.distance_km);
  RETURN b.total;
END $$;

-- The same trip at another time: what it costs, and whether it can be changed.
CREATE OR REPLACE FUNCTION public.trip_time_price(p_ride uuid, p_time timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests%ROWTYPE; n int;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND user_id = auth.uid();
  IF r.id IS NULL THEN RAISE EXCEPTION 'RIDE_NOT_FOUND' USING ERRCODE = '42501'; END IF;
  n := greatest(0, r.fare + price_at(r, p_time) - price_at(r, r.scheduled_time));
  RETURN jsonb_build_object('fare', n, 'was', r.fare, 'can', n = r.fare OR coalesce(r.payment_method, '') ILIKE 'cash%');
END $$;

CREATE OR REPLACE FUNCTION public.change_trip_time(p_ride uuid, p_time timestamptz, p_fare int DEFAULT NULL) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests%ROWTYPE; pl ride_plans%ROWTYPE; q jsonb;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND user_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'RIDE_NOT_FOUND' USING ERRCODE = '42501'; END IF;
  IF r.driver_id IS NOT NULL OR r.status = 'accepted' THEN RAISE EXCEPTION 'ACCEPTED: a driver has accepted this trip. To change it, cancel it and book again'; END IF;
  IF r.scheduled_time IS NULL OR r.status <> 'searching' THEN RAISE EXCEPTION 'TOO_LATE_TO_MOVE'; END IF;
  IF p_time IS NULL OR p_time < now() + interval '10 minutes' OR p_time > now() + interval '90 days' THEN RAISE EXCEPTION 'TIME_NOT_ALLOWED'; END IF;
  INSERT INTO ride_plans (ride_id, first_time) VALUES (r.id, r.scheduled_time) ON CONFLICT DO NOTHING;
  SELECT * INTO pl FROM ride_plans WHERE ride_id = r.id FOR UPDATE;
  -- Each change tells the drivers again: enough for a real need, not for a game.
  IF pl.moves >= 5 THEN RAISE EXCEPTION 'MOVED_OFTEN'; END IF;
  q := trip_time_price(p_ride, p_time);
  IF NOT (q ->> 'can')::boolean THEN RAISE EXCEPTION 'PRICE_PAID: the price is different at that time. Cancel, you get your money back, and book again'; END IF;
  IF (q ->> 'fare')::int <> r.fare AND p_fare IS DISTINCT FROM (q ->> 'fare')::int THEN RAISE EXCEPTION 'PRICE_CHANGED'; END IF;
  UPDATE ride_plans SET moves = moves + 1, announced_at = NULL, day_for = NULL, reminded_for = NULL, leave_for = NULL WHERE ride_id = r.id;
  UPDATE ride_requests SET scheduled_time = p_time, fare = (q ->> 'fare')::int WHERE id = r.id;
  -- Offers made for the old time are void; drivers are asked 90 minutes before the new one.
  DELETE FROM job_offers WHERE kind = 'ride' AND job_id = r.id AND declined_at IS NULL;
  UPDATE job_dispatch SET from_at = greatest(now(), p_time - interval '90 minutes'), wave = 0, team_alerted_at = NULL WHERE kind = 'ride' AND job_id = r.id;
  RETURN p_time;
END $$;
-- The name used by phones that still have the former version.
CREATE OR REPLACE FUNCTION public.move_ride_time(p_ride uuid, p_time timestamptz) RETURNS timestamptz
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$ SELECT change_trip_time(p_ride, p_time, NULL); $$;
CREATE OR REPLACE FUNCTION public.ride_plan(p_ride uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object('time', r.scheduled_time, 'moves_left', CASE WHEN r.driver_id IS NULL AND r.status = 'searching' THEN greatest(0, 5 - coalesce(p.moves, 0)) ELSE 0 END,
      'from', greatest(now() + interval '10 minutes', coalesce(p.first_time, r.scheduled_time) - interval '3 hours'), 'until', coalesce(p.first_time, r.scheduled_time) + interval '3 hours')
  FROM ride_requests r LEFT JOIN ride_plans p ON p.ride_id = r.id WHERE r.id = p_ride AND r.user_id = auth.uid() AND r.scheduled_time IS NOT NULL;
$function$;

CREATE OR REPLACE FUNCTION public.scheduled_sweep()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r record; d record; en boolean; n int := 0; mins int; hour int := left(trip_clock(now()), 2)::int;
BEGIN
  -- Booked ahead and still free: the nearest suitable drivers are told, once.
  FOR r IN SELECT q.* FROM ride_requests q LEFT JOIN ride_plans p ON p.ride_id = q.id
           WHERE q.status = 'searching' AND q.driver_id IS NULL AND q.scheduled_time > now() + interval '95 minutes' AND q.pickup_lat IS NOT NULL
             AND p.announced_at IS NULL AND NOT waits_for_card(q.payment_method, q.payment_status) LIMIT 50 LOOP
    INSERT INTO ride_plans (ride_id, first_time, announced_at) VALUES (r.id, r.scheduled_time, now()) ON CONFLICT (ride_id) DO UPDATE SET announced_at = now();
    BEGIN
      FOR d IN SELECT p.id FROM profiles p LEFT JOIN user_locations l ON l.user_id = p.id
                WHERE p.role IN ('driver', 'owner') AND p.provider_status IN ('approved', 'active') AND (p.is_online OR (NOT p.offline_by_choice AND hour BETWEEN 6 AND 21))
                  AND EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = p.id) AND job_driver_ok('ride', r.id, p.id) AND NOT is_isolated(p.id)
                  AND NOT EXISTS (SELECT 1 FROM job_offers o WHERE o.kind = 'ride' AND o.job_id = r.id AND o.driver_id = p.id AND o.declined_at IS NOT NULL)
                ORDER BY geo_distance_m(l.latitude, l.longitude, r.pickup_lat, r.pickup_lng) NULLS LAST LIMIT 30 LOOP
        en := user_is_english(d.id);
        PERFORM push_notify(d.id, CASE WHEN en THEN 'Trip to book: ' ELSE 'Course à réserver : ' END || trip_when(r.scheduled_time, en),
          split_part(r.pickup, ',', 1) || ' → ' || split_part(r.destination, ',', 1) || ' · ' || (r.fare + coalesce(r.promo_amount, 0)) || ' FCFA', '/?open=home', 'plan-' || left(r.id::text, 8), 180);
      END LOOP;
      n := n + 1;
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'booked trip %: %', r.id, SQLERRM; END;
  END LOOP;
  -- The day before, to both: who, when, where.
  FOR r IN SELECT q.id, q.user_id, q.driver_id, q.pickup, q.destination, q.scheduled_time, split_part(coalesce(d1.full_name, ''), ' ', 1) AS nm, d1.vehicle_plate AS plate
           FROM ride_requests q JOIN profiles d1 ON d1.id = q.driver_id LEFT JOIN ride_plans p ON p.ride_id = q.id
           WHERE q.status = 'accepted' AND q.scheduled_time BETWEEN now() + interval '3 hours' AND now() + interval '24 hours'
             AND p.day_for IS DISTINCT FROM q.scheduled_time AND coalesce(q.accepted_at, q.created_at) < q.scheduled_time - interval '24 hours' LIMIT 100 LOOP
    INSERT INTO ride_plans (ride_id, first_time, day_for) VALUES (r.id, r.scheduled_time, r.scheduled_time) ON CONFLICT (ride_id) DO UPDATE SET day_for = EXCLUDED.day_for;
    BEGIN
      en := user_is_english(r.driver_id);
      PERFORM push_notify(r.driver_id, CASE WHEN en THEN 'Reminder: trip ' ELSE 'Rappel : course ' END || trip_when(r.scheduled_time, en),
        split_part(r.pickup, ',', 1) || ' → ' || split_part(r.destination, ',', 1) || CASE WHEN en THEN '. Not possible? Give it back now.' ELSE '. Impossible ? Rendez-la maintenant.' END, '/?open=home', 'plan-' || left(r.id::text, 8), 720);
      en := user_is_english(r.user_id);
      PERFORM push_notify(r.user_id, CASE WHEN en THEN 'Your trip ' ELSE 'Votre course ' END || trip_when(r.scheduled_time, en),
        concat_ws(' · ', CASE WHEN en THEN 'With ' ELSE 'Avec ' END || r.nm, r.plate, split_part(r.pickup, ',', 1) || ' → ' || split_part(r.destination, ',', 1)), '/?open=journey', 'plan-' || left(r.id::text, 8), 720);
      n := n + 1;
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'day reminder %: %', r.id, SQLERRM; END;
  END LOOP;
  -- Time to set off, from where the phone is: the drive plus ten minutes. Without a position, half an hour before.
  FOR r IN SELECT q.id, q.driver_id, q.pickup, q.scheduled_time, CASE WHEN l.updated_at > now() - interval '20 minutes' THEN distance_km(l.latitude::float8, l.longitude::float8, q.pickup_lat::float8, q.pickup_lng::float8) * 1.35 END AS km
           FROM ride_requests q LEFT JOIN ride_plans p ON p.ride_id = q.id LEFT JOIN user_locations l ON l.user_id = q.driver_id
           WHERE q.status = 'accepted' AND q.driver_id IS NOT NULL AND q.scheduled_time BETWEEN now() AND now() + interval '6 hours' AND p.leave_for IS DISTINCT FROM q.scheduled_time LIMIT 200 LOOP
    mins := CASE WHEN r.km IS NULL THEN 20 ELSE ceil(r.km / CASE WHEN r.km > 60 THEN 60 ELSE 22 END * 60) END;
    CONTINUE WHEN now() < r.scheduled_time - make_interval(mins => mins + 10);
    INSERT INTO ride_plans (ride_id, first_time, leave_for) VALUES (r.id, r.scheduled_time, r.scheduled_time) ON CONFLICT (ride_id) DO UPDATE SET leave_for = EXCLUDED.leave_for;
    BEGIN
      en := user_is_english(r.driver_id);
      PERFORM push_notify(r.driver_id, CASE WHEN en THEN 'Time to set off' ELSE 'C’est l’heure de partir' END,
        concat_ws(' · ', split_part(r.pickup, ',', 1), CASE WHEN r.km IS NOT NULL THEN CASE WHEN en THEN 'about ' ELSE 'environ ' END || mins || ' min' END, CASE WHEN en THEN 'pickup at ' ELSE 'départ à ' END || trip_clock(r.scheduled_time)), '/?open=navigation', 'plan-' || left(r.id::text, 8), 30);
      n := n + 1;
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'set off %: %', r.id, SQLERRM; END;
  END LOOP;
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
        CASE WHEN en THEN 'Your driver is confirmed. Running late? Write to them in the app.' ELSE 'Votre chauffeur est confirmé. En retard ? Écrivez-lui dans l’application.' END, '/?open=journey', 'plan-' || left(r.id::text, 8), 30);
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
END $function$;

REVOKE ALL ON FUNCTION public.price_at(ride_requests, timestamptz), public.trip_time_price(uuid, timestamptz), public.change_trip_time(uuid, timestamptz, int), public.move_ride_time(uuid, timestamptz), public.ride_plan(uuid), public.scheduled_sweep() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trip_time_price(uuid, timestamptz), public.change_trip_time(uuid, timestamptz, int), public.move_ride_time(uuid, timestamptz), public.ride_plan(uuid) TO authenticated;
