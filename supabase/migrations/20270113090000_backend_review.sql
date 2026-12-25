-- Backend review of 25 December 2026: money that could be lost or charged twice,
-- trip changes nobody should be able to make, and heavier foundations.
-- Safe to run twice.

-- ── 1. Payments ────────────────────────────────────────────────────────────
ALTER TABLE wallet_gifts ADD COLUMN IF NOT EXISTS pay_request_id uuid REFERENCES ride_pay_requests(id) ON DELETE SET NULL;
ALTER TABLE wallet_gifts ADD COLUMN IF NOT EXISTS claim_code text;
ALTER TABLE wallet_gifts ADD COLUMN IF NOT EXISTS claim_tries integer NOT NULL DEFAULT 0;
ALTER TABLE payment_attempts ADD COLUMN IF NOT EXISTS checked_at timestamptz;
UPDATE wallet_gifts g SET pay_request_id = r.id FROM ride_pay_requests r WHERE r.gift_id = g.id AND g.pay_request_id IS NULL;

CREATE OR REPLACE FUNCTION public.settle_payment(p_reference text, p_success boolean, p_amount integer DEFAULT NULL::integer, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE a payment_attempts%ROWTYPE; gid uuid; g wallet_gifts%ROWTYPE;
BEGIN
  SELECT * INTO a FROM payment_attempts WHERE reference = p_reference FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('reference', p_reference, 'changed', false, 'error', 'NOT_FOUND'); END IF;
  IF a.status = 'failed' AND p_success AND coalesce(a.failure_reason, '') <> 'AMOUNT_MISMATCH' AND (p_amount IS NULL OR p_amount = a.amount) THEN
    -- The operator first said no, then took the money: open it again and credit it.
    UPDATE wallet_transactions SET status = 'pending' WHERE reference = a.reference AND direction = 'credit' AND status = 'failed';
    UPDATE wallet_gifts SET status = 'awaiting_payment' WHERE payment_reference = a.reference AND status = 'failed';
  ELSIF a.status IN ('success', 'failed') THEN
    RETURN jsonb_build_object('reference', p_reference, 'changed', false, 'status', a.status);
  END IF;
  IF p_success AND p_amount IS NOT NULL AND p_amount <> a.amount THEN
    p_success := false;
    p_reason := 'AMOUNT_MISMATCH';
  END IF;
  UPDATE payment_attempts
  SET status = CASE WHEN p_success THEN 'success' ELSE 'failed' END,
      failure_reason = CASE WHEN p_success THEN NULL ELSE left(coalesce(p_reason, 'FAILED'), 200) END,
      updated_at = now()
  WHERE id = a.id;

  IF a.purpose = 'wallet_topup' THEN
    PERFORM wallet_confirm_topup(a.reference, p_success);
  ELSIF a.purpose = 'ride' AND p_success THEN
    IF EXISTS (SELECT 1 FROM ride_requests WHERE id = a.ride_id AND (payment_status = 'paid' OR (status <> 'cancelled' AND payment_method ~* '(cash|wallet)'))) THEN
      UPDATE profiles SET wallet_balance = coalesce(wallet_balance, 0) + a.amount WHERE id = a.user_id;
      INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description, ride_id)
      VALUES (a.user_id, 'credit', 'Refund', a.amount, 'completed', 'LATE-' || a.reference, 'Payment confirmed late: kept as a wallet top-up', a.ride_id);
    ELSE
      UPDATE ride_requests SET payment_status = 'paid' WHERE id = a.ride_id;
    END IF;
  ELSIF a.purpose = 'gift_topup' THEN
    SELECT id INTO gid FROM wallet_gifts WHERE payment_reference = a.reference;
    IF gid IS NOT NULL THEN
      SELECT * INTO g FROM wallet_gifts WHERE id = gid FOR UPDATE;
      IF p_success AND g.status = 'awaiting_payment' AND g.pay_request_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM ride_pay_requests WHERE id = g.pay_request_id AND status = 'pending') THEN
        -- Somebody else already paid this ride, or it was cancelled: the payer keeps their money.
        UPDATE profiles SET wallet_balance = coalesce(wallet_balance, 0) + g.amount WHERE id = g.sender_id;
        INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description)
        VALUES (g.sender_id, 'credit', 'Refund', g.amount, 'completed', 'GFR-' || upper(substr(replace(g.id::text, '-', ''), 1, 12)), 'This ride was already paid: back to your wallet');
        UPDATE wallet_gifts SET status = 'refunded' WHERE id = gid;
      ELSIF p_success THEN PERFORM public.deliver_gift(gid); ELSE UPDATE wallet_gifts SET status = 'failed' WHERE id = gid AND status = 'awaiting_payment'; END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object('reference', p_reference, 'changed', true, 'status', CASE WHEN p_success THEN 'success' ELSE 'failed' END);
END;
$function$;

