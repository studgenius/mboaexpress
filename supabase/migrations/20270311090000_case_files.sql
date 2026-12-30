/* The case file: one incident (security event, SOS, complaint, driver to watch, failed page), the exact moment, what happened
   before and after, the device it probably came from, what was done. For administrators only; every opening is written down. */

/* What an account did between two moments. Facts only: never the text of a message, a full address or a card. */
CREATE OR REPLACE FUNCTION public.trail_of(p_user uuid, p_from timestamptz, p_to timestamptz, p_at timestamptz) RETURNS TABLE (at timestamptz, k text, a text, b text, v numeric, hot boolean) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT * FROM (
    SELECT r.created_at AS at, CASE WHEN r.user_id = p_user THEN 'ride_asked' ELSE 'ride_offered' END AS k, district(r.pickup_lat, r.pickup_lng, r.pickup) AS a, district(r.destination_lat, r.destination_lng, r.destination) AS b, (r.fare + coalesce(r.promo_amount, 0))::numeric AS v, false AS hot FROM ride_requests r WHERE r.user_id = p_user OR (r.driver_id = p_user AND r.accepted_at IS NULL)
    UNION ALL SELECT r.accepted_at, 'ride_accepted', district(r.pickup_lat, r.pickup_lng, r.pickup), district(r.destination_lat, r.destination_lng, r.destination), NULL, false FROM ride_requests r WHERE p_user IN (r.user_id, r.driver_id)
    UNION ALL SELECT r.arrived_at, 'driver_there', district(r.pickup_lat, r.pickup_lng, r.pickup), NULL, NULL, false FROM ride_requests r WHERE p_user IN (r.user_id, r.driver_id)
    UNION ALL SELECT r.started_at, 'ride_started', district(r.pickup_lat, r.pickup_lng, r.pickup), district(r.destination_lat, r.destination_lng, r.destination), NULL, false FROM ride_requests r WHERE p_user IN (r.user_id, r.driver_id)
    UNION ALL SELECT r.completed_at, CASE WHEN r.status = 'completed' THEN 'ride_done' ELSE 'ride_cancelled' END, district(r.destination_lat, r.destination_lng, r.destination), left(r.cancellation_reason, 80), r.fare, r.status <> 'completed' FROM ride_requests r WHERE p_user IN (r.user_id, r.driver_id)
    UNION ALL SELECT e.created_at, 'ended_early', left(e.reason, 60), NULL, NULL, true FROM trip_early_ends e JOIN ride_requests r ON r.id = e.ride_id WHERE p_user IN (r.user_id, r.driver_id)
    UNION ALL SELECT s.created_at, 'sos', NULL, NULL, NULL, true FROM sos_alerts s WHERE s.user_id = p_user
    UNION ALL SELECT s.safe_at, 'sos_safe', NULL, NULL, NULL, false FROM sos_alerts s WHERE s.user_id = p_user
    UNION ALL SELECT s.handled_at, 'sos_taken', (SELECT full_name FROM profiles WHERE id = s.handled_by), NULL, round(extract(epoch FROM s.handled_at - s.created_at) / 60), false FROM sos_alerts s WHERE s.user_id = p_user
    UNION ALL SELECT n.created_at, CASE WHEN n.status = 'sent' THEN 'sos_text' ELSE 'sos_text_failed' END, n.contact_name, NULL, NULL, n.status <> 'sent' FROM sos_notifications n WHERE n.user_id = p_user
    UNION ALL SELECT s.closed_at, 'sos_closed', s.note, NULL, NULL, false FROM sos_alerts s WHERE s.user_id = p_user
    UNION ALL SELECT d.first_seen, 'device_new', d.label, NULL, (SELECT count(DISTINCT x.user_id) FROM user_devices x WHERE x.device_hash = d.device_hash), d.first_seen > (SELECT created_at + interval '1 day' FROM profiles WHERE id = p_user) FROM user_devices d WHERE d.user_id = p_user
    UNION ALL SELECT z.created_at, 'signed_in', d.label, NULL, NULL, false FROM device_sessions z JOIN user_devices d ON d.id = z.device_id WHERE z.user_id = p_user AND z.created_at > d.first_seen + interval '1 minute'
    UNION ALL SELECT d.blocked_at, 'device_blocked', d.label, d.blocked_reason, NULL, false FROM user_devices d WHERE d.user_id = p_user AND d.status = 'blocked'
    UNION ALL SELECT i.isolated_at, 'account_isolated', i.reason, NULL, NULL, false FROM isolated_users i WHERE i.user_id = p_user
    UNION ALL SELECT i.released_at, 'account_released', NULL, NULL, NULL, false FROM isolated_users i WHERE i.user_id = p_user
    UNION ALL SELECT w.created_at, CASE w.direction WHEN 'credit' THEN 'money_in' ELSE 'money_out' END, w.method, NULL, w.amount, false FROM wallet_transactions w WHERE w.user_id = p_user
    UNION ALL SELECT y.updated_at, CASE WHEN y.status IN ('failed', 'expired', 'cancelled') THEN 'pay_failed' WHEN y.status IN ('initiated', 'pending') THEN 'pay_waits' ELSE 'pay_done' END, y.operator, regexp_replace(left(y.failure_reason, 80), '[0-9+]{6,}', '…', 'g'), y.amount, y.status IN ('failed', 'expired', 'cancelled') FROM payment_attempts y WHERE y.user_id = p_user
    UNION ALL SELECT g.created_at, 'alarm', g.event_type, g.severity, g.occurrences, g.severity IN ('high', 'critical') FROM siem_events g WHERE g.user_id = p_user AND g.event_type <> 'admin_action'
    UNION ALL SELECT g.created_at, 'team_action', left(g.description, 160), NULL, NULL, false FROM siem_events g WHERE g.user_id = p_user AND g.event_type = 'admin_action' AND g.description NOT LIKE 'Case opened%' AND g.description NOT LIKE 'Viewed devices%' AND g.description <> 'Live map opened'
    UNION ALL SELECT c.created_at, 'complained', left(c.subject, 100), coalesce(c.ai_priority, c.category), NULL, coalesce(c.ai_priority, '') IN ('urgent', 'high') FROM complaints c WHERE c.user_id = p_user
    UNION ALL SELECT q.routed_at, 'complaint_routed', q.board_name, NULL, NULL, false FROM complaint_routes q WHERE q.user_id = p_user
    UNION ALL SELECT c.resolved_at, 'complaint_solved', left(c.subject, 100), NULL, NULL, false FROM complaints c WHERE c.user_id = p_user
    UNION ALL SELECT x.created_at, 'drop_' || x.kind, CASE WHEN x.kind = 'given_back' THEN left(x.reason, 80) END, NULL, NULL, x.seen_at_destination OR x.kind IN ('given_back', 'ended_early') FROM driver_drops x WHERE x.driver_id = p_user
    UNION ALL SELECT x.created_at + interval '1 minute', 'drop_seen', NULL, NULL, NULL, true FROM driver_drops x WHERE x.driver_id = p_user AND x.seen_at_destination
    UNION ALL SELECT t.created_at, 'rated', NULL, NULL, t.rating, t.rating <= 2 FROM ride_reviews t WHERE t.driver_id = p_user
  ) z WHERE z.at IS NOT NULL AND z.at BETWEEN p_from AND p_to ORDER BY (z.k LIKE 'sos%' OR z.k LIKE 'complain%') DESC, abs(extract(epoch FROM z.at - p_at)) LIMIT 160; $$;

