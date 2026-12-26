-- The rules of each country, with their source, and what the app does about each
-- one. A rule with a key is applied by the database as long as it is in force.
-- A country cannot open while a blocking rule waits for a written answer.
CREATE TABLE IF NOT EXISTS public.market_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  country_code text NOT NULL REFERENCES public.countries(code) ON DELETE CASCADE,
  slug text NOT NULL,
  area text NOT NULL CHECK (area IN ('licence', 'driver', 'vehicle', 'fares', 'tax', 'data', 'consumer', 'safety', 'work')),
  who text NOT NULL CHECK (who IN ('all', 'passenger', 'driver', 'team')),
  status text NOT NULL CHECK (status IN ('in_force', 'announced', 'draft', 'to_confirm', 'ended')),
  how text NOT NULL CHECK (how IN ('app', 'team', 'info')),
  blocking boolean NOT NULL DEFAULT false,
  key text CHECK (key IN ('vehicle_limits', 'data_decision', 'licensed_taxis_only', 'booking_proof', 'hide_nearby', 'min_driver_pay')),
  value jsonb,
  body_en text NOT NULL, body_fr text NOT NULL,
  source text NOT NULL, url text CHECK (url ~ '^https://'),
  checked_on date, position smallint NOT NULL DEFAULT 50,
  confirmed_on date, confirmed_ref text CHECK (length(confirmed_ref) <= 200),
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  UNIQUE (country_code, slug)
);
ALTER TABLE public.market_rules ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.market_rules FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.market_rules TO service_role;

-- France, for the diaspora first. Planned: nobody can book there. No city has a
-- position here, so a phone in Paris still shows the country the person books in.
INSERT INTO public.countries (code, name, dial_code, currency_code, currency_symbol, currency_locale, primary_language, languages, flag_emoji,
  timezone, cities, launch_status, is_active, is_default, payment_methods, emergency, regulator, data_law, data_authority, data_transfer_rule, rollout_wave, has_motos, launch_notes)
