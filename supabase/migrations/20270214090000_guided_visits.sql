-- Guided visits of historical places (asked on 27 December 2026).
-- A licensed agency sells the visit with its approved guide; MboaExpress brings the people
-- and holds the booking. The largest group is worked out from the cars really free that day.
-- The visitors pay in advance; 24 hours before, the visit is confirmed or everybody is refunded.

ALTER TABLE public.country_services DROP CONSTRAINT IF EXISTS country_services_service_check;
ALTER TABLE public.country_services ADD CONSTRAINT country_services_service_check CHECK (service = ANY (ARRAY['ride','moto','coride','intercity','delivery','deluxe','errands','shops','parcels','coaches','buses','wallet','gifts','visits']));
INSERT INTO public.country_services (country_code, service, status, note)
  SELECT code, 'visits', 'off', 'Needs an agency with its licence, an approved guide and insurance (Cameroon: Law 2016/006)' FROM public.countries ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS public.visit_agencies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 120), phone text CHECK (length(phone) <= 30),
  licence_no text NOT NULL CHECK (length(btrim(licence_no)) BETWEEN 3 AND 80), licence_until date NOT NULL, insurance_until date NOT NULL,
  guide_name text NOT NULL CHECK (length(btrim(guide_name)) BETWEEN 2 AND 120), guide_approval text NOT NULL CHECK (length(btrim(guide_approval)) BETWEEN 3 AND 80),
  active boolean NOT NULL DEFAULT false, demo boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now(), updated_by uuid);
CREATE TABLE IF NOT EXISTS public.visits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), slug text UNIQUE, country_code text NOT NULL REFERENCES public.countries(code) ON DELETE CASCADE, city text NOT NULL,
  title_en text NOT NULL CHECK (length(title_en) BETWEEN 3 AND 120), title_fr text NOT NULL CHECK (length(title_fr) BETWEEN 3 AND 120),
  body_en text NOT NULL CHECK (length(body_en) BETWEEN 3 AND 900), body_fr text NOT NULL CHECK (length(body_fr) BETWEEN 3 AND 900),
  stops_en text NOT NULL DEFAULT '' CHECK (length(stops_en) <= 600), stops_fr text NOT NULL DEFAULT '' CHECK (length(stops_fr) <= 600),
  meet text NOT NULL CHECK (length(meet) BETWEEN 3 AND 160), minutes int NOT NULL CHECK (minutes BETWEEN 60 AND 720),
  price int NOT NULL CHECK (price BETWEEN 500 AND 500000), min_people int NOT NULL DEFAULT 4 CHECK (min_people BETWEEN 1 AND 60), guide_max int NOT NULL DEFAULT 20 CHECK (guide_max BETWEEN 1 AND 60),
  car_pay int NOT NULL CHECK (car_pay BETWEEN 500 AND 500000), art text NOT NULL DEFAULT 'city' CHECK (art ~ '^[a-z]{3,12}$'), agency_id uuid REFERENCES public.visit_agencies(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')), updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid);
CREATE TABLE IF NOT EXISTS public.visit_departures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), visit_id uuid NOT NULL REFERENCES public.visits(id) ON DELETE RESTRICT, kind text NOT NULL CHECK (kind IN ('private', 'open')),
  starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL, price int NOT NULL, min_people int NOT NULL, car_pay int NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'confirmed', 'cancelled', 'review', 'done')), why text, agency_due int, agency_paid_at timestamptz, reminded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), CHECK (ends_at > starts_at));
CREATE INDEX IF NOT EXISTS visit_departures_when ON public.visit_departures (starts_at) WHERE status IN ('open', 'confirmed');
CREATE TABLE IF NOT EXISTS public.visit_bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), departure_id uuid NOT NULL REFERENCES public.visit_departures(id) ON DELETE CASCADE, user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  people int NOT NULL CHECK (people BETWEEN 1 AND 60), total int NOT NULL CHECK (total > 0), code text NOT NULL, status text NOT NULL DEFAULT 'paid' CHECK (status IN ('paid', 'refunded')),
  boarded_at timestamptz, created_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS visit_bookings_once ON public.visit_bookings (departure_id, user_id) WHERE status = 'paid';
CREATE UNIQUE INDEX IF NOT EXISTS visit_bookings_code ON public.visit_bookings (departure_id, code);
CREATE TABLE IF NOT EXISTS public.visit_cars (
  departure_id uuid NOT NULL REFERENCES public.visit_departures(id) ON DELETE CASCADE, driver_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE, id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  seats int NOT NULL, pay int NOT NULL, tax int NOT NULL DEFAULT 0, done_at timestamptz, status text NOT NULL DEFAULT 'accepted' CHECK (status IN ('accepted', 'left', 'released', 'done')), wrong int NOT NULL DEFAULT 0, accepted_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (departure_id, driver_id));
ALTER TABLE public.visit_cars ADD COLUMN IF NOT EXISTS tax int NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS done_at timestamptz;
-- The tax list also keeps the tax of a visit, which is not a ride; tax records stay even when a ride is erased.
ALTER TABLE public.driver_tax DROP CONSTRAINT IF EXISTS driver_tax_ride_id_fkey;
CREATE INDEX IF NOT EXISTS visit_cars_driver ON public.visit_cars (driver_id) WHERE status = 'accepted';
-- Everything goes through the functions below.
DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['visit_agencies', 'visits', 'visit_departures', 'visit_bookings', 'visit_cars'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t); EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t); EXECUTE format('GRANT ALL ON public.%I TO service_role', t); END LOOP; END $$;

-- Cars free for the whole visit, half an hour before and after included.
CREATE OR REPLACE FUNCTION public.visit_fleet(p_from timestamptz, p_to timestamptz, p_departure uuid DEFAULT NULL)
RETURNS TABLE(driver_id uuid, seats int) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH w AS (SELECT tstzrange(p_from - interval '30 minutes', p_to + interval '30 minutes') AS r)
  SELECT p.id, least(coalesce(s.own_seats, m.seats, 4), 8) FROM w, profiles p LEFT JOIN vehicle_space s ON s.driver_id = p.id LEFT JOIN vehicle_models m ON m.key = s.model_key
  WHERE p.role = 'driver' AND p.provider_status IN ('approved', 'active') AND vehicle_kind(p.vehicle_type) = 'car' AND NOT is_isolated(p.id) AND NOT driver_papers_block(p.id)
    AND NOT EXISTS (SELECT 1 FROM ride_requests x WHERE x.driver_id = p.id AND x.status IN ('accepted', 'arrived') AND x.scheduled_time IS NOT NULL AND trip_hours(x) && w.r)
    AND NOT EXISTS (SELECT 1 FROM shift_bookings b JOIN courier_shifts c ON c.id = b.shift_id WHERE b.driver_id = p.id AND b.status IN ('booked', 'active') AND tstzrange(c.starts_at, c.ends_at) && w.r)
    AND NOT EXISTS (SELECT 1 FROM visit_cars v JOIN visit_departures d ON d.id = v.departure_id WHERE v.driver_id = p.id AND v.status = 'accepted' AND d.status IN ('open', 'confirmed') AND d.id IS DISTINCT FROM p_departure AND tstzrange(d.starts_at, d.ends_at) && w.r)
