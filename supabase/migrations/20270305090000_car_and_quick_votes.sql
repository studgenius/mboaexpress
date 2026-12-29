-- The car as it is seen in the street (plate, model, colour), a quick word about the ride while it is
-- under way, and the price of the same trip in a Deluxe car. The driver never sees who voted what.
ALTER TABLE public.vehicle_space ADD COLUMN IF NOT EXISTS color text, ADD COLUMN IF NOT EXISTS color_plate text;
DO $$ BEGIN ALTER TABLE public.vehicle_space ADD CONSTRAINT vehicle_space_color_check CHECK (color IS NULL OR color IN ('white', 'black', 'grey', 'silver', 'blue', 'red', 'yellow', 'green', 'brown', 'beige', 'orange')); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE OR REPLACE FUNCTION public.color_key(p text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT k FROM (VALUES (1, 'white', 'white|blanc'), (2, 'black', 'black|noir'), (3, 'silver', 'silver|argent'), (4, 'grey', 'gr[ae]y|gris'), (5, 'blue', 'blue|bleu'), (6, 'red', '\mred|rouge|bordeaux'),
    (7, 'yellow', 'yellow|jaune'), (8, 'green', 'green|\mvert'), (9, 'brown', 'brown|marron|brun'), (10, 'beige', 'beige|cream|cr[eè]me'), (11, 'orange', 'orange')) x(o, k, r) WHERE lower(coalesce(p, '')) ~ r ORDER BY o LIMIT 1;
$$;
CREATE OR REPLACE FUNCTION public.plate_key(p text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public AS $$ SELECT nullif(regexp_replace(upper(coalesce(p, '')), '[^A-Z0-9]', '', 'g'), ''); $$;

/* Model and colour, only for the car that carries this plate: a wrong colour is worse than none. */
CREATE OR REPLACE FUNCTION public.vehicle_look(p_driver uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE p profiles; v record; m text; c text; pk text;
BEGIN
  SELECT * INTO p FROM profiles WHERE id = p_driver; pk := plate_key(p.vehicle_plate);
  SELECT concat_ws(' ', nullif(btrim(x.make), ''), nullif(btrim(x.model), '')) AS name, x.color, x.status INTO v FROM provider_vehicles x WHERE x.provider_id = p_driver AND x.status <> 'rejected' AND plate_key(x.registration_number) = pk ORDER BY x.created_at DESC LIMIT 1;
  m := coalesce(nullif(v.name, ''), nullif(p.deluxe_vehicle, ''), (SELECT a.vehicle_model FROM driver_applications a WHERE a.driver_id = p_driver AND a.status <> 'rejected' AND plate_key(a.license_plate) = pk ORDER BY a.created_at DESC LIMIT 1));
  c := coalesce(color_key(v.color), CASE WHEN p.deluxe_vehicle IS NOT NULL THEN color_key(p.deluxe_vehicle) END, (SELECT s.color FROM vehicle_space s WHERE s.driver_id = p_driver AND s.color_plate = pk));
  RETURN jsonb_build_object('plate', p.vehicle_plate, 'type', p.vehicle_type, 'kind', vehicle_kind(p.vehicle_type), 'model', nullif(left(btrim(regexp_replace(coalesce(m, ''), '\([^)]*\)|[<>]', '', 'g')), 40), ''), 'color', c,
    'checked', color_key(v.color) IS NOT NULL AND v.status = 'verified');
END $$;
CREATE OR REPLACE FUNCTION public.trip_vehicle(p_ride uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT vehicle_look(r.driver_id) - 'checked' FROM ride_requests r WHERE r.id = p_ride AND r.driver_id IS NOT NULL AND r.user_id = auth.uid() AND r.status IN ('accepted', 'arrived', 'in_progress', 'completed');
$$;
CREATE OR REPLACE FUNCTION public.my_vehicle_look() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$ SELECT vehicle_look(id) FROM profiles WHERE id = auth.uid() AND role IN ('driver', 'owner'); $$;
CREATE OR REPLACE FUNCTION public.set_my_vehicle_color(p_color text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE pk text;
BEGIN
  SELECT plate_key(vehicle_plate) INTO pk FROM profiles WHERE id = auth.uid() AND role IN ('driver', 'owner');
  IF pk IS NULL OR NOT EXISTS (SELECT 1 FROM vehicle_space WHERE driver_id = auth.uid()) THEN RAISE EXCEPTION 'NO_VEHICLE: Register your vehicle and its plate first.'; END IF;
  IF (vehicle_look(auth.uid()) ->> 'checked')::boolean THEN RAISE EXCEPTION 'COLOR_CHECKED: The colour was checked with your papers. Contact support to change it.'; END IF;
  IF p_color IS NULL OR p_color IS DISTINCT FROM color_key(p_color) THEN RAISE EXCEPTION 'COLOR: Choose a colour from the list.'; END IF;
  UPDATE vehicle_space SET color = p_color, color_plate = pk WHERE driver_id = auth.uid();
  RETURN vehicle_look(auth.uid());
END $$;

CREATE TABLE IF NOT EXISTS public.ride_votes (
  ride_id uuid PRIMARY KEY REFERENCES public.ride_requests(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE, driver_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  clean boolean, smell boolean, comfort boolean, note text CHECK (length(note) <= 300), created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(clean, smell, comfort) > 0));
CREATE INDEX IF NOT EXISTS ride_votes_driver ON public.ride_votes (driver_id, created_at);
CREATE INDEX IF NOT EXISTS ride_votes_user ON public.ride_votes (user_id);
ALTER TABLE public.ride_votes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ride_votes FROM PUBLIC, anon, authenticated; GRANT ALL ON public.ride_votes TO service_role;

-- Only the person who is in the car: not a trip booked for somebody else, not a parcel.
CREATE OR REPLACE FUNCTION public.vote_fits(r ride_requests) RETURNS boolean LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT r.driver_id IS NOT NULL AND r.rider_name IS NULL AND coalesce(r.service_type, 'standard') <> 'delivery' AND r.started_at IS NOT NULL;
$$;
/* Asked once, when a good part of the way is done. */
CREATE OR REPLACE FUNCTION public.trip_vote_state(p_ride uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests; m numeric := 15;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND user_id = auth.uid();
  IF r.id IS NULL OR r.status <> 'in_progress' OR NOT vote_fits(r) OR EXISTS (SELECT 1 FROM ride_votes WHERE ride_id = r.id) THEN RETURN jsonb_build_object('ask', false); END IF;
  IF coalesce(r.booking_mode, '') <> 'hourly' AND r.destination_lat IS NOT NULL AND r.pickup_lat IS NOT NULL THEN
    BEGIN SELECT greatest(3, least(15, duration_min * 0.4)) INTO m FROM trip_estimate(r.pickup_lat::float8, r.pickup_lng::float8, r.destination_lat::float8, r.destination_lng::float8); EXCEPTION WHEN OTHERS THEN m := 3; END;
  END IF;
  RETURN jsonb_build_object('ask', r.started_at < now() - m * interval '1 minute', 'moto', coalesce((SELECT vehicle_kind(vehicle_type) = 'moto' FROM profiles WHERE id = r.driver_id), false));
END $$;
CREATE OR REPLACE FUNCTION public.trip_vote(p_ride uuid, p_clean boolean DEFAULT NULL, p_smell boolean DEFAULT NULL, p_comfort boolean DEFAULT NULL, p_note text DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND user_id = auth.uid();
  IF r.id IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF NOT vote_fits(r) OR NOT (r.status = 'in_progress' OR (r.status = 'completed' AND r.completed_at > now() - interval '1 day')) THEN RAISE EXCEPTION 'VOTE_NOT_NOW: This trip can no longer be rated.'; END IF;
  IF num_nonnulls(p_clean, p_smell, p_comfort) = 0 THEN RAISE EXCEPTION 'VOTE_EMPTY: Choose at least one thumb.'; END IF;
  INSERT INTO ride_votes (ride_id, user_id, driver_id, clean, smell, comfort, note)
    VALUES (r.id, r.user_id, r.driver_id, p_clean, p_smell, p_comfort, nullif(left(btrim(regexp_replace(coalesce(p_note, ''), '[<>]', '', 'g')), 300), '')) ON CONFLICT (ride_id) DO NOTHING;
END $$;

/* For the driver: shares only, a day later, five votes at a time and from three people at least, so that
   one new vote never shows whose it is. The words go to the team, never to the driver. */
CREATE OR REPLACE FUNCTION public.my_ride_votes() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE n int; o jsonb;
BEGIN
  SELECT count(*) INTO n FROM ride_votes WHERE driver_id = auth.uid() AND created_at < now() - interval '1 day';
  SELECT jsonb_build_object('count', count(*), 'clean', round(100 * avg(clean::int)), 'smell', round(100 * avg(smell::int)), 'comfort', round(100 * avg(comfort::int)), 'people', count(DISTINCT user_id)) INTO o
    FROM (SELECT * FROM (SELECT * FROM ride_votes WHERE driver_id = auth.uid() AND created_at < now() - interval '1 day' ORDER BY created_at, ride_id LIMIT n / 5 * 5) a ORDER BY created_at DESC, ride_id DESC LIMIT 50) b;
  IF (o ->> 'count')::int < 5 OR (o ->> 'people')::int < 3 THEN RETURN jsonb_build_object('count', 0); END IF;
  RETURN o - 'people';
END $$;
CREATE OR REPLACE FUNCTION public.admin_ride_votes() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('driver', x.driver_id, 'name', p.full_name, 'phone', p.phone, 'count', x.n, 'clean', x.c, 'smell', x.s, 'comfort', x.f,
      'notes', (SELECT coalesce(jsonb_agg(jsonb_build_object('text', z.note, 'at', z.created_at)), '[]') FROM (SELECT v.note, v.created_at FROM ride_votes v WHERE v.driver_id = x.driver_id AND v.note IS NOT NULL ORDER BY v.created_at DESC LIMIT 5) z)) ORDER BY least(coalesce(x.c, 100), coalesce(x.s, 100), coalesce(x.f, 100))), '[]')
    FROM (SELECT driver_id, count(*) AS n, round(100 * avg(clean::int)) AS c, round(100 * avg(smell::int)) AS s, round(100 * avg(comfort::int)) AS f FROM ride_votes WHERE created_at > now() - interval '60 days' GROUP BY driver_id) x
    JOIN profiles p ON p.id = x.driver_id WHERE x.n >= 3 AND least(coalesce(x.c, 100), coalesce(x.s, 100), coalesce(x.f, 100)) < 60);
END $$;

/* The true price of the same way in a Deluxe car. Only after a trip of that kind, for somebody who is not a member, where such a car works with us. */
CREATE OR REPLACE FUNCTION public.deluxe_same_trip(p_ride uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests; e record;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND user_id = auth.uid() AND status = 'completed';
  IF r.id IS NULL OR r.service_type NOT IN ('airport', 'private_driver', 'intercity') OR coalesce(r.booking_mode, '') = 'hourly' OR r.rider_name IS NOT NULL OR r.pickup_lat IS NULL OR r.destination_lat IS NULL OR is_premium(auth.uid())
     OR NOT EXISTS (SELECT 1 FROM profiles WHERE deluxe_approved AND provider_status IN ('approved', 'active')) THEN RETURN NULL; END IF;
  BEGIN SELECT * INTO e FROM trip_estimate(r.pickup_lat::float8, r.pickup_lng::float8, r.destination_lat::float8, r.destination_lng::float8); EXCEPTION WHEN OTHERS THEN RETURN NULL; END;
  RETURN jsonb_build_object('price', service_fare('deluxe_sedan', e.distance_km, e.duration_min), 'month', (SELECT (value ->> 'monthly_price')::int FROM app_settings WHERE key = 'premium'));
END $$;
CREATE OR REPLACE FUNCTION public.export_my_data()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid := auth.uid();
  result jsonb := jsonb_build_object('generated_at', now(), 'user_id', v_user);
  src record;
  rows jsonb;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;

  -- Every table that holds rows about a person, the column that links them,
  -- and the name used in the file.
  FOR src IN SELECT * FROM (VALUES
      ('profiles', 'id', 'profiles'), ('ride_requests', 'user_id', 'ride_requests'), ('ride_requests', 'driver_id', 'ride_requests_as_driver'),
      ('saved_places', 'user_id', 'saved_places'), ('wallet_transactions', 'user_id', 'wallet_transactions'), ('payment_attempts', 'user_id', 'payment_attempts'), ('direct_payments', 'user_id', 'paid_to_drivers'), ('border_relays', 'user_id', 'border_trips'), ('relay_drivers', 'driver_id', 'border_posts_as_driver'), ('trip_early_ends', 'user_id', 'trips_ended_early'), ('direct_payments', 'driver_id', 'paid_to_me'), ('driver_pay_numbers', 'driver_id', 'my_payment_numbers'),
      ('sos_alerts', 'user_id', 'sos_alerts'), ('ride_stops', 'added_by', 'ride_stops'), ('emergency_contacts', 'user_id', 'emergency_contacts'), ('complaints', 'user_id', 'complaints'),
      ('notification_preferences', 'user_id', 'notification_preferences'), ('user_languages', 'user_id', 'user_languages'), ('user_locations', 'user_id', 'user_locations'),
      ('provider_applications', 'user_id', 'provider_applications'), ('driver_applications', 'driver_id', 'driver_applications'),
      ('provider_documents', 'provider_id', 'provider_documents'), ('provider_vehicles', 'provider_id', 'provider_vehicles'),
      ('driver_earnings', 'driver_id', 'driver_earnings'), ('ride_reviews', 'reviewer_id', 'ride_reviews'), ('ride_votes', 'user_id', 'ride_votes'), ('passenger_points', 'user_id', 'points'), ('corides', 'owner_id', 'corides'),
      ('coride_bookings', 'passenger_id', 'coride_bookings'),
      ('incident_reports', 'reporter_id', 'incident_reports'), ('consents', 'user_id', 'consents'), ('data_requests', 'user_id', 'data_requests'),
      ('ride_tips', 'passenger_id', 'ride_tips_given'), ('ride_tips', 'driver_id', 'ride_tips_received'),
      ('errands', 'customer_id', 'errands'), ('errands', 'driver_id', 'errands_as_courier'),
      ('errand_tips', 'customer_id', 'errand_tips_given'), ('errand_tips', 'driver_id', 'errand_tips_received'),
      ('bus_drivers', 'driver_id', 'bus_lines_allowed'), ('bus_runs', 'driver_id', 'bus_runs'),
      ('household_cycles', 'user_id', 'household_reminders'),
      ('wallet_gifts', 'sender_id', 'gifts_sent'), ('wallet_gifts', 'recipient_id', 'gifts_received'),
      ('summary_links', 'user_id', 'summary_links'), ('email_outbox', 'user_id', 'summary_emails'),
      ('vendor_members', 'user_id', 'business_memberships'), ('vendors', 'owner_id', 'businesses'),
      ('vendor_contracts', 'accepted_by', 'contracts_accepted'),
      ('shift_bookings', 'driver_id', 'courier_shifts'), ('owner_cars', 'user_id', 'my_cars'), ('ride_owner_cars', 'user_id', 'my_cars_by_trip'), ('own_car_drivers', 'user_id', 'licence_since'), ('business_accounts', 'owner_id', 'my_company'), ('business_contracts', 'signed_by', 'my_company_contracts'), ('business_members', 'user_id', 'company_i_travel_for'), ('cash_dues', 'driver_id', 'cash_commission'), ('driver_drops', 'driver_id', 'trips_not_done'), ('driver_pay_months', 'driver_id', 'minimum_income'), ('passenger_ratings', 'driver_id', 'passenger_ratings_given'), ('vehicle_space', 'driver_id', 'vehicle_space'), ('driver_photos', 'driver_id', 'profile_photo'), ('driver_loyalty', 'driver_id', 'loyalty'), ('driver_tax', 'driver_id', 'tax_withheld'), ('tax_attestations', 'driver_id', 'tax_attestations'), ('owner_files', 'owner_id', 'owner_file'), ('ride_pay_requests', 'requester_id', 'ride_payment_requests'), ('business_trips', 'user_id', 'business_trips'), ('coride_alerts', 'user_id', 'carpool_alerts'), ('driver_cancels', 'driver_id', 'trips_given_back'), ('no_shows', 'user_id', 'missed_or_cancelled_late'), ('visit_bookings', 'user_id', 'guided_visits'), ('visit_cars', 'driver_id', 'visits_driven')
    ) AS t(tbl, col, label)
  LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = src.tbl AND column_name = src.col) THEN
      EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) FROM public.%I t WHERE t.%I = $1',
                     src.tbl, src.col) INTO rows USING v_user;
      result := result || jsonb_build_object(src.label, rows);
    END IF;
  END LOOP;
  -- What a passenger said stays with the team: the driver could recognise them.
  result := jsonb_set(result, '{trips_not_done}', (SELECT coalesce(jsonb_agg(
      CASE WHEN x->>'kind' LIKE 'cancelled%' THEN x - 'asked' - 'reason' ELSE x - 'asked' END), '[]'::jsonb)
    FROM jsonb_array_elements(coalesce(result->'trips_not_done', '[]'::jsonb)) x));
  RETURN result;
END;
$function$;
CREATE OR REPLACE FUNCTION public.forget_course_stops()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE n int; BEGIN
  DELETE FROM ride_votes WHERE created_at < now() - interval '1 year';
  DELETE FROM ride_stops WHERE created_at < now() - make_interval(days => coalesce((SELECT (value ->> 'trip_coordinates_days')::int FROM app_settings WHERE key = 'retention'), 90)); GET DIAGNOSTICS n = ROW_COUNT; RETURN n; END $function$;
DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['color_key(text)', 'plate_key(text)', 'vehicle_look(uuid)', 'vote_fits(ride_requests)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f); EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['trip_vehicle(uuid)', 'my_vehicle_look()', 'set_my_vehicle_color(text)', 'trip_vote_state(uuid)', 'trip_vote(uuid,boolean,boolean,boolean,text)', 'my_ride_votes()', 'admin_ride_votes()', 'deluxe_same_trip(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f); EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f);
  END LOOP;
END $$;
