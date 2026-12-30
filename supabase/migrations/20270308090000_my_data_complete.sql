/* My data: the copy a person downloads now holds everything they gave or earned, and closing an account clears what was left behind. */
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
      ('driver_earnings', 'driver_id', 'driver_earnings'), ('ride_reviews', 'reviewer_id', 'ride_reviews'), ('ride_votes', 'user_id', 'ride_votes'), ('club_memberships', 'user_id', 'mboa_club'), ('birthdays', 'user_id', 'birthday'), ('premium_memberships', 'user_id', 'deluxe'), ('promotion_uses', 'user_id', 'discounts'), ('ride_messages', 'sender_id', 'messages_sent'), ('survey_responses', 'user_id', 'survey_answers'), ('driver_payouts', 'driver_id', 'payouts'), ('driver_plans', 'driver_id', 'driver_plan'), ('driver_savings', 'driver_id', 'savings'), ('driver_vehicle_photos', 'driver_id', 'vehicle_photos'), ('training_progress', 'driver_id', 'training'), ('trip_receipts', 'driver_id', 'receipts_as_driver'), ('tax_statements', 'driver_id', 'tax_statements'), ('ownership_interest', 'driver_id', 'ownership_interest'), ('driver_hourly_rates', 'driver_id', 'my_hourly_rates'), ('accident_reports', 'driver_id', 'accident_reports'), ('passenger_points', 'user_id', 'points'), ('corides', 'owner_id', 'corides'),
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
  -- Notes and links of the team, and keys that open a page, are not a copy to keep in a file.
  result := jsonb_set(result, '{payouts}', (SELECT coalesce(jsonb_agg(x - 'admin_note' - 'processed_by'), '[]') FROM jsonb_array_elements(coalesce(result -> 'payouts', '[]')) x));
  result := jsonb_set(result, '{tax_statements}', (SELECT coalesce(jsonb_agg(x - 'token'), '[]') FROM jsonb_array_elements(coalesce(result -> 'tax_statements', '[]')) x));
  result := jsonb_set(result, '{accident_reports}', (SELECT coalesce(jsonb_agg(x - 'share_token'), '[]') FROM jsonb_array_elements(coalesce(result -> 'accident_reports', '[]')) x));
  result := jsonb_set(result, '{receipts_as_driver}', (SELECT coalesce(jsonb_agg(x - 'passenger_id'), '[]') FROM jsonb_array_elements(coalesce(result -> 'receipts_as_driver', '[]')) x));
  result := jsonb_set(result, '{vehicle_photos}', (SELECT coalesce(jsonb_agg(x - 'ai_notes'), '[]') FROM jsonb_array_elements(coalesce(result -> 'vehicle_photos', '[]')) x));
  RETURN result;
END;
$function$;

CREATE OR REPLACE FUNCTION public.anonymize_user(p_user uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE t text;
BEGIN
  DELETE FROM driver_pay_numbers WHERE driver_id = p_user;
  UPDATE direct_payments SET phone = '0', ref = NULL WHERE driver_id = p_user OR user_id = p_user;
  UPDATE profiles SET full_name = 'Deleted user', phone = '', vehicle_type = NULL, vehicle_plate = NULL,
                      city = NULL, region = NULL, is_online = false
  WHERE id = p_user;

  DELETE FROM driver_photos WHERE driver_id = p_user;
  DELETE FROM driver_loyalty WHERE driver_id = p_user; DELETE FROM passenger_points WHERE user_id = p_user; DELETE FROM birthdays WHERE user_id = p_user;
  -- No more messages on the phone, no open rating link, no words or number left in the answers and the payouts.
  DELETE FROM push_subscriptions WHERE user_id = p_user; DELETE FROM rating_links WHERE user_id = p_user;
  UPDATE survey_responses SET comment = NULL WHERE user_id = p_user; UPDATE driver_payouts SET phone = 'deleted' WHERE driver_id = p_user;
  DELETE FROM bus_runs WHERE driver_id = p_user;
  DELETE FROM bus_drivers WHERE driver_id = p_user;
  DELETE FROM owner_files WHERE owner_id = p_user;
  -- Carpool: people who counted on this person are told, and the names go.
  UPDATE corides SET status = 'cancelled' WHERE owner_id = p_user AND status IN ('open', 'full') AND departure_time > now() AND NOT EXISTS (SELECT 1 FROM coride_bookings b WHERE b.coride_id = corides.id AND b.status = 'confirmed');
  UPDATE corides SET owner_name = 'Deleted user', vehicle_info = '' WHERE owner_id = p_user;
  UPDATE coride_bookings SET passenger_name = 'Deleted user' WHERE passenger_id = p_user;
  DELETE FROM coride_alerts WHERE user_id = p_user; DELETE FROM care_next WHERE user_id = p_user;
  DELETE FROM ride_care c USING ride_requests r WHERE r.id = c.ride_id AND r.user_id = p_user;
  UPDATE driver_cancels SET reason = NULL WHERE driver_id = p_user;
  DELETE FROM ride_pay_requests WHERE requester_id = p_user;
  -- Data with no retention duty: deleted.
  FOREACH t IN ARRAY ARRAY['saved_places', 'user_locations', 'emergency_contacts',
                           'notification_preferences', 'user_languages', 'ride_quotes', 'business_trips', 'owner_cars', 'ride_owner_cars', 'own_car_drivers'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('DELETE FROM public.%I WHERE user_id = $1', t) USING p_user;
    END IF;
  END LOOP;

  -- Records kept for legal / accounting reasons: identity stripped.
  UPDATE ride_requests SET rider_name = NULL, rider_phone = NULL, pickup_note = NULL, pickup_landmark = NULL,
                           pickup_lat = NULL, pickup_lng = NULL, destination_lat = NULL, destination_lng = NULL
  WHERE user_id = p_user;
  UPDATE ride_requests SET driver_name = 'Deleted driver' WHERE driver_id = p_user;
  UPDATE payment_attempts SET phone = 'deleted' WHERE user_id = p_user;
  UPDATE sos_alerts SET user_name = 'Deleted user' WHERE user_id = p_user;
  UPDATE ride_reviews SET reviewer_name = 'Deleted user' WHERE reviewer_id = p_user;
  IF to_regclass('public.driver_applications') IS NOT NULL THEN
    UPDATE driver_applications SET full_name = 'Deleted user', phone = '' WHERE driver_id = p_user;
  END IF;
END;
$function$;

