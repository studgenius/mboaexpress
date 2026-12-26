-- 1. Wallet credit closed for people in the United States too.
-- 2. Security review of 26 December 2026: what a signed-in user, a visitor and a
--    stolen admin password could still do. See docs/SECURITY.md.
-- Safe to run twice.

-- ===== 1. United States =====================================================
INSERT INTO app_settings (key, value) VALUES ('us_payments', '{"closed": true, "reference": null, "changed_at": null}') ON CONFLICT (key) DO NOTHING;

-- +1 is shared: Canada and the Caribbean are not the United States. Puerto Rico,
-- the US Virgin Islands and Guam are.
CREATE OR REPLACE FUNCTION public.us_phone(p text) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  WITH n AS (SELECT CASE WHEN btrim(coalesce(p, '')) ~ '^(\+|00)' OR length(regexp_replace(coalesce(p, ''), '\D', '', 'g')) >= 11
    THEN regexp_replace(regexp_replace(p, '\D', '', 'g'), '^00', '') ELSE '' END AS d)
  SELECT d ~ '^1[2-9]\d{9}$'
    AND d !~ '^1(242|246|264|268|284|345|441|473|649|658|664|721|758|767|784|809|829|849|868|869|876)'
    AND d !~ '^1(204|226|236|249|250|257|263|289|306|343|354|365|367|368|382|403|416|418|428|431|437|438|450|460|468|474|506|514|519|537|548|568|579|581|584|587|604|613|639|647|672|683|705|709|742|753|778|780|782|807|819|825|867|873|879|902|905|942)'
  FROM n;
$$;

-- Where wallet credit is closed for this person: 'EU', 'US' or nothing.
CREATE OR REPLACE FUNCTION public.credit_closed_region(p_phone text DEFAULT NULL) RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE h jsonb; seen text; me text; d text;
  eu boolean := coalesce((SELECT (value ->> 'closed')::boolean FROM app_settings WHERE key = 'europe_payments'), true);
  us boolean := coalesce((SELECT (value ->> 'closed')::boolean FROM app_settings WHERE key = 'us_payments'), true);
BEGIN
  IF NOT eu AND NOT us THEN RETURN NULL; END IF;
  SELECT phone INTO me FROM profiles WHERE id = auth.uid();
  IF eu AND (europe_phone(me) OR europe_phone(p_phone)) THEN RETURN 'EU'; END IF;
  IF us AND (us_phone(me) OR us_phone(p_phone)) THEN RETURN 'US'; END IF;
  -- Someone from one of our countries keeps their wallet while travelling.
  d := regexp_replace(regexp_replace(coalesce(me, ''), '\D', '', 'g'), '^00', '');
  IF d ~ '^[26]\d{8}$' OR EXISTS (SELECT 1 FROM countries c WHERE length(regexp_replace(c.dial_code, '\D', '', 'g')) >= 3 AND d LIKE regexp_replace(c.dial_code, '\D', '', 'g') || '%') THEN RETURN NULL; END IF;
  h := nullif(current_setting('request.headers', true), '')::jsonb;
  -- Payments start in an Edge Function: it passes on the country it saw.
  seen := upper(coalesce(nullif(h ->> 'x-mbx-country', ''), h ->> 'cf-ipcountry', ''));
  IF eu AND seen = ANY ('{AT,BE,BG,HR,CY,CZ,DK,EE,FI,FR,DE,GR,HU,IE,IT,LV,LT,LU,MT,NL,PL,PT,RO,SK,SI,ES,SE,IS,LI,NO,CH,GB,GP,MQ,GF,RE,YT,MF}'::text[]) THEN RETURN 'EU'; END IF;
  IF us AND seen = ANY ('{US,PR,VI,GU,AS,MP}'::text[]) THEN RETURN 'US'; END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.europe_closed(p_phone text DEFAULT NULL) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT credit_closed_region(p_phone) IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION public.my_money_limits() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('europe_closed', r IS NOT NULL, 'region', r) FROM (SELECT CASE WHEN auth.uid() IS NOT NULL THEN credit_closed_region() END AS r) x;
$$;

