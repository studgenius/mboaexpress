-- Test project only: a simulated drive also arrives. The place reached is written like a real
-- position, so the app tells the arrival at the pickup and ends the trip at the destination by
-- the same rules as on the road (trip_geofence). Does nothing for a real driver, nor outside
-- the test project. Safe to run twice.
CREATE OR REPLACE FUNCTION public.simulated_step(p_ride uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE p record; d uuid;
BEGIN
  SELECT driver_id INTO d FROM ride_requests WHERE id = p_ride AND auth.uid() IN (user_id, driver_id);
  IF d IS NULL THEN RETURN; END IF;
  SELECT * INTO p FROM trip_driver_position(p_ride);
  IF NOT coalesce(p.simulated, false) THEN RETURN; END IF;
  -- The date stays old: the phone itself still sends nothing.
  UPDATE user_locations SET latitude = p.lat, longitude = p.lng, heading = p.heading WHERE user_id = d;
END $f$;
REVOKE ALL ON FUNCTION public.simulated_step(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.simulated_step(uuid) TO authenticated;
