/*
  Handover PINs: one rule for rides, errands and shop orders.

  1. The PIN (rides) or delivery code (errands, shop orders) is issued when a
     driver or courier ACCEPTS, not when the request is made. A new one is
     issued if another driver takes over. Customers cannot read it while
     the request is still searching.
  2. The driver must say "I'm here" first (driver_arrived / errand_at_door).
     When the driver's phone shares a fresh position, it must be close to the
     pickup or the door. The customer is told (app prompt, plus SMS as a
     backup for power cuts) to give the PIN.
  3. Only then can the driver enter the PIN to start the trip or hand over
     the goods. Wrong attempts are counted (they were not counted for
     errands, because the error rolled the count back), lock entry for a
     few minutes and alert the Security Center.

  The customer gives the PIN; the driver types it. That way it also works
  when the customer has no data (the PIN arrives by SMS) or the goods are
  for someone else who has no app.

  Safe to run more than once.
*/

-- ---------------------------------------------------------------------------
-- Settings and helpers
-- ---------------------------------------------------------------------------
INSERT INTO public.app_settings (key, value)
VALUES ('handover', jsonb_build_object(
  'arrival_radius_m', 400,        -- "I'm here" refused beyond this distance
  'location_fresh_minutes', 3,    -- only a recent position is used for that check
  'max_attempts', 5,              -- wrong PINs before entry locks
  'lock_minutes', 10))
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.handover_setting(p_key text, p_default numeric) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT CASE WHEN jsonb_typeof(value -> p_key) = 'number' THEN (value ->> p_key)::numeric END
                   FROM app_settings WHERE key = 'handover'), p_default);
$$;
REVOKE ALL ON FUNCTION public.handover_setting(text, numeric) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.geo_distance_m(lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision)
RETURNS double precision LANGUAGE sql IMMUTABLE AS $$
  SELECT 2 * 6371000 * asin(sqrt(power(sin(radians(lat2 - lat1) / 2), 2)
         + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)));
$$;

/** Distance from the caller's last fresh position to a point; NULL when unknown. */
CREATE OR REPLACE FUNCTION public.my_distance_to(p_lat double precision, p_lng double precision) RETURNS double precision
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN p_lat IS NULL OR p_lng IS NULL THEN NULL ELSE (
    SELECT public.geo_distance_m(l.latitude, l.longitude, p_lat, p_lng) FROM user_locations l
     WHERE l.user_id = auth.uid() AND l.latitude IS NOT NULL
       AND l.updated_at > now() - make_interval(mins => public.handover_setting('location_fresh_minutes', 3)::int)) END;
$$;
REVOKE ALL ON FUNCTION public.my_distance_to(double precision, double precision) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.new_handover_code() RETURNS text
LANGUAGE sql VOLATILE AS $$
  SELECT lpad((floor(random() * 10000))::int::text, 4, '0');
$$;

-- ---------------------------------------------------------------------------
-- 1. Rides: the PIN is issued on acceptance
-- ---------------------------------------------------------------------------
DROP TRIGGER IF EXISTS create_trip_pin ON public.ride_requests;
-- Rides still waiting for a driver lose their early PIN; they get one on acceptance.
DELETE FROM public.ride_pins p USING public.ride_requests r WHERE r.id = p.ride_id AND r.status = 'searching';

CREATE OR REPLACE FUNCTION public.issue_trip_pin() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status = 'accepted' AND NEW.driver_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'accepted' OR OLD.driver_id IS DISTINCT FROM NEW.driver_id) THEN
    INSERT INTO ride_pins (ride_id, pin) VALUES (NEW.id, public.new_handover_code())
    ON CONFLICT (ride_id) DO UPDATE SET pin = EXCLUDED.pin, attempts = 0, locked_until = NULL, verified_at = NULL, created_at = now();
  ELSIF TG_OP = 'UPDATE' AND NEW.status = 'searching' AND OLD.status IS DISTINCT FROM 'searching' THEN
    DELETE FROM ride_pins WHERE ride_id = NEW.id;
  END IF;
  RETURN NULL;
