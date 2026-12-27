-- SOS on every trip (asked on 27 December 2026). Until now an alert reached nobody by itself:
-- the team is now called at once, the family gets a live link, and the police stations that
-- agreed to it get a text. Only the team closes an alert.
ALTER TABLE public.sos_alerts ADD COLUMN IF NOT EXISTS ride_id uuid REFERENCES public.ride_requests(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS position_at timestamptz, ADD COLUMN IF NOT EXISTS safe_at timestamptz,
  ADD COLUMN IF NOT EXISTS handled_by uuid, ADD COLUMN IF NOT EXISTS handled_at timestamptz, ADD COLUMN IF NOT EXISTS closed_at timestamptz,
  ADD COLUMN IF NOT EXISTS note text CHECK (length(note) <= 500);
CREATE INDEX IF NOT EXISTS sos_alerts_ride ON public.sos_alerts (ride_id);
CREATE INDEX IF NOT EXISTS sos_alerts_owner ON public.sos_alerts (user_id, created_at DESC);
-- A phone taken by force must not be able to erase or close the alert.
DROP POLICY IF EXISTS "Users can update own SOS alerts" ON public.sos_alerts;
DROP POLICY IF EXISTS "Users can delete own SOS alerts" ON public.sos_alerts;

-- Police stations: entered by the team. Texted only with the station's written agreement.
CREATE TABLE IF NOT EXISTS public.police_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  country_code text NOT NULL REFERENCES public.countries(code) ON DELETE CASCADE,
  city text NOT NULL CHECK (length(btrim(city)) BETWEEN 2 AND 60),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 90 AND name !~ '[<>]'),
  phone text CHECK (phone ~ '^\+?[0-9 ]{2,18}$'),
  lat double precision NOT NULL CHECK (lat BETWEEN -90 AND 90), lng double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
  agreed boolean NOT NULL DEFAULT false, agreed_ref text CHECK (length(agreed_ref) <= 200), created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT agreed OR (phone IS NOT NULL AND length(btrim(coalesce(agreed_ref, ''))) >= 3)));
ALTER TABLE public.police_posts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.police_posts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.police_posts TO authenticated;
GRANT ALL ON public.police_posts TO service_role;
DROP POLICY IF EXISTS "Team only" ON public.police_posts;
CREATE POLICY "Team only" ON public.police_posts FOR ALL TO authenticated USING ((SELECT is_admin())) WITH CHECK ((SELECT is_admin()));

CREATE OR REPLACE FUNCTION public.km_between(a_lat double precision, a_lng double precision, b_lat double precision, b_lng double precision) RETURNS double precision
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT 12742.0176 * asin(least(1, sqrt(sin(radians(b_lat - a_lat) / 2) ^ 2 + cos(radians(a_lat)) * cos(radians(b_lat)) * sin(radians(b_lng - a_lng) / 2) ^ 2)))
$$;
-- Stations around a point, for the person asking for help.
CREATE OR REPLACE FUNCTION public.police_near(p_lat double precision, p_lng double precision) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('name', name, 'phone', phone, 'lat', lat, 'lng', lng, 'km', round(km::numeric, 1)) ORDER BY km), '[]'::jsonb)
  FROM (SELECT *, km_between(p_lat, p_lng, lat, lng) AS km FROM police_posts ORDER BY km LIMIT 3) x WHERE km <= 25 AND auth.uid() IS NOT NULL
$$;

-- What the phone says about the trip is not trusted: the server finds it.
CREATE OR REPLACE FUNCTION public.sos_fill() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  NEW.status := 'active'; NEW.safe_at := NULL; NEW.handled_by := NULL; NEW.handled_at := NULL; NEW.closed_at := NULL; NEW.note := NULL; NEW.sms_requested_at := NULL; NEW.created_at := now();
  IF abs(coalesce(NEW.latitude, 0)) > 90 OR abs(coalesce(NEW.longitude, 0)) > 180 THEN NEW.latitude := NULL; NEW.longitude := NULL; END IF;
  NEW.position_at := CASE WHEN NEW.latitude IS NOT NULL THEN now() END;
  NEW.user_name := coalesce((SELECT full_name FROM profiles WHERE id = NEW.user_id), left(NEW.user_name, 80));
  NEW.ride_id := (SELECT id FROM ride_requests r WHERE (r.user_id = NEW.user_id OR r.driver_id = NEW.user_id)
      AND (r.status IN ('accepted', 'arrived', 'in_progress') OR (r.status = 'completed' AND r.completed_at > now() - interval '30 minutes'))
      ORDER BY (r.status = 'in_progress') DESC, (r.status = 'arrived') DESC, (r.status = 'accepted') DESC, coalesce(r.scheduled_time, r.created_at) LIMIT 1);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS sos_fill ON public.sos_alerts;
