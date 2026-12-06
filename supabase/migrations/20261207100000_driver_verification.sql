-- Driver verification pipeline, vehicle lock and anti self-approval.
--
-- A driver's verification is a case with ordered steps the driver can follow:
--   submitted -> ai_check -> platform_review -> sent_to_authority
--   -> authority_review -> approved
-- * submitted:          the driver submits (submit_verification).
-- * ai_check:           the vehicle-inspect function checks photos and
--                       documents (AI when configured, rules otherwise) and
--                       records the result (record_ai_check, server only).
-- * platform_review:    the MboaExpress compliance team approves or asks for
--                       changes (admin).
-- * sent_to_authority:  the authority-dispatch function packages the dossier
--                       and sends it to the transport authority (email when
--                       configured) right after the team's approval.
-- * authority_review:   waiting for the authority; its decision and reference
--                       number are recorded by the team (there is no public
--                       authority API).
-- * approved:           the driver is activated, the vehicle is verified and
--                       a certificate number is issued.
-- From submission on, the vehicle details and photos are locked (also in the
-- database) unless the team asks for changes. Drivers can never mark their own
-- documents, vehicle or application as verified.

INSERT INTO public.app_settings (key, value) VALUES ('verification', jsonb_build_object(
  'authority_name', 'Délégation Régionale des Transports du Littoral (MINT)',
  'authority_city', 'Douala',
  'required_photos', jsonb_build_array('inside', 'outside_front', 'outside_back', 'outside_side', 'license_document', 'insurance_document'),
  'valid_months', 12))
ON CONFLICT (key) DO NOTHING;

-- Identity and licence details from the onboarding form (were not stored).
ALTER TABLE public.provider_applications
  ADD COLUMN IF NOT EXISTS legal_name text,
  ADD COLUMN IF NOT EXISTS date_of_birth date,
  ADD COLUMN IF NOT EXISTS address text,
  ADD COLUMN IF NOT EXISTS nationality text,
  ADD COLUMN IF NOT EXISTS id_type text,
  ADD COLUMN IF NOT EXISTS id_number text,
  ADD COLUMN IF NOT EXISTS licence_number text,
  ADD COLUMN IF NOT EXISTS licence_category text,
  ADD COLUMN IF NOT EXISTS licence_expiry date,
  ADD COLUMN IF NOT EXISTS transport_authorization text,
  ADD COLUMN IF NOT EXISTS capacity_certificate text;

-- ---------------------------------------------------------------------------
-- Admins can see applications, photos and the uploaded files
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Admins can view driver applications" ON public.driver_applications;
CREATE POLICY "Admins can view driver applications" ON public.driver_applications FOR SELECT TO authenticated USING (public.is_admin());
DROP POLICY IF EXISTS "Admins can view vehicle photos" ON public.driver_vehicle_photos;
CREATE POLICY "Admins can view vehicle photos" ON public.driver_vehicle_photos FOR SELECT TO authenticated USING (public.is_admin());
DROP POLICY IF EXISTS "Admins can view driver documents" ON storage.objects;
CREATE POLICY "Admins can view driver documents" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'driver-documents' AND public.is_admin());

-- ---------------------------------------------------------------------------
-- Cases and steps
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.verification_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  application_id uuid REFERENCES public.driver_applications(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'changes_requested', 'approved', 'rejected')),
  current_step text NOT NULL DEFAULT 'submitted',
  authority_name text,
  authority_reference text,
  dispatch_channel text,
  dossier jsonb NOT NULL DEFAULT '{}'::jsonb,
  ai_report jsonb,
  certificate_number text UNIQUE,
  approved_at timestamptz,
  valid_until date,
  change_request text,
  change_requested_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS verification_cases_driver_idx ON public.verification_cases (driver_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.verification_steps (
  case_id uuid NOT NULL REFERENCES public.verification_cases(id) ON DELETE CASCADE,
  step text NOT NULL CHECK (step IN ('submitted', 'ai_check', 'platform_review', 'sent_to_authority', 'authority_review', 'approved')),
  position int NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'done', 'attention', 'failed')),
  note text,
  started_at timestamptz,
  completed_at timestamptz,
  PRIMARY KEY (case_id, step)
);

