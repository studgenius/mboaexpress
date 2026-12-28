-- Who ends a trip. Near the destination nothing changes. Far from it the driver says why, the passenger is
-- asked, and the team is told when the answer is no or does not come. Price: the passenger's own choice is
-- the full agreed price; when the driver stops, only the distance covered.
-- Not for: by the hour, parcels, another city, a driver for the day.

CREATE TABLE IF NOT EXISTS public.trip_early_ends (
  ride_id uuid PRIMARY KEY REFERENCES public.ride_requests(id) ON DELETE CASCADE,
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  driver_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- 'unseen': the driver says they arrived, the position does not show it.
  reason text NOT NULL CHECK (reason IN ('passenger', 'breakdown', 'blocked', 'no_network', 'danger', 'unseen')),
  asked_first boolean NOT NULL DEFAULT false,
  full_fare integer NOT NULL,
  stop_fare integer NOT NULL,
  fare integer NOT NULL,
  refunded integer NOT NULL DEFAULT 0,
  km_left numeric,
  answer text CHECK (answer IN ('yes', 'no')),
  answered_at timestamptz,
  alerted_at timestamptz,
  settled_at timestamptz,
  settled_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS trip_early_ends_user ON public.trip_early_ends (user_id, created_at);
CREATE INDEX IF NOT EXISTS trip_early_ends_driver ON public.trip_early_ends (driver_id);
CREATE INDEX IF NOT EXISTS trip_early_ends_settled ON public.trip_early_ends (settled_by);
CREATE INDEX IF NOT EXISTS trip_early_ends_open ON public.trip_early_ends (created_at) WHERE settled_at IS NULL;
-- "I get out here", asked by the passenger during the trip.
CREATE TABLE IF NOT EXISTS public.trip_stop_asks (
  ride_id uuid PRIMARY KEY REFERENCES public.ride_requests(id) ON DELETE CASCADE,
  asked_at timestamptz NOT NULL DEFAULT now(),
  alerted_at timestamptz
);
ALTER TABLE public.trip_early_ends ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trip_stop_asks ENABLE ROW LEVEL SECURITY;
-- Read only through the functions below: a driver never sees that the passenger said no.
REVOKE ALL ON public.trip_early_ends, public.trip_stop_asks FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.trip_early_ends, public.trip_stop_asks TO service_role;
ALTER TABLE public.driver_drops DROP CONSTRAINT IF EXISTS driver_drops_kind_check;
ALTER TABLE public.driver_drops ADD CONSTRAINT driver_drops_kind_check CHECK (kind IN ('given_back', 'cancelled_before', 'cancelled_at_pickup', 'no_show', 'ended_early'));

-- Where the trip stands: exempt, near, far, or unseen (no fresh position). And the price if the driver stops here.
CREATE OR REPLACE FUNCTION public.trip_end_state(r public.ride_requests) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE l user_locations%ROWTYPE; total float8; lft float8; share float8; mins int; st text; stop int;
BEGIN
  IF r.destination_lat IS NULL OR r.pickup_lat IS NULL OR coalesce(r.booking_mode, '') = 'hourly' OR r.long_trip IS NOT NULL
     OR coalesce(r.service_type, '') IN ('delivery', 'intercity') OR coalesce(r.service_type, '') LIKE 'private_driver%' THEN RETURN jsonb_build_object('state', 'exempt'); END IF;
  total := distance_km(r.pickup_lat, r.pickup_lng, r.destination_lat, r.destination_lng);
  SELECT * INTO l FROM user_locations WHERE user_id = r.driver_id AND updated_at > now() - interval '3 minutes';
  IF l.user_id IS NULL THEN
    st := 'unseen';
    BEGIN SELECT duration_min INTO mins FROM trip_estimate(r.pickup_lat, r.pickup_lng, r.destination_lat, r.destination_lng); EXCEPTION WHEN raise_exception THEN mins := 1; END;
    share := extract(epoch FROM now() - coalesce(r.started_at, now())) / 60 / greatest(mins, 1);
  ELSE
    lft := distance_km(l.latitude, l.longitude, r.destination_lat, r.destination_lng);
    st := CASE WHEN lft * 1000 <= trip_setting('early_radius_m', 500) THEN 'near' ELSE 'far' END;
    -- The smaller of the two: a detour, or a car going the wrong way, is not for the passenger to pay.
    share := CASE WHEN total < 0.1 THEN 1 ELSE least(distance_km(r.pickup_lat, r.pickup_lng, l.latitude, l.longitude), total - lft) / total END;
  END IF;
  share := least(1, greatest(0, share));
  stop := CASE WHEN home_currency_code() = 'XAF' THEN floor(coalesce(r.fare, 0) * share / 25) * 25 ELSE floor(coalesce(r.fare, 0) * share) END;
  RETURN jsonb_build_object('state', st, 'km_left', round(lft::numeric, 1), 'share', round(share::numeric, 4), 'stop_fare', stop);
END $$;

CREATE OR REPLACE FUNCTION public.trip_end_check(p_ride uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests%ROWTYPE;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND driver_id = auth.uid();
  IF r.id IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN (trip_end_state(r) - 'share') || jsonb_build_object('fare', r.fare, 'asked', EXISTS (SELECT 1 FROM trip_stop_asks WHERE ride_id = r.id AND asked_at > now() - interval '30 minutes'),
    'free_breakdown', coalesce(r.started_at, now()) > now() - interval '5 minutes');
END $$;

-- The passenger: "I get out here", or changes their mind.
CREATE OR REPLACE FUNCTION public.ask_to_get_out(p_ride uuid, p_yes boolean DEFAULT true) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests%ROWTYPE; en boolean; who text;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND user_id = auth.uid();
  IF r.id IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF NOT coalesce(p_yes, false) THEN DELETE FROM trip_stop_asks WHERE ride_id = r.id AND r.status = 'in_progress'; RETURN false; END IF;
  IF r.status <> 'in_progress' OR trip_end_state(r) ->> 'state' = 'exempt' THEN RAISE EXCEPTION 'NOT_NOW: this trip cannot be stopped this way'; END IF;
  INSERT INTO trip_stop_asks (ride_id) VALUES (r.id) ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN true; END IF;
  en := user_is_english(r.driver_id);
  SELECT coalesce(nullif(split_part(full_name, ' ', 1), ''), CASE WHEN en THEN 'Your passenger' ELSE 'Votre passager' END) INTO who FROM profiles WHERE id = r.user_id;
  PERFORM push_notify(r.driver_id, CASE WHEN en THEN who || ' wants to get out here' ELSE who || ' veut descendre ici' END,
    CASE WHEN en THEN 'Stop where it is safe, then confirm in the app. You keep the full price.' ELSE 'Arrêtez-vous à un endroit sûr, puis confirmez. Vous gardez le prix entier.' END, '/?open=navigation', 'out-' || left(r.id::text, 8), 15);
  BEGIN PERFORM call_function('push-send'); EXCEPTION WHEN OTHERS THEN NULL; END;
  RETURN true;
END $$;
-- Seen by both, while the trip runs.
CREATE OR REPLACE FUNCTION public.get_out_asked(p_ride uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM trip_stop_asks a JOIN ride_requests r ON r.id = a.ride_id WHERE a.ride_id = p_ride AND r.status = 'in_progress' AND auth.uid() IN (r.user_id, r.driver_id));
$$;

-- The driver ends the trip before the destination, with a reason.
CREATE OR REPLACE FUNCTION public.end_trip_early(p_ride uuid, p_reason text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests%ROWTYPE; s jsonb; asked boolean; f int; pr int; back int := 0; en boolean; who text; place text;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND driver_id = auth.uid() FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF r.status = 'completed' THEN RETURN jsonb_build_object('fare', r.fare); END IF;
  IF r.status <> 'in_progress' THEN RAISE EXCEPTION 'NOT_STARTED: this trip has not started'; END IF;
  IF p_reason IS NULL OR p_reason NOT IN ('passenger', 'breakdown', 'blocked', 'no_network', 'danger') THEN RAISE EXCEPTION 'REASON: choose why the trip ends here'; END IF;
  s := trip_end_state(r);
  IF s ->> 'state' = 'exempt' THEN RAISE EXCEPTION 'NOT_NOW: this trip cannot be stopped this way'; END IF;
  asked := EXISTS (SELECT 1 FROM trip_stop_asks WHERE ride_id = r.id AND asked_at > now() - interval '30 minutes');
  -- What the passenger asked for on their own phone is the reason, whatever the driver picks.
  IF asked THEN p_reason := 'passenger'; END IF;
  f := CASE WHEN p_reason = 'passenger' THEN r.fare WHEN p_reason = 'breakdown' AND r.started_at > now() - interval '5 minutes' THEN 0 ELSE (s ->> 'stop_fare')::int END;
  pr := CASE WHEN f = r.fare THEN r.promo_amount WHEN r.fare > 0 THEN round(r.promo_amount * f::numeric / r.fare) ELSE 0 END;
  IF r.payment_status = 'paid' THEN back := r.fare - f; END IF;
  INSERT INTO trip_early_ends (ride_id, user_id, driver_id, reason, asked_first, full_fare, stop_fare, fare, refunded, km_left, answer, answered_at)
    VALUES (r.id, r.user_id, r.driver_id, p_reason, asked, r.fare, (s ->> 'stop_fare')::int, f, back, (s ->> 'km_left')::numeric, CASE WHEN asked THEN 'yes' END, CASE WHEN asked THEN now() END);
  UPDATE ride_requests SET status = 'completed', fare = f, promo_amount = pr, payment_status = CASE WHEN f = 0 THEN 'paid' ELSE payment_status END WHERE id = r.id;
  IF back > 0 AND r.user_id IS NOT NULL THEN
    UPDATE profiles SET wallet_balance = coalesce(wallet_balance, 0) + back WHERE id = r.user_id;
    INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description, ride_id)
      VALUES (r.user_id, 'credit', 'Refund', back, 'completed', 'END-' || upper(substr(replace(r.id::text, '-', ''), 1, 12)), 'Trip ended by the driver: the part not travelled', r.id);
  END IF;
  IF NOT asked THEN INSERT INTO driver_drops (job_kind, job_id, driver_id, kind, reason) VALUES ('ride', r.id, r.driver_id, 'ended_early', p_reason) ON CONFLICT DO NOTHING; END IF;
  IF r.user_id IS NOT NULL THEN
    en := user_is_english(r.user_id); place := split_part(r.destination, ',', 1);
    SELECT coalesce(nullif(split_part(full_name, ' ', 1), ''), CASE WHEN en THEN 'Your driver' ELSE 'Votre chauffeur' END) INTO who FROM profiles WHERE id = r.driver_id;
    PERFORM push_notify(r.user_id, CASE WHEN en THEN 'Your trip has ended before ' || place ELSE 'Votre course s’arrête avant ' || place END,
      CASE WHEN asked THEN CASE WHEN en THEN who || ' confirmed that you got out.' ELSE who || ' a confirmé votre descente.' END
        ELSE CASE WHEN en THEN 'Is that right? Answer now: without an answer, our team calls you.' ELSE 'Est-ce exact ? Répondez : sans réponse, notre équipe vous appelle.' END END, '/?open=home', 'trip-' || left(r.id::text, 8), 30);
    BEGIN PERFORM call_function('push-send'); EXCEPTION WHEN OTHERS THEN NULL; END;
  END IF;
  RETURN jsonb_build_object('fare', f, 'refunded', back);
END $$;

-- "Complete trip", from the app: refused far from the destination; without a position, the passenger is asked.
CREATE OR REPLACE FUNCTION public.guard_trip_end() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s jsonb;
BEGIN
  IF NEW.completed_by = 'auto' OR auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM NEW.driver_id OR EXISTS (SELECT 1 FROM trip_early_ends WHERE ride_id = NEW.id) THEN RETURN NEW; END IF;
  s := trip_end_state(OLD);
  IF s ->> 'state' IN ('exempt', 'near') THEN RETURN NEW; END IF;
  -- Ended without network: it is already over, so it is asked rather than refused.
  IF s ->> 'state' = 'far' AND nullif(current_setting('mboa.offline_at', true), '') IS NULL THEN RAISE EXCEPTION 'FAR_FROM_DESTINATION: say why the trip ends here'; END IF;
  INSERT INTO trip_early_ends (ride_id, user_id, driver_id, reason, full_fare, stop_fare, fare, km_left) VALUES (NEW.id, NEW.user_id, NEW.driver_id, 'unseen', NEW.fare, (s ->> 'stop_fare')::int, NEW.fare, (s ->> 'km_left')::numeric);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_trip_end ON public.ride_requests;
CREATE TRIGGER guard_trip_end BEFORE UPDATE OF status ON public.ride_requests FOR EACH ROW WHEN (NEW.status = 'completed' AND OLD.status = 'in_progress') EXECUTE FUNCTION public.guard_trip_end();

-- A mobile money payment started before the end, for the old price: the difference goes back to the wallet.
CREATE OR REPLACE FUNCTION public.early_end_overpaid() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE paid int; e trip_early_ends%ROWTYPE;
BEGIN
  SELECT * INTO e FROM trip_early_ends WHERE ride_id = NEW.id AND refunded = 0 AND fare < full_fare FOR UPDATE;
  IF e.ride_id IS NULL OR NEW.user_id IS NULL THEN RETURN NULL; END IF;
  SELECT amount INTO paid FROM payment_attempts WHERE ride_id = NEW.id AND purpose = 'ride' AND status = 'success' ORDER BY updated_at DESC LIMIT 1;
  IF coalesce(paid, 0) <= NEW.fare THEN RETURN NULL; END IF;
  UPDATE trip_early_ends SET refunded = paid - NEW.fare WHERE ride_id = NEW.id;
  UPDATE profiles SET wallet_balance = coalesce(wallet_balance, 0) + paid - NEW.fare WHERE id = NEW.user_id;
  INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description, ride_id)
    VALUES (NEW.user_id, 'credit', 'Refund', paid - NEW.fare, 'completed', 'END-' || upper(substr(replace(NEW.id::text, '-', ''), 1, 12)), 'Trip ended by the driver: the part not travelled', NEW.id);
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS early_end_overpaid ON public.ride_requests;
CREATE TRIGGER early_end_overpaid AFTER UPDATE OF payment_status ON public.ride_requests FOR EACH ROW WHEN (NEW.status = 'completed' AND OLD.status = 'completed' AND NEW.payment_status = 'paid' AND OLD.payment_status IS DISTINCT FROM 'paid') EXECUTE FUNCTION public.early_end_overpaid();

-- What the passenger's phone shows after such an end: the question, and SOS for 10 minutes.
CREATE OR REPLACE FUNCTION public.my_trip_end() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('ride', e.ride_id, 'reason', e.reason, 'driver', split_part(coalesce(p.full_name, ''), ' ', 1), 'place', split_part(r.destination, ',', 1), 'fare', e.fare, 'full', e.full_fare, 'refunded', e.refunded,
      'ask', e.answer IS NULL, 'said_no', e.answer = 'no',
      'sos', r.rider_name IS NULL AND e.answer IS DISTINCT FROM 'yes' AND (e.reason <> 'unseen' OR e.answer = 'no') AND coalesce(e.answered_at, e.created_at) > now() - interval '10 minutes')
    FROM trip_early_ends e JOIN ride_requests r ON r.id = e.ride_id LEFT JOIN profiles p ON p.id = e.driver_id
   WHERE e.user_id = auth.uid() AND ((e.answer IS NULL AND e.created_at > now() - interval '2 hours') OR (e.answer = 'no' AND e.answered_at > now() - interval '10 minutes')) ORDER BY e.created_at DESC LIMIT 1;
$$;
-- For the summary of the trip, on both sides. Never the passenger's answer.
CREATE OR REPLACE FUNCTION public.trip_end_info(p_ride uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('reason', reason, 'asked', asked_first, 'fare', fare, 'full', full_fare, 'refunded', refunded) FROM trip_early_ends WHERE ride_id = p_ride AND reason <> 'unseen' AND auth.uid() IN (user_id, driver_id);
$$;

CREATE OR REPLACE FUNCTION public.trip_end_tell_team(p_ride uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM push_notify(id, CASE WHEN language = 'en' THEN 'A trip ended before its destination' ELSE 'Une course s’est arrêtée avant l’arrivée' END,
    CASE WHEN language = 'en' THEN 'The passenger said no, or does not answer. Call now.' ELSE 'Le passager a dit non, ou ne répond pas. Appelez maintenant.' END, '/?open=asos', 'end-' || left(p_ride::text, 8), 60) FROM profiles WHERE role = 'admin';
  PERFORM call_function('push-send');
EXCEPTION WHEN OTHERS THEN RAISE WARNING 'trip end team: %', SQLERRM;
END $$;
CREATE OR REPLACE FUNCTION public.answer_trip_end(p_ride uuid, p_right boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e trip_early_ends%ROWTYPE;
BEGIN
  SELECT * INTO e FROM trip_early_ends WHERE ride_id = p_ride AND user_id = auth.uid() FOR UPDATE;
  IF e.ride_id IS NULL OR p_right IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF e.answer IS NOT NULL OR e.created_at < now() - interval '2 hours' THEN RETURN; END IF;
  UPDATE trip_early_ends SET answer = CASE WHEN p_right THEN 'yes' ELSE 'no' END, answered_at = now(), alerted_at = CASE WHEN p_right THEN alerted_at ELSE coalesce(alerted_at, now()) END,
    settled_at = CASE WHEN p_right THEN now() END WHERE ride_id = p_ride;
  IF p_right THEN RETURN; END IF;
  -- A trip ended against the passenger's word is a sign for the follow-up of drivers.
  INSERT INTO driver_drops (job_kind, job_id, driver_id, kind, reason, asked) VALUES ('ride', e.ride_id, e.driver_id, 'ended_early', e.reason, true) ON CONFLICT (job_kind, job_id, driver_id) DO UPDATE SET asked = true;
  IF e.alerted_at IS NULL THEN PERFORM trip_end_tell_team(p_ride); END IF;
END $$;
-- Every minute: no answer after 3 minutes, or a passenger who asked to get out 10 minutes ago and is still in the car.
CREATE OR REPLACE FUNCTION public.trip_end_sweep() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE x record; n int := 0;
BEGIN
  FOR x IN UPDATE trip_early_ends SET alerted_at = now() WHERE answer IS NULL AND alerted_at IS NULL AND reason <> 'unseen' AND created_at BETWEEN now() - interval '1 day' AND now() - interval '3 minutes' RETURNING ride_id LOOP
    PERFORM trip_end_tell_team(x.ride_id); n := n + 1; END LOOP;
  FOR x IN UPDATE trip_stop_asks a SET alerted_at = now() FROM ride_requests r WHERE r.id = a.ride_id AND r.status = 'in_progress' AND a.alerted_at IS NULL AND a.asked_at < now() - interval '10 minutes' RETURNING a.ride_id LOOP
    PERFORM trip_end_tell_team(x.ride_id); n := n + 1; END LOOP;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.admin_trip_ends() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.at DESC) FROM (
    SELECT r.id AS ride, e.created_at AS at, e.reason, e.answer, e.full_fare AS "full", e.fare, e.stop_fare, e.km_left, split_part(r.pickup, ',', 1) AS "from", split_part(r.destination, ',', 1) AS "to",
      coalesce(r.rider_name, u.full_name) AS passenger, coalesce(r.rider_phone, u.phone) AS passenger_phone, v.full_name AS driver, v.phone AS driver_phone
      FROM trip_early_ends e JOIN ride_requests r ON r.id = e.ride_id LEFT JOIN profiles u ON u.id = e.user_id LEFT JOIN profiles v ON v.id = e.driver_id WHERE e.alerted_at IS NOT NULL AND e.settled_at IS NULL
    UNION ALL
    SELECT r.id, a.asked_at, 'waiting', NULL, r.fare, r.fare, r.fare, NULL, split_part(r.pickup, ',', 1), split_part(r.destination, ',', 1), coalesce(r.rider_name, u.full_name), coalesce(r.rider_phone, u.phone), v.full_name, v.phone
      FROM trip_stop_asks a JOIN ride_requests r ON r.id = a.ride_id LEFT JOIN profiles u ON u.id = r.user_id LEFT JOIN profiles v ON v.id = r.driver_id WHERE a.alerted_at IS NOT NULL AND r.status = 'in_progress') q), '[]');
END $$;
-- Closed after the calls. The team may give back the part not travelled, paid by MboaExpress.
CREATE OR REPLACE FUNCTION public.admin_settle_trip_end(p_ride uuid, p_credit boolean DEFAULT false) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e trip_early_ends%ROWTYPE; c int := 0;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO e FROM trip_early_ends WHERE ride_id = p_ride AND settled_at IS NULL FOR UPDATE;
  IF e.ride_id IS NULL THEN RAISE EXCEPTION 'NOT_NOW: already closed'; END IF;
  IF coalesce(p_credit, false) AND e.user_id IS NOT NULL THEN
    c := greatest(0, e.fare - e.stop_fare);
    IF c > 0 THEN
      UPDATE profiles SET wallet_balance = coalesce(wallet_balance, 0) + c WHERE id = e.user_id;
      INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description, ride_id) VALUES (e.user_id, 'credit', 'Refund', c, 'completed', 'ENT-' || upper(substr(replace(p_ride::text, '-', ''), 1, 12)), 'Trip ended early: the part not travelled', p_ride);
      UPDATE trip_early_ends SET refunded = refunded + c WHERE ride_id = p_ride;
    END IF;
  END IF;
  UPDATE trip_early_ends SET settled_at = now(), settled_by = auth.uid() WHERE ride_id = p_ride;
  PERFORM siem_log('admin_action', 'low', auth.uid(), 'Trip ended early: closed by the team', jsonb_build_object('ride', p_ride, 'credit', c), 'audit');
  RETURN c;
