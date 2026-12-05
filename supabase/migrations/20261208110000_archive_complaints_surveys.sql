-- Trip archive, complaint triage, card payments, surveys, support robot.
-- (Terms / privacy consent already lives in public.consents, 20261204110000.)

-- 1. Trip archive (passenger side): trips the passenger moved to Archives.
--    Older trips also show there automatically (see the Trip history page).
CREATE TABLE IF NOT EXISTS public.trip_archive (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  ride_id uuid NOT NULL REFERENCES public.ride_requests(id) ON DELETE CASCADE,
  archived_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, ride_id)
);
ALTER TABLE public.trip_archive ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Own archive read" ON public.trip_archive;
CREATE POLICY "Own archive read" ON public.trip_archive FOR SELECT TO authenticated USING (user_id = auth.uid());
DROP POLICY IF EXISTS "Own archive insert" ON public.trip_archive;
CREATE POLICY "Own archive insert" ON public.trip_archive FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND EXISTS (SELECT 1 FROM public.ride_requests r WHERE r.id = ride_id AND r.user_id = auth.uid()));
DROP POLICY IF EXISTS "Own archive delete" ON public.trip_archive;
CREATE POLICY "Own archive delete" ON public.trip_archive FOR DELETE TO authenticated USING (user_id = auth.uid());