DROP FUNCTION IF EXISTS public.admin_europe_payments();
DROP FUNCTION IF EXISTS public.admin_set_europe_payments(boolean, text);
CREATE OR REPLACE FUNCTION public.admin_credit_regions() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object('EU', (SELECT value FROM app_settings WHERE key = 'europe_payments'), 'US', (SELECT value FROM app_settings WHERE key = 'us_payments'));
END $$;
CREATE OR REPLACE FUNCTION public.admin_set_credit_region(p_region text, p_closed boolean, p_reference text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r text := left(btrim(coalesce(p_reference, '')), 200); place text := CASE p_region WHEN 'EU' THEN 'Europe' WHEN 'US' THEN 'the United States' END;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF p_closed IS NULL OR place IS NULL THEN RAISE EXCEPTION 'INVALID'; END IF;
  IF NOT p_closed AND length(r) < 8 THEN RAISE EXCEPTION 'REFERENCE: write who gave the legal answer and its date'; END IF;
  INSERT INTO app_settings (key, value) VALUES (CASE p_region WHEN 'EU' THEN 'europe_payments' ELSE 'us_payments' END, jsonb_build_object('closed', p_closed, 'reference', nullif(r, ''), 'changed_at', now()))
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
  PERFORM siem_log('admin_action', 'high', auth.uid(), format('Top-ups and gifts %s for %s', CASE WHEN p_closed THEN 'closed' ELSE 'opened' END, place), jsonb_build_object('region', p_region, 'closed', p_closed, 'reference', nullif(r, '')), 'audit');
  RETURN admin_credit_regions();
END $$;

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
  IF public.europe_closed() THEN RAISE EXCEPTION 'EUROPE_CLOSED: adding wallet credit is not open yet for people in Europe and the United States' USING ERRCODE = '42501'; END IF;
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

CREATE OR REPLACE FUNCTION public.prepare_gift(p_phone text, p_amount integer, p_name text DEFAULT NULL::text, p_message text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE ph text; gid uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF public.europe_closed() THEN RAISE EXCEPTION 'EUROPE_CLOSED: adding wallet credit is not open yet for people in Europe and the United States' USING ERRCODE = '42501'; END IF;
  ph := public.gift_checks(auth.uid(), p_phone, p_amount);
  INSERT INTO wallet_gifts (sender_id, recipient_phone, recipient_name, amount, message, funding)
  VALUES (auth.uid(), ph, left(nullif(trim(coalesce(p_name, '')), ''), 80), p_amount, left(nullif(trim(coalesce(p_message, '')), ''), 140), 'payment')
  RETURNING id INTO gid;
  RETURN jsonb_build_object('id', gid, 'amount', p_amount);
END $function$;

CREATE OR REPLACE FUNCTION public.send_wallet_gift(p_phone text, p_amount integer, p_name text DEFAULT NULL::text, p_message text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE ph text; gid uuid; st text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF public.europe_closed() THEN RAISE EXCEPTION 'EUROPE_CLOSED: adding wallet credit is not open yet for people in Europe and the United States' USING ERRCODE = '42501'; END IF;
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


UPDATE market_rules SET body_en = 'Wallet top-ups and gifts of credit may count as money transmission. They are closed in the app for people in the United States until a US lawyer answers in writing. Paying one ride for a relative stays open.',
  body_fr = 'Les recharges et cadeaux de crédit peuvent compter comme du transfert d’argent. Ils sont fermés dans l’application pour les personnes aux États-Unis jusqu’à la réponse écrite d’un avocat américain. Payer une course pour un proche reste possible.'
 WHERE country_code = 'US' AND slug = 'money';

-- ===== 2. The list of approved drivers is read only =========================
-- The view runs with its owner's rights, and Supabase gives every signed-in user
-- write rights on new objects: they could rename or delete a driver through it.
REVOKE ALL ON public.public_driver_profiles FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.public_driver_profiles TO authenticated;
ALTER VIEW public.public_driver_profiles SET (security_barrier = true);

-- From now on a new table gives users nothing until a migration says so.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLES FROM authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon;

-- ===== 3. Admin rules ask for the two-step code everywhere ==================
-- These policies looked at the role only. is_admin() also asks for the code.
DO $$ DECLARE p record; q text; c text; pat text := 'EXISTS \( SELECT 1\s+FROM (public\.)?profiles\s+WHERE \(\(profiles\.id = auth\.uid\(\)\) AND \(profiles\.role = ''admin''::text\)\)\)'; BEGIN
  FOR p IN SELECT schemaname, tablename, policyname, qual, with_check FROM pg_policies WHERE schemaname = 'public' AND coalesce(qual, '') || coalesce(with_check, '') ~ pat LOOP
    q := regexp_replace(p.qual, pat, '( SELECT public.is_admin())', 'g'); c := regexp_replace(p.with_check, pat, '( SELECT public.is_admin())', 'g');
    EXECUTE format('ALTER POLICY %I ON %I.%I', p.policyname, p.schemaname, p.tablename) || coalesce(' USING (' || q || ')', '') || coalesce(' WITH CHECK (' || c || ')', '');
  END LOOP;
END $$;

-- With real customers (the test top-ups are off), an administrator without
-- two-step verification has no rights until it is on.
CREATE OR REPLACE FUNCTION public.admin_code_required() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT (value ->> 'require_code')::boolean FROM app_settings WHERE key = 'admin_security'),
    NOT coalesce((SELECT value::text = 'true' FROM app_settings WHERE key = 'demo_wallet_topups'), false));
$$;
CREATE OR REPLACE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin')
     AND (coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
          OR (NOT EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = auth.uid() AND f.status = 'verified') AND NOT admin_code_required()));
