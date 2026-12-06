-- 1. The passenger contact card writes an audit line, so it must not be
--    STABLE: PostgREST runs STABLE functions in a read-only transaction and
--    the call failed in the app.
ALTER FUNCTION public.admin_passenger_contact(uuid) VOLATILE;

-- 2. "Become a driver": a passenger who is approved by the authority gets a
--    driver account (the role is protected, so the server does it).
CREATE OR REPLACE FUNCTION public.promote_approved_driver() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status = 'approved' AND OLD.status IS DISTINCT FROM 'approved' THEN
    UPDATE profiles SET role = 'driver' WHERE id = NEW.driver_id AND role = 'customer';
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS promote_approved_driver ON public.verification_cases;
CREATE TRIGGER promote_approved_driver AFTER UPDATE OF status ON public.verification_cases
  FOR EACH ROW EXECUTE FUNCTION public.promote_approved_driver();

-- 3. Security Center timeline: events per day by severity, activity by hour,
--    by category, resolution speed and the latest events.
CREATE OR REPLACE FUNCTION public.security_timeline(p_days int DEFAULT 7)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  d int := greatest(1, least(coalesce(p_days, 7), 365));
  t0 timestamptz := date_trunc('day', now()) - make_interval(days => d - 1);
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN jsonb_build_object(
    'daily', (
      SELECT jsonb_agg(jsonb_build_object('day', x.day::date, 'critical', x.critical, 'high', x.high, 'medium', x.medium, 'low', x.low) ORDER BY x.day)
      FROM (
        SELECT g.day,
               count(e.id) FILTER (WHERE e.severity = 'critical') AS critical, count(e.id) FILTER (WHERE e.severity = 'high') AS high,
               count(e.id) FILTER (WHERE e.severity = 'medium') AS medium, count(e.id) FILTER (WHERE e.severity = 'low') AS low
        FROM generate_series(t0, date_trunc('day', now()), interval '1 day') AS g(day)
        LEFT JOIN siem_events e ON date_trunc('day', e.created_at) = g.day AND e.event_type <> 'admin_action'
        GROUP BY g.day) x),
    'by_hour', (
      SELECT jsonb_agg(coalesce(h.n, 0) ORDER BY g.hour)
      FROM generate_series(0, 23) AS g(hour)
      LEFT JOIN (SELECT extract(hour FROM created_at AT TIME ZONE 'Africa/Douala')::int AS hour, count(*) AS n
                 FROM siem_events WHERE created_at >= t0 AND event_type <> 'admin_action' GROUP BY 1) h ON h.hour = g.hour),
    'by_type', (SELECT coalesce(jsonb_object_agg(event_type, n), '{}'::jsonb) FROM (
                  SELECT event_type, count(*) AS n FROM siem_events WHERE created_at >= t0 GROUP BY 1) x),
    'resolved', (SELECT count(*) FROM siem_events WHERE resolved_at >= t0),
    'mttr_hours', (SELECT round(extract(epoch FROM avg(resolved_at - created_at)) / 3600, 1) FROM siem_events WHERE resolved_at >= t0),
    'open_by_severity', (SELECT coalesce(jsonb_object_agg(severity, n), '{}'::jsonb) FROM (
                  SELECT severity, count(*) AS n FROM siem_events WHERE status IN ('logged', 'investigating') AND event_type <> 'admin_action' GROUP BY 1) x),
    'auto_holds', (SELECT count(*) FROM provider_audit_logs WHERE action LIKE 'auto_%' AND created_at >= t0),
    'last_event_at', (SELECT max(last_seen_at) FROM siem_events WHERE event_type <> 'admin_action'));
END $$;
REVOKE ALL ON FUNCTION public.security_timeline(int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.security_timeline(int) TO authenticated;
