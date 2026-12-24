-- Papers asked from drivers, country by country, with the rule behind each one.
-- Cameroon keeps its list (app_settings 'verification'). A country without a
-- list asks for the four basic papers only and cannot send files yet.
CREATE TABLE IF NOT EXISTS public.country_driver_rules (
  country_code text PRIMARY KEY REFERENCES public.countries(code) ON DELETE CASCADE,
  authority_name text NOT NULL,
  authority_city text NOT NULL DEFAULT '',
  valid_months int NOT NULL DEFAULT 12 CHECK (valid_months BETWEEN 1 AND 60),
  note_en text, note_fr text,
  confirmed_on date,          -- the authority or a local lawyer checked the list
  confirmed_by text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  CHECK ((confirmed_on IS NULL) = (confirmed_by IS NULL))
);
CREATE TABLE IF NOT EXISTS public.country_papers (
  country_code text NOT NULL REFERENCES public.country_driver_rules(country_code) ON DELETE CASCADE,
  paper text NOT NULL CHECK (paper IN ('identity_document', 'driving_licence', 'vehicle_registration', 'insurance', 'transport_authorization', 'psv_licence', 'technical_inspection', 'police_certificate', 'medical_certificate', 'trade_register', 'tax_card', 'business_licence')),
  scope text NOT NULL CHECK (scope IN ('base', 'transport', 'optional', 'business')),
  position int NOT NULL DEFAULT 10,
  title_en text NOT NULL, title_fr text NOT NULL,
  hint_en text NOT NULL DEFAULT '', hint_fr text NOT NULL DEFAULT '',
  number_en text, number_fr text,
  expiry text NOT NULL DEFAULT 'no' CHECK (expiry IN ('no', 'maybe', 'yes')),
  basis text NOT NULL DEFAULT '',
  PRIMARY KEY (country_code, paper)
);
ALTER TABLE public.country_driver_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.country_papers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.country_driver_rules, public.country_papers FROM PUBLIC, anon, authenticated;

INSERT INTO public.country_driver_rules (country_code, authority_name, authority_city, valid_months, note_en, note_fr) VALUES
 ('GD', 'Grenada Transport Commission', 'St. George''s', 12, 'Under 25, a licence to carry passengers needs a special test (Road Traffic Act, section 33).', 'Avant 25 ans, le permis pour transporter des passagers demande une épreuve spéciale (Road Traffic Act, article 33).'),
 ('BB', 'Transport Authority of Barbados', 'Bridgetown', 12, 'The licence and the badge to drive a taxi or a bus are renewed every year.', 'Le permis et le badge de conducteur de taxi ou de bus se renouvellent chaque année.')