ALTER TABLE public.verification_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verification_steps ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Own or admin cases" ON public.verification_cases;
CREATE POLICY "Own or admin cases" ON public.verification_cases FOR SELECT TO authenticated
  USING (driver_id = auth.uid() OR public.is_admin());
DROP POLICY IF EXISTS "Own or admin steps" ON public.verification_steps;
CREATE POLICY "Own or admin steps" ON public.verification_steps FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.verification_cases c WHERE c.id = case_id AND (c.driver_id = auth.uid() OR public.is_admin())));
-- No insert/update/delete policies: changes go through the functions below.

CREATE OR REPLACE FUNCTION public.verification_setting(p_key text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT value -> p_key FROM app_settings WHERE key = 'verification';
$$;

-- Moves a step and keeps current_step in sync. Internal.
CREATE OR REPLACE FUNCTION public.set_verification_step(p_case uuid, p_step text, p_status text, p_note text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE verification_steps
  SET status = p_status,
      note = coalesce(p_note, note),
      started_at = CASE WHEN p_status IN ('in_progress', 'attention') THEN coalesce(started_at, now()) ELSE coalesce(started_at, now()) END,
      completed_at = CASE WHEN p_status IN ('done', 'failed') THEN now() ELSE NULL END
  WHERE case_id = p_case AND step = p_step;
  IF p_status IN ('in_progress', 'attention') THEN
    UPDATE verification_cases SET current_step = p_step, updated_at = now() WHERE id = p_case;
  ELSE
    UPDATE verification_cases SET updated_at = now() WHERE id = p_case;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.set_verification_step(uuid, text, text, text) FROM PUBLIC, anon, authenticated;

-- Locked from submission until the team asks for changes or rejects.
CREATE OR REPLACE FUNCTION public.vehicle_locked(p_driver uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((
    SELECT c.status IN ('in_progress', 'approved')
    FROM verification_cases c WHERE c.driver_id = p_driver
    ORDER BY c.created_at DESC LIMIT 1), false);
$$;
GRANT EXECUTE ON FUNCTION public.vehicle_locked(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- Drivers cannot approve themselves, and cannot edit a locked vehicle
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_driver_application() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT public.is_client_request() OR public.is_admin() THEN RETURN NEW; END IF;
  IF NEW.status NOT IN ('pending_review', 'under_review')
     OR NEW.ai_photo_status NOT IN ('not_started', 'queued')
     OR NEW.government_verification_status NOT IN ('not_started', 'queued') THEN
    IF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status
       OR NEW.ai_photo_status IS DISTINCT FROM OLD.ai_photo_status
       OR NEW.government_verification_status IS DISTINCT FROM OLD.government_verification_status THEN
      RAISE EXCEPTION 'PROTECTED_FIELD: verification results are set by MboaExpress' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND public.vehicle_locked(OLD.driver_id) AND (
       NEW.vehicle_type IS DISTINCT FROM OLD.vehicle_type OR NEW.vehicle_model IS DISTINCT FROM OLD.vehicle_model
    OR NEW.license_plate IS DISTINCT FROM OLD.license_plate OR NEW.license_number IS DISTINCT FROM OLD.license_number
    OR NEW.license_expiry IS DISTINCT FROM OLD.license_expiry OR NEW.insurance_provider IS DISTINCT FROM OLD.insurance_provider) THEN
    RAISE EXCEPTION 'VEHICLE_LOCKED: request a change from your verification page' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_driver_application ON public.driver_applications;
CREATE TRIGGER guard_driver_application BEFORE INSERT OR UPDATE ON public.driver_applications
  FOR EACH ROW EXECUTE FUNCTION public.guard_driver_application();

CREATE OR REPLACE FUNCTION public.guard_vehicle_photo() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE owner uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.driver_id ELSE NEW.driver_id END;
BEGIN
  IF NOT public.is_client_request() OR public.is_admin() THEN RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END; END IF;
  IF public.vehicle_locked(owner) THEN
    RAISE EXCEPTION 'VEHICLE_LOCKED: request a change from your verification page' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  NEW.review_status := 'queued';
  NEW.ai_notes := 'AI photo review queued';
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_vehicle_photo ON public.driver_vehicle_photos;
CREATE TRIGGER guard_vehicle_photo BEFORE INSERT OR UPDATE OR DELETE ON public.driver_vehicle_photos
  FOR EACH ROW EXECUTE FUNCTION public.guard_vehicle_photo();

CREATE OR REPLACE FUNCTION public.guard_provider_records() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NOT public.is_client_request() OR public.is_admin() THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME = 'provider_documents' THEN
    IF NEW.verification_status <> 'pending' AND (TG_OP = 'INSERT' OR NEW.verification_status IS DISTINCT FROM OLD.verification_status) THEN
      RAISE EXCEPTION 'PROTECTED_FIELD: documents are verified by MboaExpress' USING ERRCODE = '42501';
    END IF;
    IF TG_OP = 'INSERT' THEN NEW.verified_by := NULL; NEW.verified_at := NULL; NEW.rejection_reason := NULL;
    ELSE NEW.verified_by := OLD.verified_by; NEW.verified_at := OLD.verified_at; NEW.rejection_reason := OLD.rejection_reason; END IF;
  ELSIF TG_TABLE_NAME = 'provider_vehicles' THEN
    IF NEW.status <> 'pending' AND (TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status) THEN
      RAISE EXCEPTION 'PROTECTED_FIELD: vehicles are verified by MboaExpress' USING ERRCODE = '42501';
    END IF;
    IF TG_OP = 'UPDATE' AND public.vehicle_locked(OLD.provider_id) AND (
         NEW.make, NEW.model, NEW.year, NEW.color, NEW.registration_number, NEW.vin, NEW.vehicle_type, NEW.seat_count)
         IS DISTINCT FROM (OLD.make, OLD.model, OLD.year, OLD.color, OLD.registration_number, OLD.vin, OLD.vehicle_type, OLD.seat_count) THEN
      RAISE EXCEPTION 'VEHICLE_LOCKED: request a change from your verification page' USING ERRCODE = '42501';
    END IF;
  ELSIF TG_TABLE_NAME = 'provider_applications' THEN
    IF (NEW.identity_verified OR NEW.credentials_verified OR NEW.vehicle_verified OR NEW.insurance_verified
        OR NEW.authorization_verified OR NEW.eligibility_checked)
       AND (TG_OP = 'INSERT' OR (NEW.identity_verified, NEW.credentials_verified, NEW.vehicle_verified, NEW.insurance_verified, NEW.authorization_verified, NEW.eligibility_checked)
            IS DISTINCT FROM (OLD.identity_verified, OLD.credentials_verified, OLD.vehicle_verified, OLD.insurance_verified, OLD.authorization_verified, OLD.eligibility_checked)) THEN
      RAISE EXCEPTION 'PROTECTED_FIELD: checks are set by MboaExpress' USING ERRCODE = '42501';
    END IF;
    IF NEW.compliance_status NOT IN ('pending', 'documents_required', 'under_review')
       AND (TG_OP = 'INSERT' OR NEW.compliance_status IS DISTINCT FROM OLD.compliance_status) THEN
      RAISE EXCEPTION 'PROTECTED_FIELD: compliance status is set by MboaExpress' USING ERRCODE = '42501';
    END IF;
    IF NEW.lifecycle_stage IN ('active', 'can_go_online')
       AND (TG_OP = 'INSERT' OR NEW.lifecycle_stage IS DISTINCT FROM OLD.lifecycle_stage) THEN
      RAISE EXCEPTION 'PROTECTED_FIELD: activation is set by MboaExpress' USING ERRCODE = '42501';
    END IF;
    IF TG_OP = 'INSERT' THEN NEW.admin_reviewed_by := NULL; NEW.admin_reviewed_at := NULL; NEW.review_notes := NULL;
    ELSE NEW.admin_reviewed_by := OLD.admin_reviewed_by; NEW.admin_reviewed_at := OLD.admin_reviewed_at; NEW.review_notes := OLD.review_notes; END IF;
  END IF;
  RETURN NEW;
END $$;
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['provider_documents', 'provider_vehicles', 'provider_applications'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS guard_provider_records ON public.%I', t);
    EXECUTE format('CREATE TRIGGER guard_provider_records BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.guard_provider_records()', t);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- Driver: submit, and ask for a change once locked
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_verification()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  me uuid := auth.uid();
  app driver_applications;
  papp provider_applications;
  open_case verification_cases;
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
  IF app.id IS NULL THEN missing := missing || 'vehicle_details'; END IF;
  IF app.id IS NOT NULL AND NOT (app.background_check_consent AND app.safety_quiz_confirmed AND app.terms_accepted) THEN
    missing := missing || 'safety_confirmations';
  END IF;
  IF papp.id IS NULL OR papp.licence_number IS NULL OR papp.id_number IS NULL THEN missing := missing || 'identity_and_licence'; END IF;
  SELECT array_agg(DISTINCT photo_type) INTO have FROM driver_vehicle_photos WHERE driver_id = me AND application_id = app.id;
  FOR req IN SELECT jsonb_array_elements_text(coalesce(verification_setting('required_photos'), '[]'::jsonb)) LOOP
    IF NOT (req = ANY (coalesce(have, '{}'))) THEN missing := missing || ('photo:' || req); END IF;
  END LOOP;
  IF array_length(missing, 1) > 0 THEN RETURN jsonb_build_object('ok', false, 'missing', to_jsonb(missing)); END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object('type', document_type, 'number', document_number, 'expiry', expiry_date, 'status', verification_status)), '[]'::jsonb)
    INTO docs FROM provider_documents WHERE provider_id = me;
  SELECT to_jsonb(v) - 'provider_id' INTO veh FROM provider_vehicles v WHERE provider_id = me ORDER BY created_at DESC LIMIT 1;

  INSERT INTO verification_cases (driver_id, application_id, authority_name, dossier)
  VALUES (me, app.id, verification_setting('authority_name') #>> '{}', jsonb_build_object(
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
END $$;
REVOKE ALL ON FUNCTION public.submit_verification() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_verification() TO authenticated;

CREATE OR REPLACE FUNCTION public.request_vehicle_change(p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c verification_cases;
BEGIN
  IF coalesce(length(trim(p_reason)), 0) < 5 THEN RAISE EXCEPTION 'REASON_REQUIRED'; END IF;
  SELECT * INTO c FROM verification_cases WHERE driver_id = auth.uid() ORDER BY created_at DESC LIMIT 1;
  IF NOT FOUND OR c.status NOT IN ('in_progress', 'approved') THEN RAISE EXCEPTION 'NOT_LOCKED'; END IF;
  UPDATE verification_cases SET change_request = left(trim(p_reason), 500), change_requested_at = now(), updated_at = now() WHERE id = c.id;
  INSERT INTO provider_audit_logs (provider_id, actor_id, action, notes) VALUES (auth.uid(), auth.uid(), 'vehicle_change_requested', left(trim(p_reason), 500));
END $$;
REVOKE ALL ON FUNCTION public.request_vehicle_change(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_vehicle_change(text) TO authenticated;

-- ---------------------------------------------------------------------------
-- AI check (vehicle-inspect function)
-- ---------------------------------------------------------------------------
-- What the function needs: photos to fetch and facts to compare. Owner or admin.
CREATE OR REPLACE FUNCTION public.verification_ai_context(p_case uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE c verification_cases;
BEGIN
  SELECT * INTO c FROM verification_cases WHERE id = p_case;
  IF NOT FOUND OR (c.driver_id IS DISTINCT FROM auth.uid() AND NOT public.is_admin()) THEN
    RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501';
  END IF;
  IF c.status <> 'in_progress' OR c.current_step NOT IN ('ai_check', 'platform_review') THEN RAISE EXCEPTION 'NOT_AT_AI_STEP'; END IF;
  RETURN jsonb_build_object(
    'case_id', c.id,
    'dossier', c.dossier,
    'required', verification_setting('required_photos'),
    'photos', coalesce((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'photo_type', p.photo_type, 'storage_path', p.storage_path) ORDER BY p.created_at DESC)
                        FROM driver_vehicle_photos p WHERE p.driver_id = c.driver_id AND p.application_id = c.application_id), '[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.verification_ai_context(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.verification_ai_context(uuid) TO authenticated;

-- Server only. p_report: { overall: 'pass'|'needs_review', summary, model,
--   photos: [{ id, photo_type, verdict: 'pass'|'needs_review', notes }] }
CREATE OR REPLACE FUNCTION public.record_ai_check(p_case uuid, p_report jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c verification_cases; passed boolean := (p_report ->> 'overall') = 'pass'; ph jsonb;
BEGIN
  SELECT * INTO c FROM verification_cases WHERE id = p_case FOR UPDATE;
  IF NOT FOUND OR c.status <> 'in_progress' THEN RETURN; END IF;
  UPDATE verification_cases SET ai_report = p_report, updated_at = now() WHERE id = p_case;
  FOR ph IN SELECT * FROM jsonb_array_elements(coalesce(p_report -> 'photos', '[]'::jsonb)) LOOP
    UPDATE driver_vehicle_photos
    SET review_status = CASE WHEN ph ->> 'verdict' = 'pass' THEN 'passed' ELSE 'needs_review' END,
        ai_notes = left(coalesce(ph ->> 'notes', ''), 500)
    WHERE id = (ph ->> 'id')::uuid AND driver_id = c.driver_id;
  END LOOP;
  UPDATE driver_applications SET ai_photo_status = CASE WHEN passed THEN 'passed' ELSE 'needs_review' END WHERE id = c.application_id;
  IF c.current_step = 'ai_check' THEN
    PERFORM set_verification_step(p_case, 'ai_check', CASE WHEN passed THEN 'done' ELSE 'attention' END,
      left(coalesce(p_report ->> 'summary', CASE WHEN passed THEN 'All checks passed.' ELSE 'A person will look at some items.' END), 500));
    IF passed THEN
      PERFORM set_verification_step(p_case, 'platform_review', 'in_progress', 'With the MboaExpress compliance team.');
    ELSE
      -- The team reviews either way; flagged items are shown to them.
      UPDATE verification_steps SET status = 'in_progress', started_at = now(), note = 'With the MboaExpress compliance team (AI flagged items to check).'
      WHERE case_id = p_case AND step = 'platform_review';
      UPDATE verification_cases SET current_step = 'platform_review' WHERE id = p_case;
    END IF;
  ELSE
    UPDATE verification_steps SET note = left(coalesce(p_report ->> 'summary', note), 500) WHERE case_id = p_case AND step = 'ai_check';
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.record_ai_check(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_ai_check(uuid, jsonb) TO service_role;

-- ---------------------------------------------------------------------------
-- Compliance team
-- ---------------------------------------------------------------------------
-- Approve (returns the dossier for the authority) or ask for changes.
CREATE OR REPLACE FUNCTION public.admin_review_verification(p_case uuid, p_decision text, p_note text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c verification_cases;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO c FROM verification_cases WHERE id = p_case FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF p_decision = 'approve' THEN
    IF c.status <> 'in_progress' OR c.current_step NOT IN ('ai_check', 'platform_review', 'sent_to_authority') THEN RAISE EXCEPTION 'WRONG_STEP'; END IF;
    IF c.current_step = 'ai_check' THEN PERFORM set_verification_step(p_case, 'ai_check', 'attention', 'Reviewed by the compliance team without an AI result.'); END IF;
    PERFORM set_verification_step(p_case, 'platform_review', 'done', coalesce(nullif(trim(p_note), ''), 'Approved by the MboaExpress compliance team.'));
    PERFORM set_verification_step(p_case, 'sent_to_authority', 'in_progress', 'Preparing the dossier for ' || coalesce(c.authority_name, 'the authority') || '.');
    INSERT INTO provider_audit_logs (provider_id, actor_id, action, notes) VALUES (c.driver_id, auth.uid(), 'verification_platform_approved', p_note);
    RETURN jsonb_build_object('case_id', c.id, 'driver_id', c.driver_id, 'authority_name', c.authority_name, 'dossier', c.dossier,
      'ai_report', c.ai_report,
      'files', coalesce((SELECT jsonb_agg(jsonb_build_object('photo_type', p.photo_type, 'storage_path', p.storage_path))
                         FROM driver_vehicle_photos p WHERE p.driver_id = c.driver_id AND p.application_id = c.application_id), '[]'::jsonb));
  ELSIF p_decision = 'changes' THEN
    IF c.status NOT IN ('in_progress', 'approved') THEN RAISE EXCEPTION 'WRONG_STEP'; END IF;
    IF coalesce(length(trim(p_note)), 0) < 5 THEN RAISE EXCEPTION 'NOTE_REQUIRED'; END IF;
    UPDATE verification_steps SET status = 'failed', completed_at = now(), note = left(trim(p_note), 500)
    WHERE case_id = p_case AND step = CASE WHEN c.status = 'approved' THEN 'approved' ELSE c.current_step END;
    UPDATE verification_cases SET status = 'changes_requested', updated_at = now() WHERE id = p_case;
    UPDATE driver_applications SET status = 'pending_review' WHERE id = c.application_id;
    INSERT INTO provider_audit_logs (provider_id, actor_id, action, notes) VALUES (c.driver_id, auth.uid(), 'verification_changes_requested', p_note);
    RETURN jsonb_build_object('case_id', c.id, 'status', 'changes_requested');
  END IF;
  RAISE EXCEPTION 'INVALID_DECISION';
END $$;
REVOKE ALL ON FUNCTION public.admin_review_verification(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_review_verification(uuid, text, text) TO authenticated;

-- Server only (authority-dispatch): the dossier left (or is ready to send by hand).
CREATE OR REPLACE FUNCTION public.record_authority_dispatch(p_case uuid, p_channel text, p_ok boolean, p_detail text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c verification_cases;
BEGIN
  SELECT * INTO c FROM verification_cases WHERE id = p_case FOR UPDATE;
  IF NOT FOUND OR c.status <> 'in_progress' OR c.current_step <> 'sent_to_authority' THEN RETURN; END IF;
  UPDATE verification_cases SET dispatch_channel = p_channel WHERE id = p_case;
  IF p_ok THEN
    PERFORM set_verification_step(p_case, 'sent_to_authority', 'done', left(p_detail, 500));
    PERFORM set_verification_step(p_case, 'authority_review', 'in_progress', 'Waiting for ' || coalesce(c.authority_name, 'the authority') || '.');
  ELSE
    PERFORM set_verification_step(p_case, 'sent_to_authority', 'attention', left(p_detail, 500));
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.record_authority_dispatch(uuid, text, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_authority_dispatch(uuid, text, boolean, text) TO service_role;

-- The team marks a dossier as delivered by hand (no mail provider configured).
CREATE OR REPLACE FUNCTION public.admin_mark_dossier_sent(p_case uuid, p_note text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c verification_cases;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO c FROM verification_cases WHERE id = p_case FOR UPDATE;
  IF NOT FOUND OR c.status <> 'in_progress' OR c.current_step <> 'sent_to_authority' THEN RAISE EXCEPTION 'WRONG_STEP'; END IF;
  UPDATE verification_cases SET dispatch_channel = 'manual' WHERE id = p_case;
  PERFORM set_verification_step(p_case, 'sent_to_authority', 'done', left(coalesce(nullif(trim(p_note), ''), 'Delivered to the authority by the compliance team.'), 500));
  PERFORM set_verification_step(p_case, 'authority_review', 'in_progress', 'Waiting for ' || coalesce(c.authority_name, 'the authority') || '.');
END $$;
REVOKE ALL ON FUNCTION public.admin_mark_dossier_sent(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mark_dossier_sent(uuid, text) TO authenticated;

-- The authority's decision, with its reference number.
CREATE OR REPLACE FUNCTION public.record_authority_decision(p_case uuid, p_approved boolean, p_reference text, p_note text DEFAULT NULL, p_valid_until date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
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

  until := coalesce(p_valid_until, (now() + make_interval(months => coalesce((verification_setting('valid_months') #>> '{}')::int, 12)))::date);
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
END $$;
REVOKE ALL ON FUNCTION public.record_authority_decision(uuid, boolean, text, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_authority_decision(uuid, boolean, text, text, date) TO authenticated;
