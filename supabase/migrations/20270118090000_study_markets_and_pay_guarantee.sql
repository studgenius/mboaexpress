-- Countries under study (other European countries, United States, South America):
-- their rules are recorded for the team, nobody can choose them in the app.
-- And France's minimum income for drivers, worked out every month.
ALTER TABLE public.countries ADD COLUMN IF NOT EXISTS study boolean NOT NULL DEFAULT false;
INSERT INTO public.countries (code, name, dial_code, currency_code, currency_symbol, currency_locale, primary_language, languages, flag_emoji, timezone, cities, launch_status, is_active, is_default,
  payment_methods, emergency, regulator, data_law, data_authority, launch_notes, rollout_wave, has_motos, study) VALUES
('BE','Belgium','+32','EUR','€','fr-FR','fr','{fr}','🇧🇪','Europe/Brussels','{}','planned',false,false,'{Card}','[{"label": "All emergencies", "number": "112"}]','Each Region; in Brussels, Brussels Mobility','GDPR (EU) 2016/679','APD / GBA','About 15,000 to 20,000 Cameroonians. Parcels and rides for relatives first.',7,false,true),
('PT','Portugal','+351','EUR','€','fr-FR','pt','{pt}','🇵🇹','Europe/Lisbon','{}','planned',false,false,'{Card}','[{"label": "All emergencies", "number": "112"}]','IMT','GDPR (EU) 2016/679','CNPD','The clearest law for ride apps in Europe.',7,false,true),
('DE','Germany','+49','EUR','€','fr-FR','de','{de}','🇩🇪','Europe/Berlin','{}','planned',false,false,'{Card}','[{"label": "All emergencies", "number": "112"}]','Each town','GDPR (EU) 2016/679','BfDI and the Länder','About 22,000 to 28,000 Cameroonians. Parcels and rides for relatives only.',7,false,true),
('IT','Italy','+39','EUR','€','fr-FR','it','{it}','🇮🇹','Europe/Rome','{}','planned',false,false,'{Card}','[{"label": "All emergencies", "number": "112"}]','Each town','GDPR (EU) 2016/679','Garante','Parcels and rides for relatives only.',7,false,true),
('ES','Spain','+34','EUR','€','fr-FR','es','{es}','🇪🇸','Europe/Madrid','{}','planned',false,false,'{Card}','[{"label": "All emergencies", "number": "112"}]','Each autonomous community','GDPR (EU) 2016/679','AEPD','Licences are scarce: no rides.',7,false,true),
('US','United States','+1','USD','US$','en-US','en','{en}','🇺🇸','America/New_York','{}','planned',false,false,'{Card}','[{"label": "All emergencies", "number": "911"}]','Each State','State laws; no general federal law','Each State','Diaspora services first. Rides only with a large investor, one State at a time.',8,false,true),
('BR','Brazil','+55','BRL','R$','pt-BR','pt','{pt}','🇧🇷','America/Sao_Paulo','{}','planned',false,false,'{Card}','[{"label": "Police", "number": "190"}, {"label": "Ambulance", "number": "192"}, {"label": "Fire brigade", "number": "193"}]','Each city','LGPD, Law No. 13.709/2018','ANPD','Very large market held by big companies.',9,false,true),
('CL','Chile','+56','CLP','$','es-CL','es','{es}','🇨🇱','America/Santiago','{}','planned',false,false,'{Card}','[{"label": "Police", "number": "133"}, {"label": "Ambulance", "number": "131"}, {"label": "Fire brigade", "number": "132"}]','Ministry of Transport','To confirm','To confirm','Wait for the regulation of Law 21.553.',9,false,true),
('CO','Colombia','+57','COP','$','es-CO','es','{es}','🇨🇴','America/Bogota','{}','planned',false,false,'{Card}','[{"label": "All emergencies", "number": "123"}]','Ministry of Transport','Law 1581 of 2012','SIC','Legal gap: do not open rides.',9,false,true)
ON CONFLICT (code) DO NOTHING;
INSERT INTO public.market_rules (country_code, slug, area, who, status, how, blocking, key, value, body_en, body_fr, source, url, checked_on, position) VALUES
('US','states','licence','team','in_force','team',true,NULL,NULL::jsonb,'There is no single licence: each State decides, and New York City has its own. Choose one State first.','Il n’y a pas de licence unique : chaque État décide, et la ville de New York a la sienne. Choisissez d’abord un seul État.','Texas A&M Transportation Institute','https://static.tti.tamu.edu/tti.tamu.edu/documents/PRC-17-70-F.pdf','2026-12-26'::date,100),
('US','md','licence','team','in_force','team',false,NULL,NULL::jsonb,'Maryland, home of the largest Cameroonian community: a company permit, a State registration, insurance, and a licence for each driver after a criminal record check.','Maryland, où vit la plus grande communauté camerounaise : permis de société, immatriculation dans l’État, assurance et licence pour chaque chauffeur après contrôle du casier.','Code of Maryland Regulations 20.95.01.20','https://regs.maryland.gov/us/md/exec/comar/20.95.01.20','2026-12-26'::date,101),
('US','tx','licence','team','in_force','team',false,NULL,NULL::jsonb,'Texas: a permit costs $10,500, then $7,500 to renew. Drivers are checked at least every year.','Texas : le permis coûte 10 500 $, puis 7 500 $ au renouvellement. Les chauffeurs sont contrôlés au moins chaque année.','Texas Department of Licensing and Regulation','https://www.tdlr.texas.gov/media/pdf/TNC%20at%20a%20Glance.pdf','2026-12-26'::date,102),
('US','fl','licence','team','in_force','team',false,NULL,NULL::jsonb,'Florida: State rules only, no city licence. Insurance of $1 million during a ride, background check every 3 years, a policy against drugs and alcohol.','Floride : règles de l’État seulement, pas de licence de ville. Assurance d’un million de dollars pendant la course, contrôle tous les 3 ans, règle contre la drogue et l’alcool.','Florida Statutes, section 627.748','https://www.flsenate.gov/Laws/Statutes/2026/627.748','2026-12-26'::date,103),
('US','money','fares','team','to_confirm','team',true,NULL,NULL::jsonb,'Wallet top-ups and gifts of credit may count as money transmission. A US lawyer must answer before they are advertised there.','Les recharges et cadeaux de crédit peuvent compter comme du transfert d’argent. Un avocat américain doit répondre avant toute publicité là-bas.','Federal and State law, not read',NULL,NULL::date,104),
('BE','platform','licence','team','in_force','team',true,NULL,NULL::jsonb,'Brussels: a booking platform needs an approval, and the number of taxi licences is limited.','Bruxelles : une plateforme de réservation a besoin d’un agrément, et le nombre de licences de taxi est limité.','Brussels ordinance of 2022','https://governance.brussels/en/dossiers/mobilite-partagee','2026-12-26'::date,105),
('BE','fares','fares','all','in_force','team',false,NULL,NULL::jsonb,'Brussels: a booked ride costs at least 8 €, from 1.50 € plus 1.50 € a kilometre and 0.40 € a minute, and never more than twice that.','Bruxelles : une course réservée coûte au moins 8 €, à partir de 1,50 € plus 1,50 € par kilomètre et 0,40 € par minute, et jamais plus du double.','Brussels Region','https://be.brussels/en/transport-mobility/public-transport/shared-mobility-and-taxis/taxis-brussels','2026-12-26'::date,106),
('BE','driver','driver','driver','in_force','team',false,NULL,NULL::jsonb,'Brussels: two years of licence B and a certificate for taxi drivers. Only a person, not a company, can hold a taxi licence.','Bruxelles : deux ans de permis B et un certificat de chauffeur de taxi. Seule une personne, pas une société, peut détenir une licence.','Brussels Region','https://be.brussels/en/transport-mobility/public-transport/shared-mobility-and-taxis/professional-transport-information/taxi-sector','2026-12-26'::date,107),
('BE','work','work','team','announced','team',true,NULL,NULL::jsonb,'The European directive presumes that platform workers are employees in some cases. National law must follow: check it before any driver contract.','La directive européenne présume dans certains cas que les travailleurs des plateformes sont salariés. La loi nationale doit suivre : à vérifier avant tout contrat chauffeur.','Directive (EU) 2024/2831','https://granderemise.com/en/blog/platform-work-directive-transposition-status-europe-2026','2026-12-26'::date,108),
('BE','data','data','team','in_force','app',true,'data_decision','{}'::jsonb,'GDPR applies, as in France: record of processing, impact assessment, and a person who reviews important decisions.','Le RGPD s’applique, comme en France : registre, analyse d’impact, et une personne qui revoit les décisions importantes.','GDPR','https://cnil.fr/fr/liste-traitements-aipd-non-requise','2026-12-26'::date,109),
('PT','driver','driver','driver','in_force','team',false,NULL,NULL::jsonb,'A TVDE certificate valid 5 years, after a course of at least 50 hours.','Un certificat TVDE valable 5 ans, après une formation d’au moins 50 heures.','Law 59/2026, since 1 September 2026','https://auto.moto.pt/en/news/tvde','2026-12-26'::date,110),
('PT','operator','licence','team','in_force','team',true,NULL,NULL::jsonb,'Drivers work for a licensed operator, which must be a company. The platform needs its own licence too: conditions to read.','Les chauffeurs travaillent pour un opérateur agréé, qui doit être une société. La plateforme a aussi besoin de sa licence : conditions à lire.','Laws 45/2018 and 59/2026','https://auto.moto.pt/en/news/tvde','2026-12-26'::date,111),
('PT','commission','fares','all','in_force','team',false,NULL,NULL::jsonb,'The commission of the platform cannot pass 25%. Ours is 10%.','La commission de la plateforme ne peut pas dépasser 25 %. La nôtre est de 10 %.','Law 59/2026','https://auto.moto.pt/en/news/tvde','2026-12-26'::date,112),
('PT','vehicle','vehicle','all','in_force','app',false,'vehicle_limits','{"max_age": 10, "seats_min": 2, "seats_max": 9, "electric_age": 12}'::jsonb,'A car must be under 10 years old, 12 if it is electric.','Une voiture doit avoir moins de 10 ans, 12 si elle est électrique.','Law 59/2026','https://auto.moto.pt/en/news/tvde','2026-12-26'::date,113),
('PT','work','work','team','announced','team',true,NULL,NULL::jsonb,'The European directive presumes that platform workers are employees in some cases. National law must follow: check it before any driver contract.','La directive européenne présume dans certains cas que les travailleurs des plateformes sont salariés. La loi nationale doit suivre : à vérifier avant tout contrat chauffeur.','Directive (EU) 2024/2831','https://granderemise.com/en/blog/platform-work-directive-transposition-status-europe-2026','2026-12-26'::date,114),
('PT','data','data','team','in_force','app',true,'data_decision','{}'::jsonb,'GDPR applies, as in France: record of processing, impact assessment, and a person who reviews important decisions.','Le RGPD s’applique, comme en France : registre, analyse d’impact, et une personne qui revoit les décisions importantes.','GDPR','https://cnil.fr/fr/liste-traitements-aipd-non-requise','2026-12-26'::date,115),
('DE','base','licence','team','in_force','team',true,NULL,NULL::jsonb,'App rides are done by licensed hire-car companies (Mietwagen). The car goes back to its base between bookings, which makes this costly.','Les courses par application sont faites par des sociétés de location agréées (Mietwagen). La voiture retourne à sa base entre deux réservations, ce qui coûte cher.','Passenger Transport Act, section 49(4)','https://granderemise.com/en/blog/platform-work-directive-transposition-status-europe-2026','2026-12-26'::date,116),
('DE','work','work','team','announced','team',true,NULL,NULL::jsonb,'The European directive presumes that platform workers are employees in some cases. National law must follow: check it before any driver contract.','La directive européenne présume dans certains cas que les travailleurs des plateformes sont salariés. La loi nationale doit suivre : à vérifier avant tout contrat chauffeur.','Directive (EU) 2024/2831','https://granderemise.com/en/blog/platform-work-directive-transposition-status-europe-2026','2026-12-26'::date,117),
('DE','data','data','team','in_force','app',true,'data_decision','{}'::jsonb,'GDPR applies, as in France: record of processing, impact assessment, and a person who reviews important decisions.','Le RGPD s’applique, comme en France : registre, analyse d’impact, et une personne qui revoit les décisions importantes.','GDPR','https://cnil.fr/fr/liste-traitements-aipd-non-requise','2026-12-26'::date,118),
('IT','ncc','licence','team','in_force','team',true,NULL,NULL::jsonb,'Cars with driver (NCC) are licensed by each town and always booked in advance.','Les voitures avec chauffeur (NCC) ont une licence de chaque commune et se réservent toujours à l’avance.','Law 21 of 1992','https://granderemise.com/en/blog/mapping-europe-premium-chauffeur-market-2026','2026-12-26'::date,119),
('IT','work','work','team','announced','team',true,NULL,NULL::jsonb,'The European directive presumes that platform workers are employees in some cases. National law must follow: check it before any driver contract.','La directive européenne présume dans certains cas que les travailleurs des plateformes sont salariés. La loi nationale doit suivre : à vérifier avant tout contrat chauffeur.','Directive (EU) 2024/2831','https://granderemise.com/en/blog/platform-work-directive-transposition-status-europe-2026','2026-12-26'::date,120),
('IT','data','data','team','in_force','app',true,'data_decision','{}'::jsonb,'GDPR applies, as in France: record of processing, impact assessment, and a person who reviews important decisions.','Le RGPD s’applique, comme en France : registre, analyse d’impact, et une personne qui revoit les décisions importantes.','GDPR','https://cnil.fr/fr/liste-traitements-aipd-non-requise','2026-12-26'::date,121),
('ES','vtc','licence','team','in_force','team',true,NULL,NULL::jsonb,'The State aims at one VTC licence for 30 taxis, and Catalonia plans not to renew the city licences. Courts have cancelled some local limits.','L’État vise une licence VTC pour 30 taxis, et la Catalogne prévoit de ne pas renouveler les licences urbaines. Des tribunaux ont annulé certaines limites locales.','Press reviews, 2025 and 2026','https://www.lawyer-monthly.com/2025/12/recent-opinion-from-eu-pre-booked-ride-services-face-strict-eu-transport-regulations/','2026-12-26'::date,122),
('ES','work','work','team','announced','team',true,NULL,NULL::jsonb,'The European directive presumes that platform workers are employees in some cases. National law must follow: check it before any driver contract.','La directive européenne présume dans certains cas que les travailleurs des plateformes sont salariés. La loi nationale doit suivre : à vérifier avant tout contrat chauffeur.','Directive (EU) 2024/2831','https://granderemise.com/en/blog/platform-work-directive-transposition-status-europe-2026','2026-12-26'::date,123),
('ES','data','data','team','in_force','app',true,'data_decision','{}'::jsonb,'GDPR applies, as in France: record of processing, impact assessment, and a person who reviews important decisions.','Le RGPD s’applique, comme en France : registre, analyse d’impact, et une personne qui revoit les décisions importantes.','GDPR','https://cnil.fr/fr/liste-traitements-aipd-non-requise','2026-12-26'::date,124),
('CL','eat','licence','team','draft','team',true,NULL,NULL::jsonb,'A 2023 law asks platforms for a company in Chile and a public register. Its regulation was still not published in October 2026.','Une loi de 2023 demande aux plateformes une société au Chili et un registre public. Son règlement n’était toujours pas publié en octobre 2026.','Law 21.553','https://isitlegalinchile.com/uber/','2026-12-26'::date,125),
('CO','gap','licence','team','to_confirm','team',true,NULL,NULL::jsonb,'No law clearly allows rides by app, and the 2025 labour law leaves them out. High legal risk.','Aucune loi n’autorise clairement les courses par application, et la loi sur le travail de 2025 les laisse de côté. Risque juridique élevé.','Law No. 2,466 of 2025; International Labour Review','https://en.ilr-rit.org/article/pubid/26783/','2026-12-26'::date,126),
('BR','cities','licence','team','to_confirm','team',true,NULL,NULL::jsonb,'Brazil has national rules for ride apps, completed by each city. Read the law and the rules of the chosen city first.','Le Brésil a des règles nationales pour les applications, complétées par chaque ville. Lisez d’abord la loi et les règles de la ville choisie.','Inter-American Development Bank; law not read','https://publications.iadb.org/publications/english/document/Governance-and-Regulation-of-Ride-hailing-Services-in-Emerging-Markets-Challenges-Experiences-and-Implications.pdf',NULL::date,127),
('FR','overseas','licence','team','to_confirm','team',false,NULL,NULL::jsonb,'Martinique, Guadeloupe and French Guiana use the euro and French law. They could link Europe, the Caribbean and South America. Ask whether local transport rules differ.','La Martinique, la Guadeloupe et la Guyane utilisent l’euro et le droit français. Elles pourraient relier l’Europe, les Caraïbes et l’Amérique du Sud. Demandez si les règles locales de transport diffèrent.','To ask the ministry and the prefectures',NULL,'2026-12-26'::date,128)
ON CONFLICT (country_code, slug) DO NOTHING;
-- Read again on 26 December 2026.
UPDATE public.market_rules SET status = 'in_force', source = 'Consumer Code, articles L612-1 and L616-1', url = 'https://www.economie.gouv.fr/mediation-conso', checked_on = '2026-12-26',
  body_en = 'A business that sells to consumers must join a consumer mediator and give its contact in the terms and on the site. The business pays, the customer does not. Choose one before opening.',
  body_fr = 'Un professionnel qui vend à des particuliers doit adhérer à un médiateur de la consommation et donner ses coordonnées dans ses conditions et sur son site. Le professionnel paie, pas le client. À choisir avant l’ouverture.'
  WHERE country_code = 'FR' AND slug = 'mediator' AND confirmed_on IS NULL;
