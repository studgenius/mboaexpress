-- When mobile money does not answer: the passenger pays the driver's own number, and the app says
-- which operator is down. MboaExpress never holds that money: like cash, only the commission is noted.
-- The ride keeps payment_method 'Cash · MTN MoMo' (or Orange Money): every rule for cash applies.

CREATE TABLE IF NOT EXISTS public.driver_pay_numbers (
  driver_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  operator text NOT NULL CHECK (operator IN ('mtn', 'orange')),
  phone text NOT NULL CHECK (phone ~ '^2376[0-9]{8}$'),
  holder text NOT NULL CHECK (length(holder) BETWEEN 3 AND 60),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (driver_id, operator)
);
CREATE INDEX IF NOT EXISTS driver_pay_numbers_phone ON public.driver_pay_numbers (phone);
CREATE TABLE IF NOT EXISTS public.direct_payments (
  ride_id uuid PRIMARY KEY REFERENCES public.ride_requests(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  driver_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  operator text NOT NULL CHECK (operator IN ('mtn', 'orange')),
  phone text NOT NULL,
  amount integer NOT NULL CHECK (amount > 0),
  ref text CHECK (length(ref) <= 40),
  state text NOT NULL DEFAULT 'sent' CHECK (state IN ('sent', 'received', 'refused', 'checking', 'not_paid')),
  refusals integer NOT NULL DEFAULT 0,
  sent_at timestamptz NOT NULL DEFAULT now(),
  reminded_at timestamptz,
  answered_at timestamptz,
  settled_by text CHECK (settled_by IN ('driver', 'time', 'team'))
);
CREATE INDEX IF NOT EXISTS direct_payments_open ON public.direct_payments (driver_id, sent_at) WHERE state IN ('sent', 'refused', 'checking');
CREATE INDEX IF NOT EXISTS direct_payments_user ON public.direct_payments (user_id, sent_at);
-- What the team says of each operator. 'auto': the app judges from the last payments.
CREATE TABLE IF NOT EXISTS public.pay_channels (
  operator text PRIMARY KEY CHECK (operator IN ('mtn', 'orange', 'card')),
  mode text NOT NULL DEFAULT 'auto' CHECK (mode IN ('auto', 'open', 'closed')),
  changed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pay_channels_by ON public.pay_channels (changed_by);
INSERT INTO public.pay_channels (operator) VALUES ('mtn'), ('orange'), ('card') ON CONFLICT DO NOTHING;
ALTER TABLE public.driver_pay_numbers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.direct_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pay_channels ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.driver_pay_numbers, public.direct_payments, public.pay_channels FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.driver_pay_numbers, public.direct_payments, public.pay_channels TO service_role;
GRANT SELECT ON public.driver_pay_numbers, public.direct_payments TO authenticated;
DROP POLICY IF EXISTS own_pay_numbers ON public.driver_pay_numbers;
CREATE POLICY own_pay_numbers ON public.driver_pay_numbers FOR SELECT TO authenticated USING (driver_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS own_direct_payments ON public.direct_payments;
CREATE POLICY own_direct_payments ON public.direct_payments FOR SELECT TO authenticated USING ((SELECT auth.uid()) IN (user_id, driver_id) OR (SELECT public.is_admin()));

-- Down when at least three different people met silence or a refusal of the service (not of their account)
-- in 30 minutes, and most payments did. Old failures leave the window, so the operator is tried again by itself.
CREATE OR REPLACE FUNCTION public.pay_channel_stats() RETURNS TABLE (operator text, mode text, tried int, failed int, people int, last_ok timestamptz, up boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s.*, CASE s.mode WHEN 'open' THEN true WHEN 'closed' THEN false ELSE NOT (s.people >= 3 AND s.failed * 10 >= s.tried * 6) END
  FROM (SELECT c.operator, c.mode, count(a.id)::int AS tried, count(a.id) FILTER (WHERE a.bad)::int AS failed, count(DISTINCT a.user_id) FILTER (WHERE a.bad)::int AS people,
      (SELECT max(o.updated_at) FROM payment_attempts o WHERE o.operator = c.operator AND o.status = 'success' AND o.provider IS DISTINCT FROM 'demo') AS last_ok
    FROM pay_channels c LEFT JOIN LATERAL (
      SELECT p.id, p.user_id, (p.status = 'failed' AND p.failure_reason IN ('NO_PROVIDER_AVAILABLE', 'NO_ANSWER')) OR (p.status IN ('initiated', 'pending') AND p.created_at < now() - interval '5 minutes') AS bad
      FROM payment_attempts p WHERE p.operator = c.operator AND p.created_at > now() - interval '30 minutes' AND p.provider IS DISTINCT FROM 'demo') a ON true
    GROUP BY c.operator, c.mode) s;
$$;
CREATE OR REPLACE FUNCTION public.pay_ways_down() RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN auth.uid() IS NULL THEN '{}'::text[] ELSE coalesce(array_agg(operator ORDER BY operator) FILTER (WHERE NOT up), '{}') END FROM pay_channel_stats();
$$;

-- The driver's own numbers. A change is told to the driver's phone at once, and is refused during a trip.
CREATE OR REPLACE FUNCTION public.save_pay_number(p_operator text, p_phone text, p_holder text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid := auth.uid(); n text; h text := btrim(regexp_replace(coalesce(p_holder, ''), '\s+', ' ', 'g')); op text := CASE p_operator WHEN 'mtn' THEN 'MTN MoMo' ELSE 'Orange Money' END; others int; old text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM profiles WHERE id = me AND role = 'driver') THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF p_operator IS NULL OR p_operator NOT IN ('mtn', 'orange') THEN RAISE EXCEPTION 'INVALID_OPERATOR'; END IF;
  IF EXISTS (SELECT 1 FROM ride_requests WHERE driver_id = me AND status IN ('arrived', 'in_progress')) THEN RAISE EXCEPTION 'IN_TRIP: finish your trip before changing this number'; END IF;
  SELECT phone INTO old FROM driver_pay_numbers WHERE driver_id = me AND operator = p_operator;
  IF coalesce(btrim(p_phone), '') = '' THEN
    DELETE FROM driver_pay_numbers WHERE driver_id = me AND operator = p_operator;
    IF NOT FOUND THEN RETURN; END IF;
  ELSE
    n := normalize_cm_phone(p_phone);
    IF length(h) NOT BETWEEN 3 AND 60 OR h !~ '^[[:alpha:]][[:alpha:] .''’-]+$' THEN RAISE EXCEPTION 'INVALID_NAME: write the name shown on the account, letters only'; END IF;
    INSERT INTO driver_pay_numbers (driver_id, operator, phone, holder) VALUES (me, p_operator, n, h)
      ON CONFLICT (driver_id, operator) DO UPDATE SET phone = excluded.phone, holder = excluded.holder, updated_at = now();
    SELECT count(DISTINCT driver_id) INTO others FROM driver_pay_numbers WHERE phone = n AND driver_id <> me;
    IF others > 0 THEN PERFORM siem_log('payment_anomaly', 'medium', me, 'The same payment number is used by several drivers', jsonb_build_object('drivers', others + 1), 'detector', 'pay-number-' || md5(n), 'Call the drivers and check who owns the number'); END IF;
  END IF;
  IF old IS NOT NULL AND old IS DISTINCT FROM n THEN
    PERFORM push_notify(me, CASE WHEN user_is_english(me) THEN 'Your ' || op || ' number changed' ELSE 'Votre numéro ' || op || ' a changé' END,
      CASE WHEN user_is_english(me) THEN 'Not you? Change your password and write to us.' ELSE 'Ce n’est pas vous ? Changez votre mot de passe et écrivez-nous.' END, '/?open=wallet', 'pay-number', 1440);
  END IF;
END $$;

-- The ways to pay one ride, for its passenger. Read during the trip, so that they are on the phone if the network drops.
CREATE OR REPLACE FUNCTION public.ride_pay_ways(p_ride uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests%ROWTYPE;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND user_id = auth.uid();
  IF r.id IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object('down', to_jsonb(pay_ways_down()),
    'numbers', CASE WHEN r.payment_status IN ('pay_on_arrival', 'pending', 'failed') AND (r.status = 'in_progress' OR (r.status = 'completed' AND r.completed_at > now() - interval '7 days'))
        AND (SELECT count(*) FROM direct_payments WHERE user_id = r.user_id AND state IN ('checking', 'not_paid') AND ride_id <> r.id AND sent_at > now() - interval '30 days') < 2
      THEN coalesce((SELECT jsonb_agg(jsonb_build_object('operator', operator, 'phone', phone, 'holder', holder) ORDER BY operator) FROM driver_pay_numbers WHERE driver_id = r.driver_id), '[]') ELSE '[]' END,
    'direct', (SELECT jsonb_build_object('state', state, 'operator', operator, 'refusals', refusals, 'sent_at', sent_at) FROM direct_payments WHERE ride_id = r.id));
END $$;

-- "I have sent it". The driver checks and answers.
CREATE OR REPLACE FUNCTION public.paid_driver_direct(p_ride uuid, p_operator text, p_ref text DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests%ROWTYPE; d direct_payments%ROWTYPE; w jsonb; nb jsonb; code text := nullif(left(regexp_replace(upper(coalesce(p_ref, '')), '[^A-Z0-9.-]', '', 'g'), 40), ''); op text; who text; en boolean;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND user_id = auth.uid() FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF r.status <> 'completed' THEN RAISE EXCEPTION 'NOT_NOW: pay your driver when you have arrived'; END IF;
  IF r.payment_status = 'paid' THEN RETURN; END IF;
  SELECT * INTO d FROM direct_payments WHERE ride_id = r.id FOR UPDATE;
  IF d.state = 'sent' THEN RETURN; END IF;
  IF d.state IN ('checking', 'not_paid') THEN RAISE EXCEPTION 'CHECKING: our team is checking this payment'; END IF;
  w := ride_pay_ways(p_ride);
  SELECT x INTO nb FROM jsonb_array_elements(w -> 'numbers') x WHERE x ->> 'operator' = p_operator;
  IF nb IS NULL THEN RAISE EXCEPTION 'NO_NUMBER: your driver cannot be paid on this number, choose another way'; END IF;
  op := CASE p_operator WHEN 'mtn' THEN 'MTN MoMo' ELSE 'Orange Money' END;
  INSERT INTO direct_payments (ride_id, user_id, driver_id, operator, phone, amount, ref) VALUES (r.id, r.user_id, r.driver_id, p_operator, nb ->> 'phone', r.fare::int, code)
    ON CONFLICT (ride_id) DO UPDATE SET operator = excluded.operator, phone = excluded.phone, ref = coalesce(excluded.ref, direct_payments.ref), state = 'sent', sent_at = now(), reminded_at = NULL, answered_at = NULL;
  -- The driver holds this money, as with cash: first the tax line, so that the commission counts it.
  UPDATE driver_tax SET cash = true WHERE ride_id = r.id AND status = 'due';
  UPDATE driver_earnings SET payment_method = 'Cash · ' || op WHERE ride_id = r.id;
  UPDATE ride_requests SET payment_method = 'Cash · ' || op, payment_status = 'pay_on_arrival' WHERE id = r.id;
  en := user_is_english(r.driver_id);
  SELECT coalesce(nullif(split_part(full_name, ' ', 1), ''), CASE WHEN en THEN 'Your passenger' ELSE 'Votre passager' END) INTO who FROM profiles WHERE id = r.user_id;
  PERFORM push_notify(r.driver_id, CASE WHEN en THEN r.fare::int || ' FCFA sent to your ' || op ELSE r.fare::int || ' FCFA envoyés sur votre ' || op END,
    CASE WHEN en THEN who || ' says it is sent. Check your balance, then answer.' ELSE who || ' dit avoir payé. Vérifiez votre solde, puis répondez.' END, '/?open=home', 'direct-' || left(r.id::text, 8), 120);
  BEGIN PERFORM call_function('push-send'); EXCEPTION WHEN OTHERS THEN NULL; END;
END $$;

CREATE OR REPLACE FUNCTION public.answer_direct_payment(p_ride uuid, p_received boolean) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d direct_payments%ROWTYPE; s text; en boolean;
BEGIN
  PERFORM 1 FROM ride_requests WHERE id = p_ride AND driver_id = auth.uid() FOR UPDATE;
  SELECT * INTO d FROM direct_payments WHERE ride_id = p_ride AND driver_id = auth.uid() FOR UPDATE;
  IF d.ride_id IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF p_received IS NULL THEN RAISE EXCEPTION 'INVALID_ANSWER'; END IF;
  IF d.state IN ('received', 'not_paid') THEN RETURN d.state; END IF;
  IF p_received THEN
    UPDATE direct_payments SET state = 'received', answered_at = now(), settled_by = 'driver' WHERE ride_id = p_ride;
    UPDATE ride_requests SET payment_status = 'paid' WHERE id = p_ride;
    RETURN 'received';
  END IF;
  IF d.state <> 'sent' THEN RETURN d.state; END IF;
  -- Twice "not received": a person looks at it.
  s := CASE WHEN d.refusals >= 1 THEN 'checking' ELSE 'refused' END;
  UPDATE direct_payments SET state = s, refusals = refusals + 1, answered_at = now() WHERE ride_id = p_ride;
  en := user_is_english(d.user_id);
  PERFORM push_notify(d.user_id, CASE WHEN en THEN 'Your driver has not received it' ELSE 'Votre chauffeur n’a pas reçu l’argent' END,
    CASE WHEN s = 'checking' THEN CASE WHEN en THEN 'Our team is checking. Keep the SMS from your operator.' ELSE 'Notre équipe vérifie. Gardez le SMS de votre opérateur.' END
      ELSE CASE WHEN en THEN 'Check the number and the name, or pay in cash.' ELSE 'Vérifiez le numéro et le nom, ou payez en espèces.' END END, '/?open=home', 'direct-' || left(p_ride::text, 8), 1440);
  BEGIN PERFORM call_function('push-send'); EXCEPTION WHEN OTHERS THEN NULL; END;
  RETURN s;
END $$;

-- Cash confirmed by the driver, or paid another way: the question is closed.
CREATE OR REPLACE FUNCTION public.close_direct_payment() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE direct_payments SET state = 'received', answered_at = now(), settled_by = coalesce(settled_by, 'driver') WHERE ride_id = NEW.id AND state IN ('sent', 'refused', 'checking');
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS close_direct_payment ON public.ride_requests;
CREATE TRIGGER close_direct_payment AFTER UPDATE OF payment_status ON public.ride_requests FOR EACH ROW WHEN (NEW.payment_status = 'paid' AND OLD.payment_status IS DISTINCT FROM 'paid') EXECUTE FUNCTION public.close_direct_payment();

-- One reminder after 10 minutes. A driver who says nothing for 24 hours has received it.
CREATE OR REPLACE FUNCTION public.direct_pay_sweep() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d record; n int := 0;
BEGIN
  FOR d IN SELECT * FROM direct_payments WHERE state = 'sent' AND ((reminded_at IS NULL AND sent_at < now() - interval '10 minutes') OR sent_at < now() - interval '24 hours') LIMIT 200 LOOP
    BEGIN
      IF d.sent_at < now() - interval '24 hours' THEN
        UPDATE direct_payments SET state = 'received', answered_at = now(), settled_by = 'time' WHERE ride_id = d.ride_id AND state = 'sent';
        UPDATE ride_requests SET payment_status = 'paid' WHERE id = d.ride_id AND payment_status <> 'paid';
      ELSE
        UPDATE direct_payments SET reminded_at = now() WHERE ride_id = d.ride_id;
        PERFORM push_notify(d.driver_id, CASE WHEN user_is_english(d.driver_id) THEN 'Did you receive ' || d.amount || ' FCFA?' ELSE 'Avez-vous reçu ' || d.amount || ' FCFA ?' END,
          CASE WHEN user_is_english(d.driver_id) THEN 'Without an answer in 24 hours, the trip counts as paid.' ELSE 'Sans réponse sous 24 heures, la course compte comme payée.' END, '/?open=home', 'direct-' || left(d.ride_id::text, 8), 720);
      END IF;
      n := n + 1;
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'direct payment %: %', d.ride_id, SQLERRM; END;
  END LOOP;
  RETURN n;
END $$;

-- The team: operators, and payments the two sides do not agree on.
CREATE OR REPLACE FUNCTION public.admin_pay_ways() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'channels', (SELECT jsonb_agg(to_jsonb(s) ORDER BY operator DESC) FROM pay_channel_stats() s),
    'ready', (SELECT count(DISTINCT driver_id) FROM driver_pay_numbers), 'drivers', (SELECT count(*) FROM profiles WHERE role = 'driver'),
    'count_30', (SELECT count(*) FROM direct_payments WHERE state = 'received' AND sent_at > now() - interval '30 days'),
    'sum_30', (SELECT coalesce(sum(amount), 0) FROM direct_payments WHERE state = 'received' AND sent_at > now() - interval '30 days'),
    'checks', coalesce((SELECT jsonb_agg(jsonb_build_object('ride', d.ride_id, 'operator', d.operator, 'phone', d.phone, 'amount', d.amount, 'ref', d.ref, 'sent_at', d.sent_at,
        'passenger', u.full_name, 'passenger_phone', u.phone, 'driver', v.full_name, 'driver_phone', v.phone) ORDER BY d.sent_at)
      FROM direct_payments d LEFT JOIN profiles u ON u.id = d.user_id LEFT JOIN profiles v ON v.id = d.driver_id WHERE d.state = 'checking'), '[]'));
END $$;
CREATE OR REPLACE FUNCTION public.admin_set_channel(p_operator text, p_mode text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  UPDATE pay_channels SET mode = p_mode, changed_by = auth.uid(), changed_at = now() WHERE operator = p_operator;
  IF NOT FOUND THEN RAISE EXCEPTION 'INVALID_OPERATOR'; END IF;
  PERFORM siem_log('admin_action', 'medium', auth.uid(), 'Way to pay set by the team', jsonb_build_object('operator', p_operator, 'mode', p_mode), 'audit');
END $$;
CREATE OR REPLACE FUNCTION public.admin_settle_direct(p_ride uuid, p_received boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d direct_payments%ROWTYPE; who uuid; en boolean;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO d FROM direct_payments WHERE ride_id = p_ride AND state = 'checking' FOR UPDATE;
  IF d.ride_id IS NULL OR p_received IS NULL THEN RAISE EXCEPTION 'NOT_NOW: this payment is already settled'; END IF;
  UPDATE direct_payments SET state = CASE WHEN p_received THEN 'received' ELSE 'not_paid' END, answered_at = now(), settled_by = 'team' WHERE ride_id = p_ride;
  IF p_received THEN UPDATE ride_requests SET payment_status = 'paid' WHERE id = p_ride AND payment_status <> 'paid';
  -- Never paid: the driver owes no commission on it.
  ELSE UPDATE cash_dues SET forgiven_at = now() WHERE job_kind = 'ride' AND job_id = p_ride AND collected < amount AND forgiven_at IS NULL; END IF;
  FOREACH who IN ARRAY ARRAY[d.user_id, d.driver_id] LOOP
    en := user_is_english(who);
    PERFORM push_notify(who, CASE WHEN en THEN 'Payment checked' ELSE 'Paiement vérifié' END, CASE WHEN p_received THEN CASE WHEN en THEN 'The trip is marked as paid.' ELSE 'La course est notée comme payée.' END
      ELSE CASE WHEN en THEN 'The payment did not arrive. Our team will contact you.' ELSE 'Le paiement n’est pas arrivé. Notre équipe vous contacte.' END END, '/?open=home', 'direct-' || left(p_ride::text, 8), 1440);
  END LOOP;
  PERFORM siem_log('admin_action', 'low', auth.uid(), 'Payment to a driver settled by the team', jsonb_build_object('ride', p_ride, 'received', p_received), 'audit');
END $$;

REVOKE ALL ON FUNCTION public.pay_channel_stats(), public.pay_ways_down(), public.save_pay_number(text, text, text), public.ride_pay_ways(uuid), public.paid_driver_direct(uuid, text, text), public.answer_direct_payment(uuid, boolean),
  public.close_direct_payment(), public.direct_pay_sweep(), public.admin_pay_ways(), public.admin_set_channel(text, text), public.admin_settle_direct(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pay_ways_down(), public.save_pay_number(text, text, text), public.ride_pay_ways(uuid), public.paid_driver_direct(uuid, text, text), public.answer_direct_payment(uuid, boolean),
  public.admin_pay_ways(), public.admin_set_channel(text, text), public.admin_settle_direct(uuid, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pay_channel_stats(), public.direct_pay_sweep() TO service_role;

CREATE OR REPLACE FUNCTION public.start_payment(p_purpose text, p_operator text, p_phone text, p_amount integer DEFAULT NULL::integer, p_ride_id uuid DEFAULT NULL::uuid, p_gift_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_phone text;
  v_ref text := 'MBX' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 17));
  v_amount integer;
  v_ride ride_requests%ROWTYPE;
  v_gift wallet_gifts%ROWTYPE;
  v_demo boolean := coalesce((SELECT (value)::text::boolean FROM app_settings WHERE key = 'demo_wallet_topups'), false);
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF p_operator NOT IN ('mtn', 'orange', 'card') THEN RAISE EXCEPTION 'INVALID_OPERATOR'; END IF;
  IF (SELECT mode FROM pay_channels WHERE operator = p_operator) = 'closed' THEN RAISE EXCEPTION 'CHANNEL_DOWN: this way to pay is not working at the moment, choose another one'; END IF;
  -- MTN and Orange collect CFA francs only.
  IF p_operator <> 'card' AND public.home_currency_code() <> 'XAF' THEN RAISE EXCEPTION 'INVALID_OPERATOR'; END IF;
  -- Card payers may be abroad: any number; mobile money needs a Cameroonian number.
  IF p_operator = 'card' THEN
    BEGIN v_phone := normalize_cm_phone(p_phone); EXCEPTION WHEN raise_exception THEN v_phone := left(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 20); END;
  ELSE
    v_phone := normalize_cm_phone(p_phone);
  END IF;

  -- Credit is closed for people in Europe; paying one ride for a relative is not.
  IF (p_purpose = 'wallet_topup' OR (p_purpose = 'gift_topup' AND NOT EXISTS (SELECT 1 FROM wallet_gifts WHERE id = p_gift_id AND pay_request_id IS NOT NULL))) AND public.europe_closed(p_phone) THEN
    RAISE EXCEPTION 'EUROPE_CLOSED: adding wallet credit is not open yet for people in Europe and the United States' USING ERRCODE = '42501';
  END IF;

  IF p_purpose = 'wallet_topup' THEN
    IF p_amount IS NULL OR p_amount < 100 OR p_amount > 1000000 THEN RAISE EXCEPTION 'INVALID_AMOUNT'; END IF;
    v_amount := p_amount;
    INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description)
    VALUES (v_user, 'credit', CASE p_operator WHEN 'mtn' THEN 'MTN MoMo' WHEN 'card' THEN 'Card' ELSE 'Orange Money' END,
            v_amount, CASE WHEN v_demo THEN 'completed' ELSE 'pending' END, v_ref,
            CASE WHEN v_demo THEN 'Top-up (demo mode)' ELSE 'Top-up' END);
    IF v_demo THEN
      UPDATE profiles SET wallet_balance = wallet_balance + v_amount WHERE id = v_user;
    END IF;
  ELSIF p_purpose = 'ride' THEN
    SELECT * INTO v_ride FROM ride_requests WHERE id = p_ride_id AND user_id = v_user FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'RIDE_NOT_FOUND'; END IF;
    IF v_ride.payment_status <> 'pending' THEN RAISE EXCEPTION 'RIDE_NOT_PAYABLE'; END IF;
    IF v_ride.status = 'cancelled' THEN RAISE EXCEPTION 'RIDE_NOT_PAYABLE'; END IF;
    v_amount := v_ride.fare::integer;
    IF v_amount IS NULL OR v_amount <= 0 THEN RAISE EXCEPTION 'RIDE_NOT_PAYABLE'; END IF;
    v_demo := false; -- ride payments always go through a provider
  ELSIF p_purpose = 'gift_topup' THEN
    SELECT * INTO v_gift FROM wallet_gifts WHERE id = p_gift_id AND sender_id = v_user FOR UPDATE;
    IF v_gift.id IS NULL OR v_gift.funding <> 'payment' OR v_gift.status <> 'awaiting_payment' OR v_gift.payment_reference IS NOT NULL THEN RAISE EXCEPTION 'GIFT_NOT_PAYABLE'; END IF;
    v_amount := v_gift.amount;
    UPDATE wallet_gifts SET payment_reference = v_ref WHERE id = v_gift.id;
  ELSE
    RAISE EXCEPTION 'INVALID_PURPOSE';
  END IF;

  INSERT INTO payment_attempts (reference, user_id, purpose, ride_id, amount, operator, phone, status, provider)
  VALUES (v_ref, v_user, p_purpose, CASE WHEN p_purpose = 'ride' THEN p_ride_id END, v_amount,
          p_operator, coalesce(nullif(v_phone, ''), '0'), CASE WHEN v_demo THEN 'success' ELSE 'initiated' END,
          CASE WHEN v_demo THEN 'demo' END);
  IF p_purpose = 'gift_topup' AND v_demo THEN PERFORM public.deliver_gift(v_gift.id); END IF;

  RETURN jsonb_build_object('reference', v_ref, 'amount', v_amount, 'currency', public.home_currency_code(), 'phone', v_phone, 'demo', v_demo);
END;
$function$;

CREATE OR REPLACE FUNCTION public.guard_cash_after_no_shows()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Once the trip is over, any way to pay the driver is good.
  IF NEW.status <> 'completed' AND NEW.payment_method ILIKE 'cash%' AND NEW.booking_channel = 'app' AND NEW.user_id IS NOT NULL AND cash_blocked_until(NEW.user_id) IS NOT NULL THEN
    RAISE EXCEPTION 'PREPAY_ONLY: after several missed rides, pay in advance with your wallet or a card';
  END IF;
  RETURN NEW;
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
      ('saved_places', 'user_id', 'saved_places'), ('wallet_transactions', 'user_id', 'wallet_transactions'), ('payment_attempts', 'user_id', 'payment_attempts'), ('direct_payments', 'user_id', 'paid_to_drivers'), ('direct_payments', 'driver_id', 'paid_to_me'), ('driver_pay_numbers', 'driver_id', 'my_payment_numbers'),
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

-- A closed account leaves no payment number behind.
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
  DELETE FROM driver_loyalty WHERE driver_id = p_user; DELETE FROM passenger_points WHERE user_id = p_user;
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

