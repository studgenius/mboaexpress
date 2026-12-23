-- Shop orders: how long the goods wait for a courier (shelf hold)
--
-- When a shop marks an order ready, the goods are off the shelf. They are kept
-- for a set time. If no courier collects them by then, the order is cancelled,
-- the customer gets a full refund and the shop is told to put the goods back.
--   1. Deadline: set at "ready" (shop's own time, else by category).
--   2. A courier who accepts near the end gets time to reach the shop, once,
--      with a hard limit, so the goods can never be held for ever.
--   3. A courier who accepts and does not come loses the order to another one.
--   4. At the deadline: refund, SMS to the customer and the shop, and the shop
--      confirms "back on the shelves".
-- Settings: app_settings.shelf_hold (admins change them in the database).

INSERT INTO public.app_settings (key, value) VALUES ('shelf_hold', jsonb_build_object(
  'default_minutes', 60,   -- supermarkets, groceries, pharmacies, bars...
  'food_minutes', 30,      -- restaurants and bakeries: food does not wait
  'courier_minutes', 20,   -- time a courier has to collect
  'near_shop_m', 400       -- a courier this close is arriving: do not take it back yet
)) ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.shelf_setting(p_key text, p_default int) RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT CASE WHEN jsonb_typeof(value -> p_key) = 'number' THEN round((value ->> p_key)::numeric)::int END
                   FROM app_settings WHERE key = 'shelf_hold'), p_default);
$$;
REVOKE ALL ON FUNCTION public.shelf_setting(text, int) FROM PUBLIC, anon, authenticated;

ALTER TABLE public.vendors ADD COLUMN IF NOT EXISTS hold_minutes integer CHECK (hold_minutes BETWEEN 15 AND 240);
ALTER TABLE public.errands ADD COLUMN IF NOT EXISTS vendor_hold_until timestamptz;
ALTER TABLE public.errands ADD COLUMN IF NOT EXISTS vendor_restocked_at timestamptz;
ALTER TABLE public.errands DROP CONSTRAINT IF EXISTS errands_vendor_status_check;
ALTER TABLE public.errands ADD CONSTRAINT errands_vendor_status_check CHECK (vendor_status IN ('pending', 'accepted', 'ready', 'rejected', 'returned'));
CREATE INDEX IF NOT EXISTS errands_hold_idx ON public.errands (vendor_hold_until) WHERE vendor_status = 'ready' AND status IN ('searching', 'accepted');

/** Minutes a shop keeps a ready order: its own choice, else by category. */
CREATE OR REPLACE FUNCTION public.vendor_hold_minutes(p_vendor uuid) RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT coalesce(v.hold_minutes, CASE WHEN v.category IN ('restaurant', 'bakery') THEN public.shelf_setting('food_minutes', 30) END)
                   FROM vendors v WHERE v.id = p_vendor), public.shelf_setting('default_minutes', 60));