$$;
-- Tells an administrator's screen to set up the code first.
CREATE OR REPLACE FUNCTION public.my_admin_gate() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin') THEN NULL WHEN is_admin() THEN 'ok'
    WHEN EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = auth.uid() AND f.status = 'verified') THEN 'code' ELSE 'set_up' END;
$$;

-- ===== 4. Files =============================================================
-- Only pictures and PDFs, of a reasonable size.
UPDATE storage.buckets SET file_size_limit = 15728640, allowed_mime_types = '{image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf}' WHERE id = 'driver-documents';
UPDATE storage.buckets SET file_size_limit = 8388608, allowed_mime_types = '{image/jpeg}' WHERE id IN ('errand-photos', 'vendor-media');
-- A paper that was checked cannot be swapped for another behind the same name:
-- a new copy is a new file. Old files are removed by the retention rules only.
DROP POLICY IF EXISTS "Drivers can update own documents" ON storage.objects;
DROP POLICY IF EXISTS "Drivers can delete own documents" ON storage.objects;
DROP POLICY IF EXISTS "Vendor members replace media" ON storage.objects;

-- ===== 5. What a visitor without an account can call ========================
DO $$ DECLARE f record; BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' AND p.proname NOT LIKE 't\_%'
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
    AND p.proname <> ALL (ARRAY['shared_trip', 'accident_report_public', 'verify_tax_statement', 'errand_public', 'errand_review_page', 'rate_errand_link', 'parcel_public', 'ride_payment_info', 'public_summary',
      'home_country', 'city_centres', 'waitlist_join', 'waitlist_leave', 'is_admin', 'is_client_request'])
    AND has_function_privilege('anon', p.oid, 'execute') LOOP
    -- Signed-in users keep the rights they have.
    IF has_function_privilege('authenticated', f.sig, 'execute') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f.sig); END IF;
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f.sig);
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', f.sig);
  END LOOP;
END $$;
DO $$ DECLARE t record; BEGIN
  FOR t IN SELECT c.oid::regclass AS name, c.relname FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v') LOOP
    EXECUTE format('REVOKE ALL ON %s FROM anon', t.name);
  END LOOP;
END $$;
GRANT SELECT ON public.cameroonian_locations, public.countries, public.currencies TO anon;

-- Internal answers no screen asks for: who is blocked, who is Deluxe, from which
-- amount an alert is raised.
REVOKE EXECUTE ON FUNCTION public.security_posture(), public.siem_threshold(text, numeric), public.verification_setting(text), public.is_isolated(uuid), public.is_premium(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.us_phone(text), public.credit_closed_region(text), public.europe_closed(text), public.admin_code_required() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.admin_credit_regions(), public.admin_set_credit_region(text, boolean, text), public.my_money_limits(), public.my_admin_gate() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_credit_regions(), public.admin_set_credit_region(text, boolean, text), public.my_money_limits(), public.my_admin_gate() TO authenticated;
GRANT EXECUTE ON FUNCTION public.us_phone(text), public.credit_closed_region(text), public.europe_closed(text), public.admin_code_required() TO service_role;

-- ===== 6. Sending an accident report: at most 10 a day ======================
CREATE OR REPLACE FUNCTION public.accident_share_info(p_id uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('token', share_token, 'expires_at', share_expires_at, 'occurred_at', occurred_at, 'location_text', location_text,
    'injuries', injuries, 'driver', driver_snapshot ->> 'name', 'plate', vehicle_snapshot ->> 'plate',
    'insurer', insurance_snapshot ->> 'provider', 'policy', insurance_snapshot ->> 'policy',
    'claims_phone', insurance_snapshot ->> 'claims_phone', 'claims_email', insurance_snapshot ->> 'claims_email',
    'sent_today', (SELECT count(*) FROM accident_reports a, jsonb_array_elements(a.shares) s WHERE a.driver_id = auth.uid() AND (s ->> 'at')::timestamptz > now() - interval '24 hours'))
  FROM accident_reports WHERE id = p_id AND driver_id = auth.uid() AND share_expires_at > now();
$$;
