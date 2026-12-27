-- An alert sent during a trip: once the trip is over, the app asks "Are you safe now?" and the
-- SOS button goes away with the answer. An alert tied to no trip is asked about after 30 minutes. It stayed on screen without a word.
CREATE OR REPLACE FUNCTION public.my_sos()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object('id', id, 'trip_over', CASE WHEN a.ride_id IS NULL THEN a.created_at < now() - interval '30 minutes' ELSE NOT EXISTS (SELECT 1 FROM ride_requests r WHERE r.id = a.ride_id AND r.status IN ('accepted', 'arrived', 'in_progress')) END, 'at', created_at, 'seen', handled_at IS NOT NULL, 'texted', (SELECT count(*) FROM sos_notifications n WHERE n.alert_id = a.id AND n.status = 'sent' AND n.contact_id IS NOT NULL),
      'police', (SELECT count(*) FROM sos_notifications n WHERE n.alert_id = a.id AND n.status = 'sent' AND n.contact_id IS NULL AND n.contact_name LIKE 'Police: %'))
  FROM sos_alerts a WHERE user_id = auth.uid() AND status <> 'resolved' AND safe_at IS NULL AND created_at > now() - interval '12 hours' ORDER BY created_at DESC LIMIT 1
$function$;
