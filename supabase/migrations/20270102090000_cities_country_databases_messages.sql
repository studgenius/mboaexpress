-- 1. Cities: one row per city and country, kept up to date by the team.
-- 2. One database per country: country_database_setup() prepares a new one.
-- 3. Booking by message: call-back requests reach the team, messages in the
--    customer's language, SMS when WhatsApp would refuse the message.

CREATE TABLE IF NOT EXISTS public.country_cities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  country_code text NOT NULL REFERENCES public.countries(code) ON UPDATE CASCADE ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 80),
  region text CHECK (length(region) <= 80),
  latitude double precision CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision CHECK (longitude BETWEEN -180 AND 180),
  wave smallint NOT NULL DEFAULT 2 CHECK (wave BETWEEN 1 AND 9),
  status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'preparing', 'pilot', 'open', 'paused')),
  target_date date,
  opened_on date,
  notes text CHECK (length(notes) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS country_cities_name ON public.country_cities (country_code, lower(name));
ALTER TABLE public.country_cities ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.country_cities FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.country_cities TO authenticated;
GRANT ALL ON public.country_cities TO service_role;
DROP POLICY IF EXISTS "Team manages cities" ON public.country_cities;
CREATE POLICY "Team manages cities" ON public.country_cities FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE OR REPLACE FUNCTION public.country_city_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  NEW.name := btrim(NEW.name);
  IF NEW.status IN ('pilot', 'open') AND (TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status) THEN
    IF NOT EXISTS (SELECT 1 FROM countries WHERE code = NEW.country_code AND launch_status IN ('pilot', 'live')) THEN RAISE EXCEPTION 'COUNTRY_CLOSED'; END IF;
    IF NEW.latitude IS NULL OR NEW.longitude IS NULL THEN RAISE EXCEPTION 'CITY_NEEDS_POSITION'; END IF;
    NEW.opened_on := coalesce(NEW.opened_on, current_date);
  END IF;
  IF TG_OP = 'UPDATE' THEN
    NEW.updated_at := now(); NEW.updated_by := auth.uid();
    IF NEW.status IS DISTINCT FROM OLD.status AND auth.uid() IS NOT NULL THEN
      PERFORM siem_log('admin_action', 'low', NULL, format('City %s (%s) moved from %s to %s', NEW.name, NEW.country_code, OLD.status, NEW.status),
        jsonb_build_object('city', NEW.name, 'country', NEW.country_code), 'audit', NULL, NULL);
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS country_city_guard ON public.country_cities;
CREATE TRIGGER country_city_guard BEFORE INSERT OR UPDATE ON public.country_cities FOR EACH ROW EXECUTE FUNCTION public.country_city_guard();

-- countries.cities stays the short list shown on the country card.
CREATE OR REPLACE FUNCTION public.country_cities_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE cc text := coalesce(NEW.country_code, OLD.country_code);
BEGIN
  UPDATE countries SET cities = coalesce((SELECT array_agg(name ORDER BY wave, name) FROM country_cities
    WHERE country_code = cc AND status <> 'paused' AND (wave = 1 OR status IN ('pilot', 'open'))), '{}') WHERE code = cc;
  RETURN NULL;
END $$;

INSERT INTO public.country_cities (country_code, name, region, latitude, longitude, wave, status)
SELECT v.* FROM (VALUES
  ('CM', 'Douala', 'Littoral', 4.0511, 9.7679, 1, 'pilot'),
  ('CM', 'Yaoundé', 'Centre', 3.848, 11.5021, 1, 'pilot'),
  ('CM', 'Bafoussam', 'Ouest', 5.4778, 10.4176, 2, 'planned'),
  ('CM', 'Kribi', 'Sud', 2.9406, 9.9102, 2, 'planned'),
  ('CM', 'Limbé', 'Sud-Ouest', 4.0242, 9.2149, 2, 'planned'),
  ('CM', 'Buea', 'Sud-Ouest', 4.1527, 9.241, 2, 'planned'),
  ('CM', 'Edéa', 'Littoral', 3.8, 10.1333, 2, 'planned'),
  ('CM', 'Bamenda', 'Nord-Ouest', 5.9631, 10.1591, 3, 'planned'),
  ('CM', 'Dschang', 'Ouest', 5.4439, 10.0533, 3, 'planned'),
  ('CM', 'Nkongsamba', 'Littoral', 4.9547, 9.9404, 3, 'planned'),
  ('CM', 'Kumba', 'Sud-Ouest', 4.6363, 9.4469, 3, 'planned'),
  ('CM', 'Garoua', 'Nord', 9.3014, 13.3977, 3, 'planned'),
  ('CM', 'Maroua', 'Extrême-Nord', 10.5956, 14.3247, 3, 'planned'),
  ('CM', 'Ngaoundéré', 'Adamaoua', 7.3277, 13.5847, 3, 'planned'),
  ('CM', 'Bertoua', 'Est', 4.5773, 13.6846, 3, 'planned'),
  ('CM', 'Ebolowa', 'Sud', 2.9, 11.15, 3, 'planned'),
  ('GA', 'Libreville', 'Estuaire', 0.3901, 9.4544, 1, 'planned'),
  ('GA', 'Port-Gentil', 'Ogooué-Maritime', -0.7193, 8.7815, 2, 'planned'),
  ('GA', 'Franceville', 'Haut-Ogooué', -1.6333, 13.5836, 2, 'planned'),
  ('GA', 'Oyem', 'Woleu-Ntem', 1.5995, 11.5793, 3, 'planned'),
  ('GA', 'Moanda', 'Haut-Ogooué', -1.5667, 13.2, 3, 'planned'),
  ('GA', 'Lambaréné', 'Moyen-Ogooué', -0.7, 10.2406, 3, 'planned'),
  ('GA', 'Mouila', 'Ngounié', -1.8685, 11.0559, 3, 'planned'),
  ('CI', 'Abidjan', 'Abidjan', 5.36, -4.0083, 1, 'planned'),
  ('CI', 'Yamoussoukro', 'Yamoussoukro', 6.8276, -5.2893, 2, 'planned'),
  ('CI', 'Bouaké', 'Vallée du Bandama', 7.6906, -5.0303, 2, 'planned'),
  ('CI', 'San-Pédro', 'Bas-Sassandra', 4.7485, -6.6363, 2, 'planned'),
  ('CI', 'Daloa', 'Sassandra-Marahoué', 6.8774, -6.4502, 3, 'planned'),
  ('CI', 'Korhogo', 'Savanes', 9.458, -5.6296, 3, 'planned'),
  ('CI', 'Man', 'Montagnes', 7.4125, -7.5538, 3, 'planned'),
  ('SN', 'Dakar', 'Dakar', 14.7167, -17.4677, 1, 'planned'),
  ('SN', 'Thiès', 'Thiès', 14.791, -16.9256, 2, 'planned'),
  ('SN', 'Mbour', 'Thiès', 14.422, -16.9637, 2, 'planned'),
  ('SN', 'Touba', 'Diourbel', 14.85, -15.8833, 2, 'planned'),
  ('SN', 'Saint-Louis', 'Saint-Louis', 16.0326, -16.4818, 3, 'planned'),
  ('SN', 'Kaolack', 'Kaolack', 14.1652, -16.0758, 3, 'planned'),
  ('SN', 'Ziguinchor', 'Ziguinchor', 12.5681, -16.2733, 3, 'planned'),
  ('CG', 'Brazzaville', 'Brazzaville', -4.2634, 15.2429, 1, 'planned'),
  ('CG', 'Pointe-Noire', 'Pointe-Noire', -4.7761, 11.8635, 1, 'planned'),
  ('CG', 'Dolisie', 'Niari', -4.1983, 12.6664, 2, 'planned'),
  ('CG', 'Nkayi', 'Bouenza', -4.1833, 13.2833, 3, 'planned'),
  ('CG', 'Ouésso', 'Sangha', 1.6136, 16.0517, 3, 'planned'),
  ('CG', 'Owando', 'Cuvette', -0.4819, 15.8999, 3, 'planned')
) v(country_code, name, region, latitude, longitude, wave, status)
WHERE EXISTS (SELECT 1 FROM public.countries c WHERE c.code = v.country_code AND (v.status = 'planned' OR c.launch_status IN ('pilot', 'live')))
ON CONFLICT DO NOTHING;
-- Cities already typed by the team for a country are kept.
INSERT INTO public.country_cities (country_code, name, wave)
SELECT c.code, btrim(x), 1 FROM public.countries c, unnest(c.cities) x WHERE length(btrim(x)) BETWEEN 2 AND 80
ON CONFLICT DO NOTHING;
DROP TRIGGER IF EXISTS country_cities_sync ON public.country_cities;
CREATE TRIGGER country_cities_sync AFTER INSERT OR UPDATE OR DELETE ON public.country_cities FOR EACH ROW EXECUTE FUNCTION public.country_cities_sync();

-- Centres of the cities of open countries (no notes, no plans).
CREATE OR REPLACE FUNCTION public.city_centres(p_country text) RETURNS TABLE (name text, lat double precision, lng double precision)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT cc.name, cc.latitude, cc.longitude FROM country_cities cc JOIN countries c ON c.code = cc.country_code
  WHERE cc.country_code = upper(p_country) AND c.launch_status IN ('pilot', 'live') AND cc.latitude IS NOT NULL AND cc.longitude IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION public.city_centres(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.city_centres(text) TO anon, authenticated, service_role;

-- 2. A new country database -------------------------------------------------
CREATE OR REPLACE FUNCTION public.country_status_sync()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  NEW.code := upper(NEW.code);
  NEW.is_active := NEW.launch_status IN ('pilot', 'live');
  IF NEW.launch_status IN ('pilot', 'live') AND NEW.launched_at IS NULL THEN NEW.launched_at := now(); END IF;
  -- In a country's own database, opening that country makes it the default.
  IF NEW.launch_status IN ('pilot', 'live') AND NEW.code = (SELECT value FROM public.internal_config WHERE key = 'home_country') THEN NEW.is_default := true; END IF;
  -- Only one default country.
  IF NEW.is_default AND NEW.launch_status NOT IN ('pilot', 'live') THEN NEW.is_default := false; END IF;
  RETURN NEW;
END $function$;

-- Run once by the deployment, only in an empty project: the country prepares
-- its launch there and every other country is closed.
CREATE OR REPLACE FUNCTION public.country_database_setup(p_code text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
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
  RETURN 'prepared';
END $$;
REVOKE ALL ON FUNCTION public.country_database_setup(text) FROM PUBLIC, anon, authenticated;

-- 3. Booking by message -----------------------------------------------------
CREATE OR REPLACE FUNCTION public.channel_session(p_channel text, p_phone text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE s channel_sessions%ROWTYPE; uid uuid := public.channel_user(p_phone); nm text;
BEGIN
  SELECT * INTO s FROM channel_sessions WHERE channel = p_channel AND phone = public.channel_phone(p_phone);
  SELECT full_name INTO nm FROM profiles WHERE id = uid;
  RETURN jsonb_build_object(
    -- a conversation left alone for 20 minutes starts again
    'state', CASE WHEN s.updated_at > now() - interval '20 minutes' THEN s.state ELSE '{}'::jsonb END,
    'user_id', uid, 'name', nm,
    'cities', (SELECT string_agg(cc.name, ', ' ORDER BY cc.wave, cc.name) FROM country_cities cc JOIN countries c ON c.code = cc.country_code
               WHERE c.is_default AND cc.status IN ('pilot', 'open')));
END $function$;

CREATE OR REPLACE FUNCTION public.channel_notify_status()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE ph text; drv text; veh text; pin text; msg text; ch text; fr boolean;
BEGIN
  IF NEW.booking_channel NOT IN ('whatsapp', 'sms', 'ussd', 'voice') OR NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NULL; END IF;
  SELECT phone, lower(coalesce(language, 'fr')) NOT LIKE 'en%' INTO ph, fr FROM profiles WHERE id = NEW.user_id;
  IF coalesce(ph, '') = '' THEN RETURN NULL; END IF;
  SELECT split_part(coalesce(full_name, ''), ' ', 1) INTO drv FROM profiles WHERE id = NEW.driver_id;
  SELECT trim(concat_ws(' ', v.make, v.model, v.registration_number)) INTO veh FROM provider_vehicles v WHERE v.provider_id = NEW.driver_id ORDER BY v.created_at DESC LIMIT 1;
  SELECT rp.pin INTO pin FROM ride_pins rp WHERE rp.ride_id = NEW.id;
  msg := CASE NEW.status
    WHEN 'accepted' THEN format('MboaExpress: %s is coming%s. Your trip PIN is %s: give it to the driver at pickup.', coalesce(nullif(drv, ''), 'Your driver'), CASE WHEN veh <> '' THEN ' (' || veh || ')' ELSE '' END, coalesce(pin, '----'))
    WHEN 'arrived' THEN format('MboaExpress: your driver has arrived at %s. PIN %s.', split_part(NEW.pickup, ',', 1), coalesce(pin, '----'))
    WHEN 'in_progress' THEN 'MboaExpress: your trip has started. Have a good ride. Emergency: police 117, gendarmerie 113.'
    WHEN 'completed' THEN format('MboaExpress: you have arrived. Fare %s FCFA (cash). Thank you!', NEW.fare)
    WHEN 'cancelled' THEN 'MboaExpress: your trip was cancelled. Book again any time.'
    ELSE NULL END;
  IF msg IS NULL THEN RETURN NULL; END IF;
  IF fr THEN
    msg := CASE NEW.status
      WHEN 'accepted' THEN format('MboaExpress : %s arrive%s. Votre code PIN est %s : donnez-le au chauffeur au départ.', coalesce(nullif(drv, ''), 'votre chauffeur'), CASE WHEN veh <> '' THEN ' (' || veh || ')' ELSE '' END, coalesce(pin, '----'))
      WHEN 'arrived' THEN format('MboaExpress : votre chauffeur est arrivé à %s. Code PIN %s.', split_part(NEW.pickup, ',', 1), coalesce(pin, '----'))
      WHEN 'in_progress' THEN 'MboaExpress : votre course a commencé. Bonne route. Urgence : police 117, gendarmerie 113.'
      WHEN 'completed' THEN format('MboaExpress : vous êtes arrivé. Prix %s FCFA (espèces). Merci !', NEW.fare)
      ELSE 'MboaExpress : votre course a été annulée. Réservez à nouveau quand vous voulez.' END;
  END IF;
  ch := CASE WHEN NEW.booking_channel = 'whatsapp' THEN 'whatsapp' ELSE 'sms' END;
  INSERT INTO channel_outbox (channel, phone, body, ride_id) VALUES (ch, public.channel_phone(ph), msg, NEW.id);
  RETURN NULL;
END $function$;

CREATE OR REPLACE FUNCTION public.errand_notify()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  base text := rtrim(coalesce(public.errand_setting('app_url') #>> '{}', 'https://mboaexpress.cm'), '/');
  payer text; v_code text; msg text; to_phone text; drv text; fr boolean;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NULL; END IF;
  SELECT split_part(full_name, ' ', 1) INTO payer FROM profiles WHERE id = NEW.customer_id;
  SELECT split_part(full_name, ' ', 1) INTO drv FROM profiles WHERE id = NEW.driver_id;
  SELECT c.code INTO v_code FROM errand_codes c WHERE c.errand_id = NEW.id;

  -- The person receiving, when someone else paid (e.g. family abroad).
  IF NEW.for_someone_else THEN
    msg := CASE NEW.status
      WHEN 'accepted' THEN format('MboaExpress: %s a commandé des courses pour vous (%s). %s s''en occupe. Code de livraison : %s (à donner au livreur seulement). Suivi : %s/?errand=%s',
                                  payer, NEW.code, coalesce(drv, 'Un livreur'), v_code, base, NEW.track_token)
      WHEN 'delivering' THEN format('MboaExpress: vos courses (%s) sont en route. Code de livraison : %s.', NEW.code, v_code)
      WHEN 'delivered' THEN format('MboaExpress: courses %s livrées. Merci !', NEW.code)
      WHEN 'cancelled' THEN format('MboaExpress: la commande %s a été annulée.', NEW.code)
      ELSE NULL END;
    IF msg IS NOT NULL THEN
      INSERT INTO channel_outbox (channel, phone, body, errand_id) VALUES ('sms', public.channel_phone(NEW.recipient_phone), msg, NEW.id);
    END IF;
  END IF;

  -- Customers who ordered by WhatsApp or SMS hear back on the same channel.
  IF NEW.channel IN ('whatsapp', 'sms') THEN
    SELECT phone, lower(coalesce(language, 'fr')) NOT LIKE 'en%' INTO to_phone, fr FROM profiles WHERE id = NEW.customer_id;
    msg := CASE NEW.status
      WHEN 'accepted' THEN format('MboaExpress: %s accepted errand %s.', coalesce(drv, 'A shopper'), NEW.code)
      WHEN 'awaiting_approval' THEN format('MboaExpress: basket for %s is ready: %s FCFA of goods (+ %s delivery and service). Reply OK to approve, or open the app to see the photos.',
                                           NEW.code, NEW.goods_total, NEW.delivery_fee + NEW.service_fee)
      WHEN 'delivering' THEN format('MboaExpress: errand %s is on its way. Delivery code: %s.', NEW.code, v_code)
      WHEN 'delivered' THEN format('MboaExpress: errand %s delivered. Charged %s FCFA. Thank you!', NEW.code, coalesce(NEW.charged_amount, 0))
      WHEN 'cancelled' THEN format('MboaExpress: errand %s cancelled. Any amount held is back in your wallet.', NEW.code)
      ELSE NULL END;
    IF fr AND msg IS NOT NULL THEN
      msg := CASE NEW.status
        WHEN 'accepted' THEN format('MboaExpress : %s s''occupe de votre commande %s.', coalesce(drv, 'un livreur'), NEW.code)
        WHEN 'awaiting_approval' THEN format('MboaExpress : le panier %s est prêt : %s FCFA d''articles (+ %s livraison et service). Répondez OK pour accepter, ou ouvrez l''application pour voir les photos.',
                                             NEW.code, NEW.goods_total, NEW.delivery_fee + NEW.service_fee)
        WHEN 'delivering' THEN format('MboaExpress : la commande %s est en route. Code de livraison : %s.', NEW.code, v_code)
        WHEN 'delivered' THEN format('MboaExpress : commande %s livrée. Montant débité : %s FCFA. Merci !', NEW.code, coalesce(NEW.charged_amount, 0))
        ELSE format('MboaExpress : commande %s annulée. Le montant réservé est de retour dans votre portefeuille.', NEW.code) END;
    END IF;
    IF msg IS NOT NULL AND coalesce(to_phone, '') <> '' THEN
      INSERT INTO channel_outbox (channel, phone, body, errand_id) VALUES (NEW.channel, public.channel_phone(to_phone), msg, NEW.id);
    END IF;
  END IF;
  RETURN NULL;
END $function$;

CREATE OR REPLACE FUNCTION public.channel_set_language(p_phone text, p_lang text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE profiles SET language = p_lang WHERE id = public.channel_user(p_phone) AND p_lang IN ('fr', 'en');
$$;

-- "agent" on WhatsApp or SMS, 0 on the phone: a request the team sees with
-- the complaints. One open request per person at a time.
CREATE OR REPLACE FUNCTION public.channel_call_back(p_channel text, p_phone text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.channel_user(p_phone); nm text;
BEGIN
  IF uid IS NULL THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('call_back' || uid));
  IF EXISTS (SELECT 1 FROM complaints WHERE user_id = uid AND subject = 'Call me back' AND status IN ('open', 'investigating')) THEN RETURN true; END IF;
  SELECT full_name INTO nm FROM profiles WHERE id = uid;
  INSERT INTO complaints (user_id, user_name, subject, description, category)
  VALUES (uid, coalesce(nullif(nm, ''), 'Customer'), 'Call me back',
          format('Asked for a person of the team by %s. Call the phone number of the account.', CASE p_channel WHEN 'whatsapp' THEN 'WhatsApp' WHEN 'voice' THEN 'phone' WHEN 'ussd' THEN 'USSD' ELSE 'SMS' END), 'general');
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.channel_set_language(text, text), public.channel_call_back(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.channel_set_language(text, text), public.channel_call_back(text, text) TO service_role;

-- WhatsApp refuses ordinary messages 24 hours after the customer last wrote:
-- the message goes by SMS instead, so a trip PIN always arrives.
CREATE OR REPLACE FUNCTION public.channel_outbox_route() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.channel = 'whatsapp' AND NOT EXISTS (SELECT 1 FROM channel_sessions s WHERE s.channel = 'whatsapp' AND s.phone = NEW.phone AND s.updated_at > now() - interval '23 hours') THEN
    NEW.channel := 'sms';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS channel_outbox_route ON public.channel_outbox;
CREATE TRIGGER channel_outbox_route BEFORE INSERT ON public.channel_outbox FOR EACH ROW EXECUTE FUNCTION public.channel_outbox_route();

-- Sent at once, not at the next minute.
CREATE OR REPLACE FUNCTION public.channel_outbox_wake() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN PERFORM public.call_function('channel-notify'); RETURN NULL; END $$;
DROP TRIGGER IF EXISTS channel_outbox_wake ON public.channel_outbox;
CREATE TRIGGER channel_outbox_wake AFTER INSERT ON public.channel_outbox FOR EACH STATEMENT EXECUTE FUNCTION public.channel_outbox_wake();
REVOKE ALL ON FUNCTION public.country_city_guard(), public.country_cities_sync(), public.channel_outbox_route(), public.channel_outbox_wake() FROM PUBLIC, anon, authenticated;
