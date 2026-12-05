-- Driver money, training and road accidents.
-- 1. Fares paid digitally (wallet, mobile money, card) reach the driver's
--    wallet once the trip is completed and paid; cash stays with the driver.
-- 2. Payouts: the driver asks for the wallet to be sent to mobile money; an
--    admin pays it and records the reference (or rejects it: money returns).
-- 3. Training modules with a quiz graded on the server; each certificate
--    adds to the quality score.
-- 4. Accident reports with a link to share with the insurer and the police.

-- ===========================================================================
-- 1. Digital trip earnings into the driver's wallet (once per trip)
-- ===========================================================================
CREATE TABLE IF NOT EXISTS public.driver_settlements (
  ride_id uuid PRIMARY KEY REFERENCES public.ride_requests(id) ON DELETE CASCADE,
  driver_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  amount integer NOT NULL CHECK (amount >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.driver_settlements ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Own settlements" ON public.driver_settlements;
CREATE POLICY "Own settlements" ON public.driver_settlements FOR SELECT TO authenticated USING (driver_id = auth.uid() OR public.is_admin());

CREATE OR REPLACE FUNCTION public.settle_driver_trip(p_ride uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests%ROWTYPE; amt int;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride;
  IF r.id IS NULL OR r.driver_id IS NULL OR r.status <> 'completed' OR r.payment_status <> 'paid'
     OR coalesce(r.payment_method, 'Cash') ILIKE 'cash%' THEN RETURN; END IF;
  SELECT amount INTO amt FROM driver_earnings WHERE ride_id = p_ride;
  IF amt IS NULL OR amt <= 0 THEN RETURN; END IF;
  INSERT INTO driver_settlements (ride_id, driver_id, amount) VALUES (p_ride, r.driver_id, amt) ON CONFLICT (ride_id) DO NOTHING;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE profiles SET wallet_balance = coalesce(wallet_balance, 0) + amt WHERE id = r.driver_id;
  INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description, ride_id)
  VALUES (r.driver_id, 'credit', 'Trip earning', amt, 'completed', 'ERN-' || upper(substr(replace(p_ride::text, '-', ''), 1, 12)),
          left('Trip ' || split_part(r.pickup, ',', 1) || ' → ' || split_part(r.destination, ',', 1) || ' (' || r.payment_method || ')', 300), p_ride);
END $$;
REVOKE ALL ON FUNCTION public.settle_driver_trip(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.settle_driver_trip_trigger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status = 'completed' AND NEW.payment_status = 'paid'
     AND (OLD.status IS DISTINCT FROM NEW.status OR OLD.payment_status IS DISTINCT FROM NEW.payment_status) THEN
    PERFORM public.settle_driver_trip(NEW.id);
  END IF;
  RETURN NULL;
END $$;
-- Runs after record_driver_earning (triggers fire in name order).
DROP TRIGGER IF EXISTS settle_driver_trip ON public.ride_requests;
CREATE TRIGGER settle_driver_trip AFTER UPDATE ON public.ride_requests
  FOR EACH ROW EXECUTE FUNCTION public.settle_driver_trip_trigger();

-- Trips already completed and paid digitally are credited once.
DO $$ DECLARE x uuid; BEGIN
  FOR x IN SELECT r.id FROM ride_requests r JOIN driver_earnings e ON e.ride_id = r.id
           WHERE r.status = 'completed' AND r.payment_status = 'paid' AND coalesce(r.payment_method, 'Cash') NOT ILIKE 'cash%'
  LOOP PERFORM public.settle_driver_trip(x); END LOOP;
END $$;

-- ===========================================================================
-- 2. Payouts to mobile money
-- ===========================================================================
CREATE TABLE IF NOT EXISTS public.driver_payouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  amount integer NOT NULL CHECK (amount >= 1000),
  operator text NOT NULL CHECK (operator IN ('mtn', 'orange')),
  phone text NOT NULL,
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'paid', 'rejected', 'cancelled')),
  reference text,
  admin_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  processed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS driver_payouts_driver_idx ON public.driver_payouts (driver_id, created_at DESC);
CREATE INDEX IF NOT EXISTS driver_payouts_open_idx ON public.driver_payouts (created_at) WHERE status = 'requested';
ALTER TABLE public.driver_payouts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Own payouts" ON public.driver_payouts;
CREATE POLICY "Own payouts" ON public.driver_payouts FOR SELECT TO authenticated USING (driver_id = auth.uid() OR public.is_admin());

CREATE OR REPLACE FUNCTION public.request_payout(p_amount int, p_operator text, p_phone text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me profiles%ROWTYPE; pid uuid; ph text := public.normalize_cm_phone(p_phone);
BEGIN
  SELECT * INTO me FROM profiles WHERE id = auth.uid() FOR UPDATE;
  IF me.id IS NULL OR me.role NOT IN ('driver', 'owner') THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF p_operator NOT IN ('mtn', 'orange') THEN RAISE EXCEPTION 'INVALID_OPERATOR'; END IF;
  IF p_amount IS NULL OR p_amount < 1000 THEN RAISE EXCEPTION 'MIN_PAYOUT_1000'; END IF;
  IF p_amount > coalesce(me.wallet_balance, 0) THEN RAISE EXCEPTION 'INSUFFICIENT_WALLET_BALANCE'; END IF;
  IF EXISTS (SELECT 1 FROM driver_payouts WHERE driver_id = me.id AND status = 'requested') THEN RAISE EXCEPTION 'PAYOUT_ALREADY_REQUESTED'; END IF;
  IF EXISTS (SELECT 1 FROM isolated_users WHERE user_id = me.id AND status <> 'released') OR coalesce(me.provider_status, '') IN ('suspended') THEN
    RAISE EXCEPTION 'ACCOUNT_ON_HOLD';
  END IF;
  -- The amount is held from the wallet until the payout is paid or rejected.
  UPDATE profiles SET wallet_balance = wallet_balance - p_amount WHERE id = me.id;
  INSERT INTO driver_payouts (driver_id, amount, operator, phone) VALUES (me.id, p_amount, p_operator, ph) RETURNING id INTO pid;
  INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description)
  VALUES (me.id, 'debit', 'Payout', p_amount, 'pending', 'PO-' || upper(substr(replace(pid::text, '-', ''), 1, 12)),
          format('Payout to %s %s', CASE p_operator WHEN 'mtn' THEN 'MTN MoMo' ELSE 'Orange Money' END, '••' || right(ph, 4)));
  RETURN pid;
END $$;

CREATE OR REPLACE FUNCTION public.cancel_payout(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE p driver_payouts%ROWTYPE;
BEGIN
  SELECT * INTO p FROM driver_payouts WHERE id = p_id AND driver_id = auth.uid() FOR UPDATE;
  IF p.id IS NULL OR p.status <> 'requested' THEN RAISE EXCEPTION 'NOT_CANCELLABLE'; END IF;
  UPDATE driver_payouts SET status = 'cancelled', processed_at = now() WHERE id = p_id;
  UPDATE profiles SET wallet_balance = wallet_balance + p.amount WHERE id = p.driver_id;
  UPDATE wallet_transactions SET status = 'failed', description = description || ' (cancelled)' WHERE reference = 'PO-' || upper(substr(replace(p_id::text, '-', ''), 1, 12));
END $$;

CREATE OR REPLACE FUNCTION public.admin_process_payout(p_id uuid, p_paid boolean, p_reference text DEFAULT NULL, p_note text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE p driver_payouts%ROWTYPE; ref text;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO p FROM driver_payouts WHERE id = p_id FOR UPDATE;
  IF p.id IS NULL OR p.status <> 'requested' THEN RAISE EXCEPTION 'NOT_OPEN'; END IF;
  IF p_paid AND coalesce(length(trim(p_reference)), 0) < 4 THEN RAISE EXCEPTION 'REFERENCE_REQUIRED'; END IF;
  ref := 'PO-' || upper(substr(replace(p_id::text, '-', ''), 1, 12));
  UPDATE driver_payouts SET status = CASE WHEN p_paid THEN 'paid' ELSE 'rejected' END, reference = left(trim(p_reference), 80),
    admin_note = left(trim(p_note), 300), processed_at = now(), processed_by = auth.uid() WHERE id = p_id;
  IF p_paid THEN
    UPDATE wallet_transactions SET status = 'completed' WHERE reference = ref;
  ELSE
    UPDATE profiles SET wallet_balance = wallet_balance + p.amount WHERE id = p.driver_id;
    UPDATE wallet_transactions SET status = 'failed', description = description || ' (rejected)' WHERE reference = ref;
  END IF;
  PERFORM siem_log('admin_action', 'low', p.driver_id,
    format('Payout of %s XAF %s', p.amount, CASE WHEN p_paid THEN 'paid (ref ' || left(trim(p_reference), 40) || ')' ELSE 'rejected' END),
    jsonb_build_object('payout', p_id, 'amount', p.amount), 'audit', NULL, NULL);
END $$;

-- Everything the driver's wallet page shows, in one call.
CREATE OR REPLACE FUNCTION public.driver_wallet_summary()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid := auth.uid(); t30 timestamptz := now() - interval '30 days';
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'balance', (SELECT coalesce(wallet_balance, 0) FROM profiles WHERE id = me),
    'pending_payout', (SELECT coalesce(sum(amount), 0) FROM driver_payouts WHERE driver_id = me AND status = 'requested'),
    'paid_out_total', (SELECT coalesce(sum(amount), 0) FROM driver_payouts WHERE driver_id = me AND status = 'paid'),
    'digital_30', (SELECT coalesce(sum(amount), 0) FROM driver_settlements WHERE driver_id = me AND created_at > t30),
    'cash_earned_30', (SELECT coalesce(sum(e.amount), 0) FROM driver_earnings e WHERE e.driver_id = me AND e.created_at > t30 AND coalesce(e.payment_method, 'Cash') ILIKE 'cash%'),
    'cash_collected_30', (SELECT coalesce(sum(r.fare), 0) FROM driver_earnings e JOIN ride_requests r ON r.id = e.ride_id WHERE e.driver_id = me AND e.created_at > t30 AND coalesce(e.payment_method, 'Cash') ILIKE 'cash%'),
    'tips_30', (SELECT coalesce(sum(amount), 0) FROM ride_tips WHERE driver_id = me AND created_at > t30 AND status <> 'pledged'),
    'awaiting_payment', (SELECT coalesce(sum(e.amount), 0) FROM driver_earnings e JOIN ride_requests r ON r.id = e.ride_id
                         WHERE e.driver_id = me AND coalesce(r.payment_method, 'Cash') NOT ILIKE 'cash%' AND r.payment_status <> 'paid'),
    'by_method_30', (SELECT coalesce(jsonb_object_agg(m, a), '{}'::jsonb) FROM (
                       SELECT coalesce(payment_method, 'Cash') m, sum(amount) a FROM driver_earnings WHERE driver_id = me AND created_at > t30 GROUP BY 1) x),
    'daily_14', (SELECT jsonb_agg(jsonb_build_object('day', d::date, 'amount', coalesce((SELECT sum(amount) FROM driver_earnings WHERE driver_id = me AND created_at::date = d::date), 0)) ORDER BY d)
                 FROM generate_series(current_date - 13, current_date, interval '1 day') d),
    'payouts', (SELECT coalesce(jsonb_agg(to_jsonb(p) - 'driver_id' - 'processed_by' ORDER BY p.created_at DESC), '[]'::jsonb)
                FROM (SELECT * FROM driver_payouts WHERE driver_id = me ORDER BY created_at DESC LIMIT 10) p),
    'payout_phone', (SELECT phone FROM profiles WHERE id = me));
END $$;

REVOKE ALL ON FUNCTION public.request_payout(int, text, text), public.cancel_payout(uuid), public.admin_process_payout(uuid, boolean, text, text), public.driver_wallet_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_payout(int, text, text), public.cancel_payout(uuid), public.admin_process_payout(uuid, boolean, text, text), public.driver_wallet_summary() TO authenticated;

-- ===========================================================================
-- 3. Training and certificates
-- ===========================================================================
CREATE TABLE IF NOT EXISTS public.training_modules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  title text NOT NULL,
  summary text NOT NULL DEFAULT '',
  video_url text CHECK (video_url IS NULL OR video_url ~ '^https://'),
  duration_min int NOT NULL DEFAULT 5,
  lesson jsonb NOT NULL DEFAULT '[]'::jsonb,      -- key points, shown before the quiz
  quiz jsonb NOT NULL DEFAULT '[]'::jsonb,        -- [{q, options[], answer}] - answers never leave the server
  pass_mark int NOT NULL DEFAULT 100 CHECK (pass_mark BETWEEN 50 AND 100),
  audience text NOT NULL DEFAULT 'all' CHECK (audience IN ('all', 'moto', 'car')),
  is_active boolean NOT NULL DEFAULT true,
  sort int NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.training_modules ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins manage training" ON public.training_modules;
CREATE POLICY "Admins manage training" ON public.training_modules FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE TABLE IF NOT EXISTS public.training_progress (
  driver_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  module_id uuid NOT NULL REFERENCES public.training_modules(id) ON DELETE CASCADE,
  attempts int NOT NULL DEFAULT 0,
  best_score int NOT NULL DEFAULT 0,
  certified_at timestamptz,
  certificate_no text UNIQUE,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (driver_id, module_id)
);
ALTER TABLE public.training_progress ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Own training progress" ON public.training_progress;
CREATE POLICY "Own training progress" ON public.training_progress FOR SELECT TO authenticated USING (driver_id = auth.uid() OR public.is_admin());

-- Modules without the answers, with the driver's own progress.
CREATE OR REPLACE FUNCTION public.training_catalog()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', m.id, 'slug', m.slug, 'title', m.title, 'summary', m.summary, 'video_url', m.video_url, 'duration_min', m.duration_min,
      'lesson', m.lesson, 'audience', m.audience, 'pass_mark', m.pass_mark,
      'questions', (SELECT coalesce(jsonb_agg(jsonb_build_object('q', q ->> 'q', 'options', q -> 'options')), '[]'::jsonb) FROM jsonb_array_elements(m.quiz) q),
      'attempts', coalesce(p.attempts, 0), 'best_score', coalesce(p.best_score, 0), 'certified_at', p.certified_at, 'certificate_no', p.certificate_no
    ) ORDER BY m.sort, m.title)
    FROM training_modules m LEFT JOIN training_progress p ON p.module_id = m.id AND p.driver_id = auth.uid()
    WHERE m.is_active), '[]'::jsonb);
