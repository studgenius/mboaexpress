-- Addresses while they are typed: our own places first, then OpenStreetMap through the
-- place-search function. The map service receives the few letters typed and a country,
-- never who is asking. Answers are kept a month without any link to a person.
CREATE TABLE IF NOT EXISTS public.place_answers (country text NOT NULL, q text NOT NULL, places jsonb NOT NULL, at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (country, q));
CREATE TABLE IF NOT EXISTS public.place_gate (one boolean PRIMARY KEY DEFAULT true CHECK (one), last_at timestamptz NOT NULL DEFAULT '-infinity', day date NOT NULL DEFAULT current_date, n integer NOT NULL DEFAULT 0);
INSERT INTO public.place_gate DEFAULT VALUES ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS public.place_askers (user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE, day date NOT NULL DEFAULT current_date, n integer NOT NULL DEFAULT 0);
ALTER TABLE public.place_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.place_gate ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.place_askers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.place_answers, public.place_gate, public.place_askers FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.place_answers, public.place_gate, public.place_askers TO service_role;

CREATE OR REPLACE FUNCTION public.place_question(p_q text, p_country text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE k text := lower(btrim(regexp_replace(left(coalesce(p_q, ''), 60), '[[:space:][:cntrl:]]+', ' ', 'g'))); c text := upper(left(coalesce(p_country, 'CM'), 2)); a place_answers%ROWTYPE; mine int;
BEGIN
  IF auth.uid() IS NULL OR is_isolated(auth.uid()) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  -- Three letters at least, and never a phone number.
  IF length(k) < 3 OR length(regexp_replace(k, '\D', '', 'g')) >= 7 OR NOT EXISTS (SELECT 1 FROM countries WHERE code = c) THEN RETURN jsonb_build_object('places', '[]'::jsonb, 'ask', false); END IF;
  SELECT * INTO a FROM place_answers WHERE country = c AND q = k;
  IF a.at > now() - interval '30 days' THEN RETURN jsonb_build_object('places', a.places, 'ask', false); END IF;
  INSERT INTO place_askers (user_id, n) VALUES (auth.uid(), 1) ON CONFLICT (user_id) DO UPDATE SET n = CASE WHEN place_askers.day = current_date THEN place_askers.n + 1 ELSE 1 END, day = current_date RETURNING n INTO mine;
  IF mine > 150 THEN RETURN jsonb_build_object('places', coalesce(a.places, '[]'), 'ask', false); END IF;
  UPDATE place_gate SET last_at = clock_timestamp(), n = CASE WHEN day = current_date THEN n + 1 ELSE 1 END, day = current_date
   WHERE last_at < clock_timestamp() - interval '1 second' AND (day <> current_date OR n < coalesce((SELECT (value ->> 'daily_max')::int FROM app_settings WHERE key = 'place_search'), 2000));
  IF NOT FOUND THEN RETURN jsonb_build_object('places', coalesce(a.places, '[]'), 'ask', false, 'later', true); END IF;
  RETURN jsonb_build_object('places', coalesce(a.places, '[]'), 'ask', true, 'q', k, 'country', c);
END $$;
CREATE OR REPLACE FUNCTION public.keep_places(p_q text, p_country text, p_places jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  DELETE FROM place_answers WHERE at < now() - interval '30 days';
  INSERT INTO place_answers (country, q, places) SELECT p_country, p_q, p_places WHERE jsonb_typeof(p_places) = 'array' AND jsonb_array_length(p_places) <= 10
  ON CONFLICT (country, q) DO UPDATE SET places = EXCLUDED.places, at = now();
$$;
REVOKE ALL ON FUNCTION public.place_question(text, text), public.keep_places(text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.place_question(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.keep_places(text, text, jsonb) TO service_role;
