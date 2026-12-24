-- Intercity buses, step 1: companies, stations, departures and prices, with a
-- ride to the station. Information only: the ticket is bought from the company.
-- Prices are whole numbers of the smallest unit of the company's country.
CREATE TABLE IF NOT EXISTS public.coach_companies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  country_code text NOT NULL REFERENCES public.countries(code) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 80),
  phone text CHECK (phone ~ '^\+?[0-9 ]{6,20}$'),
  website text CHECK (website ~ '^https://[^\s<>"'']{4,200}$'),
  source text CHECK (length(source) <= 300),   -- where the team found it; never shown
  checked_on date,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  UNIQUE (country_code, name)
);
CREATE TABLE IF NOT EXISTS public.coach_stations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.coach_companies(id) ON DELETE CASCADE,
  city text NOT NULL CHECK (length(btrim(city)) BETWEEN 2 AND 60),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 80),
  hint text CHECK (length(hint) <= 120),
  lat double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  exact boolean NOT NULL DEFAULT false,
  UNIQUE (company_id, city, name)
);
CREATE TABLE IF NOT EXISTS public.coach_services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.coach_companies(id) ON DELETE CASCADE,
  from_station uuid NOT NULL REFERENCES public.coach_stations(id) ON DELETE CASCADE,
  to_station uuid NOT NULL REFERENCES public.coach_stations(id) ON DELETE CASCADE,
  class text NOT NULL CHECK (length(btrim(class)) BETWEEN 2 AND 40),
  price int CHECK (price BETWEEN 1 AND 10000000),
  return_price int CHECK (return_price BETWEEN 1 AND 20000000),
  duration_min int CHECK (duration_min BETWEEN 15 AND 4320),
  departures time[] NOT NULL DEFAULT '{}' CHECK (cardinality(departures) <= 96),
  CHECK (from_station <> to_station)
);
CREATE INDEX IF NOT EXISTS coach_services_company ON public.coach_services (company_id);

ALTER TABLE public.coach_companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coach_stations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.coach_services ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.coach_companies, public.coach_stations, public.coach_services FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.coach_companies, public.coach_stations, public.coach_services TO service_role;

CREATE OR REPLACE FUNCTION public.coach_network(p_all boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE staff boolean := p_all AND is_admin();
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', c.id, 'country', c.country_code, 'country_name', k.name, 'currency', k.currency_code, 'name', c.name, 'phone', c.phone, 'website', c.website,
      'checked_on', c.checked_on, 'status', c.status,
      'stations', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'city', s.city, 'name', s.name, 'hint', s.hint, 'lat', s.lat, 'lng', s.lng, 'exact', s.exact) ORDER BY s.city, s.name), '[]') FROM coach_stations s WHERE s.company_id = c.id),
      'services', (SELECT coalesce(jsonb_agg(jsonb_build_object('from', v.from_station, 'to', v.to_station, 'class', v.class, 'price', v.price, 'return_price', v.return_price, 'duration_min', v.duration_min,
          'departures', (SELECT coalesce(jsonb_agg(to_char(d, 'HH24:MI') ORDER BY d), '[]') FROM unnest(v.departures) d)) ORDER BY v.class, v.id), '[]') FROM coach_services v WHERE v.company_id = c.id))
      || CASE WHEN staff THEN jsonb_build_object('source', c.source) ELSE '{}' END ORDER BY k.name, c.name)
    FROM coach_companies c JOIN countries k ON k.code = c.country_code
    WHERE staff OR (c.status = 'published' AND bus_country_open(c.country_code))), '[]');
END $$;

