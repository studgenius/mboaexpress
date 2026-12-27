-- An alert was tied to a trip booked for another day when no trip was running: that trip is never
-- "over", so the SOS button stayed. Only a trip that is running, or starts within the hour, counts.
CREATE OR REPLACE FUNCTION public.sos_fill()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  NEW.status := 'active'; NEW.safe_at := NULL; NEW.handled_by := NULL; NEW.handled_at := NULL; NEW.closed_at := NULL; NEW.note := NULL; NEW.sms_requested_at := NULL; NEW.created_at := now();
  IF abs(coalesce(NEW.latitude, 0)) > 90 OR abs(coalesce(NEW.longitude, 0)) > 180 THEN NEW.latitude := NULL; NEW.longitude := NULL; END IF;
  NEW.position_at := CASE WHEN NEW.latitude IS NOT NULL THEN now() END;
  NEW.user_name := coalesce((SELECT full_name FROM profiles WHERE id = NEW.user_id), left(NEW.user_name, 80));
  NEW.ride_id := (SELECT id FROM ride_requests r WHERE (r.user_id = NEW.user_id OR r.driver_id = NEW.user_id)
      AND ((r.status IN ('arrived', 'in_progress') OR (r.status = 'accepted' AND (r.scheduled_time IS NULL OR r.scheduled_time < now() + interval '1 hour'))) OR (r.status = 'completed' AND r.completed_at > now() - interval '30 minutes'))
      ORDER BY (r.status = 'in_progress') DESC, (r.status = 'arrived') DESC, (r.status = 'accepted') DESC, coalesce(r.scheduled_time, r.created_at) LIMIT 1);
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.my_sos()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object('id', id, 'trip_over', CASE WHEN a.ride_id IS NULL THEN a.created_at < now() - interval '30 minutes' ELSE NOT EXISTS (SELECT 1 FROM ride_requests r WHERE r.id = a.ride_id AND (r.status IN ('arrived', 'in_progress') OR (r.status = 'accepted' AND (r.scheduled_time IS NULL OR r.scheduled_time < now() + interval '1 hour')))) END, 'at', created_at, 'seen', handled_at IS NOT NULL, 'texted', (SELECT count(*) FROM sos_notifications n WHERE n.alert_id = a.id AND n.status = 'sent' AND n.contact_id IS NOT NULL),
      'police', (SELECT count(*) FROM sos_notifications n WHERE n.alert_id = a.id AND n.status = 'sent' AND n.contact_id IS NULL AND n.contact_name LIKE 'Police: %'))
  FROM sos_alerts a WHERE user_id = auth.uid() AND status <> 'resolved' AND safe_at IS NULL AND created_at > now() - interval '12 hours' ORDER BY created_at DESC LIMIT 1
$function$;

-- A trip booked for another day also hid the rating of the one that has just ended.
CREATE OR REPLACE FUNCTION public.pending_feedback()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN EXISTS (SELECT 1 FROM ride_requests WHERE user_id = auth.uid() AND status IN ('searching', 'accepted', 'arrived', 'in_progress') AND created_at > now() - interval '1 day' AND (scheduled_time IS NULL OR scheduled_time < now() + interval '1 hour')) THEN NULL ELSE
    (SELECT f.item FROM (
      (SELECT r.completed_at AS at, jsonb_build_object('kind', 'ride', 'id', r.id, 'at', r.completed_at) AS item
       FROM ride_requests r WHERE r.user_id = auth.uid() AND r.status = 'completed' AND r.driver_id IS NOT NULL AND r.completed_at > now() - interval '24 hours'
         AND NOT EXISTS (SELECT 1 FROM ride_reviews v WHERE v.ride_id = r.id) ORDER BY r.completed_at DESC LIMIT 1)
      UNION ALL
      (SELECT e.delivered_at, jsonb_build_object('kind', 'errand', 'id', e.id, 'at', e.delivered_at, 'code', e.code, 'driver', (SELECT split_part(full_name, ' ', 1) FROM profiles WHERE id = e.driver_id))
       FROM errands e WHERE e.customer_id = auth.uid() AND e.status = 'delivered' AND e.driver_id IS NOT NULL AND e.delivered_at > now() - interval '24 hours'
         AND NOT EXISTS (SELECT 1 FROM ride_reviews v WHERE v.errand_id = e.id) ORDER BY e.delivered_at DESC LIMIT 1)) f
     ORDER BY f.at DESC LIMIT 1) END;
$function$;