END $$;

REVOKE ALL ON FUNCTION public.trip_end_state(public.ride_requests), public.trip_end_check(uuid), public.ask_to_get_out(uuid, boolean), public.get_out_asked(uuid), public.end_trip_early(uuid, text), public.guard_trip_end(), public.early_end_overpaid(),
  public.my_trip_end(), public.trip_end_info(uuid), public.trip_end_tell_team(uuid), public.answer_trip_end(uuid, boolean), public.trip_end_sweep(), public.admin_trip_ends(), public.admin_settle_trip_end(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trip_end_check(uuid), public.ask_to_get_out(uuid, boolean), public.get_out_asked(uuid), public.end_trip_early(uuid, text), public.my_trip_end(), public.trip_end_info(uuid), public.answer_trip_end(uuid, boolean),
  public.admin_trip_ends(), public.admin_settle_trip_end(uuid, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.trip_end_state(public.ride_requests), public.trip_end_tell_team(uuid), public.trip_end_sweep() TO service_role;

CREATE OR REPLACE FUNCTION public.ride_status_messages()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v text; first text;
BEGIN
  IF NEW.driver_id IS NULL OR NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NULL; END IF;
  SELECT nullif(trim(concat_ws(' ', coalesce(p.deluxe_vehicle, p.vehicle_type), p.vehicle_plate)), ''),
         split_part(coalesce(p.full_name, 'Your driver'), ' ', 1)
    INTO v, first FROM profiles p WHERE p.id = NEW.driver_id;
  IF NEW.status = 'arrived' THEN
    INSERT INTO ride_messages (ride_id, sender_id, sender_role, body)
    VALUES (NEW.id, NEW.driver_id, 'driver',
            left(format('[Automatic] I''m here at the pickup (%s).%s Check the plate, then give me your trip PIN.',
                        split_part(NEW.pickup, ',', 1), CASE WHEN v IS NULL THEN '' ELSE ' Look for ' || v || '.' END), 500));
  ELSIF NEW.status = 'completed' AND NOT EXISTS (SELECT 1 FROM trip_early_ends WHERE ride_id = NEW.id AND reason <> 'unseen') THEN
    INSERT INTO ride_messages (ride_id, sender_id, sender_role, body)
    VALUES (NEW.id, NEW.driver_id, 'driver',
            left(format('[Automatic] We have arrived at %s. Thank you for riding with %s. Please check you have all your belongings.',
                        split_part(NEW.destination, ',', 1), coalesce(first, 'us')), 500));
  END IF;
  RETURN NULL;
END $function$;

CREATE OR REPLACE FUNCTION public.end_of_trip_push()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE en boolean; nm text;
BEGIN
  IF NEW.status <> 'completed' OR OLD.status = 'completed' OR NEW.user_id IS NULL OR NEW.driver_id IS NULL
     -- Ended before the destination: another message was sent.
     OR EXISTS (SELECT 1 FROM trip_early_ends WHERE ride_id = NEW.id AND reason <> 'unseen') THEN RETURN NULL; END IF;
  BEGIN
    SELECT lower(coalesce(language, 'fr')) LIKE 'en%' INTO en FROM profiles WHERE id = NEW.user_id;
    SELECT coalesce(nullif(split_part(full_name, ' ', 1), ''), CASE WHEN en THEN 'your driver' ELSE 'votre chauffeur' END) INTO nm FROM profiles WHERE id = NEW.driver_id;
    PERFORM push_notify(NEW.user_id, CASE WHEN en THEN 'You have arrived' ELSE 'Vous êtes arrivé' END,
      CASE WHEN en THEN 'Rate ' || nm || ', and add a tip if you wish.' ELSE 'Notez ' || nm || ', et laissez un pourboire si vous le souhaitez.' END, '/?open=home', 'trip-' || left(NEW.id::text, 8), 180);
    PERFORM call_function('push-send');
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'end of trip push: %', SQLERRM; END;
  RETURN NULL;
END $function$;

CREATE OR REPLACE FUNCTION public.driver_watch_stats(p_driver uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE s jsonb := (SELECT value FROM app_settings WHERE key = 'driver_watch'); since timestamptz; done int; g int; b int; a int; n int; seen int; asked_n int; e int; total int; pct numeric; signs int;
BEGIN
  since := greatest(now() - make_interval(days => (s ->> 'days')::int), (SELECT reviewed_at FROM driver_watch WHERE driver_id = p_driver));
  SELECT (SELECT count(*) FROM ride_requests WHERE driver_id = p_driver AND status = 'completed' AND completed_at > since)
       + (SELECT count(*) FROM errands WHERE driver_id = p_driver AND status = 'delivered' AND delivered_at > since) INTO done;
  SELECT count(*) FILTER (WHERE kind = 'given_back'), count(*) FILTER (WHERE kind = 'cancelled_before'), count(*) FILTER (WHERE kind = 'cancelled_at_pickup'), count(*) FILTER (WHERE kind = 'no_show'),
         count(*) FILTER (WHERE seen_at_destination), count(*) FILTER (WHERE asked), count(*) FILTER (WHERE kind = 'ended_early')
    INTO g, b, a, n, seen, asked_n, e FROM driver_drops WHERE driver_id = p_driver AND created_at > since;
  signs := (SELECT count(*) FROM driver_drops WHERE driver_id = p_driver AND created_at > since AND (seen_at_destination OR asked));
  total := done + g + b + a + n;
  -- A passenger who does not come is not the driver's doing: shown, not counted.
  pct := CASE WHEN total > 0 THEN round(100.0 * least(total, g + b + a + e) / total) ELSE 0 END;
  RETURN jsonb_build_object('since', since, 'done', done, 'given_back', g, 'cancelled_before', b, 'cancelled_at_pickup', a, 'no_show', n, 'ended_early', e, 'seen', seen, 'asked', asked_n, 'total', total, 'pct', pct,
    'level', CASE WHEN NOT (s ->> 'enabled')::boolean THEN 'ok'
      WHEN signs >= (s ->> 'signs_alert')::int OR (total >= (s ->> 'min_trips')::int AND pct >= (s ->> 'alert_pct')::numeric) THEN 'alert'
      WHEN signs >= (s ->> 'signs_watch')::int OR (total >= (s ->> 'min_trips')::int AND pct >= (s ->> 'watch_pct')::numeric) THEN 'watch' ELSE 'ok' END);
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
      ('saved_places', 'user_id', 'saved_places'), ('wallet_transactions', 'user_id', 'wallet_transactions'), ('payment_attempts', 'user_id', 'payment_attempts'), ('direct_payments', 'user_id', 'paid_to_drivers'), ('trip_early_ends', 'user_id', 'trips_ended_early'), ('direct_payments', 'driver_id', 'paid_to_me'), ('driver_pay_numbers', 'driver_id', 'my_payment_numbers'),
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
    ('mboa-scheduled', '* * * * *', 'SELECT public.scheduled_sweep(); SELECT public.approach_sweep(); SELECT public.course_sweep(); SELECT public.trip_end_sweep()'),
    ('mboa-buses', '*/10 * * * *', 'SELECT public.bus_sweep()'),
    ('mboa-dispatch-clean', '50 3 * * *', 'SELECT public.dispatch_clean()'),
    ('mboa-parcel-forget', '55 3 * * *', 'SELECT public.parcel_forget(); SELECT public.care_forget(); SELECT public.forget_course_stops()'),
    ('mboa-direct-pay', '*/5 * * * *', 'SELECT public.direct_pay_sweep()'),
    ('mboa-coride', '*/5 * * * *', 'SELECT public.coride_sweep()'),
    ('mboa-visits', '*/10 * * * *', 'SELECT public.visit_sweep()'),
    ('mboa-household-reminders', '0 8 * * *', 'SELECT public.queue_household_reminders()')) x(name, at, cmd) LOOP
    PERFORM cron.schedule(t.name, t.at, t.cmd);
    n := n + 1;
  END LOOP;
  RETURN n;
END $function$;

SELECT public.ensure_timers();