/* The devices of an account, and how much each one looks like the origin of what happened at that moment. */
CREATE OR REPLACE FUNCTION public.devices_at(p_user uuid, p_at timestamptz, p_known uuid DEFAULT NULL) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH d AS (SELECT x.*, (SELECT count(DISTINCT y.user_id) FROM user_devices y WHERE y.device_hash = x.device_hash) AS accounts,
      x.first_seen <= p_at + interval '10 minutes' AS was_there,
      x.first_seen BETWEEN p_at - interval '48 hours' AND p_at + interval '10 minutes' AND x.first_seen > (SELECT created_at + interval '1 day' FROM profiles WHERE id = p_user) AS fresh,
      x.id = (SELECT s.device_id FROM device_sessions s WHERE s.user_id = p_user AND s.created_at <= p_at + interval '10 minutes' ORDER BY s.created_at DESC LIMIT 1) AS last_in,
      EXISTS (SELECT 1 FROM user_devices o WHERE o.user_id = p_user AND o.id <> x.id AND o.approx_lat IS NOT NULL AND x.approx_lat IS NOT NULL AND o.seen_count > x.seen_count AND geo_distance_m(o.approx_lat::float8, o.approx_lng::float8, x.approx_lat::float8, x.approx_lng::float8) > 300000) AS far
    FROM user_devices x WHERE x.user_id = p_user),
  e AS (SELECT d.*, CASE WHEN NOT was_there AND id IS DISTINCT FROM p_known THEN 0 ELSE least(100, (CASE WHEN id = p_known THEN 55 ELSE 0 END) + (CASE WHEN fresh THEN 35 ELSE 0 END) + (CASE WHEN accounts >= 3 THEN 25 ELSE 0 END) + (CASE WHEN far THEN 20 ELSE 0 END) + (CASE WHEN last_in THEN 15 ELSE 0 END) + (CASE WHEN seen_count <= 2 THEN 5 ELSE 0 END)) END AS doubt FROM d)
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'label', label, 'form', form_factor, 'platform', platform, 'version', app_version, 'first', first_seen, 'last', last_seen, 'visits', seen_count, 'status', status, 'reason', blocked_reason, 'accounts', accounts, 'lat', approx_lat, 'lng', approx_lng, 'doubt', doubt,
      'why', array_remove(ARRAY[CASE WHEN id = p_known THEN 'named' END, CASE WHEN fresh THEN 'fresh' END, CASE WHEN accounts >= 3 THEN 'shared' END, CASE WHEN far THEN 'far' END, CASE WHEN last_in AND was_there THEN 'last_in' END], NULL)) ORDER BY doubt DESC, last_seen DESC), '[]') FROM (SELECT * FROM e ORDER BY doubt DESC, last_seen DESC LIMIT 12) e; $$;