VALUES ('FR', 'France', '+33', 'EUR', '€', 'fr-FR', 'fr', '{fr,en}', '🇫🇷', 'Europe/Paris', '{}', 'planned', false, false, '{Card}',
  '[{"label":"All emergencies","number":"112"},{"label":"Police","number":"17"},{"label":"Medical help (SAMU)","number":"15"},{"label":"Fire brigade","number":"18"}]',
  'Ministry of Transport; register of VTC operators (REVTC)', 'GDPR (EU) 2016/679', 'CNIL', 'Transfers outside the European Union need an adequate country or standard contractual clauses', 6, false,
  'Stage 1: people abroad pay rides and send parcels. Stage 2: VTC rides in France, in a database of its own.')
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.market_rules (country_code, slug, area, who, status, how, blocking, key, value, body_en, body_fr, source, url, checked_on, position) VALUES
('CM','platform','licence','team','in_force','team',false,NULL,NULL::jsonb,'The platform needs the special transport licence S10 and an authorisation from the Ministry of Transport.','La plateforme a besoin de la licence spéciale S10 et d’une autorisation du ministère des Transports.','Decree 2022/8801/PM','https://ecomatin.net/cameroun-tour-de-vis-du-premier-ministre-sur-les-activites-de-yango','2026-12-26'::date,1),
('CM','papers','driver','all','in_force','app',false,NULL,NULL::jsonb,'Every vehicle needs a transport licence, blue card, registration card, insurance and technical inspection. A driver whose papers have expired cannot go online.','Chaque véhicule a besoin d’une licence de transport, d’une carte bleue, d’une carte grise, d’une assurance et d’une visite technique. Un chauffeur dont les papiers ont expiré ne peut pas se mettre en ligne.','Ministry of Transport, release of 15 May 2026','https://camerounactuel.com/cameroun-le-gouvernement-frappe-yango-et-suspend-plusieurs-chauffeurs/','2026-12-26'::date,2),
('CM','fares','fares','all','in_force','app',false,NULL,NULL::jsonb,'Taxi prices in town have official ceilings: 3 000 FCFA by day and 3 500 FCFA at night. The app does not go above them.','Les prix des taxis en ville ont des plafonds officiels : 3 000 FCFA le jour et 3 500 FCFA la nuit. L’application ne les dépasse pas.','Order of the Ministry of Trade, 26 February 2024',NULL,NULL::date,3),
('CM','tax','tax','driver','in_force','app',false,NULL,NULL::jsonb,'1% of the price of each passenger ride is kept for the tax office. It is shown apart from the commission.','1 % du prix de chaque course de passager est retenu pour les impôts. Il est affiché à part de la commission.','General Tax Code 2026, articles 56, 58 and 69',NULL,NULL::date,4),
('CM','motozones','safety','all','in_force','app',false,NULL,NULL::jsonb,'Motos are not allowed in some districts of Douala. The app then offers a car, or a drop-off at the edge of the district.','Les motos sont interdites dans certains quartiers de Douala. L’application propose alors une voiture, ou une arrivée à la limite du quartier.','Orders of the authorities of Douala',NULL,NULL::date,5),
('CM','data','data','team','in_force','team',false,NULL,NULL::jsonb,'Storing personal data outside Cameroon needs the prior approval of the authority.','Conserver des données personnelles hors du Cameroun demande l’accord préalable de l’autorité.','Law No. 2024/017',NULL,NULL::date,6),
('CI','platform','licence','team','in_force','team',true,NULL,NULL::jsonb,'A ride platform needs the approval of the ministry, an Ivorian company with at least 25% national capital, and a fee of 20,000,000 FCFA.','Une plateforme a besoin de l’agrément du ministère, d’une société ivoirienne avec au moins 25 % de capital national, et d’un droit de 20 000 000 FCFA.','Decree 2021-860, articles 7, 8 and 16',NULL,NULL::date,7),
('CI','pilot','licence','team','announced','team',false,NULL,NULL::jsonb,'The ministry announced a pilot authorisation for ride companies on 13 August 2026, before a full approval. Ask for its conditions first.','Le ministère a annoncé le 13 août 2026 une autorisation pilote pour les entreprises de VTC, avant l’agrément complet. Demandez d’abord ses conditions.','Ministry of Transport, meeting of 13 August 2026','https://fr.allafrica.com/stories/202608140587.html','2026-12-26'::date,8),
('CI','prices','fares','all','announced','info',false,NULL,NULL::jsonb,'The ministry is preparing a price ceiling, an official price comparison and a sticker for each platform. Nothing has been published yet.','Le ministère prépare un plafond de prix, un comparateur officiel et un macaron pour chaque plateforme. Rien n’est encore publié.','Ministry of Transport, August 2026','https://fr.allafrica.com/stories/202608140587.html','2026-12-26'::date,9),
('CI','commission','fares','driver','announced','info',false,NULL,NULL::jsonb,'A ceiling on commissions and a minimum fare are under discussion since March 2026.','Un plafond de commission et un tarif minimum sont en discussion depuis mars 2026.','Ministry of Transport, 13 March 2026','https://www.yessouan.ci/VTC-en-Cote-d-Ivoire-vers-la-fin-des-tarifs-abusifs-ce-qui-va-changer-des-avril-2026_a7232.html','2026-12-26'::date,10),
('CI','vehicle','vehicle','all','in_force','app',false,'vehicle_limits','{"max_age": 5, "seats_min": 4, "seats_max": 9}'::jsonb,'A car with driver must be less than 5 years old, with 4 to 9 seats and 4 doors. The app refuses older cars.','Un VTC doit avoir moins de 5 ans, 4 à 9 places et 4 portières. L’application refuse les voitures plus anciennes.','Decree 2021-860, article 24',NULL,NULL::date,11),
('CI','patente','tax','driver','in_force','info',false,NULL,NULL::jsonb,'Since 1 March 2026 the owner of a vehicle used on a ride app pays a transport licence tax (patente transport).','Depuis le 1er mars 2026, le propriétaire d’un véhicule utilisé sur une application paie la patente transport.','Tax annex 2026, article 30 (amount to confirm)','https://naran.blog/reglementation-vtc-en-cote-d-ivoire-2026/','2026-12-26'::date,12),
('CI','data','data','team','in_force','app',true,'data_decision','{}'::jsonb,'The database and its copy must be in Côte d’Ivoire, with a declaration to ARTCI. The country cannot open before the decision is recorded.','La base de données et sa copie doivent être en Côte d’Ivoire, avec une déclaration à l’ARTCI. Le pays ne peut pas ouvrir avant que la décision soit enregistrée.','Decree 2021-860, article 38; Law 2013-450',NULL,NULL::date,13),
('BF','platform','licence','team','to_confirm','team',true,NULL,NULL::jsonb,'We found no published rule for app rides. The DGTTM must say in writing which licence applies.','Nous n’avons trouvé aucune règle publiée pour les courses par application. La DGTTM doit dire par écrit quelle licence s’applique.','Searched on 26 December 2026',NULL,'2026-12-26'::date,14),
('BF','data','data','team','in_force','app',true,'data_decision','{}'::jsonb,'Sensitive data must stay in the country. No data from Burkina Faso goes to our European database before the authority answers.','Les données sensibles doivent rester dans le pays. Aucune donnée du Burkina Faso ne va dans notre base européenne avant la réponse de l’autorité.','Law No. 037-2026/ALP',NULL,NULL::date,15),
('BF','moto','vehicle','driver','in_force','team',false,NULL,NULL::jsonb,'A new motorcycle needs its provisional plate (WW) when it is bought.','Une moto neuve doit avoir sa plaque provisoire (WW) dès l’achat.','DGTTM, checks of October 2026','https://burkina24.com/2026/10/20/controle-des-plaques-a-ouagadougou-limmatriculation-provisoire-ww-obligatoire-a-lachat/','2026-12-26'::date,16),
('SN','platform','licence','team','draft','team',true,NULL,NULL::jsonb,'A decree on ride platforms was signed in 2024 but never published; a new draft was discussed in April 2026. The first text asked for a company 51% Senegalese and 15,000,000 FCFA.','Un décret sur les plateformes a été signé en 2024 mais jamais publié ; un nouveau projet a été discuté en avril 2026. Le premier texte demandait une société sénégalaise à 51 % et 15 000 000 FCFA.','Decree No. 2024-847, not published','https://naran.blog/devenir-taximan-a-dakar-licence-taxi-et-differences-avec-le-vtc/','2026-12-26'::date,17),
('SN','driver','driver','driver','draft','info',false,NULL,NULL::jsonb,'The unpublished decree asked for drivers aged 25 to 60, 5 years of licence, a professional card and a car under 10 years old.','Le décret non publié demandait des chauffeurs de 25 à 60 ans, 5 ans de permis, une carte professionnelle et une voiture de moins de 10 ans.','Decree No. 2024-847, not published','https://www.avocatshouda.com/decret-n-2024-847-portant-reglementation-des-plateformes-numeriques-chauffeur-clientet-de-lexploitation-des-voitures-de-transport-avec-chauffeur/','2026-12-26'::date,18),
('SN','tax','tax','driver','draft','info',false,NULL,NULL::jsonb,'The draft tax code of December 2026 plans to keep 1% of each ride booked through a platform.','Le projet de code des impôts de décembre 2026 prévoit une retenue de 1 % sur chaque course réservée par une plateforme.','Ministry of Finance, press file of December 2026','https://sn.notrecontinent.com/2026/12/25/vtc-au-senegal-le-1-qui-pourrait-peser-sur-les-chauffeurs/','2026-12-26'::date,19),
('SN','data','data','team','in_force','app',true,'data_decision','{}'::jsonb,'Declaration or authorisation of the CDP before collecting data or sending it abroad.','Déclaration ou autorisation de la CDP avant de collecter des données ou de les envoyer à l’étranger.','Law No. 2008-12',NULL,NULL::date,20),
('GA','platform','licence','team','to_confirm','team',true,NULL,NULL::jsonb,'The press reports that no text governs ride platforms yet. Ask the ministry in writing before opening.','La presse rapporte qu’aucun texte n’encadre encore les plateformes. Demandez au ministère par écrit avant d’ouvrir.','DirectInfosGabon, September 2026','https://directinfosgabon.com/transport-urbain-vtc-un-marche-encore-sans-regulation-au-gabon-qui-inquiete/','2026-12-26'::date,21),
('GA','test','driver','driver','to_confirm','team',false,NULL,NULL::jsonb,'Taxi drivers were asked in 2024 to pass an aptitude test. To confirm for app drivers.','Un test d’aptitude a été demandé aux chauffeurs de taxi en 2024. À confirmer pour les chauffeurs d’application.','Note No. 001050 of the ministry, July 2024','https://letouracovert.com/transport-urbain-les-conducteurs-des-taxis-desormais-soumis-a-un-test-daptitude/','2026-12-26'::date,22),
('GA','data','data','team','to_confirm','app',true,'data_decision','{}'::jsonb,'File with the APDPVP and confirm the rule for data stored abroad.','Dossier auprès de l’APDPVP et règle à confirmer pour les données conservées à l’étranger.','Law No. 025/2023',NULL,'2026-12-26'::date,23),
('CG','moto','safety','all','in_force','app',false,NULL,NULL::jsonb,'A moto-taxi carries one passenger, who does not sit side-saddle.','Un taxi-moto transporte un seul passager, qui ne s’assoit pas en amazone.','Measures of October 2025','https://fr.allafrica.com/stories/202510100544.html','2026-12-26'::date,24),
('CG','nationals','driver','driver','in_force','team',false,NULL,NULL::jsonb,'Only Congolese nationals may work as moto-taxi drivers.','Seuls les Congolais peuvent exercer le métier de conducteur de taxi-moto.','Measures of October 2025','https://fr.allafrica.com/stories/202510100544.html','2026-12-26'::date,25),
('CG','platform','licence','team','to_confirm','team',true,NULL,NULL::jsonb,'Transport companies need an approval. No text for ride apps was found: ask the ministry in writing.','Les entreprises de transport ont besoin d’un agrément. Aucun texte trouvé pour les applications : demandez au ministère par écrit.','Decree No. 2011-491; Official Journal, September 2026','https://sgg.cg/JO/2026/congo-jo-2026-39.pdf','2026-12-26'::date,26),
('CG','data','data','team','to_confirm','app',true,'data_decision','{}'::jsonb,'Confirm that the data commission is working and what it asks for.','Vérifier que la commission des données fonctionne et ce qu’elle demande.','Laws No. 29-2019 and 5-2025',NULL,'2026-12-26'::date,27),
('BB','taxis','licence','all','in_force','app',false,'licensed_taxis_only','{}'::jsonb,'Only licensed taxis may carry passengers through an app. Private cars are refused, and seat sharing by private owners stays closed.','Seuls les taxis agréés peuvent transporter des passagers par application. Les voitures privées sont refusées et le partage de places entre particuliers reste fermé.','Government of Barbados, October 2025','https://barbadostoday.bb/2025/10/18/only-licensed-taxis-government-uber-move-to-calm-backlash/','2026-12-26'::date,28),
('BB','fares','fares','all','in_force','team',true,NULL,NULL::jsonb,'The fare is the official one of the Transport Authority: no busy-time price and no discount on the driver’s pay.','Le prix est celui de la Transport Authority : pas de hausse aux heures chargées ni de remise prise sur la paie du chauffeur.','Transport Authority of Barbados','https://barbadostoday.bb/2025/10/18/only-licensed-taxis-government-uber-move-to-calm-backlash/','2026-12-26'::date,29),
('BB','law','licence','team','to_confirm','team',true,NULL,NULL::jsonb,'Taxi operators asked in September 2026 for a law on ride apps. Get the written position of the Transport Authority before opening.','Les taxis ont demandé en septembre 2026 une loi sur les applications. Obtenez la position écrite de la Transport Authority avant d’ouvrir.','Barbados Today, 23 September 2026','https://barbadostoday.bb/2026/09/23/taxis-seek-uber-probe-c-plates-crackdown/','2026-12-26'::date,30),
('BB','data','data','team','to_confirm','app',true,'data_decision','{}'::jsonb,'The Act asks companies to register with the Commissioner, but one local expert says these sections are not in force. Ask the Commissioner.','La loi demande de s’enregistrer auprès du Commissioner, mais un expert local dit que ces articles ne sont pas en vigueur. À demander au Commissioner.','Data Protection Act 2019-29, sections 50 to 57','https://nielharper.com/2026/08/19/barbados-data-protection-watchdog-has-real-teeth-on-paper-why-hasnt-it-bitten/','2026-12-26'::date,31),
('GD','taxis','vehicle','all','in_force','app',false,NULL,NULL::jsonb,'A vehicle that carries paying passengers needs a taxi or omnibus licence. A private car licence is not enough.','Un véhicule qui transporte des passagers payants a besoin d’une licence de taxi ou d’omnibus. Celle d’une voiture privée ne suffit pas.','Road Traffic Act, Cap. 289A, section 12',NULL,NULL::date,32),
('GD','platform','licence','team','to_confirm','team',true,NULL,NULL::jsonb,'We found no rule for ride apps. The Grenada Transport Commission must answer in writing.','Nous n’avons trouvé aucune règle pour les applications. La Grenada Transport Commission doit répondre par écrit.','Searched on 26 December 2026',NULL,'2026-12-26'::date,33),
('GD','data','data','team','draft','team',false,NULL,NULL::jsonb,'The Data Protection Act of 2023 is adopted but no starting date has been published. We already follow it.','Le Data Protection Act de 2023 est adopté, mais aucune date d’entrée en vigueur n’est publiée. Nous le suivons déjà.','Data Protection Act, No. 1 of 2023','https://digitalprivacyregs.com/grenada','2026-12-26'::date,34),
('FR','driver','driver','all','in_force','app',false,NULL,NULL::jsonb,'A driver needs a VTC professional card. Since 12 August 2026 the exam is the only way to get it. The card is renewed every 5 years.','Un chauffeur a besoin de la carte professionnelle VTC. Depuis le 12 août 2026, l’examen est la seule voie pour l’obtenir. La carte se renouvelle tous les 5 ans.','Transport Code; Decree No. 2026-764','https://entreprendre.service-public.gouv.fr/vosdroits/F31027','2026-12-26'::date,35),
('FR','register','licence','driver','in_force','app',false,NULL,NULL::jsonb,'The operator must be in the VTC register (170 € for 5 years). Lending or renting a registration is forbidden since 27 June 2026.','L’exploitant doit être inscrit au registre des VTC (170 € pour 5 ans). Prêter ou louer son inscription est interdit depuis le 27 juin 2026.','Transport Code, article L3122-3','https://entreprendre.service-public.gouv.fr/vosdroits/F31027','2026-12-26'::date,36),
('FR','vehicle','vehicle','all','in_force','app',false,'vehicle_limits','{"max_age": 7, "seats_min": 4, "seats_max": 9, "exempt": ["hybrid", "electric"]}'::jsonb,'A VTC is under 7 years old, with 4 to 9 seats, 4 doors, at least 4.50 m by 1.70 m and 84 kW. Age, size and power do not apply to hybrid and electric cars.','Un VTC a moins de 7 ans, 4 à 9 places, 4 portes, au moins 4,50 m sur 1,70 m et 84 kW. L’âge, la taille et la puissance ne s’appliquent pas aux hybrides et électriques.','Service-Public, checked by the State on 12 August 2026','https://entreprendre.service-public.gouv.fr/vosdroits/F31027','2026-12-26'::date,37),
('FR','booking','consumer','all','in_force','app',false,'booking_proof','{}'::jsonb,'A VTC is always booked in advance, and the driver must be able to show the proof. The app shows it on the trip page.','Un VTC se réserve toujours à l’avance et le chauffeur doit pouvoir montrer la preuve. L’application l’affiche sur la page de la course.','Transport Code','https://entreprendre.service-public.gouv.fr/vosdroits/F31027','2026-12-26'::date,38),
('FR','nearby','consumer','all','in_force','app',false,'hide_nearby','{}'::jsonb,'The app may not show free cars nearby before a booking. That map is switched off in France.','L’application ne peut pas montrer les voitures libres autour de vous avant une réservation. Cette carte est coupée en France.','Transport Code, ban on electronic cruising','https://entreprendre.service-public.gouv.fr/vosdroits/F31027','2026-12-26'::date,39),
('FR','pay','fares','driver','in_force','app',false,'min_driver_pay','{"per_ride": 900, "per_km": 100, "per_hour": 3000}'::jsonb,'After the commission a driver earns at least 9 € a ride, 1 € a kilometre and 30 € an hour of activity.','Après commission, un chauffeur gagne au moins 9 € par course, 1 € par kilomètre et 30 € par heure d’activité.','Sector agreements of 2023','https://entreprendre.service-public.gouv.fr/vosdroits/F31027','2026-12-26'::date,40),
('FR','checks','licence','team','announced','team',false,NULL,NULL::jsonb,'By 1 December 2027 at the latest, platforms must check that each driver matches the register and is not undeclared work.','Au plus tard le 1er décembre 2027, les plateformes devront vérifier que chaque chauffeur correspond au registre et n’est pas en travail dissimulé.','Law No. 2026-534 of 25 June 2026','https://droovi.com/fr/blog/plateformes-vtc-regles-2026/','2026-12-26'::date,41),
('FR','work','work','team','announced','team',true,NULL,NULL::jsonb,'The European directive presumes that platform workers are employees in some cases. France missed the deadline of 2 December 2026. A lawyer must check our driver contract first.','La directive européenne présume dans certains cas que les travailleurs des plateformes sont salariés. La France a manqué l’échéance du 2 décembre 2026. Un avocat doit d’abord vérifier notre contrat chauffeur.','Directive (EU) 2024/2831','https://www.cftc.fr/actualites/droits-sociaux-salaire-securite-au-travail-pourquoi-les-travailleurs-de-plateformes-doivent-devenir-des-salaries-comme-les-autres','2026-12-26'::date,42),
('FR','withdraw','consumer','all','in_force','app',false,NULL,NULL::jsonb,'For purchases covered by the 14-day right to change your mind, the app must offer a free online button since 19 June 2026. It is in Help & support.','Pour les achats couverts par le délai de rétractation de 14 jours, l’application doit offrir un bouton gratuit en ligne depuis le 19 juin 2026. Il est dans Aide et support.','Consumer Code, article L221-21','https://www.economie.gouv.fr/particuliers/vente-distance-droit-retractation','2026-12-26'::date,43),
('FR','mediator','consumer','team','to_confirm','team',true,NULL,NULL::jsonb,'A business that sells to consumers must name a consumer mediator in its terms. Choose one before opening.','Un professionnel qui vend à des particuliers doit indiquer un médiateur de la consommation dans ses conditions. À choisir avant l’ouverture.','Consumer Code, article L612-1 (not read again today)',NULL,NULL::date,44),
('FR','data','data','team','in_force','app',true,'data_decision','{}'::jsonb,'GDPR applies: record of processing, impact assessment for location and AI, and a person who reviews any decision that matters.','Le RGPD s’applique : registre des traitements, analyse d’impact pour la position et l’IA, et une personne qui revoit toute décision importante.','GDPR, articles 22, 30 and 35 (not read again today)',NULL,NULL::date,45),
('FR','money','fares','all','in_force','app',false,NULL,NULL::jsonb,'Wallet top-ups and gifts of credit stay closed for people in Europe until a lawyer or the ACPR answers.','Les recharges et les cadeaux de crédit restent fermés aux personnes en Europe jusqu’à la réponse d’un avocat ou de l’ACPR.','Our own precaution',NULL,NULL::date,46)
ON CONFLICT (country_code, slug) DO NOTHING;

