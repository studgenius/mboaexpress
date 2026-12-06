-- Operations: new services, analytics, driver suspension and anomaly
-- protocols, passenger contact, and tips.

-- ===========================================================================
-- 1. Services: admins can add new ones
-- ===========================================================================
-- A ride's service must exist in service_config (or be a built-in type), so a
-- service added by an admin can be quoted and booked without a code change.
ALTER TABLE public.ride_requests DROP CONSTRAINT IF EXISTS ride_requests_service_type_check;

CREATE OR REPLACE FUNCTION public.check_ride_service_type() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.service_type IS NULL
     OR NEW.service_type = ANY (ARRAY['standard', 'coride', 'moto', 'moto_pro', 'private_driver', 'private_driver_city',
                                      'private_driver_intercity', 'airport', 'intercity', 'delivery'])
     OR EXISTS (SELECT 1 FROM service_config WHERE service_type = NEW.service_type) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'UNKNOWN_SERVICE: %', NEW.service_type USING ERRCODE = '23514';
END $$;
DROP TRIGGER IF EXISTS check_ride_service_type ON public.ride_requests;
CREATE TRIGGER check_ride_service_type BEFORE INSERT OR UPDATE OF service_type ON public.ride_requests
  FOR EACH ROW EXECUTE FUNCTION public.check_ride_service_type();

CREATE OR REPLACE FUNCTION public.validate_service_config() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.service_type !~ '^[a-z][a-z0-9_]{2,30}$' THEN RAISE EXCEPTION 'INVALID_SERVICE_KEY: lowercase letters, digits and _ only'; END IF;
  IF TG_OP = 'UPDATE' AND NEW.service_type <> OLD.service_type THEN RAISE EXCEPTION 'SERVICE_KEY_FIXED'; END IF;
  IF coalesce(trim(NEW.label), '') = '' THEN RAISE EXCEPTION 'LABEL_REQUIRED'; END IF;
  IF NEW.commission_rate NOT BETWEEN 0 AND 50 THEN RAISE EXCEPTION 'COMMISSION_RANGE: 0 to 50 %%'; END IF;
  IF NEW.base_fare < 0 OR NEW.per_km_rate < 0 OR NEW.per_minute_rate < 0 OR NEW.min_fare < 0 THEN RAISE EXCEPTION 'NEGATIVE_PRICE'; END IF;
  IF NEW.max_passengers NOT BETWEEN 1 AND 20 THEN RAISE EXCEPTION 'PASSENGERS_RANGE'; END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS validate_service_config ON public.service_config;
CREATE TRIGGER validate_service_config BEFORE INSERT OR UPDATE ON public.service_config
  FOR EACH ROW EXECUTE FUNCTION public.validate_service_config();

-- A new service whose key starts with "moto" is served by motorbikes.
CREATE OR REPLACE FUNCTION public.ride_needs_moto(
  p_service text, p_vehicle text, p_delivery_vehicle text, p_moto_pro boolean
) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT lower(coalesce(p_service, '')) LIKE 'moto%'
      OR lower(coalesce(p_vehicle, '')) LIKE 'moto%'
      OR (lower(coalesce(p_service, '')) = 'delivery' AND lower(coalesce(p_delivery_vehicle, '')) = 'moto')
      OR coalesce(p_moto_pro, false);
$$;

