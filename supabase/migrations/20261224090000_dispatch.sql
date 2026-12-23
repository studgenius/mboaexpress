-- Finding a courier: alerts, widening search, bonus, team alert
--
-- Until now couriers saw an order only with the Errands page open. Now:
--   1. When an order needs a courier, the nearest free couriers are alerted
--      first (in the app with a sound, and by phone notification).
--   2. Nobody accepts: the area widens every minute, then the courier's pay goes
--      up in small steps (paid by MboaExpress), then the team is alerted.
--   3. The database calls the sending functions itself, every minute and at once
--      for a new order. No address or key to type in the dashboard.
--   4. Every timer the app needs is (re)created in one place: on projects where
--      pg_cron was enabled late, the older ones had been skipped.
-- Settings: app_settings.dispatch.

INSERT INTO public.app_settings (key, value) VALUES ('dispatch', jsonb_build_object(
  'enabled', true,
  'near_km', 3, 'near_couriers', 5,        -- first alert
  'wide_km', 6, 'wide_couriers', 15,       -- a minute later
  -- then everyone up to this distance (test projects: testers may be abroad)
  'max_km', CASE WHEN EXISTS (SELECT 1 FROM public.app_settings WHERE key = 'demo_wallet_topups' AND value = 'true'::jsonb) THEN 20000 ELSE 15 END,
  'bonus_after_min', 4, 'bonus_step', 150, 'bonus_max', 300,  -- FCFA, paid by MboaExpress; 0 = off
  'team_alert_min', 10
)) ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.dispatch_setting(p_key text, p_default numeric) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT CASE jsonb_typeof(value -> p_key) WHEN 'number' THEN (value ->> p_key)::numeric WHEN 'boolean' THEN CASE WHEN (value ->> p_key)::boolean THEN 1 ELSE 0 END END
                   FROM app_settings WHERE key = 'dispatch'), p_default);
