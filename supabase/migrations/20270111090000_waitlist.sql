-- "Coming soon" page: people leave one contact to be told when the app opens.
-- The contacts are never readable from the app, not even by the team there:
-- only counts are. The list is opened in the Supabase dashboard.
CREATE TABLE IF NOT EXISTS public.waitlist (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  contact text NOT NULL UNIQUE CHECK (length(contact) BETWEEN 6 AND 160),
  kind text NOT NULL CHECK (kind IN ('email', 'phone')),
  place text NOT NULL DEFAULT 'other' CHECK (place IN ('CM', 'CI', 'BF', 'GD', 'BB', 'FR', 'EU', 'NA', 'other')),
  interests text[] NOT NULL DEFAULT '{}' CHECK (interests <@ ARRAY['travel', 'parcel', 'errands', 'drive', 'sell']),
  lang text NOT NULL DEFAULT 'fr' CHECK (lang IN ('fr', 'en')),
  source text CHECK (source ~ '^[a-z0-9_-]{1,20}$'),
  consent text NOT NULL,           -- version of the text accepted
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Counts per connection, for one day only: a code that cannot be turned back into an address.
CREATE TABLE IF NOT EXISTS public.waitlist_limits (day date NOT NULL, key text NOT NULL, n int NOT NULL DEFAULT 0, PRIMARY KEY (day, key));
ALTER TABLE public.waitlist ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.waitlist_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.waitlist, public.waitlist_limits FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.waitlist_contact(p text) RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE v text := btrim(coalesce(p, '')); d text;
BEGIN
  IF position('@' IN v) > 0 THEN
    v := lower(v);
    RETURN CASE WHEN length(v) <= 160 AND v ~ '^[^@[:space:]<>"'',;]+@[a-z0-9.-]+\.[a-z]{2,}$' THEN v END;
  END IF;
  IF v !~ '^[+0-9 ().-]+$' THEN RETURN NULL; END IF;
  d := regexp_replace(v, '[^0-9+]', '', 'g');
  IF d ~ '^00' THEN d := '+' || substr(d, 3); END IF;
  -- A number of Cameroon written without its country code.
  IF d ~ '^[62][0-9]{8}$' THEN d := '+237' || d; ELSIF d ~ '^237[62][0-9]{8}$' THEN d := '+' || d; END IF;
  RETURN CASE WHEN d ~ '^\+[1-9][0-9]{7,14}$' THEN d END;
END $$;

CREATE OR REPLACE FUNCTION public.waitlist_guard() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE today date := (now() AT TIME ZONE 'UTC')::date; salt text; ip text; c int;
BEGIN
  DELETE FROM waitlist_limits WHERE day < today;
  INSERT INTO waitlist_limits (day, key) VALUES (today, 'salt:' || gen_random_uuid()) ON CONFLICT DO NOTHING;
  SELECT min(key) INTO salt FROM waitlist_limits WHERE day = today AND key LIKE 'salt:%';
  DELETE FROM waitlist_limits WHERE day = today AND key LIKE 'salt:%' AND key <> salt;
  ip := btrim(split_part(coalesce(nullif(current_setting('request.headers', true), '')::json ->> 'x-forwarded-for', ''), ',', 1));
  INSERT INTO waitlist_limits AS w (day, key, n) VALUES (today, encode(sha256(convert_to(salt || ip, 'UTF8')), 'hex'), 1) ON CONFLICT (day, key) DO UPDATE SET n = w.n + 1 RETURNING n INTO c;
  -- Many phones share one address on mobile networks: a wide limit.
  IF c > 100 THEN RAISE EXCEPTION 'BUSY'; END IF;
  INSERT INTO waitlist_limits AS w (day, key, n) VALUES (today, 'minute:' || to_char(now(), 'HH24MI'), 1) ON CONFLICT (day, key) DO UPDATE SET n = w.n + 1 RETURNING n INTO c;
  IF c > 120 THEN RAISE EXCEPTION 'BUSY'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.waitlist_join(p jsonb) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v text := waitlist_contact(p ->> 'contact'); s text := lower(coalesce(p ->> 'source', '')); pl text := p ->> 'place';
BEGIN
  PERFORM waitlist_guard();
  IF v IS NULL THEN RAISE EXCEPTION 'CONTACT'; END IF;
  IF coalesce(p ->> 'consent', '') !~ '^[0-9]{4}-[0-9]{2}$' THEN RAISE EXCEPTION 'CONSENT'; END IF;
  -- The same answer whether the contact was already there or not.
  INSERT INTO waitlist (contact, kind, place, interests, lang, source, consent)
  VALUES (v, CASE WHEN v LIKE '+%' THEN 'phone' ELSE 'email' END, CASE WHEN pl IN ('CM', 'CI', 'BF', 'GD', 'BB', 'FR', 'EU', 'NA') THEN pl ELSE 'other' END,
    ARRAY(SELECT DISTINCT x FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p -> 'interests') = 'array' THEN p -> 'interests' ELSE '[]' END) x WHERE x IN ('travel', 'parcel', 'errands', 'drive', 'sell')),
    CASE WHEN p ->> 'lang' = 'en' THEN 'en' ELSE 'fr' END, CASE WHEN s ~ '^[a-z0-9_-]{1,20}$' THEN s END, p ->> 'consent')
  ON CONFLICT (contact) DO UPDATE SET place = EXCLUDED.place, interests = EXCLUDED.interests, lang = EXCLUDED.lang, consent = EXCLUDED.consent;
END $$;
CREATE OR REPLACE FUNCTION public.waitlist_leave(p_contact text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM waitlist_guard();
  DELETE FROM waitlist WHERE contact = waitlist_contact(p_contact);
END $$;
CREATE OR REPLACE FUNCTION public.admin_waitlist() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object('total', (SELECT count(*) FROM waitlist), 'week', (SELECT count(*) FROM waitlist WHERE created_at > now() - interval '7 days'),
    'interests', (SELECT coalesce(jsonb_object_agg(k, n), '{}') FROM (SELECT i AS k, count(*) n FROM waitlist, unnest(interests) i GROUP BY 1) a),
    'places', (SELECT coalesce(jsonb_object_agg(k, n), '{}') FROM (SELECT place AS k, count(*) n FROM waitlist GROUP BY 1) a),
    'sources', (SELECT coalesce(jsonb_object_agg(k, n), '{}') FROM (SELECT coalesce(source, 'link') AS k, count(*) n FROM waitlist GROUP BY 1 ORDER BY 2 DESC LIMIT 12) a));
END $$;
REVOKE ALL ON FUNCTION public.waitlist_contact(text), public.waitlist_guard(), public.waitlist_join(jsonb), public.waitlist_leave(text), public.admin_waitlist() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.waitlist_join(jsonb), public.waitlist_leave(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_waitlist() TO authenticated;

-- Contacts are erased after 12 months, with the daily privacy task.
CREATE OR REPLACE FUNCTION public.purge_expired_personal_data()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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

  DELETE FROM waitlist WHERE created_at < now() - interval '12 months';
  GET DIAGNOSTICS n = ROW_COUNT; report := report || jsonb_build_object('waitlist', n);
  DELETE FROM waitlist_limits WHERE day < current_date - 1;

  days := coalesce((cfg->>'security_events_days')::int, 365);
  DELETE FROM siem_events WHERE created_at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT; report := report || jsonb_build_object('siem_events', n);

  RETURN report;
END;
$function$;
