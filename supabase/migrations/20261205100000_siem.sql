/*
  Security Center (SIEM) for the admin account.

  Replaces the demo SIEM (hard-coded findings) with real detection:
  - siem_log(): the only way events are written. Events are deduplicated by
    fingerprint while open, store masked identities only, and cannot be
    inserted, edited or deleted from the app (admins may only change status).
  - Real-time detectors (triggers): booking velocity, injection/XSS probes,
    payment failures, one mobile-money number shared by many accounts, large
    payments, wallet credit spikes, card numbers in chat or complaints
    (masked before they are stored), Mobile Money PIN/OTP scam phrases,
    role and provider-status changes.
  - run_security_scan(): periodic checks (statistical payment anomalies,
    stuck payments, dormant-account bursts, privacy-law deadlines, risky
    configuration, drivers approved without verified documents).
  - security_posture() score and security_report() for the dashboard and the
    AI analyst (supabase/functions/siem-analyst).
  - Isolation is now enforced: an isolated account cannot book, pay, top up
    or accept rides until an admin releases it.
  Safe to run more than once.
*/

-- ---------------------------------------------------------------------------
-- Event table changes
-- ---------------------------------------------------------------------------
ALTER TABLE public.siem_events DROP CONSTRAINT IF EXISTS siem_events_event_type_check;
ALTER TABLE public.siem_events ADD CONSTRAINT siem_events_event_type_check CHECK (event_type IN (
  'failed_login', 'suspicious_activity', 'rate_limit_hit', 'blocked_request', 'ai_anomaly',
  'data_breach_attempt', 'privilege_escalation', 'sql_injection', 'xss_attempt', 'brute_force',
  'payment_anomaly', 'wallet_anomaly', 'pii_exposure', 'fraud_scam', 'account_takeover_risk',
  'admin_action', 'policy_violation', 'config_risk'));

ALTER TABLE public.siem_events
  ADD COLUMN IF NOT EXISTS fingerprint text,
  ADD COLUMN IF NOT EXISTS recommended_action text,
  ADD COLUMN IF NOT EXISTS occurrences integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS last_seen_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS resolved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS resolved_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS siem_events_open_fingerprint
  ON public.siem_events (fingerprint) WHERE fingerprint IS NOT NULL AND status IN ('logged', 'investigating');
CREATE INDEX IF NOT EXISTS idx_siem_events_user ON public.siem_events (user_id);

-- The log is written by the system only.
DROP POLICY IF EXISTS "Admins can insert siem events" ON public.siem_events;

CREATE OR REPLACE FUNCTION public.siem_events_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE new_status text := NEW.status;
BEGIN
  IF public.is_client_request() THEN
    NEW := OLD;
    NEW.status := new_status;
  END IF;
  IF NEW.status = 'resolved' AND OLD.status IS DISTINCT FROM 'resolved' THEN
    NEW.resolved_at := now();
    NEW.resolved_by := auth.uid();
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS siem_events_guard ON public.siem_events;
CREATE TRIGGER siem_events_guard BEFORE UPDATE ON public.siem_events
  FOR EACH ROW EXECUTE FUNCTION public.siem_events_guard();

-- Scans are written by run_security_scan / the AI analyst only.
DROP POLICY IF EXISTS "Admins can insert security scans" ON public.security_scans;
DROP POLICY IF EXISTS "Admins can update security scans" ON public.security_scans;
ALTER TABLE public.security_scans ADD COLUMN IF NOT EXISTS score integer;
ALTER TABLE public.security_scans ADD COLUMN IF NOT EXISTS ai_model text;
ALTER TABLE public.security_scans DROP CONSTRAINT IF EXISTS security_scans_scan_type_check;
ALTER TABLE public.security_scans ADD CONSTRAINT security_scans_scan_type_check CHECK (scan_type IN (
  'full_scan', 'user_scan', 'ride_scan', 'payment_scan', 'auth_scan', 'behavior_scan', 'ai_analysis'));

-- Thresholds the admin can tune without a code change.
INSERT INTO public.app_settings (key, value) VALUES ('siem_thresholds', jsonb_build_object(
  'rides_10min', 6,
  'failed_payments_1h', 3,
  'shared_phone_accounts_7d', 3,
  'large_payment_xaf', 200000,
  'wallet_credit_24h_xaf', 500000,
  'stuck_payment_minutes', 30,
  'max_admins', 3))
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.siem_threshold(p_key text, p_default numeric)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE((SELECT (value ->> p_key)::numeric FROM app_settings WHERE key = 'siem_thresholds'), p_default);
$$;

