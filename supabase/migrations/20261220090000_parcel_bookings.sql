/*
  Diaspora parcels, proof of concept of the full journey: the sender abroad
  books in the app.

  1. The sender (any signed-in user, typically in Europe) picks a partner
     forwarder that accepts bookings, says who receives the parcel, what is
     in it, its estimated weight and air or sea. The app shows the estimated
     freight (the forwarder's rate per kg, paid to the forwarder at drop-off)
     and the Cameroon delivery and service fees, which the sender can pay now
     from the wallet so the recipient has nothing to pay but duties.
  2. The forwarder receives it at its depot abroad (actual weight), ships it
     (flight or vessel reference), and registers its arrival in Douala with
     the duties. From there the phase 1 flow runs unchanged: payment if
     anything is due, then delivery with the code or pick-up at the depot.
  3. Sender and recipient follow every step; the recipient gets SMS at each
     stage. The sender can cancel while the parcel is not yet at the depot;
     fees paid in the app are refunded.

  The sender sees the parcel's tracking, never the recipient's code.
  Safe to run more than once.
*/

ALTER TABLE public.parcel_shipments
  ADD COLUMN IF NOT EXISTS origin text NOT NULL DEFAULT 'depot',
  ADD COLUMN IF NOT EXISTS sender_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS transport text,
  ADD COLUMN IF NOT EXISTS est_weight_kg numeric(7,2),
  ADD COLUMN IF NOT EXISTS freight_estimate_eur numeric(9,2),
  ADD COLUMN IF NOT EXISTS fees_prepaid_in_app boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS shipment_ref text,
  ADD COLUMN IF NOT EXISTS received_origin_at timestamptz,
  ADD COLUMN IF NOT EXISTS shipped_at timestamptz,
  ADD COLUMN IF NOT EXISTS arrived_at_depot timestamptz;

