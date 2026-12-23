-- One currency per database, with or without cents; Grenada and Barbados.
--
-- Every amount column stays a whole number: the smallest unit of the home
-- currency. Nothing changes for the CFA franc (no cents): 2500 is 2 500 FCFA.
-- In Barbados 2500 is Bds$25.00. The same list is in web/src/lib/money.ts.
CREATE TABLE IF NOT EXISTS public.currencies (
  code text PRIMARY KEY CHECK (code ~ '^[A-Z]{3}$'),
  symbol text NOT NULL,
  decimals smallint NOT NULL CHECK (decimals IN (0, 2)),
  symbol_first boolean NOT NULL DEFAULT false
);
ALTER TABLE public.currencies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.currencies FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.currencies TO anon, authenticated, service_role;
DROP POLICY IF EXISTS "Anyone reads currencies" ON public.currencies;
CREATE POLICY "Anyone reads currencies" ON public.currencies FOR SELECT USING (true);
INSERT INTO public.currencies (code, symbol, decimals, symbol_first) VALUES
  ('XAF', 'FCFA', 0, false), ('XOF', 'FCFA', 0, false), ('XCD', 'EC$', 2, true), ('BBD', 'Bds$', 2, true),
  ('TTD', 'TT$', 2, true), ('EUR', '€', 2, false), ('USD', 'US$', 2, true)
ON CONFLICT (code) DO UPDATE SET symbol = EXCLUDED.symbol, decimals = EXCLUDED.decimals, symbol_first = EXCLUDED.symbol_first;

CREATE OR REPLACE FUNCTION public.home_currency_code() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT c.currency_code FROM countries c WHERE c.code = (SELECT value FROM internal_config WHERE key = 'home_country')),
                  (SELECT c.currency_code FROM countries c WHERE c.is_default LIMIT 1), 'XAF');
$$;
/** The country this database belongs to and how its money is written. */
CREATE OR REPLACE FUNCTION public.home_country() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'code', coalesce((SELECT value FROM internal_config WHERE key = 'home_country'), (SELECT code FROM countries WHERE is_default LIMIT 1), 'CM'),
    'currency', home_currency_code(),
    'money', (SELECT to_jsonb(k) FROM currencies k WHERE k.code = home_currency_code()));
$$;
CREATE OR REPLACE FUNCTION public.money_text(p_minor numeric) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN p_minor < 0 THEN '-' ELSE '' END || CASE WHEN k.symbol_first THEN k.symbol || x.a ELSE x.a || ' ' || k.symbol END
  FROM currencies k,
       LATERAL (SELECT CASE WHEN k.decimals = 2 THEN to_char(abs(p_minor) / 100, 'FM999,999,990.00') ELSE replace(to_char(abs(p_minor), 'FM999,999,999,990'), ',', ' ') END AS a) x
  WHERE k.code = home_currency_code();
$$;

