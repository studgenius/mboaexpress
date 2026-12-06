-- Country rollout: admins prepare a new country (licences, payments,
-- emergency numbers, booking channels, cities) with a checklist, then move it
-- from planned to pilot to live. Only pilot and live countries are offered to
-- users (is_active follows the launch status).

ALTER TABLE public.countries
  ADD COLUMN IF NOT EXISTS launch_status text NOT NULL DEFAULT 'live',
  ADD COLUMN IF NOT EXISTS cities text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS timezone text NOT NULL DEFAULT 'Africa/Douala',
  ADD COLUMN IF NOT EXISTS channels jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS emergency jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS regulator text,
  ADD COLUMN IF NOT EXISTS data_law text,
  ADD COLUMN IF NOT EXISTS launch_notes text,
  ADD COLUMN IF NOT EXISTS target_launch date,
  ADD COLUMN IF NOT EXISTS launched_at timestamptz;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'countries_launch_status_check') THEN
    ALTER TABLE public.countries ADD CONSTRAINT countries_launch_status_check
      CHECK (launch_status IN ('planned', 'preparing', 'pilot', 'live', 'paused'));
  END IF;
END $$;

-- Which country each account belongs to (for per-country figures).
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS country_code text NOT NULL DEFAULT 'CM';

-- Cameroon: the launch country.
UPDATE public.countries SET
  cities = CASE WHEN cities = '{}' THEN '{Douala,Yaoundé}' ELSE cities END,
  regulator = coalesce(regulator, 'Ministry of Transport (MINT)'),
  data_law = coalesce(data_law, 'Law No. 2024/017 on personal data protection'),
  emergency = CASE WHEN emergency = '[]'::jsonb THEN '[{"label":"Police","number":"117"},{"label":"Gendarmerie","number":"113"},{"label":"Fire brigade","number":"118"}]'::jsonb ELSE emergency END,
  launched_at = coalesce(launched_at, now())
WHERE code = 'CM';

-- Users only see countries in pilot or live.
CREATE OR REPLACE FUNCTION public.country_status_sync() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.code := upper(NEW.code);
  NEW.is_active := NEW.launch_status IN ('pilot', 'live');
  IF NEW.launch_status IN ('pilot', 'live') AND NEW.launched_at IS NULL THEN NEW.launched_at := now(); END IF;
  -- Only one default country.
  IF NEW.is_default AND NEW.launch_status NOT IN ('pilot', 'live') THEN NEW.is_default := false; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS country_status_sync ON public.countries;
CREATE TRIGGER country_status_sync BEFORE INSERT OR UPDATE ON public.countries
  FOR EACH ROW EXECUTE FUNCTION public.country_status_sync();

-- Launch checklist per country.
CREATE TABLE IF NOT EXISTS public.country_launch_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  country_code text NOT NULL REFERENCES public.countries(code) ON UPDATE CASCADE ON DELETE CASCADE,
  area text NOT NULL CHECK (area IN ('legal', 'payments', 'operations', 'safety', 'technology', 'marketing')),
  title text NOT NULL CHECK (length(title) BETWEEN 3 AND 200),
  required boolean NOT NULL DEFAULT true,
  done boolean NOT NULL DEFAULT false,
  note text CHECK (note IS NULL OR length(note) <= 500),
  done_at timestamptz,
  done_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  sort int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS country_launch_tasks_country_idx ON public.country_launch_tasks (country_code, area, sort);
ALTER TABLE public.country_launch_tasks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins manage launch tasks" ON public.country_launch_tasks;
CREATE POLICY "Admins manage launch tasks" ON public.country_launch_tasks FOR ALL TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE OR REPLACE FUNCTION public.stamp_launch_task() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.done AND (TG_OP = 'INSERT' OR NOT OLD.done) THEN NEW.done_at := now(); NEW.done_by := auth.uid(); END IF;
  IF NOT NEW.done THEN NEW.done_at := NULL; NEW.done_by := NULL; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS stamp_launch_task ON public.country_launch_tasks;
CREATE TRIGGER stamp_launch_task BEFORE INSERT OR UPDATE ON public.country_launch_tasks
  FOR EACH ROW EXECUTE FUNCTION public.stamp_launch_task();

