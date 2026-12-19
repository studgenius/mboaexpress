/*
  1. Country rollout data: each country's record carries its data authority,
     transfer rule, hosting, wave and database, and the next countries
     (Gabon, Côte d'Ivoire, Senegal, Congo-Brazzaville) are prepared with
     their own launch tasks. Planned countries stay hidden from users.

  2. Devices in the Security Center, without tracking people:
     - The app sends a random install ID (never a hardware ID, IMEI or
       advertising ID). Only its SHA-256 hash is stored.
     - Device details are coarse: platform, browser, phone/tablet/computer,
       installed app or browser, app version.
     - Location is approximate only: rounded to 0.1° (about 11 km), and only
       when the phone already shares its position. No IP address is stored.
     - Users see their own devices (Settings › Security) and can sign them
       out. Admins see them in the Security Center; each viewing is logged.
     - Unused devices are deleted after 180 days.
     - Admins can block one device on one account, or on every account
       (a phone used for a fraud ring). A blocked device is signed out at
       once and every guarded action from its sessions is refused.
     - Detectors: one device used by 3+ accounts, a burst of new devices on
       one account, and a jump of more than 500 km within 2 hours.

  Limits: a web browser cannot prove which phone it is. Someone who clears
  the app's storage gets a new install ID; account isolation and the
  detectors cover that case. Native apps can add Play Integrity / App Attest.
  Safe to run more than once.
*/

-- ---------------------------------------------------------------------------
-- 1. Country rollout data
-- ---------------------------------------------------------------------------
ALTER TABLE public.countries
  ADD COLUMN IF NOT EXISTS data_authority text,
  ADD COLUMN IF NOT EXISTS data_transfer_rule text,
  ADD COLUMN IF NOT EXISTS data_authority_decision text,
  ADD COLUMN IF NOT EXISTS data_hosting text,
  ADD COLUMN IF NOT EXISTS database_ref text,
  ADD COLUMN IF NOT EXISTS rollout_wave smallint;

UPDATE public.countries SET
  data_authority = coalesce(data_authority, 'Personal Data Protection Authority (created by article 53 of Law No. 2024/017)'),
  data_transfer_rule = coalesce(data_transfer_rule, 'Transfer outside Cameroon needs the authority''s prior approval'),
  data_hosting = coalesce(data_hosting, 'Supabase, Paris (eu-west-3)'),
  rollout_wave = coalesce(rollout_wave, 0)
WHERE code = 'CM';

INSERT INTO public.countries (code, name, dial_code, currency_code, currency_symbol, currency_locale, primary_language, languages, flag_emoji,
  timezone, cities, launch_status, is_active, is_default, payment_methods, emergency, regulator, data_law, data_authority, data_transfer_rule, rollout_wave)
VALUES
  ('GA', 'Gabon', '+241', 'XAF', 'FCFA', 'fr-FR', 'fr', '{fr}', '🇬🇦', 'Africa/Libreville', '{Libreville}', 'planned', false, false,
   '{Airtel Money,Moov Money,Cash}', '[{"label":"Police","number":"177"},{"label":"Medical help","number":"1300"}]',
   'Ministry of Transport', 'Law No. 025/2023 amending Law No. 001/2011 on personal data',
   'APDPVP (formerly CNPDCP)', 'To confirm with the APDPVP', 1),
  ('CI', 'Côte d''Ivoire', '+225', 'XOF', 'FCFA', 'fr-FR', 'fr', '{fr}', '🇨🇮', 'Africa/Abidjan', '{Abidjan}', 'planned', false, false,
   '{Cash}', '[{"label":"Police","number":"170"},{"label":"Medical help (SAMU)","number":"185"},{"label":"Fire brigade","number":"180"}]',
   'ARTI and DGTTC (VTC authorisation, decree No. 2021-860)', 'Law No. 2013-450 on personal data',
   'ARTCI', 'Prior declaration or authorisation of each processing; transfers abroad need ARTCI''s prior authorisation', 2),
  ('SN', 'Senegal', '+221', 'XOF', 'FCFA', 'fr-FR', 'fr', '{fr,wo}', '🇸🇳', 'Africa/Dakar', '{Dakar}', 'planned', false, false,
   '{Cash}', '[{"label":"Emergency (police, gendarmerie, fire)","number":"112"}]',
   'Ministry of Land and Air Transport (VTC decree in preparation)', 'Law No. 2008-12 on personal data (reform in preparation)',
   'CDP (Commission de protection des données personnelles)', 'Declaration or authorisation to the CDP, including transfers abroad', 3),
  ('CG', 'Congo', '+242', 'XAF', 'FCFA', 'fr-FR', 'fr', '{fr}', '🇨🇬', 'Africa/Brazzaville', '{Brazzaville,Pointe-Noire}', 'planned', false, false,
   '{Cash}', '[{"label":"Police","number":"117"},{"label":"Fire brigade","number":"118"}]',
   'Ministry of Transport (to confirm)', 'Law No. 29-2019 on personal data',
   'National commission created by Law No. 5-2025 (check it is operating)', 'To confirm once the commission is operating', 4)
