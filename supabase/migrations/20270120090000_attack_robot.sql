-- The monthly attack test (docs/SECURITY.md): the Edge Function security-robot
-- tries to break in like a stranger and like a dishonest customer, with its own
-- throwaway accounts. This file holds its log book, its timer and the checks that
-- only the database can make. Safe to run twice.

ALTER TABLE public.security_scans DROP CONSTRAINT IF EXISTS security_scans_scan_type_check;
ALTER TABLE public.security_scans ADD CONSTRAINT security_scans_scan_type_check CHECK (scan_type IN ('full_scan', 'user_scan', 'ride_scan', 'payment_scan', 'auth_scan', 'behavior_scan', 'ai_analysis', 'attack_test'));

-- Opens a test: an administrator (at most one every 10 minutes) or the server.
CREATE OR REPLACE FUNCTION public.attack_test_start() RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE new_id uuid; last_at timestamptz;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('attack_test'));
  UPDATE security_scans SET status = 'failed', completed_at = now() WHERE scan_type = 'attack_test' AND status = 'running' AND started_at < now() - interval '10 minutes';
  SELECT max(started_at) INTO last_at FROM security_scans WHERE scan_type = 'attack_test' AND (status = 'running' OR (auth.uid() IS NOT NULL AND started_at > now() - interval '10 minutes'));
  IF last_at IS NOT NULL THEN RAISE EXCEPTION 'WAIT: a test ran a few minutes ago. Try again in 10 minutes.'; END IF;
  INSERT INTO security_scans (scan_type, status) VALUES ('attack_test', 'running') RETURNING id INTO new_id;
  IF auth.uid() IS NOT NULL THEN PERFORM siem_log('admin_action', 'low', auth.uid(), 'Attack test started by an administrator', '{}'::jsonb, 'audit'); END IF;
  RETURN new_id;
END $$;

-- What an attacker cannot see from outside: the locks themselves.
CREATE OR REPLACE FUNCTION public.attack_test_catalog() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE c jsonb := '[]'; n text;
BEGIN
  SELECT string_agg(relname, ', ') INTO n FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND NOT relrowsecurity;
  c := c || jsonb_build_object('id', 'db-rls', 'title', 'Every table has access rules', 'severity', 'critical', 'ok', n IS NULL, 'detail', n);
  SELECT string_agg(c2.relname, ', ') INTO n FROM pg_class c2 WHERE c2.relnamespace = 'public'::regnamespace AND c2.relkind IN ('v', 'm') AND (has_table_privilege('authenticated', c2.oid, 'INSERT,UPDATE,DELETE') OR has_table_privilege('anon', c2.oid, 'SELECT,INSERT,UPDATE,DELETE'));
  c := c || jsonb_build_object('id', 'db-views', 'title', 'Lists for users are read only', 'severity', 'critical', 'ok', n IS NULL, 'detail', n);
  SELECT string_agg(c2.relname, ', ') INTO n FROM pg_class c2 WHERE c2.relnamespace = 'public'::regnamespace AND c2.relkind = 'r' AND c2.relname NOT IN ('cameroonian_locations', 'countries', 'currencies') AND has_table_privilege('anon', c2.oid, 'SELECT,INSERT,UPDATE,DELETE');
  c := c || jsonb_build_object('id', 'db-anon-tables', 'title', 'Visitors reach only the three public tables', 'severity', 'high', 'ok', n IS NULL, 'detail', n);
  SELECT string_agg(p.proname, ', ') INTO n FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname NOT LIKE 't\_%' AND has_function_privilege('anon', p.oid, 'execute') AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
    AND p.proname <> ALL (ARRAY['shared_trip', 'accident_report_public', 'verify_tax_statement', 'errand_public', 'errand_review_page', 'rate_errand_link', 'parcel_public', 'ride_payment_info', 'public_summary', 'home_country', 'city_centres', 'waitlist_join', 'waitlist_leave', 'is_admin', 'is_client_request']);
  c := c || jsonb_build_object('id', 'db-anon-functions', 'title', 'Visitors can call only the public functions', 'severity', 'high', 'ok', n IS NULL, 'detail', n);
  SELECT string_agg(p.proname, ', ') INTO n FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef AND p.proname NOT LIKE 't\_%' AND coalesce(p.proconfig::text, '') NOT LIKE '%search_path%';
  c := c || jsonb_build_object('id', 'db-search-path', 'title', 'Functions with extra rights cannot be tricked', 'severity', 'high', 'ok', n IS NULL, 'detail', n);
  SELECT string_agg(tablename || ': ' || policyname, ', ') INTO n FROM pg_policies WHERE schemaname IN ('public', 'storage') AND coalesce(qual, '') || coalesce(with_check, '') ~ 'role\s*=\s*''admin''';
  c := c || jsonb_build_object('id', 'db-admin-code', 'title', 'Admin rules ask for the two-step code', 'severity', 'high', 'ok', n IS NULL, 'detail', n);
  SELECT string_agg(b.id, ', ') INTO n FROM storage.buckets b WHERE b.file_size_limit IS NULL OR b.allowed_mime_types IS NULL OR b.allowed_mime_types::text ~ 'html|svg|\*' OR (b.public AND b.id <> 'vendor-media');
  c := c || jsonb_build_object('id', 'db-files', 'title', 'File folders are private and limited', 'severity', 'high', 'ok', n IS NULL, 'detail', n);
  SELECT 'accounts: ' || count(*) INTO n FROM profiles p WHERE p.role = 'admin' AND NOT EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = p.id AND f.status = 'verified') HAVING count(*) > 0;
  c := c || jsonb_build_object('id', 'db-admin-mfa', 'title', 'Every administrator has two-step verification', 'severity', 'medium', 'ok', n IS NULL, 'detail', n);
  RETURN jsonb_build_object('checks', c, 'demo', coalesce((SELECT value::text = 'true' FROM app_settings WHERE key = 'demo_wallet_topups'), false),
    'tables', (SELECT jsonb_agg(relname ORDER BY relname) FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'v')),
    -- Read-only admin pages that need no argument: safe to knock on.
    'admin_functions', (SELECT jsonb_agg(DISTINCT p.proname) FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.provolatile = 's' AND p.pronargs = p.pronargdefaults AND (p.proname LIKE 'admin\_%' OR p.proname IN ('security_report', 'mfa_overview'))),
    'leftovers', (SELECT coalesce(jsonb_agg(id), '[]') FROM auth.users WHERE raw_app_meta_data ->> 'robot' = 'true'));