CREATE OR REPLACE FUNCTION public.admin_case(p_kind text, p_id text) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE u uuid; t timestamptz; lo timestamptz; hi timestamptz; known uuid; g siem_events%ROWTYPE; s sos_alerts%ROWTYPE; c complaints%ROWTYPE; w driver_watch%ROWTYPE; r ride_requests%ROWTYPE; f jsonb; ref text; other uuid; cid uuid;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  cid := p_id::uuid; ref := upper(CASE p_kind WHEN 'event' THEN 'SEC' WHEN 'sos' THEN 'SOS' WHEN 'complaint' THEN 'CMP' WHEN 'person' THEN 'ACC' ELSE 'DRV' END) || '-' || upper(left(replace(p_id, '-', ''), 8));
  CASE p_kind
  WHEN 'event' THEN
    SELECT * INTO g FROM siem_events x WHERE x.id = cid; IF g.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND: this file does not exist'; END IF;
    u := g.user_id; t := g.created_at; lo := t - interval '48 hours'; hi := greatest(g.last_seen_at, t) + interval '24 hours'; known := CASE WHEN g.metadata ->> 'device_id' ~ '^[0-9a-f-]{36}$' THEN (g.metadata ->> 'device_id')::uuid END;
    f := jsonb_build_object('type', g.event_type, 'severity', g.severity, 'status', g.status, 'text', g.description, 'advice', g.recommended_action, 'times', g.occurrences, 'last', g.last_seen_at, 'source', g.source, 'alike', (SELECT count(*) FROM siem_events x WHERE x.event_type = g.event_type AND x.id <> g.id AND x.created_at > now() - interval '30 days'), 'alike_people', (SELECT count(DISTINCT x.user_id) FROM siem_events x WHERE x.event_type = g.event_type AND x.created_at > now() - interval '30 days'));
  WHEN 'sos' THEN
    SELECT * INTO s FROM sos_alerts x WHERE x.id = cid; IF s.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND: this file does not exist'; END IF;
    u := s.user_id; t := s.created_at; lo := t - interval '3 hours'; hi := greatest(coalesce(s.closed_at, now()), t) + interval '1 minute'; SELECT * INTO r FROM ride_requests x WHERE x.id = s.ride_id;
    f := jsonb_build_object('type', 'sos', 'severity', 'critical', 'status', CASE s.status WHEN 'resolved' THEN 'resolved' ELSE 'logged' END, 'text', s.note, 'safe_at', s.safe_at, 'taken_at', s.handled_at, 'taken_by', (SELECT full_name FROM profiles WHERE profiles.id = s.handled_by), 'closed_at', s.closed_at, 'lat', s.latitude, 'lng', s.longitude, 'position_at', s.position_at, 'texts', (SELECT count(*) FROM sos_notifications n WHERE n.alert_id = s.id AND n.status = 'sent'), 'texts_failed', (SELECT count(*) FROM sos_notifications n WHERE n.alert_id = s.id AND n.status <> 'sent'), 'alike', (SELECT count(*) FROM sos_alerts x WHERE x.user_id = u AND x.id <> s.id));
  WHEN 'complaint' THEN
    SELECT * INTO c FROM complaints x WHERE x.id = cid; IF c.id IS NULL THEN RAISE EXCEPTION 'NOT_FOUND: this file does not exist'; END IF;
    u := c.user_id; SELECT * INTO r FROM ride_requests x WHERE x.id = c.ride_id; t := coalesce(r.completed_at, r.started_at, r.created_at, c.created_at); lo := least(t, c.created_at) - interval '6 hours'; hi := coalesce(c.resolved_at, now()) + interval '1 minute';
    f := jsonb_build_object('type', 'complaint', 'severity', CASE c.ai_priority WHEN 'urgent' THEN 'critical' WHEN 'high' THEN 'high' WHEN 'low' THEN 'low' ELSE 'medium' END, 'status', c.status, 'title', c.subject, 'text', c.description, 'reply', c.admin_response, 'sent_at', c.created_at, 'closed_at', c.resolved_at, 'alike', (SELECT count(*) FROM complaints x WHERE x.user_id = u AND x.id <> c.id));
  WHEN 'driver' THEN
    u := cid; SELECT * INTO w FROM driver_watch x WHERE x.driver_id = u; t := coalesce((SELECT max(x.created_at) FROM driver_drops x WHERE x.driver_id = u), w.level_at, now()); lo := now() - interval '30 days'; hi := now();
    f := jsonb_build_object('type', 'driver', 'severity', CASE w.level WHEN 'alert' THEN 'high' WHEN 'watch' THEN 'medium' ELSE 'low' END, 'status', CASE WHEN w.level = 'ok' THEN 'resolved' ELSE 'logged' END, 'text', w.note, 'decision', w.decision, 'taken_at', w.reviewed_at, 'taken_by', (SELECT full_name FROM profiles WHERE profiles.id = w.reviewed_by), 'stats', driver_watch_stats(u),
      'days', (SELECT jsonb_agg(jsonb_build_array(z::date, (SELECT count(*) FROM ride_requests q WHERE q.driver_id = u AND q.status = 'completed' AND q.completed_at::date = z::date), (SELECT count(*) FROM driver_drops q WHERE q.driver_id = u AND q.kind <> 'no_show' AND q.created_at::date = z::date)) ORDER BY z) FROM generate_series(current_date - 29, current_date, interval '1 day') z));
  WHEN 'person' THEN
    IF NOT EXISTS (SELECT 1 FROM profiles x WHERE x.id = cid) THEN RAISE EXCEPTION 'NOT_FOUND: this file does not exist'; END IF;
    u := cid; t := now(); lo := now() - interval '30 days'; hi := now();
    f := jsonb_build_object('type', 'person', 'severity', 'low', 'status', 'open', 'title', (SELECT full_name FROM profiles x WHERE x.id = u), 'complaints', (SELECT count(*) FROM complaints q WHERE q.user_id = u), 'sos', (SELECT count(*) FROM sos_alerts q WHERE q.user_id = u), 'alarms', (SELECT count(*) FROM siem_events q WHERE q.user_id = u AND q.event_type <> 'admin_action' AND q.created_at > lo),
      'days', (SELECT jsonb_agg(jsonb_build_array(z::date, (SELECT count(*) FROM ride_requests q WHERE u IN (q.user_id, q.driver_id) AND q.status = 'completed' AND q.completed_at::date = z::date), (SELECT count(*) FROM ride_requests q WHERE u IN (q.user_id, q.driver_id) AND q.status = 'cancelled' AND q.created_at::date = z::date)) ORDER BY z) FROM generate_series(current_date - 29, current_date, interval '1 day') z));
  ELSE RAISE EXCEPTION 'BAD_KIND';
  END CASE;
  PERFORM siem_log('admin_action', 'low', auth.uid(), 'Case opened: ' || ref, jsonb_build_object('case', p_kind, 'about', u), 'audit', 'case:' || auth.uid() || ':' || ref || ':' || current_date, NULL);
  other := CASE WHEN r.id IS NOT NULL THEN CASE WHEN r.user_id = u THEN r.driver_id ELSE r.user_id END END;
  RETURN f || jsonb_build_object('kind', p_kind, 'id', p_id, 'ref', ref, 'at', t, 'from', lo, 'to', hi,
    'who', (SELECT jsonb_build_object('id', p.id, 'name', p.full_name, 'role', p.role, 'phone', p.phone, 'since', p.created_at, 'trips', (SELECT count(*) FROM ride_requests q WHERE p.id IN (q.user_id, q.driver_id) AND q.status = 'completed'), 'rating', CASE WHEN p.role = 'driver' THEN p.rating END, 'plate', p.vehicle_plate, 'isolated', is_isolated(p.id), 'isolation', (SELECT i.id FROM isolated_users i WHERE i.user_id = p.id AND i.status = 'isolated' LIMIT 1)) FROM profiles p WHERE p.id = u),
    'other', (SELECT jsonb_build_object('name', p.full_name, 'role', p.role, 'phone', p.phone, 'plate', p.vehicle_plate) FROM profiles p WHERE p.id = other),
    'ride', CASE WHEN r.id IS NOT NULL THEN jsonb_build_object('id', r.id, 'from', district(r.pickup_lat, r.pickup_lng, r.pickup), 'to', district(r.destination_lat, r.destination_lng, r.destination), 'service', r.service_type, 'status', r.status, 'fare', r.fare + coalesce(r.promo_amount, 0), 'started', r.started_at, 'ended', r.completed_at) END,
    'trail', (SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.at), '[]') FROM trail_of(u, lo, hi, t) q), 'devices', CASE WHEN u IS NULL THEN '[]'::jsonb ELSE devices_at(u, t, known) END);
EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'NOT_FOUND: this file does not exist';
END $$;

/* One search for the whole team space: a person, a plate, a phone, a complaint, an incident reference. */
CREATE OR REPLACE FUNCTION public.admin_find(p_q text) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE q text := btrim(coalesce(p_q, '')); l text; ph text := regexp_replace(coalesce(p_q, ''), '[^0-9]', '', 'g'); r text := lower(regexp_replace(coalesce(p_q, ''), '^[A-Za-z]{3}-', ''));
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF length(q) < 2 OR length(q) > 60 THEN RETURN '[]'; END IF;
  l := '%' || replace(replace(replace(q, chr(92), ''), '%', ''), '_', '') || '%';
  PERFORM siem_log('admin_action', 'low', auth.uid(), 'Searched people and incidents', '{}', 'audit', 'find:' || auth.uid() || ':' || current_date, NULL);
  RETURN (SELECT coalesce(jsonb_agg(to_jsonb(z) - 'n' ORDER BY z.n), '[]') FROM (SELECT x.*, row_number() OVER () AS n FROM (
    (SELECT 'person' AS kind, p.id::text AS id, p.full_name AS title, p.role AS sub, p.vehicle_plate AS more FROM profiles p WHERE p.role <> 'admin' AND (p.full_name ILIKE l OR replace(p.vehicle_plate, ' ', '') ILIKE replace(l, ' ', '') OR (length(ph) >= 4 AND regexp_replace(coalesce(p.phone, ''), '[^0-9]', '', 'g') LIKE '%' || ph || '%')) ORDER BY (p.full_name ILIKE left(l, 0) || replace(l, '%', '') || '%') DESC, p.full_name LIMIT 8)
    UNION ALL (SELECT 'complaint', c.id::text, c.subject, c.status, c.user_name FROM complaints c WHERE c.subject ILIKE l OR (r ~ '^[0-9a-f]{8}$' AND replace(c.id::text, '-', '') LIKE r || '%') ORDER BY c.created_at DESC LIMIT 5)
    UNION ALL (SELECT 'sos', a.id::text, a.user_name, a.status, a.note FROM sos_alerts a WHERE a.user_name ILIKE l OR (r ~ '^[0-9a-f]{8}$' AND replace(a.id::text, '-', '') LIKE r || '%') ORDER BY a.created_at DESC LIMIT 4)
    UNION ALL (SELECT 'event', e.id::text, e.event_type, e.severity, left(e.description, 90) FROM siem_events e WHERE e.event_type <> 'admin_action' AND ((length(q) >= 4 AND e.description ILIKE l) OR (r ~ '^[0-9a-f]{8}$' AND replace(e.id::text, '-', '') LIKE r || '%')) ORDER BY e.created_at DESC LIMIT 4)) x) z);