ON CONFLICT (code) DO NOTHING;

-- Fill the new fields on rows that already existed (seeded test projects), without overwriting admin edits.
UPDATE public.countries c SET
  data_authority = coalesce(c.data_authority, v.authority),
  data_transfer_rule = coalesce(c.data_transfer_rule, v.transfer),
  regulator = coalesce(c.regulator, v.regulator),
  data_law = coalesce(c.data_law, v.law),
  rollout_wave = coalesce(c.rollout_wave, v.wave),
  emergency = CASE WHEN c.emergency = '[]'::jsonb THEN v.emergency ELSE c.emergency END,
  payment_methods = CASE WHEN c.payment_methods = '{}' THEN v.payments ELSE c.payment_methods END
FROM (VALUES
  ('GA', 'APDPVP (formerly CNPDCP)', 'To confirm with the APDPVP', 'Ministry of Transport', 'Law No. 025/2023 amending Law No. 001/2011 on personal data', 1,
   '[{"label":"Police","number":"177"},{"label":"Medical help","number":"1300"}]'::jsonb, '{Airtel Money,Moov Money,Cash}'::text[]),
  ('CI', 'ARTCI', 'Prior declaration or authorisation of each processing; transfers abroad need ARTCI''s prior authorisation', 'ARTI and DGTTC (VTC authorisation, decree No. 2021-860)', 'Law No. 2013-450 on personal data', 2,
   '[{"label":"Police","number":"170"},{"label":"Medical help (SAMU)","number":"185"},{"label":"Fire brigade","number":"180"}]'::jsonb, '{Cash}'::text[]),
  ('SN', 'CDP (Commission de protection des données personnelles)', 'Declaration or authorisation to the CDP, including transfers abroad', 'Ministry of Land and Air Transport (VTC decree in preparation)', 'Law No. 2008-12 on personal data (reform in preparation)', 3,
   '[{"label":"Emergency (police, gendarmerie, fire)","number":"112"}]'::jsonb, '{Cash}'::text[])
) AS v(code, authority, transfer, regulator, law, wave, emergency, payments)
WHERE c.code = v.code;

-- Country-specific launch tasks (added once each).
INSERT INTO public.country_launch_tasks (country_code, area, title, sort)
SELECT t.code, t.area, t.title, t.sort FROM (VALUES
  ('GA', 'legal', 'Declare the processing to the APDPVP and ask how transfers abroad are approved', 32),
  ('CI', 'legal', 'VTC authorisation from ARTI and DGTTC (decree No. 2021-860); follow the 2026 reform', 22),
  ('CI', 'legal', 'Declaration or authorisation of the processing by ARTCI, including the transfer to the database region', 32),
  ('SN', 'legal', 'Follow the VTC decree of the Ministry of Land and Air Transport and comply once published', 22),
  ('SN', 'legal', 'Declaration or authorisation to the CDP, including the transfer to the database region', 32),
  ('CG', 'legal', 'Check that the data protection commission (Law No. 5-2025) is operating, then declare the processing', 32),
  ('GA', 'technology', 'Create the country database in the approved region, push the migrations, admins with two-step verification', 40),
  ('CI', 'technology', 'Create the country database in the approved region, push the migrations, admins with two-step verification', 40),
  ('SN', 'technology', 'Create the country database in the approved region, push the migrations, admins with two-step verification', 40),
  ('CG', 'technology', 'Create the country database in the approved region, push the migrations, admins with two-step verification', 40),
  ('GA', 'payments', 'Confirm the mobile-money providers (Airtel Money, Moov Money)', 25),
  ('CI', 'payments', 'Choose and sign the mobile-money providers', 25),
  ('SN', 'payments', 'Choose and sign the mobile-money providers', 25),
  ('CG', 'payments', 'Choose and sign the mobile-money providers', 25),
  ('GA', 'safety', 'Security Center alerts routed to the local team; device blocking procedure agreed', 40),
  ('CI', 'safety', 'Security Center alerts routed to the local team; device blocking procedure agreed', 40),
  ('SN', 'safety', 'Security Center alerts routed to the local team; device blocking procedure agreed', 40),
  ('CG', 'safety', 'Security Center alerts routed to the local team; device blocking procedure agreed', 40)
) AS t(code, area, title, sort)
WHERE EXISTS (SELECT 1 FROM public.countries c WHERE c.code = t.code)
  AND NOT EXISTS (SELECT 1 FROM public.country_launch_tasks x WHERE x.country_code = t.code AND x.title = t.title);

