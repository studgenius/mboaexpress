-- The MboaExpress legal team and data protection officer, shown to every
-- account in Help & support. Filled in by an admin (Settings); empty until then.
INSERT INTO public.app_settings (key, value) VALUES ('legal', jsonb_build_object(
  'team_name', '', 'email', '', 'phone', '', 'address', '', 'hours', '',
  'dpo_name', '', 'dpo_email', ''
)) ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.legal_contacts() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT value FROM app_settings WHERE key = 'legal'), '{}'::jsonb);
$$;
REVOKE ALL ON FUNCTION public.legal_contacts() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.legal_contacts() TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_legal_settings(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE cur jsonb := coalesce((SELECT value FROM app_settings WHERE key = 'legal'), '{}'::jsonb); k text; v text;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  FOR k, v IN SELECT key, value #>> '{}' FROM jsonb_each(coalesce(p, '{}'::jsonb)) LOOP
    IF k NOT IN ('team_name', 'email', 'phone', 'address', 'hours', 'dpo_name', 'dpo_email') THEN RAISE EXCEPTION 'UNKNOWN_SETTING %', k; END IF;
    v := left(trim(coalesce(v, '')), 200);
    IF k IN ('email', 'dpo_email') AND v <> '' AND v !~* '^[^@\s]+@[^@\s]+\.[a-z]{2,}$' THEN RAISE EXCEPTION 'INVALID_EMAIL: %', k; END IF;
    IF k = 'phone' AND v <> '' AND length(regexp_replace(v, '\D', '', 'g')) < 8 THEN RAISE EXCEPTION 'INVALID_PHONE'; END IF;
    cur := jsonb_set(cur, ARRAY[k], to_jsonb(v));
  END LOOP;
  INSERT INTO app_settings (key, value) VALUES ('legal', cur) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
  RETURN cur;
END $$;
REVOKE ALL ON FUNCTION public.admin_legal_settings(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_legal_settings(jsonb) TO authenticated;