ON CONFLICT DO NOTHING;
INSERT INTO public.country_papers (country_code, paper, scope, position, title_en, title_fr, hint_en, hint_fr, number_en, number_fr, expiry, basis) VALUES
 ('GD', 'identity_document', 'base', 1, 'National ID card or passport', 'Carte d’identité ou passeport', 'The side with your photo', 'Le côté avec votre photo', 'Number on the card', 'Numéro de la carte', 'no', 'MboaExpress'),
 ('GD', 'driving_licence', 'base', 2, 'Driving licence, class C', 'Permis de conduire, classe C', 'Class C carries up to 17 passengers. C1 for a larger bus.', 'La classe C permet jusqu’à 17 passagers. C1 pour un bus plus grand.', 'Licence number', 'Numéro du permis', 'yes', 'Road Traffic Act, Cap. 289A, sections 33 and 40'),
 ('GD', 'vehicle_registration', 'base', 3, 'Certificate of registration', 'Certificat d’immatriculation', 'The plate must be readable', 'La plaque doit être lisible', 'Number plate', 'Plaque', 'no', 'Road Traffic Act, Cap. 289A, section 6'),
 ('GD', 'insurance', 'base', 4, 'Insurance certificate', 'Attestation d’assurance', 'It must cover passengers who pay', 'Elle doit couvrir les passagers payants', 'Policy number', 'Numéro de police', 'yes', 'Motor Vehicles Insurance (Third Party Risks) Act, Cap. 202'),
 ('GD', 'transport_authorization', 'transport', 5, 'Vehicle licence, as a taxi or omnibus', 'Licence du véhicule, en taxi ou omnibus', 'The yearly licence. A private car licence is not enough.', 'La licence annuelle. Celle d’une voiture privée ne suffit pas.', 'Licence number', 'Numéro de la licence', 'yes', 'Road Traffic Act, Cap. 289A, section 12'),
 ('GD', 'technical_inspection', 'transport', 6, 'Yearly vehicle inspection', 'Contrôle annuel du véhicule', 'Done by the inspector of the police', 'Fait par l’inspecteur de la police', 'Certificate number', 'Numéro du certificat', 'yes', 'Road Traffic Act, Cap. 289A, sections 7 and 18; yearly notice in the Gazette'),
 ('GD', 'police_certificate', 'transport', 7, 'Police certificate of character', 'Extrait de casier judiciaire', 'Less than 6 months old when you send it', 'De moins de 6 mois à l’envoi', 'Reference', 'Référence', 'maybe', 'MboaExpress; some convictions forbid driving passengers (Road Traffic Act, section 62B)'),
 ('GD', 'medical_certificate', 'optional', 8, 'Medical certificate', 'Certificat médical', 'Only if the licensing office asked for one', 'Seulement si le service des permis l’a demandé', NULL, NULL, 'maybe', 'Road Traffic Act, Cap. 289A, section 38'),
 ('GD', 'trade_register', 'business', 20, 'Business registration certificate', 'Certificat d’enregistrement de l’entreprise', 'From CAIPO', 'Délivré par le CAIPO', 'Registration number', 'Numéro d’enregistrement', 'no', 'To confirm'),
 ('GD', 'tax_card', 'business', 21, 'Tax registration', 'Immatriculation fiscale', 'From the Inland Revenue Division', 'Délivrée par l’Inland Revenue Division', 'Tax number', 'Numéro fiscal', 'no', 'To confirm'),
 ('BB', 'identity_document', 'base', 1, 'National ID card or passport', 'Carte d’identité ou passeport', 'The side with your photo', 'Le côté avec votre photo', 'Number on the card', 'Numéro de la carte', 'no', 'MboaExpress'),
 ('BB', 'driving_licence', 'base', 2, 'Driver’s licence', 'Permis de conduire', 'For the class of your vehicle', 'Pour la catégorie de votre véhicule', 'Licence number', 'Numéro du permis', 'yes', 'Road Traffic Act, Cap. 295'),
 ('BB', 'vehicle_registration', 'base', 3, 'Vehicle registration', 'Immatriculation du véhicule', 'The plate must be readable. A taxi plate starts with Z.', 'La plaque doit être lisible. Celle d’un taxi commence par Z.', 'Number plate', 'Plaque', 'no', 'Road Traffic Act, Cap. 295'),
 ('BB', 'insurance', 'base', 4, 'Insurance certificate', 'Attestation d’assurance', 'It must cover passengers who pay', 'Elle doit couvrir les passagers payants', 'Policy number', 'Numéro de police', 'yes', 'Motor Vehicles Insurance (Third-Party Risks) Act'),
 ('BB', 'psv_licence', 'transport', 5, 'Public service vehicle driver’s licence and badge', 'Permis et badge de conducteur de transport public', 'From the Licensing Authority, valid one year', 'Délivrés par la Licensing Authority, valables un an', 'Badge or licence number', 'Numéro du badge ou du permis', 'yes', 'Road Traffic Regulations 1984, regulations 6, 8 and 71 to 74'),
 ('BB', 'transport_authorization', 'transport', 6, 'Transport Authority permit', 'Permis de la Transport Authority', 'The permit of the vehicle: taxi, maxi-taxi, minibus or route taxi', 'Le permis du véhicule : taxi, maxi-taxi, minibus ou route taxi', 'Permit number', 'Numéro du permis', 'maybe', 'Transport Authority Act, Cap. 295A'),
 ('BB', 'technical_inspection', 'transport', 7, 'Inspector’s certificate', 'Certificat de l’inspecteur', 'The latest inspection of the vehicle', 'Le dernier contrôle du véhicule', 'Certificate number', 'Numéro du certificat', 'yes', 'Road Traffic Regulations 1984, regulation 13'),
 ('BB', 'police_certificate', 'transport', 8, 'Police certificate of character', 'Extrait de casier judiciaire', 'Less than 6 months old when you send it', 'De moins de 6 mois à l’envoi', 'Reference', 'Référence', 'maybe', 'Transport Authority, permit application'),
 ('BB', 'medical_certificate', 'optional', 9, 'Medical certificate', 'Certificat médical', 'Only if the Licensing Authority asked for one', 'Seulement si la Licensing Authority l’a demandé', NULL, NULL, 'maybe', 'To confirm'),
 ('BB', 'trade_register', 'business', 20, 'Business registration certificate', 'Certificat d’enregistrement de l’entreprise', 'From CAIPO', 'Délivré par le CAIPO', 'Registration number', 'Numéro d’enregistrement', 'no', 'To confirm'),
 ('BB', 'tax_card', 'business', 21, 'Tax registration', 'Immatriculation fiscale', 'From the Barbados Revenue Authority', 'Délivrée par la Barbados Revenue Authority', 'Tax number', 'Numéro fiscal', 'no', 'To confirm')