END $$;

/* Two decisions, off until the team wants them: isolate the device by itself when the doubt is strong. */
INSERT INTO public.app_settings (key, value) VALUES ('auto_isolate', '{"on": false, "doubt": 80}') ON CONFLICT (key) DO NOTHING;
CREATE OR REPLACE FUNCTION public.auto_isolate_device() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s jsonb := (SELECT value FROM app_settings WHERE key = 'auto_isolate'); d jsonb; dev uuid; a record;
BEGIN
  IF NOT coalesce((s ->> 'on')::boolean, false) OR NEW.user_id IS NULL OR NEW.severity NOT IN ('high', 'critical') OR NEW.event_type NOT IN ('account_takeover_risk', 'fraud_scam', 'payment_anomaly', 'wallet_anomaly', 'brute_force') THEN RETURN NULL; END IF;
  IF TG_OP = 'UPDATE' AND OLD.severity = NEW.severity AND OLD.occurrences = NEW.occurrences THEN RETURN NULL; END IF;
  -- Never an administrator, never in the middle of a trip: the person may need the phone.
  IF EXISTS (SELECT 1 FROM profiles WHERE id = NEW.user_id AND role = 'admin') OR EXISTS (SELECT 1 FROM ride_requests WHERE NEW.user_id IN (user_id, driver_id) AND status IN ('accepted', 'arrived', 'in_progress')) OR EXISTS (SELECT 1 FROM sos_alerts WHERE user_id = NEW.user_id AND status <> 'resolved') THEN RETURN NULL; END IF;
  d := devices_at(NEW.user_id, now(), CASE WHEN NEW.metadata ->> 'device_id' ~ '^[0-9a-f-]{36}$' THEN (NEW.metadata ->> 'device_id')::uuid END) -> 0;
  IF d IS NULL OR (d ->> 'doubt')::int < coalesce((s ->> 'doubt')::int, 80) OR d ->> 'status' = 'blocked' THEN RETURN NULL; END IF;
  dev := (d ->> 'id')::uuid;
  UPDATE user_devices SET status = 'blocked', block_scope = 'account', blocked_reason = 'Isolated by the app: ' || left(NEW.description, 200), blocked_by = NULL, blocked_at = now() WHERE id = dev; PERFORM revoke_device_sessions(dev);
  PERFORM siem_log('admin_action', 'medium', NEW.user_id, 'Device isolated by the app: ' || (d ->> 'label'), jsonb_build_object('device_id', dev, 'event', NEW.id, 'doubt', d -> 'doubt'), 'audit', NULL, NULL);
  FOR a IN SELECT DISTINCT p.id, lower(p.language) LIKE 'en%' AS en FROM profiles p JOIN push_subscriptions z ON z.user_id = p.id WHERE p.role = 'admin' LOOP
    PERFORM push_notify(a.id, CASE WHEN a.en THEN 'A device was isolated' ELSE 'Un appareil a été isolé' END, (d ->> 'label') || ': ' || left(NEW.description, 100), '/?open=siem', 'isolate-' || left(dev::text, 8), 240);
  END LOOP;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN RETURN NULL; -- a guard never stops the detection itself