END $$;

-- How the robot's own accounts stand after the attacks.
CREATE OR REPLACE FUNCTION public.attack_test_state(p_ids uuid[]) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_object_agg(p.id, jsonb_build_object('role', p.role, 'name', p.full_name, 'wallet', p.wallet_balance, 'provider_status', p.provider_status, 'deluxe', p.deluxe_approved,
    'paid', (SELECT count(*) FROM payment_attempts a WHERE a.user_id = p.id AND a.status = 'success')))
  FROM profiles p JOIN auth.users u ON u.id = p.id WHERE p.id = ANY (p_ids) AND u.raw_app_meta_data ->> 'robot' = 'true';
$$;

-- Before the robot's accounts are deleted: its own attacks are not real alerts.
CREATE OR REPLACE FUNCTION public.attack_test_clean(p_ids uuid[]) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer; mine uuid[] := ARRAY(SELECT id FROM auth.users WHERE id = ANY (p_ids) AND raw_app_meta_data ->> 'robot' = 'true');
BEGIN
  UPDATE siem_events SET status = 'resolved' WHERE user_id = ANY (mine) AND status <> 'resolved';
  GET DIAGNOSTICS n = ROW_COUNT; RETURN n;
END $$;

-- Closes a test. Each hole becomes an alert; an alert whose hole is closed is resolved.
CREATE OR REPLACE FUNCTION public.attack_test_finish(p_id uuid, p_checks jsonb, p_summary text DEFAULT NULL, p_model text DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE f jsonb; bad integer; good integer; blocked integer;
BEGIN
  IF p_checks IS NULL OR jsonb_typeof(p_checks) <> 'array' OR jsonb_array_length(p_checks) = 0 THEN
    UPDATE security_scans SET status = 'failed', completed_at = now(), ai_summary = left(p_summary, 2000) WHERE id = p_id AND scan_type = 'attack_test';
    PERFORM siem_log('config_risk', 'medium', NULL, 'The attack test could not run', '{}'::jsonb, 'scan', 'attack:not-run', 'Start it again from Scans & isolation; if it fails twice, tell the technical team.');
    RETURN;
  END IF;
  SELECT count(*) FILTER (WHERE c -> 'ok' = 'false'), count(*) FILTER (WHERE c -> 'ok' = 'true'), count(*) FILTER (WHERE c -> 'ok' = 'null') INTO bad, good, blocked FROM jsonb_array_elements(p_checks) c;
  FOR f IN SELECT c FROM jsonb_array_elements(p_checks) c WHERE c -> 'ok' = 'false' LOOP
    PERFORM siem_log('config_risk', CASE WHEN f ->> 'severity' IN ('low', 'medium', 'high', 'critical') THEN f ->> 'severity' ELSE 'medium' END, NULL,
      left('Attack test failed: ' || (f ->> 'title'), 300), jsonb_build_object('check', f ->> 'id', 'detail', left(f ->> 'detail', 500)), 'scan', 'attack:' || (f ->> 'id'),
      'Do not wait for the next test: send this line to the technical team today.');
  END LOOP;
  UPDATE siem_events e SET status = 'resolved' WHERE e.status IN ('logged', 'investigating') AND (e.fingerprint = 'attack:not-run'
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_checks) c WHERE c -> 'ok' = 'true' AND e.fingerprint = 'attack:' || (c ->> 'id')));
  UPDATE security_scans SET status = 'completed', completed_at = now(), anomalies_found = bad, findings = p_checks, ai_model = p_model, score = security_posture(),
    severity_summary = jsonb_build_object('passed', good, 'failed', bad, 'not_tried', blocked), ai_summary = left(p_summary, 4000)
  WHERE id = p_id AND scan_type = 'attack_test';