-- Private cars may not take passengers through an app in Barbados.
UPDATE public.country_services SET status = 'off', note = 'Only licensed taxis may carry passengers through an app' WHERE country_code = 'BB' AND service = 'coride' AND status = 'preparing';

-- The value of a rule in force, for this database or for one country.
CREATE OR REPLACE FUNCTION public.market_value(p_key text, p_country text DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(value, '{}') FROM market_rules WHERE key = p_key AND status = 'in_force' AND country_code = coalesce(p_country, home_country() ->> 'code') LIMIT 1;
$$;

ALTER TABLE public.provider_vehicles ADD COLUMN IF NOT EXISTS energy text CHECK (energy IN ('petrol', 'diesel', 'hybrid', 'electric', 'gas'));

-- What is wrong with a car, by the rule of the driver's country. Only the year is
-- known, so a car of exactly the limit passes here and the team reads its date.
CREATE OR REPLACE FUNCTION public.vehicle_rule_problems(p_driver uuid) RETURNS text[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r jsonb; v provider_vehicles%ROWTYPE; bad text[] := '{}';
BEGIN
  r := market_value('vehicle_limits', (SELECT country_code FROM profiles WHERE id = p_driver));
  IF r IS NULL THEN RETURN bad; END IF;
  SELECT * INTO v FROM provider_vehicles WHERE provider_id = p_driver ORDER BY created_at DESC LIMIT 1;
  IF coalesce(v.vehicle_type, (SELECT vehicle_type FROM profiles WHERE id = p_driver), '') ILIKE '%moto%' THEN RETURN bad; END IF;
  IF NOT coalesce(r -> 'exempt' ? v.energy, false) THEN
    IF v.year IS NULL THEN bad := bad || 'vehicle:year'::text;
    ELSIF extract(year FROM now())::int - v.year > (r ->> 'max_age')::int THEN bad := bad || 'vehicle:too_old'::text; END IF;
  END IF;
  -- The form counts passenger seats; the rules count the driver too.
  IF v.seat_count IS NOT NULL AND v.seat_count + 1 NOT BETWEEN (r ->> 'seats_min')::int AND (r ->> 'seats_max')::int THEN bad := bad || 'vehicle:seats'::text; END IF;
  RETURN bad;
END $$;

CREATE OR REPLACE FUNCTION public.driver_papers_block(p_driver uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT cardinality(vehicle_rule_problems(p_driver)) > 0 OR current_date >= coalesce((verification_setting('transport_from') #>> '{}')::date, 'infinity') AND cardinality(driver_papers_missing(p_driver)) > 0;
$function$;

CREATE OR REPLACE FUNCTION public.submit_verification()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  me uuid := auth.uid();
  app driver_applications;
  papp provider_applications;
  open_case verification_cases;
  cc text := (SELECT country_code FROM profiles WHERE id = auth.uid());
  missing text[] := '{}';
  have text[];
  req text;
  cid uuid;
  docs jsonb;
  veh jsonb;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO open_case FROM verification_cases WHERE driver_id = me ORDER BY created_at DESC LIMIT 1;
  IF FOUND AND open_case.status IN ('in_progress', 'approved') THEN
    RETURN jsonb_build_object('ok', true, 'case_id', open_case.id, 'already', true);
  END IF;

  SELECT * INTO app FROM driver_applications WHERE driver_id = me ORDER BY created_at DESC LIMIT 1;
  SELECT * INTO papp FROM provider_applications WHERE user_id = me ORDER BY created_at DESC LIMIT 1;
  IF app.id IS NULL THEN missing := missing || 'vehicle_details'::text; END IF;
  IF app.id IS NOT NULL AND NOT (app.background_check_consent AND app.safety_quiz_confirmed AND app.terms_accepted) THEN
    missing := missing || 'safety_confirmations'::text;
  END IF;
  IF papp.id IS NULL OR papp.licence_number IS NULL OR papp.id_number IS NULL THEN missing := missing || 'identity_and_licence'::text; END IF;
  IF app.id IS NOT NULL THEN
    INSERT INTO driver_vehicle_photos (application_id, driver_id, photo_type, storage_path)
    SELECT DISTINCT ON (m.shot) app.id, me, m.shot, d.document_file_path FROM (VALUES ('driving_licence', 'license_document'), ('insurance', 'insurance_document')) m(doc, shot)
      JOIN provider_documents d ON d.provider_id = me AND d.document_type = m.doc AND d.document_file_path IS NOT NULL
     WHERE NOT EXISTS (SELECT 1 FROM driver_vehicle_photos x WHERE x.application_id = app.id AND x.photo_type = m.shot AND x.created_at >= d.created_at)
     ORDER BY m.shot, d.created_at DESC;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM driver_photos WHERE driver_id = me AND status <> 'rejected') THEN missing := missing || 'portrait'::text; END IF;
  FOR req IN SELECT jsonb_array_elements_text(papers_for(me, 'base') || papers_for(me, 'transport')) LOOP
    IF NOT EXISTS (SELECT 1 FROM provider_documents WHERE provider_id = me AND document_type = req AND document_file_path IS NOT NULL AND verification_status <> 'rejected')
       AND NOT EXISTS (SELECT 1 FROM driver_vehicle_photos WHERE application_id = app.id AND photo_type = CASE req WHEN 'driving_licence' THEN 'license_document' WHEN 'insurance' THEN 'insurance_document' END)
    THEN missing := missing || ('document:' || req); END IF;
  END LOOP;
  SELECT array_agg(DISTINCT photo_type) INTO have FROM driver_vehicle_photos WHERE driver_id = me AND application_id = app.id;
  FOR req IN SELECT jsonb_array_elements_text(coalesce(verification_setting('required_photos'), '[]'::jsonb)) LOOP
    IF NOT (req = ANY (coalesce(have, '{}'))) THEN missing := missing || ('photo:' || req); END IF;
  END LOOP;
  missing := missing || vehicle_rule_problems(me);
  IF NOT driver_list_ready(cc) THEN missing := missing || 'country_rules'::text; END IF;
  IF array_length(missing, 1) > 0 THEN RETURN jsonb_build_object('ok', false, 'missing', to_jsonb(missing)); END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object('type', document_type, 'number', document_number, 'expiry', expiry_date, 'status', verification_status)), '[]'::jsonb)
    INTO docs FROM provider_documents WHERE provider_id = me;
  SELECT to_jsonb(v) - 'provider_id' INTO veh FROM provider_vehicles v WHERE provider_id = me ORDER BY created_at DESC LIMIT 1;

  INSERT INTO verification_cases (driver_id, application_id, authority_name, dossier)
  VALUES (me, app.id, coalesce((SELECT authority_name FROM country_driver_rules WHERE country_code = cc), verification_setting('authority_name') #>> '{}'), jsonb_build_object('country', cc,
    'driver', jsonb_build_object('name', coalesce(papp.legal_name, app.full_name), 'phone', app.phone,
      'date_of_birth', papp.date_of_birth, 'address', papp.address, 'nationality', papp.nationality,
      'id_type', papp.id_type, 'id_number', papp.id_number),
    'licence', jsonb_build_object('number', coalesce(papp.licence_number, app.license_number), 'category', papp.licence_category,
      'expiry', coalesce(papp.licence_expiry, app.license_expiry), 'transport_authorization', papp.transport_authorization,
      'capacity_certificate', papp.capacity_certificate),
    'vehicle', jsonb_build_object('type', app.vehicle_type, 'model', app.vehicle_model, 'plate', app.license_plate) || coalesce(veh, '{}'::jsonb),
    'insurance', jsonb_build_object('provider', app.insurance_provider),
    'documents', docs,
    'services', to_jsonb(coalesce(papp.selected_services, '{}')),
    'submitted_at', now()))
  RETURNING id INTO cid;

  INSERT INTO verification_steps (case_id, step, position) VALUES
    (cid, 'submitted', 1), (cid, 'ai_check', 2), (cid, 'platform_review', 3),
    (cid, 'sent_to_authority', 4), (cid, 'authority_review', 5), (cid, 'approved', 6);
  PERFORM set_verification_step(cid, 'submitted', 'done', 'Application, documents and photos received.');
  PERFORM set_verification_step(cid, 'ai_check', 'in_progress', 'Checking photos and documents.');

  UPDATE driver_applications SET status = 'under_review', ai_photo_status = 'queued', government_verification_status = 'queued' WHERE id = app.id;
  UPDATE provider_applications SET compliance_status = 'under_review', lifecycle_stage = 'admin_approval', submitted_at = coalesce(submitted_at, now()) WHERE id = papp.id;
  UPDATE profiles SET provider_status = 'under_review' WHERE id = me AND provider_status NOT IN ('approved', 'active');
  INSERT INTO provider_audit_logs (provider_id, actor_id, action, to_status, notes) VALUES (me, me, 'verification_submitted', 'under_review', cid::text);
  RETURN jsonb_build_object('ok', true, 'case_id', cid);
END $function$;

CREATE OR REPLACE FUNCTION public.nearby_drivers(p_lat double precision, p_lng double precision)
 RETURNS TABLE(lat double precision, lng double precision, kind text, heading double precision, distance_km double precision)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  radius numeric := public.live_map_setting('radius_km', 6);
  stale numeric := public.live_map_setting('stale_minutes', 5);
  max_rows int := public.live_map_setting('max_vehicles', 25);
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  -- Forbidden before a booking in some countries (France).
  IF public.market_value('hide_nearby') IS NOT NULL THEN RETURN; END IF;
  IF p_lat IS NULL OR p_lng IS NULL OR abs(p_lat) > 90 OR abs(p_lng) > 180 THEN RETURN; END IF;
  RETURN QUERY
    SELECT round(l.latitude::numeric, 3)::double precision,
           round(l.longitude::numeric, 3)::double precision,
           public.vehicle_kind(p.vehicle_type),
           round((l.heading / 15)::numeric) * 15::double precision,
           round(public.distance_km(p_lat, p_lng, l.latitude, l.longitude)::numeric, 1)::double precision
      FROM user_locations l
      JOIN profiles p ON p.id = l.user_id
     WHERE p.role IN ('driver', 'owner')
       AND p.is_online
       AND p.provider_status IN ('approved', 'active')
       AND public.vehicle_kind(p.vehicle_type) IS NOT NULL
       AND NOT public.is_isolated(p.id)
       AND p.id <> auth.uid()
       AND l.updated_at > now() - make_interval(mins => stale::int)
       AND public.distance_km(p_lat, p_lng, l.latitude, l.longitude) <= radius
       AND NOT EXISTS (SELECT 1 FROM ride_requests r WHERE r.driver_id = p.id
                        AND r.status NOT IN ('searching', 'completed', 'cancelled', 'expired'))
     ORDER BY 5
     LIMIT max_rows;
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
  UPDATE countries SET launch_status = p_status WHERE code = upper(p_code);
  PERFORM siem_log('admin_action', 'medium', NULL,
    format('Country %s moved from %s to %s%s', upper(p_code), before, p_status, CASE WHEN coalesce(trim(p_reason), '') <> '' THEN ': ' || left(trim(p_reason), 200) ELSE '' END),
    jsonb_build_object('country', upper(p_code), 'from', before, 'to', p_status), 'audit', NULL, NULL);
END $function$;

CREATE OR REPLACE FUNCTION public.admin_set_country_service(p_country text, p_service text, p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE st text := p ->> 'status'; au text := nullif(btrim(coalesce(p ->> 'authority', '')), ''); rf text := nullif(btrim(coalesce(p ->> 'reference', '')), ''); u date := nullif(p ->> 'valid_until', '')::date;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  -- Nothing opens without a trace of the agreement (test projects excepted).
  IF st = 'on' AND (au IS NULL OR rf IS NULL) AND NOT coalesce((SELECT value = 'true'::jsonb FROM app_settings WHERE key = 'demo_wallet_topups'), false) THEN RAISE EXCEPTION 'AGREEMENT_NEEDED'; END IF;
  IF st = 'on' AND u < current_date THEN RAISE EXCEPTION 'AGREEMENT_ENDED'; END IF;
  IF st = 'on' AND p_service = 'coride' AND market_value('licensed_taxis_only', upper(p_country)) IS NOT NULL THEN RAISE EXCEPTION 'TAXIS_ONLY: only licensed taxis may carry passengers here'; END IF;
  IF st = 'on' AND p_service = 'ride' AND upper(p_country) = home_country() ->> 'code' AND EXISTS (SELECT 1 FROM service_config s, market_value('min_driver_pay', upper(p_country)) m
       WHERE s.service_type = 'standard' AND m IS NOT NULL AND (s.min_fare * (100 - s.commission_rate) < (m ->> 'per_ride')::int * 100 OR s.per_km_rate * (100 - s.commission_rate) < (m ->> 'per_km')::int * 100)) THEN
    RAISE EXCEPTION 'DRIVER_PAY: the fares leave the driver less than the legal minimum'; END IF;
  UPDATE country_services SET status = st, authority = au, reference = rf, agreed_on = nullif(p ->> 'agreed_on', '')::date, valid_until = u, note = nullif(btrim(coalesce(p ->> 'note', '')), ''), updated_at = now(), updated_by = auth.uid()
    WHERE country_code = upper(p_country) AND service = p_service;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  PERFORM siem_log('admin_action', 'medium', NULL, format('Service %s in %s: %s', p_service, upper(p_country), st), jsonb_build_object('country', upper(p_country), 'service', p_service, 'status', st, 'reference', rf), 'audit', NULL, NULL);
END $function$;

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
        'payments', to_jsonb(c.payment_methods), 'law', c.data_law, 'motos', c.has_motos, 'vehicle', market_value('vehicle_limits', c.code), 'services', (SELECT jsonb_object_agg(s.service, service_open(s.service, c.code)) FROM country_services s WHERE s.country_code = c.code)),
    'rules', (SELECT coalesce(jsonb_agg(jsonb_build_object('area', m.area, 'status', m.status, 'app', m.how = 'app', 'body', jsonb_build_object('en', m.body_en, 'fr', m.body_fr), 'source', m.source, 'url', m.url) ORDER BY m.position), '[]')
        FROM market_rules m WHERE m.country_code = c.code AND m.status IN ('in_force', 'announced') AND m.who IN ('all', CASE WHEN me.role::text = 'driver' THEN 'driver' ELSE 'passenger' END)),
    'countries', (SELECT jsonb_agg(jsonb_build_object('code', k.code, 'name', k.name, 'flag', k.flag_emoji) ORDER BY k.name) FROM countries k WHERE bus_country_open(k.code)),
    'places', (SELECT coalesce(jsonb_agg(jsonb_build_array(cc.country_code, cc.name, cc.latitude, cc.longitude)), '[]') FROM country_cities cc WHERE cc.latitude IS NOT NULL AND bus_country_open(cc.country_code)),
    'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'kind', i.kind, 'title', jsonb_build_object('en', i.title_en, 'fr', i.title_fr), 'body', jsonb_build_object('en', i.body_en, 'fr', i.body_fr), 'action', i.action)
          ORDER BY cardinality(i.countries) = 0, i.city IS NULL, i.position, i.title_en), '[]')
        FROM content_items i WHERE i.status = 'published' AND i.role = who AND (i.countries = '{}' OR c.code = ANY (i.countries))
          AND (i.city IS NULL OR lower(i.city) = lower(coalesce(p_city, ''))) AND coalesce(i.starts_on, today) <= today AND coalesce(i.ends_on, today) >= today
          AND CASE i.audience WHEN 'new' THEN fresh WHEN 'abroad' THEN coalesce(p_abroad, false) WHEN 'local' THEN NOT coalesce(p_abroad, false) ELSE true END));