-- The standard checklist, added to every new country.
CREATE OR REPLACE FUNCTION public.add_default_launch_tasks(p_code text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO country_launch_tasks (country_code, area, title, sort)
  SELECT upper(p_code), t.area, t.title, t.sort
  FROM (VALUES
    ('legal', 'Register a local company and a tax number', 10),
    ('legal', 'Get the transport authority''s approval for app-based rides', 20),
    ('legal', 'Check the personal data law; register with the data protection authority if required', 30),
    ('legal', 'Local terms of use and privacy policy reviewed by a lawyer (local language)', 40),
    ('payments', 'Open a local bank account', 10),
    ('payments', 'Sign with at least two mobile-money or payment providers', 20),
    ('payments', 'Set the currency, fares and commission for each service', 30),
    ('payments', 'Confirm how the digital-platform tax is collected and declared', 40),
    ('safety', 'Confirm emergency numbers from an official source', 10),
    ('safety', 'Driver verification documents adapted to local rules', 20),
    ('safety', 'Agreement with an insurer for trips and drivers', 30),
    ('operations', 'Choose the launch city and its pickup landmarks', 10),
    ('operations', 'Recruit and verify the first drivers', 20),
    ('operations', 'Local support team and opening hours', 30),
    ('technology', 'WhatsApp business number, SMS sender and USSD code', 10),
    ('technology', 'Telephony partner for masked calls and the phone line', 20),
    ('technology', 'Data hosting location agreed (local rules)', 30),
    ('marketing', 'Launch plan: partners, promotions and press', 10)
  ) AS t(area, title, sort)
  WHERE NOT EXISTS (SELECT 1 FROM country_launch_tasks x WHERE x.country_code = upper(p_code));
$$;
REVOKE ALL ON FUNCTION public.add_default_launch_tasks(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.country_default_tasks() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.launch_status IN ('planned', 'preparing') THEN PERFORM public.add_default_launch_tasks(NEW.code); END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS country_default_tasks ON public.countries;
CREATE TRIGGER country_default_tasks AFTER INSERT ON public.countries
  FOR EACH ROW EXECUTE FUNCTION public.country_default_tasks();

-- Readiness per country: progress by area, and whether it can go to pilot.
CREATE OR REPLACE FUNCTION public.admin_country_readiness()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'code', c.code, 'name', c.name, 'flag', c.flag_emoji, 'status', c.launch_status, 'cities', c.cities,
      'currency', c.currency_code, 'target_launch', c.target_launch, 'launched_at', c.launched_at,
      'tasks', (SELECT count(*) FROM country_launch_tasks t WHERE t.country_code = c.code),
      'done', (SELECT count(*) FROM country_launch_tasks t WHERE t.country_code = c.code AND t.done),
      'required_open', (SELECT count(*) FROM country_launch_tasks t WHERE t.country_code = c.code AND t.required AND NOT t.done),
      'by_area', (SELECT coalesce(jsonb_object_agg(area, jsonb_build_object('done', d, 'total', n)), '{}'::jsonb)
                  FROM (SELECT area, count(*) FILTER (WHERE done) d, count(*) n FROM country_launch_tasks t WHERE t.country_code = c.code GROUP BY area) a),
      'users', (SELECT count(*) FROM profiles p WHERE upper(coalesce(p.country_code, 'CM')) = c.code),
      'channels', c.channels,
      'payment_methods', c.payment_methods
    ) ORDER BY (c.launch_status = 'live') DESC, (c.launch_status = 'pilot') DESC, c.name)
    FROM countries c), '[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.admin_country_readiness() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_country_readiness() TO authenticated;

-- Moving a country to pilot or live needs every required task done (an admin
-- can still pause a country at any time).
CREATE OR REPLACE FUNCTION public.admin_set_country_status(p_code text, p_status text, p_reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE open_n int; before text;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF p_status NOT IN ('planned', 'preparing', 'pilot', 'live', 'paused') THEN RAISE EXCEPTION 'INVALID_STATUS'; END IF;
  SELECT launch_status INTO before FROM countries WHERE code = upper(p_code) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  SELECT count(*) INTO open_n FROM country_launch_tasks WHERE country_code = upper(p_code) AND required AND NOT done;
  IF p_status IN ('pilot', 'live') AND open_n > 0 THEN RAISE EXCEPTION 'CHECKLIST_OPEN: % required task(s) left', open_n; END IF;
  IF upper(p_code) = (SELECT code FROM countries WHERE is_default LIMIT 1) AND p_status NOT IN ('pilot', 'live') THEN RAISE EXCEPTION 'DEFAULT_COUNTRY'; END IF;
  UPDATE countries SET launch_status = p_status WHERE code = upper(p_code);
  PERFORM siem_log('admin_action', 'medium', NULL,
    format('Country %s moved from %s to %s%s', upper(p_code), before, p_status, CASE WHEN coalesce(trim(p_reason), '') <> '' THEN ': ' || left(trim(p_reason), 200) ELSE '' END),
    jsonb_build_object('country', upper(p_code), 'from', before, 'to', p_status), 'audit', NULL, NULL);
END $$;
REVOKE ALL ON FUNCTION public.admin_set_country_status(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_country_status(text, text, text) TO authenticated;

-- Launch status itself only changes through admin_set_country_status.
CREATE OR REPLACE FUNCTION public.guard_country_status() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF public.is_client_request() AND (
       (TG_OP = 'INSERT' AND NEW.launch_status NOT IN ('planned', 'preparing'))
    OR (TG_OP = 'UPDATE' AND NEW.launch_status IS DISTINCT FROM OLD.launch_status)) THEN
    RAISE EXCEPTION 'USE_ADMIN_SET_COUNTRY_STATUS' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_country_status ON public.countries;
CREATE TRIGGER guard_country_status BEFORE INSERT OR UPDATE ON public.countries
  FOR EACH ROW EXECUTE FUNCTION public.guard_country_status();