END $$;
DROP TRIGGER IF EXISTS auto_isolate_device ON public.siem_events;
CREATE TRIGGER auto_isolate_device AFTER INSERT OR UPDATE OF severity, occurrences ON public.siem_events FOR EACH ROW EXECUTE FUNCTION public.auto_isolate_device();
CREATE OR REPLACE FUNCTION public.admin_auto_isolate(p_on boolean DEFAULT NULL) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF p_on IS NOT NULL THEN UPDATE app_settings SET value = jsonb_set(value, '{on}', to_jsonb(p_on)), updated_at = now() WHERE key = 'auto_isolate'; PERFORM siem_log('admin_action', 'medium', auth.uid(), 'Automatic isolation of devices: ' || CASE WHEN p_on THEN 'on' ELSE 'off' END, '{}', 'audit'); END IF;
  RETURN (SELECT (value ->> 'on')::boolean FROM app_settings WHERE key = 'auto_isolate');
END $$;

/* A failed page also tells the way that led to it: pages and seconds, never what was typed. */
CREATE TABLE IF NOT EXISTS public.app_error_moments (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, hash text NOT NULL REFERENCES public.app_errors(hash) ON DELETE CASCADE, at timestamptz NOT NULL DEFAULT now(), version text, phone text, net text, crumbs jsonb NOT NULL DEFAULT '[]');
CREATE INDEX IF NOT EXISTS app_error_moments_hash ON public.app_error_moments (hash, at DESC);
ALTER TABLE public.app_error_moments ENABLE ROW LEVEL SECURITY; REVOKE ALL ON public.app_error_moments FROM PUBLIC, anon, authenticated; GRANT ALL ON public.app_error_moments TO service_role;
CREATE OR REPLACE FUNCTION public.report_app_moment(p_message text, p_page text, p_version text, p_phone text, p_net text, p_crumbs jsonb) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE h text; c jsonb;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  h := md5(regexp_replace(clean_error(p_message, 300), '[0-9]+', '#', 'g') || '|' || left(regexp_replace(coalesce(p_page, ''), '[^a-z_-]', '', 'gi'), 30));
  -- Only for a fault this person has just reported, and thirty moments at most for each.
  IF NOT EXISTS (SELECT 1 FROM app_error_people WHERE hash = h AND user_id = auth.uid() AND day = current_date) OR (SELECT count(*) FROM app_error_moments WHERE hash = h AND at > now() - interval '1 day') >= 30 THEN RETURN; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('k', CASE WHEN x ->> 'k' IN ('page', 'tap', 'net', 'server') THEN x ->> 'k' ELSE 'page' END, 'v', left(regexp_replace(coalesce(x ->> 'v', ''), '[^a-zA-Z0-9_ -]', '', 'g'), 40), 's', least(3600, greatest(0, CASE WHEN x ->> 's' ~ '^[0-9]{1,5}$' THEN (x ->> 's')::int ELSE 0 END)))), '[]') INTO c
    FROM (SELECT x FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_crumbs) = 'array' THEN p_crumbs ELSE '[]' END) WITH ORDINALITY q(x, i) ORDER BY i DESC LIMIT 15) y;
  INSERT INTO app_error_moments (hash, version, phone, net, crumbs) VALUES (h, left(regexp_replace(coalesce(p_version, ''), '[^0-9a-z.+-]', '', 'gi'), 20), CASE WHEN p_phone IN ('iphone', 'android', 'computer') THEN p_phone ELSE 'other' END, left(regexp_replace(coalesce(p_net, ''), '[^a-z0-9-]', '', 'gi'), 12), c);