$$;
CREATE OR REPLACE FUNCTION public.visit_people(p_departure uuid) RETURNS int LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(sum(people), 0)::int FROM visit_bookings WHERE departure_id = p_departure AND status = 'paid' $$;
CREATE OR REPLACE FUNCTION public.visit_covered(p_departure uuid) RETURNS int LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(sum(seats), 0)::int FROM visit_cars WHERE departure_id = p_departure AND status = 'accepted' $$;
-- Seats of the free cars, less one car kept in reserve, less what other visits at the same
-- time still need, less the seat of the guide; never more than the guide accepts.
CREATE OR REPLACE FUNCTION public.visit_largest(p_visit uuid, p_from timestamptz, p_departure uuid DEFAULT NULL)
RETURNS int LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v visits%ROWTYPE; e timestamptz; total int; small int; others int;
BEGIN
  SELECT * INTO v FROM visits WHERE id = p_visit; e := p_from + make_interval(mins => v.minutes);
  SELECT coalesce(sum(f.seats), 0), coalesce(min(f.seats), 0) INTO total, small FROM visit_fleet(p_from, e, p_departure) f;
  SELECT coalesce(sum(greatest(visit_people(d.id) + 1 - visit_covered(d.id), 0)), 0) INTO others FROM visit_departures d
    WHERE d.status IN ('open', 'confirmed') AND d.id IS DISTINCT FROM p_departure AND tstzrange(d.starts_at, d.ends_at) && tstzrange(p_from, e) AND visit_people(d.id) > 0;
  RETURN greatest(least(v.guide_max, total - small - others - 1), 0);
END $$;
/* No licence, no insurance or no approved guide on that day: nothing is sold. */
CREATE OR REPLACE FUNCTION public.visit_sellable(p_visit uuid, p_on date) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM visits v JOIN visit_agencies a ON a.id = v.agency_id WHERE v.id = p_visit AND v.status = 'published' AND a.active AND a.licence_until >= p_on AND a.insurance_until >= p_on
    AND service_open('visits', v.country_code) AND (NOT a.demo OR coalesce((SELECT value = 'true'::jsonb FROM app_settings WHERE key = 'demo_wallet_topups'), false))) $$;
CREATE OR REPLACE FUNCTION public.visit_zone(p_country text) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ SELECT coalesce((SELECT timezone FROM countries WHERE code = p_country), 'Africa/Douala') $$;

CREATE OR REPLACE FUNCTION public.visit_list() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'visits', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'city', v.city, 'title', jsonb_build_object('en', v.title_en, 'fr', v.title_fr), 'body', jsonb_build_object('en', v.body_en, 'fr', v.body_fr), 'stops', jsonb_build_object('en', v.stops_en, 'fr', v.stops_fr),
        'meet', v.meet, 'minutes', v.minutes, 'price', v.price, 'min', v.min_people, 'max', v.guide_max, 'art', v.art, 'agency', a.name, 'licence', a.licence_no, 'guide', a.guide_name, 'demo', a.demo,
        'departures', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'at', d.starts_at, 'people', visit_people(d.id), 'min', d.min_people, 'price', d.price) ORDER BY d.starts_at), '[]') FROM visit_departures d WHERE d.visit_id = v.id AND d.kind = 'open' AND d.status = 'open' AND d.starts_at > now() + interval '25 hours' AND a.licence_until >= d.starts_at::date AND a.insurance_until >= d.starts_at::date)) ORDER BY v.title_en), '[]')
      FROM visits v JOIN visit_agencies a ON a.id = v.agency_id WHERE visit_sellable(v.id, current_date)),
    'mine', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'departure', d.id, 'kind', d.kind, 'at', d.starts_at, 'title', jsonb_build_object('en', v.title_en, 'fr', v.title_fr), 'meet', v.meet, 'people', b.people, 'total', b.total, 'status', CASE WHEN b.status = 'refunded' THEN 'refunded' ELSE d.status END,
        'code', CASE WHEN b.status = 'paid' THEN b.code END, 'boarded', b.boarded_at IS NOT NULL, 'guide', a.guide_name, 'agency', a.name, 'phone', CASE WHEN d.status = 'confirmed' AND b.status = 'paid' THEN a.phone END,
        'cars', CASE WHEN d.status = 'confirmed' AND b.status = 'paid' THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('name', split_part(p.full_name, ' ', 1), 'plate', p.vehicle_plate)), '[]') FROM visit_cars c JOIN profiles p ON p.id = c.driver_id WHERE c.departure_id = d.id AND c.status = 'accepted') END) ORDER BY d.starts_at), '[]')
      FROM visit_bookings b JOIN visit_departures d ON d.id = b.departure_id JOIN visits v ON v.id = d.visit_id LEFT JOIN visit_agencies a ON a.id = v.agency_id WHERE b.user_id = auth.uid() AND d.starts_at > now() - interval '7 days'));
END $$;

/** How many people can still come: a private group on that day, or one open departure. */
CREATE OR REPLACE FUNCTION public.visit_room(p_visit uuid, p_at timestamptz DEFAULT NULL, p_departure uuid DEFAULT NULL)
RETURNS int LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE d visit_departures%ROWTYPE; n int; taken int;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF p_departure IS NULL THEN RETURN CASE WHEN p_at IS NULL OR NOT visit_sellable(p_visit, p_at::date) THEN 0 ELSE visit_largest(p_visit, p_at) END; END IF;
  SELECT * INTO d FROM visit_departures WHERE id = p_departure AND visit_id = p_visit AND kind = 'open' AND status = 'open';
  IF d.id IS NULL OR NOT visit_sellable(d.visit_id, d.starts_at::date) THEN RETURN 0; END IF;
  taken := visit_people(d.id); n := visit_largest(d.visit_id, d.starts_at, d.id) - taken;
  -- In the last two days only the cars that already said yes count.
  IF d.starts_at < now() + interval '48 hours' THEN n := least(n, visit_covered(d.id) - 1 - taken); END IF;
  RETURN greatest(n, 0);
END $$;