END $$;
-- "aa_" so it runs before the triggers that text the PIN (they fire in name order).
DROP TRIGGER IF EXISTS aa_issue_trip_pin ON public.ride_requests;
CREATE TRIGGER aa_issue_trip_pin AFTER INSERT OR UPDATE OF status, driver_id ON public.ride_requests
  FOR EACH ROW EXECUTE FUNCTION public.issue_trip_pin();

-- Accepted rides without a PIN (none expected) get one.
INSERT INTO public.ride_pins (ride_id, pin)
SELECT id, public.new_handover_code() FROM public.ride_requests WHERE status IN ('accepted', 'arrived') AND driver_id IS NOT NULL
ON CONFLICT (ride_id) DO NOTHING;

/** "I'm at the pickup": refused when the phone's fresh position is far from it. */
CREATE OR REPLACE FUNCTION public.driver_arrived(p_ride uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests; dist double precision; radius int := public.handover_setting('arrival_radius_m', 400)::int;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride FOR UPDATE;
  IF NOT FOUND OR r.driver_id IS DISTINCT FROM auth.uid() OR r.status <> 'accepted' THEN
    RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501';
  END IF;
  dist := public.my_distance_to(r.pickup_lat, r.pickup_lng);
  IF dist IS NOT NULL AND dist > radius THEN
    RAISE EXCEPTION 'TOO_FAR: you are about % m from the pickup. Tap again when you are there.', (round(dist / 50) * 50)::int;
  END IF;
  UPDATE ride_requests SET status = 'arrived' WHERE id = p_ride;
END $$;
REVOKE ALL ON FUNCTION public.driver_arrived(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_arrived(uuid) TO authenticated;

/** Start the trip with the passenger's PIN, only once the driver is at the pickup. */
CREATE OR REPLACE FUNCTION public.start_trip_with_pin(p_ride uuid, p_pin text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests; p ride_pins;
  max_tries int := public.handover_setting('max_attempts', 5)::int;
  lock_min int := public.handover_setting('lock_minutes', 10)::int;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride FOR UPDATE;
  IF NOT FOUND OR (r.driver_id IS DISTINCT FROM auth.uid() AND NOT public.is_admin()) THEN
    RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501';
  END IF;
  IF r.status = 'in_progress' THEN RETURN jsonb_build_object('ok', true, 'already', true); END IF;
  IF r.status = 'accepted' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'NOT_ARRIVED', 'message', 'Tap "I''ve arrived" at the pickup first: the passenger is then asked for the PIN.');
  END IF;
  IF r.status <> 'arrived' THEN RAISE EXCEPTION 'NOT_STARTABLE'; END IF;

  SELECT * INTO p FROM ride_pins WHERE ride_id = p_ride FOR UPDATE;
  IF NOT FOUND THEN
    INSERT INTO ride_pins (ride_id, pin) VALUES (p_ride, public.new_handover_code());
    RETURN jsonb_build_object('ok', false, 'reason', 'PIN_RESET', 'message', 'A new PIN was sent to the passenger''s app.');
  END IF;
  IF p.locked_until IS NOT NULL AND p.locked_until > now() THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'LOCKED', 'retry_in_s', ceil(extract(epoch FROM p.locked_until - now())));
  END IF;

  IF regexp_replace(coalesce(p_pin, ''), '\D', '', 'g') = p.pin THEN
    UPDATE ride_pins SET verified_at = now(), attempts = 0, locked_until = NULL WHERE ride_id = p_ride;
    UPDATE ride_requests SET status = 'in_progress' WHERE id = p_ride;
    RETURN jsonb_build_object('ok', true);
  END IF;

  IF p.attempts + 1 >= max_tries THEN
    UPDATE ride_pins SET attempts = 0, locked_until = now() + make_interval(mins => lock_min) WHERE ride_id = p_ride;
    PERFORM public.siem_log('suspicious_activity', 'high', r.driver_id,
      format('Driver entered %s wrong trip PINs in a row', max_tries),
      jsonb_build_object('ride_id', p_ride), 'detector', 'pin_failures:' || p_ride,
      'Call the passenger to check they are with the right driver; isolate the driver if it repeats.');
    RETURN jsonb_build_object('ok', false, 'reason', 'LOCKED', 'retry_in_s', lock_min * 60);
  END IF;
  UPDATE ride_pins SET attempts = attempts + 1 WHERE ride_id = p_ride;
  RETURN jsonb_build_object('ok', false, 'reason', 'WRONG_PIN', 'remaining', max_tries - p.attempts - 1);
END $$;
REVOKE ALL ON FUNCTION public.start_trip_with_pin(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_trip_with_pin(uuid, text) TO authenticated;

/** SMS backup for app bookings: the PIN on acceptance, and again when the driver is here. */
CREATE OR REPLACE FUNCTION public.sms_backup_app_ride() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ph text; drv text; plate text; pin text; body text;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status OR NEW.status NOT IN ('accepted', 'arrived')
     OR coalesce(NEW.booking_channel, 'app') IN ('whatsapp', 'sms', 'ussd', 'voice') THEN RETURN NULL; END IF;
  IF public.resilience_setting('sms_backup_app_rides', 1) <= 0 THEN RETURN NULL; END IF;
  SELECT phone INTO ph FROM profiles WHERE id = NEW.user_id;
  IF length(regexp_replace(coalesce(ph, ''), '\D', '', 'g')) < 8 THEN RETURN NULL; END IF;
  SELECT split_part(coalesce(full_name, ''), ' ', 1), vehicle_plate INTO drv, plate FROM profiles WHERE id = NEW.driver_id;
  SELECT rp.pin INTO pin FROM ride_pins rp WHERE rp.ride_id = NEW.id;
  body := CASE NEW.status
    WHEN 'accepted' THEN format('MboaExpress: %s arrive%s. Code PIN du trajet : %s (à donner au chauffeur à la prise en charge). Urgence : police 117, gendarmerie 113.',
      coalesce(nullif(drv, ''), 'Votre chauffeur'), CASE WHEN coalesce(plate, '') <> '' THEN ' (' || plate || ')' ELSE '' END, coalesce(pin, '----'))
    ELSE format('MboaExpress: votre chauffeur est arrivé%s. Vérifiez la plaque, puis donnez-lui votre code PIN %s.',
      CASE WHEN coalesce(plate, '') <> '' THEN ' (' || plate || ')' ELSE '' END, coalesce(pin, '----')) END;
  INSERT INTO channel_outbox (channel, phone, body, ride_id) VALUES ('sms', public.channel_phone(ph), body, NEW.id);
  RETURN NULL;
END $$;

-- ---------------------------------------------------------------------------
-- 2. Errands and shop orders: the delivery code is issued on acceptance
-- ---------------------------------------------------------------------------
ALTER TABLE public.errands ADD COLUMN IF NOT EXISTS arrived_at timestamptz;
ALTER TABLE public.errand_codes ADD COLUMN IF NOT EXISTS locked_until timestamptz;
ALTER TABLE public.errand_codes ADD COLUMN IF NOT EXISTS issued_at timestamptz;

DROP POLICY IF EXISTS "Customers read their delivery codes" ON public.errand_codes;
CREATE POLICY "Customers read their delivery codes" ON public.errand_codes FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM errands e WHERE e.id = errand_id AND e.customer_id = auth.uid() AND e.status <> 'searching'));