CREATE TRIGGER sos_fill BEFORE INSERT ON public.sos_alerts FOR EACH ROW EXECUTE FUNCTION public.sos_fill();
-- The team is called at once. No name in the notification: it shows on a locked screen.
CREATE OR REPLACE FUNCTION public.sos_call_team() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM sos_alerts WHERE user_id = NEW.user_id AND id <> NEW.id AND created_at > now() - interval '2 minutes') THEN RETURN NULL; END IF;
  PERFORM push_notify(id, CASE WHEN language = 'en' THEN 'SOS: someone needs help' ELSE 'SOS : quelqu’un a besoin d’aide' END,
    CASE WHEN language = 'en' THEN 'Open the alert and call now.' ELSE 'Ouvrez l’alerte et appelez tout de suite.' END, '/?open=asos', 'sos-' || NEW.id, 30) FROM profiles WHERE role = 'admin';
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN RETURN NULL; -- the alert itself is never lost
END $$;
DROP TRIGGER IF EXISTS sos_call_team ON public.sos_alerts;
CREATE TRIGGER sos_call_team AFTER INSERT ON public.sos_alerts FOR EACH ROW EXECUTE FUNCTION public.sos_call_team();

CREATE OR REPLACE FUNCTION public.my_sos() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('id', id, 'at', created_at, 'seen', handled_at IS NOT NULL, 'texted', (SELECT count(*) FROM sos_notifications n WHERE n.alert_id = a.id AND n.status = 'sent' AND n.contact_id IS NOT NULL),
      'police', (SELECT count(*) FROM sos_notifications n WHERE n.alert_id = a.id AND n.status = 'sent' AND n.contact_id IS NULL AND n.contact_name LIKE 'Police: %'))
  FROM sos_alerts a WHERE user_id = auth.uid() AND status <> 'resolved' AND safe_at IS NULL AND created_at > now() - interval '12 hours' ORDER BY created_at DESC LIMIT 1
$$;
CREATE OR REPLACE FUNCTION public.sos_move(p_alert uuid, p_lat double precision, p_lng double precision) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_lat IS NULL OR p_lng IS NULL OR abs(p_lat) > 90 OR abs(p_lng) > 180 THEN RETURN false; END IF;
  UPDATE sos_alerts SET latitude = round(p_lat::numeric, 5), longitude = round(p_lng::numeric, 5), location_name = format('GPS %s, %s', round(p_lat::numeric, 5), round(p_lng::numeric, 5)), position_at = now()
   WHERE id = p_alert AND user_id = auth.uid() AND status <> 'resolved' AND safe_at IS NULL AND created_at > now() - interval '12 hours';
  RETURN FOUND;
END $$;
-- "I am safe": the team sees it and still calls. It does not close the alert.
CREATE OR REPLACE FUNCTION public.sos_safe(p_alert uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM sos_alerts WHERE id = p_alert AND user_id = auth.uid()) THEN RETURN false; END IF;
  -- The button pressed twice makes two alerts: one answer for both.
  UPDATE sos_alerts SET safe_at = now() WHERE user_id = auth.uid() AND safe_at IS NULL AND status <> 'resolved'; RETURN FOUND;
END $$;

