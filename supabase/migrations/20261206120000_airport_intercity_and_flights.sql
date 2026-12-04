/*
  Airport and intercity trips, priced and checked by the server.

  Before: airport trips paid a flat price set in the browser, intercity had
  no booking flow of its own, and the app could insert any fare.
  Now:
  - book_special_trip() books airport and intercity trips from a server
    quote (quote_trip), after checking the quote matches the coordinates,
    the airport side is the real airport, the flight number is well formed,
    the time is sensible and the vehicle rules hold.
  - The app can no longer insert airport or intercity rides directly, and a
    fare below the service's minimum is raised to it.
  - flight_lookup_context() and a small cache for the flight-info Edge
    Function (the assigned driver sees flight status for the ride).

  Safe to run more than once.
*/

ALTER TABLE public.ride_requests ADD COLUMN IF NOT EXISTS intercity_mode text;
ALTER TABLE public.ride_requests ADD COLUMN IF NOT EXISTS flight_time timestamptz;
ALTER TABLE public.ride_requests ADD COLUMN IF NOT EXISTS flight_international boolean;

-- ---------------------------------------------------------------------------
-- No more client-priced airport/intercity rides; no fares under the minimum
-- ---------------------------------------------------------------------------
-- Runs with the caller's rights so is_client_request() sees the app's role.
CREATE OR REPLACE FUNCTION public.guard_client_fare() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE base text; floor_fare integer;
BEGIN
  IF NOT public.is_client_request() OR public.is_admin() THEN RETURN NEW; END IF;
  IF NEW.service_type IN ('airport', 'intercity') OR NEW.airport_id IS NOT NULL THEN
    RAISE EXCEPTION 'USE_QUOTE: airport and intercity trips are booked with book_special_trip' USING ERRCODE = '42501';
  END IF;
  base := CASE WHEN NEW.service_type LIKE 'private_driver%' THEN 'private_driver'
               WHEN NEW.service_type LIKE 'moto%' THEN 'moto'
               ELSE NEW.service_type END;
  SELECT min_fare INTO floor_fare FROM service_config WHERE service_type = base;
  IF floor_fare IS NOT NULL AND coalesce(NEW.fare, 0) < floor_fare THEN NEW.fare := floor_fare; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_client_fare ON public.ride_requests;
CREATE TRIGGER guard_client_fare BEFORE INSERT ON public.ride_requests
  FOR EACH ROW EXECUTE FUNCTION public.guard_client_fare();

