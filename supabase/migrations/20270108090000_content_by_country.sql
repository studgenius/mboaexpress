-- Content that follows the country, the city and the person: suggestions on the
-- home page and answers in Help & support. Written by the team in English and
-- French. The phone works out the country by itself; its position is never sent.
ALTER TABLE public.countries ADD COLUMN IF NOT EXISTS has_motos boolean NOT NULL DEFAULT true;
UPDATE public.countries SET has_motos = false WHERE code IN ('GD', 'BB');

CREATE TABLE IF NOT EXISTS public.content_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('card', 'faq')),
  countries text[] NOT NULL DEFAULT '{}',          -- empty: every country
  city text CHECK (length(city) <= 60),
  role text NOT NULL DEFAULT 'customer' CHECK (role IN ('customer', 'driver', 'partner')),
  audience text NOT NULL DEFAULT 'all' CHECK (audience IN ('all', 'new', 'local', 'abroad')),
  title_en text NOT NULL CHECK (length(btrim(title_en)) BETWEEN 3 AND 120),
  title_fr text NOT NULL CHECK (length(btrim(title_fr)) BETWEEN 3 AND 120),
  body_en text NOT NULL CHECK (length(btrim(body_en)) BETWEEN 3 AND 900),
  body_fr text NOT NULL CHECK (length(btrim(body_fr)) BETWEEN 3 AND 900),
  action text CHECK (action IN ('book', 'coaches', 'buses', 'coride', 'errands', 'shops', 'parcels', 'wallet', 'channels', 'borders', 'safety', 'support')),
  position smallint NOT NULL DEFAULT 10 CHECK (position BETWEEN 1 AND 99),
  starts_on date, ends_on date,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);
ALTER TABLE public.content_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.content_items FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.content_items TO service_role;

CREATE OR REPLACE FUNCTION public.app_content(p_country text DEFAULT NULL, p_city text DEFAULT NULL, p_abroad boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE c countries%ROWTYPE; me profiles%ROWTYPE; fresh boolean; today date; who text;
BEGIN
  SELECT * INTO me FROM profiles WHERE id = auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO c FROM countries WHERE code = upper(p_country) AND bus_country_open(code);
  IF NOT FOUND THEN SELECT * INTO c FROM countries WHERE code = home_country() ->> 'code'; END IF;
  today := (now() AT TIME ZONE coalesce(c.timezone, 'UTC'))::date;
  fresh := me.created_at > now() - interval '14 days';
  who := CASE WHEN me.role::text IN ('driver', 'partner') THEN me.role::text ELSE 'customer' END;
  RETURN jsonb_build_object(
    'country', jsonb_build_object('code', c.code, 'name', c.name, 'flag', c.flag_emoji, 'open', c.launch_status IN ('pilot', 'live'), 'emergency', c.emergency,
        'payments', to_jsonb(c.payment_methods), 'law', c.data_law, 'motos', c.has_motos, 'services', (SELECT jsonb_object_agg(s.service, service_open(s.service, c.code)) FROM country_services s WHERE s.country_code = c.code)),
    'countries', (SELECT jsonb_agg(jsonb_build_object('code', k.code, 'name', k.name, 'flag', k.flag_emoji) ORDER BY k.name) FROM countries k WHERE bus_country_open(k.code)),
    'places', (SELECT coalesce(jsonb_agg(jsonb_build_array(cc.country_code, cc.name, cc.latitude, cc.longitude)), '[]') FROM country_cities cc WHERE cc.latitude IS NOT NULL AND bus_country_open(cc.country_code)),
    'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'kind', i.kind, 'title', jsonb_build_object('en', i.title_en, 'fr', i.title_fr), 'body', jsonb_build_object('en', i.body_en, 'fr', i.body_fr), 'action', i.action)
          ORDER BY cardinality(i.countries) = 0, i.city IS NULL, i.position, i.title_en), '[]')
        FROM content_items i WHERE i.status = 'published' AND i.role = who AND (i.countries = '{}' OR c.code = ANY (i.countries))
          AND (i.city IS NULL OR lower(i.city) = lower(coalesce(p_city, ''))) AND coalesce(i.starts_on, today) <= today AND coalesce(i.ends_on, today) >= today
          AND CASE i.audience WHEN 'new' THEN fresh WHEN 'abroad' THEN coalesce(p_abroad, false) WHEN 'local' THEN NOT coalesce(p_abroad, false) ELSE true END));