END $$;

-- Grades the quiz on the server. 5 attempts a day per module.
CREATE OR REPLACE FUNCTION public.submit_training_quiz(p_module uuid, p_answers int[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m training_modules%ROWTYPE; n int; correct int := 0; score int; passed boolean; prog training_progress%ROWTYPE; i int;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO m FROM training_modules WHERE id = p_module AND is_active;
  IF m.id IS NULL THEN RAISE EXCEPTION 'MODULE_NOT_FOUND'; END IF;
  n := jsonb_array_length(m.quiz);
  IF n = 0 OR coalesce(array_length(p_answers, 1), 0) <> n THEN RAISE EXCEPTION 'ANSWER_EVERY_QUESTION'; END IF;
  SELECT * INTO prog FROM training_progress WHERE driver_id = auth.uid() AND module_id = p_module FOR UPDATE;
  IF prog.attempts >= 5 AND prog.updated_at > now() - interval '1 day' AND prog.certified_at IS NULL THEN RAISE EXCEPTION 'TRY_AGAIN_TOMORROW'; END IF;
  FOR i IN 1..n LOOP
    IF (m.quiz -> (i - 1) ->> 'answer')::int = p_answers[i] THEN correct := correct + 1; END IF;
  END LOOP;
  score := round(100.0 * correct / n);
  passed := score >= m.pass_mark;
  INSERT INTO training_progress (driver_id, module_id, attempts, best_score, certified_at, certificate_no, updated_at)
  VALUES (auth.uid(), p_module, 1, score, CASE WHEN passed THEN now() END,
          CASE WHEN passed THEN 'MBX-' || upper(substr(md5(auth.uid()::text || p_module::text), 1, 8)) END, now())
  ON CONFLICT (driver_id, module_id) DO UPDATE SET
    attempts = CASE WHEN training_progress.updated_at < now() - interval '1 day' THEN 1 ELSE training_progress.attempts + 1 END,
    best_score = greatest(training_progress.best_score, EXCLUDED.best_score),
    certified_at = coalesce(training_progress.certified_at, EXCLUDED.certified_at),
    certificate_no = coalesce(training_progress.certificate_no, EXCLUDED.certificate_no),
    updated_at = now();
  RETURN jsonb_build_object('score', score, 'correct', correct, 'total', n, 'passed', passed,
    -- which answers were wrong (not the right ones), so the driver can revise
    'wrong', (SELECT coalesce(jsonb_agg(g.k - 1), '[]'::jsonb) FROM generate_series(1, n) AS g(k) WHERE (m.quiz -> (g.k - 1) ->> 'answer')::int IS DISTINCT FROM p_answers[g.k]));
END $$;
REVOKE ALL ON FUNCTION public.training_catalog(), public.submit_training_quiz(uuid, int[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.training_catalog(), public.submit_training_quiz(uuid, int[]) TO authenticated;

INSERT INTO public.training_modules (slug, title, summary, duration_min, audience, sort, lesson, quiz) VALUES
('defensive-driving', 'Defensive driving in the city', 'Anticipate, keep your distance and stay calm in heavy traffic.', 6, 'all', 10,
 '["Keep at least two seconds behind the vehicle in front; more in rain.","Watch moto-taxis and pedestrians at junctions and roundabouts: assume they have not seen you.","Never use your phone while moving: the app reads requests aloud and the trip completes on its own at the drop-off.","Slow down at night and near markets and schools.","Tired? Go offline and rest. Fatigue causes as many crashes as alcohol."]',
 '[{"q":"In heavy rain, the safe gap to the vehicle in front is…","options":["Shorter, to keep traffic moving","The same as usual","Longer than two seconds"],"answer":2},{"q":"A request arrives while you are driving. What do you do?","options":["Read it on the phone at the next red light","Let the app read it aloud, or stop safely first","Accept it quickly with one hand"],"answer":1},{"q":"You feel very tired during a shift. The right choice is…","options":["Go offline and rest","Drink coffee and continue","Drive faster to finish sooner"],"answer":0}]'),
('passenger-safety', 'Passenger safety and the trip PIN', 'Start every trip the right way and handle problems safely.', 5, 'all', 20,
 '["Check the passenger''s name before they get in.","Ask for the 4-digit trip PIN: the trip cannot start without it. Never accept it by message from someone else.","Keep doors unlocked for the passenger to leave at any time; never refuse a stop in a safe place.","If a passenger threatens you, stop in a busy lit place, get out if you can, call 117 and press SOS.","Report incidents from Safety after the trip so the team can act."]',
 '[{"q":"A caller asks you to start the trip and texts you the PIN. You…","options":["Start the trip","Ask the passenger in the car for the PIN","Cancel without telling anyone"],"answer":1},{"q":"A passenger becomes aggressive. First…","options":["Argue to calm them down","Stop in a busy, lit place, get out if you can, call 117","Drive faster to the destination"],"answer":1},{"q":"Who can give you the trip PIN?","options":["The passenger in your vehicle","Anyone who booked","The MboaExpress support team"],"answer":0}]'),
('moto-safety', 'Moto-taxi safety', 'Helmets, loads and safe riding for moto drivers.', 5, 'moto', 30,
 '["Wear your helmet fastened and give the passenger a helmet: it is required by law and by MboaExpress.","One passenger only, with no heavy luggage that unbalances the moto.","Wear the high-visibility vest and keep your documents with you (licence A, insurance, registration, vehicle tax receipt).","Keep both hands on the handlebars and never ride against traffic.","Check brakes, lights and tyres every morning."]',
 '[{"q":"How many passengers may ride with you?","options":["One","Two if they are small","As many as fit"],"answer":0},{"q":"The passenger refuses the helmet. You…","options":["Ride anyway, carefully","Explain it is required and do not start without it","Give your own helmet and ride without one"],"answer":1},{"q":"Which document must a moto-taxi driver carry?","options":["Category A licence","A university card","Nothing if the app is on"],"answer":0}]'),
('five-star-service', 'Five-star service', 'Small habits that lift ratings and tips.', 4, 'all', 40,
 '["Greet the passenger by name and confirm the destination.","Keep the vehicle clean, fresh and at a comfortable temperature.","Follow the suggested route, or explain before taking another one.","Charge only the fare shown in the app. Never ask for more.","Message the passenger if you are delayed."]',
 '[{"q":"Traffic will make you 10 minutes late. You…","options":["Say nothing","Message the passenger with the delay","Cancel the trip"],"answer":1},{"q":"A passenger offers to pay more than the fare for a shorter route. You…","options":["Charge only the fare in the app","Accept the extra","Ask for even more"],"answer":0},{"q":"The best way to start a trip is…","options":["Greet by name and confirm the destination","Start driving immediately","Ask for a tip"],"answer":0}]'),
('after-an-accident', 'What to do after an accident', 'Protect people first, then record and report.', 6, 'all', 50,
 '["Stop, switch on hazard lights and make the area safe (triangle, vest).","If anyone is hurt, call 118 (fire brigade) or 117 (police) at once; do not move injured people unless there is danger.","Use Accident report in Safety: it records place, time, your insurance and vehicle, and makes a link to share with your insurer and the police.","Exchange names, phones, plates and insurers with the other driver; take photos of positions and damage.","Tell your insurer quickly (policies often set a few working days) and keep the police report reference."]',
 '[{"q":"Right after an accident, first…","options":["Take photos for your insurer","Make the area safe and check if anyone is hurt","Leave to avoid traffic"],"answer":1},{"q":"Someone is injured. You call…","options":["118 or 117","Your passenger''s family","No one until the police arrive"],"answer":0},{"q":"From the other driver you should note…","options":["Only the colour of the car","Name, phone, plate and insurer","Nothing: the app does it"],"answer":1}]'),
('passenger-privacy', 'Passenger privacy', 'Personal data under Law No. 2024/017.', 4, 'all', 60,
 '["Use passenger contact details only for the current trip.","Never share a passenger''s number, address or photo with anyone.","Do not keep screenshots of trips or passenger information.","Report a lost item through the app; never post it on social media.","Passengers can ask what data is held about them: send them to Settings › Privacy."]',
 '[{"q":"After the trip, the passenger''s phone number may be used to…","options":["Send them offers","Nothing: it is only for the trip","Add them on WhatsApp"],"answer":1},{"q":"You find a phone in your car. You…","options":["Post a photo online","Report it in the app and keep it safe","Keep it"],"answer":1},{"q":"Which law protects personal data in Cameroon?","options":["Law No. 2024/017","The highway code","There is none"],"answer":0}]')
ON CONFLICT (slug) DO NOTHING;

-- Quality score: each certificate earns a point in "Documents & training"
-- (up to 5, with the onboarding road-safety check).
CREATE OR REPLACE FUNCTION public.driver_quality()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  me uuid := auth.uid();
  avg_rating numeric; n_reviews int;
  n_completed int; driver_cancels int;
  verified boolean; valid_until date; training boolean; certs int; total_modules int; t_points int;
  incidents int;
  s_rating numeric; s_reliability numeric; s_compliance numeric; s_safety numeric; total int; tier text;
  tips jsonb := '[]'::jsonb;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  SELECT avg(rating), count(*) INTO avg_rating, n_reviews
    FROM (SELECT rating FROM ride_reviews WHERE driver_id = me ORDER BY created_at DESC LIMIT 50) r;
  SELECT count(*) FILTER (WHERE status = 'completed'),
         count(*) FILTER (WHERE status = 'cancelled' AND coalesce(cancellation_reason, '') ILIKE 'driver%')
    INTO n_completed, driver_cancels
    FROM ride_requests WHERE driver_id = me AND created_at > now() - interval '30 days';
  SELECT c.status = 'approved' AND (c.valid_until IS NULL OR c.valid_until >= current_date), c.valid_until
    INTO verified, valid_until
    FROM verification_cases c WHERE c.driver_id = me ORDER BY c.created_at DESC LIMIT 1;
  SELECT coalesce(bool_or(t.completed), false) INTO training FROM safety_trainings t WHERE t.provider_id = me;
  SELECT count(*) INTO certs FROM training_progress p JOIN training_modules m ON m.id = p.module_id WHERE p.driver_id = me AND p.certified_at IS NOT NULL AND m.is_active;
  SELECT count(*) INTO total_modules FROM training_modules WHERE is_active;
  -- Accidents a driver reports themselves do not lower the score: reporting is what we want.
  SELECT count(*) INTO incidents FROM incident_reports
    WHERE provider_id = me AND risk_level IN ('high', 'critical') AND created_at > now() - interval '90 days'
      AND NOT (category = 'accident' AND reporter_id = me);

  t_points := least(5, (CASE WHEN training THEN 1 ELSE 0 END) + certs);
  s_rating := round(40 * coalesce(avg_rating, 4.5) / 5, 1);
  s_reliability := round(25 * CASE WHEN n_completed + driver_cancels = 0 THEN 0.9 ELSE n_completed::numeric / (n_completed + driver_cancels) END, 1);
  s_compliance := (CASE WHEN coalesce(verified, false) THEN 15 ELSE 0 END) + t_points;
  s_safety := greatest(0, 15 - 5 * incidents);
  total := least(100, round(s_rating + s_reliability + s_compliance + s_safety))::int;
  tier := CASE WHEN total >= 85 THEN 'trusted' WHEN total >= 70 THEN 'active' WHEN total >= 50 THEN 'verified' ELSE 'restricted' END;

  IF coalesce(avg_rating, 5) < 4.6 THEN tips := tips || to_jsonb('Ratings below 4.6: greet by name, confirm the route, keep the car clean and cool.'::text); END IF;
  IF driver_cancels > 0 THEN tips := tips || to_jsonb(format('%s trip%s cancelled by you this month: accept only trips you can reach.', driver_cancels, CASE WHEN driver_cancels > 1 THEN 's' ELSE '' END)); END IF;
  IF NOT coalesce(verified, false) THEN tips := tips || to_jsonb('Finish your verification: it is worth 15 points.'::text); END IF;
  IF valid_until IS NOT NULL AND valid_until < current_date + 30 THEN tips := tips || to_jsonb(format('Your certificate ends on %s: renew your documents before then.', to_char(valid_until, 'DD/MM/YYYY'))); END IF;
  IF t_points < 5 THEN tips := tips || to_jsonb(format('Earn training certificates below: each one adds a point (%s/5 so far).', t_points)); END IF;
  IF incidents > 0 THEN tips := tips || to_jsonb('Serious incidents lower the score for 90 days.'::text); END IF;
  IF jsonb_array_length(tips) = 0 THEN tips := to_jsonb(ARRAY['Great work. Keep the same standard to stay Trusted.']); END IF;

  RETURN jsonb_build_object(
    'score', total, 'tier', tier, 'certificates', certs, 'modules', total_modules, 'training_points', t_points,
    'parts', jsonb_build_array(
      jsonb_build_object('key', 'rating', 'label', 'Passenger rating', 'points', s_rating, 'max', 40,
        'detail', CASE WHEN n_reviews = 0 THEN 'No reviews yet (counted as 4.5)' ELSE format('%s / 5 over %s review%s', round(avg_rating, 2), n_reviews, CASE WHEN n_reviews > 1 THEN 's' ELSE '' END) END),
      jsonb_build_object('key', 'reliability', 'label', 'Reliability', 'points', s_reliability, 'max', 25,
        'detail', format('%s completed, %s cancelled by you (30 days)', n_completed, driver_cancels)),
      jsonb_build_object('key', 'compliance', 'label', 'Documents & training', 'points', s_compliance, 'max', 20,
        'detail', concat_ws(' · ', CASE WHEN coalesce(verified, false) THEN 'verified (15)' ELSE 'not verified' END, format('training %s/5 (%s certificate%s)', t_points, certs, CASE WHEN certs = 1 THEN '' ELSE 's' END))),
      jsonb_build_object('key', 'safety', 'label', 'Safety', 'points', s_safety, 'max', 15,
        'detail', CASE WHEN incidents = 0 THEN 'No serious incidents (90 days)' ELSE format('%s serious incident%s (90 days)', incidents, CASE WHEN incidents > 1 THEN 's' ELSE '' END) END)),
    'tips', tips);
END $$;
REVOKE ALL ON FUNCTION public.driver_quality() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_quality() TO authenticated;

-- ===========================================================================
-- 4. Road accidents: report, share with the insurer and the police
-- ===========================================================================
CREATE TABLE IF NOT EXISTS public.insurers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  country_code text NOT NULL DEFAULT 'CM',
  aliases text[] NOT NULL DEFAULT '{}',
  claims_phone text,
  claims_email text CHECK (claims_email IS NULL OR claims_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  website text,
  verified_at timestamptz,          -- set when an admin confirmed the contacts with the insurer
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (country_code, name)
);
ALTER TABLE public.insurers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Read insurers" ON public.insurers;
CREATE POLICY "Read insurers" ON public.insurers FOR SELECT TO authenticated USING (is_active OR public.is_admin());
DROP POLICY IF EXISTS "Admins manage insurers" ON public.insurers;
CREATE POLICY "Admins manage insurers" ON public.insurers FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE TABLE IF NOT EXISTS public.accident_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  ride_id uuid REFERENCES public.ride_requests(id) ON DELETE SET NULL,
  incident_id uuid REFERENCES public.incident_reports(id) ON DELETE SET NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  lat double precision, lng double precision,
  location_text text CHECK (location_text IS NULL OR length(location_text) <= 300),
  injuries text NOT NULL DEFAULT 'unknown' CHECK (injuries IN ('none', 'minor', 'serious', 'unknown')),
  passenger_on_board boolean NOT NULL DEFAULT false,
  police_called boolean NOT NULL DEFAULT false,
  police_reference text CHECK (police_reference IS NULL OR length(police_reference) <= 100),
  other_party jsonb NOT NULL DEFAULT '{}'::jsonb,
  description text CHECK (description IS NULL OR length(description) <= 2000),
  driver_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  vehicle_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  insurance_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  share_token text NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
  share_expires_at timestamptz NOT NULL DEFAULT now() + interval '30 days',
  shares jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS accident_reports_driver_idx ON public.accident_reports (driver_id, created_at DESC);
ALTER TABLE public.accident_reports ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Own accident reports" ON public.accident_reports;
CREATE POLICY "Own accident reports" ON public.accident_reports FOR SELECT TO authenticated USING (driver_id = auth.uid() OR public.is_admin());

-- What the driver has on file: identity, vehicle, insurance (for the form).
CREATE OR REPLACE FUNCTION public.driver_accident_context()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid := auth.uid(); app record; doc record; veh record; ins insurers%ROWTYPE; prof record; ride record;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  SELECT full_name, phone, role, vehicle_plate, vehicle_type INTO prof FROM profiles WHERE id = me;
  IF prof.role NOT IN ('driver', 'owner') THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO app FROM driver_applications WHERE driver_id = me ORDER BY created_at DESC LIMIT 1;
  SELECT document_number, expiry_date INTO doc FROM provider_documents WHERE provider_id = me AND document_type = 'insurance' ORDER BY created_at DESC LIMIT 1;
  SELECT make, model, color, registration_number, year INTO veh FROM provider_vehicles WHERE provider_id = me ORDER BY created_at DESC LIMIT 1;
  IF app.insurance_provider IS NOT NULL THEN
    SELECT * INTO ins FROM insurers WHERE is_active AND (name ILIKE app.insurance_provider OR app.insurance_provider ILIKE ANY (aliases) OR app.insurance_provider ILIKE '%' || name || '%') ORDER BY verified_at DESC NULLS LAST LIMIT 1;
  END IF;
  SELECT id, pickup, destination, status INTO ride FROM ride_requests WHERE driver_id = me AND status IN ('accepted', 'arrived', 'in_progress') ORDER BY created_at DESC LIMIT 1;
  RETURN jsonb_build_object(
    'driver', jsonb_build_object('name', coalesce(app.full_name, prof.full_name), 'phone', coalesce(app.phone, prof.phone), 'licence', app.license_number),
    'vehicle', jsonb_build_object('plate', coalesce(veh.registration_number, app.license_plate, prof.vehicle_plate), 'make', veh.make,
                                  'model', coalesce(veh.model, app.vehicle_model), 'color', veh.color, 'type', coalesce(app.vehicle_type, prof.vehicle_type)),
    'insurance', jsonb_build_object('provider', app.insurance_provider, 'policy', doc.document_number, 'expiry', doc.expiry_date,
                                    'claims_phone', ins.claims_phone, 'claims_email', ins.claims_email, 'verified', ins.verified_at IS NOT NULL),
    'has_insurance', app.insurance_provider IS NOT NULL OR doc.document_number IS NOT NULL,
    'active_ride', CASE WHEN ride.id IS NULL THEN NULL ELSE jsonb_build_object('id', ride.id, 'pickup', ride.pickup, 'destination', ride.destination) END);
END $$;

CREATE OR REPLACE FUNCTION public.create_accident_report(p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid := auth.uid(); ctx jsonb; rid uuid; inc uuid; rep accident_reports%ROWTYPE; inj text := coalesce(p ->> 'injuries', 'unknown');
BEGIN
  ctx := public.driver_accident_context();
  IF inj NOT IN ('none', 'minor', 'serious', 'unknown') THEN inj := 'unknown'; END IF;
  rid := nullif(p ->> 'ride_id', '')::uuid;
  IF rid IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ride_requests WHERE id = rid AND driver_id = me) THEN rid := NULL; END IF;
  INSERT INTO incident_reports (provider_id, ride_id, reporter_id, category, description, risk_level, immediate_action)
  VALUES (me, rid, me, 'accident',
          left(format('Road accident%s. Injuries: %s. %s', CASE WHEN coalesce(p ->> 'location_text', '') <> '' THEN ' at ' || (p ->> 'location_text') ELSE '' END, inj, coalesce(p ->> 'description', '')), 2000),
          CASE inj WHEN 'serious' THEN 'critical' WHEN 'minor' THEN 'high' ELSE 'medium' END,
          CASE WHEN (p ->> 'police_called')::boolean THEN 'Police called by the driver' END)
  RETURNING id INTO inc;
  INSERT INTO accident_reports (driver_id, ride_id, incident_id, lat, lng, location_text, injuries, passenger_on_board, police_called, police_reference,
                                other_party, description, driver_snapshot, vehicle_snapshot, insurance_snapshot)
  VALUES (me, rid, inc, (p ->> 'lat')::double precision, (p ->> 'lng')::double precision, left(p ->> 'location_text', 300), inj,
          coalesce((p ->> 'passenger_on_board')::boolean, rid IS NOT NULL), coalesce((p ->> 'police_called')::boolean, false), left(p ->> 'police_reference', 100),
          jsonb_strip_nulls(jsonb_build_object('name', left(p -> 'other_party' ->> 'name', 100), 'phone', left(p -> 'other_party' ->> 'phone', 30),
            'plate', left(p -> 'other_party' ->> 'plate', 20), 'insurer', left(p -> 'other_party' ->> 'insurer', 100), 'policy', left(p -> 'other_party' ->> 'policy', 60))),
          left(p ->> 'description', 2000), ctx -> 'driver', ctx -> 'vehicle', ctx -> 'insurance')
  RETURNING * INTO rep;
  RETURN jsonb_build_object('id', rep.id, 'token', rep.share_token, 'expires_at', rep.share_expires_at);
END $$;

-- Keeps a trace of who the report was sent to (insurer, police, someone else).
CREATE OR REPLACE FUNCTION public.record_accident_share(p_id uuid, p_to text, p_channel text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE accident_reports SET shares = shares || jsonb_build_array(jsonb_build_object('to', left(p_to, 60), 'channel', left(p_channel, 20), 'at', now()))
  WHERE id = p_id AND driver_id = auth.uid();
$$;

CREATE OR REPLACE FUNCTION public.revoke_accident_share(p_id uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE accident_reports SET share_expires_at = now() WHERE id = p_id AND driver_id = auth.uid();
$$;

-- The shared page (no sign-in): what an insurer or a police officer needs.
CREATE OR REPLACE FUNCTION public.accident_report_public(p_token text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('reference', upper(substr(replace(a.id::text, '-', ''), 1, 10)), 'occurred_at', a.occurred_at,
    'lat', a.lat, 'lng', a.lng, 'location_text', a.location_text, 'injuries', a.injuries, 'passenger_on_board', a.passenger_on_board,
    'police_called', a.police_called, 'police_reference', a.police_reference, 'other_party', a.other_party, 'description', a.description,
    'driver', a.driver_snapshot, 'vehicle', a.vehicle_snapshot, 'insurance', a.insurance_snapshot - 'verified', 'expires_at', a.share_expires_at)
  FROM accident_reports a WHERE a.share_token = p_token AND a.share_expires_at > now() AND length(coalesce(p_token, '')) >= 24;
$$;

REVOKE ALL ON FUNCTION public.driver_accident_context(), public.create_accident_report(jsonb), public.record_accident_share(uuid, text, text), public.revoke_accident_share(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_accident_context(), public.create_accident_report(jsonb), public.record_accident_share(uuid, text, text), public.revoke_accident_share(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.accident_report_public(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.accident_report_public(text) TO anon, authenticated;

-- What the accident-share function needs to send the link (own report only).
CREATE OR REPLACE FUNCTION public.accident_share_info(p_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('token', share_token, 'expires_at', share_expires_at, 'occurred_at', occurred_at, 'location_text', location_text,
    'injuries', injuries, 'driver', driver_snapshot ->> 'name', 'plate', vehicle_snapshot ->> 'plate',
    'insurer', insurance_snapshot ->> 'provider', 'policy', insurance_snapshot ->> 'policy',
    'claims_phone', insurance_snapshot ->> 'claims_phone', 'claims_email', insurance_snapshot ->> 'claims_email')
  FROM accident_reports WHERE id = p_id AND driver_id = auth.uid() AND share_expires_at > now();
$$;
REVOKE ALL ON FUNCTION public.accident_share_info(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accident_share_info(uuid) TO authenticated;
