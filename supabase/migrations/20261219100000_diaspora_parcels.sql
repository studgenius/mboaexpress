/*
  Diaspora parcels, phase 1: delivery in Cameroon of parcels that partner
  freight forwarders bring from abroad.

  - A forwarder is a partner business (vendors) with category 'forwarder'.
    It applies, signs its contract and is activated like any partner.
  - At its Douala depot it registers each parcel that has arrived (one by
    one or as a list): recipient, address, weight, contents, duties. The
    recipient gets an SMS with a tracking link and the amount to pay.
  - The recipient pays duties + delivery + service in the app (wallet, so
    mobile money or a top-up from family abroad), or the forwarder records
    that it was prepaid by the sender or paid at its counter.
  - Home delivery: a courier accepts (the 4-digit code is issued then and
    sent to the recipient), the forwarder confirms the handover at the
    depot, the courier says "I'm at the door", the recipient gives the
    code. Pickup at the depot: the code is issued when the parcel is ready
    and the forwarder types it at the counter.
  - Money: duties go to the forwarder's balance (it pays customs through
    its broker); the courier earns its share of the delivery fee; the
    service fee and commission stay with MboaExpress. When the forwarder
    collected the money itself, it owes the delivery and service fees.

  Only the forwarder's members, the courier, the recipient (matched by phone)
  and admins see a parcel. Every change goes through the functions below.
  Safe to run more than once.
*/

-- ---------------------------------------------------------------------------
-- Settings and the forwarder category
-- ---------------------------------------------------------------------------
INSERT INTO public.app_settings (key, value)
VALUES ('parcels', jsonb_build_object(
  'enabled', true,
  'delivery_base', 1000,       -- FCFA
  'per_km', 150,               -- FCFA per km from the depot
  'included_kg', 5,
  'per_extra_kg', 100,         -- FCFA per kg above included_kg
  'service_fee', 300,          -- FCFA per parcel (tracking, SMS, payment)
  'courier_commission_pct', 15 -- MboaExpress share of the delivery fee
))
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.parcel_setting(p_key text, p_default numeric) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT CASE WHEN jsonb_typeof(value -> p_key) = 'number' THEN (value ->> p_key)::numeric
                               WHEN jsonb_typeof(value -> p_key) = 'boolean' THEN CASE WHEN (value ->> p_key)::boolean THEN 1 ELSE 0 END END
                   FROM app_settings WHERE key = 'parcels'), p_default);
$$;
REVOKE ALL ON FUNCTION public.parcel_setting(text, numeric) FROM PUBLIC, anon, authenticated;

ALTER TABLE public.vendors DROP CONSTRAINT IF EXISTS vendors_category_check;
ALTER TABLE public.vendors ADD CONSTRAINT vendors_category_check
  CHECK (category IN ('supermarket', 'bakery', 'restaurant', 'bar', 'pharmacy', 'grocery', 'forwarder', 'other'));