$$;
REVOKE ALL ON FUNCTION public.vendor_hold_minutes(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vendor_hold_minutes(uuid) TO authenticated;

/** The shop sets its own time; null goes back to the usual one. */
CREATE OR REPLACE FUNCTION public.set_vendor_hold(p_vendor uuid, p_minutes int) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_vendor_member(p_vendor, true) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF p_minutes IS NOT NULL AND p_minutes NOT BETWEEN 15 AND 240 THEN RAISE EXCEPTION 'INVALID_TIME: choose between 15 and 240 minutes'; END IF;
  UPDATE vendors SET hold_minutes = p_minutes WHERE id = p_vendor;
  RETURN jsonb_build_object('hold_minutes', public.vendor_hold_minutes(p_vendor));
END $$;
REVOKE ALL ON FUNCTION public.set_vendor_hold(uuid, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_vendor_hold(uuid, int) TO authenticated;

/** Sets the deadline at "ready"; gives a late courier time to arrive (bounded). */
CREATE OR REPLACE FUNCTION public.shelf_hold_deadline() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE hold interval; ride interval := make_interval(mins => public.shelf_setting('courier_minutes', 20));
BEGIN
  IF NEW.kind <> 'vendor' OR NEW.vendor_status IS DISTINCT FROM 'ready' THEN RETURN NEW; END IF;
  hold := make_interval(mins => public.vendor_hold_minutes(NEW.vendor_id));
  IF OLD.vendor_status IS DISTINCT FROM 'ready' THEN
    NEW.vendor_hold_until := greatest(now(), coalesce(NEW.scheduled_for, now())) + hold;
  ELSIF NEW.driver_id IS NOT NULL AND OLD.driver_id IS DISTINCT FROM NEW.driver_id AND NEW.vendor_hold_until IS NOT NULL THEN
    NEW.vendor_hold_until := greatest(NEW.vendor_hold_until,
      least(now() + ride, greatest(NEW.vendor_ready_at, coalesce(NEW.scheduled_for, NEW.vendor_ready_at)) + hold + ride));
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.shelf_hold_deadline() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS shelf_hold_deadline ON public.errands;
CREATE TRIGGER shelf_hold_deadline BEFORE UPDATE OF vendor_status, driver_id ON public.errands
  FOR EACH ROW EXECUTE FUNCTION public.shelf_hold_deadline();

-- Orders already waiting get a full hold from now, not a surprise refund.
UPDATE public.errands SET vendor_hold_until = now() + make_interval(mins => public.vendor_hold_minutes(vendor_id))
 WHERE kind = 'vendor' AND vendor_status = 'ready' AND status IN ('searching', 'accepted') AND vendor_hold_until IS NULL;

/** Cancels an uncollected shop order: full refund, goods back to the shelves. */
CREATE OR REPLACE FUNCTION public.return_to_shelf(p_errand uuid, p_reason text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e errands%ROWTYPE; v vendors%ROWTYPE; ph text; drv text;
BEGIN
  SELECT * INTO e FROM errands WHERE id = p_errand FOR UPDATE;
  -- Checked again under the lock: the courier may just have collected it.
  IF e.id IS NULL OR e.kind <> 'vendor' OR e.picked_up_at IS NOT NULL OR e.status NOT IN ('searching', 'accepted') THEN RETURN false; END IF;
  SELECT * INTO v FROM vendors WHERE id = e.vendor_id;
  UPDATE errands SET vendor_status = 'returned' WHERE id = e.id;
  PERFORM public.errand_refund(e.id, p_reason);
  PERFORM public.errand_log(e.id, 'returned_to_shelf', 'Automatic: not collected in time');

  SELECT phone INTO ph FROM profiles WHERE id = e.customer_id;
  IF length(regexp_replace(coalesce(ph, ''), '\D', '', 'g')) >= 8 THEN
    INSERT INTO channel_outbox (channel, phone, body, errand_id) VALUES ('sms', public.channel_phone(ph),
      format('MboaExpress: aucun livreur n''a pu récupérer la commande %s chez %s à temps. Elle est annulée et les %s FCFA sont de retour dans votre portefeuille.', e.code, coalesce(v.name, 'la boutique'), e.hold_amount), e.id);
  END IF;
  IF length(regexp_replace(coalesce(v.phone, ''), '\D', '', 'g')) >= 8 THEN
    INSERT INTO channel_outbox (channel, phone, body, errand_id) VALUES ('sms', public.channel_phone(v.phone),
      format('MboaExpress: la commande %s n''a pas été récupérée à temps. Ne la remettez plus à un livreur : remettez les articles en rayon, puis confirmez dans Commandes.', e.code), e.id);
  END IF;
  IF e.driver_id IS NOT NULL THEN
    SELECT phone INTO drv FROM profiles WHERE id = e.driver_id;
    IF length(regexp_replace(coalesce(drv, ''), '\D', '', 'g')) >= 8 THEN
      INSERT INTO channel_outbox (channel, phone, body, errand_id) VALUES ('sms', public.channel_phone(drv),
        format('MboaExpress: la commande %s est annulée, le délai de retrait est dépassé. N''allez plus à la boutique.', e.code), e.id);
    END IF;
  END IF;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.return_to_shelf(uuid, text) FROM PUBLIC, anon, authenticated;

/** Every minute: orders past their deadline, and couriers who never came. */
CREATE OR REPLACE FUNCTION public.shelf_hold_sweep() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; ph text; dist double precision; n_returned int := 0; n_released int := 0;
  ride interval := make_interval(mins => public.shelf_setting('courier_minutes', 20));
  near_m int := public.shelf_setting('near_shop_m', 400);
BEGIN
  FOR r IN SELECT e.* FROM errands e
           WHERE e.kind = 'vendor' AND e.vendor_status = 'ready' AND e.status IN ('searching', 'accepted') AND e.picked_up_at IS NULL
             AND (e.vendor_hold_until <= now()
                  OR (e.driver_id IS NOT NULL AND greatest(e.accepted_at, e.vendor_ready_at, e.scheduled_for) <= now() - ride))
           FOR UPDATE SKIP LOCKED LOOP
    dist := NULL;
    IF r.driver_id IS NOT NULL THEN
      SELECT public.geo_distance_m(l.latitude, l.longitude, r.market_lat, r.market_lng) INTO dist
        FROM user_locations l WHERE l.user_id = r.driver_id AND l.updated_at > now() - interval '3 minutes';
      -- Arriving at the shop: a few more minutes, never more than ten past the limit.
      IF dist IS NOT NULL AND dist <= near_m
         AND now() < greatest(r.vendor_hold_until, greatest(r.accepted_at, r.vendor_ready_at, r.scheduled_for) + ride) + interval '10 minutes' THEN CONTINUE; END IF;
    END IF;
    IF r.vendor_hold_until <= now() THEN
      IF public.return_to_shelf(r.id, 'No courier collected the order in time: full refund') THEN n_returned := n_returned + 1; END IF;
    ELSE
      -- Time is left: offer it to the other couriers.
      UPDATE errands SET driver_id = NULL, status = 'searching', accepted_at = NULL, updated_at = now() WHERE id = r.id;
      PERFORM public.errand_log(r.id, 'released', 'Automatic: the courier did not collect in time');
      SELECT phone INTO ph FROM profiles WHERE id = r.driver_id;
      IF length(regexp_replace(coalesce(ph, ''), '\D', '', 'g')) >= 8 THEN
        INSERT INTO channel_outbox (channel, phone, body, errand_id) VALUES ('sms', public.channel_phone(ph),
          format('MboaExpress: la commande %s n''a pas été récupérée à temps, elle est proposée à un autre livreur.', r.code), r.id);
      END IF;
      n_released := n_released + 1;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('returned', n_returned, 'released', n_released);
END $$;
REVOKE ALL ON FUNCTION public.shelf_hold_sweep() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('mboa-shelf-hold', '* * * * *', 'SELECT public.shelf_hold_sweep()');
  END IF;
END $$;

-- Shop actions: adds "restocked".
CREATE OR REPLACE FUNCTION public.vendor_order_action(p_errand uuid, p_action text, p_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e errands%ROWTYPE;
BEGIN
  SELECT * INTO e FROM errands WHERE id = p_errand AND kind = 'vendor' FOR UPDATE;
  IF e.id IS NULL OR NOT public.is_vendor_member(e.vendor_id) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  -- The shop confirms that the goods of an uncollected order are back in place.
  IF p_action = 'restocked' THEN
    IF e.vendor_status IS DISTINCT FROM 'returned' THEN RAISE EXCEPTION 'INVALID_STEP'; END IF;
    UPDATE errands SET vendor_restocked_at = coalesce(vendor_restocked_at, now()), updated_at = now() WHERE id = e.id;
    IF e.vendor_restocked_at IS NULL THEN PERFORM public.errand_log(e.id, 'vendor_restocked', NULL); END IF;
    RETURN jsonb_build_object('vendor_status', 'returned', 'restocked', true);
  END IF;
  IF e.status IN ('delivered', 'cancelled') THEN RAISE EXCEPTION 'TOO_LATE'; END IF;
  IF p_action = 'accept' AND e.vendor_status = 'pending' THEN
    UPDATE errands SET vendor_status = 'accepted', updated_at = now() WHERE id = e.id;
    PERFORM public.errand_log(e.id, 'vendor_accepted', NULL);
  ELSIF p_action = 'ready' AND e.vendor_status IN ('pending', 'accepted') THEN
    UPDATE errands SET vendor_status = 'ready', vendor_ready_at = now(), updated_at = now() WHERE id = e.id;
    PERFORM public.errand_log(e.id, 'vendor_ready', NULL);
  ELSIF p_action = 'reject' AND e.vendor_status IN ('pending', 'accepted') AND e.picked_up_at IS NULL THEN
    UPDATE errands SET vendor_status = 'rejected' WHERE id = e.id;
    PERFORM public.errand_refund(e.id, coalesce(nullif(trim(p_reason), ''), 'The shop could not prepare the order'));
    PERFORM public.errand_log(e.id, 'cancelled', 'By the shop' || coalesce(': ' || nullif(trim(p_reason), ''), ''));
  ELSE
    RAISE EXCEPTION 'INVALID_STEP';
  END IF;
  RETURN jsonb_build_object('vendor_status', (SELECT vendor_status FROM errands WHERE id = e.id));
END $$;

-- The general sweep leaves ready shop orders to their own deadline.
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

  -- Errands no courier took (not scheduled for later): refund. A shop order that
  -- is ready follows its own deadline (shelf_hold_sweep); one still being
  -- prepared gets at least the shop's preparation time.
  FOR r IN SELECT e.id, e.kind FROM errands e LEFT JOIN vendors v ON v.id = e.vendor_id
           WHERE e.status = 'searching' AND e.driver_id IS NULL AND (e.kind <> 'vendor' OR e.vendor_status = 'accepted')
             AND coalesce(e.scheduled_for, e.created_at) < now() - make_interval(mins => greatest(public.resilience_setting('errand_search_minutes', 45)::int,
                                                                                    CASE WHEN e.kind = 'vendor' THEN coalesce(v.prep_minutes, 0) + 15 ELSE 0 END))
           FOR UPDATE OF e SKIP LOCKED LOOP
    IF r.kind = 'vendor' THEN
      PERFORM public.return_to_shelf(r.id, 'No courier was available: full refund');
    ELSE
      PERFORM public.errand_refund(r.id, 'No courier was available: full refund');
      PERFORM public.errand_log(r.id, 'cancelled', 'Automatic: no courier available');
    END IF;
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