CREATE OR REPLACE FUNCTION public.visit_call_drivers(p_departure uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d visit_departures%ROWTYPE; r record; z text;
BEGIN
  SELECT * INTO d FROM visit_departures WHERE id = p_departure;
  IF d.status <> 'open' OR visit_covered(d.id) >= visit_people(d.id) + 1 THEN RETURN; END IF;
  SELECT visit_zone(country_code) INTO z FROM visits WHERE id = d.visit_id;
  FOR r IN SELECT f.driver_id FROM visit_fleet(d.starts_at, d.ends_at, d.id) f WHERE NOT EXISTS (SELECT 1 FROM visit_cars c WHERE c.departure_id = d.id AND c.driver_id = f.driver_id) LIMIT 60 LOOP
    PERFORM push_notify(r.driver_id, CASE WHEN user_is_english(r.driver_id) THEN 'Group visit: ' ELSE 'Visite en groupe : ' END || d.car_pay || ' FCFA', to_char(d.starts_at AT TIME ZONE z, 'DD/MM HH24:MI'), '/?open=dvisits', 'vis-' || left(d.id::text, 8), 720);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.book_visit(p_visit uuid, p_people int, p_total int, p_at timestamptz DEFAULT NULL, p_departure uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v visits%ROWTYPE; d visit_departures%ROWTYPE; room int; total int; b uuid; c text; h int;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF is_isolated(auth.uid()) THEN RAISE EXCEPTION 'ACCOUNT_RESTRICTED: this account is under security review. Contact support.' USING ERRCODE = '42501'; END IF;
  -- One booking at a time: the same seat is never sold twice.
  PERFORM pg_advisory_xact_lock(hashtextextended('visits', 0));
  SELECT * INTO v FROM visits WHERE id = p_visit;
  IF v.id IS NULL OR p_people IS NULL OR p_people < 1 THEN RAISE EXCEPTION 'INVALID_VISIT: choose the visit and the number of people'; END IF;
  IF p_departure IS NULL THEN
    h := extract(hour FROM p_at AT TIME ZONE visit_zone(v.country_code));
    IF p_at IS NULL OR p_at < now() + interval '48 hours' OR p_at > now() + interval '90 days' THEN RAISE EXCEPTION 'VISIT_DATE: choose a day from 2 to 90 days ahead'; END IF;
    IF h < 7 OR p_at + make_interval(mins => v.minutes) > (date_trunc('day', p_at AT TIME ZONE visit_zone(v.country_code)) + interval '18 hours') AT TIME ZONE visit_zone(v.country_code) THEN RAISE EXCEPTION 'VISIT_HOURS: visits take place between 7:00 and 18:00'; END IF;
    room := visit_room(v.id, p_at); total := v.price * greatest(p_people, v.min_people);
  ELSE
    SELECT * INTO d FROM visit_departures WHERE id = p_departure AND visit_id = v.id AND kind = 'open' AND status = 'open' FOR UPDATE;
    IF d.id IS NULL OR d.starts_at < now() + interval '25 hours' THEN RAISE EXCEPTION 'VISIT_CLOSED: this departure no longer takes bookings'; END IF;
    IF EXISTS (SELECT 1 FROM visit_bookings WHERE departure_id = d.id AND user_id = auth.uid() AND status = 'paid') THEN RAISE EXCEPTION 'ALREADY_BOOKED: you already have places on this departure'; END IF;
    room := visit_room(v.id, NULL, d.id); total := d.price * p_people;
  END IF;
  IF p_people > room THEN RAISE EXCEPTION 'VISIT_FULL: % places left on that day', room; END IF;
  IF p_total IS DISTINCT FROM total THEN RAISE EXCEPTION 'PRICE_CHANGED: the price has changed, look again before paying'; END IF;
  IF p_departure IS NULL THEN
    INSERT INTO visit_departures (visit_id, kind, starts_at, ends_at, price, min_people, car_pay) VALUES (v.id, 'private', p_at, p_at + make_interval(mins => v.minutes), v.price, 1, v.car_pay) RETURNING * INTO d;
  END IF;
  LOOP c := lpad((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint % 1000000)::text, 6, '0'); EXIT WHEN NOT EXISTS (SELECT 1 FROM visit_bookings WHERE departure_id = d.id AND code = c); END LOOP;
  INSERT INTO visit_bookings (departure_id, user_id, people, total, code) VALUES (d.id, auth.uid(), p_people, total, c) RETURNING id INTO b;
  PERFORM errand_wallet(auth.uid(), NULL, 'debit', total, 'VIS-' || upper(left(replace(b::text, '-', ''), 16)), 'Guided visit', v.title_fr || ' · ' || p_people);
  PERFORM visit_call_drivers(d.id);
  RETURN b;
END $$;

CREATE OR REPLACE FUNCTION public.visit_refund(p_booking uuid, p_say boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE b visit_bookings%ROWTYPE; en boolean;
BEGIN
  UPDATE visit_bookings SET status = 'refunded' WHERE id = p_booking AND status = 'paid' RETURNING * INTO b;
  IF b.id IS NULL THEN RETURN; END IF;
  PERFORM errand_wallet(b.user_id, NULL, 'credit', b.total, 'VRF-' || upper(left(replace(b.id::text, '-', ''), 16)), 'Refund', 'Visite annulée : remboursement');
  IF p_say THEN en := user_is_english(b.user_id); PERFORM push_notify(b.user_id, CASE WHEN en THEN 'Visit cancelled: you are refunded' ELSE 'Visite annulée : vous êtes remboursé' END, b.total || ' FCFA', '/?open=visits', 'vis-' || left(b.id::text, 8), 1440); END IF;
END $$;
CREATE OR REPLACE FUNCTION public.visit_drop_departure(p_departure uuid, p_why text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record;
BEGIN
  UPDATE visit_departures SET status = 'cancelled', why = left(p_why, 200) WHERE id = p_departure AND status IN ('open', 'confirmed', 'review');
  IF NOT FOUND THEN RETURN; END IF;
  FOR r IN SELECT id FROM visit_bookings WHERE departure_id = p_departure AND status = 'paid' LOOP PERFORM visit_refund(r.id, true); END LOOP;
  FOR r IN UPDATE visit_cars SET status = 'released' WHERE departure_id = p_departure AND status = 'accepted' RETURNING driver_id LOOP
    PERFORM push_notify(r.driver_id, CASE WHEN user_is_english(r.driver_id) THEN 'Group visit cancelled' ELSE 'Visite en groupe annulée' END, CASE WHEN user_is_english(r.driver_id) THEN 'You are free at that time' ELSE 'Vous êtes libre à cette heure' END, '/?open=dvisits', 'vis-' || left(p_departure::text, 8), 1440); END LOOP;
END $$;
CREATE OR REPLACE FUNCTION public.cancel_visit(p_booking uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d visit_departures%ROWTYPE;
BEGIN
  SELECT x.* INTO d FROM visit_bookings b JOIN visit_departures x ON x.id = b.departure_id WHERE b.id = p_booking AND b.user_id = auth.uid() AND b.status = 'paid' FOR UPDATE OF x;
  IF d.id IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF d.status <> 'open' OR d.starts_at < now() + interval '24 hours' THEN RAISE EXCEPTION 'VISIT_CONFIRMED: the visit is confirmed, contact support'; END IF;
  PERFORM visit_refund(p_booking, false);
  IF d.kind = 'private' THEN PERFORM visit_drop_departure(d.id, 'Cancelled by the group'); END IF;
END $$;

-- ---- Drivers ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.visit_jobs() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'offers', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'at', d.starts_at, 'until', d.ends_at, 'title', jsonb_build_object('en', v.title_en, 'fr', v.title_fr), 'meet', v.meet, 'pay', d.car_pay) ORDER BY d.starts_at), '[]')
      FROM visit_departures d JOIN visits v ON v.id = d.visit_id WHERE d.status = 'open' AND d.starts_at > now() + interval '24 hours' AND visit_people(d.id) > 0 AND visit_covered(d.id) < visit_people(d.id) + 1
        AND NOT EXISTS (SELECT 1 FROM visit_cars c WHERE c.departure_id = d.id AND c.driver_id = auth.uid()) AND auth.uid() IN (SELECT f.driver_id FROM visit_fleet(d.starts_at, d.ends_at, d.id) f)),
    'mine', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'at', d.starts_at, 'until', d.ends_at, 'title', jsonb_build_object('en', v.title_en, 'fr', v.title_fr), 'stops', jsonb_build_object('en', v.stops_en, 'fr', v.stops_fr), 'meet', v.meet, 'pay', c.pay, 'status', d.status, 'car', c.status,
        'guide', a.guide_name, 'phone', CASE WHEN d.status = 'confirmed' THEN a.phone END, 'people', visit_people(d.id), 'boarded', (SELECT coalesce(sum(people), 0) FROM visit_bookings b WHERE b.departure_id = d.id AND b.status = 'paid' AND b.boarded_at IS NOT NULL)) ORDER BY d.starts_at), '[]')
      FROM visit_cars c JOIN visit_departures d ON d.id = c.departure_id JOIN visits v ON v.id = d.visit_id LEFT JOIN visit_agencies a ON a.id = v.agency_id WHERE c.driver_id = auth.uid() AND c.status IN ('accepted', 'done') AND d.starts_at > now() - interval '3 days')) $$;
