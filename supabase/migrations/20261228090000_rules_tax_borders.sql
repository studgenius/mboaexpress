-- Transport papers every driver must hold, the official taxi fare limits, the
-- tax withheld from drivers, and crossing a border (proof of concept: ride to
-- the border post, cross on foot, ride on with a local partner).
-- Sources and open questions: docs/REGULATION.md. Safe to run twice.

CREATE OR REPLACE FUNCTION pg_temp.patch(p_fn text, p_old text, p_new text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text := (SELECT pg_get_functiondef(oid) FROM pg_proc WHERE proname = p_fn AND pronamespace = 'public'::regnamespace);
BEGIN
  IF position(p_new IN d) > 0 THEN RETURN; END IF;
  IF position(p_old IN d) = 0 THEN RAISE EXCEPTION 'patch: % has changed, "%" not found', p_fn, left(p_old, 60); END IF;
  EXECUTE replace(d, p_old, p_new);
END $$;

-- ===========================================================================
-- 1. Transport papers: licence, blue card, capacity certificate, inspection
-- ===========================================================================
-- New drivers cannot send their file without them. Drivers approved before
-- this rule have until transport_from; after that they cannot go online.
UPDATE app_settings SET value = value || '{"transport_documents": ["transport_authorization", "blue_card", "technical_inspection", "capacity_certificate"], "transport_from": "2027-01-06"}'
 WHERE key = 'verification' AND NOT value ? 'transport_documents';

-- What stops this driver from working: a transport paper that is missing, not
-- approved or out of date, or a driving licence or insurance that has expired.
CREATE OR REPLACE FUNCTION public.driver_papers_missing(p_driver uuid) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(array_agg(t.k ORDER BY t.i), '{}') FROM (
    SELECT k, i, true AS needed FROM jsonb_array_elements_text(coalesce(verification_setting('transport_documents'), '[]')) WITH ORDINALITY a(k, i)
    UNION ALL SELECT k, 100 + i, false FROM unnest(ARRAY['driving_licence', 'insurance']) WITH ORDINALITY b(k, i)) t
  WHERE NOT EXISTS (SELECT 1 FROM provider_documents d WHERE d.provider_id = p_driver AND d.document_type = t.k AND d.document_file_path IS NOT NULL
                      AND d.verification_status = 'verified' AND (d.expiry_date IS NULL OR d.expiry_date >= current_date))
    AND (t.needed OR EXISTS (SELECT 1 FROM provider_documents d WHERE d.provider_id = p_driver AND d.document_type = t.k AND d.document_file_path IS NOT NULL
                      AND d.verification_status = 'verified' AND d.expiry_date < current_date));
$$;

CREATE OR REPLACE FUNCTION public.driver_papers_block(p_driver uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT current_date >= coalesce((verification_setting('transport_from') #>> '{}')::date, 'infinity') AND cardinality(driver_papers_missing(p_driver)) > 0;
$$;

-- An approved driver may send a transport paper that is missing, and renew a
-- paper in its last 30 days, although the rest of the file is locked.
CREATE OR REPLACE FUNCTION public.driver_paper_open(p_driver uuid, p_type text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM profiles WHERE id = p_driver AND role = 'driver' AND provider_status IN ('approved', 'active'))
    AND (coalesce(verification_setting('transport_documents'), '[]') ? p_type OR p_type IN ('driving_licence', 'insurance'))
    AND NOT EXISTS (SELECT 1 FROM provider_documents WHERE provider_id = p_driver AND document_type = p_type AND document_file_path IS NOT NULL
                      AND verification_status = 'verified' AND (expiry_date IS NULL OR expiry_date > current_date + 30));
$$;

-- A checked paper is final: its owner cannot change its date or file, nor
-- delete it. A new copy goes through the check again.
SELECT pg_temp.patch('guard_provider_records', '    IF TG_OP = ''INSERT'' THEN NEW.verified_by := NULL;', $p$    IF TG_OP = 'UPDATE' AND OLD.verification_status = 'verified' AND (NEW.document_type, NEW.document_number, NEW.document_file_path, NEW.expiry_date, NEW.provider_id)
         IS DISTINCT FROM (OLD.document_type, OLD.document_number, OLD.document_file_path, OLD.expiry_date, OLD.provider_id) THEN
      RAISE EXCEPTION 'PROTECTED_FIELD: this document was checked, send a new copy' USING ERRCODE = '42501';
    END IF;
    IF TG_OP = 'INSERT' THEN NEW.verified_by := NULL;$p$);
DROP POLICY IF EXISTS "owner_delete_provider_documents" ON provider_documents;
CREATE POLICY "owner_delete_provider_documents" ON provider_documents FOR DELETE TO authenticated USING (auth.uid() = provider_id AND verification_status <> 'verified');

CREATE OR REPLACE FUNCTION public.guard_driver_online() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.is_online AND NEW.role IN ('driver', 'owner') AND NEW.provider_status NOT IN ('approved', 'active') THEN
    NEW.is_online := false;
  ELSIF NEW.is_online AND NEW.role = 'driver' AND NOT (TG_OP = 'UPDATE' AND OLD.is_online) AND driver_papers_block(NEW.id) THEN
    NEW.is_online := false;
  END IF;
  RETURN NEW;
END $$;

SELECT pg_temp.patch('accept_ride', '  SELECT * INTO r FROM ride_requests WHERE id = p_ride FOR UPDATE;',
$p$  IF p.role = 'driver' AND public.driver_papers_block(p.id) THEN RAISE EXCEPTION 'PAPERS: a transport paper is missing or out of date, open My file' USING ERRCODE = '42501'; END IF;
  SELECT * INTO r FROM ride_requests WHERE id = p_ride FOR UPDATE;$p$);

SELECT pg_temp.patch('submit_verification', $p$coalesce(verification_setting('required_documents'), '[]'::jsonb)) LOOP$p$,
  $p$coalesce(verification_setting('required_documents'), '[]'::jsonb) || coalesce(verification_setting('transport_documents'), '[]'::jsonb)) LOOP$p$);

SELECT pg_temp.patch('save_my_document', $p$'transport_authorization', 'trade_register'$p$, $p$'transport_authorization', 'blue_card', 'technical_inspection', 'capacity_certificate', 'trade_register'$p$);
SELECT pg_temp.patch('save_my_document', 'IF vehicle_locked(me.id) THEN', 'IF vehicle_locked(me.id) AND NOT driver_paper_open(me.id, p_type) THEN');
SELECT pg_temp.patch('save_my_document', $p$IF p_type IN ('driving_licence', 'insurance') AND$p$, $p$IF p_type IN ('driving_licence', 'insurance', 'transport_authorization', 'technical_inspection') AND$p$);

CREATE OR REPLACE FUNCTION public.my_start() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE me profiles%ROWTYPE; types text[]; optional text[] := '{}'; items jsonb; ph driver_photos%ROWTYPE; app driver_applications%ROWTYPE; shots int := 0;
BEGIN
  SELECT * INTO me FROM profiles WHERE id = auth.uid();
  IF me.id IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF me.role IN ('customer', 'driver', 'owner') THEN
    -- Private owners share the cost of their own trip: no licence to carry for hire.
    types := ARRAY(SELECT jsonb_array_elements_text(verification_setting('required_documents') || CASE WHEN me.role <> 'owner' THEN coalesce(verification_setting('transport_documents'), '[]') ELSE '[]' END));
  ELSIF me.role = 'partner' THEN types := ARRAY['trade_register', 'tax_card', 'identity_document']; optional := ARRAY['business_licence'];
  ELSE types := '{}'; END IF;
  -- The newest copy is shown; "open" = it can be sent although the file is locked.
  SELECT coalesce(jsonb_agg(jsonb_build_object('key', t.k, 'optional', t.k = ANY (optional), 'number', d.document_number, 'expiry', d.expiry_date, 'note', d.rejection_reason,
      'open', NOT vehicle_locked(me.id) OR driver_paper_open(me.id, t.k),
      'status', CASE WHEN d.document_file_path IS NULL THEN 'missing' WHEN d.verification_status = 'rejected' THEN 'rejected' WHEN d.verification_status <> 'verified' THEN 'sent'
                     WHEN d.expiry_date < current_date THEN 'expired' ELSE 'approved' END) ORDER BY t.i), '[]')
    INTO items FROM unnest(types || optional) WITH ORDINALITY t(k, i)
    LEFT JOIN LATERAL (SELECT * FROM provider_documents x WHERE x.provider_id = me.id AND x.document_type = t.k ORDER BY (x.document_file_path IS NOT NULL) DESC, x.created_at DESC LIMIT 1) d ON true;
  SELECT * INTO ph FROM driver_photos WHERE driver_id = me.id;
  SELECT * INTO app FROM driver_applications WHERE driver_id = me.id ORDER BY created_at DESC LIMIT 1;
  IF app.id IS NOT NULL THEN SELECT count(DISTINCT photo_type) INTO shots FROM driver_vehicle_photos WHERE application_id = app.id AND photo_type IN ('inside', 'outside_front', 'outside_back', 'outside_side'); END IF;
  RETURN jsonb_build_object('role', me.role, 'provider_status', CASE WHEN me.role = 'owner' THEN coalesce((SELECT status FROM owner_files WHERE owner_id = me.id), 'pending') ELSE me.provider_status END, 'locked', vehicle_locked(me.id), 'documents', items,
    'photo', jsonb_build_object('status', CASE WHEN ph.driver_id IS NULL THEN 'missing' WHEN ph.status = 'pending' THEN 'sent' ELSE ph.status END, 'note', ph.note),
    'details', EXISTS (SELECT 1 FROM provider_applications WHERE user_id = me.id AND id_number IS NOT NULL AND licence_number IS NOT NULL)
               AND EXISTS (SELECT 1 FROM safety_trainings WHERE provider_id = me.id AND completed),
    'vehicle', app.id IS NOT NULL AND shots = 4 AND app.background_check_consent AND app.safety_quiz_confirmed AND app.terms_accepted,
    'business', EXISTS (SELECT 1 FROM vendor_members WHERE user_id = me.id),
    'work', CASE WHEN me.role = 'driver' AND me.provider_status IN ('approved', 'active') THEN
      jsonb_build_object('from', verification_setting('transport_from') #>> '{}', 'missing', to_jsonb(driver_papers_missing(me.id)), 'blocked', driver_papers_block(me.id)) END);
END $$;

-- The team checks a paper sent by an approved driver.
CREATE OR REPLACE FUNCTION public.admin_review_paper(p_id uuid, p_ok boolean, p_note text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d provider_documents%ROWTYPE; en boolean;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF NOT p_ok AND length(btrim(coalesce(p_note, ''))) < 5 THEN RAISE EXCEPTION 'NOTE: tell the driver what to change'; END IF;
  UPDATE provider_documents x SET verification_status = CASE WHEN p_ok THEN 'verified' ELSE 'rejected' END, rejection_reason = CASE WHEN p_ok THEN NULL ELSE left(btrim(p_note), 300) END, verified_by = auth.uid(), verified_at = now()
   WHERE x.id = p_id AND x.verification_status = 'pending' AND x.document_file_path IS NOT NULL
     AND EXISTS (SELECT 1 FROM profiles p WHERE p.id = x.provider_id AND p.role = 'driver' AND p.provider_status IN ('approved', 'active')) RETURNING * INTO d;
  IF d.id IS NULL THEN RAISE EXCEPTION 'NOTHING: this paper is not waiting for a check'; END IF;
  INSERT INTO provider_audit_logs (provider_id, actor_id, action, notes) VALUES (d.provider_id, auth.uid(), CASE WHEN p_ok THEN 'paper_approved' ELSE 'paper_rejected' END, left(d.document_type || coalesce(': ' || p_note, ''), 300));
  SELECT lower(coalesce(language, 'fr')) LIKE 'en%' INTO en FROM profiles WHERE id = d.provider_id;
  PERFORM push_notify(d.provider_id, CASE WHEN p_ok THEN CASE WHEN en THEN 'Paper approved' ELSE 'Document approuvé' END ELSE CASE WHEN en THEN 'A paper needs a change' ELSE 'Un document est à corriger' END END,
    CASE WHEN p_ok THEN CASE WHEN en THEN 'Open My file to see what is left.' ELSE 'Ouvrez Mon dossier pour voir ce qui reste.' END ELSE left(p_note, 160) END, '/?open=start', 'paper', 1440);
END $$;

SELECT pg_temp.patch('admin_people_files', $p$    'without_photo',$p$,
$p$    'papers', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'driver', p.id, 'name', p.full_name, 'plate', p.vehicle_plate, 'type', d.document_type, 'number', d.document_number, 'expiry', d.expiry_date, 'path', d.document_file_path) ORDER BY p.full_name, d.created_at), '[]')
                 FROM provider_documents d JOIN profiles p ON p.id = d.provider_id WHERE p.role = 'driver' AND p.provider_status IN ('approved', 'active') AND d.verification_status = 'pending' AND d.document_file_path IS NOT NULL),
    'without_photo',$p$);

CREATE OR REPLACE FUNCTION public.admin_set_papers_date(p_from date) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF p_from IS NULL OR p_from > current_date + 90 THEN RAISE EXCEPTION 'DATE: choose a date in the next 90 days'; END IF;
  UPDATE app_settings SET value = value || jsonb_build_object('transport_from', p_from) WHERE key = 'verification';
  PERFORM siem_log('admin_action', 'medium', auth.uid(), 'Date for the transport papers set to ' || p_from, jsonb_build_object('from', p_from), 'audit');
END $$;

-- ===========================================================================
-- 2. Licences of MboaExpress itself
-- ===========================================================================
CREATE TABLE IF NOT EXISTS platform_licences (
  kind text PRIMARY KEY CHECK (kind IN ('s10_licence', 'platform_authorisation')),
  number text NOT NULL, authority text NOT NULL, issued_on date NOT NULL, valid_until date NOT NULL,
  recorded_by uuid, updated_at timestamptz NOT NULL DEFAULT now(), CHECK (valid_until > issued_on)
);
ALTER TABLE platform_licences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON platform_licences FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_save_licence(p_kind text, p_number text, p_authority text, p_issued date, p_until date) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF length(btrim(coalesce(p_number, ''))) < 3 OR length(btrim(coalesce(p_authority, ''))) < 3 THEN RAISE EXCEPTION 'DETAILS: write the number and who issued it'; END IF;
  IF p_issued IS NULL OR p_until IS NULL OR p_issued > current_date OR p_until <= p_issued THEN RAISE EXCEPTION 'DATES: check the two dates'; END IF;
  INSERT INTO platform_licences (kind, number, authority, issued_on, valid_until, recorded_by) VALUES (p_kind, left(btrim(p_number), 80), left(btrim(p_authority), 120), p_issued, p_until, auth.uid())
  ON CONFLICT (kind) DO UPDATE SET number = excluded.number, authority = excluded.authority, issued_on = excluded.issued_on, valid_until = excluded.valid_until, recorded_by = excluded.recorded_by, updated_at = now();
  PERFORM siem_log('admin_action', 'medium', auth.uid(), 'Platform licence recorded: ' || p_kind, jsonb_build_object('until', p_until), 'audit');
END $$;

-- ===========================================================================
-- 3. Official taxi fare limits
-- ===========================================================================
-- max_km: the taxi limits are for town trips; longer ones are not capped.
ALTER TABLE fare_caps ADD COLUMN IF NOT EXISTS max_km numeric(6,1);
INSERT INTO fare_caps (country_code, authority, reference, decided_on, valid_from, max_fare_day, max_fare_night, max_km)
SELECT 'CM', 'MINCOMMERCE', 'Arrêté du 26 février 2024, taxi « dépôt »', '2024-02-26', '2024-02-26', 3000, 3500, 30
 WHERE NOT EXISTS (SELECT 1 FROM fare_caps WHERE country_code = 'CM' AND decided_on = '2024-02-26' AND max_fare_day = 3000);

DROP FUNCTION IF EXISTS public.busy_fare(int, text, text, boolean, timestamptz, boolean);
CREATE OR REPLACE FUNCTION public.busy_fare(p_amount int, p_country text, p_service text, p_intercity boolean, p_when timestamptz DEFAULT NULL, p_exempt boolean DEFAULT false, p_km numeric DEFAULT NULL, OUT total int, OUT pct numeric, OUT reason text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE s jsonb := (SELECT value FROM app_settings WHERE key = 'busy_pricing');
  loc timestamp := coalesce(p_when, now()) AT TIME ZONE coalesce((SELECT timezone FROM countries WHERE code = upper(p_country)), 'Africa/Douala');
  cap numeric; top int; h numeric; d numeric := 0; dem record;
BEGIN
  total := p_amount; pct := 0;
  IF coalesce(p_intercity, false) THEN RETURN; END IF;
  SELECT min(c.max_increase_pct), min(CASE WHEN p_service = ANY (c.services) AND (c.max_km IS NULL OR p_km IS NULL OR p_km <= c.max_km) THEN CASE WHEN loc::time >= '22:00' OR loc::time < '05:00' THEN c.max_fare_night ELSE c.max_fare_day END END)
    INTO cap, top FROM fare_caps c
   WHERE c.country_code = upper(p_country) AND c.revoked_at IS NULL AND loc::date >= c.valid_from AND (c.valid_until IS NULL OR loc::date <= c.valid_until);
  -- No official percentage in force: no increase at all.
  IF coalesce((s ->> 'enabled')::boolean, false) AND coalesce(cap, 0) > 0 AND NOT p_exempt AND (s -> 'services') ? p_service THEN
    SELECT coalesce(max((w ->> 'pct')::numeric), 0) INTO h FROM jsonb_array_elements(s -> 'hours') w
     WHERE (w -> 'days') @> to_jsonb(extract(isodow FROM loc)::int) AND loc::time >= (w ->> 'from')::time AND loc::time < (w ->> 'to')::time;
    IF p_when IS NULL AND coalesce((s #>> '{demand,enabled}')::boolean, false) THEN
      SELECT * INTO dem FROM demand_ratio();
      IF dem.waiting >= (s #>> '{demand,min_waiting}')::int THEN
        SELECT coalesce(max((x ->> 'pct')::numeric), 0) INTO d FROM jsonb_array_elements(s #> '{demand,steps}') x WHERE dem.ratio >= (x ->> 'ratio')::numeric;
      END IF;
    END IF;
    pct := least(greatest(h, d), cap);
    reason := CASE WHEN pct > 0 THEN CASE WHEN d > h THEN 'demand' ELSE 'hours' END END;
    -- Rounded down to 25 FCFA, so the ceiling is never passed.
    total := greatest(p_amount, (floor(p_amount * (1 + pct / 100) / 25) * 25)::int);
  END IF;
  IF top IS NOT NULL AND total > top THEN total := top; reason := 'ceiling'; END IF;
  IF total <= p_amount THEN pct := 0; reason := CASE WHEN total < p_amount THEN 'ceiling' END; ELSE pct := round(100.0 * (total - p_amount) / p_amount, 2); END IF;
END $$;
SELECT pg_temp.patch('quote_rides', 'p_is_intercity, p_when, v_paid) b', 'p_is_intercity, p_when, v_paid, p_distance_km) b');
SELECT pg_temp.patch('channel_quote', $p$'CM', sc.service_type, false) b$p$, $p$'CM', sc.service_type, false, p_km => est.distance_km) b$p$);

DROP FUNCTION IF EXISTS public.admin_record_fare_cap(text, text, date, date, date, numeric, int, int, text);
CREATE OR REPLACE FUNCTION public.admin_record_fare_cap(p_authority text, p_reference text, p_decided_on date, p_valid_from date, p_valid_until date DEFAULT NULL, p_max_pct numeric DEFAULT NULL, p_day int DEFAULT NULL, p_night int DEFAULT NULL, p_country text DEFAULT 'CM', p_max_km numeric DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE x uuid;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF length(btrim(coalesce(p_authority, ''))) < 3 OR length(btrim(coalesce(p_reference, ''))) < 3 THEN RAISE EXCEPTION 'DECISION: write the authority and the reference of its decision'; END IF;
  IF p_decided_on IS NULL OR p_decided_on > current_date THEN RAISE EXCEPTION 'DATE: the decision must already be signed'; END IF;
  IF p_max_pct IS NULL AND p_day IS NULL AND p_night IS NULL THEN RAISE EXCEPTION 'LIMIT: write at least one limit'; END IF;
  INSERT INTO fare_caps (country_code, authority, reference, decided_on, valid_from, valid_until, max_increase_pct, max_fare_day, max_fare_night, max_km, recorded_by)
  VALUES (upper(p_country), left(btrim(p_authority), 120), left(btrim(p_reference), 120), p_decided_on, coalesce(p_valid_from, p_decided_on), p_valid_until, p_max_pct, p_day, p_night, p_max_km, auth.uid()) RETURNING id INTO x;
  PERFORM siem_log('admin_action', 'medium', auth.uid(), 'Fare ceiling recorded: ' || left(p_reference, 80), jsonb_build_object('cap', x, 'max_pct', p_max_pct, 'day', p_day, 'night', p_night, 'max_km', p_max_km), 'audit');
  RETURN x;
END $$;

-- ===========================================================================
-- 4. Tax of platform drivers: 5% of 20% of the fare, withheld by MboaExpress.
--    cac: council surcharge in % of the tax (0 as in the example of the DGI
--    circular of 2 March 2026; 10 if the tax office asks for it).
-- ===========================================================================
INSERT INTO app_settings (key, value) VALUES ('driver_tax', '{"enabled": true, "rate": 5, "base": 20, "cac": 0, "law": "CGI art. 56 (2) g, 58, 69 (3)", "pay_day": 15, "not_for": ["delivery"]}') ON CONFLICT (key) DO NOTHING;
ALTER TABLE driver_earnings ADD COLUMN IF NOT EXISTS tax_withheld int NOT NULL DEFAULT 0;
ALTER TABLE trip_receipts ADD COLUMN IF NOT EXISTS tax_withheld int NOT NULL DEFAULT 0;

-- 'due': the driver still holds it (cash ride). 'collected': MboaExpress has it.
CREATE TABLE IF NOT EXISTS driver_tax (
  ride_id uuid PRIMARY KEY REFERENCES ride_requests(id) ON DELETE CASCADE,
  driver_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  month date NOT NULL, fare int NOT NULL, amount int NOT NULL CHECK (amount > 0),
  cash boolean NOT NULL, status text NOT NULL DEFAULT 'due' CHECK (status IN ('due', 'collected')),
  created_at timestamptz NOT NULL DEFAULT now(), collected_at timestamptz
);
CREATE INDEX IF NOT EXISTS driver_tax_month ON driver_tax (month);
CREATE INDEX IF NOT EXISTS driver_tax_due ON driver_tax (driver_id) WHERE status = 'due';
ALTER TABLE driver_tax ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Own tax" ON driver_tax;
CREATE POLICY "Own tax" ON driver_tax FOR SELECT TO authenticated USING (driver_id = auth.uid() OR public.is_admin());
REVOKE ALL ON driver_tax FROM anon, authenticated;
GRANT SELECT ON driver_tax TO authenticated;

CREATE TABLE IF NOT EXISTS tax_remittances (
  month date PRIMARY KEY, amount int NOT NULL CHECK (amount > 0), paid_on date NOT NULL, reference text NOT NULL,
  recorded_by uuid, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE tax_remittances ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON tax_remittances FROM anon, authenticated;

-- The official attestation comes out of the tax office's own system: only its
-- number is kept here, so that the driver can ask for it.
CREATE TABLE IF NOT EXISTS tax_attestations (
  driver_id uuid NOT NULL REFERENCES profiles(id) ON DELETE CASCADE, month date NOT NULL, number text NOT NULL,
  recorded_by uuid, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (driver_id, month)
);
ALTER TABLE tax_attestations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON tax_attestations FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.driver_tax_on(p_fare int, p_service text) RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT CASE WHEN (value ->> 'enabled')::boolean AND NOT (value -> 'not_for') ? lower(coalesce(p_service, 'standard'))
    THEN round(coalesce(p_fare, 0) * (value ->> 'base')::numeric / 100 * (value ->> 'rate')::numeric / 100 * (1 + coalesce((value ->> 'cac')::numeric, 0) / 100))::int ELSE 0 END FROM app_settings WHERE key = 'driver_tax'), 0);
$$;

-- Cash rides: the fare is in the driver's hands, so the tax is taken from the
-- wallet, oldest first, as soon as there is enough in it.
CREATE OR REPLACE FUNCTION public.collect_driver_tax(p_driver uuid) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t driver_tax%ROWTYPE; n int := 0;
BEGIN
  FOR t IN SELECT * FROM driver_tax WHERE driver_id = p_driver AND status = 'due' AND cash ORDER BY created_at FOR UPDATE LOOP
    UPDATE profiles SET wallet_balance = wallet_balance - t.amount WHERE id = p_driver AND wallet_balance >= t.amount;
    EXIT WHEN NOT FOUND;
    UPDATE driver_tax SET status = 'collected', collected_at = now() WHERE ride_id = t.ride_id;
    INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description, ride_id)
    VALUES (p_driver, 'debit', 'Tax', t.amount, 'completed', 'TAX-' || upper(substr(replace(t.ride_id::text, '-', ''), 1, 12)), 'Driver tax on a cash ride, paid to the tax office for you', t.ride_id);
    n := n + t.amount;
  END LOOP;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.record_driver_earning() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE rate numeric; tax int; is_cash boolean := coalesce(NEW.payment_method, 'Cash') ILIKE 'cash%';
BEGIN
  IF NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed' AND NEW.driver_id IS NOT NULL THEN
    rate := driver_commission_rate(NEW.driver_id, NEW.service_type);
    tax := driver_tax_on(NEW.fare, NEW.service_type);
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
END $$;

SELECT pg_temp.patch('settle_driver_trip', '  UPDATE profiles SET wallet_balance = coalesce(wallet_balance, 0) + amt WHERE id = r.driver_id;',
$p$  UPDATE profiles SET wallet_balance = coalesce(wallet_balance, 0) + amt WHERE id = r.driver_id;
  -- The passenger paid MboaExpress: the tax is already on our side.
  UPDATE driver_tax SET status = 'collected', collected_at = now() WHERE ride_id = p_ride AND status = 'due';$p$);
SELECT pg_temp.patch('settle_driver_trip', $p$|| r.payment_method || ')', 300), p_ride);$p$, $p$|| r.payment_method || ')', 300), p_ride);
  PERFORM public.collect_driver_tax(r.driver_id);$p$);