CREATE OR REPLACE FUNCTION public.wallet_refund_ride(p_user uuid, p_ride uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE amt int; r ride_requests%ROWTYPE;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride FOR UPDATE;
  IF r.id IS NULL OR r.payment_status = 'refunded' THEN RETURN; END IF;
  -- Everything paid for this ride, less what already came back: wallet payments,
  -- and operator payments that were not already kept as credit (LATE-…).
  SELECT coalesce((SELECT sum(amount) FROM wallet_transactions WHERE user_id = p_user AND ride_id = p_ride AND status = 'completed' AND direction = 'debit' AND method <> 'No-show fee'), 0)
       + coalesce((SELECT sum(a.amount) FROM payment_attempts a WHERE a.ride_id = p_ride AND a.user_id = p_user AND a.purpose = 'ride' AND a.status = 'success'
                    AND NOT EXISTS (SELECT 1 FROM wallet_transactions w WHERE w.reference = 'LATE-' || a.reference)), 0)
       - coalesce((SELECT sum(amount) FROM wallet_transactions WHERE user_id = p_user AND ride_id = p_ride AND status = 'completed' AND direction = 'credit' AND method = 'Refund' AND coalesce(reference, '') NOT LIKE 'LATE-%'), 0)
    INTO amt;
  IF coalesce(amt, 0) <= 0 THEN RETURN; END IF;
  UPDATE ride_requests SET payment_status = 'refunded' WHERE id = p_ride;
  UPDATE profiles SET wallet_balance = wallet_balance + amt WHERE id = p_user;
  INSERT INTO wallet_transactions (user_id, direction, method, amount, status, description, ride_id)
  VALUES (p_user, 'credit', 'Refund', amt, 'completed', 'Ride cancelled: refund', p_ride);
END $function$;

CREATE OR REPLACE FUNCTION public.pay_ride_request(p_token text, p_from text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r ride_pay_requests%ROWTYPE; ph text; gid uuid; nm text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF p_from NOT IN ('wallet', 'payment') THEN RAISE EXCEPTION 'INVALID'; END IF;
  SELECT * INTO r FROM ride_pay_requests WHERE token = p_token FOR UPDATE;
  IF r.id IS NULL OR r.status = 'cancelled' OR (r.status = 'pending' AND r.expires_at < now()) THEN RAISE EXCEPTION 'CLOSED: this request is no longer open'; END IF;
  IF r.status <> 'pending' THEN RAISE EXCEPTION 'PAID: this ride is already paid'; END IF;
  IF r.requester_id = auth.uid() THEN RAISE EXCEPTION 'OWN: send this link to the person who pays'; END IF;
  IF EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'partner') THEN RAISE EXCEPTION 'BUSINESS: use a personal account to pay for a ride'; END IF;
  IF EXISTS (SELECT 1 FROM wallet_gifts WHERE pay_request_id = r.id AND status = 'awaiting_payment' AND payment_reference IS NOT NULL AND sender_id <> auth.uid() AND created_at > now() - interval '15 minutes') THEN
    RAISE EXCEPTION 'BEING_PAID: someone else is paying for this ride right now, look again in a few minutes';
  END IF;
  SELECT phone, split_part(full_name, ' ', 1) INTO ph, nm FROM profiles WHERE id = r.requester_id;
  ph := gift_checks(auth.uid(), ph, r.amount);
  IF p_from = 'wallet' THEN
    UPDATE profiles SET wallet_balance = wallet_balance - r.amount WHERE id = auth.uid() AND wallet_balance >= r.amount;
    IF NOT FOUND THEN RAISE EXCEPTION 'BALANCE: your wallet is too low, pay by card or top up'; END IF;
  END IF;
  INSERT INTO wallet_gifts (sender_id, recipient_phone, recipient_id, recipient_name, amount, message, funding, pay_request_id)
  VALUES (auth.uid(), ph, r.requester_id, nm, r.amount, left('Course ' || split_part(r.pickup, ',', 1) || ' → ' || split_part(r.destination, ',', 1), 140), p_from, r.id) RETURNING id INTO gid;
  UPDATE ride_pay_requests SET gift_id = gid WHERE id = r.id;
  IF p_from = 'wallet' THEN
    INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description)
    VALUES (auth.uid(), 'debit', 'MboaExpress Wallet', r.amount, 'completed', 'GFS-' || upper(substr(replace(gid::text, '-', ''), 1, 12)), left('Ride paid for ' || nm, 300));
    PERFORM deliver_gift(gid);
  END IF;
  RETURN jsonb_build_object('gift_id', gid, 'amount', r.amount, 'status', CASE WHEN p_from = 'wallet' THEN 'paid' ELSE 'awaiting_payment' END);
END $function$;