CREATE OR REPLACE FUNCTION public.visit_accept(p_departure uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d visit_departures%ROWTYPE; s int;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('visits', 0)); PERFORM pg_advisory_xact_lock(hashtextextended('job:' || auth.uid()::text, 0));
  SELECT * INTO d FROM visit_departures WHERE id = p_departure FOR UPDATE;
  IF auth.uid() IS NULL OR d.id IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  SELECT f.seats INTO s FROM visit_fleet(d.starts_at, d.ends_at, d.id) f WHERE f.driver_id = auth.uid();
  IF s IS NULL THEN RAISE EXCEPTION 'NOT_FREE: you already have a job at that time, or your file is not complete' USING ERRCODE = '42501'; END IF;
  IF d.status <> 'open' OR d.starts_at < now() + interval '24 hours' OR visit_covered(d.id) >= visit_people(d.id) + 1 THEN RAISE EXCEPTION 'VISIT_TAKEN: this visit already has its cars'; END IF;
  IF EXISTS (SELECT 1 FROM visit_bookings WHERE departure_id = d.id AND user_id = auth.uid() AND status = 'paid') THEN RAISE EXCEPTION 'OWN_RIDE: you cannot drive your own booking'; END IF;
  INSERT INTO visit_cars (departure_id, driver_id, seats, pay) VALUES (d.id, auth.uid(), s, d.car_pay) ON CONFLICT (departure_id, driver_id) DO UPDATE SET status = 'accepted', seats = EXCLUDED.seats, accepted_at = now() WHERE visit_cars.status IN ('left', 'released');
