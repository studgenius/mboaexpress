-- Businesses near you with their offers, places and festivities of each country, and a
-- correction: the private figures of a shop were readable by any signed-in person.

-- 1. The offer of a shop: a percentage on its whole list, paid by the shop.
ALTER TABLE public.vendors ADD COLUMN IF NOT EXISTS offer_pct smallint, ADD COLUMN IF NOT EXISTS offer_until date;
ALTER TABLE public.vendors DROP CONSTRAINT IF EXISTS vendors_offer_check;
ALTER TABLE public.vendors ADD CONSTRAINT vendors_offer_check CHECK (offer_pct IS NULL OR (offer_pct BETWEEN 5 AND 50 AND offer_until IS NOT NULL));
CREATE OR REPLACE FUNCTION public.vendor_offer(p_pct smallint, p_until date, p_category text) RETURNS integer LANGUAGE sql STABLE SET search_path = public AS $$
  -- The price of medicines is regulated: a pharmacy makes no offer here.
  SELECT CASE WHEN p_pct IS NOT NULL AND p_category NOT IN ('pharmacy', 'forwarder') AND p_until >= (now() AT TIME ZONE 'Africa/Douala')::date THEN p_pct::int ELSE 0 END $$;
-- To the nearest 5 FCFA. Alcohol and tobacco stay at their price.
CREATE OR REPLACE FUNCTION public.offer_price(p_price integer, p_pct integer, p_adult boolean) RETURNS integer LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN coalesce(p_pct, 0) = 0 OR coalesce(p_adult, false) THEN p_price ELSE greatest(5, round(p_price * (100 - p_pct) / 500.0) * 5)::int END $$;
CREATE OR REPLACE FUNCTION public.set_vendor_offer(p_vendor uuid, p_pct integer, p_until date) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v vendors%ROWTYPE; today date := (now() AT TIME ZONE 'Africa/Douala')::date;
BEGIN
  IF NOT is_vendor_member(p_vendor, true) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v FROM vendors WHERE id = p_vendor FOR UPDATE;
  IF coalesce(p_pct, 0) = 0 THEN UPDATE vendors SET offer_pct = NULL, offer_until = NULL WHERE id = p_vendor; RETURN '{"pct": 0}'; END IF;
  IF v.category IN ('pharmacy', 'forwarder') THEN RAISE EXCEPTION 'OFFER_CLOSED: this kind of business cannot make an offer in the app'; END IF;
  IF p_pct NOT BETWEEN 5 AND 50 THEN RAISE EXCEPTION 'PERCENT: between 5 and 50'; END IF;
  IF p_until IS NULL OR p_until < today OR p_until > today + 60 THEN RAISE EXCEPTION 'OFFER_DATE: choose a last day within 60 days'; END IF;
  UPDATE vendors SET offer_pct = p_pct, offer_until = p_until WHERE id = p_vendor;
  RETURN jsonb_build_object('pct', p_pct, 'until', p_until);