CREATE OR REPLACE FUNCTION public.apply_vendor(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v vendors%ROWTYPE; cat text := coalesce(p ->> 'category', 'other');
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF EXISTS (SELECT 1 FROM vendor_members m JOIN vendors x ON x.id = m.vendor_id WHERE m.user_id = auth.uid() AND x.status NOT IN ('rejected')) THEN
    RAISE EXCEPTION 'ALREADY_APPLIED: you already have a partner business';
  END IF;
  IF length(trim(coalesce(p ->> 'name', ''))) < 2 OR length(trim(coalesce(p ->> 'address', ''))) < 3 OR length(trim(coalesce(p ->> 'contact_name', ''))) < 2 THEN
    RAISE EXCEPTION 'MISSING_DETAILS: business name, address and contact person are required';
  END IF;
  IF length(regexp_replace(coalesce(p ->> 'phone', ''), '\D', '', 'g')) < 8 THEN RAISE EXCEPTION 'PHONE_REQUIRED'; END IF;
  IF cat NOT IN ('supermarket', 'bakery', 'restaurant', 'bar', 'pharmacy', 'grocery', 'forwarder', 'other') THEN cat := 'other'; END IF;
  INSERT INTO vendors (owner_id, name, category, description, address, city, lat, lng, phone, email, contact_name, contact_title, rccm, niu, opening_hours, contract_language, commission_pct, payout_frequency)
  VALUES (auth.uid(), left(trim(p ->> 'name'), 80), cat, left(nullif(trim(coalesce(p ->> 'description', '')), ''), 500), left(trim(p ->> 'address'), 200),
          left(coalesce(nullif(trim(p ->> 'city'), ''), 'Douala'), 60), NULLIF(p ->> 'lat', '')::double precision, NULLIF(p ->> 'lng', '')::double precision,
          left(regexp_replace(p ->> 'phone', '[^\d+]', '', 'g'), 20), left(nullif(trim(coalesce(p ->> 'email', '')), ''), 120),
          left(trim(p ->> 'contact_name'), 80), left(nullif(trim(coalesce(p ->> 'contact_title', '')), ''), 80),
          left(nullif(trim(coalesce(p ->> 'rccm', '')), ''), 60), left(nullif(trim(coalesce(p ->> 'niu', '')), ''), 30),
          left(nullif(trim(coalesce(p ->> 'opening_hours', '')), ''), 120), CASE WHEN p ->> 'contract_language' = 'en' THEN 'en' ELSE 'fr' END,
          coalesce(((SELECT value FROM app_settings WHERE key = 'vendors') ->> 'default_commission_pct')::numeric, 15),
          coalesce((SELECT value FROM app_settings WHERE key = 'vendors') ->> 'payout_frequency', 'weekly'))
  RETURNING * INTO v;
  INSERT INTO vendor_members (vendor_id, user_id, role) VALUES (v.id, auth.uid(), 'owner');
  RETURN jsonb_build_object('id', v.id, 'status', v.status);
END $$;
REVOKE ALL ON FUNCTION public.apply_vendor(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apply_vendor(jsonb) TO authenticated;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.parcel_shipments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref text NOT NULL UNIQUE,
  forwarder_id uuid NOT NULL REFERENCES public.vendors(id) ON DELETE RESTRICT,
  forwarder_ref text,                           -- the forwarder's own tracking or air waybill number
  sender_name text NOT NULL,
  sender_country text,
  recipient_name text NOT NULL,
  recipient_phone text NOT NULL,
  recipient_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  delivery_mode text NOT NULL DEFAULT 'home' CHECK (delivery_mode IN ('home', 'pickup')),
  address text,
  lat double precision,
  lng double precision,
  address_note text,
  description text NOT NULL,
  pieces integer NOT NULL DEFAULT 1 CHECK (pieces BETWEEN 1 AND 50),
  weight_kg numeric(7,2) NOT NULL CHECK (weight_kg > 0 AND weight_kg <= 500),
  declared_value integer NOT NULL DEFAULT 0 CHECK (declared_value >= 0),
  duties_amount integer NOT NULL DEFAULT 0 CHECK (duties_amount >= 0),
  distance_km numeric(6,1),
  delivery_fee integer NOT NULL DEFAULT 0 CHECK (delivery_fee >= 0),
  service_fee integer NOT NULL DEFAULT 0 CHECK (service_fee >= 0),
  payment_status text NOT NULL DEFAULT 'due' CHECK (payment_status IN ('due', 'paid', 'prepaid', 'paid_at_counter')),
  paid_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  paid_at timestamptz,
  status text NOT NULL DEFAULT 'awaiting_payment' CHECK (status IN
    ('awaiting_payment', 'ready', 'assigned', 'out_for_delivery', 'delivered', 'collected', 'held', 'returned', 'cancelled')),
  hold_reason text,
  courier_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  courier_earning integer,
  assigned_at timestamptz,
  handed_over_at timestamptz,
  arrived_at timestamptz,
  delivered_at timestamptz,
  proof_path text,
  track_token text NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (forwarder_id, forwarder_ref)
);
CREATE INDEX IF NOT EXISTS parcel_shipments_forwarder_idx ON public.parcel_shipments (forwarder_id, created_at DESC);
CREATE INDEX IF NOT EXISTS parcel_shipments_recipient_idx ON public.parcel_shipments (recipient_user_id) WHERE recipient_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS parcel_shipments_open_idx ON public.parcel_shipments (created_at) WHERE status = 'ready' AND delivery_mode = 'home';
ALTER TABLE public.parcel_shipments ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.parcel_events (
  id bigserial PRIMARY KEY,
  shipment_id uuid NOT NULL REFERENCES public.parcel_shipments(id) ON DELETE CASCADE,
  kind text NOT NULL,
  note text,
  actor uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS parcel_events_shipment_idx ON public.parcel_events (shipment_id, created_at);
ALTER TABLE public.parcel_events ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.parcel_codes (
  shipment_id uuid PRIMARY KEY REFERENCES public.parcel_shipments(id) ON DELETE CASCADE,
  code text NOT NULL CHECK (code ~ '^\d{4}$'),
  attempts integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  issued_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.parcel_codes ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.vendor_ledger ADD COLUMN IF NOT EXISTS shipment_id uuid REFERENCES public.parcel_shipments(id) ON DELETE SET NULL;

CREATE OR REPLACE FUNCTION public.can_see_parcel(p_shipment uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM parcel_shipments s WHERE s.id = p_shipment AND (
    s.recipient_user_id = auth.uid() OR s.courier_id = auth.uid() OR public.is_vendor_member(s.forwarder_id) OR public.is_admin()));
$$;
REVOKE ALL ON FUNCTION public.can_see_parcel(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_see_parcel(uuid) TO authenticated;

DROP POLICY IF EXISTS "Parcel parties read parcels" ON public.parcel_shipments;
CREATE POLICY "Parcel parties read parcels" ON public.parcel_shipments FOR SELECT TO authenticated
  USING (recipient_user_id = auth.uid() OR courier_id = auth.uid() OR public.is_vendor_member(forwarder_id) OR public.is_admin());
DROP POLICY IF EXISTS "Parcel parties read events" ON public.parcel_events;
CREATE POLICY "Parcel parties read events" ON public.parcel_events FOR SELECT TO authenticated USING (public.can_see_parcel(shipment_id));
-- Only the recipient reads the code (the forwarder and courier type it).
DROP POLICY IF EXISTS "Recipient reads the parcel code" ON public.parcel_codes;
CREATE POLICY "Recipient reads the parcel code" ON public.parcel_codes FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM parcel_shipments s WHERE s.id = shipment_id AND s.recipient_user_id = auth.uid()
                 AND s.status IN ('ready', 'assigned', 'out_for_delivery')));
REVOKE INSERT, UPDATE, DELETE ON public.parcel_shipments, public.parcel_events, public.parcel_codes FROM anon, authenticated;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.parcel_log(p_shipment uuid, p_kind text, p_note text DEFAULT NULL) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO parcel_events (shipment_id, kind, note, actor) VALUES (p_shipment, p_kind, left(p_note, 300), auth.uid());
$$;
REVOKE ALL ON FUNCTION public.parcel_log(uuid, text, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.parcel_sms(p_shipment uuid, p_body text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ph text;
BEGIN
  SELECT recipient_phone INTO ph FROM parcel_shipments WHERE id = p_shipment;
  IF length(regexp_replace(coalesce(ph, ''), '\D', '', 'g')) >= 8 THEN
    INSERT INTO channel_outbox (channel, phone, body) VALUES ('sms', public.channel_phone(ph), left(p_body, 480));
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.parcel_sms(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.parcel_amount_due(s parcel_shipments) RETURNS integer
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN s.payment_status = 'due' THEN s.duties_amount + s.delivery_fee + s.service_fee ELSE 0 END;
$$;

CREATE OR REPLACE FUNCTION public.parcel_track_url(p_token text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT rtrim(coalesce(public.errand_setting('app_url') #>> '{}', 'https://mboaexpress.cm'), '/') || '/?parcel=' || p_token;
$$;
REVOKE ALL ON FUNCTION public.parcel_track_url(text) FROM PUBLIC, anon, authenticated;

/** Issue (or renew) the handover code and text it to the recipient. */
CREATE OR REPLACE FUNCTION public.parcel_issue_code(p_shipment uuid, p_why text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c text := public.new_handover_code(); s parcel_shipments;
BEGIN
  INSERT INTO parcel_codes (shipment_id, code) VALUES (p_shipment, c)
  ON CONFLICT (shipment_id) DO UPDATE SET code = EXCLUDED.code, attempts = 0, locked_until = NULL, issued_at = now();
  SELECT * INTO s FROM parcel_shipments WHERE id = p_shipment;
  PERFORM public.parcel_sms(p_shipment, CASE p_why
    WHEN 'pickup' THEN format('MboaExpress: votre colis %s est prêt à retirer chez %s. Code de retrait : %s (à donner au guichet seulement).',
      s.ref, (SELECT name FROM vendors WHERE id = s.forwarder_id), c)
    ELSE format('MboaExpress: %s va livrer votre colis %s. Code de livraison : %s, à donner au livreur seulement en recevant le colis.',
      coalesce((SELECT split_part(full_name, ' ', 1) FROM profiles WHERE id = s.courier_id), 'Un livreur'), s.ref, c) END);
  RETURN c;
END $$;
REVOKE ALL ON FUNCTION public.parcel_issue_code(uuid, text) FROM PUBLIC, anon, authenticated;

/** Delivery and service fees from the depot to the address. */
CREATE OR REPLACE FUNCTION public.parcel_fees(p_vendor uuid, p_mode text, p_lat double precision, p_lng double precision, p_weight numeric)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v vendors%ROWTYPE; km numeric; fee int := 0;
BEGIN
  SELECT * INTO v FROM vendors WHERE id = p_vendor;
  IF p_mode = 'home' THEN
    km := CASE WHEN v.lat IS NOT NULL AND p_lat IS NOT NULL THEN round((public.geo_distance_m(v.lat, v.lng, p_lat, p_lng) / 1000 * 1.3)::numeric, 1) ELSE 5 END;
    fee := public.parcel_setting('delivery_base', 1000) + public.parcel_setting('per_km', 150) * km
         + public.parcel_setting('per_extra_kg', 100) * greatest(0, ceil(p_weight - public.parcel_setting('included_kg', 5)));
    fee := (ceil(fee / 50.0) * 50)::int;
  END IF;
  RETURN jsonb_build_object('distance_km', km, 'delivery_fee', fee, 'service_fee', public.parcel_setting('service_fee', 300)::int);
END $$;
REVOKE ALL ON FUNCTION public.parcel_fees(uuid, text, double precision, double precision, numeric) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.forwarder_check(p_vendor uuid) RETURNS vendors
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v vendors%ROWTYPE;
BEGIN
  SELECT * INTO v FROM vendors WHERE id = p_vendor;
  IF v.id IS NULL OR NOT public.is_vendor_member(p_vendor) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF v.category <> 'forwarder' THEN RAISE EXCEPTION 'NOT_A_FORWARDER: only freight forwarder partners register parcels'; END IF;
  IF v.status <> 'active' THEN RAISE EXCEPTION 'NOT_ACTIVE: your partner account is not active yet'; END IF;
  RETURN v;
END $$;
REVOKE ALL ON FUNCTION public.forwarder_check(uuid) FROM PUBLIC, anon, authenticated;

/** The forwarder owes MboaExpress the fees it collected itself (prepaid, paid at counter). */
CREATE OR REPLACE FUNCTION public.parcel_forwarder_owes(s parcel_shipments) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE owed int := s.delivery_fee + s.service_fee;
BEGIN
  IF owed <= 0 THEN RETURN; END IF;
  UPDATE vendors SET balance = balance - owed WHERE id = s.forwarder_id;
  INSERT INTO vendor_ledger (vendor_id, direction, amount, kind, shipment_id, description)
  VALUES (s.forwarder_id, 'debit', owed, 'parcel_fees', s.id, format('Parcel %s: delivery %s + service %s FCFA collected by you', s.ref, s.delivery_fee, s.service_fee));
END $$;
REVOKE ALL ON FUNCTION public.parcel_forwarder_owes(parcel_shipments) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Forwarder: register, update, hand over, counter pick-up
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.forwarder_register_parcel(p_vendor uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v vendors; s parcel_shipments; f jsonb; v_ref text; mode text := CASE WHEN p ->> 'delivery_mode' = 'pickup' THEN 'pickup' ELSE 'home' END;
  phone text := left(regexp_replace(coalesce(p ->> 'recipient_phone', ''), '[^\d+]', '', 'g'), 20);
  w numeric := NULLIF(p ->> 'weight_kg', '')::numeric; pay text := CASE WHEN coalesce((p ->> 'prepaid')::boolean, false) THEN 'prepaid' ELSE 'due' END;
BEGIN
  IF public.parcel_setting('enabled', 1) <= 0 THEN RAISE EXCEPTION 'PARCELS_PAUSED'; END IF;
  v := public.forwarder_check(p_vendor);
  IF length(trim(coalesce(p ->> 'recipient_name', ''))) < 2 THEN RAISE EXCEPTION 'RECIPIENT_REQUIRED: name of the person receiving'; END IF;
  IF length(regexp_replace(phone, '\D', '', 'g')) < 8 THEN RAISE EXCEPTION 'PHONE_REQUIRED: phone of the person receiving'; END IF;
  IF length(trim(coalesce(p ->> 'sender_name', ''))) < 2 THEN RAISE EXCEPTION 'SENDER_REQUIRED: name of the sender'; END IF;
  IF length(trim(coalesce(p ->> 'description', ''))) < 3 THEN RAISE EXCEPTION 'CONTENTS_REQUIRED: describe the contents'; END IF;
  IF w IS NULL OR w <= 0 OR w > 500 THEN RAISE EXCEPTION 'INVALID_WEIGHT: weight in kg, up to 500'; END IF;
  IF mode = 'home' AND length(trim(coalesce(p ->> 'address', ''))) < 3 THEN RAISE EXCEPTION 'ADDRESS_REQUIRED: delivery address'; END IF;
  f := public.parcel_fees(v.id, mode, NULLIF(p ->> 'lat', '')::double precision, NULLIF(p ->> 'lng', '')::double precision, w);
  LOOP
    v_ref := 'P-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 7));
    EXIT WHEN NOT EXISTS (SELECT 1 FROM parcel_shipments x WHERE x.ref = v_ref);
  END LOOP;
  INSERT INTO parcel_shipments (ref, forwarder_id, forwarder_ref, sender_name, sender_country, recipient_name, recipient_phone, recipient_user_id,
    delivery_mode, address, lat, lng, address_note, description, pieces, weight_kg, declared_value, duties_amount, distance_km, delivery_fee, service_fee,
    payment_status, paid_at, status, created_by)
  VALUES (v_ref, v.id, left(nullif(trim(coalesce(p ->> 'forwarder_ref', '')), ''), 60), left(trim(p ->> 'sender_name'), 80),
    left(nullif(trim(coalesce(p ->> 'sender_country', '')), ''), 60), left(trim(p ->> 'recipient_name'), 80), phone, public.channel_user(phone),
    mode, CASE WHEN mode = 'home' THEN left(trim(p ->> 'address'), 200) END,
    CASE WHEN mode = 'home' THEN NULLIF(p ->> 'lat', '')::double precision END, CASE WHEN mode = 'home' THEN NULLIF(p ->> 'lng', '')::double precision END,
    left(nullif(trim(coalesce(p ->> 'address_note', '')), ''), 200), left(trim(p ->> 'description'), 300),
    least(greatest(coalesce(NULLIF(p ->> 'pieces', '')::int, 1), 1), 50), w,
    greatest(coalesce(NULLIF(p ->> 'declared_value', '')::int, 0), 0), greatest(coalesce(NULLIF(p ->> 'duties_amount', '')::int, 0), 0),
    (f ->> 'distance_km')::numeric, (f ->> 'delivery_fee')::int, (f ->> 'service_fee')::int,
    pay, CASE WHEN pay = 'prepaid' THEN now() END, CASE WHEN pay = 'prepaid' THEN 'ready' ELSE 'awaiting_payment' END, auth.uid())
  RETURNING * INTO s;
  PERFORM public.parcel_log(s.id, 'registered', format('At %s depot%s', v.name, CASE WHEN s.forwarder_ref IS NOT NULL THEN ' (' || s.forwarder_ref || ')' ELSE '' END));
  IF pay = 'prepaid' THEN
    PERFORM public.parcel_forwarder_owes(s);
    PERFORM public.parcel_log(s.id, 'prepaid', 'Paid by the sender');
  END IF;
  PERFORM public.parcel_sms(s.id, format('MboaExpress: un colis de %s vous attend (%s, %s kg), via %s. %s Suivi : %s',
    split_part(s.sender_name, ' ', 1), s.ref, trim(to_char(s.weight_kg, 'FM9990.0')), v.name,
    CASE WHEN pay = 'prepaid' THEN CASE WHEN mode = 'home' THEN 'Déjà payé : nous le livrons bientôt.' ELSE 'Déjà payé.' END
         ELSE format('À payer : %s FCFA (droits, livraison, service), dans l''app ou au guichet.', public.parcel_amount_due(s)) END,
    public.parcel_track_url(s.track_token)));
  IF s.status = 'ready' AND mode = 'pickup' THEN PERFORM public.parcel_issue_code(s.id, 'pickup'); END IF;
  RETURN jsonb_build_object('id', s.id, 'ref', s.ref, 'status', s.status, 'amount_due', public.parcel_amount_due(s),
    'delivery_fee', s.delivery_fee, 'service_fee', s.service_fee, 'track_token', s.track_token);
END $$;
REVOKE ALL ON FUNCTION public.forwarder_register_parcel(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.forwarder_register_parcel(uuid, jsonb) TO authenticated;

/** A list (e.g. from a manifest): each row is registered on its own; errors are reported per row. */
CREATE OR REPLACE FUNCTION public.forwarder_register_parcels(p_vendor uuid, p_rows jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r jsonb; out jsonb := '[]'::jsonb; i int := 0; res jsonb;
BEGIN
  PERFORM public.forwarder_check(p_vendor);
  IF jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) > 200 THEN RAISE EXCEPTION 'TOO_MANY_ROWS: up to 200 parcels at a time'; END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
    i := i + 1;
    BEGIN
      res := public.forwarder_register_parcel(p_vendor, r);
      out := out || jsonb_build_array(jsonb_build_object('row', i, 'ok', true, 'ref', res ->> 'ref', 'amount_due', res -> 'amount_due'));
    EXCEPTION WHEN OTHERS THEN
      out := out || jsonb_build_array(jsonb_build_object('row', i, 'ok', false, 'error', regexp_replace(SQLERRM, '^[A-Z_]+: ?', '')));
    END;
  END LOOP;
  RETURN out;
END $$;
REVOKE ALL ON FUNCTION public.forwarder_register_parcels(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.forwarder_register_parcels(uuid, jsonb) TO authenticated;

/** Forwarder actions: set_duties, hold, release, paid_at_counter, return. */
CREATE OR REPLACE FUNCTION public.forwarder_update_parcel(p_shipment uuid, p_action text, p_value text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s parcel_shipments; amt int;
BEGIN
  SELECT * INTO s FROM parcel_shipments WHERE id = p_shipment FOR UPDATE;
  IF s.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  PERFORM public.forwarder_check(s.forwarder_id);
  CASE p_action
  WHEN 'set_duties' THEN
    IF s.payment_status <> 'due' OR s.status NOT IN ('awaiting_payment', 'held') THEN RAISE EXCEPTION 'TOO_LATE: the parcel is already paid'; END IF;
    amt := NULLIF(regexp_replace(coalesce(p_value, ''), '\D', '', 'g'), '')::int;
    IF amt IS NULL OR amt > 10000000 THEN RAISE EXCEPTION 'INVALID_AMOUNT'; END IF;
    UPDATE parcel_shipments SET duties_amount = amt, updated_at = now() WHERE id = s.id RETURNING * INTO s;
    PERFORM public.parcel_log(s.id, 'duties_set', format('Duties %s FCFA', amt));
    PERFORM public.parcel_sms(s.id, format('MboaExpress: colis %s, montant à payer mis à jour : %s FCFA. Suivi : %s', s.ref, public.parcel_amount_due(s), public.parcel_track_url(s.track_token)));
  WHEN 'hold' THEN
    IF s.status NOT IN ('awaiting_payment', 'ready') THEN RAISE EXCEPTION 'INVALID_STEP: a courier already has it'; END IF;
    IF length(trim(coalesce(p_value, ''))) < 3 THEN RAISE EXCEPTION 'REASON_REQUIRED'; END IF;
    UPDATE parcel_shipments SET status = 'held', hold_reason = left(trim(p_value), 200), updated_at = now() WHERE id = s.id;
    DELETE FROM parcel_codes WHERE shipment_id = s.id;
    PERFORM public.parcel_log(s.id, 'held', p_value);
    PERFORM public.parcel_sms(s.id, format('MboaExpress: votre colis %s est retenu : %s. Nous vous écrivons dès qu''il est libéré.', s.ref, left(trim(p_value), 120)));
  WHEN 'release' THEN
    IF s.status <> 'held' THEN RAISE EXCEPTION 'INVALID_STEP'; END IF;
    UPDATE parcel_shipments SET status = CASE WHEN payment_status = 'due' THEN 'awaiting_payment' ELSE 'ready' END, hold_reason = NULL, updated_at = now()
     WHERE id = s.id RETURNING * INTO s;
    PERFORM public.parcel_log(s.id, 'released', NULL);
    IF s.status = 'ready' AND s.delivery_mode = 'pickup' THEN PERFORM public.parcel_issue_code(s.id, 'pickup');
    ELSE PERFORM public.parcel_sms(s.id, format('MboaExpress: votre colis %s est libéré. Suivi : %s', s.ref, public.parcel_track_url(s.track_token))); END IF;
  WHEN 'paid_at_counter' THEN
    IF s.payment_status <> 'due' OR s.status <> 'awaiting_payment' THEN RAISE EXCEPTION 'INVALID_STEP: nothing to pay'; END IF;
    UPDATE parcel_shipments SET payment_status = 'paid_at_counter', paid_at = now(), status = 'ready', updated_at = now() WHERE id = s.id RETURNING * INTO s;
    PERFORM public.parcel_forwarder_owes(s);
    PERFORM public.parcel_log(s.id, 'paid_at_counter', NULL);
    IF s.delivery_mode = 'pickup' THEN PERFORM public.parcel_issue_code(s.id, 'pickup'); END IF;
  WHEN 'return' THEN
    IF s.status NOT IN ('awaiting_payment', 'ready', 'held') THEN RAISE EXCEPTION 'INVALID_STEP: a courier already has it'; END IF;
    IF s.payment_status = 'paid' THEN RAISE EXCEPTION 'PAID: the recipient paid in the app; contact MboaExpress to refund first'; END IF;
    UPDATE parcel_shipments SET status = 'returned', hold_reason = left(nullif(trim(coalesce(p_value, '')), ''), 200), updated_at = now() WHERE id = s.id;
    DELETE FROM parcel_codes WHERE shipment_id = s.id;
    PERFORM public.parcel_log(s.id, 'returned', p_value);
  ELSE RAISE EXCEPTION 'INVALID_ACTION';
  END CASE;
  SELECT * INTO s FROM parcel_shipments WHERE id = p_shipment;
  RETURN jsonb_build_object('status', s.status, 'amount_due', public.parcel_amount_due(s));
END $$;
REVOKE ALL ON FUNCTION public.forwarder_update_parcel(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.forwarder_update_parcel(uuid, text, text) TO authenticated;

/** At the depot: the forwarder hands the parcel to the courier who accepted it (checks the name). */
CREATE OR REPLACE FUNCTION public.forwarder_handover(p_shipment uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s parcel_shipments;
BEGIN
  SELECT * INTO s FROM parcel_shipments WHERE id = p_shipment FOR UPDATE;
  IF s.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  PERFORM public.forwarder_check(s.forwarder_id);
  IF s.status <> 'assigned' THEN RAISE EXCEPTION 'INVALID_STEP: no courier has accepted this parcel'; END IF;
  UPDATE parcel_shipments SET status = 'out_for_delivery', handed_over_at = now(), updated_at = now() WHERE id = s.id;
  PERFORM public.parcel_log(s.id, 'handed_over', 'To ' || coalesce((SELECT full_name FROM profiles WHERE id = s.courier_id), 'the courier'));
  PERFORM public.parcel_sms(s.id, format('MboaExpress: votre colis %s est en route. Gardez votre code de livraison pour le livreur.', s.ref));
  RETURN jsonb_build_object('status', 'out_for_delivery');
END $$;
REVOKE ALL ON FUNCTION public.forwarder_handover(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.forwarder_handover(uuid) TO authenticated;

/** Shared code check for both handovers: counted attempts, a lock, an alert. */
CREATE OR REPLACE FUNCTION public.parcel_check_code(p_shipment uuid, p_code text, p_who uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c parcel_codes; max_tries int := public.handover_setting('max_attempts', 5)::int; lock_min int := public.handover_setting('lock_minutes', 10)::int;
BEGIN
  SELECT * INTO c FROM parcel_codes WHERE shipment_id = p_shipment FOR UPDATE;
  IF c.shipment_id IS NULL THEN RAISE EXCEPTION 'NO_CODE: call support'; END IF;
  IF c.locked_until IS NOT NULL AND c.locked_until > now() THEN
    RETURN jsonb_build_object('status', 'locked', 'retry_in_s', ceil(extract(epoch FROM c.locked_until - now())));
  END IF;
  IF c.code = regexp_replace(coalesce(p_code, ''), '\D', '', 'g') THEN
    UPDATE parcel_codes SET attempts = 0, locked_until = NULL WHERE shipment_id = p_shipment;
    RETURN jsonb_build_object('status', 'ok');
  END IF;
  IF c.attempts + 1 >= max_tries THEN
    UPDATE parcel_codes SET attempts = 0, locked_until = now() + make_interval(mins => lock_min) WHERE shipment_id = p_shipment;
    PERFORM public.parcel_log(p_shipment, 'code_locked', format('%s wrong codes', max_tries));
    PERFORM public.siem_log('suspicious_activity', 'high', p_who, format('%s wrong parcel codes in a row', max_tries),
      jsonb_build_object('shipment_id', p_shipment), 'detector', 'parcel_code_failures:' || p_shipment,
      'Call the recipient to check the parcel reached the right person.');
    RETURN jsonb_build_object('status', 'locked', 'retry_in_s', lock_min * 60);
  END IF;
  UPDATE parcel_codes SET attempts = attempts + 1 WHERE shipment_id = p_shipment;
  RETURN jsonb_build_object('status', 'wrong_code', 'remaining', max_tries - c.attempts - 1);
END $$;
REVOKE ALL ON FUNCTION public.parcel_check_code(uuid, text, uuid) FROM PUBLIC, anon, authenticated;

/** Pick-up at the depot: the forwarder types the recipient's code. */
CREATE OR REPLACE FUNCTION public.forwarder_collect(p_shipment uuid, p_code text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s parcel_shipments; r jsonb;
BEGIN
  SELECT * INTO s FROM parcel_shipments WHERE id = p_shipment FOR UPDATE;
  IF s.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  PERFORM public.forwarder_check(s.forwarder_id);
  IF s.delivery_mode <> 'pickup' OR s.status <> 'ready' THEN RAISE EXCEPTION 'INVALID_STEP: not ready for pick-up'; END IF;
  r := public.parcel_check_code(s.id, p_code, auth.uid());
  IF r ->> 'status' <> 'ok' THEN RETURN r; END IF;
  UPDATE parcel_shipments SET status = 'collected', delivered_at = now(), updated_at = now() WHERE id = s.id;
  PERFORM public.parcel_log(s.id, 'collected', NULL);
  PERFORM public.parcel_sms(s.id, format('MboaExpress: colis %s retiré. Merci !', s.ref));
  RETURN jsonb_build_object('status', 'collected');
END $$;
REVOKE ALL ON FUNCTION public.forwarder_collect(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.forwarder_collect(uuid, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- Recipient: pay in the app
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.pay_parcel(p_shipment uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s parcel_shipments; amt int;
BEGIN
  SELECT * INTO s FROM parcel_shipments WHERE id = p_shipment FOR UPDATE;
  IF s.id IS NULL OR s.recipient_user_id IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF s.payment_status <> 'due' OR s.status <> 'awaiting_payment' THEN RETURN jsonb_build_object('status', s.status, 'already', true); END IF;
  amt := public.parcel_amount_due(s);
  PERFORM public.errand_wallet(auth.uid(), NULL, 'debit', amt, 'PCL-' || s.ref, 'MboaExpress Wallet', format('Parcel %s: duties %s + delivery %s + service %s FCFA', s.ref, s.duties_amount, s.delivery_fee, s.service_fee));
  IF s.duties_amount > 0 THEN
    UPDATE vendors SET balance = balance + s.duties_amount WHERE id = s.forwarder_id;
    INSERT INTO vendor_ledger (vendor_id, direction, amount, kind, shipment_id, description)
    VALUES (s.forwarder_id, 'credit', s.duties_amount, 'parcel_duties', s.id, format('Parcel %s: duties paid by the recipient', s.ref));
  END IF;
  UPDATE parcel_shipments SET payment_status = 'paid', paid_by = auth.uid(), paid_at = now(), status = 'ready', updated_at = now() WHERE id = s.id;
  PERFORM public.parcel_log(s.id, 'paid', format('%s FCFA from the wallet', amt));
  IF s.delivery_mode = 'pickup' THEN PERFORM public.parcel_issue_code(s.id, 'pickup'); END IF;
  RETURN jsonb_build_object('status', 'ready', 'paid', amt);
END $$;
REVOKE ALL ON FUNCTION public.pay_parcel(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pay_parcel(uuid) TO authenticated;

/** A recipient who signs up later with the same phone sees their parcels. */
CREATE OR REPLACE FUNCTION public.claim_my_parcels() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ph text; n int;
BEGIN
  SELECT public.channel_phone(phone) INTO ph FROM profiles WHERE id = auth.uid();
  IF coalesce(ph, '') = '' THEN RETURN 0; END IF;
  UPDATE parcel_shipments SET recipient_user_id = auth.uid()
   WHERE recipient_user_id IS NULL AND public.channel_phone(recipient_phone) = ph AND created_at > now() - interval '60 days';
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.claim_my_parcels() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_my_parcels() TO authenticated;

-- ---------------------------------------------------------------------------
-- Courier
-- ---------------------------------------------------------------------------
/** Open home deliveries, without the recipient's name or phone until accepted. */
CREATE OR REPLACE FUNCTION public.parcel_open_jobs() RETURNS TABLE (
  id uuid, ref text, forwarder text, depot text, area text, distance_km numeric, weight_kg numeric, pieces int, earning int, created_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.errand_driver_ok('vendor') THEN RETURN; END IF;
  RETURN QUERY
  SELECT s.id, s.ref, v.name, split_part(v.address, ',', 1), split_part(s.address, ',', 1), s.distance_km, s.weight_kg, s.pieces,
         (s.delivery_fee - round(s.delivery_fee * public.parcel_setting('courier_commission_pct', 15) / 100.0))::int, s.created_at
    FROM parcel_shipments s JOIN vendors v ON v.id = s.forwarder_id
   WHERE s.status = 'ready' AND s.delivery_mode = 'home' AND s.courier_id IS NULL
   ORDER BY s.created_at LIMIT 30;
END $$;
REVOKE ALL ON FUNCTION public.parcel_open_jobs() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.parcel_open_jobs() TO authenticated;

CREATE OR REPLACE FUNCTION public.accept_parcel(p_shipment uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s parcel_shipments;
BEGIN
  IF NOT public.errand_driver_ok('vendor') THEN RAISE EXCEPTION 'NOT_APPROVED: deliveries are for approved drivers with Errands switched on' USING ERRCODE = '42501'; END IF;
  IF public.is_isolated(auth.uid()) THEN RAISE EXCEPTION 'RESTRICTED: account restricted' USING ERRCODE = '42501'; END IF;
  IF EXISTS (SELECT 1 FROM parcel_shipments WHERE courier_id = auth.uid() AND status IN ('assigned', 'out_for_delivery'))
     OR EXISTS (SELECT 1 FROM errands WHERE driver_id = auth.uid() AND status NOT IN ('delivered', 'cancelled')) THEN
    RAISE EXCEPTION 'BUSY: finish your current delivery first';
  END IF;
  SELECT * INTO s FROM parcel_shipments WHERE id = p_shipment FOR UPDATE;
  IF s.id IS NULL OR s.status <> 'ready' OR s.delivery_mode <> 'home' OR s.courier_id IS NOT NULL THEN RAISE EXCEPTION 'TAKEN: someone else took it'; END IF;
  UPDATE parcel_shipments SET courier_id = auth.uid(), status = 'assigned', assigned_at = now(), updated_at = now() WHERE id = s.id;
  PERFORM public.parcel_log(s.id, 'assigned', coalesce((SELECT full_name FROM profiles WHERE id = auth.uid()), 'Courier'));
  PERFORM public.parcel_issue_code(s.id, 'home');
  RETURN jsonb_build_object('status', 'assigned');
END $$;
REVOKE ALL ON FUNCTION public.accept_parcel(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_parcel(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.release_parcel(p_shipment uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s parcel_shipments;
BEGIN
  SELECT * INTO s FROM parcel_shipments WHERE id = p_shipment AND courier_id = auth.uid() FOR UPDATE;
  IF s.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF s.status <> 'assigned' THEN RAISE EXCEPTION 'TOO_LATE: you already have the parcel; deliver it or call support'; END IF;
  UPDATE parcel_shipments SET courier_id = NULL, status = 'ready', assigned_at = NULL, updated_at = now() WHERE id = s.id;
  DELETE FROM parcel_codes WHERE shipment_id = s.id;
  PERFORM public.parcel_log(s.id, 'released_by_courier', NULL);
  RETURN jsonb_build_object('status', 'ready');
END $$;
REVOKE ALL ON FUNCTION public.release_parcel(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.release_parcel(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.parcel_at_door(p_shipment uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s parcel_shipments; dist double precision; radius int := public.handover_setting('arrival_radius_m', 400)::int;
BEGIN
  SELECT * INTO s FROM parcel_shipments WHERE id = p_shipment AND courier_id = auth.uid() FOR UPDATE;
  IF s.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF s.status <> 'out_for_delivery' THEN RAISE EXCEPTION 'INVALID_STEP: collect the parcel at the depot first'; END IF;
  IF s.arrived_at IS NOT NULL THEN RETURN jsonb_build_object('status', 'at_door', 'already', true); END IF;
  dist := public.my_distance_to(s.lat, s.lng);
  IF dist IS NOT NULL AND dist > radius THEN
    RAISE EXCEPTION 'TOO_FAR: you are about % m from the delivery address. Tap again when you are at the door.', (round(dist / 50) * 50)::int;
  END IF;
  UPDATE parcel_shipments SET arrived_at = now(), updated_at = now() WHERE id = s.id;
  PERFORM public.parcel_log(s.id, 'at_door', CASE WHEN dist IS NULL THEN 'position not shared' END);
  PERFORM public.parcel_sms(s.id, format('MboaExpress: votre livreur est à la porte avec le colis %s. Donnez-lui votre code de livraison %s en recevant le colis.',
    s.ref, coalesce((SELECT code FROM parcel_codes WHERE shipment_id = s.id), '----')));
  RETURN jsonb_build_object('status', 'at_door');
END $$;
REVOKE ALL ON FUNCTION public.parcel_at_door(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.parcel_at_door(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.deliver_parcel(p_shipment uuid, p_code text, p_proof text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s parcel_shipments; r jsonb; share int;
BEGIN
  SELECT * INTO s FROM parcel_shipments WHERE id = p_shipment AND courier_id = auth.uid() FOR UPDATE;
  IF s.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF s.status = 'delivered' THEN RETURN jsonb_build_object('status', 'delivered', 'already', true); END IF;
  IF s.status <> 'out_for_delivery' THEN RAISE EXCEPTION 'INVALID_STEP'; END IF;
  IF s.arrived_at IS NULL THEN RAISE EXCEPTION 'AT_DOOR_FIRST: tap "I''m at the door" first, so the recipient is asked for the code'; END IF;
  IF p_proof IS NOT NULL AND p_proof NOT LIKE 'parcel/' || s.id::text || '/%' THEN RAISE EXCEPTION 'INVALID_PHOTO'; END IF;
  r := public.parcel_check_code(s.id, p_code, auth.uid());
  IF r ->> 'status' <> 'ok' THEN RETURN r; END IF;
  share := (s.delivery_fee - round(s.delivery_fee * public.parcel_setting('courier_commission_pct', 15) / 100.0))::int;
  UPDATE parcel_shipments SET status = 'delivered', delivered_at = now(), courier_earning = share, proof_path = coalesce(p_proof, proof_path), updated_at = now()
   WHERE id = s.id;
  PERFORM public.errand_wallet(auth.uid(), NULL, 'credit', share, 'PCE-' || s.ref, 'Parcel earning', format('Parcel %s delivered: %s FCFA', s.ref, share));
  PERFORM public.parcel_log(s.id, 'delivered', NULL);
  PERFORM public.parcel_sms(s.id, format('MboaExpress: colis %s livré. Merci !', s.ref));
  RETURN jsonb_build_object('status', 'delivered', 'earning', share);
END $$;
REVOKE ALL ON FUNCTION public.deliver_parcel(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.deliver_parcel(uuid, text, text) TO authenticated;

/** The courier sees the address and recipient of the parcel they accepted. */
CREATE OR REPLACE FUNCTION public.my_parcel_job() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('id', s.id, 'ref', s.ref, 'status', s.status, 'recipient_name', s.recipient_name, 'recipient_phone', s.recipient_phone,
    'address', s.address, 'lat', s.lat, 'lng', s.lng, 'address_note', s.address_note, 'pieces', s.pieces, 'weight_kg', s.weight_kg,
    'description', s.description, 'arrived_at', s.arrived_at,
    'earning', (s.delivery_fee - round(s.delivery_fee * public.parcel_setting('courier_commission_pct', 15) / 100.0))::int,
    'forwarder', v.name, 'depot', v.address, 'depot_lat', v.lat, 'depot_lng', v.lng, 'depot_phone', v.phone)
  FROM parcel_shipments s JOIN vendors v ON v.id = s.forwarder_id
  WHERE s.courier_id = auth.uid() AND s.status IN ('assigned', 'out_for_delivery')
  ORDER BY s.assigned_at DESC LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.my_parcel_job() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_parcel_job() TO authenticated;

-- ---------------------------------------------------------------------------
-- Public tracking page (?parcel=<token>), no code and no phone on it
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.parcel_public(p_token text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('ref', s.ref, 'status', s.status, 'recipient', split_part(s.recipient_name, ' ', 1), 'sender', split_part(s.sender_name, ' ', 1),
    'sender_country', s.sender_country, 'forwarder', v.name, 'depot', split_part(v.address, ',', 1), 'mode', s.delivery_mode,
    'area', split_part(s.address, ',', 1), 'weight_kg', s.weight_kg, 'pieces', s.pieces,
    'amount_due', public.parcel_amount_due(s), 'duties', s.duties_amount, 'delivery_fee', s.delivery_fee, 'service_fee', s.service_fee,
    'payment_status', s.payment_status, 'hold_reason', CASE WHEN s.status = 'held' THEN s.hold_reason END,
    'courier', CASE WHEN s.courier_id IS NOT NULL THEN (SELECT split_part(full_name, ' ', 1) FROM profiles WHERE id = s.courier_id) END,
    'at_door', s.status = 'out_for_delivery' AND s.arrived_at IS NOT NULL, 'delivered_at', s.delivered_at,
    'events', (SELECT jsonb_agg(jsonb_build_object('kind', e.kind, 'at', e.created_at) ORDER BY e.created_at) FROM parcel_events e WHERE e.shipment_id = s.id))
  FROM parcel_shipments s JOIN vendors v ON v.id = s.forwarder_id
  WHERE length(coalesce(p_token, '')) = 64 AND s.track_token = p_token AND s.created_at > now() - interval '90 days';
$$;
REVOKE ALL ON FUNCTION public.parcel_public(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.parcel_public(text) TO anon, authenticated;

-- Delivery photos: errand-photos bucket is private; parcels use their own folder in it.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'errand-photos') THEN
    DROP POLICY IF EXISTS "Couriers upload parcel photos" ON storage.objects;
    CREATE POLICY "Couriers upload parcel photos" ON storage.objects FOR INSERT TO authenticated
      WITH CHECK (bucket_id = 'errand-photos' AND (storage.foldername(name))[1] = 'parcel'
        AND EXISTS (SELECT 1 FROM public.parcel_shipments s WHERE s.id::text = (storage.foldername(name))[2] AND s.courier_id = auth.uid()));
    DROP POLICY IF EXISTS "Parcel parties read parcel photos" ON storage.objects;
    CREATE POLICY "Parcel parties read parcel photos" ON storage.objects FOR SELECT TO authenticated
      USING (bucket_id = 'errand-photos' AND (storage.foldername(name))[1] = 'parcel'
        AND EXISTS (SELECT 1 FROM public.parcel_shipments s WHERE s.id::text = (storage.foldername(name))[2] AND public.can_see_parcel(s.id)));
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Parcel deliveries count as errand income in the driver's Finances & tax.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.driver_finances(p_from date, p_to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid := auth.uid(); f date := least(p_from, p_to); t date := greatest(p_from, p_to);
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF t - f > 731 THEN RAISE EXCEPTION 'PERIOD_TOO_LONG'; END IF;
  RETURN (
    WITH rc AS (SELECT * FROM trip_receipts WHERE driver_id = me AND issued_at >= f AND issued_at < t + 1),
         tp AS (SELECT * FROM ride_tips WHERE driver_id = me AND created_at >= f AND created_at < t + 1 AND status <> 'pledged'),
         er AS (SELECT delivered_at, delivery_fee, driver_earning FROM errands WHERE driver_id = me AND status = 'delivered' AND delivered_at >= f AND delivered_at < t + 1
                UNION ALL
                SELECT delivered_at, delivery_fee, courier_earning FROM parcel_shipments WHERE courier_id = me AND status = 'delivered' AND delivered_at >= f AND delivered_at < t + 1),
         et AS (SELECT * FROM errand_tips WHERE driver_id = me AND created_at >= f AND created_at < t + 1 AND status <> 'pledged'),
         ps AS (SELECT * FROM wallet_transactions WHERE user_id = me AND created_at >= f AND created_at < t + 1 AND status = 'completed' AND reference LIKE 'PLAN-%'),
         mt AS (SELECT to_char(issued_at, 'YYYY-MM') m, count(*) n, sum(fare) g, sum(commission) c, sum(driver_earning) ne FROM rc GROUP BY 1),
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
      'errand_commission', (SELECT coalesce(sum(delivery_fee - coalesce(driver_earning, 0)), 0) FROM er),
      'errand_earnings', (SELECT coalesce(sum(driver_earning), 0) FROM er),
      'errand_tips', (SELECT coalesce(sum(amount), 0) FROM et),
      'passes', (SELECT coalesce(sum(amount), 0) FROM ps),
      'cash_fares', (SELECT coalesce(sum(fare), 0) FROM rc WHERE coalesce(payment_method, 'Cash') ILIKE 'cash%'),
      'digital_fares', (SELECT coalesce(sum(fare), 0) FROM rc WHERE coalesce(payment_method, 'Cash') NOT ILIKE 'cash%'),
      'distance_km', (SELECT coalesce(round(sum(distance_km), 1), 0) FROM rc),
      'paid_out', (SELECT coalesce(sum(amount), 0) FROM driver_payouts WHERE driver_id = me AND status = 'paid' AND processed_at >= f AND processed_at < t + 1),
      'tax_withheld', 0,
      'monthly', (SELECT coalesce(jsonb_agg(jsonb_build_object('month', coalesce(mt.m, me_.m), 'trips', coalesce(mt.n, 0), 'gross', coalesce(mt.g, 0),
                    'commission', coalesce(mt.c, 0), 'net', coalesce(mt.ne, 0), 'errands', coalesce(me_.n, 0), 'errand_net', coalesce(me_.ne, 0))
                    ORDER BY coalesce(mt.m, me_.m)), '[]'::jsonb)
                  FROM mt FULL OUTER JOIN me_ ON me_.m = mt.m),
      'by_method', (SELECT coalesce(jsonb_object_agg(pm, g), '{}'::jsonb) FROM (SELECT coalesce(payment_method, 'Cash') pm, sum(fare) g FROM rc GROUP BY 1) x),
      'driver', (SELECT jsonb_build_object('name', full_name, 'phone', phone, 'tax_id', tax_id) FROM profiles WHERE id = me)
    ));
END $$;
REVOKE ALL ON FUNCTION public.driver_finances(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_finances(date, date) TO authenticated;