END $$;
CREATE OR REPLACE FUNCTION public.visit_leave(p_departure uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d visit_departures%ROWTYPE;
BEGIN
  SELECT * INTO d FROM visit_departures WHERE id = p_departure FOR UPDATE;
  IF d.status IS DISTINCT FROM 'open' THEN RAISE EXCEPTION 'VISIT_CONFIRMED: the visit is confirmed, contact support'; END IF;
  UPDATE visit_cars SET status = 'left' WHERE departure_id = d.id AND driver_id = auth.uid() AND status = 'accepted';
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  PERFORM visit_call_drivers(d.id);
END $$;
/** The visitor shows the code; the driver types it. Ten wrong tries at most. */
CREATE OR REPLACE FUNCTION public.visit_board(p_departure uuid, p_code text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c visit_cars%ROWTYPE; d visit_departures%ROWTYPE; b visit_bookings%ROWTYPE;
BEGIN
  SELECT * INTO c FROM visit_cars WHERE departure_id = p_departure AND driver_id = auth.uid() AND status = 'accepted' FOR UPDATE;
  SELECT * INTO d FROM visit_departures WHERE id = p_departure;
  IF c.id IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF d.status <> 'confirmed' OR now() NOT BETWEEN d.starts_at - interval '1 hour' AND d.ends_at THEN RAISE EXCEPTION 'TOO_EARLY: codes are checked from one hour before the visit'; END IF;
  IF c.wrong >= 10 THEN RETURN jsonb_build_object('ok', false, 'why', 'locked'); END IF;
  UPDATE visit_bookings SET boarded_at = coalesce(boarded_at, now()) WHERE departure_id = d.id AND code = btrim(p_code) AND status = 'paid' RETURNING * INTO b;
  -- Counted without an error, so that the count stays.
  IF b.id IS NULL THEN UPDATE visit_cars SET wrong = wrong + 1 WHERE id = c.id; RETURN jsonb_build_object('ok', false, 'why', 'wrong'); END IF;
  RETURN jsonb_build_object('ok', true, 'people', b.people);
END $$;
CREATE OR REPLACE FUNCTION public.visit_pay_car(p_car uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c visit_cars%ROWTYPE; x int; t text; d visit_departures%ROWTYPE;
BEGIN
  UPDATE visit_cars SET status = 'done' WHERE id = p_car AND status = 'accepted' RETURNING * INTO c;
  IF c.id IS NULL THEN RETURN; END IF;
  SELECT * INTO d FROM visit_departures WHERE id = c.departure_id; SELECT title_fr INTO t FROM visits WHERE id = d.visit_id;
  x := least(coalesce(driver_tax_on(c.pay, 'standard'), 0), c.pay);
  UPDATE visit_cars SET tax = x, done_at = now() WHERE id = c.id;
  INSERT INTO driver_earnings (driver_id, amount, payment_method, description, tax_withheld) VALUES (c.driver_id, c.pay - x, 'MboaExpress Wallet', left('Visite : ' || t, 200), x);
  IF x > 0 THEN INSERT INTO driver_tax (ride_id, driver_id, month, fare, amount, cash, status, collected_at) VALUES (c.id, c.driver_id, date_trunc('month', now())::date, c.pay, x, false, 'collected', now()); END IF;
  PERFORM errand_wallet(c.driver_id, NULL, 'credit', c.pay - x, 'VCR-' || upper(left(replace(c.id::text, '-', ''), 16)), 'Trip earning', 'Visite : ' || t);
  -- Every car is back: the rest belongs to the agency, less our 10 %.
  IF NOT EXISTS (SELECT 1 FROM visit_cars WHERE departure_id = d.id AND status = 'accepted') THEN
    UPDATE visit_departures SET status = 'done', agency_due = greatest((SELECT coalesce(sum(total), 0) FROM visit_bookings WHERE departure_id = d.id AND status = 'paid') * 90 / 100 - (SELECT coalesce(sum(pay), 0) FROM visit_cars WHERE departure_id = d.id AND status = 'done'), 0)::int WHERE id = d.id;
  END IF;
END $$;
CREATE OR REPLACE FUNCTION public.visit_finish(p_departure uuid) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c uuid; d visit_departures%ROWTYPE;
BEGIN
  SELECT * INTO d FROM visit_departures WHERE id = p_departure FOR UPDATE;
  SELECT id INTO c FROM visit_cars WHERE departure_id = p_departure AND driver_id = auth.uid() AND status = 'accepted';
  IF c IS NULL OR d.status <> 'confirmed' THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF now() < d.starts_at + (d.ends_at - d.starts_at) / 2 THEN RAISE EXCEPTION 'TOO_EARLY: the visit is not over yet'; END IF;
  -- Nobody shown as present: the team looks before anyone is paid.
  IF NOT EXISTS (SELECT 1 FROM visit_bookings WHERE departure_id = d.id AND status = 'paid' AND boarded_at IS NOT NULL) THEN UPDATE visit_departures SET status = 'review', why = 'No visitor checked in' WHERE id = d.id; RETURN 'review'; END IF;
  PERFORM visit_pay_car(c); RETURN 'paid';
END $$;
-- A driver promised to a visit takes no other ride at that time.
CREATE OR REPLACE FUNCTION public.guard_visit_day() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.driver_id IS NOT NULL AND OLD.driver_id IS DISTINCT FROM NEW.driver_id AND NOT is_admin() AND EXISTS (SELECT 1 FROM visit_cars c JOIN visit_departures d ON d.id = c.departure_id
      WHERE c.driver_id = NEW.driver_id AND c.status = 'accepted' AND d.status IN ('open', 'confirmed') AND tstzrange(d.starts_at - interval '30 minutes', d.ends_at) && CASE WHEN NEW.scheduled_time IS NULL THEN tstzrange(now(), now() + interval '40 minutes') ELSE trip_hours(NEW) END) THEN
    RAISE EXCEPTION 'VISIT_DAY: you drive a group visit at that time'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_visit_day ON public.ride_requests;
CREATE TRIGGER guard_visit_day BEFORE UPDATE OF driver_id ON public.ride_requests FOR EACH ROW EXECUTE FUNCTION public.guard_visit_day();

-- ---- Every ten minutes ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.visit_sweep() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d record; r record; n int; seats int; ok int := 0; off int := 0; en boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('visits', 0));
  FOR d IN SELECT x.*, visit_zone(v.country_code) AS z FROM visit_departures x JOIN visits v ON v.id = x.visit_id WHERE x.status = 'open' AND x.starts_at <= now() + interval '24 hours' FOR UPDATE OF x SKIP LOCKED LOOP
    seats := visit_covered(d.id);
    -- More people than seats: the last to book are refunded, the others go.
    IF d.kind = 'open' THEN FOR r IN SELECT id FROM visit_bookings WHERE departure_id = d.id AND status = 'paid' ORDER BY created_at DESC LOOP EXIT WHEN visit_people(d.id) + 1 <= seats; PERFORM visit_refund(r.id, true); END LOOP; END IF;
    n := visit_people(d.id);
    IF n = 0 OR n < d.min_people OR seats < n + 1 OR d.starts_at <= now() OR NOT visit_sellable(d.visit_id, d.starts_at::date) THEN
      PERFORM visit_drop_departure(d.id, CASE WHEN n < d.min_people THEN 'Not enough visitors' WHEN seats < n + 1 THEN 'Not enough cars' ELSE 'Licence, insurance or date' END); off := off + 1; CONTINUE;
    END IF;
    -- Cars too many go free again, the last to accept first.
    FOR r IN SELECT c.id, c.driver_id, c.seats FROM visit_cars c WHERE c.departure_id = d.id AND c.status = 'accepted' ORDER BY c.accepted_at DESC LOOP
      IF seats - r.seats >= n + 1 THEN UPDATE visit_cars SET status = 'released' WHERE id = r.id; seats := seats - r.seats;
        PERFORM push_notify(r.driver_id, CASE WHEN user_is_english(r.driver_id) THEN 'Group visit: your car is not needed' ELSE 'Visite en groupe : votre voiture n’est plus nécessaire' END, CASE WHEN user_is_english(r.driver_id) THEN 'You are free at that time' ELSE 'Vous êtes libre à cette heure' END, '/?open=dvisits', 'vis-' || left(d.id::text, 8), 1440); END IF;
    END LOOP;
    UPDATE visit_departures SET status = 'confirmed' WHERE id = d.id; ok := ok + 1;
    FOR r IN SELECT user_id AS who, false AS drv FROM visit_bookings WHERE departure_id = d.id AND status = 'paid' UNION SELECT driver_id, true FROM visit_cars WHERE departure_id = d.id AND status = 'accepted' LOOP
      en := user_is_english(r.who); PERFORM push_notify(r.who, CASE WHEN en THEN 'Your visit is confirmed: ' ELSE 'Votre visite est confirmée : ' END || to_char(d.starts_at AT TIME ZONE d.z, 'DD/MM HH24:MI'), CASE WHEN r.drv THEN '' WHEN en THEN 'Your code and the meeting point are in the app' ELSE 'Votre code et le lieu de rendez-vous sont dans l’application' END, CASE WHEN r.drv THEN '/?open=dvisits' ELSE '/?open=visits' END, 'vis-' || left(d.id::text, 8), 1440);
    END LOOP;
  END LOOP;
  FOR d IN UPDATE visit_departures SET reminded_at = now() WHERE status = 'confirmed' AND reminded_at IS NULL AND starts_at BETWEEN now() AND now() + interval '2 hours' RETURNING id LOOP
    FOR r IN SELECT user_id AS who, '/?open=visits' AS u FROM visit_bookings WHERE departure_id = d.id AND status = 'paid' UNION SELECT driver_id, '/?open=dvisits' FROM visit_cars WHERE departure_id = d.id AND status = 'accepted' LOOP
      PERFORM push_notify(r.who, CASE WHEN user_is_english(r.who) THEN 'Your visit starts in less than 2 hours' ELSE 'Votre visite commence dans moins de 2 heures' END, '', r.u, 'vis-' || left(d.id::text, 8), 120); END LOOP;
  END LOOP;
  -- Not closed by the drivers: the team looks at it.
  UPDATE visit_departures SET status = 'review', why = 'Not closed by the drivers' WHERE status = 'confirmed' AND ends_at < now() - interval '12 hours';
  RETURN jsonb_build_object('confirmed', ok, 'cancelled', off);
END $$;

-- ---- Team ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_visits() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object('agencies', (SELECT coalesce(jsonb_agg(to_jsonb(a) - 'updated_by' ORDER BY a.name), '[]') FROM visit_agencies a),
    'visits', (SELECT coalesce(jsonb_agg(to_jsonb(v) - 'updated_by' || jsonb_build_object('sellable', visit_sellable(v.id, current_date)) ORDER BY v.title_en), '[]') FROM visits v),
    'countries', (SELECT jsonb_agg(jsonb_build_object('code', code, 'name', name) ORDER BY name) FROM countries),
    'departures', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'title', jsonb_build_object('en', v.title_en, 'fr', v.title_fr), 'kind', d.kind, 'at', d.starts_at, 'status', d.status, 'why', d.why, 'people', visit_people(d.id), 'min', d.min_people, 'covered', visit_covered(d.id),
        'paid', (SELECT coalesce(sum(total), 0) FROM visit_bookings b WHERE b.departure_id = d.id AND b.status = 'paid'), 'agency_due', d.agency_due, 'agency_paid_at', d.agency_paid_at, 'boarded', (SELECT count(*) FROM visit_bookings b WHERE b.departure_id = d.id AND b.boarded_at IS NOT NULL)) ORDER BY d.starts_at DESC), '[]')
      FROM visit_departures d JOIN visits v ON v.id = d.visit_id WHERE d.starts_at > now() - interval '60 days'));
