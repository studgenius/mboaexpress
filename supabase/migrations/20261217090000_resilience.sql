-- Resilience to power cuts and weak networks
--
-- 1. Liveness: drivers whose phone stops reporting are taken offline (no
--    dispatch to unreachable drivers); shops whose device stops reporting
--    stop taking orders, then are closed with an SMS to the owner.
-- 2. Timeouts: orders nobody answers are cancelled and refunded (shop never
--    accepted, no courier, no driver), so no money stays held for nothing.
-- 3. Offline completion: a driver or courier without network records the end
--    of a trip or a delivery on the phone; it is sent when the network is
--    back, with the time it really happened (checked and clamped here).
-- 4. SMS backup for app bookings: the trip PIN and a "no driver found"
--    notice also go by SMS, which works without mobile data.
-- Settings: app_settings.resilience (admins change them in the database).

INSERT INTO public.app_settings (key, value) VALUES ('resilience', jsonb_build_object(
  'driver_stale_minutes', 10,
  'shop_unreachable_minutes', 20,
  'shop_autoclose_minutes', 30,
  'vendor_accept_minutes', 15,
  'errand_search_minutes', 45,
  'ride_search_minutes', 20,
  'offline_max_hours', 24,
  'sms_backup_app_rides', true
)) ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.resilience_setting(p_key text, p_default numeric) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  -- Yes/no settings read as 1/0.
  SELECT coalesce((SELECT CASE jsonb_typeof(value -> p_key) WHEN 'boolean' THEN CASE WHEN (value ->> p_key)::boolean THEN 1 ELSE 0 END
                                                            WHEN 'number' THEN (value ->> p_key)::numeric END
                   FROM app_settings WHERE key = 'resilience'), p_default);
$$;
REVOKE ALL ON FUNCTION public.resilience_setting(text, numeric) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 1. Liveness
-- ---------------------------------------------------------------------------
ALTER TABLE public.vendors ADD COLUMN IF NOT EXISTS last_seen_at timestamptz;
ALTER TABLE public.vendors ADD COLUMN IF NOT EXISTS auto_closed_at timestamptz;