ON CONFLICT DO NOTHING;

-- ---- Which papers for this driver --------------------------------------------
CREATE OR REPLACE FUNCTION public.papers_for(p_driver uuid, p_scope text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM country_papers WHERE country_code = c.code) THEN (SELECT coalesce(jsonb_agg(paper ORDER BY position, paper), '[]') FROM country_papers WHERE country_code = c.code AND scope = p_scope)
    WHEN p_scope = 'base' THEN coalesce(verification_setting('required_documents'), '[]')
    WHEN p_scope = 'transport' AND c.code = 'CM' THEN coalesce(verification_setting('transport_documents'), '[]')
    ELSE '[]' END
  FROM (SELECT coalesce((SELECT country_code FROM profiles WHERE id = p_driver), 'CM') AS code) c;
$$;
-- Files are sent only where the list was checked (Cameroon, or confirmed by the team), or in a test project.
CREATE OR REPLACE FUNCTION public.driver_list_ready(p_country text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p_country = 'CM' OR EXISTS (SELECT 1 FROM country_driver_rules WHERE country_code = p_country
    AND (confirmed_on IS NOT NULL OR coalesce((SELECT value = 'true'::jsonb FROM app_settings WHERE key = 'demo_wallet_topups'), false)));
$$;
REVOKE ALL ON FUNCTION public.papers_for(uuid, text), public.driver_list_ready(text) FROM PUBLIC, anon, authenticated;

-- ---- The country of an account --------------------------------------------------
-- It decides papers, terms and tax: never changed directly by the person's app.
CREATE OR REPLACE FUNCTION public.guard_profile_country() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF is_client_request() AND NOT is_admin() THEN
    IF TG_OP = 'INSERT' THEN NEW.country_code := coalesce(home_country() ->> 'code', 'CM');
    ELSIF NEW.country_code IS DISTINCT FROM OLD.country_code THEN RAISE EXCEPTION 'PROTECTED_FIELD: choose the country from your file' USING ERRCODE = '42501'; END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_profile_country ON public.profiles;
CREATE TRIGGER guard_profile_country BEFORE INSERT OR UPDATE OF country_code ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.guard_profile_country();

CREATE OR REPLACE FUNCTION public.set_my_country(p_country text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me profiles%ROWTYPE; cc text := upper(btrim(coalesce(p_country, '')));
BEGIN
  SELECT * INTO me FROM profiles WHERE id = auth.uid() FOR UPDATE;
  IF me.id IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF me.country_code = cc THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM countries WHERE code = cc) OR NOT (bus_country_open(cc) OR cc = home_country() ->> 'code') THEN RAISE EXCEPTION 'COUNTRY: this country is not open yet'; END IF;
  -- A file checked by one country says nothing in another one.
  IF me.role <> 'customer' AND (me.provider_status IN ('approved', 'active', 'under_review') OR vehicle_locked(me.id) OR EXISTS (SELECT 1 FROM owner_files WHERE owner_id = me.id AND status IN ('under_review', 'active', 'approved'))
      OR EXISTS (SELECT 1 FROM vendor_members WHERE user_id = me.id)) THEN
    RAISE EXCEPTION 'LOCKED: your file is under review or approved, write to our team to change the country'; END IF;
  IF me.is_online THEN RAISE EXCEPTION 'LOCKED: go offline first'; END IF;
  UPDATE profiles SET country_code = cc WHERE id = me.id;
  PERFORM siem_log('admin_action', 'low', me.id, format('Country of the account: %s to %s', me.country_code, cc), jsonb_build_object('from', me.country_code, 'to', cc), 'audit');
END $$;
REVOKE ALL ON FUNCTION public.set_my_country(text) FROM PUBLIC, anon; GRANT EXECUTE ON FUNCTION public.set_my_country(text) TO authenticated;
REVOKE ALL ON FUNCTION public.guard_profile_country() FROM PUBLIC, anon, authenticated;

-- ---- The team --------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_driver_papers(p_country text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object('ready', driver_list_ready(upper(p_country)), 'rules', (SELECT to_jsonb(r) - 'updated_by' FROM country_driver_rules r WHERE country_code = upper(p_country)),
    'papers', (SELECT coalesce(jsonb_agg(to_jsonb(x) - 'country_code' ORDER BY x.position, x.paper), '[]') FROM country_papers x WHERE country_code = upper(p_country)));
END $$;
CREATE OR REPLACE FUNCTION public.admin_save_driver_rules(p_country text, p jsonb) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE cc text := upper(p_country); d date := nullif(p ->> 'confirmed_on', '')::date; w text := nullif(btrim(coalesce(p ->> 'confirmed_by', '')), ''); a text := nullif(btrim(coalesce(p ->> 'authority_name', '')), '');
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF cc = 'CM' THEN RAISE EXCEPTION 'CAMEROON: set in Rules & licences'; END IF;
  IF a IS NULL THEN RAISE EXCEPTION 'AUTHORITY: write the name of the authority'; END IF;
  IF (d IS NULL) <> (w IS NULL) THEN RAISE EXCEPTION 'CONFIRMED: write the date and who confirmed the list'; END IF;
  IF d > current_date THEN RAISE EXCEPTION 'CONFIRMED: this date is in the future'; END IF;
  INSERT INTO country_driver_rules (country_code, authority_name, authority_city, valid_months, confirmed_on, confirmed_by, updated_by)
  VALUES (cc, left(a, 160), left(coalesce(p ->> 'authority_city', ''), 80), coalesce((p ->> 'valid_months')::int, 12), d, left(w, 160), auth.uid())
  ON CONFLICT (country_code) DO UPDATE SET authority_name = EXCLUDED.authority_name, authority_city = EXCLUDED.authority_city, valid_months = EXCLUDED.valid_months, confirmed_on = d, confirmed_by = left(w, 160), updated_at = now(), updated_by = auth.uid();
  PERFORM siem_log('admin_action', 'medium', auth.uid(), format('Driver papers of %s: %s', cc, CASE WHEN d IS NULL THEN 'to confirm' ELSE 'confirmed by ' || left(w, 160) END), jsonb_build_object('country', cc), 'audit');
END $$;
-- p with "scope" null takes the paper off the list. Any change asks for a new confirmation.
CREATE OR REPLACE FUNCTION public.admin_save_paper(p_country text, p jsonb) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE cc text := upper(p_country); k text := p ->> 'paper'; t_en text := nullif(btrim(coalesce(p ->> 'title_en', '')), ''); t_fr text := nullif(btrim(coalesce(p ->> 'title_fr', '')), '');
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM country_driver_rules WHERE country_code = cc) THEN RAISE EXCEPTION 'AUTHORITY: save the authority first'; END IF;
  IF p ->> 'scope' IS NULL THEN
    IF k IN ('identity_document', 'driving_licence', 'vehicle_registration', 'insurance') THEN RAISE EXCEPTION 'BASIC: this paper is needed in every country'; END IF;
    DELETE FROM country_papers WHERE country_code = cc AND paper = k;
  ELSE
    IF t_en IS NULL OR t_fr IS NULL THEN RAISE EXCEPTION 'TITLE: write the name in both languages'; END IF;
    IF (k IN ('identity_document', 'driving_licence', 'vehicle_registration', 'insurance')) <> (p ->> 'scope' = 'base') THEN RAISE EXCEPTION 'BASIC: only the four basic papers are asked from everyone'; END IF;
    INSERT INTO country_papers (country_code, paper, scope, position, title_en, title_fr, hint_en, hint_fr, number_en, number_fr, expiry, basis)
    VALUES (cc, k, p ->> 'scope', coalesce((p ->> 'position')::int, 10), left(t_en, 90), left(t_fr, 90), left(coalesce(p ->> 'hint_en', ''), 160), left(coalesce(p ->> 'hint_fr', ''), 160), nullif(p ->> 'number_en', ''), nullif(p ->> 'number_fr', ''), coalesce(p ->> 'expiry', 'no'), left(coalesce(p ->> 'basis', ''), 240))
    ON CONFLICT (country_code, paper) DO UPDATE SET scope = EXCLUDED.scope, position = EXCLUDED.position, title_en = EXCLUDED.title_en, title_fr = EXCLUDED.title_fr, hint_en = EXCLUDED.hint_en, hint_fr = EXCLUDED.hint_fr,
      number_en = EXCLUDED.number_en, number_fr = EXCLUDED.number_fr, expiry = EXCLUDED.expiry, basis = EXCLUDED.basis;
  END IF;
  UPDATE country_driver_rules SET confirmed_on = NULL, confirmed_by = NULL, updated_at = now(), updated_by = auth.uid() WHERE country_code = cc;
  PERFORM siem_log('admin_action', 'medium', auth.uid(), format('Driver papers of %s changed: %s', cc, k), jsonb_build_object('country', cc, 'paper', k), 'audit');
END $$;
REVOKE ALL ON FUNCTION public.admin_driver_papers(text), public.admin_save_driver_rules(text, jsonb), public.admin_save_paper(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_driver_papers(text), public.admin_save_driver_rules(text, jsonb), public.admin_save_paper(text, jsonb) TO authenticated;

-- ---- The existing steps follow the country -----------------------------------------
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

CREATE OR REPLACE FUNCTION public.my_start()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE me profiles%ROWTYPE; types text[]; optional text[] := '{}'; items jsonb; ph driver_photos%ROWTYPE; app driver_applications%ROWTYPE; shots int := 0;
BEGIN
  SELECT * INTO me FROM profiles WHERE id = auth.uid();
  IF me.id IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF me.role IN ('customer', 'driver', 'owner') THEN
    -- Private owners share the cost of their own trip: no licence to carry for hire.
    types := ARRAY(SELECT jsonb_array_elements_text(papers_for(me.id, 'base') || CASE WHEN me.role <> 'owner' THEN papers_for(me.id, 'transport') ELSE '[]' END));
    IF me.role <> 'owner' THEN optional := ARRAY(SELECT jsonb_array_elements_text(papers_for(me.id, 'optional'))); END IF;
  ELSIF me.role = 'partner' THEN types := ARRAY['trade_register', 'tax_card', 'identity_document']; optional := ARRAY['business_licence'];
  ELSE types := '{}'; END IF;
  -- The newest copy is shown; "open" = it can be sent although the file is locked.
  SELECT coalesce(jsonb_agg(jsonb_build_object('key', t.k, 'text', CASE WHEN cp.paper IS NOT NULL THEN jsonb_build_object('title', jsonb_build_object('en', cp.title_en, 'fr', cp.title_fr), 'hint', jsonb_build_object('en', cp.hint_en, 'fr', cp.hint_fr),
        'number', CASE WHEN cp.number_en IS NOT NULL THEN jsonb_build_object('en', cp.number_en, 'fr', coalesce(cp.number_fr, cp.number_en)) END, 'expiry', cp.expiry) END, 'optional', t.k = ANY (optional), 'number', d.document_number, 'expiry', d.expiry_date, 'note', d.rejection_reason,
      'open', NOT vehicle_locked(me.id) OR driver_paper_open(me.id, t.k),
      'status', CASE WHEN d.document_file_path IS NULL THEN 'missing' WHEN d.verification_status = 'rejected' THEN 'rejected' WHEN d.verification_status <> 'verified' THEN 'sent'
                     WHEN d.expiry_date < current_date THEN 'expired' ELSE 'approved' END) ORDER BY t.i), '[]')
    INTO items FROM unnest(types || optional) WITH ORDINALITY t(k, i)
    LEFT JOIN country_papers cp ON cp.country_code = me.country_code AND cp.paper = t.k
    LEFT JOIN LATERAL (SELECT * FROM provider_documents x WHERE x.provider_id = me.id AND x.document_type = t.k ORDER BY (x.document_file_path IS NOT NULL) DESC, x.created_at DESC LIMIT 1) d ON true;
  SELECT * INTO ph FROM driver_photos WHERE driver_id = me.id;
  SELECT * INTO app FROM driver_applications WHERE driver_id = me.id ORDER BY created_at DESC LIMIT 1;
  IF app.id IS NOT NULL THEN SELECT count(DISTINCT photo_type) INTO shots FROM driver_vehicle_photos WHERE application_id = app.id AND photo_type IN ('inside', 'outside_front', 'outside_back', 'outside_side'); END IF;
  RETURN jsonb_build_object('role', me.role, 'country', jsonb_build_object('code', me.country_code, 'ready', driver_list_ready(me.country_code), 'motos', (SELECT has_motos FROM countries WHERE code = me.country_code),
      'authority', coalesce((SELECT authority_name FROM country_driver_rules WHERE country_code = me.country_code), CASE WHEN me.country_code = 'CM' THEN verification_setting('authority_name') #>> '{}' END),
      'note', (SELECT jsonb_build_object('en', note_en, 'fr', note_fr) FROM country_driver_rules WHERE country_code = me.country_code AND note_en IS NOT NULL),
      'choices', (SELECT jsonb_agg(jsonb_build_object('code', code, 'name', name, 'flag', flag_emoji) ORDER BY name) FROM countries WHERE bus_country_open(code) OR code = me.country_code)), 'provider_status', CASE WHEN me.role = 'owner' THEN coalesce((SELECT status FROM owner_files WHERE owner_id = me.id), 'pending') ELSE me.provider_status END, 'locked', vehicle_locked(me.id), 'documents', items,
    'photo', jsonb_build_object('status', CASE WHEN ph.driver_id IS NULL THEN 'missing' WHEN ph.status = 'pending' THEN 'sent' ELSE ph.status END, 'note', ph.note),
    'details', EXISTS (SELECT 1 FROM provider_applications WHERE user_id = me.id AND id_number IS NOT NULL AND licence_number IS NOT NULL)
               AND EXISTS (SELECT 1 FROM safety_trainings WHERE provider_id = me.id AND completed),
    'vehicle', app.id IS NOT NULL AND shots = 4 AND app.background_check_consent AND app.safety_quiz_confirmed AND app.terms_accepted,
    'business', EXISTS (SELECT 1 FROM vendor_members WHERE user_id = me.id),
    'work', CASE WHEN me.role = 'driver' AND me.provider_status IN ('approved', 'active') THEN
      jsonb_build_object('from', verification_setting('transport_from') #>> '{}', 'missing', to_jsonb(driver_papers_missing(me.id)), 'blocked', driver_papers_block(me.id)) END);
END $function$;

CREATE OR REPLACE FUNCTION public.driver_papers_missing(p_driver uuid)
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(array_agg(t.k ORDER BY t.i), '{}') FROM (
    SELECT k, i, true AS needed FROM jsonb_array_elements_text(papers_for(p_driver, 'transport')) WITH ORDINALITY a(k, i)
    UNION ALL SELECT k, 100 + i, false FROM unnest(ARRAY['driving_licence', 'insurance']) WITH ORDINALITY b(k, i)) t
  WHERE NOT EXISTS (SELECT 1 FROM provider_documents d WHERE d.provider_id = p_driver AND d.document_type = t.k AND d.document_file_path IS NOT NULL
                      AND d.verification_status = 'verified' AND (d.expiry_date IS NULL OR d.expiry_date >= current_date))
    AND (t.needed OR EXISTS (SELECT 1 FROM provider_documents d WHERE d.provider_id = p_driver AND d.document_type = t.k AND d.document_file_path IS NOT NULL
                      AND d.verification_status = 'verified' AND d.expiry_date < current_date));
$function$;

CREATE OR REPLACE FUNCTION public.driver_paper_open(p_driver uuid, p_type text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM profiles WHERE id = p_driver AND role = 'driver' AND provider_status IN ('approved', 'active'))
    AND ((papers_for(p_driver, 'transport') || papers_for(p_driver, 'optional')) ? p_type OR p_type IN ('driving_licence', 'insurance'))
    AND NOT EXISTS (SELECT 1 FROM provider_documents WHERE provider_id = p_driver AND document_type = p_type AND document_file_path IS NOT NULL
                      AND verification_status = 'verified' AND (expiry_date IS NULL OR expiry_date > current_date + 30));
$function$;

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
  DELETE FROM border_demand WHERE day < current_date - 400;
  RETURN n;
END $function$;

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
  IF p_type NOT IN ('identity_document', 'driving_licence', 'vehicle_registration', 'insurance', 'transport_authorization', 'blue_card', 'technical_inspection', 'capacity_certificate', 'psv_licence', 'police_certificate', 'medical_certificate', 'trade_register', 'tax_card', 'business_licence') THEN RAISE EXCEPTION 'INVALID_TYPE'; END IF;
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

CREATE OR REPLACE FUNCTION public.record_authority_decision(p_case uuid, p_approved boolean, p_reference text, p_note text DEFAULT NULL::text, p_valid_until date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE c verification_cases; cert text; until date;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO c FROM verification_cases WHERE id = p_case FOR UPDATE;
  IF NOT FOUND OR c.status <> 'in_progress' OR c.current_step <> 'authority_review' THEN RAISE EXCEPTION 'WRONG_STEP'; END IF;
  IF coalesce(length(trim(p_reference)), 0) < 3 THEN RAISE EXCEPTION 'REFERENCE_REQUIRED'; END IF;
  UPDATE verification_cases SET authority_reference = left(trim(p_reference), 80) WHERE id = p_case;

  IF NOT p_approved THEN
    PERFORM set_verification_step(p_case, 'authority_review', 'failed', left(coalesce(nullif(trim(p_note), ''), 'Not approved by the authority.'), 500));
    UPDATE verification_cases SET status = 'rejected', updated_at = now() WHERE id = p_case;
    UPDATE driver_applications SET status = 'rejected', government_verification_status = 'needs_review' WHERE id = c.application_id;
    UPDATE profiles SET provider_status = 'rejected' WHERE id = c.driver_id AND provider_status NOT IN ('active', 'approved');
    INSERT INTO provider_audit_logs (provider_id, actor_id, action, to_status, notes) VALUES (c.driver_id, auth.uid(), 'authority_rejected', 'rejected', p_reference);
    RETURN jsonb_build_object('status', 'rejected');
  END IF;

  until := coalesce(p_valid_until, (now() + make_interval(months => coalesce((SELECT valid_months FROM country_driver_rules WHERE country_code = (SELECT country_code FROM profiles WHERE id = c.driver_id)), (verification_setting('valid_months') #>> '{}')::int, 12)))::date);
  cert := 'MBX-' || to_char(now(), 'YYYY') || '-' || upper(substr(replace(c.id::text, '-', ''), 1, 6));
  PERFORM set_verification_step(p_case, 'authority_review', 'done', 'Approved by ' || coalesce(c.authority_name, 'the authority') || ' (ref. ' || left(trim(p_reference), 80) || ').');
  PERFORM set_verification_step(p_case, 'approved', 'done', 'Certificate ' || cert || ', valid until ' || to_char(until, 'DD/MM/YYYY') || '.');
  UPDATE verification_cases SET status = 'approved', current_step = 'approved', certificate_number = cert, approved_at = now(),
         valid_until = until, change_request = NULL, change_requested_at = NULL, updated_at = now() WHERE id = p_case;
  UPDATE driver_applications SET status = 'approved', government_verification_status = 'verified' WHERE id = c.application_id;
  UPDATE provider_vehicles SET status = 'verified' WHERE provider_id = c.driver_id AND status = 'pending';
  UPDATE provider_documents SET verification_status = 'verified', verified_by = auth.uid(), verified_at = now()
  WHERE provider_id = c.driver_id AND verification_status = 'pending';
  UPDATE provider_applications SET compliance_status = 'active', lifecycle_stage = 'can_go_online', identity_verified = true,
         credentials_verified = true, vehicle_verified = true, insurance_verified = true, authorization_verified = true,
         eligibility_checked = true, admin_reviewed_by = auth.uid(), admin_reviewed_at = now()
  WHERE user_id = c.driver_id;
  UPDATE profiles SET provider_status = 'active', provider_activated_at = coalesce(provider_activated_at, now()),
         provider_quality_tier = CASE WHEN provider_quality_tier = 'pending' THEN 'verified' ELSE provider_quality_tier END,
         vehicle_type = coalesce(nullif(c.dossier #>> '{vehicle,type}', ''), vehicle_type),
         vehicle_plate = coalesce(nullif(c.dossier #>> '{vehicle,plate}', ''), vehicle_plate)
  WHERE id = c.driver_id;
  INSERT INTO provider_audit_logs (provider_id, actor_id, action, to_status, notes) VALUES (c.driver_id, auth.uid(), 'authority_approved', 'active', p_reference);
  PERFORM public.siem_log('admin_action', 'low', c.driver_id, 'Driver activated after authority approval (' || cert || ')',
    jsonb_build_object('case_id', c.id, 'reference', left(trim(p_reference), 80)), 'audit', NULL, NULL);
  RETURN jsonb_build_object('status', 'approved', 'certificate_number', cert, 'valid_until', until);
END $function$;

-- The 1% of Cameroon is for drivers of the country of this app only.
CREATE OR REPLACE FUNCTION public.record_driver_earning()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE rate numeric; tax int; is_cash boolean := coalesce(NEW.payment_method, 'Cash') ILIKE 'cash%';
BEGIN
  IF NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed' AND NEW.driver_id IS NOT NULL THEN
    rate := driver_commission_rate(NEW.driver_id, NEW.service_type);
    tax := CASE WHEN (SELECT country_code FROM profiles WHERE id = NEW.driver_id) = home_country() ->> 'code' THEN driver_tax_on(NEW.fare, NEW.service_type) ELSE 0 END;
    INSERT INTO driver_earnings (driver_id, amount, payment_method, description, ride_id, tax_withheld)
    VALUES (NEW.driver_id,
            round(coalesce(NEW.fare, 0) * (100 - coalesce(rate, 15)) / 100)::integer - tax,
            NEW.payment_method,
            left(NEW.pickup || ' → ' || NEW.destination, 300),
            NEW.id, tax)
    ON CONFLICT (ride_id) WHERE ride_id IS NOT NULL DO NOTHING;
    IF FOUND AND tax > 0 THEN
      INSERT INTO driver_tax (ride_id, driver_id, month, fare, amount, cash)
      VALUES (NEW.id, NEW.driver_id, date_trunc('month', now() AT TIME ZONE 'Africa/Douala')::date, NEW.fare, tax, is_cash) ON CONFLICT DO NOTHING;
    END IF;
    UPDATE profiles SET total_trips = total_trips + 1 WHERE id = NEW.driver_id;
    IF is_cash THEN PERFORM collect_driver_tax(NEW.driver_id); END IF;
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  requested text := lower(coalesce(NEW.raw_user_meta_data->>'role', 'customer'));
  terms text := NEW.raw_user_meta_data->>'accepted_terms_version';
  display_name text := left(trim(COALESCE(
    NULLIF(trim(NEW.raw_user_meta_data->>'full_name'), ''),
    NULLIF(trim(NEW.raw_user_meta_data->>'name'), ''),
    NULLIF(trim(concat_ws(' ', NEW.raw_user_meta_data->>'given_name', NEW.raw_user_meta_data->>'family_name')), ''),
    'New User')), 120);
BEGIN
  INSERT INTO public.profiles (id, full_name, phone, role, country_code)
  VALUES (
    NEW.id,
    display_name,
    COALESCE(NEW.raw_user_meta_data->>'phone', ''),
    CASE WHEN requested IN ('customer', 'driver', 'owner', 'partner') THEN requested ELSE 'customer' END,
    coalesce((SELECT code FROM countries WHERE code = upper(NEW.raw_user_meta_data->>'country') AND bus_country_open(code)), home_country() ->> 'code', 'CM')
  )
  ON CONFLICT (id) DO NOTHING;

  IF coalesce(trim(terms), '') <> '' THEN
    INSERT INTO public.consents (user_id, purpose, version, granted)
    VALUES (NEW.id, 'terms', left(terms, 40), true), (NEW.id, 'privacy_notice', left(terms, 40), true);
  END IF;
  RETURN NEW;
END;
$function$;