$$;
REVOKE ALL ON FUNCTION public.dispatch_setting(text, numeric) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 1. The database calls its own Edge Functions
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.internal_config (key text PRIMARY KEY, value text NOT NULL);
ALTER TABLE public.internal_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.internal_config FROM PUBLIC, anon, authenticated;
INSERT INTO public.internal_config (key, value)
VALUES ('call_key', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')) ON CONFLICT (key) DO NOTHING;
-- 'functions_url' is filled in by the deploy workflow (.github/workflows/supabase-deploy.yml).

/** The function checks that the call really comes from the database. */
CREATE OR REPLACE FUNCTION public.internal_key_ok(p_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT length(coalesce(p_key, '')) = 64 AND EXISTS (SELECT 1 FROM internal_config WHERE key = 'call_key' AND value = p_key);
$$;
REVOKE ALL ON FUNCTION public.internal_key_ok(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.internal_key_ok(text) TO service_role;

/** Asks an Edge Function to run, after commit. Never fails the caller. */
CREATE OR REPLACE FUNCTION public.call_function(p_name text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE base text := (SELECT value FROM internal_config WHERE key = 'functions_url'); k text := (SELECT value FROM internal_config WHERE key = 'call_key');
BEGIN
  IF base IS NULL OR to_regnamespace('net') IS NULL THEN RETURN; END IF;
  EXECUTE 'SELECT net.http_post(url := $1, headers := $2, timeout_milliseconds := 20000)'
    USING base || '/' || p_name, jsonb_build_object('Content-Type', 'application/json', 'x-internal-key', k);
EXCEPTION WHEN OTHERS THEN RAISE WARNING 'call_function %: %', p_name, SQLERRM;
END $$;
REVOKE ALL ON FUNCTION public.call_function(text) FROM PUBLIC, anon, authenticated;

-- Two senders at the same moment must not text people twice, and a text that
-- waited for hours ("your courier is at the door") must not go out any more.
ALTER TABLE public.channel_outbox ADD COLUMN IF NOT EXISTS taken_at timestamptz;
CREATE OR REPLACE FUNCTION public.channel_outbox_take(p_limit int DEFAULT 50)
RETURNS SETOF public.channel_outbox LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE channel_outbox SET attempts = attempts + 1, taken_at = now()
  WHERE id IN (SELECT id FROM channel_outbox WHERE sent_at IS NULL AND attempts < 5 AND created_at > now() - interval '6 hours'
                 AND (taken_at IS NULL OR taken_at < now() - interval '3 minutes')
               ORDER BY created_at LIMIT greatest(1, least(p_limit, 200)) FOR UPDATE SKIP LOCKED)
  RETURNING *;
$$;
REVOKE ALL ON FUNCTION public.channel_outbox_take(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.channel_outbox_take(int) TO service_role;

-- ---------------------------------------------------------------------------
-- 2. Phone notifications (Web Push)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_ok_at timestamptz
);
CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON public.push_subscriptions (user_id);
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.push_subscriptions FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.push_outbox (
  id bigserial PRIMARY KEY,
  subscription_id uuid NOT NULL REFERENCES public.push_subscriptions(id) ON DELETE CASCADE,
  title text NOT NULL, body text NOT NULL, url text NOT NULL DEFAULT '/', tag text,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  taken_at timestamptz, sent_at timestamptz, attempts int NOT NULL DEFAULT 0, last_error text
);
CREATE INDEX IF NOT EXISTS push_outbox_queue_idx ON public.push_outbox (created_at) WHERE sent_at IS NULL;
ALTER TABLE public.push_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.push_outbox FROM PUBLIC, anon, authenticated;

/** The signing keys, made by the push-send function on its first run. */
CREATE OR REPLACE FUNCTION public.push_keys(p_public text DEFAULT NULL, p_private text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_public IS NOT NULL AND p_private IS NOT NULL THEN
    INSERT INTO internal_config (key, value) VALUES ('push_keys', jsonb_build_object('public', p_public, 'private', p_private)::text) ON CONFLICT (key) DO NOTHING;
  END IF;
  RETURN (SELECT value::jsonb FROM internal_config WHERE key = 'push_keys');
END $$;
REVOKE ALL ON FUNCTION public.push_keys(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.push_keys(text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.push_public_key() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT value::jsonb ->> 'public' FROM internal_config WHERE key = 'push_keys';
$$;
REVOKE ALL ON FUNCTION public.push_public_key() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.push_public_key() TO authenticated;

/** Only the browsers' own push services: the server must not be made to call other addresses. */
CREATE OR REPLACE FUNCTION public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF length(coalesce(p_endpoint, '')) > 1000 OR coalesce(p_endpoint, '') !~ '^https://(fcm\.googleapis\.com|web\.push\.apple\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)/[^\s]+$'
     OR coalesce(p_p256dh, '') !~ '^[A-Za-z0-9_-]{80,100}$' OR coalesce(p_auth, '') !~ '^[A-Za-z0-9_-]{16,40}$' THEN
    RAISE EXCEPTION 'INVALID_SUBSCRIPTION: this browser is not supported for notifications';
  END IF;
  -- The same phone with another account: the notifications follow the account in use.
  INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES (auth.uid(), p_endpoint, p_p256dh, p_auth)
  ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth;
  DELETE FROM push_subscriptions WHERE user_id = auth.uid()
    AND id NOT IN (SELECT id FROM push_subscriptions WHERE user_id = auth.uid() ORDER BY (endpoint = p_endpoint) DESC, created_at DESC LIMIT 5);
  RETURN jsonb_build_object('ok', true);
END $$;
REVOKE ALL ON FUNCTION public.save_push_subscription(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_push_subscription(text, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.remove_push_subscription(p_endpoint text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  DELETE FROM push_subscriptions WHERE endpoint = p_endpoint AND user_id = auth.uid();
$$;
REVOKE ALL ON FUNCTION public.remove_push_subscription(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_push_subscription(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.push_notify(p_user uuid, p_title text, p_body text, p_url text, p_tag text, p_minutes int DEFAULT 5) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO push_outbox (subscription_id, title, body, url, tag, expires_at)
  SELECT id, left(p_title, 80), left(p_body, 180), p_url, p_tag, now() + make_interval(mins => p_minutes) FROM push_subscriptions WHERE user_id = p_user;
$$;
REVOKE ALL ON FUNCTION public.push_notify(uuid, text, text, text, text, int) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.push_take(p_limit int DEFAULT 100) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  WITH t AS (
    UPDATE push_outbox SET attempts = attempts + 1, taken_at = now()
    WHERE id IN (SELECT id FROM push_outbox WHERE sent_at IS NULL AND attempts < 3 AND expires_at > now() AND (taken_at IS NULL OR taken_at < now() - interval '1 minute')
                 ORDER BY id LIMIT least(greatest(p_limit, 1), 200) FOR UPDATE SKIP LOCKED) RETURNING *)
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth, 'title', t.title, 'body', t.body, 'url', t.url, 'tag', t.tag,
    'ttl', greatest(30, ceil(extract(epoch FROM t.expires_at - now())))::int)), '[]'::jsonb)
  FROM t JOIN push_subscriptions s ON s.id = t.subscription_id;
$$;
CREATE OR REPLACE FUNCTION public.push_done(p_id bigint, p_ok boolean, p_gone boolean DEFAULT false, p_error text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE sub uuid := (SELECT subscription_id FROM push_outbox WHERE id = p_id);
BEGIN
  IF p_gone THEN DELETE FROM push_subscriptions WHERE id = sub; RETURN; END IF;
  UPDATE push_outbox SET sent_at = CASE WHEN p_ok THEN now() END, last_error = left(p_error, 200) WHERE id = p_id;
  IF p_ok THEN UPDATE push_subscriptions SET last_ok_at = now() WHERE id = sub; END IF;
END $$;
REVOKE ALL ON FUNCTION public.push_take(int), public.push_done(bigint, boolean, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.push_take(int), public.push_done(bigint, boolean, boolean, text) TO service_role;

-- ---------------------------------------------------------------------------
-- 3. Offers to couriers
-- ---------------------------------------------------------------------------
ALTER TABLE public.errands ADD COLUMN IF NOT EXISTS courier_bonus integer NOT NULL DEFAULT 0 CHECK (courier_bonus BETWEEN 0 AND 5000);

CREATE TABLE IF NOT EXISTS public.errand_dispatch (
  errand_id uuid PRIMARY KEY REFERENCES public.errands(id) ON DELETE CASCADE,
  from_at timestamptz NOT NULL,      -- when to start looking
  wave int NOT NULL DEFAULT 0,       -- 1 near, 2 wider, 3 everyone
  last_run_at timestamptz,
  team_alerted_at timestamptz
);
ALTER TABLE public.errand_dispatch ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.errand_dispatch FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS public.courier_offers (
  errand_id uuid NOT NULL REFERENCES public.errands(id) ON DELETE CASCADE,
  driver_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  wave int NOT NULL, distance_m int,
  created_at timestamptz NOT NULL DEFAULT now(),
  declined_at timestamptz,
  PRIMARY KEY (errand_id, driver_id)
);
CREATE INDEX IF NOT EXISTS courier_offers_driver_idx ON public.courier_offers (driver_id, created_at DESC);
ALTER TABLE public.courier_offers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.courier_offers FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.courier_offers TO authenticated;
DROP POLICY IF EXISTS "Couriers see their offers" ON public.courier_offers;
CREATE POLICY "Couriers see their offers" ON public.courier_offers FOR SELECT TO authenticated USING (driver_id = auth.uid() OR public.is_admin());
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'courier_offers') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.courier_offers;
  END IF;
END $$;

-- "Go offline" is a choice and is respected. Losing the connection (phone
-- locked, app closed) is not: those couriers can still be reached by notification.
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS offline_by_choice boolean NOT NULL DEFAULT false;
CREATE OR REPLACE FUNCTION public.note_offline_choice() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.is_online THEN NEW.offline_by_choice := false;
  ELSIF OLD.is_online AND auth.uid() = NEW.id THEN NEW.offline_by_choice := true;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS note_offline_choice ON public.profiles;
CREATE TRIGGER note_offline_choice BEFORE UPDATE OF is_online ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.note_offline_choice();

CREATE OR REPLACE FUNCTION public.courier_busy(p_user uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM errands WHERE driver_id = p_user AND status NOT IN ('searching', 'delivered', 'cancelled'))
      OR EXISTS (SELECT 1 FROM ride_requests WHERE driver_id = p_user AND status IN ('accepted', 'arrived', 'in_progress'))
      OR EXISTS (SELECT 1 FROM parcel_shipments WHERE courier_id = p_user AND status IN ('assigned', 'out_for_delivery'));
$$;
REVOKE ALL ON FUNCTION public.courier_busy(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.courier_pay(p_fee int, p_bonus int) RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p_fee - round(p_fee * coalesce((public.errand_setting('driver_commission_pct'))::int, 15) / 100.0)::int + coalesce(p_bonus, 0);
$$;
REVOKE ALL ON FUNCTION public.courier_pay(int, int) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.errand_needs_courier(e public.errands) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT e.status = 'searching' AND e.driver_id IS NULL AND (e.kind <> 'vendor' OR e.vendor_status IN ('accepted', 'ready'));
$$;
REVOKE ALL ON FUNCTION public.errand_needs_courier(public.errands) FROM PUBLIC, anon, authenticated;

/** One round for one order: alert the next couriers, raise the bonus, tell the team. */
CREATE OR REPLACE FUNCTION public.dispatch_errand(p_errand uuid) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e errands%ROWTYPE; d errand_dispatch%ROWTYPE; r record; w int; n int := 0; mins numeric; bonus int; raised boolean;
  la double precision; ln double precision; radius double precision; lim int; fr boolean;
  hour int := extract(hour FROM now() AT TIME ZONE 'Africa/Douala');
BEGIN
  IF public.dispatch_setting('enabled', 1) <= 0 THEN RETURN 0; END IF;
  SELECT * INTO e FROM errands WHERE id = p_errand FOR UPDATE;
  SELECT * INTO d FROM errand_dispatch WHERE errand_id = p_errand;
  IF e.id IS NULL OR d.errand_id IS NULL OR NOT public.errand_needs_courier(e) OR d.from_at > now() THEN RETURN 0; END IF;
  la := coalesce(e.market_lat, e.lat); ln := coalesce(e.market_lng, e.lng);
  mins := extract(epoch FROM now() - d.from_at) / 60;

  bonus := greatest(e.courier_bonus, least(public.dispatch_setting('bonus_max', 300),
    public.dispatch_setting('bonus_step', 150) * floor(mins / greatest(public.dispatch_setting('bonus_after_min', 4), 1)))::int);
  raised := bonus > e.courier_bonus;
  IF raised THEN
    UPDATE errands SET courier_bonus = bonus WHERE id = e.id;
    PERFORM public.errand_log(e.id, 'courier_bonus', bonus || ' FCFA');
  END IF;

  w := d.wave;
  LOOP
    w := least(w + 1, 3);
    radius := 1000 * CASE w WHEN 1 THEN public.dispatch_setting('near_km', 3) WHEN 2 THEN public.dispatch_setting('wide_km', 6) ELSE public.dispatch_setting('max_km', 15) END;
    lim := CASE w WHEN 1 THEN public.dispatch_setting('near_couriers', 5) WHEN 2 THEN public.dispatch_setting('wide_couriers', 15) ELSE 100 END;
    INSERT INTO courier_offers (errand_id, driver_id, wave, distance_m)
    SELECT e.id, c.id, w, round(c.dist)::int FROM (
      SELECT p.id, CASE WHEN l.updated_at > now() - interval '30 minutes' THEN public.geo_distance_m(l.latitude, l.longitude, la, ln) END AS dist
        FROM profiles p LEFT JOIN user_locations l ON l.user_id = p.id
       WHERE p.errands_enabled AND p.id <> e.customer_id AND public.errand_driver_ok(e.kind, p.id)
         AND (p.is_online OR (w = 3 AND NOT p.offline_by_choice AND hour BETWEEN 6 AND 21 AND EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = p.id)))
         AND NOT EXISTS (SELECT 1 FROM courier_offers o WHERE o.errand_id = e.id AND o.driver_id = p.id)
         AND NOT public.courier_busy(p.id) AND NOT public.is_isolated(p.id)) c
     WHERE (c.dist <= radius) OR (w = 3 AND c.dist IS NULL)
     ORDER BY c.dist NULLS LAST LIMIT lim
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    EXIT WHEN n > 0 OR w = 3;
  END LOOP;

  FOR r IN SELECT o.driver_id, o.distance_m, o.created_at = now() AS fresh, lower(coalesce(p.language, 'fr')) LIKE 'en%' AS en
             FROM courier_offers o JOIN profiles p ON p.id = o.driver_id
            WHERE o.errand_id = e.id AND o.declined_at IS NULL AND (raised OR o.created_at = now()) AND NOT public.courier_busy(o.driver_id) LOOP
    PERFORM public.push_notify(r.driver_id,
      CASE WHEN r.en THEN 'Delivery: earn ' ELSE 'Livraison : gagnez ' END || public.courier_pay(e.delivery_fee, bonus) || ' FCFA',
      concat_ws(' · ', CASE WHEN r.distance_m < 50000 THEN CASE WHEN r.en THEN 'Pick-up ' ELSE 'Retrait à ' END || round(r.distance_m / 1000.0, 1) || CASE WHEN r.en THEN ' km away' ELSE ' km' END END,
        CASE WHEN bonus > 0 THEN CASE WHEN r.en THEN 'includes a ' || bonus || ' FCFA bonus' ELSE 'dont ' || bonus || ' FCFA de bonus' END END,
        CASE WHEN r.en THEN 'Open to accept' ELSE 'Ouvrez pour accepter' END),
      '/?open=derrands', 'errand-' || left(e.id::text, 8), 5);
  END LOOP;

  IF d.team_alerted_at IS NULL AND mins >= public.dispatch_setting('team_alert_min', 10) THEN
    UPDATE errand_dispatch SET team_alerted_at = now() WHERE errand_id = e.id;
    PERFORM public.errand_log(e.id, 'team_alerted', 'No courier after ' || floor(mins) || ' min');
    FOR r IN SELECT DISTINCT p.id FROM profiles p JOIN push_subscriptions s ON s.user_id = p.id WHERE p.role = 'admin' LOOP
      PERFORM public.push_notify(r.id, 'Order without a courier', e.code || ' has waited ' || floor(mins) || ' min. Call a courier or the customer.', '/?open=aerrands', 'team-' || left(e.id::text, 8), 15);
    END LOOP;
  END IF;
  UPDATE errand_dispatch SET wave = w, last_run_at = now() WHERE errand_id = e.id;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.dispatch_errand(uuid) FROM PUBLIC, anon, authenticated;

/** Starts looking as soon as an order needs a courier. Never blocks the order. */
CREATE OR REPLACE FUNCTION public.dispatch_on_open() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE was boolean := false; start timestamptz := now(); prep int;
BEGIN
  IF NOT public.errand_needs_courier(NEW) THEN RETURN NULL; END IF;
  BEGIN
    IF TG_OP = 'UPDATE' THEN was := public.errand_needs_courier(OLD); END IF;
    IF was AND NEW.vendor_status IS NOT DISTINCT FROM OLD.vendor_status THEN RETURN NULL; END IF;
    -- A shop still preparing: a courier is wanted about 15 minutes before it is ready.
    IF NEW.kind = 'vendor' AND NEW.vendor_status = 'accepted' THEN
      SELECT prep_minutes INTO prep FROM vendors WHERE id = NEW.vendor_id;
      start := now() + make_interval(mins => greatest(coalesce(prep, 20) - 15, 0));
    END IF;
    IF NEW.scheduled_for IS NOT NULL THEN start := greatest(start, NEW.scheduled_for - interval '45 minutes'); END IF;
    INSERT INTO errand_dispatch (errand_id, from_at) VALUES (NEW.id, start)
    ON CONFLICT (errand_id) DO UPDATE SET from_at = CASE WHEN was THEN least(errand_dispatch.from_at, EXCLUDED.from_at) ELSE EXCLUDED.from_at END,
      wave = CASE WHEN was THEN errand_dispatch.wave ELSE 0 END, team_alerted_at = CASE WHEN was THEN errand_dispatch.team_alerted_at END;
    -- Given back by a courier: ask the others again, not the same one.
    IF NOT was AND TG_OP = 'UPDATE' THEN
      DELETE FROM courier_offers WHERE errand_id = NEW.id AND declined_at IS NULL AND driver_id IS DISTINCT FROM OLD.driver_id;
      IF OLD.driver_id IS NOT NULL THEN
        INSERT INTO courier_offers (errand_id, driver_id, wave, declined_at) VALUES (NEW.id, OLD.driver_id, 0, now())
        ON CONFLICT (errand_id, driver_id) DO UPDATE SET declined_at = now();
      END IF;
    END IF;
    IF start <= now() THEN
      PERFORM public.dispatch_errand(NEW.id);
      PERFORM public.call_function('push-send');
    END IF;
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'dispatch %: %', NEW.code, SQLERRM;
  END;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.dispatch_on_open() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS dispatch_on_open ON public.errands;
CREATE TRIGGER dispatch_on_open AFTER INSERT OR UPDATE OF status, vendor_status, driver_id ON public.errands
  FOR EACH ROW EXECUTE FUNCTION public.dispatch_on_open();

/** Every minute: the next round for each order still waiting. */
CREATE OR REPLACE FUNCTION public.dispatch_sweep() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; n int := 0;
BEGIN
  FOR r IN SELECT e.id FROM errands e JOIN errand_dispatch d ON d.errand_id = e.id
            WHERE e.status = 'searching' AND e.driver_id IS NULL AND d.from_at <= now() AND (d.last_run_at IS NULL OR d.last_run_at < now() - interval '40 seconds')
            ORDER BY d.from_at LIMIT 200 FOR UPDATE OF e SKIP LOCKED LOOP
    n := n + public.dispatch_errand(r.id);
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.dispatch_sweep() FROM PUBLIC, anon, authenticated;

/** The courier's current offers (nothing while busy). No customer name or phone. */
CREATE OR REPLACE FUNCTION public.my_courier_offers() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'code', e.code, 'kind', e.kind, 'from', split_part(e.market_name, ',', 1), 'to', split_part(e.address, ',', 1),
      'distance_m', CASE WHEN o.distance_m < 50000 THEN o.distance_m END, 'trip_km', e.distance_km, 'pay', public.courier_pay(e.delivery_fee, e.courier_bonus), 'bonus', e.courier_bonus,
      'cash', e.payment_method = 'cash', 'goods', CASE WHEN e.kind = 'market' THEN e.estimate END, 'ready', e.vendor_status = 'ready', 'hold_until', e.vendor_hold_until, 'offered_at', o.created_at)
      ORDER BY o.created_at DESC), '[]'::jsonb)
  FROM courier_offers o JOIN errands e ON e.id = o.errand_id
  WHERE o.driver_id = auth.uid() AND o.declined_at IS NULL AND public.errand_needs_courier(e) AND public.errand_driver_ok(e.kind) AND NOT public.courier_busy(auth.uid());
$$;
REVOKE ALL ON FUNCTION public.my_courier_offers() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_courier_offers() TO authenticated;

CREATE OR REPLACE FUNCTION public.decline_courier_offer(p_errand uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE courier_offers SET declined_at = coalesce(declined_at, now()) WHERE errand_id = p_errand AND driver_id = auth.uid();
$$;
REVOKE ALL ON FUNCTION public.decline_courier_offer(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.decline_courier_offer(uuid) TO authenticated;

/** Admin › Errands: orders waiting for a courier. */
CREATE OR REPLACE FUNCTION public.admin_waiting_orders() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'online', (SELECT count(*) FROM profiles p WHERE p.is_online AND p.errands_enabled AND public.errand_driver_ok('market', p.id)),
    'reachable', (SELECT count(*) FROM profiles p WHERE NOT p.is_online AND NOT p.offline_by_choice AND p.errands_enabled AND public.errand_driver_ok('market', p.id)
                    AND EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = p.id)),
    'orders', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'code', e.code, 'kind', e.kind, 'from', split_part(e.market_name, ',', 1), 'to', split_part(e.address, ',', 1),
        'minutes', floor(extract(epoch FROM now() - d.from_at) / 60), 'alerted', (SELECT count(*) FROM courier_offers o WHERE o.errand_id = e.id AND o.wave > 0),
        'declined', (SELECT count(*) FROM courier_offers o WHERE o.errand_id = e.id AND o.declined_at IS NOT NULL), 'bonus', e.courier_bonus, 'late', d.team_alerted_at IS NOT NULL) ORDER BY d.from_at), '[]'::jsonb)
      FROM errands e JOIN errand_dispatch d ON d.errand_id = e.id WHERE public.errand_needs_courier(e) AND d.from_at <= now()));
END $$;
REVOKE ALL ON FUNCTION public.admin_waiting_orders() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_waiting_orders() TO authenticated;

/** "Alert everyone again", including couriers who said no. */
CREATE OR REPLACE FUNCTION public.admin_alert_couriers(p_errand uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n int;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  DELETE FROM courier_offers WHERE errand_id = p_errand;
  UPDATE errand_dispatch SET wave = 2, from_at = least(from_at, now()) WHERE errand_id = p_errand;
  n := public.dispatch_errand(p_errand);
  PERFORM public.call_function('push-send');
  RETURN jsonb_build_object('alerted', n);
END $$;
REVOKE ALL ON FUNCTION public.admin_alert_couriers(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_alert_couriers(uuid) TO authenticated;

-- The courier is paid the bonus.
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
  -- The bonus comes out of MboaExpress's share, never from the customer.
  share := e.delivery_fee - round(e.delivery_fee * pct / 100.0)::int + e.courier_bonus;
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
  -- Cash orders: the courier kept the cash, so only the bonus goes to the wallet.
  IF e.payment_method = 'cash' AND e.courier_bonus > 0 THEN
    PERFORM public.errand_wallet(e.driver_id, e.id, 'credit', e.courier_bonus, public.errand_ref('ERB', e.id), 'Errand bonus', 'Errand ' || e.code || ': bonus ' || e.courier_bonus || ' FCFA');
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

-- ---------------------------------------------------------------------------
-- 4. Clean-up and timers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.dispatch_clean() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  DELETE FROM push_outbox WHERE created_at < now() - interval '2 days';
  DELETE FROM courier_offers WHERE created_at < now() - interval '30 days';
$$;
REVOKE ALL ON FUNCTION public.dispatch_clean() FROM PUBLIC, anon, authenticated;

-- An erased account keeps no phone to notify.
CREATE OR REPLACE FUNCTION public.forget_push_on_deletion() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.kind = 'deletion' AND NEW.status = 'completed' THEN
    DELETE FROM push_subscriptions WHERE user_id = NEW.user_id;
    DELETE FROM courier_offers WHERE driver_id = NEW.user_id;
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.forget_push_on_deletion() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS forget_push_on_deletion ON public.data_requests;
CREATE TRIGGER forget_push_on_deletion AFTER UPDATE OF status ON public.data_requests FOR EACH ROW EXECUTE FUNCTION public.forget_push_on_deletion();

/** Creates every timer the app needs. Safe to run again. */
CREATE OR REPLACE FUNCTION public.ensure_timers() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t record; n int := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN RETURN 0; END IF;
  FOR t IN SELECT * FROM (VALUES
    ('mboa-dispatch', '* * * * *', 'SELECT public.dispatch_sweep()'),
    ('mboa-send', '* * * * *', 'SELECT public.call_function(''push-send''); SELECT public.call_function(''summary-mailer'')'),
    ('mboa-shelf-hold', '* * * * *', 'SELECT public.shelf_hold_sweep()'),
    ('mboa-resilience-sweep', '*/5 * * * *', 'SELECT public.resilience_sweep()'),
    ('mboa-security-scan', '7 * * * *', 'SELECT public.run_security_scan()'),
    ('mboaexpress-privacy-daily', '30 2 * * *', 'SELECT public.process_due_deletions(); SELECT public.purge_expired_personal_data()'),
    ('mboa-device-retention', '17 3 * * *', 'SELECT public.device_retention()'),
    ('mboa-expire-gifts', '20 3 * * *', 'SELECT public.expire_gifts()'),
    ('mboa-clean-summaries', '40 3 * * *', 'SELECT public.clean_summaries()'),
    ('mboa-dispatch-clean', '50 3 * * *', 'SELECT public.dispatch_clean()'),
    ('mboa-household-reminders', '0 8 * * *', 'SELECT public.queue_household_reminders()')) x(name, at, cmd) LOOP
    PERFORM cron.schedule(t.name, t.at, t.cmd);
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.ensure_timers() FROM PUBLIC, anon, authenticated;

DO $$ BEGIN
  BEGIN CREATE EXTENSION IF NOT EXISTS pg_net; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pg_net not available: %', SQLERRM; END;
  BEGIN CREATE EXTENSION IF NOT EXISTS pg_cron; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'pg_cron not available: %', SQLERRM; END;
END $$;
SELECT public.ensure_timers();

-- Orders already waiting for a courier join the search now.
INSERT INTO public.errand_dispatch (errand_id, from_at)
SELECT e.id, greatest(now(), coalesce(e.scheduled_for - interval '45 minutes', now())) FROM public.errands e WHERE public.errand_needs_courier(e)
ON CONFLICT (errand_id) DO NOTHING;