INSERT INTO public.app_settings (key, value)
VALUES ('retention', '{"archive_after_days": 180, "financial_records_years": 10, "trip_location_detail_months": 24}'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- ===========================================================================
-- 2. Complaint triage: an AI assistant (or rules) classifies each complaint.
--    It suggests; people decide. Nothing is sent to an authority automatically.
-- ===========================================================================
ALTER TABLE public.complaints
  ADD COLUMN IF NOT EXISTS ai_category text,
  ADD COLUMN IF NOT EXISTS ai_nature text,
  ADD COLUMN IF NOT EXISTS ai_priority text CHECK (ai_priority IS NULL OR ai_priority IN ('low', 'normal', 'high', 'urgent')),
  ADD COLUMN IF NOT EXISTS ai_sentiment text,
  ADD COLUMN IF NOT EXISTS ai_summary text,
  ADD COLUMN IF NOT EXISTS ai_route text,
  ADD COLUMN IF NOT EXISTS ai_confidence integer,
  ADD COLUMN IF NOT EXISTS ai_model text,
  ADD COLUMN IF NOT EXISTS triaged_at timestamptz;

-- The complainant cannot write the triage fields.
CREATE OR REPLACE FUNCTION public.guard_complaint_triage() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT public.is_client_request() OR public.is_admin() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.ai_category := NULL; NEW.ai_nature := NULL; NEW.ai_priority := NULL; NEW.ai_sentiment := NULL;
    NEW.ai_summary := NULL; NEW.ai_route := NULL; NEW.ai_confidence := NULL; NEW.ai_model := NULL; NEW.triaged_at := NULL;
  ELSE
    NEW.ai_category := OLD.ai_category; NEW.ai_nature := OLD.ai_nature; NEW.ai_priority := OLD.ai_priority; NEW.ai_sentiment := OLD.ai_sentiment;
    NEW.ai_summary := OLD.ai_summary; NEW.ai_route := OLD.ai_route; NEW.ai_confidence := OLD.ai_confidence; NEW.ai_model := OLD.ai_model; NEW.triaged_at := OLD.triaged_at;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_complaint_triage ON public.complaints;
CREATE TRIGGER guard_complaint_triage BEFORE INSERT OR UPDATE ON public.complaints FOR EACH ROW EXECUTE FUNCTION public.guard_complaint_triage();

CREATE OR REPLACE FUNCTION public.complaint_triage_context(p_complaint uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE c complaints;
BEGIN
  SELECT * INTO c FROM complaints WHERE id = p_complaint;
  IF NOT FOUND OR (c.user_id IS DISTINCT FROM auth.uid() AND NOT public.is_admin()) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object('id', c.id, 'category', c.category, 'subject', c.subject, 'description', c.description,
    'role', (SELECT role FROM profiles WHERE id = c.user_id), 'has_trip', c.ride_id IS NOT NULL);
END $$;
REVOKE ALL ON FUNCTION public.complaint_triage_context(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complaint_triage_context(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.record_complaint_triage(p_complaint uuid, p_triage jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE complaints SET
    ai_category = left(p_triage ->> 'category', 30), ai_nature = left(p_triage ->> 'nature', 80),
    ai_priority = CASE WHEN p_triage ->> 'priority' IN ('low', 'normal', 'high', 'urgent') THEN p_triage ->> 'priority' ELSE 'normal' END,
    ai_sentiment = left(p_triage ->> 'sentiment', 20), ai_summary = left(p_triage ->> 'summary', 400),
    ai_route = left(p_triage ->> 'route', 40), ai_confidence = least(100, greatest(0, coalesce((p_triage ->> 'confidence')::int, 0))),
    ai_model = left(p_triage ->> 'model', 60), triaged_at = now()
  WHERE id = p_complaint;
END $$;
REVOKE ALL ON FUNCTION public.record_complaint_triage(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_complaint_triage(uuid, jsonb) TO service_role;

-- Admin routing decision (recorded; contacting an authority stays a human act).
ALTER TABLE public.complaint_routes ALTER COLUMN user_id DROP DEFAULT;
DROP POLICY IF EXISTS "Admins manage complaint routes" ON public.complaint_routes;
CREATE POLICY "Admins manage complaint routes" ON public.complaint_routes FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
-- Users no longer route their own complaints (only admins decide a route).
DROP POLICY IF EXISTS "Users can create complaint routes" ON public.complaint_routes;


-- ===========================================================================
-- 3. Card payments (Visa / Mastercard) through the provider's hosted, PCI-DSS
--    compliant checkout page. MboaExpress never sees or stores card numbers.
-- ===========================================================================
DO $$ DECLARE c text; BEGIN
  SELECT conname INTO c FROM pg_constraint
  WHERE conrelid = 'public.payment_attempts'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%operator%';
  IF c IS NOT NULL THEN EXECUTE format('ALTER TABLE public.payment_attempts DROP CONSTRAINT %I', c); END IF;
END $$;
ALTER TABLE public.payment_attempts ADD CONSTRAINT payment_attempts_operator_check CHECK (operator IN ('mtn', 'orange', 'card'));

CREATE OR REPLACE FUNCTION public.start_payment(
  p_purpose text, p_operator text, p_phone text,
  p_amount integer DEFAULT NULL, p_ride_id uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user uuid := auth.uid();
  v_phone text := normalize_cm_phone(p_phone);
  v_ref text := 'MBX' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 17));
  v_amount integer;
  v_ride ride_requests%ROWTYPE;
  v_demo boolean := coalesce(
    (SELECT (value)::text::boolean FROM app_settings WHERE key = 'demo_wallet_topups'), false);
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF p_operator NOT IN ('mtn', 'orange', 'card') THEN RAISE EXCEPTION 'INVALID_OPERATOR'; END IF;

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
  ELSE
    RAISE EXCEPTION 'INVALID_PURPOSE';
  END IF;

  INSERT INTO payment_attempts (reference, user_id, purpose, ride_id, amount, operator, phone, status, provider)
  VALUES (v_ref, v_user, p_purpose, CASE WHEN p_purpose = 'ride' THEN p_ride_id END, v_amount,
          p_operator, v_phone, CASE WHEN v_demo THEN 'success' ELSE 'initiated' END,
          CASE WHEN v_demo THEN 'demo' END);

  RETURN jsonb_build_object('reference', v_ref, 'amount', v_amount, 'currency', 'XAF',
                            'phone', v_phone, 'demo', v_demo);
END;
$$;

-- ===========================================================================
-- 4. Surveys: short questionnaires (score 0-10, four 1-5 ratings, a comment).
--    Results are read in aggregate; an AI assistant (or rules) turns them into
--    improvement ideas for the team. Names are never sent to the assistant.
-- ===========================================================================
CREATE TABLE IF NOT EXISTS public.survey_responses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  survey_key text NOT NULL CHECK (survey_key ~ '^[a-z0-9_-]{2,40}$'),
  role text NOT NULL DEFAULT 'customer',
  nps smallint NOT NULL CHECK (nps BETWEEN 0 AND 10),
  scores jsonb NOT NULL DEFAULT '{}'::jsonb,
  comment text CHECK (comment IS NULL OR length(comment) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, survey_key)
);
CREATE INDEX IF NOT EXISTS survey_responses_created_idx ON public.survey_responses (created_at DESC);
ALTER TABLE public.survey_responses ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Own survey read" ON public.survey_responses;
CREATE POLICY "Own survey read" ON public.survey_responses FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin());
DROP POLICY IF EXISTS "Own survey insert" ON public.survey_responses;
CREATE POLICY "Own survey insert" ON public.survey_responses FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());

-- The role is taken from the profile, and scores are kept to the known 1-5 keys.
CREATE OR REPLACE FUNCTION public.clean_survey_response() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE k text; v jsonb; clean jsonb := '{}'::jsonb;
BEGIN
  SELECT coalesce(role, 'customer') INTO NEW.role FROM profiles WHERE id = NEW.user_id;
  NEW.role := coalesce(NEW.role, 'customer');
  FOR k, v IN SELECT * FROM jsonb_each(coalesce(NEW.scores, '{}'::jsonb)) LOOP
    IF k IN ('ease', 'safety', 'price', 'drivers', 'payments', 'support', 'earnings', 'passengers')
       AND jsonb_typeof(v) = 'number' AND (v #>> '{}')::numeric BETWEEN 1 AND 5 THEN
      clean := clean || jsonb_build_object(k, round((v #>> '{}')::numeric));
    END IF;
  END LOOP;
  NEW.scores := clean;
  NEW.comment := nullif(btrim(NEW.comment), '');
  NEW.created_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS clean_survey_response ON public.survey_responses;
CREATE TRIGGER clean_survey_response BEFORE INSERT ON public.survey_responses
  FOR EACH ROW EXECUTE FUNCTION public.clean_survey_response();

-- Aggregates for the admin view and the AI assessment (no names, no ids;
-- phone numbers in comments are masked).
CREATE OR REPLACE FUNCTION public.survey_summary(p_days int DEFAULT 90)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  t0 timestamptz := now() - make_interval(days => greatest(1, least(coalesce(p_days, 90), 730)));
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN (
    WITH r AS (SELECT * FROM survey_responses WHERE created_at >= t0)
    SELECT jsonb_build_object(
      'days', greatest(1, least(coalesce(p_days, 90), 730)),
      'responses', (SELECT count(*) FROM r),
      'by_role', (SELECT coalesce(jsonb_object_agg(role, n), '{}'::jsonb) FROM (SELECT role, count(*) n FROM r GROUP BY role) x),
      'promoters', (SELECT count(*) FROM r WHERE nps >= 9),
      'passives', (SELECT count(*) FROM r WHERE nps BETWEEN 7 AND 8),
      'detractors', (SELECT count(*) FROM r WHERE nps <= 6),
      'nps', (SELECT CASE WHEN count(*) = 0 THEN NULL ELSE round(100.0 * (count(*) FILTER (WHERE nps >= 9) - count(*) FILTER (WHERE nps <= 6)) / count(*)) END FROM r),
      'averages', (SELECT coalesce(jsonb_object_agg(k, a), '{}'::jsonb) FROM (
                     SELECT e.key AS k, round(avg((e.value #>> '{}')::numeric), 2) AS a FROM r, jsonb_each(r.scores) e GROUP BY e.key) x),
      'comments', (SELECT coalesce(jsonb_agg(jsonb_build_object('role', role, 'nps', nps,
                     'text', regexp_replace(comment, '\+?\d[\d\s.-]{7,}\d', '[number]', 'g')) ORDER BY created_at DESC), '[]'::jsonb)
                   FROM (SELECT * FROM r WHERE comment IS NOT NULL ORDER BY created_at DESC LIMIT 200) c)
    ));
END $$;
REVOKE ALL ON FUNCTION public.survey_summary(int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.survey_summary(int) TO authenticated;

-- ===========================================================================
-- 5. Support robot: signed-in users only, at most 60 questions a day each
--    (the AI costs money; a person is always one tap away).
-- ===========================================================================
CREATE TABLE IF NOT EXISTS public.assist_usage (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  day date NOT NULL DEFAULT current_date,
  n int NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);
ALTER TABLE public.assist_usage ENABLE ROW LEVEL SECURITY;  -- no policies: only the function below writes

CREATE OR REPLACE FUNCTION public.support_assist_allowance()
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_role text; v_n int;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  SELECT coalesce(role, 'customer') INTO v_role FROM profiles WHERE id = auth.uid();
  INSERT INTO assist_usage (user_id, day, n) VALUES (auth.uid(), current_date, 1)
  ON CONFLICT (user_id, day) DO UPDATE SET n = assist_usage.n + 1
  RETURNING n INTO v_n;
  DELETE FROM assist_usage WHERE day < current_date - 30;
  RETURN jsonb_build_object('role', coalesce(v_role, 'customer'), 'allowed', v_n <= 60, 'used', v_n);
END $$;
REVOKE ALL ON FUNCTION public.support_assist_allowance() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.support_assist_allowance() TO authenticated;

-- ===========================================================================
-- 6. Two-step verification (TOTP) for admins: once an admin has turned it on,
--    admin powers need a session that passed the second step (aal2). A stolen
--    password alone no longer opens the admin tools, even through the API.
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.is_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin')
     AND (coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
          OR NOT EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = auth.uid() AND f.status = 'verified'));
$$;

-- Admin overview: who protects their account with a second step.
CREATE OR REPLACE FUNCTION public.mfa_overview()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT jsonb_build_object(
    'admins', count(*) FILTER (WHERE p.role = 'admin'),
    'admins_with_mfa', count(*) FILTER (WHERE p.role = 'admin' AND f.user_id IS NOT NULL),
    'drivers', count(*) FILTER (WHERE p.role = 'driver'),
    'drivers_with_mfa', count(*) FILTER (WHERE p.role = 'driver' AND f.user_id IS NOT NULL),
    'customers_with_mfa', count(*) FILTER (WHERE p.role = 'customer' AND f.user_id IS NOT NULL))
  FROM profiles p
  LEFT JOIN (SELECT DISTINCT user_id FROM auth.mfa_factors WHERE status = 'verified') f ON f.user_id = p.id);
END $$;
REVOKE ALL ON FUNCTION public.mfa_overview() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mfa_overview() TO authenticated;