END $$;
CREATE OR REPLACE FUNCTION public.vendor_quote(p jsonb, p_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v vendors%ROWTYPE; it jsonb; pr vendor_products%ROWTYPE; items jsonb := '[]'::jsonb; goods int := 0; q numeric; km numeric; dfee int; n int := 0;
  la double precision := NULLIF(p ->> 'lat', '')::double precision; ln double precision := NULLIF(p ->> 'lng', '')::double precision; bal int;
  adults boolean := false; off int; one int; full_goods int := 0;
BEGIN
  IF EXISTS (SELECT 1 FROM profiles WHERE id = p_user AND role = 'partner') THEN
    RAISE EXCEPTION 'BUSINESS_ACCOUNT: business accounts cannot place orders; use a personal account' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v FROM vendors WHERE id = NULLIF(p ->> 'vendor_id', '')::uuid;
  IF v.id IS NULL OR v.status <> 'active' THEN RAISE EXCEPTION 'VENDOR_UNAVAILABLE'; END IF;
  IF NOT v.is_open THEN RAISE EXCEPTION 'VENDOR_CLOSED: this shop is closed right now'; END IF;
  off := vendor_offer(v.offer_pct, v.offer_until, v.category);
  FOR it IN SELECT * FROM jsonb_array_elements(coalesce(p -> 'items', '[]'::jsonb)) LOOP
    n := n + 1;
    IF n > 50 THEN RAISE EXCEPTION 'TOO_MANY_ITEMS'; END IF;
    SELECT * INTO pr FROM vendor_products WHERE id = NULLIF(it ->> 'product_id', '')::uuid AND vendor_id = v.id;
    IF pr.id IS NULL OR NOT pr.is_available THEN RAISE EXCEPTION 'PRODUCT_UNAVAILABLE: %', coalesce(pr.name, 'an item'); END IF;
    IF pr.prescription THEN RAISE EXCEPTION 'PRESCRIPTION_ONLY: % is sold at the pharmacy with a prescription only', pr.name; END IF;
    IF pr.age_restricted THEN adults := true; END IF;
    q := least(greatest(round(coalesce(NULLIF(it ->> 'qty', '')::numeric, 1)), 1), 99);
    one := offer_price(pr.price, off, pr.age_restricted);
    goods := goods + (one * q)::int; full_goods := full_goods + (pr.price * q)::int;
    items := items || jsonb_build_object('product_id', pr.id, 'name', pr.name, 'qty', q, 'unit', pr.unit, 'est_price', (one * q)::int, 'note', left(nullif(trim(coalesce(it ->> 'note', '')), ''), 200));
  END LOOP;
  IF n = 0 THEN RAISE EXCEPTION 'ITEMS_REQUIRED'; END IF;
  IF full_goods < v.min_order THEN RAISE EXCEPTION 'MIN_ORDER: minimum order % FCFA', v.min_order; END IF;
  IF goods > coalesce((public.errand_setting('max_goods'))::int, 150000) THEN RAISE EXCEPTION 'BASKET_TOO_LARGE'; END IF;
  km := CASE WHEN la IS NOT NULL AND ln IS NOT NULL AND v.lat IS NOT NULL AND v.lng IS NOT NULL THEN round(public.distance_km(v.lat, v.lng, la, ln)::numeric * 1.3, 1)
             ELSE coalesce((public.errand_setting('default_km'))::numeric, 4) END;
  IF km > 40 THEN RAISE EXCEPTION 'TOO_FAR: this shop does not deliver that far'; END IF;
  dfee := public.round50((public.errand_setting('delivery_base'))::int + greatest(km - 2, 0) * (public.errand_setting('delivery_per_km'))::int);
  SELECT coalesce(wallet_balance, 0)::int INTO bal FROM profiles WHERE id = p_user;
  RETURN jsonb_build_object('kind', 'vendor', 'vendor', jsonb_build_object('id', v.id, 'name', v.name, 'address', v.address, 'lat', v.lat, 'lng', v.lng, 'prep_minutes', v.prep_minutes),
    'items', items, 'estimate', goods, 'before_offer', full_goods, 'offer_pct', off, 'distance_km', km, 'delivery_fee', dfee, 'service_fee', 0, 'total_estimate', goods + dfee, 'hold', goods + dfee,
    'wallet_balance', coalesce(bal, 0), 'cash_allowed', false, 'margin_pct', 0, 'age_restricted', adults);
END $function$;

-- 2. What everybody may read about a shop. Balance, tax number, contact, commission and
--    the notes of the team are for the shop and the team only.
CREATE OR REPLACE VIEW public.shops WITH (security_barrier = true) AS
  SELECT id, name, category, description, address, city, lat, lng, opening_hours, logo_path, status, prep_minutes, min_order, is_open, featured, profile,
    vendor_offer(offer_pct, offer_until, category) AS offer_pct, CASE WHEN vendor_offer(offer_pct, offer_until, category) > 0 THEN offer_until END AS offer_until
  FROM vendors WHERE status = 'active';
REVOKE ALL ON public.shops FROM PUBLIC, anon, authenticated; GRANT SELECT ON public.shops TO authenticated, service_role;
CREATE OR REPLACE FUNCTION public.vendor_live(p_vendor uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ SELECT EXISTS (SELECT 1 FROM vendors WHERE id = p_vendor AND status = 'active') $$;
DROP POLICY IF EXISTS "Live vendors, members and admins" ON public.vendors;
CREATE POLICY "Live vendors, members and admins" ON public.vendors FOR SELECT TO authenticated USING (is_vendor_member(id) OR is_admin());
DROP POLICY IF EXISTS "Products of live vendors" ON public.vendor_products;
CREATE POLICY "Products of live vendors" ON public.vendor_products FOR SELECT TO authenticated USING (vendor_live(vendor_id) OR is_vendor_member(vendor_id) OR is_admin());
-- The phone of a shop, for the two people of an order.
CREATE OR REPLACE FUNCTION public.order_shop_phone(p_errand uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT v.phone FROM errands e JOIN vendors v ON v.id = e.vendor_id WHERE e.id = p_errand AND (auth.uid() IN (e.customer_id, e.driver_id) OR is_admin()) $$;

-- 3. Places and festivities. The team changes them in Content by country.
ALTER TABLE public.content_items ADD COLUMN IF NOT EXISTS line_en text, ADD COLUMN IF NOT EXISTS line_fr text, ADD COLUMN IF NOT EXISTS art text, ADD COLUMN IF NOT EXISTS dest text,
  ADD COLUMN IF NOT EXISTS season_from text, ADD COLUMN IF NOT EXISTS season_to text, ADD COLUMN IF NOT EXISTS source text, ADD COLUMN IF NOT EXISTS slug text;
CREATE UNIQUE INDEX IF NOT EXISTS content_items_slug ON public.content_items (slug) WHERE slug IS NOT NULL;
DO $$ DECLARE c text; BEGIN
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'content_items'::regclass AND contype = 'c' AND (pg_get_constraintdef(oid) ~ 'kind = ANY' OR pg_get_constraintdef(oid) ~ 'action = ANY') LOOP EXECUTE format('ALTER TABLE content_items DROP CONSTRAINT %I', c); END LOOP;
END $$;
ALTER TABLE public.content_items DROP CONSTRAINT IF EXISTS content_items_kind_check, DROP CONSTRAINT IF EXISTS content_items_action_check;
ALTER TABLE public.content_items ADD CONSTRAINT content_items_kind_check CHECK (kind IN ('card', 'faq', 'place', 'event')),
  -- The pages the editor offers were more than the ones accepted: saving failed.
  ADD CONSTRAINT content_items_action_check CHECK (action ~ '^[a-z]{3,20}$');
ALTER TABLE public.content_items DROP CONSTRAINT IF EXISTS content_items_more_check;
ALTER TABLE public.content_items ADD CONSTRAINT content_items_more_check CHECK (length(coalesce(line_en, '')) <= 120 AND length(coalesce(line_fr, '')) <= 120 AND length(coalesce(dest, '')) <= 120
  AND coalesce(art, 'city') ~ '^[a-z]{3,12}$' AND coalesce(season_from, '01-01') ~ '^[01][0-9]-[0-3][0-9]$' AND coalesce(season_to, '01-01') ~ '^[01][0-9]-[0-3][0-9]$' AND (source IS NULL OR (length(source) <= 300 AND source ~ '^https://[^\s<>"]+$')));
CREATE OR REPLACE FUNCTION public.app_content(p_country text DEFAULT NULL::text, p_city text DEFAULT NULL::text, p_abroad boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
        'payments', to_jsonb(c.payment_methods), 'law', c.data_law, 'motos', c.has_motos, 'moto_people', moto_people(c.code), 'moto_second_pct', moto_second_pct(), 'vehicle', market_value('vehicle_limits', c.code), 'services', (SELECT jsonb_object_agg(s.service, service_open(s.service, c.code)) FROM country_services s WHERE s.country_code = c.code)),
    'rules', (SELECT coalesce(jsonb_agg(jsonb_build_object('area', m.area, 'status', m.status, 'app', m.how = 'app', 'body', jsonb_build_object('en', m.body_en, 'fr', m.body_fr), 'source', m.source, 'url', m.url) ORDER BY m.position), '[]')
        FROM market_rules m WHERE m.country_code = c.code AND m.status IN ('in_force', 'announced') AND m.who IN ('all', CASE WHEN me.role::text = 'driver' THEN 'driver' ELSE 'passenger' END)),
    'countries', (SELECT jsonb_agg(jsonb_build_object('code', k.code, 'name', k.name, 'flag', k.flag_emoji) ORDER BY k.name) FROM countries k WHERE bus_country_open(k.code)),
    'places', (SELECT coalesce(jsonb_agg(jsonb_build_array(cc.country_code, cc.name, cc.latitude, cc.longitude)), '[]') FROM country_cities cc WHERE cc.latitude IS NOT NULL AND bus_country_open(cc.country_code)),
    'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'kind', i.kind, 'title', jsonb_build_object('en', i.title_en, 'fr', i.title_fr), 'body', jsonb_build_object('en', i.body_en, 'fr', i.body_fr), 'action', i.action,
            'line', CASE WHEN i.line_en IS NOT NULL THEN jsonb_build_object('en', i.line_en, 'fr', coalesce(i.line_fr, i.line_en)) END, 'art', i.art, 'dest', i.dest, 'from', i.season_from, 'to', i.season_to, 'source', i.source)
          ORDER BY cardinality(i.countries) = 0, i.city IS NULL, i.position, i.title_en), '[]')
        FROM content_items i WHERE i.status = 'published' AND i.role = who AND (i.countries = '{}' OR c.code = ANY (i.countries))
          AND (i.city IS NULL OR i.kind IN ('place', 'event') OR lower(i.city) = lower(coalesce(p_city, ''))) AND coalesce(i.starts_on, today) <= today AND coalesce(i.ends_on, today) >= today
          AND CASE i.audience WHEN 'new' THEN fresh WHEN 'abroad' THEN coalesce(p_abroad, false) WHEN 'local' THEN NOT coalesce(p_abroad, false) ELSE true END));