-- The commission is what is left of the fare after the driver AND the tax.
SELECT pg_temp.patch('build_trip_receipt', 'busy int := 0;', 'busy int := 0; tax int := 0;');
SELECT pg_temp.patch('build_trip_receipt', 'SELECT amount INTO earn FROM', 'SELECT amount, tax_withheld INTO earn, tax FROM');
SELECT pg_temp.patch('build_trip_receipt', '(r.fare - earn) / r.fare', '(r.fare - earn - tax) / r.fare');
SELECT pg_temp.patch('build_trip_receipt', 'coalesce(r.fare, 0) - earn, pass', 'coalesce(r.fare, 0) - earn - tax, pass');
SELECT pg_temp.patch('build_trip_receipt', 'busy_amount, loyalty_tier)', 'busy_amount, loyalty_tier, tax_withheld)');
SELECT pg_temp.patch('build_trip_receipt', 'WHERE driver_id = r.driver_id) END)', 'WHERE driver_id = r.driver_id) END, tax)');
SELECT pg_temp.patch('admin_analytics', 'r.fare - coalesce(e.amount, r.fare)', 'r.fare - coalesce(e.amount, r.fare) - coalesce(e.tax_withheld, 0)');
SELECT pg_temp.patch('driver_plan_summary', 'sum(r.fare - e.amount)', 'sum(r.fare - e.amount - e.tax_withheld)');
-- Rides on which the tax was withheld are settled; the rest of the income
-- (errands, parcels, tips, older rides) is shown apart, for the driver to declare.
SELECT pg_temp.patch('driver_finances', $p$'tax_withheld', 0,$p$, $p$'tax_withheld', (SELECT coalesce(sum(tax_withheld), 0) FROM rc),
      'taxed_fares', (SELECT coalesce(sum(fare) FILTER (WHERE tax_withheld > 0), 0) FROM rc),
      'other_ride_net', (SELECT coalesce(sum(driver_earning) FILTER (WHERE tax_withheld = 0), 0) FROM rc),
      'tax_rule', (SELECT value - 'not_for' FROM app_settings WHERE key = 'driver_tax'),
      'tax_months', (SELECT coalesce(jsonb_agg(jsonb_build_object('month', to_char(x.month, 'YYYY-MM'), 'fares', x.fr, 'tax', x.a, 'due', x.d, 'paid_on', m.paid_on, 'reference', m.reference, 'attestation', at.number) ORDER BY x.month), '[]'::jsonb)
                       FROM (SELECT month, sum(fare) fr, sum(amount) a, coalesce(sum(amount) FILTER (WHERE status = 'due'), 0) d FROM driver_tax WHERE driver_id = me AND created_at >= f AND created_at < t + 1 GROUP BY 1) x
                       LEFT JOIN tax_remittances m ON m.month = x.month LEFT JOIN tax_attestations at ON at.month = x.month AND at.driver_id = me),$p$);
SELECT pg_temp.patch('driver_finances', 'sum(driver_earning) ne FROM rc GROUP BY 1', 'sum(driver_earning) ne, sum(tax_withheld) tx FROM rc GROUP BY 1');
SELECT pg_temp.patch('driver_finances', $p$'net', coalesce(mt.ne, 0),$p$, $p$'net', coalesce(mt.ne, 0), 'tax', coalesce(mt.tx, 0),$p$);
SELECT pg_temp.patch('driver_wallet_summary', $p$    'tips_30',$p$, $p$    'tax_due', (SELECT coalesce(sum(amount), 0) FROM driver_tax WHERE driver_id = me AND status = 'due' AND cash),
    'tips_30',$p$);