UPDATE public.market_rules SET source = 'GDPR, articles 22, 30 and 35; CNIL', url = 'https://cnil.fr/liste-traitements-aipd-requise', checked_on = '2026-12-26',
  body_en = 'GDPR applies: a record of processing, an impact assessment (we follow positions on a large scale, two of the CNIL signs), and a person who reviews any decision that matters.',
  body_fr = 'Le RGPD s’applique : un registre des traitements, une analyse d’impact (nous suivons des positions à grande échelle, deux des critères de la CNIL), et une personne qui revoit toute décision importante.'
  WHERE country_code = 'FR' AND slug = 'data' AND confirmed_on IS NULL;
UPDATE public.market_rules SET source = 'Agreement of 19 December 2023 (ARPE)', url = 'https://www.arpe.gouv.fr/wp-content/uploads/2025/01/Doc-pedagogique-Accord-revenu-minimal-horaire-et-euro-kilometrique-19-decembre-2023.pdf', checked_on = '2026-12-26',
  body_en = 'After the commission a driver earns at least 9 € a ride, 1 € a kilometre and 30 € an hour of activity. The app checks each month and pays the difference.',
  body_fr = 'Après commission, un chauffeur gagne au moins 9 € par course, 1 € par kilomètre et 30 € par heure d’activité. L’application vérifie chaque mois et verse la différence.'
  WHERE country_code = 'FR' AND slug = 'pay' AND confirmed_on IS NULL;

