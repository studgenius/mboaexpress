-- Paying from Europe: wallet top-ups and gifts of credit stay closed for people
-- in Europe until a lawyer or the ACPR has answered (stored credit may be
-- electronic money there). Everything else is unchanged: rides, errands, shops,
-- spending a balance already held, and "Ask a relative to pay" for one ride.

INSERT INTO app_settings (key, value) VALUES ('europe_payments', '{"closed": true, "reference": null, "changed_at": null}') ON CONFLICT (key) DO NOTHING;

-- A European number, written +33…, 0033… or 33… (French overseas departments included).
CREATE OR REPLACE FUNCTION public.europe_phone(p text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $$
  SELECT CASE WHEN btrim(coalesce(p, '')) ~ '^(\+|00)' OR length(regexp_replace(coalesce(p, ''), '\D', '', 'g')) >= 11
    THEN regexp_replace(regexp_replace(p, '\D', '', 'g'), '^00', '') ~ '^(3[0-46-9]|35[1-9]|4[013-9]|42[013]|262|590|594|596)' ELSE false END;
$$;

-- In Europe: a European number (their own or the payer's), or a connection from
-- Europe with a number that is not from one of our countries. So a traveller from
-- Douala keeps the wallet in Paris. The country of the connection is only
-- compared here: it is never stored.
CREATE OR REPLACE FUNCTION public.europe_closed(p_phone text DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE h jsonb; seen text; me text; d text; ours boolean;
BEGIN
  IF NOT coalesce((SELECT (value ->> 'closed')::boolean FROM app_settings WHERE key = 'europe_payments'), true) THEN RETURN false; END IF;
  SELECT phone INTO me FROM profiles WHERE id = auth.uid();
  IF europe_phone(me) OR europe_phone(p_phone) THEN RETURN true; END IF;
  d := regexp_replace(regexp_replace(coalesce(me, ''), '\D', '', 'g'), '^00', '');
  ours := d ~ '^[26]\d{8}$' OR EXISTS (SELECT 1 FROM countries c WHERE length(regexp_replace(c.dial_code, '\D', '', 'g')) >= 3 AND d LIKE regexp_replace(c.dial_code, '\D', '', 'g') || '%');
  IF ours THEN RETURN false; END IF;
  h := nullif(current_setting('request.headers', true), '')::jsonb;
  -- Payments start in an Edge Function: it passes on the country it saw.
  seen := upper(coalesce(h ->> 'x-mbx-country', h ->> 'cf-ipcountry', ''));
  RETURN seen = ANY ('{AT,BE,BG,HR,CY,CZ,DK,EE,FI,FR,DE,GR,HU,IE,IT,LV,LT,LU,MT,NL,PL,PT,RO,SK,SI,ES,SE,IS,LI,NO,CH,GB,GP,MQ,GF,RE,YT,MF}'::text[]);
END $$;

-- For the screens: what to hide for the person signed in.
CREATE OR REPLACE FUNCTION public.my_money_limits() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT jsonb_build_object('europe_closed', auth.uid() IS NOT NULL AND europe_closed());
$$;

CREATE OR REPLACE FUNCTION public.admin_europe_payments() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT value FROM app_settings WHERE key = 'europe_payments');
END $$;

-- Opening needs the written answer; closing again never does.
CREATE OR REPLACE FUNCTION public.admin_set_europe_payments(p_closed boolean, p_reference text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE r text := left(btrim(coalesce(p_reference, '')), 200);
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF p_closed IS NULL THEN RAISE EXCEPTION 'INVALID'; END IF;
  IF NOT p_closed AND length(r) < 8 THEN RAISE EXCEPTION 'REFERENCE: write who gave the legal answer and its date'; END IF;
  UPDATE app_settings SET value = jsonb_build_object('closed', p_closed, 'reference', nullif(r, ''), 'changed_at', now()) WHERE key = 'europe_payments';
  PERFORM siem_log('admin_action', 'high', auth.uid(), CASE WHEN p_closed THEN 'Top-ups and gifts closed for Europe' ELSE 'Top-ups and gifts opened for Europe' END, jsonb_build_object('closed', p_closed, 'reference', nullif(r, '')), 'audit');
  RETURN admin_europe_payments();
END $$;

CREATE OR REPLACE FUNCTION public.send_wallet_gift(p_phone text, p_amount integer, p_name text DEFAULT NULL::text, p_message text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE ph text; gid uuid; st text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF public.europe_closed() THEN RAISE EXCEPTION 'EUROPE_CLOSED: adding wallet credit is not open yet for people in Europe' USING ERRCODE = '42501'; END IF;
  ph := public.gift_checks(auth.uid(), p_phone, p_amount);
  UPDATE profiles SET wallet_balance = wallet_balance - p_amount WHERE id = auth.uid() AND wallet_balance >= p_amount;
  IF NOT FOUND THEN RAISE EXCEPTION 'INSUFFICIENT_WALLET_BALANCE'; END IF;
  INSERT INTO wallet_gifts (sender_id, recipient_phone, recipient_name, amount, message, funding)
  VALUES (auth.uid(), ph, left(nullif(trim(coalesce(p_name, '')), ''), 80), p_amount, left(nullif(trim(coalesce(p_message, '')), ''), 140), 'wallet')
  RETURNING id INTO gid;
  INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description)
  VALUES (auth.uid(), 'debit', 'MboaExpress Wallet', p_amount, 'completed', 'GFS-' || upper(substr(replace(gid::text, '-', ''), 1, 12)),
          left('Gift to ' || coalesce(nullif(trim(p_name), ''), '••' || right(ph, 4)), 300));
  st := public.deliver_gift(gid);
  RETURN jsonb_build_object('id', gid, 'status', st);
END $function$;

CREATE OR REPLACE FUNCTION public.prepare_gift(p_phone text, p_amount integer, p_name text DEFAULT NULL::text, p_message text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE ph text; gid uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF public.europe_closed() THEN RAISE EXCEPTION 'EUROPE_CLOSED: adding wallet credit is not open yet for people in Europe' USING ERRCODE = '42501'; END IF;
  ph := public.gift_checks(auth.uid(), p_phone, p_amount);
  INSERT INTO wallet_gifts (sender_id, recipient_phone, recipient_name, amount, message, funding)
  VALUES (auth.uid(), ph, left(nullif(trim(coalesce(p_name, '')), ''), 80), p_amount, left(nullif(trim(coalesce(p_message, '')), ''), 140), 'payment')
  RETURNING id INTO gid;
  RETURN jsonb_build_object('id', gid, 'amount', p_amount);
END $function$;

CREATE OR REPLACE FUNCTION public.wallet_topup(p_amount integer, p_method text, p_reference text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid := auth.uid();
  v_demo boolean := coalesce(
    (SELECT (value)::text::boolean FROM app_settings WHERE key = 'demo_wallet_topups'), false);
  v_tx wallet_transactions%ROWTYPE;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF public.europe_closed() THEN RAISE EXCEPTION 'EUROPE_CLOSED: adding wallet credit is not open yet for people in Europe' USING ERRCODE = '42501'; END IF;
  IF p_amount IS NULL OR p_amount < 100 OR p_amount > 1000000 THEN RAISE EXCEPTION 'INVALID_AMOUNT'; END IF;
  IF coalesce(trim(p_method), '') = '' OR coalesce(trim(p_reference), '') = '' THEN
    RAISE EXCEPTION 'MISSING_FIELDS';
  END IF;

  INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description)
  VALUES (v_user, 'credit', left(p_method, 50), p_amount,
          CASE WHEN v_demo THEN 'completed' ELSE 'pending' END,
          left(p_reference, 100), CASE WHEN v_demo THEN 'Top-up (demo mode)' ELSE 'Top-up' END)
  RETURNING * INTO v_tx;

  IF v_demo THEN
    UPDATE profiles SET wallet_balance = wallet_balance + p_amount WHERE id = v_user;
  END IF;

  RETURN jsonb_build_object('id', v_tx.id, 'status', v_tx.status, 'reference', v_tx.reference);
END;
$function$;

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
  IF (p_purpose = 'wallet_topup' OR (p_purpose = 'gift_topup' AND NOT EXISTS (SELECT 1 FROM ride_pay_requests WHERE gift_id = p_gift_id))) AND public.europe_closed(p_phone) THEN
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
REVOKE ALL ON FUNCTION public.europe_phone(text), public.europe_closed(text), public.my_money_limits(), public.admin_europe_payments(), public.admin_set_europe_payments(boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.my_money_limits(), public.admin_europe_payments(), public.admin_set_europe_payments(boolean, text) TO authenticated;