-- ===========================================================================
-- 2. Analytics for the admin dashboard
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.admin_analytics(p_days int DEFAULT 30)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  d int := greatest(1, least(coalesce(p_days, 30), 365));
  t0 timestamptz := date_trunc('day', now()) - make_interval(days => d - 1);
  p0 timestamptz := t0 - make_interval(days => d);
  cur jsonb; prev jsonb;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;

  SELECT jsonb_build_object(
      'completed', count(*) FILTER (WHERE r.status = 'completed'),
      'cancelled', count(*) FILTER (WHERE r.status = 'cancelled'),
      'requests', count(*),
      'gross', coalesce(sum(r.fare) FILTER (WHERE r.status = 'completed'), 0),
      'commission', coalesce(sum(r.fare - coalesce(e.amount, r.fare)) FILTER (WHERE r.status = 'completed'), 0),
      'passengers', count(DISTINCT r.user_id),
      'drivers', count(DISTINCT r.driver_id) FILTER (WHERE r.status = 'completed'))
    INTO cur
    FROM ride_requests r LEFT JOIN driver_earnings e ON e.ride_id = r.id
    WHERE r.created_at >= t0;
  SELECT jsonb_build_object(
      'completed', count(*) FILTER (WHERE r.status = 'completed'),
      'cancelled', count(*) FILTER (WHERE r.status = 'cancelled'),
      'requests', count(*),
      'gross', coalesce(sum(r.fare) FILTER (WHERE r.status = 'completed'), 0),
      'commission', coalesce(sum(r.fare - coalesce(e.amount, r.fare)) FILTER (WHERE r.status = 'completed'), 0),
      'passengers', count(DISTINCT r.user_id),
      'drivers', count(DISTINCT r.driver_id) FILTER (WHERE r.status = 'completed'))
    INTO prev
    FROM ride_requests r LEFT JOIN driver_earnings e ON e.ride_id = r.id
    WHERE r.created_at >= p0 AND r.created_at < t0;

  RETURN jsonb_build_object(
    'days', d,
    'from', t0,
    'kpis', cur || jsonb_build_object(
      'new_users', (SELECT count(*) FROM profiles WHERE created_at >= t0),
      'tips', (SELECT coalesce(sum(amount), 0) FROM ride_tips WHERE created_at >= t0 AND status <> 'pledged'),
      'active_drivers_now', (SELECT count(*) FROM profiles WHERE role = 'driver' AND is_online AND provider_status IN ('approved', 'active')),
      'open_sos', (SELECT count(*) FROM sos_alerts WHERE status = 'active'),
      'open_complaints', (SELECT count(*) FROM complaints WHERE status IN ('open', 'investigating'))),
    'previous', prev || jsonb_build_object('new_users', (SELECT count(*) FROM profiles WHERE created_at >= p0 AND created_at < t0)),
    'daily', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('day', g.day::date, 'trips', coalesce(x.trips, 0), 'gross', coalesce(x.gross, 0),
               'commission', coalesce(x.commission, 0), 'cancelled', coalesce(x.cancelled, 0)) ORDER BY g.day), '[]'::jsonb)
      FROM generate_series(t0, date_trunc('day', now()), interval '1 day') AS g(day)
      LEFT JOIN (
        SELECT date_trunc('day', r.created_at) AS day,
               count(*) FILTER (WHERE r.status = 'completed') AS trips,
               sum(r.fare) FILTER (WHERE r.status = 'completed') AS gross,
               sum(r.fare - coalesce(e.amount, r.fare)) FILTER (WHERE r.status = 'completed') AS commission,
               count(*) FILTER (WHERE r.status = 'cancelled') AS cancelled
        FROM ride_requests r LEFT JOIN driver_earnings e ON e.ride_id = r.id
        WHERE r.created_at >= t0 GROUP BY 1) x ON x.day = g.day),
    'by_service', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('service', s.service_type, 'label', coalesce(sc.label, s.service_type), 'trips', s.trips, 'gross', s.gross) ORDER BY s.gross DESC), '[]'::jsonb)
      FROM (SELECT coalesce(service_type, 'standard') AS service_type, count(*) AS trips, sum(fare) AS gross
            FROM ride_requests WHERE status = 'completed' AND created_at >= t0 GROUP BY 1) s
      LEFT JOIN service_config sc ON sc.service_type = s.service_type),
    'by_hour', (
      SELECT jsonb_agg(coalesce(h.trips, 0) ORDER BY g.hour)
      FROM generate_series(0, 23) AS g(hour)
      LEFT JOIN (SELECT extract(hour FROM created_at AT TIME ZONE 'Africa/Douala')::int AS hour, count(*) AS trips
                 FROM ride_requests WHERE created_at >= t0 GROUP BY 1) h ON h.hour = g.hour),
    'by_payment', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('method', m.method, 'trips', m.trips, 'gross', m.gross) ORDER BY m.gross DESC), '[]'::jsonb)
      FROM (SELECT coalesce(nullif(payment_method, ''), 'Unknown') AS method, count(*) AS trips, sum(fare) AS gross
            FROM ride_requests WHERE status = 'completed' AND created_at >= t0 GROUP BY 1) m),
    'top_drivers', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.driver_id, 'name', p.full_name, 'trips', t.trips, 'gross', t.gross, 'rating', p.rating) ORDER BY t.gross DESC), '[]'::jsonb)
      FROM (SELECT driver_id, count(*) AS trips, sum(fare) AS gross FROM ride_requests
            WHERE status = 'completed' AND created_at >= t0 AND driver_id IS NOT NULL GROUP BY 1 ORDER BY 3 DESC LIMIT 5) t
      JOIN profiles p ON p.id = t.driver_id),
    'cancel_reasons', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('reason', c.reason, 'count', c.n) ORDER BY c.n DESC), '[]'::jsonb)
      FROM (SELECT coalesce(nullif(split_part(cancellation_reason, ':', 1), ''), 'not given') AS reason, count(*) AS n
            FROM ride_requests WHERE status = 'cancelled' AND created_at >= t0 GROUP BY 1 ORDER BY 2 DESC LIMIT 5) c));
