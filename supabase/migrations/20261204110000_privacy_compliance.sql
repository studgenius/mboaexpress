/*
  Privacy features for Cameroon's Law No. 2024/017 on personal data protection
  (see docs/DATA_PROTECTION.md for the full proposal):

  - consents: append-only record of what each person agreed to, and when
    (the law makes consent the default legal basis).
  - export_my_data(): a person's data in one JSON document (access right).
  - request_account_deletion() + process_due_deletions(): erasure after a
    7-day cooling-off period. Identity and contact data are removed;
    ride and payment records are kept but anonymised, because commercial
    records must be retained (Law 2010/021 art. 32).
  - purge_expired_personal_data(): deletes or reduces data past its retention
    period. Periods live in app_settings.retention so counsel can tune them.
  - security_incidents: register of breaches for the "inform the Authority
    and the data subject immediately" duty.
*/

BEGIN;

-- ---------------------------------------------------------------------------
-- Consents
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN (
    'terms', 'privacy_notice', 'location', 'marketing', 'trusted_contacts', 'driver_verification'
  )),
  version text NOT NULL,
  granted boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS consents_user_purpose_idx ON public.consents (user_id, purpose, created_at DESC);
ALTER TABLE public.consents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users read own consents" ON public.consents;
CREATE POLICY "Users read own consents" ON public.consents
  FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin());

CREATE OR REPLACE FUNCTION public.record_consent(p_purpose text, p_version text, p_granted boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF coalesce(trim(p_version), '') = '' THEN RAISE EXCEPTION 'MISSING_VERSION'; END IF;
  INSERT INTO consents (user_id, purpose, version, granted) VALUES (auth.uid(), p_purpose, left(p_version, 40), p_granted);
END;
$$;

-- Sign-up: same role safeguard as before, plus the terms / privacy-notice
-- consent the sign-up form requires (sent as accepted_terms_version).
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  requested text := lower(coalesce(NEW.raw_user_meta_data->>'role', 'customer'));
  terms text := NEW.raw_user_meta_data->>'accepted_terms_version';
BEGIN
  INSERT INTO public.profiles (id, full_name, phone, role)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', 'New User'),
    COALESCE(NEW.raw_user_meta_data->>'phone', ''),
    CASE WHEN requested IN ('customer', 'driver', 'owner') THEN requested ELSE 'customer' END
  )
  ON CONFLICT (id) DO NOTHING;

  IF coalesce(trim(terms), '') <> '' THEN
    INSERT INTO public.consents (user_id, purpose, version, granted)
    VALUES (NEW.id, 'terms', left(terms, 40), true), (NEW.id, 'privacy_notice', left(terms, 40), true);
  END IF;
  RETURN NEW;
END;
$$;

-- Latest decision per purpose.
CREATE OR REPLACE FUNCTION public.has_consent(p_user uuid, p_purpose text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT granted FROM consents WHERE user_id = p_user AND purpose = p_purpose
                   ORDER BY created_at DESC LIMIT 1), false);
$$;

-- ---------------------------------------------------------------------------
-- Access: export my data
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.export_my_data() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user uuid := auth.uid();
  result jsonb := jsonb_build_object('generated_at', now(), 'user_id', v_user);
  src record;
  rows jsonb;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;

  -- Every table that holds rows about a person, and the column that links them.
  FOR src IN SELECT * FROM (VALUES
      ('profiles', 'id'), ('ride_requests', 'user_id'), ('ride_requests', 'driver_id'),
      ('saved_places', 'user_id'), ('wallet_transactions', 'user_id'), ('payment_attempts', 'user_id'),
      ('sos_alerts', 'user_id'), ('emergency_contacts', 'user_id'), ('complaints', 'user_id'),
      ('notification_preferences', 'user_id'), ('user_languages', 'user_id'), ('user_locations', 'user_id'),
      ('provider_applications', 'user_id'), ('driver_applications', 'driver_id'),
      ('provider_documents', 'provider_id'), ('provider_vehicles', 'provider_id'),
      ('driver_earnings', 'driver_id'), ('ride_reviews', 'reviewer_id'), ('corides', 'owner_id'),
      ('incident_reports', 'reporter_id'), ('consents', 'user_id'), ('data_requests', 'user_id')
    ) AS t(tbl, col)
  LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = src.tbl AND column_name = src.col) THEN
      EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) FROM public.%I t WHERE t.%I = $1',
                     src.tbl, src.col) INTO rows USING v_user;
      result := result || jsonb_build_object(src.tbl || CASE WHEN src.col IN ('driver_id', 'provider_id') AND src.tbl = 'ride_requests' THEN '_as_driver' ELSE '' END, rows);
    END IF;
  END LOOP;
  RETURN result;