END $$;
CREATE OR REPLACE FUNCTION public.admin_fault(p_hash text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT to_jsonb(e) || jsonb_build_object('ref', 'APP-' || upper(left(e.hash, 8)), 'people', (SELECT count(DISTINCT user_id) FROM app_error_people WHERE hash = p_hash), 'days', (SELECT jsonb_agg(jsonb_build_array(z::date, (SELECT coalesce(sum(n), 0) FROM app_error_people q WHERE q.hash = p_hash AND q.day = z::date)) ORDER BY z) FROM generate_series(current_date - 29, current_date, interval '1 day') z),
    'versions', (SELECT coalesce(jsonb_object_agg(version, n), '{}') FROM (SELECT coalesce(version, '?') AS version, count(*) AS n FROM app_error_moments WHERE hash = p_hash GROUP BY 1) q), 'nets', (SELECT coalesce(jsonb_object_agg(net, n), '{}') FROM (SELECT coalesce(nullif(net, ''), '?') AS net, count(*) AS n FROM app_error_moments WHERE hash = p_hash GROUP BY 1) q),
    'moments', (SELECT coalesce(jsonb_agg(to_jsonb(q) - 'hash' ORDER BY q.at DESC), '[]') FROM (SELECT * FROM app_error_moments WHERE hash = p_hash ORDER BY at DESC LIMIT 12) q)) FROM app_errors e WHERE e.hash = p_hash);
END $$;

CREATE OR REPLACE FUNCTION public.purge_expired_personal_data()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  cfg jsonb := coalesce((SELECT value FROM app_settings WHERE key = 'retention'), '{}'::jsonb);
  days int;
  n int;
  report jsonb := '{}'::jsonb;