END $$;
REVOKE ALL ON FUNCTION public.admin_analytics(int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_analytics(int) TO authenticated;

-- ===========================================================================
-- 3. Driver suspension, reactivation and anomaly protocols
-- ===========================================================================
-- Automatic protocols act without a person: allow an empty actor.
ALTER TABLE public.provider_audit_logs ALTER COLUMN actor_id DROP NOT NULL;

-- Only active drivers can be online.
CREATE OR REPLACE FUNCTION public.guard_driver_online() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.is_online AND NEW.role IN ('driver', 'owner') AND NEW.provider_status NOT IN ('approved', 'active') THEN
    NEW.is_online := false;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_driver_online ON public.profiles;
CREATE TRIGGER guard_driver_online BEFORE INSERT OR UPDATE OF is_online, provider_status ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_driver_online();

CREATE OR REPLACE FUNCTION public.admin_set_driver_status(p_driver uuid, p_status text, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE before text;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF p_status NOT IN ('active', 'suspended', 'restricted') THEN RAISE EXCEPTION 'INVALID_STATUS'; END IF;
  IF coalesce(length(trim(p_reason)), 0) < 5 THEN RAISE EXCEPTION 'REASON_REQUIRED'; END IF;
  SELECT provider_status INTO before FROM profiles WHERE id = p_driver AND role IN ('driver', 'owner') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  UPDATE profiles SET provider_status = p_status, is_online = CASE WHEN p_status = 'active' THEN is_online ELSE false END WHERE id = p_driver;
  INSERT INTO provider_audit_logs (provider_id, actor_id, action, from_status, to_status, notes)
  VALUES (p_driver, auth.uid(), 'admin_status_change', before, p_status, left(trim(p_reason), 500));
  PERFORM siem_log('admin_action', CASE WHEN p_status = 'active' THEN 'low' ELSE 'medium' END, p_driver,
    format('Driver %s by an admin: %s', CASE p_status WHEN 'active' THEN 'reactivated' WHEN 'suspended' THEN 'suspended' ELSE 'restricted' END, left(trim(p_reason), 200)),
    jsonb_build_object('from', before, 'to', p_status), 'audit', NULL, NULL);
END $$;
REVOKE ALL ON FUNCTION public.admin_set_driver_status(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_driver_status(uuid, text, text) TO authenticated;

-- Automatic protocol, used by the triggers below. Never lifts a suspension.
CREATE OR REPLACE FUNCTION public.auto_hold_driver(p_driver uuid, p_status text, p_reason text, p_fingerprint text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE before text;
BEGIN
  SELECT provider_status INTO before FROM profiles WHERE id = p_driver AND role IN ('driver', 'owner');
  IF NOT FOUND OR before IN ('suspended', 'deactivated', 'rejected') OR (before = 'restricted' AND p_status = 'restricted') THEN RETURN; END IF;
  UPDATE profiles SET provider_status = p_status, is_online = false WHERE id = p_driver;
  INSERT INTO provider_audit_logs (provider_id, actor_id, action, from_status, to_status, notes)
  VALUES (p_driver, NULL, 'auto_' || p_status, before, p_status, p_reason);
  PERFORM siem_log('suspicious_activity', CASE WHEN p_status = 'suspended' THEN 'critical' ELSE 'high' END, p_driver,
    'Automatic protocol: driver ' || p_status || ' pending review. ' || p_reason,
    jsonb_build_object('from', before, 'to', p_status), 'detector', p_fingerprint,
    'Review the reports, call the driver, then reactivate or keep the hold.');
END $$;
REVOKE ALL ON FUNCTION public.auto_hold_driver(uuid, text, text, text) FROM PUBLIC, anon, authenticated;

-- Critical incident reports against a driver from 2 different people within
-- 30 days suspend the driver until an admin reviews. (One report alone is
-- flagged, not acted on, so a single false report cannot block a driver.)
CREATE OR REPLACE FUNCTION public.protocol_incidents() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE reporters int;
BEGIN
  IF NEW.provider_id IS NULL OR NEW.reporter_id = NEW.provider_id OR NEW.risk_level <> 'critical' THEN RETURN NULL; END IF;
  SELECT count(DISTINCT reporter_id) INTO reporters FROM incident_reports
  WHERE provider_id = NEW.provider_id AND risk_level = 'critical' AND reporter_id <> provider_id AND created_at > now() - interval '30 days';
  IF reporters >= 2 THEN
    PERFORM auto_hold_driver(NEW.provider_id, 'suspended', format('%s critical reports from different people in 30 days.', reporters), 'protocol:incidents:' || NEW.provider_id);
  ELSE
    PERFORM siem_log('suspicious_activity', 'high', NEW.provider_id, 'Critical incident reported against a driver (first in 30 days).',
      jsonb_build_object('incident_id', NEW.id), 'detector', 'protocol:incident-first:' || NEW.provider_id, 'Call the driver and the reporter before any decision.');
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS protocol_incidents ON public.incident_reports;
CREATE TRIGGER protocol_incidents AFTER INSERT ON public.incident_reports FOR EACH ROW EXECUTE FUNCTION public.protocol_incidents();

-- Trip PIN locked out on 2 different trips of the same driver within 7 days:
-- the driver is restricted (cannot take trips) until reviewed.
CREATE OR REPLACE FUNCTION public.protocol_pin_lockouts() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE drv uuid; n int;
BEGIN
  IF NEW.locked_until IS NULL OR OLD.locked_until IS NOT NULL THEN RETURN NULL; END IF;
  SELECT driver_id INTO drv FROM ride_requests WHERE id = NEW.ride_id;
  IF drv IS NULL THEN RETURN NULL; END IF;
  SELECT count(*) INTO n FROM ride_pins p JOIN ride_requests r ON r.id = p.ride_id
  WHERE r.driver_id = drv AND p.locked_until IS NOT NULL AND p.created_at > now() - interval '7 days';
  IF n >= 2 THEN
    PERFORM auto_hold_driver(drv, 'restricted', format('Trip PIN locked out on %s trips in 7 days.', n), 'protocol:pin:' || drv);
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS protocol_pin_lockouts ON public.ride_pins;
CREATE TRIGGER protocol_pin_lockouts AFTER UPDATE OF locked_until ON public.ride_pins FOR EACH ROW EXECUTE FUNCTION public.protocol_pin_lockouts();

-- Watch list for admins: signals per driver over 30 days, with a level and a
-- suggested action.
CREATE OR REPLACE FUNCTION public.driver_risk_signals()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN (
    WITH d AS (SELECT id, full_name, provider_status, rating FROM profiles WHERE role IN ('driver', 'owner')),
    s AS (
      SELECT d.id, d.full_name, d.provider_status,
        (SELECT count(*) FROM incident_reports i WHERE i.provider_id = d.id AND i.reporter_id <> d.id AND i.risk_level IN ('high', 'critical') AND i.created_at > now() - interval '30 days') AS incidents,
        (SELECT count(*) FROM complaints c JOIN ride_requests r ON r.id = c.ride_id WHERE r.driver_id = d.id AND c.user_id <> d.id AND c.category IN ('driver', 'safety', 'vehicle') AND c.created_at > now() - interval '30 days') AS complaints,
        (SELECT count(*) FROM ride_pins p JOIN ride_requests r ON r.id = p.ride_id WHERE r.driver_id = d.id AND p.locked_until IS NOT NULL AND p.created_at > now() - interval '30 days') AS pin_lockouts,
        (SELECT count(*) FROM ride_requests r WHERE r.driver_id = d.id AND r.status = 'cancelled' AND coalesce(r.cancellation_reason, '') ILIKE 'driver%' AND r.created_at > now() - interval '30 days') AS driver_cancels,
        (SELECT count(*) FROM ride_requests r WHERE r.driver_id = d.id AND r.status = 'completed' AND r.payment_method ILIKE 'cash%' AND r.payment_status IN ('pay_on_arrival', 'pending') AND r.completed_at < now() - interval '24 hours') AS cash_unconfirmed,
        (SELECT round(avg(x.rating), 2) FROM (SELECT rating FROM ride_reviews v WHERE v.driver_id = d.id ORDER BY created_at DESC LIMIT 20) x) AS recent_rating,
        (SELECT count(*) FROM ride_reviews v WHERE v.driver_id = d.id) AS reviews,
        (SELECT c.valid_until FROM verification_cases c WHERE c.driver_id = d.id AND c.status = 'approved' ORDER BY c.created_at DESC LIMIT 1) AS valid_until
      FROM d),
    scored AS (
      SELECT s.*,
        s.incidents * 30 + s.complaints * 10 + s.pin_lockouts * 25 + least(s.driver_cancels, 10) * 3 + least(s.cash_unconfirmed, 5) * 4
          + CASE WHEN s.reviews >= 5 AND s.recent_rating < 4 THEN 20 ELSE 0 END
          + CASE WHEN s.valid_until IS NOT NULL AND s.valid_until < current_date THEN 25 ELSE 0 END AS risk
      FROM s)
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', id, 'name', full_name, 'status', provider_status, 'risk', risk,
      'level', CASE WHEN risk >= 60 THEN 'critical' WHEN risk >= 35 THEN 'high' WHEN risk >= 15 THEN 'medium' ELSE 'low' END,
      'signals', jsonb_strip_nulls(jsonb_build_object(
        'incidents', NULLIF(incidents, 0), 'complaints', NULLIF(complaints, 0), 'pin_lockouts', NULLIF(pin_lockouts, 0),
        'driver_cancels', NULLIF(driver_cancels, 0), 'cash_unconfirmed', NULLIF(cash_unconfirmed, 0),
        'low_rating', CASE WHEN reviews >= 5 AND recent_rating < 4 THEN recent_rating END,
        'certificate_expired', CASE WHEN valid_until < current_date THEN valid_until END)),
      'action', CASE
        WHEN incidents >= 2 OR pin_lockouts >= 2 THEN 'Suspend pending review and call the driver.'
        WHEN valid_until < current_date THEN 'Restrict until the documents are renewed.'
        WHEN risk >= 35 THEN 'Call the driver and review the reports this week.'
        WHEN cash_unconfirmed > 0 THEN 'Ask the driver to confirm the cash received.'
        ELSE 'Monitor.' END) ORDER BY risk DESC), '[]'::jsonb)
    FROM scored WHERE risk > 0);
END $$;
REVOKE ALL ON FUNCTION public.driver_risk_signals() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_risk_signals() TO authenticated;

-- ===========================================================================
-- 4. Passenger contact card for admins (email lives in auth.users)
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.admin_passenger_contact(p_user uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, auth AS $$
DECLARE p profiles;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO p FROM profiles WHERE id = p_user;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM siem_log('admin_action', 'low', p_user, 'Admin opened a passenger contact card', '{}'::jsonb, 'audit', NULL, NULL);
  RETURN jsonb_build_object(
    'id', p.id, 'name', p.full_name, 'phone', p.phone, 'email', (SELECT email FROM auth.users WHERE id = p_user),
    'city', p.city, 'member_since', p.created_at,
    'trips', (SELECT count(*) FROM ride_requests WHERE user_id = p_user AND status = 'completed'),
    'last_trip', (SELECT jsonb_build_object('at', created_at, 'route', split_part(pickup, ',', 1) || ' → ' || split_part(destination, ',', 1), 'status', status)
                  FROM ride_requests WHERE user_id = p_user ORDER BY created_at DESC LIMIT 1),
    'open_complaints', (SELECT count(*) FROM complaints WHERE user_id = p_user AND status IN ('open', 'investigating')),
    'active_sos', (SELECT count(*) FROM sos_alerts WHERE user_id = p_user AND status = 'active'),
    'emergency_contacts', (SELECT count(*) FROM emergency_contacts WHERE user_id = p_user));
END $$;
REVOKE ALL ON FUNCTION public.admin_passenger_contact(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_passenger_contact(uuid) TO authenticated;

-- ===========================================================================
-- 5. Tips
-- ===========================================================================
-- 100 % of a tip goes to the driver (no commission). From the wallet it is
-- instant; a cash tip is recorded and confirmed by the driver.
INSERT INTO public.app_settings (key, value)
VALUES ('tips', '{"presets": [200, 500, 1000], "percent_presets": [5, 10, 15], "max_amount": 10000, "max_percent": 50, "window_hours": 24}'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.ride_tips (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ride_id uuid NOT NULL UNIQUE REFERENCES public.ride_requests(id) ON DELETE CASCADE,
  passenger_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  driver_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  amount integer NOT NULL CHECK (amount > 0),
  method text NOT NULL CHECK (method IN ('wallet', 'cash')),
  status text NOT NULL CHECK (status IN ('paid', 'pledged', 'confirmed')),
  message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz
);
CREATE INDEX IF NOT EXISTS ride_tips_driver_idx ON public.ride_tips (driver_id, created_at DESC);
ALTER TABLE public.ride_tips ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Tip parties and admins" ON public.ride_tips;
CREATE POLICY "Tip parties and admins" ON public.ride_tips FOR SELECT TO authenticated
  USING (passenger_id = auth.uid() OR driver_id = auth.uid() OR public.is_admin());

CREATE OR REPLACE FUNCTION public.tip_setting(p_key text, p_default numeric)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT (value ->> p_key)::numeric FROM app_settings WHERE key = 'tips'), p_default);
$$;
GRANT EXECUTE ON FUNCTION public.tip_setting(text, numeric) TO authenticated;

CREATE OR REPLACE FUNCTION public.add_tip(p_ride uuid, p_amount integer, p_method text, p_message text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests; me profiles; cap integer; first text; tid uuid;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride FOR UPDATE;
  IF NOT FOUND OR r.user_id IS DISTINCT FROM auth.uid() OR r.driver_id IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF NOT (r.status = 'in_progress' OR (r.status = 'completed' AND coalesce(r.completed_at, r.created_at) > now() - make_interval(hours => tip_setting('window_hours', 24)::int))) THEN
    RAISE EXCEPTION 'TIP_WINDOW_CLOSED';
  END IF;
  IF EXISTS (SELECT 1 FROM ride_tips WHERE ride_id = p_ride) THEN RAISE EXCEPTION 'ALREADY_TIPPED'; END IF;
  IF p_method NOT IN ('wallet', 'cash') THEN RAISE EXCEPTION 'INVALID_METHOD'; END IF;
  cap := least(tip_setting('max_amount', 10000), greatest(500, round(coalesce(r.fare, 0) * tip_setting('max_percent', 50) / 100)))::int;
  IF p_amount IS NULL OR p_amount < 100 OR p_amount > cap THEN RAISE EXCEPTION 'TIP_RANGE: 100 to % XAF', cap; END IF;

  SELECT * INTO me FROM profiles WHERE id = auth.uid() FOR UPDATE;
  first := split_part(coalesce(me.full_name, 'Passenger'), ' ', 1);
  IF p_method = 'wallet' THEN
    IF coalesce(me.wallet_balance, 0) < p_amount THEN RAISE EXCEPTION 'INSUFFICIENT_WALLET_BALANCE'; END IF;
    UPDATE profiles SET wallet_balance = wallet_balance - p_amount WHERE id = me.id;
    UPDATE profiles SET wallet_balance = coalesce(wallet_balance, 0) + p_amount WHERE id = r.driver_id;
    INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description) VALUES
      (me.id, 'debit', 'MboaExpress Wallet', p_amount, 'completed', 'TIP-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)), 'Tip for ' || coalesce(split_part(r.driver_name, ' ', 1), 'your driver')),
      (r.driver_id, 'credit', 'MboaExpress Wallet', p_amount, 'completed', 'TIP-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)), 'Tip from ' || first);
  END IF;
  INSERT INTO ride_tips (ride_id, passenger_id, driver_id, amount, method, status, message)
  VALUES (p_ride, me.id, r.driver_id, p_amount, p_method, CASE WHEN p_method = 'wallet' THEN 'paid' ELSE 'pledged' END, left(nullif(trim(p_message), ''), 200))
  RETURNING id INTO tid;
  RETURN jsonb_build_object('tip_id', tid, 'amount', p_amount, 'method', p_method);
END $$;
REVOKE ALL ON FUNCTION public.add_tip(uuid, integer, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_tip(uuid, integer, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.confirm_cash_tip(p_tip uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE ride_tips SET status = 'confirmed', confirmed_at = now() WHERE id = p_tip AND driver_id = auth.uid() AND status = 'pledged';
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.confirm_cash_tip(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_cash_tip(uuid) TO authenticated;

-- Driver savings jar (money set aside from the wallet, movable back anytime).
CREATE TABLE IF NOT EXISTS public.driver_savings (
  driver_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  goal_name text,
  goal_amount integer,
  balance integer NOT NULL DEFAULT 0 CHECK (balance >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.driver_savings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Own savings" ON public.driver_savings;
CREATE POLICY "Own savings" ON public.driver_savings FOR SELECT TO authenticated USING (driver_id = auth.uid() OR public.is_admin());

CREATE OR REPLACE FUNCTION public.move_savings(p_amount integer, p_to_savings boolean, p_goal_name text DEFAULT NULL, p_goal_amount integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me profiles; jar driver_savings;
BEGIN
  SELECT * INTO me FROM profiles WHERE id = auth.uid() FOR UPDATE;
  IF NOT FOUND OR me.role NOT IN ('driver', 'owner') THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  INSERT INTO driver_savings (driver_id) VALUES (me.id) ON CONFLICT (driver_id) DO NOTHING;
  SELECT * INTO jar FROM driver_savings WHERE driver_id = me.id FOR UPDATE;
  IF p_goal_name IS NOT NULL THEN
    UPDATE driver_savings SET goal_name = left(trim(p_goal_name), 60), goal_amount = greatest(0, coalesce(p_goal_amount, 0)), updated_at = now() WHERE driver_id = me.id;
  END IF;
  IF coalesce(p_amount, 0) > 0 THEN
    IF p_to_savings THEN
      IF coalesce(me.wallet_balance, 0) < p_amount THEN RAISE EXCEPTION 'INSUFFICIENT_WALLET_BALANCE'; END IF;
      UPDATE profiles SET wallet_balance = wallet_balance - p_amount WHERE id = me.id;
      UPDATE driver_savings SET balance = balance + p_amount, updated_at = now() WHERE driver_id = me.id;
    ELSE
      IF jar.balance < p_amount THEN RAISE EXCEPTION 'INSUFFICIENT_SAVINGS'; END IF;
      UPDATE driver_savings SET balance = balance - p_amount, updated_at = now() WHERE driver_id = me.id;
      UPDATE profiles SET wallet_balance = coalesce(wallet_balance, 0) + p_amount WHERE id = me.id;
    END IF;
  END IF;
  SELECT * INTO jar FROM driver_savings WHERE driver_id = me.id;
  RETURN to_jsonb(jar) || jsonb_build_object('wallet_balance', (SELECT wallet_balance FROM profiles WHERE id = me.id));
END $$;
REVOKE ALL ON FUNCTION public.move_savings(integer, boolean, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.move_savings(integer, boolean, text, integer) TO authenticated;

-- Driver ownership programme: a NON-BINDING register of interest only. No
-- shares, units or money are offered or taken here; any future programme
-- would need a legal structure and the financial regulator's approval.
CREATE TABLE IF NOT EXISTS public.ownership_interest (
  driver_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  monthly_amount integer,
  registered_at timestamptz NOT NULL DEFAULT now(),
  withdrawn_at timestamptz
);
ALTER TABLE public.ownership_interest ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Own interest" ON public.ownership_interest;
CREATE POLICY "Own interest" ON public.ownership_interest FOR SELECT TO authenticated USING (driver_id = auth.uid() OR public.is_admin());

CREATE OR REPLACE FUNCTION public.set_ownership_interest(p_interested boolean, p_monthly_amount integer DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role IN ('driver', 'owner')) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF p_interested THEN
    INSERT INTO ownership_interest (driver_id, monthly_amount) VALUES (auth.uid(), greatest(0, coalesce(p_monthly_amount, 0)))
    ON CONFLICT (driver_id) DO UPDATE SET monthly_amount = EXCLUDED.monthly_amount, registered_at = now(), withdrawn_at = NULL;
  ELSE
    UPDATE ownership_interest SET withdrawn_at = now() WHERE driver_id = auth.uid();
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.set_ownership_interest(boolean, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_ownership_interest(boolean, integer) TO authenticated;

-- Everything the driver's Tips page needs.
CREATE OR REPLACE FUNCTION public.driver_tips_summary()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE me profiles;
BEGIN
  SELECT * INTO me FROM profiles WHERE id = auth.uid();
  IF NOT FOUND OR me.role NOT IN ('driver', 'owner') THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'total', (SELECT coalesce(sum(amount), 0) FROM ride_tips WHERE driver_id = me.id AND status <> 'pledged'),
    'last_30', (SELECT coalesce(sum(amount), 0) FROM ride_tips WHERE driver_id = me.id AND status <> 'pledged' AND created_at > now() - interval '30 days'),
    'count_30', (SELECT count(*) FROM ride_tips WHERE driver_id = me.id AND created_at > now() - interval '30 days'),
    'tip_rate_30', (SELECT round(100.0 * count(t.id) / nullif(count(r.id), 0)) FROM ride_requests r LEFT JOIN ride_tips t ON t.ride_id = r.id
                    WHERE r.driver_id = me.id AND r.status = 'completed' AND r.created_at > now() - interval '30 days'),
    'pledged', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'amount', amount, 'created_at', created_at) ORDER BY created_at DESC), '[]'::jsonb)
                FROM ride_tips WHERE driver_id = me.id AND status = 'pledged'),
    'recent', (SELECT coalesce(jsonb_agg(x ORDER BY x.created_at DESC), '[]'::jsonb) FROM (
                 SELECT t.id, t.amount, t.method, t.status, t.message, t.created_at,
                        split_part(coalesce(p.full_name, 'Passenger'), ' ', 1) AS passenger,
                        split_part(r.pickup, ',', 1) || ' → ' || split_part(r.destination, ',', 1) AS route
                 FROM ride_tips t JOIN ride_requests r ON r.id = t.ride_id LEFT JOIN profiles p ON p.id = t.passenger_id
                 WHERE t.driver_id = me.id ORDER BY t.created_at DESC LIMIT 20) x),
    'monthly', (SELECT coalesce(jsonb_agg(jsonb_build_object('month', to_char(m, 'YYYY-MM'), 'amount', coalesce(s.amount, 0)) ORDER BY m), '[]'::jsonb)
                FROM generate_series(date_trunc('month', now()) - interval '5 months', date_trunc('month', now()), interval '1 month') m
                LEFT JOIN (SELECT date_trunc('month', created_at) AS mo, sum(amount) AS amount FROM ride_tips WHERE driver_id = me.id AND status <> 'pledged' GROUP BY 1) s ON s.mo = m),
    'wallet_balance', me.wallet_balance,
    'savings', (SELECT to_jsonb(s) - 'driver_id' FROM driver_savings s WHERE driver_id = me.id),
    'plan', (SELECT jsonb_build_object('plan', plan, 'expires_at', expires_at) FROM driver_plans WHERE driver_id = me.id AND expires_at > now()),
    'day_price', driver_plan_setting('day_price', 2000), 'week_price', driver_plan_setting('week_price', 10000),
    'certificate_until', (SELECT valid_until FROM verification_cases WHERE driver_id = me.id AND status = 'approved' ORDER BY created_at DESC LIMIT 1),
    'active_days', (SELECT extract(day FROM now() - coalesce(me.provider_activated_at, me.created_at))::int),
    'ownership', (SELECT to_jsonb(o) - 'driver_id' FROM ownership_interest o WHERE driver_id = me.id AND withdrawn_at IS NULL));
END $$;
REVOKE ALL ON FUNCTION public.driver_tips_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_tips_summary() TO authenticated;