CREATE OR REPLACE FUNCTION public.admin_record_tax_payment(p_month date, p_amount int, p_paid_on date, p_reference text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m date := date_trunc('month', p_month)::date;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF m >= date_trunc('month', now() AT TIME ZONE 'Africa/Douala')::date THEN RAISE EXCEPTION 'MONTH: this month is not finished yet'; END IF;
  IF coalesce(p_amount, 0) <= 0 OR length(btrim(coalesce(p_reference, ''))) < 3 THEN RAISE EXCEPTION 'DETAILS: write the amount and the number of the tax receipt'; END IF;
  IF p_paid_on IS NULL OR p_paid_on > current_date THEN RAISE EXCEPTION 'DATE: write the day it was paid'; END IF;
  INSERT INTO tax_remittances (month, amount, paid_on, reference, recorded_by) VALUES (m, p_amount, p_paid_on, left(btrim(p_reference), 80), auth.uid())
  ON CONFLICT (month) DO UPDATE SET amount = excluded.amount, paid_on = excluded.paid_on, reference = excluded.reference, recorded_by = excluded.recorded_by, created_at = now();
  PERFORM siem_log('admin_action', 'medium', auth.uid(), 'Driver tax paid for ' || to_char(m, 'YYYY-MM'), jsonb_build_object('amount', p_amount), 'audit');
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_driver_tax(p_enabled boolean, p_rate numeric, p_base numeric, p_cac numeric, p_law text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF p_enabled IS NULL OR p_rate IS NULL OR p_base IS NULL OR p_cac IS NULL OR p_rate NOT BETWEEN 0 AND 40 OR p_base NOT BETWEEN 0 AND 100 OR p_cac NOT BETWEEN 0 AND 25 THEN RAISE EXCEPTION 'RATE: check the percentages'; END IF;
  IF length(btrim(coalesce(p_law, ''))) < 5 THEN RAISE EXCEPTION 'LAW: write the article that sets this rate'; END IF;
  UPDATE app_settings SET value = value || jsonb_build_object('enabled', p_enabled, 'rate', p_rate, 'base', p_base, 'cac', p_cac, 'law', left(btrim(p_law), 160)) WHERE key = 'driver_tax';
  PERFORM siem_log('admin_action', 'high', auth.uid(), 'Driver tax settings changed', jsonb_build_object('enabled', p_enabled, 'rate', p_rate, 'base', p_base, 'cac', p_cac), 'audit');
END $$;

-- The list that goes with the monthly payment: one line per driver.
CREATE OR REPLACE FUNCTION public.admin_tax_rows(p_month date) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  PERFORM siem_log('admin_action', 'medium', auth.uid(), 'Driver tax list opened for ' || to_char(p_month, 'YYYY-MM'), '{}'::jsonb, 'audit');
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('driver', p.id, 'name', p.full_name, 'tax_id', p.tax_id, 'attestation', (SELECT number FROM tax_attestations t WHERE t.driver_id = p.id AND t.month = date_trunc('month', p_month)::date), 'rides', x.n, 'fares', x.f, 'tax', x.a) ORDER BY p.full_name), '[]')
    FROM (SELECT driver_id, count(*) n, sum(fare) f, sum(amount) a FROM driver_tax WHERE month = date_trunc('month', p_month)::date GROUP BY 1) x JOIN profiles p ON p.id = x.driver_id);
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_attestation(p_driver uuid, p_month date, p_number text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE m date := date_trunc('month', p_month)::date;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF length(btrim(coalesce(p_number, ''))) < 3 THEN RAISE EXCEPTION 'NUMBER: write the number of the attestation'; END IF;
  IF NOT EXISTS (SELECT 1 FROM tax_remittances WHERE month = m) OR NOT EXISTS (SELECT 1 FROM driver_tax WHERE driver_id = p_driver AND month = m) THEN RAISE EXCEPTION 'MONTH: record the payment of this month first'; END IF;
  INSERT INTO tax_attestations (driver_id, month, number, recorded_by) VALUES (p_driver, m, left(btrim(p_number), 80), auth.uid())
  ON CONFLICT (driver_id, month) DO UPDATE SET number = excluded.number, recorded_by = excluded.recorded_by, created_at = now();
END $$;

-- ===========================================================================
-- 5. Crossing a border
-- ===========================================================================
-- Outlines of Cameroon and its neighbours (Natural Earth 1:10m, public domain,
-- simplified to about 700 m). Border towns are read from the list of places.
CREATE TABLE IF NOT EXISTS country_outlines (country_code text NOT NULL, part int NOT NULL, area polygon NOT NULL, PRIMARY KEY (country_code, part));
ALTER TABLE country_outlines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON country_outlines FROM anon, authenticated;
INSERT INTO country_outlines (country_code, part, area) VALUES
  ('CF', 1, '((22.861,10.919),(22.863,10.892),(23.006,10.687),(23.109,10.614),(23.291,10.44),(23.645,9.863),(23.674,9.69),(23.669,9.652),(23.606,9.537),(23.62,9.448),(23.646,9.425),(23.622,9.341),(23.632,9.278),(23.549,9.185),(23.474,9.171),(23.458,9.146),(23.436,9.019),(23.451,8.974),(23.478,8.959),(23.506,8.961),(23.543,8.997),(23.56,8.996),(23.567,8.975),(23.554,8.883),(23.482,8.783),(23.49,8.733),(23.505,8.711),(23.541,8.705),(23.596,8.734),(23.657,8.71),(23.721,8.702),(23.769,8.721),(23.803,8.722),(23.867,8.708),(23.922,8.713),(23.962,8.697),(24.01,8.699),(24.114,8.682),(24.218,8.691),(24.236,8.682),(24.211,8.627),(24.25,8.58),(24.193,8.532),(24.137,8.439),(24.122,8.372),(24.153,8.318),(24.207,8.283),(24.303,8.265),(24.332,8.246),(24.431,8.271),(24.464,8.233),(24.513,8.207),(24.615,8.217),(24.8,8.18),(24.832,8.166),(24.918,8.087),(24.93,8.036),(24.951,8.014),(24.953,7.997),(25.059,7.896),(25.09,7.885),(25.173,7.889),(25.217,7.864),(25.239,7.836),(25.27,7.761),(25.267,7.703),(25.279,7.66),(25.275,7.642),(25.253,7.622),(25.186,7.6),(25.165,7.58),(25.19,7.501),(25.25,7.47),(25.285,7.432),(25.316,7.417),(25.336,7.36),(25.36,7.336),(25.481,7.266),(25.517,7.27),(25.592,7.211),(25.673,7.188),(25.697,7.169),(25.724,7.167),(25.75,7.146),(25.786,7.143),(25.801,7.105),(25.878,7.088),(25.889,7.052),(25.96,7.024),(25.97,7.004),(26.026,6.997),(26.036,6.922),(26.045,6.9),(26.074,6.895),(26.077,6.853),(26.091,6.83),(26.148,6.805),(26.179,6.766),(26.236,6.72),(26.378,6.653),(26.38,6.62),(26.305,6.497),(26.27,6.466),(26.289,6.459),(26.283,6.408),(26.29,6.387),(26.335,6.361),(26.376,6.313),(26.452,6.28),(26.456,6.231),(26.496,6.221),(26.509,6.205),(26.5,6.168),(26.429,6.113),(26.425,6.072),(26.481,6.105),(26.499,6.1),(26.544,6.031),(26.602,6.011),(26.705,6.01),(26.776,5.982),(26.805,5.957),(26.819,5.895),(26.842,5.884),(26.894,5.89),(26.916,5.85),(26.981,5.859),(27.036,5.785),(27.073,5.791),(27.124,5.769),(27.136,5.734),(27.182,5.707),(27.196,5.662),(27.218,5.645),(27.211,5.602),(27.217,5.585),(27.247,5.593),(27.261,5.578),(27.261,5.55),(27.218,5.426),(27.238,5.323),(27.265,5.26),(27.301,5.205),(27.386,5.144),(27.402,5.104),(27.441,5.071),(27.343,5.101),(27.302,5.132),(27.24,5.145),(27.116,5.2),(27.074,5.203),(27.027,5.19),(26.962,5.151),(26.904,5.094),(26.867,5.037),(26.833,5.053),(26.808,5.039),(26.761,5.088),(26.739,5.094),(26.692,5.094),(26.658,5.073),(26.636,5.078),(26.63,5.067),(26.598,5.081),(26.568,5.06),(26.561,5.067),(26.528,5.048),(26.503,5.048),(26.463,5.06),(26.442,5.104),(26.391,5.149),(26.363,5.136),(26.353,5.148),(26.273,5.159),(26.247,5.19),(26.226,5.183),(26.226,5.204),(26.214,5.199),(26.198,5.238),(26.184,5.225),(26.171,5.238),(26.157,5.232),(26.13,5.259),(26.113,5.238),(26.088,5.245),(26.095,5.211),(26.077,5.216),(26.068,5.201),(26.027,5.19),(25.997,5.219),(25.972,5.228),(25.958,5.215),(25.959,5.197),(25.926,5.202),(25.913,5.19),(25.911,5.17),(25.872,5.217),(25.849,5.218),(25.826,5.195),(25.815,5.245),(25.795,5.238),(25.792,5.263),(25.769,5.265),(25.781,5.259),(25.772,5.245),(25.744,5.251),(25.691,5.3),(25.65,5.32),(25.623,5.31),(25.609,5.32),(25.623,5.341),(25.601,5.34),(25.581,5.375),(25.544,5.375),(25.533,5.372),(25.541,5.354),(25.505,5.342),(25.482,5.357),(25.435,5.329),(25.413,5.324),(25.396,5.334),(25.364,5.311),(25.377,5.293),(25.343,5.272),(25.335,5.228),(25.308,5.185),(25.314,5.163),(25.341,5.156),(25.349,5.142),(25.308,5.032),(25.248,5.024),(25.227,5.01),(25.164,5.006),(25.13,5.019),(25.101,4.995),(25.076,4.952),(24.958,4.991),(24.848,4.937),(24.82,4.944),(24.789,4.92),(24.766,4.93),(24.731,4.918),(24.654,4.929),(24.671,4.957),(24.616,4.985),(24.601,5.026),(24.553,5.039),(24.514,5.087),(24.46,5.107),(24.437,5.101),(24.431,5.067),(24.412,5.082),(24.396,5.122),(24.361,5.063),(24.397,5.048),(24.399,5.036),(24.369,5.012),(24.297,5.003),(24.259,4.93),(24.246,4.954),(24.21,4.956),(24.153,4.903),(24.108,4.923),(24.09,4.92),(23.978,4.854),(23.951,4.868),(23.943,4.852),(23.948,4.818),(23.882,4.827),(23.855,4.813),(23.817,4.821),(23.76,4.787),(23.673,4.767),(23.588,4.734),(23.506,4.676),(23.448,4.659),(23.43,4.629),(23.427,4.601),(23.415,4.591),(23.388,4.587),(23.316,4.608),(23.295,4.628),(23.265,4.635),(23.252,4.663),(23.209,4.691),(23.169,4.738),(23.099,4.712),(23.017,4.75),(22.977,4.834),(22.93,4.821),(22.898,4.824),(22.883,4.801),(22.896,4.765),(22.865,4.739),(22.854,4.711),(22.803,4.731),(22.786,4.725),(22.757,4.661),(22.724,4.629),(22.731,4.587),(22.697,4.536),(22.689,4.492),(22.61,4.484),(22.592,4.474),(22.589,4.422),(22.614,4.374),(22.569,4.332),(22.539,4.278),(22.546,4.237),(22.511,4.191),(22.457,4.149),(22.423,4.135),(22.303,4.129),(22.207,4.15),(22.128,4.203),(22.002,4.245),(21.95,4.234),(21.868,4.242),(21.82,4.272),(21.771,4.274),(21.737,4.293),(21.634,4.294),(21.538,4.245),(21.497,4.252),(21.473,4.269),(21.375,4.278),(21.288,4.333),(21.266,4.33),(21.232,4.298),(21.211,4.292),(21.158,4.31),(21.15,4.327),(21.114,4.341),(21.076,4.396),(20.872,4.453),(20.832,4.451),(20.768,4.423),(20.58,4.415),(20.452,4.529),(20.442,4.551),(20.463,4.601),(20.456,4.622),(20.395,4.677),(20.339,4.772),(20.237,4.806),(20.172,4.878),(20.086,4.916),(20.004,4.974),(19.891,5.002),(19.839,5.088),(19.729,5.134),(19.606,5.138),(19.569,5.155),(19.517,5.136),(19.409,5.13),(19.373,5.088),(19.237,5.011),(19.196,4.95),(19.116,4.94),(19.069,4.891),(19.044,4.827),(19.02,4.803),(19.012,4.765),(18.962,4.724),(18.928,4.666),(18.898,4.651),(18.887,4.621),(18.828,4.56),(18.777,4.434),(18.753,4.401),(18.721,4.377),(18.654,4.357),(18.576,4.373),(18.542,4.328),(18.537,4.306),(18.545,4.289),(18.573,4.266),(18.62,4.17),(18.646,4.046),(18.642,3.958),(18.614,3.901),(18.593,3.71),(18.626,3.477),(18.582,3.477),(18.57,3.49),(18.513,3.592),(18.472,3.632),(18.459,3.631),(18.43,3.6),(18.392,3.596),(18.38,3.574),(18.356,3.582),(18.248,3.575),(18.22,3.504),(18.182,3.477),(18.16,3.48),(18.147,3.495),(18.134,3.535),(18.116,3.552),(18.082,3.563),(18.047,3.563),(17.97,3.538),(17.919,3.566),(17.875,3.543),(17.842,3.54),(17.821,3.594),(17.793,3.618),(17.756,3.615),(17.733,3.632),(17.587,3.632),(17.495,3.683),(17.482,3.705),(17.459,3.708),(17.376,3.663),(17.334,3.619),(17.259,3.626),(17.197,3.582),(17.061,3.566),(17.009,3.538),(16.969,3.534),(16.942,3.553),(16.905,3.551),(16.868,3.562),(16.853,3.56),(16.853,3.533),(16.833,3.523),(16.709,3.544),(16.639,3.529),(16.599,3.502),(16.568,3.464),(16.512,3.227),(16.465,3.156),(16.465,3.132),(16.491,3.068),(16.484,3.032),(16.445,2.958),(16.448,2.913),(16.484,2.86),(16.479,2.836),(16.197,2.236),(16.18,2.247),(16.186,2.278),(16.166,2.295),(16.159,2.333),(16.121,2.39),(16.107,2.474),(16.09,2.51),(16.111,2.586),(16.09,2.662),(16.11,2.701),(16.063,2.703),(16.059,2.712),(16.06,2.786),(16.087,2.813),(16.095,2.837),(16.092,2.863),(16.055,2.94),(16.026,2.979),(15.978,2.981),(15.95,3.061),(15.914,3.098),(15.855,3.099),(15.834,3.108),(15.813,3.099),(15.786,3.108),(15.171,3.759),(15.085,3.886),(15.026,4.026),(15.111,4.02),(15.192,4.052),(15.19,4.063),(15.149,4.074),(15.133,4.109),(15.091,4.122),(15.064,4.293),(15.014,4.364),(14.994,4.413),(14.938,4.436),(14.78,4.545),(14.717,4.622),(14.691,4.762),(14.701,4.814),(14.687,4.909),(14.659,4.997),(14.668,5.053),(14.659,5.165),(14.624,5.224),(14.54,5.262),(14.52,5.291),(14.54,5.304),(14.58,5.395),(14.593,5.4),(14.6,5.457),(14.617,5.495),(14.617,5.538),(14.59,5.608),(14.631,5.738),(14.617,5.865),(14.585,5.923),(14.531,5.906),(14.482,5.91),(14.466,5.921),(14.447,5.97),(14.387,6.039),(14.398,6.054),(14.422,6.051),(14.431,6.088),(14.482,6.127),(14.535,6.19),(14.576,6.19),(14.719,6.258),(14.772,6.318),(14.785,6.348),(14.782,6.394),(14.807,6.428),(14.932,6.71),(15.035,6.777),(15.113,6.965),(15.136,7.045),(15.188,7.089),(15.187,7.166),(15.224,7.247),(15.385,7.358),(15.403,7.386),(15.433,7.39),(15.435,7.403),(15.415,7.421),(15.419,7.437),(15.481,7.523),(15.552,7.51),(15.668,7.516),(15.72,7.469),(15.758,7.456),(15.925,7.488),(15.976,7.515),(16.043,7.584),(16.207,7.614),(16.283,7.66),(16.371,7.673),(16.387,7.695),(16.392,7.784),(16.407,7.796),(16.451,7.792),(16.492,7.849),(16.549,7.87),(16.549,7.795),(16.613,7.748),(16.614,7.68),(16.71,7.628),(16.769,7.55),(16.782,7.541),(16.805,7.544),(16.837,7.567),(16.854,7.567),(16.847,7.592),(16.855,7.612),(16.881,7.633),(16.982,7.649),(16.997,7.667),(17.039,7.662),(17.059,7.697),(17.102,7.678),(17.189,7.764),(17.211,7.768),(17.221,7.798),(17.251,7.823),(17.386,7.87),(17.419,7.898),(17.466,7.884),(17.504,7.926),(17.581,7.941),(17.64,7.985),(17.859,7.96),(18.07,8.019),(18.508,8.031),(18.589,8.048),(18.618,8.09),(18.619,8.139),(18.639,8.178),(18.673,8.207),(18.774,8.249),(18.813,8.276),(18.901,8.389),(18.921,8.432),(19.02,8.546),(19.061,8.626),(19.124,8.675),(19.049,8.746),(18.929,8.796),(18.903,8.845),(18.887,8.836),(18.87,8.849),(18.893,8.898),(18.918,8.899),(18.923,8.918),(18.972,8.938),(19.022,8.985),(19.101,9.015),(19.169,9.002),(19.192,9.02),(19.253,9.028),(19.296,9.009),(19.305,9.021),(19.369,9),(19.421,9.017),(19.521,9.009),(19.614,9.032),(19.64,9.014),(19.7,9.021),(19.785,9.049),(19.89,9.046),(19.915,9.069),(19.929,9.063),(19.993,9.085),(20.007,9.11),(20.024,9.09),(20.031,9.11),(20.061,9.134),(20.099,9.131),(20.11,9.151),(20.155,9.116),(20.213,9.145),(20.257,9.116),(20.359,9.116),(20.412,9.142),(20.435,9.138),(20.482,9.205),(20.507,9.213),(20.513,9.224),(20.496,9.271),(20.534,9.29),(20.542,9.322),(20.572,9.308),(20.668,9.302),(20.655,9.343),(20.75,9.384),(20.758,9.377),(20.776,9.408),(20.802,9.425),(20.826,9.418),(20.841,9.484),(20.874,9.502),(20.962,9.607),(20.983,9.604),(20.976,9.631),(20.996,9.648),(21,9.697),(21.02,9.748),(21.043,9.767),(21.066,9.755),(21.105,9.774),(21.132,9.849),(21.195,9.887),(21.206,9.917),(21.257,9.976),(21.271,9.987),(21.34,9.96),(21.374,9.973),(21.433,10.046),(21.485,10.164),(21.513,10.2),(21.545,10.22),(21.579,10.212),(21.656,10.234),(21.689,10.289),(21.719,10.297),(21.721,10.361),(21.751,10.412),(21.744,10.439),(21.717,10.477),(21.706,10.532),(21.723,10.637),(21.823,10.679),(21.864,10.668),(21.926,10.72),(22.004,10.743),(22.015,10.755),(22.005,10.775),(22.018,10.81),(22.029,10.829),(22.049,10.837),(22.148,10.831),(22.176,10.816),(22.201,10.869),(22.253,10.915),(22.276,10.909),(22.319,10.939),(22.407,10.963),(22.447,10.998),(22.503,10.992),(22.512,11.001),(22.535,10.98),(22.601,10.988),(22.638,10.974),(22.683,10.974),(22.806,10.925),(22.861,10.919))'),
  ('CG', 1, '((18.626,3.477),(18.642,3.324),(18.631,3.179),(18.613,3.128),(18.541,3.083),(18.528,3.065),(18.472,2.909),(18.425,2.822),(18.393,2.714),(18.314,2.576),(18.233,2.503),(18.199,2.389),(18.164,2.321),(18.147,2.316),(18.111,2.265),(18.072,2.16),(18.082,1.942),(18.066,1.859),(18.071,1.552),(18.012,1.422),(17.967,1.254),(17.956,1.172),(17.892,1.077),(17.867,1.017),(17.878,0.868),(17.908,0.741),(17.893,0.608),(17.918,0.535),(17.933,0.527),(17.95,0.491),(17.945,0.377),(17.854,0.241),(17.757,-0.009),(17.716,-0.196),(17.716,-0.246),(17.741,-0.346),(17.75,-0.523),(17.664,-0.613),(17.651,-0.646),(17.602,-0.689),(17.412,-0.918),(17.308,-1.015),(17.023,-1.097),(16.909,-1.211),(16.833,-1.269),(16.726,-1.48),(16.636,-1.621),(16.617,-1.729),(16.604,-1.754),(16.523,-1.862),(16.514,-1.887),(16.47,-1.913),(16.383,-2.002),(16.231,-2.129),(16.195,-2.182),(16.175,-2.303),(16.192,-2.347),(16.226,-2.635),(16.204,-2.783),(16.177,-2.882),(16.188,-2.976),(16.186,-3.136),(16.199,-3.172),(16.193,-3.238),(16.199,-3.26),(16.227,-3.29),(16.226,-3.313),(16.116,-3.544),(16.053,-3.62),(15.991,-3.739),(15.93,-3.859),(15.912,-3.917),(15.844,-3.966),(15.711,-3.992),(15.567,-4.038),(15.534,-4.058),(15.49,-4.175),(15.459,-4.214),(15.204,-4.339),(15.098,-4.5),(15.023,-4.547),(14.931,-4.647),(14.831,-4.815),(14.673,-4.9),(14.623,-4.899),(14.575,-4.874),(14.562,-4.856),(14.533,-4.856),(14.52,-4.841),(14.482,-4.846),(14.437,-4.88),(14.401,-4.886),(14.396,-4.856),(14.413,-4.778),(14.399,-4.737),(14.411,-4.701),(14.407,-4.676),(14.366,-4.627),(14.351,-4.559),(14.375,-4.53),(14.425,-4.502),(14.466,-4.448),(14.47,-4.429),(14.429,-4.4),(14.393,-4.353),(14.386,-4.333),(14.395,-4.29),(14.387,-4.277),(14.28,-4.313),(14.185,-4.378),(14.021,-4.415),(13.944,-4.498),(13.867,-4.489),(13.833,-4.441),(13.81,-4.427),(13.79,-4.425),(13.715,-4.453),(13.722,-4.561),(13.699,-4.643),(13.713,-4.686),(13.682,-4.695),(13.675,-4.732),(13.634,-4.726),(13.613,-4.739),(13.591,-4.779),(13.571,-4.786),(13.526,-4.754),(13.482,-4.775),(13.493,-4.8),(13.431,-4.843),(13.393,-4.885),(13.359,-4.795),(13.274,-4.756),(13.182,-4.686),(13.112,-4.577),(13.088,-4.58),(13.072,-4.602),(13.074,-4.635),(13.027,-4.612),(12.902,-4.48),(12.87,-4.412),(12.854,-4.403),(12.815,-4.413),(12.762,-4.391),(12.738,-4.405),(12.719,-4.452),(12.671,-4.491),(12.624,-4.559),(12.429,-4.607),(12.387,-4.606),(12.378,-4.619),(12.374,-4.683),(12.322,-4.778),(12.235,-4.804),(12.213,-4.769),(12.192,-4.763),(12.157,-4.871),(12.131,-4.913),(12.01,-5.02),(11.896,-4.883),(11.886,-4.855),(11.82,-4.785),(11.824,-4.772),(11.848,-4.786),(11.85,-4.753),(11.777,-4.668),(11.778,-4.658),(11.801,-4.658),(11.82,-4.637),(11.825,-4.615),(11.806,-4.577),(11.693,-4.463),(11.401,-4.221),(11.365,-4.163),(11.358,-4.112),(11.114,-3.937),(11.213,-3.697),(11.335,-3.609),(11.414,-3.588),(11.455,-3.528),(11.483,-3.509),(11.533,-3.517),(11.57,-3.545),(11.649,-3.673),(11.688,-3.699),(11.742,-3.692),(11.838,-3.711),(11.88,-3.687),(11.905,-3.643),(11.899,-3.622),(11.835,-3.592),(11.825,-3.571),(11.885,-3.413),(11.955,-3.336),(11.944,-3.303),(11.822,-3.255),(11.782,-3.222),(11.688,-3.171),(11.688,-3.092),(11.706,-3.05),(11.754,-3.042),(11.778,-3.027),(11.778,-3.006),(11.637,-2.833),(11.617,-2.827),(11.588,-2.835),(11.531,-2.867),(11.526,-2.843),(11.537,-2.798),(11.61,-2.679),(11.624,-2.633),(11.619,-2.587),(11.576,-2.502),(11.583,-2.43),(11.558,-2.349),(11.566,-2.33),(11.656,-2.346),(11.721,-2.404),(11.756,-2.415),(11.807,-2.374),(11.938,-2.329),(12.001,-2.391),(12.031,-2.412),(12.062,-2.415),(12.459,-2.33),(12.448,-2.308),(12.476,-2.212),(12.47,-2.156),(12.5,-2.095),(12.461,-2.078),(12.44,-2.046),(12.423,-1.898),(12.427,-1.884),(12.438,-1.887),(12.469,-1.919),(12.487,-1.925),(12.499,-1.918),(12.517,-1.869),(12.583,-1.827),(12.632,-1.825),(12.675,-1.843),(12.745,-1.894),(12.805,-1.919),(12.847,-2.037),(12.873,-2.066),(12.876,-2.105),(12.895,-2.11),(12.883,-2.141),(12.902,-2.167),(12.907,-2.195),(12.946,-2.182),(12.982,-2.233),(12.99,-2.268),(13.008,-2.276),(13.011,-2.288),(12.969,-2.372),(13.025,-2.338),(13.135,-2.377),(13.177,-2.362),(13.361,-2.429),(13.439,-2.425),(13.459,-2.441),(13.558,-2.341),(13.603,-2.32),(13.617,-2.28),(13.702,-2.195),(13.71,-2.154),(13.743,-2.097),(13.783,-2.138),(13.8,-2.2),(13.861,-2.294),(13.864,-2.321),(13.906,-2.36),(13.876,-2.404),(13.848,-2.423),(13.846,-2.467),(13.885,-2.489),(13.93,-2.485),(13.967,-2.471),(13.986,-2.502),(14.046,-2.486),(14.09,-2.499),(14.107,-2.46),(14.132,-2.435),(14.132,-2.409),(14.144,-2.39),(14.182,-2.363),(14.234,-2.355),(14.227,-2.323),(14.151,-2.259),(14.148,-2.225),(14.196,-2.202),(14.209,-2.187),(14.204,-2.152),(14.234,-2.135),(14.252,-2.038),(14.233,-2.018),(14.24,-1.982),(14.252,-1.968),(14.371,-1.921),(14.405,-1.893),(14.397,-1.849),(14.407,-1.736),(14.413,-1.714),(14.449,-1.686),(14.403,-1.671),(14.391,-1.63),(14.365,-1.612),(14.413,-1.585),(14.43,-1.555),(14.463,-1.549),(14.463,-1.534),(14.438,-1.503),(14.456,-1.44),(14.488,-1.409),(14.482,-1.389),(14.447,-1.365),(14.426,-1.331),(14.461,-1.278),(14.466,-1.224),(14.428,-1.169),(14.434,-1.135),(14.392,-1.009),(14.413,-0.921),(14.457,-0.856),(14.446,-0.776),(14.492,-0.663),(14.499,-0.631),(14.49,-0.601),(14.466,-0.553),(14.392,-0.482),(14.321,-0.445),(14.293,-0.436),(14.245,-0.452),(14.193,-0.44),(14.16,-0.455),(14.138,-0.336),(14.095,-0.277),(14.019,-0.253),(13.982,-0.262),(13.967,-0.246),(13.922,-0.238),(13.883,-0.265),(13.831,-0.205),(13.843,-0.152),(13.921,-0.053),(13.913,-0.017),(13.933,0.022),(13.925,0.034),(13.895,0.044),(13.891,0.116),(13.871,0.196),(13.945,0.35),(14.059,0.435),(14.063,0.456),(14.046,0.497),(14.076,0.539),(14.232,0.543),(14.329,0.621),(14.338,0.694),(14.448,0.816),(14.438,0.875),(14.466,0.9),(14.468,0.913),(14.401,0.97),(14.346,1.087),(14.299,1.109),(14.283,1.13),(14.273,1.257),(14.252,1.331),(14.184,1.381),(14.145,1.392),(14.05,1.376),(14.001,1.413),(13.795,1.434),(13.781,1.431),(13.755,1.374),(13.724,1.378),(13.699,1.363),(13.642,1.357),(13.579,1.323),(13.543,1.284),(13.48,1.277),(13.414,1.296),(13.377,1.294),(13.357,1.289),(13.343,1.264),(13.308,1.257),(13.289,1.234),(13.25,1.222),(13.185,1.222),(13.182,1.236),(13.15,1.257),(13.169,1.259),(13.188,1.291),(13.234,1.309),(13.251,1.338),(13.24,1.357),(13.239,1.428),(13.223,1.438),(13.206,1.486),(13.185,1.497),(13.191,1.511),(13.183,1.536),(13.171,1.545),(13.164,1.538),(13.13,1.593),(13.147,1.612),(13.15,1.636),(13.144,1.682),(13.158,1.739),(13.15,1.756),(13.173,1.777),(13.191,1.829),(13.188,1.857),(13.162,1.9),(13.178,1.908),(13.21,1.956),(13.207,1.994),(13.281,2.045),(13.291,2.069),(13.295,2.161),(14.267,2.152),(14.32,2.171),(14.384,2.162),(14.433,2.132),(14.547,2.167),(14.548,2.194),(14.562,2.209),(14.588,2.202),(14.621,2.165),(14.645,2.154),(14.636,2.138),(14.672,2.134),(14.72,2.1),(14.714,2.124),(14.721,2.128),(14.748,2.113),(14.727,2.1),(14.761,2.1),(14.765,2.066),(14.841,2.076),(14.857,2.116),(14.907,2.059),(14.893,2.006),(14.954,2.006),(14.971,2.034),(14.981,2.033),(15.028,1.995),(15.063,1.997),(15.075,1.979),(15.092,1.984),(15.118,2.017),(15.139,2.011),(15.152,2.041),(15.184,2.029),(15.213,2.04),(15.234,2.031),(15.248,2.003),(15.295,1.982),(15.302,1.944),(15.337,1.921),(15.439,1.97),(15.483,1.976),(15.612,1.942),(15.707,1.932),(15.765,1.909),(15.803,1.86),(15.876,1.824),(15.89,1.793),(15.926,1.805),(15.929,1.789),(15.944,1.782),(16.014,1.771),(16.026,1.752),(16.022,1.723),(16.07,1.655),(16.115,1.719),(16.145,1.714),(16.159,1.735),(16.135,1.845),(16.101,1.933),(16.065,1.979),(16.064,2.016),(16.082,2.047),(16.077,2.086),(16.09,2.093),(16.093,2.107),(16.086,2.149),(16.104,2.194),(16.12,2.203),(16.141,2.2),(16.159,2.182),(16.208,2.223),(16.197,2.236),(16.479,2.836),(16.484,2.86),(16.448,2.913),(16.445,2.958),(16.484,3.032),(16.491,3.068),(16.465,3.132),(16.465,3.156),(16.512,3.227),(16.518,3.273),(16.543,3.336),(16.552,3.42),(16.568,3.464),(16.599,3.502),(16.639,3.529),(16.686,3.542),(16.833,3.523),(16.853,3.533),(16.853,3.56),(16.942,3.553),(16.969,3.534),(17.009,3.538),(17.061,3.566),(17.197,3.582),(17.259,3.626),(17.334,3.619),(17.376,3.663),(17.459,3.708),(17.482,3.705),(17.495,3.683),(17.587,3.632),(17.733,3.632),(17.756,3.615),(17.793,3.618),(17.821,3.594),(17.842,3.54),(17.875,3.543),(17.919,3.566),(17.97,3.538),(18.047,3.563),(18.082,3.563),(18.116,3.552),(18.134,3.535),(18.147,3.495),(18.16,3.48),(18.182,3.477),(18.22,3.504),(18.248,3.575),(18.356,3.582),(18.38,3.574),(18.392,3.596),(18.43,3.6),(18.459,3.631),(18.472,3.632),(18.513,3.592),(18.57,3.49),(18.582,3.477),(18.626,3.477))'),
  ('CM', 1, '((11.322,2.166),(9.991,2.166),(9.872,2.211),(9.811,2.265),(9.811,2.325),(9.8,2.342),(9.819,2.377),(9.823,2.563),(9.874,2.755),(9.878,2.881),(9.903,2.968),(9.956,3.05),(9.958,3.082),(9.92,3.228),(9.902,3.252),(9.93,3.272),(9.903,3.273),(9.888,3.285),(9.855,3.344),(9.781,3.437),(9.642,3.539),(9.689,3.556),(9.771,3.619),(9.82,3.628),(9.788,3.637),(9.707,3.6),(9.626,3.6),(9.626,3.627),(9.642,3.635),(9.546,3.82),(9.582,3.788),(9.594,3.758),(9.624,3.75),(9.663,3.751),(9.611,3.771),(9.589,3.81),(9.592,3.835),(9.621,3.875),(9.659,3.841),(9.68,3.836),(9.69,3.861),(9.723,3.844),(9.745,3.82),(9.751,3.841),(9.738,3.861),(9.752,3.861),(9.683,3.89),(9.676,3.909),(9.715,3.931),(9.764,3.936),(9.764,3.958),(9.665,3.94),(9.635,3.943),(9.619,3.96),(9.64,4.009),(9.676,4.034),(9.719,4.1),(9.748,4.114),(9.755,4.136),(9.704,4.094),(9.697,4.094),(9.697,4.114),(9.628,4.032),(9.579,4.013),(9.559,4.017),(9.56,4.039),(9.546,4.026),(9.527,4.036),(9.498,4.077),(9.504,4.101),(9.49,4.116),(9.479,4.111),(9.45,4.08),(9.484,4.06),(9.496,4.032),(9.533,3.989),(9.519,3.97),(9.49,3.981),(9.45,4.032),(9.438,4.03),(9.422,4.008),(9.457,3.984),(9.45,3.94),(9.477,3.916),(9.412,3.902),(9.344,3.916),(9.314,3.931),(9.303,3.965),(9.308,4.002),(9.326,4.032),(9.301,4.026),(9.284,3.992),(9.25,3.961),(9.211,3.964),(9.211,4.008),(9.197,4.019),(9.123,4.018),(8.971,4.101),(8.991,4.218),(8.96,4.246),(8.919,4.318),(8.895,4.46),(8.936,4.553),(8.901,4.522),(8.902,4.587),(8.872,4.603),(8.847,4.64),(8.84,4.643),(8.836,4.63),(8.867,4.583),(8.868,4.545),(8.851,4.547),(8.847,4.563),(8.799,4.601),(8.8,4.578),(8.813,4.566),(8.8,4.542),(8.788,4.541),(8.724,4.58),(8.706,4.635),(8.661,4.699),(8.655,4.738),(8.639,4.713),(8.645,4.684),(8.686,4.561),(8.717,4.539),(8.723,4.513),(8.702,4.501),(8.577,4.492),(8.565,4.497),(8.57,4.51),(8.594,4.533),(8.571,4.539),(8.548,4.508),(8.526,4.512),(8.51,4.527),(8.51,4.569),(8.526,4.566),(8.552,4.615),(8.526,4.604),(8.516,4.613),(8.514,4.642),(8.573,4.704),(8.568,4.74),(8.573,4.753),(8.58,4.745),(8.578,4.805),(8.612,4.832),(8.602,4.881),(8.638,4.917),(8.748,5.124),(8.799,5.16),(8.826,5.295),(8.815,5.343),(8.85,5.432),(8.844,5.492),(8.851,5.514),(8.899,5.571),(8.904,5.595),(8.894,5.622),(8.832,5.678),(8.819,5.704),(8.862,5.752),(8.867,5.777),(8.845,5.831),(8.922,5.904),(8.983,5.896),(8.994,5.944),(9.136,6.093),(9.273,6.203),(9.341,6.314),(9.395,6.322),(9.423,6.339),(9.453,6.398),(9.549,6.443),(9.603,6.515),(9.681,6.521),(9.693,6.531),(9.77,6.774),(9.789,6.795),(9.851,6.778),(9.875,6.788),(10.143,7.008),(10.157,7.005),(10.165,6.989),(10.179,6.915),(10.211,6.879),(10.238,6.871),(10.496,6.875),(10.501,6.913),(10.537,6.952),(10.552,7.066),(10.579,7.131),(10.597,7.107),(10.602,7.058),(10.621,7.044),(10.832,6.945),(10.877,6.816),(10.909,6.784),(11.003,6.767),(11.037,6.74),(11.056,6.7),(11.061,6.574),(11.077,6.497),(11.097,6.449),(11.114,6.434),(11.232,6.44),(11.255,6.43),(11.276,6.444),(11.319,6.437),(11.37,6.456),(11.389,6.474),(11.417,6.572),(11.443,6.593),(11.483,6.597),(11.51,6.612),(11.533,6.645),(11.569,6.739),(11.567,6.784),(11.538,6.824),(11.562,6.876),(11.623,6.932),(11.681,6.969),(11.693,6.992),(11.741,6.997),(11.752,7.024),(11.809,7.072),(11.834,7.083),(11.872,7.079),(11.881,7.102),(11.869,7.127),(11.78,7.241),(11.737,7.263),(11.783,7.304),(11.845,7.396),(12.021,7.576),(12.009,7.676),(12.019,7.719),(12.055,7.784),(12.192,7.961),(12.198,7.975),(12.183,8.094),(12.237,8.197),(12.219,8.343),(12.227,8.386),(12.25,8.419),(12.272,8.428),(12.331,8.424),(12.404,8.496),(12.4,8.538),(12.369,8.61),(12.424,8.6),(12.482,8.623),(12.528,8.605),(12.558,8.606),(12.66,8.659),(12.678,8.679),(12.709,8.751),(12.773,8.759),(12.794,8.789),(12.806,8.832),(12.828,9.02),(12.822,9.097),(12.898,9.262),(12.891,9.332),(12.882,9.352),(12.848,9.36),(12.855,9.378),(12.929,9.416),(12.982,9.475),(13.052,9.505),(13.13,9.517),(13.195,9.542),(13.223,9.613),(13.241,9.745),(13.263,9.802),(13.213,9.87),(13.211,9.893),(13.246,9.973),(13.23,10.045),(13.248,10.079),(13.36,10.101),(13.435,10.153),(13.453,10.2),(13.445,10.245),(13.467,10.308),(13.501,10.496),(13.539,10.621),(13.566,10.679),(13.744,10.931),(13.757,10.958),(13.755,11.017),(13.782,11.047),(13.82,11.069),(13.873,11.166),(13.982,11.276),(14.053,11.265),(14.123,11.236),(14.165,11.238),(14.232,11.29),(14.279,11.302),(14.368,11.383),(14.446,11.412),(14.525,11.469),(14.594,11.496),(14.628,11.584),(14.621,11.63),(14.581,11.683),(14.552,11.689),(14.542,11.71),(14.591,11.783),(14.627,11.95),(14.604,12.03),(14.622,12.042),(14.637,12.124),(14.67,12.167),(14.668,12.178),(14.652,12.194),(14.611,12.184),(14.604,12.204),(14.549,12.242),(14.562,12.256),(14.514,12.289),(14.514,12.323),(14.487,12.338),(14.423,12.353),(14.218,12.359),(14.189,12.37),(14.18,12.386),(14.185,12.447),(14.177,12.546),(14.065,13.078),(14.418,13.081),(14.435,13.07),(14.505,12.969),(14.506,12.932),(14.49,12.874),(14.549,12.818),(14.555,12.767),(14.569,12.769),(14.575,12.745),(14.618,12.759),(14.624,12.742),(14.665,12.716),(14.71,12.718),(14.717,12.702),(14.702,12.669),(14.714,12.652),(14.734,12.68),(14.752,12.669),(14.769,12.633),(14.819,12.639),(14.831,12.618),(14.864,12.495),(14.85,12.457),(14.877,12.447),(14.908,12.327),(14.898,12.207),(14.912,12.18),(14.895,12.167),(14.898,12.153),(14.965,12.092),(15.012,12.109),(15.049,12.085),(15.041,12.056),(15.053,12.038),(15.049,12.012),(15.081,11.972),(15.048,11.963),(15.063,11.927),(15.042,11.902),(15.044,11.877),(15.051,11.862),(15.08,11.851),(15.111,11.783),(15.084,11.748),(15.097,11.728),(15.076,11.722),(15.066,11.681),(15.085,11.616),(15.136,11.531),(15.076,11.453),(15.061,11.416),(15.049,11.337),(15.063,11.31),(15.033,11.26),(15.021,11.182),(15.035,10.995),(15.079,10.898),(15.063,10.831),(15.066,10.793),(15.15,10.623),(15.132,10.565),(15.138,10.522),(15.218,10.487),(15.241,10.433),(15.278,10.394),(15.301,10.312),(15.439,10.185),(15.476,10.133),(15.536,10.081),(15.638,10.03),(15.681,9.991),(15.439,9.932),(15.383,9.93),(15.215,9.984),(15.155,9.986),(15.101,9.979),(15.061,9.949),(15.033,9.943),(14.898,9.96),(14.773,9.922),(14.732,9.924),(14.441,9.995),(14.182,9.978),(14.12,9.852),(14.088,9.81),(14.007,9.739),(13.946,9.653),(13.948,9.638),(14.037,9.569),(14.321,9.243),(14.35,9.168),(14.794,8.814),(14.846,8.811),(14.899,8.774),(14.94,8.73),(14.955,8.676),(15.031,8.659),(15.052,8.644),(15.111,8.555),(15.184,8.479),(15.345,8.136),(15.406,7.922),(15.441,7.839),(15.488,7.805),(15.563,7.792),(15.562,7.69),(15.549,7.631),(15.522,7.576),(15.419,7.437),(15.415,7.421),(15.435,7.403),(15.433,7.39),(15.403,7.386),(15.385,7.358),(15.224,7.247),(15.187,7.166),(15.188,7.089),(15.136,7.045),(15.113,6.965),(15.035,6.777),(14.932,6.71),(14.807,6.428),(14.782,6.394),(14.785,6.348),(14.772,6.318),(14.719,6.258),(14.576,6.19),(14.535,6.19),(14.482,6.127),(14.431,6.088),(14.422,6.051),(14.398,6.054),(14.387,6.039),(14.447,5.97),(14.466,5.921),(14.482,5.91),(14.531,5.906),(14.585,5.923),(14.617,5.865),(14.631,5.738),(14.59,5.608),(14.617,5.538),(14.617,5.495),(14.6,5.457),(14.593,5.4),(14.58,5.395),(14.54,5.304),(14.52,5.291),(14.54,5.262),(14.624,5.224),(14.659,5.165),(14.668,5.053),(14.659,4.997),(14.687,4.909),(14.701,4.814),(14.691,4.762),(14.717,4.622),(14.78,4.545),(14.938,4.436),(14.994,4.413),(15.014,4.364),(15.064,4.293),(15.091,4.122),(15.133,4.109),(15.149,4.074),(15.19,4.063),(15.192,4.052),(15.111,4.02),(15.026,4.026),(15.085,3.886),(15.171,3.759),(15.786,3.108),(15.813,3.099),(15.834,3.108),(15.855,3.099),(15.914,3.098),(15.95,3.061),(15.978,2.981),(16.026,2.979),(16.092,2.863),(16.095,2.837),(16.087,2.813),(16.06,2.786),(16.056,2.76),(16.063,2.703),(16.11,2.701),(16.09,2.662),(16.111,2.586),(16.09,2.51),(16.107,2.474),(16.121,2.39),(16.159,2.333),(16.166,2.295),(16.186,2.278),(16.18,2.247),(16.208,2.223),(16.159,2.182),(16.141,2.2),(16.12,2.203),(16.104,2.194),(16.084,2.138),(16.093,2.107),(16.076,2.08),(16.082,2.047),(16.064,2.016),(16.065,1.979),(16.101,1.933),(16.135,1.845),(16.156,1.719),(16.115,1.719),(16.07,1.655),(16.022,1.723),(16.026,1.752),(16.014,1.771),(15.944,1.782),(15.929,1.789),(15.926,1.805),(15.89,1.793),(15.876,1.824),(15.803,1.86),(15.765,1.909),(15.707,1.932),(15.612,1.942),(15.483,1.976),(15.439,1.97),(15.337,1.921),(15.302,1.944),(15.295,1.982),(15.248,2.003),(15.234,2.031),(15.213,2.04),(15.184,2.029),(15.152,2.041),(15.139,2.011),(15.118,2.017),(15.092,1.984),(15.075,1.979),(15.063,1.997),(15.028,1.995),(14.981,2.033),(14.971,2.034),(14.954,2.006),(14.893,2.006),(14.907,2.059),(14.857,2.116),(14.841,2.076),(14.765,2.066),(14.761,2.1),(14.727,2.1),(14.748,2.113),(14.721,2.128),(14.714,2.124),(14.72,2.1),(14.672,2.134),(14.636,2.138),(14.645,2.154),(14.621,2.165),(14.588,2.202),(14.562,2.209),(14.548,2.194),(14.547,2.167),(14.433,2.132),(14.384,2.162),(14.32,2.171),(14.267,2.152),(13.295,2.161),(13.298,2.216),(13.285,2.242),(13.243,2.272),(13.212,2.264),(13.164,2.283),(13.133,2.284),(13.093,2.253),(13.041,2.244),(12.997,2.26),(12.972,2.25),(12.925,2.264),(12.903,2.25),(12.876,2.257),(12.868,2.245),(12.808,2.264),(12.75,2.237),(12.615,2.257),(12.575,2.278),(12.552,2.272),(12.478,2.296),(12.44,2.299),(12.385,2.286),(12.322,2.314),(12.203,2.28),(11.966,2.289),(11.768,2.28),(11.701,2.299),(11.657,2.322),(11.619,2.31),(11.352,2.301),(11.356,2.265),(11.336,2.229),(11.322,2.166))'),
  ('GA', 1, '((13.295,2.161),(13.291,2.069),(13.281,2.045),(13.207,1.994),(13.21,1.956),(13.178,1.908),(13.162,1.9),(13.188,1.857),(13.191,1.829),(13.173,1.777),(13.15,1.756),(13.158,1.739),(13.144,1.682),(13.15,1.636),(13.147,1.612),(13.13,1.593),(13.164,1.538),(13.171,1.545),(13.183,1.536),(13.191,1.511),(13.185,1.497),(13.206,1.486),(13.223,1.438),(13.239,1.428),(13.24,1.357),(13.251,1.338),(13.234,1.309),(13.188,1.291),(13.169,1.259),(13.15,1.257),(13.182,1.236),(13.185,1.222),(13.25,1.222),(13.289,1.234),(13.308,1.257),(13.343,1.264),(13.357,1.289),(13.377,1.294),(13.414,1.296),(13.48,1.277),(13.543,1.284),(13.579,1.323),(13.642,1.357),(13.699,1.363),(13.724,1.378),(13.755,1.374),(13.781,1.431),(13.795,1.434),(14.001,1.413),(14.05,1.376),(14.145,1.392),(14.184,1.381),(14.252,1.331),(14.273,1.257),(14.283,1.13),(14.299,1.109),(14.346,1.087),(14.401,0.97),(14.468,0.913),(14.466,0.9),(14.438,0.875),(14.448,0.816),(14.338,0.694),(14.329,0.621),(14.232,0.543),(14.076,0.539),(14.046,0.497),(14.063,0.456),(14.059,0.435),(13.945,0.35),(13.871,0.196),(13.891,0.116),(13.895,0.044),(13.925,0.034),(13.933,0.022),(13.913,-0.017),(13.921,-0.053),(13.832,-0.177),(13.831,-0.205),(13.883,-0.265),(13.922,-0.238),(13.967,-0.246),(13.982,-0.262),(14.019,-0.253),(14.095,-0.277),(14.138,-0.336),(14.16,-0.455),(14.193,-0.44),(14.245,-0.452),(14.293,-0.436),(14.359,-0.461),(14.466,-0.553),(14.499,-0.631),(14.446,-0.776),(14.457,-0.856),(14.413,-0.921),(14.392,-1.009),(14.434,-1.135),(14.428,-1.169),(14.466,-1.224),(14.461,-1.278),(14.426,-1.331),(14.447,-1.365),(14.482,-1.389),(14.488,-1.409),(14.456,-1.44),(14.438,-1.503),(14.463,-1.534),(14.463,-1.549),(14.43,-1.555),(14.413,-1.585),(14.365,-1.612),(14.391,-1.63),(14.403,-1.671),(14.449,-1.686),(14.413,-1.714),(14.407,-1.736),(14.397,-1.907),(14.245,-1.975),(14.233,-2.018),(14.252,-2.038),(14.234,-2.135),(14.204,-2.152),(14.209,-2.187),(14.196,-2.202),(14.148,-2.225),(14.151,-2.259),(14.227,-2.323),(14.234,-2.355),(14.182,-2.363),(14.144,-2.39),(14.132,-2.409),(14.132,-2.435),(14.107,-2.46),(14.09,-2.499),(14.046,-2.486),(13.986,-2.502),(13.967,-2.471),(13.909,-2.49),(13.862,-2.481),(13.846,-2.467),(13.848,-2.423),(13.876,-2.404),(13.906,-2.36),(13.864,-2.321),(13.861,-2.294),(13.8,-2.2),(13.783,-2.138),(13.743,-2.097),(13.71,-2.154),(13.702,-2.195),(13.617,-2.28),(13.603,-2.32),(13.558,-2.341),(13.459,-2.441),(13.439,-2.425),(13.361,-2.429),(13.177,-2.362),(13.135,-2.377),(13.025,-2.338),(12.969,-2.372),(13.011,-2.288),(13.008,-2.276),(12.99,-2.268),(12.982,-2.233),(12.946,-2.182),(12.907,-2.195),(12.902,-2.167),(12.883,-2.141),(12.895,-2.11),(12.876,-2.105),(12.873,-2.066),(12.847,-2.037),(12.805,-1.919),(12.632,-1.825),(12.583,-1.827),(12.524,-1.863),(12.499,-1.918),(12.487,-1.925),(12.427,-1.884),(12.44,-2.046),(12.461,-2.078),(12.5,-2.095),(12.47,-2.156),(12.476,-2.212),(12.448,-2.308),(12.459,-2.33),(12.062,-2.415),(12.031,-2.412),(12.001,-2.391),(11.938,-2.329),(11.807,-2.374),(11.756,-2.415),(11.721,-2.404),(11.656,-2.346),(11.568,-2.329),(11.558,-2.349),(11.583,-2.43),(11.576,-2.502),(11.619,-2.587),(11.624,-2.633),(11.61,-2.679),(11.537,-2.798),(11.526,-2.843),(11.531,-2.867),(11.588,-2.835),(11.617,-2.827),(11.637,-2.833),(11.778,-3.006),(11.778,-3.027),(11.754,-3.042),(11.706,-3.05),(11.688,-3.092),(11.688,-3.171),(11.782,-3.222),(11.822,-3.255),(11.944,-3.303),(11.955,-3.336),(11.898,-3.389),(11.828,-3.548),(11.835,-3.592),(11.899,-3.622),(11.905,-3.643),(11.898,-3.666),(11.838,-3.711),(11.742,-3.692),(11.688,-3.699),(11.666,-3.691),(11.57,-3.545),(11.533,-3.517),(11.483,-3.509),(11.455,-3.528),(11.414,-3.588),(11.335,-3.609),(11.213,-3.697),(11.114,-3.937),(11.07,-3.909),(11.021,-3.858),(10.985,-3.715),(10.964,-3.692),(10.808,-3.563),(10.646,-3.452),(10.638,-3.407),(10.649,-3.352),(10.635,-3.314),(10.553,-3.259),(10.549,-3.239),(10.453,-3.133),(10.347,-3.045),(9.902,-2.7),(9.704,-2.443),(9.75,-2.487),(9.795,-2.501),(9.84,-2.457),(9.83,-2.493),(9.833,-2.505),(9.848,-2.491),(9.85,-2.528),(9.859,-2.539),(9.874,-2.533),(9.918,-2.55),(9.936,-2.595),(9.949,-2.58),(9.964,-2.587),(9.97,-2.58),(9.977,-2.629),(10.001,-2.614),(10.011,-2.615),(10.012,-2.632),(10.021,-2.628),(10.067,-2.582),(10.157,-2.573),(10.162,-2.56),(10.136,-2.546),(10.137,-2.527),(10.073,-2.491),(10.094,-2.56),(10.08,-2.558),(10.044,-2.516),(10.008,-2.505),(9.984,-2.56),(9.957,-2.546),(9.957,-2.505),(9.988,-2.5),(9.992,-2.491),(9.954,-2.473),(9.909,-2.47),(9.874,-2.409),(9.848,-2.429),(9.822,-2.424),(9.775,-2.464),(9.752,-2.47),(9.724,-2.433),(9.747,-2.413),(9.724,-2.402),(9.724,-2.379),(9.703,-2.374),(9.697,-2.385),(9.713,-2.423),(9.704,-2.436),(9.628,-2.367),(9.669,-2.423),(9.646,-2.408),(9.597,-2.352),(9.579,-2.298),(9.566,-2.193),(9.395,-2.032),(9.402,-2.018),(9.38,-2.013),(9.354,-1.957),(9.271,-1.877),(9.281,-1.86),(9.311,-1.897),(9.354,-1.902),(9.347,-1.909),(9.36,-1.915),(9.381,-1.888),(9.388,-1.909),(9.376,-1.919),(9.378,-1.932),(9.388,-1.916),(9.467,-1.923),(9.481,-1.939),(9.479,-1.96),(9.457,-1.978),(9.475,-1.996),(9.508,-2.002),(9.512,-2.032),(9.532,-2.046),(9.543,-2.071),(9.566,-2.05),(9.549,-1.998),(9.504,-1.968),(9.498,-1.957),(9.518,-1.926),(9.467,-1.851),(9.457,-1.861),(9.436,-1.847),(9.436,-1.888),(9.392,-1.826),(9.374,-1.819),(9.342,-1.865),(9.341,-1.888),(9.306,-1.874),(9.315,-1.843),(9.292,-1.826),(9.27,-1.84),(9.255,-1.835),(9.244,-1.786),(9.25,-1.707),(9.237,-1.621),(9.22,-1.58),(9.142,-1.491),(9.017,-1.316),(8.984,-1.231),(9.019,-1.305),(9.039,-1.326),(9.054,-1.325),(9.082,-1.343),(9.092,-1.375),(9.159,-1.468),(9.227,-1.522),(9.265,-1.535),(9.28,-1.675),(9.292,-1.67),(9.286,-1.646),(9.297,-1.635),(9.312,-1.655),(9.351,-1.625),(9.402,-1.614),(9.395,-1.647),(9.415,-1.67),(9.423,-1.636),(9.415,-1.608),(9.53,-1.614),(9.56,-1.608),(9.502,-1.58),(9.481,-1.523),(9.484,-1.484),(9.457,-1.47),(9.432,-1.473),(9.435,-1.505),(9.379,-1.563),(9.3,-1.577),(9.287,-1.566),(9.278,-1.508),(9.25,-1.498),(9.248,-1.482),(9.297,-1.458),(9.285,-1.416),(9.326,-1.408),(9.334,-1.399),(9.354,-1.351),(9.333,-1.298),(9.335,-1.283),(9.326,-1.278),(9.333,-1.35),(9.323,-1.371),(9.302,-1.381),(9.278,-1.361),(9.262,-1.366),(9.234,-1.402),(9.186,-1.411),(9.158,-1.395),(9.159,-1.346),(9.146,-1.332),(9.107,-1.346),(9.03,-1.299),(9.018,-1.231),(9.038,-1.217),(9.033,-1.194),(8.997,-1.155),(9.01,-1.185),(8.994,-1.22),(8.967,-1.104),(8.867,-0.977),(8.908,-1.009),(8.923,-1.004),(8.909,-0.998),(8.936,-0.964),(8.924,-0.958),(8.895,-0.978),(8.877,-0.974),(8.857,-0.916),(8.84,-0.922),(8.826,-0.875),(8.763,-0.753),(8.75,-0.7),(8.719,-0.66),(8.696,-0.587),(8.709,-0.566),(8.717,-0.573),(8.708,-0.592),(8.751,-0.607),(8.751,-0.634),(8.772,-0.633),(8.787,-0.658),(8.806,-0.748),(8.837,-0.772),(8.844,-0.8),(8.861,-0.805),(8.853,-0.771),(8.866,-0.72),(8.915,-0.723),(8.888,-0.693),(8.888,-0.682),(8.905,-0.676),(8.929,-0.687),(8.957,-0.753),(9.005,-0.805),(8.998,-0.86),(9.011,-0.875),(9.018,-0.795),(9.048,-0.75),(9.052,-0.711),(9.087,-0.69),(9.089,-0.66),(9.101,-0.655),(9.114,-0.682),(9.113,-0.658),(9.092,-0.626),(9.101,-0.6),(9.16,-0.547),(9.178,-0.511),(9.267,-0.412),(9.306,-0.332),(9.306,-0.203),(9.341,-0.117),(9.347,-0.073),(9.334,-0.025),(9.355,0.016),(9.299,0.283),(9.309,0.325),(9.345,0.356),(9.366,0.351),(9.379,0.308),(9.367,0.25),(9.374,0.219),(9.358,0.212),(9.36,0.181),(9.38,0.205),(9.424,0.208),(9.461,0.167),(9.473,0.109),(9.488,0.098),(9.498,0.109),(9.494,0.17),(9.504,0.188),(9.566,0.168),(9.587,0.112),(9.628,0.154),(9.652,0.147),(9.663,0.127),(9.712,0.135),(9.78,0.05),(9.812,0.024),(9.759,0.126),(9.804,0.133),(9.82,0.119),(9.861,0.161),(9.909,0.188),(9.97,0.174),(10.026,0.188),(10.026,0.196),(9.956,0.2),(9.936,0.216),(9.883,0.19),(9.792,0.181),(9.747,0.196),(9.711,0.223),(9.669,0.227),(9.586,0.284),(9.566,0.318),(9.548,0.303),(9.498,0.291),(9.484,0.338),(9.459,0.36),(9.399,0.489),(9.371,0.52),(9.319,0.529),(9.306,0.544),(9.316,0.626),(9.36,0.633),(9.402,0.653),(9.447,0.647),(9.52,0.683),(9.539,0.681),(9.555,0.665),(9.559,0.622),(9.543,0.613),(9.478,0.619),(9.464,0.599),(9.516,0.604),(9.54,0.591),(9.546,0.565),(9.567,0.576),(9.573,0.599),(9.585,0.583),(9.587,0.554),(9.573,0.51),(9.583,0.482),(9.608,0.469),(9.604,0.505),(9.642,0.599),(9.625,0.639),(9.618,0.807),(9.562,0.963),(9.579,1.004),(9.642,1.022),(9.669,1.058),(9.745,1.06),(9.761,1.055),(9.775,1.033),(9.792,0.969),(9.804,0.998),(9.834,0.995),(9.866,0.978),(9.909,0.935),(9.944,0.925),(9.972,0.94),(9.981,0.997),(10.029,1.004),(11.336,0.999),(11.33,2.127),(11.322,2.166),(11.336,2.229),(11.356,2.265),(11.352,2.301),(11.619,2.31),(11.657,2.322),(11.701,2.299),(11.768,2.28),(11.966,2.289),(12.203,2.28),(12.322,2.314),(12.385,2.286),(12.44,2.299),(12.478,2.296),(12.552,2.272),(12.575,2.278),(12.615,2.257),(12.75,2.237),(12.808,2.264),(12.868,2.245),(12.876,2.257),(12.903,2.25),(12.925,2.264),(12.972,2.25),(12.997,2.26),(13.041,2.244),(13.093,2.253),(13.133,2.284),(13.164,2.283),(13.212,2.264),(13.243,2.272),(13.285,2.242),(13.298,2.216),(13.295,2.161))'),
  ('GA', 2, '((8.997,-0.628),(9.034,-0.635),(9.039,-0.744),(9.007,-0.762),(8.977,-0.751),(8.969,-0.737),(8.971,-0.696),(8.953,-0.673),(8.952,-0.643),(9.005,-0.593),(9.01,-0.611),(8.997,-0.628))'),
  ('GQ', 1, '((9.8,2.342),(9.811,2.325),(9.811,2.265),(9.824,2.249),(9.872,2.211),(9.991,2.166),(11.322,2.166),(11.33,2.127),(11.336,0.999),(10.029,1.004),(9.981,0.997),(9.972,0.94),(9.944,0.925),(9.909,0.935),(9.85,0.989),(9.804,0.998),(9.799,1.058),(9.848,1.073),(9.755,1.106),(9.704,1.1),(9.704,1.121),(9.718,1.133),(9.676,1.105),(9.642,1.062),(9.584,1.043),(9.552,1.115),(9.525,1.133),(9.507,1.138),(9.405,1.106),(9.36,1.147),(9.347,1.182),(9.374,1.2),(9.408,1.284),(9.448,1.319),(9.464,1.36),(9.465,1.415),(9.493,1.427),(9.553,1.486),(9.594,1.572),(9.615,1.588),(9.659,1.565),(9.686,1.569),(9.745,1.6),(9.724,1.599),(9.683,1.571),(9.666,1.576),(9.607,1.644),(9.617,1.671),(9.718,1.772),(9.747,1.84),(9.799,1.901),(9.81,1.935),(9.806,1.976),(9.764,2.096),(9.778,2.124),(9.786,2.248),(9.767,2.311),(9.8,2.342))'),
  ('GQ', 2, '((5.626,-1.456),(5.619,-1.433),(5.633,-1.416),(5.646,-1.438),(5.643,-1.463),(5.629,-1.476),(5.612,-1.464),(5.626,-1.456))'),
  ('GQ', 3, '((8.923,3.751),(8.959,3.701),(8.962,3.66),(8.951,3.627),(8.907,3.582),(8.897,3.554),(8.861,3.512),(8.814,3.412),(8.785,3.395),(8.775,3.317),(8.686,3.197),(8.6,3.238),(8.56,3.231),(8.528,3.249),(8.469,3.258),(8.45,3.273),(8.422,3.339),(8.435,3.402),(8.455,3.446),(8.474,3.463),(8.563,3.457),(8.58,3.463),(8.585,3.479),(8.573,3.512),(8.621,3.556),(8.628,3.648),(8.641,3.683),(8.702,3.761),(8.743,3.772),(8.737,3.758),(8.768,3.752),(8.792,3.758),(8.881,3.747),(8.909,3.758),(8.923,3.751))'),
  ('NG', 1, '((3.596,11.696),(3.648,11.726),(3.667,11.76),(3.65,11.798),(3.613,11.839),(3.604,11.906),(3.654,11.987),(3.624,12.094),(3.651,12.269),(3.642,12.518),(3.864,12.69),(3.929,12.75),(4.089,12.996),(4.124,13.234),(4.126,13.473),(4.191,13.475),(4.248,13.494),(4.406,13.641),(4.453,13.674),(4.507,13.695),(4.857,13.774),(4.925,13.733),(4.983,13.73),(5.084,13.748),(5.228,13.741),(5.274,13.752),(5.304,13.774),(5.346,13.842),(5.374,13.855),(5.522,13.88),(6.142,13.641),(6.23,13.679),(6.302,13.664),(6.369,13.626),(6.509,13.496),(6.673,13.321),(6.779,13.13),(6.838,13.063),(6.907,13.007),(6.937,12.995),(7.069,12.996),(7.137,13.047),(7.198,13.117),(7.221,13.122),(7.325,13.103),(7.392,13.113),(7.756,13.327),(7.824,13.345),(8.105,13.3),(8.201,13.226),(8.26,13.205),(8.405,13.071),(8.483,13.082),(8.534,13.065),(8.597,13.011),(8.643,12.944),(8.679,12.924),(8.943,12.847),(9.269,12.81),(9.378,12.826),(9.59,12.801),(9.618,12.806),(9.641,12.822),(9.819,13.029),(9.853,13.06),(9.892,13.076),(9.912,13.129),(9.93,13.146),(10.12,13.25),(10.162,13.267),(10.675,13.375),(10.771,13.383),(10.953,13.362),(11.44,13.364),(11.742,13.289),(11.853,13.245),(12.058,13.117),(12.116,13.103),(12.164,13.108),(12.201,13.125),(12.263,13.102),(12.269,13.086),(12.301,13.098),(12.326,13.079),(12.414,13.078),(12.473,13.064),(12.491,13.083),(12.5,13.136),(12.534,13.146),(12.548,13.165),(12.554,13.188),(12.538,13.193),(12.561,13.243),(12.603,13.28),(12.62,13.281),(12.63,13.31),(12.674,13.284),(12.69,13.312),(12.741,13.335),(12.777,13.387),(12.791,13.372),(12.805,13.373),(12.794,13.396),(12.829,13.407),(12.829,13.42),(12.87,13.461),(12.842,13.489),(12.871,13.479),(12.88,13.48),(12.884,13.496),(12.939,13.495),(13.055,13.548),(13.082,13.551),(13.077,13.535),(13.088,13.531),(13.123,13.537),(13.123,13.523),(13.144,13.551),(13.156,13.541),(13.15,13.523),(13.228,13.548),(13.246,13.571),(13.23,13.578),(13.239,13.592),(13.257,13.594),(13.259,13.629),(13.321,13.685),(13.33,13.709),(13.607,13.704),(14.065,13.078),(14.177,12.546),(14.185,12.447),(14.18,12.386),(14.189,12.37),(14.218,12.359),(14.423,12.353),(14.487,12.338),(14.514,12.323),(14.514,12.289),(14.562,12.256),(14.549,12.242),(14.604,12.204),(14.611,12.184),(14.652,12.194),(14.668,12.178),(14.67,12.167),(14.637,12.124),(14.622,12.042),(14.604,12.03),(14.627,11.95),(14.591,11.783),(14.542,11.71),(14.552,11.689),(14.581,11.683),(14.621,11.63),(14.628,11.584),(14.606,11.515),(14.594,11.496),(14.525,11.469),(14.446,11.412),(14.368,11.383),(14.279,11.302),(14.232,11.29),(14.165,11.238),(14.123,11.236),(14.053,11.265),(13.982,11.276),(13.873,11.166),(13.82,11.069),(13.782,11.047),(13.755,11.017),(13.757,10.958),(13.744,10.931),(13.566,10.679),(13.539,10.621),(13.501,10.496),(13.467,10.308),(13.445,10.245),(13.453,10.2),(13.435,10.153),(13.36,10.101),(13.248,10.079),(13.23,10.045),(13.246,9.973),(13.211,9.893),(13.213,9.87),(13.263,9.802),(13.241,9.745),(13.223,9.613),(13.195,9.542),(13.13,9.517),(13.052,9.505),(12.982,9.475),(12.929,9.416),(12.855,9.378),(12.848,9.36),(12.882,9.352),(12.891,9.332),(12.898,9.262),(12.822,9.097),(12.828,9.02),(12.806,8.832),(12.794,8.789),(12.773,8.759),(12.709,8.751),(12.678,8.679),(12.66,8.659),(12.558,8.606),(12.528,8.605),(12.482,8.623),(12.424,8.6),(12.369,8.61),(12.4,8.538),(12.404,8.496),(12.331,8.424),(12.272,8.428),(12.25,8.419),(12.227,8.386),(12.219,8.343),(12.237,8.197),(12.183,8.094),(12.198,7.975),(12.192,7.961),(12.055,7.784),(12.019,7.719),(12.009,7.676),(12.021,7.576),(11.845,7.396),(11.783,7.304),(11.737,7.263),(11.78,7.241),(11.869,7.127),(11.881,7.102),(11.872,7.079),(11.834,7.083),(11.809,7.072),(11.752,7.024),(11.741,6.997),(11.693,6.992),(11.681,6.969),(11.623,6.932),(11.562,6.876),(11.538,6.824),(11.572,6.766),(11.562,6.713),(11.51,6.612),(11.483,6.597),(11.443,6.593),(11.417,6.572),(11.389,6.474),(11.37,6.456),(11.319,6.437),(11.276,6.444),(11.255,6.43),(11.232,6.44),(11.114,6.434),(11.097,6.449),(11.077,6.497),(11.061,6.574),(11.056,6.7),(11.037,6.74),(11.003,6.767),(10.909,6.784),(10.877,6.816),(10.832,6.945),(10.621,7.044),(10.602,7.058),(10.597,7.107),(10.579,7.131),(10.552,7.066),(10.537,6.952),(10.501,6.913),(10.496,6.875),(10.238,6.871),(10.211,6.879),(10.179,6.915),(10.165,6.989),(10.157,7.005),(10.143,7.008),(9.875,6.788),(9.851,6.778),(9.789,6.795),(9.77,6.774),(9.693,6.531),(9.681,6.521),(9.603,6.515),(9.549,6.443),(9.453,6.398),(9.423,6.339),(9.395,6.322),(9.341,6.314),(9.273,6.203),(9.136,6.093),(8.994,5.944),(8.983,5.896),(8.922,5.904),(8.856,5.848),(8.845,5.831),(8.867,5.777),(8.862,5.752),(8.819,5.704),(8.832,5.678),(8.894,5.622),(8.904,5.595),(8.899,5.571),(8.851,5.514),(8.844,5.492),(8.85,5.432),(8.815,5.343),(8.826,5.295),(8.799,5.16),(8.748,5.124),(8.638,4.917),(8.602,4.881),(8.612,4.832),(8.595,4.815),(8.577,4.827),(8.549,4.804),(8.532,4.758),(8.539,4.734),(8.53,4.709),(8.469,4.712),(8.48,4.753),(8.439,4.738),(8.409,4.749),(8.422,4.848),(8.409,4.813),(8.387,4.796),(8.358,4.797),(8.332,4.821),(8.34,4.835),(8.312,4.848),(8.317,4.861),(8.308,4.872),(8.256,4.907),(8.232,4.954),(8.175,4.991),(8.244,4.916),(8.27,4.869),(8.274,4.845),(8.257,4.835),(8.305,4.777),(8.332,4.718),(8.323,4.666),(8.354,4.649),(8.357,4.626),(8.322,4.6),(8.298,4.553),(8.032,4.559),(7.979,4.539),(7.764,4.519),(7.742,4.526),(7.723,4.512),(7.757,4.505),(7.703,4.497),(7.647,4.519),(7.558,4.525),(7.572,4.539),(7.539,4.542),(7.537,4.553),(7.558,4.58),(7.537,4.608),(7.545,4.622),(7.53,4.639),(7.551,4.711),(7.528,4.699),(7.517,4.68),(7.523,4.644),(7.514,4.626),(7.531,4.601),(7.502,4.573),(7.479,4.565),(7.463,4.574),(7.454,4.553),(7.432,4.555),(7.398,4.574),(7.347,4.58),(7.312,4.608),(7.281,4.601),(7.264,4.58),(7.277,4.566),(7.271,4.56),(7.333,4.529),(7.326,4.512),(7.281,4.505),(7.19,4.612),(7.179,4.669),(7.133,4.663),(7.099,4.697),(7.072,4.758),(7.06,4.721),(7.079,4.711),(7.098,4.662),(7.147,4.64),(7.17,4.606),(7.173,4.573),(7.147,4.56),(7.185,4.519),(7.151,4.471),(7.134,4.463),(7.113,4.471),(7.113,4.451),(7.081,4.47),(7.079,4.505),(7.063,4.476),(7.079,4.443),(7.044,4.437),(7.026,4.485),(7.023,4.536),(7.002,4.58),(7.018,4.596),(7.023,4.649),(7.044,4.643),(7.017,4.676),(7.004,4.718),(6.979,4.692),(6.963,4.731),(6.956,4.684),(6.989,4.608),(6.972,4.609),(6.963,4.622),(6.949,4.615),(6.901,4.684),(6.934,4.612),(6.921,4.585),(6.928,4.574),(6.939,4.589),(6.957,4.594),(6.983,4.577),(6.976,4.484),(7.024,4.398),(7.007,4.375),(6.964,4.39),(6.97,4.375),(6.903,4.397),(6.88,4.388),(6.861,4.416),(6.866,4.451),(6.849,4.46),(6.834,4.486),(6.819,4.543),(6.844,4.598),(6.846,4.629),(6.803,4.65),(6.77,4.745),(6.767,4.77),(6.785,4.817),(6.764,4.806),(6.75,4.835),(6.716,4.835),(6.727,4.785),(6.748,4.772),(6.756,4.754),(6.772,4.663),(6.794,4.649),(6.825,4.601),(6.803,4.582),(6.796,4.56),(6.816,4.461),(6.84,4.416),(6.838,4.393),(6.871,4.361),(6.846,4.347),(6.775,4.339),(6.716,4.355),(6.722,4.44),(6.709,4.457),(6.709,4.492),(6.735,4.568),(6.736,4.608),(6.702,4.543),(6.695,4.423),(6.675,4.533),(6.654,4.512),(6.664,4.435),(6.694,4.359),(6.688,4.337),(6.613,4.337),(6.602,4.369),(6.596,4.482),(6.581,4.508),(6.551,4.505),(6.578,4.483),(6.588,4.448),(6.57,4.335),(6.52,4.323),(6.462,4.329),(6.434,4.347),(6.408,4.341),(6.415,4.322),(6.399,4.316),(6.271,4.293),(6.247,4.321),(6.267,4.363),(6.332,4.437),(6.297,4.437),(6.263,4.396),(6.242,4.498),(6.237,4.453),(6.249,4.41),(6.22,4.439),(6.202,4.443),(6.23,4.388),(6.222,4.342),(6.195,4.314),(6.195,4.3),(6.223,4.3),(6.217,4.291),(6.152,4.279),(6.127,4.286),(6.113,4.272),(6.097,4.278),(6.085,4.321),(6.105,4.375),(6.085,4.368),(6.089,4.411),(6.055,4.42),(6.04,4.406),(6.047,4.355),(6.064,4.317),(6.062,4.295),(5.997,4.319),(5.995,4.355),(6.003,4.359),(5.989,4.382),(5.989,4.416),(5.975,4.382),(5.955,4.396),(5.973,4.345),(5.961,4.334),(5.946,4.335),(5.867,4.387),(5.856,4.412),(5.866,4.437),(5.848,4.434),(5.839,4.416),(5.782,4.456),(5.77,4.471),(5.798,4.457),(5.79,4.47),(5.75,4.484),(5.595,4.636),(5.567,4.675),(5.557,4.718),(5.572,4.711),(5.572,4.73),(5.528,4.756),(5.475,4.848),(5.51,4.827),(5.469,4.887),(5.386,5.126),(5.403,5.142),(5.434,5.136),(5.475,5.095),(5.454,5.149),(5.496,5.142),(5.451,5.19),(5.444,5.163),(5.413,5.157),(5.366,5.163),(5.361,5.254),(5.34,5.344),(5.346,5.357),(5.454,5.369),(5.468,5.341),(5.489,5.369),(5.53,5.386),(5.578,5.382),(5.537,5.43),(5.534,5.476),(5.554,5.497),(5.614,5.505),(5.64,5.54),(5.596,5.514),(5.578,5.52),(5.564,5.505),(5.541,5.511),(5.517,5.499),(5.503,5.476),(5.51,5.451),(5.485,5.412),(5.469,5.408),(5.424,5.436),(5.421,5.418),(5.434,5.396),(5.376,5.399),(5.263,5.436),(5.198,5.502),(5.191,5.554),(5.23,5.582),(5.328,5.578),(5.393,5.561),(5.427,5.622),(5.44,5.628),(5.482,5.615),(5.492,5.581),(5.503,5.582),(5.51,5.602),(5.502,5.617),(5.465,5.649),(5.428,5.656),(5.396,5.606),(5.362,5.594),(5.326,5.605),(5.318,5.637),(5.339,5.706),(5.331,5.725),(5.304,5.65),(5.28,5.617),(5.18,5.583),(5.129,5.628),(5.089,5.709),(5.087,5.752),(5.103,5.793),(5.115,5.801),(5.154,5.779),(5.154,5.814),(5.185,5.842),(5.267,5.872),(5.29,5.91),(5.12,5.824),(5.055,5.767),(5.045,5.768),(5.007,5.849),(4.886,6.006),(4.826,6.043),(4.748,6.139),(4.609,6.232),(4.547,6.289),(4.405,6.359),(4.126,6.41),(3.87,6.432),(3.444,6.41),(3.421,6.414),(3.385,6.444),(3.413,6.444),(3.429,6.459),(3.44,6.423),(3.475,6.456),(3.492,6.447),(3.541,6.455),(3.571,6.479),(3.571,6.509),(3.7,6.527),(3.743,6.548),(3.762,6.585),(3.858,6.602),(3.844,6.611),(3.774,6.622),(3.664,6.57),(3.515,6.527),(3.478,6.541),(3.481,6.602),(3.43,6.558),(3.402,6.552),(3.406,6.513),(3.37,6.45),(3.389,6.42),(3.385,6.398),(3.214,6.397),(3.082,6.381),(2.928,6.389),(2.704,6.368),(2.715,6.495),(2.737,6.558),(2.731,6.642),(2.779,6.699),(2.773,6.755),(2.736,6.77),(2.724,6.8),(2.737,6.863),(2.715,6.98),(2.741,7.016),(2.776,7.03),(2.78,7.041),(2.735,7.096),(2.762,7.162),(2.741,7.408),(2.751,7.424),(2.787,7.421),(2.792,7.478),(2.721,7.587),(2.715,7.626),(2.727,7.793),(2.671,7.898),(2.687,7.934),(2.708,8.138),(2.734,8.19),(2.735,8.212),(2.697,8.321),(2.704,8.418),(2.737,8.464),(2.745,8.498),(2.723,8.783),(2.751,8.803),(2.746,8.836),(2.763,8.896),(2.748,8.915),(2.77,8.967),(2.769,9.057),(2.846,9.051),(2.888,9.075),(2.93,9.078),(2.983,9.061),(3.051,9.078),(3.076,9.095),(3.151,9.289),(3.151,9.354),(3.129,9.43),(3.133,9.457),(3.244,9.584),(3.246,9.634),(3.299,9.634),(3.332,9.652),(3.339,9.678),(3.315,9.759),(3.326,9.802),(3.453,9.853),(3.513,9.847),(3.59,9.949),(3.6,9.969),(3.606,10.054),(3.612,10.07),(3.655,10.101),(3.667,10.147),(3.656,10.175),(3.588,10.244),(3.572,10.286),(3.618,10.369),(3.626,10.407),(3.652,10.436),(3.693,10.438),(3.757,10.405),(3.772,10.408),(3.794,10.445),(3.795,10.496),(3.837,10.6),(3.837,10.655),(3.823,10.703),(3.783,10.717),(3.76,10.772),(3.73,10.808),(3.754,10.907),(3.712,11.052),(3.722,11.112),(3.687,11.12),(3.663,11.143),(3.468,11.419),(3.467,11.443),(3.505,11.557),(3.596,11.696))'),
  ('NG', 2, '((7.541,4.484),(7.585,4.485),(7.57,4.459),(7.499,4.455),(7.449,4.437),(7.343,4.447),(7.337,4.46),(7.346,4.478),(7.405,4.498),(7.47,4.471),(7.541,4.484))'),
  ('NG', 3, '((7.274,4.492),(7.332,4.492),(7.314,4.469),(7.308,4.425),(7.271,4.4),(7.182,4.382),(7.148,4.385),(7.138,4.397),(7.221,4.507),(7.229,4.533),(7.274,4.492))'),
  ('TD', 1, '((14.065,13.078),(13.607,13.704),(13.449,14.38),(13.45,14.439),(13.482,14.484),(13.544,14.511),(13.624,14.521),(13.658,14.549),(13.667,14.585),(13.66,14.624),(13.645,14.644),(13.71,14.705),(13.764,14.719),(13.772,14.763),(13.755,14.847),(13.834,15.02),(14.369,15.75),(15.466,16.895),(15.736,19.904),(15.767,19.982),(15.97,20.336),(15.954,20.375),(15.669,20.672),(15.57,20.752),(15.544,20.799),(15.536,20.844),(15.544,20.89),(15.569,20.929),(15.609,20.951),(15.301,21.401),(15.267,21.441),(15.184,21.491),(15.172,21.993),(14.98,22.996),(15.985,23.445),(23.981,19.496),(23.984,15.721),(23.973,15.691),(23.945,15.692),(23.829,15.731),(23.707,15.749),(23.593,15.749),(23.396,15.688),(23.321,15.681),(23.167,15.713),(23.095,15.704),(23.005,15.611),(22.926,15.564),(22.907,15.541),(22.899,15.51),(22.907,15.481),(22.966,15.405),(22.976,15.374),(22.958,15.202),(22.905,15.113),(22.849,15.088),(22.739,14.98),(22.715,14.899),(22.659,14.857),(22.651,14.816),(22.659,14.761),(22.68,14.712),(22.677,14.689),(22.465,14.629),(22.382,14.579),(22.363,14.543),(22.425,14.47),(22.439,14.363),(22.451,14.346),(22.418,14.306),(22.429,14.265),(22.458,14.241),(22.532,14.221),(22.546,14.14),(22.532,14.123),(22.459,14.096),(22.402,14.049),(22.215,13.957),(22.075,13.78),(22.113,13.73),(22.114,13.677),(22.132,13.639),(22.196,13.581),(22.211,13.542),(22.216,13.465),(22.276,13.376),(22.268,13.335),(22.14,13.194),(22.016,13.14),(21.964,13.098),(21.853,12.906),(21.809,12.794),(21.88,12.676),(21.936,12.639),(22.02,12.631),(22.106,12.65),(22.144,12.671),(22.205,12.743),(22.33,12.662),(22.446,12.611),(22.373,12.463),(22.408,12.4),(22.484,12.165),(22.458,12.03),(22.547,12.064),(22.585,12.071),(22.599,12.063),(22.607,12.078),(22.612,12.073),(22.537,11.681),(22.542,11.633),(22.592,11.544),(22.628,11.51),(22.743,11.466),(22.769,11.442),(22.772,11.403),(22.9,11.408),(22.915,11.396),(22.954,11.251),(22.952,11.191),(22.929,11.138),(22.922,11.087),(22.9,11.06),(22.861,10.919),(22.806,10.925),(22.683,10.974),(22.638,10.974),(22.601,10.988),(22.535,10.98),(22.512,11.001),(22.503,10.992),(22.447,10.998),(22.407,10.963),(22.319,10.939),(22.276,10.909),(22.253,10.915),(22.201,10.869),(22.176,10.816),(22.148,10.831),(22.049,10.837),(22.029,10.829),(22.018,10.81),(22.005,10.775),(22.015,10.755),(22.004,10.743),(21.926,10.72),(21.864,10.668),(21.823,10.679),(21.736,10.646),(21.723,10.637),(21.706,10.572),(21.717,10.477),(21.744,10.439),(21.751,10.412),(21.721,10.361),(21.719,10.297),(21.689,10.289),(21.656,10.234),(21.579,10.212),(21.545,10.22),(21.513,10.2),(21.485,10.164),(21.433,10.046),(21.374,9.973),(21.34,9.96),(21.271,9.987),(21.206,9.917),(21.195,9.887),(21.132,9.849),(21.105,9.774),(21.066,9.755),(21.043,9.767),(21.02,9.748),(21,9.697),(20.996,9.648),(20.976,9.631),(20.983,9.604),(20.962,9.607),(20.874,9.502),(20.841,9.484),(20.826,9.418),(20.802,9.425),(20.776,9.408),(20.758,9.377),(20.75,9.384),(20.655,9.343),(20.668,9.302),(20.572,9.308),(20.542,9.322),(20.534,9.29),(20.496,9.271),(20.513,9.224),(20.507,9.213),(20.482,9.205),(20.435,9.138),(20.412,9.142),(20.359,9.116),(20.257,9.116),(20.213,9.145),(20.155,9.116),(20.11,9.151),(20.099,9.131),(20.061,9.134),(20.031,9.11),(20.024,9.09),(20.007,9.11),(19.993,9.085),(19.929,9.063),(19.915,9.069),(19.89,9.046),(19.785,9.049),(19.7,9.021),(19.64,9.014),(19.614,9.032),(19.521,9.009),(19.421,9.017),(19.369,9),(19.305,9.021),(19.296,9.009),(19.263,9.028),(19.192,9.02),(19.169,9.002),(19.101,9.015),(19.022,8.985),(18.972,8.938),(18.923,8.918),(18.918,8.899),(18.893,8.898),(18.87,8.849),(18.887,8.836),(18.903,8.845),(18.929,8.796),(19.049,8.746),(19.124,8.675),(19.061,8.626),(19.02,8.546),(18.921,8.432),(18.901,8.389),(18.813,8.276),(18.774,8.249),(18.673,8.207),(18.639,8.178),(18.619,8.139),(18.618,8.09),(18.589,8.048),(18.508,8.031),(18.07,8.019),(17.859,7.96),(17.64,7.985),(17.581,7.941),(17.504,7.926),(17.466,7.884),(17.419,7.898),(17.386,7.87),(17.251,7.823),(17.221,7.798),(17.211,7.768),(17.189,7.764),(17.102,7.678),(17.059,7.697),(17.039,7.662),(16.997,7.667),(16.982,7.649),(16.881,7.633),(16.855,7.612),(16.847,7.592),(16.854,7.567),(16.837,7.567),(16.805,7.544),(16.782,7.541),(16.769,7.55),(16.71,7.628),(16.614,7.68),(16.613,7.748),(16.549,7.795),(16.549,7.87),(16.492,7.849),(16.451,7.792),(16.407,7.796),(16.392,7.784),(16.387,7.695),(16.371,7.673),(16.283,7.66),(16.207,7.614),(16.043,7.584),(15.976,7.515),(15.925,7.488),(15.758,7.456),(15.72,7.469),(15.668,7.516),(15.552,7.51),(15.481,7.523),(15.549,7.631),(15.562,7.69),(15.563,7.792),(15.488,7.805),(15.441,7.839),(15.406,7.922),(15.345,8.136),(15.184,8.479),(15.111,8.555),(15.052,8.644),(15.031,8.659),(14.955,8.676),(14.94,8.73),(14.899,8.774),(14.846,8.811),(14.794,8.814),(14.35,9.168),(14.321,9.243),(14.037,9.569),(13.948,9.638),(13.946,9.653),(14.007,9.739),(14.088,9.81),(14.12,9.852),(14.182,9.978),(14.441,9.995),(14.732,9.924),(14.773,9.922),(14.898,9.96),(15.033,9.943),(15.061,9.949),(15.101,9.979),(15.155,9.986),(15.215,9.984),(15.383,9.93),(15.439,9.932),(15.681,9.991),(15.638,10.03),(15.536,10.081),(15.476,10.133),(15.439,10.185),(15.301,10.312),(15.278,10.394),(15.241,10.433),(15.218,10.487),(15.144,10.516),(15.132,10.541),(15.15,10.623),(15.066,10.793),(15.063,10.831),(15.079,10.898),(15.035,10.995),(15.021,11.182),(15.033,11.26),(15.063,11.31),(15.049,11.337),(15.061,11.416),(15.076,11.453),(15.136,11.531),(15.085,11.616),(15.066,11.681),(15.076,11.722),(15.097,11.728),(15.084,11.748),(15.111,11.783),(15.08,11.851),(15.051,11.862),(15.044,11.877),(15.042,11.902),(15.063,11.927),(15.048,11.963),(15.081,11.972),(15.049,12.012),(15.053,12.038),(15.041,12.056),(15.049,12.085),(15.012,12.109),(14.965,12.092),(14.898,12.153),(14.895,12.167),(14.912,12.18),(14.898,12.207),(14.908,12.327),(14.877,12.447),(14.85,12.457),(14.864,12.495),(14.831,12.618),(14.819,12.639),(14.769,12.633),(14.752,12.669),(14.734,12.68),(14.714,12.652),(14.702,12.669),(14.717,12.702),(14.71,12.718),(14.665,12.716),(14.624,12.742),(14.618,12.759),(14.575,12.745),(14.569,12.769),(14.555,12.767),(14.549,12.818),(14.49,12.874),(14.506,12.932),(14.505,12.969),(14.435,13.07),(14.418,13.081),(14.065,13.078))')
ON CONFLICT (country_code, part) DO NOTHING;

ALTER TABLE cameroonian_locations ADD COLUMN IF NOT EXISTS country_code text NOT NULL DEFAULT 'CM';
INSERT INTO cameroonian_locations (name, city, region, latitude, longitude, category, country_code) VALUES
  ('Kyé-Ossi border post', 'Kyé-Ossi', 'Sud', 2.1719, 11.3433, 'border', 'CM'),
  ('Abang-Minko''o border post', 'Abang-Minko''o', 'Sud', 2.3000, 11.4450, 'border', 'CM'),
  ('Ntam border post', 'Ntam', 'Est', 2.1600, 13.6690, 'border', 'CM'),
  ('Ekok border post', 'Ekok', 'Sud-Ouest', 5.8000, 8.8600, 'border', 'CM'),
  ('Garoua-Boulaï border post', 'Garoua-Boulaï', 'Est', 5.8830, 14.5500, 'border', 'CM'),
  ('Kousséri border post', 'Kousséri', 'Extrême-Nord', 12.0770, 15.0310, 'border', 'CM'),
  ('Ebebiyin', 'Equatorial Guinea', 'Equatorial Guinea', 2.1510, 11.3350, 'abroad', 'GQ'),
  ('Mongomo', 'Equatorial Guinea', 'Equatorial Guinea', 1.6337, 11.3166, 'abroad', 'GQ'),
  ('Bata', 'Equatorial Guinea', 'Equatorial Guinea', 1.8700, 9.7700, 'abroad', 'GQ'),
  ('Bitam', 'Gabon', 'Gabon', 2.0837, 11.4834, 'abroad', 'GA'),
  ('Oyem', 'Gabon', 'Gabon', 1.6166, 11.5833, 'abroad', 'GA'),
  ('Libreville', 'Gabon', 'Gabon', 0.3854, 9.4580, 'abroad', 'GA'),
  ('Souanké', 'Congo', 'Congo', 2.0830, 14.1330, 'abroad', 'CG'),
  ('Brazzaville', 'Congo', 'Congo', -4.2572, 15.2827, 'abroad', 'CG'),
  ('Pointe-Noire', 'Congo', 'Congo', -4.7700, 11.8800, 'abroad', 'CG'),
  ('Calabar', 'Nigeria', 'Nigeria', 4.9604, 8.3300, 'abroad', 'NG'),
  ('Lagos', 'Nigeria', 'Nigeria', 6.4452, 3.3896, 'abroad', 'NG'),
  ('Bouar', 'Central African Republic', 'Central African Republic', 5.9500, 15.6000, 'abroad', 'CF'),
  ('Bangui', 'Central African Republic', 'Central African Republic', 4.3666, 18.5583, 'abroad', 'CF'),
  ('N''Djamena', 'Chad', 'Chad', 12.1150, 15.0472, 'abroad', 'TD'),
  ('Moundou', 'Chad', 'Chad', 8.5500, 16.0900, 'abroad', 'TD')
ON CONFLICT (name, city) DO NOTHING;

CREATE OR REPLACE FUNCTION public.country_at(p_lat double precision, p_lng double precision) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  -- Next to a known border town (about 2 km): the country of that town.
  SELECT coalesce(
    (SELECT l.country_code FROM cameroonian_locations l WHERE l.category IN ('border', 'abroad') AND abs(l.latitude - p_lat) < 0.018 AND abs(l.longitude - p_lng) < 0.018
      ORDER BY (l.latitude - p_lat) ^ 2 + (l.longitude - p_lng) ^ 2 LIMIT 1),
    (SELECT o.country_code FROM country_outlines o WHERE o.area @> point(p_lng, p_lat) LIMIT 1));
$$;

CREATE OR REPLACE FUNCTION public.crosses_border(p_from_lat double precision, p_from_lng double precision, p_to_lat double precision, p_to_lng double precision) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(country_at(p_from_lat, p_from_lng) <> country_at(p_to_lat, p_to_lng), false);
$$;

CREATE TABLE IF NOT EXISTS border_crossings (
  id text PRIMARY KEY,
  near_country text NOT NULL DEFAULT 'CM', far_country text NOT NULL, far_name text NOT NULL,
  place text NOT NULL, far_town text NOT NULL,             -- place: "name, city" in the list of places
  currency text NOT NULL,
  papers text[] NOT NULL DEFAULT '{}', vehicle_papers text[] NOT NULL DEFAULT '{}',
  advisory text,                                          -- shown to the passenger
  status text NOT NULL DEFAULT 'unknown' CHECK (status IN ('unknown', 'open', 'closed')),
  note text, source text, contact text, partner text,       -- partner: who drives on from the other side
  checked_at timestamptz, checked_by uuid
);
ALTER TABLE border_crossings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON border_crossings FROM anon, authenticated;
INSERT INTO border_crossings (id, far_country, far_name, place, far_town, currency, papers, vehicle_papers, advisory, status, note, source) VALUES
  ('kye-ossi-ebebiyin', 'GQ', 'Equatorial Guinea', 'Kyé-Ossi border post, Kyé-Ossi', 'Ebebiyin', 'XAF', '{"Biometric passport","Visa, unless you are a citizen of a CEMAC country","Yellow fever vaccination card"}', '{"Carte grise","CEMAC pink card (insurance)"}',
    'Papers have been checked strictly there since September 2026 and foreigners have been sent back. Ask the consulate before you leave.', 'unknown', NULL, NULL),
  ('kye-ossi-bitam', 'GA', 'Gabon', 'Kyé-Ossi border post, Kyé-Ossi', 'Bitam', 'XAF', '{"Passport","Visa, unless you are a citizen of a CEMAC country","Yellow fever vaccination card"}', '{"Carte grise","CEMAC pink card (insurance)"}', NULL, 'unknown', NULL, NULL),
  ('abang-minkoo', 'GA', 'Gabon', 'Abang-Minko''o border post, Abang-Minko''o', 'Bitam', 'XAF', '{"Passport","Visa, unless you are a citizen of a CEMAC country","Yellow fever vaccination card"}', '{"Carte grise","CEMAC pink card (insurance)"}', NULL, 'unknown', NULL, NULL),
  ('ntam', 'CG', 'Congo', 'Ntam border post, Ntam', 'Souanké', 'XAF', '{"Passport","Visa, unless you are a citizen of a CEMAC country","Yellow fever vaccination card"}', '{"Carte grise","CEMAC pink card (insurance)"}', NULL, 'unknown', NULL, NULL),
  ('ekok', 'NG', 'Nigeria', 'Ekok border post, Ekok', 'Mfum', 'NGN', '{"Passport","Yellow fever vaccination card"}', '{"Carte grise","ECOWAS brown card (insurance)"}',
    'Some governments advise against travel near this border. Read the advice of your own country first.', 'unknown', NULL, NULL),
  ('garoua-boulai', 'CF', 'Central African Republic', 'Garoua-Boulaï border post, Garoua-Boulaï', 'Bouar', 'XAF', '{"Passport","Visa, unless you are a citizen of a CEMAC country","Yellow fever vaccination card"}', '{"Carte grise","CEMAC pink card (insurance)"}',
    'Governments advise against travel near this border.', 'closed', 'Not offered: safety', 'Travel advice of France and Canada, 2026'),
  ('kousseri', 'TD', 'Chad', 'Kousséri border post, Kousséri', 'N''Djamena', 'XAF', '{"Passport","Visa, unless you are a citizen of a CEMAC country","Yellow fever vaccination card"}', '{"Carte grise","CEMAC pink card (insurance)"}',
    'Governments advise against travel near this border.', 'closed', 'Not offered: safety', 'Travel advice of France and Canada, 2026')
ON CONFLICT (id) DO NOTHING;

-- How often a trip abroad is asked for: a number per day, nothing about people.
CREATE TABLE IF NOT EXISTS border_demand (day date NOT NULL DEFAULT current_date, far_country text NOT NULL, asked int NOT NULL DEFAULT 1, PRIMARY KEY (day, far_country));
ALTER TABLE border_demand ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON border_demand FROM anon, authenticated;

-- 'open' counts for 30 days after the last check, then it must be checked again.
CREATE OR REPLACE FUNCTION public.crossing_state(p_status text, p_checked timestamptz) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN p_status = 'open' AND coalesce(p_checked, '-infinity') < now() - interval '30 days' THEN 'unknown' ELSE p_status END;
$$;

CREATE OR REPLACE FUNCTION public.crossing_json(b border_crossings) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('id', b.id, 'far_country', b.far_country, 'far_name', b.far_name, 'place', b.place, 'far_town', b.far_town, 'currency', b.currency, 'papers', b.papers, 'advisory', b.advisory,
    'state', crossing_state(b.status, b.checked_at), 'checked_on', b.checked_at::date, 'partner', b.partner);
$$;

CREATE OR REPLACE FUNCTION public.border_posts() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(crossing_json(b) ORDER BY b.far_name, b.id), '[]') FROM border_crossings b);
END $$;