-- ---------------------------------------------------------------------------
-- 2. Devices
-- ---------------------------------------------------------------------------
INSERT INTO public.app_settings (key, value)
VALUES ('devices', jsonb_build_object('retention_days', 180, 'shared_device_accounts', 3, 'new_devices_per_day', 3, 'travel_km', 500, 'travel_hours', 2))
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.device_setting(p_key text, p_default numeric) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT CASE WHEN jsonb_typeof(value -> p_key) = 'number' THEN (value ->> p_key)::numeric END FROM app_settings WHERE key = 'devices'), p_default);
$$;
REVOKE ALL ON FUNCTION public.device_setting(text, numeric) FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.user_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  device_hash text NOT NULL CHECK (device_hash ~ '^[0-9a-f]{64}$'),
  label text NOT NULL DEFAULT 'Device',
  platform text NOT NULL DEFAULT 'other' CHECK (platform IN ('android', 'ios', 'windows', 'macos', 'linux', 'other')),
  browser text,
  form_factor text NOT NULL DEFAULT 'unknown' CHECK (form_factor IN ('phone', 'tablet', 'computer', 'unknown')),
  installed boolean NOT NULL DEFAULT false,
  app_version text,
  approx_lat numeric(4,1) CHECK (approx_lat BETWEEN -90 AND 90),
  approx_lng numeric(4,1) CHECK (approx_lng BETWEEN -180 AND 180),
  approx_at timestamptz,
  country_code text,
  first_seen timestamptz NOT NULL DEFAULT now(),
  last_seen timestamptz NOT NULL DEFAULT now(),
  seen_count integer NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'signed_out', 'blocked')),
  block_scope text CHECK (block_scope IN ('account', 'all_accounts')),
  blocked_reason text,
  blocked_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  blocked_at timestamptz,
  UNIQUE (user_id, device_hash)
);
CREATE INDEX IF NOT EXISTS user_devices_hash_idx ON public.user_devices (device_hash, last_seen DESC);
CREATE INDEX IF NOT EXISTS user_devices_user_idx ON public.user_devices (user_id, last_seen DESC);
ALTER TABLE public.user_devices ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.device_sessions (
  session_id uuid PRIMARY KEY,
  device_id uuid NOT NULL REFERENCES public.user_devices(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS device_sessions_device_idx ON public.device_sessions (device_id);
ALTER TABLE public.device_sessions ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.blocked_device_hashes (
  device_hash text PRIMARY KEY,
  reason text NOT NULL,
  blocked_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  blocked_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.blocked_device_hashes ENABLE ROW LEVEL SECURITY;

-- Users read their own devices (never the hash); admins go through admin_devices() so viewing is logged.
DROP POLICY IF EXISTS "Users read their own devices" ON public.user_devices;
CREATE POLICY "Users read their own devices" ON public.user_devices FOR SELECT TO authenticated USING (user_id = auth.uid());
REVOKE ALL ON public.user_devices, public.device_sessions, public.blocked_device_hashes FROM anon, authenticated;
GRANT SELECT (id, user_id, label, platform, browser, form_factor, installed, app_version, approx_lat, approx_lng, country_code,
  first_seen, last_seen, status, blocked_reason) ON public.user_devices TO authenticated;

CREATE OR REPLACE FUNCTION public.current_session_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN (auth.jwt() ->> 'session_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              THEN (auth.jwt() ->> 'session_id')::uuid END;
$$;

CREATE OR REPLACE FUNCTION public.device_hash_of(p_device text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(sha256(convert_to('mbx-device:' || p_device, 'UTF8')), 'hex');
$$;

/** Is the device behind the current session blocked? */
CREATE OR REPLACE FUNCTION public.current_device_blocked() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM device_sessions s JOIN user_devices d ON d.id = s.device_id
     WHERE s.session_id = public.current_session_id()
       AND (d.status = 'blocked' OR EXISTS (SELECT 1 FROM blocked_device_hashes b WHERE b.device_hash = d.device_hash)));
$$;
REVOKE ALL ON FUNCTION public.current_device_blocked() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_device_blocked() TO authenticated;

-- Isolation now also covers a blocked device: every guarded action (booking,
-- paying, topping up, accepting jobs) refuses it.
CREATE OR REPLACE FUNCTION public.is_isolated(p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p_user IS NOT NULL AND (
    EXISTS (SELECT 1 FROM isolated_users WHERE user_id = p_user AND status = 'isolated')
    OR (p_user = auth.uid() AND public.current_device_blocked()));
$$;

CREATE OR REPLACE FUNCTION public.revoke_device_sessions(p_device uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n int := 0;
BEGIN
  IF to_regclass('auth.sessions') IS NOT NULL THEN
    EXECUTE 'DELETE FROM auth.sessions WHERE id IN (SELECT session_id FROM public.device_sessions WHERE device_id = $1)' USING p_device;
    GET DIAGNOSTICS n = ROW_COUNT;
  END IF;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.revoke_device_sessions(uuid) FROM PUBLIC, anon, authenticated;

/**
 * Called by the app at sign-in, at start and every 30 minutes.
 * p_device: the random install ID. p_info: platform, browser, form_factor,
 * installed, app_version, label, lat/lng (rounded here to 0.1°).
 */
CREATE OR REPLACE FUNCTION public.register_device(p_device text, p_info jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := auth.uid(); h text; d user_devices%ROWTYPE; was_new boolean;
  plat text := CASE WHEN p_info ->> 'platform' IN ('android', 'ios', 'windows', 'macos', 'linux') THEN p_info ->> 'platform' ELSE 'other' END;
  ff text := CASE WHEN p_info ->> 'form_factor' IN ('phone', 'tablet', 'computer') THEN p_info ->> 'form_factor' ELSE 'unknown' END;
  br text := left(regexp_replace(coalesce(p_info ->> 'browser', ''), '[^A-Za-z0-9 .\-]', '', 'g'), 30);
  lat numeric := CASE WHEN (p_info ->> 'lat') ~ '^-?\d+(\.\d+)?$' AND abs((p_info ->> 'lat')::numeric) <= 90 THEN round((p_info ->> 'lat')::numeric, 1) END;
  lng numeric := CASE WHEN (p_info ->> 'lng') ~ '^-?\d+(\.\d+)?$' AND abs((p_info ->> 'lng')::numeric) <= 180 THEN round((p_info ->> 'lng')::numeric, 1) END;
  lbl text; sid uuid := public.current_session_id(); n int; prev record; reason text;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF length(coalesce(p_device, '')) NOT BETWEEN 16 AND 100 THEN RAISE EXCEPTION 'INVALID_DEVICE'; END IF;
  IF lat IS NULL OR lng IS NULL THEN lat := NULL; lng := NULL; END IF;
  h := public.device_hash_of(p_device);
  lbl := left(coalesce(nullif(trim(regexp_replace(coalesce(p_info ->> 'label', ''), '[<>]', '', 'g')), ''),
    initcap(CASE plat WHEN 'ios' THEN 'iPhone/iPad' WHEN 'macos' THEN 'Mac' ELSE plat END) || CASE WHEN br <> '' THEN ' · ' || br ELSE '' END), 60);

  -- Remember the last known position (for the travel check) before updating.
  SELECT approx_lat, approx_lng, approx_at INTO prev FROM user_devices
   WHERE user_id = uid AND approx_at IS NOT NULL ORDER BY approx_at DESC LIMIT 1;

  SELECT * INTO d FROM user_devices WHERE user_id = uid AND device_hash = h FOR UPDATE;
  was_new := d.id IS NULL;
  IF was_new THEN
    INSERT INTO user_devices (user_id, device_hash, label, platform, browser, form_factor, installed, app_version, approx_lat, approx_lng, approx_at, country_code)
    VALUES (uid, h, lbl, plat, nullif(br, ''), ff, coalesce(p_info ->> 'installed' = 'true', false), left(p_info ->> 'app_version', 20),
            lat, lng, CASE WHEN lat IS NOT NULL THEN now() END, (SELECT country_code FROM profiles WHERE id = uid))
    RETURNING * INTO d;
  ELSE
    UPDATE user_devices SET label = lbl, platform = plat, browser = nullif(br, ''), form_factor = ff,
      installed = CASE WHEN p_info ->> 'installed' IN ('true', 'false') THEN p_info ->> 'installed' = 'true' ELSE installed END, app_version = coalesce(left(p_info ->> 'app_version', 20), app_version),
      approx_lat = coalesce(lat, approx_lat), approx_lng = coalesce(lng, approx_lng), approx_at = CASE WHEN lat IS NOT NULL THEN now() ELSE approx_at END,
      last_seen = now(), seen_count = seen_count + 1,
      status = CASE WHEN status = 'signed_out' THEN 'active' ELSE status END
    WHERE id = d.id RETURNING * INTO d;
  END IF;
  IF sid IS NOT NULL THEN
    INSERT INTO device_sessions (session_id, device_id, user_id) VALUES (sid, d.id, uid)
    ON CONFLICT (session_id) DO UPDATE SET device_id = EXCLUDED.device_id;
  END IF;

  -- A device blocked for every account is blocked here too.
  SELECT b.reason INTO reason FROM blocked_device_hashes b WHERE b.device_hash = h;
  IF reason IS NOT NULL AND d.status <> 'blocked' THEN
    UPDATE user_devices SET status = 'blocked', block_scope = 'all_accounts', blocked_reason = reason, blocked_at = now() WHERE id = d.id RETURNING * INTO d;
  END IF;

  -- Detectors: never break the sign-in.
  BEGIN
    SELECT count(DISTINCT user_id) INTO n FROM user_devices WHERE device_hash = h AND last_seen > now() - interval '7 days';
    IF n >= public.device_setting('shared_device_accounts', 3) THEN
      PERFORM public.siem_log('fraud_scam', 'high', uid, format('One device used by %s accounts in 7 days', n),
        jsonb_build_object('device_id', d.id, 'accounts', n), 'detector', 'shared_device:' || h,
        'Check these accounts in Devices. If it is a fraud ring, block the device on every account.');
    END IF;
    IF was_new THEN
      SELECT count(*) INTO n FROM user_devices WHERE user_id = uid AND first_seen > now() - interval '24 hours';
      IF n > public.device_setting('new_devices_per_day', 3) THEN
        PERFORM public.siem_log('account_takeover_risk', 'medium', uid, format('%s new devices on one account in 24 hours', n),
          jsonb_build_object('device_id', d.id, 'new_devices', n), 'detector', 'device_burst:' || uid,
          'Contact the user. If they did not sign in, block the new devices and reset the password.');
      END IF;
    END IF;
    IF lat IS NOT NULL AND prev.approx_at IS NOT NULL AND prev.approx_at > now() - make_interval(hours => public.device_setting('travel_hours', 2)::int)
       AND public.geo_distance_m(prev.approx_lat::float8, prev.approx_lng::float8, lat::float8, lng::float8) > public.device_setting('travel_km', 500) * 1000 THEN
      PERFORM public.siem_log('account_takeover_risk', 'medium', uid,
        format('Account used about %s km apart within %s hours', round(public.geo_distance_m(prev.approx_lat::float8, prev.approx_lng::float8, lat::float8, lng::float8) / 1000), public.device_setting('travel_hours', 2)),
        jsonb_build_object('device_id', d.id), 'detector', 'travel:' || uid,
        'Possible shared or stolen account. Check the devices; block the unknown one.');
    END IF;
  EXCEPTION WHEN OTHERS THEN NULL;
  END;

  IF d.status = 'blocked' THEN
    PERFORM public.revoke_device_sessions(d.id);
    RETURN jsonb_build_object('status', 'blocked', 'reason', coalesce(d.blocked_reason, 'security'));
  END IF;
  RETURN jsonb_build_object('status', 'active', 'device_id', d.id, 'new', was_new);
END $$;
REVOKE ALL ON FUNCTION public.register_device(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_device(text, jsonb) TO authenticated;

/** A user signs out one of their own devices. */
CREATE OR REPLACE FUNCTION public.sign_out_my_device(p_device uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d user_devices%ROWTYPE; n int;
BEGIN
  SELECT * INTO d FROM user_devices WHERE id = p_device AND user_id = auth.uid() FOR UPDATE;
  IF d.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  n := public.revoke_device_sessions(d.id);
  DELETE FROM device_sessions WHERE device_id = d.id;
  IF d.status <> 'blocked' THEN UPDATE user_devices SET status = 'signed_out' WHERE id = d.id; END IF;
  RETURN jsonb_build_object('status', 'signed_out', 'sessions', n);
END $$;
REVOKE ALL ON FUNCTION public.sign_out_my_device(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sign_out_my_device(uuid) TO authenticated;

/** Security Center list. Each call is logged (who looked, which filter). */
CREATE OR REPLACE FUNCTION public.admin_devices(p_filter text DEFAULT 'recent', p_search text DEFAULT NULL, p_user uuid DEFAULT NULL)
RETURNS TABLE (id uuid, user_id uuid, user_name text, user_email text, label text, platform text, browser text, form_factor text, installed boolean,
  app_version text, approx_lat numeric, approx_lng numeric, country_code text, first_seen timestamptz, last_seen timestamptz, seen_count int,
  status text, block_scope text, blocked_reason text, accounts_on_device bigint, user_isolated boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  PERFORM public.siem_log('admin_action', 'low', auth.uid(), format('Viewed devices (%s%s)', coalesce(p_filter, 'recent'), CASE WHEN p_user IS NOT NULL THEN ', one account' ELSE '' END),
    jsonb_build_object('filter', p_filter, 'user_id', p_user), 'audit', 'device_view:' || auth.uid() || ':' || current_date, NULL);
  RETURN QUERY
  SELECT d.id, d.user_id, p.full_name, u.email::text, d.label, d.platform, d.browser, d.form_factor, d.installed, d.app_version,
         d.approx_lat, d.approx_lng, d.country_code, d.first_seen, d.last_seen, d.seen_count, d.status, d.block_scope, d.blocked_reason,
         (SELECT count(DISTINCT x.user_id) FROM user_devices x WHERE x.device_hash = d.device_hash),
         EXISTS (SELECT 1 FROM isolated_users i WHERE i.user_id = d.user_id AND i.status = 'isolated')
    FROM user_devices d JOIN profiles p ON p.id = d.user_id LEFT JOIN auth.users u ON u.id = d.user_id
   WHERE (p_user IS NULL OR d.user_id = p_user)
     AND (coalesce(p_search, '') = '' OR p.full_name ILIKE '%' || p_search || '%' OR u.email ILIKE '%' || p_search || '%' OR p.phone ILIKE '%' || p_search || '%')
     AND CASE coalesce(p_filter, 'recent')
           WHEN 'blocked' THEN d.status = 'blocked'
           WHEN 'shared' THEN (SELECT count(DISTINCT x.user_id) FROM user_devices x WHERE x.device_hash = d.device_hash) >= 2
           WHEN 'new' THEN d.first_seen > now() - interval '24 hours'
           ELSE d.last_seen > now() - interval '30 days' END
   ORDER BY (d.status = 'blocked') DESC, d.last_seen DESC
   LIMIT 300;
END $$;
REVOKE ALL ON FUNCTION public.admin_devices(text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_devices(text, text, uuid) TO authenticated;

/** Block a device on its account, or on every account that used it. Signs it out at once. */
CREATE OR REPLACE FUNCTION public.admin_block_device(p_device uuid, p_scope text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d user_devices%ROWTYPE; r record; n int := 0; s int := 0;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF p_scope NOT IN ('account', 'all_accounts') THEN RAISE EXCEPTION 'INVALID_SCOPE'; END IF;
  IF length(trim(coalesce(p_reason, ''))) < 5 THEN RAISE EXCEPTION 'REASON_REQUIRED: give a reason (kept in the audit log)'; END IF;
  SELECT * INTO d FROM user_devices WHERE id = p_device FOR UPDATE;
  IF d.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF d.user_id = auth.uid() THEN RAISE EXCEPTION 'OWN_DEVICE: you cannot block your own device'; END IF;
  IF p_scope = 'all_accounts' THEN
    INSERT INTO blocked_device_hashes (device_hash, reason, blocked_by) VALUES (d.device_hash, left(trim(p_reason), 300), auth.uid())
    ON CONFLICT (device_hash) DO UPDATE SET reason = EXCLUDED.reason, blocked_by = EXCLUDED.blocked_by, blocked_at = now();
  END IF;
  FOR r IN SELECT x.id FROM user_devices x WHERE x.id = d.id OR (p_scope = 'all_accounts' AND x.device_hash = d.device_hash) LOOP
    UPDATE user_devices SET status = 'blocked', block_scope = p_scope, blocked_reason = left(trim(p_reason), 300), blocked_by = auth.uid(), blocked_at = now() WHERE id = r.id;
    s := s + public.revoke_device_sessions(r.id);
    n := n + 1;
  END LOOP;
  PERFORM public.siem_log('admin_action', 'medium', d.user_id,
    format('Device blocked (%s, %s account%s): %s', d.label, n, CASE WHEN n > 1 THEN 's' ELSE '' END, left(trim(p_reason), 200)),
    jsonb_build_object('device_id', d.id, 'scope', p_scope, 'accounts', n, 'sessions_revoked', s), 'audit', NULL, NULL);
  RETURN jsonb_build_object('blocked', n, 'sessions_revoked', s);
END $$;
REVOKE ALL ON FUNCTION public.admin_block_device(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_block_device(uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_unblock_device(p_device uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d user_devices%ROWTYPE; n int;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF length(trim(coalesce(p_reason, ''))) < 5 THEN RAISE EXCEPTION 'REASON_REQUIRED: give a reason (kept in the audit log)'; END IF;
  SELECT * INTO d FROM user_devices WHERE id = p_device;
  IF d.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF d.block_scope = 'all_accounts' THEN
    DELETE FROM blocked_device_hashes WHERE device_hash = d.device_hash;
    UPDATE user_devices SET status = 'signed_out', block_scope = NULL, blocked_reason = NULL, blocked_by = NULL, blocked_at = NULL
     WHERE device_hash = d.device_hash AND status = 'blocked' AND block_scope = 'all_accounts';
  ELSE
    UPDATE user_devices SET status = 'signed_out', block_scope = NULL, blocked_reason = NULL, blocked_by = NULL, blocked_at = NULL WHERE id = d.id;
  END IF;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM public.siem_log('admin_action', 'medium', d.user_id, format('Device unblocked (%s): %s', d.label, left(trim(p_reason), 200)),
    jsonb_build_object('device_id', d.id, 'accounts', n), 'audit', NULL, NULL);
  RETURN jsonb_build_object('unblocked', n);
END $$;
REVOKE ALL ON FUNCTION public.admin_unblock_device(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_unblock_device(uuid, text) TO authenticated;

/** Retention: unused devices go after 180 days (blocked ones after a year), old session links after 60 days. */
CREATE OR REPLACE FUNCTION public.device_retention() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n int;
BEGIN
  DELETE FROM device_sessions WHERE created_at < now() - interval '60 days';
  DELETE FROM user_devices WHERE (status <> 'blocked' AND last_seen < now() - make_interval(days => public.device_setting('retention_days', 180)::int))
     OR (status = 'blocked' AND last_seen < now() - interval '365 days');
  GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM blocked_device_hashes b WHERE b.blocked_at < now() - interval '365 days'
     AND NOT EXISTS (SELECT 1 FROM user_devices d WHERE d.device_hash = b.device_hash);
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.device_retention() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('mboa-device-retention', '17 3 * * *', 'SELECT public.device_retention()');
  END IF;
END $$;

-- Device views in a user's data export.
CREATE OR REPLACE FUNCTION public.export_my_devices() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('label', label, 'platform', platform, 'browser', browser, 'form_factor', form_factor,
    'approx_area', CASE WHEN approx_lat IS NOT NULL THEN approx_lat || ', ' || approx_lng END, 'first_seen', first_seen, 'last_seen', last_seen, 'status', status)
    ORDER BY last_seen DESC), '[]'::jsonb)
  FROM user_devices WHERE user_id = auth.uid();
$$;
REVOKE ALL ON FUNCTION public.export_my_devices() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.export_my_devices() TO authenticated;
