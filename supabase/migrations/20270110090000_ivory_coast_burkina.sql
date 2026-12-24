-- Burkina Faso joins the list of countries; papers for Côte d'Ivoire and Burkina Faso.
ALTER TABLE public.country_papers DROP CONSTRAINT IF EXISTS country_papers_paper_check;
ALTER TABLE public.country_papers ADD CONSTRAINT country_papers_paper_check CHECK (paper IN ('identity_document', 'driving_licence', 'vehicle_registration', 'insurance', 'transport_authorization', 'transport_card', 'road_tax', 'psv_licence', 'technical_inspection', 'police_certificate', 'medical_certificate', 'trade_register', 'tax_card', 'business_licence'));

INSERT INTO public.countries (code, name, dial_code, currency_code, currency_symbol, currency_locale, primary_language, languages, flag_emoji,
  timezone, cities, launch_status, is_active, is_default, payment_methods, emergency, regulator, data_law, data_authority, data_transfer_rule, rollout_wave, launch_notes)
VALUES ('BF', 'Burkina Faso', '+226', 'XOF', 'FCFA', 'fr-FR', 'fr', '{fr}', '🇧🇫', 'Africa/Ouagadougou', '{}', 'planned', false, false, '{Cash}',
  '[{"label":"Police","number":"17"},{"label":"Gendarmerie","number":"16"},{"label":"Fire brigade","number":"18"}]',
  'Ministry of Territorial Administration and Mobility, DGTTM', 'Law No. 037-2026/ALP on personal data', 'ARCOD (the CIL until ARCOD is installed)',
  'Sensitive data must stay in the country; transfers abroad reported as forbidden: check with the authority before hosting anything', 3,
  'No published rule for app rides found. Security: several governments advise against travel; check each city before opening.')
ON CONFLICT (code) DO NOTHING;
UPDATE public.countries SET regulator = 'Ministry of Transport (approval of ride platforms, decree No. 2021-860)',
  data_transfer_rule = 'Prior declaration to ARTCI; transfers abroad need its authorisation. Ride platforms need a data centre and its copy in Côte d''Ivoire (decree No. 2021-860, article 38)'
  WHERE code = 'CI' AND data_authority_decision IS NULL;
INSERT INTO public.country_cities (country_code, name, region, latitude, longitude, wave, status) VALUES
  ('BF', 'Ouagadougou', 'Kadiogo', 12.3714, -1.5197, 1, 'planned'), ('BF', 'Bobo-Dioulasso', 'Houet', 11.1771, -4.2979, 2, 'planned')
ON CONFLICT DO NOTHING;
INSERT INTO public.country_launch_tasks (country_code, area, title, sort)
SELECT t.code, t.area, t.title, t.sort FROM (VALUES
  ('CI', 'legal', 'Create or join an Ivorian company with at least 25% of its capital held by nationals (decree 2021-860, article 8)', 21),
  ('CI', 'legal', 'Request the approval for ride platforms and plan its fee of 20,000,000 FCFA (articles 7 and 16)', 22),
  ('CI', 'technology', 'Host the database and its copy in Côte d''Ivoire (article 38)', 40),
  ('CI', 'operations', 'Papers asked from drivers confirmed by the ministry', 26),
  ('BF', 'legal', 'Ask the DGTTM which licence an app for taxis and moto-taxis needs', 21),
  ('BF', 'legal', 'Comply with Law No. 037-2026/ALP and file with the CIL, then ARCOD', 31),
  ('BF', 'technology', 'Find a host in Burkina Faso: data may have to stay in the country', 40),
  ('BF', 'safety', 'Security check of each city and of the roads before opening', 26),
  ('BF', 'operations', 'Papers asked from drivers confirmed by the DGTTM', 26)
) t(code, area, title, sort) WHERE NOT EXISTS (SELECT 1 FROM public.country_launch_tasks x WHERE x.country_code = t.code AND x.title = t.title);

INSERT INTO public.country_driver_rules (country_code, authority_name, authority_city, valid_months, note_en, note_fr) VALUES
 ('CI', 'Ministère des Transports, Côte d’Ivoire', 'Abidjan', 12, 'A car with driver (VTC) must be less than 5 years old, with 4 to 9 seats and 4 doors (decree 2021-860, article 24).', 'Un VTC doit avoir moins de 5 ans, 4 à 9 places et 4 portières (décret 2021-860, article 24).'),
 ('BF', 'Direction Générale des Transports Terrestres et Maritimes (DGTTM)', 'Ouagadougou', 12, 'More than 8 passengers need a category D licence.', 'Au-delà de 8 passagers, il faut un permis de catégorie D.')