CREATE OR REPLACE FUNCTION public.ride_payment_done(p_gift uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r ride_pay_requests%ROWTYPE; en boolean; who text;
BEGIN
  UPDATE ride_pay_requests SET status = 'paid', paid_at = now(), gift_id = p_gift, payer_id = (SELECT sender_id FROM wallet_gifts WHERE id = p_gift)
   WHERE id = (SELECT pay_request_id FROM wallet_gifts WHERE id = p_gift) AND status = 'pending' RETURNING * INTO r;
  IF r.id IS NULL THEN RETURN; END IF;
  SELECT lower(coalesce(language, 'fr')) LIKE 'en%' INTO en FROM profiles WHERE id = r.requester_id;
  SELECT split_part(full_name, ' ', 1) INTO who FROM profiles WHERE id = r.payer_id;
  PERFORM push_notify(r.requester_id, CASE WHEN en THEN who || ' paid for your ride' ELSE who || ' a payé votre course' END,
    CASE WHEN en THEN 'Open to call your driver when you are ready.' ELSE 'Ouvrez pour appeler votre chauffeur quand vous êtes prêt.' END, '/?open=home', 'pay-' || left(r.id::text, 8), 1440);
END $function$;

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
    RAISE EXCEPTION 'EUROPE_CLOSED: adding wallet credit is not open yet for people in Europe' USING ERRCODE = '42501';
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

CREATE OR REPLACE FUNCTION public.wallet_pay(p_amount integer, p_description text DEFAULT NULL::text, p_ride_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_ride ride_requests%ROWTYPE;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF p_ride_id IS NULL THEN
    RAISE EXCEPTION 'RIDE_REQUIRED: wallet payments must reference a ride';
  END IF;

  SELECT * INTO v_ride FROM ride_requests WHERE id = p_ride_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'RIDE_NOT_FOUND'; END IF;
  IF v_ride.payment_status = 'paid' THEN RAISE EXCEPTION 'RIDE_ALREADY_PAID'; END IF;
  IF v_ride.status = 'cancelled' OR v_ride.payment_status = 'refunded' THEN RAISE EXCEPTION 'RIDE_NOT_PAYABLE: this ride was cancelled'; END IF;
  -- After the trip the cash is already in the driver's hand.
  IF v_ride.status = 'completed' AND v_ride.payment_method ILIKE 'cash%' THEN RAISE EXCEPTION 'RIDE_NOT_PAYABLE: this ride is paid in cash to the driver'; END IF;
  IF v_ride.fare IS NULL OR p_amount IS DISTINCT FROM v_ride.fare::integer THEN
    RAISE EXCEPTION 'AMOUNT_MISMATCH';
  END IF;

  -- The driver is credited from the wallet payment, so the ride must say so.
  UPDATE ride_requests SET payment_method = 'MboaExpress Wallet' WHERE id = p_ride_id AND payment_method NOT ILIKE '%wallet%';
  PERFORM public.wallet_charge_ride(v_user, p_ride_id, v_ride.fare::integer,
    coalesce(p_description, 'Ride payment'));

  RETURN jsonb_build_object('ride_id', p_ride_id, 'payment_status', 'paid');
END;
$function$;

-- Mobile money that never went through: the driver takes the cash and says so.
CREATE OR REPLACE FUNCTION public.take_cash_instead(p_ride uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r ride_requests%ROWTYPE;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND driver_id = auth.uid() FOR UPDATE;
  IF r.id IS NULL OR r.status <> 'completed' THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF r.payment_status IN ('paid', 'refunded') THEN RAISE EXCEPTION 'ALREADY_PAID: this ride is paid'; END IF;
  UPDATE ride_requests SET payment_method = 'Cash', payment_status = 'paid' WHERE id = r.id;
  UPDATE driver_earnings SET payment_method = 'Cash' WHERE ride_id = r.id;
  UPDATE driver_tax SET cash = true WHERE ride_id = r.id AND status = 'due';
  PERFORM collect_driver_tax(r.driver_id);
END $$;

-- One unpaid trip at a time: pay the last one before booking the next.
CREATE OR REPLACE FUNCTION public.my_unpaid_ride() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT id FROM ride_requests WHERE user_id = auth.uid() AND status = 'completed' AND payment_status IN ('pending', 'failed')
     AND payment_method NOT ILIKE 'cash%' AND coalesce(fare, 0) > 0 AND created_at > now() - interval '90 days'
   ORDER BY created_at DESC LIMIT 1;
$$;
CREATE OR REPLACE FUNCTION public.guard_unpaid_ride() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NEW.user_id = auth.uid() AND my_unpaid_ride() IS NOT NULL THEN RAISE EXCEPTION 'UNPAID_RIDE: pay for your last trip first'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_unpaid_ride ON ride_requests;
CREATE TRIGGER guard_unpaid_ride BEFORE INSERT ON ride_requests FOR EACH ROW EXECUTE FUNCTION guard_unpaid_ride();

-- Payments are followed to the end even with the app closed: every two minutes
-- the payment-sweep function asks the operator again, less and less often.
CREATE OR REPLACE FUNCTION public.payments_take(p_limit integer DEFAULT 25)
RETURNS TABLE (reference text, amount integer, provider text, provider_reference text, provider_data jsonb, status text)
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $$
  UPDATE payment_attempts t SET checked_at = now() WHERE t.id IN (
    SELECT x.id FROM payment_attempts x WHERE x.status = 'pending' AND x.provider IS NOT NULL AND x.provider_reference IS NOT NULL
       AND x.created_at BETWEEN now() - interval '3 days' AND now() - interval '2 minutes'
       AND (x.checked_at IS NULL OR x.checked_at < now() - least(interval '1 hour', (now() - x.created_at) / 4))
     ORDER BY x.checked_at NULLS FIRST LIMIT least(p_limit, 50) FOR UPDATE SKIP LOCKED)
  RETURNING t.reference, t.amount, t.provider, t.provider_reference, t.provider_data, t.status;
$$;
CREATE OR REPLACE FUNCTION public.payments_sweep() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r record; n int := 0;
BEGIN
  -- Never sent to an operator, or no answer after three days: closed. A late yes still opens it again.
  FOR r IN SELECT reference FROM payment_attempts WHERE (status = 'initiated' AND created_at < now() - interval '1 day') OR (status = 'pending' AND created_at < now() - interval '3 days') LIMIT 200 LOOP
    BEGIN PERFORM settle_payment(r.reference, false, NULL, 'NO_ANSWER'); n := n + 1;
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'payment %: %', r.reference, SQLERRM; END;
  END LOOP;
  IF EXISTS (SELECT 1 FROM payment_attempts WHERE status = 'pending' AND provider_reference IS NOT NULL AND created_at < now() - interval '2 minutes') THEN PERFORM call_function('payment-sweep'); END IF;
  RETURN n;
END $$;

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
    ('mboa-payments', '*/2 * * * *', 'SELECT public.payments_sweep()'),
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

-- ── 2. A gift to a number without an account ─────────────────────────────────
-- Anyone can type any number at sign-up, so the number alone is no proof. The
-- gift now opens with a 6-digit code, sent by SMS and shown to the sender.
CREATE OR REPLACE FUNCTION public.deliver_gift(p_gift uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE g wallet_gifts%ROWTYPE; rid uuid; sender text; code text; base text := rtrim(coalesce(public.errand_setting('app_url') #>> '{}', 'https://mboaexpress.cm'), '/');
  days int := coalesce(((SELECT value FROM app_settings WHERE key = 'gifts') ->> 'claim_days')::int, 90);
BEGIN
  SELECT * INTO g FROM wallet_gifts WHERE id = p_gift FOR UPDATE;
  IF g.status NOT IN ('awaiting_payment', 'waiting_signup') THEN RETURN g.status; END IF;
  SELECT split_part(full_name, ' ', 1) INTO sender FROM profiles WHERE id = g.sender_id;
  rid := coalesce(g.recipient_id, public.channel_user(g.recipient_phone));
  IF rid IS NOT NULL AND rid <> g.sender_id THEN
    UPDATE profiles SET wallet_balance = coalesce(wallet_balance, 0) + g.amount WHERE id = rid;
    INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description)
    VALUES (rid, 'credit', 'Gift', g.amount, 'completed', 'GFT-' || upper(substr(replace(g.id::text, '-', ''), 1, 12)),
            left('Gift from ' || coalesce(sender, 'a loved one') || coalesce(': ' || g.message, ''), 300));
    UPDATE wallet_gifts SET status = 'delivered', recipient_id = rid, delivered_at = now() WHERE id = g.id;
    INSERT INTO channel_outbox (channel, phone, body) VALUES ('sms', g.recipient_phone,
      format('MboaExpress: %s vous offre %s FCFA sur votre portefeuille MboaExpress.%s', coalesce(sender, 'Un proche'), g.amount, coalesce(' « ' || g.message || ' »', '')));
    RETURN 'delivered';
  END IF;
  code := lpad(((('x' || left(replace(gen_random_uuid()::text, '-', ''), 8))::bit(32)::bigint) % 1000000)::text, 6, '0');
  UPDATE wallet_gifts SET status = 'waiting_signup', claim_code = code, expires_at = now() + make_interval(days => days) WHERE id = g.id;
  INSERT INTO channel_outbox (channel, phone, body) VALUES ('sms', g.recipient_phone,
    format('MboaExpress: %s vous offre %s FCFA (courses, gaz, trajets...). Créez votre compte avec ce numéro pour les recevoir : %s. Code du cadeau : %s (valable %s jours).',
           coalesce(sender, 'Un proche'), g.amount, base, code, days));
  RETURN 'waiting_signup';
END $function$;

UPDATE wallet_gifts SET claim_code = lpad(((('x' || left(replace(gen_random_uuid()::text, '-', ''), 8))::bit(32)::bigint) % 1000000)::text, 6, '0') WHERE status = 'waiting_signup' AND claim_code IS NULL;
DROP TRIGGER IF EXISTS claim_waiting_gifts ON profiles;
CREATE OR REPLACE FUNCTION public.my_waiting_gifts() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT count(*)::int FROM wallet_gifts g JOIN profiles p ON p.id = auth.uid()
   WHERE g.status = 'waiting_signup' AND g.sender_id <> p.id AND coalesce(p.phone, '') <> '' AND g.recipient_phone = channel_phone(p.phone);
$$;
CREATE OR REPLACE FUNCTION public.claim_gift(p_code text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE g wallet_gifts%ROWTYPE; ph text; c text := regexp_replace(coalesce(p_code, ''), '\D', '', 'g');
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  SELECT channel_phone(phone) INTO ph FROM profiles WHERE id = auth.uid();
  -- Answers instead of raising: the count of wrong codes must stay written.
  SELECT * INTO g FROM wallet_gifts WHERE status = 'waiting_signup' AND recipient_phone = ph AND ph <> '' AND sender_id <> auth.uid() AND claim_code = c AND claim_tries < 10 LIMIT 1 FOR UPDATE;
  IF g.id IS NULL THEN
    UPDATE wallet_gifts SET claim_tries = claim_tries + 1 WHERE status = 'waiting_signup' AND recipient_phone = ph AND ph <> '';
    RETURN jsonb_build_object('ok', false);
  END IF;
  UPDATE wallet_gifts SET recipient_id = auth.uid(), claim_code = NULL WHERE id = g.id;
  PERFORM deliver_gift(g.id);
  RETURN jsonb_build_object('ok', true, 'amount', g.amount);
END $$;

-- ── 3. What a passenger or a driver may change on a trip ─────────────────────
CREATE OR REPLACE FUNCTION public.protect_ride_request()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE uid uuid := auth.uid(); free text[] := ARRAY['status', 'driver_id', 'driver_name', 'cancellation_reason', 'pickup_note', 'pickup_landmark', 'arrived_at', 'started_at', 'completed_at', 'completed_by', 'busy_pct'];
BEGIN
  IF NOT public.is_client_request() OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.user_id := uid;
    NEW.driver_id := NULL;
    NEW.status := 'searching';
    IF NEW.payment_status IS DISTINCT FROM 'pay_on_arrival' THEN
      NEW.payment_status := 'pending';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.fare IS DISTINCT FROM OLD.fare
     OR NEW.payment_status IS DISTINCT FROM OLD.payment_status
     OR NEW.payment_method IS DISTINCT FROM OLD.payment_method
     OR NEW.hourly_rate IS DISTINCT FROM OLD.hourly_rate
     OR NEW.quote_id IS DISTINCT FROM OLD.quote_id THEN
    RAISE EXCEPTION 'PROTECTED_FIELD: fare and payment fields are set by the server'
      USING ERRCODE = '42501';
  END IF;

  -- A driver may only assign themselves to an open ride, or step off their own.
  IF NEW.driver_id IS DISTINCT FROM OLD.driver_id
     AND NOT (OLD.driver_id IS NULL AND NEW.driver_id = uid)
     AND NOT (OLD.driver_id = uid AND NEW.driver_id IS NULL) THEN
    RAISE EXCEPTION 'PROTECTED_FIELD: cannot assign another driver' USING ERRCODE = '42501';
  END IF;

  -- What was agreed stays agreed: the route, the vehicle, the time and the hours
  -- change only through their own functions. Just after booking, the app adds the
  -- exact points once.
  IF OLD.status = 'searching' AND OLD.driver_id IS NULL AND OLD.pickup_lat IS NULL THEN
    free := free || ARRAY['pickup_lat', 'pickup_lng', 'destination_lat', 'destination_lng', 'luggage_count'];
  END IF;
  IF (to_jsonb(NEW) - free) IS DISTINCT FROM (to_jsonb(OLD) - free) THEN
    RAISE EXCEPTION 'PROTECTED_FIELD: a booked trip cannot be changed this way' USING ERRCODE = '42501';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.user_id = uid AND NEW.driver_id IS DISTINCT FROM uid THEN
      -- The passenger may only cancel, and only before the trip starts.
      IF NEW.status <> 'cancelled' THEN RAISE EXCEPTION 'PROTECTED_FIELD: passengers can only cancel a ride' USING ERRCODE = '42501'; END IF;
      IF OLD.status NOT IN ('searching', 'pending', 'accepted', 'arrived') THEN RAISE EXCEPTION 'RIDE_NOT_CANCELLABLE: this trip has started or is over' USING ERRCODE = '42501'; END IF;
    ELSIF (OLD.status, NEW.status) NOT IN (('searching', 'accepted'), ('accepted', 'arrived'), ('in_progress', 'completed')) THEN
      RAISE EXCEPTION 'PROTECTED_FIELD: a trip only moves forward' USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

-- A trip is a record of money and safety: it is cancelled, never erased.
DROP POLICY IF EXISTS "Users can delete own ride requests" ON ride_requests;

CREATE OR REPLACE FUNCTION public.one_job_at_a_time()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE o jsonb := to_jsonb(OLD); n jsonb := to_jsonb(NEW); who uuid; col text := CASE TG_TABLE_NAME WHEN 'parcel_shipments' THEN 'courier_id' ELSE 'driver_id' END;
BEGIN
  who := (n ->> col)::uuid;
  IF who IS NULL OR (o ->> col) IS NOT NULL OR who IS DISTINCT FROM auth.uid() OR public.is_admin() THEN RETURN NEW; END IF;
  -- Two offers accepted in the same second wait for each other here.
  PERFORM pg_advisory_xact_lock(hashtextextended('job:' || who::text, 0));
  IF TG_TABLE_NAME = 'ride_requests' THEN
    IF public.driver_papers_block(who) THEN RAISE EXCEPTION 'PAPERS: a transport paper is missing or out of date, open My file' USING ERRCODE = '42501'; END IF;
    IF (n ->> 'user_id')::uuid = who THEN RAISE EXCEPTION 'OWN_RIDE: you cannot drive your own booking'; END IF;
    IF (n ->> 'scheduled_time')::timestamptz > now() + interval '60 minutes' THEN RETURN NEW; END IF;
  END IF;
  IF public.courier_busy(who) THEN RAISE EXCEPTION 'BUSY: finish your current trip or delivery first'; END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.guard_client_fare()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE base text; floor_fare integer; rate integer; h integer; c text;
BEGIN
  IF NOT public.is_client_request() OR public.is_admin() THEN RETURN NEW; END IF;
  IF NEW.service_type IN ('airport', 'intercity') OR NEW.airport_id IS NOT NULL THEN
    RAISE EXCEPTION 'USE_QUOTE: airport and intercity trips are booked with book_special_trip' USING ERRCODE = '42501';
  END IF;
  base := CASE WHEN NEW.service_type LIKE 'private_driver%' THEN 'private_driver'
               WHEN NEW.service_type LIKE 'moto%' THEN 'moto'
               ELSE NEW.service_type END;
  SELECT min_fare INTO floor_fare FROM service_config WHERE service_type = base;
  IF floor_fare IS NOT NULL AND coalesce(NEW.fare, 0) < floor_fare THEN NEW.fare := floor_fare; END IF;
  -- Booked by the hour: our own hourly price, whatever the phone sent.
  IF NEW.booking_mode = 'hourly' THEN
    h := least(greatest(coalesce(NEW.approved_hours, NEW.requested_hours, 1), 1), 12);
    c := coalesce((SELECT country_code FROM profiles WHERE id = auth.uid()), 'CM');
    SELECT CASE WHEN NEW.vehicle_type ILIKE '%moto%' THEN hourly_rate_moto ELSE hourly_rate_car END INTO rate FROM countries WHERE code = c;
    NEW.requested_hours := h; NEW.approved_hours := h; NEW.hourly_rate := coalesce(nullif(rate, 0), NEW.hourly_rate);
    IF coalesce(rate, 0) > 0 THEN
      NEW.fare := greatest(coalesce(NEW.fare, 0), least(rate * 9, round(rate * h * (1 - CASE WHEN h >= 8 THEN 15 WHEN h >= 4 THEN 10 WHEN h >= 2 THEN 5 ELSE 0 END / 100.0)))::int);
    END IF;
  END IF;
  RETURN NEW;
END $function$;

-- ── 4. More hours on an hourly booking: asked, accepted and paid ─────────────
CREATE OR REPLACE FUNCTION public.request_extension(p_ride uuid, p_hours integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r ride_requests%ROWTYPE; extra int; en boolean;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND user_id = auth.uid() FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'RIDE_NOT_FOUND'; END IF;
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
END $$;

CREATE OR REPLACE FUNCTION public.answer_extension(p_id uuid, p_accept boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE x hourly_booking_extensions%ROWTYPE; r ride_requests%ROWTYPE; extra int := 0; en boolean;
BEGIN
  SELECT * INTO x FROM hourly_booking_extensions WHERE id = p_id AND driver_id = auth.uid() FOR UPDATE;
  IF x.id IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF x.status <> 'pending' THEN RAISE EXCEPTION 'ANSWERED: you already answered this request'; END IF;
  SELECT * INTO r FROM ride_requests WHERE id = x.ride_id FOR UPDATE;
  IF r.driver_id IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF p_accept THEN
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
END $$;
DROP POLICY IF EXISTS "Customers can request extensions" ON hourly_booking_extensions;
DROP POLICY IF EXISTS "Drivers can respond to extensions" ON hourly_booking_extensions;
DROP POLICY IF EXISTS "Customers can cancel extensions" ON hourly_booking_extensions;

-- ── 5. Shared seats ──────────────────────────────────────────────────────────
-- Seats are given back when a passenger cancels; when the owner cancels, every
-- passenger is told. Who booked is seen only by that passenger and the owner.
CREATE OR REPLACE FUNCTION public.owns_coride(p uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$ SELECT EXISTS (SELECT 1 FROM corides WHERE id = p AND owner_id = auth.uid()) $$;
DROP POLICY IF EXISTS "Authenticated can view coride bookings" ON coride_bookings;
DROP POLICY IF EXISTS "Passenger, owner or admin" ON coride_bookings;
CREATE POLICY "Passenger, owner or admin" ON coride_bookings FOR SELECT TO authenticated USING (passenger_id = auth.uid() OR owns_coride(coride_id) OR is_admin());
DROP POLICY IF EXISTS "Passengers can update bookings" ON coride_bookings;
DROP POLICY IF EXISTS "Passengers can delete bookings" ON coride_bookings;
DROP POLICY IF EXISTS "Owners can delete corides" ON corides;
CREATE OR REPLACE FUNCTION public.take_coride_seats()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE c corides%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NEW; END IF;
  SELECT * INTO c FROM corides WHERE id = NEW.coride_id FOR UPDATE;
  IF c.id IS NULL OR c.status <> 'open' OR c.departure_time < now() THEN RAISE EXCEPTION 'CORIDE_CLOSED: this co-ride is no longer open'; END IF;
  IF c.owner_id = NEW.passenger_id THEN RAISE EXCEPTION 'OWN: this is your own co-ride'; END IF;
  NEW.status := 'confirmed';
  IF NEW.seats_booked < 1 OR NEW.seats_booked > c.available_seats THEN RAISE EXCEPTION 'SEATS: not enough seats left'; END IF;
  NEW.passenger_name := coalesce((SELECT split_part(full_name, ' ', 1) FROM profiles WHERE id = NEW.passenger_id), 'Passenger');
  UPDATE corides SET available_seats = available_seats - NEW.seats_booked, status = CASE WHEN available_seats = NEW.seats_booked THEN 'full' ELSE status END WHERE id = c.id;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.cancel_coride_seat(p_booking uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE b coride_bookings%ROWTYPE; c corides%ROWTYPE; en boolean;
BEGIN
  SELECT * INTO b FROM coride_bookings WHERE id = p_booking AND passenger_id = auth.uid();
  IF b.id IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  -- The offer first, then the booking: the same order as when seats are taken.
  SELECT * INTO c FROM corides WHERE id = b.coride_id FOR UPDATE;
  UPDATE coride_bookings SET status = 'cancelled' WHERE id = b.id AND status = 'confirmed';
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE corides SET available_seats = least(total_seats, available_seats + b.seats_booked), status = CASE WHEN status = 'full' THEN 'open' ELSE status END WHERE id = c.id;
  en := user_is_english(c.owner_id);
  PERFORM push_notify(c.owner_id, CASE WHEN en THEN b.passenger_name || ' cancelled ' ELSE b.passenger_name || ' a annulé ' END || b.seats_booked || CASE WHEN en THEN ' seat(s)' ELSE ' place(s)' END,
    split_part(c.pickup, ',', 1) || ' → ' || split_part(c.destination, ',', 1), '/?open=home', 'cor-' || left(b.id::text, 8), 720);
END $$;
CREATE OR REPLACE FUNCTION public.guard_coride_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE taken int; b record; en boolean;
BEGIN
  IF auth.uid() IS DISTINCT FROM OLD.owner_id OR pg_trigger_depth() > 1 THEN RETURN NEW; END IF;
  SELECT coalesce(sum(seats_booked), 0) INTO taken FROM coride_bookings WHERE coride_id = OLD.id AND status = 'confirmed';
  NEW.owner_id := OLD.owner_id;
  IF OLD.status = 'cancelled' AND NEW.status <> 'cancelled' THEN RAISE EXCEPTION 'CANCELLED: create a new co-ride'; END IF;
  IF taken > 0 AND (NEW.pickup, NEW.destination, NEW.departure_time, NEW.price_per_seat) IS DISTINCT FROM (OLD.pickup, OLD.destination, OLD.departure_time, OLD.price_per_seat) THEN
    RAISE EXCEPTION 'BOOKED: passengers already booked this trip; cancel it to change it';
  END IF;
  IF NEW.available_seats < 0 OR NEW.available_seats > NEW.total_seats - taken THEN NEW.available_seats := greatest(0, NEW.total_seats - taken); END IF;
  IF NEW.status = 'cancelled' AND OLD.status <> 'cancelled' THEN
    FOR b IN UPDATE coride_bookings SET status = 'cancelled' WHERE coride_id = OLD.id AND status = 'confirmed' RETURNING * LOOP
      en := user_is_english(b.passenger_id);
      PERFORM push_notify(b.passenger_id, CASE WHEN en THEN 'Your co-ride was cancelled' ELSE 'Votre covoiturage est annulé' END,
        split_part(OLD.pickup, ',', 1) || ' → ' || split_part(OLD.destination, ',', 1) || CASE WHEN en THEN '. Choose another one in the app.' ELSE '. Choisissez-en un autre dans l’application.' END, '/?open=coride', 'cor-' || left(b.id::text, 8), 720);
    END LOOP;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_coride_change ON corides;
CREATE TRIGGER guard_coride_change BEFORE UPDATE ON corides FOR EACH ROW EXECUTE FUNCTION guard_coride_change();

-- ── 6. Records only MboaExpress writes ───────────────────────────────────────
DO $$ DECLARE p record; BEGIN
  FOR p IN SELECT tablename, policyname FROM pg_policies WHERE schemaname = 'public' AND cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL')
             AND tablename IN ('provider_requirements', 'provider_services', 'provider_audit_logs') LOOP
    EXECUTE format('DROP POLICY %I ON public.%I', p.policyname, p.tablename);
  END LOOP;
  FOR p IN SELECT unnest(ARRAY['provider_requirements', 'provider_services', 'provider_audit_logs']) AS tablename LOOP
    EXECUTE format('CREATE POLICY "Admins write" ON public.%I FOR INSERT TO authenticated WITH CHECK (is_admin())', p.tablename);
    IF p.tablename <> 'provider_audit_logs' THEN EXECUTE format('CREATE POLICY "Admins change" ON public.%I FOR UPDATE TO authenticated USING (is_admin()) WITH CHECK (is_admin())', p.tablename); END IF;
  END LOOP;
END $$;

-- ── 7. Closing an account, and trips that never started ──────────────────────
CREATE OR REPLACE FUNCTION public.anonymize_user(p_user uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE t text;
BEGIN
  UPDATE profiles SET full_name = 'Deleted user', phone = '', vehicle_type = NULL, vehicle_plate = NULL,
                      city = NULL, region = NULL, is_online = false
  WHERE id = p_user;

  DELETE FROM driver_photos WHERE driver_id = p_user;
  DELETE FROM driver_loyalty WHERE driver_id = p_user;
  DELETE FROM bus_runs WHERE driver_id = p_user;
  DELETE FROM bus_drivers WHERE driver_id = p_user;
  DELETE FROM owner_files WHERE owner_id = p_user;
  DELETE FROM ride_pay_requests WHERE requester_id = p_user;
  -- Data with no retention duty: deleted.
  FOREACH t IN ARRAY ARRAY['saved_places', 'user_locations', 'emergency_contacts',
                           'notification_preferences', 'user_languages', 'ride_quotes'] LOOP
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

CREATE OR REPLACE FUNCTION public.process_due_deletions(p_grace interval DEFAULT '7 days'::interval)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r record; n integer := 0;
BEGIN
  FOR r IN SELECT * FROM data_requests
           WHERE kind = 'deletion' AND status = 'pending' AND requested_at <= now() - p_grace
           FOR UPDATE SKIP LOCKED
  LOOP
    -- Money on its way or a trip under way: wait until it is over.
    CONTINUE WHEN EXISTS (SELECT 1 FROM driver_payouts WHERE driver_id = r.user_id AND status NOT IN ('paid', 'rejected', 'cancelled'))
               OR EXISTS (SELECT 1 FROM payment_attempts WHERE user_id = r.user_id AND status IN ('initiated', 'pending'))
               OR EXISTS (SELECT 1 FROM ride_requests WHERE (user_id = r.user_id OR driver_id = r.user_id) AND status IN ('accepted', 'arrived', 'in_progress'))
               OR courier_busy(r.user_id);
    PERFORM anonymize_user(r.user_id);
    UPDATE data_requests
    SET status = 'completed', completed_at = now(),
        follow_up = 'Ban the auth account and replace its email (Auth admin API); delete files in storage buckets driver-documents/ and profile-photos/' || r.user_id
          || coalesce((SELECT '. Wallet balance to give back: ' || wallet_balance FROM profiles WHERE id = r.user_id AND wallet_balance > 0), '')
    WHERE id = r.id;
    n := n + 1;
  END LOOP;
  RETURN n;
END;
$function$;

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

  -- Accepted half a day ago and never started: the passenger is refunded and both are free again.
  UPDATE ride_requests SET status = 'cancelled', cancellation_reason = 'The trip never started'
   WHERE status IN ('accepted', 'arrived') AND greatest(created_at, coalesce(scheduled_time, created_at), coalesce(arrived_at, created_at)) < now() - interval '12 hours';

  RETURN jsonb_build_object('drivers_offline', n_drivers, 'shops_closed', n_shops, 'shop_orders_refunded', n_vendor, 'errands_refunded', n_errands, 'rides_cancelled', n_rides);
END $function$;

-- ── 8. Foundations ───────────────────────────────────────────────────────────
-- A balance can never go below zero, whatever a function does.
ALTER TABLE profiles DROP CONSTRAINT IF EXISTS wallet_not_negative;
ALTER TABLE profiles ADD CONSTRAINT wallet_not_negative CHECK (wallet_balance >= 0) NOT VALID;
-- Visitors who are not signed in never write to a table directly.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public FROM anon;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public FROM authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLES FROM anon;
-- Links between tables get an index, so lists and deletions stay fast as we grow.
DO $$ DECLARE c record; BEGIN
  FOR c IN SELECT k.conrelid::regclass AS t, r.relname AS tn, a.attname AS col FROM pg_constraint k JOIN pg_class r ON r.oid = k.conrelid
             JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
            WHERE k.contype = 'f' AND k.connamespace = 'public'::regnamespace AND cardinality(k.conkey) = 1
              AND NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = k.conrelid AND i.indkey[0] = k.conkey[1]) LOOP
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %s (%I)', left('fk_' || c.tn || '_' || c.col, 60), c.t, c.col);
  END LOOP;
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['take_cash_instead(uuid)', 'my_unpaid_ride()', 'my_waiting_gifts()', 'claim_gift(text)', 'request_extension(uuid,integer)', 'answer_extension(uuid,boolean)', 'cancel_coride_seat(uuid)', 'owns_coride(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['payments_take(integer)', 'payments_sweep()', 'guard_unpaid_ride()', 'guard_coride_change()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
  GRANT EXECUTE ON FUNCTION public.payments_take(integer) TO service_role;
  PERFORM public.ensure_timers();
END $$;