/** The shop's dashboard calls this every couple of minutes while open. */
CREATE OR REPLACE FUNCTION public.vendor_heartbeat(p_vendor uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v vendors%ROWTYPE;
BEGIN
  IF NOT public.is_vendor_member(p_vendor) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  UPDATE vendors SET last_seen_at = now() WHERE id = p_vendor RETURNING * INTO v;
  RETURN jsonb_build_object('is_open', v.is_open, 'auto_closed_at', v.auto_closed_at);
END $$;
REVOKE ALL ON FUNCTION public.vendor_heartbeat(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vendor_heartbeat(uuid) TO authenticated;

-- Opening the shop counts as being seen, and clears an automatic closure.
CREATE OR REPLACE FUNCTION public.vendor_open_seen() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.is_open AND NOT coalesce(OLD.is_open, false) THEN
    NEW.last_seen_at := now();
    NEW.auto_closed_at := NULL;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS vendor_open_seen ON public.vendors;
CREATE TRIGGER vendor_open_seen BEFORE UPDATE OF is_open ON public.vendors FOR EACH ROW EXECUTE FUNCTION public.vendor_open_seen();

/** Is the shop reachable right now (its device reported recently)? */
CREATE OR REPLACE FUNCTION public.vendor_reachable(p_vendor uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT last_seen_at IS NULL OR last_seen_at > now() - make_interval(mins => public.resilience_setting('shop_unreachable_minutes', 20)::int)
                   FROM vendors WHERE id = p_vendor), false);
$$;
REVOKE ALL ON FUNCTION public.vendor_reachable(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vendor_reachable(uuid) TO authenticated;

-- Quotes refuse a shop whose device has gone silent (power cut, no network):
-- the order would wait unanswered.
CREATE OR REPLACE FUNCTION public.vendor_order_quote(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF NOT public.vendor_reachable(NULLIF(p ->> 'vendor_id', '')::uuid) THEN
    RAISE EXCEPTION 'SHOP_UNREACHABLE: this shop is not answering right now (power or network). Try again later or choose another shop';
  END IF;
  RETURN public.vendor_quote(p, auth.uid());
END $$;
REVOKE ALL ON FUNCTION public.vendor_order_quote(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vendor_order_quote(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.place_vendor_order_checked(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.vendor_reachable(NULLIF(p ->> 'vendor_id', '')::uuid) THEN
    RAISE EXCEPTION 'SHOP_UNREACHABLE: this shop is not answering right now (power or network). Try again later or choose another shop';
  END IF;
  PERFORM set_config('mboa.age_confirmed', CASE WHEN coalesce((p ->> 'confirm_age')::boolean, false) THEN 'on' ELSE 'off' END, true);
  RETURN public.place_vendor_order(p);
END $$;
REVOKE ALL ON FUNCTION public.place_vendor_order_checked(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.place_vendor_order_checked(jsonb) TO authenticated;

-- ---------------------------------------------------------------------------
-- 2. The sweep: liveness and timeouts (pg_cron every 5 minutes)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.resilience_sweep() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n_drivers int := 0; n_shops int := 0; n_vendor int := 0; n_errands int := 0; n_rides int := 0; r record;
BEGIN
  -- Drivers online without a position for a while, and not on a trip or delivery.
  UPDATE profiles p SET is_online = false
  WHERE p.role = 'driver' AND p.is_online
    AND NOT EXISTS (SELECT 1 FROM user_locations l WHERE l.user_id = p.id AND l.updated_at > now() - make_interval(mins => public.resilience_setting('driver_stale_minutes', 10)::int))
    AND NOT EXISTS (SELECT 1 FROM ride_requests rr WHERE rr.driver_id = p.id AND rr.status IN ('accepted', 'arrived', 'in_progress'))
    AND NOT EXISTS (SELECT 1 FROM errands e WHERE e.driver_id = p.id AND e.status NOT IN ('searching', 'delivered', 'cancelled'));
  GET DIAGNOSTICS n_drivers = ROW_COUNT;

  -- Shops open but silent: close them and tell the owner by SMS.
  FOR r IN UPDATE vendors SET is_open = false, auto_closed_at = now()
           WHERE is_open AND last_seen_at IS NOT NULL AND last_seen_at < now() - make_interval(mins => public.resilience_setting('shop_autoclose_minutes', 30)::int)
           RETURNING id, name, phone LOOP
    n_shops := n_shops + 1;
    INSERT INTO channel_outbox (channel, phone, body)
    SELECT 'sms', public.channel_phone(r.phone), format('MboaExpress: %s a été fermée automatiquement (plus de connexion depuis 30 min). Rouvrez-la dans l''application dès que le courant ou le réseau revient.', r.name)
    WHERE length(regexp_replace(coalesce(r.phone, ''), '\D', '', 'g')) >= 8;
  END LOOP;

  -- Shop orders the shop never accepted: refund the customer (SMS by errand_notify).
  FOR r IN SELECT id FROM errands
           WHERE kind = 'vendor' AND vendor_status = 'pending' AND status = 'searching'
             AND created_at < now() - make_interval(mins => public.resilience_setting('vendor_accept_minutes', 15)::int) LOOP
    PERFORM public.errand_refund(r.id, 'The shop did not answer in time: full refund');
    UPDATE errands SET vendor_status = 'rejected' WHERE id = r.id;
    PERFORM public.errand_log(r.id, 'cancelled', 'Automatic: the shop did not answer');
    n_vendor := n_vendor + 1;
  END LOOP;

  -- Errands no courier took (not scheduled for later): refund.
  FOR r IN SELECT id FROM errands
           WHERE status = 'searching' AND driver_id IS NULL AND (kind <> 'vendor' OR vendor_status IN ('accepted', 'ready'))
             AND coalesce(scheduled_for, created_at) < now() - make_interval(mins => public.resilience_setting('errand_search_minutes', 45)::int) LOOP
    PERFORM public.errand_refund(r.id, 'No courier was available: full refund');
    PERFORM public.errand_log(r.id, 'cancelled', 'Automatic: no courier available');
    n_errands := n_errands + 1;
  END LOOP;

  -- Ride requests no driver accepted (not scheduled for later).
  FOR r IN UPDATE ride_requests SET status = 'cancelled', cancellation_reason = 'No driver was available'
           WHERE status = 'searching' AND driver_id IS NULL
             AND coalesce(scheduled_time, created_at) < now() - make_interval(mins => public.resilience_setting('ride_search_minutes', 20)::int)
           RETURNING id, user_id, booking_channel LOOP
    n_rides := n_rides + 1;
    -- App bookings get an SMS too (channel bookings are told by channel_notify_status).
    IF coalesce(r.booking_channel, 'app') NOT IN ('whatsapp', 'sms', 'ussd', 'voice') AND public.resilience_setting('sms_backup_app_rides', 1) > 0 THEN
      INSERT INTO channel_outbox (channel, phone, body, ride_id)
      SELECT 'sms', public.channel_phone(p.phone), 'MboaExpress: aucun chauffeur n''était disponible, votre demande est annulée. Rien n''a été débité. Réessayez, ou réservez par SMS/USSD.', r.id
      FROM profiles p WHERE p.id = r.user_id AND length(regexp_replace(coalesce(p.phone, ''), '\D', '', 'g')) >= 8;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('drivers_offline', n_drivers, 'shops_closed', n_shops, 'shop_orders_refunded', n_vendor, 'errands_refunded', n_errands, 'rides_cancelled', n_rides);
END $$;
REVOKE ALL ON FUNCTION public.resilience_sweep() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('mboa-resilience-sweep', '*/5 * * * *', 'SELECT public.resilience_sweep()');
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 3. Offline completion
-- ---------------------------------------------------------------------------
/** The time an action really happened, as sent by an offline phone, kept only
 *  if it is plausible (after p_after, not in the future, not too old). */
CREATE OR REPLACE FUNCTION public.offline_time(p_at timestamptz, p_after timestamptz) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN p_at IS NULL OR p_at > now() OR p_at < now() - make_interval(hours => public.resilience_setting('offline_max_hours', 24)::int)
              OR (p_after IS NOT NULL AND p_at < p_after) THEN now() ELSE p_at END;
$$;
REVOKE ALL ON FUNCTION public.offline_time(timestamptz, timestamptz) FROM PUBLIC, anon;
-- Called from the ride status trigger, which runs as the signed-in driver.
GRANT EXECUTE ON FUNCTION public.offline_time(timestamptz, timestamptz) TO authenticated;

-- Trip end time: the offline time when the driver's phone recorded it.
CREATE OR REPLACE FUNCTION public.stamp_ride_status() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE offline_at timestamptz := NULLIF(current_setting('mboa.offline_at', true), '')::timestamptz;
BEGIN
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
END $$;

/** A driver ends a trip that was recorded offline. Safe to send twice. */
CREATE OR REPLACE FUNCTION public.complete_trip_offline(p_ride uuid, p_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests%ROWTYPE;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride;
  IF r.id IS NULL OR r.driver_id IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF r.status = 'completed' THEN RETURN jsonb_build_object('status', 'completed', 'already', true, 'completed_at', r.completed_at); END IF;
  IF r.status <> 'in_progress' THEN RAISE EXCEPTION 'NOT_STARTED: this trip was not in progress (%)', r.status; END IF;
  PERFORM set_config('mboa.offline_at', coalesce(p_at::text, ''), true);
  UPDATE ride_requests SET status = 'completed' WHERE id = p_ride RETURNING * INTO r;
  PERFORM set_config('mboa.offline_at', '', true);
  RETURN jsonb_build_object('status', 'completed', 'completed_at', r.completed_at, 'fare', r.fare);
END $$;
REVOKE ALL ON FUNCTION public.complete_trip_offline(uuid, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_trip_offline(uuid, timestamptz) TO authenticated;

/** A courier hands over an order offline, with the customer's code; sent when
 *  the network is back. A wrong code is kept on record for the team. Safe to send twice. */
CREATE OR REPLACE FUNCTION public.complete_errand_offline(p_errand uuid, p_code text, p_at timestamptz, p_lat double precision DEFAULT NULL, p_lng double precision DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e errands%ROWTYPE; res jsonb; at timestamptz;
BEGIN
  SELECT * INTO e FROM errands WHERE id = p_errand;
  IF e.id IS NULL OR e.driver_id IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF e.status = 'delivered' THEN RETURN jsonb_build_object('status', 'delivered', 'already', true); END IF;
  BEGIN
    res := public.complete_errand(p_errand, p_code);
  EXCEPTION WHEN OTHERS THEN
    -- Keep a trace for the team (the handover happened without network).
    -- Answer instead of raising, so the record is kept and the phone stops retrying.
    PERFORM public.errand_log(p_errand, 'offline_handover_failed', left('Offline handover at ' || coalesce(p_at::text, '?') || ': ' || SQLERRM, 300));
    RETURN jsonb_build_object('status', 'failed', 'error', regexp_replace(SQLERRM, '^[A-Z_]+: ?', ''));
  END;
  at := public.offline_time(p_at, e.picked_up_at);
  UPDATE errands SET delivered_at = at WHERE id = p_errand;
  PERFORM public.errand_log(p_errand, 'delivered_offline', format('Handed over without network at %s%s', to_char(at AT TIME ZONE 'Africa/Douala', 'DD/MM HH24:MI'),
    CASE WHEN p_lat IS NOT NULL AND p_lng IS NOT NULL THEN format(' (%s, %s)', round(p_lat::numeric, 4), round(p_lng::numeric, 4)) ELSE '' END));
  RETURN res || jsonb_build_object('delivered_at', at, 'offline', true);
END $$;
REVOKE ALL ON FUNCTION public.complete_errand_offline(uuid, text, timestamptz, double precision, double precision) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_errand_offline(uuid, text, timestamptz, double precision, double precision) TO authenticated;

-- ---------------------------------------------------------------------------
-- 4. SMS backup for app bookings: the PIN when a driver accepts.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sms_backup_app_ride() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ph text; drv text; plate text; pin text;
BEGIN
  IF NEW.status <> 'accepted' OR OLD.status = 'accepted' OR coalesce(NEW.booking_channel, 'app') IN ('whatsapp', 'sms', 'ussd', 'voice') THEN RETURN NULL; END IF;
  IF public.resilience_setting('sms_backup_app_rides', 1) <= 0 THEN RETURN NULL; END IF;
  SELECT phone INTO ph FROM profiles WHERE id = NEW.user_id;
  IF length(regexp_replace(coalesce(ph, ''), '\D', '', 'g')) < 8 THEN RETURN NULL; END IF;
  SELECT split_part(coalesce(full_name, ''), ' ', 1), vehicle_plate INTO drv, plate FROM profiles WHERE id = NEW.driver_id;
  SELECT rp.pin INTO pin FROM ride_pins rp WHERE rp.ride_id = NEW.id;
  INSERT INTO channel_outbox (channel, phone, body, ride_id) VALUES ('sms', public.channel_phone(ph),
    format('MboaExpress: %s arrive%s. Code PIN du trajet : %s (à donner au chauffeur). Urgence : police 117, gendarmerie 113.',
      coalesce(nullif(drv, ''), 'Votre chauffeur'), CASE WHEN coalesce(plate, '') <> '' THEN ' (' || plate || ')' ELSE '' END, coalesce(pin, '----')), NEW.id);
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS sms_backup_app_ride ON public.ride_requests;
CREATE TRIGGER sms_backup_app_ride AFTER UPDATE OF status ON public.ride_requests FOR EACH ROW EXECUTE FUNCTION public.sms_backup_app_ride();