BEGIN
  DELETE FROM app_error_moments WHERE at < now() - interval '30 days'; DELETE FROM app_error_people WHERE day < current_date - 90; DELETE FROM app_errors WHERE last_at < now() - interval '90 days';
  DELETE FROM driver_drops WHERE created_at < now() - interval '12 months';
  DELETE FROM driver_cancels WHERE created_at < now() - interval '12 months';
  DELETE FROM corides WHERE departure_time < now() - interval '12 months';
  days := coalesce((cfg->>'location_days')::int, 30);
  DELETE FROM user_locations WHERE updated_at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT; report := report || jsonb_build_object('user_locations', n);

  days := coalesce((cfg->>'ride_quotes_days')::int, 7);
  DELETE FROM ride_quotes WHERE created_at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT; report := report || jsonb_build_object('ride_quotes', n);

  days := coalesce((cfg->>'ride_messages_days')::int, 180);
  DELETE FROM ride_messages WHERE created_at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT; report := report || jsonb_build_object('ride_messages', n);

  days := coalesce((cfg->>'sos_days')::int, 365);
  DELETE FROM sos_alerts WHERE created_at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT; report := report || jsonb_build_object('sos_alerts', n);

  days := coalesce((cfg->>'trip_coordinates_days')::int, 90);
  UPDATE ride_requests SET pickup_lat = NULL, pickup_lng = NULL, destination_lat = NULL, destination_lng = NULL
  -- From the day of the trip: one booked months ahead still needs its addresses.
  WHERE greatest(created_at, scheduled_time) < now() - make_interval(days => days) AND pickup_lat IS NOT NULL;
  GET DIAGNOSTICS n = ROW_COUNT; report := report || jsonb_build_object('ride_coordinates', n);

  days := coalesce((cfg->>'payment_phone_days')::int, 90);
  UPDATE payment_attempts SET phone = 'redacted'
  WHERE created_at < now() - make_interval(days => days) AND phone NOT IN ('redacted', 'deleted');
  GET DIAGNOSTICS n = ROW_COUNT; report := report || jsonb_build_object('payment_phones', n);

  DELETE FROM waitlist WHERE created_at < now() - interval '12 months';
  GET DIAGNOSTICS n = ROW_COUNT; report := report || jsonb_build_object('waitlist', n);
  DELETE FROM waitlist_limits WHERE day < current_date - 1;

  days := coalesce((cfg->>'security_events_days')::int, 365);
  DELETE FROM siem_events WHERE created_at < now() - make_interval(days => days);
  GET DIAGNOSTICS n = ROW_COUNT; report := report || jsonb_build_object('siem_events', n);

  RETURN report;
END;
$function$;

/* The app itself writes "give me your trip PIN" when the driver is there: it is not a Mobile Money code. */
CREATE OR REPLACE FUNCTION public.siem_on_message()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE masked text;
BEGIN
  BEGIN
    masked := public.mask_card_numbers(NEW.body);
    IF masked IS DISTINCT FROM NEW.body THEN
      NEW.body := masked;
      PERFORM public.siem_log('pii_exposure', 'medium', NEW.sender_id,
        'A bank card number was typed in trip chat; it was masked before being stored',
        jsonb_build_object('errand_id', NEW.errand_id, 'ride_id', NEW.ride_id), 'detector',
        'card_in_chat:' || NEW.sender_id || ':' || current_date,
        'No action needed for the data; remind users never to share card details.');
    END IF;
    IF public.siem_scam_phrase(regexp_replace(NEW.body, '\mtrip PIN\M', '', 'gi')) THEN
      PERFORM public.siem_log('fraud_scam', 'high', NEW.sender_id,
        format('Possible Mobile Money PIN/code request in trip chat (%s): "%s"', NEW.sender_role, public.mask_digits(NEW.body)),
        jsonb_build_object('errand_id', NEW.errand_id, 'ride_id', NEW.ride_id, 'sender_role', NEW.sender_role), 'detector',
        'pin_scam:' || NEW.sender_id || ':' || current_date,
        'Read the conversation; if confirmed, isolate the sender and warn the other party.');
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'siem_on_message: %', SQLERRM;
  END;
  RETURN NEW;
END $function$;

UPDATE public.siem_events SET status = 'resolved' WHERE event_type = 'fraud_scam' AND status <> 'resolved' AND description LIKE '%"[Automatic] I''m here at the pickup%';

DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['trail_of(uuid,timestamptz,timestamptz,timestamptz)', 'devices_at(uuid,timestamptz,uuid)', 'auto_isolate_device()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f); EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['admin_case(text,text)', 'admin_find(text)', 'admin_auto_isolate(boolean)', 'admin_fault(text)', 'report_app_moment(text,text,text,text,text,jsonb)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f); EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f);
  END LOOP;
END $$;