-- For the texts (server only).
CREATE OR REPLACE FUNCTION public.sos_notify_context(p_alert uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('alert_id', a.id, 'user_id', a.user_id, 'user_name', coalesce(p.full_name, a.user_name), 'user_phone', p.phone, 'language', coalesce(p.language, 'fr'),
    'latitude', a.latitude, 'longitude', a.longitude, 'created_at', a.created_at,
    'contacts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'phone', c.phone) ORDER BY c.is_primary DESC, c.created_at)
        FROM (SELECT * FROM emergency_contacts WHERE user_id = a.user_id ORDER BY is_primary DESC, created_at LIMIT 5) c), '[]'::jsonb),
    'police', coalesce((SELECT jsonb_agg(jsonb_build_object('name', x.name, 'phone', x.phone) ORDER BY x.km) FROM (SELECT q.name, q.phone, km_between(a.latitude, a.longitude, q.lat, q.lng) AS km
        FROM police_posts q WHERE q.agreed AND a.latitude IS NOT NULL AND km_between(a.latitude, a.longitude, q.lat, q.lng) <= 15 ORDER BY 3 LIMIT 2) x), '[]'::jsonb),
    'ride', (SELECT jsonb_build_object('pickup', r.pickup, 'destination', r.destination, 'status', r.status, 'driver_name', d.full_name, 'vehicle', d.vehicle_type, 'plate', d.vehicle_plate)
               FROM ride_requests r LEFT JOIN profiles d ON d.id = r.driver_id
              WHERE r.id = coalesce(a.ride_id, (SELECT id FROM ride_requests o WHERE (o.user_id = a.user_id OR o.driver_id = a.user_id) AND o.status IN ('accepted', 'arrived', 'in_progress') ORDER BY o.created_at DESC LIMIT 1))))
  FROM sos_alerts a LEFT JOIN profiles p ON p.id = a.user_id WHERE a.id = p_alert;
$$;
CREATE OR REPLACE FUNCTION public.sos_link(p_alert uuid) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a sos_alerts; t text;
BEGIN
  SELECT * INTO a FROM sos_alerts WHERE id = p_alert;
  IF a.ride_id IS NULL OR NOT EXISTS (SELECT 1 FROM ride_requests WHERE id = a.ride_id AND status IN ('accepted', 'arrived', 'in_progress')) THEN RETURN NULL; END IF;
  SELECT token INTO t FROM trip_shares WHERE ride_id = a.ride_id AND created_by = a.user_id AND expires_at > now() + interval '1 hour' LIMIT 1;
  IF t IS NULL THEN INSERT INTO trip_shares (ride_id, created_by, expires_at) VALUES (a.ride_id, a.user_id, now() + interval '12 hours') RETURNING token INTO t; END IF;
  RETURN t;
END $$;
CREATE OR REPLACE FUNCTION public.record_sos_police(p_alert uuid, p_results jsonb) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO sos_notifications (alert_id, user_id, contact_name, provider, status, error)
  SELECT a.id, a.user_id, 'Police: ' || left(x ->> 'name', 70), left(x ->> 'provider', 20), CASE WHEN (x ->> 'ok')::boolean THEN 'sent' ELSE 'failed' END, left(x ->> 'error', 300)
  FROM sos_alerts a, jsonb_array_elements(coalesce(p_results, '[]'::jsonb)) x WHERE a.id = p_alert
$$;

