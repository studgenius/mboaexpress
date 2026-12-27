-- One hour in Cameroon: 2,500 FCFA, yellow taxi and private car alike (asked on 27 December 2026).
-- Each half hour after it: 1,250. The driver for the passenger's own car stays at 2,000.
-- Only the former starting prices are replaced: a price set since by the team is kept.
UPDATE public.countries SET hourly_rate_taxi = 2500 WHERE code = 'CM' AND hourly_rate_taxi = 3500;
UPDATE public.countries SET hourly_rate_car = 2500 WHERE code = 'CM' AND hourly_rate_car = 7000;

-- By the hour, the hourly price and nothing else: the 5,000 minimum of a one-way private trip
-- was added to it, so that a car shown at 2,500 would have been charged 5,000.
CREATE OR REPLACE FUNCTION public.guard_client_fare()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE base text; floor_fare integer; rate integer; h integer; c text; e record; km numeric := 8; mins numeric := 22;
BEGIN
  IF NOT public.is_client_request() OR public.is_admin() THEN RETURN NEW; END IF;
  IF NEW.service_type = 'own_car' AND NEW.quote_id IS NULL AND coalesce(NEW.booking_mode, 'single') <> 'hourly' THEN
    RAISE EXCEPTION 'USE_QUOTE: this trip is booked with its price' USING ERRCODE = '42501';
  END IF;
  IF NEW.service_type IN ('airport', 'intercity') OR NEW.airport_id IS NOT NULL THEN
    RAISE EXCEPTION 'USE_QUOTE: airport and intercity trips are booked with book_special_trip' USING ERRCODE = '42501';
  END IF;
  base := CASE WHEN NEW.service_type LIKE 'private_driver%' THEN 'private_driver'
               WHEN NEW.service_type LIKE 'moto%' THEN 'moto'
               ELSE NEW.service_type END;
  SELECT min_fare INTO floor_fare FROM service_config WHERE service_type = base;
  -- Booked without a quote: our price for the distance, not the phone's.
  IF NEW.quote_id IS NULL AND base IN ('delivery', 'standard', 'moto', 'coride') AND coalesce(NEW.booking_mode, 'single') <> 'hourly'
     AND (base = 'delivery' OR (NEW.pickup_lat IS NOT NULL AND NEW.destination_lat IS NOT NULL)) THEN
    IF NEW.pickup_lat IS NOT NULL AND NEW.pickup_lng IS NOT NULL AND NEW.destination_lat IS NOT NULL AND NEW.destination_lng IS NOT NULL THEN
      SELECT * INTO e FROM trip_estimate(NEW.pickup_lat, NEW.pickup_lng, NEW.destination_lat, NEW.destination_lng);
      km := e.distance_km; mins := e.duration_min;
    END IF;
    floor_fare := service_fare(CASE WHEN base = 'delivery' AND coalesce(NEW.delivery_vehicle, 'moto') <> 'moto' THEN 'standard' ELSE base END, km, mins);
    IF base = 'delivery' THEN NEW.fare := floor_fare; END IF;
  END IF;
  IF floor_fare IS NOT NULL AND coalesce(NEW.fare, 0) < floor_fare THEN NEW.fare := floor_fare; END IF;
  -- Booked by the hour: our own hourly price, whatever the phone sent.
  IF NEW.booking_mode = 'hourly' THEN
    h := least(greatest(coalesce(NEW.approved_hours, NEW.requested_hours, 1), 1), 12);
    c := coalesce((SELECT country_code FROM profiles WHERE id = auth.uid()), 'CM');
    SELECT CASE WHEN NEW.vehicle_type ILIKE '%moto%' THEN hourly_rate_moto WHEN base = 'standard' THEN coalesce(nullif(hourly_rate_taxi, 0), hourly_rate_car) WHEN base = 'own_car' THEN coalesce(nullif(hourly_rate_driver, 0), hourly_rate_car) ELSE hourly_rate_car END INTO rate FROM countries WHERE code = c;
    NEW.requested_hours := h; NEW.approved_hours := h; NEW.hourly_rate := coalesce(nullif(rate, 0), NEW.hourly_rate);
    IF coalesce(rate, 0) > 0 THEN
      NEW.fare := least(rate * 9, round(rate * h * (1 - CASE WHEN h >= 8 THEN 15 WHEN h >= 4 THEN 10 WHEN h >= 2 THEN 5 ELSE 0 END / 100.0)))::int;
    END IF;
  END IF;
  RETURN NEW;
END $function$;