-- The trip crosses a border: which posts lead there, and on which side we drive.
CREATE OR REPLACE FUNCTION public.border_plan(p_from_lat double precision, p_from_lng double precision, p_to_lat double precision, p_to_lng double precision) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a text; z text; far text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  a := country_at(p_from_lat, p_from_lng); z := country_at(p_to_lat, p_to_lng);
  IF a IS NULL OR z IS NULL OR a = z THEN RETURN NULL; END IF;
  far := CASE WHEN a = 'CM' THEN z ELSE a END;
  INSERT INTO border_demand (far_country) VALUES (far) ON CONFLICT (day, far_country) DO UPDATE SET asked = border_demand.asked + 1;
  RETURN jsonb_build_object('direction', CASE WHEN a = 'CM' THEN 'out' WHEN z = 'CM' THEN 'in' ELSE 'abroad' END, 'far_country', far,
    'far_name', coalesce((SELECT b.far_name FROM border_crossings b WHERE b.far_country = far LIMIT 1), far),
    'posts', CASE WHEN 'CM' IN (a, z) THEN (SELECT coalesce(jsonb_agg(crossing_json(b) ORDER BY crossing_state(b.status, b.checked_at) <> 'open', b.id), '[]') FROM border_crossings b WHERE b.far_country = far) ELSE '[]'::jsonb END);