END $$;
CREATE OR REPLACE FUNCTION public.admin_save_agency(p jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid := coalesce(nullif(p ->> 'id', '')::uuid, gen_random_uuid());
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  INSERT INTO visit_agencies (id, name, phone, licence_no, licence_until, insurance_until, guide_name, guide_approval, active, updated_by)
  VALUES (v, btrim(p ->> 'name'), nullif(btrim(coalesce(p ->> 'phone', '')), ''), btrim(p ->> 'licence_no'), (p ->> 'licence_until')::date, (p ->> 'insurance_until')::date, btrim(p ->> 'guide_name'), btrim(p ->> 'guide_approval'), coalesce((p ->> 'active')::boolean, false), auth.uid())
  ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, phone = EXCLUDED.phone, licence_no = EXCLUDED.licence_no, licence_until = EXCLUDED.licence_until, insurance_until = EXCLUDED.insurance_until, guide_name = EXCLUDED.guide_name, guide_approval = EXCLUDED.guide_approval, active = EXCLUDED.active, updated_by = EXCLUDED.updated_by;
  PERFORM siem_log('admin_action', 'medium', NULL, format('Visit agency saved: %s', left(p ->> 'name', 80)), jsonb_build_object('agency', v), 'audit', NULL, NULL);
  RETURN v;
END $$;
CREATE OR REPLACE FUNCTION public.admin_save_visit(p jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid := coalesce(nullif(p ->> 'id', '')::uuid, gen_random_uuid()); pr int := (p ->> 'price')::int; mn int := (p ->> 'min_people')::int; cp int := (p ->> 'car_pay')::int;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  -- The smallest group must pay for its cars (4 seats each, the guide included) and our 10 %.
  IF pr * mn * 0.9 < cp * ceil((mn + 1) / 4.0) THEN RAISE EXCEPTION 'VISIT_PRICE: the smallest group does not cover the cars, raise the price or the minimum'; END IF;
  IF (p ->> 'guide_max')::int < mn THEN RAISE EXCEPTION 'VISIT_GROUP: the maximum is below the minimum'; END IF;
  INSERT INTO visits (id, country_code, city, title_en, title_fr, body_en, body_fr, stops_en, stops_fr, meet, minutes, price, min_people, guide_max, car_pay, art, agency_id, status, updated_by)
  VALUES (v, upper(p ->> 'country_code'), btrim(p ->> 'city'), btrim(p ->> 'title_en'), btrim(p ->> 'title_fr'), btrim(p ->> 'body_en'), btrim(p ->> 'body_fr'), btrim(coalesce(p ->> 'stops_en', '')), btrim(coalesce(p ->> 'stops_fr', '')), btrim(p ->> 'meet'), (p ->> 'minutes')::int, pr, mn, (p ->> 'guide_max')::int, cp, coalesce(nullif(p ->> 'art', ''), 'city'), nullif(p ->> 'agency_id', '')::uuid, coalesce(p ->> 'status', 'draft'), auth.uid())
  ON CONFLICT (id) DO UPDATE SET country_code = EXCLUDED.country_code, city = EXCLUDED.city, title_en = EXCLUDED.title_en, title_fr = EXCLUDED.title_fr, body_en = EXCLUDED.body_en, body_fr = EXCLUDED.body_fr, stops_en = EXCLUDED.stops_en, stops_fr = EXCLUDED.stops_fr, meet = EXCLUDED.meet, minutes = EXCLUDED.minutes,
    price = EXCLUDED.price, min_people = EXCLUDED.min_people, guide_max = EXCLUDED.guide_max, car_pay = EXCLUDED.car_pay, art = EXCLUDED.art, agency_id = EXCLUDED.agency_id, status = EXCLUDED.status, updated_at = now(), updated_by = EXCLUDED.updated_by;
  PERFORM siem_log('admin_action', 'low', NULL, format('Visit saved: %s', left(p ->> 'title_en', 80)), jsonb_build_object('visit', v), 'audit', NULL, NULL);
  RETURN v;
END $$;
CREATE OR REPLACE FUNCTION public.admin_visit_departure(p_action text, p_id uuid, p_at timestamptz DEFAULT NULL, p_note text DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v visits%ROWTYPE; r record;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF p_action = 'add' THEN
    SELECT * INTO v FROM visits WHERE id = p_id;
    IF NOT visit_sellable(v.id, p_at::date) THEN RAISE EXCEPTION 'NO_LICENCE: the licence, the insurance and the guide must be valid on that day'; END IF;
    IF p_at < now() + interval '72 hours' THEN RAISE EXCEPTION 'VISIT_DATE: choose a day at least 3 days ahead'; END IF;
    INSERT INTO visit_departures (visit_id, kind, starts_at, ends_at, price, min_people, car_pay) VALUES (v.id, 'open', p_at, p_at + make_interval(mins => v.minutes), v.price, v.min_people, v.car_pay);
  ELSIF p_action = 'cancel' THEN PERFORM visit_drop_departure(p_id, coalesce(p_note, 'Cancelled by the team'));
  ELSIF p_action = 'pay' THEN
    IF NOT EXISTS (SELECT 1 FROM visit_departures WHERE id = p_id AND status = 'review') THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
    FOR r IN SELECT id FROM visit_cars WHERE departure_id = p_id AND status = 'accepted' LOOP PERFORM visit_pay_car(r.id); END LOOP;
    -- Every car already paid before the check: the visit is closed the same way.
    UPDATE visit_departures d SET status = 'done', agency_due = greatest((SELECT coalesce(sum(total), 0) FROM visit_bookings WHERE departure_id = d.id AND status = 'paid') * 90 / 100 - (SELECT coalesce(sum(pay), 0) FROM visit_cars WHERE departure_id = d.id AND status = 'done'), 0)::int WHERE id = p_id AND status = 'review';
  ELSIF p_action = 'agency_paid' THEN UPDATE visit_departures SET agency_paid_at = now() WHERE id = p_id AND status = 'done' AND agency_paid_at IS NULL;
  ELSE RAISE EXCEPTION 'NOT_FOUND'; END IF;
  PERFORM siem_log('admin_action', 'medium', NULL, format('Visit departure: %s', p_action), jsonb_build_object('id', p_id), 'audit', NULL, NULL);
END $$;

DO $$ DECLARE f text; BEGIN
  FOR f IN SELECT p.oid::regprocedure::text FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND (p.proname LIKE 'visit\_%' OR p.proname IN ('book_visit', 'cancel_visit', 'admin_visits', 'admin_save_agency', 'admin_save_visit', 'admin_visit_departure', 'guard_visit_day')) LOOP
    EXECUTE 'REVOKE ALL ON FUNCTION ' || f || ' FROM PUBLIC, anon, authenticated'; EXECUTE 'GRANT EXECUTE ON FUNCTION ' || f || ' TO service_role'; END LOOP;
  FOR f IN SELECT p.oid::regprocedure::text FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('visit_list', 'visit_room', 'book_visit', 'cancel_visit', 'visit_jobs', 'visit_accept', 'visit_leave', 'visit_board', 'visit_finish', 'admin_visits', 'admin_save_agency', 'admin_save_visit', 'admin_visit_departure') LOOP
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || f || ' TO authenticated'; END LOOP;
END $$;

-- The first circuit. In the test project a sample agency lets everybody try it; anywhere else
-- it stays a draft until a real agency, its licence and its guide are entered.
INSERT INTO public.visits (slug, country_code, city, title_en, title_fr, body_en, body_fr, stops_en, stops_fr, meet, minutes, price, min_people, guide_max, car_pay, art)
SELECT 'douala-memory', 'CM', 'Douala', 'Douala, city of memory', 'Douala, ville de mémoire',
  'Half a day with a guide in the streets where the Duala kings answered the colonial power with letters, lawyers and courage, then to the river that gives the city its great festival.',
  'Une demi-journée avec un guide dans les rues où les rois duala ont répondu au pouvoir colonial par des lettres, des avocats et du courage, puis au fleuve qui donne à la ville sa grande fête.',
  'Bonanjo, the palace of the Bell family' || chr(10) || 'La Nouvelle Liberté, at the Deïdo roundabout' || chr(10) || 'The Wouri, home of the Ngondo', 'Bonanjo, le palais de la famille Bell' || chr(10) || 'La Nouvelle Liberté, au rond-point Deïdo' || chr(10) || 'Le Wouri, fleuve du Ngondo',
  'Bonanjo, Douala', 240, 10000, 4, 20, 12600, 'palace' WHERE EXISTS (SELECT 1 FROM public.countries WHERE code = 'CM') ON CONFLICT (slug) DO NOTHING;
DO $$ DECLARE a uuid; BEGIN
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE email = 'tester.rider01@mboa.test') OR EXISTS (SELECT 1 FROM visit_agencies WHERE demo) THEN RETURN; END IF;
  INSERT INTO visit_agencies (name, phone, licence_no, licence_until, insurance_until, guide_name, guide_approval, active, demo) VALUES ('Agence exemple (test)', NULL, 'TEST-0000', current_date + 365, current_date + 365, 'Guide exemple', 'TEST-0000', true, true) RETURNING id INTO a;
  UPDATE visits SET agency_id = a, status = 'published' WHERE slug = 'douala-memory' AND agency_id IS NULL;
  UPDATE country_services SET status = 'on', note = 'Test project only: sample agency' WHERE country_code = 'CM' AND service = 'visits';
  INSERT INTO visit_departures (visit_id, kind, starts_at, ends_at, price, min_people, car_pay) SELECT id, 'open', t, t + interval '4 hours', price, min_people, car_pay FROM visits, (SELECT ((current_date + 13)::timestamp + interval '9 hours') AT TIME ZONE 'Africa/Douala' AS t) x WHERE slug = 'douala-memory';
END $$;

-- The visits belong to the export of one's data, and the timers know them.
CREATE OR REPLACE FUNCTION public.export_my_data()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid := auth.uid();
  result jsonb := jsonb_build_object('generated_at', now(), 'user_id', v_user);
  src record;
  rows jsonb;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;

  -- Every table that holds rows about a person, the column that links them,
  -- and the name used in the file.
  FOR src IN SELECT * FROM (VALUES
      ('profiles', 'id', 'profiles'), ('ride_requests', 'user_id', 'ride_requests'), ('ride_requests', 'driver_id', 'ride_requests_as_driver'),
      ('saved_places', 'user_id', 'saved_places'), ('wallet_transactions', 'user_id', 'wallet_transactions'), ('payment_attempts', 'user_id', 'payment_attempts'),
      ('sos_alerts', 'user_id', 'sos_alerts'), ('emergency_contacts', 'user_id', 'emergency_contacts'), ('complaints', 'user_id', 'complaints'),
      ('notification_preferences', 'user_id', 'notification_preferences'), ('user_languages', 'user_id', 'user_languages'), ('user_locations', 'user_id', 'user_locations'),
      ('provider_applications', 'user_id', 'provider_applications'), ('driver_applications', 'driver_id', 'driver_applications'),
      ('provider_documents', 'provider_id', 'provider_documents'), ('provider_vehicles', 'provider_id', 'provider_vehicles'),
      ('driver_earnings', 'driver_id', 'driver_earnings'), ('ride_reviews', 'reviewer_id', 'ride_reviews'), ('passenger_points', 'user_id', 'points'), ('corides', 'owner_id', 'corides'),
      ('coride_bookings', 'passenger_id', 'coride_bookings'),
      ('incident_reports', 'reporter_id', 'incident_reports'), ('consents', 'user_id', 'consents'), ('data_requests', 'user_id', 'data_requests'),
      ('ride_tips', 'passenger_id', 'ride_tips_given'), ('ride_tips', 'driver_id', 'ride_tips_received'),
      ('errands', 'customer_id', 'errands'), ('errands', 'driver_id', 'errands_as_courier'),
      ('errand_tips', 'customer_id', 'errand_tips_given'), ('errand_tips', 'driver_id', 'errand_tips_received'),
      ('bus_drivers', 'driver_id', 'bus_lines_allowed'), ('bus_runs', 'driver_id', 'bus_runs'),
      ('household_cycles', 'user_id', 'household_reminders'),
      ('wallet_gifts', 'sender_id', 'gifts_sent'), ('wallet_gifts', 'recipient_id', 'gifts_received'),
      ('summary_links', 'user_id', 'summary_links'), ('email_outbox', 'user_id', 'summary_emails'),
      ('vendor_members', 'user_id', 'business_memberships'), ('vendors', 'owner_id', 'businesses'),
      ('vendor_contracts', 'accepted_by', 'contracts_accepted'),
      ('shift_bookings', 'driver_id', 'courier_shifts'), ('owner_cars', 'user_id', 'my_cars'), ('ride_owner_cars', 'user_id', 'my_cars_by_trip'), ('own_car_drivers', 'user_id', 'licence_since'), ('business_accounts', 'owner_id', 'my_company'), ('business_contracts', 'signed_by', 'my_company_contracts'), ('business_members', 'user_id', 'company_i_travel_for'), ('cash_dues', 'driver_id', 'cash_commission'), ('driver_drops', 'driver_id', 'trips_not_done'), ('driver_pay_months', 'driver_id', 'minimum_income'), ('passenger_ratings', 'driver_id', 'passenger_ratings_given'), ('vehicle_space', 'driver_id', 'vehicle_space'), ('driver_photos', 'driver_id', 'profile_photo'), ('driver_loyalty', 'driver_id', 'loyalty'), ('driver_tax', 'driver_id', 'tax_withheld'), ('tax_attestations', 'driver_id', 'tax_attestations'), ('owner_files', 'owner_id', 'owner_file'), ('ride_pay_requests', 'requester_id', 'ride_payment_requests'), ('business_trips', 'user_id', 'business_trips'), ('coride_alerts', 'user_id', 'carpool_alerts'), ('driver_cancels', 'driver_id', 'trips_given_back'), ('no_shows', 'user_id', 'missed_or_cancelled_late'), ('visit_bookings', 'user_id', 'guided_visits'), ('visit_cars', 'driver_id', 'visits_driven')
    ) AS t(tbl, col, label)
  LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = src.tbl AND column_name = src.col) THEN
      EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) FROM public.%I t WHERE t.%I = $1',
                     src.tbl, src.col) INTO rows USING v_user;
      result := result || jsonb_build_object(src.label, rows);
    END IF;
  END LOOP;
  -- What a passenger said stays with the team: the driver could recognise them.
  result := jsonb_set(result, '{trips_not_done}', (SELECT coalesce(jsonb_agg(
      CASE WHEN x->>'kind' LIKE 'cancelled%' THEN x - 'asked' - 'reason' ELSE x - 'asked' END), '[]'::jsonb)
    FROM jsonb_array_elements(coalesce(result->'trips_not_done', '[]'::jsonb)) x));
  RETURN result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.driver_finances(p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE me uuid := auth.uid(); f date := least(p_from, p_to); t date := greatest(p_from, p_to);
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF t - f > 731 THEN RAISE EXCEPTION 'PERIOD_TOO_LONG'; END IF;
  RETURN (
    WITH rc AS (SELECT * FROM trip_receipts WHERE driver_id = me AND issued_at >= f AND issued_at < t + 1),
         tp AS (SELECT * FROM ride_tips WHERE driver_id = me AND created_at >= f AND created_at < t + 1 AND status <> 'pledged'),
         vc AS (SELECT * FROM visit_cars WHERE driver_id = me AND status = 'done' AND done_at >= f AND done_at < t + 1),
         er AS (SELECT delivered_at, delivery_fee, driver_earning FROM errands WHERE driver_id = me AND status = 'delivered' AND delivered_at >= f AND delivered_at < t + 1
                UNION ALL
                SELECT delivered_at, delivery_fee, courier_earning FROM parcel_shipments WHERE courier_id = me AND status = 'delivered' AND delivered_at >= f AND delivered_at < t + 1
                UNION ALL SELECT done_at, pay, pay - tax FROM vc),
         et AS (SELECT * FROM errand_tips WHERE driver_id = me AND created_at >= f AND created_at < t + 1 AND status <> 'pledged'),
         ps AS (SELECT * FROM wallet_transactions WHERE user_id = me AND created_at >= f AND created_at < t + 1 AND status = 'completed' AND reference LIKE 'PLAN-%'),
         mt AS (SELECT to_char(issued_at, 'YYYY-MM') m, count(*) n, sum(fare) g, sum(commission) c, sum(driver_earning) ne, sum(tax_withheld) tx FROM rc GROUP BY 1),
         me_ AS (SELECT to_char(delivered_at, 'YYYY-MM') m, count(*) n, sum(coalesce(driver_earning, 0)) ne FROM er GROUP BY 1)
    SELECT jsonb_build_object(
      'from', f, 'to', t,
      'trips', (SELECT count(*) FROM rc),
      'gross_fares', (SELECT coalesce(sum(fare), 0) FROM rc),
      'commission', (SELECT coalesce(sum(commission), 0) FROM rc),
      'net_earnings', (SELECT coalesce(sum(driver_earning), 0) FROM rc),
      'tips', (SELECT coalesce(sum(amount), 0) FROM tp),
      'errands', (SELECT count(*) FROM er),
      'errand_fees', (SELECT coalesce(sum(delivery_fee), 0) FROM er),
      'errand_commission', (SELECT coalesce(sum(delivery_fee - coalesce(driver_earning, 0)), 0) FROM er) - (SELECT coalesce(sum(tax), 0) FROM vc),
      'errand_earnings', (SELECT coalesce(sum(driver_earning), 0) FROM er),
      'errand_tips', (SELECT coalesce(sum(amount), 0) FROM et),
      'passes', (SELECT coalesce(sum(amount), 0) FROM ps),
      'discounts', (SELECT coalesce(sum(promo_amount), 0) FROM rc),
      'cash_fares', (SELECT coalesce(sum(fare - promo_amount), 0) FROM rc WHERE coalesce(payment_method, 'Cash') ILIKE 'cash%'),
      'digital_fares', (SELECT coalesce(sum(CASE WHEN coalesce(payment_method, 'Cash') ILIKE 'cash%' THEN promo_amount ELSE fare END), 0) FROM rc),
      'distance_km', (SELECT coalesce(round(sum(distance_km), 1), 0) FROM rc),
      'paid_out', (SELECT coalesce(sum(amount), 0) FROM driver_payouts WHERE driver_id = me AND status = 'paid' AND processed_at >= f AND processed_at < t + 1),
      'tax_withheld', (SELECT coalesce(sum(tax_withheld), 0) FROM rc) + (SELECT coalesce(sum(tax), 0) FROM vc),
      'visits', (SELECT count(*) FROM vc), 'visit_pay', (SELECT coalesce(sum(pay), 0) FROM vc), 'visit_tax', (SELECT coalesce(sum(tax), 0) FROM vc),
      'taxed_fares', (SELECT coalesce(sum(fare) FILTER (WHERE tax_withheld > 0), 0) FROM rc) + (SELECT coalesce(sum(pay) FILTER (WHERE tax > 0), 0) FROM vc),
      'other_ride_net', (SELECT coalesce(sum(driver_earning) FILTER (WHERE tax_withheld = 0), 0) FROM rc),
      'tax_rule', (SELECT value - 'not_for' FROM app_settings WHERE key = 'driver_tax'),
      'tax_months', (SELECT coalesce(jsonb_agg(jsonb_build_object('month', to_char(x.month, 'YYYY-MM'), 'fares', x.fr, 'tax', x.a, 'due', x.d, 'paid_on', m.paid_on, 'reference', m.reference, 'attestation', at.number) ORDER BY x.month), '[]'::jsonb)
                       FROM (SELECT month, sum(fare) fr, sum(amount) a, coalesce(sum(amount) FILTER (WHERE status = 'due'), 0) d FROM driver_tax WHERE driver_id = me AND created_at >= f AND created_at < t + 1 GROUP BY 1) x
                       LEFT JOIN tax_remittances m ON m.month = x.month LEFT JOIN tax_attestations at ON at.month = x.month AND at.driver_id = me),
      'monthly', (SELECT coalesce(jsonb_agg(jsonb_build_object('month', coalesce(mt.m, me_.m), 'trips', coalesce(mt.n, 0), 'gross', coalesce(mt.g, 0),
                    'commission', coalesce(mt.c, 0), 'net', coalesce(mt.ne, 0), 'tax', coalesce(mt.tx, 0), 'errands', coalesce(me_.n, 0), 'errand_net', coalesce(me_.ne, 0))
                    ORDER BY coalesce(mt.m, me_.m)), '[]'::jsonb)
                  FROM mt FULL OUTER JOIN me_ ON me_.m = mt.m),
      'by_method', (SELECT coalesce(jsonb_object_agg(pm, g), '{}'::jsonb) FROM (SELECT coalesce(payment_method, 'Cash') pm, sum(fare) g FROM rc GROUP BY 1) x),
      'driver', (SELECT jsonb_build_object('name', full_name, 'phone', phone, 'tax_id', tax_id) FROM profiles WHERE id = me)
    ));
END $function$;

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
    ('mboa-scheduled', '* * * * *', 'SELECT public.scheduled_sweep(); SELECT public.approach_sweep()'),
    ('mboa-buses', '*/10 * * * *', 'SELECT public.bus_sweep()'),
    ('mboa-dispatch-clean', '50 3 * * *', 'SELECT public.dispatch_clean()'),
    ('mboa-parcel-forget', '55 3 * * *', 'SELECT public.parcel_forget(); SELECT public.care_forget()'),
    ('mboa-coride', '*/5 * * * *', 'SELECT public.coride_sweep()'),
    ('mboa-visits', '*/10 * * * *', 'SELECT public.visit_sweep()'),
    ('mboa-household-reminders', '0 8 * * *', 'SELECT public.queue_household_reminders()')) x(name, at, cmd) LOOP
    PERFORM cron.schedule(t.name, t.at, t.cmd);
    n := n + 1;
  END LOOP;
  RETURN n;
END $function$;
SELECT public.ensure_timers();
