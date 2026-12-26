-- The job that keeps a driver busy, so that the app can show it and open it.
-- Same rules as courier_busy(): what blocks a new trip is what is shown.
CREATE OR REPLACE FUNCTION public.my_current_job() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT j FROM (
    SELECT 1 AS k, CASE status WHEN 'in_progress' THEN 0 WHEN 'arrived' THEN 1 ELSE 2 END AS o, coalesce(scheduled_time, created_at) AS at,
           jsonb_build_object('job', 'ride', 'id', id, 'status', status, 'from', split_part(pickup, ',', 1), 'to', split_part(destination, ',', 1), 'since', coalesce(scheduled_time, created_at)) AS j
      FROM ride_requests WHERE driver_id = auth.uid() AND (status IN ('arrived', 'in_progress')
           OR (status = 'accepted' AND coalesce(scheduled_time, now()) < now() + interval '60 minutes'))
    UNION ALL
    SELECT 2, 3, coalesce(accepted_at, created_at),
           jsonb_build_object('job', 'errand', 'id', id, 'status', status, 'from', coalesce(split_part(market_name, ',', 1), ''), 'to', split_part(address, ',', 1), 'since', coalesce(accepted_at, created_at))
      FROM errands WHERE driver_id = auth.uid() AND status NOT IN ('searching', 'delivered', 'cancelled')
    UNION ALL
    SELECT 3, 3, s.created_at, jsonb_build_object('job', 'parcel', 'id', s.id, 'status', s.status, 'from', coalesce(v.name, ''), 'to', split_part(s.address, ',', 1), 'since', s.created_at)
      FROM parcel_shipments s LEFT JOIN vendors v ON v.id = s.forwarder_id WHERE s.courier_id = auth.uid() AND s.status IN ('assigned', 'out_for_delivery')
  ) x ORDER BY o, at LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.my_current_job() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_current_job() TO authenticated;