CREATE OR REPLACE FUNCTION public.bus_country_open(p_code text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM countries WHERE code = p_code AND launch_status IN ('pilot', 'live'))
      OR NOT EXISTS (SELECT 1 FROM countries WHERE code = p_code AND study) AND coalesce((SELECT value = 'true'::jsonb FROM app_settings WHERE key = 'demo_wallet_topups'), false);
$function$;

CREATE OR REPLACE FUNCTION public.admin_country_readiness()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'code', c.code, 'name', c.name, 'flag', c.flag_emoji, 'status', c.launch_status, 'study', c.study, 'cities', c.cities,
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
END $function$;

CREATE OR REPLACE FUNCTION public.admin_set_country_status(p_code text, p_status text, p_reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE open_n int; before text;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF p_status NOT IN ('planned', 'preparing', 'pilot', 'live', 'paused') THEN RAISE EXCEPTION 'INVALID_STATUS'; END IF;
  SELECT launch_status INTO before FROM countries WHERE code = upper(p_code) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  SELECT count(*) INTO open_n FROM country_launch_tasks WHERE country_code = upper(p_code) AND required AND NOT done;
  IF p_status IN ('pilot', 'live') AND open_n > 0 THEN RAISE EXCEPTION 'CHECKLIST_OPEN: % required task(s) left', open_n; END IF;
  -- The rules of the country: a written answer for each blocking one.
  IF p_status IN ('pilot', 'live') AND before NOT IN ('pilot', 'live') THEN
    SELECT count(*) INTO open_n FROM market_rules WHERE country_code = upper(p_code) AND blocking AND status <> 'ended' AND confirmed_on IS NULL;
    IF open_n > 0 THEN RAISE EXCEPTION 'RULES_OPEN: % rule(s) wait for a written answer', open_n; END IF;
    IF EXISTS (SELECT 1 FROM market_rules WHERE country_code = upper(p_code) AND key = 'data_decision' AND status <> 'ended')
       AND EXISTS (SELECT 1 FROM countries WHERE code = upper(p_code) AND (nullif(btrim(data_authority_decision), '') IS NULL OR nullif(btrim(data_hosting), '') IS NULL)) THEN
      RAISE EXCEPTION 'DATA_DECISION: record the decision of the data authority and the hosting first'; END IF;
  END IF;
  IF upper(p_code) = (SELECT code FROM countries WHERE is_default LIMIT 1) AND p_status NOT IN ('pilot', 'live') THEN RAISE EXCEPTION 'DEFAULT_COUNTRY'; END IF;
  UPDATE countries SET launch_status = p_status, study = study AND p_status = 'planned' WHERE code = upper(p_code);
  PERFORM siem_log('admin_action', 'medium', NULL,
    format('Country %s moved from %s to %s%s', upper(p_code), before, p_status, CASE WHEN coalesce(trim(p_reason), '') <> '' THEN ': ' || left(trim(p_reason), 200) ELSE '' END),
    jsonb_build_object('country', upper(p_code), 'from', before, 'to', p_status), 'audit', NULL, NULL);
END $function$;

CREATE OR REPLACE FUNCTION public.vehicle_rule_problems(p_driver uuid)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r jsonb; v provider_vehicles%ROWTYPE; bad text[] := '{}';
BEGIN
  r := market_value('vehicle_limits', (SELECT country_code FROM profiles WHERE id = p_driver));
  IF r IS NULL THEN RETURN bad; END IF;
  SELECT * INTO v FROM provider_vehicles WHERE provider_id = p_driver ORDER BY created_at DESC LIMIT 1;
  IF coalesce(v.vehicle_type, (SELECT vehicle_type FROM profiles WHERE id = p_driver), '') ILIKE '%moto%' THEN RETURN bad; END IF;
  IF NOT coalesce(r -> 'exempt' ? v.energy, false) THEN
    IF v.year IS NULL THEN bad := bad || 'vehicle:year'::text;
    ELSIF extract(year FROM now())::int - v.year > (CASE WHEN v.energy = 'electric' THEN coalesce(r ->> 'electric_age', r ->> 'max_age') ELSE r ->> 'max_age' END)::int THEN bad := bad || 'vehicle:too_old'::text; END IF;
  END IF;
  -- The form counts passenger seats; the rules count the driver too.
  IF v.seat_count IS NOT NULL AND v.seat_count + 1 NOT BETWEEN (r ->> 'seats_min')::int AND (r ->> 'seats_max')::int THEN bad := bad || 'vehicle:seats'::text; END IF;
  RETURN bad;
END $function$;

ALTER TABLE public.ride_requests ADD COLUMN IF NOT EXISTS accepted_at timestamptz;
CREATE OR REPLACE FUNCTION public.stamp_ride_status()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE offline_at timestamptz := NULLIF(current_setting('mboa.offline_at', true), '')::timestamptz;
BEGIN
  -- When the driver accepted: starts the hour of activity. Never sent by a phone.
  IF TG_OP = 'UPDATE' THEN
    NEW.accepted_at := CASE WHEN NEW.status = 'searching' THEN NULL WHEN NEW.status = 'accepted' AND OLD.status IS DISTINCT FROM 'accepted' THEN now() ELSE OLD.accepted_at END;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status = 'arrived' THEN NEW.arrived_at := now(); END IF;
    IF NEW.status = 'in_progress' THEN NEW.started_at := now(); END IF;
    IF NEW.status = 'completed' THEN
      NEW.completed_at := CASE WHEN offline_at IS NOT NULL THEN public.offline_time(offline_at, OLD.started_at) ELSE now() END;
      NEW.completed_by := CASE WHEN NEW.completed_by = 'auto' AND NOT public.is_client_request() THEN 'auto'
                               WHEN public.is_admin() AND NEW.driver_id IS DISTINCT FROM auth.uid() THEN 'admin'
                               ELSE 'driver' END;
    END IF;
  ELSIF TG_OP = 'UPDATE' AND public.is_client_request() THEN
    NEW.arrived_at := OLD.arrived_at; NEW.started_at := OLD.started_at;
    NEW.completed_at := OLD.completed_at; NEW.completed_by := OLD.completed_by;
  END IF;
  RETURN NEW;
END $function$;

CREATE TABLE IF NOT EXISTS public.driver_pay_months (
  driver_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  month date NOT NULL,
  rides int NOT NULL, ride_min numeric NOT NULL, approach_min numeric NOT NULL,
  revenue int NOT NULL,        -- after the commission, without tips
  ride_gap int NOT NULL,       -- rides under the minimum of a ride or of its kilometres
  hour_gap int NOT NULL,       -- what is still missing for the hourly minimum
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (driver_id, month)
);
ALTER TABLE public.driver_pay_months ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.driver_pay_months FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.driver_pay_months TO service_role;

-- One month of one driver. A ride booked ahead counts 15% of its own time as
-- approach, 5 minutes at most; the others count from acceptance to pickup.
CREATE OR REPLACE FUNCTION public.driver_pay_check(p_driver uuid, p_month date) RETURNS public.driver_pay_months
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE m jsonb := market_value('min_driver_pay'); z text := coalesce(home_country() ->> 'timezone', 'UTC'); o driver_pay_months%ROWTYPE;
BEGIN
  IF m IS NULL THEN RETURN NULL; END IF;
  SELECT p_driver, date_trunc('month', p_month)::date, count(*), coalesce(round(sum(x.ride)::numeric, 1), 0), coalesce(round(sum(x.approach)::numeric, 1), 0), coalesce(sum(x.net), 0), coalesce(sum(greatest(0, x.least - x.net)), 0)
    INTO o.driver_id, o.month, o.rides, o.ride_min, o.approach_min, o.revenue, o.ride_gap
  FROM (SELECT t.ride, t.net, t.least, CASE WHEN t.ahead THEN least(t.ride * 0.15, 5) ELSE t.approach END AS approach
    FROM (SELECT greatest(0, extract(epoch FROM r.completed_at - r.started_at) / 60) AS ride, greatest(0, coalesce(extract(epoch FROM r.started_at - r.accepted_at) / 60, 0)) AS approach,
        coalesce(r.scheduled_time > r.created_at + interval '15 minutes', false) AS ahead, e.amount + coalesce(e.tax_withheld, 0) AS net,
        greatest((m ->> 'per_ride')::int, CASE WHEN r.pickup_lat IS NOT NULL AND r.destination_lat IS NOT NULL THEN ceil((m ->> 'per_km')::int * (SELECT q.distance_km FROM trip_estimate(r.pickup_lat, r.pickup_lng, r.destination_lat, r.destination_lng) q))::int ELSE 0 END) AS least
      FROM ride_requests r JOIN driver_earnings e ON e.ride_id = r.id AND e.driver_id = p_driver
      WHERE r.driver_id = p_driver AND r.status = 'completed' AND r.started_at IS NOT NULL
        AND r.completed_at >= (date_trunc('month', p_month)::timestamp AT TIME ZONE z) AND r.completed_at < ((date_trunc('month', p_month) + interval '1 month')::timestamp AT TIME ZONE z)) t) x;
  o.hour_gap := greatest(0, ceil((o.ride_min + o.approach_min) / 60 * (m ->> 'per_hour')::int)::int - o.revenue - o.ride_gap);
  RETURN o;
END $$;

-- Every day, the month before: worked out once, paid at once.
CREATE OR REPLACE FUNCTION public.pay_guarantee_sweep(p_month date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE mo date := date_trunc('month', coalesce(p_month, ((now() AT TIME ZONE coalesce(home_country() ->> 'timezone', 'UTC')) - interval '1 month')::date))::date; d record; o driver_pay_months%ROWTYPE; n int := 0; due int;
BEGIN
  IF market_value('min_driver_pay') IS NULL THEN RETURN 0; END IF;
  -- Never a month that is still running.
  IF mo >= date_trunc('month', now() AT TIME ZONE coalesce(home_country() ->> 'timezone', 'UTC'))::date THEN RETURN 0; END IF;
  FOR d IN SELECT DISTINCT r.driver_id AS id, p.language FROM ride_requests r JOIN profiles p ON p.id = r.driver_id WHERE r.status = 'completed' AND r.completed_at >= mo - 1 AND r.completed_at < mo + interval '1 month 1 day'
      AND NOT EXISTS (SELECT 1 FROM driver_pay_months x WHERE x.driver_id = r.driver_id AND x.month = mo) LOOP
    o := driver_pay_check(d.id, mo);
    CONTINUE WHEN o.rides IS NULL OR o.rides = 0;
    INSERT INTO driver_pay_months VALUES (o.driver_id, o.month, o.rides, o.ride_min, o.approach_min, o.revenue, o.ride_gap, o.hour_gap, now()) ON CONFLICT DO NOTHING;
    CONTINUE WHEN NOT FOUND;
    due := o.ride_gap + o.hour_gap;
    IF due > 0 THEN
      INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description)
      VALUES (d.id, 'credit', 'Guarantee', due, 'completed', 'GAR-' || to_char(mo, 'YYYYMM') || '-' || upper(substr(replace(d.id::text, '-', ''), 1, 12)), 'Minimum income for last month');
      UPDATE profiles SET wallet_balance = wallet_balance + due WHERE id = d.id;
    END IF;
    PERFORM push_notify(d.id, CASE WHEN lower(coalesce(d.language, 'fr')) LIKE 'en%' THEN 'Your month is ready' ELSE 'Votre mois est prêt' END,
      CASE WHEN lower(coalesce(d.language, 'fr')) LIKE 'en%' THEN 'See your hours, your income and any top-up in Finances & tax.' ELSE 'Voyez vos heures, vos revenus et le complément éventuel dans Finances et impôts.' END, '/?open=dfinances', 'pay-month', 1440);
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;
CREATE OR REPLACE FUNCTION public.my_pay_guarantee() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE m jsonb := market_value('min_driver_pay');
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF m IS NULL THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('rule', m, 'now', to_jsonb(driver_pay_check(auth.uid(), (now() AT TIME ZONE coalesce(home_country() ->> 'timezone', 'UTC'))::date)) - 'driver_id',
    'months', (SELECT coalesce(jsonb_agg(to_jsonb(x) - 'driver_id' ORDER BY x.month DESC), '[]') FROM (SELECT * FROM driver_pay_months WHERE driver_id = auth.uid() ORDER BY month DESC LIMIT 6) x));
END $$;
REVOKE ALL ON FUNCTION public.driver_pay_check(uuid, date), public.pay_guarantee_sweep(date), public.my_pay_guarantee() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.my_pay_guarantee() TO authenticated;

CREATE OR REPLACE FUNCTION public.rules_sweep()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE p record; n int := 0; d date := (verification_setting('transport_from') #>> '{}')::date; soon int; en boolean;
BEGIN
  FOR p IN SELECT id, is_online, language, driver_papers_missing(id) AS missing FROM profiles WHERE role = 'driver' AND provider_status IN ('approved', 'active') LOOP
    en := lower(coalesce(p.language, 'fr')) LIKE 'en%';
    SELECT min(x.e - current_date) INTO soon FROM (SELECT max(expiry_date) AS e FROM provider_documents WHERE provider_id = p.id AND verification_status = 'verified' AND document_file_path IS NOT NULL AND expiry_date IS NOT NULL
      AND (document_type IN ('driving_licence', 'insurance') OR papers_for(p.id, 'transport') ? document_type) GROUP BY document_type) x WHERE x.e >= current_date;
    IF cardinality(p.missing) > 0 AND current_date >= d THEN
      IF p.is_online THEN UPDATE profiles SET is_online = false WHERE id = p.id; n := n + 1; END IF;
      IF p.is_online OR extract(isodow FROM current_date) = 1 THEN
        PERFORM push_notify(p.id, CASE WHEN en THEN 'You cannot go online' ELSE 'Vous ne pouvez pas vous connecter' END, CASE WHEN en THEN 'A transport paper is missing or out of date. Send it from My file.' ELSE 'Un document de transport manque ou a expiré. Envoyez-le depuis Mon dossier.' END, '/?open=start', 'papers', 1440);
      END IF;
    ELSIF cardinality(p.missing) > 0 AND (d - current_date) IN (14, 7, 3, 1) THEN
      PERFORM push_notify(p.id, CASE WHEN en THEN 'Transport papers needed' ELSE 'Documents de transport exigés' END, CASE WHEN en THEN 'Send them before ' ELSE 'Envoyez-les avant le ' END || to_char(d, 'DD/MM/YYYY') || CASE WHEN en THEN ' to keep driving.' ELSE ' pour continuer à rouler.' END, '/?open=start', 'papers', 1440);
    ELSIF soon IN (30, 14, 7, 3, 1, 0) THEN
      PERFORM push_notify(p.id, CASE WHEN en THEN 'A paper expires soon' ELSE 'Un document expire bientôt' END, CASE WHEN en THEN 'Renew it from My file: ' || soon || ' day(s) left.' ELSE 'Renouvelez-le depuis Mon dossier : il reste ' || soon || ' jour(s).' END, '/?open=start', 'papers', 1440);
    END IF;
    PERFORM collect_driver_tax(p.id);
  END LOOP;
  PERFORM pay_guarantee_sweep();
  DELETE FROM border_demand WHERE day < current_date - 400;
  RETURN n;
END $function$;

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
      ('driver_earnings', 'driver_id', 'driver_earnings'), ('ride_reviews', 'reviewer_id', 'ride_reviews'), ('corides', 'owner_id', 'corides'),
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
      ('shift_bookings', 'driver_id', 'courier_shifts'), ('cash_dues', 'driver_id', 'cash_commission'), ('driver_drops', 'driver_id', 'trips_not_done'), ('driver_pay_months', 'driver_id', 'minimum_income'), ('passenger_ratings', 'driver_id', 'passenger_ratings_given'), ('vehicle_space', 'driver_id', 'vehicle_space'), ('driver_photos', 'driver_id', 'profile_photo'), ('driver_loyalty', 'driver_id', 'loyalty'), ('driver_tax', 'driver_id', 'tax_withheld'), ('tax_attestations', 'driver_id', 'tax_attestations'), ('owner_files', 'owner_id', 'owner_file'), ('ride_pay_requests', 'requester_id', 'ride_payment_requests')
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