END $$;

CREATE OR REPLACE FUNCTION public.admin_content() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object('items', (SELECT coalesce(jsonb_agg(to_jsonb(i) - 'updated_by' ORDER BY i.kind, i.position, i.title_en), '[]') FROM content_items i),
    'countries', (SELECT jsonb_agg(jsonb_build_object('code', code, 'name', name, 'flag', flag_emoji) ORDER BY name) FROM countries));
END $$;
CREATE OR REPLACE FUNCTION public.admin_save_content(p jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid := nullif(p ->> 'id', '')::uuid; cs text[] := ARRAY(SELECT upper(x) FROM jsonb_array_elements_text(coalesce(p -> 'countries', '[]')) x);
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF EXISTS (SELECT 1 FROM unnest(cs) x WHERE NOT EXISTS (SELECT 1 FROM countries WHERE code = x)) THEN RAISE EXCEPTION 'UNKNOWN_COUNTRY'; END IF;
  INSERT INTO content_items (id, kind, countries, city, role, audience, title_en, title_fr, body_en, body_fr, action, position, starts_on, ends_on, status, updated_by)
  VALUES (coalesce(v, gen_random_uuid()), p ->> 'kind', cs, nullif(btrim(coalesce(p ->> 'city', '')), ''), CASE WHEN p ->> 'kind' = 'card' THEN 'customer' ELSE coalesce(p ->> 'role', 'customer') END, coalesce(p ->> 'audience', 'all'),
    btrim(p ->> 'title_en'), btrim(p ->> 'title_fr'), btrim(p ->> 'body_en'), btrim(p ->> 'body_fr'), nullif(p ->> 'action', ''), coalesce(nullif(p ->> 'position', '')::smallint, 10::smallint),
    nullif(p ->> 'starts_on', '')::date, nullif(p ->> 'ends_on', '')::date, coalesce(p ->> 'status', 'draft'), auth.uid())
  ON CONFLICT (id) DO UPDATE SET kind = EXCLUDED.kind, countries = EXCLUDED.countries, city = EXCLUDED.city, role = EXCLUDED.role, audience = EXCLUDED.audience, title_en = EXCLUDED.title_en, title_fr = EXCLUDED.title_fr,
    body_en = EXCLUDED.body_en, body_fr = EXCLUDED.body_fr, action = EXCLUDED.action, position = EXCLUDED.position, starts_on = EXCLUDED.starts_on, ends_on = EXCLUDED.ends_on, status = EXCLUDED.status, updated_by = EXCLUDED.updated_by, updated_at = now()
  RETURNING id INTO v;
  PERFORM siem_log('admin_action', 'low', NULL, format('Content saved: %s (%s)', left(p ->> 'title_en', 80), coalesce(p ->> 'status', 'draft')), jsonb_build_object('content', v), 'audit', NULL, NULL);
  RETURN v;
END $$;
CREATE OR REPLACE FUNCTION public.admin_delete_content(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t text;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  DELETE FROM content_items WHERE id = p_id RETURNING title_en INTO t;
  IF t IS NOT NULL THEN PERFORM siem_log('admin_action', 'low', NULL, 'Content deleted: ' || left(t, 80), '{}', 'audit', NULL, NULL); END IF;
END $$;

-- WhatsApp, a day after the customer's last message: Meta accepts only approved
-- templates. These messages are marked, so the function can use one, else SMS.
ALTER TABLE public.channel_outbox ADD COLUMN IF NOT EXISTS late boolean NOT NULL DEFAULT false;
CREATE OR REPLACE FUNCTION public.channel_outbox_route() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.channel = 'whatsapp' AND NOT EXISTS (SELECT 1 FROM channel_sessions s WHERE s.channel = 'whatsapp' AND s.phone = NEW.phone AND s.updated_at > now() - interval '23 hours') THEN
    NEW.channel := 'sms'; NEW.late := true;
  END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.app_content(text, text, boolean), public.admin_content(), public.admin_save_content(jsonb), public.admin_delete_content(uuid), public.channel_outbox_route() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_content(text, text, boolean), public.admin_content(), public.admin_save_content(jsonb), public.admin_delete_content(uuid) TO authenticated;

-- First texts. Shown in a test project; drafts anywhere else, for the team to check.
DO $$ DECLARE st text; BEGIN
  IF EXISTS (SELECT 1 FROM content_items) THEN RETURN; END IF;
  st := CASE WHEN coalesce((SELECT value = 'true'::jsonb FROM app_settings WHERE key = 'demo_wallet_topups'), false) THEN 'published' ELSE 'draft' END;
  INSERT INTO content_items (kind, countries, audience, role, position, action, title_en, title_fr, body_en, body_fr, ends_on, status) VALUES
  ('card', '{CM}', 'new', 'customer', 20, 'book', 'Your first ride', 'Votre première course', 'See the price before you book. You can pay in cash.', 'Voyez le prix avant de réserver. Vous pouvez payer en espèces.', NULL, st),
  ('card', '{CM}', 'local', 'customer', 10, 'coaches', 'Douala or Yaoundé this week?', 'Douala ou Yaoundé cette semaine ?', 'Bus departures, prices, and a ride to the station.', 'Départs de bus, prix, et une course jusqu’à la gare.', NULL, st),
  ('card', '{CM}', 'abroad', 'customer', 10, 'parcels', 'A parcel for the family', 'Un colis pour la famille', 'Drop it at a partner depot abroad. We bring it to their door.', 'Déposez-le dans un dépôt partenaire à l’étranger. Nous le livrons à leur porte.', NULL, st),
  ('card', '{CM}', 'abroad', 'customer', 15, 'book', 'Pay a ride for a relative', 'Payez la course d’un proche', 'You pay by card from abroad. They travel in Cameroon.', 'Vous payez par carte depuis l’étranger. Votre proche voyage au Cameroun.', NULL, st),
  ('card', '{CI}', 'all', 'customer', 10, 'support', 'Côte d’Ivoire is being prepared', 'La Côte d’Ivoire se prépare', 'Rides are not open here yet. Tell us what you need first.', 'Les courses ne sont pas encore ouvertes ici. Dites-nous ce qu’il vous faut d’abord.', NULL, st),
  ('card', '{GD}', 'all', 'customer', 10, 'buses', 'Buses in Grenada', 'Les bus à la Grenade', 'Lines, stops and the buses on the road now.', 'Lignes, arrêts et bus en circulation.', NULL, st),
  ('card', '{BB}', 'all', 'customer', 10, 'support', 'Barbados is being prepared', 'La Barbade se prépare', 'Bus lines come first. Tell us which ones you use.', 'Les lignes de bus arrivent en premier. Dites-nous lesquelles vous prenez.', NULL, st),
  ('faq', '{CM}', 'all', 'customer', 10, NULL, 'How can I pay in Cameroon?', 'Comment payer au Cameroun ?', 'By MTN MoMo, Orange Money, bank card, with your wallet, or in cash to the driver.', 'Par MTN MoMo, Orange Money, carte bancaire, avec votre portefeuille, ou en espèces au chauffeur.', NULL, st),
  ('faq', '{CM}', 'all', 'customer', 20, NULL, 'Which papers must my driver have?', 'Quels papiers mon chauffeur doit-il avoir ?', 'A transport licence, the blue card, the registration card, insurance, a valid technical inspection, a driving licence and a capacity certificate. Our team checks them, and a driver whose papers have expired cannot go online.', 'Une licence de transport, la carte bleue, la carte grise, l’assurance, une visite technique valide, le permis de conduire et un certificat de capacité. Notre équipe les vérifie, et un chauffeur dont les papiers ont expiré ne peut pas se mettre en ligne.', NULL, st),
  ('faq', '{CM}', 'all', 'customer', 30, 'coaches', 'Can I buy a bus ticket to another city?', 'Puis-je acheter un billet de bus pour une autre ville ?', 'Not in the app yet. Intercity buses shows departures and prices, and books the ride to the station. You buy the ticket from the company.', 'Pas encore dans l’application. Bus interurbains montre les départs et les prix, et réserve la course vers la gare. Vous achetez le billet auprès de la compagnie.', NULL, st),
  ('faq', '{CI}', 'all', 'customer', 10, NULL, 'Can I book a ride in Côte d’Ivoire?', 'Puis-je réserver une course en Côte d’Ivoire ?', 'Not yet. Ride apps need an authorisation here, and we are preparing the request.', 'Pas encore. Les applications de transport ont besoin d’une autorisation ici, et nous préparons la demande.', NULL, st),
  ('faq', '{GD}', 'all', 'customer', 10, 'buses', 'How do buses work in Grenada?', 'Comment fonctionnent les bus à la Grenade ?', 'Minibuses follow numbered lines and leave when they are nearly full: there is no fixed timetable. You pay on board. In the evening and on Sundays there are few of them.', 'Les minibus suivent des lignes numérotées et partent quand ils sont presque pleins : il n’y a pas d’horaire fixe. Vous payez à bord. Le soir et le dimanche, ils sont peu nombreux.', NULL, st),
  ('faq', '{GD}', 'all', 'customer', 20, 'buses', 'Are bus fares changing?', 'Les tarifs des bus changent-ils ?', 'Yes. New official fares apply from 1 January 2027. Until they are in the app, ask the driver before you get on.', 'Oui. De nouveaux tarifs officiels s’appliquent à partir du 1er janvier 2027. Tant qu’ils ne sont pas dans l’application, demandez au chauffeur avant de monter.', '2027-03-31', st),
  ('faq', '{BB}', 'all', 'customer', 10, NULL, 'What does a bus cost in Barbados?', 'Combien coûte le bus à la Barbade ?', 'One fare of Bds$3.50, on public buses, yellow minibuses and ZR vans.', 'Un tarif unique de 3,50 Bds$, dans les bus publics, les minibus jaunes et les ZR.', NULL, st),
  ('faq', '{CM}', 'all', 'driver', 10, NULL, 'How much tax is kept from my rides?', 'Quel impôt est retenu sur mes courses ?', '1% of the price of each passenger ride, shown on your receipt apart from the commission. The Finances & tax page has the total.', '1 % du prix de chaque course de passager, affiché sur votre reçu à part de la commission. La page Finances et impôts donne le total.', NULL, st);
END $$;

-- Services open country by country, once the agreement with the authority is
-- recorded. The country is the one this database belongs to; bus lines and
-- intercity companies follow the country of the line or the company.
CREATE TABLE IF NOT EXISTS public.country_services (
  country_code text NOT NULL REFERENCES public.countries(code) ON DELETE CASCADE,
  service text NOT NULL CHECK (service IN ('ride', 'moto', 'coride', 'intercity', 'delivery', 'deluxe', 'errands', 'shops', 'parcels', 'coaches', 'buses', 'wallet', 'gifts')),
  status text NOT NULL DEFAULT 'preparing' CHECK (status IN ('off', 'preparing', 'on')),
  authority text CHECK (length(authority) <= 160),
  reference text CHECK (length(reference) <= 160),
  agreed_on date, valid_until date,
  note text CHECK (length(note) <= 500),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  PRIMARY KEY (country_code, service)
);
ALTER TABLE public.country_services ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.country_services FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.country_services TO service_role;
CREATE OR REPLACE FUNCTION public.country_services_fill() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO country_services (country_code, service) SELECT NEW.code, s FROM unnest(ARRAY['ride','moto','coride','intercity','delivery','deluxe','errands','shops','parcels','coaches','buses','wallet','gifts']) s ON CONFLICT DO NOTHING;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS country_services_fill ON public.countries;
CREATE TRIGGER country_services_fill AFTER INSERT ON public.countries FOR EACH ROW EXECUTE FUNCTION public.country_services_fill();
-- Open today stays open; everything else waits for its agreement.
INSERT INTO public.country_services (country_code, service, status, note)
  SELECT c.code, s, CASE WHEN c.launch_status IN ('pilot', 'live') AND s <> 'buses' THEN 'on' WHEN s = 'moto' AND NOT c.has_motos THEN 'off' ELSE 'preparing' END,
         CASE WHEN c.launch_status IN ('pilot', 'live') THEN 'Open before agreements were recorded here: add the reference' END
  FROM public.countries c, unnest(ARRAY['ride','moto','coride','intercity','delivery','deluxe','errands','shops','parcels','coaches','buses','wallet','gifts']) s ON CONFLICT DO NOTHING;
UPDATE public.country_services SET status = 'on', note = 'Test project only' WHERE country_code = 'GD' AND service = 'buses' AND status = 'preparing' AND updated_by IS NULL
  AND EXISTS (SELECT 1 FROM public.app_settings WHERE key = 'demo_wallet_topups' AND value = 'true'::jsonb);

-- An agreement that has ended closes the service by itself.
CREATE OR REPLACE FUNCTION public.service_open(p_service text, p_country text DEFAULT NULL) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM country_services s JOIN countries c ON c.code = s.country_code WHERE s.country_code = coalesce(p_country, home_country() ->> 'code') AND s.service = p_service AND s.status = 'on'
    AND (s.valid_until IS NULL OR s.valid_until >= (now() AT TIME ZONE coalesce(c.timezone, 'UTC'))::date));
$$;
CREATE OR REPLACE FUNCTION public.guard_service_open() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n jsonb := to_jsonb(NEW); s text; t text := coalesce(n ->> 'service_type', '');
BEGIN
  s := CASE TG_TABLE_NAME
    WHEN 'ride_requests' THEN CASE WHEN t LIKE 'deluxe%' THEN 'deluxe' WHEN t = 'delivery' THEN 'delivery' WHEN t IN ('airport', 'intercity', 'private_driver_intercity') OR n ->> 'airport_id' IS NOT NULL THEN 'intercity'
        WHEN t = 'coride' THEN 'coride' WHEN t LIKE 'moto%' OR lower(coalesce(n ->> 'vehicle_type', '')) = 'moto' THEN 'moto' ELSE 'ride' END
    WHEN 'errands' THEN CASE WHEN n ->> 'kind' = 'vendor' THEN 'shops' ELSE 'errands' END
    WHEN 'parcel_shipments' THEN 'parcels'
    WHEN 'corides' THEN 'coride' WHEN 'coride_bookings' THEN 'coride'
    WHEN 'wallet_gifts' THEN 'gifts'
    WHEN 'payment_attempts' THEN CASE WHEN n ->> 'purpose' LIKE '%topup%' THEN 'wallet' END END;
  IF s IS NOT NULL AND NOT service_open(s) THEN RAISE EXCEPTION 'SERVICE_CLOSED: this service is not open in this country yet' USING ERRCODE = '42501'; END IF;
  RETURN NEW;
END $$;
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['ride_requests', 'errands', 'parcel_shipments', 'corides', 'coride_bookings', 'wallet_gifts', 'payment_attempts'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS a_guard_service_open ON public.%I', t);
    EXECUTE format('CREATE TRIGGER a_guard_service_open BEFORE INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION public.guard_service_open()', t);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.admin_country_services(p_country text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT jsonb_agg(to_jsonb(s) - 'updated_by' || jsonb_build_object('open', service_open(s.service, s.country_code)) ORDER BY s.service) FROM country_services s WHERE s.country_code = upper(p_country));
END $$;
CREATE OR REPLACE FUNCTION public.admin_set_country_service(p_country text, p_service text, p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE st text := p ->> 'status'; au text := nullif(btrim(coalesce(p ->> 'authority', '')), ''); rf text := nullif(btrim(coalesce(p ->> 'reference', '')), ''); u date := nullif(p ->> 'valid_until', '')::date;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  -- Nothing opens without a trace of the agreement (test projects excepted).
  IF st = 'on' AND (au IS NULL OR rf IS NULL) AND NOT coalesce((SELECT value = 'true'::jsonb FROM app_settings WHERE key = 'demo_wallet_topups'), false) THEN RAISE EXCEPTION 'AGREEMENT_NEEDED'; END IF;
  IF st = 'on' AND u < current_date THEN RAISE EXCEPTION 'AGREEMENT_ENDED'; END IF;
  UPDATE country_services SET status = st, authority = au, reference = rf, agreed_on = nullif(p ->> 'agreed_on', '')::date, valid_until = u, note = nullif(btrim(coalesce(p ->> 'note', '')), ''), updated_at = now(), updated_by = auth.uid()
    WHERE country_code = upper(p_country) AND service = p_service;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  PERFORM siem_log('admin_action', 'medium', NULL, format('Service %s in %s: %s', p_service, upper(p_country), st), jsonb_build_object('country', upper(p_country), 'service', p_service, 'status', st, 'reference', rf), 'audit', NULL, NULL);
END $$;
-- The bus pages and a new country database follow the same rule.
CREATE OR REPLACE FUNCTION public.bus_network(p_all boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE staff boolean := p_all AND is_admin();
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', l.id, 'country', l.country_code, 'country_name', c.name, 'currency', c.currency_code, 'code', l.code, 'name', l.name, 'zone', l.zone,
      'first_bus', to_char(l.first_bus, 'HH24:MI'), 'last_bus', to_char(l.last_bus, 'HH24:MI'), 'every_min', l.every_min, 'holiday_extra', l.holiday_extra,
      'fares_from', l.fares_from, 'fares_until', l.fares_until, 'status', l.status,
      'fares_ok', (l.fares_until IS NULL OR l.fares_until >= (now() AT TIME ZONE coalesce(c.timezone, 'UTC'))::date) AND (l.fares_from IS NULL OR l.fares_from <= (now() AT TIME ZONE coalesce(c.timezone, 'UTC'))::date),
      'stops', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', s.name, 'lat', s.lat, 'lng', s.lng, 'fare', s.fare) ORDER BY s.seq), '[]') FROM bus_line_stops s WHERE s.line_id = l.id))
      ORDER BY c.name, length(l.code), l.code, l.name)
    FROM bus_lines l JOIN countries c ON c.code = l.country_code
    WHERE staff OR (l.status = 'published' AND bus_country_open(l.country_code) AND service_open('buses', l.country_code))), '[]');
END $function$;

CREATE OR REPLACE FUNCTION public.live_buses()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((SELECT jsonb_agg(b) FROM (
    SELECT r.id, r.line_id, r.direction, r.seats, round(r.lat::numeric, 5) AS lat, round(r.lng::numeric, 5) AS lng, r.heading, false AS demo, extract(epoch FROM now() - r.updated_at)::int AS age
    FROM bus_runs r JOIN bus_lines l ON l.id = r.line_id
    WHERE r.ended_at IS NULL AND NOT r.demo AND r.lat IS NOT NULL AND r.updated_at > now() - interval '2 minutes' AND l.status = 'published' AND bus_country_open(l.country_code) AND service_open('buses', l.country_code)
    UNION ALL
    SELECT r.id, r.line_id, CASE WHEN k.t < k.n - 1 THEN 0 ELSE 1 END, 'free', round((a.lat + (b.lat - a.lat) * k.f)::numeric, 5), round((a.lng + (b.lng - a.lng) * k.f)::numeric, 5),
           (degrees(atan2((b.lng - a.lng) * cos(radians(a.lat)), b.lat - a.lat)) + 360)::numeric % 360, true, 0
    FROM bus_runs r JOIN bus_lines l ON l.id = r.line_id
      CROSS JOIN LATERAL (SELECT n, floor(e / 60)::int % (2 * (n - 1)) AS t, (e % 60) / 60 AS f
        FROM (SELECT (SELECT count(*)::int FROM bus_line_stops s WHERE s.line_id = r.line_id) AS n, extract(epoch FROM now() - r.started_at)::numeric AS e) z WHERE n > 1) k
      JOIN bus_line_stops a ON a.line_id = r.line_id AND a.seq = CASE WHEN k.t < k.n - 1 THEN k.t + 1 ELSE 2 * (k.n - 1) - k.t + 1 END
      JOIN bus_line_stops b ON b.line_id = r.line_id AND b.seq = CASE WHEN k.t < k.n - 1 THEN k.t + 2 ELSE 2 * (k.n - 1) - k.t END
    WHERE r.ended_at IS NULL AND r.demo AND r.started_at > now() - interval '2 hours' AND l.status = 'published' AND bus_country_open(l.country_code) AND service_open('buses', l.country_code)) b), '[]');
END $function$;

CREATE OR REPLACE FUNCTION public.bus_start(p_line uuid, p_direction integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE me uuid := auth.uid();
BEGIN
  IF NOT EXISTS (SELECT 1 FROM bus_drivers d JOIN bus_lines l ON l.id = d.line_id JOIN profiles p ON p.id = d.driver_id
                 WHERE d.driver_id = me AND d.line_id = p_line AND p.role = 'driver' AND p.provider_status::text IN ('approved', 'active') AND l.status = 'published' AND bus_country_open(l.country_code) AND service_open('buses', l.country_code)) THEN
    RAISE EXCEPTION 'NOT_YOUR_LINE' USING ERRCODE = '42501';
  END IF;
  IF courier_busy(me) THEN RAISE EXCEPTION 'TRIP_RUNNING'; END IF;
  UPDATE bus_runs SET ended_at = now(), lat = NULL, lng = NULL, heading = NULL WHERE driver_id = me AND ended_at IS NULL;
  -- One service at a time: no ride requests while driving a line.
  UPDATE profiles SET is_online = false WHERE id = me AND is_online;
  INSERT INTO bus_runs (line_id, driver_id, direction) VALUES (p_line, me, CASE WHEN p_direction = 1 THEN 1 ELSE 0 END);
END $function$;

CREATE OR REPLACE FUNCTION public.coach_network(p_all boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    WHERE staff OR (c.status = 'published' AND bus_country_open(c.country_code) AND service_open('coaches', c.country_code))), '[]');
END $function$;

CREATE OR REPLACE FUNCTION public.country_database_setup(p_code text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE cc text := upper(btrim(p_code)); home text := (SELECT value FROM internal_config WHERE key = 'home_country');
BEGIN
  IF home = cc THEN RETURN 'ready'; END IF;
  IF home IS NOT NULL THEN RAISE EXCEPTION 'THIS_DATABASE_BELONGS_TO_%', home; END IF;
  IF NOT EXISTS (SELECT 1 FROM countries WHERE code = cc) THEN RAISE EXCEPTION 'UNKNOWN_COUNTRY'; END IF;
  IF EXISTS (SELECT 1 FROM profiles) OR EXISTS (SELECT 1 FROM ride_requests WHERE user_id IS NOT NULL) THEN RAISE EXCEPTION 'DATABASE_NOT_EMPTY'; END IF;
  -- Nobody has an account yet: what is here are the samples of the first migrations.
  DELETE FROM ride_requests; DELETE FROM ride_reviews; DELETE FROM corides;
  INSERT INTO internal_config (key, value) VALUES ('home_country', cc);
  UPDATE country_cities SET status = 'planned', opened_on = NULL WHERE country_code <> cc AND status IN ('pilot', 'open');
  UPDATE countries SET is_default = false, launch_status = 'planned', launched_at = NULL WHERE code <> cc;
  UPDATE countries SET is_default = false, launch_status = 'preparing', launched_at = NULL WHERE code = cc;
  -- Decisions of Cameroonian authorities do not follow.
  IF cc <> 'CM' THEN
    DELETE FROM fare_caps WHERE country_code = 'CM';
    UPDATE app_settings SET value = value || '{"enabled": false}' WHERE key IN ('driver_tax', 'busy_pricing', 'no_show');
    UPDATE app_settings SET value = value || jsonb_build_object('authority_name', coalesce((SELECT regulator FROM countries WHERE code = cc), ''), 'authority_city', '') WHERE key = 'verification';
  END IF;
  -- No motorcycle taxis in Grenada and Barbados.
  IF cc IN ('GD', 'BB') THEN UPDATE service_config SET is_active = false WHERE service_type = 'moto'; END IF;
  -- Every service waits for its own agreement here.
  UPDATE country_services SET status = CASE WHEN service = 'moto' AND NOT (SELECT has_motos FROM countries WHERE code = country_code) THEN 'off' ELSE 'preparing' END, note = NULL;
  RETURN 'prepared';
END $function$;

REVOKE ALL ON FUNCTION public.country_services_fill(), public.service_open(text, text), public.guard_service_open(), public.admin_country_services(text), public.admin_set_country_service(text, text, jsonb), public.bus_network(boolean), public.live_buses(), public.bus_start(uuid, int), public.coach_network(boolean), public.country_database_setup(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_country_services(text), public.admin_set_country_service(text, text, jsonb), public.bus_network(boolean), public.live_buses(), public.bus_start(uuid, int), public.coach_network(boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.country_database_setup(text) TO service_role;