DO $$ BEGIN
  ALTER TABLE public.parcel_shipments ADD CONSTRAINT parcel_shipments_origin_check CHECK (origin IN ('depot', 'booked'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE public.parcel_shipments ADD CONSTRAINT parcel_shipments_transport_check CHECK (transport IS NULL OR transport IN ('air', 'sea'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER TABLE public.parcel_shipments DROP CONSTRAINT IF EXISTS parcel_shipments_status_check;
ALTER TABLE public.parcel_shipments ADD CONSTRAINT parcel_shipments_status_check CHECK (status IN
  ('booked', 'received_origin', 'in_transit', 'awaiting_payment', 'ready', 'assigned', 'out_for_delivery', 'delivered', 'collected', 'held', 'returned', 'cancelled'));
CREATE INDEX IF NOT EXISTS parcel_shipments_sender_idx ON public.parcel_shipments (sender_user_id) WHERE sender_user_id IS NOT NULL;

INSERT INTO public.app_settings (key, value) VALUES ('fx', jsonb_build_object('EUR_XAF', 655.957)) ON CONFLICT (key) DO NOTHING;

-- What is still due: duties, plus the Cameroon fees unless the sender paid them in the app.
CREATE OR REPLACE FUNCTION public.parcel_amount_due(s parcel_shipments) RETURNS integer
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN s.payment_status = 'due'
    THEN s.duties_amount + CASE WHEN s.fees_prepaid_in_app THEN 0 ELSE s.delivery_fee + s.service_fee END ELSE 0 END;
$$;

-- The sender reads their parcels too (not the code).
DROP POLICY IF EXISTS "Parcel parties read parcels" ON public.parcel_shipments;
CREATE POLICY "Parcel parties read parcels" ON public.parcel_shipments FOR SELECT TO authenticated
  USING (recipient_user_id = auth.uid() OR sender_user_id = auth.uid() OR courier_id = auth.uid() OR public.is_vendor_member(forwarder_id) OR public.is_admin());
CREATE OR REPLACE FUNCTION public.can_see_parcel(p_shipment uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM parcel_shipments s WHERE s.id = p_shipment AND (
    s.recipient_user_id = auth.uid() OR s.sender_user_id = auth.uid() OR s.courier_id = auth.uid() OR public.is_vendor_member(s.forwarder_id) OR public.is_admin()));
$$;

/** Forwarders that take bookings, with their rates and drop-off address (public partner info). */
CREATE OR REPLACE FUNCTION public.parcel_forwarders() RETURNS TABLE (
  id uuid, name text, depot text, dropoff text, rate_air_eur numeric, rate_sea_eur numeric, departures text, corridors jsonb, regulated_agent boolean, insured boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT v.id, v.name, v.address, nullif(v.profile ->> 'dropoff_address', ''),
         CASE WHEN (v.profile ->> 'rate_air_eur') ~ '^\d+(\.\d+)?$' THEN (v.profile ->> 'rate_air_eur')::numeric END,
         CASE WHEN (v.profile ->> 'rate_sea_eur') ~ '^\d+(\.\d+)?$' THEN (v.profile ->> 'rate_sea_eur')::numeric END,
         nullif(v.profile ->> 'departures', ''), coalesce(v.profile -> 'corridors', '[]'::jsonb),
         coalesce((v.profile ->> 'regulated_agent')::boolean, false), coalesce((v.profile ->> 'insurance')::boolean, false)
    FROM vendors v
   WHERE v.category = 'forwarder' AND v.status = 'active' AND coalesce(v.profile ->> 'accepts_bookings', 'true') <> 'false'
   ORDER BY v.featured DESC NULLS LAST, v.name;
$$;
REVOKE ALL ON FUNCTION public.parcel_forwarders() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.parcel_forwarders() TO authenticated;

/** Quote for the booking form: estimated freight and the Cameroon fees. */
CREATE OR REPLACE FUNCTION public.parcel_quote(p_vendor uuid, p_transport text, p_weight numeric, p_mode text, p_lat double precision DEFAULT NULL, p_lng double precision DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE f record; fees jsonb; rate numeric; fx numeric := coalesce(((SELECT value FROM app_settings WHERE key = 'fx') ->> 'EUR_XAF')::numeric, 655.957);
BEGIN
  SELECT * INTO f FROM public.parcel_forwarders() x WHERE x.id = p_vendor;
  IF f.id IS NULL THEN RAISE EXCEPTION 'FORWARDER_UNAVAILABLE: this forwarder does not take bookings'; END IF;
  IF p_weight IS NULL OR p_weight <= 0 OR p_weight > 500 THEN RAISE EXCEPTION 'INVALID_WEIGHT: weight in kg, up to 500'; END IF;
  rate := CASE WHEN p_transport = 'sea' THEN f.rate_sea_eur ELSE f.rate_air_eur END;
  fees := public.parcel_fees(p_vendor, CASE WHEN p_mode = 'pickup' THEN 'pickup' ELSE 'home' END, p_lat, p_lng, p_weight);
  RETURN fees || jsonb_build_object('rate_eur', rate, 'freight_eur', round(rate * p_weight, 2),
    'freight_xaf', CASE WHEN rate IS NOT NULL THEN (round(rate * p_weight * fx / 50) * 50)::int END, 'eur_xaf', fx);
END $$;
REVOKE ALL ON FUNCTION public.parcel_quote(uuid, text, numeric, text, double precision, double precision) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.parcel_quote(uuid, text, numeric, text, double precision, double precision) TO authenticated;

/** The sender books a parcel from abroad. */
CREATE OR REPLACE FUNCTION public.book_parcel(p_vendor uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v vendors%ROWTYPE; s parcel_shipments; q jsonb; v_ref text; mode text := CASE WHEN p ->> 'delivery_mode' = 'pickup' THEN 'pickup' ELSE 'home' END;
  tr text := CASE WHEN p ->> 'transport' = 'sea' THEN 'sea' ELSE 'air' END;
  phone text := left(regexp_replace(coalesce(p ->> 'recipient_phone', ''), '[^\d+]', '', 'g'), 20);
  w numeric := NULLIF(p ->> 'weight_kg', '')::numeric; pay_now boolean := coalesce(p ->> 'pay_fees_now' = 'true', false);
  me profiles%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF public.is_isolated(auth.uid()) THEN RAISE EXCEPTION 'RESTRICTED: account restricted' USING ERRCODE = '42501'; END IF;
  IF public.parcel_setting('enabled', 1) <= 0 THEN RAISE EXCEPTION 'PARCELS_PAUSED'; END IF;
  IF coalesce(p ->> 'no_forbidden_goods', '') <> 'true' THEN
    RAISE EXCEPTION 'CONFIRM_CONTENTS: confirm the parcel holds no weapons, drugs, currency or dangerous goods';
  END IF;
  SELECT * INTO v FROM vendors WHERE id = p_vendor AND category = 'forwarder' AND status = 'active';
  IF v.id IS NULL OR coalesce(v.profile ->> 'accepts_bookings', 'true') = 'false' THEN RAISE EXCEPTION 'FORWARDER_UNAVAILABLE: this forwarder does not take bookings'; END IF;
  IF length(trim(coalesce(p ->> 'recipient_name', ''))) < 2 THEN RAISE EXCEPTION 'RECIPIENT_REQUIRED: name of the person receiving'; END IF;
  IF length(regexp_replace(phone, '\D', '', 'g')) < 8 THEN RAISE EXCEPTION 'PHONE_REQUIRED: phone of the person receiving in Cameroon'; END IF;
  IF length(trim(coalesce(p ->> 'description', ''))) < 3 THEN RAISE EXCEPTION 'CONTENTS_REQUIRED: describe the contents'; END IF;
  IF mode = 'home' AND length(trim(coalesce(p ->> 'address', ''))) < 3 THEN RAISE EXCEPTION 'ADDRESS_REQUIRED: delivery address in Cameroon'; END IF;
  q := public.parcel_quote(v.id, tr, w, mode, NULLIF(p ->> 'lat', '')::double precision, NULLIF(p ->> 'lng', '')::double precision);
  SELECT * INTO me FROM profiles WHERE id = auth.uid();
  LOOP
    v_ref := 'P-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 7));
    EXIT WHEN NOT EXISTS (SELECT 1 FROM parcel_shipments x WHERE x.ref = v_ref);
  END LOOP;
  INSERT INTO parcel_shipments (ref, forwarder_id, origin, sender_user_id, sender_name, sender_country, recipient_name, recipient_phone, recipient_user_id,
    delivery_mode, address, lat, lng, address_note, description, pieces, weight_kg, est_weight_kg, declared_value, transport, freight_estimate_eur,
    distance_km, delivery_fee, service_fee, payment_status, status, created_by)
  VALUES (v_ref, v.id, 'booked', auth.uid(), coalesce(nullif(me.full_name, ''), 'Sender'), left(nullif(trim(coalesce(p ->> 'sender_country', '')), ''), 60),
    left(trim(p ->> 'recipient_name'), 80), phone, public.channel_user(phone), mode,
    CASE WHEN mode = 'home' THEN left(trim(p ->> 'address'), 200) END,
    CASE WHEN mode = 'home' THEN NULLIF(p ->> 'lat', '')::double precision END, CASE WHEN mode = 'home' THEN NULLIF(p ->> 'lng', '')::double precision END,
    left(nullif(trim(coalesce(p ->> 'address_note', '')), ''), 200), left(trim(p ->> 'description'), 300),
    least(greatest(coalesce(NULLIF(p ->> 'pieces', '')::int, 1), 1), 50), w, w,
    greatest(coalesce(NULLIF(p ->> 'declared_value', '')::int, 0), 0), tr, (q ->> 'freight_eur')::numeric,
    (q ->> 'distance_km')::numeric, (q ->> 'delivery_fee')::int, (q ->> 'service_fee')::int, 'due', 'booked', auth.uid())
  RETURNING * INTO s;
  PERFORM public.parcel_log(s.id, 'booked', format('Booked by the sender, %s, about %s kg', tr, w));
  IF pay_now AND s.delivery_fee + s.service_fee > 0 THEN
    PERFORM public.errand_wallet(auth.uid(), NULL, 'debit', s.delivery_fee + s.service_fee, 'PCB-' || s.ref, 'MboaExpress Wallet',
      format('Parcel %s: delivery %s + service %s FCFA in Cameroon', s.ref, s.delivery_fee, s.service_fee));
    UPDATE parcel_shipments SET fees_prepaid_in_app = true, paid_by = auth.uid() WHERE id = s.id RETURNING * INTO s;
    PERFORM public.parcel_log(s.id, 'fees_paid', 'Cameroon fees paid by the sender in the app');
  END IF;
  PERFORM public.parcel_sms(s.id, format('MboaExpress: %s vous envoie un colis (%s) via %s. Nous vous écrirons à chaque étape. Suivi : %s',
    split_part(s.sender_name, ' ', 1), s.ref, v.name, public.parcel_track_url(s.track_token)));
  RETURN jsonb_build_object('id', s.id, 'ref', s.ref, 'track_token', s.track_token, 'dropoff', coalesce(v.profile ->> 'dropoff_address', v.address),
    'freight_eur', s.freight_estimate_eur, 'fees_paid', s.fees_prepaid_in_app, 'fees', s.delivery_fee + s.service_fee);
END $$;
REVOKE ALL ON FUNCTION public.book_parcel(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.book_parcel(uuid, jsonb) TO authenticated;

/** The sender cancels before drop-off; fees paid in the app are refunded. */
CREATE OR REPLACE FUNCTION public.cancel_parcel_booking(p_shipment uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s parcel_shipments;
BEGIN
  SELECT * INTO s FROM parcel_shipments WHERE id = p_shipment AND sender_user_id = auth.uid() FOR UPDATE;
  IF s.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  IF s.status <> 'booked' THEN RAISE EXCEPTION 'TOO_LATE: the forwarder already has the parcel; contact them'; END IF;
  UPDATE parcel_shipments SET status = 'cancelled', updated_at = now() WHERE id = s.id;
  IF s.fees_prepaid_in_app THEN
    PERFORM public.errand_wallet(s.sender_user_id, NULL, 'credit', s.delivery_fee + s.service_fee, 'PCR-' || s.ref, 'Refund', format('Parcel %s cancelled: fees refunded', s.ref));
  END IF;
  PERFORM public.parcel_log(s.id, 'cancelled', 'Cancelled by the sender');
  PERFORM public.parcel_sms(s.id, format('MboaExpress: l''envoi du colis %s a été annulé par l''expéditeur.', s.ref));
  RETURN jsonb_build_object('status', 'cancelled', 'refunded', CASE WHEN s.fees_prepaid_in_app THEN s.delivery_fee + s.service_fee ELSE 0 END);
END $$;
REVOKE ALL ON FUNCTION public.cancel_parcel_booking(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_parcel_booking(uuid) TO authenticated;

/** Forwarder steps for booked parcels: received (with the real weight), shipped, arrived in Douala. */
CREATE OR REPLACE FUNCTION public.forwarder_advance_booking(p_shipment uuid, p_step text, p_value text DEFAULT NULL, p_ref text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s parcel_shipments; w numeric; f jsonb; amt int; v vendors;
BEGIN
  SELECT * INTO s FROM parcel_shipments WHERE id = p_shipment FOR UPDATE;
  IF s.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  v := public.forwarder_check(s.forwarder_id);
  CASE p_step
  WHEN 'received' THEN
    IF s.status <> 'booked' THEN RAISE EXCEPTION 'INVALID_STEP'; END IF;
    w := NULLIF(replace(coalesce(p_value, ''), ',', '.'), '')::numeric;
    IF w IS NULL OR w <= 0 OR w > 500 THEN RAISE EXCEPTION 'INVALID_WEIGHT: weight in kg, up to 500'; END IF;
    -- Fees not yet paid follow the real weight; fees paid in the app stay as quoted.
    IF NOT s.fees_prepaid_in_app THEN
      f := public.parcel_fees(s.forwarder_id, s.delivery_mode, s.lat, s.lng, w);
      UPDATE parcel_shipments SET delivery_fee = (f ->> 'delivery_fee')::int WHERE id = s.id;
    END IF;
    UPDATE parcel_shipments SET status = 'received_origin', weight_kg = w, received_origin_at = now(), updated_at = now(),
      forwarder_ref = coalesce(left(nullif(trim(coalesce(p_ref, '')), ''), 60), forwarder_ref) WHERE id = s.id;
    PERFORM public.parcel_log(s.id, 'received_origin', format('At %s depot abroad, %s kg', v.name, w));
    PERFORM public.parcel_sms(s.id, format('MboaExpress: le colis %s est arrivé au dépôt de %s (%s kg). Prochaine étape : le départ.', s.ref, v.name, trim(to_char(w, 'FM9990.0'))));
  WHEN 'shipped' THEN
    IF s.status <> 'received_origin' THEN RAISE EXCEPTION 'INVALID_STEP'; END IF;
    UPDATE parcel_shipments SET status = 'in_transit', shipped_at = now(), updated_at = now(),
      shipment_ref = left(nullif(trim(coalesce(p_ref, p_value, '')), ''), 60) WHERE id = s.id;
    PERFORM public.parcel_log(s.id, 'shipped', coalesce('Flight or vessel ' || left(nullif(trim(coalesce(p_ref, p_value, '')), ''), 60), 'Shipped'));
    PERFORM public.parcel_sms(s.id, format('MboaExpress: le colis %s est en route vers le Cameroun (%s).', s.ref, CASE s.transport WHEN 'sea' THEN 'bateau' ELSE 'avion' END));
  WHEN 'arrived' THEN
    IF s.status <> 'in_transit' THEN RAISE EXCEPTION 'INVALID_STEP'; END IF;
    amt := greatest(coalesce(NULLIF(regexp_replace(coalesce(p_value, ''), '\D', '', 'g'), '')::int, 0), 0);
    UPDATE parcel_shipments SET duties_amount = amt, arrived_at_depot = now(), updated_at = now() WHERE id = s.id RETURNING * INTO s;
    IF public.parcel_amount_due(s) = 0 THEN
      UPDATE parcel_shipments SET status = 'ready', payment_status = CASE WHEN fees_prepaid_in_app THEN 'paid' ELSE payment_status END, paid_at = coalesce(paid_at, now())
       WHERE id = s.id RETURNING * INTO s;
    ELSE
      UPDATE parcel_shipments SET status = 'awaiting_payment' WHERE id = s.id RETURNING * INTO s;
    END IF;
    PERFORM public.parcel_log(s.id, 'registered', format('Arrived at %s depot in Douala%s', v.name, CASE WHEN amt > 0 THEN ', duties ' || amt || ' FCFA' ELSE '' END));
    PERFORM public.parcel_sms(s.id, format('MboaExpress: votre colis %s est arrivé à Douala. %s Suivi : %s', s.ref,
      CASE WHEN public.parcel_amount_due(s) > 0 THEN format('À payer : %s FCFA, dans l''app ou au guichet.', public.parcel_amount_due(s))
           WHEN s.delivery_mode = 'home' THEN 'Rien à payer : nous le livrons bientôt.' ELSE 'Rien à payer.' END,
      public.parcel_track_url(s.track_token)));
    IF s.status = 'ready' AND s.delivery_mode = 'pickup' THEN PERFORM public.parcel_issue_code(s.id, 'pickup'); END IF;
  ELSE RAISE EXCEPTION 'INVALID_STEP';
  END CASE;
  SELECT * INTO s FROM parcel_shipments WHERE id = p_shipment;
  RETURN jsonb_build_object('status', s.status, 'amount_due', public.parcel_amount_due(s));
END $$;
REVOKE ALL ON FUNCTION public.forwarder_advance_booking(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.forwarder_advance_booking(uuid, text, text, text) TO authenticated;

/** Pay what is still due: also used when the sender paid the fees and only duties remain. */
CREATE OR REPLACE FUNCTION public.pay_parcel(p_shipment uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s parcel_shipments; amt int;
BEGIN
  SELECT * INTO s FROM parcel_shipments WHERE id = p_shipment FOR UPDATE;
  IF s.id IS NULL OR (s.recipient_user_id IS DISTINCT FROM auth.uid() AND s.sender_user_id IS DISTINCT FROM auth.uid()) THEN
    RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501';
  END IF;
  IF s.payment_status <> 'due' OR s.status <> 'awaiting_payment' THEN RETURN jsonb_build_object('status', s.status, 'already', true); END IF;
  amt := public.parcel_amount_due(s);
  PERFORM public.errand_wallet(auth.uid(), NULL, 'debit', amt, 'PCL-' || s.ref, 'MboaExpress Wallet',
    format('Parcel %s: duties %s%s FCFA', s.ref, s.duties_amount, CASE WHEN s.fees_prepaid_in_app THEN '' ELSE format(' + delivery %s + service %s', s.delivery_fee, s.service_fee) END));
  IF s.duties_amount > 0 THEN
    UPDATE vendors SET balance = balance + s.duties_amount WHERE id = s.forwarder_id;
    INSERT INTO vendor_ledger (vendor_id, direction, amount, kind, shipment_id, description)
    VALUES (s.forwarder_id, 'credit', s.duties_amount, 'parcel_duties', s.id, format('Parcel %s: duties paid in the app', s.ref));
  END IF;
  UPDATE parcel_shipments SET payment_status = 'paid', paid_by = auth.uid(), paid_at = now(), status = 'ready', updated_at = now() WHERE id = s.id;
  PERFORM public.parcel_log(s.id, 'paid', format('%s FCFA from the wallet', amt));
  IF s.delivery_mode = 'pickup' THEN PERFORM public.parcel_issue_code(s.id, 'pickup'); END IF;
  RETURN jsonb_build_object('status', 'ready', 'paid', amt);
END $$;
REVOKE ALL ON FUNCTION public.pay_parcel(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pay_parcel(uuid) TO authenticated;

-- A forwarder that collected the fees itself owes them; fees the sender paid in the app do not count.
CREATE OR REPLACE FUNCTION public.parcel_forwarder_owes(s parcel_shipments) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE owed int := CASE WHEN s.fees_prepaid_in_app THEN 0 ELSE s.delivery_fee + s.service_fee END;
BEGIN
  IF owed <= 0 THEN RETURN; END IF;
  UPDATE vendors SET balance = balance - owed WHERE id = s.forwarder_id;
  INSERT INTO vendor_ledger (vendor_id, direction, amount, kind, shipment_id, description)
  VALUES (s.forwarder_id, 'debit', owed, 'parcel_fees', s.id, format('Parcel %s: delivery %s + service %s FCFA collected by you', s.ref, s.delivery_fee, s.service_fee));
END $$;
REVOKE ALL ON FUNCTION public.parcel_forwarder_owes(parcel_shipments) FROM PUBLIC, anon, authenticated;

-- Tracking page: the journey abroad too.
CREATE OR REPLACE FUNCTION public.parcel_public(p_token text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('ref', s.ref, 'status', s.status, 'recipient', split_part(s.recipient_name, ' ', 1), 'sender', split_part(s.sender_name, ' ', 1),
    'sender_country', s.sender_country, 'forwarder', v.name, 'depot', split_part(v.address, ',', 1), 'mode', s.delivery_mode, 'transport', s.transport,
    'origin', s.origin, 'area', split_part(s.address, ',', 1), 'weight_kg', s.weight_kg, 'pieces', s.pieces,
    'amount_due', public.parcel_amount_due(s), 'duties', s.duties_amount, 'delivery_fee', s.delivery_fee, 'service_fee', s.service_fee,
    'fees_prepaid', s.fees_prepaid_in_app, 'payment_status', s.payment_status, 'hold_reason', CASE WHEN s.status = 'held' THEN s.hold_reason END,
    'courier', CASE WHEN s.courier_id IS NOT NULL THEN (SELECT split_part(full_name, ' ', 1) FROM profiles WHERE id = s.courier_id) END,
    'at_door', s.status = 'out_for_delivery' AND s.arrived_at IS NOT NULL, 'delivered_at', s.delivered_at,
    'events', (SELECT jsonb_agg(jsonb_build_object('kind', e.kind, 'at', e.created_at) ORDER BY e.created_at) FROM parcel_events e WHERE e.shipment_id = s.id))
  FROM parcel_shipments s JOIN vendors v ON v.id = s.forwarder_id
  WHERE length(coalesce(p_token, '')) = 64 AND s.track_token = p_token AND s.created_at > now() - interval '90 days';
$$;