-- The messages of about 35 functions say "2500 FCFA". Rather than rewriting
-- them, the amount is put in the home currency when a message is stored.
CREATE OR REPLACE FUNCTION public.localise_money(p_text text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE result text := p_text; m text[]; sym text; n int := 0;
BEGIN
  IF p_text IS NULL OR p_text !~ 'FCFA|XAF' OR home_currency_code() IN ('XAF', 'XOF') THEN RETURN p_text; END IF;
  LOOP
    m := regexp_match(result, '((\d[\d ]*) ?(?:FCFA|XAF))');
    EXIT WHEN m IS NULL OR n > 20;
    result := replace(result, m[1], money_text(replace(m[2], ' ', '')::numeric)); n := n + 1;
  END LOOP;
  SELECT symbol INTO sym FROM currencies WHERE code = home_currency_code();
  RETURN regexp_replace(result, 'FCFA|XAF', coalesce(sym, ''), 'g');
END $$;
CREATE OR REPLACE FUNCTION public.localise_message() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF home_currency_code() IN ('XAF', 'XOF') THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'channel_outbox' THEN NEW.body := localise_money(NEW.body);
  ELSIF TG_TABLE_NAME = 'push_outbox' THEN NEW.title := localise_money(NEW.title); NEW.body := localise_money(NEW.body);
  ELSE NEW.description := localise_money(NEW.description); END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS zz_localise ON public.channel_outbox;
CREATE TRIGGER zz_localise BEFORE INSERT ON public.channel_outbox FOR EACH ROW EXECUTE FUNCTION public.localise_message();
DROP TRIGGER IF EXISTS zz_localise ON public.push_outbox;
CREATE TRIGGER zz_localise BEFORE INSERT ON public.push_outbox FOR EACH ROW EXECUTE FUNCTION public.localise_message();
DROP TRIGGER IF EXISTS zz_localise ON public.wallet_transactions;
CREATE TRIGGER zz_localise BEFORE INSERT ON public.wallet_transactions FOR EACH ROW EXECUTE FUNCTION public.localise_message();
DROP TRIGGER IF EXISTS zz_localise ON public.siem_events;
CREATE TRIGGER zz_localise BEFORE INSERT ON public.siem_events FOR EACH ROW EXECUTE FUNCTION public.localise_message();
REVOKE ALL ON FUNCTION public.home_currency_code(), public.home_country(), public.money_text(numeric), public.localise_money(text), public.localise_message() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.home_country() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.home_currency_code(), public.money_text(numeric) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.country_status_sync()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  NEW.code := upper(NEW.code);
  NEW.is_active := NEW.launch_status IN ('pilot', 'live');
  IF NEW.launch_status IN ('pilot', 'live') AND NEW.launched_at IS NULL THEN NEW.launched_at := now(); END IF;
  -- One database, one currency: amounts carry no currency of their own.
  IF NEW.launch_status IN ('pilot', 'live') AND (TG_OP = 'INSERT' OR OLD.launch_status NOT IN ('pilot', 'live'))
     AND NEW.currency_code <> public.home_currency_code() AND EXISTS (SELECT 1 FROM public.countries WHERE is_default AND code <> NEW.code) THEN
    RAISE EXCEPTION 'OTHER_CURRENCY: % needs its own database', NEW.name;
  END IF;
  -- In a country's own database, opening that country makes it the default.
  IF NEW.launch_status IN ('pilot', 'live') AND NEW.code = (SELECT value FROM public.internal_config WHERE key = 'home_country') THEN NEW.is_default := true; END IF;
  -- Only one default country.
  IF NEW.is_default AND NEW.launch_status NOT IN ('pilot', 'live') THEN NEW.is_default := false; END IF;
  RETURN NEW;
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
CREATE OR REPLACE FUNCTION public.channel_session(p_channel text, p_phone text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE s channel_sessions%ROWTYPE; uid uuid := public.channel_user(p_phone); nm text;
BEGIN
  SELECT * INTO s FROM channel_sessions WHERE channel = p_channel AND phone = public.channel_phone(p_phone);
  SELECT full_name INTO nm FROM profiles WHERE id = uid;
  RETURN jsonb_build_object(
    -- a conversation left alone for 20 minutes starts again
    'state', CASE WHEN s.updated_at > now() - interval '20 minutes' THEN s.state ELSE '{}'::jsonb END,
    'user_id', uid, 'name', nm, 'currency', public.home_country() -> 'money',
    'cities', (SELECT string_agg(cc.name, ', ' ORDER BY cc.wave, cc.name) FROM country_cities cc JOIN countries c ON c.code = cc.country_code
               WHERE c.is_default AND cc.status IN ('pilot', 'open')));
END $function$;
CREATE OR REPLACE FUNCTION public.country_database_setup(p_code text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE cc text := upper(btrim(p_code)); home text := (SELECT value FROM internal_config WHERE key = 'home_country');
BEGIN
  IF home = cc THEN RETURN 'ready'; END IF;
  IF home IS NOT NULL THEN RAISE EXCEPTION 'THIS_DATABASE_BELONGS_TO_%', home; END IF;
  IF NOT EXISTS (SELECT 1 FROM countries WHERE code = cc) THEN RAISE EXCEPTION 'UNKNOWN_COUNTRY'; END IF;
  IF EXISTS (SELECT 1 FROM profiles) OR EXISTS (SELECT 1 FROM ride_requests WHERE user_id IS NOT NULL) THEN RAISE EXCEPTION 'DATABASE_NOT_EMPTY'; END IF;
  -- Nobody has an account yet: what is here are the samples of the first migrations.
  DELETE FROM ride_requests; DELETE FROM ride_reviews; DELETE FROM corides;
  INSERT INTO internal_config (key, value) VALUES ('home_country', cc);
  UPDATE country_cities SET status = 'planned', opened_on = NULL WHERE country_code <> cc AND status IN ('pilot', 'open');
  UPDATE countries SET is_default = false, launch_status = 'planned', launched_at = NULL WHERE code <> cc;
  UPDATE countries SET is_default = false, launch_status = 'preparing', launched_at = NULL WHERE code = cc;
  -- Decisions of Cameroonian authorities do not follow.
  IF cc <> 'CM' THEN
    DELETE FROM fare_caps WHERE country_code = 'CM';
    UPDATE app_settings SET value = value || '{"enabled": false}' WHERE key IN ('driver_tax', 'busy_pricing', 'no_show');
    UPDATE app_settings SET value = value || jsonb_build_object('authority_name', coalesce((SELECT regulator FROM countries WHERE code = cc), ''), 'authority_city', '') WHERE key = 'verification';
  END IF;
  -- No motorcycle taxis in Grenada and Barbados.
  IF cc IN ('GD', 'BB') THEN UPDATE service_config SET is_active = false WHERE service_type = 'moto'; END IF;
  RETURN 'prepared';
END $function$;

-- Grenada and Barbados -------------------------------------------------------
INSERT INTO public.countries (code, name, dial_code, currency_code, currency_symbol, currency_locale, primary_language, languages, flag_emoji,
  timezone, cities, launch_status, is_active, is_default, payment_methods, emergency, regulator, data_law, data_authority, data_transfer_rule, rollout_wave, launch_notes)
VALUES
  ('GD', 'Grenada', '+1473', 'XCD', 'EC$', 'en-US', 'en', '{en}', '🇬🇩', 'America/Grenada', '{}', 'planned', false, false,
   '{Cash}', '[{"label":"Police","number":"911"},{"label":"Fire","number":"911"},{"label":"Ambulance (St. George''s)","number":"434"},{"label":"Ambulance (Grenville)","number":"724"},{"label":"Ambulance (Carriacou)","number":"774"}]',
   'Grenada Transport Commission (GTC)', 'Data Protection Act, No. 1 of 2023 (check that it is in force)', 'Information Commission (check that it is operating)',
   'The Act has no specific rule for transfers abroad: to confirm with a local lawyer', 5,
   'Minibuses on numbered routes in zones 1 to 9 and Carriacou. New official fares from 1 January 2027.'),
  ('BB', 'Barbados', '+1246', 'BBD', 'Bds$', 'en-US', 'en', '{en}', '🇧🇧', 'America/Barbados', '{}', 'planned', false, false,
   '{Cash}', '[{"label":"Police","number":"211"},{"label":"Ambulance","number":"511"},{"label":"Fire","number":"311"}]',
   'Barbados Transport Authority', 'Data Protection Act, 2019-29', 'Data Protection Commissioner',
   'Transfers abroad only with an adequate level of protection or strict safeguards', 5,
   'Government buses, yellow minibuses and ZR vans at one fare, Bds$3.50. Taxis are not metered.')
ON CONFLICT (code) DO NOTHING;
INSERT INTO public.country_cities (country_code, name, region, latitude, longitude, wave, status)
SELECT v.* FROM (VALUES
  ('GD', 'St. George''s', 'St. George', 12.0561, -61.7486, 1, 'planned'), ('GD', 'Grand Anse', 'St. George', 12.0203, -61.7594, 1, 'planned'),
  ('GD', 'Grenville', 'St. Andrew', 12.1228, -61.6250, 2, 'planned'), ('GD', 'Gouyave', 'St. John', 12.1646, -61.7297, 2, 'planned'),
  ('GD', 'Sauteurs', 'St. Patrick', 12.2186, -61.6392, 3, 'planned'), ('GD', 'Hillsborough', 'Carriacou', 12.4820, -61.4560, 3, 'planned'),
  ('BB', 'Bridgetown', 'St. Michael', 13.0969, -59.6145, 1, 'planned'), ('BB', 'Oistins', 'Christ Church', 13.0650, -59.5430, 1, 'planned'),
  ('BB', 'Holetown', 'St. James', 13.1860, -59.6380, 2, 'planned'), ('BB', 'Speightstown', 'St. Peter', 13.2500, -59.6440, 2, 'planned')
) v(country_code, name, region, latitude, longitude, wave, status)
WHERE EXISTS (SELECT 1 FROM public.countries c WHERE c.code = v.country_code) ON CONFLICT DO NOTHING;
INSERT INTO public.country_launch_tasks (country_code, area, title, sort)
SELECT t.code, t.area, t.title, t.sort FROM (VALUES
  ('GD', 'legal', 'Ask the Grenada Transport Commission which licence an app for taxis and buses needs', 21),
  ('BB', 'legal', 'Ask the Transport Authority which licence an app for taxis, minibuses and ZR vans needs', 21),
  ('GD', 'legal', 'Confirm whether the Data Protection Act 2023 is in force and whether to register', 31),
  ('BB', 'legal', 'Register with the Data Protection Commissioner and check the rule for storing data in Europe', 31),
  ('GD', 'operations', 'Agree with the National Bus Association and enter the official routes and fares of 1 January 2027', 25),
  ('BB', 'operations', 'Agree with the minibus and ZR associations and enter the official routes', 25),
  ('GD', 'payments', 'Card payments: open an account with a Caribbean provider (WiPay, PowerTranz) that pays out in EC$', 25),
  ('BB', 'payments', 'Card payments: open an account with a Caribbean provider (WiPay, PowerTranz) that pays out in Bds$', 25),
  ('GD', 'operations', 'Papers asked from drivers adapted to Grenada', 26),
  ('BB', 'operations', 'Papers asked from drivers adapted to Barbados', 26),
  ('GD', 'technology', 'Create the country database, its website and admins with two-step verification', 40),
  ('BB', 'technology', 'Create the country database, its website and admins with two-step verification', 40)
) t(code, area, title, sort)
WHERE EXISTS (SELECT 1 FROM public.countries c WHERE c.code = t.code) AND NOT EXISTS (SELECT 1 FROM public.country_launch_tasks x WHERE x.country_code = t.code AND x.title = t.title);
