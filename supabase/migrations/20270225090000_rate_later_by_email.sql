-- "Rate later": the questions go to the passenger's own email as a link. No sign-in needed; the link
-- is a random key for one trip, works once, for 14 days, and shows only first name, places and date.
CREATE TABLE IF NOT EXISTS public.rating_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token text NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  ride_id uuid UNIQUE REFERENCES public.ride_requests(id) ON DELETE CASCADE,
  errand_id uuid UNIQUE REFERENCES public.errands(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(ride_id, errand_id) = 1)
);
CREATE INDEX IF NOT EXISTS rating_links_user_idx ON public.rating_links (user_id);
ALTER TABLE public.rating_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.rating_links FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.rating_links TO service_role;

ALTER TABLE public.email_outbox ADD COLUMN IF NOT EXISTS rating_id uuid REFERENCES public.rating_links(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX IF NOT EXISTS email_outbox_rating_idx ON public.email_outbox (rating_id) WHERE rating_id IS NOT NULL;
ALTER TABLE public.email_outbox DROP CONSTRAINT IF EXISTS email_outbox_kind_check;
ALTER TABLE public.email_outbox ADD CONSTRAINT email_outbox_kind_check CHECK (kind IN ('trip', 'errand', 'confirmation', 'rating'));

-- What the page behind the link shows (also what the email says).
CREATE OR REPLACE FUNCTION public.rating_page(p_token text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('kind', x.kind, 'driver', split_part(coalesce(d.full_name, ''), ' ', 1), 'what', x.what, 'at', x.at,
      'lang', CASE WHEN lower(coalesce(p.language, 'fr')) LIKE 'en%' THEN 'en' ELSE 'fr' END,
      'done', EXISTS (SELECT 1 FROM ride_reviews v WHERE (x.kind = 'ride' AND v.ride_id = l.ride_id) OR (x.kind = 'errand' AND v.errand_id = l.errand_id)))
  FROM rating_links l
  JOIN LATERAL (
    SELECT 'ride' AS kind, r.driver_id, split_part(r.pickup, ',', 1) || ' → ' || split_part(r.destination, ',', 1) AS what, r.completed_at AS at
      FROM ride_requests r WHERE r.id = l.ride_id AND r.status = 'completed'
    UNION ALL
    SELECT 'errand', e.driver_id, e.code, e.delivered_at FROM errands e WHERE e.id = l.errand_id AND e.status = 'delivered') x ON true
  JOIN profiles d ON d.id = x.driver_id LEFT JOIN profiles p ON p.id = l.user_id
  WHERE length(coalesce(p_token, '')) = 64 AND l.token = p_token AND x.at > now() - interval '14 days';
$$;

-- "Later", pressed by the passenger: one email per trip.
CREATE OR REPLACE FUNCTION public.rate_later(p_kind text, p_id uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid := auth.uid(); mail text; l uuid;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('ride', 'errand') THEN RAISE EXCEPTION 'INVALID_KIND'; END IF;
  IF me IS NULL OR NOT (CASE WHEN p_kind = 'ride'
      THEN EXISTS (SELECT 1 FROM ride_requests WHERE id = p_id AND user_id = me AND driver_id IS NOT NULL AND status = 'completed' AND completed_at > now() - interval '13 days')
      ELSE EXISTS (SELECT 1 FROM errands WHERE id = p_id AND customer_id = me AND driver_id IS NOT NULL AND status = 'delivered' AND delivered_at > now() - interval '13 days') END)
    THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  mail := summary_email_of(me);
  IF mail IS NULL OR NOT coalesce((SELECT email_summaries FROM profiles WHERE id = me), true)
     OR EXISTS (SELECT 1 FROM ride_reviews WHERE (p_kind = 'ride' AND ride_id = p_id) OR (p_kind = 'errand' AND errand_id = p_id)) THEN RETURN jsonb_build_object('queued', false); END IF;
  INSERT INTO rating_links (user_id, ride_id, errand_id) VALUES (me, CASE WHEN p_kind = 'ride' THEN p_id END, CASE WHEN p_kind = 'errand' THEN p_id END)
    ON CONFLICT DO NOTHING RETURNING id INTO l;
  IF l IS NOT NULL THEN INSERT INTO email_outbox (user_id, to_email, kind, rating_id, reason) VALUES (me, mail, 'rating', l, 'auto'); END IF;
  RETURN jsonb_build_object('queued', true, 'email', regexp_replace(mail, '^(.).*(@.*)$', '\1•••\2'));
END $$;

-- The answer given on that page.
CREATE OR REPLACE FUNCTION public.rate_by_link(p_token text, p_scores jsonb, p_comment text DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE l rating_links%ROWTYPE; page jsonb := rating_page(p_token); k text; drv uuid;
BEGIN
  IF page IS NULL THEN RAISE EXCEPTION 'LINK_INVALID: this link is no longer valid'; END IF;
  IF (page ->> 'done')::boolean THEN RETURN jsonb_build_object('ok', true, 'already', true); END IF;
  FOREACH k IN ARRAY (CASE WHEN page ->> 'kind' = 'ride' THEN ARRAY['punctual', 'courtesy', 'driving', 'vehicle'] ELSE ARRAY['punctual', 'courtesy', 'care'] END) LOOP
    IF coalesce(p_scores ->> k, '') !~ '^[1-5]$' THEN RAISE EXCEPTION 'INVALID_RATING: choose 1 to 5 stars'; END IF;
  END LOOP;
  SELECT * INTO l FROM rating_links WHERE token = p_token;
  drv := coalesce((SELECT driver_id FROM ride_requests WHERE id = l.ride_id), (SELECT driver_id FROM errands WHERE id = l.errand_id));
  -- The link speaks for the passenger, whoever is signed in on this phone.
  PERFORM set_config('request.jwt.claims', '{}', true), set_config('request.jwt.claim.sub', '', true);
  INSERT INTO ride_reviews (ride_id, errand_id, driver_id, driver_name, reviewer_id, reviewer_name, rating, punctual, courtesy, driving, vehicle, care, comment)
  VALUES (l.ride_id, l.errand_id, drv, coalesce(nullif(page ->> 'driver', ''), 'Driver'), l.user_id,
    coalesce((SELECT nullif(split_part(full_name, ' ', 1), '') FROM profiles WHERE id = l.user_id), 'Passenger'), 5,
    (p_scores ->> 'punctual')::smallint, (p_scores ->> 'courtesy')::smallint,
    CASE WHEN l.ride_id IS NOT NULL THEN (p_scores ->> 'driving')::smallint END, CASE WHEN l.ride_id IS NOT NULL THEN (p_scores ->> 'vehicle')::smallint END,
    CASE WHEN l.errand_id IS NOT NULL THEN (p_scores ->> 'care')::smallint END, left(nullif(btrim(coalesce(p_comment, '')), ''), 500))
  ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('ok', true, 'already', NOT FOUND);
END $$;

REVOKE ALL ON FUNCTION public.rating_page(text), public.rate_later(text, uuid), public.rate_by_link(text, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rating_page(text), public.rate_by_link(text, jsonb, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rate_later(text, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.email_outbox_take(p_limit integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE out jsonb := '[]'::jsonb; m email_outbox%ROWTYPE; data jsonb; tok text; lang text; name text;
  app text := coalesce((SELECT value ->> 'app_url' FROM app_settings WHERE key = 'summaries'), (SELECT value ->> 'app_url' FROM app_settings WHERE key = 'errands'));
BEGIN
  -- a send that never reported back (function crashed) is tried again
  UPDATE email_outbox SET status = 'queued' WHERE status = 'sending' AND next_attempt_at < now() - interval '10 minutes';
  FOR m IN SELECT * FROM email_outbox WHERE status = 'queued' AND next_attempt_at <= now()
           ORDER BY next_attempt_at LIMIT least(greatest(p_limit, 1), 100) FOR UPDATE SKIP LOCKED LOOP
    data := CASE WHEN m.kind = 'confirmation' THEN public.order_confirmation(m.order_id) WHEN m.kind = 'rating' THEN public.rating_page((SELECT token FROM rating_links WHERE id = m.rating_id)) ELSE public.summary_data(m.kind, coalesce(m.ride_id, m.errand_id)) END;
    -- Rated in the app before the email left: nothing to ask any more.
    IF data IS NULL OR (m.kind = 'rating' AND (data ->> 'done')::boolean) THEN
      UPDATE email_outbox SET status = 'failed', last_error = 'gone' WHERE id = m.id;
      CONTINUE;
    END IF;
    tok := CASE WHEN m.kind = 'confirmation' THEN data ->> 'track' WHEN m.kind = 'rating' THEN (SELECT token FROM rating_links WHERE id = m.rating_id) ELSE public.summary_token(m.kind, coalesce(m.ride_id, m.errand_id)) END;
    SELECT CASE WHEN lower(coalesce(language, 'fr')) LIKE 'en%' THEN 'en' ELSE 'fr' END, split_part(coalesce(full_name, ''), ' ', 1)
      INTO lang, name FROM profiles WHERE id = m.user_id;
    UPDATE email_outbox SET status = 'sending', attempts = attempts + 1, next_attempt_at = now() WHERE id = m.id;
    out := out || jsonb_build_object('id', m.id, 'type', CASE WHEN m.kind IN ('confirmation', 'rating') THEN m.kind ELSE 'summary' END, 'to', m.to_email, 'name', name, 'lang', coalesce(lang, 'fr'), 'token', tok, 'app_url', app, 'summary', data);
  END LOOP;
  RETURN out;
END $function$;

CREATE OR REPLACE FUNCTION public.clean_summaries()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE n int; m int;
  keep int := coalesce(((SELECT value FROM app_settings WHERE key = 'summaries') ->> 'keep_email_log_days')::int, 90);
BEGIN
  DELETE FROM email_outbox WHERE created_at < now() - make_interval(days => keep) AND status IN ('sent', 'failed');
  GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM rating_links WHERE created_at < now() - interval '30 days';
  DELETE FROM summary_links WHERE expires_at < now();
  GET DIAGNOSTICS m = ROW_COUNT;
  RETURN n + m;
END $function$;

-- The monthly robot knows these two pages opened from a link.
CREATE OR REPLACE FUNCTION public.attack_test_catalog()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE c jsonb := '[]'; n text;
BEGIN
  SELECT string_agg(relname, ', ') INTO n FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND NOT relrowsecurity;
  c := c || jsonb_build_object('id', 'db-rls', 'title', 'Every table has access rules', 'severity', 'critical', 'ok', n IS NULL, 'detail', n);
  SELECT string_agg(c2.relname, ', ') INTO n FROM pg_class c2 WHERE c2.relnamespace = 'public'::regnamespace AND c2.relkind IN ('v', 'm') AND (has_table_privilege('authenticated', c2.oid, 'INSERT,UPDATE,DELETE') OR has_table_privilege('anon', c2.oid, 'SELECT,INSERT,UPDATE,DELETE'));
  c := c || jsonb_build_object('id', 'db-views', 'title', 'Lists for users are read only', 'severity', 'critical', 'ok', n IS NULL, 'detail', n);
  SELECT string_agg(c2.relname, ', ') INTO n FROM pg_class c2 WHERE c2.relnamespace = 'public'::regnamespace AND c2.relkind = 'r' AND c2.relname NOT IN ('cameroonian_locations', 'countries', 'currencies') AND has_table_privilege('anon', c2.oid, 'SELECT,INSERT,UPDATE,DELETE');
  c := c || jsonb_build_object('id', 'db-anon-tables', 'title', 'Visitors reach only the three public tables', 'severity', 'high', 'ok', n IS NULL, 'detail', n);
  SELECT string_agg(p.proname, ', ') INTO n FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname NOT LIKE 't\_%' AND has_function_privilege('anon', p.oid, 'execute') AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
    AND p.proname <> ALL (ARRAY['shared_trip', 'accident_report_public', 'verify_tax_statement', 'errand_public', 'errand_review_page', 'rating_page', 'rate_by_link', 'rate_errand_link', 'parcel_public', 'ride_payment_info', 'public_summary', 'home_country', 'city_centres', 'waitlist_join', 'waitlist_leave', 'is_admin', 'is_client_request']);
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
END $function$;