ON CONFLICT DO NOTHING;
INSERT INTO public.country_papers (country_code, paper, scope, position, title_en, title_fr, hint_en, hint_fr, number_en, number_fr, expiry, basis) VALUES
 ('CI', 'identity_document', 'base', 1, 'National ID card or passport', 'Carte nationale d’identité ou passeport', 'The side with your photo', 'Le côté avec votre photo', 'Number on the card', 'Numéro de la pièce', 'no', 'MboaExpress'),
 ('CI', 'driving_licence', 'base', 2, 'Driving licence', 'Permis de conduire', 'For the category of your vehicle', 'Pour la catégorie de votre véhicule', 'Licence number', 'Numéro du permis', 'yes', 'Décret 2021-860, article 6'),
 ('CI', 'vehicle_registration', 'base', 3, 'Vehicle registration (carte grise)', 'Carte grise', 'The plate must be readable', 'La plaque doit être lisible', 'Number plate', 'Plaque', 'no', 'MboaExpress'),
 ('CI', 'insurance', 'base', 4, 'Insurance for passenger transport', 'Assurance de transport de personnes', 'It must cover the vehicle, the people and the luggage', 'Elle doit couvrir le véhicule, les personnes et les bagages', 'Policy number', 'Numéro de police', 'yes', 'Décret 2021-860, article 6'),
 ('CI', 'psv_licence', 'transport', 5, 'CACR of the driver', 'CACR du conducteur', 'Road driving aptitude certificate, with a refresher every two years', 'Certificat d’aptitude à la conduite routière, avec un recyclage tous les deux ans', 'Certificate number', 'Numéro du certificat', 'maybe', 'Décret 2021-860, articles 6 et 31 à 33'),
 ('CI', 'transport_authorization', 'transport', 6, 'Transport authorisation', 'Autorisation de transport', 'For the activity you carry out', 'Pour l’activité exercée', 'Authorisation number', 'Numéro de l’autorisation', 'maybe', 'Décret 2021-860, article 6'),
 ('CI', 'transport_card', 'transport', 7, 'Transport card of the vehicle', 'Carte de transport du véhicule', 'One card for each vehicle', 'Une carte par véhicule', 'Card number', 'Numéro de la carte', 'maybe', 'Décret 2021-860, article 6'),
 ('CI', 'technical_inspection', 'transport', 8, 'Technical inspection', 'Visite technique', 'Valid today', 'En cours de validité', 'Certificate number', 'Numéro du certificat', 'yes', 'Décret 2021-860, articles 6 et 28'),
 ('CI', 'road_tax', 'transport', 9, 'Road tax sticker (vignette)', 'Vignette', 'For the current year', 'De l’année en cours', NULL, NULL, 'yes', 'Décret 2021-860, article 6'),
 ('CI', 'police_certificate', 'transport', 10, 'Criminal record extract', 'Extrait de casier judiciaire', 'Less than 3 months old when you send it', 'De moins de 3 mois à l’envoi', 'Reference', 'Référence', 'maybe', 'Décret 2021-860, article 3 : certaines condamnations interdisent la profession'),
 ('CI', 'trade_register', 'business', 20, 'Trade register (RCCM)', 'Registre du commerce (RCCM)', 'The extract with your number', 'L’extrait avec votre numéro', 'RCCM number', 'Numéro RCCM', 'no', 'OHADA'),
 ('CI', 'tax_card', 'business', 21, 'Tax declaration of existence (DFE)', 'Déclaration fiscale d’existence (DFE)', 'With your taxpayer number', 'Avec votre numéro de compte contribuable', 'Taxpayer number', 'Numéro de compte contribuable', 'no', 'À confirmer'),
 ('BF', 'identity_document', 'base', 1, 'National ID card or passport', 'Carte nationale d’identité ou passeport', 'The side with your photo', 'Le côté avec votre photo', 'Number on the card', 'Numéro de la pièce', 'no', 'MboaExpress'),
 ('BF', 'driving_licence', 'base', 2, 'Driving licence', 'Permis de conduire', 'For the category of your vehicle', 'Pour la catégorie de votre véhicule', 'Licence number', 'Numéro du permis', 'yes', 'Loi sur les permis de conduire'),
 ('BF', 'vehicle_registration', 'base', 3, 'Vehicle registration (carte grise)', 'Carte grise', 'The plate must be readable', 'La plaque doit être lisible', 'Number plate', 'Plaque', 'no', 'Décret 2014-683'),
 ('BF', 'insurance', 'base', 4, 'Insurance certificate', 'Attestation d’assurance', 'It must cover passengers who pay', 'Elle doit couvrir les passagers payants', 'Policy number', 'Numéro de police', 'yes', 'Code CIMA'),
 ('BF', 'transport_card', 'transport', 5, 'Transport authorisation card', 'Carte d’autorisation de transport', 'One card for each vehicle', 'Une carte par véhicule', 'Card number', 'Numéro de la carte', 'yes', 'Décret 2014-683'),
 ('BF', 'technical_inspection', 'transport', 6, 'Technical inspection (CCVA)', 'Visite technique (CCVA)', 'Valid today', 'En cours de validité', 'Certificate number', 'Numéro du certificat', 'yes', 'Arrêté interministériel du 9 janvier 2019'),
 ('BF', 'police_certificate', 'transport', 7, 'Criminal record extract', 'Extrait de casier judiciaire', 'Less than 3 months old when you send it', 'De moins de 3 mois à l’envoi', 'Reference', 'Référence', 'maybe', 'MboaExpress'),
 ('BF', 'trade_register', 'business', 20, 'Trade register (RCCM)', 'Registre du commerce (RCCM)', 'The extract with your number', 'L’extrait avec votre numéro', 'RCCM number', 'Numéro RCCM', 'no', 'OHADA'),
 ('BF', 'tax_card', 'business', 21, 'Tax number (IFU)', 'Identifiant financier unique (IFU)', 'From the tax office', 'Délivré par les impôts', 'IFU', 'IFU', 'no', 'À confirmer')