END $function$;
CREATE OR REPLACE FUNCTION public.admin_save_content(p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v uuid := nullif(p ->> 'id', '')::uuid; cs text[] := ARRAY(SELECT upper(x) FROM jsonb_array_elements_text(coalesce(p -> 'countries', '[]')) x);
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF EXISTS (SELECT 1 FROM unnest(cs) x WHERE NOT EXISTS (SELECT 1 FROM countries WHERE code = x)) THEN RAISE EXCEPTION 'UNKNOWN_COUNTRY'; END IF;
  INSERT INTO content_items (id, kind, countries, city, role, audience, title_en, title_fr, body_en, body_fr, action, position, starts_on, ends_on, status, updated_by, line_en, line_fr, art, dest, season_from, season_to, source)
  VALUES (coalesce(v, gen_random_uuid()), p ->> 'kind', cs, nullif(btrim(coalesce(p ->> 'city', '')), ''), CASE WHEN p ->> 'kind' <> 'faq' THEN 'customer' ELSE coalesce(p ->> 'role', 'customer') END, coalesce(p ->> 'audience', 'all'),
    btrim(p ->> 'title_en'), btrim(p ->> 'title_fr'), btrim(p ->> 'body_en'), btrim(p ->> 'body_fr'), nullif(p ->> 'action', ''), coalesce(nullif(p ->> 'position', '')::smallint, 10::smallint),
    nullif(p ->> 'starts_on', '')::date, nullif(p ->> 'ends_on', '')::date, coalesce(p ->> 'status', 'draft'), auth.uid(),
    nullif(btrim(coalesce(p ->> 'line_en', '')), ''), nullif(btrim(coalesce(p ->> 'line_fr', '')), ''), nullif(p ->> 'art', ''), nullif(btrim(coalesce(p ->> 'dest', '')), ''), nullif(p ->> 'season_from', ''), nullif(p ->> 'season_to', ''), nullif(btrim(coalesce(p ->> 'source', '')), ''))
  ON CONFLICT (id) DO UPDATE SET kind = EXCLUDED.kind, countries = EXCLUDED.countries, city = EXCLUDED.city, role = EXCLUDED.role, audience = EXCLUDED.audience, title_en = EXCLUDED.title_en, title_fr = EXCLUDED.title_fr,
    body_en = EXCLUDED.body_en, body_fr = EXCLUDED.body_fr, action = EXCLUDED.action, position = EXCLUDED.position, starts_on = EXCLUDED.starts_on, ends_on = EXCLUDED.ends_on, status = EXCLUDED.status, updated_by = EXCLUDED.updated_by, updated_at = now(),
    line_en = EXCLUDED.line_en, line_fr = EXCLUDED.line_fr, art = EXCLUDED.art, dest = EXCLUDED.dest, season_from = EXCLUDED.season_from, season_to = EXCLUDED.season_to, source = EXCLUDED.source
  RETURNING id INTO v;
  PERFORM siem_log('admin_action', 'low', NULL, format('Content saved: %s (%s)', left(p ->> 'title_en', 80), coalesce(p ->> 'status', 'draft')), jsonb_build_object('content', v), 'audit', NULL, NULL);
  RETURN v;
END $function$;

INSERT INTO cameroonian_locations (name, city, region, latitude, longitude, category) SELECT * FROM (VALUES ('La Nouvelle Liberté', 'Douala', 'Littoral', 4.064222, 9.706936, 'landmark'), ('Monument de la Réunification', 'Yaoundé', 'Centre', 3.8525, 11.5134, 'landmark')) v(a, b, c, d, e, f)
  WHERE NOT EXISTS (SELECT 1 FROM cameroonian_locations l WHERE l.name = v.a);
INSERT INTO content_items (slug, kind, countries, city, role, audience, position, art, dest, season_from, season_to, title_en, title_fr, line_en, line_fr, body_en, body_fr, source, status, ends_on) VALUES
  ('ngondo', 'event', '{CM}', 'Douala', 'customer', 'all', 1, 'canoes', NULL, '11-20', '12-10', 'Ngondo', 'Le Ngondo', 'Douala, first Sunday of December', 'Douala, premier dimanche de décembre', 'The great gathering of the Sawa, the peoples of the coast, on the banks of the Wouri. Long canoes race with up to fifty paddlers; there is wrestling, dancing and a village of crafts. On the last day, a diver goes down into the river to bring back the message of the water for the coming year. UNESCO added the Ngondo to the heritage of humanity in December 2024. Part of it is sacred: watch in silence and ask before you take a photo.', 'Le grand rassemblement des Sawa, les peuples de la côte, sur les berges du Wouri. De longues pirogues s’affrontent, jusqu’à cinquante pagayeurs à bord ; il y a la lutte, les danses et un village d’artisans. Le dernier jour, un plongeur descend dans le fleuve chercher le message de l’eau pour l’année à venir. L’UNESCO a inscrit le Ngondo au patrimoine de l’humanité en décembre 2024. Une partie est sacrée : regardez en silence et demandez avant de photographier.', 'https://ich.unesco.org/en/RL/ngondo-02140', 'published', NULL),
  ('bimbia', 'place', '{CM}', 'Limbé', 'customer', 'all', 2, 'memory', 'Limbé', NULL, NULL, 'Bimbia, so that nobody forgets', 'Bimbia, pour ne pas oublier', 'Near Limbe', 'Près de Limbé', 'From the 17th to the 19th century, men, women and children were shipped from this shore to slavery in the Americas. Many came from the Grassfields, days of walking away. Researchers have counted 166 ships that left the coast of Cameroon. Walls and chains still stand among the trees by the sea. A national heritage site, for silence and remembrance. Go with a guide from the village.', 'Du XVIIe au XIXe siècle, des hommes, des femmes et des enfants ont été embarqués sur ce rivage vers l’esclavage aux Amériques. Beaucoup venaient des Grassfields, à des jours de marche. Des chercheurs ont compté 166 navires partis des côtes du Cameroun. Des murs et des chaînes sont encore là, parmi les arbres, au bord de la mer. Un site du patrimoine national, pour le silence et la mémoire. Allez-y avec un guide du village.', 'https://ambacamcaire.com/?p=1501', 'published', NULL),
  ('manga-bell', 'place', '{CM}', 'Douala', 'customer', 'all', 3, 'palace', 'Bonanjo, Douala', NULL, NULL, 'Rudolf Douala Manga Bell, the king who said no', 'Rudolf Douala Manga Bell, le roi qui a dit non', 'Bonanjo, Douala', 'Bonanjo, Douala', 'The German administration wanted to take the land of the Duala along the river and move them away. King Rudolf Douala Manga Bell answered with the law: letters, lawyers, a petition to the parliament in Berlin. He was hanged on 8 August 1914 with his secretary Adolf Ngoso Din. Germany has since recognised that both were innocent. In Bonanjo you can still see the palace of his family, built in 1905 and called the Pagoda.', 'L’administration allemande voulait prendre les terres des Duala au bord du fleuve et les déplacer. Le roi Rudolf Douala Manga Bell a répondu par le droit : des lettres, des avocats, une pétition au parlement de Berlin. Il a été pendu le 8 août 1914 avec son secrétaire Adolf Ngoso Din. L’Allemagne a reconnu l’innocence des deux hommes. À Bonanjo, on voit encore le palais de sa famille, construit en 1905 et appelé la Pagode.', 'https://www.auswaertiges-amt.de/en/newsroom/news/2670574-2670574', 'published', NULL),
  ('nouvelle-liberte', 'place', '{CM}', 'Douala', 'customer', 'all', 4, 'city', 'La Nouvelle Liberté, Douala', NULL, NULL, 'La Nouvelle Liberté', 'La Nouvelle Liberté', 'Deïdo roundabout, Douala', 'Rond-point Deïdo, Douala', 'Twelve metres of recycled metal in the middle of the Deïdo roundabout. Joseph-Francis Sumégné made it in 1996 out of what the city throws away. People first called it a monster; it has become the symbol of Douala.', 'Douze mètres de métal récupéré au milieu du rond-point Deïdo. Joseph-Francis Sumégné l’a créée en 1996 avec ce que la ville jette. On l’a d’abord traitée de monstre ; elle est devenue le symbole de Douala.', 'https://en.wikipedia.org/wiki/List_of_public_art_in_Cameroon', 'published', NULL),
  ('nguon', 'event', '{CM}', 'Foumban', 'customer', 'all', 5, 'palace', 'Foumban', '11-25', '12-15', 'Nguon', 'Le Nguon', 'Foumban, every two years in December', 'Foumban, tous les deux ans en décembre', 'For more than six centuries, the Bamoun people have gathered around their king, who listens to what his people think of him before he takes his place again. Horsemen, drums, royal dances and the palace of Foumban. On the UNESCO list since December 2023. The last one took place in December 2026.', 'Depuis plus de six siècles, le peuple bamoun se rassemble autour de son roi, qui écoute ce que son peuple pense de lui avant de reprendre sa place. Cavaliers, tambours, danses royales et le palais de Foumban. Sur la liste de l’UNESCO depuis décembre 2023. Le dernier a eu lieu en décembre 2026.', 'https://www.cameroon-tribune.cm/article.html/83544/fr.html/nguon-2026-decouvertes-du-folklore-medailles', 'published', NULL),
  ('lobe', 'place', '{CM}', 'Kribi', 'customer', 'all', 6, 'falls', 'Kribi', NULL, NULL, 'The Lobé falls', 'Les chutes de la Lobé', 'Kribi', 'Kribi', 'A river that falls straight into the Atlantic, over a kilometre of cascades. The Batanga crown their king in these waters. From the beach, a canoe takes you close to the falls: go with somebody from the village.', 'Un fleuve qui tombe droit dans l’Atlantique, sur un kilomètre de cascades. C’est dans ces eaux que les Batanga intronisent leur roi. Depuis la plage, une pirogue vous approche des chutes : allez-y avec quelqu’un du village.', 'https://whc.unesco.org/en/tentativelists/6330/', 'published', NULL),
  ('reunification', 'place', '{CM}', 'Yaoundé', 'customer', 'all', 7, 'spiral', 'Monument de la Réunification, Yaoundé', NULL, NULL, 'The Reunification Monument', 'Le monument de la Réunification', 'Yaoundé', 'Yaoundé', 'Two stairs climb in a spiral and meet at the top: the two Cameroons, French-speaking and English-speaking, reunited in 1961. It was built in the 1970s in the heart of the capital.', 'Deux escaliers montent en spirale et se rejoignent au sommet : les deux Cameroun, francophone et anglophone, réunis en 1961. Il a été construit dans les années 1970 au cœur de la capitale.', 'https://www.osidimbea.cm/collectivites/centre/monument-reunification/', 'published', NULL),
  ('bussa', 'event', '{BB}', 'Bridgetown', 'customer', 'all', 1, 'memory', 'Emancipation Statue, Bridgetown', '04-10', '04-20', 'Bussa and the broken chains', 'Bussa et les chaînes brisées', 'St Michael, 14 April', 'St Michael, 14 avril', 'On 14 April 1816, Bussa, born free in Africa and enslaved in Barbados, led the largest uprising in the island’s history. It was crushed, and it shook slavery. Since 1985 a bronze figure breaking his chains, by Karl Broodhagen, has stood at Haggatt Hall. The day opens the Season of Emancipation, which leads to Emancipation Day on 1 August.', 'Le 14 avril 1816, Bussa, né libre en Afrique et réduit en esclavage à la Barbade, mène le plus grand soulèvement de l’histoire de l’île. Il est écrasé, et il ébranle l’esclavage. Depuis 1985, un homme de bronze qui brise ses chaînes, œuvre de Karl Broodhagen, se dresse à Haggatt Hall. Ce jour ouvre la saison de l’Émancipation, jusqu’au 1er août.', 'https://barbados.org/events/season-of-emancipation.htm', 'published', NULL),
  ('cropover', 'event', '{BB}', NULL, 'customer', 'all', 2, 'carnival', NULL, '07-01', '08-07', 'Crop Over', 'Crop Over', 'July to early August', 'De juillet à début août', 'In the 1780s it marked the end of the sugar harvest. Today it is weeks of calypso, crafts and costumes, up to the great parade at the beginning of August. Book your ride home before the music starts.', 'Dans les années 1780, elle marquait la fin de la récolte de la canne. Aujourd’hui, ce sont des semaines de calypso, d’artisanat et de costumes, jusqu’au grand défilé du début août. Réservez votre retour avant le début de la musique.', 'https://barbados.org/blog/barbados-season-of-emancipation-2024', 'published', NULL),
  ('fedon', 'place', '{GD}', 'St. George''s', 'customer', 'all', 1, 'mountain', NULL, NULL, NULL, 'Fédon’s Camp', 'Le camp de Fédon', 'In the mountains of Grenada', 'Dans les montagnes de la Grenade', 'On the night of 2 March 1795, Julien Fédon, a free man of colour and the son of a freed Black woman, rose against British rule. For fifteen months his people held almost the whole island, except St. George’s. The mountain where he had his camp still carries his name.', 'Dans la nuit du 2 mars 1795, Julien Fédon, homme de couleur libre et fils d’une affranchie, se soulève contre le pouvoir britannique. Pendant quinze mois, les siens tiennent presque toute l’île, sauf St. George’s. La montagne de son camp porte encore son nom.', 'https://global.uwi.edu/sites/default/files/bnccde/grenada/conference/papers/Jacobsc.html', 'published', NULL),
  ('goree', 'place', '{SN}', 'Dakar', 'customer', 'all', 1, 'island', NULL, NULL, NULL, 'Gorée, island of memory', 'Gorée, l’île mémoire', 'Off Dakar, by boat', 'Au large de Dakar, en bateau', 'Three kilometres off Dakar, the House of Slaves and its door open on the ocean. The island is the symbol of the Atlantic slave trade and a place of pilgrimage for the African diaspora. On the UNESCO World Heritage List since 1978.', 'À trois kilomètres de Dakar, la Maison des Esclaves et sa porte ouverte sur l’océan. L’île est le symbole de la traite atlantique et un lieu de pèlerinage pour la diaspora africaine. Au patrimoine mondial de l’UNESCO depuis 1978.', 'https://whc.unesco.org/fr/list/26', 'published', NULL),
  ('bassam', 'place', '{CI}', 'Abidjan', 'customer', 'all', 1, 'coast', 'Grand-Bassam', NULL, NULL, 'The women of Grand-Bassam', 'Les femmes de Grand-Bassam', 'Grand-Bassam', 'Grand-Bassam', 'In December 1949, hundreds of women walked from Abidjan to the prison of Grand-Bassam to demand the release of the men held without trial by the colonial power. A monument and the Bridge of Victory remember them. The old town has been on the UNESCO World Heritage List since 2012.', 'En décembre 1949, des centaines de femmes marchent d’Abidjan jusqu’à la prison de Grand-Bassam pour réclamer la libération des hommes détenus sans jugement par le pouvoir colonial. Un monument et le pont de la Victoire le rappellent. La vieille ville est au patrimoine mondial de l’UNESCO depuis 2012.', 'https://en.wikipedia.org/wiki/Women%27s_march_on_Grand-Bassam', 'published', NULL),
  ('abissa', 'event', '{CI}', 'Abidjan', 'customer', 'all', 2, 'carnival', 'Grand-Bassam', '10-20', '11-07', 'Abissa', 'L’Abissa', 'Grand-Bassam, end of October', 'Grand-Bassam, fin octobre', 'The Nzema people close the year in music. Everybody may say aloud what went wrong, even to the powerful, then people forgive each other and start again.', 'Le peuple N’zima clôt l’année en musique. Chacun peut dire tout haut ce qui n’allait pas, même aux puissants, puis on se pardonne et on recommence.', 'https://en.wikipedia.org/wiki/Abissa', 'published', NULL),
  ('libreville', 'place', '{GA}', 'Libreville', 'customer', 'all', 1, 'memory', 'Libreville', NULL, NULL, 'Libreville, the free town', 'Libreville, la ville libre', 'The seafront, Libreville', 'Le front de mer, Libreville', 'In the 1840s the French navy stopped the Elizia, a ship carrying captives from Loango. The people it freed settled here in 1849, and the town took its name from them. On the seafront, a statue of a man breaking free tells their story.', 'Dans les années 1840, la marine française arrête l’Elizia, un navire chargé de captifs de Loango. Les personnes libérées s’installent ici en 1849, et la ville leur doit son nom. Sur le front de mer, la statue d’un homme qui se libère raconte leur histoire.', 'https://www.blackpast.org/aah/libreville-gabon-1848', 'published', NULL),
  ('loango', 'place', '{CG}', 'Pointe-Noire', 'customer', 'all', 1, 'memory', 'Pointe-Noire', NULL, NULL, 'The bay of Loango', 'La baie de Loango', 'Near Pointe-Noire', 'Près de Pointe-Noire', 'One of the great ports of the slave trade in Central Africa: historians speak of some two million people deported from this coast. The work on a large museum of memory began on the site in November 2025. In Diosso, nearby, the Mâ-Loango museum tells the story of the kingdom.', 'L’un des grands ports de la traite en Afrique centrale : les historiens parlent d’environ deux millions de personnes déportées depuis cette côte. Le chantier d’un grand musée de la mémoire y a commencé en novembre 2025. À Diosso, tout près, le musée Mâ-Loango raconte l’histoire du royaume.', 'https://fr.allafrica.com/stories/202511190554.html', 'published', NULL),
  ('fespaco', 'event', '{BF}', 'Ouagadougou', 'customer', 'all', 1, 'cinema', NULL, '03-13', '03-27', 'FESPACO', 'Le FESPACO', 'Ouagadougou, 20 to 27 March 2027', 'Ouagadougou, du 20 au 27 mars 2027', 'Every two years since 1969, the cinema of the whole continent meets in Ouagadougou. The 30th edition takes place from 20 to 27 March 2027. The winner takes home the golden stallion of Yennenga.', 'Tous les deux ans depuis 1969, le cinéma de tout le continent se retrouve à Ouagadougou. La 30e édition a lieu du 20 au 27 mars 2027. Le vainqueur repart avec l’étalon d’or de Yennenga.', 'https://fr.allafrica.com/stories/202605220118.html', 'published', '2027-03-27'::date)
ON CONFLICT (slug) WHERE slug IS NOT NULL DO NOTHING;

-- An example of an offer, in the test project only.
UPDATE vendors SET offer_pct = 15, offer_until = (now() AT TIME ZONE 'Africa/Douala')::date + 30 WHERE name = 'Boulangerie Akwa (exemple)' AND offer_pct IS NULL AND EXISTS (SELECT 1 FROM app_settings WHERE key = 'demo_wallet_topups' AND value = 'true'::jsonb);

REVOKE ALL ON FUNCTION public.vendor_offer(smallint, date, text), public.offer_price(integer, integer, boolean), public.set_vendor_offer(uuid, integer, date), public.vendor_live(uuid), public.order_shop_phone(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.vendor_offer(smallint, date, text), public.offer_price(integer, integer, boolean), public.set_vendor_offer(uuid, integer, date), public.vendor_live(uuid), public.order_shop_phone(uuid) TO authenticated, service_role;