-- ---------------------------------------------------------------------------
-- Booking
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.normalise_flight_number(p text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN p IS NULL OR trim(p) = '' THEN NULL
              WHEN upper(regexp_replace(p, '[\s-]', '', 'g')) ~ '^[A-Z0-9]{2}[0-9]{1,4}[A-Z]?$'
                THEN upper(regexp_replace(p, '[\s-]', '', 'g'))
              ELSE 'INVALID' END;
$$;

CREATE OR REPLACE FUNCTION public.book_special_trip(
  p_quote_id uuid,
  p_kind text,                       -- 'airport' | 'intercity'
  p_pickup text, p_destination text,
  p_pickup_lat double precision, p_pickup_lng double precision,
  p_dest_lat double precision, p_dest_lng double precision,
  p_payment_method text,
  p_passengers integer DEFAULT 1,
  p_scheduled_time timestamptz DEFAULT NULL,
  p_luggage integer DEFAULT 0,
  p_airport_id uuid DEFAULT NULL,
  p_airport_direction text DEFAULT NULL,  -- 'pickup' (from the airport) | 'dropoff' (to the airport)
  p_flight_number text DEFAULT NULL,
  p_flight_time timestamptz DEFAULT NULL,
  p_flight_international boolean DEFAULT NULL,
  p_pickup_note text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  q ride_quotes;
  ap airports;
  est record;
  flight text := public.normalise_flight_number(p_flight_number);
  pickup_text text := trim(coalesce(p_pickup, ''));
  dest_text text := trim(coalesce(p_destination, ''));
  plat double precision := p_pickup_lat; plng double precision := p_pickup_lng;
  dlat double precision := p_dest_lat;   dlng double precision := p_dest_lng;
  is_moto boolean;
  ride uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF p_kind NOT IN ('airport', 'intercity') THEN RAISE EXCEPTION 'INVALID_KIND'; END IF;
  SELECT * INTO q FROM ride_quotes WHERE id = p_quote_id AND user_id = auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'QUOTE_NOT_FOUND'; END IF;
  is_moto := q.service_type = 'moto';
  IF coalesce(p_luggage, 0) NOT BETWEEN 0 AND 10 THEN RAISE EXCEPTION 'INVALID_LUGGAGE'; END IF;
  IF flight = 'INVALID' THEN RAISE EXCEPTION 'INVALID_FLIGHT_NUMBER'; END IF;
  IF p_scheduled_time IS NOT NULL AND (p_scheduled_time < now() - interval '10 minutes' OR p_scheduled_time > now() + interval '60 days') THEN
    RAISE EXCEPTION 'INVALID_TIME';
  END IF;

  IF p_kind = 'airport' THEN
    SELECT * INTO ap FROM airports WHERE id = p_airport_id AND is_active;
    IF NOT FOUND THEN RAISE EXCEPTION 'AIRPORT_NOT_FOUND'; END IF;
    IF p_airport_direction NOT IN ('pickup', 'dropoff') THEN RAISE EXCEPTION 'INVALID_DIRECTION'; END IF;
    -- The airport side is always the real airport, whatever the app sent.
    IF p_airport_direction = 'pickup' THEN
      plat := ap.latitude; plng := ap.longitude; pickup_text := ap.name || ' (' || ap.iata_code || ')';
    ELSE
      dlat := ap.latitude; dlng := ap.longitude; dest_text := ap.name || ' (' || ap.iata_code || ')';
    END IF;
    IF q.service_type NOT IN ('airport', 'moto', 'intercity', 'private_driver') THEN RAISE EXCEPTION 'WRONG_QUOTE'; END IF;
    IF is_moto AND (coalesce(p_luggage, 0) > 0 OR coalesce(p_passengers, 1) > 1) THEN
      RAISE EXCEPTION 'MOTO_NOT_ALLOWED_WITH_LUGGAGE: choose a car for airport trips with luggage or passengers';
    END IF;
  ELSE
    IF NOT q.is_intercity THEN RAISE EXCEPTION 'NOT_INTERCITY: this trip is within one city, book a normal ride'; END IF;
    IF q.service_type NOT IN ('intercity', 'private_driver') THEN RAISE EXCEPTION 'WRONG_QUOTE'; END IF;
    IF p_scheduled_time IS NULL THEN RAISE EXCEPTION 'TIME_REQUIRED: choose when to leave'; END IF;
  END IF;

  -- The quote must be for this trip (same distance within 1 km).
  SELECT * INTO est FROM trip_estimate(plat, plng, dlat, dlng);
  IF abs(est.distance_km - q.distance_km) > 1 THEN RAISE EXCEPTION 'QUOTE_MISMATCH'; END IF;

  ride := public.book_ride_from_quote(
    p_quote_id, pickup_text, dest_text, p_payment_method, coalesce(p_passengers, 1), p_scheduled_time,
    NULL, nullif(trim(coalesce(p_pickup_note, '')), ''), NULL,
    CASE WHEN q.service_type = 'private_driver' THEN 'driver_and_vehicle' END,
    CASE WHEN q.service_type = 'private_driver' THEN 'intercity' END,
    false);

  UPDATE ride_requests SET
    service_type = CASE WHEN p_kind = 'airport' THEN 'airport' ELSE service_type END,
    luggage_count = coalesce(p_luggage, 0),
    airport_id = CASE WHEN p_kind = 'airport' THEN ap.id END,
    airport_direction = CASE WHEN p_kind = 'airport' THEN p_airport_direction END,
    flight_number = CASE WHEN p_kind = 'airport' THEN flight END,
    flight_time = CASE WHEN p_kind = 'airport' THEN p_flight_time END,
    flight_international = CASE WHEN p_kind = 'airport' THEN p_flight_international END,
    -- 'private' = the whole vehicle (allowed values: private, shared);
    -- a private driver is told apart by service_type.
    intercity_mode = CASE WHEN p_kind = 'intercity' THEN 'private' END,
    pickup_lat = plat, pickup_lng = plng, destination_lat = dlat, destination_lng = dlng
  WHERE id = ride;
  RETURN ride;
END $$;
REVOKE ALL ON FUNCTION public.book_special_trip(uuid, text, text, text, double precision, double precision, double precision, double precision, text, integer, timestamptz, integer, uuid, text, text, timestamptz, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.book_special_trip(uuid, text, text, text, double precision, double precision, double precision, double precision, text, integer, timestamptz, integer, uuid, text, text, timestamptz, boolean, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- Flight information for the driver
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.flight_lookups (
  flight_number text NOT NULL,
  flight_date date NOT NULL,
  data jsonb NOT NULL,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (flight_number, flight_date)
);
ALTER TABLE public.flight_lookups ENABLE ROW LEVEL SECURITY;  -- no client access

-- The ride's flight, for its assigned driver, its passenger or an admin.
CREATE OR REPLACE FUNCTION public.flight_lookup_context(p_ride uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests; ap airports;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride;
  -- coalesce: with no driver yet, driver_id = auth.uid() is NULL, and
  -- NOT (NULL OR false) would let anyone through.
  IF NOT FOUND OR NOT coalesce(r.driver_id = auth.uid() OR r.user_id = auth.uid() OR public.is_admin(), false) THEN
    RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501';
  END IF;
  IF r.flight_number IS NULL THEN RAISE EXCEPTION 'NO_FLIGHT'; END IF;
  SELECT * INTO ap FROM airports WHERE id = r.airport_id;
  RETURN jsonb_build_object(
    'flight_number', r.flight_number,
    'direction', r.airport_direction,
    'airport_iata', ap.iata_code,
    'airport_name', ap.name,
    'flight_time', r.flight_time,
    'international', r.flight_international,
    'scheduled_time', r.scheduled_time,
    'pickup', r.pickup,
    'destination', r.destination,
    'flight_date', to_char(coalesce(r.flight_time, r.scheduled_time, now()) AT TIME ZONE 'Africa/Douala', 'YYYY-MM-DD'));
END $$;
REVOKE ALL ON FUNCTION public.flight_lookup_context(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.flight_lookup_context(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.flight_cache_get(p_flight text, p_date date, p_max_age_min integer DEFAULT 10)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT data FROM flight_lookups
   WHERE flight_number = p_flight AND flight_date = p_date AND fetched_at > now() - make_interval(mins => p_max_age_min);
$$;
CREATE OR REPLACE FUNCTION public.flight_cache_put(p_flight text, p_date date, p_data jsonb)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO flight_lookups (flight_number, flight_date, data, fetched_at) VALUES (p_flight, p_date, p_data, now())
  ON CONFLICT (flight_number, flight_date) DO UPDATE SET data = EXCLUDED.data, fetched_at = now();
$$;
REVOKE ALL ON FUNCTION public.flight_cache_get(text, date, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.flight_cache_put(text, date, jsonb) FROM PUBLIC, anon, authenticated;