ON CONFLICT DO NOTHING;
INSERT INTO public.content_items (kind, countries, audience, role, position, action, title_en, title_fr, body_en, body_fr, status)
SELECT x.kind, '{BF}'::text[], 'all', 'customer', 10, x.action, x.te, x.tf, x.be, x.bf, CASE WHEN coalesce((SELECT value = 'true'::jsonb FROM app_settings WHERE key = 'demo_wallet_topups'), false) THEN 'published' ELSE 'draft' END
FROM (VALUES ('card', 'support', 'Burkina Faso is being prepared', 'Le Burkina Faso se prépare', 'Rides are not open here yet. Tell us what you need first.', 'Les courses ne sont pas encore ouvertes ici. Dites-nous ce qu’il vous faut d’abord.'),
  ('faq', NULL, 'Can I book a ride in Burkina Faso?', 'Puis-je réserver une course au Burkina Faso ?', 'Not yet. We are asking the authorities which rules apply to ride apps.', 'Pas encore. Nous demandons aux autorités quelles règles s’appliquent aux applications de transport.')) x(kind, action, te, tf, be, bf)
WHERE NOT EXISTS (SELECT 1 FROM public.content_items WHERE 'BF' = ANY (countries));

CREATE OR REPLACE FUNCTION public.save_my_document(p_type text, p_path text, p_number text DEFAULT NULL::text, p_expiry date DEFAULT NULL::date)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE me profiles%ROWTYPE; x uuid;
BEGIN
  SELECT * INTO me FROM profiles WHERE id = auth.uid();
  IF me.id IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF p_type NOT IN ('identity_document', 'driving_licence', 'vehicle_registration', 'insurance', 'transport_authorization', 'blue_card', 'technical_inspection', 'capacity_certificate', 'psv_licence', 'transport_card', 'road_tax', 'police_certificate', 'medical_certificate', 'trade_register', 'tax_card', 'business_licence') THEN RAISE EXCEPTION 'INVALID_TYPE'; END IF;
  IF vehicle_locked(me.id) AND NOT driver_paper_open(me.id, p_type) THEN RAISE EXCEPTION 'LOCKED: your file is under review or approved, ask for a change on the Verification page'; END IF;
  IF p_path !~ ('^' || me.id::text || '/papers/[A-Za-z0-9._-]+$') OR NOT EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'driver-documents' AND name = p_path) THEN RAISE EXCEPTION 'FILE: the file did not arrive, please send it again'; END IF;
  IF coalesce((SELECT expiry FROM country_papers WHERE country_code = me.country_code AND paper = p_type), CASE WHEN p_type IN ('driving_licence', 'insurance', 'transport_authorization', 'technical_inspection') THEN 'yes' END) = 'yes' AND p_expiry IS NULL THEN RAISE EXCEPTION 'EXPIRY: write the expiry date'; END IF;
  IF p_expiry IS NOT NULL AND p_expiry < current_date THEN RAISE EXCEPTION 'EXPIRED: this document has expired, send a valid one'; END IF;
  -- One waiting copy of each document.
  SELECT id INTO x FROM provider_documents WHERE provider_id = me.id AND document_type = p_type AND verification_status IN ('pending', 'rejected') ORDER BY created_at DESC LIMIT 1;
  IF x IS NOT NULL THEN
    UPDATE provider_documents SET document_file_path = p_path, document_number = coalesce(left(nullif(btrim(p_number), ''), 60), document_number), expiry_date = coalesce(p_expiry, expiry_date),
      verification_status = 'pending', rejection_reason = NULL, created_at = now() WHERE id = x;
  ELSE
    INSERT INTO provider_documents (provider_id, document_type, document_file_path, document_number, expiry_date) VALUES (me.id, p_type, p_path, left(nullif(btrim(p_number), ''), 60), p_expiry);
  END IF;
END $function$;