CREATE OR REPLACE FUNCTION public.issue_errand_code() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status = 'accepted' AND NEW.driver_id IS NOT NULL
     AND (OLD.status IS DISTINCT FROM 'accepted' OR OLD.driver_id IS DISTINCT FROM NEW.driver_id) THEN
    INSERT INTO errand_codes (errand_id, code, issued_at) VALUES (NEW.id, public.new_handover_code(), now())
    ON CONFLICT (errand_id) DO UPDATE SET code = EXCLUDED.code, attempts = 0, locked_until = NULL, issued_at = now();
  END IF;
  RETURN NULL;
END $$;
-- Runs before errand_notify (name order), which texts the code to a recipient.
DROP TRIGGER IF EXISTS errand_code_on_accept ON public.errands;
CREATE TRIGGER errand_code_on_accept AFTER UPDATE OF status, driver_id ON public.errands
  FOR EACH ROW EXECUTE FUNCTION public.issue_errand_code();

-- Codes of errands already under way count as issued.
UPDATE public.errand_codes c SET issued_at = coalesce(c.issued_at, e.accepted_at, now())
  FROM public.errands e WHERE e.id = c.errand_id AND e.status NOT IN ('searching') AND c.issued_at IS NULL;

-- WhatsApp/SMS orders: no code at ordering any more; it is texted when a courier accepts.
CREATE OR REPLACE FUNCTION public.channel_errand_create(p_phone text, p_channel text, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.channel_user(p_phone); r jsonb;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'NOT_REGISTERED'; END IF;
  IF p_channel NOT IN ('whatsapp', 'sms') THEN RAISE EXCEPTION 'INVALID_CHANNEL'; END IF;
  r := public.errand_create_for(uid, p - 'for_someone_else', p_channel);
  RETURN r || jsonb_build_object('delivery_code', NULL);
END $$;

CREATE OR REPLACE FUNCTION public.channel_errand_status(p_phone text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('code', e.code, 'kind', e.kind, 'status', e.status, 'goods_total', e.goods_total, 'estimate', e.estimate,
           'fees', e.delivery_fee + e.service_fee, 'driver', split_part(d.full_name, ' ', 1),
           'delivery_code', CASE WHEN e.status <> 'searching' THEN c.code END,
           'items', (SELECT string_agg(coalesce(i.substitution, i.name) || CASE WHEN i.actual_price IS NOT NULL THEN ' ' || i.actual_price ELSE '' END
                                       || CASE i.status WHEN 'unavailable' THEN ' (—)' ELSE '' END, ', ' ORDER BY i.position)
                     FROM errand_items i WHERE i.errand_id = e.id AND i.status <> 'declined'))
  FROM errands e LEFT JOIN profiles d ON d.id = e.driver_id LEFT JOIN errand_codes c ON c.errand_id = e.id
  WHERE e.customer_id = public.channel_user(p_phone) AND e.status NOT IN ('delivered', 'cancelled')
  ORDER BY e.created_at DESC LIMIT 1;
$$;

-- The recipient's tracking page shows when the courier is at the door.
CREATE OR REPLACE FUNCTION public.errand_public(p_token text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'code', e.code, 'kind', e.kind, 'status', e.status, 'recipient', split_part(e.recipient_name, ' ', 1),
    'from', split_part(p.full_name, ' ', 1), 'address', split_part(e.address, ',', 1), 'scheduled_for', e.scheduled_for,
    'driver', CASE WHEN e.driver_id IS NOT NULL THEN split_part(d.full_name, ' ', 1) END,
    'items', (SELECT jsonb_agg(jsonb_build_object('name', coalesce(i.substitution, i.name), 'qty', i.qty, 'unit', i.unit, 'status', i.status) ORDER BY i.position)
              FROM errand_items i WHERE i.errand_id = e.id AND i.status <> 'declined'),
    'at_door', e.status = 'delivering' AND e.arrived_at IS NOT NULL,
    'updated_at', e.updated_at, 'delivered_at', e.delivered_at)
  FROM errands e JOIN profiles p ON p.id = e.customer_id LEFT JOIN profiles d ON d.id = e.driver_id
  WHERE length(coalesce(p_token, '')) = 64 AND e.track_token = p_token AND e.created_at > now() - interval '30 days';
$$;

/** "I'm at the door": checks the position when known, then asks the customer for the code. */
CREATE OR REPLACE FUNCTION public.errand_at_door(p_errand uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e errands%ROWTYPE; dist double precision; radius int := public.handover_setting('arrival_radius_m', 400)::int;
  v_code text; ph text; msg text;
BEGIN
  SELECT * INTO e FROM errands WHERE id = p_errand AND driver_id = auth.uid() FOR UPDATE;
  IF e.id IS NULL THEN RAISE EXCEPTION 'ERRAND_NOT_FOUND'; END IF;
  IF e.status <> 'delivering' THEN RAISE EXCEPTION 'INVALID_STEP: pick up the goods first'; END IF;
  IF e.arrived_at IS NOT NULL THEN RETURN jsonb_build_object('status', 'at_door', 'already', true); END IF;
  dist := public.my_distance_to(e.lat, e.lng);
  IF dist IS NOT NULL AND dist > radius THEN
    RAISE EXCEPTION 'TOO_FAR: you are about % m from the delivery address. Tap again when you are at the door.', (round(dist / 50) * 50)::int;
  END IF;
  UPDATE errands SET arrived_at = now(), updated_at = now() WHERE id = e.id;
  PERFORM public.errand_log(e.id, 'at_door', CASE WHEN dist IS NULL THEN 'position not shared' END);

  -- Backup by SMS (power cut, no data): to the recipient, or to the customer.
  SELECT c.code INTO v_code FROM errand_codes c WHERE c.errand_id = e.id;
  IF e.for_someone_else THEN ph := e.recipient_phone;
  ELSIF e.channel IN ('whatsapp', 'sms') OR public.resilience_setting('sms_backup_app_rides', 1) > 0 THEN
    SELECT phone INTO ph FROM profiles WHERE id = e.customer_id;
  END IF;
  IF length(regexp_replace(coalesce(ph, ''), '\D', '', 'g')) >= 8 THEN
    msg := format('MboaExpress: votre livreur est à la porte avec la commande %s. Donnez-lui le code de livraison %s, seulement en recevant les articles.', e.code, coalesce(v_code, '----'));
    INSERT INTO channel_outbox (channel, phone, body, errand_id) VALUES ('sms', public.channel_phone(ph), msg, e.id);
  END IF;
  RETURN jsonb_build_object('status', 'at_door');
END $$;
REVOKE ALL ON FUNCTION public.errand_at_door(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.errand_at_door(uuid) TO authenticated;

/**
 * At the door, after "I'm at the door". A wrong code ANSWERS instead of
 * raising, so the attempt is counted; too many lock entry for a while and
 * alert the Security Center. Vendor orders: the driver earns the fee share,
 * the shop the goods minus commission.
 */
CREATE OR REPLACE FUNCTION public.complete_errand(p_errand uuid, p_code text, p_proof text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e errands%ROWTYPE; c errand_codes%ROWTYPE; final int; share int; pct int := coalesce((public.errand_setting('driver_commission_pct'))::int, 15);
  cat errand_catalog%ROWTYPE; cyc household_cycles%ROWTYPE; gap numeric; vnet int; vcom int; v vendors%ROWTYPE;
  max_tries int := public.handover_setting('max_attempts', 5)::int;
  lock_min int := public.handover_setting('lock_minutes', 10)::int;
BEGIN
  SELECT * INTO e FROM errands WHERE id = p_errand AND driver_id = auth.uid() FOR UPDATE;
  IF e.id IS NULL THEN RAISE EXCEPTION 'ERRAND_NOT_FOUND'; END IF;
  IF e.status <> 'delivering' THEN RAISE EXCEPTION 'INVALID_STEP'; END IF;
  IF e.arrived_at IS NULL THEN RAISE EXCEPTION 'AT_DOOR_FIRST: tap "I''m at the door" first, so the customer is asked for the code'; END IF;
  SELECT * INTO c FROM errand_codes WHERE errand_id = e.id FOR UPDATE;
  IF c.errand_id IS NULL THEN RAISE EXCEPTION 'NO_CODE: call support'; END IF;
  IF c.locked_until IS NOT NULL AND c.locked_until > now() THEN
    RETURN jsonb_build_object('status', 'locked', 'retry_in_s', ceil(extract(epoch FROM c.locked_until - now())));
  END IF;
  IF c.code IS DISTINCT FROM regexp_replace(coalesce(p_code, ''), '\D', '', 'g') THEN
    IF c.attempts + 1 >= max_tries THEN
      UPDATE errand_codes SET attempts = 0, locked_until = now() + make_interval(mins => lock_min) WHERE errand_id = e.id;
      PERFORM public.errand_log(e.id, 'code_locked', format('%s wrong delivery codes', max_tries));
      PERFORM public.siem_log('suspicious_activity', 'high', e.driver_id,
        format('Courier entered %s wrong delivery codes in a row', max_tries),
        jsonb_build_object('errand_id', e.id, 'code', e.code), 'detector', 'code_failures:' || e.id,
        'Call the customer to check the goods reached the right person; isolate the courier if it repeats.');
      RETURN jsonb_build_object('status', 'locked', 'retry_in_s', lock_min * 60);
    END IF;
    UPDATE errand_codes SET attempts = attempts + 1 WHERE errand_id = e.id;
    RETURN jsonb_build_object('status', 'wrong_code', 'remaining', max_tries - c.attempts - 1);
  END IF;
  IF p_proof IS NOT NULL AND p_proof NOT LIKE e.id::text || '/%' THEN RAISE EXCEPTION 'INVALID_PHOTO'; END IF;
  UPDATE errand_codes SET attempts = 0, locked_until = NULL WHERE errand_id = e.id;

  IF e.kind <> 'market' THEN UPDATE errands SET goods_total = estimate WHERE id = e.id; END IF;
  final := public.errand_capture(e.id);
  SELECT * INTO e FROM errands WHERE id = e.id;
  share := e.delivery_fee - round(e.delivery_fee * pct / 100.0)::int;
  IF e.kind = 'vendor' THEN
    SELECT * INTO v FROM vendors WHERE id = e.vendor_id FOR UPDATE;
    vcom := round(coalesce(e.goods_total, 0) * coalesce(v.commission_pct, 15) / 100.0)::int;
    vnet := coalesce(e.goods_total, 0) - vcom;
  END IF;
  UPDATE errands SET status = 'delivered', delivered_at = now(), proof_path = coalesce(p_proof, proof_path),
    driver_earning = share, commission = (e.delivery_fee - share) + e.service_fee + coalesce(vcom, 0), vendor_amount = vnet,
    payment_status = CASE WHEN payment_method = 'cash' THEN 'cash_paid' ELSE payment_status END, updated_at = now()
  WHERE id = e.id;
  IF e.payment_method = 'wallet' THEN
    PERFORM public.errand_wallet(e.driver_id, e.id, 'credit', CASE WHEN e.kind IN ('market', 'essentials') THEN coalesce(e.goods_total, 0) ELSE 0 END + share,
      public.errand_ref('ERP', e.id), 'Errand earning',
      'Errand ' || e.code || CASE WHEN e.kind = 'market' THEN ': goods ' || coalesce(e.goods_total, 0) || ' + delivery ' || share ELSE ': ' || share END || ' FCFA');
    IF e.kind = 'vendor' AND vnet > 0 THEN
      UPDATE vendors SET balance = balance + vnet WHERE id = e.vendor_id;
      INSERT INTO vendor_ledger (vendor_id, direction, amount, kind, errand_id, description)
      VALUES (e.vendor_id, 'credit', vnet, 'order', e.id, format('Order %s: %s FCFA - %s%% commission (%s)', e.code, e.goods_total, v.commission_pct, vcom));
    END IF;
  END IF;
  PERFORM public.errand_log(e.id, 'delivered', NULL);

  IF e.kind = 'essentials' THEN
    FOR cat IN SELECT c2.* FROM errand_items i JOIN errand_catalog c2 ON c2.id = i.catalog_id WHERE i.errand_id = e.id AND c2.kind IN ('gas', 'water') LOOP
      SELECT * INTO cyc FROM household_cycles WHERE user_id = e.customer_id AND kind = cat.kind;
      gap := CASE WHEN cyc.last_delivered_at IS NOT NULL THEN extract(epoch FROM now() - cyc.last_delivered_at) / 86400 END;
      INSERT INTO household_cycles (user_id, kind, catalog_id, address, lat, lng, last_delivered_at, avg_days, next_due)
      VALUES (e.customer_id, cat.kind, cat.id, e.address, e.lat, e.lng, now(), cat.cycle_days, (now() + make_interval(days => cat.cycle_days))::date)
      ON CONFLICT (user_id, kind) DO UPDATE SET catalog_id = EXCLUDED.catalog_id, address = EXCLUDED.address, lat = EXCLUDED.lat, lng = EXCLUDED.lng,
        last_delivered_at = now(),
        avg_days = CASE WHEN gap BETWEEN 2 AND 180 THEN round(coalesce(household_cycles.avg_days, cat.cycle_days) * 0.6 + gap * 0.4, 1) ELSE coalesce(household_cycles.avg_days, cat.cycle_days) END,
        next_due = (now() + make_interval(days => (CASE WHEN gap BETWEEN 2 AND 180 THEN round(coalesce(household_cycles.avg_days, cat.cycle_days) * 0.6 + gap * 0.4) ELSE coalesce(household_cycles.avg_days, cat.cycle_days) END)::int))::date;
    END LOOP;
  END IF;
  RETURN jsonb_build_object('status', 'delivered', 'charged', final, 'earning', share + CASE WHEN e.payment_method = 'wallet' AND e.kind IN ('market', 'essentials') THEN coalesce(e.goods_total, 0) ELSE 0 END);
END $$;
REVOKE ALL ON FUNCTION public.complete_errand(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_errand(uuid, text, text) TO authenticated;

/** Offline handover: the courier was at the door (no network to say so), then the code is checked. */
CREATE OR REPLACE FUNCTION public.complete_errand_offline(p_errand uuid, p_code text, p_at timestamptz, p_lat double precision DEFAULT NULL, p_lng double precision DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e errands%ROWTYPE; res jsonb; at timestamptz;
BEGIN
  SELECT * INTO e FROM errands WHERE id = p_errand;
  IF e.id IS NULL OR e.driver_id IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF e.status = 'delivered' THEN RETURN jsonb_build_object('status', 'delivered', 'already', true); END IF;
  at := public.offline_time(p_at, e.picked_up_at);
  IF e.status = 'delivering' AND e.arrived_at IS NULL THEN
    UPDATE errands SET arrived_at = at WHERE id = p_errand;
  END IF;
  BEGIN
    res := public.complete_errand(p_errand, p_code);
  EXCEPTION WHEN OTHERS THEN
    PERFORM public.errand_log(p_errand, 'offline_handover_failed', left('Offline handover at ' || coalesce(p_at::text, '?') || ': ' || SQLERRM, 300));
    RETURN jsonb_build_object('status', 'failed', 'error', regexp_replace(SQLERRM, '^[A-Z_]+: ?', ''));
  END;
  IF res ->> 'status' IN ('wrong_code', 'locked') THEN
    PERFORM public.errand_log(p_errand, 'offline_handover_failed', left('Offline handover at ' || coalesce(p_at::text, '?') || ': wrong delivery code', 300));
    RETURN jsonb_build_object('status', 'failed', 'error', 'The delivery code recorded offline is wrong. Support will contact the customer.');
  END IF;
  UPDATE errands SET delivered_at = at WHERE id = p_errand;
  PERFORM public.errand_log(p_errand, 'delivered_offline', format('Handed over without network at %s%s', to_char(at AT TIME ZONE 'Africa/Douala', 'DD/MM HH24:MI'),
    CASE WHEN p_lat IS NOT NULL AND p_lng IS NOT NULL THEN format(' (%s, %s)', round(p_lat::numeric, 4), round(p_lng::numeric, 4)) ELSE '' END));
  RETURN res || jsonb_build_object('delivered_at', at, 'offline', true);
END $$;
REVOKE ALL ON FUNCTION public.complete_errand_offline(uuid, text, timestamptz, double precision, double precision) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_errand_offline(uuid, text, timestamptz, double precision, double precision) TO authenticated;