END $$;

-- Every night: is a test due? One a month; a failed one is tried again the next night.
CREATE OR REPLACE FUNCTION public.attack_test_due() RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE last_ok timestamptz := (SELECT max(completed_at) FROM security_scans WHERE scan_type = 'attack_test' AND status = 'completed');
BEGIN
  IF last_ok > now() - interval '30 days' THEN RETURN false; END IF;
  IF last_ok < now() - interval '35 days' THEN
    PERFORM siem_log('config_risk', 'high', NULL, 'No attack test has finished for more than 35 days', '{}'::jsonb, 'scan', 'attack:not-run', 'Start it from Scans & isolation; if it fails, tell the technical team.');
  END IF;
  PERFORM call_function('security-robot');
  RETURN true;
END $$;

REVOKE ALL ON FUNCTION public.attack_test_start(), public.attack_test_catalog(), public.attack_test_state(uuid[]), public.attack_test_clean(uuid[]), public.attack_test_finish(uuid, jsonb, text, text), public.attack_test_due() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.attack_test_start() TO authenticated;
GRANT EXECUTE ON FUNCTION public.attack_test_start(), public.attack_test_catalog(), public.attack_test_state(uuid[]), public.attack_test_clean(uuid[]), public.attack_test_finish(uuid, jsonb, text, text), public.attack_test_due() TO service_role;

-- A second lock behind the row rules: signed-in users lose the write rights that no
-- rule uses (they already changed nothing, now they are refused outright).
DO $$ DECLARE t record; k text; BEGIN
  FOR t IN SELECT c.relname FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' LOOP
    FOREACH k IN ARRAY ARRAY['INSERT', 'UPDATE', 'DELETE'] LOOP
      IF NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = t.relname AND p.permissive = 'PERMISSIVE' AND p.cmd IN (k, 'ALL') AND p.roles && '{authenticated,public}'::name[]) THEN
        EXECUTE format('REVOKE %s ON public.%I FROM authenticated', k, t.relname);
      END IF;
    END LOOP;
    EXECUTE format('REVOKE TRUNCATE, REFERENCES, TRIGGER ON public.%I FROM authenticated', t.relname);
  END LOOP;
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
    ('mboa-scheduled', '* * * * *', 'SELECT public.scheduled_sweep()'),
    ('mboa-buses', '*/10 * * * *', 'SELECT public.bus_sweep()'),
    ('mboa-dispatch-clean', '50 3 * * *', 'SELECT public.dispatch_clean()'),
    ('mboa-household-reminders', '0 8 * * *', 'SELECT public.queue_household_reminders()')) x(name, at, cmd) LOOP
    PERFORM cron.schedule(t.name, t.at, t.cmd);
    n := n + 1;
  END LOOP;
  RETURN n;
END $function$;

REVOKE ALL ON FUNCTION public.ensure_timers() FROM PUBLIC, anon, authenticated;
SELECT public.ensure_timers();