-- The whole company at once: its stations and services are replaced.
CREATE OR REPLACE FUNCTION public.admin_save_coach(p jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid := nullif(p ->> 'id', '')::uuid; x jsonb; ids jsonb := '{}'; n uuid; st text := coalesce(p ->> 'status', 'draft');
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF jsonb_typeof(p -> 'stations') IS DISTINCT FROM 'array' OR jsonb_typeof(p -> 'services') IS DISTINCT FROM 'array'
     OR jsonb_array_length(p -> 'stations') > 100 OR jsonb_array_length(p -> 'services') > 300 THEN RAISE EXCEPTION 'BAD_VALUE'; END IF;
  IF st = 'published' AND jsonb_array_length(p -> 'services') = 0 THEN RAISE EXCEPTION 'SERVICE_NEEDED'; END IF;
  IF v IS NULL THEN
    INSERT INTO coach_companies (country_code, name) VALUES (p ->> 'country', btrim(p ->> 'name')) RETURNING id INTO v;
  ELSIF NOT EXISTS (SELECT 1 FROM coach_companies WHERE id = v) THEN RAISE EXCEPTION 'NOT_FOUND';
  END IF;
  UPDATE coach_companies SET name = btrim(p ->> 'name'), phone = nullif(btrim(coalesce(p ->> 'phone', '')), ''), website = nullif(btrim(coalesce(p ->> 'website', '')), ''),
    source = nullif(btrim(coalesce(p ->> 'source', '')), ''), checked_on = nullif(p ->> 'checked_on', '')::date, status = st, updated_at = now(), updated_by = auth.uid() WHERE id = v;
  DELETE FROM coach_services WHERE company_id = v;
  DELETE FROM coach_stations WHERE company_id = v;
  FOR x IN SELECT * FROM jsonb_array_elements(p -> 'stations') LOOP
    INSERT INTO coach_stations (company_id, city, name, hint, lat, lng, exact)
      VALUES (v, btrim(x ->> 'city'), btrim(x ->> 'name'), nullif(btrim(coalesce(x ->> 'hint', '')), ''), (x ->> 'lat')::double precision, (x ->> 'lng')::double precision, coalesce((x ->> 'exact')::boolean, false)) RETURNING id INTO n;
    ids := ids || jsonb_build_object(x ->> 'id', n);
  END LOOP;
  FOR x IN SELECT * FROM jsonb_array_elements(p -> 'services') LOOP
    -- Only stations of this company: the ids are looked up in the list above.
    INSERT INTO coach_services (company_id, from_station, to_station, class, price, return_price, duration_min, departures)
      VALUES (v, (ids ->> (x ->> 'from'))::uuid, (ids ->> (x ->> 'to'))::uuid, btrim(x ->> 'class'), nullif(x ->> 'price', '')::int, nullif(x ->> 'return_price', '')::int, nullif(x ->> 'duration_min', '')::int,
        ARRAY(SELECT DISTINCT t::time FROM jsonb_array_elements_text(coalesce(x -> 'departures', '[]')) t ORDER BY 1));
  END LOOP;
  PERFORM siem_log('admin_action', 'low', NULL, format('Intercity company saved: %s (%s)', p ->> 'name', st), jsonb_build_object('company', v), 'audit', NULL, NULL);
  RETURN v;
END $$;
CREATE OR REPLACE FUNCTION public.admin_delete_coach(p_company uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE nm text;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  DELETE FROM coach_companies WHERE id = p_company AND status = 'draft' RETURNING name INTO nm;
  IF nm IS NULL THEN RAISE EXCEPTION 'UNPUBLISH_FIRST'; END IF;
  PERFORM siem_log('admin_action', 'low', NULL, 'Intercity company deleted: ' || nm, '{}', 'audit', NULL, NULL);
END $$;
REVOKE ALL ON FUNCTION public.coach_network(boolean), public.admin_save_coach(jsonb), public.admin_delete_coach(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.coach_network(boolean), public.admin_save_coach(jsonb), public.admin_delete_coach(uuid) TO authenticated;

-- Douala - Yaounde, from public information read on 24 December 2026. Station
-- positions are approximate. Test projects show them; anywhere else they stay
-- drafts until the team has checked them with each company.
DO $$ DECLARE c uuid; a uuid; b uuid; st text; BEGIN
  IF NOT EXISTS (SELECT 1 FROM countries WHERE code = 'CM') OR EXISTS (SELECT 1 FROM coach_companies) THEN RETURN; END IF;
  st := CASE WHEN coalesce((SELECT value = 'true'::jsonb FROM app_settings WHERE key = 'demo_wallet_topups'), false) THEN 'published' ELSE 'draft' END;

  INSERT INTO coach_companies (country_code, name, phone, website, source, checked_on, status)
    VALUES ('CM', 'Travel Lines', '+237 656 91 27 97', 'https://booking-travelline.cm', 'booking-travelline.cm/horaires', '2026-12-24', st) RETURNING id INTO c;
  INSERT INTO coach_stations (company_id, city, name, hint, lat, lng) VALUES (c, 'Douala', 'Akwa', 'Opposite Akwa Palace', 4.0497, 9.6953) RETURNING id INTO a;
  INSERT INTO coach_stations (company_id, city, name, hint, lat, lng) VALUES (c, 'Yaoundé', 'Fouda', 'Near Smalto', 3.8790, 11.5330) RETURNING id INTO b;
  INSERT INTO coach_services (company_id, from_station, to_station, class, price, return_price, duration_min, departures)
    SELECT c, f, t, 'VIP', 8000, 13000, 270, '{01:30,04:30,06:30,08:30,10:30,12:30,14:00,15:30,16:45,18:00,19:30,21:30,23:45}' FROM (VALUES (a, b), (b, a)) x(f, t);

  INSERT INTO coach_companies (country_code, name, phone, website, source, checked_on, status)
    VALUES ('CM', 'Touristique Express', '+237 676 17 97 97', 'https://www.touristique.cm', 'touristique.cm (444 Confort stations); econuma.com, August 2026 (prices per class); petitfute.com (phone)', '2026-12-24', st) RETURNING id INTO c;
  INSERT INTO coach_stations (company_id, city, name, lat, lng) VALUES (c, 'Douala', 'Ndogsimbi', 4.0390, 9.7360) RETURNING id INTO a;
  INSERT INTO coach_stations (company_id, city, name, lat, lng) VALUES (c, 'Yaoundé', 'Mvan', 3.8190, 11.5190) RETURNING id INTO b;
  INSERT INTO coach_services (company_id, from_station, to_station, class, price, duration_min) SELECT c, f, t, '444 Confort', 7500, 270 FROM (VALUES (a, b), (b, a)) x(f, t);

  INSERT INTO coach_companies (country_code, name, phone, website, source, checked_on, status)
    VALUES ('CM', 'Buca Voyages', '+237 695 47 88 93', 'https://bucavoyages.cm', 'bucavoyages.cm/services (stations, phone); no price or times published', '2026-12-24', st) RETURNING id INTO c;
  INSERT INTO coach_stations (company_id, city, name, lat, lng) VALUES (c, 'Douala', 'Mboppi', 4.0580, 9.7120) RETURNING id INTO a;
  INSERT INTO coach_stations (company_id, city, name, lat, lng) VALUES (c, 'Yaoundé', 'Mvan', 3.8190, 11.5190) RETURNING id INTO b;
  INSERT INTO coach_services (company_id, from_station, to_station, class, duration_min) SELECT c, f, t, 'Standard', 270 FROM (VALUES (a, b), (b, a)) x(f, t);

  -- To complete: only the Douala station is known.
  INSERT INTO coach_companies (country_code, name, website, source, checked_on)
    VALUES ('CM', 'Finexs Voyages', 'https://finexs-voyages.net', 'Has an official ticket app (Google Play). Douala station: Carrefour Douche (kribicameroun.com). Ask for prices, times and the Yaounde station', '2026-12-24');
END $$;