-- ---------------------------------------------------------------------------
-- Masking helpers (identities in the log are never stored in clear)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mask_email(p text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p IS NULL OR position('@' in p) = 0 THEN NULL
              ELSE left(p, 1) || '***@' || split_part(p, '@', 2) END;
$$;

CREATE OR REPLACE FUNCTION public.mask_phone(p text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p IS NULL OR length(regexp_replace(p, '\D', '', 'g')) < 4 THEN NULL
              ELSE '••••' || right(regexp_replace(p, '\D', '', 'g'), 4) END;
$$;

-- Masks digits in free text so excerpts never carry numbers (codes, phones).
CREATE OR REPLACE FUNCTION public.mask_digits(p text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT left(regexp_replace(COALESCE(p, ''), '\d', '•', 'g'), 120);
$$;

CREATE OR REPLACE FUNCTION public.luhn_valid(p_digits text)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE s int := 0; d int; i int; n int := length(p_digits);
BEGIN
  IF p_digits !~ '^\d{13,19}$' THEN RETURN false; END IF;
  FOR i IN 0 .. n - 1 LOOP
    d := substr(p_digits, n - i, 1)::int;
    IF i % 2 = 1 THEN d := d * 2; IF d > 9 THEN d := d - 9; END IF; END IF;
    s := s + d;
  END LOOP;
  RETURN s % 10 = 0;
END $$;

-- Replaces every valid card number with "•••• 1234". Returns the new text.
CREATE OR REPLACE FUNCTION public.mask_card_numbers(p text)
RETURNS text LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE m text[]; digits text; out text := p;
BEGIN
  IF p IS NULL THEN RETURN NULL; END IF;
  FOR m IN SELECT regexp_matches(p, '(?:\d[ -]?){12,18}\d', 'g') LOOP
    digits := regexp_replace(m[1], '\D', '', 'g');
    IF public.luhn_valid(digits) THEN
      out := replace(out, m[1], '•••• ' || right(digits, 4));
    END IF;
  END LOOP;
  RETURN out;
END $$;

-- 'sql_injection', 'xss_attempt' or NULL. Queries are parameterised, so a
-- match is evidence of probing, not of a successful attack.
CREATE OR REPLACE FUNCTION public.siem_probe_kind(p text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN p IS NULL THEN NULL
    WHEN p ~* '(<\s*script|javascript\s*:|<\s*iframe|<\s*svg[^>]*on\w+\s*=|<\s*img[^>]*on\w+\s*=|\mon(error|load)\s*=)' THEN 'xss_attempt'
    WHEN p ~* '(''\s*(or|and)\s+''?\w*''?\s*=\s*''?\w|union\s+(all\s+)?select|;\s*(drop|delete|truncate|alter|update)\s|\mpg_sleep\s*\(|\minformation_schema\M|--\s*$)' THEN 'sql_injection'
    ELSE NULL END;
$$;

-- Mobile Money PIN / OTP requests in French or English: the most common
-- scam pattern on mobile money ("give me the code you just received").
CREATE OR REPLACE FUNCTION public.siem_scam_phrase(p text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT COALESCE(p ~* '(code\s+(secret|pin|otp|de\s+confirmation|de\s+validation|re[cç]u)|mot\s+de\s+passe|\mpin\M|\motp\M|password|secret\s+code|verification\s+code|#150|\*126|\*150)', false);
$$;

-- ---------------------------------------------------------------------------
-- The single writer
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.siem_log(
  p_type text, p_severity text, p_user uuid, p_description text,
  p_metadata jsonb DEFAULT '{}'::jsonb, p_source text DEFAULT 'detector',
  p_fingerprint text DEFAULT NULL, p_action text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  existing siem_events;
  rank_of constant jsonb := '{"low":1,"medium":2,"high":3,"critical":4}';
  new_id uuid;
BEGIN
  IF p_fingerprint IS NOT NULL THEN
    SELECT * INTO existing FROM siem_events
     WHERE fingerprint = p_fingerprint AND status IN ('logged', 'investigating') FOR UPDATE;
    IF FOUND THEN
      UPDATE siem_events SET
        occurrences = occurrences + 1,
        last_seen_at = now(),
        description = p_description,
        metadata = COALESCE(metadata, '{}'::jsonb) || COALESCE(p_metadata, '{}'::jsonb),
        severity = CASE WHEN (rank_of ->> p_severity)::int > (rank_of ->> severity)::int THEN p_severity ELSE severity END
      WHERE id = existing.id;
      RETURN existing.id;
    END IF;
  END IF;

  INSERT INTO siem_events (event_type, severity, user_id, user_email, description, metadata, source, status, fingerprint, recommended_action)
  VALUES (p_type, p_severity, p_user,
          (SELECT public.mask_email(email) FROM auth.users WHERE id = p_user),
          p_description, COALESCE(p_metadata, '{}'::jsonb), p_source, 'logged', p_fingerprint, p_action)
  RETURNING id INTO new_id;
  RETURN new_id;
END $$;
REVOKE ALL ON FUNCTION public.siem_log(text, text, uuid, text, jsonb, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.siem_log(text, text, uuid, text, jsonb, text, text, text) FROM anon, authenticated;

-- ---------------------------------------------------------------------------
-- Real-time detectors. A detector must never break the user's action, so
-- each one swallows its own errors.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.siem_on_ride()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n int; lim int := public.siem_threshold('rides_10min', 6); probe text;
BEGIN
  BEGIN
    IF NEW.user_id IS NOT NULL THEN
      SELECT count(*) INTO n FROM ride_requests
       WHERE user_id = NEW.user_id AND created_at > now() - interval '10 minutes';
      IF n >= lim THEN
        PERFORM public.siem_log('suspicious_activity', CASE WHEN n >= lim * 2 THEN 'high' ELSE 'medium' END, NEW.user_id,
          format('%s bookings in 10 minutes from one account (possible bot or fake bookings)', n),
          jsonb_build_object('bookings_10min', n, 'threshold', lim), 'detector',
          'ride_velocity:' || NEW.user_id || ':' || to_char(now(), 'YYYYMMDDHH24'),
          'Check the bookings; isolate the account if they are not genuine.');
      END IF;
    END IF;

    probe := COALESCE(public.siem_probe_kind(NEW.pickup), public.siem_probe_kind(NEW.destination),
                      public.siem_probe_kind(NEW.pickup_note), public.siem_probe_kind(NEW.package_description),
                      public.siem_probe_kind(NEW.flight_number));
    IF probe IS NOT NULL THEN
      PERFORM public.siem_log(probe, 'medium', NEW.user_id,
        format('Attack pattern (%s) typed into a booking form; it was stored as plain text and had no effect', replace(probe, '_', ' ')),
        jsonb_build_object('table', 'ride_requests', 'ride_id', NEW.id), 'detector',
        'probe:' || COALESCE(NEW.user_id::text, 'anon') || ':' || probe || ':' || current_date,
        'Repeated probes from one account suggest a deliberate attack: isolate it.');
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'siem_on_ride: %', SQLERRM;
  END;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS siem_on_ride ON public.ride_requests;
CREATE TRIGGER siem_on_ride AFTER INSERT ON public.ride_requests
  FOR EACH ROW EXECUTE FUNCTION public.siem_on_ride();

CREATE OR REPLACE FUNCTION public.siem_on_payment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  n int;
  fails int := public.siem_threshold('failed_payments_1h', 3);
  shared int := public.siem_threshold('shared_phone_accounts_7d', 3);
  large int := public.siem_threshold('large_payment_xaf', 200000);
BEGIN
  BEGIN
    IF TG_OP = 'INSERT' THEN
      IF NEW.amount >= large THEN
        PERFORM public.siem_log('payment_anomaly', 'medium', NEW.user_id,
          format('Large %s payment of %s XAF started', NEW.purpose, NEW.amount),
          jsonb_build_object('reference', NEW.reference, 'amount', NEW.amount, 'operator', NEW.operator), 'detector',
          'large_payment:' || NEW.reference, 'Confirm the payment is expected for this account.');
      END IF;
      IF NEW.phone IS NOT NULL THEN
        SELECT count(DISTINCT user_id) INTO n FROM payment_attempts
         WHERE phone = NEW.phone AND created_at > now() - interval '7 days';
        IF n >= shared THEN
          PERFORM public.siem_log('fraud_scam', 'high', NEW.user_id,
            format('One mobile money number (%s) used by %s different accounts in 7 days', public.mask_phone(NEW.phone), n),
            jsonb_build_object('phone', public.mask_phone(NEW.phone), 'accounts', n), 'detector',
            'shared_phone:' || md5(NEW.phone),
            'Possible money mule or stolen number: review the accounts and isolate if needed.');
        END IF;
      END IF;
    ELSIF NEW.status = 'failed' AND OLD.status IS DISTINCT FROM 'failed' THEN
      SELECT count(*) INTO n FROM payment_attempts
       WHERE user_id = NEW.user_id AND status = 'failed' AND updated_at > now() - interval '1 hour';
      IF n >= fails THEN
        PERFORM public.siem_log('payment_anomaly', CASE WHEN n >= fails * 2 THEN 'high' ELSE 'medium' END, NEW.user_id,
          format('%s failed mobile money payments in one hour', n),
          jsonb_build_object('failed_1h', n, 'last_reason', left(COALESCE(NEW.failure_reason, ''), 80)), 'detector',
          'payment_failures:' || NEW.user_id || ':' || to_char(now(), 'YYYYMMDDHH24'),
          'Could be someone testing numbers or a provider outage: compare with other users.');
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'siem_on_payment: %', SQLERRM;
  END;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS siem_on_payment ON public.payment_attempts;
CREATE TRIGGER siem_on_payment AFTER INSERT OR UPDATE OF status ON public.payment_attempts
  FOR EACH ROW EXECUTE FUNCTION public.siem_on_payment();

CREATE OR REPLACE FUNCTION public.siem_on_wallet()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE total bigint; lim int := public.siem_threshold('wallet_credit_24h_xaf', 500000);
BEGIN
  BEGIN
    IF NEW.direction = 'credit' AND NEW.status = 'completed' THEN
      SELECT COALESCE(sum(amount), 0) INTO total FROM wallet_transactions
       WHERE user_id = NEW.user_id AND direction = 'credit' AND status = 'completed'
         AND created_at > now() - interval '24 hours';
      IF total >= lim THEN
        PERFORM public.siem_log('wallet_anomaly', 'high', NEW.user_id,
          format('%s XAF credited to one wallet in 24 hours', total),
          jsonb_build_object('credited_24h', total, 'threshold', lim), 'detector',
          'wallet_spike:' || NEW.user_id || ':' || current_date,
          'Check the source of funds before allowing withdrawals or transfers.');
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'siem_on_wallet: %', SQLERRM;
  END;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS siem_on_wallet ON public.wallet_transactions;
CREATE TRIGGER siem_on_wallet AFTER INSERT OR UPDATE OF status ON public.wallet_transactions
  FOR EACH ROW EXECUTE FUNCTION public.siem_on_wallet();

-- Chat: card numbers are masked before they are stored; PIN/OTP requests
-- are flagged. Runs BEFORE INSERT so the clear number never reaches disk.
CREATE OR REPLACE FUNCTION public.siem_on_message()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE masked text;
BEGIN
  BEGIN
    masked := public.mask_card_numbers(NEW.body);
    IF masked IS DISTINCT FROM NEW.body THEN
      NEW.body := masked;
      PERFORM public.siem_log('pii_exposure', 'medium', NEW.sender_id,
        'A bank card number was typed in trip chat; it was masked before being stored',
        jsonb_build_object('ride_id', NEW.ride_id), 'detector',
        'card_in_chat:' || NEW.sender_id || ':' || current_date,
        'No action needed for the data; remind users never to share card details.');
    END IF;
    IF public.siem_scam_phrase(NEW.body) THEN
      PERFORM public.siem_log('fraud_scam', 'high', NEW.sender_id,
        format('Possible Mobile Money PIN/code request in trip chat (%s): "%s"', NEW.sender_role, public.mask_digits(NEW.body)),
        jsonb_build_object('ride_id', NEW.ride_id, 'sender_role', NEW.sender_role), 'detector',
        'pin_scam:' || NEW.sender_id || ':' || current_date,
        'Read the conversation; if confirmed, isolate the sender and warn the other party.');
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'siem_on_message: %', SQLERRM;
  END;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS siem_on_message ON public.ride_messages;
CREATE TRIGGER siem_on_message BEFORE INSERT ON public.ride_messages
  FOR EACH ROW EXECUTE FUNCTION public.siem_on_message();

CREATE OR REPLACE FUNCTION public.siem_on_complaint()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE masked text;
BEGIN
  BEGIN
    masked := public.mask_card_numbers(NEW.description);
    IF masked IS DISTINCT FROM NEW.description THEN
      NEW.description := masked;
      PERFORM public.siem_log('pii_exposure', 'low', NEW.user_id,
        'A bank card number was typed in a complaint; it was masked before being stored',
        jsonb_build_object('complaint_id', NEW.id), 'detector', 'card_in_complaint:' || NEW.id, NULL);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'siem_on_complaint: %', SQLERRM;
  END;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS siem_on_complaint ON public.complaints;
CREATE TRIGGER siem_on_complaint BEFORE INSERT ON public.complaints
  FOR EACH ROW EXECUTE FUNCTION public.siem_on_complaint();

CREATE OR REPLACE FUNCTION public.siem_on_profile()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE probe text := public.siem_probe_kind(NEW.full_name);
BEGIN
  BEGIN
    IF probe IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.full_name IS DISTINCT FROM OLD.full_name) THEN
      PERFORM public.siem_log(probe, 'medium', NEW.id,
        format('Attack pattern (%s) used as a profile name; it is shown as plain text', replace(probe, '_', ' ')),
        '{}'::jsonb, 'detector', 'profile_probe:' || NEW.id,
        'Ask the user to change the name or isolate the account if it keeps happening.');
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.role IS DISTINCT FROM OLD.role THEN
      PERFORM public.siem_log('admin_action', CASE WHEN NEW.role = 'admin' THEN 'high' ELSE 'low' END, NEW.id,
        format('Role changed from %s to %s', OLD.role, NEW.role),
        jsonb_build_object('changed_by', auth.uid(), 'from', OLD.role, 'to', NEW.role), 'audit',
        'role_change:' || NEW.id || ':' || NEW.role,
        CASE WHEN NEW.role = 'admin' THEN 'Confirm this new administrator was approved.' END);
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.provider_status IS DISTINCT FROM OLD.provider_status
       AND NEW.provider_status IN ('approved', 'active', 'suspended', 'deactivated') THEN
      PERFORM public.siem_log('admin_action', 'low', NEW.id,
        format('Provider status changed from %s to %s', OLD.provider_status, NEW.provider_status),
        jsonb_build_object('changed_by', auth.uid()), 'audit', NULL, NULL);
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'siem_on_profile: %', SQLERRM;
  END;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS siem_on_profile ON public.profiles;
CREATE TRIGGER siem_on_profile AFTER INSERT OR UPDATE OF full_name, role, provider_status ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.siem_on_profile();

-- ---------------------------------------------------------------------------
-- Isolation (enforced, not just listed)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_isolated(p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p_user IS NOT NULL AND EXISTS (SELECT 1 FROM isolated_users WHERE user_id = p_user AND status = 'isolated');
$$;

CREATE OR REPLACE FUNCTION public.guard_isolated_account()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE who uuid;
BEGIN
  IF public.is_admin() THEN RETURN NEW; END IF;
  -- Record fields are resolved at run time, so each table gets its own branch.
  IF TG_TABLE_NAME = 'ride_requests' THEN
    IF TG_OP = 'UPDATE' THEN
      IF NEW.driver_id IS NOT DISTINCT FROM OLD.driver_id THEN RETURN NEW; END IF;
      who := NEW.driver_id;
    ELSE
      who := NEW.user_id;
    END IF;
  ELSIF TG_TABLE_NAME = 'wallet_transactions' THEN
    IF NEW.direction <> 'credit' THEN RETURN NEW; END IF;
    who := NEW.user_id;
  ELSE
    who := NEW.user_id;
  END IF;
  IF public.is_isolated(who) THEN
    RAISE EXCEPTION 'ACCOUNT_RESTRICTED: this account is under security review. Contact support.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_isolated_ride ON public.ride_requests;
CREATE TRIGGER guard_isolated_ride BEFORE INSERT OR UPDATE OF driver_id ON public.ride_requests
  FOR EACH ROW EXECUTE FUNCTION public.guard_isolated_account();
DROP TRIGGER IF EXISTS guard_isolated_payment ON public.payment_attempts;
CREATE TRIGGER guard_isolated_payment BEFORE INSERT ON public.payment_attempts
  FOR EACH ROW EXECUTE FUNCTION public.guard_isolated_account();
DROP TRIGGER IF EXISTS guard_isolated_wallet ON public.wallet_transactions;
CREATE TRIGGER guard_isolated_wallet BEFORE INSERT ON public.wallet_transactions
  FOR EACH ROW EXECUTE FUNCTION public.guard_isolated_account();

CREATE OR REPLACE FUNCTION public.isolate_user(p_user uuid, p_reason text, p_severity text DEFAULT 'high')
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE new_id uuid; target profiles;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF p_user = auth.uid() THEN RAISE EXCEPTION 'CANNOT_ISOLATE_SELF'; END IF;
  SELECT * INTO target FROM profiles WHERE id = p_user;
  IF NOT FOUND THEN RAISE EXCEPTION 'USER_NOT_FOUND'; END IF;
  IF target.role = 'admin' THEN RAISE EXCEPTION 'CANNOT_ISOLATE_ADMIN'; END IF;
  IF public.is_isolated(p_user) THEN
    SELECT id INTO new_id FROM isolated_users WHERE user_id = p_user AND status = 'isolated' LIMIT 1;
    RETURN new_id;
  END IF;
  INSERT INTO isolated_users (user_id, user_name, user_email, reason, severity, isolated_by)
  VALUES (p_user, target.full_name, (SELECT public.mask_email(email) FROM auth.users WHERE id = p_user),
          left(p_reason, 500), COALESCE(p_severity, 'high'), 'admin')
  RETURNING id INTO new_id;
  PERFORM public.siem_log('admin_action', 'low', p_user, 'Account isolated: ' || left(p_reason, 200),
    jsonb_build_object('by', auth.uid()), 'audit', NULL, NULL);
  RETURN new_id;
END $$;

CREATE OR REPLACE FUNCTION public.release_user(p_isolation uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE rec isolated_users;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  UPDATE isolated_users SET status = 'released', released_at = now()
   WHERE id = p_isolation AND status = 'isolated' RETURNING * INTO rec;
  IF FOUND THEN
    PERFORM public.siem_log('admin_action', 'low', rec.user_id, 'Account released from isolation',
      jsonb_build_object('by', auth.uid()), 'audit', NULL, NULL);
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.isolate_user(uuid, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.release_user(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.isolate_user(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.release_user(uuid) TO authenticated;

-- Isolations go through the functions above (audited, admins protected).
DROP POLICY IF EXISTS "Admins can insert isolated users" ON public.isolated_users;
DROP POLICY IF EXISTS "Admins can update isolated users" ON public.isolated_users;

-- ---------------------------------------------------------------------------
-- Score, scan and report
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.security_posture()
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT greatest(0, 100 - least(100, COALESCE(sum(CASE severity
           WHEN 'critical' THEN 20 WHEN 'high' THEN 8 WHEN 'medium' THEN 3 ELSE 1 END), 0)))::int
    FROM siem_events WHERE status IN ('logged', 'investigating') AND event_type <> 'admin_action';
$$;

CREATE OR REPLACE FUNCTION public.run_security_scan()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  findings jsonb := '[]'::jsonb;
  r record;
  n int;
  scan_id uuid;
  score int;
  sev jsonb;
  lim_rides int := public.siem_threshold('rides_10min', 6);
  lim_fail int := public.siem_threshold('failed_payments_1h', 3);
  lim_stuck int := public.siem_threshold('stuck_payment_minutes', 30);
  lim_admins int := public.siem_threshold('max_admins', 3);
  ttl int;
BEGIN
  -- Signed-in non-admins are refused; service role and pg_cron have no user.
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501';
  END IF;

  -- 1. Booking bursts in the last 24 hours (catches anything the trigger missed).
  FOR r IN
    SELECT user_id, date_bin('10 minutes', created_at, timestamptz '2000-01-01') AS slot, count(*) AS c
      FROM ride_requests
     WHERE created_at > now() - interval '24 hours' AND user_id IS NOT NULL
     GROUP BY 1, 2 HAVING count(*) >= lim_rides
  LOOP
    PERFORM public.siem_log('suspicious_activity', CASE WHEN r.c >= lim_rides * 2 THEN 'high' ELSE 'medium' END, r.user_id,
      format('%s bookings in 10 minutes from one account', r.c), jsonb_build_object('bookings_10min', r.c), 'scan',
      'ride_velocity:' || r.user_id || ':' || to_char(r.slot, 'YYYYMMDDHH24'),
      'Check the bookings; isolate the account if they are not genuine.');
    findings := findings || jsonb_build_object('title', 'Booking burst', 'severity', 'medium',
      'description', format('%s bookings in 10 minutes from one account', r.c), 'action', 'Logged for review');
  END LOOP;

  -- 2. Repeated payment failures (24 h).
  FOR r IN
    SELECT user_id, count(*) AS c FROM payment_attempts
     WHERE status = 'failed' AND updated_at > now() - interval '24 hours'
     GROUP BY 1 HAVING count(*) >= lim_fail * 2
  LOOP
    PERFORM public.siem_log('payment_anomaly', 'medium', r.user_id,
      format('%s failed mobile money payments in 24 hours', r.c), jsonb_build_object('failed_24h', r.c), 'scan',
      'payment_failures_day:' || r.user_id || ':' || current_date,
      'Could be someone testing numbers or a provider outage: compare with other users.');
    findings := findings || jsonb_build_object('title', 'Repeated payment failures', 'severity', 'medium',
      'description', format('%s failed payments in 24 hours from one account', r.c), 'action', 'Logged for review');
  END LOOP;

  -- 3. Statistical anomaly model: successful payments far above normal
  --    (more than 3 standard deviations over the 30-day mean).
  FOR r IN
    WITH base AS (
      SELECT avg(amount) AS mu, stddev_samp(amount) AS sd, count(*) AS cnt
        FROM payment_attempts WHERE status = 'success' AND created_at > now() - interval '30 days')
    SELECT p.reference, p.user_id, p.amount, round(((p.amount - b.mu) / NULLIF(b.sd, 0))::numeric, 1) AS z
      FROM payment_attempts p, base b
     WHERE p.status = 'success' AND p.created_at > now() - interval '24 hours'
       AND b.cnt >= 30 AND b.sd > 0 AND p.amount > b.mu + 3 * b.sd
  LOOP
    PERFORM public.siem_log('ai_anomaly', 'medium', r.user_id,
      format('Payment of %s XAF is %s standard deviations above the 30-day normal', r.amount, r.z),
      jsonb_build_object('reference', r.reference, 'z_score', r.z), 'anomaly_model',
      'amount_outlier:' || r.reference, 'Confirm the payment with the customer if it looks unusual.');
    findings := findings || jsonb_build_object('title', 'Unusual payment amount', 'severity', 'medium',
      'description', format('%s XAF (z = %s)', r.amount, r.z), 'action', 'Logged for review');
  END LOOP;

  -- 4. Dormant account suddenly paying a lot (possible takeover).
  FOR r IN
    SELECT p.user_id, count(*) AS c FROM payment_attempts p JOIN profiles pr ON pr.id = p.user_id
     WHERE p.created_at > now() - interval '24 hours' AND pr.created_at < now() - interval '60 days'
       AND NOT EXISTS (SELECT 1 FROM ride_requests rr WHERE rr.user_id = p.user_id
                        AND rr.created_at BETWEEN now() - interval '60 days' AND now() - interval '24 hours')
       AND NOT EXISTS (SELECT 1 FROM payment_attempts q WHERE q.user_id = p.user_id
                        AND q.created_at BETWEEN now() - interval '60 days' AND now() - interval '24 hours')
     GROUP BY 1 HAVING count(*) >= 3
  LOOP
    PERFORM public.siem_log('account_takeover_risk', 'medium', r.user_id,
      format('Account inactive for 60 days made %s payment attempts today', r.c), jsonb_build_object('attempts_24h', r.c), 'anomaly_model',
      'dormant_burst:' || r.user_id || ':' || current_date, 'Contact the owner on their registered number to confirm.');
    findings := findings || jsonb_build_object('title', 'Dormant account burst', 'severity', 'medium',
      'description', format('%s payment attempts after 60 days of inactivity', r.c), 'action', 'Logged for review');
  END LOOP;

  -- 5. Payments stuck without a final answer.
  SELECT count(*) INTO n FROM payment_attempts
   WHERE status IN ('initiated', 'pending') AND created_at < now() - make_interval(mins => lim_stuck);
  IF n > 0 THEN
    PERFORM public.siem_log('payment_anomaly', CASE WHEN n >= 10 THEN 'high' ELSE 'medium' END, NULL,
      format('%s mobile money payments have had no final answer for over %s minutes', n, lim_stuck),
      jsonb_build_object('stuck', n), 'scan', 'stuck_payments:' || current_date,
      'Check provider status and webhook delivery; customers may be waiting for a refund or a ride.');
    findings := findings || jsonb_build_object('title', 'Stuck payments', 'severity', 'medium',
      'description', format('%s payments without a final status', n), 'action', 'Reconcile with the provider');
  END IF;

  -- 6. Data protection deadlines.
  SELECT count(*) INTO n FROM data_requests
   WHERE kind = 'deletion' AND status = 'pending' AND requested_at < now() - interval '8 days';
  IF n > 0 THEN
    PERFORM public.siem_log('policy_violation', 'high', NULL,
      format('%s account deletion requests are past the 7-day period and not processed', n),
      jsonb_build_object('overdue', n), 'scan', 'deletion_overdue:' || current_date,
      'Run process_due_deletions() and schedule it daily.');
    findings := findings || jsonb_build_object('title', 'Overdue deletions', 'severity', 'high',
      'description', format('%s deletion requests overdue', n), 'action', 'Run process_due_deletions()');
  END IF;

  SELECT count(*) INTO n FROM security_incidents
   WHERE authority_notified_at IS NULL AND detected_at < now() - interval '72 hours';
  IF n > 0 THEN
    PERFORM public.siem_log('policy_violation', 'critical', NULL,
      format('%s personal-data incidents older than 72 hours have not been reported to the Authority', n),
      jsonb_build_object('incidents', n), 'scan', 'incident_not_notified:' || current_date,
      'Notify the data protection Authority and the people affected (Law No. 2024/017), then record the date.');
    findings := findings || jsonb_build_object('title', 'Incident not reported', 'severity', 'critical',
      'description', format('%s incidents not reported to the Authority', n), 'action', 'Notify the Authority');
  END IF;

  ttl := COALESCE((SELECT (value ->> 'ride_messages_days')::int FROM app_settings WHERE key = 'retention'), 180);
  SELECT count(*) INTO n FROM ride_messages WHERE created_at < now() - make_interval(days => ttl + 1);
  IF n > 0 THEN
    PERFORM public.siem_log('policy_violation', 'medium', NULL,
      format('%s chat messages are older than the %s-day retention period', n, ttl),
      jsonb_build_object('messages', n), 'scan', 'retention_overdue:' || current_date,
      'Run purge_expired_personal_data() and schedule it daily.');
    findings := findings || jsonb_build_object('title', 'Retention overdue', 'severity', 'medium',
      'description', format('%s messages past retention', n), 'action', 'Run purge_expired_personal_data()');
  END IF;

  -- 7. Risky configuration and access.
  IF COALESCE((SELECT value::text = 'true' FROM app_settings WHERE key = 'demo_wallet_topups'), false) THEN
    PERFORM public.siem_log('config_risk', 'high', NULL,
      'Demo wallet top-ups are ON: anyone can add money without paying',
      '{}'::jsonb, 'scan', 'demo_topups_on',
      'Turn off before real customers: update app_settings set value = ''false'' where key = ''demo_wallet_topups''.');
    findings := findings || jsonb_build_object('title', 'Demo top-ups on', 'severity', 'high',
      'description', 'Free wallet credit is enabled', 'action', 'Turn off before launch');
  END IF;

  SELECT count(*) INTO n FROM profiles WHERE role = 'admin';
  IF n > lim_admins THEN
    PERFORM public.siem_log('config_risk', 'medium', NULL,
      format('%s administrator accounts (recommended maximum %s)', n, lim_admins),
      jsonb_build_object('admins', n), 'scan', 'too_many_admins',
      'Remove administrator rights that are no longer needed.');
    findings := findings || jsonb_build_object('title', 'Many administrators', 'severity', 'medium',
      'description', format('%s admin accounts', n), 'action', 'Review admin list');
  END IF;

  SELECT count(*) INTO n FROM profiles p
   WHERE p.role IN ('driver', 'owner') AND p.provider_status IN ('approved', 'active')
     AND NOT EXISTS (SELECT 1 FROM provider_documents d WHERE d.provider_id = p.id AND d.verification_status = 'verified');
  IF n > 0 THEN
    PERFORM public.siem_log('policy_violation', 'high', NULL,
      format('%s drivers can take rides without any verified document', n),
      jsonb_build_object('drivers', n), 'scan', 'unverified_drivers',
      'Verify licence and ID for these drivers or suspend them.');
    findings := findings || jsonb_build_object('title', 'Unverified drivers', 'severity', 'high',
      'description', format('%s active drivers without verified documents', n), 'action', 'Verify or suspend');
  END IF;

  score := public.security_posture();
  SELECT jsonb_build_object(
    'critical', count(*) FILTER (WHERE f ->> 'severity' = 'critical'),
    'high', count(*) FILTER (WHERE f ->> 'severity' = 'high'),
    'medium', count(*) FILTER (WHERE f ->> 'severity' = 'medium'),
    'low', count(*) FILTER (WHERE f ->> 'severity' = 'low'))
    INTO sev FROM jsonb_array_elements(findings) f;

  INSERT INTO security_scans (scan_type, status, anomalies_found, actions_taken, users_isolated, requests_blocked,
                              severity_summary, findings, ai_summary, completed_at, score)
  VALUES ('full_scan', 'completed', jsonb_array_length(findings), 0, 0, 0, sev, findings,
          CASE WHEN jsonb_array_length(findings) = 0
               THEN format('No new issues found. Security score %s/100.', score)
               ELSE format('%s issue(s) found (%s critical, %s high). Security score %s/100.',
                           jsonb_array_length(findings), sev ->> 'critical', sev ->> 'high', score) END,
          now(), score)
  RETURNING id INTO scan_id;

  RETURN jsonb_build_object('scan_id', scan_id, 'score', score, 'findings', findings, 'severity', sev);
END $$;
REVOKE ALL ON FUNCTION public.run_security_scan() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.run_security_scan() TO authenticated;

-- Report for the dashboard and the AI analyst. Contains counts and masked
-- identities only, never names, phone numbers or emails in clear.
CREATE OR REPLACE FUNCTION public.security_report(p_days integer DEFAULT 7)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  since timestamptz := now() - make_interval(days => greatest(1, least(p_days, 365)));
  result jsonb;
BEGIN
  -- Signed-in non-admins are refused; service role and pg_cron have no user.
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501';
  END IF;

  SELECT jsonb_build_object(
    'generated_at', now(),
    'period_days', greatest(1, least(p_days, 365)),
    'score', public.security_posture(),
    'events', jsonb_build_object(
      'total', (SELECT count(*) FROM siem_events WHERE created_at >= since),
      'open', (SELECT count(*) FROM siem_events WHERE status IN ('logged', 'investigating')),
      'by_severity', (SELECT COALESCE(jsonb_object_agg(severity, c), '{}') FROM (
          SELECT severity, count(*) c FROM siem_events WHERE created_at >= since GROUP BY 1) s),
      'by_type', (SELECT COALESCE(jsonb_object_agg(event_type, c), '{}') FROM (
          SELECT event_type, count(*) c FROM siem_events WHERE created_at >= since GROUP BY 1) s),
      'by_day', (SELECT COALESCE(jsonb_agg(jsonb_build_object('day', d, 'count', c) ORDER BY d), '[]') FROM (
          SELECT created_at::date d, count(*) c FROM siem_events WHERE created_at >= since GROUP BY 1) s)),
    'open_items', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'id', id, 'type', event_type, 'severity', severity, 'description', description,
          'action', recommended_action, 'occurrences', occurrences, 'user', user_email, 'last_seen', last_seen_at)
          ORDER BY CASE severity WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END, last_seen_at DESC), '[]')
        FROM (SELECT * FROM siem_events WHERE status IN ('logged', 'investigating') AND event_type <> 'admin_action'
               ORDER BY last_seen_at DESC LIMIT 25) e),
    'riskiest_accounts', (SELECT COALESCE(jsonb_agg(x ORDER BY (x ->> 'risk')::int DESC), '[]') FROM (
        SELECT jsonb_build_object(
          'user_id', e.user_id,
          'account', COALESCE(max(e.user_email), 'user ' || left(e.user_id::text, 8)),
          'role', max(p.role),
          'open_events', count(*),
          'risk', least(100, sum(CASE e.severity WHEN 'critical' THEN 40 WHEN 'high' THEN 20 WHEN 'medium' THEN 8 ELSE 2 END)),
          'isolated', public.is_isolated(e.user_id)) AS x
          FROM siem_events e LEFT JOIN profiles p ON p.id = e.user_id
         WHERE e.user_id IS NOT NULL AND e.status IN ('logged', 'investigating') AND e.event_type <> 'admin_action'
         GROUP BY e.user_id ORDER BY 1 LIMIT 10) t),
    'payments', (SELECT jsonb_build_object(
          'attempts', count(*),
          'succeeded', count(*) FILTER (WHERE status = 'success'),
          'failed', count(*) FILTER (WHERE status = 'failed'),
          'pending', count(*) FILTER (WHERE status IN ('initiated', 'pending')),
          'success_rate_pct', round(100.0 * count(*) FILTER (WHERE status = 'success') / NULLIF(count(*) FILTER (WHERE status IN ('success', 'failed')), 0), 1),
          'volume_xaf', COALESCE(sum(amount) FILTER (WHERE status = 'success'), 0),
          'by_operator', (SELECT COALESCE(jsonb_object_agg(operator, c), '{}') FROM (
              SELECT operator, count(*) c FROM payment_attempts WHERE created_at >= since GROUP BY 1) o))
        FROM payment_attempts WHERE created_at >= since),
    'privacy', jsonb_build_object(
      'pending_deletions', (SELECT count(*) FROM data_requests WHERE kind = 'deletion' AND status = 'pending'),
      'overdue_deletions', (SELECT count(*) FROM data_requests WHERE kind = 'deletion' AND status = 'pending' AND requested_at < now() - interval '8 days'),
      'exports_in_period', (SELECT count(*) FROM data_requests WHERE kind = 'export' AND requested_at >= since),
      'open_incidents', (SELECT count(*) FROM security_incidents WHERE authority_notified_at IS NULL),
      'marketing_consents', (SELECT count(DISTINCT user_id) FROM consents WHERE purpose = 'marketing' AND granted)),
    'access', jsonb_build_object(
      'admins', (SELECT count(*) FROM profiles WHERE role = 'admin'),
      'isolated_accounts', (SELECT count(*) FROM isolated_users WHERE status = 'isolated'),
      'admin_actions_in_period', (SELECT count(*) FROM siem_events WHERE event_type = 'admin_action' AND created_at >= since),
      'demo_topups_on', COALESCE((SELECT value::text = 'true' FROM app_settings WHERE key = 'demo_wallet_topups'), false)),
    'last_scan', (SELECT jsonb_build_object('at', completed_at, 'findings', anomalies_found, 'score', score)
                    FROM security_scans WHERE scan_type = 'full_scan' ORDER BY started_at DESC LIMIT 1)
  ) INTO result;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.security_report(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.security_report(integer) TO authenticated;

-- Stores the AI analyst's write-up (service role only).
CREATE OR REPLACE FUNCTION public.record_ai_analysis(p_summary text, p_model text, p_findings jsonb)
RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO security_scans (scan_type, status, anomalies_found, findings, ai_summary, ai_model, completed_at, score)
  VALUES ('ai_analysis', 'completed', jsonb_array_length(COALESCE(p_findings, '[]'::jsonb)), p_findings,
          left(p_summary, 20000), p_model, now(), public.security_posture())
  RETURNING id;
$$;
REVOKE ALL ON FUNCTION public.record_ai_analysis(text, text, jsonb) FROM PUBLIC, anon, authenticated;

-- Hourly scan when pg_cron is enabled (Supabase: Database > Extensions).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname = 'mboa-security-scan';
    PERFORM cron.schedule('mboa-security-scan', '7 * * * *', 'select public.run_security_scan()');
  END IF;
END $$;

-- Live updates in the Security Center (RLS still limits rows to admins).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'siem_events') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.siem_events;
  END IF;
END $$;