END $$;

-- No MboaExpress ride goes across, whichever way it is booked.
CREATE OR REPLACE FUNCTION public.guard_cross_border() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.status IN ('completed', 'cancelled') OR (NEW.pickup_lat, NEW.pickup_lng, NEW.destination_lat, NEW.destination_lng) IS NOT DISTINCT FROM (OLD.pickup_lat, OLD.pickup_lng, OLD.destination_lat, OLD.destination_lng)) THEN RETURN NEW; END IF;
  IF crosses_border(NEW.pickup_lat, NEW.pickup_lng, NEW.destination_lat, NEW.destination_lng) THEN RAISE EXCEPTION 'CROSS_BORDER: this trip crosses a border, book the ride to the border post'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_cross_border ON ride_requests;
CREATE TRIGGER guard_cross_border BEFORE INSERT OR UPDATE OF pickup_lat, pickup_lng, destination_lat, destination_lng ON ride_requests FOR EACH ROW EXECUTE FUNCTION guard_cross_border();
SELECT pg_temp.patch('quote_trip', '  SELECT * INTO est FROM trip_estimate(', $p$  IF crosses_border(p_pickup_lat, p_pickup_lng, p_dest_lat, p_dest_lng) THEN RAISE EXCEPTION 'CROSS_BORDER: this trip crosses a border, book the ride to the border post'; END IF;
  SELECT * INTO est FROM trip_estimate($p$);
SELECT pg_temp.patch('channel_quote', '  SELECT * INTO est FROM trip_estimate(', $p$  IF crosses_border(p_from_lat, p_from_lng, p_to_lat, p_to_lng) THEN RAISE EXCEPTION 'INTERCITY_USE_APP'; END IF;
  SELECT * INTO est FROM trip_estimate($p$);

CREATE OR REPLACE FUNCTION public.admin_check_crossing(p_id text, p_status text, p_source text, p_note text DEFAULT NULL, p_contact text DEFAULT NULL, p_partner text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF p_status IS NULL OR p_status NOT IN ('open', 'closed', 'unknown') THEN RAISE EXCEPTION 'STATUS: choose open, closed or not known'; END IF;
  IF length(btrim(coalesce(p_source, ''))) < 5 THEN RAISE EXCEPTION 'SOURCE: write who confirmed it'; END IF;
  UPDATE border_crossings SET status = p_status, source = left(btrim(p_source), 200), note = left(nullif(btrim(p_note), ''), 300), contact = left(nullif(btrim(p_contact), ''), 120),
    partner = left(nullif(btrim(p_partner), ''), 120), checked_at = now(), checked_by = auth.uid() WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND: this crossing does not exist'; END IF;
  PERFORM siem_log('admin_action', 'medium', auth.uid(), 'Border crossing ' || p_id || ' set to ' || p_status, jsonb_build_object('source', left(p_source, 100)), 'audit');
END $$;

-- ===========================================================================
-- 6. One page for the team, one daily job, rights
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.admin_rules() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'licences', (SELECT coalesce(jsonb_object_agg(kind, to_jsonb(l) - 'kind' - 'recorded_by'), '{}') FROM platform_licences l),
    'papers', (SELECT jsonb_build_object('from', verification_setting('transport_from') #>> '{}', 'drivers', count(*), 'missing', count(*) FILTER (WHERE cardinality(driver_papers_missing(p.id)) > 0))
                 FROM profiles p WHERE p.role = 'driver' AND p.provider_status IN ('approved', 'active')),
    'tax', (SELECT value FROM app_settings WHERE key = 'driver_tax'),
    'months', (SELECT coalesce(jsonb_agg(jsonb_build_object('month', x.month, 'rides', x.n, 'drivers', x.d, 'fares', x.f, 'tax', x.a, 'collected', x.c, 'pay_by', (x.month + interval '1 month')::date + coalesce((SELECT (value ->> 'pay_day')::int FROM app_settings WHERE key = 'driver_tax'), 15) - 1,
                   'paid_on', r.paid_on, 'reference', r.reference, 'paid', r.amount) ORDER BY x.month DESC), '[]')
                 FROM (SELECT month, count(*) n, count(DISTINCT driver_id) d, sum(fare) f, sum(amount) a, coalesce(sum(amount) FILTER (WHERE status = 'collected'), 0) c FROM driver_tax GROUP BY 1 ORDER BY 1 DESC LIMIT 12) x LEFT JOIN tax_remittances r ON r.month = x.month),
    'crossings', (SELECT coalesce(jsonb_agg(crossing_json(b) || jsonb_build_object('note', b.note, 'source', b.source, 'contact', b.contact, 'vehicle_papers', b.vehicle_papers) ORDER BY b.far_name, b.id), '[]') FROM border_crossings b),
    'demand', (SELECT coalesce(jsonb_object_agg(far_country, n), '{}') FROM (SELECT far_country, sum(asked) n FROM border_demand WHERE day > current_date - 30 GROUP BY 1) d));
END $$;

-- Every morning: drivers whose papers ran out go offline, others are warned
-- in time, and the tax of cash rides is collected where the wallet allows it.
CREATE OR REPLACE FUNCTION public.rules_sweep() RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE p record; n int := 0; d date := (verification_setting('transport_from') #>> '{}')::date; soon int; en boolean;
BEGIN
  FOR p IN SELECT id, is_online, language, driver_papers_missing(id) AS missing FROM profiles WHERE role = 'driver' AND provider_status IN ('approved', 'active') LOOP
    en := lower(coalesce(p.language, 'fr')) LIKE 'en%';
    SELECT min(x.e - current_date) INTO soon FROM (SELECT max(expiry_date) AS e FROM provider_documents WHERE provider_id = p.id AND verification_status = 'verified' AND document_file_path IS NOT NULL AND expiry_date IS NOT NULL
      AND (document_type IN ('driving_licence', 'insurance') OR coalesce(verification_setting('transport_documents'), '[]') ? document_type) GROUP BY document_type) x WHERE x.e >= current_date;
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
END $$;
SELECT pg_temp.patch('ensure_timers', '(''mboa-dispatch-clean'',', '(''mboa-rules'', ''10 5 * * *'', ''SELECT public.rules_sweep()''),
    (''mboa-dispatch-clean'',');
SELECT public.ensure_timers();
SELECT pg_temp.patch('export_my_data', $p$('driver_loyalty', 'driver_id', 'loyalty')$p$, $p$('driver_loyalty', 'driver_id', 'loyalty'), ('driver_tax', 'driver_id', 'tax_withheld'), ('tax_attestations', 'driver_id', 'tax_attestations')$p$);

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['driver_papers_missing(uuid)', 'driver_papers_block(uuid)', 'driver_paper_open(uuid,text)', 'guard_driver_online()', 'busy_fare(int,text,text,boolean,timestamptz,boolean,numeric)', 'driver_tax_on(int,text)', 'collect_driver_tax(uuid)',
    'record_driver_earning()', 'country_at(double precision,double precision)', 'crosses_border(double precision,double precision,double precision,double precision)', 'crossing_state(text,timestamptz)', 'crossing_json(border_crossings)', 'guard_cross_border()', 'rules_sweep()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['my_start()', 'admin_review_paper(uuid,boolean,text)', 'admin_set_papers_date(date)', 'admin_save_licence(text,text,text,date,date)', 'admin_record_fare_cap(text,text,date,date,date,numeric,int,int,text,numeric)',
    'admin_record_tax_payment(date,int,date,text)', 'admin_set_driver_tax(boolean,numeric,numeric,numeric,text)', 'admin_tax_rows(date)', 'admin_save_attestation(uuid,date,text)', 'border_posts()', 'border_plan(double precision,double precision,double precision,double precision)',
    'admin_check_crossing(text,text,text,text,text,text)', 'admin_rules()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
  END LOOP;
END $$;