END $function$;

CREATE OR REPLACE FUNCTION public.home_country()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'code', coalesce((SELECT value FROM internal_config WHERE key = 'home_country'), (SELECT code FROM countries WHERE is_default LIMIT 1), 'CM'),
    'currency', home_currency_code(),
    'emergency', (SELECT c.emergency FROM countries c WHERE c.code = coalesce((SELECT value FROM internal_config WHERE key = 'home_country'), (SELECT code FROM countries WHERE is_default LIMIT 1), 'CM')),
    'timezone', (SELECT c.timezone FROM countries c WHERE c.code = coalesce((SELECT value FROM internal_config WHERE key = 'home_country'), (SELECT code FROM countries WHERE is_default LIMIT 1), 'CM')),
    'money', (SELECT to_jsonb(k) FROM currencies k WHERE k.code = home_currency_code()));
$function$;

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
    'user_id', uid, 'name', nm, 'currency', public.home_country() -> 'money', 'emergency', public.home_country() -> 'emergency',
    'cities', (SELECT string_agg(cc.name, ', ' ORDER BY cc.wave, cc.name) FROM country_cities cc JOIN countries c ON c.code = cc.country_code
               WHERE c.is_default AND cc.status IN ('pilot', 'open')));
END $function$;

CREATE OR REPLACE FUNCTION public.admin_market_rules(p_country text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(to_jsonb(m) - 'updated_by' ORDER BY m.position), '[]') FROM market_rules m WHERE m.country_code = upper(p_country));
END $$;
-- The team changes the state of a rule and records the written answer.
CREATE OR REPLACE FUNCTION public.admin_set_market_rule(p_id uuid, p_status text, p_reference text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m market_rules%ROWTYPE; ref text := nullif(btrim(coalesce(p_reference, '')), '');
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO m FROM market_rules WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF p_status NOT IN ('in_force', 'announced', 'draft', 'to_confirm', 'ended') THEN RAISE EXCEPTION 'INVALID_STATUS'; END IF;
  IF length(ref) < 5 THEN RAISE EXCEPTION 'REFERENCE: write who answered, and when'; END IF;
  -- A rule the app applies is not switched off without a trace.
  IF m.key IS NOT NULL AND m.status = 'in_force' AND p_status <> 'in_force' AND ref IS NULL THEN RAISE EXCEPTION 'REFERENCE: write who answered, and when'; END IF;
  UPDATE market_rules SET status = p_status, confirmed_ref = ref, confirmed_on = CASE WHEN ref IS NULL THEN NULL ELSE current_date END, checked_on = current_date, updated_at = now(), updated_by = auth.uid() WHERE id = p_id;
  PERFORM siem_log('admin_action', 'medium', NULL, format('Rule %s of %s: %s', m.slug, m.country_code, p_status), jsonb_build_object('rule', p_id, 'country', m.country_code, 'from', m.status, 'to', p_status, 'reference', ref), 'audit', NULL, NULL);
END $$;

-- Proof of booking, to show at a check on the road. The phone number of the
-- passenger only where the law asks for it.
CREATE OR REPLACE FUNCTION public.booking_proof(p_ride uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests%ROWTYPE; d profiles%ROWTYPE; p profiles%ROWTYPE;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND driver_id = auth.uid();
  IF NOT FOUND OR NOT (r.status IN ('accepted', 'arrived', 'in_progress') OR (r.status = 'completed' AND r.completed_at > now() - interval '24 hours')) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO d FROM profiles WHERE id = r.driver_id; SELECT * INTO p FROM profiles WHERE id = r.user_id;
  RETURN jsonb_build_object('reference', upper(left(replace(r.id::text, '-', ''), 10)), 'booked_at', r.created_at, 'pickup_at', coalesce(r.scheduled_time, r.created_at), 'pickup', r.pickup, 'destination', r.destination,
    'passenger', split_part(coalesce(nullif(r.rider_name, ''), p.full_name, ''), ' ', 1),
    'phone', CASE WHEN market_value('booking_proof', d.country_code) IS NOT NULL AND r.status <> 'completed' THEN coalesce(nullif(r.rider_phone, ''), p.phone) END,
    'driver', d.full_name, 'plate', d.vehicle_plate, 'vehicle', d.vehicle_type, 'fare', r.fare + coalesce(r.promo_amount, 0),
    'authorisation', (SELECT document_number FROM provider_documents WHERE provider_id = d.id AND document_type = 'transport_authorization' AND verification_status = 'verified' ORDER BY created_at DESC LIMIT 1));
END $$;

REVOKE ALL ON FUNCTION public.market_value(text, text), public.vehicle_rule_problems(uuid), public.admin_market_rules(text), public.admin_set_market_rule(uuid, text, text), public.booking_proof(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_market_rules(text), public.admin_set_market_rule(uuid, text, text), public.booking_proof(uuid) TO authenticated;

INSERT INTO public.country_driver_rules (country_code, authority_name, authority_city, valid_months, note_en, note_fr) VALUES
('FR', 'Registre des VTC, ministère chargé des transports', 'Paris', 12, 'Three years of licence B (two with accompanied driving). The professional card stays visible on the windscreen.', 'Permis B depuis trois ans (deux en conduite accompagnée). La carte professionnelle reste visible sur le pare-brise.'),
('SN', 'Ministère des Transports terrestres et aériens', 'Dakar', 12, 'The decree on ride apps is not published: this list can change.', 'Le décret sur les VTC n’est pas publié : cette liste peut changer.'),
('GA', 'Ministère des Transports, Gabon', 'Libreville', 12, 'A taxi driver may have to pass an aptitude test.', 'Un chauffeur de taxi peut devoir passer un test d’aptitude.'),
('CG', 'Direction générale des transports terrestres', 'Brazzaville', 12, 'Only Congolese nationals may work as moto-taxi drivers.', 'Seuls les Congolais peuvent exercer le métier de conducteur de taxi-moto.')
ON CONFLICT DO NOTHING;
INSERT INTO public.country_papers (country_code, paper, scope, position, title_en, title_fr, hint_en, hint_fr, number_en, number_fr, expiry, basis) VALUES
('FR','identity_document','base',1,'National ID card or passport','Carte nationale d’identité ou passeport','The side with your photo','Le côté avec votre photo','Number on the card','Numéro de la pièce','no','MboaExpress'),
('FR','driving_licence','base',2,'Driving licence','Permis de conduire','For the category of your vehicle','Pour la catégorie de votre véhicule','Licence number','Numéro du permis','yes','Service-Public: 3 years of licence B'),
('FR','vehicle_registration','base',3,'Vehicle registration (carte grise)','Carte grise','The plate must be readable','La plaque doit être lisible','Number plate','Plaque','no','To confirm'),
('FR','insurance','base',4,'Insurance for passenger transport','Assurance de transport de personnes','It must cover passengers who pay','Elle doit couvrir les passagers payants','Policy number','Numéro de police','yes','Transport Code: professional civil liability'),
('FR','transport_authorization','transport',5,'VTC register certificate (REVTC)','Attestation d’inscription au registre des VTC (REVTC)','In the name of the operator you drive for','Au nom de l’exploitant pour qui vous conduisez','Authorisation number','Numéro de l’autorisation','maybe','Transport Code, article L3122-3'),
('FR','technical_inspection','transport',6,'Technical inspection','Contrôle technique','Valid today','En cours de validité','Certificate number','Numéro du certificat','yes','Service-Public: once a year'),
('FR','psv_licence','transport',7,'VTC professional card','Carte professionnelle VTC','Both sides, valid today','Recto et verso, en cours de validité','Card number','Numéro de la carte','yes','Transport Code; Decree No. 2026-764'),
('FR','medical_certificate','optional',8,'Medical certificate','Avis médical','From an approved doctor, only if asked','D’un médecin agréé, seulement si demandé',NULL,NULL,'maybe','Service-Public'),
('FR','trade_register','business',20,'Trade register','Registre du commerce','The extract with your number','L’extrait avec votre numéro','Registration number','Numéro d’immatriculation','no','Consumer and trade law'),
('FR','tax_card','business',21,'Tax number','Numéro fiscal','From the tax office','Délivré par les impôts','Tax number','Numéro fiscal','no','SIREN'),
('SN','identity_document','base',1,'National ID card or passport','Carte nationale d’identité ou passeport','The side with your photo','Le côté avec votre photo','Number on the card','Numéro de la pièce','no','MboaExpress'),
('SN','driving_licence','base',2,'Driving licence','Permis de conduire','For the category of your vehicle','Pour la catégorie de votre véhicule','Licence number','Numéro du permis','yes','To confirm'),
('SN','vehicle_registration','base',3,'Vehicle registration (carte grise)','Carte grise','The plate must be readable','La plaque doit être lisible','Number plate','Plaque','no','To confirm'),
('SN','insurance','base',4,'Insurance for passenger transport','Assurance de transport de personnes','It must cover passengers who pay','Elle doit couvrir les passagers payants','Policy number','Numéro de police','yes','CIMA Code'),
('SN','transport_authorization','transport',5,'Transport authorisation, if you have one','Autorisation de transport, si vous en avez une','The one of the vehicle or the operator','Celle du véhicule ou de l’exploitant','Authorisation number','Numéro de l’autorisation','maybe','To confirm'),
('SN','technical_inspection','transport',6,'Technical inspection','Contrôle technique','Valid today','En cours de validité','Certificate number','Numéro du certificat','yes','To confirm'),
('SN','police_certificate','transport',7,'Criminal record extract','Extrait de casier judiciaire','Less than 3 months old when you send it','De moins de 3 mois à l’envoi','Reference','Référence','maybe','To confirm'),
('SN','trade_register','business',20,'Trade register','Registre du commerce','The extract with your number','L’extrait avec votre numéro','Registration number','Numéro d’immatriculation','no','OHADA'),
('SN','tax_card','business',21,'Tax number','Numéro fiscal','From the tax office','Délivré par les impôts','Tax number','Numéro fiscal','no','To confirm'),
('GA','identity_document','base',1,'National ID card or passport','Carte nationale d’identité ou passeport','The side with your photo','Le côté avec votre photo','Number on the card','Numéro de la pièce','no','MboaExpress'),
('GA','driving_licence','base',2,'Driving licence','Permis de conduire','For the category of your vehicle','Pour la catégorie de votre véhicule','Licence number','Numéro du permis','yes','To confirm'),
('GA','vehicle_registration','base',3,'Vehicle registration (carte grise)','Carte grise','The plate must be readable','La plaque doit être lisible','Number plate','Plaque','no','To confirm'),
('GA','insurance','base',4,'Insurance for passenger transport','Assurance de transport de personnes','It must cover passengers who pay','Elle doit couvrir les passagers payants','Policy number','Numéro de police','yes','CIMA Code'),
('GA','transport_authorization','transport',5,'Taxi or transport authorisation','Autorisation de taxi ou de transport','The one of the vehicle or the operator','Celle du véhicule ou de l’exploitant','Authorisation number','Numéro de l’autorisation','maybe','To confirm'),
('GA','technical_inspection','transport',6,'Technical inspection','Contrôle technique','Valid today','En cours de validité','Certificate number','Numéro du certificat','yes','To confirm'),
('GA','police_certificate','transport',7,'Criminal record extract','Extrait de casier judiciaire','Less than 3 months old when you send it','De moins de 3 mois à l’envoi','Reference','Référence','maybe','To confirm'),
('GA','trade_register','business',20,'Trade register','Registre du commerce','The extract with your number','L’extrait avec votre numéro','Registration number','Numéro d’immatriculation','no','OHADA'),
('GA','tax_card','business',21,'Tax number','Numéro fiscal','From the tax office','Délivré par les impôts','Tax number','Numéro fiscal','no','To confirm'),
('CG','identity_document','base',1,'National ID card or passport','Carte nationale d’identité ou passeport','The side with your photo','Le côté avec votre photo','Number on the card','Numéro de la pièce','no','MboaExpress'),
('CG','driving_licence','base',2,'Driving licence','Permis de conduire','For the category of your vehicle','Pour la catégorie de votre véhicule','Licence number','Numéro du permis','yes','To confirm'),
('CG','vehicle_registration','base',3,'Vehicle registration (carte grise)','Carte grise','The plate must be readable','La plaque doit être lisible','Number plate','Plaque','no','To confirm'),
('CG','insurance','base',4,'Insurance for passenger transport','Assurance de transport de personnes','It must cover passengers who pay','Elle doit couvrir les passagers payants','Policy number','Numéro de police','yes','CIMA Code'),
('CG','transport_authorization','transport',5,'Transport approval','Agrément de transport','The one of the vehicle or the operator','Celle du véhicule ou de l’exploitant','Authorisation number','Numéro de l’autorisation','maybe','Decree No. 2011-491, to confirm'),
('CG','technical_inspection','transport',6,'Technical inspection','Contrôle technique','Valid today','En cours de validité','Certificate number','Numéro du certificat','yes','To confirm'),
('CG','police_certificate','transport',7,'Criminal record extract','Extrait de casier judiciaire','Less than 3 months old when you send it','De moins de 3 mois à l’envoi','Reference','Référence','maybe','To confirm'),
('CG','trade_register','business',20,'Trade register','Registre du commerce','The extract with your number','L’extrait avec votre numéro','Registration number','Numéro d’immatriculation','no','OHADA'),
('CG','tax_card','business',21,'Tax number','Numéro fiscal','From the tax office','Délivré par les impôts','Tax number','Numéro fiscal','no','To confirm')
ON CONFLICT DO NOTHING;

INSERT INTO public.content_items (kind, countries, role, audience, position, action, title_en, title_fr, body_en, body_fr, status)
SELECT 'faq', ARRAY[x.c], x.r, x.a, x.p, x.act, x.te, x.tf, x.be, x.bf, CASE WHEN coalesce((SELECT value = 'true'::jsonb FROM app_settings WHERE key = 'demo_wallet_topups'), false) THEN 'published' ELSE 'draft' END
FROM (VALUES
('CM','customer','abroad',40,'book','I live in Europe. What can I do with MboaExpress today?','Je vis en Europe. Que puis-je faire avec MboaExpress aujourd’hui ?','Pay a ride for a relative by card, and send a parcel through a partner depot. Wallet top-ups and gifts of credit are not open in Europe yet.','Payer la course d’un proche par carte et envoyer un colis par un dépôt partenaire. Les recharges et les cadeaux de crédit ne sont pas encore ouverts en Europe.'),
('CM','customer','abroad',42,'support','I changed my mind about a purchase. What are my rights in Europe?','J’ai changé d’avis sur un achat. Quels sont mes droits en Europe ?','For many online purchases you have 14 days to change your mind. Use “Withdraw from the contract here” on this page: it is free and you keep a receipt. A ride booked for a set time is usually not covered, but you can cancel it in the app.','Pour beaucoup d’achats en ligne, vous avez 14 jours pour changer d’avis. Utilisez « Renoncer au contrat ici » sur cette page : c’est gratuit et vous gardez un reçu. Une course réservée pour une heure précise n’est en général pas couverte, mais vous pouvez l’annuler dans l’application.'),
('CM','customer','abroad',44,NULL::text,'What are my data rights in Europe?','Quels sont mes droits sur mes données en Europe ?','You can see, correct, download and delete your data in Settings › Privacy, and a person reviews any decision that matters to you. You can also write to the data authority of your country, such as the CNIL in France.','Vous pouvez voir, corriger, télécharger et supprimer vos données dans Paramètres › Confidentialité, et une personne revoit toute décision importante pour vous. Vous pouvez aussi écrire à l’autorité de votre pays, comme la CNIL en France.'),
('CM','driver','all',20,NULL::text,'What do I show at a police check?','Que montrer lors d’un contrôle de police ?','Your papers, and the proof of booking: open the current trip and press “Proof of booking”. It shows when the ride was booked, the pickup and your plate.','Vos papiers et la preuve de réservation : ouvrez la course en cours et touchez « Preuve de réservation ». Elle montre l’heure de la réservation, le départ et votre plaque.'),
('FR','customer','all',10,'support','Can I book a ride in France?','Puis-je réserver une course en France ?','Not yet. From France you can pay a ride for a relative in Cameroon and send a parcel. Rides in France come later, with licensed VTC drivers only.','Pas encore. Depuis la France, vous pouvez payer la course d’un proche au Cameroun et envoyer un colis. Les courses en France viendront plus tard, avec des chauffeurs VTC en règle seulement.'),
('FR','customer','all',20,NULL::text,'Why will I not see the cars around me in France?','Pourquoi ne verrai-je pas les voitures autour de moi en France ?','French law forbids showing free cars nearby before a booking. You will see your driver on the map as soon as your ride is booked.','La loi française interdit de montrer les voitures libres autour de vous avant une réservation. Vous verrez votre chauffeur sur la carte dès que votre course est réservée.'),
('FR','driver','all',10,NULL::text,'What do I need to drive in France?','Que faut-il pour conduire en France ?','A VTC professional card (by exam), the VTC register certificate, professional insurance, a yearly technical inspection, and a car under 7 years old unless it is hybrid or electric.','La carte professionnelle VTC (par examen), l’attestation du registre des VTC, une assurance professionnelle, un contrôle technique annuel et une voiture de moins de 7 ans, sauf hybride ou électrique.'),
('FR','driver','all',20,NULL::text,'Is there a minimum income in France?','Y a-t-il un revenu minimum en France ?','Yes. After the commission, at least 9 € a ride, 1 € a kilometre and 30 € an hour of activity.','Oui. Après commission, au moins 9 € par course, 1 € par kilomètre et 30 € par heure d’activité.'),
('CI','customer','all',20,NULL::text,'Which cars will I get in Côte d’Ivoire?','Quelles voitures aurai-je en Côte d’Ivoire ?','Cars less than 5 years old, with 4 doors and 4 to 9 seats, as the law asks. The app refuses the others.','Des voitures de moins de 5 ans, avec 4 portières et 4 à 9 places, comme la loi le demande. L’application refuse les autres.'),
('CI','driver','all',10,NULL::text,'What do I need to drive in Côte d’Ivoire?','Que faut-il pour conduire en Côte d’Ivoire ?','Seven papers: licence, CACR, insurance, transport authorisation, transport card, technical inspection and road tax. The car must be less than 5 years old.','Sept papiers : permis, CACR, assurance, autorisation de transport, carte de transport, visite technique et vignette. La voiture doit avoir moins de 5 ans.'),
('CI','driver','all',20,NULL::text,'Who pays the patente transport?','Qui paie la patente transport ?','The owner of the vehicle, since 1 March 2026. If you rent the car, it is not automatically yours to pay: ask the owner for proof.','Le propriétaire du véhicule, depuis le 1er mars 2026. Si vous louez la voiture, ce n’est pas forcément à vous de payer : demandez la preuve au propriétaire.'),
('BF','driver','all',10,NULL::text,'What do I need to drive in Burkina Faso?','Que faut-il pour conduire au Burkina Faso ?','Your licence, the registration card, insurance, the transport authorisation card and a valid CCVA inspection. A new moto needs its provisional plate.','Votre permis, la carte grise, l’assurance, la carte d’autorisation de transport et une visite CCVA valide. Une moto neuve doit avoir sa plaque provisoire.'),
('SN','customer','all',10,'support','Can I book a ride in Senegal?','Puis-je réserver une course au Sénégal ?','Not yet. The decree on ride apps is not published. We are preparing our file for the ministry.','Pas encore. Le décret sur les VTC n’est pas publié. Nous préparons notre dossier pour le ministère.'),
('SN','driver','all',10,NULL::text,'Which rules are coming for drivers in Senegal?','Quelles règles arrivent pour les chauffeurs au Sénégal ?','They are not final. The unpublished decree asked for ages 25 to 60, 5 years of licence and a car under 10 years old. The draft tax code plans to keep 1% of each ride.','Elles ne sont pas définitives. Le décret non publié demandait 25 à 60 ans, 5 ans de permis et une voiture de moins de 10 ans. Le projet de code des impôts prévoit une retenue de 1 % par course.'),
('GA','customer','all',10,'support','Can I book a ride in Gabon?','Puis-je réserver une course au Gabon ?','Not yet. No text governs ride apps for now, so we are asking the ministry first.','Pas encore. Aucun texte n’encadre les applications pour le moment : nous demandons d’abord au ministère.'),
('GA','driver','all',10,NULL::text,'What do I need to drive in Gabon?','Que faut-il pour conduire au Gabon ?','Your licence, registration card, insurance, inspection and transport authorisation. An aptitude test may also be asked. The ministry still has to confirm this list.','Votre permis, la carte grise, l’assurance, la visite technique et l’autorisation de transport. Un test d’aptitude peut aussi être demandé. Le ministère doit encore confirmer cette liste.'),
('CG','customer','all',10,'support','Can I book a ride in Congo?','Puis-je réserver une course au Congo ?','Not yet. We are asking the ministry which approval an app needs.','Pas encore. Nous demandons au ministère quel agrément il faut à une application.'),
('CG','customer','all',20,NULL::text,'What are the rules on a moto-taxi in Congo?','Quelles sont les règles en taxi-moto au Congo ?','One passenger only, sitting astride and not side-saddle. Wear the helmet.','Un seul passager, assis à califourchon et non en amazone. Portez le casque.'),
('CG','driver','all',10,NULL::text,'Who can drive a moto-taxi in Congo?','Qui peut conduire un taxi-moto au Congo ?','Only Congolese nationals, with one passenger at a time.','Seulement les Congolais, avec un seul passager à la fois.'),
('GD','customer','all',30,'support','Can I book a taxi in Grenada?','Puis-je réserver un taxi à la Grenade ?','Not yet. We are waiting for the answer of the Grenada Transport Commission. Only vehicles licensed as taxis will be accepted.','Pas encore. Nous attendons la réponse de la Grenada Transport Commission. Seuls les véhicules avec une licence de taxi seront acceptés.'),
('GD','driver','all',10,NULL::text,'What do I need to drive in Grenada?','Que faut-il pour conduire à la Grenade ?','A class C licence, a vehicle licensed as a taxi or omnibus, insurance for paying passengers, the yearly inspection and a police certificate.','Un permis de classe C, un véhicule avec licence de taxi ou d’omnibus, une assurance pour passagers payants, le contrôle annuel et un extrait de casier.'),
('BB','customer','all',20,'support','Can I book a taxi in Barbados?','Puis-je réserver un taxi à la Barbade ?','Not yet. When it opens, you will ride in licensed taxis only, at the official fares of the Transport Authority.','Pas encore. À l’ouverture, vous voyagerez seulement dans des taxis agréés, aux tarifs officiels de la Transport Authority.'),
('BB','driver','all',10,NULL::text,'Can I drive with my private car in Barbados?','Puis-je conduire avec ma voiture privée à la Barbade ?','No. Only licensed taxis may carry passengers through an app. You also need the yearly licence and badge.','Non. Seuls les taxis agréés peuvent transporter des passagers par application. Il faut aussi le permis et le badge annuels.')
) x(c, r, a, p, act, te, tf, be, bf)
WHERE NOT EXISTS (SELECT 1 FROM public.content_items i WHERE i.title_en = x.te AND x.c = ANY (i.countries));