END;
$$;

-- ---------------------------------------------------------------------------
-- Erasure: request now, processed after a cooling-off period
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.data_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('deletion', 'export')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'cancelled', 'completed')),
  requested_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  -- Steps outside the database (auth account, stored files) for the operator.
  follow_up text
);
ALTER TABLE public.data_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users read own data requests" ON public.data_requests;
CREATE POLICY "Users read own data requests" ON public.data_requests
  FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin());

CREATE OR REPLACE FUNCTION public.request_account_deletion() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r data_requests%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO r FROM data_requests WHERE user_id = auth.uid() AND kind = 'deletion' AND status = 'pending';
  IF NOT FOUND THEN
    INSERT INTO data_requests (user_id, kind) VALUES (auth.uid(), 'deletion') RETURNING * INTO r;
  END IF;
  RETURN jsonb_build_object('request_id', r.id, 'requested_at', r.requested_at,
                            'effective_after', r.requested_at + interval '7 days');
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_account_deletion() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE data_requests SET status = 'cancelled'
  WHERE user_id = auth.uid() AND kind = 'deletion' AND status = 'pending';
$$;

-- Server only. Anonymises one person; keeps transaction records.
CREATE OR REPLACE FUNCTION public.anonymize_user(p_user uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t text;
BEGIN
  UPDATE profiles SET full_name = 'Deleted user', phone = '', vehicle_type = NULL, vehicle_plate = NULL,
                      city = NULL, region = NULL, is_online = false
  WHERE id = p_user;

  -- Data with no retention duty: deleted.
  FOREACH t IN ARRAY ARRAY['saved_places', 'user_locations', 'emergency_contacts',
                           'notification_preferences', 'user_languages', 'ride_quotes'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('DELETE FROM public.%I WHERE user_id = $1', t) USING p_user;
    END IF;
  END LOOP;

  -- Records kept for legal / accounting reasons: identity stripped.
  UPDATE ride_requests SET pickup_note = NULL, pickup_landmark = NULL,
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
$$;

-- Server only (scheduled daily). Returns how many requests were completed.
CREATE OR REPLACE FUNCTION public.process_due_deletions(p_grace interval DEFAULT interval '7 days')
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; n integer := 0;
BEGIN
  FOR r IN SELECT * FROM data_requests
           WHERE kind = 'deletion' AND status = 'pending' AND requested_at <= now() - p_grace
           FOR UPDATE SKIP LOCKED
  LOOP
    PERFORM anonymize_user(r.user_id);
    UPDATE data_requests
    SET status = 'completed', completed_at = now(),
        follow_up = 'Ban the auth account and replace its email (Auth admin API); delete files in storage bucket driver-documents/' || r.user_id
    WHERE id = r.id;
    n := n + 1;
  END LOOP;
  RETURN n;
END;
$$;

-- ---------------------------------------------------------------------------
-- Retention
-- ---------------------------------------------------------------------------
INSERT INTO public.app_settings (key, value) VALUES ('retention', jsonb_build_object(
  'location_days', 30,          -- last-known positions
  'ride_quotes_days', 7,        -- unused price quotes
  'ride_messages_days', 180,    -- in-trip chat
  'sos_days', 365,              -- emergency alerts (kept a year for investigations)
  'trip_coordinates_days', 90,  -- exact pickup/drop-off points on rides
  'payment_phone_days', 90,     -- phone number on payment attempts
  'security_events_days', 365
)) ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.purge_expired_personal_data() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  cfg jsonb := coalesce((SELECT value FROM app_settings WHERE key = 'retention'), '{}'::jsonb);
  days int;
  n int;
  report jsonb := '{}'::jsonb;
BEGIN
  days := coalesce((cfg->>'location_days')::int, 30);
  DELETE FROM user_locations WHERE updated_at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT; report := report || jsonb_build_object('user_locations', n);

  days := coalesce((cfg->>'ride_quotes_days')::int, 7);
  DELETE FROM ride_quotes WHERE created_at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT; report := report || jsonb_build_object('ride_quotes', n);

  days := coalesce((cfg->>'ride_messages_days')::int, 180);
  DELETE FROM ride_messages WHERE created_at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT; report := report || jsonb_build_object('ride_messages', n);

  days := coalesce((cfg->>'sos_days')::int, 365);
  DELETE FROM sos_alerts WHERE created_at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT; report := report || jsonb_build_object('sos_alerts', n);

  days := coalesce((cfg->>'trip_coordinates_days')::int, 90);
  UPDATE ride_requests SET pickup_lat = NULL, pickup_lng = NULL, destination_lat = NULL, destination_lng = NULL
  WHERE created_at < now() - make_interval(days => days) AND pickup_lat IS NOT NULL;
  GET DIAGNOSTICS n = ROW_COUNT; report := report || jsonb_build_object('ride_coordinates', n);

  days := coalesce((cfg->>'payment_phone_days')::int, 90);
  UPDATE payment_attempts SET phone = 'redacted'
  WHERE created_at < now() - make_interval(days => days) AND phone NOT IN ('redacted', 'deleted');
  GET DIAGNOSTICS n = ROW_COUNT; report := report || jsonb_build_object('payment_phones', n);

  days := coalesce((cfg->>'security_events_days')::int, 365);
  DELETE FROM siem_events WHERE created_at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT; report := report || jsonb_build_object('siem_events', n);

  RETURN report;
END;
$$;

-- ---------------------------------------------------------------------------
-- Breach register
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.security_incidents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  detected_at timestamptz NOT NULL DEFAULT now(),
  description text NOT NULL,
  data_categories text[] NOT NULL DEFAULT '{}',
  people_affected integer,
  authority_notified_at timestamptz,
  people_notified_at timestamptz,
  remediation text,
  created_by uuid DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE SET NULL
);
ALTER TABLE public.security_incidents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins manage security incidents" ON public.security_incidents;
CREATE POLICY "Admins manage security incidents" ON public.security_incidents
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

-- ---------------------------------------------------------------------------
-- Permissions and schedule
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.record_consent(text, text, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.export_my_data() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.request_account_deletion() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cancel_account_deletion() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_consent(text, text, boolean), public.export_my_data(),
  public.request_account_deletion(), public.cancel_account_deletion() TO authenticated;

REVOKE ALL ON FUNCTION public.has_consent(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.anonymize_user(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.process_due_deletions(interval) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.purge_expired_personal_data() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.has_consent(uuid, text), public.anonymize_user(uuid),
  public.process_due_deletions(interval), public.purge_expired_personal_data() TO service_role;

COMMIT;

-- Daily clean-up with pg_cron when the extension is enabled (Supabase:
-- Database > Extensions > pg_cron). Skipped silently otherwise.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('mboaexpress-privacy-daily', '30 2 * * *',
      'SELECT public.process_due_deletions(); SELECT public.purge_expired_personal_data();');
  END IF;
END $$;