-- The team's page. Every opening of an alert's details is written in the audit log.
CREATE OR REPLACE FUNCTION public.admin_sos_open() RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN is_admin() THEN (SELECT count(*)::int FROM sos_alerts WHERE status <> 'resolved') ELSE 0 END $$;
CREATE OR REPLACE FUNCTION public.admin_sos() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object('alerts', coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'at', a.created_at, 'status', a.status, 'safe_at', a.safe_at, 'closed_at', a.closed_at, 'note', a.note,
      'name', a.user_name, 'role', p.role, 'phone', CASE WHEN a.status <> 'resolved' THEN p.phone END, 'lat', CASE WHEN a.status <> 'resolved' THEN a.latitude END, 'lng', CASE WHEN a.status <> 'resolved' THEN a.longitude END, 'position_at', a.position_at,
      'handler', (SELECT full_name FROM profiles h WHERE h.id = a.handled_by),
      'contacts', CASE WHEN a.status <> 'resolved' THEN coalesce((SELECT jsonb_agg(jsonb_build_object('name', c.name, 'phone', c.phone) ORDER BY c.is_primary DESC, c.created_at) FROM emergency_contacts c WHERE c.user_id = a.user_id), '[]'::jsonb) ELSE '[]'::jsonb END,
      'texts', coalesce((SELECT jsonb_agg(jsonb_build_object('name', n.contact_name, 'ok', n.status = 'sent') ORDER BY n.created_at) FROM sos_notifications n WHERE n.alert_id = a.id), '[]'::jsonb),
      'police', CASE WHEN a.status <> 'resolved' AND a.latitude IS NOT NULL THEN (SELECT coalesce(jsonb_agg(jsonb_build_object('name', x.name, 'phone', x.phone, 'km', round(x.km::numeric, 1)) ORDER BY x.km), '[]'::jsonb) FROM (SELECT q.name, q.phone, km_between(a.latitude, a.longitude, q.lat, q.lng) AS km FROM police_posts q ORDER BY 3 LIMIT 3) x WHERE x.km <= 25) ELSE '[]'::jsonb END,
      'ride', (SELECT jsonb_build_object('pickup', r.pickup, 'destination', r.destination, 'status', r.status, 'driver', d.full_name, 'driver_phone', CASE WHEN a.status <> 'resolved' THEN d.phone END, 'vehicle', d.vehicle_type, 'plate', d.vehicle_plate, 'passenger', u.full_name, 'passenger_phone', CASE WHEN a.status <> 'resolved' THEN u.phone END)
                 FROM ride_requests r LEFT JOIN profiles d ON d.id = r.driver_id LEFT JOIN profiles u ON u.id = r.user_id WHERE r.id = a.ride_id)) ORDER BY (a.status = 'resolved'), a.created_at DESC)
    FROM (SELECT * FROM sos_alerts WHERE status <> 'resolved' OR created_at > now() - interval '7 days' ORDER BY (status = 'resolved'), created_at DESC LIMIT 60) a LEFT JOIN profiles p ON p.id = a.user_id), '[]'::jsonb),
    'posts', (SELECT coalesce(jsonb_agg(to_jsonb(q) - 'created_at' ORDER BY q.city, q.name), '[]'::jsonb) FROM police_posts q),
    'countries', (SELECT jsonb_agg(jsonb_build_object('code', code, 'name', name) ORDER BY name) FROM countries));
END $$;
CREATE OR REPLACE FUNCTION public.admin_sos_act(p_alert uuid, p_action text, p_note text DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE who uuid;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF p_action = 'take' THEN UPDATE sos_alerts SET status = 'dispatched', handled_by = auth.uid(), handled_at = coalesce(handled_at, now()) WHERE id = p_alert AND status <> 'resolved' RETURNING user_id INTO who;
  ELSIF p_action = 'close' THEN
    IF length(btrim(coalesce(p_note, ''))) < 5 THEN RAISE EXCEPTION 'NOTE_NEEDED: Write what happened before closing.'; END IF;
    UPDATE sos_alerts SET status = 'resolved', closed_at = now(), handled_by = coalesce(handled_by, auth.uid()), handled_at = coalesce(handled_at, now()), note = left(btrim(p_note), 500) WHERE id = p_alert AND status <> 'resolved' RETURNING user_id INTO who;
  ELSE RAISE EXCEPTION 'BAD_ACTION'; END IF;
  IF who IS NULL THEN RAISE EXCEPTION 'ALREADY_CLOSED: This alert is already closed.'; END IF;
  PERFORM siem_log('admin_action', 'medium', who, 'SOS alert: ' || p_action, '{}'::jsonb, 'audit', NULL, NULL);
END $$;

REVOKE ALL ON FUNCTION public.km_between(double precision, double precision, double precision, double precision), public.police_near(double precision, double precision), public.sos_fill(), public.sos_call_team(), public.my_sos(), public.sos_move(uuid, double precision, double precision), public.sos_safe(uuid),
  public.sos_notify_context(uuid), public.sos_link(uuid), public.record_sos_police(uuid, jsonb), public.admin_sos_open(), public.admin_sos(), public.admin_sos_act(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.police_near(double precision, double precision), public.my_sos(), public.sos_move(uuid, double precision, double precision), public.sos_safe(uuid), public.admin_sos_open(), public.admin_sos(), public.admin_sos_act(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.km_between(double precision, double precision, double precision, double precision), public.police_near(double precision, double precision), public.sos_notify_context(uuid), public.sos_link(uuid), public.record_sos_police(uuid, jsonb) TO service_role;
