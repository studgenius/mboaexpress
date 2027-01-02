-- Security tests for the web platform's Supabase schema.
-- Run with tests/supabase/run.sh (applies every migration to a scratch DB).
-- Each check raises 'FAIL: ...' on a regression; the script stops at the first.
\set ON_ERROR_STOP on
SET client_min_messages = warning;

-- Groups 1 to 54 check amounts without the driver tax, the official taxi limit
-- and the date of the transport papers. Group 55 switches all three on.
UPDATE app_settings SET value = value || '{"enabled": false}' WHERE key = 'driver_tax';
UPDATE app_settings SET value = value || '{"transport_from": "2999-01-01"}' WHERE key = 'verification';
UPDATE fare_caps SET revoked_at = now() WHERE authority = 'MINCOMMERCE' AND decided_on = '2024-02-26';

-- Users: C customer (asks for admin at signup!), O another customer,
-- D and D2 drivers, X admin.
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-00000000000c', 'c@test', '{"full_name":"Cathy","role":"admin"}'),
  ('00000000-0000-0000-0000-00000000000f', 'o@test', '{"full_name":"Omar","role":"customer"}'),
  ('00000000-0000-0000-0000-00000000000d', 'd@test', '{"full_name":"Dan","role":"driver"}'),
  ('00000000-0000-0000-0000-0000000000d2', 'd2@test', '{"full_name":"Dee","role":"driver"}'),
  ('00000000-0000-0000-0000-00000000000a', 'x@test', '{"full_name":"Xavier"}');
UPDATE profiles SET role = 'admin' WHERE id = '00000000-0000-0000-0000-00000000000a';

CREATE OR REPLACE FUNCTION public.t_as(uid text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, false);
$$;
CREATE OR REPLACE FUNCTION public.t_fail(msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'FAIL: %', msg; END $$;
GRANT EXECUTE ON FUNCTION public.t_as(text), public.t_fail(text) TO authenticated;
-- Answers no user can ask for any more, for the tests only.
CREATE OR REPLACE FUNCTION public.t_isolated(u uuid) RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$ SELECT public.is_isolated(u) $$;
CREATE OR REPLACE FUNCTION public.t_premium() RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$ SELECT public.is_premium() $$;
CREATE OR REPLACE FUNCTION public.t_vset(k text) RETURNS jsonb LANGUAGE sql SECURITY DEFINER AS $$ SELECT public.verification_setting(k) $$;
GRANT EXECUTE ON FUNCTION public.t_isolated(uuid), public.t_premium(), public.t_vset(text) TO authenticated;
-- Most groups use an administrator without a code; group 78 checks that rule.
INSERT INTO app_settings (key, value) VALUES ('admin_security', '{"require_code": false}') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
-- Test-only peek at a ride's PIN (what the passenger would read out).
CREATE OR REPLACE FUNCTION public.t_pin(rid uuid) RETURNS text LANGUAGE sql SECURITY DEFINER AS $$
  SELECT pin FROM public.ride_pins WHERE ride_id = rid;
$$;
GRANT EXECUTE ON FUNCTION public.t_pin(uuid) TO authenticated;
-- Test-only peek at an errand's delivery code (what the customer would read out).
CREATE OR REPLACE FUNCTION public.t_code(eid uuid) RETURNS text LANGUAGE sql SECURITY DEFINER AS $$
  SELECT code FROM public.errand_codes WHERE errand_id = eid;
$$;
GRANT EXECUTE ON FUNCTION public.t_code(uuid) TO authenticated;
CREATE OR REPLACE FUNCTION public.t_parcel_code(sid uuid) RETURNS text LANGUAGE sql SECURITY DEFINER AS $$
  SELECT code FROM public.parcel_codes WHERE shipment_id = sid;
$$;
GRANT EXECUTE ON FUNCTION public.t_parcel_code(uuid) TO authenticated;

-- Groups 1 to 72 check the rules with their own round numbers (15%, older
-- fares). The real settings are kept aside and put back for group 73.
CREATE TABLE t_real_services AS SELECT * FROM service_config;
CREATE TABLE t_real_settings AS SELECT * FROM app_settings WHERE key IN ('driver_plans', 'loyalty');
-- Motos are allowed or not by the hour: group 74 switches the districts on.
UPDATE moto_zones SET is_active = false;
-- Older groups count wallets without the commission on cash trips (group 75).
UPDATE app_settings SET value = value || '{"enabled": false}' WHERE key = 'cash_commission';
CREATE TABLE t_real_open AS SELECT * FROM country_services WHERE service = 'coride';
UPDATE service_config SET base_fare = 4000, per_km_rate = 350, per_minute_rate = 0, min_fare = 1500, commission_rate = 15 WHERE service_type = 'standard';
UPDATE service_config SET base_fare = 2400, per_km_rate = 200, per_minute_rate = 0, min_fare = 1000, commission_rate = 15 WHERE service_type = 'moto';
UPDATE service_config SET base_fare = 2000, per_km_rate = 150, per_minute_rate = 0, min_fare = 1000 WHERE service_type = 'delivery';
UPDATE app_settings SET value = value || '{"day_price": 2000, "week_price": 10000}' WHERE key = 'driver_plans';
UPDATE app_settings SET value = jsonb_set(value, '{tiers}', '[{"key": "silver", "jobs": 60, "points": 2}, {"key": "gold", "jobs": 150, "points": 4}, {"key": "platinum", "jobs": 300, "points": 6}]') WHERE key = 'loyalty';
UPDATE country_services SET status = 'on' WHERE country_code = 'CM' AND service = 'coride';

\echo '1. signup cannot grant admin'
DO $$ BEGIN
  IF (SELECT role FROM profiles WHERE id = '00000000-0000-0000-0000-00000000000c') <> 'customer' THEN
    PERFORM t_fail('signup metadata role=admin was honoured');
  END IF;
  IF (SELECT role FROM profiles WHERE id = '00000000-0000-0000-0000-00000000000d') <> 'driver' THEN
    PERFORM t_fail('driver signup lost its role');
  END IF;
END $$;

\echo '2. customers cannot edit protected profile fields'
SELECT t_as('00000000-0000-0000-0000-00000000000c');
SET ROLE authenticated;
DO $$ BEGIN
  BEGIN
    UPDATE profiles SET role = 'admin' WHERE id = auth.uid();
    PERFORM t_fail('self-promotion to admin allowed');
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    UPDATE profiles SET wallet_balance = 1000000 WHERE id = auth.uid();
    PERFORM t_fail('self wallet edit allowed');
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    UPDATE profiles SET provider_status = 'active' WHERE id = auth.uid();
    PERFORM t_fail('self provider activation allowed');
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  UPDATE profiles SET full_name = 'Cathy N.', provider_status = 'under_review' WHERE id = auth.uid();
  IF NOT FOUND THEN PERFORM t_fail('normal profile edit blocked'); END IF;
END $$;

\echo '3. top-ups stay pending until the provider confirms'
DO $$ DECLARE r jsonb; BEGIN
  r := wallet_topup(5000, 'MTN MoMo', 'REF-1');
  IF r->>'status' <> 'pending' THEN PERFORM t_fail('top-up credited without payment'); END IF;
  IF (SELECT wallet_balance FROM profiles WHERE id = auth.uid()) <> 0 THEN PERFORM t_fail('balance changed on pending top-up'); END IF;
  BEGIN
    PERFORM wallet_confirm_topup('REF-1');
    PERFORM t_fail('client could confirm its own top-up');
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    INSERT INTO wallet_transactions (user_id, direction, amount) VALUES (auth.uid(), 'credit', 99999);
    PERFORM t_fail('client wrote the ledger directly');
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF (wallet_confirm_topup('REF-1'))->>'changed' <> 'true' THEN PERFORM t_fail('server confirm failed'); END IF;
  IF (wallet_confirm_topup('REF-1'))->>'changed' <> 'false' THEN PERFORM t_fail('top-up credited twice'); END IF;
  IF (SELECT wallet_balance FROM profiles WHERE id = '00000000-0000-0000-0000-00000000000c') <> 5000 THEN
    PERFORM t_fail('confirmed top-up not credited');
  END IF;
END $$;

\echo '4. ride money fields are server-controlled'
SELECT t_as('00000000-0000-0000-0000-00000000000c');
SET ROLE authenticated;
CREATE TEMP TABLE IF NOT EXISTS t_ids (name text PRIMARY KEY, id uuid);
GRANT ALL ON t_ids TO authenticated;
DO $$ DECLARE rid uuid; rec ride_requests%ROWTYPE; BEGIN
  INSERT INTO ride_requests (pickup, destination, fare, payment_method, payment_status, status, driver_id)
  VALUES ('Akwa', 'Bonanjo', 3000, 'Njanga Wallet', 'paid', 'completed', '00000000-0000-0000-0000-00000000000d')
  RETURNING * INTO rec;
  IF rec.payment_status <> 'pending' OR rec.status <> 'searching' OR rec.driver_id IS NOT NULL
     OR rec.user_id <> auth.uid() THEN
    PERFORM t_fail('client insert kept forged status/payment/driver');
  END IF;
  INSERT INTO t_ids VALUES ('ride1', rec.id);
  BEGIN
    UPDATE ride_requests SET payment_status = 'paid' WHERE id = rec.id;
    PERFORM t_fail('customer marked own ride paid');
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    UPDATE ride_requests SET fare = 1 WHERE id = rec.id;
    PERFORM t_fail('customer changed fare');
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM wallet_pay(1, 'cheap', rec.id);
    PERFORM t_fail('wallet_pay accepted wrong amount');
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'AMOUNT_MISMATCH%' THEN RAISE; END IF;
  END;
  PERFORM wallet_pay(3000, 'Ride', rec.id);
  IF (SELECT payment_status FROM ride_requests WHERE id = rec.id) <> 'paid' THEN PERFORM t_fail('wallet_pay did not mark paid'); END IF;
  IF (SELECT wallet_balance FROM profiles WHERE id = auth.uid()) <> 2000 THEN PERFORM t_fail('wallet not debited'); END IF;
  BEGIN
    PERFORM wallet_pay(3000, 'Ride', rec.id);
    PERFORM t_fail('ride paid twice');
  EXCEPTION WHEN raise_exception THEN NULL; END;
END $$;

\echo '5. ride visibility and driver claims'
SELECT t_as('00000000-0000-0000-0000-00000000000f');
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM ride_requests) THEN PERFORM t_fail('customer sees another customer''s ride'); END IF;
  BEGIN
    PERFORM wallet_pay(3000, 'x', (SELECT id FROM t_ids WHERE name = 'ride1'));
    PERFORM t_fail('paid for someone else''s ride');
  EXCEPTION WHEN raise_exception THEN NULL; END;
END $$;
RESET ROLE;
-- Drivers must be approved and have a registered vehicle to see open rides.
UPDATE profiles SET provider_status = 'active', vehicle_type = 'Car'
WHERE id IN ('00000000-0000-0000-0000-00000000000d', '00000000-0000-0000-0000-0000000000d2');
-- A second, unpaid open ride for the claim test.
INSERT INTO ride_requests (pickup, destination, vehicle_type, fare, user_id) VALUES ('Bastos', 'Mvog-Mbi', 'Car', 2500, '00000000-0000-0000-0000-00000000000c')
  RETURNING id AS ride2 \gset
INSERT INTO t_ids VALUES ('ride2', :'ride2');
SELECT t_as('00000000-0000-0000-0000-00000000000d');
SET ROLE authenticated;
DO $$ DECLARE rid uuid := (SELECT id FROM t_ids WHERE name = 'ride2'); BEGIN
  IF NOT EXISTS (SELECT 1 FROM ride_requests WHERE id = rid) THEN PERFORM t_fail('driver cannot see open ride'); END IF;
  BEGIN
    UPDATE ride_requests SET driver_id = '00000000-0000-0000-0000-0000000000d2' WHERE id = rid;
    PERFORM t_fail('driver assigned someone else');
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  UPDATE ride_requests SET driver_id = auth.uid(), driver_name = 'Dan', status = 'accepted' WHERE id = rid;
  IF NOT FOUND THEN PERFORM t_fail('driver could not accept an open ride'); END IF;
END $$;
SELECT t_as('00000000-0000-0000-0000-0000000000d2');
DO $$ DECLARE rid uuid := (SELECT id FROM t_ids WHERE name = 'ride2'); BEGIN
  UPDATE ride_requests SET driver_id = auth.uid(), status = 'accepted' WHERE id = rid;
  IF FOUND THEN PERFORM t_fail('second driver stole an accepted ride'); END IF;
END $$;
SELECT t_as('00000000-0000-0000-0000-00000000000d');
DO $$ DECLARE rid uuid := (SELECT id FROM t_ids WHERE name = 'ride2'); BEGIN
  PERFORM driver_arrived(rid);
  IF NOT (start_trip_with_pin(rid, t_pin(rid)) ->> 'ok')::boolean THEN PERFORM t_fail('driver could not start with the right PIN'); END IF;
  UPDATE ride_requests SET status = 'completed' WHERE id = rid;
  IF NOT FOUND THEN PERFORM t_fail('assigned driver could not complete'); END IF;
END $$;

\echo '6. cancel refunds wallet rides; passengers can only cancel'
SELECT t_as('00000000-0000-0000-0000-00000000000c');
DO $$ DECLARE rid uuid := (SELECT id FROM t_ids WHERE name = 'ride1'); BEGIN
  BEGIN
    UPDATE ride_requests SET status = 'completed' WHERE id = rid;
    PERFORM t_fail('passenger completed own ride');
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM cancel_ride(rid, 'changed my mind');
  IF (SELECT status FROM ride_requests WHERE id = rid) <> 'cancelled' THEN PERFORM t_fail('cancel failed'); END IF;
  IF (SELECT wallet_balance FROM profiles WHERE id = auth.uid()) <> 5000 THEN PERFORM t_fail('wallet ride not refunded'); END IF;
END $$;

\echo '7. quotes: server-priced, single use, wallet checked atomically'
DO $$ DECLARE q record; rid uuid; n_before int; BEGIN
  SELECT * INTO q FROM quote_trip('CM', 4.0511, 9.7043, 4.0300, 9.6950, 1) WHERE service_type = 'standard';
  IF q.total IS NULL OR q.total < 1500 THEN PERFORM t_fail('standard quote missing or below minimum'); END IF;
  rid := book_ride_from_quote(q.quote_id, 'Akwa', 'Bonapriso', 'Cash');
  IF (SELECT fare FROM ride_requests WHERE id = rid) <> q.total THEN PERFORM t_fail('booked fare differs from quote'); END IF;
  BEGIN
    PERFORM book_ride_from_quote(q.quote_id, 'Akwa', 'Bonapriso', 'Cash');
    PERFORM t_fail('quote reused');
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'QUOTE_ALREADY_USED%' THEN RAISE; END IF;
  END;
  SELECT * INTO q FROM quote_trip('CM', 4.0511, 9.7043, 3.8480, 11.5021, 1) WHERE service_type = 'intercity';
  SELECT count(*) INTO n_before FROM ride_requests;
  BEGIN
    PERFORM book_ride_from_quote(q.quote_id, 'Douala', 'Yaoundé', 'Njanga Wallet');
    PERFORM t_fail('wallet booking without funds');
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'INSUFFICIENT_WALLET_BALANCE%' THEN RAISE; END IF;
  END;
  IF (SELECT count(*) FROM ride_requests) <> n_before THEN PERFORM t_fail('failed wallet booking left a ride behind'); END IF;
END $$;

\echo '8. SOS alerts are private'
DO $$ BEGIN
  INSERT INTO sos_alerts (user_id, user_name, latitude, longitude) VALUES (auth.uid(), 'Cathy', 4.05, 9.70);
END $$;
SELECT t_as('00000000-0000-0000-0000-00000000000f');
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM sos_alerts) THEN PERFORM t_fail('other user sees SOS location'); END IF;
END $$;
SELECT t_as('00000000-0000-0000-0000-00000000000a');
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM sos_alerts) THEN PERFORM t_fail('admin cannot see SOS'); END IF;
END $$;

\echo '9. reviews: only the passenger, deletable only by them or admins'
SELECT t_as('00000000-0000-0000-0000-00000000000f');
DO $$ DECLARE rid uuid := (SELECT id FROM t_ids WHERE name = 'ride2'); BEGIN
  BEGIN
    INSERT INTO ride_reviews (ride_id, driver_name, reviewer_name, rating) VALUES (rid, 'Dan', 'fake', 1);
    PERFORM t_fail('stranger reviewed a ride');
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT t_as('00000000-0000-0000-0000-00000000000c');
DO $$ DECLARE rid uuid := (SELECT id FROM t_ids WHERE name = 'ride2'); BEGIN
  INSERT INTO ride_reviews (ride_id, driver_name, reviewer_name, rating) VALUES (rid, 'Dan', 'Cathy', 5);
END $$;
SELECT t_as('00000000-0000-0000-0000-00000000000f');
DO $$ BEGIN
  DELETE FROM ride_reviews;
  IF FOUND THEN PERFORM t_fail('stranger deleted a review'); END IF;
END $$;

\echo '10. admins can still manage users'
SELECT t_as('00000000-0000-0000-0000-00000000000a');
DO $$ BEGIN
  UPDATE profiles SET role = 'driver', provider_status = 'active' WHERE id = '00000000-0000-0000-0000-00000000000f';
  IF NOT FOUND THEN PERFORM t_fail('admin could not update a profile'); END IF;
END $$;
RESET ROLE;


\echo '11. unified pricing: distance comes from coordinates, not the client'
SELECT t_as('00000000-0000-0000-0000-00000000000c');
SET ROLE authenticated;
DO $$ DECLARE q record; n int; BEGIN
  -- Akwa -> Bonanjo (Douala), about 2 km straight line.
  SELECT * INTO q FROM quote_trip('CM', 4.0511, 9.7043, 4.0429, 9.6895, 1) WHERE service_type = 'standard';
  IF q.total IS NULL THEN PERFORM t_fail('quote_trip returned no standard quote'); END IF;
  IF q.distance_km < 2 OR q.distance_km > 3.5 THEN PERFORM t_fail('quote_trip distance off: ' || q.distance_km); END IF;
  IF q.is_intercity THEN PERFORM t_fail('city trip flagged intercity'); END IF;
  -- Douala -> Yaoundé is intercity and offers the intercity service.
  SELECT count(*) INTO n FROM quote_trip('CM', 4.0511, 9.7043, 3.8480, 11.5021, 1) WHERE service_type = 'intercity';
  IF n <> 1 THEN PERFORM t_fail('intercity trip has no intercity quote'); END IF;
  BEGIN
    PERFORM * FROM quote_rides('CM', 0.5, 1, 1, false);
    PERFORM t_fail('client could still choose its own distance');
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM * FROM quote_trip('CM', 4.05, 9.70, 4.05, 9.70, 1);
    PERFORM t_fail('zero-length trip quoted');
  EXCEPTION WHEN raise_exception THEN NULL; END;
END $$;
RESET ROLE;


\echo '12. mobile money: settled only by the server, once, for the right amount'
SELECT t_as('00000000-0000-0000-0000-00000000000c');
SET ROLE authenticated;
DO $$ DECLARE r jsonb; bal int; BEGIN
  bal := (SELECT wallet_balance FROM profiles WHERE id = auth.uid());
  r := start_payment('wallet_topup', 'mtn', '6 70 00 00 00', 3000);
  IF r->>'phone' <> '237670000000' OR (r->>'demo')::boolean THEN PERFORM t_fail('start_payment normalisation/demo wrong'); END IF;
  IF (SELECT wallet_balance FROM profiles WHERE id = auth.uid()) <> bal THEN PERFORM t_fail('balance changed before payment'); END IF;
  INSERT INTO t_ids VALUES ('pay1', NULL) ON CONFLICT DO NOTHING;
  UPDATE t_ids SET name = 'pay1:' || (r->>'reference') WHERE name = 'pay1';
  BEGIN
    PERFORM start_payment('wallet_topup', 'mtn', '12345', 3000);
    PERFORM t_fail('invalid phone accepted');
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'INVALID_PHONE%' THEN RAISE; END IF; END;
  BEGIN
    PERFORM settle_payment(r->>'reference', true, 3000, NULL);
    PERFORM t_fail('client settled its own payment');
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    UPDATE payment_attempts SET status = 'success';
    IF FOUND THEN PERFORM t_fail('client wrote payment_attempts'); END IF;
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT t_as('00000000-0000-0000-0000-00000000000f');
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM payment_attempts) THEN PERFORM t_fail('other user sees payment attempts'); END IF;
END $$;
RESET ROLE;
DO $$ DECLARE ref text := (SELECT substr(name, 6) FROM t_ids WHERE name LIKE 'pay1:%'); bal int;
  c uuid := '00000000-0000-0000-0000-00000000000c'; r jsonb; ref2 text; rid uuid; q record; BEGIN
  bal := (SELECT wallet_balance FROM profiles WHERE id = c);
  PERFORM payment_attempt_set_provider(ref, 'campay', 'cp-1', '{}');
  IF (settle_payment(ref, true, 3000, NULL))->>'changed' <> 'true' THEN PERFORM t_fail('settle failed'); END IF;
  IF (settle_payment(ref, true, 3000, NULL))->>'changed' <> 'false' THEN PERFORM t_fail('settled twice'); END IF;
  IF (SELECT wallet_balance FROM profiles WHERE id = c) <> bal + 3000 THEN PERFORM t_fail('top-up not credited exactly once'); END IF;

  -- Provider reports a different amount: no credit.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, false);
  r := start_payment('wallet_topup', 'orange', '699999999', 2000);
  ref2 := r->>'reference';
  PERFORM settle_payment(ref2, true, 100, NULL);
  IF (SELECT status FROM payment_attempts WHERE reference = ref2) <> 'failed' THEN PERFORM t_fail('amount mismatch accepted'); END IF;
  IF (SELECT wallet_balance FROM profiles WHERE id = c) <> bal + 3000 THEN PERFORM t_fail('mismatched amount credited'); END IF;
  IF (SELECT status FROM wallet_transactions WHERE reference = ref2) <> 'failed' THEN PERFORM t_fail('ledger not marked failed'); END IF;

  -- Pay a ride by mobile money.
  SELECT * INTO q FROM quote_trip('CM', 4.0511, 9.7043, 4.0300, 9.6950, 1) WHERE service_type = 'standard';
  rid := book_ride_from_quote(q.quote_id, 'Akwa', 'Bonapriso', 'MTN MoMo');
  r := start_payment('ride', 'mtn', '670000000', NULL, rid);
  IF (r->>'amount')::int <> q.total THEN PERFORM t_fail('ride payment amount not the fare'); END IF;
  PERFORM settle_payment(r->>'reference', true, q.total, NULL);
  IF (SELECT payment_status FROM ride_requests WHERE id = rid) <> 'paid' THEN PERFORM t_fail('ride not marked paid'); END IF;
  BEGIN
    PERFORM start_payment('ride', 'mtn', '670000000', NULL, rid);
    PERFORM t_fail('paid ride charged again');
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'RIDE_NOT_PAYABLE%' THEN RAISE; END IF; END;
END $$;


\echo '13. privacy: consent log, export, deletion keeps records but removes identity, retention'
SELECT t_as('00000000-0000-0000-0000-00000000000c');
SET ROLE authenticated;
DO $$ DECLARE e jsonb; r jsonb; BEGIN
  PERFORM record_consent('location', 'v1', true);
  PERFORM record_consent('marketing', 'v1', false);
  e := export_my_data();
  IF e->'profiles'->0->>'full_name' IS NULL THEN PERFORM t_fail('export missing profile'); END IF;
  IF jsonb_array_length(e->'ride_requests') < 1 THEN PERFORM t_fail('export missing rides'); END IF;
  IF jsonb_array_length(e->'consents') <> 2 THEN PERFORM t_fail('export missing consents'); END IF;
  r := request_account_deletion();
  IF r->>'request_id' IS NULL THEN PERFORM t_fail('deletion request not recorded'); END IF;
  BEGIN
    PERFORM process_due_deletions('0 seconds');
    PERFORM t_fail('client ran deletions');
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM purge_expired_personal_data();
    PERFORM t_fail('client ran purge');
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT t_as('00000000-0000-0000-0000-00000000000f');
DO $$ BEGIN
  IF (export_my_data()->'profiles'->0->>'id') <> '00000000-0000-0000-0000-00000000000f' THEN PERFORM t_fail('export leaked another user'); END IF;
  IF jsonb_array_length(export_my_data()->'consents') <> 0 THEN PERFORM t_fail('export shows others'' consents'); END IF;
END $$;
RESET ROLE;
DO $$ DECLARE c uuid := '00000000-0000-0000-0000-00000000000c'; rides_before int; BEGIN
  rides_before := (SELECT count(*) FROM ride_requests WHERE user_id = c);
  -- Not yet due (7-day cooling-off): nothing happens.
  IF process_due_deletions() <> 0 THEN PERFORM t_fail('deletion ran before the cooling-off period'); END IF;
  IF process_due_deletions('0 seconds') <> 1 THEN PERFORM t_fail('due deletion not processed'); END IF;
  IF (SELECT full_name FROM profiles WHERE id = c) <> 'Deleted user' THEN PERFORM t_fail('profile not anonymised'); END IF;
  IF (SELECT phone FROM profiles WHERE id = c) <> '' THEN PERFORM t_fail('phone kept'); END IF;
  IF EXISTS (SELECT 1 FROM payment_attempts WHERE user_id = c AND phone <> 'deleted') THEN PERFORM t_fail('payment phone kept'); END IF;
  IF (SELECT count(*) FROM ride_requests WHERE user_id = c) <> rides_before THEN PERFORM t_fail('ride records were deleted'); END IF;
  IF EXISTS (SELECT 1 FROM ride_requests WHERE user_id = c AND pickup_lat IS NOT NULL) THEN PERFORM t_fail('trip coordinates kept'); END IF;

  -- Retention: an old location goes, a fresh one stays.
  INSERT INTO user_locations (user_id, latitude, longitude, updated_at) VALUES
    ('00000000-0000-0000-0000-00000000000f', 4.05, 9.70, now() - interval '40 days')
  ON CONFLICT (user_id) DO UPDATE SET updated_at = EXCLUDED.updated_at;
  INSERT INTO user_locations (user_id, latitude, longitude, updated_at) VALUES
    ('00000000-0000-0000-0000-00000000000d', 4.05, 9.70, now())
  ON CONFLICT (user_id) DO UPDATE SET updated_at = EXCLUDED.updated_at;
  PERFORM purge_expired_personal_data();
  IF EXISTS (SELECT 1 FROM user_locations WHERE user_id = '00000000-0000-0000-0000-00000000000f') THEN PERFORM t_fail('expired location kept'); END IF;
  IF NOT EXISTS (SELECT 1 FROM user_locations WHERE user_id = '00000000-0000-0000-0000-00000000000d') THEN PERFORM t_fail('fresh location purged'); END IF;
END $$;


\echo '14. sign-up records terms consent and still refuses admin'
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000000e1', 'e@test', '{"full_name":"Eve","role":"admin","accepted_terms_version":"2026-12"}');
DO $$ BEGIN
  IF (SELECT role FROM profiles WHERE id = '00000000-0000-0000-0000-0000000000e1') <> 'customer' THEN PERFORM t_fail('admin granted at sign-up'); END IF;
  IF (SELECT count(*) FROM consents WHERE user_id = '00000000-0000-0000-0000-0000000000e1' AND granted) <> 2 THEN PERFORM t_fail('sign-up consent not recorded'); END IF;
END $$;


\echo '15. dispatch: vehicle matching, approval, luggage, earnings, profile privacy'
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'moto@test', '{"full_name":"Moto Mo","role":"driver"}'),
  ('00000000-0000-0000-0000-0000000000a2', 'novehicle@test', '{"full_name":"No Vehicle","role":"driver"}'),
  ('00000000-0000-0000-0000-0000000000a3', 'pending@test', '{"full_name":"Pending Pat","role":"driver"}'),
  ('00000000-0000-0000-0000-0000000000a4', 'rider@test', '{"full_name":"Rider Ray","phone":"+237690009999"}');
UPDATE profiles SET provider_status = 'active', vehicle_type = 'Moto' WHERE id = '00000000-0000-0000-0000-0000000000a1';
UPDATE profiles SET provider_status = 'active', vehicle_type = NULL WHERE id = '00000000-0000-0000-0000-0000000000a2';
UPDATE profiles SET provider_status = 'under_review', vehicle_type = 'Car' WHERE id = '00000000-0000-0000-0000-0000000000a3';
DO $$ BEGIN
  INSERT INTO ride_requests (pickup, destination, vehicle_type, service_type, fare, user_id, passenger_count)
  VALUES ('Akwa', 'Deido', 'Moto', 'moto', 1500, '00000000-0000-0000-0000-0000000000a4', 1),
         ('Akwa', 'Bonapriso', 'Car', 'standard', 3000, '00000000-0000-0000-0000-0000000000a4', 2);
  BEGIN
    INSERT INTO ride_requests (pickup, destination, vehicle_type, service_type, fare, user_id, luggage_count)
    VALUES ('Airport', 'Akwa', 'Moto', 'airport', 8000, '00000000-0000-0000-0000-0000000000a4', 2);
    PERFORM t_fail('moto airport ride with luggage accepted');
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'MOTO_NOT_ALLOWED_WITH_LUGGAGE%' THEN RAISE; END IF; END;
  BEGIN
    INSERT INTO ride_requests (pickup, destination, vehicle_type, service_type, fare, user_id, passenger_count)
    VALUES ('Akwa', 'Deido', 'Moto', 'moto', 1500, '00000000-0000-0000-0000-0000000000a4', 2);
    PERFORM t_fail('moto with two passengers accepted');
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'MOTO_ONE_PASSENGER%' THEN RAISE; END IF; END;
  -- Airport car with luggage is fine.
  INSERT INTO ride_requests (pickup, destination, vehicle_type, service_type, fare, user_id, luggage_count)
  VALUES ('Airport', 'Akwa', 'Car', 'airport', 8000, '00000000-0000-0000-0000-0000000000a4', 2);
END $$;

SELECT t_as('00000000-0000-0000-0000-0000000000a1');  -- moto driver
SET ROLE authenticated;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM ride_requests WHERE service_type = 'moto' AND user_id = '00000000-0000-0000-0000-0000000000a4') THEN PERFORM t_fail('moto driver cannot see moto request'); END IF;
  IF EXISTS (SELECT 1 FROM ride_requests WHERE service_type IN ('standard', 'airport') AND user_id = '00000000-0000-0000-0000-0000000000a4') THEN PERFORM t_fail('moto driver sees car requests'); END IF;
  UPDATE ride_requests SET driver_id = auth.uid(), status = 'accepted'
  WHERE user_id = '00000000-0000-0000-0000-0000000000a4' AND service_type = 'standard';
  IF FOUND THEN PERFORM t_fail('moto driver claimed a car ride'); END IF;
END $$;
SELECT t_as('00000000-0000-0000-0000-00000000000d');  -- car driver (Dan)
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM ride_requests WHERE service_type = 'moto' AND user_id = '00000000-0000-0000-0000-0000000000a4') THEN PERFORM t_fail('car driver sees moto request'); END IF;
  IF NOT EXISTS (SELECT 1 FROM ride_requests WHERE service_type = 'standard' AND user_id = '00000000-0000-0000-0000-0000000000a4') THEN PERFORM t_fail('car driver cannot see car request'); END IF;
END $$;
SELECT t_as('00000000-0000-0000-0000-0000000000a2');  -- no vehicle registered
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM ride_requests WHERE user_id = '00000000-0000-0000-0000-0000000000a4') THEN PERFORM t_fail('driver without vehicle sees requests'); END IF;
END $$;
SELECT t_as('00000000-0000-0000-0000-0000000000a3');  -- not approved
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM ride_requests WHERE user_id = '00000000-0000-0000-0000-0000000000a4') THEN PERFORM t_fail('unapproved driver sees requests'); END IF;
END $$;

-- Earnings: no client writes; written once on completion, net of commission.
SELECT t_as('00000000-0000-0000-0000-00000000000d');
DO $$ DECLARE rid uuid; BEGIN
  BEGIN
    INSERT INTO driver_earnings (driver_id, amount) VALUES (auth.uid(), 999999);
    PERFORM t_fail('driver invented earnings');
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  SELECT id INTO rid FROM ride_requests WHERE user_id = '00000000-0000-0000-0000-0000000000a4' AND service_type = 'standard';
  UPDATE ride_requests SET driver_id = auth.uid(), driver_name = 'Dan', status = 'accepted' WHERE id = rid;
  IF NOT FOUND THEN PERFORM t_fail('car driver could not claim car ride'); END IF;
  -- Dan now sees the rider's profile (trip partner); the moto driver does not.
  IF NOT EXISTS (SELECT 1 FROM profiles WHERE id = '00000000-0000-0000-0000-0000000000a4') THEN PERFORM t_fail('trip partner profile hidden'); END IF;
  PERFORM driver_arrived(rid);
  PERFORM start_trip_with_pin(rid, t_pin(rid));
  UPDATE ride_requests SET status = 'completed' WHERE id = rid;
  IF (SELECT count(*) FROM driver_earnings WHERE ride_id = rid) <> 1 THEN PERFORM t_fail('earning not recorded once'); END IF;
  IF (SELECT amount FROM driver_earnings WHERE ride_id = rid) <> 2550 THEN PERFORM t_fail('earning not net of 15% commission'); END IF;
END $$;
SELECT t_as('00000000-0000-0000-0000-0000000000a1');
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM profiles WHERE id = '00000000-0000-0000-0000-0000000000a4') THEN PERFORM t_fail('stranger can read another profile (phone)'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public_driver_profiles WHERE id = '00000000-0000-0000-0000-00000000000d') THEN PERFORM t_fail('public driver list missing approved driver'); END IF;
  IF EXISTS (SELECT 1 FROM public_driver_profiles WHERE id = '00000000-0000-0000-0000-0000000000a3') THEN PERFORM t_fail('public driver list shows unapproved driver'); END IF;
END $$;
SELECT t_as('00000000-0000-0000-0000-0000000000a4');  -- rider cannot complete own ride
DO $$ BEGIN
  BEGIN
    UPDATE ride_requests SET status = 'completed' WHERE user_id = auth.uid() AND service_type = 'moto';
    PERFORM t_fail('rider completed a ride');
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

\echo '16. security center: detectors, masking, tamper-proof log, isolation, scan and report'
RESET ROLE;
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000000f1', 'eve@test', '{"full_name":"Eve"}'),
  ('00000000-0000-0000-0000-0000000000f2', 'fay@test', '{"full_name":"Fay"}'),
  ('00000000-0000-0000-0000-0000000000f3', 'gus@test', '{"full_name":"Gus"}');
DO $$ DECLARE rid uuid; body text; i int; BEGIN
  -- Booking burst: six bookings in a row -> one deduplicated event.
  FOR i IN 1..7 LOOP
    INSERT INTO ride_requests (pickup, destination, vehicle_type, service_type, fare, user_id)
    VALUES ('Akwa', 'Bonapriso', 'Car', 'standard', 2000, '00000000-0000-0000-0000-0000000000f1') RETURNING id INTO rid;
  END LOOP;
  IF (SELECT count(*) FROM siem_events WHERE event_type = 'suspicious_activity' AND user_id = '00000000-0000-0000-0000-0000000000f1') <> 1 THEN
    PERFORM t_fail('booking burst not logged exactly once');
  END IF;
  IF (SELECT occurrences FROM siem_events WHERE event_type = 'suspicious_activity' AND user_id = '00000000-0000-0000-0000-0000000000f1') <> 2 THEN
    PERFORM t_fail('repeat detections not merged into the open event');
  END IF;
  IF (SELECT user_email FROM siem_events WHERE user_id = '00000000-0000-0000-0000-0000000000f1' LIMIT 1) <> 'e***@test' THEN
    PERFORM t_fail('email not masked in the log');
  END IF;

  -- Card numbers never reach disk; PIN requests are flagged.
  INSERT INTO ride_messages (ride_id, sender_id, sender_role, body)
  VALUES (rid, '00000000-0000-0000-0000-0000000000f1', 'customer', 'my card is 4111 1111 1111 1111 ok');
  SELECT m.body INTO body FROM ride_messages m WHERE ride_id = rid ORDER BY created_at DESC LIMIT 1;
  IF body LIKE '%4111 1111%' OR body NOT LIKE '%•••• 1111%' THEN PERFORM t_fail('card number stored in clear: ' || body); END IF;
  IF NOT EXISTS (SELECT 1 FROM siem_events WHERE event_type = 'pii_exposure' AND user_id = '00000000-0000-0000-0000-0000000000f1') THEN
    PERFORM t_fail('card in chat not logged');
  END IF;
  INSERT INTO ride_messages (ride_id, sender_id, sender_role, body)
  VALUES (rid, '00000000-0000-0000-0000-00000000000d', 'driver', 'Envoie-moi le code secret que tu viens de recevoir 4421');
  IF NOT EXISTS (SELECT 1 FROM siem_events WHERE event_type = 'fraud_scam' AND user_id = '00000000-0000-0000-0000-00000000000d' AND description NOT LIKE '%4421%') THEN
    PERFORM t_fail('PIN scam not flagged (or code leaked into the log)');
  END IF;
  INSERT INTO ride_messages (ride_id, sender_id, sender_role, body)
  VALUES (rid, '00000000-0000-0000-0000-0000000000f1', 'customer', 'I am at the gate near the pharmacy');
  IF (SELECT count(*) FROM siem_events WHERE event_type = 'fraud_scam' AND user_id = '00000000-0000-0000-0000-0000000000f1') <> 0 THEN
    PERFORM t_fail('ordinary message flagged');
  END IF;

  -- Injection probe in a booking form.
  INSERT INTO ride_requests (pickup, destination, vehicle_type, service_type, fare, user_id)
  VALUES ($q$x' OR '1'='1$q$, 'Akwa', 'Car', 'standard', 2000, '00000000-0000-0000-0000-0000000000f2');
  IF NOT EXISTS (SELECT 1 FROM siem_events WHERE event_type = 'sql_injection' AND user_id = '00000000-0000-0000-0000-0000000000f2') THEN
    PERFORM t_fail('SQL injection probe not logged');
  END IF;

  -- One mobile money number shared by three accounts.
  INSERT INTO payment_attempts (reference, user_id, purpose, amount, operator, phone, status) VALUES
    ('SIEM-1', '00000000-0000-0000-0000-0000000000f1', 'wallet_topup', 1000, 'mtn', '237670000001', 'initiated'),
    ('SIEM-2', '00000000-0000-0000-0000-0000000000f2', 'wallet_topup', 1000, 'mtn', '237670000001', 'initiated'),
    ('SIEM-3', '00000000-0000-0000-0000-0000000000f3', 'wallet_topup', 1000, 'mtn', '237670000001', 'initiated');
  IF NOT EXISTS (SELECT 1 FROM siem_events WHERE event_type = 'fraud_scam' AND description LIKE '%••••0001%3 different accounts%') THEN
    PERFORM t_fail('shared mobile money number not flagged with a masked number');
  END IF;
END $$;

-- Ordinary users see nothing and cannot run admin functions.
SELECT t_as('00000000-0000-0000-0000-0000000000f1');
SET ROLE authenticated;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM siem_events) THEN PERFORM t_fail('customer can read the security log'); END IF;
  BEGIN PERFORM security_report(7); PERFORM t_fail('customer read the security report'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM run_security_scan(); PERFORM t_fail('customer ran a scan'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM isolate_user('00000000-0000-0000-0000-0000000000f2', 'x'); PERFORM t_fail('customer isolated someone'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;

-- Admin: log is read-only except status; scan, report, isolation.
SELECT t_as('00000000-0000-0000-0000-00000000000a');
DO $$ DECLARE eid uuid; r jsonb; iso uuid; BEGIN
  BEGIN
    INSERT INTO siem_events (event_type, severity, description) VALUES ('ai_anomaly', 'low', 'fake');
    PERFORM t_fail('admin inserted a fake event');
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  SELECT id INTO eid FROM siem_events WHERE event_type = 'sql_injection' LIMIT 1;
  UPDATE siem_events SET status = 'resolved', description = 'nothing happened', severity = 'low' WHERE id = eid;
  IF (SELECT description FROM siem_events WHERE id = eid) = 'nothing happened' THEN PERFORM t_fail('admin rewrote an event'); END IF;
  IF (SELECT status FROM siem_events WHERE id = eid) <> 'resolved' THEN PERFORM t_fail('admin could not resolve an event'); END IF;
  IF (SELECT resolved_by FROM siem_events WHERE id = eid) <> auth.uid() THEN PERFORM t_fail('resolver not recorded'); END IF;
  BEGIN DELETE FROM siem_events WHERE id = eid; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF NOT EXISTS (SELECT 1 FROM siem_events WHERE id = eid) THEN PERFORM t_fail('admin deleted an event'); END IF;

  r := run_security_scan();
  IF (r ->> 'score') IS NULL THEN PERFORM t_fail('scan returned no score'); END IF;
  IF NOT EXISTS (SELECT 1 FROM security_scans WHERE id = (r ->> 'scan_id')::uuid) THEN PERFORM t_fail('scan not recorded'); END IF;
  r := security_report(7);
  IF (r -> 'events' ->> 'open')::int < 3 OR jsonb_array_length(r -> 'riskiest_accounts') = 0 THEN PERFORM t_fail('report incomplete: ' || r::text); END IF;
  IF r::text LIKE '%eve@test%' OR r::text LIKE '%237670000001%' THEN PERFORM t_fail('report leaks personal data'); END IF;

  BEGIN PERFORM isolate_user(auth.uid(), 'x'); PERFORM t_fail('admin isolated self'); EXCEPTION WHEN OTHERS THEN NULL; END;
  iso := isolate_user('00000000-0000-0000-0000-0000000000f1', 'Booking burst and card sharing', 'high');
  IF NOT t_isolated('00000000-0000-0000-0000-0000000000f1') THEN PERFORM t_fail('isolation not recorded'); END IF;
  PERFORM set_config('t.iso', iso::text, false);
END $$;

SELECT t_as('00000000-0000-0000-0000-0000000000f1');
DO $$ BEGIN
  BEGIN
    INSERT INTO ride_requests (pickup, destination, vehicle_type, service_type, fare, user_id)
    VALUES ('Akwa', 'Deido', 'Car', 'standard', 2000, auth.uid());
    PERFORM t_fail('isolated account booked a ride');
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;

SELECT t_as('00000000-0000-0000-0000-00000000000a');
DO $$ BEGIN PERFORM release_user(current_setting('t.iso')::uuid); END $$;
SELECT t_as('00000000-0000-0000-0000-0000000000f1');
DO $$ BEGIN
  INSERT INTO ride_requests (pickup, destination, vehicle_type, service_type, fare, user_id)
  VALUES ('Akwa', 'Deido', 'Car', 'standard', 2000, auth.uid());
END $$;
RESET ROLE;

\echo '17. live map: approximate nearby vehicles, exact position only for your own trip'
RESET ROLE;
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000000c1', 'carl@test', '{"full_name":"Carl"}'),
  ('00000000-0000-0000-0000-0000000000c2', 'mona@test', '{"full_name":"Mona"}'),
  ('00000000-0000-0000-0000-0000000000c3', 'rita@test', '{"full_name":"Rita"}'),
  ('00000000-0000-0000-0000-0000000000c4', 'otto@test', '{"full_name":"Otto"}');
UPDATE profiles SET role = 'driver', provider_status = 'active', is_online = true, vehicle_type = 'Car' WHERE id = '00000000-0000-0000-0000-0000000000c1';
UPDATE profiles SET role = 'driver', provider_status = 'active', is_online = true, vehicle_type = 'Moto' WHERE id = '00000000-0000-0000-0000-0000000000c2';
INSERT INTO user_locations (user_id, latitude, longitude, heading) VALUES
  ('00000000-0000-0000-0000-0000000000c1', 4.05123, 9.70456, 90),
  ('00000000-0000-0000-0000-0000000000c2', 4.06001, 9.71002, 180),
  ('00000000-0000-0000-0000-0000000000c3', 4.05200, 9.70500, 0);   -- a customer, never shown
INSERT INTO ride_requests (id, pickup, destination, vehicle_type, service_type, fare, user_id, driver_id, status)
VALUES ('00000000-0000-0000-0000-0000000000cc', 'Akwa', 'Bonapriso', 'Car', 'standard', 2000,
        '00000000-0000-0000-0000-0000000000c3', NULL, 'searching');

SELECT t_as('00000000-0000-0000-0000-0000000000c4');
SET ROLE authenticated;
DO $$ DECLARE n int; r record; BEGIN
  SELECT count(*) INTO n FROM nearby_drivers(4.0511, 9.7043);
  IF n <> 2 THEN PERFORM t_fail('expected 2 nearby drivers, got ' || n); END IF;
  FOR r IN SELECT * FROM nearby_drivers(4.0511, 9.7043) LOOP
    IF r.lat::text ~ '\.\d{4,}' OR r.lng::text ~ '\.\d{4,}' THEN PERFORM t_fail('nearby position is not approximate: ' || r.lat || ',' || r.lng); END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM nearby_drivers(4.0511, 9.7043) WHERE kind = 'moto') THEN PERFORM t_fail('moto not shown'); END IF;
  IF EXISTS (SELECT 1 FROM nearby_drivers(3.8480, 11.5021)) THEN PERFORM t_fail('Douala drivers shown in Yaoundé'); END IF;
  IF EXISTS (SELECT 1 FROM assigned_driver_location('00000000-0000-0000-0000-0000000000cc')) THEN PERFORM t_fail('stranger saw a trip position'); END IF;
END $$;

-- Carl accepts Rita's ride: he leaves the nearby list, Rita sees his exact position.
RESET ROLE;
UPDATE ride_requests SET driver_id = '00000000-0000-0000-0000-0000000000c1', status = 'accepted' WHERE id = '00000000-0000-0000-0000-0000000000cc';
SELECT t_as('00000000-0000-0000-0000-0000000000c3');
SET ROLE authenticated;
DO $$ DECLARE r record; BEGIN
  IF (SELECT count(*) FROM nearby_drivers(4.0511, 9.7043)) <> 1 THEN PERFORM t_fail('busy driver still listed as available'); END IF;
  SELECT * INTO r FROM assigned_driver_location('00000000-0000-0000-0000-0000000000cc');
  IF r.lat IS DISTINCT FROM 4.05123 OR r.kind <> 'car' THEN PERFORM t_fail('rider cannot see assigned driver position'); END IF;
END $$;
SELECT t_as('00000000-0000-0000-0000-0000000000c4');
SET ROLE authenticated;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM assigned_driver_location('00000000-0000-0000-0000-0000000000cc')) THEN PERFORM t_fail('another user saw the assigned driver position'); END IF;
END $$;
RESET ROLE;

\echo '18. trip PIN: only the passenger sees it, the trip cannot start or finish without it; SOS texts are claimed once'
RESET ROLE;
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000000b1', 'pia@test', '{"full_name":"Pia"}'),
  ('00000000-0000-0000-0000-0000000000b2', 'ted@test', '{"full_name":"Ted","role":"driver"}');
UPDATE profiles SET provider_status = 'active', is_online = true, vehicle_type = 'Car', vehicle_plate = 'LT 123 AB' WHERE id = '00000000-0000-0000-0000-0000000000b2';
INSERT INTO ride_requests (id, pickup, destination, vehicle_type, service_type, fare, user_id, status)
VALUES ('00000000-0000-0000-0000-0000000000bb', 'Akwa, Douala', 'Bonapriso, Douala', 'Car', 'standard', 2000, '00000000-0000-0000-0000-0000000000b1', 'searching');
INSERT INTO emergency_contacts (user_id, name, relationship, phone, is_primary) VALUES
  ('00000000-0000-0000-0000-0000000000b1', 'Mama', 'Mother', '677 00 00 01', true),
  ('00000000-0000-0000-0000-0000000000b1', 'Joe', 'Brother', '+237 699 00 00 02', false);

SELECT t_as('00000000-0000-0000-0000-0000000000b1');
SET ROLE authenticated;
DO $$ BEGIN
  -- No PIN exists before a driver accepts.
  IF EXISTS (SELECT 1 FROM ride_pins WHERE ride_id = '00000000-0000-0000-0000-0000000000bb') THEN PERFORM t_fail('PIN issued before a driver accepted'); END IF;
END $$;

SELECT t_as('00000000-0000-0000-0000-0000000000b2');
DO $$ DECLARE rid uuid := '00000000-0000-0000-0000-0000000000bb'; r jsonb; i int; wrong text; BEGIN
  IF EXISTS (SELECT 1 FROM ride_pins WHERE ride_id = rid) THEN PERFORM t_fail('driver can read the PIN'); END IF;
  UPDATE ride_requests SET driver_id = auth.uid(), status = 'accepted' WHERE id = rid AND status = 'searching';
  IF NOT FOUND THEN PERFORM t_fail('driver could not accept'); END IF;
  IF t_pin(rid) !~ '^\d{4}$' THEN PERFORM t_fail('no PIN issued on acceptance'); END IF;
  r := start_trip_with_pin(rid, t_pin(rid));
  IF r ->> 'reason' IS DISTINCT FROM 'NOT_ARRIVED' THEN PERFORM t_fail('trip started before the driver said they arrived: ' || r); END IF;
  PERFORM driver_arrived(rid);
  BEGIN
    UPDATE ride_requests SET status = 'in_progress' WHERE id = rid;
    PERFORM t_fail('driver started the trip without the PIN');
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    UPDATE ride_requests SET status = 'completed' WHERE id = rid;
    PERFORM t_fail('driver completed a trip that never started');
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  wrong := CASE WHEN t_pin(rid) = '0000' THEN '1111' ELSE '0000' END;
  r := start_trip_with_pin(rid, wrong);
  IF (r ->> 'ok')::boolean OR r ->> 'reason' <> 'WRONG_PIN' OR (r ->> 'remaining')::int <> 4 THEN PERFORM t_fail('wrong PIN not counted: ' || r); END IF;
  FOR i IN 1..4 LOOP r := start_trip_with_pin(rid, wrong); END LOOP;
  IF r ->> 'reason' <> 'LOCKED' THEN PERFORM t_fail('5 wrong PINs did not lock: ' || r); END IF;
  r := start_trip_with_pin(rid, t_pin(rid));
  IF r ->> 'reason' <> 'LOCKED' THEN PERFORM t_fail('right PIN accepted while locked'); END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM siem_events WHERE fingerprint = 'pin_failures:00000000-0000-0000-0000-0000000000bb') THEN PERFORM t_fail('PIN guessing not reported to the Security Center'); END IF;
END $$;
SELECT t_as('00000000-0000-0000-0000-0000000000b1');
SET ROLE authenticated;
DO $$ BEGIN
  IF (SELECT pin FROM ride_pins WHERE ride_id = '00000000-0000-0000-0000-0000000000bb') !~ '^\d{4}$' THEN PERFORM t_fail('passenger cannot read their PIN once accepted'); END IF;
END $$;
RESET ROLE;
UPDATE ride_pins SET locked_until = now() - interval '1 second' WHERE ride_id = '00000000-0000-0000-0000-0000000000bb';
SELECT t_as('00000000-0000-0000-0000-0000000000b2');
SET ROLE authenticated;
DO $$ DECLARE rid uuid := '00000000-0000-0000-0000-0000000000bb'; BEGIN
  IF NOT (start_trip_with_pin(rid, t_pin(rid)) ->> 'ok')::boolean THEN PERFORM t_fail('right PIN refused after the lock'); END IF;
  IF (SELECT status FROM ride_requests WHERE id = rid) <> 'in_progress' THEN PERFORM t_fail('trip not started'); END IF;
END $$;

-- SOS during the trip: claimed once by its owner, context has contacts and vehicle.
SELECT t_as('00000000-0000-0000-0000-0000000000b1');
DO $$ DECLARE aid uuid; r jsonb; BEGIN
  INSERT INTO sos_alerts (user_id, user_name, latitude, longitude, location_name, status, ai_analysis, notified_stations)
  VALUES (auth.uid(), 'Pia', 4.05, 9.70, 'GPS', 'active', 'x', 'MboaExpress safety team') RETURNING id INTO aid;
  PERFORM set_config('t.alert', aid::text, false);
  IF NOT (claim_sos_alert(aid) ->> 'ok')::boolean THEN PERFORM t_fail('owner could not claim SOS texts'); END IF;
  IF claim_sos_alert(aid) ->> 'reason' <> 'ALREADY_SENT' THEN PERFORM t_fail('SOS texts could be sent twice'); END IF;
  BEGIN PERFORM sos_notify_context(aid); PERFORM t_fail('user read the SOS context (contacts of others)'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT t_as('00000000-0000-0000-0000-0000000000b2');
DO $$ BEGIN
  IF (claim_sos_alert(current_setting('t.alert')::uuid) ->> 'ok')::boolean THEN PERFORM t_fail('someone else claimed the SOS'); END IF;
END $$;
RESET ROLE;
DO $$ DECLARE ctx jsonb := sos_notify_context(current_setting('t.alert')::uuid); BEGIN
  IF jsonb_array_length(ctx -> 'contacts') <> 2 OR ctx -> 'contacts' -> 0 ->> 'name' <> 'Mama' THEN PERFORM t_fail('contacts missing or primary not first: ' || ctx); END IF;
  IF ctx -> 'ride' ->> 'plate' <> 'LT 123 AB' THEN PERFORM t_fail('vehicle plate missing from SOS context'); END IF;
  PERFORM record_sos_notifications(current_setting('t.alert')::uuid,
    jsonb_build_array(jsonb_build_object('contact_name', 'Mama', 'provider', 'log', 'ok', true),
                      jsonb_build_object('contact_name', 'Joe', 'provider', 'log', 'ok', false, 'error', 'x')));
  IF (SELECT count(*) FROM sos_notifications WHERE alert_id = current_setting('t.alert')::uuid) <> 2 THEN PERFORM t_fail('SMS results not recorded'); END IF;
END $$;
-- Completing the trip deletes the PIN.
SELECT t_as('00000000-0000-0000-0000-0000000000b2');
SET ROLE authenticated;
DO $$ BEGIN
  UPDATE ride_requests SET status = 'completed' WHERE id = '00000000-0000-0000-0000-0000000000bb';
  IF NOT FOUND THEN PERFORM t_fail('started trip could not be completed'); END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM ride_pins WHERE ride_id = '00000000-0000-0000-0000-0000000000bb') THEN PERFORM t_fail('PIN kept after the trip'); END IF;
END $$;

\echo '19. airport and intercity trips: server-priced, airport side forced, rules checked; flight info for the trip only'
RESET ROLE;
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES ('00000000-0000-0000-0000-0000000000e9', 'ava@test', '{"full_name":"Ava"}');
SELECT t_as('00000000-0000-0000-0000-0000000000e9');
SET ROLE authenticated;
DO $$ DECLARE q record; ap airports; rid uuid; r ride_requests; BEGIN
  SELECT * INTO ap FROM airports WHERE iata_code = 'DLA';
  -- Direct insert of an airport ride (fare chosen by the app) is refused.
  BEGIN
    INSERT INTO ride_requests (pickup, destination, vehicle_type, service_type, fare, user_id)
    VALUES ('DLA', 'Akwa', 'Car', 'airport', 1, auth.uid());
    PERFORM t_fail('client-priced airport ride accepted');
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  -- Other direct inserts cannot go under the minimum fare.
  INSERT INTO ride_requests (pickup, destination, vehicle_type, service_type, fare, user_id)
  VALUES ('Akwa', 'Deido', 'Car', 'delivery', 1, auth.uid()) RETURNING id INTO rid;
  IF (SELECT fare FROM ride_requests WHERE id = rid) < 1000 THEN PERFORM t_fail('1 XAF delivery accepted'); END IF;

  -- Pickup at DLA to Akwa: priced by the server, airport side forced.
  SELECT * INTO q FROM quote_trip('CM', ap.latitude, ap.longitude, 4.0511, 9.7043, 1) WHERE service_type = 'airport';
  rid := book_special_trip(q.quote_id, 'airport', 'somewhere fake', 'Akwa, Douala', 0, 0, 4.0511, 9.7043, 'Cash', 1,
                           now() + interval '2 hours', 2, ap.id, 'pickup', ' af 946 ', now() + interval '90 minutes', true);
  SELECT * INTO r FROM ride_requests WHERE id = rid;
  IF r.fare <> q.total OR r.service_type <> 'airport' THEN PERFORM t_fail('airport ride not priced from the quote'); END IF;
  IF r.pickup NOT LIKE '%(DLA)' OR r.pickup_lat <> ap.latitude THEN PERFORM t_fail('airport side not forced to the airport: ' || r.pickup); END IF;
  IF r.flight_number <> 'AF946' OR r.luggage_count <> 2 THEN PERFORM t_fail('flight or luggage not stored'); END IF;
  IF (flight_lookup_context(rid) ->> 'airport_iata') <> 'DLA' THEN PERFORM t_fail('passenger cannot read flight context'); END IF;

  -- A short quote cannot be used for a long trip.
  SELECT * INTO q FROM quote_trip('CM', ap.latitude, ap.longitude, 4.0511, 9.7043, 1) WHERE service_type = 'airport';
  BEGIN
    PERFORM book_special_trip(q.quote_id, 'airport', 'x', 'Yaoundé', 0, 0, 3.8480, 11.5021, 'Cash', 1, NULL, 0, ap.id, 'pickup');
    PERFORM t_fail('quote reused for a different trip');
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'QUOTE_MISMATCH%' THEN RAISE; END IF; END;
  -- Bad flight number, moto with luggage.
  BEGIN
    PERFORM book_special_trip(q.quote_id, 'airport', 'x', 'Akwa', 0, 0, 4.0511, 9.7043, 'Cash', 1, NULL, 0, ap.id, 'pickup', 'HELLO WORLD');
    PERFORM t_fail('invalid flight number accepted');
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'INVALID_FLIGHT_NUMBER%' THEN RAISE; END IF; END;
  SELECT * INTO q FROM quote_trip('CM', ap.latitude, ap.longitude, 4.0511, 9.7043, 1) WHERE service_type = 'moto';
  BEGIN
    PERFORM book_special_trip(q.quote_id, 'airport', 'x', 'Akwa', 0, 0, 4.0511, 9.7043, 'Cash', 1, NULL, 1, ap.id, 'pickup');
    PERFORM t_fail('moto with luggage accepted');
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'MOTO_NOT_ALLOWED%' THEN RAISE; END IF; END;

  -- Intercity Douala -> Yaoundé needs a time and an intercity quote.
  SELECT * INTO q FROM quote_trip_for('CM', 4.0511, 9.7043, 3.8480, 11.5021, 2, 3) WHERE service_type = 'intercity';
  BEGIN
    PERFORM book_special_trip(q.quote_id, 'intercity', 'Akwa, Douala', 'Bastos, Yaoundé', 4.0511, 9.7043, 3.8480, 11.5021, 'Cash', 2);
    PERFORM t_fail('intercity without a time accepted');
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'TIME_REQUIRED%' THEN RAISE; END IF; END;
  rid := book_special_trip(q.quote_id, 'intercity', 'Akwa, Douala', 'Bastos, Yaoundé', 4.0511, 9.7043, 3.8480, 11.5021, 'Cash', 2, now() + interval '1 day', 3);
  SELECT * INTO r FROM ride_requests WHERE id = rid;
  IF r.intercity_mode <> 'private' OR r.fare <> q.total OR r.luggage_count <> 3 THEN PERFORM t_fail('intercity booking wrong'); END IF;
  -- An in-city quote cannot be booked as intercity.
  SELECT * INTO q FROM quote_trip('CM', 4.0511, 9.7043, 4.0300, 9.6900, 1) WHERE service_type = 'standard';
  BEGIN
    PERFORM book_special_trip(q.quote_id, 'intercity', 'Akwa', 'Bonapriso', 4.0511, 9.7043, 4.0300, 9.6900, 'Cash', 1, now() + interval '1 day');
    PERFORM t_fail('city trip booked as intercity');
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'NOT_INTERCITY%' THEN RAISE; END IF; END;
  PERFORM set_config('t.flight_ride', (SELECT id::text FROM ride_requests WHERE flight_number = 'AF946' AND user_id = auth.uid()), false);
END $$;
-- A stranger cannot read the flight context; the cache is service-only.
SELECT t_as('00000000-0000-0000-0000-00000000000f');
DO $$ BEGIN
  BEGIN PERFORM flight_lookup_context(current_setting('t.flight_ride')::uuid); PERFORM t_fail('stranger read flight context'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM flight_cache_get('AF946', current_date); PERFORM t_fail('client read the flight cache'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

\echo '20. Deluxe: members only, paid from the wallet, booked ahead, approved drivers only'
RESET ROLE;
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000000d7', 'vip@test', '{"full_name":"Vera"}'),
  ('00000000-0000-0000-0000-0000000000d8', 'chauffeur@test', '{"full_name":"Chris","role":"driver"}');
UPDATE profiles SET wallet_balance = 20000 WHERE id = '00000000-0000-0000-0000-0000000000d7';
UPDATE profiles SET provider_status = 'active', vehicle_type = 'Car' WHERE id = '00000000-0000-0000-0000-0000000000d8';
SELECT t_as('00000000-0000-0000-0000-0000000000d7');
SET ROLE authenticated;
DO $$ DECLARE n int; q record; rid uuid; BEGIN
  SELECT count(*) INTO n FROM quote_trip('CM', 4.0511, 9.7043, 4.0061, 9.7193, 1) WHERE service_type LIKE 'deluxe%';
  IF n <> 0 THEN PERFORM t_fail('non-member saw Deluxe prices'); END IF;
  BEGIN PERFORM enroll_premium('yearly'); PERFORM t_fail('yearly plan without enough wallet money'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'INSUFFICIENT_WALLET_BALANCE%' THEN RAISE; END IF; END;
  PERFORM enroll_premium('monthly');
  IF NOT t_premium() THEN PERFORM t_fail('membership not active after paying'); END IF;
  IF (SELECT wallet_balance FROM profiles WHERE id = auth.uid()) <> 5000 THEN PERFORM t_fail('membership not debited from the wallet'); END IF;
  SELECT * INTO q FROM quote_trip('CM', 4.0511, 9.7043, 4.0061, 9.7193, 1) WHERE service_type = 'deluxe_sedan';
  IF q.quote_id IS NULL THEN PERFORM t_fail('member sees no Deluxe price'); END IF;
  BEGIN
    PERFORM book_ride_from_quote(q.quote_id, 'Akwa', 'Airport', 'Cash');
    PERFORM t_fail('Deluxe booked without book_deluxe_trip');
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM book_deluxe_trip(q.quote_id, 'Akwa', 'DLA', 4.0511, 9.7043, 4.0061, 9.7193, 'Cash', now() + interval '10 minutes');
    PERFORM t_fail('Deluxe booked less than 45 min ahead');
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'BOOK_AHEAD%' THEN RAISE; END IF; END;
  rid := book_deluxe_trip(q.quote_id, 'Akwa', 'DLA', 4.0511, 9.7043, 4.0061, 9.7193, 'Cash', now() + interval '2 hours',
                          2, 3, 'wedding', ARRAY['water', 'meet_greet'], 'Mr & Mrs Ngo', ARRAY['Église Saint-Pierre', ' '], 'Decorated car please');
  IF (SELECT fare FROM ride_requests WHERE id = rid) <> q.total + 3000 THEN PERFORM t_fail('stop fee not added once'); END IF;
  IF (SELECT deluxe_details ->> 'sign_name' FROM ride_requests WHERE id = rid) <> 'Mr & Mrs Ngo' THEN PERFORM t_fail('Deluxe details not saved'); END IF;
  BEGIN
    PERFORM book_deluxe_trip(q.quote_id, 'Akwa', 'DLA', 4.0511, 9.7043, 4.0061, 9.7193, 'Cash', now() + interval '2 hours', 1, 0, 'other', ARRAY['champagne']);
    PERFORM t_fail('unknown amenity accepted');
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'INVALID_AMENITY%' AND SQLERRM NOT LIKE 'QUOTE_ALREADY_USED%' THEN RAISE; END IF; END;
  PERFORM set_config('t.deluxe_ride', rid::text, false);
END $$;

-- Only Deluxe-approved drivers see it; drivers cannot approve themselves.
SELECT t_as('00000000-0000-0000-0000-0000000000d8');
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM ride_requests WHERE id = current_setting('t.deluxe_ride')::uuid) THEN PERFORM t_fail('unapproved driver sees a Deluxe request'); END IF;
  UPDATE profiles SET deluxe_approved = true WHERE id = auth.uid();
  IF (SELECT deluxe_approved FROM profiles WHERE id = auth.uid()) THEN PERFORM t_fail('driver approved themselves for Deluxe'); END IF;
END $$;
SELECT t_as('00000000-0000-0000-0000-00000000000a');
DO $$ BEGIN PERFORM set_deluxe_driver('00000000-0000-0000-0000-0000000000d8', true, 'Mercedes E-Class, black'); END $$;
SELECT t_as('00000000-0000-0000-0000-0000000000d8');
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM ride_requests WHERE id = current_setting('t.deluxe_ride')::uuid) THEN PERFORM t_fail('approved Deluxe driver cannot see the request'); END IF;
END $$;
RESET ROLE;

\echo '21. Trip automation: arrival, auto-complete, cash, calls, sharing'
RESET ROLE;
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-000000000071', 'rider21@test', '{"full_name":"Rita Test"}'),
  ('00000000-0000-0000-0000-000000000072', 'driver21@test', '{"full_name":"Dan Driver","role":"driver"}'),
  ('00000000-0000-0000-0000-000000000073', 'other21@test', '{"full_name":"Olga Other"}');
UPDATE profiles SET provider_status = 'active', vehicle_type = 'Car', vehicle_plate = 'LT 1 AA', phone = '+237690000021' WHERE id = '00000000-0000-0000-0000-000000000072';
UPDATE profiles SET phone = '+237690000022' WHERE id = '00000000-0000-0000-0000-000000000071';
INSERT INTO ride_requests (id, user_id, driver_id, driver_name, pickup, destination, fare, status, payment_method, payment_status,
                           pickup_lat, pickup_lng, destination_lat, destination_lng, service_type, vehicle_type)
VALUES ('00000000-0000-0000-0000-000000000079', '00000000-0000-0000-0000-000000000071', '00000000-0000-0000-0000-000000000072', 'Dan Driver',
        'Akwa, Douala', 'Carrefour Ndokoti, Douala', 3000, 'accepted', 'Cash', 'pay_on_arrival',
        4.0511, 9.7043, 4.0450, 9.7420, 'standard', 'Car');
SELECT t_as('00000000-0000-0000-0000-000000000072');
SET ROLE authenticated;
DO $$ BEGIN
  -- Far away: nothing happens.
  INSERT INTO user_locations (user_id, latitude, longitude) VALUES (auth.uid(), 4.0600, 9.7200)
    ON CONFLICT (user_id) DO UPDATE SET latitude = EXCLUDED.latitude, longitude = EXCLUDED.longitude;
  IF (SELECT status FROM ride_requests WHERE id = '00000000-0000-0000-0000-000000000079') <> 'accepted' THEN PERFORM t_fail('arrived while far away'); END IF;
  -- 50 m from the pickup: arrived + automatic message.
  UPDATE user_locations SET latitude = 4.0515, longitude = 9.7045 WHERE user_id = auth.uid();
  IF (SELECT status FROM ride_requests WHERE id = '00000000-0000-0000-0000-000000000079') <> 'arrived' THEN PERFORM t_fail('not arrived at the pickup'); END IF;
  IF (SELECT arrived_at FROM ride_requests WHERE id = '00000000-0000-0000-0000-000000000079') IS NULL THEN PERFORM t_fail('arrived_at not set'); END IF;
  IF NOT EXISTS (SELECT 1 FROM ride_messages WHERE ride_id = '00000000-0000-0000-0000-000000000079' AND body LIKE '[Automatic] I''m here%LT 1 AA%') THEN PERFORM t_fail('no automatic I am here message'); END IF;
  IF (call_context('00000000-0000-0000-0000-000000000079') ->> 'callee_phone') <> '+237690000022' THEN PERFORM t_fail('driver cannot reach the passenger'); END IF;
  BEGIN PERFORM confirm_cash_payment('00000000-0000-0000-0000-000000000079'); PERFORM t_fail('cash confirmed before the end'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
-- Trip started 2 minutes ago (as if by PIN).
UPDATE ride_requests SET status = 'in_progress' WHERE id = '00000000-0000-0000-0000-000000000079';
UPDATE ride_requests SET started_at = now() - interval '2 minutes' WHERE id = '00000000-0000-0000-0000-000000000079';
SELECT t_as('00000000-0000-0000-0000-000000000071');
SET ROLE authenticated;
DO $$ DECLARE tok text; BEGIN
  UPDATE ride_requests SET started_at = now() WHERE id = '00000000-0000-0000-0000-000000000079';
  IF (call_context('00000000-0000-0000-0000-000000000079') ->> 'callee_phone') <> '+237690000021' THEN PERFORM t_fail('passenger cannot reach the driver'); END IF;
  tok := create_trip_share('00000000-0000-0000-0000-000000000079');
  IF length(tok) < 32 THEN PERFORM t_fail('share token too short'); END IF;
  IF create_trip_share('00000000-0000-0000-0000-000000000079') <> tok THEN PERFORM t_fail('share token not reused'); END IF;
  PERFORM set_config('t.share', tok, false);
END $$;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT started_at FROM ride_requests WHERE id = '00000000-0000-0000-0000-000000000079') > now() - interval '1 minute' THEN PERFORM t_fail('client changed started_at'); END IF;
END $$;
SET ROLE anon;
DO $$ DECLARE j jsonb; BEGIN
  j := shared_trip(current_setting('t.share'));
  IF j IS NULL OR j ->> 'driver' <> 'Dan' OR j ->> 'plate' <> 'LT 1 AA' OR (j ->> 'driver_lat') IS NULL THEN PERFORM t_fail('shared link does not show the trip'); END IF;
  IF j::text LIKE '%+2376%' THEN PERFORM t_fail('shared link leaks a phone number'); END IF;
  IF shared_trip('nope') IS NOT NULL OR shared_trip(repeat('a', 64)) IS NOT NULL THEN PERFORM t_fail('bad token shows a trip'); END IF;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-000000000073');
SET ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM call_context('00000000-0000-0000-0000-000000000079'); PERFORM t_fail('stranger got a phone number'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM create_trip_share('00000000-0000-0000-0000-000000000079'); PERFORM t_fail('stranger shared a trip'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT t_as('00000000-0000-0000-0000-000000000072');
DO $$ BEGIN
  -- Near the destination: completed automatically, earnings recorded.
  UPDATE user_locations SET latitude = 4.0455, longitude = 9.7415 WHERE user_id = auth.uid();
  IF (SELECT status FROM ride_requests WHERE id = '00000000-0000-0000-0000-000000000079') <> 'completed' THEN PERFORM t_fail('not completed at the destination'); END IF;
  IF (SELECT completed_by FROM ride_requests WHERE id = '00000000-0000-0000-0000-000000000079') <> 'auto' THEN PERFORM t_fail('completed_by not auto'); END IF;
  IF NOT EXISTS (SELECT 1 FROM ride_messages WHERE ride_id = '00000000-0000-0000-0000-000000000079' AND body LIKE '[Automatic] We have arrived%') THEN PERFORM t_fail('no arrival message'); END IF;
  PERFORM confirm_cash_payment('00000000-0000-0000-0000-000000000079');
  IF (SELECT payment_status FROM ride_requests WHERE id = '00000000-0000-0000-0000-000000000079') <> 'paid' THEN PERFORM t_fail('cash not confirmed'); END IF;
  BEGIN PERFORM driver_arrived('00000000-0000-0000-0000-000000000079'); PERFORM t_fail('arrived after completion'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM driver_earnings WHERE ride_id = '00000000-0000-0000-0000-000000000079') THEN PERFORM t_fail('no earnings after auto-complete'); END IF;
END $$;

\echo '22. Driver verification: no self-approval, lock, AI step, authority decision'
RESET ROLE;
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-000000000081', 'newdriver22@test', '{"full_name":"Vic Verif","role":"driver"}');
SELECT t_as('00000000-0000-0000-0000-000000000081');
SET ROLE authenticated;
DO $$ DECLARE app uuid; r jsonb; BEGIN
  INSERT INTO provider_applications (user_id, legal_name, id_number, licence_number, licence_expiry, selected_services)
  VALUES (auth.uid(), 'Vic Verif', 'ID123456', 'CM-LIC-1', '2030-01-01', ARRAY['standard']);
  BEGIN UPDATE provider_applications SET identity_verified = true WHERE user_id = auth.uid(); PERFORM t_fail('driver verified own identity'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN UPDATE provider_applications SET compliance_status = 'active' WHERE user_id = auth.uid(); PERFORM t_fail('driver activated own application'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN INSERT INTO provider_documents (provider_id, document_type, verification_status) VALUES (auth.uid(), 'insurance', 'verified'); PERFORM t_fail('driver inserted a verified document'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  INSERT INTO provider_documents (provider_id, document_type, document_number) VALUES (auth.uid(), 'insurance', 'POL-1');
  INSERT INTO driver_applications (driver_id, full_name, phone, vehicle_type, vehicle_model, license_plate, license_number, insurance_provider,
                                   background_check_consent, safety_quiz_confirmed, terms_accepted)
  VALUES (auth.uid(), 'Vic Verif', '+237690000081', 'Car', 'Toyota Corolla', 'LT 900 VV', 'CM-LIC-1', 'Activa', true, true, true)
  RETURNING id INTO app;
  BEGIN UPDATE driver_applications SET status = 'approved' WHERE id = app; PERFORM t_fail('driver approved own application'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  INSERT INTO driver_vehicle_photos (application_id, driver_id, photo_type, storage_path, review_status, ai_notes)
  SELECT app, auth.uid(), t, auth.uid() || '/' || app || '/' || t || '.jpg', 'passed', 'looks great'
  FROM unnest(ARRAY['inside', 'outside_front', 'outside_back', 'outside_side', 'license_document']) t;
  IF EXISTS (SELECT 1 FROM driver_vehicle_photos WHERE application_id = app AND review_status <> 'queued') THEN PERFORM t_fail('driver set own photo review'); END IF;
  r := submit_verification();
  IF (r ->> 'ok')::boolean OR NOT (r -> 'missing') ? 'photo:insurance_document' THEN PERFORM t_fail('submitted with a missing photo: ' || r::text); END IF;
  INSERT INTO driver_vehicle_photos (application_id, driver_id, photo_type, storage_path) VALUES (app, auth.uid(), 'insurance_document', auth.uid() || '/' || app || '/ins.jpg');
  r := submit_verification();
  IF (r ->> 'ok')::boolean OR NOT (r -> 'missing') @> '["portrait", "document:identity_document", "document:vehicle_registration"]' THEN PERFORM t_fail('submitted without portrait or papers: ' || r::text); END IF;
  INSERT INTO storage.objects (bucket_id, name) VALUES ('profile-photos', auth.uid() || '/me.jpg'), ('driver-documents', auth.uid() || '/papers/id.jpg'), ('driver-documents', auth.uid() || '/papers/car.jpg');
  PERFORM save_my_photo(auth.uid() || '/me.jpg');
  PERFORM save_my_document('identity_document', auth.uid() || '/papers/id.jpg', 'ID123456');
  PERFORM save_my_document('vehicle_registration', auth.uid() || '/papers/car.jpg', 'LT 900 VV');
  r := submit_verification();
  IF (r ->> 'ok')::boolean OR NOT (r -> 'missing') @> '["document:transport_authorization", "document:blue_card", "document:technical_inspection", "document:capacity_certificate"]' THEN PERFORM t_fail('submitted without the transport papers: ' || r::text); END IF;
  INSERT INTO storage.objects (bucket_id, name) SELECT 'driver-documents', auth.uid() || '/papers/' || t || '.jpg' FROM jsonb_array_elements_text(t_vset('transport_documents')) t;
  BEGIN PERFORM save_my_document('transport_authorization', auth.uid() || '/papers/transport_authorization.jpg', 'S1'); PERFORM t_fail('licence without expiry date'); EXCEPTION WHEN raise_exception THEN NULL; END;
  PERFORM save_my_document(t, auth.uid() || '/papers/' || t || '.jpg', 'N1', current_date + 400) FROM jsonb_array_elements_text(t_vset('transport_documents')) t;
  r := submit_verification();
  IF NOT (r ->> 'ok')::boolean THEN PERFORM t_fail('could not submit: ' || r::text); END IF;
  PERFORM set_config('t.case', r ->> 'case_id', false);
  IF (SELECT current_step FROM verification_cases WHERE id = (r ->> 'case_id')::uuid) <> 'ai_check' THEN PERFORM t_fail('case not at the AI step'); END IF;
  IF (SELECT count(*) FROM verification_steps WHERE case_id = (r ->> 'case_id')::uuid) <> 6 THEN PERFORM t_fail('steps missing'); END IF;
  BEGIN UPDATE driver_applications SET license_plate = 'XX 1' WHERE id = app; PERFORM t_fail('edited a locked vehicle'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN DELETE FROM driver_vehicle_photos WHERE application_id = app; PERFORM t_fail('deleted locked photos'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM record_ai_check((r ->> 'case_id')::uuid, '{"overall":"pass"}'); PERFORM t_fail('driver recorded own AI check'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM admin_review_verification((r ->> 'case_id')::uuid, 'approve'); PERFORM t_fail('driver approved own case'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF (verification_ai_context((r ->> 'case_id')::uuid) -> 'photos') IS NULL THEN PERFORM t_fail('no AI context'); END IF;
END $$;
RESET ROLE;
SET ROLE service_role;
SELECT record_ai_check(current_setting('t.case')::uuid, jsonb_build_object('overall', 'needs_review', 'summary', 'Rear photo is blurry.',
  'photos', (SELECT jsonb_agg(jsonb_build_object('id', id, 'verdict', CASE WHEN photo_type = 'outside_back' THEN 'needs_review' ELSE 'pass' END, 'notes', 'checked'))
             FROM driver_vehicle_photos WHERE driver_id = '00000000-0000-0000-0000-000000000081')));
RESET ROLE;
DO $$ BEGIN
  IF (SELECT current_step FROM verification_cases WHERE id = current_setting('t.case')::uuid) <> 'platform_review' THEN PERFORM t_fail('not with the team after AI'); END IF;
  IF (SELECT status FROM verification_steps WHERE case_id = current_setting('t.case')::uuid AND step = 'ai_check') <> 'attention' THEN PERFORM t_fail('AI flag not shown'); END IF;
  IF (SELECT review_status FROM driver_vehicle_photos WHERE driver_id = '00000000-0000-0000-0000-000000000081' AND photo_type = 'outside_back') <> 'needs_review' THEN PERFORM t_fail('photo verdict not saved'); END IF;
END $$;
SELECT t_as('00000000-0000-0000-0000-00000000000a');
SET ROLE authenticated;
DO $$ DECLARE d jsonb; BEGIN
  d := admin_review_verification(current_setting('t.case')::uuid, 'approve', 'Documents match.');
  IF d #>> '{dossier,vehicle,plate}' <> 'LT 900 VV' OR jsonb_array_length(d -> 'files') <> 6 THEN PERFORM t_fail('dossier incomplete: ' || d::text); END IF;
END $$;
RESET ROLE;
SET ROLE service_role;
SELECT record_authority_dispatch(current_setting('t.case')::uuid, 'email', true, 'Emailed to the delegation.');
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-00000000000a');
SET ROLE authenticated;
DO $$ DECLARE d jsonb; BEGIN
  BEGIN PERFORM record_authority_decision(current_setting('t.case')::uuid, true, ''); PERFORM t_fail('decision without reference'); EXCEPTION WHEN raise_exception THEN NULL; END;
  d := record_authority_decision(current_setting('t.case')::uuid, true, 'DRT-LT/2026/0999');
  IF d ->> 'status' <> 'approved' OR (d ->> 'certificate_number') NOT LIKE 'MBX-%' THEN PERFORM t_fail('not approved: ' || d::text); END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT provider_status FROM profiles WHERE id = '00000000-0000-0000-0000-000000000081') <> 'active' THEN PERFORM t_fail('driver not activated'); END IF;
  IF (SELECT verification_status FROM provider_documents WHERE provider_id = '00000000-0000-0000-0000-000000000081' LIMIT 1) <> 'verified' THEN PERFORM t_fail('documents not verified'); END IF;
  IF NOT vehicle_locked('00000000-0000-0000-0000-000000000081') THEN PERFORM t_fail('approved vehicle not locked'); END IF;
END $$;
SELECT t_as('00000000-0000-0000-0000-000000000081');
SET ROLE authenticated;
DO $$ BEGIN
  PERFORM request_vehicle_change('New plate after re-registration');
  IF (SELECT change_request FROM verification_cases WHERE id = current_setting('t.case')::uuid) IS NULL THEN PERFORM t_fail('change request not saved'); END IF;
  IF (submit_verification() ->> 'already')::boolean IS NOT TRUE THEN PERFORM t_fail('second case while approved'); END IF;
END $$;
RESET ROLE;

\echo '23. Driver plans: pass paid from the wallet lowers the commission'
RESET ROLE;
UPDATE profiles SET wallet_balance = 15000 WHERE id = '00000000-0000-0000-0000-000000000072';
SELECT t_as('00000000-0000-0000-0000-000000000072');
SET ROLE authenticated;
DO $$ DECLARE r jsonb; BEGIN
  BEGIN PERFORM buy_driver_plan('month'); PERFORM t_fail('unknown plan sold'); EXCEPTION WHEN raise_exception THEN NULL; END;
  r := buy_driver_plan('week');
  IF (SELECT wallet_balance FROM profiles WHERE id = auth.uid()) <> 5000 THEN PERFORM t_fail('week pass not debited'); END IF;
  BEGIN PERFORM buy_driver_plan('week'); PERFORM t_fail('pass sold without enough money'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'INSUFFICIENT%' THEN RAISE; END IF; END;
  IF (driver_plan_summary() ->> 'plan') <> 'week' THEN PERFORM t_fail('summary does not show the pass'); END IF;
END $$;
RESET ROLE;
INSERT INTO ride_requests (id, user_id, driver_id, driver_name, pickup, destination, fare, status, payment_method, service_type, vehicle_type)
VALUES ('00000000-0000-0000-0000-00000000007a', '00000000-0000-0000-0000-000000000071', '00000000-0000-0000-0000-000000000072', 'Dan Driver',
        'A', 'B', 10000, 'in_progress', 'Cash', 'standard', 'Car');
UPDATE ride_requests SET status = 'completed' WHERE id = '00000000-0000-0000-0000-00000000007a';
DO $$ BEGIN
  IF (SELECT amount FROM driver_earnings WHERE ride_id = '00000000-0000-0000-0000-00000000007a') <> 9500 THEN PERFORM t_fail('pass commission not applied'); END IF;
END $$;
SELECT t_as('00000000-0000-0000-0000-000000000071');
SET ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM buy_driver_plan('day'); PERFORM t_fail('passenger bought a driver pass'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF EXISTS (SELECT 1 FROM driver_plans) THEN PERFORM t_fail('passenger sees driver plans'); END IF;
END $$;
RESET ROLE;

\echo '24. Driver quality score and driver complaint categories'
SELECT t_as('00000000-0000-0000-0000-000000000072');
SET ROLE authenticated;
DO $$ DECLARE q jsonb; BEGIN
  q := driver_quality();
  IF (q ->> 'score')::int NOT BETWEEN 0 AND 100 OR jsonb_array_length(q -> 'parts') <> 4 OR jsonb_array_length(q -> 'tips') = 0 THEN PERFORM t_fail('quality score malformed: ' || q::text); END IF;
  INSERT INTO complaints (user_id, user_name, subject, description, category) VALUES (auth.uid(), 'Dan', 'Fare not paid', 'Passenger left without paying cash.', 'passenger');
END $$;
RESET ROLE;

\echo '25. Services: admins add services; unknown services are refused'
SELECT t_as('00000000-0000-0000-0000-00000000000a');
SET ROLE authenticated;
DO $$ BEGIN
  INSERT INTO service_config (service_type, label, base_fare, per_km_rate, min_fare, max_passengers, commission_rate)
  VALUES ('women_only', 'Women only', 600, 300, 1200, 4, 15);
  BEGIN INSERT INTO service_config (service_type, label, commission_rate) VALUES ('Bad Key!', 'x', 10); PERFORM t_fail('bad service key accepted'); EXCEPTION WHEN raise_exception THEN NULL; END;
  BEGIN UPDATE service_config SET commission_rate = 80 WHERE service_type = 'women_only'; PERFORM t_fail('80% commission accepted'); EXCEPTION WHEN raise_exception THEN NULL; END;
  IF (admin_analytics(7) -> 'kpis') IS NULL THEN PERFORM t_fail('analytics empty'); END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
  INSERT INTO ride_requests (user_id, pickup, destination, fare, status, service_type) VALUES ('00000000-0000-0000-0000-000000000071', 'A', 'B', 1000, 'cancelled', 'women_only');
  BEGIN INSERT INTO ride_requests (user_id, pickup, destination, fare, status, service_type) VALUES ('00000000-0000-0000-0000-000000000071', 'A', 'B', 1000, 'cancelled', 'teleport'); PERFORM t_fail('unknown service booked'); EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
SELECT t_as('00000000-0000-0000-0000-000000000071');
SET ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM admin_analytics(7); PERFORM t_fail('passenger read analytics'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM driver_risk_signals(); PERFORM t_fail('passenger read risk signals'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM admin_passenger_contact(auth.uid()); PERFORM t_fail('passenger read contact card'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

\echo '26. Suspension, reactivation and automatic protocols'
SELECT t_as('00000000-0000-0000-0000-00000000000a');
SET ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM admin_set_driver_status('00000000-0000-0000-0000-000000000072', 'suspended', ''); PERFORM t_fail('suspended without a reason'); EXCEPTION WHEN raise_exception THEN NULL; END;
  PERFORM admin_set_driver_status('00000000-0000-0000-0000-000000000072', 'suspended', 'Investigating a complaint');
  IF (admin_passenger_contact('00000000-0000-0000-0000-000000000071') ->> 'email') <> 'rider21@test' THEN PERFORM t_fail('contact card without email'); END IF;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-000000000072');
SET ROLE authenticated;
DO $$ BEGIN
  UPDATE profiles SET is_online = true WHERE id = auth.uid();
  IF (SELECT is_online FROM profiles WHERE id = auth.uid()) THEN PERFORM t_fail('suspended driver went online'); END IF;
  BEGIN PERFORM admin_set_driver_status(auth.uid(), 'active', 'I am fine now'); PERFORM t_fail('driver reactivated self'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-00000000000a');
SET ROLE authenticated;
SELECT admin_set_driver_status('00000000-0000-0000-0000-000000000072', 'active', 'Complaint closed, driver cleared');
RESET ROLE;
DO $$ BEGIN
  IF (SELECT provider_status FROM profiles WHERE id = '00000000-0000-0000-0000-000000000072') <> 'active' THEN PERFORM t_fail('not reactivated'); END IF;
  -- One critical report: flagged only.
  INSERT INTO incident_reports (reporter_id, provider_id, category, description, risk_level) VALUES ('00000000-0000-0000-0000-000000000071', '00000000-0000-0000-0000-000000000072', 'harassment', 'Threatened me', 'critical');
  IF (SELECT provider_status FROM profiles WHERE id = '00000000-0000-0000-0000-000000000072') <> 'active' THEN PERFORM t_fail('one report suspended the driver'); END IF;
  -- A second person: suspended automatically.
  INSERT INTO incident_reports (reporter_id, provider_id, category, description, risk_level) VALUES ('00000000-0000-0000-0000-000000000073', '00000000-0000-0000-0000-000000000072', 'harassment', 'Same driver threatened me', 'critical');
  IF (SELECT provider_status FROM profiles WHERE id = '00000000-0000-0000-0000-000000000072') <> 'suspended' THEN PERFORM t_fail('two reports did not suspend'); END IF;
  IF NOT EXISTS (SELECT 1 FROM provider_audit_logs WHERE provider_id = '00000000-0000-0000-0000-000000000072' AND action = 'auto_suspended') THEN PERFORM t_fail('no audit of the automatic suspension'); END IF;
END $$;
SELECT t_as('00000000-0000-0000-0000-00000000000a');
SET ROLE authenticated;
DO $$ DECLARE w jsonb; BEGIN
  w := driver_risk_signals();
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(w) e WHERE e ->> 'id' = '00000000-0000-0000-0000-000000000072' AND e ->> 'level' IN ('high', 'critical')) THEN PERFORM t_fail('driver not on the watch list: ' || w::text); END IF;
  PERFORM admin_set_driver_status('00000000-0000-0000-0000-000000000072', 'active', 'Reports reviewed, cleared');
END $$;
RESET ROLE;

\echo '27. Tips: wallet tip goes to the driver, limits, savings, interest register'
UPDATE profiles SET wallet_balance = 3000 WHERE id = '00000000-0000-0000-0000-000000000071';
UPDATE profiles SET wallet_balance = 0 WHERE id = '00000000-0000-0000-0000-000000000072';
SELECT t_as('00000000-0000-0000-0000-000000000071');
SET ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM add_tip('00000000-0000-0000-0000-000000000079', 5000, 'wallet'); PERFORM t_fail('tip above the cap'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'TIP_RANGE%' THEN RAISE; END IF; END;
  PERFORM add_tip('00000000-0000-0000-0000-000000000079', 500, 'wallet', 'Merci !');
  IF (SELECT wallet_balance FROM profiles WHERE id = auth.uid()) <> 2500 THEN PERFORM t_fail('tip not debited'); END IF;
  BEGIN PERFORM add_tip('00000000-0000-0000-0000-000000000079', 200, 'wallet'); PERFORM t_fail('tipped twice'); EXCEPTION WHEN raise_exception THEN NULL; END;
  PERFORM add_tip('00000000-0000-0000-0000-00000000007a', 300, 'cash');
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-000000000073');
SET ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM add_tip('00000000-0000-0000-0000-000000000079', 200, 'wallet'); PERFORM t_fail('stranger tipped on another ride'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF EXISTS (SELECT 1 FROM ride_tips) THEN PERFORM t_fail('stranger sees tips'); END IF;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-000000000072');
SET ROLE authenticated;
DO $$ DECLARE s jsonb; BEGIN
  IF (SELECT wallet_balance FROM profiles WHERE id = auth.uid()) <> 500 THEN PERFORM t_fail('driver did not receive the tip'); END IF;
  s := driver_tips_summary();
  IF (s ->> 'total')::int <> 500 OR jsonb_array_length(s -> 'pledged') <> 1 THEN PERFORM t_fail('tips summary wrong: ' || s::text); END IF;
  PERFORM confirm_cash_tip(((s -> 'pledged') -> 0 ->> 'id')::uuid);
  PERFORM move_savings(400, true, 'Tyres', 60000);
  IF (SELECT balance FROM driver_savings WHERE driver_id = auth.uid()) <> 400 OR (SELECT wallet_balance FROM profiles WHERE id = auth.uid()) <> 100 THEN PERFORM t_fail('savings move wrong'); END IF;
  BEGIN PERFORM move_savings(1000, false); PERFORM t_fail('withdrew more than saved'); EXCEPTION WHEN raise_exception THEN NULL; END;
  PERFORM set_ownership_interest(true, 5000);
  IF (driver_tips_summary() -> 'ownership') IS NULL THEN PERFORM t_fail('interest not registered'); END IF;
END $$;
RESET ROLE;

\echo '28. Contact card is not read-only; approval turns a passenger into a driver; security timeline'
DO $$ BEGIN
  IF (SELECT provolatile FROM pg_proc WHERE proname = 'admin_passenger_contact') <> 'v' THEN PERFORM t_fail('contact card still STABLE'); END IF;
END $$;
RESET ROLE;
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES ('00000000-0000-0000-0000-000000000091', 'pax2drv@test', '{"full_name":"Paula Pax"}');
INSERT INTO verification_cases (id, driver_id, status, current_step) VALUES ('00000000-0000-0000-0000-000000000099', '00000000-0000-0000-0000-000000000091', 'in_progress', 'authority_review');
UPDATE verification_cases SET status = 'approved' WHERE id = '00000000-0000-0000-0000-000000000099';
DO $$ BEGIN
  IF (SELECT role FROM profiles WHERE id = '00000000-0000-0000-0000-000000000091') <> 'driver' THEN PERFORM t_fail('approved passenger is not a driver'); END IF;
END $$;
SELECT t_as('00000000-0000-0000-0000-00000000000a');
SET ROLE authenticated;
DO $$ DECLARE t jsonb; BEGIN
  t := security_timeline(7);
  IF jsonb_array_length(t -> 'daily') <> 7 OR jsonb_array_length(t -> 'by_hour') <> 24 THEN PERFORM t_fail('timeline malformed'); END IF;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-000000000071');
SET ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM security_timeline(7); PERFORM t_fail('passenger read the security timeline'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

\echo '29. Complaint triage fields are server-only; trip archive is private; cards; surveys; support allowance; admin MFA'
SELECT t_as('00000000-0000-0000-0000-00000000000c');
SET ROLE authenticated;
DO $$ DECLARE cid uuid; rid uuid; r jsonb; BEGIN
  INSERT INTO complaints (user_id, user_name, subject, description, category) VALUES (auth.uid(), 'Cathy', 'Overcharged', 'The driver asked me for 2000 more', 'payment') RETURNING id INTO cid;
  UPDATE complaints SET ai_priority = 'urgent', ai_route = 'police_report_advised' WHERE id = cid;
  IF (SELECT ai_priority FROM complaints WHERE id = cid) IS NOT NULL THEN PERFORM t_fail('client set AI triage fields'); END IF;
  IF (complaint_triage_context(cid) ->> 'category') <> 'payment' THEN PERFORM t_fail('triage context wrong'); END IF;
  BEGIN PERFORM record_complaint_triage(cid, '{"priority":"low"}'); PERFORM t_fail('client recorded a triage'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  -- archive: own trip only
  SELECT id INTO rid FROM ride_requests WHERE user_id = auth.uid() LIMIT 1;
  IF rid IS NOT NULL THEN INSERT INTO trip_archive (user_id, ride_id) VALUES (auth.uid(), rid); END IF;
  SELECT id INTO rid FROM ride_requests WHERE user_id IS DISTINCT FROM auth.uid() LIMIT 1;
  IF rid IS NOT NULL THEN
    BEGIN INSERT INTO trip_archive (user_id, ride_id) VALUES (auth.uid(), rid); PERFORM t_fail('archived someone else''s trip'); EXCEPTION WHEN insufficient_privilege OR check_violation THEN NULL; END;
  END IF;
  -- card top-up: accepted, recorded as a card attempt
  r := start_payment('wallet_topup', 'card', '6 70 00 00 00', 5000);
  IF (SELECT operator FROM payment_attempts WHERE reference = r ->> 'reference') <> 'card' THEN PERFORM t_fail('card attempt not recorded'); END IF;
  BEGIN PERFORM start_payment('wallet_topup', 'visa', '6 70 00 00 00', 5000); PERFORM t_fail('unknown operator accepted'); EXCEPTION WHEN OTHERS THEN NULL; END;
  -- survey: one per round, role and scores cleaned
  INSERT INTO survey_responses (survey_key, nps, scores, comment, role) VALUES ('pulse-test', 4, '{"price":2,"hack":9,"ease":7}', '  Too expensive ', 'admin');
  IF (SELECT role FROM survey_responses WHERE user_id = auth.uid() AND survey_key = 'pulse-test') <> 'customer' THEN PERFORM t_fail('survey role not from profile'); END IF;
  IF (SELECT scores FROM survey_responses WHERE user_id = auth.uid() AND survey_key = 'pulse-test') <> '{"price":2}'::jsonb THEN PERFORM t_fail('survey scores not cleaned'); END IF;
  BEGIN INSERT INTO survey_responses (survey_key, nps) VALUES ('pulse-test', 9); PERFORM t_fail('second answer accepted'); EXCEPTION WHEN unique_violation THEN NULL; END;
  BEGIN PERFORM survey_summary(90); PERFORM t_fail('customer read survey summary'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF (support_assist_allowance() ->> 'allowed')::boolean IS NOT TRUE THEN PERFORM t_fail('support allowance refused'); END IF;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-00000000000f');
SET ROLE authenticated;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM survey_responses WHERE survey_key = 'pulse-test') THEN PERFORM t_fail('read another user''s survey'); END IF;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-00000000000a');
SET ROLE authenticated;
DO $$ DECLARE s jsonb; BEGIN
  s := survey_summary(90);
  IF (s ->> 'responses')::int < 1 OR (s ->> 'detractors')::int < 1 THEN PERFORM t_fail('survey summary wrong'); END IF;
  IF s::text LIKE '%Cathy%' THEN PERFORM t_fail('survey summary leaks names'); END IF;
END $$;
RESET ROLE;
-- An admin with a verified second factor is not an admin until the session passed it.
INSERT INTO auth.mfa_factors (user_id, status) VALUES ('00000000-0000-0000-0000-00000000000a', 'verified');
SELECT t_as('00000000-0000-0000-0000-00000000000a');
SET ROLE authenticated;
DO $$ BEGIN
  IF is_admin() THEN PERFORM t_fail('admin powers without the second step'); END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000000a', 'role', 'authenticated', 'aal', 'aal2')::text, false);
  IF NOT is_admin() THEN PERFORM t_fail('aal2 admin refused'); END IF;
  IF (mfa_overview() ->> 'admins_with_mfa')::int <> 1 THEN PERFORM t_fail('mfa overview wrong'); END IF;
END $$;
RESET ROLE;
DELETE FROM auth.mfa_factors;

\echo '30. Booking by WhatsApp, SMS, USSD and phone: server only, priced on the server, status messages queued'
RESET ROLE;
UPDATE ride_requests SET status = 'cancelled' WHERE user_id = '00000000-0000-0000-0000-00000000000f' AND status IN ('searching', 'accepted', 'arrived', 'in_progress');
UPDATE profiles SET phone = '+237 690 11 22 33' WHERE id = '00000000-0000-0000-0000-00000000000f';
INSERT INTO cameroonian_locations (name, city, latitude, longitude, is_popular) VALUES ('Akwa Test', 'Douala', 4.0500, 9.7000, true), ('Bonamoussadi Test', 'Douala', 4.0900, 9.7400, true), ('Rond-point Déïdo Test', 'Douala', 4.0600, 9.7100, false) ON CONFLICT (name, city) DO NOTHING;
SELECT t_as('00000000-0000-0000-0000-00000000000f');
SET ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM channel_book('whatsapp', '237690112233', 'moto', 'A', 4.05, 9.70, 'B', 4.09, 9.74); PERFORM t_fail('client booked through a channel function'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM channel_ride_status('237690112233'); PERFORM t_fail('client read a channel status'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SET ROLE service_role;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', false);
DO $$ DECLARE b jsonb; s jsonb; q jsonb; rid uuid; BEGIN
  IF channel_user('6 90 11 22 33') IS DISTINCT FROM '00000000-0000-0000-0000-00000000000f' THEN PERFORM t_fail('number not recognised'); END IF;
  IF channel_user('237699999999') IS NOT NULL THEN PERFORM t_fail('unknown number matched'); END IF;
  IF (SELECT count(*) FROM channel_find_place('akwa test')) <> 1 THEN PERFORM t_fail('place not found'); END IF;
  IF NOT EXISTS (SELECT 1 FROM channel_find_place('rond point deido test')) THEN PERFORM t_fail('accent-free place not found'); END IF;
  q := channel_quote(4.05, 9.70, 4.09, 9.74);
  IF (q -> 'prices' ->> 'moto')::int <= 0 OR (q -> 'prices' ->> 'standard')::int <= (q -> 'prices' ->> 'moto')::int THEN PERFORM t_fail('channel prices wrong'); END IF;
  b := channel_book('whatsapp', '+237690112233', 'moto', 'Akwa Test, Douala', 4.05, 9.70, 'Bonamoussadi Test, Douala', 4.09, 9.74);
  rid := (b ->> 'ride_id')::uuid;
  IF (b ->> 'fare')::int <> (q -> 'prices' ->> 'moto')::int OR b ->> 'pin' IS NOT NULL THEN PERFORM t_fail('channel booking fare wrong, or PIN given before a driver accepted'); END IF;
  IF (SELECT booking_channel FROM ride_requests WHERE id = rid) <> 'whatsapp' THEN PERFORM t_fail('channel not recorded'); END IF;
  BEGIN PERFORM channel_book('sms', '237690112233', 'moto', 'A', 4.05, 9.70, 'B', 4.09, 9.74); PERFORM t_fail('second active booking accepted'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'ACTIVE_RIDE%' THEN RAISE; END IF; END;
  BEGIN PERFORM channel_book('sms', '237699999999', 'moto', 'A', 4.05, 9.70, 'B', 4.09, 9.74); PERFORM t_fail('unknown number booked'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'UNKNOWN_NUMBER%' THEN RAISE; END IF; END;
  s := channel_ride_status('237690112233');
  IF NOT (s ->> 'active')::boolean OR s ->> 'pin' IS NOT NULL THEN PERFORM t_fail('channel status wrong'); END IF;
  PERFORM channel_save_session('whatsapp', '237690112233', '{}');
  UPDATE ride_requests SET status = 'accepted', driver_id = '00000000-0000-0000-0000-00000000000d' WHERE id = rid;
  IF channel_ride_status('237690112233') ->> 'pin' !~ '^\d{4}$' THEN PERFORM t_fail('channel status has no PIN once accepted'); END IF;
  IF NOT EXISTS (SELECT 1 FROM channel_outbox WHERE ride_id = rid AND channel = 'whatsapp' AND body LIKE '%PIN%') THEN PERFORM t_fail('no status message queued'); END IF;
  IF (SELECT count(*) FROM channel_outbox_take(10)) < 1 THEN PERFORM t_fail('outbox not taken'); END IF;
  IF NOT (channel_cancel('237690112233') ->> 'cancelled')::boolean THEN PERFORM t_fail('channel cancel failed'); END IF;
  PERFORM channel_save_session('sms', '237690112233', '{"step":"pickup"}');
  IF channel_session('sms', '+237 6 90 11 22 33') -> 'state' ->> 'step' <> 'pickup' THEN PERFORM t_fail('session not kept'); END IF;
END $$;
RESET ROLE;

\echo '31. Country rollout: checklist gates pilot/live; users see only pilot and live countries'
SELECT t_as('00000000-0000-0000-0000-00000000000a');
SET ROLE authenticated;
DO $$ DECLARE r jsonb; BEGIN
  INSERT INTO countries (code, name, dial_code, currency_code, launch_status) VALUES ('td', 'Chad', '+235', 'XAF', 'planned');
  IF (SELECT count(*) FROM country_launch_tasks WHERE country_code = 'TD') < 10 THEN PERFORM t_fail('default checklist missing'); END IF;
  IF (SELECT is_active FROM countries WHERE code = 'TD') THEN PERFORM t_fail('planned country is active'); END IF;
  BEGIN UPDATE countries SET launch_status = 'live' WHERE code = 'TD'; PERFORM t_fail('status changed without the checklist'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN INSERT INTO countries (code, name, currency_code, launch_status) VALUES ('SN', 'Senegal', 'XAF', 'live'); PERFORM t_fail('country inserted as live'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM admin_set_country_status('TD', 'pilot'); PERFORM t_fail('pilot with open checklist'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'CHECKLIST_OPEN%' THEN RAISE; END IF; END;
  UPDATE country_launch_tasks SET done = true WHERE country_code = 'TD';
  IF EXISTS (SELECT 1 FROM country_launch_tasks WHERE country_code = 'TD' AND (done_at IS NULL OR done_by IS NULL)) THEN PERFORM t_fail('task not stamped'); END IF;
  PERFORM admin_set_country_status('TD', 'pilot', 'N''Djamena pilot');
  IF NOT (SELECT is_active FROM countries WHERE code = 'TD') THEN PERFORM t_fail('pilot country not active'); END IF;
  BEGIN PERFORM admin_set_country_status('CM', 'paused'); PERFORM t_fail('default country paused'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'DEFAULT_COUNTRY%' THEN RAISE; END IF; END;
  r := admin_country_readiness();
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r) e WHERE e ->> 'code' = 'TD' AND (e ->> 'required_open')::int = 0) THEN PERFORM t_fail('readiness wrong'); END IF;
  PERFORM admin_set_country_status('TD', 'paused');
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-00000000000c');
SET ROLE authenticated;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM countries WHERE code = 'TD') THEN PERFORM t_fail('paused country visible to users'); END IF;
  IF EXISTS (SELECT 1 FROM country_launch_tasks) THEN PERFORM t_fail('user read launch tasks'); END IF;
  BEGIN PERFORM admin_country_readiness(); PERFORM t_fail('user read readiness'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM admin_set_country_status('CM', 'live'); PERFORM t_fail('user changed a country'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

\echo '32. Driver money (digital earnings, payouts), training certificates, accident reports'
RESET ROLE;
UPDATE ride_requests SET status = 'cancelled' WHERE driver_id = '00000000-0000-0000-0000-00000000000d' AND status IN ('searching', 'accepted', 'arrived', 'in_progress');
UPDATE ride_requests SET status = 'cancelled' WHERE user_id = '00000000-0000-0000-0000-00000000000c' AND status IN ('searching', 'accepted', 'arrived', 'in_progress');
DO $$ DECLARE rid uuid; bal0 int; bal1 int; BEGIN
  SELECT coalesce(wallet_balance, 0) INTO bal0 FROM profiles WHERE id = '00000000-0000-0000-0000-00000000000d';
  INSERT INTO ride_requests (pickup, destination, vehicle_type, fare, user_id, driver_id, status, payment_method, payment_status, service_type)
  VALUES ('Akwa', 'Deido', 'Car', 4000, '00000000-0000-0000-0000-00000000000c', '00000000-0000-0000-0000-00000000000d', 'in_progress', 'MTN MoMo', 'pending', 'standard') RETURNING id INTO rid;
  UPDATE ride_requests SET status = 'completed' WHERE id = rid;
  SELECT coalesce(wallet_balance, 0) INTO bal1 FROM profiles WHERE id = '00000000-0000-0000-0000-00000000000d';
  IF bal1 <> bal0 THEN PERFORM t_fail('unpaid digital trip credited'); END IF;
  UPDATE ride_requests SET payment_status = 'paid' WHERE id = rid;
  SELECT coalesce(wallet_balance, 0) INTO bal1 FROM profiles WHERE id = '00000000-0000-0000-0000-00000000000d';
  IF bal1 - bal0 <> (SELECT amount FROM driver_earnings WHERE ride_id = rid) OR bal1 = bal0 THEN PERFORM t_fail('digital earning not credited'); END IF;
  UPDATE ride_requests SET payment_status = 'paid', fare = fare WHERE id = rid;
  PERFORM settle_driver_trip(rid);
  IF (SELECT count(*) FROM driver_settlements WHERE ride_id = rid) <> 1 OR (SELECT coalesce(wallet_balance, 0) FROM profiles WHERE id = '00000000-0000-0000-0000-00000000000d') <> bal1 THEN PERFORM t_fail('earning credited twice'); END IF;
  -- cash trips stay with the driver
  INSERT INTO ride_requests (pickup, destination, vehicle_type, fare, user_id, driver_id, status, payment_method, payment_status, service_type)
  VALUES ('Akwa', 'Bonapriso', 'Car', 3000, '00000000-0000-0000-0000-00000000000c', '00000000-0000-0000-0000-00000000000d', 'in_progress', 'Cash', 'paid', 'standard') RETURNING id INTO rid;
  UPDATE ride_requests SET status = 'completed' WHERE id = rid;
  IF EXISTS (SELECT 1 FROM driver_settlements WHERE ride_id = rid) THEN PERFORM t_fail('cash trip credited to the wallet'); END IF;
  UPDATE profiles SET wallet_balance = 5000 WHERE id = '00000000-0000-0000-0000-00000000000d';
END $$;
SELECT t_as('00000000-0000-0000-0000-00000000000d');
SET ROLE authenticated;
DO $$ DECLARE pid uuid; s jsonb; cat jsonb; m uuid; r jsonb; ctx jsonb; a jsonb; BEGIN
  BEGIN PERFORM request_payout(9000, 'mtn', '690000004'); PERFORM t_fail('payout above balance'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'INSUFFICIENT%' THEN RAISE; END IF; END;
  BEGIN PERFORM request_payout(500, 'mtn', '690000004'); PERFORM t_fail('payout below minimum'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'MIN_PAYOUT%' THEN RAISE; END IF; END;
  pid := request_payout(3000, 'mtn', '6 90 00 00 04');
  IF (SELECT wallet_balance FROM profiles WHERE id = auth.uid()) <> 2000 THEN PERFORM t_fail('payout not held'); END IF;
  BEGIN PERFORM request_payout(1000, 'orange', '690000004'); PERFORM t_fail('second open payout'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'PAYOUT_ALREADY%' THEN RAISE; END IF; END;
  BEGIN PERFORM admin_process_payout(pid, true, 'MP2612.1234'); PERFORM t_fail('driver paid own payout'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM cancel_payout(pid);
  IF (SELECT wallet_balance FROM profiles WHERE id = auth.uid()) <> 5000 THEN PERFORM t_fail('cancelled payout not returned'); END IF;
  pid := request_payout(2000, 'orange', '690000004');
  INSERT INTO t_ids VALUES ('payout', NULL) ON CONFLICT DO NOTHING;
  UPDATE t_ids SET name = 'payout:' || pid WHERE name = 'payout';
  s := driver_wallet_summary();
  IF (s ->> 'pending_payout')::int <> 2000 OR jsonb_array_length(s -> 'daily_14') <> 14 THEN PERFORM t_fail('wallet summary wrong'); END IF;
  -- training: answers never sent, graded on the server, certificate raises quality
  cat := training_catalog();
  IF jsonb_array_length(cat) < 5 OR (cat -> 0 -> 'questions' -> 0) ? 'answer' THEN PERFORM t_fail('training catalog leaks answers'); END IF;
  IF EXISTS (SELECT 1 FROM training_modules) THEN PERFORM t_fail('driver read training answers'); END IF;
  SELECT (e ->> 'id')::uuid INTO m FROM jsonb_array_elements(cat) e WHERE e ->> 'slug' = 'defensive-driving';
  r := submit_training_quiz(m, ARRAY[0, 0, 0]);
  IF (r ->> 'passed')::boolean THEN PERFORM t_fail('wrong answers passed'); END IF;
  r := submit_training_quiz(m, ARRAY[2, 1, 0]);
  IF NOT (r ->> 'passed')::boolean THEN PERFORM t_fail('right answers failed'); END IF;
  IF (driver_quality() ->> 'certificates')::int <> 1 THEN PERFORM t_fail('certificate not counted in quality'); END IF;
  BEGIN PERFORM submit_training_quiz(m, ARRAY[1]); PERFORM t_fail('incomplete quiz accepted'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'ANSWER_EVERY%' THEN RAISE; END IF; END;
  -- accident report and public share link
  ctx := driver_accident_context();
  IF ctx -> 'driver' IS NULL THEN PERFORM t_fail('accident context missing'); END IF;
  a := create_accident_report('{"injuries":"minor","location_text":"Carrefour Ndokoti","lat":4.04,"lng":9.74,"police_called":true,"other_party":{"name":"Paul","plate":"LT 123 AB"},"description":"Rear-ended at the lights"}');
  IF length(a ->> 'token') < 32 THEN PERFORM t_fail('no share token'); END IF;
  IF NOT EXISTS (SELECT 1 FROM incident_reports WHERE id = (SELECT incident_id FROM accident_reports WHERE id = (a ->> 'id')::uuid) AND category = 'accident' AND risk_level = 'high') THEN PERFORM t_fail('accident incident missing'); END IF;
  PERFORM record_accident_share((a ->> 'id')::uuid, 'insurer', 'sms');
  INSERT INTO t_ids VALUES ('acc', NULL) ON CONFLICT DO NOTHING;
  UPDATE t_ids SET name = 'acc:' || (a ->> 'token') WHERE name = 'acc';
END $$;
RESET ROLE;
GRANT SELECT ON t_ids TO anon;
SET ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', false);
DO $$ DECLARE tok text := (SELECT substr(name, 5) FROM t_ids WHERE name LIKE 'acc:%' LIMIT 1); r jsonb; BEGIN
  r := accident_report_public(tok);
  IF r IS NULL OR r -> 'other_party' ->> 'plate' <> 'LT 123 AB' THEN PERFORM t_fail('public accident page missing'); END IF;
  IF accident_report_public('nope') IS NOT NULL OR accident_report_public(substr(tok, 1, 30)) IS NOT NULL THEN PERFORM t_fail('bad token accepted'); END IF;
  BEGIN PERFORM 1 FROM accident_reports; PERFORM t_fail('anon read accident table'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-00000000000a');
SET ROLE authenticated;
DO $$ DECLARE pid uuid := (SELECT substr(name, 8)::uuid FROM t_ids WHERE name LIKE 'payout:%' LIMIT 1); BEGIN
  BEGIN PERFORM admin_process_payout(pid, true, NULL); PERFORM t_fail('paid without reference'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'REFERENCE%' THEN RAISE; END IF; END;
  PERFORM admin_process_payout(pid, true, 'OM-REF-7781');
  IF (SELECT status FROM driver_payouts WHERE id = pid) <> 'paid' THEN PERFORM t_fail('payout not marked paid'); END IF;
  IF (SELECT status FROM wallet_transactions WHERE reference = 'PO-' || upper(substr(replace(pid::text, '-', ''), 1, 12))) <> 'completed' THEN PERFORM t_fail('payout transaction not completed'); END IF;
END $$;
RESET ROLE;

\echo '33. Trip receipts (fare breakdown) and driver tax statements'
SELECT t_as('00000000-0000-0000-0000-00000000000d');
SET ROLE authenticated;
DO $$ DECLARE r trip_receipts%ROWTYPE; f jsonb; st jsonb; BEGIN
  SELECT * INTO r FROM trip_receipts WHERE driver_id = auth.uid() ORDER BY issued_at DESC LIMIT 1;
  IF r.ride_id IS NULL THEN PERFORM t_fail('no receipt for completed trip'); END IF;
  IF r.receipt_no !~ '^MBX-\d{4}-\d{6}$' THEN PERFORM t_fail('receipt number format'); END IF;
  IF r.base_fare + r.distance_amount + r.time_amount + r.minimum_topup + r.adjustment <> r.fare THEN PERFORM t_fail('fare breakdown does not add up'); END IF;
  IF r.fare - r.commission <> r.driver_earning THEN PERFORM t_fail('earning breakdown does not add up'); END IF;
  UPDATE profiles SET tax_id = 'M012345678901X' WHERE id = auth.uid();
  f := driver_finances(current_date - 30, current_date);
  IF (f ->> 'trips')::int < 1 OR (f ->> 'gross_fares')::int - (f ->> 'commission')::int <> (f ->> 'net_earnings')::int THEN PERFORM t_fail('finances do not add up'); END IF;
  IF f -> 'driver' ->> 'tax_id' <> 'M012345678901X' THEN PERFORM t_fail('tax id missing'); END IF;
  BEGIN PERFORM driver_finances(current_date - 1000, current_date); PERFORM t_fail('period too long accepted'); EXCEPTION WHEN raise_exception THEN NULL; END;
  st := create_tax_statement(current_date - 30, current_date);
  INSERT INTO t_ids VALUES ('stmt:' || (st ->> 'token'), NULL);
  INSERT INTO t_ids VALUES ('code:' || (st ->> 'verify_code'), NULL);
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-00000000000f');
SET ROLE authenticated;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM trip_receipts WHERE driver_id = '00000000-0000-0000-0000-00000000000d' AND passenger_id IS DISTINCT FROM auth.uid()) THEN PERFORM t_fail('read another driver''s receipts'); END IF;
  IF EXISTS (SELECT 1 FROM tax_statements) THEN PERFORM t_fail('read another driver''s statement'); END IF;
END $$;
RESET ROLE;
SET ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', false);
DO $$ DECLARE tok text := (SELECT substr(name, 6) FROM t_ids WHERE name LIKE 'stmt:%' LIMIT 1); code text := (SELECT substr(name, 6) FROM t_ids WHERE name LIKE 'code:%' LIMIT 1); BEGIN
  IF verify_tax_statement(tok) IS NULL OR verify_tax_statement(lower(code)) IS NULL THEN PERFORM t_fail('statement not verifiable'); END IF;
  IF verify_tax_statement('ABC') IS NOT NULL THEN PERFORM t_fail('bad code verified'); END IF;
END $$;
RESET ROLE;

\echo '34. Errands: wallet hold and capture, shopper flow, delivery code, gas/water, paid for someone else, moving, server-only parts'
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000ee001', 'ee1@test', '{"full_name":"Esther Buyer","role":"customer","phone":"+237690000301"}'),
  ('00000000-0000-0000-0000-0000000ee002', 'ee2@test', '{"full_name":"Eric Shopper","role":"driver","phone":"+237690000302"}'),
  ('00000000-0000-0000-0000-0000000ee003', 'ee3@test', '{"full_name":"Elie Pending","role":"driver","phone":"+237690000303"}'),
  ('00000000-0000-0000-0000-0000000ee004', 'ee4@test', '{"full_name":"Emma Mover","role":"driver","phone":"+237690000304"}'),
  ('00000000-0000-0000-0000-0000000ee005', 'ee5@test', '{"full_name":"Enzo Other","role":"customer","phone":"+237690000305"}');
UPDATE profiles SET wallet_balance = 200000 WHERE id = '00000000-0000-0000-0000-0000000ee001';
UPDATE profiles SET provider_status = 'active', vehicle_type = 'Moto', wallet_balance = 0 WHERE id = '00000000-0000-0000-0000-0000000ee002';
UPDATE profiles SET provider_status = 'under_review', vehicle_type = 'Car' WHERE id = '00000000-0000-0000-0000-0000000ee003';
UPDATE profiles SET provider_status = 'active', vehicle_type = 'Truck (camion 3.5 t)' WHERE id = '00000000-0000-0000-0000-0000000ee004';
INSERT INTO market_prices (name, unit, price, aliases) VALUES ('Riz', 'kg', 650, '{rice}'), ('Tomates', 'tas', 500, '{tomato,tomatoes}');
INSERT INTO errand_catalog (id, kind, name, unit, price, cycle_days) VALUES ('c0000000-0000-4000-8000-0000000000a1', 'gas', 'Gaz 12,5 kg (recharge)', 'bouteille', 6500, 30);
CREATE TEMP TABLE t_err (k text PRIMARY KEY, v text);
GRANT ALL ON t_err TO authenticated, anon;

SELECT t_as('00000000-0000-0000-0000-0000000ee003');
SET ROLE authenticated;
DO $$ BEGIN
  BEGIN UPDATE profiles SET errands_enabled = true WHERE id = auth.uid(); PERFORM t_fail('unapproved driver switched errands on'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000ee002');
SET ROLE authenticated;
UPDATE profiles SET errands_enabled = true WHERE id = auth.uid();
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000ee004');
SET ROLE authenticated;
UPDATE profiles SET errands_enabled = true WHERE id = auth.uid();
RESET ROLE;

-- Market basket: quote, hold, no direct writes.
SELECT t_as('00000000-0000-0000-0000-0000000ee001');
SET ROLE authenticated;
DO $$ DECLARE q jsonb; r jsonb; bal int; items jsonb := '[{"name":"Riz","qty":2,"unit":"kg"},{"name":"tomatoes","qty":1},{"name":"Truffes noires","est_price":2000}]';
  p jsonb;
BEGIN
  p := jsonb_build_object('kind', 'market', 'items', items, 'address', 'Bonapriso, Douala', 'lat', 4.0300, 'lng', 9.6950,
                          'market_name', 'Marché Central', 'market_lat', 4.0480, 'market_lng', 9.7070);
  q := errand_quote(p);
  IF (q ->> 'estimate')::int <> 1300 + 500 + 2000 THEN PERFORM t_fail('estimate wrong: ' || (q ->> 'estimate')); END IF;
  IF (q ->> 'hold')::int <> round50(3800 * 1.15) + (q ->> 'delivery_fee')::int + (q ->> 'service_fee')::int THEN PERFORM t_fail('hold wrong'); END IF;
  IF (q ->> 'service_fee')::int <> 300 THEN PERFORM t_fail('service minimum not applied'); END IF;
  BEGIN PERFORM create_errand(p || '{"payment_method":"cash"}'); PERFORM t_fail('cash accepted for a market basket'); EXCEPTION WHEN raise_exception THEN NULL; END;
  r := create_errand(p);
  SELECT wallet_balance INTO bal FROM profiles WHERE id = auth.uid();
  IF bal <> 200000 - (r ->> 'hold')::int THEN PERFORM t_fail('hold not taken from the wallet'); END IF;
  IF NOT EXISTS (SELECT 1 FROM wallet_transactions WHERE errand_id = (r ->> 'id')::uuid AND reference LIKE 'ERH-%') THEN PERFORM t_fail('no hold transaction'); END IF;
  INSERT INTO t_err VALUES ('market', r ->> 'id'), ('hold', r ->> 'hold');
  BEGIN UPDATE errands SET status = 'delivered', hold_amount = 1 WHERE id = (r ->> 'id')::uuid; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF (SELECT status FROM errands WHERE id = (r ->> 'id')::uuid) <> 'searching' THEN PERFORM t_fail('customer changed an errand directly'); END IF;
  BEGIN PERFORM errand_wallet(auth.uid(), NULL, 'credit', 1000, 'X', 'x', 'x'); PERFORM t_fail('errand_wallet callable'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM channel_errand_create('237690000301', 'sms', p); PERFORM t_fail('channel errand callable by a user'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- Who sees the open errand.
SELECT t_as('00000000-0000-0000-0000-0000000ee005');
SET ROLE authenticated;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM errands) OR EXISTS (SELECT 1 FROM errand_items) THEN PERFORM t_fail('another customer sees an errand'); END IF; END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000ee003');
SET ROLE authenticated;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM errands) THEN PERFORM t_fail('unapproved driver sees open errands'); END IF; END $$;
RESET ROLE;

-- Shopper flow.
SELECT t_as('00000000-0000-0000-0000-0000000ee002');
SET ROLE authenticated;
DO $$ DECLARE eid uuid := (SELECT v::uuid FROM t_err WHERE k = 'market'); i record; BEGIN
  IF NOT EXISTS (SELECT 1 FROM errands WHERE id = eid) THEN PERFORM t_fail('errands driver cannot see the open errand'); END IF;
  IF EXISTS (SELECT 1 FROM errand_codes) THEN PERFORM t_fail('driver reads the delivery code'); END IF;
  PERFORM accept_errand(eid);
  BEGIN PERFORM submit_errand_basket(eid); PERFORM t_fail('basket sent before shopping'); EXCEPTION WHEN raise_exception THEN NULL; END;
  PERFORM start_errand_shopping(eid);
  FOR i IN SELECT * FROM errand_items WHERE errand_id = eid ORDER BY position LOOP
    IF i.name = 'Riz' THEN PERFORM update_errand_item(i.id, 'found', 1400, eid || '/riz.jpg');
    ELSIF i.name = 'tomatoes' THEN PERFORM update_errand_item(i.id, 'found', 900, NULL);
    ELSE
      BEGIN PERFORM submit_errand_basket(eid); PERFORM t_fail('basket sent with a pending item'); EXCEPTION WHEN raise_exception THEN NULL; END;
      PERFORM update_errand_item(i.id, 'unavailable');
    END IF;
  END LOOP;
  BEGIN PERFORM update_errand_item((SELECT id FROM errand_items WHERE errand_id = eid AND name = 'Riz'), 'found', 1400, 'other-errand/x.jpg'); PERFORM t_fail('photo outside the errand folder'); EXCEPTION WHEN raise_exception THEN NULL; END;
  IF (SELECT price_flag FROM errand_items WHERE errand_id = eid AND name = 'tomatoes') IS NOT TRUE THEN PERFORM t_fail('high price not flagged'); END IF;
  IF (SELECT price_flag FROM errand_items WHERE errand_id = eid AND name = 'Riz') THEN PERFORM t_fail('normal price flagged'); END IF;
  IF (submit_errand_basket(eid) ->> 'goods_total')::int <> 2300 THEN PERFORM t_fail('basket total wrong'); END IF;
  BEGIN PERFORM start_errand_delivery(eid); PERFORM t_fail('left before approval'); EXCEPTION WHEN raise_exception THEN NULL; END;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000ee001');
SET ROLE authenticated;
DO $$ DECLARE eid uuid := (SELECT v::uuid FROM t_err WHERE k = 'market'); r jsonb; e errands%ROWTYPE; BEGIN
  r := approve_errand(eid);
  SELECT * INTO e FROM errands WHERE id = eid;
  IF e.charged_amount <> 2300 + e.delivery_fee + e.service_fee OR e.payment_status <> 'charged' THEN PERFORM t_fail('capture wrong'); END IF;
  IF (SELECT wallet_balance FROM profiles WHERE id = auth.uid()) <> 200000 - e.charged_amount THEN PERFORM t_fail('unused hold not released'); END IF;
  BEGIN PERFORM cancel_errand(eid); PERFORM t_fail('cancelled after approval'); EXCEPTION WHEN raise_exception THEN NULL; END;
  INSERT INTO t_err VALUES ('code', (SELECT code FROM errand_codes WHERE errand_id = eid));
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000ee002');
SET ROLE authenticated;
DO $$ DECLARE eid uuid := (SELECT v::uuid FROM t_err WHERE k = 'market'); c text := (SELECT v FROM t_err WHERE k = 'code'); e errands%ROWTYPE; BEGIN
  PERFORM start_errand_delivery(eid, eid || '/receipt.jpg');
  BEGIN PERFORM complete_errand(eid, c); PERFORM t_fail('handed over before saying "at the door"'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'AT_DOOR_FIRST%' THEN RAISE; END IF; END;
  PERFORM errand_at_door(eid);
  IF complete_errand(eid, CASE WHEN c = '0000' THEN '1111' ELSE '0000' END) ->> 'status' <> 'wrong_code' THEN PERFORM t_fail('wrong code accepted'); END IF;
  IF (complete_errand(eid, CASE WHEN c = '0000' THEN '1111' ELSE '0000' END) ->> 'remaining')::int <> 3 THEN PERFORM t_fail('wrong codes not counted'); END IF;
  PERFORM complete_errand(eid, c, eid || '/door.jpg');
  SELECT * INTO e FROM errands WHERE id = eid;
  IF e.status <> 'delivered' OR e.driver_earning IS NULL THEN PERFORM t_fail('not delivered'); END IF;
  IF (SELECT wallet_balance FROM profiles WHERE id = auth.uid()) <> 2300 + e.driver_earning THEN PERFORM t_fail('driver not reimbursed for goods + share'); END IF;
  IF e.commission <> e.delivery_fee - e.driver_earning + e.service_fee THEN PERFORM t_fail('commission wrong'); END IF;
END $$;
RESET ROLE;

-- Gas in cash, reminders.
SELECT t_as('00000000-0000-0000-0000-0000000ee001');
SET ROLE authenticated;
DO $$ DECLARE r jsonb; bal int := (SELECT wallet_balance FROM profiles WHERE id = auth.uid()); BEGIN
  BEGIN PERFORM create_errand('{"kind":"essentials","items":[{"name":"Gaz maison"}],"address":"Akwa"}'); PERFORM t_fail('free text accepted for gas'); EXCEPTION WHEN raise_exception THEN NULL; END;
  r := create_errand('{"kind":"essentials","items":[{"catalog_id":"c0000000-0000-4000-8000-0000000000a1"}],"address":"Akwa, Douala","payment_method":"cash"}');
  IF (SELECT wallet_balance FROM profiles WHERE id = auth.uid()) <> bal THEN PERFORM t_fail('cash errand touched the wallet'); END IF;
  INSERT INTO t_err VALUES ('gas', r ->> 'id');
  INSERT INTO t_err VALUES ('gascode', (SELECT code FROM errand_codes WHERE errand_id = (r ->> 'id')::uuid));
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000ee002');
SET ROLE authenticated;
DO $$ DECLARE eid uuid := (SELECT v::uuid FROM t_err WHERE k = 'gas'); before int := (SELECT wallet_balance FROM profiles WHERE id = auth.uid()); BEGIN
  PERFORM accept_errand(eid);
  BEGIN PERFORM start_errand_shopping(eid); PERFORM t_fail('shopping step on gas'); EXCEPTION WHEN raise_exception THEN NULL; END;
  PERFORM start_errand_delivery(eid);
  PERFORM errand_at_door(eid);
  PERFORM complete_errand(eid, t_code(eid));
  IF (SELECT payment_status FROM errands WHERE id = eid) <> 'cash_paid' THEN PERFORM t_fail('cash not recorded'); END IF;
  IF (SELECT wallet_balance FROM profiles WHERE id = auth.uid()) <> before THEN PERFORM t_fail('cash errand credited the driver wallet'); END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT next_due FROM household_cycles WHERE user_id = '00000000-0000-0000-0000-0000000ee001' AND kind = 'gas') <> current_date + 30 THEN PERFORM t_fail('gas cycle not learnt'); END IF;
  UPDATE household_cycles SET next_due = current_date + 1 WHERE user_id = '00000000-0000-0000-0000-0000000ee001';
  IF queue_household_reminders() <> 1 THEN PERFORM t_fail('reminder not queued'); END IF;
  IF queue_household_reminders() <> 0 THEN PERFORM t_fail('reminder queued twice'); END IF;
  IF NOT EXISTS (SELECT 1 FROM channel_outbox WHERE phone = '237690000301' AND body LIKE '%GAZ%') THEN PERFORM t_fail('reminder text missing'); END IF;
END $$;

-- Paid for someone else; recipient page; cancel refunds.
SELECT t_as('00000000-0000-0000-0000-0000000ee001');
SET ROLE authenticated;
DO $$ DECLARE r jsonb; r2 jsonb; bal int; BEGIN
  BEGIN PERFORM create_errand('{"kind":"market","items":[{"name":"Riz"}],"address":"Deido","for_someone_else":true}'); PERFORM t_fail('no recipient accepted'); EXCEPTION WHEN raise_exception THEN NULL; END;
  r := create_errand('{"kind":"market","items":[{"name":"Riz","qty":5}],"address":"Deido, Douala","for_someone_else":true,"recipient_name":"Maman Ngo","recipient_phone":"6 90 00 03 99"}');
  INSERT INTO t_err VALUES ('gift', r ->> 'id'), ('token', r ->> 'track_token');
  bal := (SELECT wallet_balance FROM profiles WHERE id = auth.uid());
  r2 := create_errand('{"kind":"market","items":[{"name":"Tomates"}],"address":"Akwa"}');
  PERFORM cancel_errand((r2 ->> 'id')::uuid);
  IF (SELECT wallet_balance FROM profiles WHERE id = auth.uid()) <> bal THEN PERFORM t_fail('cancel did not refund the hold'); END IF;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000ee002');
SET ROLE authenticated;
SELECT accept_errand((SELECT v::uuid FROM t_err WHERE k = 'gift'));
RESET ROLE;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM channel_outbox WHERE phone = '237690000399' AND body LIKE '%Code de livraison%' AND body LIKE '%?errand=%') THEN PERFORM t_fail('recipient SMS missing'); END IF;
END $$;
SET ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', false);
DO $$ DECLARE tok text := (SELECT v FROM t_err WHERE k = 'token'); r jsonb; BEGIN
  r := errand_public(tok);
  IF r IS NULL OR r ->> 'status' <> 'accepted' OR r ->> 'recipient' <> 'Maman' THEN PERFORM t_fail('recipient page wrong'); END IF;
  IF r::text LIKE '%690000%' THEN PERFORM t_fail('recipient page shows a phone number'); END IF;
  IF errand_public(substr(tok, 1, 63) || 'x') IS NOT NULL THEN PERFORM t_fail('bad token accepted'); END IF;
  BEGIN PERFORM 1 FROM errands; PERFORM t_fail('anon reads errands'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- Moving: only van/truck drivers see it.
SELECT t_as('00000000-0000-0000-0000-0000000ee001');
SET ROLE authenticated;
DO $$ DECLARE q jsonb; r jsonb; BEGIN
  q := errand_quote('{"kind":"moving","address":"Bonamoussadi, Douala","lat":4.09,"lng":9.74,"details":{"from_address":"Akwa","from_lat":4.0511,"from_lng":9.7043,"volume_m3":12,"helpers":2,"floors_from":2,"floors_to":0}}');
  IF (q ->> 'delivery_fee')::int <> 45000 + 2 * 5000 + 2 * 1500 THEN PERFORM t_fail('moving price wrong: ' || (q ->> 'delivery_fee')); END IF;
  r := create_errand('{"kind":"moving","address":"Bonamoussadi, Douala","lat":4.09,"lng":9.74,"details":{"from_address":"Akwa","from_lat":4.0511,"from_lng":9.7043,"volume_m3":12,"helpers":2,"floors_from":2,"inventory":[{"name":"Lit","qty":1}]}}');
  INSERT INTO t_err VALUES ('move', r ->> 'id');
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000ee002');
SET ROLE authenticated;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM errands WHERE id = (SELECT v::uuid FROM t_err WHERE k = 'move')) THEN PERFORM t_fail('moto driver sees a moving job'); END IF; END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000ee004');
SET ROLE authenticated;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM errands WHERE id = (SELECT v::uuid FROM t_err WHERE k = 'move')) THEN PERFORM t_fail('truck driver cannot see the moving job'); END IF;
  PERFORM accept_errand((SELECT v::uuid FROM t_err WHERE k = 'move'));
END $$;
RESET ROLE;

-- Photos: only the errand's driver uploads into its folder.
SELECT t_as('00000000-0000-0000-0000-0000000ee005');
SET ROLE authenticated;
DO $$ BEGIN
  BEGIN INSERT INTO storage.objects (bucket_id, name) VALUES ('errand-photos', (SELECT v FROM t_err WHERE k = 'gift') || '/x.jpg'); PERFORM t_fail('stranger uploaded an errand photo'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000ee002');
SET ROLE authenticated;
INSERT INTO storage.objects (bucket_id, name) VALUES ('errand-photos', (SELECT v FROM t_err WHERE k = 'gift') || '/item1.jpg');
RESET ROLE;

-- Tips on errands: wallet tip goes to the driver, once, within limits.
SELECT t_as('00000000-0000-0000-0000-0000000ee005');
SET ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM add_errand_tip((SELECT v::uuid FROM t_err WHERE k = 'market'), 500, 'wallet'); PERFORM t_fail('stranger tipped an errand'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000ee001');
SET ROLE authenticated;
DO $$ DECLARE eid uuid := (SELECT v::uuid FROM t_err WHERE k = 'market'); drv_before int; me_before int := (SELECT wallet_balance FROM profiles WHERE id = auth.uid()); BEGIN
  SELECT wallet_balance INTO drv_before FROM profiles WHERE id = '00000000-0000-0000-0000-0000000ee002';
  BEGIN PERFORM add_errand_tip(eid, 50000, 'wallet'); PERFORM t_fail('tip above the cap accepted'); EXCEPTION WHEN raise_exception THEN NULL; END;
  PERFORM add_errand_tip(eid, 500, 'wallet', 'Merci !');
  IF (SELECT wallet_balance FROM profiles WHERE id = auth.uid()) <> me_before - 500 THEN PERFORM t_fail('tip not debited'); END IF;
  BEGIN PERFORM add_errand_tip(eid, 300, 'cash'); PERFORM t_fail('second tip accepted'); EXCEPTION WHEN raise_exception THEN NULL; END;
  BEGIN PERFORM add_errand_tip((SELECT v::uuid FROM t_err WHERE k = 'gift'), 300, 'cash'); PERFORM t_fail('tip before delivery accepted'); EXCEPTION WHEN raise_exception THEN NULL; END;
  IF errand_driver_name(eid) <> 'Eric' THEN PERFORM t_fail('driver name not shown to the customer'); END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM wallet_transactions WHERE user_id = '00000000-0000-0000-0000-0000000ee002' AND description LIKE 'Tip from Esther%' AND amount = 500) THEN PERFORM t_fail('driver did not receive the tip'); END IF;
END $$;

\echo '35. Partner vendors (application, contract, live shop, orders) and wallet gifts'
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000ff001', 'ff1@test', '{"full_name":"Fatou Baker","role":"customer","phone":"+237690000401"}'),
  ('00000000-0000-0000-0000-0000000ff002', 'ff2@test', '{"full_name":"Felix Client","role":"customer","phone":"+237690000402"}'),
  ('00000000-0000-0000-0000-0000000ff003', 'ff3@test', '{"full_name":"Fabrice Rider","role":"driver","phone":"+237690000403"}');
UPDATE profiles SET wallet_balance = 100000 WHERE id = '00000000-0000-0000-0000-0000000ff002';
UPDATE profiles SET provider_status = 'active', vehicle_type = 'Moto', errands_enabled = true, wallet_balance = 0 WHERE id = '00000000-0000-0000-0000-0000000ff003';
CREATE TEMP TABLE t_v (k text PRIMARY KEY, v text);
GRANT ALL ON t_v TO authenticated, anon;

SELECT t_as('00000000-0000-0000-0000-0000000ff001');
SET ROLE authenticated;
DO $$ DECLARE r jsonb; BEGIN
  r := apply_vendor('{"name":"Boulangerie Akwa","category":"bakery","address":"Rue Joss, Akwa, Douala","lat":4.0511,"lng":9.7043,"phone":"690000401","contact_name":"Fatou Baker","contact_title":"Gérante"}');
  INSERT INTO t_v VALUES ('vendor', r ->> 'id');
  BEGIN PERFORM apply_vendor('{"name":"Second","address":"Akwa","phone":"690000401","contact_name":"Fatou"}'); PERFORM t_fail('second application accepted'); EXCEPTION WHEN raise_exception THEN NULL; END;
  UPDATE vendors SET status = 'active', commission_pct = 0 WHERE id = (r ->> 'id')::uuid;
  IF (SELECT status FROM vendors WHERE id = (r ->> 'id')::uuid) <> 'applied' THEN PERFORM t_fail('vendor activated itself'); END IF;
  INSERT INTO vendor_products (vendor_id, section, name, price, unit) VALUES ((r ->> 'id')::uuid, 'Pains', 'Baguette', 150, 'pièce'), ((r ->> 'id')::uuid, 'Viennoiseries', 'Croissant', 300, 'pièce');
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000ff002');
SET ROLE authenticated;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM vendors) OR EXISTS (SELECT 1 FROM shops) OR EXISTS (SELECT 1 FROM vendor_products) THEN PERFORM t_fail('customer sees a shop that is not live'); END IF;
  BEGIN INSERT INTO vendor_products (vendor_id, name, price) VALUES ((SELECT v::uuid FROM t_v WHERE k = 'vendor'), 'Fake', 100); PERFORM t_fail('stranger added a product'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM save_vendor_contract((SELECT v::uuid FROM t_v WHERE k = 'vendor'), repeat('x', 300), '{}', 'ai'); PERFORM t_fail('non-admin drafted a contract'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM admin_vendor_settings('{"default_commission_pct": 1}'); PERFORM t_fail('non-admin changed partner settings'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-00000000000a');
SET ROLE authenticated;
DO $$ DECLARE vid uuid := (SELECT v::uuid FROM t_v WHERE k = 'vendor'); r jsonb; ctx jsonb; BEGIN
  ctx := vendor_contract_context(vid);
  r := admin_vendor_settings('{"company": {"rccm": "RC/DLA/2026/B/1234", "signatory": "A. Test", "evil": "x"}}');
  IF r -> 'company' ->> 'rccm' <> 'RC/DLA/2026/B/1234' OR r -> 'company' ->> 'name' <> 'MboaExpress' OR r -> 'company' ? 'evil' THEN PERFORM t_fail('company settings not merged safely'); END IF;
  BEGIN PERFORM admin_vendor_settings('{"default_commission_pct": 80}'); PERFORM t_fail('commission above 50 accepted'); EXCEPTION WHEN raise_exception THEN NULL; END;
  BEGIN PERFORM admin_vendor_settings('{"balance": 1}'); PERFORM t_fail('unknown partner setting accepted'); EXCEPTION WHEN raise_exception THEN NULL; END;
  IF (ctx -> 'terms' ->> 'commission_pct')::numeric <> 15 THEN PERFORM t_fail('default commission not 15'); END IF;
  r := save_vendor_contract(vid, 'CONTRAT DE PARTENARIAT ' || repeat('Article. ', 40), jsonb_build_object('commission_pct', 12, 'payout_frequency', 'weekly'), 'ai');
  INSERT INTO t_v VALUES ('contract', r ->> 'id');
  PERFORM update_vendor_contract((r ->> 'id')::uuid, 'CONTRAT DE PARTENARIAT (révisé) ' || repeat('Article. ', 40));
  BEGIN PERFORM admin_set_vendor(vid, '{"status":"active"}'); PERFORM t_fail('activated without a contract'); EXCEPTION WHEN raise_exception THEN NULL; END;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000ff001');
SET ROLE authenticated;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM vendor_contracts) THEN PERFORM t_fail('vendor sees an unapproved draft'); END IF; END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-00000000000a');
SET ROLE authenticated;
SELECT approve_vendor_contract((SELECT v::uuid FROM t_v WHERE k = 'contract'));
DO $$ BEGIN
  BEGIN PERFORM update_vendor_contract((SELECT v::uuid FROM t_v WHERE k = 'contract'), repeat('y', 300)); PERFORM t_fail('approved contract edited'); EXCEPTION WHEN raise_exception THEN NULL; END;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000ff001');
SET ROLE authenticated;
DO $$ DECLARE c vendor_contracts%ROWTYPE; BEGIN
  SELECT * INTO c FROM vendor_contracts WHERE id = (SELECT v::uuid FROM t_v WHERE k = 'contract');
  IF c.id IS NULL THEN PERFORM t_fail('vendor cannot read the approved contract'); END IF;
  BEGIN PERFORM accept_vendor_contract(c.id, 'deadbeef', 'Fatou Baker', 'Gérante', 'F. Baker'); PERFORM t_fail('stale text accepted'); EXCEPTION WHEN raise_exception THEN NULL; END;
  PERFORM accept_vendor_contract(c.id, c.body_hash, 'Fatou Baker', 'Gérante', 'F. Baker', '10.0.0.1', 'test');
  IF (SELECT status FROM vendors WHERE id = c.vendor_id) <> 'active' THEN PERFORM t_fail('shop not live after acceptance'); END IF;
  IF (SELECT commission_pct FROM vendors WHERE id = c.vendor_id) <> 12 THEN PERFORM t_fail('contract commission not applied'); END IF;
  PERFORM update_vendor_profile(c.vendor_id, '{"is_open":true,"prep_minutes":15}');
END $$;
RESET ROLE;

-- Ordering.
SELECT t_as('00000000-0000-0000-0000-0000000ff002');
SET ROLE authenticated;
DO $$ DECLARE vid uuid := (SELECT v::uuid FROM t_v WHERE k = 'vendor'); q jsonb; r jsonb; items jsonb; BEGIN
  IF NOT EXISTS (SELECT 1 FROM shops WHERE id = vid) THEN PERFORM t_fail('live shop not visible'); END IF;
  SELECT jsonb_agg(jsonb_build_object('product_id', id, 'qty', CASE WHEN name = 'Baguette' THEN 10 ELSE 4 END)) INTO items FROM vendor_products WHERE vendor_id = vid;
  q := vendor_order_quote(jsonb_build_object('vendor_id', vid, 'items', items, 'address', 'Bonapriso', 'lat', 4.03, 'lng', 9.695));
  IF (q ->> 'estimate')::int <> 10 * 150 + 4 * 300 THEN PERFORM t_fail('vendor order total wrong'); END IF;
  r := place_vendor_order(jsonb_build_object('vendor_id', vid, 'items', items, 'address', 'Bonapriso, Douala', 'lat', 4.03, 'lng', 9.695));
  INSERT INTO t_v VALUES ('order', r ->> 'id'), ('ordercode', (SELECT code FROM errand_codes WHERE errand_id = (r ->> 'id')::uuid));
  IF (SELECT wallet_balance FROM profiles WHERE id = auth.uid()) <> 100000 - (r ->> 'hold')::int THEN PERFORM t_fail('order not held'); END IF;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000ff003');
SET ROLE authenticated;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM errands WHERE id = (SELECT v::uuid FROM t_v WHERE k = 'order')) THEN PERFORM t_fail('driver sees an order the shop has not accepted'); END IF;
  BEGIN PERFORM accept_errand((SELECT v::uuid FROM t_v WHERE k = 'order')); PERFORM t_fail('driver took an unaccepted order'); EXCEPTION WHEN raise_exception THEN NULL; END;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000ff001');
SET ROLE authenticated;
SELECT vendor_order_action((SELECT v::uuid FROM t_v WHERE k = 'order'), 'accept');
DO $$ BEGIN IF EXISTS (SELECT 1 FROM errand_codes) THEN PERFORM t_fail('shop reads the delivery code'); END IF; END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000ff002');
SET ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM cancel_errand((SELECT v::uuid FROM t_v WHERE k = 'order')); PERFORM t_fail('cancelled while the shop prepares'); EXCEPTION WHEN raise_exception THEN NULL; END;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000ff003');
SET ROLE authenticated;
DO $$ DECLARE eid uuid := (SELECT v::uuid FROM t_v WHERE k = 'order'); BEGIN
  PERFORM accept_errand(eid);
  BEGIN PERFORM start_errand_delivery(eid); PERFORM t_fail('picked up before ready'); EXCEPTION WHEN raise_exception THEN NULL; END;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000ff001');
SET ROLE authenticated;
SELECT vendor_order_action((SELECT v::uuid FROM t_v WHERE k = 'order'), 'ready');
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000ff003');
SET ROLE authenticated;
DO $$ DECLARE eid uuid := (SELECT v::uuid FROM t_v WHERE k = 'order'); e errands%ROWTYPE; BEGIN
  PERFORM start_errand_delivery(eid);
  PERFORM errand_at_door(eid);
  PERFORM complete_errand(eid, t_code(eid));
  SELECT * INTO e FROM errands WHERE id = eid;
  IF (SELECT wallet_balance FROM profiles WHERE id = auth.uid()) <> e.driver_earning THEN PERFORM t_fail('driver paid for goods on a vendor order'); END IF;
END $$;
RESET ROLE;
DO $$ DECLARE e errands%ROWTYPE; BEGIN
  SELECT * INTO e FROM errands WHERE id = (SELECT v::uuid FROM t_v WHERE k = 'order');
  IF e.vendor_amount <> 2700 - round(2700 * 0.12) THEN PERFORM t_fail('vendor share wrong: ' || e.vendor_amount); END IF;
  IF (SELECT balance FROM vendors WHERE id = e.vendor_id) <> e.vendor_amount THEN PERFORM t_fail('vendor balance not credited'); END IF;
  IF e.charged_amount <> 2700 + e.delivery_fee THEN PERFORM t_fail('customer charged wrong'); END IF;
END $$;
SELECT t_as('00000000-0000-0000-0000-0000000ff001');
SET ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM request_vendor_payout((SELECT v::uuid FROM t_v WHERE k = 'vendor'), 1000, 'mtn', '670000401'); PERFORM t_fail('payout below minimum'); EXCEPTION WHEN raise_exception THEN NULL; END;
END $$;
RESET ROLE;

-- Gifts.
SELECT t_as('00000000-0000-0000-0000-0000000ff002');
SET ROLE authenticated;
DO $$ DECLARE before1 int; r jsonb; BEGIN
  BEGIN PERFORM send_wallet_gift('690000402', 1000); PERFORM t_fail('gift to own number'); EXCEPTION WHEN raise_exception THEN NULL; END;
  BEGIN PERFORM send_wallet_gift('690000401', 100); PERFORM t_fail('gift below minimum'); EXCEPTION WHEN raise_exception THEN NULL; END;
  r := send_wallet_gift('690000401', 2000, 'Fatou', 'Bon courage');
  IF r ->> 'status' <> 'delivered' THEN PERFORM t_fail('gift to an account not delivered'); END IF;
  r := send_wallet_gift('6 90 00 09 99', 3000, 'Tantine', 'Pour le marché');
  IF r ->> 'status' <> 'waiting_signup' THEN PERFORM t_fail('gift to a new number not waiting'); END IF;
  r := prepare_gift('690000401', 5000, 'Fatou', NULL);
  INSERT INTO t_v VALUES ('gift', r ->> 'id');
  IF EXISTS (SELECT 1 FROM wallet_gifts WHERE recipient_id IS DISTINCT FROM NULL AND recipient_id <> '00000000-0000-0000-0000-0000000ff001') THEN PERFORM t_fail('gift recipient wrong'); END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM wallet_transactions WHERE user_id = '00000000-0000-0000-0000-0000000ff001' AND description LIKE 'Gift from Felix%' AND amount = 2000) THEN PERFORM t_fail('recipient not credited'); END IF;
  IF NOT EXISTS (SELECT 1 FROM channel_outbox WHERE phone = '237690000999' AND body LIKE '%3000 FCFA%') THEN PERFORM t_fail('invitation SMS missing'); END IF;
END $$;
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES ('00000000-0000-0000-0000-0000000ff004', 'ff4@test', '{"full_name":"Tantine Rose","role":"customer","phone":"+237690000999"}');
DO $$ BEGIN
  IF (SELECT wallet_balance FROM profiles WHERE id = '00000000-0000-0000-0000-0000000ff004') <> 0 THEN PERFORM t_fail('typing a number was enough to take a gift'); END IF;
  PERFORM set_config('t.code', (SELECT claim_code FROM wallet_gifts WHERE recipient_phone = '237690000999'), false);
END $$;
SELECT t_as('00000000-0000-0000-0000-0000000ff004');
SET ROLE authenticated;
DO $$ BEGIN
  IF my_waiting_gifts() <> 1 THEN PERFORM t_fail('waiting gift not announced'); END IF;
  IF (claim_gift('000') ->> 'ok')::boolean THEN PERFORM t_fail('gift opened with a wrong code'); END IF;
  IF NOT (claim_gift(current_setting('t.code')) ->> 'ok')::boolean THEN PERFORM t_fail('gift not opened with its code'); END IF;
  IF (claim_gift(current_setting('t.code')) ->> 'ok')::boolean THEN PERFORM t_fail('gift opened twice'); END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT wallet_balance FROM profiles WHERE id = '00000000-0000-0000-0000-0000000ff004') <> 3000 THEN PERFORM t_fail('waiting gift not credited'); END IF;
END $$;
UPDATE app_settings SET value = 'true'::jsonb WHERE key = 'demo_wallet_topups';
SELECT t_as('00000000-0000-0000-0000-0000000ff002');
SET ROLE authenticated;
DO $$ DECLARE before1 int := (SELECT 0); r jsonb; BEGIN
  r := start_payment('gift_topup', 'card', '+15145550100', NULL, NULL, (SELECT v::uuid FROM t_v WHERE k = 'gift'));
  IF NOT (r ->> 'demo')::boolean THEN PERFORM t_fail('demo gift payment'); END IF;
  BEGIN PERFORM start_payment('gift_topup', 'card', '+15145550100', NULL, NULL, (SELECT v::uuid FROM t_v WHERE k = 'gift')); PERFORM t_fail('gift paid twice'); EXCEPTION WHEN raise_exception THEN NULL; END;
END $$;
RESET ROLE;
UPDATE app_settings SET value = 'false'::jsonb WHERE key = 'demo_wallet_topups';
DO $$ BEGIN
  IF (SELECT status FROM wallet_gifts WHERE id = (SELECT v::uuid FROM t_v WHERE k = 'gift')) <> 'delivered' THEN PERFORM t_fail('card gift not delivered'); END IF;
END $$;


-- 36. Summary pages and backup emails --------------------------------------
RESET ROLE;
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000ab001', 'kofi@mboa-mail.cm', '{"full_name":"Kofi Mensah","role":"customer","phone":"+237690000801"}'),
  ('00000000-0000-0000-0000-0000000ab002', 'p237690000802@phone.mboaexpress.invalid', '{"full_name":"Awa Phone","role":"customer","phone":"+237690000802"}'),
  ('00000000-0000-0000-0000-0000000ab003', 'lena@mboa-mail.cm', '{"full_name":"Lena Optout","role":"customer","phone":"+237690000803"}');
INSERT INTO ride_requests (id, pickup, destination, vehicle_type, fare, user_id, driver_id, driver_name, status, payment_method) VALUES
  ('00000000-0000-0000-0000-0000000ab101', 'Akwa', 'Bonapriso', 'Car', 2500, '00000000-0000-0000-0000-0000000ab001', '00000000-0000-0000-0000-00000000000d', 'Dan', 'in_progress', 'Cash'),
  ('00000000-0000-0000-0000-0000000ab102', 'Akwa', 'Deido', 'Car', 2000, '00000000-0000-0000-0000-0000000ab002', '00000000-0000-0000-0000-00000000000d', 'Dan', 'in_progress', 'Cash'),
  ('00000000-0000-0000-0000-0000000ab103', 'Akwa', 'Bali', 'Car', 1800, '00000000-0000-0000-0000-0000000ab003', '00000000-0000-0000-0000-00000000000d', 'Dan', 'in_progress', 'Cash');
UPDATE profiles SET email_summaries = false WHERE id = '00000000-0000-0000-0000-0000000ab003';
UPDATE ride_requests SET status = 'completed' WHERE id IN ('00000000-0000-0000-0000-0000000ab101', '00000000-0000-0000-0000-0000000ab102', '00000000-0000-0000-0000-0000000ab103');
INSERT INTO errands (id, code, customer_id, kind, status, recipient_name, recipient_phone, address, estimate, delivery_fee, driver_id)
VALUES ('00000000-0000-0000-0000-0000000ab201', 'E-SUM1', '00000000-0000-0000-0000-0000000ab001', 'essentials', 'delivering', 'Kofi Mensah', '237690000801', 'Bonapriso, Douala', 6500, 1000, '00000000-0000-0000-0000-00000000000d');
UPDATE errands SET status = 'delivered', delivered_at = now() WHERE id = '00000000-0000-0000-0000-0000000ab201';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM email_outbox WHERE ride_id = '00000000-0000-0000-0000-0000000ab101' AND to_email = 'kofi@mboa-mail.cm' AND status = 'queued') THEN PERFORM t_fail('trip summary email not queued'); END IF;
  IF NOT EXISTS (SELECT 1 FROM email_outbox WHERE errand_id = '00000000-0000-0000-0000-0000000ab201') THEN PERFORM t_fail('errand summary email not queued'); END IF;
  IF EXISTS (SELECT 1 FROM email_outbox WHERE ride_id = '00000000-0000-0000-0000-0000000ab102') THEN PERFORM t_fail('email queued to a phone placeholder address'); END IF;
  IF EXISTS (SELECT 1 FROM email_outbox WHERE ride_id = '00000000-0000-0000-0000-0000000ab103') THEN PERFORM t_fail('email queued despite opt-out'); END IF;
END $$;
-- The mailer takes the queue, then reports back; failures retry, then stop.
DO $$ DECLARE rows jsonb; r jsonb; BEGIN
  rows := email_outbox_take(50);
  IF jsonb_array_length(rows) < 2 THEN PERFORM t_fail('mailer took too few emails'); END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(rows) LOOP
    IF length(r ->> 'token') <> 64 OR r -> 'summary' ->> 'kind' IS NULL THEN PERFORM t_fail('email row incomplete'); END IF;
    IF r -> 'summary' ? 'commission' OR r -> 'summary' -> 'receipt' ? 'commission' OR r -> 'summary' -> 'receipt' ? 'driver_earning' THEN PERFORM t_fail('summary shows the commission'); END IF;
    PERFORM email_outbox_done((r ->> 'id')::bigint, (r -> 'summary' ->> 'kind') = 'trip', 'provider down', 're_123');
  END LOOP;
  IF jsonb_array_length(email_outbox_take(50)) <> 0 THEN PERFORM t_fail('emails taken twice'); END IF;
  IF (SELECT status FROM email_outbox WHERE ride_id = '00000000-0000-0000-0000-0000000ab101') <> 'sent' THEN PERFORM t_fail('sent email not marked'); END IF;
  IF (SELECT status FROM email_outbox WHERE errand_id = '00000000-0000-0000-0000-0000000ab201') <> 'queued' OR
     (SELECT next_attempt_at FROM email_outbox WHERE errand_id = '00000000-0000-0000-0000-0000000ab201') <= now() THEN PERFORM t_fail('failed email not retried later'); END IF;
END $$;
SELECT t_as('00000000-0000-0000-0000-0000000ab001');
SET ROLE authenticated;
DO $$ DECLARE t text; r jsonb; BEGIN
  t := summary_link('trip', '00000000-0000-0000-0000-0000000ab101');
  IF length(t) <> 64 THEN PERFORM t_fail('no summary link'); END IF;
  IF summary_link('trip', '00000000-0000-0000-0000-0000000ab101') <> t THEN PERFORM t_fail('summary link changes each time'); END IF;
  INSERT INTO t_v VALUES ('sumtoken', t);
  BEGIN PERFORM summary_link('trip', '00000000-0000-0000-0000-0000000ab102'); PERFORM t_fail('summary link of someone else''s trip'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  r := request_summary_email('errand', '00000000-0000-0000-0000-0000000ab201');
  IF NOT (r ->> 'queued')::boolean OR r ->> 'email' NOT LIKE 'k•••@mboa-mail.cm' THEN PERFORM t_fail('summary email request'); END IF;
  BEGIN PERFORM request_summary_email('trip', '00000000-0000-0000-0000-0000000ab102'); PERFORM t_fail('emailed someone else''s trip'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM email_outbox_take(5); PERFORM t_fail('client took the email queue'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF (SELECT count(*) FROM email_outbox) <> 2 THEN PERFORM t_fail('customer sees other people''s emails'); END IF;
  PERFORM set_email_summaries(false);
  IF (my_summary_email() ->> 'on')::boolean THEN PERFORM t_fail('opt-out not saved'); END IF;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000ab002');
SET ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM request_summary_email('trip', '00000000-0000-0000-0000-0000000ab102'); PERFORM t_fail('emailed a phone-only account'); EXCEPTION WHEN raise_exception THEN NULL; END;
END $$;
RESET ROLE;
SET ROLE anon;
DO $$ DECLARE r jsonb; BEGIN
  r := public_summary((SELECT v FROM t_v WHERE k = 'sumtoken'));
  IF r IS NULL OR r ->> 'kind' <> 'trip' OR (r ->> 'fare')::int <> 2500 OR r ->> 'customer' <> 'Kofi' OR r ->> 'driver' IS NULL THEN PERFORM t_fail('public summary wrong'); END IF;
  IF r::text LIKE '%690000801%' THEN PERFORM t_fail('public summary shows a phone number'); END IF;
  IF public_summary(repeat('a', 64)) IS NOT NULL OR public_summary('short') IS NOT NULL THEN PERFORM t_fail('summary for a made-up token'); END IF;
END $$;
DO $$ BEGIN
  BEGIN PERFORM summary_data('trip', '00000000-0000-0000-0000-0000000ab101'); PERFORM t_fail('anon read raw summary data'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;


-- 37. Business accounts ---------------------------------------------------------
RESET ROLE;
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000bc001', 'bar@test', '{"full_name":"Bar Le Relais","role":"partner","phone":"+237690000901"}'),
  ('00000000-0000-0000-0000-0000000bc002', 'newbie@test', '{"full_name":"New Google User","phone":"+237690000902"}'),
  ('00000000-0000-0000-0000-0000000bc003', 'admin2@test', '{"full_name":"Sneaky","role":"admin","phone":"+237690000903"}');
UPDATE profiles SET wallet_balance = 20000 WHERE id = '00000000-0000-0000-0000-0000000ab001';
DO $$ BEGIN
  IF (SELECT role FROM profiles WHERE id = '00000000-0000-0000-0000-0000000bc001') <> 'partner' THEN PERFORM t_fail('partner sign-up not kept'); END IF;
  IF (SELECT role FROM profiles WHERE id = '00000000-0000-0000-0000-0000000bc003') <> 'customer' THEN PERFORM t_fail('admin chosen at sign-up'); END IF;
END $$;
SELECT t_as('00000000-0000-0000-0000-0000000bc001');
SET ROLE authenticated;
DO $$ DECLARE r jsonb; BEGIN
  BEGIN INSERT INTO ride_requests (pickup, destination, vehicle_type, fare, user_id) VALUES ('Akwa', 'Bali', 'Car', 1500, auth.uid()); PERFORM t_fail('business account booked a ride'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM create_errand('{"kind":"essentials","items":[{"name":"Gaz"}],"address":"Akwa"}'); PERFORM t_fail('business account ordered an errand'); EXCEPTION WHEN insufficient_privilege OR raise_exception THEN NULL; END;
  BEGIN INSERT INTO driver_applications (driver_id, license_number, license_expiry, insurance_provider) VALUES (auth.uid(), 'X1', current_date + 365, 'AXA'); PERFORM t_fail('business account applied to drive'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  r := apply_vendor('{"name":"Bar Le Relais","category":"bar","address":"Rue Njo-Njo, Bonapriso","phone":"690000901","contact_name":"Marc Etoundi"}');
  INSERT INTO t_v VALUES ('bar', r ->> 'id');
  PERFORM update_vendor_profile((r ->> 'id')::uuid, '{"profile":{"bar_types":["Lounge","Cave"],"alcohol_licence":"DLA-2026-77","sells_food":true,"x":{"y":1}},"name":"Le Relais Lounge"}');
  IF (SELECT profile ->> 'alcohol_licence' FROM vendors WHERE id = (r ->> 'id')::uuid) <> 'DLA-2026-77' OR (SELECT profile ? 'x' FROM vendors WHERE id = (r ->> 'id')::uuid) THEN PERFORM t_fail('business profile not saved cleanly'); END IF;
  IF (SELECT name FROM vendors WHERE id = (r ->> 'id')::uuid) <> 'Le Relais Lounge' THEN PERFORM t_fail('name not correctable before the contract'); END IF;
  BEGIN PERFORM set_account_type('customer'); PERFORM t_fail('shop owner switched to personal'); EXCEPTION WHEN raise_exception THEN NULL; END;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000bc002');
SET ROLE authenticated;
DO $$ DECLARE t text; BEGIN
  t := set_account_type('partner');
  IF t <> 'partner' OR (SELECT role FROM profiles WHERE id = auth.uid()) <> 'partner' THEN PERFORM t_fail('unused account not switched to business'); END IF;
  IF set_account_type('customer') <> 'customer' THEN PERFORM t_fail('unused business account not switched back'); END IF;
  BEGIN PERFORM set_account_type('admin'); PERFORM t_fail('account switched to admin'); EXCEPTION WHEN raise_exception THEN NULL; END;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000ab001');
SET ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM set_account_type('partner'); PERFORM t_fail('used account switched to business'); EXCEPTION WHEN raise_exception THEN NULL; END;
END $$;
RESET ROLE;
-- 18+ and prescription products (sample bar made live directly for the test).
UPDATE vendors SET status = 'active', is_open = true, lat = 4.03, lng = 9.69 WHERE id = (SELECT v::uuid FROM t_v WHERE k = 'bar');
INSERT INTO vendor_products (id, vendor_id, name, price, age_restricted) VALUES ('00000000-0000-0000-0000-0000000bc101', (SELECT v::uuid FROM t_v WHERE k = 'bar'), 'Bière 65 cl', 800, true);
INSERT INTO vendor_products (id, vendor_id, name, price, prescription) VALUES ('00000000-0000-0000-0000-0000000bc102', (SELECT v::uuid FROM t_v WHERE k = 'bar'), 'Antibiotique', 3000, true);
INSERT INTO vendor_products (id, vendor_id, name, price) VALUES ('00000000-0000-0000-0000-0000000bc103', (SELECT v::uuid FROM t_v WHERE k = 'bar'), 'Brochettes', 1500);
SELECT t_as('00000000-0000-0000-0000-0000000ab001');
SET ROLE authenticated;
DO $$ DECLARE base jsonb := jsonb_build_object('vendor_id', (SELECT v FROM t_v WHERE k = 'bar'), 'address', 'Bonapriso', 'lat', 4.03, 'lng', 9.69); q jsonb; r jsonb; BEGIN
  q := vendor_order_quote(base || '{"items":[{"product_id":"00000000-0000-0000-0000-0000000bc101","qty":2}]}');
  IF NOT (q ->> 'age_restricted')::boolean THEN PERFORM t_fail('quote does not flag 18+'); END IF;
  BEGIN PERFORM vendor_order_quote(base || '{"items":[{"product_id":"00000000-0000-0000-0000-0000000bc102"}]}'); PERFORM t_fail('prescription product sold'); EXCEPTION WHEN raise_exception THEN NULL; END;
  BEGIN PERFORM place_vendor_order(base || '{"items":[{"product_id":"00000000-0000-0000-0000-0000000bc101"}]}'); PERFORM t_fail('18+ order without confirmation'); EXCEPTION WHEN raise_exception THEN NULL; END;
  BEGIN PERFORM place_vendor_order_checked(base || '{"items":[{"product_id":"00000000-0000-0000-0000-0000000bc101"}],"confirm_age":false}'); PERFORM t_fail('18+ order with confirmation false'); EXCEPTION WHEN raise_exception THEN NULL; END;
  r := place_vendor_order_checked(base || '{"items":[{"product_id":"00000000-0000-0000-0000-0000000bc101"},{"product_id":"00000000-0000-0000-0000-0000000bc103"}],"confirm_age":true}');
  IF NOT coalesce((SELECT (details ->> 'age_check')::boolean FROM errands WHERE id = (r ->> 'id')::uuid), false) THEN PERFORM t_fail('18+ order not marked for an ID check'); END IF;
  r := place_vendor_order_checked(base || '{"items":[{"product_id":"00000000-0000-0000-0000-0000000bc103"}]}');
  IF (SELECT details ? 'age_check' FROM errands WHERE id = (r ->> 'id')::uuid) THEN PERFORM t_fail('ordinary order marked 18+'); END IF;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000bc001');
SET ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM vendor_order_quote(jsonb_build_object('vendor_id', (SELECT v FROM t_v WHERE k = 'bar'), 'address', 'Akwa', 'items', '[{"product_id":"00000000-0000-0000-0000-0000000bc103"}]'::jsonb)); PERFORM t_fail('business account ordered from a shop'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;


-- 38. "Download my data" covers the newer features --------------------------------
SELECT t_as('00000000-0000-0000-0000-0000000ab001');
SET ROLE authenticated;
DO $$ DECLARE d jsonb := export_my_data(); BEGIN
  IF jsonb_array_length(d -> 'errands') < 2 OR NOT d ? 'summary_emails' OR NOT d ? 'gifts_sent' OR NOT d ? 'ride_tips_given' THEN PERFORM t_fail('export misses newer features'); END IF;
  IF d::text LIKE '%Kofi%' AND d -> 'errands' -> 0 ->> 'customer_id' <> auth.uid()::text THEN PERFORM t_fail('export holds someone else''s errand'); END IF;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000bc001');
SET ROLE authenticated;
DO $$ DECLARE d jsonb := export_my_data(); BEGIN
  IF jsonb_array_length(d -> 'businesses') <> 1 OR jsonb_array_length(d -> 'business_memberships') <> 1 THEN PERFORM t_fail('export misses the business'); END IF;
END $$;
RESET ROLE;


-- 39. Errand income in the driver's finances ----------------------------------------
SELECT t_as('00000000-0000-0000-0000-00000000000d');
SET ROLE authenticated;
DO $$ DECLARE f jsonb := driver_finances(current_date - 30, current_date); BEGIN
  IF (f ->> 'errands')::int < 1 OR f ->> 'errand_earnings' IS NULL OR f ->> 'errand_tips' IS NULL THEN PERFORM t_fail('errands missing from driver finances'); END IF;
  IF (f ->> 'errand_fees')::int < (f ->> 'errand_earnings')::int THEN PERFORM t_fail('errand earnings above fees'); END IF;
  IF NOT (f -> 'monthly' -> 0) ? 'errand_net' THEN PERFORM t_fail('monthly rows miss errands'); END IF;
END $$;
RESET ROLE;


-- 40. Full journey of a shop order, every party -------------------------------------
-- A business signs up, applies, gets a contract from the admin, accepts it,
-- opens its shop; a customer orders; the business prepares; a courier
-- delivers with the code; money lands with each party; payout; summary email.
RESET ROLE;
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000fd001', 'resto@mboa-mail.cm', '{"full_name":"Resto Ndolé","role":"partner","phone":"+237690000951"}'),
  ('00000000-0000-0000-0000-0000000fd002', 'cliente@mboa-mail.cm', '{"full_name":"Cliente Fidèle","phone":"+237690000952"}'),
  ('00000000-0000-0000-0000-0000000fd003', 'coursier@test', '{"full_name":"Coursier Rapide","role":"driver","phone":"+237690000953"}');
UPDATE profiles SET wallet_balance = 30000 WHERE id = '00000000-0000-0000-0000-0000000fd002';
UPDATE profiles SET provider_status = 'active', vehicle_type = 'Moto', errands_enabled = true, wallet_balance = 0 WHERE id = '00000000-0000-0000-0000-0000000fd003';
CREATE TEMP TABLE t_j (k text PRIMARY KEY, v text);
GRANT ALL ON t_j TO authenticated;
-- Business: apply with a profile.
SELECT t_as('00000000-0000-0000-0000-0000000fd001');
SET ROLE authenticated;
DO $$ DECLARE r jsonb; BEGIN
  r := apply_vendor('{"name":"Resto Ndolé","category":"restaurant","address":"Rue Joss, Bonanjo","phone":"690000951","contact_name":"Resto Ndolé","lat":4.04,"lng":9.69}');
  INSERT INTO t_j VALUES ('vendor', r ->> 'id');
  PERFORM update_vendor_profile((r ->> 'id')::uuid, '{"profile":{"cuisines":["Cameroonian"],"halal":true}}');
  IF (SELECT status FROM vendors WHERE id = (r ->> 'id')::uuid) <> 'applied' THEN PERFORM t_fail('journey: application status'); END IF;
END $$;
RESET ROLE;
-- Admin: context (with the profile), draft, approve.
SELECT t_as('00000000-0000-0000-0000-00000000000a');
SET ROLE authenticated;
DO $$ DECLARE vid uuid := (SELECT v::uuid FROM t_j WHERE k = 'vendor'); ctx jsonb; r jsonb; BEGIN
  ctx := vendor_contract_context(vid);
  IF NOT (ctx -> 'profile' ->> 'halal')::boolean THEN PERFORM t_fail('journey: contract context misses the profile'); END IF;
  r := save_vendor_contract(vid, '# CONTRAT DE PARTENARIAT' || repeat(' Article.', 60) || ' Commission 12 %.', '{"commission_pct": 12, "payout_frequency": "weekly"}', 'ai');
  INSERT INTO t_j VALUES ('contract', r ->> 'id');
  PERFORM approve_vendor_contract((r ->> 'id')::uuid);
  IF (SELECT status FROM vendors WHERE id = vid) <> 'contract_sent' THEN PERFORM t_fail('journey: vendor not marked contract sent'); END IF;
END $$;
RESET ROLE;
-- Business: accept the exact text, add products, open.
SELECT t_as('00000000-0000-0000-0000-0000000fd001');
SET ROLE authenticated;
DO $$ DECLARE vid uuid := (SELECT v::uuid FROM t_j WHERE k = 'vendor'); c vendor_contracts%ROWTYPE; BEGIN
  SELECT * INTO c FROM vendor_contracts WHERE id = (SELECT v::uuid FROM t_j WHERE k = 'contract');
  BEGIN PERFORM accept_vendor_contract(c.id, 'not-the-hash', 'Resto Ndolé', 'Gérant', 'Resto Ndolé'); PERFORM t_fail('journey: accepted a changed text'); EXCEPTION WHEN raise_exception THEN NULL; END;
  PERFORM accept_vendor_contract(c.id, c.body_hash, 'Resto Ndolé', 'Gérant', 'Resto Ndolé', NULL, 'test-browser');
  IF (SELECT status FROM vendors WHERE id = vid) <> 'active' OR (SELECT commission_pct FROM vendors WHERE id = vid) <> 12 THEN PERFORM t_fail('journey: vendor not live with the contract terms'); END IF;
  INSERT INTO vendor_products (id, vendor_id, section, name, price) VALUES ('00000000-0000-0000-0000-0000000fd101', vid, 'Plats', 'Ndolé complet', 3000);
  PERFORM update_vendor_profile(vid, '{"is_open": true}');
END $$;
RESET ROLE;
-- Customer: quote, order.
SELECT t_as('00000000-0000-0000-0000-0000000fd002');
SET ROLE authenticated;
DO $$ DECLARE p jsonb := jsonb_build_object('vendor_id', (SELECT v FROM t_j WHERE k = 'vendor'), 'items', '[{"product_id":"00000000-0000-0000-0000-0000000fd101","qty":2}]'::jsonb, 'address', 'Bonapriso', 'lat', 4.03, 'lng', 9.69); q jsonb; r jsonb; BEGIN
  IF NOT EXISTS (SELECT 1 FROM shops WHERE id = (SELECT v::uuid FROM t_j WHERE k = 'vendor')) THEN PERFORM t_fail('journey: customer cannot see the live shop'); END IF;
  q := vendor_order_quote(p);
  IF (q ->> 'estimate')::int <> 6000 THEN PERFORM t_fail('journey: quote goods'); END IF;
  r := place_vendor_order_checked(p);
  INSERT INTO t_j VALUES ('order', r ->> 'id'), ('total', q ->> 'total_estimate');
  IF (SELECT wallet_balance FROM profiles WHERE id = auth.uid()) <> 30000 - (q ->> 'hold')::int THEN PERFORM t_fail('journey: hold not taken'); END IF;
END $$;
RESET ROLE;
-- Courier cannot take it before the shop accepts.
SELECT t_as('00000000-0000-0000-0000-0000000fd003');
SET ROLE authenticated;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM errands WHERE id = (SELECT v::uuid FROM t_j WHERE k = 'order')) THEN PERFORM t_fail('journey: courier sees an order the shop has not accepted'); END IF;
  BEGIN PERFORM accept_errand((SELECT v::uuid FROM t_j WHERE k = 'order')); PERFORM t_fail('journey: courier took it before the shop'); EXCEPTION WHEN raise_exception THEN NULL; END;
END $$;
RESET ROLE;
-- Business: accept, ready.
SELECT t_as('00000000-0000-0000-0000-0000000fd001');
SET ROLE authenticated;
DO $$ BEGIN
  PERFORM vendor_order_action((SELECT v::uuid FROM t_j WHERE k = 'order'), 'accept');
  PERFORM vendor_order_action((SELECT v::uuid FROM t_j WHERE k = 'order'), 'ready');
END $$;
RESET ROLE;
-- Courier: accept, pick up, deliver with the code.
SELECT t_as('00000000-0000-0000-0000-0000000fd003');
SET ROLE authenticated;
DO $$ DECLARE eid uuid := (SELECT v::uuid FROM t_j WHERE k = 'order'); BEGIN
  PERFORM accept_errand(eid);
  PERFORM start_errand_delivery(eid);
END $$;
RESET ROLE;
INSERT INTO t_j SELECT 'code', code FROM errand_codes WHERE errand_id = (SELECT v::uuid FROM t_j WHERE k = 'order');
SELECT t_as('00000000-0000-0000-0000-0000000fd003');
SET ROLE authenticated;
DO $$ DECLARE eid uuid := (SELECT v::uuid FROM t_j WHERE k = 'order'); BEGIN
  PERFORM errand_at_door(eid);
  PERFORM complete_errand(eid, (SELECT v FROM t_j WHERE k = 'code'));
  IF (SELECT wallet_balance FROM profiles WHERE id = auth.uid()) <= 0 THEN PERFORM t_fail('journey: courier not paid'); END IF;
  IF (driver_finances(current_date - 1, current_date) ->> 'errands')::int <> 1 THEN PERFORM t_fail('journey: courier finances miss the errand'); END IF;
END $$;
RESET ROLE;
DO $$ DECLARE vid uuid := (SELECT v::uuid FROM t_j WHERE k = 'vendor'); e errands%ROWTYPE; BEGIN
  SELECT * INTO e FROM errands WHERE id = (SELECT v::uuid FROM t_j WHERE k = 'order');
  IF e.status <> 'delivered' THEN PERFORM t_fail('journey: not delivered'); END IF;
  IF (SELECT balance FROM vendors WHERE id = vid) <> 6000 - 720 THEN PERFORM t_fail('journey: shop share wrong (goods minus 12%)'); END IF;
  IF NOT EXISTS (SELECT 1 FROM vendor_ledger WHERE vendor_id = vid AND kind = 'order' AND amount = 5280) THEN PERFORM t_fail('journey: shop ledger line missing'); END IF;
  IF (SELECT wallet_balance FROM profiles WHERE id = '00000000-0000-0000-0000-0000000fd002') <> 30000 - (SELECT v::int FROM t_j WHERE k = 'total') THEN PERFORM t_fail('journey: customer not charged exactly the total'); END IF;
  IF NOT EXISTS (SELECT 1 FROM email_outbox WHERE errand_id = e.id AND to_email = 'cliente@mboa-mail.cm') THEN PERFORM t_fail('journey: summary email not queued'); END IF;
END $$;
-- Business: payout; admin pays it.
SELECT t_as('00000000-0000-0000-0000-0000000fd001');
SET ROLE authenticated;
DO $$ DECLARE vid uuid := (SELECT v::uuid FROM t_j WHERE k = 'vendor'); BEGIN
  INSERT INTO t_j VALUES ('payout', request_vendor_payout(vid, 5280, 'mtn', '670000951')::text);
  IF (SELECT balance FROM vendors WHERE id = vid) <> 0 THEN PERFORM t_fail('journey: payout not taken from the balance'); END IF;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-00000000000a');
SET ROLE authenticated;
DO $$ BEGIN
  PERFORM admin_process_vendor_payout((SELECT v::uuid FROM t_j WHERE k = 'payout'), true, 'MP2612.0001', NULL);
  IF (SELECT status FROM vendor_payouts WHERE id = (SELECT v::uuid FROM t_j WHERE k = 'payout')) <> 'paid' THEN PERFORM t_fail('journey: payout not paid'); END IF;
END $$;
RESET ROLE;


-- 41. The offer document: reference, validity, approve or decline ------------------
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM vendor_contracts WHERE reference IS NULL) THEN PERFORM t_fail('contract without a reference'); END IF;
  IF (SELECT offer_expires_at FROM vendor_contracts WHERE id = (SELECT v::uuid FROM t_j WHERE k = 'contract')) IS NULL THEN PERFORM t_fail('approved offer without a validity date'); END IF;
END $$;
SELECT t_as('00000000-0000-0000-0000-0000000fd001');
SET ROLE authenticated;
DO $$ DECLARE d jsonb := contract_document((SELECT v::uuid FROM t_j WHERE k = 'contract')); BEGIN
  IF d ->> 'reference' NOT LIKE 'MBX-PART-%' OR d -> 'company' ->> 'name' IS NULL OR d -> 'vendor' ->> 'name' <> 'Resto Ndolé' OR (d -> 'terms' ->> 'commission_pct')::numeric <> 12 OR d ->> 'accept_signature' IS NULL THEN
    PERFORM t_fail('contract document incomplete');
  END IF;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000fd002');
SET ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM contract_document((SELECT v::uuid FROM t_j WHERE k = 'contract')); PERFORM t_fail('a customer read a partner contract'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
-- Two businesses: one asks for changes, one turns the offer down.
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000fe001', 'cave@test', '{"full_name":"Cave A","role":"partner","phone":"+237690000961"}'),
  ('00000000-0000-0000-0000-0000000fe002', 'epicerie@test', '{"full_name":"Epicerie B","role":"partner","phone":"+237690000962"}');
SELECT t_as('00000000-0000-0000-0000-0000000fe001');
SET ROLE authenticated;
SELECT apply_vendor('{"name":"Cave A","category":"bar","address":"Akwa, Douala","phone":"690000961","contact_name":"Cave A"}');
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000fe002');
SET ROLE authenticated;
SELECT apply_vendor('{"name":"Epicerie B","category":"grocery","address":"Deido, Douala","phone":"690000962","contact_name":"Epicerie B"}');
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-00000000000a');
SET ROLE authenticated;
DO $$ DECLARE r jsonb; v record; BEGIN
  FOR v IN SELECT id, name FROM vendors WHERE name IN ('Cave A', 'Epicerie B') LOOP
    r := save_vendor_contract(v.id, '# CONTRAT' || repeat(' Article.', 60), '{"commission_pct": 15}', 'template');
    PERFORM approve_vendor_contract((r ->> 'id')::uuid);
    INSERT INTO t_j VALUES (v.name, r ->> 'id');
  END LOOP;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000fe001');
SET ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM decline_vendor_contract((SELECT v::uuid FROM t_j WHERE k = 'Cave A'), '', 'changes'); PERFORM t_fail('changes asked without saying which'); EXCEPTION WHEN raise_exception THEN NULL; END;
  PERFORM decline_vendor_contract((SELECT v::uuid FROM t_j WHERE k = 'Cave A'), 'Commission 12% please', 'changes');
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000fe002');
SET ROLE authenticated;
SELECT decline_vendor_contract((SELECT v::uuid FROM t_j WHERE k = 'Epicerie B'), 'Not now', 'refuse');
RESET ROLE;
DO $$ BEGIN
  IF (SELECT status FROM vendors WHERE name = 'Cave A') <> 'contract_draft' OR (SELECT decline_kind FROM vendor_contracts WHERE id = (SELECT v::uuid FROM t_j WHERE k = 'Cave A')) <> 'changes' THEN PERFORM t_fail('asking for changes did not reopen the draft'); END IF;
  IF (SELECT status FROM vendors WHERE name = 'Epicerie B') <> 'rejected' OR (SELECT admin_note FROM vendors WHERE name = 'Epicerie B') NOT LIKE '%declined by the business%' THEN PERFORM t_fail('refusing the offer did not close the application'); END IF;
END $$;
-- An expired offer can no longer be signed.
UPDATE vendor_contracts SET status = 'approved', offer_expires_at = now() - interval '1 day' WHERE id = (SELECT v::uuid FROM t_j WHERE k = 'Cave A');
SELECT t_as('00000000-0000-0000-0000-0000000fe001');
SET ROLE authenticated;
DO $$ DECLARE c vendor_contracts%ROWTYPE; BEGIN
  SELECT * INTO c FROM vendor_contracts WHERE id = (SELECT v::uuid FROM t_j WHERE k = 'Cave A');
  BEGIN PERFORM accept_vendor_contract(c.id, c.body_hash, 'Cave A', 'Gérant', 'Cave A'); PERFORM t_fail('expired offer accepted'); EXCEPTION WHEN raise_exception THEN NULL; END;
END $$;
RESET ROLE;


-- 42. Legal team contacts -------------------------------------------------------------
SELECT t_as('00000000-0000-0000-0000-0000000fd002');
SET ROLE authenticated;
DO $$ BEGIN
  IF NOT legal_contacts() ? 'dpo_email' THEN PERFORM t_fail('legal contacts missing'); END IF;
  BEGIN PERFORM admin_legal_settings('{"email":"legal@mboa.cm"}'); PERFORM t_fail('customer changed legal contacts'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-00000000000a');
SET ROLE authenticated;
DO $$ DECLARE r jsonb; BEGIN
  r := admin_legal_settings('{"team_name":"Cabinet Exemple","email":"juridique@mboaexpress.cm","dpo_name":"A. DPO","dpo_email":"dpo@mboaexpress.cm"}');
  IF r ->> 'email' <> 'juridique@mboaexpress.cm' THEN PERFORM t_fail('legal contacts not saved'); END IF;
  BEGIN PERFORM admin_legal_settings('{"email":"not-an-email"}'); PERFORM t_fail('bad legal email accepted'); EXCEPTION WHEN raise_exception THEN NULL; END;
  BEGIN PERFORM admin_legal_settings('{"x":"y"}'); PERFORM t_fail('unknown legal setting accepted'); EXCEPTION WHEN raise_exception THEN NULL; END;
END $$;
RESET ROLE;


-- 43. Admin finance ---------------------------------------------------------------------
SELECT t_as('00000000-0000-0000-0000-00000000000a');
SET ROLE authenticated;
DO $$ DECLARE f jsonb := admin_finance(30); BEGIN
  IF (f -> 'income' ->> 'total')::int <> (f -> 'income' ->> 'trips')::int + (f -> 'income' ->> 'errands')::int + (f -> 'income' ->> 'shops')::int + (f -> 'income' ->> 'passes')::int + (f -> 'income' ->> 'deluxe')::int THEN PERFORM t_fail('finance income does not add up'); END IF;
  IF (f -> 'income' ->> 'shops')::int < 720 THEN PERFORM t_fail('finance misses the shop commission of the journey order'); END IF;
  IF (f -> 'flows' ->> 'shops')::int < 5280 OR (f -> 'lines' ->> 'shop_orders_count')::int < 1 THEN PERFORM t_fail('finance misses shop orders'); END IF;
  IF (f -> 'costs' ->> 'partner_payouts')::int < 5280 THEN PERFORM t_fail('finance misses partner payouts'); END IF;
  IF NOT f ? 'held' OR NOT f ? 'tips' OR NOT f ? 'payments' THEN PERFORM t_fail('finance sections missing'); END IF;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000fd002');
SET ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM admin_finance(30); PERFORM t_fail('customer read the finances'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;


-- 44. Power cuts and weak networks ------------------------------------------------------
-- A shop whose device went silent stops taking orders, then is closed.
RESET ROLE;
UPDATE vendors SET last_seen_at = now() - interval '25 minutes', is_open = true WHERE id = (SELECT v::uuid FROM t_j WHERE k = 'vendor');
SELECT t_as('00000000-0000-0000-0000-0000000fd002');
SET ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM vendor_order_quote(jsonb_build_object('vendor_id', (SELECT v FROM t_j WHERE k = 'vendor'), 'items', '[{"product_id":"00000000-0000-0000-0000-0000000fd101"}]'::jsonb, 'address', 'Bonapriso'));
    PERFORM t_fail('order quoted from a silent shop'); EXCEPTION WHEN raise_exception THEN NULL; END;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000fd001');
SET ROLE authenticated;
DO $$ BEGIN
  PERFORM vendor_heartbeat((SELECT v::uuid FROM t_j WHERE k = 'vendor'));
  IF NOT vendor_reachable((SELECT v::uuid FROM t_j WHERE k = 'vendor')) THEN PERFORM t_fail('heartbeat did not make the shop reachable'); END IF;
END $$;
RESET ROLE;
-- Stale situations for the sweep.
UPDATE vendors SET last_seen_at = now() - interval '40 minutes', is_open = true WHERE id = (SELECT v::uuid FROM t_j WHERE k = 'vendor');
UPDATE profiles SET wallet_balance = 30000 WHERE id = '00000000-0000-0000-0000-0000000fd002';
INSERT INTO errands (id, code, customer_id, kind, status, recipient_name, recipient_phone, address, estimate, delivery_fee, hold_amount, vendor_id, vendor_status, created_at)
VALUES ('00000000-0000-0000-0000-0000000ac001', 'E-STALE1', '00000000-0000-0000-0000-0000000fd002', 'vendor', 'searching', 'Cliente', '237690000952', 'Bonapriso', 3000, 1000, 4000,
        (SELECT v::uuid FROM t_j WHERE k = 'vendor'), 'pending', now() - interval '20 minutes');
INSERT INTO wallet_transactions (user_id, errand_id, direction, method, amount, status, reference, description)
VALUES ('00000000-0000-0000-0000-0000000fd002', '00000000-0000-0000-0000-0000000ac001', 'debit', 'wallet', 4000, 'completed', 'ERH-STALE1', 'Hold');
UPDATE profiles SET wallet_balance = wallet_balance - 4000 WHERE id = '00000000-0000-0000-0000-0000000fd002';
INSERT INTO ride_requests (id, pickup, destination, vehicle_type, fare, user_id, status, created_at)
VALUES ('00000000-0000-0000-0000-0000000ac101', 'Akwa', 'Deido', 'Car', 1500, '00000000-0000-0000-0000-0000000fd002', 'searching', now() - interval '30 minutes');
UPDATE profiles SET is_online = true WHERE id = '00000000-0000-0000-0000-0000000fd003';
DELETE FROM user_locations WHERE user_id = '00000000-0000-0000-0000-0000000fd003';
DO $$ DECLARE r jsonb := resilience_sweep(); BEGIN
  IF (SELECT is_open FROM vendors WHERE id = (SELECT v::uuid FROM t_j WHERE k = 'vendor')) OR (SELECT auto_closed_at FROM vendors WHERE id = (SELECT v::uuid FROM t_j WHERE k = 'vendor')) IS NULL THEN PERFORM t_fail('silent shop not closed'); END IF;
  IF NOT EXISTS (SELECT 1 FROM channel_outbox WHERE body LIKE '%fermée automatiquement%') THEN PERFORM t_fail('shop owner not told by SMS'); END IF;
  IF (SELECT status FROM errands WHERE id = '00000000-0000-0000-0000-0000000ac001') <> 'cancelled' THEN PERFORM t_fail('unanswered shop order not cancelled'); END IF;
  IF (SELECT wallet_balance FROM profiles WHERE id = '00000000-0000-0000-0000-0000000fd002') <> 30000 THEN PERFORM t_fail('unanswered shop order not refunded'); END IF;
  IF (SELECT status FROM ride_requests WHERE id = '00000000-0000-0000-0000-0000000ac101') <> 'cancelled' THEN PERFORM t_fail('unanswered ride not cancelled'); END IF;
  IF NOT EXISTS (SELECT 1 FROM channel_outbox WHERE ride_id = '00000000-0000-0000-0000-0000000ac101' AND body LIKE '%aucun chauffeur%') THEN PERFORM t_fail('app passenger not told by SMS'); END IF;
  IF (SELECT is_online FROM profiles WHERE id = '00000000-0000-0000-0000-0000000fd003') THEN PERFORM t_fail('silent driver still online'); END IF;
  IF (r ->> 'rides_cancelled')::int < 1 THEN PERFORM t_fail('sweep summary wrong'); END IF;
END $$;
-- Reopening clears the automatic closure.
UPDATE vendors SET is_open = true WHERE id = (SELECT v::uuid FROM t_j WHERE k = 'vendor');
DO $$ BEGIN
  IF (SELECT auto_closed_at FROM vendors WHERE id = (SELECT v::uuid FROM t_j WHERE k = 'vendor')) IS NOT NULL THEN PERFORM t_fail('reopening kept the automatic closure'); END IF;
END $$;
-- Offline trip completion: the real time is kept if plausible, sending twice is safe.
INSERT INTO ride_requests (id, pickup, destination, vehicle_type, fare, user_id, driver_id, status) VALUES
  ('00000000-0000-0000-0000-0000000ac102', 'Akwa', 'Bali', 'Car', 1800, '00000000-0000-0000-0000-0000000fd002', '00000000-0000-0000-0000-00000000000d', 'searching');
UPDATE ride_requests SET status = 'accepted' WHERE id = '00000000-0000-0000-0000-0000000ac102';
UPDATE ride_requests SET status = 'in_progress' WHERE id = '00000000-0000-0000-0000-0000000ac102';
UPDATE ride_requests SET started_at = now() - interval '2 hours' WHERE id = '00000000-0000-0000-0000-0000000ac102';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM channel_outbox WHERE ride_id = '00000000-0000-0000-0000-0000000ac102' AND body LIKE '%Code PIN%') THEN PERFORM t_fail('PIN not sent by SMS for an app booking'); END IF;
END $$;
SELECT t_as('00000000-0000-0000-0000-00000000000d');
SET ROLE authenticated;
DO $$ DECLARE r jsonb; BEGIN
  r := complete_trip_offline('00000000-0000-0000-0000-0000000ac102', now() - interval '90 minutes');
  IF abs(extract(epoch FROM ((r ->> 'completed_at')::timestamptz - (now() - interval '90 minutes')))) > 5 THEN PERFORM t_fail('offline end time not kept'); END IF;
  r := complete_trip_offline('00000000-0000-0000-0000-0000000ac102', now());
  IF NOT (r ->> 'already')::boolean THEN PERFORM t_fail('second offline send not safe'); END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM trip_receipts WHERE ride_id = '00000000-0000-0000-0000-0000000ac102') THEN PERFORM t_fail('offline trip has no receipt'); END IF;
END $$;
-- A made-up time (before the start) falls back to now.
INSERT INTO ride_requests (id, pickup, destination, vehicle_type, fare, user_id, driver_id, status) VALUES
  ('00000000-0000-0000-0000-0000000ac103', 'Akwa', 'Bali', 'Car', 1800, '00000000-0000-0000-0000-0000000fd002', '00000000-0000-0000-0000-00000000000d', 'accepted');
UPDATE ride_requests SET status = 'in_progress' WHERE id = '00000000-0000-0000-0000-0000000ac103';
SELECT t_as('00000000-0000-0000-0000-00000000000d');
SET ROLE authenticated;
DO $$ DECLARE r jsonb; BEGIN
  r := complete_trip_offline('00000000-0000-0000-0000-0000000ac103', now() - interval '3 days');
  IF (r ->> 'completed_at')::timestamptz < now() - interval '1 minute' THEN PERFORM t_fail('implausible offline time accepted'); END IF;
  BEGIN PERFORM complete_trip_offline('00000000-0000-0000-0000-0000000ac101', now()); PERFORM t_fail('completed someone else''s trip offline'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
-- Offline delivery with a wrong code is kept on record and answered, not retried forever.
INSERT INTO errands (id, code, customer_id, kind, status, recipient_name, recipient_phone, address, estimate, delivery_fee, driver_id, picked_up_at)
VALUES ('00000000-0000-0000-0000-0000000ac002', 'E-OFF1', '00000000-0000-0000-0000-0000000fd002', 'essentials', 'delivering', 'Cliente', '237690000952', 'Bonapriso', 3000, 1000, '00000000-0000-0000-0000-0000000fd003', now() - interval '1 hour');
INSERT INTO errand_codes (errand_id, code) VALUES ('00000000-0000-0000-0000-0000000ac002', '4321') ON CONFLICT (errand_id) DO UPDATE SET code = '4321';
SELECT t_as('00000000-0000-0000-0000-0000000fd003');
SET ROLE authenticated;
DO $$ DECLARE r jsonb; BEGIN
  r := complete_errand_offline('00000000-0000-0000-0000-0000000ac002', '0000', now() - interval '30 minutes');
  IF r ->> 'status' <> 'failed' THEN PERFORM t_fail('wrong offline code not answered as failed'); END IF;
  r := complete_errand_offline('00000000-0000-0000-0000-0000000ac002', '4321', now() - interval '30 minutes', 4.03, 9.69);
  IF r ->> 'status' <> 'delivered' AND NOT coalesce((r ->> 'offline')::boolean, false) THEN PERFORM t_fail('offline delivery not recorded: ' || r::text); END IF;
  r := complete_errand_offline('00000000-0000-0000-0000-0000000ac002', '4321', now());
  IF NOT (r ->> 'already')::boolean THEN PERFORM t_fail('second offline delivery send not safe'); END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM errand_events WHERE errand_id = '00000000-0000-0000-0000-0000000ac002' AND kind = 'offline_handover_failed') THEN PERFORM t_fail('failed offline handover not recorded'); END IF;
  IF NOT EXISTS (SELECT 1 FROM errand_events WHERE errand_id = '00000000-0000-0000-0000-0000000ac002' AND kind = 'delivered_offline') THEN PERFORM t_fail('offline delivery event missing'); END IF;
  IF abs(extract(epoch FROM ((SELECT delivered_at FROM errands WHERE id = '00000000-0000-0000-0000-0000000ac002') - (now() - interval '30 minutes')))) > 5 THEN PERFORM t_fail('offline delivery time not kept'); END IF;
  BEGIN PERFORM resilience_sweep(); EXCEPTION WHEN OTHERS THEN PERFORM t_fail('sweep fails on a second run'); END;
END $$;
SET ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM resilience_sweep(); PERFORM t_fail('a user ran the sweep'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

\echo '45. Handover PINs: issued on acceptance, "I am here" first (near the place), wrong codes counted and locked'
RESET ROLE;
UPDATE profiles SET phone = '+237 690 00 09 51' WHERE id = '00000000-0000-0000-0000-0000000fd002';
UPDATE ride_requests SET status = 'cancelled' WHERE driver_id = '00000000-0000-0000-0000-00000000000d' AND status IN ('accepted', 'arrived', 'in_progress');
INSERT INTO ride_requests (id, pickup, destination, vehicle_type, fare, user_id, status, pickup_lat, pickup_lng) VALUES
  ('00000000-0000-0000-0000-0000000ad101', 'Akwa, Douala', 'Bali, Douala', 'Car', 1800, '00000000-0000-0000-0000-0000000fd002', 'searching', 4.0500, 9.7000);
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM ride_pins WHERE ride_id = '00000000-0000-0000-0000-0000000ad101') THEN PERFORM t_fail('PIN exists while searching'); END IF;
END $$;
UPDATE ride_requests SET status = 'accepted', driver_id = '00000000-0000-0000-0000-00000000000d' WHERE id = '00000000-0000-0000-0000-0000000ad101';
-- Another driver takes over: a new PIN, counters reset.
UPDATE ride_pins SET attempts = 3 WHERE ride_id = '00000000-0000-0000-0000-0000000ad101';
UPDATE ride_requests SET driver_id = '00000000-0000-0000-0000-0000000000d2' WHERE id = '00000000-0000-0000-0000-0000000ad101';
DO $$ BEGIN
  IF (SELECT attempts FROM ride_pins WHERE ride_id = '00000000-0000-0000-0000-0000000ad101') <> 0 THEN PERFORM t_fail('PIN not renewed for the new driver'); END IF;
END $$;
UPDATE ride_requests SET driver_id = '00000000-0000-0000-0000-00000000000d' WHERE id = '00000000-0000-0000-0000-0000000ad101';
-- The driver's phone says they are 3 km away.
INSERT INTO user_locations (user_id, latitude, longitude, updated_at) VALUES ('00000000-0000-0000-0000-00000000000d', 4.0770, 9.7000, now())
ON CONFLICT (user_id) DO UPDATE SET latitude = 4.0770, longitude = 9.7000, updated_at = now();
SELECT t_as('00000000-0000-0000-0000-00000000000d');
SET ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM driver_arrived('00000000-0000-0000-0000-0000000ad101'); PERFORM t_fail('"arrived" accepted 3 km from the pickup');
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'TOO_FAR%' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
-- 280 m away: outside the automatic geofence (120 m), inside the manual radius (400 m).
UPDATE user_locations SET latitude = 4.0525, longitude = 9.7000, updated_at = now() WHERE user_id = '00000000-0000-0000-0000-00000000000d';
SELECT t_as('00000000-0000-0000-0000-00000000000d');
SET ROLE authenticated;
DO $$ BEGIN
  PERFORM driver_arrived('00000000-0000-0000-0000-0000000ad101');
  IF (SELECT status FROM ride_requests WHERE id = '00000000-0000-0000-0000-0000000ad101') <> 'arrived' THEN PERFORM t_fail('driver near the pickup could not say arrived'); END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM channel_outbox WHERE ride_id = '00000000-0000-0000-0000-0000000ad101' AND body LIKE '%est arrivé%' AND body LIKE '%' || (SELECT pin FROM ride_pins WHERE ride_id = '00000000-0000-0000-0000-0000000ad101') || '%') THEN
    PERFORM t_fail('passenger not told by SMS that the driver arrived, with the PIN'); END IF;
END $$;

-- Errands: no code while searching, a code on acceptance, counted and locked wrong attempts.
DELETE FROM user_locations WHERE user_id = '00000000-0000-0000-0000-0000000fd003';
SELECT t_as('00000000-0000-0000-0000-0000000fd002');
SET ROLE authenticated;
DO $$ DECLARE r jsonb; BEGIN
  r := create_errand('{"kind":"essentials","items":[{"catalog_id":"c0000000-0000-4000-8000-0000000000a1"}],"address":"Akwa, Douala","lat":4.05,"lng":9.70,"payment_method":"cash"}');
  INSERT INTO t_ids VALUES ('handover_errand', (r ->> 'id')::uuid);
  IF EXISTS (SELECT 1 FROM errand_codes WHERE errand_id = (r ->> 'id')::uuid) THEN PERFORM t_fail('customer reads a delivery code before a courier accepted'); END IF;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000fd003');
SET ROLE authenticated;
DO $$ DECLARE eid uuid := (SELECT id FROM t_ids WHERE name = 'handover_errand'); r jsonb; i int; wrong text; BEGIN
  PERFORM accept_errand(eid);
  BEGIN PERFORM errand_at_door(eid); PERFORM t_fail('"at the door" before pick-up'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'INVALID_STEP%' THEN RAISE; END IF; END;
  PERFORM start_errand_delivery(eid);
  PERFORM errand_at_door(eid);
  wrong := CASE WHEN t_code(eid) = '0000' THEN '1111' ELSE '0000' END;
  FOR i IN 1..5 LOOP r := complete_errand(eid, wrong); END LOOP;
  IF r ->> 'status' <> 'locked' THEN PERFORM t_fail('5 wrong delivery codes did not lock: ' || r); END IF;
  IF complete_errand(eid, t_code(eid)) ->> 'status' <> 'locked' THEN PERFORM t_fail('right code accepted while locked'); END IF;
END $$;
RESET ROLE;
DO $$ DECLARE eid uuid := (SELECT id FROM t_ids WHERE name = 'handover_errand'); BEGIN
  IF (SELECT issued_at FROM errand_codes WHERE errand_id = eid) IS NULL THEN PERFORM t_fail('code not issued on acceptance'); END IF;
  IF NOT EXISTS (SELECT 1 FROM siem_events WHERE fingerprint = 'code_failures:' || eid) THEN PERFORM t_fail('code guessing not reported to the Security Center'); END IF;
  IF NOT EXISTS (SELECT 1 FROM channel_outbox WHERE errand_id = eid AND body LIKE '%à la porte%' AND body LIKE '%' || t_code(eid) || '%') THEN PERFORM t_fail('customer not told by SMS that the courier is at the door'); END IF;
  IF NOT (errand_public((SELECT track_token FROM errands WHERE id = eid)) ->> 'at_door')::boolean THEN PERFORM t_fail('tracking page does not show "at the door"'); END IF;
  UPDATE errand_codes SET locked_until = now() - interval '1 second' WHERE errand_id = eid;
END $$;
SELECT t_as('00000000-0000-0000-0000-0000000fd002');
SET ROLE authenticated;
DO $$ BEGIN
  IF (SELECT code FROM errand_codes WHERE errand_id = (SELECT id FROM t_ids WHERE name = 'handover_errand')) !~ '^\d{4}$' THEN PERFORM t_fail('customer cannot read the code once accepted'); END IF;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000fd003');
SET ROLE authenticated;
DO $$ DECLARE eid uuid := (SELECT id FROM t_ids WHERE name = 'handover_errand'); BEGIN
  IF complete_errand(eid, t_code(eid)) ->> 'status' <> 'delivered' THEN PERFORM t_fail('right code refused after the lock'); END IF;
END $$;
RESET ROLE;

\echo '46. Diaspora parcels: forwarder registers, recipient pays, courier delivers with a code; pick-up at the depot'
RESET ROLE;
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000af001', 'fret@test', '{"full_name":"Fret Owner","role":"partner"}'),
  ('00000000-0000-0000-0000-0000000af002', 'curious@test', '{"full_name":"Curious Customer"}');
UPDATE profiles SET wallet_balance = 50000, phone = '+237 690 00 09 51' WHERE id = '00000000-0000-0000-0000-0000000fd002';
UPDATE profiles SET wallet_balance = 0 WHERE id = '00000000-0000-0000-0000-0000000fd003';
DELETE FROM user_locations WHERE user_id = '00000000-0000-0000-0000-0000000fd003';
SELECT t_as('00000000-0000-0000-0000-0000000af001');
SET ROLE authenticated;
DO $$ DECLARE r jsonb; BEGIN
  r := apply_vendor('{"name":"Fret Express Douala","category":"forwarder","address":"Bonabéri, Douala","lat":4.075,"lng":9.665,"phone":"+237 690 00 07 01","contact_name":"Fret Owner"}');
  INSERT INTO t_ids VALUES ('forwarder', (r ->> 'id')::uuid);
  BEGIN PERFORM forwarder_register_parcel((r ->> 'id')::uuid, '{}'); PERFORM t_fail('inactive forwarder registered a parcel');
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'NOT_ACTIVE%' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
UPDATE vendors SET status = 'active' WHERE id = (SELECT id FROM t_ids WHERE name = 'forwarder');
SELECT t_as('00000000-0000-0000-0000-0000000af001');
SET ROLE authenticated;
DO $$ DECLARE fid uuid := (SELECT id FROM t_ids WHERE name = 'forwarder'); r jsonb; b jsonb; BEGIN
  BEGIN PERFORM forwarder_register_parcel(fid, '{"recipient_name":"Cliente","recipient_phone":"690000951","sender_name":"Tante Rose","description":"Clothes","weight_kg":0}');
    PERFORM t_fail('zero weight accepted'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'INVALID_WEIGHT%' THEN RAISE; END IF; END;
  r := forwarder_register_parcel(fid, '{"recipient_name":"Cliente Fidèle","recipient_phone":"6 90 00 09 51","sender_name":"Tante Rose","sender_country":"France",
    "description":"Clothes and shoes","weight_kg":8,"declared_value":60000,"duties_amount":5000,"delivery_mode":"home","address":"Akwa, Douala","lat":4.05,"lng":9.70,"forwarder_ref":"AWB-001"}');
  INSERT INTO t_ids VALUES ('parcel_home', (r ->> 'id')::uuid);
  IF r ->> 'status' <> 'awaiting_payment' OR (r ->> 'amount_due')::int <> 5000 + (r ->> 'delivery_fee')::int + (r ->> 'service_fee')::int OR (r ->> 'delivery_fee')::int < 1000 THEN
    PERFORM t_fail('home parcel registered wrong: ' || r); END IF;
  r := forwarder_register_parcel(fid, '{"recipient_name":"Papa Jean","recipient_phone":"+237 699 12 34 56","sender_name":"Paul","description":"Medicine box (prescribed)","weight_kg":2,"delivery_mode":"pickup","prepaid":true}');
  INSERT INTO t_ids VALUES ('parcel_pickup', (r ->> 'id')::uuid);
  IF r ->> 'status' <> 'ready' OR (r ->> 'amount_due')::int <> 0 OR (r ->> 'delivery_fee')::int <> 0 THEN PERFORM t_fail('prepaid pick-up parcel wrong: ' || r); END IF;
  b := forwarder_register_parcels(fid, '[{"recipient_name":"A B","recipient_phone":"690000111","sender_name":"C D","description":"Books","weight_kg":3,"delivery_mode":"pickup"},{"recipient_name":"X"}]');
  IF NOT (b -> 0 ->> 'ok')::boolean OR (b -> 1 ->> 'ok')::boolean THEN PERFORM t_fail('bulk results wrong: ' || b); END IF;
END $$;
RESET ROLE;
DO $$ DECLARE sid uuid := (SELECT id FROM t_ids WHERE name = 'parcel_home'); pid uuid := (SELECT id FROM t_ids WHERE name = 'parcel_pickup'); BEGIN
  IF (SELECT recipient_user_id FROM parcel_shipments WHERE id = sid) IS DISTINCT FROM '00000000-0000-0000-0000-0000000fd002' THEN PERFORM t_fail('recipient not matched by phone'); END IF;
  IF NOT EXISTS (SELECT 1 FROM channel_outbox WHERE phone = '237690000951' AND body LIKE '%?parcel=%' AND body LIKE '%À payer%') THEN PERFORM t_fail('recipient not texted with the amount and tracking link'); END IF;
  IF (SELECT code FROM parcel_codes WHERE shipment_id = pid) IS NULL THEN PERFORM t_fail('ready pick-up parcel has no code'); END IF;
  IF NOT EXISTS (SELECT 1 FROM parcel_codes WHERE shipment_id = sid) THEN PERFORM t_fail('no code from the registration'); END IF;
  IF (SELECT balance FROM vendors WHERE id = (SELECT id FROM t_ids WHERE name = 'forwarder')) <> -300 THEN PERFORM t_fail('prepaid fees not owed by the forwarder'); END IF;
END $$;

-- Who sees what.
SELECT t_as('00000000-0000-0000-0000-0000000af002');
SET ROLE authenticated;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM parcel_shipments) OR EXISTS (SELECT 1 FROM parcel_events) THEN PERFORM t_fail('an outsider sees parcels'); END IF;
  BEGIN PERFORM forwarder_register_parcel((SELECT id FROM t_ids WHERE name = 'forwarder'), '{}'); PERFORM t_fail('an outsider registered a parcel');
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM pay_parcel((SELECT id FROM t_ids WHERE name = 'parcel_home')); PERFORM t_fail('an outsider paid / touched a parcel');
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN INSERT INTO parcel_shipments (ref, forwarder_id, sender_name, recipient_name, recipient_phone, description, weight_kg) VALUES ('X', (SELECT id FROM t_ids WHERE name = 'forwarder'), 'a', 'b', '1', 'c', 1);
    PERFORM t_fail('a client inserted a parcel'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF parcel_public((SELECT track_token FROM parcel_shipments WHERE false)) IS NOT NULL THEN PERFORM t_fail('tracking without a token'); END IF;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000fd003');
SET ROLE authenticated;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM parcel_shipments) THEN PERFORM t_fail('courier reads parcels before accepting'); END IF;
  IF EXISTS (SELECT 1 FROM parcel_open_jobs() WHERE id = (SELECT id FROM t_ids WHERE name = 'parcel_home')) THEN PERFORM t_fail('unpaid parcel offered to couriers'); END IF;
END $$;
RESET ROLE;

-- The recipient pays in the app.
SELECT t_as('00000000-0000-0000-0000-0000000fd002');
SET ROLE authenticated;
DO $$ DECLARE sid uuid := (SELECT id FROM t_ids WHERE name = 'parcel_home'); due int; r jsonb; BEGIN
  SELECT duties_amount + delivery_fee + service_fee INTO due FROM parcel_shipments WHERE id = sid;
  IF due IS NULL THEN PERFORM t_fail('recipient cannot see their parcel'); END IF;
  r := pay_parcel(sid);
  IF r ->> 'status' <> 'ready' OR (SELECT wallet_balance FROM profiles WHERE id = auth.uid()) <> 50000 - due THEN PERFORM t_fail('payment wrong: ' || r); END IF;
  IF NOT (pay_parcel(sid) ->> 'already')::boolean THEN PERFORM t_fail('parcel paid twice'); END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT balance FROM vendors WHERE id = (SELECT id FROM t_ids WHERE name = 'forwarder')) <> -300 + 5000 THEN PERFORM t_fail('duties not credited to the forwarder'); END IF;
END $$;

-- The courier accepts; the forwarder hands it over; at the door; the code.
SELECT t_as('00000000-0000-0000-0000-0000000fd003');
SET ROLE authenticated;
DO $$ DECLARE sid uuid := (SELECT id FROM t_ids WHERE name = 'parcel_home'); j record; BEGIN
  SELECT * INTO j FROM parcel_open_jobs() WHERE id = sid;
  IF j.id IS NULL OR j.earning <= 0 THEN PERFORM t_fail('paid parcel not offered to couriers'); END IF;
  PERFORM accept_parcel(sid);
  IF (my_parcel_job() ->> 'recipient_phone') IS NULL THEN PERFORM t_fail('courier cannot see the address and phone after accepting'); END IF;
  IF EXISTS (SELECT 1 FROM parcel_codes) THEN PERFORM t_fail('courier reads the parcel code'); END IF;
  BEGIN PERFORM parcel_at_door(sid); PERFORM t_fail('"at the door" before collecting at the depot'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'INVALID_STEP%' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM channel_outbox WHERE phone = '237690000951' AND body LIKE '%Code de livraison : ' || t_parcel_code((SELECT id FROM t_ids WHERE name = 'parcel_home')) || '%') THEN
    PERFORM t_fail('recipient not texted the delivery code on acceptance'); END IF;
END $$;
SELECT t_as('00000000-0000-0000-0000-0000000fd002');
SET ROLE authenticated;
DO $$ BEGIN
  IF (SELECT code FROM parcel_codes WHERE shipment_id = (SELECT id FROM t_ids WHERE name = 'parcel_home')) !~ '^\d{4}$' THEN PERFORM t_fail('recipient cannot read their delivery code'); END IF;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000af001');
SET ROLE authenticated;
DO $$ BEGIN PERFORM forwarder_handover((SELECT id FROM t_ids WHERE name = 'parcel_home')); END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000fd003');
SET ROLE authenticated;
DO $$ DECLARE sid uuid := (SELECT id FROM t_ids WHERE name = 'parcel_home'); r jsonb; wrong text; BEGIN
  BEGIN PERFORM deliver_parcel(sid, t_parcel_code(sid)); PERFORM t_fail('delivered before "at the door"'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'AT_DOOR_FIRST%' THEN RAISE; END IF; END;
  PERFORM parcel_at_door(sid);
  wrong := CASE WHEN t_parcel_code(sid) = '0000' THEN '1111' ELSE '0000' END;
  r := deliver_parcel(sid, wrong);
  IF r ->> 'status' <> 'wrong_code' OR (r ->> 'remaining')::int <> 4 THEN PERFORM t_fail('wrong parcel code not counted: ' || r); END IF;
  r := deliver_parcel(sid, t_parcel_code(sid));
  IF r ->> 'status' <> 'delivered' OR (SELECT wallet_balance FROM profiles WHERE id = auth.uid()) <> (r ->> 'earning')::int OR (r ->> 'earning')::int <= 0 THEN PERFORM t_fail('courier not paid: ' || r); END IF;
  IF (driver_finances(current_date - 1, current_date) ->> 'errand_earnings')::int < (r ->> 'earning')::int THEN PERFORM t_fail('parcel earning missing from Finances & tax'); END IF;
END $$;
RESET ROLE;

-- Pick-up at the depot with the code.
SELECT t_as('00000000-0000-0000-0000-0000000af001');
SET ROLE authenticated;
DO $$ DECLARE pid uuid := (SELECT id FROM t_ids WHERE name = 'parcel_pickup'); r jsonb; BEGIN
  IF EXISTS (SELECT 1 FROM parcel_codes) THEN PERFORM t_fail('forwarder reads pick-up codes'); END IF;
  r := forwarder_collect(pid, CASE WHEN t_parcel_code(pid) = '0000' THEN '1111' ELSE '0000' END);
  IF r ->> 'status' <> 'wrong_code' THEN PERFORM t_fail('wrong pick-up code accepted'); END IF;
  IF forwarder_collect(pid, t_parcel_code(pid)) ->> 'status' <> 'collected' THEN PERFORM t_fail('pick-up with the right code failed'); END IF;
  IF (SELECT count(*) FROM parcel_events WHERE shipment_id = pid) < 2 THEN PERFORM t_fail('pick-up not logged'); END IF;
END $$;
RESET ROLE;
SELECT set_config('t.ptok', (SELECT track_token FROM parcel_shipments WHERE id = (SELECT id FROM t_ids WHERE name = 'parcel_home')), false);
SET ROLE anon;
DO $$ BEGIN IF parcel_public(current_setting('t.ptok')) IS NULL THEN PERFORM t_fail('parcel link closed to visitors'); END IF; END $$;
RESET ROLE;
DO $$ DECLARE r jsonb := parcel_public((SELECT track_token FROM parcel_shipments WHERE id = (SELECT id FROM t_ids WHERE name = 'parcel_home'))); BEGIN
  IF r ->> 'status' <> 'delivered' OR r ? 'recipient_phone' OR r::text LIKE '%690000951%' OR r::text LIKE '%' || t_parcel_code((SELECT id FROM t_ids WHERE name = 'parcel_home')) || '"%' THEN
    PERFORM t_fail('tracking page wrong or leaks the phone/code: ' || r); END IF;
END $$;

\echo '47. Rollout data per country; devices in the Security Center (coarse, hashed), blocking a device'
RESET ROLE;
DO $$ BEGIN
  IF (SELECT count(*) FROM countries WHERE code IN ('GA', 'CI', 'SN', 'CG') AND data_authority IS NOT NULL AND rollout_wave IS NOT NULL) < 4 THEN PERFORM t_fail('next countries not prepared'); END IF;
  IF NOT EXISTS (SELECT 1 FROM country_launch_tasks WHERE country_code = 'CI' AND title LIKE 'VTC authorisation from ARTI%') THEN PERFORM t_fail('country-specific task missing'); END IF;
  IF EXISTS (SELECT 1 FROM countries WHERE code IN ('CI', 'SN', 'CG') AND is_active) THEN PERFORM t_fail('planned country active'); END IF;
END $$;
CREATE OR REPLACE FUNCTION public.t_as_session(uid text, sid text) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'session_id', sid)::text, false);
$$;
GRANT EXECUTE ON FUNCTION public.t_as_session(text, text) TO authenticated;
SELECT t_as_session('00000000-0000-0000-0000-0000000fd002', '11111111-0000-4000-8000-000000000001');
SET ROLE authenticated;
DO $$ DECLARE r jsonb; BEGIN
  BEGIN PERFORM register_device('short', '{}'); PERFORM t_fail('short device id accepted'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'INVALID_DEVICE%' THEN RAISE; END IF; END;
  r := register_device('shared-install-id-0000000000000001', '{"platform":"android","browser":"Chrome 131","form_factor":"phone","installed":"yes","lat":4.0512,"lng":9.7043,"label":"<b>Tecno</b> phone"}');
  IF r ->> 'status' <> 'active' OR NOT (r ->> 'new')::boolean THEN PERFORM t_fail('device not registered: ' || r); END IF;
  IF (SELECT approx_lat FROM user_devices WHERE id = (r ->> 'device_id')::uuid) <> 4.1 OR (SELECT label FROM user_devices WHERE id = (r ->> 'device_id')::uuid) LIKE '%<%' THEN PERFORM t_fail('location not coarse or label not cleaned'); END IF;
  BEGIN PERFORM device_hash FROM user_devices LIMIT 1; PERFORM t_fail('user read the device hash'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN INSERT INTO user_devices (user_id, device_hash) VALUES (auth.uid(), repeat('a', 64)); PERFORM t_fail('client inserted a device'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM admin_devices(); PERFORM t_fail('user listed devices'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM admin_block_device((r ->> 'device_id')::uuid, 'account', 'testing a block'); PERFORM t_fail('user blocked a device'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  INSERT INTO t_ids VALUES ('dev_fd002', (r ->> 'device_id')::uuid);
END $$;
RESET ROLE;
-- The same install ID on two more accounts: a shared device.
SELECT t_as_session('00000000-0000-0000-0000-0000000fd003', '11111111-0000-4000-8000-000000000003');
SET ROLE authenticated;
DO $$ BEGIN
  PERFORM register_device('shared-install-id-0000000000000001', '{"platform":"android"}');
  IF (SELECT count(*) FROM user_devices) <> 1 THEN PERFORM t_fail('user sees other accounts'' devices'); END IF;
END $$;
RESET ROLE;
SELECT t_as_session('00000000-0000-0000-0000-0000000af002', '11111111-0000-4000-8000-000000000004');
SET ROLE authenticated;
DO $$ BEGIN PERFORM register_device('shared-install-id-0000000000000001', '{"platform":"android"}'); END $$;
RESET ROLE;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM siem_events WHERE event_type = 'fraud_scam' AND fingerprint LIKE 'shared_device:%') THEN PERFORM t_fail('shared device not reported'); END IF;
END $$;
-- The first account shows up 5,000 km away within minutes: possible stolen account.
SELECT t_as_session('00000000-0000-0000-0000-0000000fd002', '11111111-0000-4000-8000-000000000002');
SET ROLE authenticated;
DO $$ BEGIN
  PERFORM register_device('laptop-install-id-000000000000002', '{"platform":"windows","form_factor":"computer","lat":48.86,"lng":2.35}');
END $$;
RESET ROLE;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM siem_events WHERE fingerprint = 'travel:00000000-0000-0000-0000-0000000fd002') THEN PERFORM t_fail('distant use not reported'); END IF;
END $$;
-- The admin blocks the phone on that account only.
SELECT t_as('00000000-0000-0000-0000-00000000000a');
SET ROLE authenticated;
DO $$ DECLARE did uuid := (SELECT id FROM t_ids WHERE name = 'dev_fd002'); r jsonb; BEGIN
  IF NOT EXISTS (SELECT 1 FROM admin_devices('shared') WHERE id = did AND accounts_on_device = 3) THEN PERFORM t_fail('admin list wrong'); END IF;
  BEGIN PERFORM admin_block_device(did, 'account', 'no'); PERFORM t_fail('block without a reason'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'REASON_REQUIRED%' THEN RAISE; END IF; END;
  r := admin_block_device(did, 'account', 'Account takeover suspected');
  IF (r ->> 'blocked')::int <> 1 THEN PERFORM t_fail('block wrong: ' || r); END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM siem_events WHERE fingerprint = 'device_view:00000000-0000-0000-0000-00000000000a:' || current_date) THEN PERFORM t_fail('device viewing not logged'); END IF;
END $$;
SELECT t_as_session('00000000-0000-0000-0000-0000000fd002', '11111111-0000-4000-8000-000000000001');
SET ROLE authenticated;
DO $$ BEGIN
  IF NOT t_isolated(auth.uid()) THEN PERFORM t_fail('blocked device not isolated'); END IF;
  IF register_device('shared-install-id-0000000000000001', '{}') ->> 'status' <> 'blocked' THEN PERFORM t_fail('blocked device registered as active'); END IF;
END $$;
RESET ROLE;
SELECT t_as_session('00000000-0000-0000-0000-0000000fd002', '11111111-0000-4000-8000-000000000002');
SET ROLE authenticated;
DO $$ BEGIN
  IF t_isolated(auth.uid()) THEN PERFORM t_fail('the other device of the account was blocked too'); END IF;
END $$;
RESET ROLE;
SELECT t_as_session('00000000-0000-0000-0000-0000000fd003', '11111111-0000-4000-8000-000000000003');
SET ROLE authenticated;
DO $$ BEGIN
  IF t_isolated(auth.uid()) THEN PERFORM t_fail('an account-only block reached another account'); END IF;
END $$;
RESET ROLE;
-- Then on every account (fraud ring), and back.
SELECT t_as('00000000-0000-0000-0000-00000000000a');
SET ROLE authenticated;
DO $$ DECLARE did uuid := (SELECT id FROM t_ids WHERE name = 'dev_fd002'); BEGIN
  IF (admin_block_device(did, 'all_accounts', 'Fraud ring on one phone') ->> 'blocked')::int <> 3 THEN PERFORM t_fail('device not blocked on every account'); END IF;
END $$;
RESET ROLE;
SELECT t_as_session('00000000-0000-0000-0000-0000000fd003', '11111111-0000-4000-8000-000000000003');
SET ROLE authenticated;
DO $$ BEGIN
  IF NOT t_isolated(auth.uid()) THEN PERFORM t_fail('device blocked on every account still works'); END IF;
  BEGIN PERFORM sign_out_my_device((SELECT id FROM t_ids WHERE name = 'dev_fd002')); PERFORM t_fail('signed out someone else''s device'); EXCEPTION WHEN raise_exception THEN NULL; END;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-00000000000a');
SET ROLE authenticated;
DO $$ BEGIN PERFORM admin_unblock_device((SELECT id FROM t_ids WHERE name = 'dev_fd002'), 'Cleared after a call'); END $$;
RESET ROLE;
SELECT t_as_session('00000000-0000-0000-0000-0000000fd003', '11111111-0000-4000-8000-000000000003');
SET ROLE authenticated;
DO $$ BEGIN
  IF t_isolated(auth.uid()) THEN PERFORM t_fail('unblocked device still isolated'); END IF;
  IF register_device('shared-install-id-0000000000000001', '{}') ->> 'status' <> 'active' THEN PERFORM t_fail('unblocked device not active'); END IF;
  IF jsonb_array_length(export_my_devices()) <> 1 THEN PERFORM t_fail('devices missing from the export'); END IF;
END $$;
RESET ROLE;
UPDATE user_devices SET last_seen = now() - interval '200 days' WHERE user_id = '00000000-0000-0000-0000-0000000af002';
DO $$ BEGIN
  PERFORM device_retention();
  IF EXISTS (SELECT 1 FROM user_devices WHERE user_id = '00000000-0000-0000-0000-0000000af002') THEN PERFORM t_fail('old device kept past retention'); END IF;
END $$;

\echo '48. Parcels booked from abroad: quote, booking, cancel and refund, depot abroad, transit, arrival, delivery'
RESET ROLE;
UPDATE vendors SET profile = coalesce(profile, '{}'::jsonb) || '{"rate_air_eur":6,"rate_sea_eur":2.5,"dropoff_address":"12 rue des Poissonniers, 75018 Paris","accepts_bookings":true}'
 WHERE id = (SELECT id FROM t_ids WHERE name = 'forwarder');
UPDATE profiles SET wallet_balance = 30000 WHERE id = '00000000-0000-0000-0000-0000000af002';
SELECT t_as('00000000-0000-0000-0000-0000000af002');
SET ROLE authenticated;
DO $$ DECLARE fid uuid := (SELECT id FROM t_ids WHERE name = 'forwarder'); q jsonb; r jsonb; bal int; BEGIN
  IF NOT EXISTS (SELECT 1 FROM parcel_forwarders() WHERE id = fid AND rate_air_eur = 6) THEN PERFORM t_fail('forwarder not offered for bookings'); END IF;
  q := parcel_quote(fid, 'air', 10, 'home', 4.05, 9.70);
  IF (q ->> 'freight_eur')::numeric <> 60 OR (q ->> 'freight_xaf')::int <> 39350 OR (q ->> 'delivery_fee')::int < 1000 THEN PERFORM t_fail('quote wrong: ' || q); END IF;
  BEGIN PERFORM book_parcel(fid, '{"recipient_name":"Cliente","recipient_phone":"690000951","description":"Clothes","weight_kg":10,"address":"Akwa"}');
    PERFORM t_fail('booked without confirming the contents'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'CONFIRM_CONTENTS%' THEN RAISE; END IF; END;
  -- A booking cancelled before drop-off is refunded.
  r := book_parcel(fid, '{"recipient_name":"Cliente Fidèle","recipient_phone":"690000951","description":"Shoes","weight_kg":3,"delivery_mode":"home","address":"Akwa, Douala","lat":4.05,"lng":9.70,"transport":"air","no_forbidden_goods":"true","pay_fees_now":"true","sender_country":"France"}');
  IF NOT (r ->> 'fees_paid')::boolean OR (SELECT wallet_balance FROM profiles WHERE id = auth.uid()) <> 30000 - (r ->> 'fees')::int THEN PERFORM t_fail('fees not paid in the app: ' || r); END IF;
  q := cancel_parcel_booking((r ->> 'id')::uuid);
  IF (q ->> 'refunded')::int <> (r ->> 'fees')::int OR (SELECT wallet_balance FROM profiles WHERE id = auth.uid()) <> 30000 THEN PERFORM t_fail('cancel not refunded'); END IF;
  -- The real one: fees paid now, home delivery.
  r := book_parcel(fid, '{"recipient_name":"Cliente Fidèle","recipient_phone":"690000951","description":"Clothes and school books","weight_kg":10,"delivery_mode":"home","address":"Akwa, Douala","lat":4.05,"lng":9.70,"transport":"air","no_forbidden_goods":"true","pay_fees_now":"true"}');
  INSERT INTO t_ids VALUES ('booked_parcel', (r ->> 'id')::uuid);
  IF (SELECT status FROM parcel_shipments WHERE id = (r ->> 'id')::uuid) <> 'booked' THEN PERFORM t_fail('sender cannot see the booking'); END IF;
  BEGIN PERFORM forwarder_advance_booking((r ->> 'id')::uuid, 'received', '10'); PERFORM t_fail('sender advanced the forwarder steps'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM channel_outbox WHERE phone = '237690000951' AND body LIKE '%vous envoie un colis%') THEN PERFORM t_fail('recipient not told about the booking'); END IF;
END $$;
SELECT t_as('00000000-0000-0000-0000-0000000af001');
SET ROLE authenticated;
DO $$ DECLARE sid uuid := (SELECT id FROM t_ids WHERE name = 'booked_parcel'); r jsonb; BEGIN
  BEGIN PERFORM forwarder_advance_booking(sid, 'shipped', 'AF946'); PERFORM t_fail('shipped before reaching the depot'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'INVALID_STEP%' THEN RAISE; END IF; END;
  PERFORM forwarder_advance_booking(sid, 'received', '11,5', 'AWB-777');
  PERFORM forwarder_advance_booking(sid, 'shipped', NULL, 'AF946 CDG-DLA');
  r := forwarder_advance_booking(sid, 'arrived', '0');
  IF r ->> 'status' <> 'ready' OR (r ->> 'amount_due')::int <> 0 THEN PERFORM t_fail('prepaid booking with no duties not ready on arrival: ' || r); END IF;
  IF (SELECT weight_kg FROM parcel_shipments WHERE id = sid) <> 11.5 THEN PERFORM t_fail('real weight not kept'); END IF;
  IF (SELECT count(*) FROM parcel_events WHERE shipment_id = sid) < 5 THEN PERFORM t_fail('journey not logged'); END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM channel_outbox WHERE phone = '237690000951' AND body LIKE '%est arrivé à Douala%Rien à payer%') THEN PERFORM t_fail('recipient not told of the arrival'); END IF;
  IF (SELECT balance FROM vendors WHERE id = (SELECT id FROM t_ids WHERE name = 'forwarder')) <> 4700 THEN PERFORM t_fail('fees paid in the app wrongly owed by the forwarder'); END IF;
END $$;
-- Then the usual delivery: a courier, the depot handover, the door, the code.
SELECT t_as('00000000-0000-0000-0000-0000000fd003');
SET ROLE authenticated;
DO $$ BEGIN PERFORM accept_parcel((SELECT id FROM t_ids WHERE name = 'booked_parcel')); END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000af001');
SET ROLE authenticated;
DO $$ BEGIN PERFORM forwarder_handover((SELECT id FROM t_ids WHERE name = 'booked_parcel')); END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000fd003');
SET ROLE authenticated;
DO $$ DECLARE sid uuid := (SELECT id FROM t_ids WHERE name = 'booked_parcel'); BEGIN
  PERFORM parcel_at_door(sid);
  IF deliver_parcel(sid, t_parcel_code(sid)) ->> 'status' <> 'delivered' THEN PERFORM t_fail('booked parcel not delivered'); END IF;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000af002');
SET ROLE authenticated;
DO $$ BEGIN
  IF (SELECT status FROM parcel_shipments WHERE id = (SELECT id FROM t_ids WHERE name = 'booked_parcel')) <> 'delivered' THEN PERFORM t_fail('sender does not see the delivery'); END IF;
  IF EXISTS (SELECT 1 FROM parcel_codes) THEN PERFORM t_fail('sender reads the recipient''s code'); END IF;
END $$;
RESET ROLE;


-- 49. Shop orders: goods go back to the shelves when nobody collects them ----------------
RESET ROLE;
UPDATE vendors SET is_open = true, last_seen_at = now(), hold_minutes = NULL, category = 'grocery', phone = '237690000941' WHERE id = (SELECT v::uuid FROM t_j WHERE k = 'vendor');
UPDATE profiles SET wallet_balance = 50000 - 5 * 4000, phone = '237690000952' WHERE id = '00000000-0000-0000-0000-0000000fd002';
UPDATE errands SET status = 'cancelled' WHERE driver_id = '00000000-0000-0000-0000-0000000fd003' AND status NOT IN ('delivered', 'cancelled');
DELETE FROM user_locations WHERE user_id = '00000000-0000-0000-0000-0000000fd003';
INSERT INTO errands (id, code, customer_id, kind, status, recipient_name, recipient_phone, address, estimate, delivery_fee, hold_amount, vendor_id, vendor_status, market_name, market_lat, market_lng, created_at)
SELECT ('ad00' || n || '000-0000-0000-0000-000000000001')::uuid, 'V-HOLD' || n, '00000000-0000-0000-0000-0000000fd002', 'vendor', 'searching', 'Cliente', '237690000952', 'Bonapriso', 3000, 1000, 4000,
       (SELECT v::uuid FROM t_j WHERE k = 'vendor'), 'accepted', 'Shop', 4.05, 9.70, now() - interval '10 minutes' FROM generate_series(1, 5) n;
INSERT INTO wallet_transactions (user_id, errand_id, direction, method, amount, status, reference, description)
SELECT '00000000-0000-0000-0000-0000000fd002', ('ad00' || n || '000-0000-0000-0000-000000000001')::uuid, 'debit', 'wallet', 4000, 'completed', 'ERH-HOLD' || n, 'Hold' FROM generate_series(1, 5) n;
-- Customers and couriers cannot touch the time, run the sweep or return goods.
SELECT t_as('00000000-0000-0000-0000-0000000fd002');
SET ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM set_vendor_hold((SELECT v::uuid FROM t_j WHERE k = 'vendor'), 60); PERFORM t_fail('customer changed the hold time'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM shelf_hold_sweep(); PERFORM t_fail('customer ran the shelf sweep'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM return_to_shelf('ad001000-0000-0000-0000-000000000001', 'x'); PERFORM t_fail('customer returned goods for a refund'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN UPDATE errands SET vendor_hold_until = now() + interval '9 days' WHERE id = 'ad001000-0000-0000-0000-000000000001'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF EXISTS (SELECT 1 FROM errands WHERE id = 'ad001000-0000-0000-0000-000000000001' AND vendor_hold_until IS NOT NULL) THEN PERFORM t_fail('customer moved the deadline'); END IF;
END $$;
RESET ROLE;
SELECT t_as('00000000-0000-0000-0000-0000000fd001');
SET ROLE authenticated;
DO $$ DECLARE vid uuid := (SELECT v::uuid FROM t_j WHERE k = 'vendor'); n int; BEGIN
  IF vendor_hold_minutes(vid) <> 60 THEN PERFORM t_fail('usual hold time wrong'); END IF;
  BEGIN PERFORM set_vendor_hold(vid, 5); PERFORM t_fail('5-minute hold accepted'); EXCEPTION WHEN raise_exception THEN NULL; END;
  PERFORM set_vendor_hold(vid, 40);
  FOR n IN 1..5 LOOP PERFORM vendor_order_action(('ad00' || n || '000-0000-0000-0000-000000000001')::uuid, 'ready'); END LOOP;
  IF (SELECT vendor_hold_until FROM errands WHERE id = 'ad001000-0000-0000-0000-000000000001') <> now() + interval '40 minutes' THEN PERFORM t_fail('deadline not set at ready'); END IF;
  BEGIN PERFORM vendor_order_action('ad001000-0000-0000-0000-000000000001', 'restocked'); PERFORM t_fail('restocked a live order'); EXCEPTION WHEN raise_exception THEN NULL; END;
END $$;
RESET ROLE;
-- A slowly prepared order that has just become ready is not cancelled by the general sweep.
UPDATE errands SET created_at = now() - interval '70 minutes' WHERE code LIKE 'V-HOLD%';
SELECT resilience_sweep();
SELECT shelf_hold_sweep();
DO $$ BEGIN IF (SELECT count(*) FROM errands WHERE code LIKE 'V-HOLD%' AND status = 'searching') <> 5 THEN PERFORM t_fail('ready order cancelled before its deadline'); END IF; END $$;
-- 1: deadline passed, no courier. Refund, both told, shop confirms.
UPDATE errands SET vendor_ready_at = now() - interval '41 minutes', vendor_hold_until = now() - interval '1 minute' WHERE code = 'V-HOLD1';
SELECT shelf_hold_sweep();
SELECT shelf_hold_sweep();
DO $$ DECLARE e errands%ROWTYPE; BEGIN
  SELECT * INTO e FROM errands WHERE code = 'V-HOLD1';
  IF e.status <> 'cancelled' OR e.vendor_status <> 'returned' OR e.payment_status <> 'refunded' THEN PERFORM t_fail('uncollected order not returned'); END IF;
  IF (SELECT wallet_balance FROM profiles WHERE id = e.customer_id) <> 34000 THEN PERFORM t_fail('uncollected order not refunded exactly once'); END IF;
  IF (SELECT count(*) FROM channel_outbox WHERE errand_id = e.id AND body LIKE '%remettez les articles en rayon%') <> 1 THEN PERFORM t_fail('shop not told once to restock'); END IF;
  IF (SELECT count(*) FROM channel_outbox WHERE errand_id = e.id AND body LIKE '%4000 FCFA sont de retour%') <> 1 THEN PERFORM t_fail('customer not told once of the refund'); END IF;
END $$;
SELECT t_as('00000000-0000-0000-0000-0000000fd001');
SET ROLE authenticated;
DO $$ BEGIN
  PERFORM vendor_order_action('ad001000-0000-0000-0000-000000000001', 'restocked');
  IF (SELECT vendor_restocked_at FROM errands WHERE id = 'ad001000-0000-0000-0000-000000000001') IS NULL THEN PERFORM t_fail('restocking not recorded'); END IF;
END $$;
RESET ROLE;
-- 2: a courier accepts two minutes before the end: gets 20 minutes, not more.
UPDATE errands SET vendor_ready_at = now() - interval '38 minutes', vendor_hold_until = now() + interval '2 minutes' WHERE code = 'V-HOLD2';
SELECT t_as('00000000-0000-0000-0000-0000000fd003');
SET ROLE authenticated;
DO $$ BEGIN
  PERFORM accept_errand('ad002000-0000-0000-0000-000000000001');
  IF (SELECT vendor_hold_until FROM errands WHERE id = 'ad002000-0000-0000-0000-000000000001') <> now() + interval '20 minutes' THEN PERFORM t_fail('late courier got no time to arrive'); END IF;
  PERFORM release_errand('ad002000-0000-0000-0000-000000000001');
END $$;
RESET ROLE;
-- Taking it again and again cannot hold the goods past the hard limit (40 + 20 minutes).
UPDATE errands SET vendor_ready_at = now() - interval '59 minutes', vendor_hold_until = now() + interval '1 minute' WHERE code = 'V-HOLD2';
SELECT t_as('00000000-0000-0000-0000-0000000fd003');
SET ROLE authenticated;
DO $$ BEGIN
  PERFORM accept_errand('ad002000-0000-0000-0000-000000000001');
  IF (SELECT vendor_hold_until FROM errands WHERE id = 'ad002000-0000-0000-0000-000000000001') > now() + interval '1 minute' THEN PERFORM t_fail('goods held past the hard limit'); END IF;
  -- Collected in time: the deadline no longer matters.
  PERFORM start_errand_delivery('ad002000-0000-0000-0000-000000000001');
END $$;
RESET ROLE;
UPDATE errands SET vendor_hold_until = now() - interval '1 hour' WHERE code = 'V-HOLD2';
SELECT shelf_hold_sweep();
DO $$ BEGIN
  IF (SELECT status FROM errands WHERE code = 'V-HOLD2') <> 'delivering' THEN PERFORM t_fail('collected order cancelled'); END IF;
  IF return_to_shelf('ad002000-0000-0000-0000-000000000001', 'x') THEN PERFORM t_fail('collected order returned'); END IF;
END $$;
UPDATE errands SET status = 'delivered' WHERE code = 'V-HOLD2';
-- 3: a courier who does not come loses the order; it goes back to the others.
SELECT t_as('00000000-0000-0000-0000-0000000fd003');
SET ROLE authenticated;
SELECT accept_errand('ad003000-0000-0000-0000-000000000001');
RESET ROLE;
UPDATE errands SET accepted_at = now() - interval '21 minutes', vendor_ready_at = now() - interval '25 minutes', vendor_hold_until = now() + interval '15 minutes' WHERE code = 'V-HOLD3';
-- ... unless he is arriving at the shop.
INSERT INTO user_locations (user_id, latitude, longitude, updated_at) VALUES ('00000000-0000-0000-0000-0000000fd003', 4.0502, 9.7002, now())
  ON CONFLICT (user_id) DO UPDATE SET latitude = 4.0502, longitude = 9.7002, updated_at = now();
SELECT shelf_hold_sweep();
DO $$ BEGIN IF (SELECT status FROM errands WHERE code = 'V-HOLD3') <> 'accepted' THEN PERFORM t_fail('order taken from a courier arriving at the shop'); END IF; END $$;
DELETE FROM user_locations WHERE user_id = '00000000-0000-0000-0000-0000000fd003';
SELECT shelf_hold_sweep();
DO $$ BEGIN
  IF (SELECT status FROM errands WHERE code = 'V-HOLD3') <> 'searching' OR (SELECT driver_id FROM errands WHERE code = 'V-HOLD3') IS NOT NULL THEN PERFORM t_fail('order kept by a courier who never came'); END IF;
END $$;
-- 4: still being prepared, past the search time and the preparation time: nobody available.
UPDATE errands SET vendor_status = 'accepted', vendor_hold_until = NULL, created_at = now() - interval '5 hours' WHERE code = 'V-HOLD4';
SELECT resilience_sweep();
DO $$ BEGIN
  IF (SELECT vendor_status FROM errands WHERE code = 'V-HOLD4') <> 'returned' THEN PERFORM t_fail('order without courier not returned to the shop'); END IF;
END $$;
-- 5: the recipient's page shows the shop and the deadline.
DO $$ DECLARE d jsonb := errand_public((SELECT track_token FROM errands WHERE code = 'V-HOLD5')); BEGIN
  IF d ->> 'shop' <> 'Shop' OR d ->> 'shop_status' <> 'ready' OR d ->> 'hold_until' IS NULL THEN PERFORM t_fail('tracking page misses the deadline'); END IF;
END $$;


-- 50. From order to delivery: slot, messages, rating the courier -------------------------
RESET ROLE;
DELETE FROM channel_outbox WHERE errand_id IN (SELECT id FROM errands WHERE code LIKE 'V-HOLD%');
UPDATE errands SET status = 'cancelled' WHERE driver_id = '00000000-0000-0000-0000-0000000fd003' AND status NOT IN ('delivered', 'cancelled');
DO $$ DECLARE b text; m text; BEGIN
  SELECT u.email INTO m FROM auth.users u WHERE u.id = '00000000-0000-0000-0000-0000000fd002';
  -- No real mailbox: confirmation by SMS.
  UPDATE auth.users SET email = 'x@phone.invalid' WHERE id = '00000000-0000-0000-0000-0000000fd002';
  INSERT INTO errands (id, code, customer_id, kind, recipient_name, recipient_phone, address, estimate, delivery_fee, distance_km, payment_method, payment_status)
  VALUES ('ae001000-0000-0000-0000-000000000001', 'E-UPD1', '00000000-0000-0000-0000-0000000fd002', 'essentials', 'Cliente', '237690000952', 'Bonapriso', 3000, 1000, 5, 'cash', 'cash_due');
  SELECT body INTO b FROM channel_outbox WHERE errand_id = 'ae001000-0000-0000-0000-000000000001';
  IF b IS NULL OR b NOT LIKE '%enregistrée%entre%et%/?o=%' OR length(b) > 200 THEN PERFORM t_fail('no short SMS confirmation: ' || coalesce(b, 'none')); END IF;
  IF (SELECT slot_to - slot_from FROM errands WHERE code = 'E-UPD1') <> interval '30 minutes' THEN PERFORM t_fail('no delivery slot'); END IF;
  -- A real mailbox: by email instead, and the final receipt still has its own place.
  UPDATE auth.users SET email = 'cliente@mboa.cm' WHERE id = '00000000-0000-0000-0000-0000000fd002';
  INSERT INTO errands (id, code, customer_id, kind, recipient_name, recipient_phone, address, estimate, delivery_fee, distance_km)
  VALUES ('ae002000-0000-0000-0000-000000000001', 'E-UPD2', '00000000-0000-0000-0000-0000000fd002', 'essentials', 'Cliente', '237690000952', 'Bonapriso', 3000, 1000, 5);
  IF EXISTS (SELECT 1 FROM channel_outbox WHERE errand_id = 'ae002000-0000-0000-0000-000000000001') THEN PERFORM t_fail('SMS sent although the email goes out'); END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(email_outbox_take(100)) x WHERE x ->> 'type' = 'confirmation' AND x -> 'summary' ->> 'ref' = 'E-UPD2' AND length(x ->> 'token') = 16) THEN PERFORM t_fail('confirmation email not queued'); END IF;
  UPDATE auth.users SET email = m WHERE id = '00000000-0000-0000-0000-0000000fd002';
  UPDATE errands SET status = 'cancelled' WHERE code = 'E-UPD2';
END $$;
-- The courier takes it, leaves and delivers.
SELECT t_as('00000000-0000-0000-0000-0000000fd003');
SET ROLE authenticated;
DO $$ BEGIN
  PERFORM accept_errand('ae001000-0000-0000-0000-000000000001');
  PERFORM start_errand_delivery('ae001000-0000-0000-0000-000000000001');
  PERFORM errand_at_door('ae001000-0000-0000-0000-000000000001');
  PERFORM complete_errand('ae001000-0000-0000-0000-000000000001', t_code('ae001000-0000-0000-0000-000000000001'));
  IF EXISTS (SELECT 1 FROM channel_outbox) THEN PERFORM t_fail('courier reads messages'); END IF;
  BEGIN PERFORM 1 FROM errand_review_links; PERFORM t_fail('courier reads rating links'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM rate_errand('ae001000-0000-0000-0000-000000000001', 5); PERFORM t_fail('courier rated himself'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM rate_errand_link((SELECT left(track_token, 20) FROM errands WHERE code = 'E-UPD1'), 5); PERFORM t_fail('courier rated himself with the tracking link'); EXCEPTION WHEN raise_exception THEN NULL; END;
  BEGIN PERFORM save_errand_review('ae001000-0000-0000-0000-000000000001', NULL, 'x', 5, NULL); PERFORM t_fail('courier wrote a rating directly'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$ DECLARE c text := (SELECT code FROM errand_codes WHERE errand_id = 'ae001000-0000-0000-0000-000000000001'); BEGIN
  IF NOT EXISTS (SELECT 1 FROM channel_outbox WHERE errand_id = 'ae001000-0000-0000-0000-000000000001' AND body LIKE '%est en route%Code%' || c || '%') THEN PERFORM t_fail('customer not told the courier is on the way'); END IF;
  IF NOT EXISTS (SELECT 1 FROM channel_outbox WHERE errand_id = 'ae001000-0000-0000-0000-000000000001' AND body LIKE '%/?review=' || (SELECT token FROM errand_review_links WHERE errand_id = 'ae001000-0000-0000-0000-000000000001')) THEN PERFORM t_fail('no rating invitation'); END IF;
END $$;
-- The link works without an account, once; the rating counts for the courier.
CREATE TEMP TABLE t_link AS SELECT token, (SELECT left(track_token, 16) FROM errands WHERE code = 'E-UPD1') AS track FROM errand_review_links WHERE errand_id = 'ae001000-0000-0000-0000-000000000001';
GRANT SELECT ON t_link TO anon;
SELECT set_config('request.jwt.claims', '{}', false);
SET ROLE anon;
DO $$ DECLARE k text := (SELECT token FROM t_link); BEGIN
  IF errand_public((SELECT track FROM t_link)) ->> 'code' <> 'E-UPD1' THEN PERFORM t_fail('short tracking link broken'); END IF;
  IF errand_public(left((SELECT track FROM t_link), 15)) IS NOT NULL THEN PERFORM t_fail('partial tracking link accepted'); END IF;
  IF (errand_review_page(k) ->> 'done')::boolean THEN PERFORM t_fail('already rated?'); END IF;
  BEGIN PERFORM rate_errand_link(k, 9); PERFORM t_fail('9 stars accepted'); EXCEPTION WHEN raise_exception THEN NULL; END;
  IF (rate_errand_link(k, 4, 'Rapide') ->> 'already')::boolean THEN PERFORM t_fail('first rating refused'); END IF;
  IF NOT (rate_errand_link(k, 1, 'x') ->> 'already')::boolean THEN PERFORM t_fail('rated twice'); END IF;
  IF errand_review_page('00000000000000000000') IS NOT NULL THEN PERFORM t_fail('made-up rating link'); END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT rating FROM ride_reviews WHERE errand_id = 'ae001000-0000-0000-0000-000000000001' AND driver_id = '00000000-0000-0000-0000-0000000fd003') <> 4 THEN PERFORM t_fail('rating not kept for the courier'); END IF;
END $$;


-- 51. Finding a courier: nearest first, wider, bonus, team alert -------------------------
RESET ROLE;
UPDATE app_settings SET value = value || '{"max_km": 15}' WHERE key = 'dispatch';
UPDATE errands SET status = 'cancelled' WHERE status NOT IN ('delivered', 'cancelled');
UPDATE profiles SET is_online = false, errands_enabled = false WHERE role IN ('driver', 'owner');
INSERT INTO auth.users (id, email) SELECT ('af10000' || n || '-0000-0000-0000-000000000001')::uuid, 'courier' || n || '@x.cm' FROM generate_series(1, 5) n;
INSERT INTO profiles (id, full_name, role) SELECT ('af10000' || n || '-0000-0000-0000-000000000001')::uuid, 'Courier ' || n, 'driver' FROM generate_series(1, 5) n
  ON CONFLICT (id) DO UPDATE SET role = 'driver';
UPDATE profiles SET role = 'driver', provider_status = 'approved', vehicle_type = 'Moto', errands_enabled = true, is_online = true WHERE id::text LIKE 'af10000%';
-- 1 at 1 km, 2 at 5 km, 3 at 12 km, 4 at 100 km, 5 phone locked but reachable by notification.
INSERT INTO user_locations (user_id, latitude, longitude, updated_at) VALUES
  ('af100001-0000-0000-0000-000000000001', 4.059, 9.70, now()), ('af100002-0000-0000-0000-000000000001', 4.095, 9.70, now()),
  ('af100003-0000-0000-0000-000000000001', 4.158, 9.70, now()), ('af100004-0000-0000-0000-000000000001', 4.95, 9.70, now())
  ON CONFLICT (user_id) DO UPDATE SET latitude = EXCLUDED.latitude, updated_at = now();
UPDATE profiles SET is_online = false WHERE id = 'af100005-0000-0000-0000-000000000001';
SELECT t_as('af100005-0000-0000-0000-000000000001');
SET ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM save_push_subscription('https://evil.example/x', repeat('B', 87), repeat('a', 22)); PERFORM t_fail('push to any address accepted'); EXCEPTION WHEN raise_exception THEN NULL; END;
  BEGIN PERFORM save_push_subscription('https://fcm.googleapis.com.evil.example/x', repeat('B', 87), repeat('a', 22)); PERFORM t_fail('look-alike push address accepted'); EXCEPTION WHEN raise_exception THEN NULL; END;
  PERFORM save_push_subscription('https://fcm.googleapis.com/fcm/send/abc', repeat('B', 87), repeat('a', 22));
  BEGIN PERFORM 1 FROM push_subscriptions; PERFORM t_fail('subscriptions readable'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM 1 FROM internal_config; PERFORM t_fail('internal keys readable'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM push_keys(); PERFORM t_fail('push keys readable'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM dispatch_errand('af200001-0000-0000-0000-000000000001'); PERFORM t_fail('client ran the dispatch'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM admin_waiting_orders(); PERFORM t_fail('courier read the team view'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM call_function('push-send'); PERFORM t_fail('client called functions'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
CREATE FUNCTION t_offers() RETURNS text LANGUAGE sql AS $$ SELECT string_agg(substr(driver_id::text, 8, 1), '' ORDER BY driver_id) FROM courier_offers WHERE errand_id = 'af200001-0000-0000-0000-000000000001' AND declined_at IS NULL $$;
CREATE FUNCTION t_later(m int) RETURNS void LANGUAGE sql AS $$ UPDATE errand_dispatch SET from_at = now() - make_interval(mins => m), last_run_at = now() - interval '1 minute' WHERE errand_id = 'af200001-0000-0000-0000-000000000001'; UPDATE courier_offers SET created_at = created_at - interval '1 minute'; $$;
INSERT INTO errands (id, code, customer_id, kind, recipient_name, recipient_phone, address, lat, lng, estimate, delivery_fee, distance_km, payment_method, payment_status)
VALUES ('af200001-0000-0000-0000-000000000001', 'E-DISP1', '00000000-0000-0000-0000-0000000fd002', 'essentials', 'Cliente', '237690000952', 'Bonapriso', 4.05, 9.70, 3000, 1000, 5, 'cash', 'cash_due');
DO $$ BEGIN
  IF t_offers() IS DISTINCT FROM '1' THEN PERFORM t_fail('nearest courier not alerted first: ' || coalesce(t_offers(), 'nobody')); END IF;
  PERFORM t_later(1); PERFORM dispatch_sweep();
  IF t_offers() <> '12' THEN PERFORM t_fail('second round wrong: ' || t_offers()); END IF;
  PERFORM t_later(2); PERFORM dispatch_sweep();
  IF t_offers() NOT IN ('123', '1235') THEN PERFORM t_fail('third round wrong: ' || t_offers()); END IF;
  IF extract(hour FROM now() AT TIME ZONE 'Africa/Douala') BETWEEN 6 AND 21 AND (t_offers() <> '1235' OR NOT EXISTS (SELECT 1 FROM push_outbox WHERE title LIKE '%850 FCFA')) THEN PERFORM t_fail('locked phone not notified'); END IF;
  IF (SELECT courier_bonus FROM errands WHERE code = 'E-DISP1') <> 0 THEN PERFORM t_fail('bonus too early'); END IF;
  PERFORM t_later(5); PERFORM dispatch_sweep();
  IF (SELECT courier_bonus FROM errands WHERE code = 'E-DISP1') <> 150 THEN PERFORM t_fail('bonus not raised'); END IF;
  PERFORM t_later(40); PERFORM dispatch_sweep();
  IF (SELECT courier_bonus FROM errands WHERE code = 'E-DISP1') <> 300 THEN PERFORM t_fail('bonus over its limit'); END IF;
  IF (SELECT team_alerted_at FROM errand_dispatch WHERE errand_id = 'af200001-0000-0000-0000-000000000001') IS NULL THEN PERFORM t_fail('team not alerted'); END IF;
END $$;
SELECT t_as('af100002-0000-0000-0000-000000000001');
SET ROLE authenticated;
DO $$ DECLARE o jsonb := my_courier_offers(); BEGIN
  IF jsonb_array_length(o) <> 1 OR (o -> 0 ->> 'pay')::int <> 1150 OR o::text LIKE '%952%' THEN PERFORM t_fail('courier offer wrong: ' || o); END IF;
  IF EXISTS (SELECT 1 FROM courier_offers WHERE driver_id <> auth.uid()) THEN PERFORM t_fail('courier sees other offers'); END IF;
  BEGIN UPDATE errands SET courier_bonus = 5000 WHERE code = 'E-DISP1'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM decline_courier_offer('af200001-0000-0000-0000-000000000001');
  IF jsonb_array_length(my_courier_offers()) <> 0 THEN PERFORM t_fail('declined offer still shown'); END IF;
END $$;
RESET ROLE;
-- Accepted, given back: the others are asked again, not him.
SELECT t_as('af100001-0000-0000-0000-000000000001');
SET ROLE authenticated;
DO $$ BEGIN
  PERFORM accept_errand('af200001-0000-0000-0000-000000000001');
  IF jsonb_array_length(my_courier_offers()) <> 0 THEN PERFORM t_fail('busy courier gets offers'); END IF;
  PERFORM release_errand('af200001-0000-0000-0000-000000000001');
  IF jsonb_array_length(my_courier_offers()) <> 0 THEN PERFORM t_fail('offer back to the courier who gave it up'); END IF;
END $$;
RESET ROLE;
DO $$ BEGIN IF t_offers() IS NULL THEN PERFORM t_fail('nobody asked after a release'); END IF; END $$;
-- Delivered: the bonus is paid by MboaExpress, on top of the cash.
SELECT t_as('af100003-0000-0000-0000-000000000001');
SET ROLE authenticated;
DO $$ DECLARE x uuid := 'af200001-0000-0000-0000-000000000001'; BEGIN
  PERFORM accept_errand(x); PERFORM start_errand_delivery(x);
  UPDATE user_locations SET latitude = 4.05, updated_at = now() WHERE user_id = auth.uid();
  PERFORM errand_at_door(x); PERFORM complete_errand(x, t_code(x));
  IF (SELECT driver_earning FROM errands WHERE id = x) <> 1150 THEN PERFORM t_fail('bonus not in the earning'); END IF;
  IF (SELECT charged_amount FROM errands WHERE id = x) > 4000 THEN PERFORM t_fail('customer charged for the bonus'); END IF;
  IF (SELECT wallet_balance FROM profiles WHERE id = auth.uid()) <> 300 THEN PERFORM t_fail('cash order bonus not paid'); END IF;
  -- Going offline is a choice; losing the network is not.
  UPDATE profiles SET is_online = false WHERE id = auth.uid();
  IF NOT (SELECT offline_by_choice FROM profiles WHERE id = auth.uid()) THEN PERFORM t_fail('offline choice not kept'); END IF;
END $$;
RESET ROLE;
-- Notifications are taken once; a dead phone is forgotten; so are erased accounts.
DO $$ DECLARE r jsonb; k text := (SELECT value FROM internal_config WHERE key = 'call_key'); BEGIN
  PERFORM push_notify('af100005-0000-0000-0000-000000000001', 'T', 'B', '/', 'x');
  r := push_take(50);
  IF jsonb_array_length(r) < 1 OR jsonb_array_length(push_take(50)) <> 0 THEN PERFORM t_fail('notifications taken twice'); END IF;
  PERFORM push_done((r -> 0 ->> 'id')::bigint, false, true);
  IF EXISTS (SELECT 1 FROM push_subscriptions WHERE user_id = 'af100005-0000-0000-0000-000000000001') THEN PERFORM t_fail('dead phone kept'); END IF;
  IF NOT internal_key_ok(k) OR internal_key_ok(left(k, 63) || 'x') OR internal_key_ok(NULL) THEN PERFORM t_fail('internal key check wrong'); END IF;
  INSERT INTO channel_outbox (channel, phone, body, created_at) VALUES ('sms', '237600000001', 'old', now() - interval '1 day'), ('sms', '237600000001', 'new', now());
  IF EXISTS (SELECT 1 FROM channel_outbox_take(200) WHERE body = 'old') THEN PERFORM t_fail('stale text sent'); END IF;
  IF EXISTS (SELECT 1 FROM channel_outbox_take(200) WHERE body = 'new') THEN PERFORM t_fail('text taken twice'); END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 52. Rides find the right vehicle; paid rides are always refunded
-- ---------------------------------------------------------------------------
\echo '52 ride dispatch'
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('b0100001-0000-0000-0000-000000000001', 'r1@t', '{"full_name":"Rita Rider"}'),
  ('b0200001-0000-0000-0000-000000000001', 'c1@t', '{"full_name":"Small Car","role":"driver"}'),
  ('b0300001-0000-0000-0000-000000000001', 'c2@t', '{"full_name":"Van Man","role":"driver"}'),
  ('b0400001-0000-0000-0000-000000000001', 'c3@t', '{"full_name":"Moto Man","role":"driver"}'),
  ('b0500001-0000-0000-0000-000000000001', 'c4@t', '{"full_name":"Far Van","role":"driver"}');
UPDATE profiles SET is_online = false WHERE id::text NOT LIKE 'b0%';
UPDATE profiles SET wallet_balance = 10000 WHERE id = 'b0100001-0000-0000-0000-000000000001';
UPDATE profiles SET provider_status = 'active', is_online = true, vehicle_type = CASE WHEN full_name = 'Moto Man' THEN 'Moto' ELSE 'Car' END WHERE id::text LIKE 'b0%' AND role = 'driver';
INSERT INTO provider_vehicles (provider_id, vehicle_type, make, model, registration_number) VALUES
  ('b0200001-0000-0000-0000-000000000001', 'Car', 'Toyota', 'Yaris LT 123 AB', 'LT 123 AB'),
  ('b0300001-0000-0000-0000-000000000001', 'Car', 'Toyota', 'Hiace', 'LT 124 AB'),
  ('b0500001-0000-0000-0000-000000000001', 'Car', 'Toyota', 'Hiace', 'LT 125 AB');
INSERT INTO user_locations (user_id, latitude, longitude, updated_at) VALUES
  ('b0200001-0000-0000-0000-000000000001', 4.051, 9.70, now()), ('b0300001-0000-0000-0000-000000000001', 4.055, 9.70, now()),
  ('b0400001-0000-0000-0000-000000000001', 4.051, 9.70, now()), ('b0500001-0000-0000-0000-000000000001', 4.12, 9.70, now())
  ON CONFLICT (user_id) DO UPDATE SET latitude = EXCLUDED.latitude, longitude = EXCLUDED.longitude, updated_at = now();
CREATE OR REPLACE FUNCTION pg_temp.off(j uuid) RETURNS text LANGUAGE sql AS $$
  SELECT coalesce(string_agg(split_part(p.full_name, ' ', 1), ',' ORDER BY p.full_name), '') FROM job_offers o JOIN profiles p ON p.id = o.driver_id WHERE o.job_id = j AND o.declined_at IS NULL $$;
DO $$ BEGIN
  IF (SELECT label FROM vehicle_models m JOIN vehicle_space s ON s.model_key = m.key WHERE driver_id = 'b0200001-0000-0000-0000-000000000001') <> 'toyota yaris' THEN PERFORM t_fail('plate kept in the model name'); END IF;
END $$;
SELECT t_as('b0100001-0000-0000-0000-000000000001');
SET ROLE authenticated;
DO $$ BEGIN
  INSERT INTO ride_requests (id, pickup, destination, vehicle_type, payment_method, fare, service_type, luggage_count, passenger_count) VALUES ('b1000001-0000-0000-0000-000000000001', 'Akwa, Douala', 'Bonapriso, Douala', 'Car', 'MboaExpress Wallet', 3000, 'standard', 5, 2);
  PERFORM wallet_pay(3000, 'x', 'b1000001-0000-0000-0000-000000000001');
  BEGIN INSERT INTO ride_requests (pickup, destination, vehicle_type, payment_method, fare, service_type, luggage_count) VALUES ('A', 'B', 'Moto', 'Cash', 500, 'moto', 1); PERFORM t_fail('moto with luggage'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'MOTO_NOT%' THEN RAISE; END IF; END;
  IF (cars_for_group(5, 2) ->> 'fits')::boolean IS NOT TRUE OR (cars_for_group(11, 2) ->> 'fits')::boolean THEN PERFORM t_fail('group check wrong'); END IF;
END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM job_offers) THEN PERFORM t_fail('passenger sees offers'); END IF; END $$;
RESET ROLE;
DO $$ BEGIN
  -- The pickup point comes a moment later: nobody is alerted before.
  IF pg_temp.off('b1000001-0000-0000-0000-000000000001') <> '' THEN PERFORM t_fail('alerted without a pickup'); END IF;
END $$;
SELECT t_as('b0100001-0000-0000-0000-000000000001');
SET ROLE authenticated;
UPDATE ride_requests SET pickup_lat = 4.05, pickup_lng = 9.70, destination_lat = 4.03, destination_lng = 9.69 WHERE id = 'b1000001-0000-0000-0000-000000000001';
RESET ROLE;
DO $$ BEGIN IF pg_temp.off('b1000001-0000-0000-0000-000000000001') <> 'Van' THEN PERFORM t_fail('wrong vehicles alerted: ' || pg_temp.off('b1000001-0000-0000-0000-000000000001')); END IF; END $$;
-- The small car nearby neither sees it nor can take it.
SELECT t_as('b0200001-0000-0000-0000-000000000001');
SET ROLE authenticated;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM ride_requests WHERE id = 'b1000001-0000-0000-0000-000000000001') OR jsonb_array_length(my_job_offers()) <> 0 THEN PERFORM t_fail('small car sees a 5 bag ride'); END IF;
  BEGIN PERFORM accept_ride('b1000001-0000-0000-0000-000000000001'); PERFORM t_fail('small car took a 5 bag ride'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'NOT_SUITABLE%' THEN RAISE; END IF; END;
  BEGIN PERFORM set_my_vehicle_space(4, 9); PERFORM t_fail('any luggage figure accepted'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'TOO_MANY%' THEN RAISE; END IF; END;
  PERFORM set_my_vehicle_space(3, 1);
  IF (my_vehicle_space() ->> 'bags')::int <> 1 THEN PERFORM t_fail('own space not saved'); END IF;
END $$;
RESET ROLE;
SELECT t_as('b0300001-0000-0000-0000-000000000001');
SET ROLE authenticated;
DO $$ DECLARE x uuid := 'b1000001-0000-0000-0000-000000000001'; o jsonb := my_job_offers(); BEGIN
  IF jsonb_array_length(o) <> 1 OR (o -> 0 ->> 'luggage')::int <> 5 OR o::text LIKE '%Rita%' THEN PERFORM t_fail('ride offer wrong ' || o); END IF;
  PERFORM accept_ride(x);
  BEGIN PERFORM passenger_no_show(x); PERFORM t_fail('no-show before arrival'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'NOT_ARRIVED%' THEN RAISE; END IF; END;
  PERFORM release_ride(x, 'flat tyre');
END $$;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT status || coalesce(driver_name, '-') FROM ride_requests WHERE id = 'b1000001-0000-0000-0000-000000000001') <> 'searching-' THEN PERFORM t_fail('ride not given back'); END IF;
  IF pg_temp.off('b1000001-0000-0000-0000-000000000001') <> 'Far' THEN PERFORM t_fail('others not asked: ' || pg_temp.off('b1000001-0000-0000-0000-000000000001')); END IF;
  IF EXISTS (SELECT 1 FROM ride_pins WHERE ride_id = 'b1000001-0000-0000-0000-000000000001') THEN PERFORM t_fail('old PIN kept'); END IF;
  -- Nobody comes: cancelled and refunded once, not from the booking time but from the release.
  UPDATE ride_requests SET created_at = now() - interval '2 hours' WHERE id = 'b1000001-0000-0000-0000-000000000001';
  PERFORM resilience_sweep();
  IF (SELECT status FROM ride_requests WHERE id = 'b1000001-0000-0000-0000-000000000001') <> 'searching' THEN PERFORM t_fail('cancelled right after a release'); END IF;
  UPDATE job_dispatch SET from_at = now() - interval '30 minutes' WHERE job_id = 'b1000001-0000-0000-0000-000000000001';
  PERFORM resilience_sweep();
  IF (SELECT status || payment_status FROM ride_requests WHERE id = 'b1000001-0000-0000-0000-000000000001') <> 'cancelledrefunded' THEN PERFORM t_fail('no refund when no driver came'); END IF;
  PERFORM wallet_refund_ride('b0100001-0000-0000-0000-000000000001', 'b1000001-0000-0000-0000-000000000001');
  IF (SELECT wallet_balance FROM profiles WHERE id = 'b0100001-0000-0000-0000-000000000001') <> 10000 THEN PERFORM t_fail('refund wrong'); END IF;
END $$;
-- Mobile money confirmed after the cancellation; cancelling at the pickup; no-show.
INSERT INTO ride_requests (id, user_id, pickup, destination, vehicle_type, payment_method, fare, status, service_type, payment_status, pickup_lat, pickup_lng) VALUES
  ('b1000002-0000-0000-0000-000000000001', 'b0100001-0000-0000-0000-000000000001', 'A', 'B', 'Car', 'MTN MoMo', 2000, 'cancelled', 'standard', 'pending', 4.05, 9.7),
  ('b1000003-0000-0000-0000-000000000001', 'b0100001-0000-0000-0000-000000000001', 'A', 'B', 'Car', 'Cash', 2000, 'searching', 'standard', 'pay_on_arrival', 4.05, 9.7),
  ('b1000004-0000-0000-0000-000000000001', 'b0100001-0000-0000-0000-000000000001', 'A', 'B', 'Car', 'Cash', 2000, 'searching', 'standard', 'pay_on_arrival', 4.05, 9.7);
INSERT INTO payment_attempts (reference, user_id, purpose, ride_id, amount, operator, phone, status) VALUES ('T52', 'b0100001-0000-0000-0000-000000000001', 'ride', 'b1000002-0000-0000-0000-000000000001', 2000, 'mtn', '237670000000', 'pending');
SELECT settle_payment('T52', true, 2000);
UPDATE user_locations SET latitude = 4.05, updated_at = now() WHERE user_id = 'b0300001-0000-0000-0000-000000000001';
DO $$ BEGIN IF (SELECT wallet_balance FROM profiles WHERE id = 'b0100001-0000-0000-0000-000000000001') <> 12000 THEN PERFORM t_fail('late mobile money not refunded'); END IF; END $$;
SELECT t_as('b0300001-0000-0000-0000-000000000001');
SET ROLE authenticated;
DO $$ BEGIN
  PERFORM accept_ride('b1000003-0000-0000-0000-000000000001');
  BEGIN PERFORM accept_ride('b1000004-0000-0000-0000-000000000001'); PERFORM t_fail('two rides at once'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'BUSY%' THEN RAISE; END IF; END;
  PERFORM driver_arrived('b1000003-0000-0000-0000-000000000001');
  BEGIN PERFORM passenger_no_show('b1000003-0000-0000-0000-000000000001'); PERFORM t_fail('no-show at once'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'TOO_EARLY%' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
UPDATE ride_requests SET arrived_at = now() - interval '11 minutes' WHERE id = 'b1000003-0000-0000-0000-000000000001';
SELECT t_as('b0300001-0000-0000-0000-000000000001');
SET ROLE authenticated;
DO $$ BEGIN BEGIN PERFORM passenger_no_show('b1000003-0000-0000-0000-000000000001'); PERFORM t_fail('left without calling'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'CONTACT_FIRST%' THEN RAISE; END IF; END; END $$;
SELECT send_trip_message('ride', 'b1000003-0000-0000-0000-000000000001', 'Where are you?');
SELECT passenger_no_show('b1000003-0000-0000-0000-000000000001');
SELECT accept_ride('b1000004-0000-0000-0000-000000000001'), driver_arrived('b1000004-0000-0000-0000-000000000001');
RESET ROLE;
SELECT t_as('b0100001-0000-0000-0000-000000000001');
SET ROLE authenticated;
SELECT cancel_ride('b1000004-0000-0000-0000-000000000001', 'too long');
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM ride_requests WHERE id IN ('b1000003-0000-0000-0000-000000000001', 'b1000004-0000-0000-0000-000000000001') AND status <> 'cancelled') THEN PERFORM t_fail('not cancelled'); END IF;
  BEGIN PERFORM admin_vehicle_models(); PERFORM t_fail('passenger reads vehicle models'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM vehicle_models_save('[]'); PERFORM t_fail('passenger saves vehicle models'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
-- The AI check: names only, unsure answers do not change anything, the team decides last.
DO $$ DECLARE j jsonb := vehicle_models_to_check(50); BEGIN
  IF j::text ~ '(LT|lt) ?12' OR j::text LIKE '%b0200001%' OR j::text NOT LIKE '%toyota hiace%' THEN PERFORM t_fail('AI list wrong ' || j::text); END IF;
  PERFORM vehicle_models_save('[{"key":"car:toyota hiace","seats":8,"bags":9,"confidence":0.9},{"key":"car:toyota yaris","seats":4,"bags":9,"confidence":0.3},{"key":"car:toyota hiace","seats":99,"bags":99,"confidence":1}]');
  IF (SELECT bags || source FROM vehicle_models WHERE key = 'car:toyota hiace') <> '9ai' OR (SELECT bags || source FROM vehicle_models WHERE key = 'car:toyota yaris') <> '2rules' THEN PERFORM t_fail('AI answer saved wrong'); END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 53. Courier shifts, ride for someone else, passenger rating, change to wallet
-- ---------------------------------------------------------------------------
\echo '53 shifts and trust'
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('b5000001-0000-0000-0000-000000000001', 's1@t', '{"full_name":"Shift One","role":"driver"}'), ('b5000002-0000-0000-0000-000000000001', 's2@t', '{"full_name":"Shift Two","role":"driver"}'),
  ('b5000003-0000-0000-0000-000000000001', 's3@t', '{"full_name":"Near Free","role":"driver"}'), ('b5000004-0000-0000-0000-000000000001', 'sc@t', '{"full_name":"Sara Client"}'), ('b5000009-0000-0000-0000-000000000001', 'sa@t', '{"full_name":"Shift Admin"}');
UPDATE profiles SET is_online = false WHERE id::text NOT LIKE 'b5%';
UPDATE profiles SET role = 'admin' WHERE id = 'b5000009-0000-0000-0000-000000000001';
UPDATE profiles SET provider_status = 'active', vehicle_type = 'Moto', errands_enabled = true, is_online = true, wallet_balance = 0 WHERE id::text LIKE 'b5%' AND role = 'driver';
INSERT INTO user_locations (user_id, latitude, longitude, updated_at) VALUES ('b5000001-0000-0000-0000-000000000001', 4.075, 9.70, now()), ('b5000002-0000-0000-0000-000000000001', 4.40, 9.70, now()), ('b5000003-0000-0000-0000-000000000001', 4.0505, 9.70, now())
  ON CONFLICT (user_id) DO UPDATE SET latitude = EXCLUDED.latitude, longitude = EXCLUDED.longitude, updated_at = now();
SELECT t_as('b5000001-0000-0000-0000-000000000001');
SET ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM admin_shifts(); PERFORM t_fail('courier reads the plan'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM 1 FROM shift_bookings; PERFORM t_fail('bookings table open'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM shift_sweep(); PERFORM t_fail('sweep open'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
SELECT t_as('b5000009-0000-0000-0000-000000000001');
SET ROLE authenticated;
DO $$ DECLARE d date := (now() AT TIME ZONE 'Africa/Douala')::date; BEGIN
  IF admin_create_shifts('Akwa', 4.05, 9.70, 4, ARRAY[d + 1, d + 2], '18:00', '22:00', 1, 600) <> 2 THEN PERFORM t_fail('shifts not opened'); END IF;
  PERFORM admin_create_shifts('Deido', 4.07, 9.71, 4, ARRAY[d + 1], '20:00', '23:30', 5, 0);
  BEGIN PERFORM admin_create_shifts('X zone', 4.05, 9.70, 4, ARRAY[d + 1], '08:00', '10:00', 1, 99999); PERFORM t_fail('any guarantee accepted'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'TOO_HIGH%' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
CREATE OR REPLACE FUNCTION pg_temp.sh(z text, k int) RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM courier_shifts WHERE zone = z ORDER BY starts_at OFFSET k LIMIT 1 $$;
SELECT set_config('t.a', pg_temp.sh('Akwa', 0)::text, false), set_config('t.b', pg_temp.sh('Akwa', 1)::text, false), set_config('t.d', pg_temp.sh('Deido', 0)::text, false);
SELECT t_as('b5000001-0000-0000-0000-000000000001');
SET ROLE authenticated;
DO $$ BEGIN
  PERFORM book_shift(current_setting('t.a')::uuid); PERFORM book_shift(current_setting('t.b')::uuid);
  BEGIN PERFORM book_shift(current_setting('t.d')::uuid); PERFORM t_fail('overlapping shifts'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'OVERLAP%' THEN RAISE; END IF; END;
  IF (cancel_shift_booking(current_setting('t.b')::uuid) ->> 'late')::boolean THEN PERFORM t_fail('early cancel counted late'); END IF;
END $$;
RESET ROLE;
SELECT t_as('b5000002-0000-0000-0000-000000000001');
SET ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM book_shift(current_setting('t.a')::uuid); PERFORM t_fail('more couriers than places'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'FULL%' THEN RAISE; END IF; END;
  PERFORM book_shift(current_setting('t.d')::uuid);
END $$;
RESET ROLE;
SELECT t_as('b5000004-0000-0000-0000-000000000001');
SET ROLE authenticated;
DO $$ BEGIN BEGIN PERFORM book_shift(current_setting('t.b')::uuid); PERFORM t_fail('customer booked a shift'); EXCEPTION WHEN insufficient_privilege THEN NULL; END; END $$;
RESET ROLE;
-- The shifts run now: One is in the zone, Two is far from his.
UPDATE courier_shifts SET starts_at = now() - interval '5 minutes', ends_at = now() + interval '3 hours 55 minutes' WHERE id IN (current_setting('t.a')::uuid, current_setting('t.d')::uuid);
SELECT shift_sweep(); SELECT shift_sweep();
DO $$ BEGIN
  IF (SELECT status || minutes_present FROM shift_bookings WHERE shift_id = current_setting('t.a')::uuid) <> 'active1' THEN PERFORM t_fail('shift not started once'); END IF;
  IF (SELECT status FROM shift_bookings WHERE shift_id = current_setting('t.d')::uuid) <> 'booked' THEN PERFORM t_fail('started far from the zone'); END IF;
END $$;
-- An order in the zone: the courier on shift is asked with the first ones although further away.
INSERT INTO errands (id, code, customer_id, kind, status, recipient_name, recipient_phone, address, lat, lng, market_lat, market_lng, estimate, delivery_fee, hold_amount, payment_method)
VALUES ('b5a00001-0000-0000-0000-000000000001', 'E-SHIFT1', 'b5000004-0000-0000-0000-000000000001', 'essentials', 'searching', 'Sara', '237690000953', 'Akwa', 4.05, 9.70, 4.05, 9.70, 3000, 1000, 4000, 'cash');
SET CONSTRAINTS ALL IMMEDIATE;
UPDATE app_settings SET value = value || '{"near_couriers": 1}' WHERE key = 'dispatch';
DO $$ BEGIN
  DELETE FROM courier_offers WHERE errand_id = 'b5a00001-0000-0000-0000-000000000001'; UPDATE errand_dispatch SET wave = 0, last_run_at = NULL WHERE errand_id = 'b5a00001-0000-0000-0000-000000000001';
  PERFORM dispatch_errand('b5a00001-0000-0000-0000-000000000001');
  IF (SELECT string_agg(driver_id::text, ',') FROM courier_offers WHERE errand_id = 'b5a00001-0000-0000-0000-000000000001') <> 'b5000001-0000-0000-0000-000000000001' THEN PERFORM t_fail('courier on shift not asked first'); END IF;
END $$;
UPDATE app_settings SET value = value || '{"near_couriers": 5}' WHERE key = 'dispatch';
-- End: 230 of 240 minutes present, 900 earned, 600 an hour guaranteed = 2400, so 1500 is added. Once.
UPDATE errands SET status = 'delivered', driver_id = 'b5000001-0000-0000-0000-000000000001', delivered_at = now(), driver_earning = 900 WHERE id = 'b5a00001-0000-0000-0000-000000000001';
UPDATE courier_shifts SET starts_at = now() - interval '4 hours', ends_at = now() - interval '1 second' WHERE id = current_setting('t.a')::uuid;
UPDATE shift_bookings SET minutes_present = 230 WHERE shift_id = current_setting('t.a')::uuid;
UPDATE courier_shifts SET starts_at = now() - interval '30 minutes' WHERE id = current_setting('t.d')::uuid;
SELECT shift_sweep(); SELECT shift_sweep();
DO $$ BEGIN
  IF (SELECT status || '/' || jobs || '/' || earned || '/' || top_up FROM shift_bookings WHERE shift_id = current_setting('t.a')::uuid AND driver_id = 'b5000001-0000-0000-0000-000000000001') <> 'done/1/900/1500' THEN PERFORM t_fail('guarantee wrong'); END IF;
  IF (SELECT wallet_balance FROM profiles WHERE id = 'b5000001-0000-0000-0000-000000000001') <> 1500 THEN PERFORM t_fail('guarantee not paid once'); END IF;
  IF (SELECT status FROM shift_bookings WHERE shift_id = current_setting('t.d')::uuid) <> 'missed' THEN PERFORM t_fail('no-show not recorded'); END IF;
END $$;
-- Absent half of the time: no guarantee, and the reason is given.
UPDATE shift_bookings SET status = 'active', minutes_present = 100, top_up = NULL WHERE shift_id = current_setting('t.a')::uuid;
SELECT shift_sweep();
DO $$ BEGIN IF (SELECT top_up || why FROM shift_bookings WHERE shift_id = current_setting('t.a')::uuid AND driver_id = 'b5000001-0000-0000-0000-000000000001') NOT LIKE '0Online 42%' THEN PERFORM t_fail('guarantee paid to an absent courier'); END IF; END $$;

-- A ride for someone else, change and rating.
INSERT INTO ride_requests (id, user_id, pickup, destination, vehicle_type, payment_method, fare, status, service_type, payment_status, pickup_lat, pickup_lng, driver_id) VALUES
  ('b5b00001-0000-0000-0000-000000000001', 'b5000004-0000-0000-0000-000000000001', 'Akwa', 'Deido', 'Moto', 'Cash', 1000, 'searching', 'moto', 'pay_on_arrival', 4.05, 9.7, NULL);
SELECT t_as('b5000003-0000-0000-0000-000000000001');
SET ROLE authenticated;
DO $$ BEGIN BEGIN PERFORM set_ride_rider('b5b00001-0000-0000-0000-000000000001', 'Mama', '690000955'); PERFORM t_fail('stranger changed the traveller'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'TOO_LATE%' THEN RAISE; END IF; END; END $$;
SELECT t_as('b5000004-0000-0000-0000-000000000001');
SELECT set_ride_rider('b5b00001-0000-0000-0000-000000000001', 'Mama Rose', '690 00 09 55');
SELECT t_as('b5000003-0000-0000-0000-000000000001');
SELECT accept_ride('b5b00001-0000-0000-0000-000000000001');
DO $$ BEGIN
  IF call_context('b5b00001-0000-0000-0000-000000000001') ->> 'callee_phone' <> '+237690000955' OR trip_passenger('b5b00001-0000-0000-0000-000000000001') ->> 'name' <> 'Mama Rose' THEN PERFORM t_fail('driver not given the traveller'); END IF;
  BEGIN PERFORM give_change('b5b00001-0000-0000-0000-000000000001', 500); PERFORM t_fail('change before the end'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'CLOSED%' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM channel_outbox WHERE phone LIKE '%690000955' AND body LIKE '%Code PIN%') THEN PERFORM t_fail('traveller got no PIN'); END IF; END $$;
UPDATE ride_requests SET status = 'in_progress' WHERE id = 'b5b00001-0000-0000-0000-000000000001';
UPDATE ride_requests SET status = 'completed' WHERE id = 'b5b00001-0000-0000-0000-000000000001';
UPDATE profiles SET wallet_balance = 700 WHERE id = 'b5000003-0000-0000-0000-000000000001';
UPDATE profiles SET wallet_balance = 0 WHERE id = 'b5000004-0000-0000-0000-000000000001';
SELECT t_as('b5000003-0000-0000-0000-000000000001');
SET ROLE authenticated;
DO $$ DECLARE x uuid := 'b5b00001-0000-0000-0000-000000000001'; BEGIN
  BEGIN PERFORM give_change(x, 900); PERFORM t_fail('change above the balance'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'BALANCE%' THEN RAISE; END IF; END;
  PERFORM give_change(x, 500);
  BEGIN PERFORM give_change(x, 100); PERFORM t_fail('change twice'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'DONE%' THEN RAISE; END IF; END;
  PERFORM rate_passenger(x, 2, 'late');
  IF trip_passenger(x) ->> 'rating' IS NOT NULL THEN PERFORM t_fail('average shown on one rating'); END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT string_agg(wallet_balance::text, ',' ORDER BY id) FROM profiles WHERE id IN ('b5000003-0000-0000-0000-000000000001', 'b5000004-0000-0000-0000-000000000001')) <> '200,500' THEN PERFORM t_fail('change amounts wrong'); END IF;
END $$;

\echo '54. Loyalty, busy times under an official ceiling, driver photo, papers, ride paid by a relative'
RESET ROLE;
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('b6000001-0000-0000-0000-000000000001', 'loyal54@test', '{"full_name":"Luc Fidele","role":"driver","phone":"690000961"}'),
  ('b6000002-0000-0000-0000-000000000001', 'rider54@test', '{"full_name":"Awa Client","role":"customer","phone":"690000962"}'),
  ('b6000003-0000-0000-0000-000000000001', 'abroad54@test', '{"full_name":"Paul Paris","role":"customer","phone":"+33612345678"}'),
  ('b6000004-0000-0000-0000-000000000001', 'owner54@test', '{"full_name":"Olga Auto","role":"owner","phone":"690000964"}'),
  ('b6000005-0000-0000-0000-000000000001', 'google54@test', '{"full_name":"Gus New"}');
UPDATE profiles SET provider_status = 'active', vehicle_type = 'Car' WHERE id = 'b6000001-0000-0000-0000-000000000001';
INSERT INTO ride_requests (user_id, driver_id, pickup, destination, vehicle_type, payment_method, fare, status, service_type, payment_status, completed_at)
SELECT 'b6000002-0000-0000-0000-000000000001', 'b6000001-0000-0000-0000-000000000001', 'A', 'B', 'Car', 'Cash', 2000, 'completed', 'standard', 'paid', now() FROM generate_series(1, 150);
DO $$ DECLARE d uuid := 'b6000001-0000-0000-0000-000000000001'; std numeric := (SELECT commission_rate FROM service_config WHERE service_type = 'standard'); BEGIN
  IF driver_commission_rate(d, 'standard') <> std THEN PERFORM t_fail('discount before the tier was earned'); END IF;
  IF refresh_loyalty(d) <> 'gold' THEN PERFORM t_fail('gold not earned'); END IF;
  IF driver_commission_rate(d, 'standard') <> std - 4 THEN PERFORM t_fail('gold not applied'); END IF;
  UPDATE ride_requests SET created_at = now() - interval '40 days' WHERE driver_id = d;
  IF refresh_loyalty(d) <> 'gold' THEN PERFORM t_fail('tier lost after one quiet month'); END IF;
  UPDATE driver_loyalty SET until = now() - interval '1 minute' WHERE driver_id = d;
  IF driver_commission_rate(d, 'standard') <> std THEN PERFORM t_fail('expired tier still counts'); END IF;
  IF refresh_loyalty(d) <> 'bronze' THEN PERFORM t_fail('tier kept for ever'); END IF;
  UPDATE ride_requests SET created_at = now() WHERE driver_id = d;
  INSERT INTO incident_reports (provider_id, reporter_id, category, description, risk_level) VALUES (d, 'b6000002-0000-0000-0000-000000000001', 'accident', 'x', 'high');
  IF refresh_loyalty(d) <> 'bronze' THEN PERFORM t_fail('tier despite a serious incident'); END IF;
  DELETE FROM incident_reports WHERE provider_id = d;
  PERFORM refresh_loyalty(d);
  INSERT INTO driver_plans (driver_id, plan, started_at, expires_at) VALUES (d, 'day', now() - interval '1 hour', now() + interval '1 hour');
  IF driver_commission_rate(d, 'standard') <> 5 THEN PERFORM t_fail('pass and tier not the best of both'); END IF;
  DELETE FROM driver_plans WHERE driver_id = d;
END $$;
SELECT t_as('b6000001-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ BEGIN
  IF my_loyalty() ->> 'tier' <> 'gold' THEN PERFORM t_fail('driver cannot see the tier'); END IF;
  BEGIN UPDATE driver_loyalty SET tier = 'platinum'; PERFORM t_fail('driver raised own tier'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM admin_record_fare_cap('Moi', 'REF 1', current_date, current_date, NULL, 100); PERFORM t_fail('driver recorded a ceiling'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM admin_set_pricing_rules('{"enabled": true, "hours": []}'); PERFORM t_fail('driver changed prices'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;

-- Busy times: on in the settings, but nothing official recorded: the price does not move.
UPDATE app_settings SET value = value || '{"enabled": true, "hours": [{"days": [1,2,3,4,5,6,7], "from": "00:00", "to": "23:59:59", "pct": 50}], "demand": {"enabled": false, "min_waiting": 5, "steps": []}}' WHERE key = 'busy_pricing';
DO $$ BEGIN IF (SELECT total FROM busy_fare(2000, 'CM', 'standard', false)) <> 2000 THEN PERFORM t_fail('increase without an official ceiling'); END IF; END $$;
UPDATE app_settings SET value = value || '{"enabled": false}' WHERE key = 'busy_pricing';
SELECT t_as('00000000-0000-0000-0000-00000000000a'); SET ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM admin_set_pricing_rules('{"enabled": true, "hours": [{"days": [1,2,3,4,5,6,7], "from": "00:00", "to": "23:59:59", "pct": 50}], "demand": {"enabled": false}}'); PERFORM t_fail('switched on without a ceiling'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'CEILING_FIRST%' THEN RAISE; END IF; END;
  BEGIN PERFORM admin_record_fare_cap('MINCOMMERCE', '', current_date, current_date, NULL, 20); PERFORM t_fail('ceiling without a reference'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'DECISION%' THEN RAISE; END IF; END;
  PERFORM set_config('t.cap', admin_record_fare_cap('MINCOMMERCE', 'TEST 001/2026', current_date, current_date, NULL, 20)::text, false);
  PERFORM admin_set_pricing_rules('{"enabled": true, "hours": [{"days": [1,2,3,4,5,6,7], "from": "00:00", "to": "23:59:59", "pct": 50}], "demand": {"enabled": false}}');
END $$;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT total || '/' || pct FROM busy_fare(2000, 'CM', 'standard', false)) <> '2400/20.00' THEN PERFORM t_fail('ceiling not respected: ' || (SELECT total || '/' || pct FROM busy_fare(2000, 'CM', 'standard', false))); END IF;
  IF (SELECT total FROM busy_fare(2010, 'CM', 'standard', false)) > 2010 * 1.2 THEN PERFORM t_fail('rounded above the ceiling'); END IF;
  IF (SELECT total FROM busy_fare(2000, 'CM', 'airport', false)) <> 2000 OR (SELECT total FROM busy_fare(2000, 'CM', 'standard', true)) <> 2000 THEN PERFORM t_fail('increase on a service without it'); END IF;
END $$;
SELECT t_as('b6000002-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ DECLARE q record; r uuid; later timestamptz := now() + interval '3 hours'; BEGIN
  SELECT * INTO q FROM quote_trip('CM', 4.0511, 9.7043, 4.0300, 9.6950, 1) WHERE service_type = 'standard';
  IF q.total <= q.base_total OR q.total > q.base_total * 1.2 OR q.busy_reason <> 'hours' THEN PERFORM t_fail('quote does not show the busy price'); END IF;
  r := book_ride_from_quote(q.quote_id, 'Akwa', 'Bonapriso', 'Cash');
  IF (SELECT fare FROM ride_requests WHERE id = r) <> q.total OR (SELECT busy_pct FROM ride_requests WHERE id = r) <> q.busy_pct THEN PERFORM t_fail('booked at another price'); END IF;
  UPDATE ride_requests SET busy_pct = 0 WHERE id = r;
  IF (SELECT busy_pct FROM ride_requests WHERE id = r) = 0 THEN PERFORM t_fail('busy share rewritten by the passenger'); END IF;
  PERFORM cancel_ride(r);
  SELECT * INTO q FROM quote_trip('CM', 4.0511, 9.7043, 4.0300, 9.6950, 1, later) WHERE service_type = 'standard';
  BEGIN PERFORM book_ride_from_quote(q.quote_id, 'Akwa', 'Bonapriso', 'Cash'); PERFORM t_fail('price for later used now'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'QUOTE_EXPIRED%' THEN RAISE; END IF; END;
  PERFORM cancel_ride(book_ride_from_quote(q.quote_id, 'Akwa', 'Bonapriso', 'Cash', 1, later));

  -- A relative pays. The link says little, works once, and not for oneself.
  SELECT * INTO q FROM quote_trip('CM', 4.0511, 9.7043, 4.0300, 9.6950, 1) WHERE service_type = 'standard';
  PERFORM set_config('t.pay', request_ride_payment(q.quote_id, 'Akwa, Rue 12, Douala', 'Bonapriso, Douala', 'Merci tonton') ->> 'token', false);
  PERFORM set_config('t.fare', q.base_total::text, false);
  BEGIN PERFORM pay_ride_request(current_setting('t.pay'), 'wallet'); PERFORM t_fail('paid own request'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'OWN%' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
UPDATE profiles SET wallet_balance = 0 WHERE id = 'b6000002-0000-0000-0000-000000000001';
SELECT set_config('request.jwt.claims', '{}', false); SET ROLE anon;
DO $$ DECLARE i jsonb := ride_payment_info(current_setting('t.pay')); BEGIN
  IF i ->> 'name' <> 'Awa' OR i ->> 'from' <> 'Akwa' OR i::text LIKE '%Rue 12%' OR i::text LIKE '%690000962%' THEN PERFORM t_fail('link says too much or too little: ' || i::text); END IF;
  IF ride_payment_info('x') IS NOT NULL THEN PERFORM t_fail('guessed a link'); END IF;
END $$;
RESET ROLE;
SELECT t_as('b6000003-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ BEGIN BEGIN PERFORM pay_ride_request(current_setting('t.pay'), 'wallet'); PERFORM t_fail('paid with an empty wallet'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'BALANCE%' THEN RAISE; END IF; END; END $$;
RESET ROLE;
UPDATE profiles SET wallet_balance = 50000 WHERE id = 'b6000003-0000-0000-0000-000000000001';
SELECT t_as('b6000003-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ BEGIN
  IF pay_ride_request(current_setting('t.pay'), 'wallet') ->> 'status' <> 'paid' THEN PERFORM t_fail('relative could not pay'); END IF;
  BEGIN PERFORM pay_ride_request(current_setting('t.pay'), 'wallet'); PERFORM t_fail('paid twice'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'PAID%' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
DO $$ DECLARE f int := current_setting('t.fare')::int; BEGIN
  IF (SELECT wallet_balance FROM profiles WHERE id = 'b6000002-0000-0000-0000-000000000001') <> f OR (SELECT wallet_balance FROM profiles WHERE id = 'b6000003-0000-0000-0000-000000000001') <> 50000 - f THEN PERFORM t_fail('money did not move once'); END IF;
END $$;
UPDATE app_settings SET value = jsonb_set(value, '{hours,0,pct}', '19') WHERE key = 'busy_pricing';
SELECT t_as('b6000002-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ DECLARE q record; r uuid; BEGIN
  SELECT * INTO q FROM quote_trip('CM', 4.0511, 9.7043, 4.0300, 9.6950, 1) WHERE service_type = 'standard';
  IF q.total <> q.base_total THEN PERFORM t_fail('price went up after a relative paid'); END IF;
  r := book_ride_from_quote(q.quote_id, 'Akwa', 'Bonapriso', 'MboaExpress Wallet');
  IF (SELECT status FROM ride_pay_requests WHERE token = current_setting('t.pay')) <> 'booked' THEN PERFORM t_fail('request not closed'); END IF;
  PERFORM set_config('t.ride', r::text, false);
END $$;
RESET ROLE;
-- By card: the gift goes to the traveller's account and closes the request.
INSERT INTO ride_pay_requests (requester_id, pickup, destination, service_type, amount) VALUES ('b6000002-0000-0000-0000-000000000001', 'Akwa', 'Deido', 'moto', 1000);
SELECT set_config('t.pay', (SELECT token FROM ride_pay_requests WHERE status = 'pending' AND requester_id = 'b6000002-0000-0000-0000-000000000001'), false);
SELECT t_as('b6000003-0000-0000-0000-000000000001'); SET ROLE authenticated;
SELECT set_config('t.gift', pay_ride_request(current_setting('t.pay'), 'payment') ->> 'gift_id', false);
DO $$ BEGIN IF ride_payment_info(current_setting('t.pay')) ->> 'status' <> 'pending' THEN PERFORM t_fail('paid before the card payment'); END IF; END $$;
RESET ROLE;
SELECT deliver_gift(current_setting('t.gift')::uuid);
DO $$ BEGIN IF ride_payment_info(current_setting('t.pay')) ->> 'status' <> 'paid' THEN PERFORM t_fail('card payment did not close the request'); END IF; END $$;

UPDATE ride_requests SET driver_id = 'b6000001-0000-0000-0000-000000000001', status = 'accepted' WHERE id = current_setting('t.ride')::uuid;

-- Photo: only the driver of my trip, only once approved.
SELECT t_as('b6000001-0000-0000-0000-000000000001'); SET ROLE authenticated;
INSERT INTO storage.objects (bucket_id, name) VALUES ('profile-photos', 'b6000001-0000-0000-0000-000000000001/a.jpg');
DO $$ BEGIN
  BEGIN INSERT INTO storage.objects (bucket_id, name) VALUES ('profile-photos', 'b6000002-0000-0000-0000-000000000001/a.jpg'); PERFORM t_fail('photo in another folder'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM save_my_photo('b6000001-0000-0000-0000-000000000001/none.jpg'); PERFORM t_fail('photo that never arrived'); EXCEPTION WHEN raise_exception THEN NULL; END;
  PERFORM save_my_photo('b6000001-0000-0000-0000-000000000001/a.jpg');
  BEGIN PERFORM admin_review_photo(auth.uid(), true); PERFORM t_fail('approved own photo'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT t_as('b6000002-0000-0000-0000-000000000001');
DO $$ BEGIN IF driver_photo('b6000001-0000-0000-0000-000000000001') IS NOT NULL THEN PERFORM t_fail('photo shown before the review'); END IF; END $$;
SELECT t_as('00000000-0000-0000-0000-00000000000a');
SELECT admin_review_photo('b6000001-0000-0000-0000-000000000001', true);
SELECT t_as('b6000002-0000-0000-0000-000000000001');
DO $$ BEGIN
  IF driver_photo('b6000001-0000-0000-0000-000000000001') IS NULL OR NOT EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'profile-photos') THEN PERFORM t_fail('passenger cannot see the driver'); END IF;
END $$;
SELECT t_as('b6000003-0000-0000-0000-000000000001');
DO $$ BEGIN
  IF driver_photo('b6000001-0000-0000-0000-000000000001') IS NOT NULL OR EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'profile-photos') THEN PERFORM t_fail('stranger sees the photo'); END IF;
END $$;

-- Private owner: papers, review, then seats. Seats are counted once.
SELECT t_as('b6000004-0000-0000-0000-000000000001');
DO $$ DECLARE d text; me text := auth.uid()::text; r jsonb; BEGIN
  BEGIN INSERT INTO corides (pickup, destination, departure_time, total_seats, available_seats) VALUES ('Douala', 'Yaounde', now() + interval '1 day', 2, 2); PERFORM t_fail('seats before approval'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF jsonb_array_length(submit_owner_file() -> 'missing') <> 5 THEN PERFORM t_fail('owner file sent empty'); END IF;
  INSERT INTO storage.objects (bucket_id, name) VALUES ('profile-photos', me || '/a.jpg'); PERFORM save_my_photo(me || '/a.jpg');
  FOREACH d IN ARRAY ARRAY['identity_document', 'driving_licence', 'vehicle_registration', 'insurance'] LOOP
    INSERT INTO storage.objects (bucket_id, name) VALUES ('driver-documents', me || '/papers/' || d || '.jpg');
    IF d = 'insurance' THEN BEGIN PERFORM save_my_document(d, me || '/papers/' || d || '.jpg', NULL, current_date - 1); PERFORM t_fail('expired paper accepted'); EXCEPTION WHEN raise_exception THEN NULL; END; END IF;
    PERFORM save_my_document(d, me || '/papers/' || d || '.jpg', 'N1', current_date + 100);
  END LOOP;
  IF NOT (submit_owner_file() ->> 'ok')::boolean THEN PERFORM t_fail('owner file refused'); END IF;
  BEGIN PERFORM admin_review_owner(auth.uid(), true); PERFORM t_fail('owner approved itself'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT t_as('00000000-0000-0000-0000-00000000000a');
SELECT admin_review_owner('b6000004-0000-0000-0000-000000000001', true);
SELECT t_as('b6000004-0000-0000-0000-000000000001');
INSERT INTO corides (id, pickup, destination, departure_time, total_seats, available_seats) VALUES ('b6c00001-0000-0000-0000-000000000001', 'Douala', 'Yaounde', now() + interval '1 day', 2, 2);
SELECT t_as('b6000002-0000-0000-0000-000000000001');
DO $$ BEGIN
  BEGIN INSERT INTO coride_bookings (coride_id, seats_booked) VALUES ('b6c00001-0000-0000-0000-000000000001', 3); PERFORM t_fail('more seats than the car'); EXCEPTION WHEN raise_exception THEN NULL; END;
  INSERT INTO coride_bookings (coride_id, seats_booked, passenger_name) VALUES ('b6c00001-0000-0000-0000-000000000001', 2, 'awa@mail');
  IF (SELECT available_seats || status FROM corides WHERE id = 'b6c00001-0000-0000-0000-000000000001') <> '0full' THEN PERFORM t_fail('seats not counted'); END IF;
END $$;
-- An approved owner shares seats but gets no ride requests.
RESET ROLE;
DO $$ BEGIN IF (SELECT provider_status FROM profiles WHERE id = 'b6000004-0000-0000-0000-000000000001') <> 'pending' THEN PERFORM t_fail('owner opened for ride requests'); END IF; END $$;
-- A card ride reaches drivers only once it is paid.
INSERT INTO ride_requests (id, user_id, pickup, destination, vehicle_type, payment_method, fare, status, service_type, payment_status, pickup_lat, pickup_lng) VALUES
  ('b6b00001-0000-0000-0000-000000000001', 'b6000003-0000-0000-0000-000000000001', 'Akwa', 'Deido', 'Car', 'Bank card (Visa, Mastercard)', 1000, 'searching', 'standard', 'pending', 4.05, 9.7);
UPDATE ride_requests SET status = 'cancelled' WHERE driver_id = 'b6000001-0000-0000-0000-000000000001' AND status = 'accepted';
SELECT t_as('b6000001-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM ride_requests WHERE id = 'b6b00001-0000-0000-0000-000000000001') THEN PERFORM t_fail('unpaid card ride shown to drivers'); END IF;
  BEGIN PERFORM accept_ride('b6b00001-0000-0000-0000-000000000001'); PERFORM t_fail('unpaid card ride accepted'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'NOT_PAID%' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
UPDATE ride_requests SET payment_status = 'paid' WHERE id = 'b6b00001-0000-0000-0000-000000000001';
SELECT t_as('b6000001-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM ride_requests WHERE id = 'b6b00001-0000-0000-0000-000000000001') THEN PERFORM t_fail('paid card ride hidden'); END IF; END $$;
-- Google sign-up: driver while the account is new; never back once used.
SELECT t_as('b6000005-0000-0000-0000-000000000001');
DO $$ BEGIN IF set_account_type('driver') <> 'driver' OR (SELECT provider_status FROM profiles WHERE id = auth.uid()) <> 'pending' THEN PERFORM t_fail('new account could not become a driver account'); END IF;
  BEGIN PERFORM set_account_type('admin'); PERFORM t_fail('became admin'); EXCEPTION WHEN raise_exception THEN NULL; END; END $$;
SELECT t_as('b6000002-0000-0000-0000-000000000001');
DO $$ BEGIN BEGIN PERFORM set_account_type('driver'); PERFORM t_fail('used account changed type'); EXCEPTION WHEN raise_exception THEN NULL; END; END $$;
SELECT t_as('00000000-0000-0000-0000-00000000000a');
SELECT admin_revoke_fare_cap(current_setting('t.cap')::uuid);
RESET ROLE;
DO $$ BEGIN IF (SELECT total FROM busy_fare(2000, 'CM', 'standard', false)) <> 2000 THEN PERFORM t_fail('increase after the ceiling was withdrawn'); END IF; END $$;
-- Amounts set by the authorities bind the regular price too.
INSERT INTO fare_caps (authority, reference, decided_on, valid_from, max_fare_day, max_fare_night) VALUES ('MINCOMMERCE', 'TEST 002', current_date, current_date, 3000, 3500);
DO $$ BEGIN IF (SELECT total FROM busy_fare(9000, 'CM', 'standard', false)) NOT IN (3000, 3500) OR (SELECT total FROM busy_fare(9000, 'CM', 'standard', true)) <> 9000 THEN PERFORM t_fail('official amount not applied'); END IF; END $$;
DELETE FROM fare_caps;
-- Receipt.
SELECT set_config('t.ride2', gen_random_uuid()::text, false);
INSERT INTO ride_requests (id, user_id, driver_id, pickup, destination, vehicle_type, payment_method, fare, status, service_type, payment_status, booking_channel, busy_pct, pickup_lat, pickup_lng, destination_lat, destination_lng)
  VALUES (current_setting('t.ride2')::uuid, 'b6000003-0000-0000-0000-000000000001', NULL, 'A', 'B', 'Car', 'Cash', 2400, 'searching', 'standard', 'pay_on_arrival', 'sms', 20, 4.0511, 9.7043, 4.03, 9.695);
UPDATE ride_requests SET status = 'cancelled' WHERE id = current_setting('t.ride')::uuid AND status <> 'cancelled';
UPDATE ride_requests SET driver_id = 'b6000001-0000-0000-0000-000000000001', status = 'accepted' WHERE id = current_setting('t.ride2')::uuid;
UPDATE ride_requests SET status = 'in_progress' WHERE id = current_setting('t.ride2')::uuid;
UPDATE ride_requests SET status = 'completed' WHERE id = current_setting('t.ride2')::uuid;
DO $$ DECLARE t trip_receipts%ROWTYPE; BEGIN
  SELECT * INTO t FROM trip_receipts WHERE ride_id = current_setting('t.ride2')::uuid;
  IF t.busy_amount IS DISTINCT FROM 400 OR t.loyalty_tier IS DISTINCT FROM 'gold' OR t.base_fare + t.distance_amount + t.time_amount + t.minimum_topup + t.busy_amount + t.adjustment <> t.fare THEN PERFORM t_fail('receipt wrong: ' || to_jsonb(t)::text); END IF;
END $$;

\echo '55. transport papers, official taxi limit, driver tax, borders'
RESET ROLE;
UPDATE app_settings SET value = value || '{"enabled": true}' WHERE key = 'driver_tax';
INSERT INTO fare_caps (authority, reference, decided_on, valid_from, max_fare_day, max_fare_night, max_km) VALUES ('MINCOMMERCE', 'TEST 055', '2024-02-26', '2024-02-26', 3000, 3500, 30);
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('b7000001-0000-0000-0000-000000000001', 'b7d@test', '{"full_name":"Paul Papier","role":"driver"}'), ('b7000002-0000-0000-0000-000000000001', 'b7c@test', '{"full_name":"Rita Rider","role":"customer"}');
UPDATE profiles SET provider_status = 'active', vehicle_type = 'Car', wallet_balance = 0 WHERE id = 'b7000001-0000-0000-0000-000000000001';
UPDATE profiles SET wallet_balance = 100000 WHERE id = 'b7000002-0000-0000-0000-000000000001';
INSERT INTO verification_cases (driver_id, status, current_step) VALUES ('b7000001-0000-0000-0000-000000000001', 'approved', 'approved');
-- Before the date: may work. After it: not without the four papers.
SELECT t_as('b7000001-0000-0000-0000-000000000001'); SET ROLE authenticated;
UPDATE profiles SET is_online = true WHERE id = auth.uid();
DO $$ BEGIN IF NOT (SELECT is_online FROM profiles WHERE id = auth.uid()) THEN PERFORM t_fail('stopped before the date'); END IF; END $$;
RESET ROLE;
UPDATE app_settings SET value = value || jsonb_build_object('transport_from', current_date) WHERE key = 'verification';
SELECT set_config('request.jwt.claims', '{}', false);
SELECT rules_sweep();
DO $$ BEGIN IF (SELECT is_online FROM profiles WHERE id = 'b7000001-0000-0000-0000-000000000001') THEN PERFORM t_fail('still online without papers'); END IF; END $$;
SELECT t_as('b7000001-0000-0000-0000-000000000001'); SET ROLE authenticated;
UPDATE profiles SET is_online = true WHERE id = auth.uid();
DO $$ DECLARE t text; me text := auth.uid()::text; s jsonb := my_start(); BEGIN
  IF (SELECT is_online FROM profiles WHERE id = auth.uid()) THEN PERFORM t_fail('online without papers'); END IF;
  IF jsonb_array_length(s #> '{work,missing}') <> 4 OR NOT (s #>> '{work,blocked}')::boolean THEN PERFORM t_fail('missing papers not told: ' || (s -> 'work')::text); END IF;
  FOREACH t IN ARRAY ARRAY['transport_authorization', 'blue_card', 'technical_inspection', 'capacity_certificate', 'insurance', 'identity_document'] LOOP
    INSERT INTO storage.objects (bucket_id, name) VALUES ('driver-documents', me || '/papers/' || t || '.jpg');
    IF t = 'identity_document' THEN BEGIN PERFORM save_my_document(t, me || '/papers/' || t || '.jpg'); PERFORM t_fail('locked paper changed'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'LOCKED%' THEN RAISE; END IF; END;
    ELSE PERFORM save_my_document(t, me || '/papers/' || t || '.jpg', 'N', current_date + 300); END IF;
  END LOOP;
  UPDATE profiles SET is_online = true WHERE id = auth.uid();
  IF (SELECT is_online FROM profiles WHERE id = auth.uid()) THEN PERFORM t_fail('online with unchecked papers'); END IF;
  BEGIN PERFORM admin_review_paper((SELECT id FROM provider_documents WHERE provider_id = auth.uid() LIMIT 1), true); PERFORM t_fail('driver approved own paper'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM admin_rules(); PERFORM t_fail('driver read the team page'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT t_as('00000000-0000-0000-0000-00000000000a');
DO $$ DECLARE f jsonb := admin_people_files(); d jsonb; BEGIN
  IF jsonb_array_length(f -> 'papers') < 5 THEN PERFORM t_fail('papers not shown to the team'); END IF;
  FOR d IN SELECT * FROM jsonb_array_elements(f -> 'papers') WHERE value ->> 'driver' = 'b7000001-0000-0000-0000-000000000001' LOOP PERFORM admin_review_paper((d ->> 'id')::uuid, true); END LOOP;
END $$;
SELECT t_as('b7000001-0000-0000-0000-000000000001');
DO $$ DECLARE n int; BEGIN
  UPDATE profiles SET is_online = true WHERE id = auth.uid();
  IF NOT (SELECT is_online FROM profiles WHERE id = auth.uid()) THEN PERFORM t_fail('blocked with all papers approved'); END IF;
  BEGIN UPDATE provider_documents SET expiry_date = current_date + 9000 WHERE provider_id = auth.uid() AND document_type = 'insurance'; PERFORM t_fail('driver moved an expiry date'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  DELETE FROM provider_documents WHERE provider_id = auth.uid(); GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN PERFORM t_fail('driver deleted checked papers'); END IF;
END $$;
-- An expired insurance stops the driver, and can be renewed.
RESET ROLE;
UPDATE provider_documents SET expiry_date = current_date - 1 WHERE provider_id = 'b7000001-0000-0000-0000-000000000001' AND document_type = 'insurance';
DO $$ BEGIN IF driver_papers_missing('b7000001-0000-0000-0000-000000000001') <> '{insurance}' OR NOT driver_paper_open('b7000001-0000-0000-0000-000000000001', 'insurance') OR driver_paper_open('b7000001-0000-0000-0000-000000000001', 'blue_card') THEN PERFORM t_fail('expired insurance'); END IF; END $$;
INSERT INTO ride_requests (id, user_id, pickup, destination, vehicle_type, payment_method, fare, status, service_type, payment_status) VALUES
  ('b7b00001-0000-0000-0000-000000000001', 'b7000002-0000-0000-0000-000000000001', 'Akwa', 'Deido', 'Car', 'Cash', 3000, 'searching', 'standard', 'pay_on_arrival'),
  ('b7b00002-0000-0000-0000-000000000001', 'b7000002-0000-0000-0000-000000000001', 'Akwa', 'Deido', 'Car', 'Wallet', 2000, 'searching', 'standard', 'paid'),
  ('b7b00003-0000-0000-0000-000000000001', 'b7000002-0000-0000-0000-000000000001', 'Akwa', 'Deido', 'Moto', 'Cash', 1000, 'searching', 'delivery', 'pay_on_arrival');
SELECT t_as('b7000001-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ BEGIN BEGIN PERFORM accept_ride('b7b00001-0000-0000-0000-000000000001'); PERFORM t_fail('accepted with expired insurance'); EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM NOT LIKE 'PAPERS%' THEN RAISE; END IF; END; END $$;
RESET ROLE;
UPDATE provider_documents SET expiry_date = current_date + 90 WHERE provider_id = 'b7000001-0000-0000-0000-000000000001' AND document_type = 'insurance';

-- Tax: 1% of the fare, apart from the commission; cash waits for the wallet.
UPDATE ride_requests SET driver_id = 'b7000001-0000-0000-0000-000000000001', status = 'accepted' WHERE id = 'b7b00001-0000-0000-0000-000000000001';
UPDATE ride_requests SET status = 'in_progress' WHERE id = 'b7b00001-0000-0000-0000-000000000001';
UPDATE ride_requests SET status = 'completed' WHERE id = 'b7b00001-0000-0000-0000-000000000001';
DO $$ DECLARE t trip_receipts%ROWTYPE; BEGIN
  SELECT * INTO t FROM trip_receipts WHERE ride_id = 'b7b00001-0000-0000-0000-000000000001';
  IF (t.tax_withheld, t.commission, t.driver_earning, t.commission_pct) IS DISTINCT FROM (30, 450, 2520, 15.00) THEN PERFORM t_fail('tax on the receipt: ' || to_jsonb(t)::text); END IF;
  IF (SELECT status FROM driver_tax WHERE ride_id = t.ride_id) <> 'due' OR (SELECT wallet_balance FROM profiles WHERE id = t.driver_id) <> 0 THEN PERFORM t_fail('cash tax taken from an empty wallet'); END IF;
END $$;
UPDATE ride_requests SET driver_id = 'b7000001-0000-0000-0000-000000000001', status = 'accepted' WHERE id = 'b7b00002-0000-0000-0000-000000000001';
UPDATE ride_requests SET status = 'in_progress' WHERE id = 'b7b00002-0000-0000-0000-000000000001';
UPDATE ride_requests SET status = 'completed' WHERE id = 'b7b00002-0000-0000-0000-000000000001';
DO $$ BEGIN
  -- 2000 - 300 - 20 = 1680 credited, then the 30 of the cash ride.
  IF (SELECT wallet_balance FROM profiles WHERE id = 'b7000001-0000-0000-0000-000000000001') <> 1650 OR EXISTS (SELECT 1 FROM driver_tax WHERE driver_id = 'b7000001-0000-0000-0000-000000000001' AND status = 'due') THEN
    PERFORM t_fail('tax not collected once: ' || (SELECT wallet_balance FROM profiles WHERE id = 'b7000001-0000-0000-0000-000000000001')); END IF;
  PERFORM collect_driver_tax('b7000001-0000-0000-0000-000000000001');
  IF (SELECT wallet_balance FROM profiles WHERE id = 'b7000001-0000-0000-0000-000000000001') <> 1650 THEN PERFORM t_fail('tax taken twice'); END IF;
  IF driver_tax_on(1000, 'delivery') <> 0 OR driver_tax_on(10000, 'moto') <> 100 THEN PERFORM t_fail('tax base'); END IF;
END $$;
SELECT t_as('b7000001-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ DECLARE f jsonb := driver_finances(current_date - 1, current_date + 1); BEGIN
  IF (f ->> 'tax_withheld')::int <> 50 OR (f ->> 'gross_fares')::int <> (f ->> 'commission')::int + (f ->> 'tax_withheld')::int + (f ->> 'net_earnings')::int THEN PERFORM t_fail('finances do not add up: ' || f::text); END IF;
  IF (f ->> 'taxed_fares')::int <> 5000 OR (f #>> '{monthly,0,tax}')::int <> 50 OR (f #>> '{tax_months,0,due}')::int <> 0 OR (f ->> 'other_ride_net')::int <> 0 THEN PERFORM t_fail('tax page: ' || f::text); END IF;
  IF (driver_plan_summary() ->> 'commission_7d')::numeric <> 750 THEN PERFORM t_fail('tax counted as commission'); END IF;
  BEGIN UPDATE driver_tax SET amount = 1 WHERE driver_id = auth.uid(); PERFORM t_fail('driver changed the tax'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM admin_tax_rows(current_date); PERFORM t_fail('driver read the tax list'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT t_as('b7000002-0000-0000-0000-000000000001');
DO $$ BEGIN IF EXISTS (SELECT 1 FROM driver_tax) THEN PERFORM t_fail('passenger sees the tax of a driver'); END IF; END $$;
SELECT t_as('00000000-0000-0000-0000-00000000000a');
DO $$ BEGIN
  IF NOT admin_tax_rows(current_date) @> '[{"name": "Paul Papier", "rides": 2, "fares": 5000, "tax": 50}]' THEN PERFORM t_fail('tax list: ' || admin_tax_rows(current_date)::text); END IF;
  BEGIN PERFORM admin_record_tax_payment(current_date, 50, current_date, 'DGI 1'); PERFORM t_fail('paid an unfinished month'); EXCEPTION WHEN raise_exception THEN NULL; END;
  PERFORM admin_record_tax_payment((date_trunc('month', current_date) - interval '1 month')::date, 50, current_date, 'DGI 1');
  BEGIN PERFORM admin_save_attestation('b7000001-0000-0000-0000-000000000001', current_date, 'ARS 1'); PERFORM t_fail('attestation before the payment'); EXCEPTION WHEN raise_exception THEN NULL; END;
  PERFORM admin_save_licence('s10_licence', 'S10-001', 'MINT', current_date - 10, current_date + 1800);
  IF admin_rules() #>> '{licences,s10_licence,number}' <> 'S10-001' THEN PERFORM t_fail('licence not saved'); END IF;
END $$;
RESET ROLE;

-- Official limit: cars in town up to 30 km; not motos, not longer trips.
DO $$ DECLARE a int; r text; BEGIN
  SELECT total, reason INTO a, r FROM busy_fare(5225, 'CM', 'standard', false, '2026-12-23 12:00+01', false, 3.5);
  IF a <> 3000 OR r IS DISTINCT FROM 'ceiling' THEN PERFORM t_fail('day limit ' || a); END IF;
  IF (SELECT total FROM busy_fare(5225, 'CM', 'standard', false, '2026-12-23 23:00+01', false, 3.5)) <> 3500 THEN PERFORM t_fail('night limit'); END IF;
  IF (SELECT total FROM busy_fare(2000, 'CM', 'standard', false, '2026-12-23 12:00+01', false, 3.5)) <> 2000 THEN PERFORM t_fail('limit raised a price'); END IF;
  IF (SELECT total FROM busy_fare(9000, 'CM', 'standard', false, '2026-12-23 12:00+01', false, 45)) <> 9000 OR (SELECT total FROM busy_fare(5225, 'CM', 'moto', false, '2026-12-23 12:00+01', false, 3.5)) <> 5225 THEN PERFORM t_fail('limit too wide'); END IF;
END $$;

-- Borders.
DO $$ DECLARE x record; BEGIN
  FOR x IN SELECT * FROM (VALUES ('Douala', 4.05, 9.70, 'CM'), ('Yaounde', 3.86, 11.52, 'CM'), ('Kousseri', 12.077, 15.031, 'CM'), ('N''Djamena', 12.112, 15.046, 'TD'), ('Kye-Ossi', 2.17, 11.343, 'CM'), ('Ebebiyin', 2.151, 11.335, 'GQ'),
    ('Bitam', 2.08, 11.48, 'GA'), ('Libreville', 0.39, 9.45, 'GA'), ('Malabo', 3.75, 8.78, 'GQ'), ('Limbe', 4.02, 9.20, 'CM'), ('Kribi', 2.94, 9.91, 'CM'), ('Garoua', 9.30, 13.40, 'CM'), ('Bamenda', 5.96, 10.15, 'CM'), ('Maroua', 10.59, 14.32, 'CM'),
    ('Bertoua', 4.58, 13.68, 'CM'), ('Ekok', 5.80, 8.86, 'CM'), ('Calabar', 4.96, 8.33, 'NG'), ('Paris', 48.85, 2.35, NULL)) v(n, la, lo, c) LOOP
    IF country_at(x.la, x.lo) IS DISTINCT FROM x.c THEN PERFORM t_fail(x.n || ' is in ' || coalesce(country_at(x.la, x.lo), 'no country')); END IF;
  END LOOP;
END $$;
SELECT t_as('b7000002-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ DECLARE p jsonb; BEGIN
  BEGIN PERFORM quote_trip('CM', 2.90, 11.15, 2.0837, 11.4834, 1); PERFORM t_fail('quoted across a border'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'CROSS_BORDER%' THEN RAISE; END IF; END;
  IF NOT EXISTS (SELECT 1 FROM quote_trip('CM', 2.90, 11.15, 2.1719, 11.3433, 1)) THEN PERFORM t_fail('no price to the border post'); END IF;
  p := border_plan(2.90, 11.15, 2.0837, 11.4834);
  IF p ->> 'direction' <> 'out' OR p ->> 'far_country' <> 'GA' OR jsonb_array_length(p -> 'posts') <> 2 OR p #>> '{posts,0,state}' <> 'unknown' THEN PERFORM t_fail('border plan: ' || p::text); END IF;
  IF border_plan(4.05, 9.70, 3.86, 11.52) IS NOT NULL THEN PERFORM t_fail('plan for a trip at home'); END IF;
  BEGIN PERFORM admin_check_crossing('abang-minkoo', 'open', 'me'); PERFORM t_fail('customer opened a border'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT t_as('00000000-0000-0000-0000-00000000000a');
SELECT admin_check_crossing('abang-minkoo', 'open', 'Police post, by phone');
SELECT t_as('b7000002-0000-0000-0000-000000000001');
DO $$ DECLARE p jsonb := border_plan(2.90, 11.15, 2.0837, 11.4834); BEGIN IF p #>> '{posts,0,id}' <> 'abang-minkoo' OR p #>> '{posts,0,state}' <> 'open' OR p::text LIKE '%by phone%' THEN PERFORM t_fail('open post not first'); END IF; END $$;
RESET ROLE;
DO $$ BEGIN
  BEGIN INSERT INTO ride_requests (user_id, pickup, destination, vehicle_type, payment_method, fare, status, service_type, pickup_lat, pickup_lng, destination_lat, destination_lng)
    VALUES ('b7000002-0000-0000-0000-000000000001', 'Ebolowa', 'Bitam', 'Car', 'Cash', 5000, 'searching', 'intercity', 2.90, 11.15, 2.0837, 11.4834); PERFORM t_fail('booked across a border'); EXCEPTION WHEN raise_exception THEN NULL; END;
END $$;
UPDATE border_crossings SET checked_at = now() - interval '31 days' WHERE id = 'abang-minkoo';
DO $$ BEGIN IF (SELECT crossing_state(status, checked_at) FROM border_crossings WHERE id = 'abang-minkoo') <> 'unknown' THEN PERFORM t_fail('old check still open'); END IF; END $$;

\echo '56. a gift or a top-up never leaves the app as cash'
RESET ROLE;
UPDATE profiles SET phone = '+237690007701' WHERE id = 'b7000001-0000-0000-0000-000000000001';
SELECT set_config('t.before', wallet_balance::text, false) FROM profiles WHERE id = 'b7000001-0000-0000-0000-000000000001';
SELECT t_as('b7000002-0000-0000-0000-000000000001'); SET ROLE authenticated;
SELECT send_wallet_gift('690007701', 20000, 'Paul');
SELECT t_as('b7000001-0000-0000-0000-000000000001');
DO $$ DECLARE s jsonb := driver_wallet_summary(); b int := current_setting('t.before')::int; BEGIN
  IF (s ->> 'balance')::int <> b + 20000 OR (s ->> 'withdrawable')::int <> b THEN PERFORM t_fail('gift counted as earnings: ' || s::text); END IF;
  BEGIN PERFORM request_payout(b + 1000, 'mtn', '690007701'); PERFORM t_fail('gift withdrawn'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'CREDIT_ONLY%' THEN RAISE; END IF; END;
  PERFORM request_payout(b, 'mtn', '690007701');
  IF (driver_wallet_summary() ->> 'withdrawable')::int <> 0 THEN PERFORM t_fail('withdrawable after the payout'); END IF;
END $$;
RESET ROLE;
DO $$ BEGIN IF wallet_locked('b7000001-0000-0000-0000-000000000001') <> 20000 THEN PERFORM t_fail('locked part'); END IF; END $$;

\echo '57. change how a ride is paid when the card does not go through'
RESET ROLE;
INSERT INTO ride_requests (id, user_id, pickup, destination, vehicle_type, payment_method, fare, status, service_type, payment_status) VALUES
  ('b7c00001-0000-0000-0000-000000000001', 'b7000002-0000-0000-0000-000000000001', 'Akwa', 'Deido', 'Car', 'Bank card (Visa, Mastercard)', 2500, 'searching', 'standard', 'pending'),
  ('b7c00002-0000-0000-0000-000000000001', 'b7000002-0000-0000-0000-000000000001', 'Akwa', 'Deido', 'Car', 'Bank card (Visa, Mastercard)', 1500, 'searching', 'standard', 'pending');
INSERT INTO payment_attempts (reference, user_id, purpose, ride_id, amount, operator, phone, status) VALUES ('T57A', 'b7000002-0000-0000-0000-000000000001', 'ride', 'b7c00001-0000-0000-0000-000000000001', 2500, 'card', '0', 'initiated');
SELECT set_config('t.before', wallet_balance::text, false) FROM profiles WHERE id = 'b7000002-0000-0000-0000-000000000001';
SELECT t_as('b7000001-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ BEGIN BEGIN PERFORM switch_ride_payment('b7c00001-0000-0000-0000-000000000001', 'cash'); PERFORM t_fail('changed the payment of another person'); EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'RIDE_NOT_FOUND' THEN RAISE; END IF; END; END $$;
SELECT t_as('b7000002-0000-0000-0000-000000000001');
SELECT switch_ride_payment('b7c00001-0000-0000-0000-000000000001', 'wallet');
SELECT switch_ride_payment('b7c00002-0000-0000-0000-000000000001', 'cash');
DO $$ DECLARE b int := current_setting('t.before')::int; BEGIN
  IF (SELECT wallet_balance FROM profiles WHERE id = auth.uid()) <> b - 2500 THEN PERFORM t_fail('wallet not charged once'); END IF;
  IF (SELECT payment_method || payment_status FROM ride_requests WHERE id = 'b7c00001-0000-0000-0000-000000000001') <> 'MboaExpress Walletpaid' OR (SELECT payment_method || payment_status FROM ride_requests WHERE id = 'b7c00002-0000-0000-0000-000000000001') <> 'Cashpay_on_arrival' THEN PERFORM t_fail('switch not recorded'); END IF;
  BEGIN PERFORM switch_ride_payment('b7c00001-0000-0000-0000-000000000001', 'cash'); PERFORM t_fail('paid ride switched'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'ALREADY_PAID%' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
-- The bank confirms after all: credited once.
SELECT settle_payment('T57A', true, 2500); SELECT settle_payment('T57A', true, 2500);
DO $$ BEGIN IF (SELECT wallet_balance FROM profiles WHERE id = 'b7000002-0000-0000-0000-000000000001') <> current_setting('t.before')::int THEN PERFORM t_fail('late card payment lost or doubled'); END IF; END $$;

\echo '58. messages: only the two people of the trip, nothing rewritten, closed a day after'
RESET ROLE;
INSERT INTO ride_requests (id, user_id, driver_id, pickup, destination, vehicle_type, payment_method, fare, status, service_type) VALUES
  ('b7d00001-0000-0000-0000-000000000001', 'b7000002-0000-0000-0000-000000000001', 'b7000001-0000-0000-0000-000000000001', 'Akwa, Douala', 'Deido, Douala', 'Car', 'Cash', 1500, 'completed', 'standard');
UPDATE ride_requests SET completed_at = now() - interval '1 hour' WHERE id = 'b7d00001-0000-0000-0000-000000000001';
DELETE FROM ride_messages WHERE ride_id = 'b7d00001-0000-0000-0000-000000000001';
SELECT t_as('b7000002-0000-0000-0000-000000000001'); SET ROLE authenticated;
SELECT send_trip_message('ride', 'b7d00001-0000-0000-0000-000000000001', '[Automatic] I left my bag in the car');
DO $$ BEGIN
  IF (SELECT sender_role || automatic || body FROM ride_messages WHERE ride_id = 'b7d00001-0000-0000-0000-000000000001') <> 'customerfalseI left my bag in the car' THEN PERFORM t_fail('forged automatic message'); END IF;
  BEGIN INSERT INTO ride_messages (ride_id, sender_id, sender_role, body) VALUES ('b7d00001-0000-0000-0000-000000000001', auth.uid(), 'driver', 'fake'); PERFORM t_fail('wrote as the driver'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN UPDATE ride_messages SET body = 'changed'; PERFORM t_fail('message rewritten'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM * FROM trip_conversation('ride', 'b7d00001-0000-0000-0000-000000000001', 'b7000001-0000-0000-0000-000000000001'); PERFORM t_fail('internal function open'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF my_unread_messages() <> 0 THEN PERFORM t_fail('own message counted as unread'); END IF;
END $$;
SELECT t_as('00000000-0000-0000-0000-0000000000f1');
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM ride_messages WHERE ride_id = 'b7d00001-0000-0000-0000-000000000001') THEN PERFORM t_fail('a stranger reads the chat'); END IF;
  BEGIN PERFORM send_trip_message('ride', 'b7d00001-0000-0000-0000-000000000001', 'hi'); PERFORM t_fail('a stranger writes'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF read_trip_messages('ride', 'b7d00001-0000-0000-0000-000000000001') <> 0 THEN PERFORM t_fail('a stranger marks as read'); END IF;
END $$;
SELECT t_as('b7000001-0000-0000-0000-000000000001');
DO $$ DECLARE c jsonb; BEGIN
  SELECT x INTO c FROM jsonb_array_elements(my_conversations()) x WHERE x ->> 'id' = 'b7d00001-0000-0000-0000-000000000001';
  IF (c ->> 'unread')::int <> 1 OR NOT (c ->> 'open')::boolean OR NOT (c ->> 'i_drive')::boolean THEN PERFORM t_fail('driver inbox: ' || coalesce(c::text, 'nothing')); END IF;
  IF my_unread_messages() < 1 THEN PERFORM t_fail('unread not counted'); END IF;
  PERFORM read_trip_messages('ride', 'b7d00001-0000-0000-0000-000000000001');
  SELECT x INTO c FROM jsonb_array_elements(my_conversations()) x WHERE x ->> 'id' = 'b7d00001-0000-0000-0000-000000000001';
  IF (c ->> 'unread')::int <> 0 THEN PERFORM t_fail('still unread'); END IF;
  FOR i IN 1..15 LOOP PERFORM send_trip_message('ride', 'b7d00001-0000-0000-0000-000000000001', 'ok ' || i); END LOOP;
  BEGIN PERFORM send_trip_message('ride', 'b7d00001-0000-0000-0000-000000000001', 'more'); PERFORM t_fail('no limit per minute'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'TOO_MANY%' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
UPDATE ride_requests SET completed_at = now() - interval '25 hours' WHERE id = 'b7d00001-0000-0000-0000-000000000001';
SELECT t_as('b7000002-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ BEGIN BEGIN PERFORM send_trip_message('ride', 'b7d00001-0000-0000-0000-000000000001', 'hello again'); PERFORM t_fail('chat open for ever'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'CHAT_CLOSED%' THEN RAISE; END IF; END; END $$;
RESET ROLE;
-- A new driver does not read what was written to the previous one; a WhatsApp customer is called.
UPDATE ride_requests SET status = 'accepted', booking_channel = 'whatsapp', driver_id = '00000000-0000-0000-0000-00000000000d' WHERE id = 'b7d00001-0000-0000-0000-000000000001';
SELECT t_as('00000000-0000-0000-0000-00000000000d'); SET ROLE authenticated;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM ride_messages WHERE ride_id = 'b7d00001-0000-0000-0000-000000000001' AND NOT automatic) THEN PERFORM t_fail('new driver reads the old chat'); END IF; END $$;
RESET ROLE;
DELETE FROM ride_messages WHERE ride_id = 'b7d00001-0000-0000-0000-000000000001';
SELECT t_as('00000000-0000-0000-0000-00000000000d'); SET ROLE authenticated;
DO $$ BEGIN BEGIN PERFORM send_trip_message('ride', 'b7d00001-0000-0000-0000-000000000001', 'hello'); PERFORM t_fail('wrote to somebody without the app'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'CHAT_CLOSED%' THEN RAISE; END IF; END; END $$;
RESET ROLE;

\echo '59. waiting, no-show fee, cash after no-shows, chat read only for a complaint'
RESET ROLE;
DO $$ BEGIN IF (SELECT (value ->> 'enabled')::boolean FROM app_settings WHERE key = 'no_show') THEN PERFORM t_fail('fee on by default'); END IF; END $$;
UPDATE app_settings SET value = value || jsonb_build_object('enabled', true, 'enabled_at', now() - interval '1 hour') WHERE key = 'no_show';
UPDATE profiles SET wallet_balance = 10000 WHERE id = 'b7000002-0000-0000-0000-000000000001';
SELECT set_config('t.drv', coalesce(wallet_balance, 0)::text, false) FROM profiles WHERE id = 'b7000001-0000-0000-0000-000000000001';
UPDATE ride_requests SET status = 'completed' WHERE driver_id = 'b7000001-0000-0000-0000-000000000001' AND status IN ('accepted', 'arrived', 'in_progress');
INSERT INTO ride_requests (id, user_id, driver_id, pickup, destination, vehicle_type, payment_method, fare, status, service_type, payment_status, arrived_at) VALUES
  ('b7e00001-0000-0000-0000-000000000001', 'b7000002-0000-0000-0000-000000000001', 'b7000001-0000-0000-0000-000000000001', 'Akwa', 'Deido', 'Car', 'MboaExpress Wallet', 4000, 'arrived', 'standard', 'pending', now() - interval '6 minutes'),
  ('b7e00002-0000-0000-0000-000000000001', 'b7000002-0000-0000-0000-000000000001', 'b7000001-0000-0000-0000-000000000001', 'Akwa', 'Deido', 'Moto', 'Cash', 1000, 'arrived', 'moto', 'pay_on_arrival', now() - interval '6 minutes'),
  ('b7e00003-0000-0000-0000-000000000001', 'b7000002-0000-0000-0000-000000000001', 'b7000001-0000-0000-0000-000000000001', 'Akwa', 'Deido', 'Car', 'Cash', 2500, 'arrived', 'standard', 'pay_on_arrival', now() - interval '2 minutes');
SELECT wallet_charge_ride('b7000002-0000-0000-0000-000000000001', 'b7e00001-0000-0000-0000-000000000001', 4000, 'Ride');
INSERT INTO ride_near (ride_id) VALUES ('b7e00001-0000-0000-0000-000000000001'), ('b7e00002-0000-0000-0000-000000000001');
SELECT t_as('b7000001-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ DECLARE w jsonb := trip_wait('b7e00001-0000-0000-0000-000000000001'); BEGIN
  IF (w ->> 'fee')::int <> 1000 OR (w ->> 'minutes')::int <> 10 OR (w ->> 'contacted')::boolean THEN PERFORM t_fail('countdown: ' || w::text); END IF;
  BEGIN UPDATE ride_requests SET status = 'cancelled', cancellation_reason = 'Passenger did not come' WHERE id = 'b7e00001-0000-0000-0000-000000000001'; PERFORM t_fail('driver skipped the waiting'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM send_trip_message('ride', 'b7e00001-0000-0000-0000-000000000001', 'Where are you?'), send_trip_message('ride', 'b7e00002-0000-0000-0000-000000000001', 'Where are you?');
  BEGIN PERFORM passenger_no_show('b7e00001-0000-0000-0000-000000000001'); PERFORM t_fail('left after 6 minutes'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'TOO_EARLY%' THEN RAISE; END IF; END;
  PERFORM passenger_no_show('b7e00002-0000-0000-0000-000000000001');
  BEGIN PERFORM admin_waive_no_show('b7e00002-0000-0000-0000-000000000001', 'for me'); PERFORM t_fail('driver waives'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN IF (SELECT kind || prepaid || fee FROM no_shows WHERE ride_id = 'b7e00002-0000-0000-0000-000000000001') <> 'no_showfalse0' THEN PERFORM t_fail('cash no-show'); END IF; END $$;
UPDATE ride_requests SET arrived_at = now() - interval '11 minutes' WHERE id = 'b7e00001-0000-0000-0000-000000000001';
SELECT wait_sweep(), wait_sweep();
DO $$ BEGIN IF (SELECT count(*) FROM ride_messages WHERE ride_id = 'b7e00001-0000-0000-0000-000000000001' AND body LIKE '%have to leave%') <> 1 THEN PERFORM t_fail('warning not sent once'); END IF; END $$;
SELECT t_as('b7000001-0000-0000-0000-000000000001'); SET ROLE authenticated;
SELECT passenger_no_show('b7e00001-0000-0000-0000-000000000001');
RESET ROLE;
DO $$ BEGIN
  IF (SELECT wallet_balance FROM profiles WHERE id = 'b7000002-0000-0000-0000-000000000001') <> 9000 THEN PERFORM t_fail('passenger pays exactly the fee'); END IF;
  IF (SELECT wallet_balance FROM profiles WHERE id = 'b7000001-0000-0000-0000-000000000001') <> current_setting('t.drv')::int + 1000 THEN PERFORM t_fail('driver receives the whole fee'); END IF;
END $$;
-- Free cancellation in the first minutes; two no-shows: no more cash.
SELECT t_as('b7000002-0000-0000-0000-000000000001'); SET ROLE authenticated;
SELECT cancel_ride('b7e00003-0000-0000-0000-000000000001', 'changed');
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM no_shows WHERE ride_id = 'b7e00003-0000-0000-0000-000000000001') THEN PERFORM t_fail('early cancellation punished'); END IF;
  IF (no_show_rules() ->> 'cash_blocked_until') IS NULL THEN PERFORM t_fail('cash still allowed'); END IF;
  BEGIN INSERT INTO ride_requests (pickup, destination, vehicle_type, service_type, fare, payment_method, user_id) VALUES ('Akwa', 'Deido', 'Car', 'standard', 2000, 'Cash', auth.uid()); PERFORM t_fail('cash ride after two no-shows'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'PREPAY_ONLY%' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
INSERT INTO complaints (id, user_id, user_name, ride_id, subject, description) VALUES ('b7e0000c-0000-0000-0000-000000000001', 'b7000002-0000-0000-0000-000000000001', 'P', 'b7e00001-0000-0000-0000-000000000001', 'Fee', 'I was there');
DO $$ DECLARE a uuid; BEGIN SELECT id INTO a FROM profiles WHERE role = 'admin' AND NOT EXISTS (SELECT 1 FROM auth.mfa_factors f WHERE f.user_id = profiles.id AND f.status = 'verified') LIMIT 1; PERFORM set_config('t.adm', a::text, false); END $$;
SELECT t_as('b7000002-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ BEGIN BEGIN PERFORM admin_complaint_chat('b7e0000c-0000-0000-0000-000000000001'); PERFORM t_fail('passenger uses the team function'); EXCEPTION WHEN insufficient_privilege THEN NULL; END; END $$;
RESET ROLE; SELECT t_as(current_setting('t.adm')); SET ROLE authenticated;
DO $$ BEGIN
  IF jsonb_array_length(admin_complaint_chat('b7e0000c-0000-0000-0000-000000000001') -> 'messages') < 1 THEN PERFORM t_fail('team cannot read the chat'); END IF;
  IF EXISTS (SELECT 1 FROM ride_messages WHERE ride_id = 'b7e00001-0000-0000-0000-000000000001') THEN PERFORM t_fail('team reads chats without a complaint'); END IF;
  PERFORM admin_waive_no_show('b7e00001-0000-0000-0000-000000000001', 'driver at the wrong gate');
  BEGIN PERFORM admin_waive_no_show('b7e00001-0000-0000-0000-000000000001', 'again'); PERFORM t_fail('refunded twice'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'NOTHING%' THEN RAISE; END IF; END;
  UPDATE complaints SET status = 'closed' WHERE id = 'b7e0000c-0000-0000-0000-000000000001';
  BEGIN PERFORM admin_complaint_chat('b7e0000c-0000-0000-0000-000000000001'); PERFORM t_fail('chat read after the complaint is closed'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'CLOSED%' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT wallet_balance FROM profiles WHERE id = 'b7000002-0000-0000-0000-000000000001') <> 10000 OR cash_blocked_until('b7000002-0000-0000-0000-000000000001') IS NOT NULL THEN PERFORM t_fail('fee not given back'); END IF;
  IF NOT EXISTS (SELECT 1 FROM siem_events WHERE description = 'Trip chat opened for a complaint') THEN PERFORM t_fail('chat access not recorded'); END IF;
END $$;
UPDATE app_settings SET value = value || '{"enabled": false}' WHERE key = 'no_show';

-- ===========================================================================
\echo '60. Cities, country database, call-back requests and message routing'
-- ===========================================================================
SELECT t_as('b7000002-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ DECLARE n int; BEGIN
  SELECT count(*) INTO n FROM country_cities; IF n <> 0 THEN PERFORM t_fail('customer reads the city plans'); END IF;
  BEGIN INSERT INTO country_cities (country_code, name) VALUES ('CM', 'Hack'); PERFORM t_fail('customer adds a city'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM country_database_setup('GA'); PERFORM t_fail('customer sets up a database'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM channel_call_back('sms', '1'); PERFORM t_fail('customer calls a server function'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF NOT EXISTS (SELECT 1 FROM city_centres('CM') WHERE name = 'Douala') OR EXISTS (SELECT 1 FROM city_centres('GA')) THEN PERFORM t_fail('city centres'); END IF;
END $$;
RESET ROLE; SELECT t_as(current_setting('t.adm')); SET ROLE authenticated;
DO $$ BEGIN
  BEGIN UPDATE country_cities SET status = 'open' WHERE name = 'Libreville'; PERFORM t_fail('city opened in a closed country'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'COUNTRY_CLOSED%' THEN RAISE; END IF; END;
  UPDATE country_cities SET status = 'pilot', notes = 'x' WHERE name = 'Kribi' AND country_code = 'CM';
END $$;
RESET ROLE;
DO $$ BEGIN
  IF NOT (SELECT 'Kribi' = ANY (cities) AND 'Douala' = ANY (cities) AND NOT 'Garoua' = ANY (cities) FROM countries WHERE code = 'CM') THEN PERFORM t_fail('city list not in step'); END IF;
  BEGIN PERFORM country_database_setup('GA'); PERFORM t_fail('a used database was reset'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'DATABASE_NOT_EMPTY%' THEN RAISE; END IF; END;
END $$;
UPDATE profiles SET phone = '+237699000660', language = 'en' WHERE id = 'b7000002-0000-0000-0000-000000000001';
DO $$ DECLARE ch text; BEGIN
  PERFORM channel_call_back('whatsapp', '237699000660'); PERFORM channel_call_back('whatsapp', '237699000660');
  IF (SELECT count(*) FROM complaints WHERE user_id = 'b7000002-0000-0000-0000-000000000001' AND subject = 'Call me back') <> 1 THEN PERFORM t_fail('call-back request'); END IF;
  IF channel_call_back('voice', '237600000001') THEN PERFORM t_fail('call back to an unknown number promised'); END IF;
  PERFORM channel_set_language('237699000660', 'fr');
  IF (SELECT language FROM profiles WHERE id = 'b7000002-0000-0000-0000-000000000001') <> 'fr' THEN PERFORM t_fail('language'); END IF;
  INSERT INTO channel_outbox (channel, phone, body) VALUES ('whatsapp', '237699000660', 'a') RETURNING channel INTO ch;
  IF ch <> 'sms' THEN PERFORM t_fail('WhatsApp used after 24 hours'); END IF;
  PERFORM channel_save_session('whatsapp', '237699000660', '{}');
  INSERT INTO channel_outbox (channel, phone, body) VALUES ('whatsapp', '237699000660', 'b') RETURNING channel INTO ch;
  IF ch <> 'whatsapp' THEN PERFORM t_fail('WhatsApp not used within 24 hours'); END IF;
END $$;
UPDATE country_cities SET status = 'planned' WHERE name = 'Kribi';

-- ===========================================================================
\echo '61. End of trip: one honest review, tip choices, reminder, notifications'
-- ===========================================================================
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('b9000001-0000-0000-0000-000000000001', 'fb.p@t.test', '{"full_name":"Fanny Ze"}'), ('b9000002-0000-0000-0000-000000000001', 'fb.d@t.test', '{"full_name":"Denis Mbo"}');
UPDATE profiles SET role = 'driver' WHERE id = 'b9000002-0000-0000-0000-000000000001';
UPDATE profiles SET wallet_balance = 5000 WHERE id = 'b9000001-0000-0000-0000-000000000001';
SELECT t_as('');
SET session_replication_role = replica;
INSERT INTO ride_requests (id, pickup, destination, vehicle_type, service_type, fare, payment_method, payment_status, user_id, driver_id, status, completed_at) VALUES
  ('b9e00001-0000-0000-0000-000000000001', 'Akwa', 'Deido', 'Car', 'standard', 2500, 'Cash', 'paid', 'b9000001-0000-0000-0000-000000000001', 'b9000002-0000-0000-0000-000000000001', 'completed', now()),
  ('b9e00002-0000-0000-0000-000000000001', 'Akwa', 'Kribi', 'Car', 'intercity', 40000, 'Cash', 'paid', 'b9000001-0000-0000-0000-000000000001', 'b9000002-0000-0000-0000-000000000001', 'completed', now() - interval '20 days'),
  ('b9e00003-0000-0000-0000-000000000001', 'Akwa', 'Kribi', 'Car', 'intercity', 40000, 'Cash', 'paid', 'b9000001-0000-0000-0000-000000000001', 'b9000002-0000-0000-0000-000000000001', 'accepted', NULL);
SET session_replication_role = origin;
SELECT t_as('b9000001-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ DECLARE o jsonb; BEGIN
  IF pending_feedback() IS NOT NULL THEN PERFORM t_fail('asked for a rating during another trip'); END IF;
  BEGIN INSERT INTO ride_reviews (ride_id, rating) VALUES ('b9e00003-0000-0000-0000-000000000001', 1); PERFORM t_fail('trip rated before its end'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'TRIP_NOT_FINISHED%' THEN RAISE; END IF; END;
  BEGIN INSERT INTO ride_reviews (ride_id, rating) VALUES ('b9e00002-0000-0000-0000-000000000001', 1); PERFORM t_fail('old trip rated'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'TOO_LATE%' THEN RAISE; END IF; END;
  o := tip_options('b9e00001-0000-0000-0000-000000000001');
  IF o -> 'amounts' <> '[200, 500, 1000]' OR (o ->> 'max')::int <> 1250 OR NOT (o ->> 'open')::boolean THEN PERFORM t_fail('usual tips: ' || o); END IF;
  o := tip_options('b9e00002-0000-0000-0000-000000000001');
  IF o -> 'amounts' <> '[2000, 4000, 6000]' OR (o ->> 'open')::boolean THEN PERFORM t_fail('long trip tips: ' || o); END IF;
END $$;
RESET ROLE; SELECT t_as(''); SET session_replication_role = replica;
UPDATE ride_requests SET status = 'cancelled' WHERE id = 'b9e00003-0000-0000-0000-000000000001'; SET session_replication_role = origin;
SELECT t_as('b9000001-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ BEGIN
  IF pending_feedback() ->> 'id' <> 'b9e00001-0000-0000-0000-000000000001' THEN PERFORM t_fail('finished trip not proposed'); END IF;
  -- a review about someone else's driver, under another name, is corrected
  INSERT INTO ride_reviews (ride_id, driver_id, driver_name, reviewer_name, rating) VALUES ('b9e00001-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000d', 'X', 'Y', 4);
  IF NOT EXISTS (SELECT 1 FROM ride_reviews WHERE ride_id = 'b9e00001-0000-0000-0000-000000000001' AND driver_id = 'b9000002-0000-0000-0000-000000000001' AND driver_name = 'Denis' AND reviewer_name = 'Fanny') THEN PERFORM t_fail('review about the wrong driver'); END IF;
  BEGIN INSERT INTO ride_reviews (ride_id, rating) VALUES ('b9e00001-0000-0000-0000-000000000001', 1); PERFORM t_fail('second review'); EXCEPTION WHEN unique_violation THEN NULL; END;
  IF pending_feedback() IS NOT NULL THEN PERFORM t_fail('asked again after the rating'); END IF;
  BEGIN PERFORM add_tip('b9e00001-0000-0000-0000-000000000001', 1300, 'wallet'); PERFORM t_fail('tip above the limit'); EXCEPTION WHEN raise_exception THEN NULL; END;
  PERFORM add_tip('b9e00001-0000-0000-0000-000000000001', 350, 'wallet');
  IF tip_options('b9e00001-0000-0000-0000-000000000001') -> 'given' ->> 'amount' <> '350' THEN PERFORM t_fail('own amount not kept'); END IF;
END $$;
SELECT t_as('b9000002-0000-0000-0000-000000000001');
DO $$ BEGIN BEGIN PERFORM tip_options('b9e00001-0000-0000-0000-000000000001'); PERFORM t_fail('driver reads the tip choices'); EXCEPTION WHEN insufficient_privilege THEN NULL; END; END $$;
RESET ROLE;

-- ===========================================================================
\echo '62. Currencies: one per database, cents, messages, other currencies kept out'
-- ===========================================================================
DO $$ BEGIN
  IF money_text(2500) <> '2 500 FCFA' OR localise_money('Tip: 2500 FCFA') <> 'Tip: 2500 FCFA' THEN PERFORM t_fail('CFA amounts changed'); END IF;
  IF home_country() ->> 'code' <> 'CM' THEN PERFORM t_fail('home country'); END IF;
  BEGIN UPDATE countries SET launch_status = 'pilot' WHERE code = 'BB'; PERFORM t_fail('Barbados opened in the CFA database'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'OTHER_CURRENCY%' THEN RAISE; END IF; END;
END $$;
BEGIN;
INSERT INTO internal_config (key, value) VALUES ('home_country', 'BB') ON CONFLICT (key) DO UPDATE SET value = 'BB';
DO $$ DECLARE t text; BEGIN
  IF money_text(2550) <> 'Bds$25.50' OR money_text(-5) <> '-Bds$0.05' OR money_text(1234567) <> 'Bds$12,345.67' THEN PERFORM t_fail('cents: ' || money_text(-5)); END IF;
  t := localise_money('Panier prêt : 5700 FCFA (+ 1 300 FCFA), FCFA');
  IF t <> 'Panier prêt : Bds$57.00 (+ Bds$13.00), Bds$' THEN PERFORM t_fail(t); END IF;
  INSERT INTO channel_outbox (channel, phone, body) VALUES ('sms', '12460000000', 'Fare 350 FCFA (cash)') RETURNING body INTO t;
  IF t <> 'Fare Bds$3.50 (cash)' THEN PERFORM t_fail('message: ' || t); END IF;
END $$;
SELECT t_as('b9000001-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ BEGIN
  IF home_country() -> 'money' ->> 'symbol' <> 'Bds$' THEN PERFORM t_fail('app cannot read the currency'); END IF;
  BEGIN PERFORM start_payment('wallet_topup', 'mtn', '677000000', 2000); PERFORM t_fail('MTN used outside the CFA zone'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'INVALID_OPERATOR%' THEN RAISE; END IF; END;
  BEGIN UPDATE currencies SET decimals = 0; PERFORM t_fail('user changes a currency'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
ROLLBACK;

-- ===========================================================================
\echo '63. Bus lines: team only edits, authorised drivers, no names, position erased'
-- ===========================================================================
SELECT t_as('');
UPDATE profiles SET provider_status = 'active' WHERE id = 'b9000002-0000-0000-0000-000000000001';
INSERT INTO app_settings (key, value) VALUES ('demo_wallet_topups', 'false') ON CONFLICT (key) DO UPDATE SET value = 'false';
SELECT t_as('b9000001-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ DECLARE f text; BEGIN
  IF bus_network(true) <> '[]' THEN PERFORM t_fail('lines of a closed country shown'); END IF;
  FOREACH f IN ARRAY ARRAY['SELECT * FROM bus_runs', 'SELECT * FROM bus_drivers', 'SELECT * FROM bus_lines', 'SELECT bus_sweep()', 'SELECT admin_save_bus_line(''{}'')', 'SELECT admin_bus_demo(gen_random_uuid(), true)', 'SELECT admin_bus_team(gen_random_uuid())', 'SELECT admin_find_bus_driver(''den'')'] LOOP
    BEGIN EXECUTE f; PERFORM t_fail('passenger ran ' || f); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;
END $$;
RESET ROLE;
SELECT set_config('t.line', (SELECT id::text FROM bus_lines WHERE name LIKE 'Marian%'), false);
UPDATE country_services SET status = 'on' WHERE country_code = 'GD' AND service = 'buses';
SELECT t_as(current_setting('t.adm')); SET ROLE authenticated;
DO $$ BEGIN
  IF jsonb_array_length(bus_network(true)) <> 12 THEN PERFORM t_fail('team cannot see the lines'); END IF;
  BEGIN PERFORM admin_bus_demo(current_setting('t.line')::uuid, true); PERFORM t_fail('invented bus in a real project'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'TEST_PROJECT%' THEN RAISE; END IF; END;
  BEGIN PERFORM admin_set_bus_driver(current_setting('t.line')::uuid, 'b9000001-0000-0000-0000-000000000001', true); PERFORM t_fail('passenger made bus driver'); EXCEPTION WHEN raise_exception THEN NULL; END;
END $$;
RESET ROLE; UPDATE app_settings SET value = 'true' WHERE key = 'demo_wallet_topups';
SELECT t_as('b9000002-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ BEGIN BEGIN PERFORM bus_start(current_setting('t.line')::uuid, 0); PERFORM t_fail('driver without permission starts a line'); EXCEPTION WHEN insufficient_privilege THEN NULL; END; END $$;
RESET ROLE; SELECT t_as(current_setting('t.adm')); SET ROLE authenticated;
SELECT admin_set_bus_driver(current_setting('t.line')::uuid, 'b9000002-0000-0000-0000-000000000001', true);
SELECT t_as('b9000002-0000-0000-0000-000000000001');
DO $$ BEGIN
  PERFORM bus_start(current_setting('t.line')::uuid, 0);
  BEGIN PERFORM bus_ping(48.85, 2.35, NULL); PERFORM t_fail('bus of Grenada in Paris'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'FAR_FROM_LINE%' THEN RAISE; END IF; END;
  PERFORM bus_ping(12.046, -61.739, 90); PERFORM bus_update('full');
END $$;
SELECT t_as('b9000001-0000-0000-0000-000000000001');
DO $$ DECLARE b jsonb := live_buses(); BEGIN
  IF jsonb_array_length(b) <> 1 OR b -> 0 ->> 'seats' <> 'full' OR b::text ~* 'driver|denis|b9000002' THEN PERFORM t_fail('live bus: ' || b); END IF;
END $$;
SELECT t_as('b9000002-0000-0000-0000-000000000001');
SELECT bus_stop();
RESET ROLE;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM bus_runs WHERE lat IS NOT NULL) THEN PERFORM t_fail('position kept after the run'); END IF;
END $$;
SELECT t_as(current_setting('t.adm')); SET ROLE authenticated;
SELECT admin_bus_demo(current_setting('t.line')::uuid, true);
RESET ROLE;
DO $$ DECLARE b jsonb; i int; BEGIN
  FOR i IN 0..13 LOOP
    UPDATE bus_runs SET started_at = now() - make_interval(secs => i * 30 + 1) WHERE demo;
    b := live_buses();
    IF jsonb_array_length(b) <> 1 OR NOT (b -> 0 ->> 'demo')::boolean OR (b -> 0 ->> 'direction')::int <> (CASE WHEN (i * 30 / 60) % 6 < 3 THEN 0 ELSE 1 END) THEN PERFORM t_fail('test bus at ' || i || ': ' || b); END IF;
  END LOOP;
  UPDATE bus_runs SET started_at = now() - interval '3 hours' WHERE demo; PERFORM bus_sweep();
  IF live_buses() <> '[]' THEN PERFORM t_fail('test bus still running'); END IF;
END $$;
UPDATE app_settings SET value = 'false' WHERE key = 'demo_wallet_topups';

-- ===========================================================================
\echo '64. Intercity buses: drafts hidden, team only edits, stations of the same company'
-- ===========================================================================
SELECT t_as('');
SELECT set_config('t.coach', (SELECT id::text FROM coach_companies WHERE name = 'Travel Lines'), false);
UPDATE coach_companies SET status = 'published' WHERE name = 'Travel Lines';
UPDATE coach_companies SET status = 'draft' WHERE name <> 'Travel Lines';
SELECT t_as('b9000001-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ DECLARE f text; n jsonb := coach_network(true); BEGIN
  IF jsonb_array_length(n) <> 1 OR n::text ~ 'source' THEN PERFORM t_fail('passenger sees drafts or sources: ' || left(n::text, 300)); END IF;
  IF n -> 0 -> 'services' -> 0 -> 'departures' ->> 0 <> '01:30' THEN PERFORM t_fail('departures not in order'); END IF;
  FOREACH f IN ARRAY ARRAY['SELECT * FROM coach_companies', 'SELECT * FROM coach_services', 'SELECT * FROM coach_stations', 'SELECT admin_save_coach(''{}'')', 'SELECT admin_delete_coach(gen_random_uuid())'] LOOP
    BEGIN EXECUTE f; PERFORM t_fail('passenger ran ' || f); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;
END $$;
SELECT t_as(current_setting('t.adm'));
DO $$ DECLARE v uuid; base jsonb := '{"country":"CM","name":"Test Lines","status":"published","phone":"699000000","stations":[{"id":"1","city":"Douala","name":"Akwa","lat":4.05,"lng":9.7},{"id":"2","city":"Kribi","name":"Centre","lat":2.94,"lng":9.91}],"services":[{"from":"1","to":"2","class":"VIP","price":"5000","departures":["09:00","07:00","09:00"]}]}'; other text; BEGIN
  v := admin_save_coach(base);
  IF (SELECT x -> 'services' -> 0 ->> 'departures' FROM jsonb_array_elements(coach_network(true)) x WHERE x ->> 'name' = 'Test Lines') <> '["07:00", "09:00"]' THEN PERFORM t_fail('departures not cleaned'); END IF;
  SELECT x -> 'stations' -> 0 ->> 'id' INTO other FROM jsonb_array_elements(coach_network(true)) x WHERE x ->> 'name' = 'Travel Lines';
  BEGIN PERFORM admin_save_coach(jsonb_set(base, '{services,0,to}', to_jsonb(other)) || jsonb_build_object('id', v)); PERFORM t_fail('station of another company'); EXCEPTION WHEN not_null_violation THEN NULL; END;
  BEGIN PERFORM admin_save_coach(base || jsonb_build_object('id', v, 'website', 'javascript:alert(1)')); PERFORM t_fail('bad link accepted'); EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN PERFORM admin_save_coach(base || jsonb_build_object('id', v, 'services', '[]'::jsonb)); PERFORM t_fail('published without a service'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'SERVICE%' THEN RAISE; END IF; END;
  BEGIN PERFORM admin_delete_coach(v); PERFORM t_fail('published company deleted'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'UNPUBLISH%' THEN RAISE; END IF; END;
  PERFORM admin_save_coach(base || jsonb_build_object('id', v, 'status', 'draft')); PERFORM admin_delete_coach(v);
END $$;
RESET ROLE;

-- ===========================================================================
\echo '65. Rides for later: time moved by the passenger only, offline driver replaced'
-- ===========================================================================
SELECT t_as('');
UPDATE ride_requests SET status = 'cancelled' WHERE driver_id = 'b9000002-0000-0000-0000-000000000001' AND status IN ('accepted', 'arrived', 'in_progress');
INSERT INTO ride_requests (id, user_id, pickup, destination, vehicle_type, payment_method, fare, status, service_type, payment_status, pickup_lat, pickup_lng, scheduled_time)
  VALUES ('b9650000-0000-0000-0000-000000000001', 'b9000001-0000-0000-0000-000000000001', 'Gare, Douala', 'Akwa, Douala', 'Car', 'Cash', 1500, 'searching', 'standard', 'pay_on_arrival', 4.05, 9.7, now() + interval '4 hours');
UPDATE ride_requests SET driver_id = 'b9000002-0000-0000-0000-000000000001', driver_name = 'D', status = 'accepted' WHERE id = 'b9650000-0000-0000-0000-000000000001';
SELECT t_as('b9000002-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM move_ride_time('b9650000-0000-0000-0000-000000000001', now() + interval '5 hours'); PERFORM t_fail('driver moved the time'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM scheduled_sweep(); PERFORM t_fail('driver ran the sweep'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF ride_plan('b9650000-0000-0000-0000-000000000001') IS NOT NULL THEN PERFORM t_fail('plan shown to another'); END IF;
END $$;
SELECT t_as('b9000001-0000-0000-0000-000000000001');
DO $$ DECLARE i text := 'b9650000-0000-0000-0000-000000000001'; BEGIN
  -- Accepted: only a cancellation is left.
  BEGIN PERFORM change_trip_time(i::uuid, now() + interval '9 hours'); PERFORM t_fail('changed after the driver accepted'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'ACCEPTED%' THEN RAISE; END IF; END;
  BEGIN PERFORM move_ride_time(i::uuid, now() + interval '5 hours'); PERFORM t_fail('changed by the old way'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'ACCEPTED%' THEN RAISE; END IF; END;
  IF (ride_plan(i::uuid) ->> 'moves_left')::int <> 0 THEN PERFORM t_fail('moves left'); END IF;
END $$;
RESET ROLE; SELECT t_as('');
DO $$ DECLARE i uuid := 'b9650000-0000-0000-0000-000000000001'; d uuid := 'b9000002-0000-0000-0000-000000000001'; s text; BEGIN
  UPDATE profiles SET is_online = false WHERE id = d; DELETE FROM user_locations WHERE user_id = d;
  UPDATE ride_requests SET scheduled_time = now() + interval '50 minutes' WHERE id = i;
  INSERT INTO user_locations (user_id, latitude, longitude, updated_at) VALUES (d, 4.05, 9.7, now()) ON CONFLICT (user_id) DO UPDATE SET latitude = 4.05, longitude = 9.7, updated_at = now();
  IF (SELECT status FROM ride_requests WHERE id = i) <> 'accepted' THEN PERFORM t_fail('arrived 50 minutes early by passing near the pickup'); END IF;
  DELETE FROM user_locations WHERE user_id = d;
  PERFORM scheduled_sweep();
  IF (SELECT driver_id FROM ride_requests WHERE id = i) IS NULL THEN PERFORM t_fail('replaced too early'); END IF;
  IF (SELECT reminded_for FROM ride_plans WHERE ride_id = i) IS NULL THEN PERFORM t_fail('no reminder'); END IF;
  UPDATE ride_requests SET scheduled_time = now() + interval '20 minutes' WHERE id = i;
  UPDATE ride_plans SET reminded_for = (SELECT scheduled_time FROM ride_requests WHERE id = i) WHERE ride_id = i;
  INSERT INTO user_locations (user_id, latitude, longitude, updated_at) VALUES (d, 4.09, 9.75, now()) ON CONFLICT (user_id) DO UPDATE SET updated_at = now();
  PERFORM scheduled_sweep();
  IF (SELECT driver_id FROM ride_requests WHERE id = i) IS NULL THEN PERFORM t_fail('driver on the way replaced'); END IF;
  DELETE FROM user_locations WHERE user_id = d; PERFORM scheduled_sweep();
  SELECT status INTO s FROM ride_requests WHERE id = i AND driver_id IS NULL;
  IF s IS DISTINCT FROM 'searching' THEN PERFORM t_fail('offline driver kept'); END IF;
  IF NOT EXISTS (SELECT 1 FROM job_offers WHERE job_id = i AND driver_id = d AND declined_at IS NOT NULL) THEN PERFORM t_fail('the same driver would be asked again'); END IF;
  UPDATE ride_requests SET status = 'cancelled' WHERE id = i;
END $$;

-- ===========================================================================
\echo '66. Content by country: right people, dates and drafts; team only edits; late WhatsApp marked'
-- ===========================================================================
SELECT t_as(''); DELETE FROM content_items; UPDATE app_settings SET value = 'true' WHERE key = 'demo_wallet_topups';
INSERT INTO content_items (kind, countries, audience, role, title_en, title_fr, body_en, body_fr, status, ends_on, city) VALUES
 ('faq', '{}', 'all', 'customer', 'every', 'every', 'body', 'body', 'published', NULL, NULL), ('faq', '{GD}', 'all', 'customer', 'grenada', 'grenada', 'body', 'body', 'published', NULL, NULL),
 ('faq', '{CM}', 'all', 'customer', 'cameroon', 'cameroon', 'body', 'body', 'published', NULL, NULL), ('faq', '{CM}', 'all', 'customer', 'draft', 'draft', 'body', 'body', 'draft', NULL, NULL),
 ('faq', '{CM}', 'all', 'customer', 'over', 'over', 'body', 'body', 'published', '2020-01-01', NULL), ('faq', '{CM}', 'all', 'driver', 'drivers', 'drivers', 'body', 'body', 'published', NULL, NULL),
 ('card', '{CM}', 'abroad', 'customer', 'abroad', 'abroad', 'body', 'body', 'published', NULL, NULL), ('card', '{CM}', 'all', 'customer', 'kribi', 'kribi', 'body', 'body', 'published', NULL, 'Kribi');
SELECT t_as('b9000001-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ DECLARE f text; s text; BEGIN
  SELECT string_agg(x -> 'title' ->> 'en', ',' ORDER BY x -> 'title' ->> 'en') INTO s FROM jsonb_array_elements(app_content('CM') -> 'items') x; IF s <> 'cameroon,every' THEN PERFORM t_fail('CM: ' || s); END IF;
  SELECT string_agg(x -> 'title' ->> 'en', ',' ORDER BY x -> 'title' ->> 'en') INTO s FROM jsonb_array_elements(app_content('cm', 'kribi', true) -> 'items') x; IF s <> 'abroad,cameroon,every,kribi' THEN PERFORM t_fail('CM abroad: ' || s); END IF;
  SELECT string_agg(x -> 'title' ->> 'en', ',' ORDER BY x -> 'title' ->> 'en') INTO s FROM jsonb_array_elements(app_content('GD') -> 'items') x; IF s <> 'every,grenada' THEN PERFORM t_fail('GD: ' || s); END IF;
  IF app_content('GD') -> 'country' ->> 'motos' <> 'false' OR app_content('ZZ') -> 'country' ->> 'code' <> 'CM' THEN PERFORM t_fail('country facts'); END IF;
  FOREACH f IN ARRAY ARRAY['SELECT * FROM content_items', 'SELECT admin_content()', 'SELECT admin_save_content(''{}'')', 'SELECT admin_delete_content(gen_random_uuid())'] LOOP
    BEGIN EXECUTE f; PERFORM t_fail('passenger ran ' || f); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;
END $$;
SELECT t_as(current_setting('t.adm'));
DO $$ DECLARE v uuid; b jsonb := '{"kind":"faq","countries":["gd"],"title_en":"One","title_fr":"Une","body_en":"Text","body_fr":"Texte","status":"published"}'; BEGIN
  v := admin_save_content(b); PERFORM admin_save_content(b || jsonb_build_object('id', v, 'title_en', 'Two'));
  IF (SELECT count(*) FROM jsonb_array_elements(admin_content() -> 'items') x WHERE x ->> 'title_en' IN ('One', 'Two')) <> 1 THEN PERFORM t_fail('content saved twice'); END IF;
  BEGIN PERFORM admin_save_content(b || '{"countries":["XX"]}'); PERFORM t_fail('unknown country'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'UNKNOWN%' THEN RAISE; END IF; END;
  BEGIN PERFORM admin_save_content(b || '{"action":"https://bad"}'); PERFORM t_fail('link accepted'); EXCEPTION WHEN check_violation THEN NULL; END;
  PERFORM admin_delete_content(v);
END $$;
RESET ROLE; UPDATE app_settings SET value = 'false' WHERE key = 'demo_wallet_topups';
SELECT t_as('b9000001-0000-0000-0000-000000000001');
DO $$ DECLARE r channel_outbox%ROWTYPE; BEGIN
  IF app_content('GD') -> 'country' ->> 'code' <> 'CM' THEN PERFORM t_fail('closed country opened'); END IF;
  INSERT INTO channel_outbox (channel, phone, body) VALUES ('whatsapp', '237600000099', 'x') RETURNING * INTO r;
  IF r.channel <> 'sms' OR NOT r.late THEN PERFORM t_fail('late message not marked'); END IF;
END $$;
SELECT t_as('');

-- ===========================================================================
\echo '67. Services by country: closed ones refused by the server, agreement needed, end date'
-- ===========================================================================
SELECT t_as(current_setting('t.adm')); SET ROLE authenticated;
SELECT admin_set_country_service('CM', 'moto', '{"status":"preparing"}'); SELECT admin_set_country_service('CM', 'shops', '{"status":"off"}');
DO $$ BEGIN
  BEGIN PERFORM admin_set_country_service('CM', 'moto', '{"status":"on"}'); PERFORM t_fail('opened without an agreement'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'AGREEMENT_N%' THEN RAISE; END IF; END;
  BEGIN PERFORM admin_set_country_service('CM', 'moto', '{"status":"on","authority":"MINT","reference":"1","valid_until":"2020-01-01"}'); PERFORM t_fail('opened on an old agreement'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'AGREEMENT_E%' THEN RAISE; END IF; END;
END $$;
RESET ROLE; SELECT t_as('');
DO $$ DECLARE q text := 'INSERT INTO ride_requests (user_id, pickup, destination, vehicle_type, payment_method, fare, status, service_type, payment_status) VALUES (''b9000001-0000-0000-0000-000000000001'', ''a'', ''b'', %L, ''Cash'', 1500, ''searching'', %L, ''pay_on_arrival'')'; BEGIN
  BEGIN EXECUTE format(q, 'Moto', 'moto'); PERFORM t_fail('moto booked while closed'); EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM NOT LIKE 'SERVICE_CLOSED%' THEN RAISE; END IF; END;
  BEGIN EXECUTE format(q, 'Moto', 'standard'); PERFORM t_fail('moto booked under another name'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  EXECUTE format(q, 'Car', 'standard');
  UPDATE ride_requests SET status = 'cancelled' WHERE pickup = 'a' AND destination = 'b' AND status = 'searching';
END $$;
SELECT t_as(current_setting('t.adm')); SET ROLE authenticated;
SELECT admin_set_country_service('CM', 'moto', '{"status":"on","authority":"MINT","reference":"Test 1"}');
RESET ROLE; UPDATE country_services SET valid_until = current_date - 2 WHERE country_code = 'CM' AND service = 'moto';
DO $$ BEGIN IF service_open('moto') THEN PERFORM t_fail('service open after the end of the agreement'); END IF; END $$;
UPDATE country_services SET valid_until = NULL WHERE country_code = 'CM' AND service = 'moto';
SELECT t_as('b9000001-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ DECLARE f text; s jsonb := app_content('CM') -> 'country' -> 'services'; BEGIN
  IF NOT (s ->> 'moto')::boolean OR (s ->> 'shops')::boolean THEN PERFORM t_fail('services told: ' || s); END IF;
  FOREACH f IN ARRAY ARRAY['SELECT * FROM country_services', 'SELECT admin_country_services(''CM'')', 'SELECT admin_set_country_service(''CM'', ''moto'', ''{"status":"off"}'')', 'SELECT service_open(''moto'')'] LOOP
    BEGIN EXECUTE f; PERFORM t_fail('passenger ran ' || f); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;
END $$;
RESET ROLE; SELECT t_as('');
UPDATE country_services SET status = 'on' WHERE country_code = 'CM' AND service = 'shops';

-- ===========================================================================
\echo '68. Papers by country: right list, protected country, list confirmed before use'
-- ===========================================================================
UPDATE app_settings SET value = 'true' WHERE key = 'demo_wallet_topups';
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES ('b9680001-0000-0000-0000-000000000001', 'gd.driver@test.gd', '{"full_name":"Gd Driver","role":"driver","country":"gd"}'), ('b9680002-0000-0000-0000-000000000001', 'xx.driver@test.gd', '{"full_name":"Xx Driver","role":"driver","country":"ZZ"}');
DO $$ BEGIN IF (SELECT string_agg(country_code, ',' ORDER BY id) FROM profiles WHERE id::text LIKE 'b968000%') <> 'GD,CM' THEN PERFORM t_fail('country at sign-up'); END IF; END $$;
SELECT t_as('b9680001-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ DECLARE s jsonb := my_start(); f text; me text := auth.uid()::text; BEGIN
  IF (SELECT string_agg(d ->> 'key', ',') FROM jsonb_array_elements(s -> 'documents') d) <> 'identity_document,driving_licence,vehicle_registration,insurance,transport_authorization,technical_inspection,police_certificate,medical_certificate' THEN PERFORM t_fail('list of GD: ' || (s -> 'documents')::text); END IF;
  IF s #>> '{documents,1,text,title,en}' <> 'Driving licence, class C' OR (s #>> '{country,motos}')::boolean OR NOT (s #>> '{country,ready}')::boolean THEN PERFORM t_fail('texts of GD'); END IF;
  IF submit_verification() -> 'missing' ? 'document:blue_card' OR NOT submit_verification() -> 'missing' ? 'document:police_certificate' THEN PERFORM t_fail('papers asked in GD'); END IF;
  BEGIN UPDATE profiles SET country_code = 'BB' WHERE id = auth.uid(); PERFORM t_fail('country changed directly'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_my_country('bb');
  IF NOT submit_verification() -> 'missing' ? 'document:psv_licence' THEN PERFORM t_fail('papers asked in BB'); END IF;
  BEGIN PERFORM set_my_country('ZZ'); PERFORM t_fail('unknown country'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'COUNTRY%' THEN RAISE; END IF; END;
  INSERT INTO storage.objects (bucket_id, name) VALUES ('driver-documents', me || '/papers/a.jpg');
  BEGIN PERFORM save_my_document('psv_licence', me || '/papers/a.jpg', 'B1'); PERFORM t_fail('yearly licence without its end'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'EXPIRY%' THEN RAISE; END IF; END;
  PERFORM save_my_document('police_certificate', me || '/papers/a.jpg', 'P1');
  FOREACH f IN ARRAY ARRAY['SELECT * FROM country_papers', 'SELECT * FROM country_driver_rules', 'SELECT papers_for(auth.uid(), ''base'')', 'SELECT driver_list_ready(''GD'')', 'SELECT admin_driver_papers(''GD'')', 'SELECT admin_save_paper(''GD'', ''{}'')', 'SELECT admin_save_driver_rules(''GD'', ''{}'')'] LOOP
    BEGIN EXECUTE f; PERFORM t_fail('driver ran ' || f); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;
END $$;
RESET ROLE; SELECT t_as('');
UPDATE app_settings SET value = 'false' WHERE key = 'demo_wallet_topups';
SELECT t_as('b9680001-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ BEGIN
  IF NOT submit_verification() -> 'missing' ? 'country_rules' THEN PERFORM t_fail('list used before it was confirmed'); END IF;
  BEGIN PERFORM set_my_country('GD'); PERFORM t_fail('moved to a closed country'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'COUNTRY%' THEN RAISE; END IF; END;
END $$;
RESET ROLE; SELECT t_as(current_setting('t.adm')); SET ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM admin_save_driver_rules('BB', '{"authority_name":"TA","confirmed_on":"2026-01-02"}'); PERFORM t_fail('confirmed by nobody'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'CONFIRMED%' THEN RAISE; END IF; END;
  PERFORM admin_save_driver_rules('BB', '{"authority_name":"TA","confirmed_on":"2026-01-02","confirmed_by":"Lawyer"}');
  IF NOT (admin_driver_papers('bb') ->> 'ready')::boolean THEN PERFORM t_fail('confirmed list not ready'); END IF;
  BEGIN PERFORM admin_save_paper('BB', '{"paper":"insurance"}'); PERFORM t_fail('insurance taken off'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'BASIC%' THEN RAISE; END IF; END;
  PERFORM admin_save_paper('BB', '{"paper":"medical_certificate"}');
  IF (admin_driver_papers('BB') ->> 'ready')::boolean THEN PERFORM t_fail('changed list still confirmed'); END IF;
END $$;
RESET ROLE; UPDATE profiles SET provider_status = 'active' WHERE id = 'b9680002-0000-0000-0000-000000000001'; UPDATE app_settings SET value = 'true' WHERE key = 'demo_wallet_topups';
SELECT t_as('b9680002-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ BEGIN
  IF NOT my_start() #> '{work,missing}' ? 'blue_card' THEN PERFORM t_fail('list of Cameroon changed'); END IF;
  BEGIN PERFORM set_my_country('GD'); PERFORM t_fail('approved driver changed country'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'LOCKED%' THEN RAISE; END IF; END;
END $$;
RESET ROLE; SELECT t_as(''); UPDATE app_settings SET value = 'false' WHERE key = 'demo_wallet_topups';

-- ===========================================================================
\echo '69. Côte d''Ivoire and Burkina Faso: own papers, no services open'
-- ===========================================================================
UPDATE app_settings SET value = 'true' WHERE key = 'demo_wallet_topups';
SELECT t_as('b9680001-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ DECLARE m jsonb; me text := auth.uid()::text; BEGIN
  PERFORM set_my_country('CI'); m := submit_verification() -> 'missing';
  IF NOT m ?& ARRAY['document:transport_card', 'document:road_tax', 'document:psv_licence'] OR m ? 'document:blue_card' THEN PERFORM t_fail('papers of CI: ' || m); END IF;
  PERFORM save_my_document('transport_card', me || '/papers/a.jpg', 'T1');
  PERFORM set_my_country('BF'); m := submit_verification() -> 'missing';
  IF m ? 'document:road_tax' OR NOT m ? 'document:technical_inspection' THEN PERFORM t_fail('papers of BF: ' || m); END IF;
  IF app_content('BF') -> 'country' ->> 'code' <> 'BF' OR app_content('BF') -> 'country' -> 'services' ->> 'ride' <> 'false' THEN PERFORM t_fail('BF content'); END IF;
END $$;
RESET ROLE; SELECT t_as(''); UPDATE app_settings SET value = 'false' WHERE key = 'demo_wallet_topups';

-- ===========================================================================
\echo '70. Waiting list: one contact in, nothing out, limits and deletion'
-- ===========================================================================
SELECT t_as(''); SELECT set_config('request.headers', '{"x-forwarded-for":"41.202.1.1, 10.0.0.1"}', true); SET ROLE anon;
DO $$ DECLARE f text; n int := 0; b jsonb := '{"contact":"6 90 00 11 22","place":"CM","interests":["travel","hack"],"consent":"2026-12","source":"fb"}'; BEGIN
  PERFORM waitlist_join(b); PERFORM waitlist_join(b || '{"contact":"+237690001122","interests":["drive"]}'); PERFORM waitlist_join(b || '{"contact":" Ama@Example.COM ","place":"XX","source":"<script>"}');
  FOREACH f IN ARRAY ARRAY['abc', '0612345678', 'a@b', '=cmd()@x.com,', '+0123456789', ''] LOOP
    BEGIN PERFORM waitlist_join(b || jsonb_build_object('contact', f)); PERFORM t_fail('contact accepted: ' || f); EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'CONTACT' THEN RAISE; END IF; END;
  END LOOP;
  BEGIN PERFORM waitlist_join(b - 'consent'); PERFORM t_fail('kept without consent'); EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'CONSENT' THEN RAISE; END IF; END;
  FOREACH f IN ARRAY ARRAY['SELECT * FROM waitlist', 'SELECT * FROM waitlist_limits', 'DELETE FROM waitlist', 'SELECT admin_waitlist()', 'SELECT waitlist_guard()', 'SELECT waitlist_contact(''a'')'] LOOP
    BEGIN EXECUTE f; PERFORM t_fail('visitor ran ' || f); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;
END $$;
RESET ROLE;
DO $$ BEGIN
  IF (SELECT string_agg(contact || place || array_to_string(interests, '+') || coalesce(source, '-'), ',' ORDER BY id) FROM waitlist) <> '+237690001122CMdrivefb,ama@example.comothertravel-' THEN PERFORM t_fail('list: ' || (SELECT string_agg(waitlist::text, ' ') FROM waitlist)); END IF;
  IF EXISTS (SELECT 1 FROM waitlist_limits WHERE key LIKE '%41.202%') THEN PERFORM t_fail('address stored'); END IF;
END $$;
SELECT t_as(current_setting('t.adm')); SET ROLE authenticated;
DO $$ BEGIN
  IF admin_waitlist() ->> 'total' <> '2' OR admin_waitlist()::text ~ '690001122|ama@' THEN PERFORM t_fail('counts: ' || admin_waitlist()); END IF;
  BEGIN PERFORM count(*) FROM waitlist; PERFORM t_fail('team read contacts in the app'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE; SELECT t_as(''); SET ROLE anon;
SELECT waitlist_leave('00237 690 00 11 22');
RESET ROLE; UPDATE waitlist_limits SET n = 100 WHERE key ~ '^[0-9a-f]{64}$'; UPDATE waitlist SET created_at = now() - interval '13 months';
DO $$ BEGIN
  IF (SELECT count(*) FROM waitlist) <> 1 THEN PERFORM t_fail('contact not deleted'); END IF;
  BEGIN PERFORM waitlist_join('{"contact":"x@y.cm","consent":"2026-12"}'); PERFORM t_fail('no limit'); EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'BUSY' THEN RAISE; END IF; END;
  PERFORM purge_expired_personal_data(); IF EXISTS (SELECT 1 FROM waitlist) THEN PERFORM t_fail('contact kept after 12 months'); END IF;
END $$;
SELECT set_config('request.headers', '', true);

-- ===========================================================================
\echo '71. Paying from Europe: credit closed, one ride for a relative open'
-- ===========================================================================
SELECT t_as('');
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('b9710001-0000-0000-0000-000000000001', 'eu1@t.cm', '{"full_name":"Awa Paris","phone":"+33 6 12 34 56 78"}'),
  ('b9710002-0000-0000-0000-000000000001', 'eu2@t.cm', '{"full_name":"Jo Douala","phone":"+237 690 71 00 02"}'),
  ('b9710003-0000-0000-0000-000000000001', 'eu3@t.cm', '{"full_name":"Lea Texas","phone":"+1 559 555 0100"}');
UPDATE profiles SET phone = v.p, wallet_balance = 20000 FROM (VALUES ('b9710001-0000-0000-0000-000000000001'::uuid, '+33 6 12 34 56 78'), ('b9710002-0000-0000-0000-000000000001', '+237690710002'), ('b9710003-0000-0000-0000-000000000001', '+15595550100')) v(i, p) WHERE id = v.i;
INSERT INTO ride_pay_requests (requester_id, pickup, destination, service_type, amount) VALUES ('b9710002-0000-0000-0000-000000000001', 'Akwa', 'Bonanjo', 'standard', 3000);
SELECT set_config('t.tok', (SELECT token FROM ride_pay_requests WHERE requester_id = 'b9710002-0000-0000-0000-000000000001'), false);
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['+33 6 12 34 56 78', '0033612345678', '33612345678', '+49 151 2345678', '+44 7700 900123', '+351912345678', '+596696123456', '+420601123456'] LOOP IF NOT europe_phone(f) THEN PERFORM t_fail('not European: ' || f); END IF; END LOOP;
  FOREACH f IN ARRAY ARRAY['+237690001122', '690001122', '237690001122', '+15598856386', '+14734401234', '0612345678', '+2250701020304', '+22670123456', ''] LOOP IF europe_phone(f) THEN PERFORM t_fail('European: ' || f); END IF; END LOOP;
  IF europe_phone(NULL) THEN PERFORM t_fail('no number is European'); END IF;
END $$;
SELECT t_as('b9710001-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ DECLARE f text; r jsonb; BEGIN
  IF my_money_limits() ->> 'europe_closed' <> 'true' THEN PERFORM t_fail('screens not told'); END IF;
  FOREACH f IN ARRAY ARRAY['SELECT start_payment(''wallet_topup'', ''card'', ''+33612345678'', 5000)', 'SELECT start_payment(''wallet_topup'', ''mtn'', ''670000000'', 5000)', 'SELECT wallet_topup(5000, ''Card'', ''x'')',
    'SELECT send_wallet_gift(''690710002'', 2000)', 'SELECT prepare_gift(''690710002'', 2000)'] LOOP
    BEGIN EXECUTE f; PERFORM t_fail('credit from Europe: ' || f); EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM NOT LIKE 'EUROPE_CLOSED%' THEN RAISE; END IF; END;
  END LOOP;
  r := pay_ride_request(current_setting('t.tok'), 'payment');
  PERFORM start_payment('gift_topup', 'card', '+33612345678', NULL, NULL, (r ->> 'gift_id')::uuid);
  FOREACH f IN ARRAY ARRAY['SELECT europe_closed()', 'SELECT admin_credit_regions()', 'SELECT admin_set_credit_region(''EU'', false, ''I say so, today'')'] LOOP
    BEGIN EXECUTE f; PERFORM t_fail('customer ran ' || f); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;
END $$;
RESET ROLE; SELECT t_as('b9710002-0000-0000-0000-000000000001'); SELECT set_config('request.headers', '{"cf-ipcountry":"FR"}', false); SET ROLE authenticated;
DO $$ BEGIN
  PERFORM start_payment('wallet_topup', 'mtn', '690710002', 1000); PERFORM send_wallet_gift('690000071', 1000);
  BEGIN PERFORM start_payment('wallet_topup', 'card', '+33612345678', 1000); PERFORM t_fail('European payer'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE; SELECT t_as('b9710003-0000-0000-0000-000000000001'); SELECT set_config('request.headers', '{"cf-ipcountry":"FR"}', false); SET ROLE authenticated;
DO $$ BEGIN
  IF my_money_limits() ->> 'europe_closed' <> 'true' THEN PERFORM t_fail('connected from France'); END IF;
  PERFORM set_config('request.headers', '{"cf-ipcountry":"FR","x-mbx-country":"US"}', true);
  BEGIN PERFORM start_payment('wallet_topup', 'card', '+15595550100', 1000); PERFORM t_fail('credit from the US'); EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM NOT LIKE 'EUROPE_CLOSED%' THEN RAISE; END IF; END;
END $$;
RESET ROLE; SELECT set_config('request.headers', '', false); SELECT t_as(current_setting('t.adm')); SET ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM admin_set_credit_region('EU', false, 'ok'); PERFORM t_fail('opened without a legal answer'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'REFERENCE%' THEN RAISE; END IF; END;
  PERFORM admin_set_credit_region('EU', false, 'ACPR letter, 1 March 2027');
END $$;
RESET ROLE; SELECT t_as('b9710001-0000-0000-0000-000000000001'); SET ROLE authenticated;
SELECT prepare_gift('690710002', 2000);
RESET ROLE; SELECT t_as(current_setting('t.adm')); SET ROLE authenticated; SELECT admin_set_credit_region('EU', true);
RESET ROLE; SELECT t_as('');

-- ===========================================================================
\echo '72. Backend review: no lost or double payment, trips only move forward, paid extra hours, seats given back'
-- ===========================================================================
SELECT t_as('');
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('b9720001-0000-0000-0000-000000000001', 'br1@t.cm', '{"full_name":"Ama Passager","phone":"690720001"}'),
  ('b9720002-0000-0000-0000-000000000001', 'br2@t.cm', '{"full_name":"Ben Payeur","phone":"690720002"}'),
  ('b9720003-0000-0000-0000-000000000001', 'br3@t.cm', '{"full_name":"Cle Payeuse","phone":"690720003"}'),
  ('b9720004-0000-0000-0000-000000000001', 'br4@t.cm', '{"full_name":"Dan Chauffeur","phone":"690720004","role":"driver"}');
UPDATE profiles SET provider_status = 'active', vehicle_type = 'Car', wallet_balance = 0 WHERE id = 'b9720004-0000-0000-0000-000000000001';
UPDATE app_settings SET value = 'false'::jsonb WHERE key = 'demo_wallet_topups';
CREATE FUNCTION t_bal(u text, n int, m text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$ DECLARE b int := (SELECT wallet_balance FROM profiles WHERE id = u::uuid); BEGIN IF b <> n THEN PERFORM t_fail(m || ': ' || b || ' instead of ' || n); END IF; END $$;
CREATE FUNCTION t_ride(m text, st text, f int DEFAULT 2000, ps text DEFAULT 'pending', d uuid DEFAULT NULL) RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO ride_requests (user_id, pickup, destination, service_type, vehicle_type, fare, payment_method, payment_status, status, driver_id)
  VALUES ('b9720001-0000-0000-0000-000000000001', 'Akwa', 'Bali', 'standard', 'Car', f, m, ps, st, d) RETURNING id $$;
-- Two confirmed payments, then a cancellation: everything comes back. An operator that says no, then yes.
DO $$ DECLARE r uuid; a text; b text; u text := 'b9720001-0000-0000-0000-000000000001'; BEGIN
  r := t_ride('MTN MoMo', 'searching'); PERFORM t_as(u);
  a := start_payment('ride', 'mtn', '690720001', NULL, r) ->> 'reference'; b := start_payment('ride', 'mtn', '690720001', NULL, r) ->> 'reference';
  PERFORM t_as(''); PERFORM settle_payment(a, true, 2000); PERFORM settle_payment(b, true, 2000); PERFORM t_bal(u, 2000, 'second payment not kept');
  UPDATE ride_requests SET status = 'cancelled' WHERE id = r; PERFORM t_bal(u, 4000, 'cancelled after two payments');
  UPDATE ride_requests SET payment_status = 'paid' WHERE id = r; PERFORM t_bal(u, 4000, 'refunded twice');
  PERFORM t_as(u); a := start_payment('wallet_topup', 'mtn', '690720001', 1500) ->> 'reference'; b := start_payment('wallet_topup', 'mtn', '690720001', 700) ->> 'reference';
  PERFORM t_as(''); PERFORM settle_payment(a, false, NULL, 'TIMEOUT'); PERFORM settle_payment(a, true, 1500); PERFORM settle_payment(a, true, 1500);
  PERFORM settle_payment(b, true, 100); PERFORM settle_payment(b, true, 700); PERFORM t_bal(u, 5500, 'no then yes, or wrong amount');
END $$;
-- One link, two relatives.
INSERT INTO ride_pay_requests (requester_id, pickup, destination, service_type, amount) VALUES ('b9720001-0000-0000-0000-000000000001', 'Akwa', 'Bali', 'standard', 2500);
DO $$ DECLARE tk text := (SELECT token FROM ride_pay_requests WHERE requester_id = 'b9720001-0000-0000-0000-000000000001'); g uuid; a text; b text; BEGIN
  PERFORM t_as('b9720002-0000-0000-0000-000000000001'); g := (pay_ride_request(tk, 'payment') ->> 'gift_id')::uuid; a := start_payment('gift_topup', 'card', '+15595550100', NULL, NULL, g) ->> 'reference';
  PERFORM t_as('b9720003-0000-0000-0000-000000000001');
  BEGIN PERFORM pay_ride_request(tk, 'payment'); PERFORM t_fail('two people paying at once'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'BEING_PAID%' THEN RAISE; END IF; END;
  UPDATE wallet_gifts SET created_at = now() - interval '20 minutes' WHERE id = g;
  g := (pay_ride_request(tk, 'payment') ->> 'gift_id')::uuid; b := start_payment('gift_topup', 'card', '+15595550101', NULL, NULL, g) ->> 'reference';
  PERFORM t_as(''); PERFORM settle_payment(a, true, 2500);
  IF (SELECT status || payer_id FROM ride_pay_requests WHERE token = tk) <> 'paidb9720002-0000-0000-0000-000000000001' THEN PERFORM t_fail('first payer not recorded'); END IF;
  PERFORM settle_payment(b, true, 2500);
  PERFORM t_bal('b9720001-0000-0000-0000-000000000001', 8000, 'paid twice by relatives'); PERFORM t_bal('b9720003-0000-0000-0000-000000000001', 2500, 'second payer not refunded');
END $$;
-- Trips: what each side may do.
SELECT set_config('t.a', t_ride('Cash', 'in_progress', 2000, 'pay_on_arrival', 'b9720004-0000-0000-0000-000000000001')::text, false), set_config('t.b', t_ride('Cash', 'cancelled', 2000, 'pay_on_arrival')::text, false), set_config('t.c', t_ride('Cash', 'searching', 2000, 'pay_on_arrival')::text, false);
SELECT t_as('b9720001-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ DECLARE f text; n int; BEGIN
  FOREACH f IN ARRAY ARRAY['UPDATE ride_requests SET status = ''cancelled'' WHERE id = ' || quote_literal(current_setting('t.a')), 'UPDATE ride_requests SET status = ''searching'' WHERE id = ' || quote_literal(current_setting('t.b')),
    'UPDATE ride_requests SET destination = ''Yaoundé'' WHERE id = ' || quote_literal(current_setting('t.c')), 'UPDATE ride_requests SET approved_hours = 12 WHERE id = ' || quote_literal(current_setting('t.a')), 'UPDATE ride_requests SET scheduled_time = now() WHERE id = ' || quote_literal(current_setting('t.c'))] LOOP
    BEGIN EXECUTE f; PERFORM t_fail('passenger did: ' || f); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;
  BEGIN DELETE FROM ride_requests WHERE id = current_setting('t.c')::uuid; GET DIAGNOSTICS n = ROW_COUNT; EXCEPTION WHEN insufficient_privilege THEN NULL; END; IF n > 0 THEN PERFORM t_fail('trip erased'); END IF;
  UPDATE ride_requests SET pickup_lat = 4.05, pickup_lng = 9.70, destination_lat = 4.03, destination_lng = 9.69, luggage_count = 1 WHERE id = current_setting('t.c')::uuid;
  BEGIN UPDATE ride_requests SET destination_lat = 3.8 WHERE id = current_setting('t.c')::uuid; PERFORM t_fail('point moved after booking'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  UPDATE ride_requests SET status = 'cancelled' WHERE id = current_setting('t.c')::uuid;
END $$;
RESET ROLE; SELECT t_as('b9720004-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ BEGIN
  UPDATE ride_requests SET status = 'completed' WHERE id = current_setting('t.a')::uuid;
  BEGIN UPDATE ride_requests SET status = 'accepted' WHERE id = current_setting('t.a')::uuid; PERFORM t_fail('completed trip reopened'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN UPDATE ride_requests SET destination = 'X' WHERE id = current_setting('t.a')::uuid; PERFORM t_fail('driver moved the destination'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM confirm_cash_payment(current_setting('t.a')::uuid);
END $$;
RESET ROLE;
-- Mobile money that never came: next booking waits, then the driver takes the cash.
SELECT t_as(''); SELECT set_config('t.m', t_ride('MTN MoMo', 'completed', 2000, 'pending', 'b9720004-0000-0000-0000-000000000001')::text, false), set_config('t.k', t_ride('Cash', 'completed', 2000, 'pay_on_arrival', 'b9720004-0000-0000-0000-000000000001')::text, false);
SELECT t_as('b9720001-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ BEGIN
  IF my_unpaid_ride() IS DISTINCT FROM current_setting('t.m')::uuid THEN PERFORM t_fail('unpaid trip not found'); END IF;
  BEGIN INSERT INTO ride_requests (pickup, destination, service_type, vehicle_type, fare, payment_method) VALUES ('A', 'B', 'standard', 'Car', 2000, 'Cash'); PERFORM t_fail('booked with an unpaid trip'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'UNPAID_RIDE%' THEN RAISE; END IF; END;
  BEGIN PERFORM wallet_pay(2000, NULL, current_setting('t.k')::uuid); PERFORM t_fail('cash trip charged again'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'RIDE_NOT_PAYABLE%' THEN RAISE; END IF; END;
  BEGIN PERFORM take_cash_instead(current_setting('t.m')::uuid); PERFORM t_fail('passenger said cash'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE; SELECT t_as('b9720004-0000-0000-0000-000000000001'); SET ROLE authenticated;
SELECT take_cash_instead(current_setting('t.m')::uuid);
RESET ROLE; SELECT t_as('b9720001-0000-0000-0000-000000000001'); SET ROLE authenticated;
-- By the hour: our price, extra hours paid from the wallet.
RESET ROLE; SELECT set_config('t.car', hourly_rate_car::text, false) FROM countries WHERE code = 'CM'; UPDATE countries SET hourly_rate_car = 7000 WHERE code = 'CM'; SELECT t_as('b9720001-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ DECLARE r uuid; f int; BEGIN
  IF my_unpaid_ride() IS NOT NULL THEN PERFORM t_fail('still unpaid after the cash'); END IF;
  INSERT INTO ride_requests (pickup, destination, service_type, vehicle_type, fare, payment_method, booking_mode, requested_hours, approved_hours, hourly_rate) VALUES ('A', 'B', 'private_driver_city', 'Car', 1, 'MboaExpress Wallet', 'hourly', 1, 1, 1) RETURNING id, fare INTO r, f;
  IF f <> 7000 THEN PERFORM t_fail('hourly price chosen by the phone: ' || f); END IF;
  PERFORM wallet_pay(7000, NULL, r); PERFORM set_config('t.h', r::text, false);
END $$;
RESET ROLE; SELECT t_as(''); UPDATE ride_requests SET driver_id = 'b9720004-0000-0000-0000-000000000001', status = 'accepted' WHERE id = current_setting('t.h')::uuid;
SELECT t_as('b9720001-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM request_extension(current_setting('t.h')::uuid, 1); PERFORM t_fail('extra hour without money'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'BALANCE%' THEN RAISE; END IF; END;
  BEGIN INSERT INTO hourly_booking_extensions (ride_id, customer_id, driver_id, requested_hours) VALUES (current_setting('t.h')::uuid, auth.uid(), 'b9720004-0000-0000-0000-000000000001', 1); PERFORM t_fail('extension written directly'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE; UPDATE profiles SET wallet_balance = 10000 WHERE id = 'b9720001-0000-0000-0000-000000000001'; SET ROLE authenticated;
SELECT request_extension(current_setting('t.h')::uuid, 1);
RESET ROLE; SELECT t_as('b9720004-0000-0000-0000-000000000001'); SET ROLE authenticated;
SELECT answer_extension((SELECT id FROM hourly_booking_extensions WHERE ride_id = current_setting('t.h')::uuid), true);
RESET ROLE; SELECT t_as('');
DO $$ BEGIN
  UPDATE countries SET hourly_rate_car = current_setting('t.car')::int WHERE code = 'CM';
  PERFORM t_bal('b9720001-0000-0000-0000-000000000001', 3000, 'extra hour not charged');
  IF (SELECT approved_hours || '/' || fare FROM ride_requests WHERE id = current_setting('t.h')::uuid) <> '2/14000' THEN PERFORM t_fail('extra hour not added'); END IF;
  UPDATE ride_requests SET created_at = now() - interval '13 hours' WHERE id = current_setting('t.h')::uuid; PERFORM resilience_sweep();
  PERFORM t_bal('b9720001-0000-0000-0000-000000000001', 17000, 'trip never started not refunded in full');
END $$;
-- Shared seats.
INSERT INTO corides (id, owner_id, pickup, destination, departure_time, total_seats, available_seats, price_per_seat) VALUES ('b9720c01-0000-0000-0000-000000000001', 'b9720004-0000-0000-0000-000000000001', 'Douala', 'Buea', now() + interval '1 day', 3, 3, 2000);
SELECT t_as('b9720001-0000-0000-0000-000000000001'); SET ROLE authenticated;
INSERT INTO coride_bookings (coride_id, passenger_id, seats_booked) VALUES ('b9720c01-0000-0000-0000-000000000001', auth.uid(), 3);
DO $$ DECLARE n int; BEGIN
  BEGIN UPDATE coride_bookings SET seats_booked = 1; GET DIAGNOSTICS n = ROW_COUNT; EXCEPTION WHEN insufficient_privilege THEN NULL; END; IF n > 0 THEN PERFORM t_fail('seats changed directly'); END IF;
  PERFORM cancel_coride_seat((SELECT id FROM coride_bookings WHERE passenger_id = auth.uid())); PERFORM cancel_coride_seat((SELECT id FROM coride_bookings WHERE passenger_id = auth.uid()));
  IF (SELECT available_seats || status FROM corides WHERE id = 'b9720c01-0000-0000-0000-000000000001') <> '3open' THEN PERFORM t_fail('seats not given back'); END IF;
  INSERT INTO coride_bookings (coride_id, passenger_id, seats_booked) VALUES ('b9720c01-0000-0000-0000-000000000001', auth.uid(), 1);
END $$;
RESET ROLE; SELECT t_as('b9720002-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM coride_bookings WHERE coride_id = 'b9720c01-0000-0000-0000-000000000001') THEN PERFORM t_fail('a stranger sees who travels'); END IF; END $$;
RESET ROLE; SELECT t_as('b9720004-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ BEGIN
  BEGIN UPDATE corides SET price_per_seat = 9000 WHERE id = 'b9720c01-0000-0000-0000-000000000001'; PERFORM t_fail('price changed after booking'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'BOOKED%' THEN RAISE; END IF; END;
  UPDATE corides SET status = 'cancelled' WHERE id = 'b9720c01-0000-0000-0000-000000000001';
  IF EXISTS (SELECT 1 FROM coride_bookings WHERE coride_id = 'b9720c01-0000-0000-0000-000000000001' AND status = 'confirmed') THEN PERFORM t_fail('seats kept on a cancelled co-ride'); END IF;
  BEGIN PERFORM payments_take(5); PERFORM t_fail('driver read payments'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE; SELECT t_as('');
DO $$ BEGIN
  BEGIN UPDATE profiles SET wallet_balance = -1 WHERE id = 'b9720001-0000-0000-0000-000000000001'; PERFORM t_fail('balance below zero'); EXCEPTION WHEN check_violation THEN NULL; END;
  IF EXISTS (SELECT 1 FROM information_schema.role_table_grants WHERE grantee = 'anon' AND table_schema = 'public' AND privilege_type IN ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')) THEN PERFORM t_fail('visitors can write'); END IF;
END $$;
DROP FUNCTION t_bal(text, int, text); DROP FUNCTION t_ride(text, text, int, text, uuid);

\echo '73. City fares: moto and shared seat cheaper than the car, small deliveries priced by us, shared ride closed'
RESET ROLE;
UPDATE service_config c SET base_fare = r.base_fare, per_km_rate = r.per_km_rate, per_minute_rate = r.per_minute_rate, min_fare = r.min_fare, commission_rate = r.commission_rate FROM t_real_services r WHERE r.id = c.id;
UPDATE app_settings a SET value = r.value FROM t_real_settings r WHERE r.key = a.key;
UPDATE country_services c SET status = r.status FROM t_real_open r WHERE r.country_code = c.country_code AND r.service = c.service;
DO $$ DECLARE km numeric; m int; s int; c int; BEGIN
  FOREACH km IN ARRAY ARRAY[0.5, 1, 2, 3.5, 5, 9, 13] LOOP
    m := service_fare('moto', km, ceil(km / 22 * 60)); s := service_fare('coride', km, ceil(km / 22 * 60)); c := service_fare('standard', km, ceil(km / 22 * 60));
    IF NOT (m < c AND s < c) THEN PERFORM t_fail('wrong order at ' || km || ' km: ' || m || '/' || s || '/' || c); END IF;
    IF m % 50 + s % 50 + c % 50 <> 0 THEN PERFORM t_fail('not rounded to 50'); END IF;
  END LOOP;
  IF (SELECT total FROM busy_fare(service_fare('standard', 20, 55), 'CM', 'standard', false, '2027-01-10 12:00+01', false, 20)) <> 3000 THEN PERFORM t_fail('above the official day price'); END IF;
  IF service_open('coride', 'CM') THEN PERFORM t_fail('shared ride open before the answer'); END IF;
  IF (SELECT min(commission_rate) || '/' || max(commission_rate) FROM service_config WHERE service_type IN ('moto', 'standard')) <> '10/10' THEN PERFORM t_fail('commission is not 10%'); END IF;
END $$;
SELECT t_as('00000000-0000-0000-0000-000000000001');
SET ROLE authenticated;
DO $$ DECLARE p int := (delivery_price(4.05, 9.696, 4.089, 9.742) ->> 'total')::int; f int; BEGIN
  IF p <> 1450 THEN PERFORM t_fail('delivery price ' || p); END IF;
  INSERT INTO ride_requests (pickup, destination, vehicle_type, service_type, fare, user_id, delivery_vehicle, payment_method, pickup_lat, pickup_lng, destination_lat, destination_lng)
  VALUES ('Akwa', 'Bonamoussadi', 'Moto', 'delivery', 1, auth.uid(), 'moto', 'Cash', 4.05, 9.696, 4.089, 9.742) RETURNING fare INTO f;
  IF f <> p THEN PERFORM t_fail('phone chose the delivery price: ' || f); END IF;
  INSERT INTO ride_requests (pickup, destination, vehicle_type, service_type, fare, user_id, payment_method, pickup_lat, pickup_lng, destination_lat, destination_lng)
  VALUES ('Akwa', 'Bonamoussadi', 'Car', 'standard', 700, auth.uid(), 'Cash', 4.05, 9.696, 4.089, 9.742) RETURNING fare INTO f;
  IF f < 2000 THEN PERFORM t_fail('long car ride at the minimum price: ' || f); END IF;
  UPDATE ride_requests SET price_rates = '{"base": 1}' WHERE user_id = auth.uid() AND service_type = 'delivery';
  IF EXISTS (SELECT 1 FROM ride_requests WHERE user_id = auth.uid() AND price_rates ->> 'base' = '1') THEN PERFORM t_fail('price record changed'); END IF;
  BEGIN PERFORM delivery_price(4.05, 9.696, 3.848, 11.502); PERFORM t_fail('small delivery to another city'); EXCEPTION WHEN raise_exception THEN NULL; END;
END $$;
RESET ROLE;
-- The prices change while a ride is under way: the receipt keeps those of the booking and adds up.
DO $$ DECLARE rid uuid; d uuid := (SELECT id FROM profiles WHERE role = 'driver' LIMIT 1); t trip_receipts; BEGIN
  SELECT id INTO rid FROM ride_requests WHERE service_type = 'standard' AND price_rates ->> 'km' = '130' AND destination = 'Bonamoussadi' ORDER BY created_at DESC LIMIT 1;
  UPDATE service_config SET base_fare = 9000, per_km_rate = 999 WHERE service_type = 'standard';
  SET LOCAL session_replication_role = replica;
  UPDATE ride_requests SET status = 'completed', driver_id = d, user_id = (SELECT id FROM auth.users WHERE id <> d LIMIT 1), completed_at = now() WHERE id = rid;
  INSERT INTO driver_earnings (ride_id, driver_id, amount, tax_withheld) SELECT id, d, fare - round(fare * 0.1) - round(fare * 0.01), round(fare * 0.01) FROM ride_requests WHERE id = rid;
  SET LOCAL session_replication_role = origin;
  PERFORM build_trip_receipt(rid); SELECT * INTO t FROM trip_receipts WHERE ride_id = rid;
  IF t.base_fare <> 300 OR t.per_km_rate <> 130 OR t.per_minute_rate <> 25 THEN PERFORM t_fail('receipt with other prices: ' || t.base_fare || '/' || t.per_km_rate); END IF;
  IF t.base_fare + t.distance_amount + t.time_amount + t.minimum_topup + t.adjustment <> t.fare OR t.adjustment NOT BETWEEN 0 AND 49 THEN PERFORM t_fail('receipt does not add up: ' || t.adjustment); END IF;
  IF t.commission_pct NOT BETWEEN 9.9 AND 10.1 OR t.driver_earning + t.commission + t.tax_withheld <> t.fare THEN PERFORM t_fail('commission or tax wrong on the receipt'); END IF;
  UPDATE service_config c SET base_fare = r.base_fare, per_km_rate = r.per_km_rate FROM t_real_services r WHERE r.id = c.id;
END $$;

\echo '74. Discount codes: lower price, driver paid in full, one use; districts closed to motos'
DO $$ BEGIN
  INSERT INTO auth.users (id, email) VALUES ('b7400000-0000-4000-8000-000000000001', 'p1@t74'), ('b7400000-0000-4000-8000-000000000002', 'p2@t74'), ('b7400000-0000-4000-8000-000000000003', 'd@t74');
  INSERT INTO profiles (id, full_name, role) VALUES ('b7400000-0000-4000-8000-000000000001', 'P One', 'customer'), ('b7400000-0000-4000-8000-000000000002', 'P Two', 'customer'), ('b7400000-0000-4000-8000-000000000003', 'D Three', 'driver')
    ON CONFLICT (id) DO UPDATE SET role = excluded.role;
  SET LOCAL session_replication_role = replica;
  UPDATE profiles SET wallet_balance = 5000 WHERE id::text LIKE 'b7400000%'; UPDATE profiles SET country_code = 'CM' WHERE id::text LIKE 'b7400000%';
  SET LOCAL session_replication_role = origin;
  INSERT INTO promotions (code, title, discount_type, discount_value, max_redemptions, is_active, valid_from, first_trip_only) VALUES ('T74', 'First', 'fixed', 500, 2, true, now() - interval '1 hour', true);
END $$;
SELECT t_as('b7400000-0000-4000-8000-000000000001'); SET ROLE authenticated;
DO $$ DECLARE q record; r ride_requests; rid uuid; q2 uuid; BEGIN
  SELECT * INTO q FROM quote_trip('CM', 4.09, 9.74, 4.045, 9.733, 1) WHERE service_type = 'standard';
  BEGIN PERFORM apply_promo(q.quote_id, 'NOPE'); PERFORM t_fail('unknown code accepted'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'PROMO_UNKNOWN%' THEN RAISE; END IF; END;
  IF (apply_promo(q.quote_id, ' t74 ') ->> 'total')::int <> q.total - 500 THEN PERFORM t_fail('discount not applied'); END IF;
  BEGIN UPDATE ride_quotes SET promo_amount = 9999 WHERE id = q.quote_id; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  rid := book_ride_from_quote(q.quote_id, 'Bonamoussadi', 'Ndokoti', 'MboaExpress Wallet');
  SELECT * INTO r FROM ride_requests WHERE id = rid;
  IF r.fare <> q.total - 500 OR r.promo_amount <> 500 THEN PERFORM t_fail('ride price ' || r.fare || ' promo ' || r.promo_amount); END IF;
  IF (SELECT wallet_balance FROM profiles WHERE id = auth.uid()) <> 5000 - r.fare THEN PERFORM t_fail('wallet charged the full price'); END IF;
  BEGIN UPDATE ride_requests SET promo_amount = 0 WHERE id = rid; PERFORM t_fail('discount changed'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  -- Same code again: no. Cancelled: the code and the money come back.
  SELECT quote_id INTO q2 FROM quote_trip('CM', 4.09, 9.74, 4.045, 9.733, 1) WHERE service_type = 'standard';
  BEGIN PERFORM apply_promo(q2, 'T74'); PERFORM t_fail('code used twice'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'PROMO_USED%' THEN RAISE; END IF; END;
  PERFORM cancel_ride(rid, 'test');
  IF (SELECT wallet_balance FROM profiles WHERE id = auth.uid()) <> 5000 THEN PERFORM t_fail('refund wrong'); END IF;
  IF (SELECT redemptions_count FROM promotions WHERE code = 'T74') <> 0 THEN PERFORM t_fail('code not given back'); END IF;
  PERFORM apply_promo(q2, 'T74'); rid := book_ride_from_quote(q2, 'Bonamoussadi', 'Ndokoti', 'Cash');
  PERFORM set_config('t.r74', rid::text, false);
  INSERT INTO ride_requests (pickup, destination, vehicle_type, service_type, fare, user_id, promo_amount, payment_method) VALUES ('A', 'B', 'Car', 'private_driver_city', 9000, auth.uid(), 5000, 'Cash') RETURNING * INTO r;
  IF r.promo_amount <> 0 THEN PERFORM t_fail('phone gave itself a discount'); END IF;
  BEGIN INSERT INTO promotion_uses (ride_id, promotion_id, user_id, amount) SELECT r.id, id, auth.uid(), 500 FROM promotions WHERE code = 'T74'; PERFORM t_fail('use written by the phone'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE;
DO $$ DECLARE rid uuid := current_setting('t.r74')::uuid; r ride_requests; e driver_earnings; t trip_receipts; g int; w int; BEGIN
  SET LOCAL session_replication_role = replica;
  UPDATE ride_requests SET driver_id = 'b7400000-0000-4000-8000-000000000003', status = 'in_progress', started_at = now() - interval '20 minutes' WHERE id = rid;
  SET LOCAL session_replication_role = origin;
  UPDATE ride_requests SET status = 'completed', completed_by = 'admin' WHERE id = rid;
  UPDATE ride_requests SET payment_method = 'Cash', payment_status = 'paid' WHERE id = rid;
  SELECT * INTO r FROM ride_requests WHERE id = rid; g := r.fare + 500;
  SELECT * INTO e FROM driver_earnings WHERE ride_id = rid; SELECT * INTO t FROM trip_receipts WHERE ride_id = rid;
  IF e.amount + e.tax_withheld <> round(g * 0.9) THEN PERFORM t_fail('driver not paid on the full fare: ' || e.amount || ' tax ' || e.tax_withheld || ' of ' || g); END IF;
  w := (SELECT wallet_balance FROM profiles WHERE id = 'b7400000-0000-4000-8000-000000000003');
  IF w <> 5000 + 500 - e.tax_withheld THEN PERFORM t_fail('discount not paid to the driver once: ' || w); END IF;
  IF t.fare <> g OR t.promo_amount <> 500 OR t.commission_pct NOT BETWEEN 9.5 AND 10.5 THEN PERFORM t_fail('receipt: ' || t.fare || '/' || t.promo_amount || '/' || t.commission_pct); END IF;
END $$;
SELECT t_as('b7400000-0000-4000-8000-000000000003'); SET ROLE authenticated;
DO $$ DECLARE f jsonb := driver_finances(current_date - 1, current_date + 1); BEGIN
  IF (f ->> 'cash_fares')::int + (f ->> 'digital_fares')::int <> (f ->> 'gross_fares')::int OR (f ->> 'digital_fares')::int <> 500 THEN PERFORM t_fail('finance page: ' || f); END IF;
END $$;
SELECT t_as('b7400000-0000-4000-8000-000000000001');
DO $$ DECLARE q uuid; BEGIN
  SELECT quote_id INTO q FROM quote_trip('CM', 4.09, 9.74, 4.045, 9.733, 1) WHERE service_type = 'standard';
  BEGIN PERFORM apply_promo(q, 'T74'); PERFORM t_fail('second trip with a first-trip code'); EXCEPTION WHEN raise_exception THEN NULL; END;
END $$;
RESET ROLE;
UPDATE moto_zones SET is_active = true;
DO $$ BEGIN
  IF moto_closed(4.0429, 9.6895, '2027-01-11 12:00+01') IS DISTINCT FROM 'Bonanjo' THEN PERFORM t_fail('Bonanjo open at noon'); END IF;
  IF moto_closed(4.03, 9.695, '2027-01-11 12:00+01') IS NOT NULL OR moto_closed(4.03, 9.695, '2027-01-11 17:40+01') IS NULL
     OR moto_closed(4.03, 9.695, '2027-01-11 23:00+01') IS NULL OR moto_closed(4.03, 9.695, '2027-01-11 05:50+01') IS NULL OR moto_closed(4.03, 9.695, '2027-01-11 06:05+01') IS NOT NULL THEN PERFORM t_fail('Bonapriso hours'); END IF;
  IF moto_closed(4.0511, 9.7043, '2027-01-11 23:00+01') IS NOT NULL OR moto_closed(4.09, 9.74) IS NOT NULL OR moto_closed(4.078, 9.755) IS NOT NULL THEN PERFORM t_fail('open district closed'); END IF;
END $$;
SELECT t_as('b7400000-0000-4000-8000-000000000002'); SET ROLE authenticated;
DO $$ DECLARE n int; BEGIN
  SELECT count(*) INTO n FROM quote_trip('CM', 4.09, 9.74, 4.0429, 9.6895, 1) WHERE service_type = 'moto'; IF n <> 0 THEN PERFORM t_fail('moto offered to Bonanjo'); END IF;
  SELECT count(*) INTO n FROM ride_quotes WHERE service_type = 'moto' AND user_id = auth.uid(); IF n <> 0 THEN PERFORM t_fail('hidden moto price left'); END IF;
  SELECT count(*) INTO n FROM quote_trip('CM', 4.09, 9.74, 4.0429, 9.6895, 1) WHERE service_type = 'standard'; IF n <> 1 THEN PERFORM t_fail('no car to Bonanjo'); END IF;
  BEGIN PERFORM delivery_price(4.09, 9.74, 4.0429, 9.6895, 'moto'); PERFORM t_fail('moto delivery to Bonanjo'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'MOTO_ZONE%' THEN RAISE; END IF; END;
  PERFORM delivery_price(4.09, 9.74, 4.0429, 9.6895, 'car');
  BEGIN INSERT INTO ride_requests (pickup, destination, vehicle_type, service_type, fare, user_id, payment_method, pickup_lat, pickup_lng, destination_lat, destination_lng)
    VALUES ('Bonamoussadi', 'Bonanjo', 'Moto', 'moto', 2000, auth.uid(), 'Cash', 4.09, 9.74, 4.0429, 9.6895); PERFORM t_fail('moto booked into Bonanjo'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'MOTO_ZONE%' THEN RAISE; END IF; END;
  UPDATE moto_zones SET is_active = false; GET DIAGNOSTICS n = ROW_COUNT; IF n > 0 THEN PERFORM t_fail('passenger opened a district'); END IF;
END $$;
RESET ROLE;

\echo '75. Commission on cash trips, and drivers whose trips are cancelled too often'
UPDATE app_settings SET value = value || '{"enabled": true}' WHERE key = 'cash_commission';
UPDATE moto_zones SET is_active = false;
CREATE FUNCTION t_ride(p_user uuid, p_driver uuid, p_fare int, p_status text, p_method text DEFAULT 'Cash') RETURNS uuid LANGUAGE plpgsql AS $$ DECLARE i uuid; BEGIN
  SET LOCAL session_replication_role = replica;
  INSERT INTO ride_requests (pickup, destination, vehicle_type, service_type, fare, user_id, driver_id, status, payment_method, payment_status, pickup_lat, pickup_lng, destination_lat, destination_lng, started_at, arrived_at)
  VALUES ('Bonamoussadi', 'Ndokoti', 'Car', 'standard', p_fare, p_user, p_driver, p_status, p_method, CASE WHEN p_method = 'Cash' THEN 'pay_on_arrival' ELSE 'paid' END, 4.09, 9.74, 4.045, 9.733, now() - interval '20 minutes', now() - interval '25 minutes') RETURNING id INTO i;
  SET LOCAL session_replication_role = origin; RETURN i; END $$;
DO $$ DECLARE d uuid := 'b7400000-0000-4000-8000-000000000003'; u uuid := 'b7400000-0000-4000-8000-000000000002'; r uuid; i int; BEGIN
  SET LOCAL session_replication_role = replica;
  UPDATE profiles SET wallet_balance = 0, provider_status = 'approved', vehicle_type = 'Car', phone = '+237690111222' WHERE id = d; DELETE FROM driver_tax WHERE driver_id = d;
  SET LOCAL session_replication_role = origin;
  r := t_ride(u, d, 1500, 'in_progress'); UPDATE ride_requests SET status = 'completed' WHERE id = r;
  IF driver_owes(d) <> 165 THEN PERFORM t_fail('1,500 in cash should cost 165: ' || driver_owes(d)); END IF;
  UPDATE ride_requests SET payment_status = 'paid' WHERE id = r; UPDATE ride_requests SET payment_method = 'Cash' WHERE id = r;
  IF driver_owes(d) <> 165 THEN PERFORM t_fail('commission counted twice'); END IF;
  -- Part of the money arrives: tax first, then the commission, never below zero.
  UPDATE profiles SET wallet_balance = 100 WHERE id = d;
  IF driver_owes(d) <> 65 OR (SELECT wallet_balance FROM profiles WHERE id = d) <> 0 THEN PERFORM t_fail('not collected on a credit: ' || driver_owes(d)); END IF;
  -- A trip paid in the app pays the debt.
  r := t_ride(u, d, 1000, 'in_progress', 'MboaExpress Wallet'); UPDATE ride_requests SET status = 'completed' WHERE id = r;
  IF driver_owes(d) <> 0 OR (SELECT wallet_balance FROM profiles WHERE id = d) <> 890 - 65 THEN PERFORM t_fail('app trip did not pay the debt: ' || (SELECT wallet_balance FROM profiles WHERE id = d)); END IF;
  IF NOT EXISTS (SELECT 1 FROM wallet_transactions WHERE user_id = d AND method = 'Commission') THEN PERFORM t_fail('no wallet line for the commission'); END IF;
  UPDATE profiles SET wallet_balance = 0 WHERE id = d;
  FOR i IN 1..13 LOOP r := t_ride(u, d, 1500, 'in_progress'); UPDATE ride_requests SET status = 'completed' WHERE id = r; END LOOP;
  IF driver_owes(d) <> 13 * 165 OR NOT cash_blocked(d) THEN PERFORM t_fail('not paused at the limit: ' || driver_owes(d)); END IF;
  r := t_ride(u, NULL, 1500, 'searching'); IF job_driver_ok('ride', r, d) THEN PERFORM t_fail('cash trip still offered'); END IF;
  PERFORM set_config('t.cash', r::text, false);
  r := t_ride(u, NULL, 1500, 'searching', 'MboaExpress Wallet'); IF NOT job_driver_ok('ride', r, d) THEN PERFORM t_fail('paid trip refused to an indebted driver'); END IF;
END $$;
SELECT t_as('b7400000-0000-4000-8000-000000000003'); SET ROLE authenticated;
DO $$ DECLARE s jsonb := my_cash_status(); n int; BEGIN
  IF NOT (s ->> 'blocked')::boolean OR (s ->> 'limit')::int <> 2000 THEN PERFORM t_fail('status: ' || s); END IF;
  BEGIN PERFORM accept_ride(current_setting('t.cash')::uuid); PERFORM t_fail('cash trip accepted over the limit'); EXCEPTION WHEN raise_exception OR insufficient_privilege THEN IF SQLERRM NOT LIKE 'CASH_PAUSED%' AND SQLERRM NOT LIKE 'PAPERS%' THEN RAISE; END IF; END;
  BEGIN UPDATE cash_dues SET collected = amount; PERFORM t_fail('driver cleared the debt'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM admin_forgive_cash(auth.uid(), 'please'); PERFORM t_fail('driver forgave himself'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM admin_driver_watch(); PERFORM t_fail('driver read the watch list'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM count(*) FROM driver_drops; PERFORM t_fail('driver read the records'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE; SELECT t_as('');
DO $$ DECLARE d uuid := 'b7400000-0000-4000-8000-000000000003'; u uuid := 'b7400000-0000-4000-8000-000000000002'; r uuid; i int; s jsonb; BEGIN
  UPDATE profiles SET wallet_balance = 5000 WHERE id = d;
  IF cash_blocked(d) OR driver_owes(d) <> 0 OR (SELECT wallet_balance FROM profiles WHERE id = d) <> 5000 - 13 * 165 THEN PERFORM t_fail('top-up did not reopen cash trips'); END IF;
  -- Cancelled trips: 15 done so far in this group.
  s := driver_watch_stats(d); IF s ->> 'level' <> 'ok' THEN PERFORM t_fail('flagged without reason: ' || s); END IF;
  FOR i IN 1..5 LOOP r := t_ride(u, d, 1500, 'arrived'); PERFORM t_as(u::text); UPDATE ride_requests SET status = 'cancelled', cancellation_reason = 'customer_cancelled' WHERE id = r; END LOOP;
  r := t_ride(u, d, 1500, 'arrived'); PERFORM t_as(d::text); UPDATE ride_requests SET status = 'cancelled', cancellation_reason = 'Passenger did not come' WHERE id = r;
  s := driver_watch_stats(d); IF (s ->> 'cancelled_at_pickup')::int <> 5 OR (s ->> 'no_show')::int <> 1 OR s ->> 'level' <> 'watch' THEN PERFORM t_fail('watch level: ' || s); END IF;
  r := t_ride(u, d, 1500, 'accepted'); PERFORM release_ride(r, 'Car problem');
  IF NOT EXISTS (SELECT 1 FROM driver_drops WHERE job_id = r AND kind = 'given_back' AND reason = 'Car problem') THEN PERFORM t_fail('trip given back not counted'); END IF;
  PERFORM t_as('');
  r := t_ride(u, d, 1500, 'accepted'); PERFORM t_as(u::text); PERFORM cancel_ride(r, 'driver_asked'); PERFORM t_as('');
  IF (SELECT cancellation_reason FROM ride_requests WHERE id = r) <> 'customer_cancelled' OR NOT (SELECT asked FROM driver_drops WHERE job_id = r) THEN PERFORM t_fail('what the passenger says is lost, or shown to the driver'); END IF;
  PERFORM t_as(d::text);
  IF jsonb_array_length(export_my_data()->'trips_not_done') = 0 OR (export_my_data()->'trips_not_done')::text ~ 'asked' THEN PERFORM t_fail('the driver export shows what a passenger said'); END IF;
  PERFORM t_as('');
  -- Cancelled, and the driver turns up at the destination.
  UPDATE driver_drops SET created_at = now() - interval '20 minutes' WHERE driver_id = d;
  SET LOCAL session_replication_role = replica; UPDATE ride_requests SET completed_at = now() - interval '1 hour' WHERE driver_id = d AND status = 'completed'; SET LOCAL session_replication_role = origin;
  INSERT INTO user_locations (user_id, latitude, longitude, updated_at) VALUES (d, 4.0452, 9.7331, now()) ON CONFLICT (user_id) DO UPDATE SET latitude = 4.0452, longitude = 9.7331, updated_at = now();
  PERFORM driver_watch_sweep();
  IF (SELECT count(*) FROM driver_drops WHERE driver_id = d AND seen_at_destination) < 3 THEN PERFORM t_fail('driver at the destination not noticed'); END IF;
  IF (SELECT level FROM driver_watch WHERE driver_id = d) <> 'alert' THEN PERFORM t_fail('no alert'); END IF;
  IF NOT EXISTS (SELECT 1 FROM siem_events WHERE user_id = d AND event_type = 'policy_violation' AND fingerprint LIKE 'driver_watch:%') THEN PERFORM t_fail('no event in the Security Center'); END IF;
  IF (SELECT provider_status FROM profiles WHERE id = d) <> 'approved' THEN PERFORM t_fail('punished without a person deciding'); END IF;
END $$;
SELECT t_as('00000000-0000-0000-0000-00000000000a'); SET ROLE authenticated;
DO $$ DECLARE d uuid := 'b7400000-0000-4000-8000-000000000003'; j jsonb; BEGIN
  j := admin_driver_watch(); IF NOT j -> 'drivers' @> jsonb_build_array(jsonb_build_object('driver', d, 'level', 'alert')) THEN PERFORM t_fail('not on the list'); END IF;
  PERFORM admin_review_driver(d, 'warned', 'Called him');
  IF admin_driver_watch() #>> '{drivers,0,stats,total}' <> '0' THEN PERFORM t_fail('figures not restarted after the review'); END IF;
  BEGIN PERFORM admin_set_driver_rules('{"limit": 0}'); PERFORM t_fail('limit of zero'); EXCEPTION WHEN raise_exception THEN NULL; END;
  PERFORM admin_set_driver_rules('{"limit": 3000}'); IF admin_driver_watch() #>> '{cash,limit}' <> '3000' THEN PERFORM t_fail('limit not saved'); END IF;
END $$;
RESET ROLE;

\echo '76. Rules of each country: applied by the app, and a written answer before opening'
SELECT t_as('b7400000-0000-4000-8000-000000000003'); SET ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM admin_market_rules('CI'); PERFORM t_fail('driver read the team rules'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM count(*) FROM market_rules; PERFORM t_fail('table open'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM market_value('hide_nearby', 'FR'); PERFORM t_fail('helper open'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE; SELECT t_as('');
DO $$ DECLARE d uuid := 'b7400000-0000-4000-8000-000000000003'; u uuid := 'b7400000-0000-4000-8000-000000000002'; y int := extract(year FROM now()); r uuid; BEGIN
  SET LOCAL session_replication_role = replica;
  DELETE FROM provider_vehicles WHERE provider_id = d;
  INSERT INTO provider_vehicles (provider_id, vehicle_type, make, model, year, registration_number, seat_count) VALUES (d, 'Car', 'Toyota', 'Corolla', y - 9, 'LT 1', 4);
  IF cardinality(vehicle_rule_problems(d)) <> 0 THEN PERFORM t_fail('Cameroon has no age limit'); END IF;
  UPDATE profiles SET country_code = 'CI', is_online = false WHERE id = d;
  IF vehicle_rule_problems(d) <> '{vehicle:too_old}' OR NOT driver_papers_block(d) THEN PERFORM t_fail('old car accepted in CI'); END IF;
  UPDATE provider_vehicles SET year = y - 3, seat_count = 12 WHERE provider_id = d; IF vehicle_rule_problems(d) <> '{vehicle:seats}' THEN PERFORM t_fail('12 seats accepted'); END IF;
  UPDATE provider_vehicles SET year = NULL, seat_count = 4 WHERE provider_id = d; IF vehicle_rule_problems(d) <> '{vehicle:year}' THEN PERFORM t_fail('no year accepted'); END IF;
  UPDATE profiles SET country_code = 'FR' WHERE id = d; UPDATE provider_vehicles SET year = y - 9, energy = 'hybrid' WHERE provider_id = d;
  IF cardinality(vehicle_rule_problems(d)) <> 0 THEN PERFORM t_fail('hybrid refused in France'); END IF;
  UPDATE provider_vehicles SET energy = 'diesel' WHERE provider_id = d; IF vehicle_rule_problems(d) <> '{vehicle:too_old}' THEN PERFORM t_fail('old diesel accepted in France'); END IF;
  SET LOCAL session_replication_role = origin;
  -- Proof of booking: the number of the passenger only in France, and only to the driver.
  r := t_ride(u, d, 1500, 'accepted');
  SET LOCAL session_replication_role = replica; UPDATE profiles SET phone = '+33600000001' WHERE id = u; SET LOCAL session_replication_role = origin;
  PERFORM t_as(d::text); IF booking_proof(r) ->> 'reference' IS NULL OR booking_proof(r) ->> 'phone' IS NULL THEN PERFORM t_fail('France asks for the contact'); END IF;
  SET LOCAL session_replication_role = replica; UPDATE profiles SET country_code = 'CM' WHERE id = d; SET LOCAL session_replication_role = origin;
  IF booking_proof(r) ->> 'phone' IS NOT NULL THEN PERFORM t_fail('phone shown in Cameroon'); END IF;
  PERFORM t_as(u::text); BEGIN PERFORM booking_proof(r); PERFORM t_fail('proof given to someone else'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM t_as('');
  -- Nearby cars disappear when the rule applies to this database.
  SET LOCAL session_replication_role = replica;
  UPDATE profiles SET is_online = true, vehicle_type = 'Car' WHERE id = d; UPDATE user_locations SET updated_at = now(), latitude = 4.0452, longitude = 9.7331 WHERE user_id = d;
  UPDATE ride_requests SET status = 'cancelled' WHERE driver_id = d AND status NOT IN ('completed', 'cancelled'); SET LOCAL session_replication_role = origin;
  PERFORM t_as(u::text); IF NOT EXISTS (SELECT 1 FROM nearby_drivers(4.0452, 9.7331)) THEN PERFORM t_fail('test is empty: no car nearby'); END IF; PERFORM t_as('');
  INSERT INTO market_rules (country_code, slug, area, who, status, how, key, body_en, body_fr, source) VALUES ('CM', 't', 'consumer', 'all', 'in_force', 'app', 'hide_nearby', 'x', 'x', 'x');
  PERFORM t_as(u::text); IF EXISTS (SELECT 1 FROM nearby_drivers(4.0452, 9.7331)) THEN PERFORM t_fail('nearby cars still shown'); END IF; PERFORM t_as('');
  -- Fares too low for the legal minimum of the driver.
  UPDATE market_rules SET key = 'min_driver_pay', value = '{"per_ride": 900000, "per_km": 1}' WHERE slug = 't';
END $$;
SELECT t_as('00000000-0000-0000-0000-00000000000a'); SET ROLE authenticated;
DO $$ DECLARE m jsonb; j jsonb; BEGIN
  BEGIN PERFORM admin_set_country_service('CM', 'ride', '{"status": "on", "authority": "x", "reference": "y"}'); PERFORM t_fail('fares under the minimum pay'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'DRIVER_PAY%' THEN RAISE; END IF; END;
  PERFORM t_as('00000000-0000-0000-0000-00000000000a');
  UPDATE country_launch_tasks SET done = true WHERE country_code = 'CI';
  BEGIN PERFORM admin_set_country_status('CI', 'pilot'); PERFORM t_fail('opened with open rules'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'RULES_OPEN%' THEN RAISE; END IF; END;
  FOR m IN SELECT * FROM jsonb_array_elements(admin_market_rules('CI')) x WHERE (x ->> 'blocking')::boolean LOOP
    PERFORM admin_set_market_rule((m ->> 'id')::uuid, m ->> 'status', 'Letter of the ministry, 3 January 2027'); END LOOP;
  BEGIN PERFORM admin_set_country_status('CI', 'pilot'); PERFORM t_fail('opened without the data decision'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'DATA_DECISION%' THEN RAISE; END IF; END;
  SELECT x INTO m FROM jsonb_array_elements(admin_market_rules('CI')) x WHERE x ->> 'key' = 'vehicle_limits';
  BEGIN PERFORM admin_set_market_rule((m ->> 'id')::uuid, 'ended'); PERFORM t_fail('rule ended without a reference'); EXCEPTION WHEN raise_exception THEN NULL; END;
  BEGIN PERFORM admin_set_country_service('BB', 'coride', '{"status": "on", "authority": "x", "reference": "y"}'); PERFORM t_fail('private cars in Barbados'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'TAXIS_ONLY%' THEN RAISE; END IF; END;
  j := app_content('CM') -> 'rules'; IF jsonb_array_length(j) < 3 OR j::text ~ 'S10' THEN PERFORM t_fail('public rules: ' || j::text); END IF;
END $$;
RESET ROLE; SELECT t_as(''); DELETE FROM market_rules WHERE slug = 't';

\echo '77. Countries under study hidden; minimum income of drivers worked out and paid once'
DO $$ DECLARE d uuid := 'b7400000-0000-4000-8000-000000000003'; u uuid := 'b7400000-0000-4000-8000-000000000002'; mo date := (date_trunc('month', now()) - interval '1 month')::date; t timestamptz := mo + interval '10 days 12 hours'; r uuid; o driver_pay_months%ROWTYPE; b int; i int; BEGIN
  IF bus_country_open('US') OR bus_country_open('BE') THEN PERFORM t_fail('a studied country can be chosen'); END IF;
  IF pay_guarantee_sweep(mo) <> 0 THEN PERFORM t_fail('paid without a rule'); END IF;
  -- The time of acceptance comes from the database.
  r := t_ride(u, NULL, 1500, 'searching'); UPDATE ride_requests SET driver_id = d, status = 'accepted', accepted_at = now() - interval '5 hours' WHERE id = r;
  IF (SELECT accepted_at FROM ride_requests WHERE id = r) < now() - interval '1 minute' THEN PERFORM t_fail('acceptance time sent by the phone'); END IF;
  UPDATE ride_requests SET status = 'searching', driver_id = NULL WHERE id = r; IF (SELECT accepted_at FROM ride_requests WHERE id = r) IS NOT NULL THEN PERFORM t_fail('acceptance kept after the driver left'); END IF;
  SET LOCAL session_replication_role = replica;
  DELETE FROM ride_requests WHERE id = r; DELETE FROM driver_earnings WHERE driver_id = d AND created_at < date_trunc('month', now());
  UPDATE ride_requests SET completed_at = now() WHERE driver_id = d AND status = 'completed'; UPDATE profiles SET wallet_balance = 0 WHERE id = d; DELETE FROM cash_dues WHERE driver_id = d; DELETE FROM driver_tax WHERE driver_id = d;
  INSERT INTO market_rules (country_code, slug, area, who, status, how, key, value, body_en, body_fr, source) VALUES ('CM', 't', 'fares', 'driver', 'in_force', 'app', 'min_driver_pay', '{"per_ride": 900, "per_km": 100, "per_hour": 3000}', 'x', 'x', 'x');
  -- Now: 12 min to come, 24 min of ride. Booked ahead: 40 min of ride, so 5 min of approach (15% would be 6).
  FOR i IN 1..2 LOOP r := gen_random_uuid();
    INSERT INTO ride_requests (id, pickup, destination, vehicle_type, service_type, fare, user_id, driver_id, status, payment_method, payment_status, created_at, scheduled_time, accepted_at, started_at, completed_at)
    VALUES (r, 'A', 'B', 'Car', 'standard', 1000, u, d, 'completed', 'Card', 'paid', t - interval '1 day', CASE WHEN i = 2 THEN t END, t, t + CASE WHEN i = 1 THEN interval '12 min' ELSE interval '50 min' END, t + CASE WHEN i = 1 THEN interval '36 min' ELSE interval '90 min' END);
    INSERT INTO driver_earnings (driver_id, amount, payment_method, description, ride_id, tax_withheld, created_at) VALUES (d, CASE WHEN i = 1 THEN 700 ELSE 1190 END, 'Card', 'x', r, 10, t); END LOOP;
  SET LOCAL session_replication_role = origin;
  o := driver_pay_check(d, mo);
  -- Hours: 24 + 40 + 12 + 5 = 81 min = 4,050. Income 710 + 1,200 = 1,910. First ride 190 short of 900.
  IF o.rides <> 2 OR o.ride_min <> 64 OR o.approach_min <> 17 OR o.revenue <> 1910 OR o.ride_gap <> 190 OR o.hour_gap <> 4050 - 1910 - 190 THEN PERFORM t_fail('minimum income: ' || to_jsonb(o)); END IF;
  IF pay_guarantee_sweep(mo) <> 1 OR pay_guarantee_sweep(mo) <> 0 THEN PERFORM t_fail('not once'); END IF;
  SELECT wallet_balance INTO b FROM profiles WHERE id = d; IF b <> 2140 THEN PERFORM t_fail('paid ' || b); END IF;
  IF pay_guarantee_sweep(now()::date) <> 0 THEN PERFORM t_fail('paid a month still running'); END IF;
END $$;
SELECT t_as('b7400000-0000-4000-8000-000000000003'); SET ROLE authenticated;
DO $$ BEGIN
  IF my_pay_guarantee() -> 'months' -> 0 ->> 'hour_gap' <> '1950' THEN PERFORM t_fail('driver cannot see it'); END IF;
  BEGIN PERFORM pay_guarantee_sweep('2026-01-01'); PERFORM t_fail('driver paid himself'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN UPDATE driver_pay_months SET hour_gap = 9; PERFORM t_fail('table open'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
RESET ROLE; SELECT t_as(''); DELETE FROM market_rules WHERE slug = 't';

-- ===========================================================================
\echo '78. Credit closed for the US; review of 26 December: driver list, two-step code, files, visitors'
-- ===========================================================================
RESET ROLE; SELECT t_as(''); SELECT set_config('request.headers', '', false);
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['+1 559 555 0100', '0015595550100', '15595550100', '+17875551234', '+13405551234'] LOOP IF NOT us_phone(f) THEN PERFORM t_fail('not US: ' || f); END IF; END LOOP;
  FOREACH f IN ARRAY ARRAY['+14734401234', '+12464291234', '+15145551234', '+18765551234', '+237690001122', '690001122', '+33612345678', '5595550100', ''] LOOP IF us_phone(f) THEN PERFORM t_fail('US: ' || f); END IF; END LOOP;
  IF us_phone(NULL) THEN PERFORM t_fail('no number is US'); END IF;
END $$;
SELECT t_as('b9710003-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ DECLARE f text; BEGIN
  IF my_money_limits() ->> 'region' IS DISTINCT FROM 'US' THEN PERFORM t_fail('US person not told'); END IF;
  FOREACH f IN ARRAY ARRAY['SELECT start_payment(''wallet_topup'', ''mtn'', ''670000000'', 5000)', 'SELECT wallet_topup(5000, ''Card'', ''x'')', 'SELECT send_wallet_gift(''690710002'', 2000)', 'SELECT prepare_gift(''690710002'', 2000)'] LOOP
    BEGIN EXECUTE f; PERFORM t_fail('credit from the US: ' || f); EXCEPTION WHEN insufficient_privilege THEN IF SQLERRM NOT LIKE 'EUROPE_CLOSED%' THEN RAISE; END IF; END;
  END LOOP;
END $$;
-- Paying one ride for a relative stays open.
RESET ROLE; SELECT t_as('');
INSERT INTO ride_pay_requests (requester_id, pickup, destination, service_type, amount) VALUES ('b9710002-0000-0000-0000-000000000001', 'Akwa', 'Deido', 'standard', 2500);
SELECT set_config('t.tok', (SELECT token FROM ride_pay_requests WHERE requester_id = 'b9710002-0000-0000-0000-000000000001' AND destination = 'Deido'), false);
SELECT t_as('b9710003-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ DECLARE r jsonb; BEGIN r := pay_ride_request(current_setting('t.tok'), 'payment'); PERFORM start_payment('gift_topup', 'card', '+15595550100', NULL, NULL, (r ->> 'gift_id')::uuid); END $$;
-- A Cameroonian traveller in the United States keeps the wallet.
RESET ROLE; SELECT t_as('b9710002-0000-0000-0000-000000000001'); SELECT set_config('request.headers', '{"cf-ipcountry":"US"}', false); SET ROLE authenticated;
DO $$ BEGIN IF my_money_limits() ->> 'region' IS NOT NULL THEN PERFORM t_fail('traveller closed'); END IF; END $$;
RESET ROLE; SELECT set_config('request.headers', '', false);
-- The team opens each region with its own legal answer.
SELECT t_as(current_setting('t.adm')); SET ROLE authenticated;
DO $$ BEGIN
  BEGIN PERFORM admin_set_credit_region('US', false, 'ok'); PERFORM t_fail('US opened without an answer'); EXCEPTION WHEN raise_exception THEN NULL; END;
  BEGIN PERFORM admin_set_credit_region('CA', true); PERFORM t_fail('unknown region'); EXCEPTION WHEN raise_exception THEN NULL; END;
  IF admin_set_credit_region('US', false, 'US counsel, 2 May 2027') #>> '{EU,closed}' <> 'true' THEN PERFORM t_fail('Europe opened with the US'); END IF;
  PERFORM admin_set_credit_region('US', true);
END $$;

-- Nobody writes through the list of approved drivers.
RESET ROLE; SELECT t_as('b9710002-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ DECLARE f text; BEGIN
  PERFORM count(*) FROM public_driver_profiles;
  FOREACH f IN ARRAY ARRAY['DELETE FROM public_driver_profiles', 'UPDATE public_driver_profiles SET full_name = ''x''', 'INSERT INTO public_driver_profiles (id) VALUES (gen_random_uuid())',
    'SELECT security_posture()', 'SELECT siem_threshold(''rides_10min'', 1)', 'SELECT is_isolated(auth.uid())', 'SELECT is_premium(auth.uid())', 'SELECT credit_closed_region()', 'SELECT admin_code_required()', 'SELECT admin_credit_regions()'] LOOP
    BEGIN EXECUTE f; PERFORM t_fail('allowed: ' || f); EXCEPTION WHEN insufficient_privilege OR feature_not_supported THEN NULL; END;
  END LOOP;
END $$;
RESET ROLE;
DO $$ DECLARE n text; BEGIN
  SELECT string_agg(c.relname, ', ') INTO n FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'v' AND (has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE') OR has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE'));
  IF n IS NOT NULL THEN PERFORM t_fail('views users can write to: ' || n); END IF;
  -- Every admin rule asks for the two-step code.
  SELECT string_agg(tablename || '.' || policyname, ', ') INTO n FROM pg_policies WHERE schemaname IN ('public', 'storage') AND coalesce(qual, '') || coalesce(with_check, '') ~ 'role\s*=\s*''admin''';
  IF n IS NOT NULL THEN PERFORM t_fail('admin rules without the code: ' || n); END IF;
  -- Visitors: three public tables, and the pages opened from a link.
  SELECT string_agg(c.relname, ', ') INTO n FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'v') AND c.relname NOT IN ('cameroonian_locations', 'countries', 'currencies') AND has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE');
  IF n IS NOT NULL THEN PERFORM t_fail('tables open to visitors: ' || n); END IF;
  SELECT string_agg(p.proname, ', ') INTO n FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname NOT LIKE 't\_%' AND has_function_privilege('anon', p.oid, 'execute') AND p.proname <> ALL (ARRAY['shared_trip', 'accident_report_public', 'verify_tax_statement', 'errand_public',
    'rating_page', 'rate_by_link', 'errand_review_page', 'rate_errand_link', 'parcel_public', 'ride_payment_info', 'public_summary', 'home_country', 'city_centres', 'waitlist_join', 'waitlist_leave', 'is_admin', 'is_client_request']);
  IF n IS NOT NULL THEN PERFORM t_fail('functions open to visitors: ' || n); END IF;
  SELECT string_agg(id, ', ') INTO n FROM storage.buckets WHERE file_size_limit IS NULL OR allowed_mime_types IS NULL OR allowed_mime_types::text ~ 'html|svg|\*';
  IF n IS NOT NULL THEN PERFORM t_fail('files without limits: ' || n); END IF;
  SELECT string_agg(policyname, ', ') INTO n FROM pg_policies WHERE schemaname = 'storage' AND cmd IN ('UPDATE', 'ALL');
  IF n IS NOT NULL THEN PERFORM t_fail('files that can be swapped: ' || n); END IF;
END $$;
SET ROLE anon;
DO $$ BEGIN PERFORM home_country(); PERFORM count(*) FROM countries; PERFORM count(*) FROM currencies; PERFORM shared_trip('x'); END $$;
RESET ROLE;

-- A stolen password is not enough: the rules above follow the code too.
INSERT INTO auth.mfa_factors (user_id, status) VALUES (current_setting('t.adm')::uuid, 'verified');
INSERT INTO complaints (user_id, category, subject, description) SELECT 'b9710002-0000-0000-0000-000000000001', 'other', 'Test 78', 'x' WHERE NOT EXISTS (SELECT 1 FROM complaints);
SELECT t_as(current_setting('t.adm')); SET ROLE authenticated;
DO $$ BEGIN
  IF my_admin_gate() <> 'code' THEN PERFORM t_fail('gate: code'); END IF;
  IF (SELECT count(*) FROM complaints WHERE user_id <> auth.uid()) + (SELECT count(*) FROM siem_events) + (SELECT count(*) FROM user_locations WHERE user_id <> auth.uid()) > 0 THEN PERFORM t_fail('admin data without the code'); END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', auth.uid(), 'role', 'authenticated', 'aal', 'aal2')::text, false);
  IF my_admin_gate() <> 'ok' OR (SELECT count(*) FROM siem_events) = 0 THEN PERFORM t_fail('admin with the code refused'); END IF;
END $$;
RESET ROLE; DELETE FROM auth.mfa_factors WHERE user_id = current_setting('t.adm')::uuid; SELECT t_as(current_setting('t.adm'));
-- With real customers, no code means no admin rights.
UPDATE app_settings SET value = 'false' WHERE key = 'demo_wallet_topups'; DELETE FROM app_settings WHERE key = 'admin_security';
DO $$ BEGIN IF is_admin() OR my_admin_gate() <> 'set_up' THEN PERFORM t_fail('real project: admin without a code'); END IF; END $$;
UPDATE app_settings SET value = 'true' WHERE key = 'demo_wallet_topups';
DO $$ BEGIN IF NOT is_admin() OR my_admin_gate() <> 'ok' THEN PERFORM t_fail('test project: admin refused'); END IF; END $$;
INSERT INTO app_settings (key, value) VALUES ('admin_security', '{"require_code": false}');
SELECT t_as('b9710002-0000-0000-0000-000000000001');
DO $$ BEGIN IF my_admin_gate() IS NOT NULL THEN PERFORM t_fail('gate for a customer'); END IF; END $$;
SELECT t_as('');

-- ===========================================================================
\echo '79. The monthly attack test: who starts it, its log book, alerts opened and closed'
-- ===========================================================================
RESET ROLE; SELECT t_as('b9710002-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['SELECT attack_test_start()', 'SELECT attack_test_catalog()', 'SELECT attack_test_state(ARRAY[auth.uid()])', 'SELECT attack_test_clean(ARRAY[auth.uid()])', 'SELECT attack_test_finish(gen_random_uuid(), ''[]'')', 'SELECT attack_test_due()',
    'DELETE FROM siem_events', 'DELETE FROM security_scans', 'UPDATE wallet_transactions SET amount = 1', 'INSERT INTO payment_attempts (user_id, amount) VALUES (auth.uid(), 1)'] LOOP
    BEGIN EXECUTE f; PERFORM t_fail('allowed: ' || f); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  END LOOP;
END $$;
RESET ROLE;
DO $$ DECLARE n text; BEGIN
  SELECT string_agg(c ->> 'id', ', ') INTO n FROM jsonb_array_elements(attack_test_catalog() -> 'checks') c WHERE c -> 'ok' = 'false' AND c ->> 'id' <> 'db-admin-mfa' AND coalesce(c ->> 'detail', '') !~ '^t_\w+(, t_\w+)*$'; -- the tests' own tables
  IF n IS NOT NULL THEN PERFORM t_fail('locks open: ' || n); END IF;
  -- No right to write without a rule that uses it.
  SELECT string_agg(DISTINCT c.relname || ' ' || k, ', ') INTO n FROM pg_class c, unnest(ARRAY['INSERT', 'UPDATE', 'DELETE']) k WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND has_table_privilege('authenticated', c.oid, k)
    AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname AND p.cmd IN (k, 'ALL'));
  IF n IS NOT NULL THEN PERFORM t_fail('unused write rights: ' || n); END IF;
END $$;
SELECT t_as(current_setting('t.adm')); SET ROLE authenticated;
SELECT set_config('t.at', attack_test_start()::text, false);
DO $$ BEGIN BEGIN PERFORM attack_test_start(); PERFORM t_fail('two tests at once'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'WAIT%' THEN RAISE; END IF; END; END $$;
RESET ROLE; SELECT t_as('');
SELECT attack_test_finish(current_setting('t.at')::uuid, '[{"id":"x-hole","title":"A door","ok":false,"severity":"critical","detail":"open"},{"id":"x-ok","title":"B","ok":true,"severity":"high"},{"id":"x-none","title":"C","ok":null,"severity":"high"}]', 'One got through.', 'rules');
DO $$ DECLARE s security_scans; BEGIN
  SELECT * INTO s FROM security_scans WHERE id = current_setting('t.at')::uuid;
  IF s.status <> 'completed' OR s.anomalies_found <> 1 OR s.severity_summary <> '{"passed":1,"failed":1,"not_tried":1}' THEN PERFORM t_fail('log book: ' || s::text); END IF;
  IF (SELECT severity || status FROM siem_events WHERE fingerprint = 'attack:x-hole') IS DISTINCT FROM 'criticallogged' THEN PERFORM t_fail('no alert for a hole'); END IF;
  IF attack_test_due() THEN PERFORM t_fail('due again the same day'); END IF;
END $$;
-- Next month: the hole is closed, so is its alert. Then a test that cannot run.
UPDATE security_scans SET started_at = now() - interval '36 days', completed_at = now() - interval '36 days' WHERE id = current_setting('t.at')::uuid;
DO $$ DECLARE i uuid; BEGIN
  IF NOT attack_test_due() OR (SELECT severity FROM siem_events WHERE fingerprint = 'attack:not-run' AND status = 'logged') <> 'high' THEN PERFORM t_fail('late test not reported'); END IF;
  i := attack_test_start();
  PERFORM attack_test_finish(i, '[{"id":"x-hole","title":"A door","ok":true,"severity":"critical"}]', 'ok', 'rules');
  IF EXISTS (SELECT 1 FROM siem_events WHERE fingerprint IN ('attack:x-hole', 'attack:not-run') AND status <> 'resolved') THEN PERFORM t_fail('alert left open'); END IF;
  UPDATE security_scans SET started_at = now() - interval '20 minutes' WHERE id = i;
  i := attack_test_start(); PERFORM attack_test_finish(i, NULL);
  IF (SELECT status FROM security_scans WHERE id = i) <> 'failed' OR NOT EXISTS (SELECT 1 FROM siem_events WHERE fingerprint = 'attack:not-run' AND status = 'logged') THEN PERFORM t_fail('a failed run passes for a success'); END IF;
END $$;
-- Only the robot's own accounts are cleaned.
DO $$ DECLARE e uuid := siem_log('suspicious_activity', 'high', 'b9710002-0000-0000-0000-000000000001', 'real alert'); BEGIN
  IF attack_test_clean(ARRAY['b9710002-0000-0000-0000-000000000001']::uuid[]) <> 0 OR (SELECT status FROM siem_events WHERE id = e) <> 'logged' OR attack_test_state(ARRAY['b9710002-0000-0000-0000-000000000001']::uuid[]) IS NOT NULL THEN PERFORM t_fail('the robot touched a real person'); END IF;
END $$;

\echo '80. A busy driver sees the job that blocks him, and only his own'
DO $$ DECLARE d uuid := 'b9800001-0000-0000-0000-000000000001'; o uuid := 'b9800002-0000-0000-0000-000000000002'; p uuid := 'b9800003-0000-0000-0000-000000000003'; r uuid; BEGIN
  INSERT INTO auth.users (id, email) VALUES (d, 'job.d@test.cm'), (o, 'job.o@test.cm'), (p, 'job.p@test.cm') ON CONFLICT DO NOTHING;
  INSERT INTO profiles (id, full_name, role) VALUES (d, 'Job D', 'driver'), (o, 'Job O', 'driver'), (p, 'Job P', 'customer') ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role;
  INSERT INTO ride_requests (pickup, destination, vehicle_type, payment_method, fare, status, user_id, driver_id, service_type) VALUES ('Akwa, Douala', 'Bonapriso, Douala', 'Car', 'Cash', 1500, 'accepted', p, d, 'standard') RETURNING id INTO r;
  PERFORM t_as(d::text);
  IF my_current_job() ->> 'id' IS DISTINCT FROM r::text OR my_current_job() ->> 'to' <> 'Bonapriso' OR NOT courier_busy(d) THEN PERFORM t_fail('the blocking trip is not shown: ' || coalesce(my_current_job()::text, 'nothing')); END IF;
  PERFORM t_as(o::text); IF my_current_job() IS NOT NULL THEN PERFORM t_fail('another driver sees it'); END IF;
  PERFORM t_as('');
  UPDATE ride_requests SET scheduled_time = now() + interval '3 hours' WHERE id = r;
  PERFORM t_as(d::text); IF my_current_job() IS NOT NULL OR courier_busy(d) THEN PERFORM t_fail('a trip for later blocks'); END IF;
  PERFORM t_as('');
  IF has_function_privilege('anon', 'public.my_current_job()', 'EXECUTE') THEN PERFORM t_fail('open to visitors'); END IF;
END $$;

\echo '81. Business trips: only the person who booked marks and sees them'
DO $$ DECLARE a uuid := 'b9810001-0000-0000-0000-000000000001'; b uuid := 'b9810002-0000-0000-0000-000000000002'; r uuid; n int; BEGIN
  INSERT INTO auth.users (id, email) VALUES (a, 'biz.a@test.cm'), (b, 'biz.b@test.cm') ON CONFLICT DO NOTHING;
  INSERT INTO profiles (id, full_name, role) VALUES (a, 'Biz A', 'customer'), (b, 'Biz B', 'driver') ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role;
  INSERT INTO ride_requests (pickup, destination, vehicle_type, payment_method, fare, status, user_id, driver_id, service_type) VALUES ('A', 'B', 'Car', 'Cash', 1500, 'accepted', a, b, 'standard') RETURNING id INTO r;
  PERFORM t_as(b::text);
  BEGIN PERFORM set_trip_purpose(r, true, 'Spy'); PERFORM t_fail('the driver marked it'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM t_as(a::text); PERFORM set_trip_purpose(r, true, '  Acme <b>  ');
  PERFORM t_as(''); IF (SELECT company FROM business_trips WHERE ride_id = r) IS DISTINCT FROM 'Acme b' THEN PERFORM t_fail('company: ' || coalesce((SELECT company FROM business_trips WHERE ride_id = r), 'none')); END IF;
  PERFORM set_config('t.biz', r::text, false);
  IF has_table_privilege('authenticated', 'business_trips', 'INSERT') OR has_table_privilege('anon', 'business_trips', 'SELECT') THEN PERFORM t_fail('open table'); END IF;
END $$;
SELECT t_as('b9810002-0000-0000-0000-000000000002'); SET ROLE authenticated;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM business_trips) THEN RAISE EXCEPTION 'FAIL: the driver reads the company'; END IF; END $$;
RESET ROLE; SELECT t_as('b9810001-0000-0000-0000-000000000001');
DO $$ BEGIN
  IF jsonb_array_length(export_my_data() -> 'business_trips') <> 1 THEN PERFORM t_fail('not in the export'); END IF;
  PERFORM set_trip_purpose(current_setting('t.biz')::uuid, false);
  IF EXISTS (SELECT 1 FROM business_trips WHERE ride_id = current_setting('t.biz')::uuid) THEN PERFORM t_fail('still business'); END IF;
END $$; SELECT t_as('');

\echo '82. The airport transfer costs the car plus the supplement, at any distance; Deluxe stays with its members'
DO $$ DECLARE a uuid := 'b9820001-0000-0000-0000-000000000001'; car int; air int; s int; km numeric; BEGIN
  INSERT INTO auth.users (id, email) VALUES (a, 'air.a@test.cm') ON CONFLICT DO NOTHING;
  INSERT INTO profiles (id, full_name, role) VALUES (a, 'Air A', 'customer') ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role;
  SELECT base_fare INTO s FROM service_config WHERE service_type = 'airport';
  FOREACH km IN ARRAY ARRAY[1, 7.1, 28, 45] LOOP
    PERFORM t_as(a::text);
    SELECT max(total) FILTER (WHERE service_type = 'standard'), max(total) FILTER (WHERE service_type = 'airport') INTO car, air FROM quote_rides('CM', km, km * 3, 1);
    IF air IS DISTINCT FROM car + s THEN PERFORM t_fail(km || ' km: car ' || car || ', transfer ' || air); END IF;
    IF EXISTS (SELECT 1 FROM quote_rides('CM', km, km * 3, 1) WHERE service_type LIKE 'deluxe%') THEN PERFORM t_fail('Deluxe price without a membership'); END IF;
    PERFORM t_as('');
  END LOOP;
  IF service_fare('airport', 7.1, 20) <> service_fare('standard', 7.1, 20) + s THEN PERFORM t_fail('two formulas'); END IF;
  IF has_function_privilege('authenticated', 'public.airport_supplement()', 'EXECUTE') THEN PERFORM t_fail('supplement open'); END IF;
END $$;

\echo '83. A car by the hour: our price, whatever the phone sends; the cab costs less than the private car'
DO $$ DECLARE a uuid := 'b9830001-0000-0000-0000-000000000001'; r ride_requests; cab int; car int; BEGIN
  INSERT INTO auth.users (id, email) VALUES (a, 'hour.a@test.cm') ON CONFLICT DO NOTHING;
  INSERT INTO profiles (id, full_name, role, country_code) VALUES (a, 'Hour A', 'customer', 'CM') ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role, country_code = 'CM';
  SELECT hourly_rate_taxi, hourly_rate_car INTO cab, car FROM countries WHERE code = 'CM';
  IF cab IS NULL OR cab <= 0 OR cab > car THEN PERFORM t_fail('cab ' || coalesce(cab, 0) || ', car ' || car); END IF;
  PERFORM t_as(a::text); SET LOCAL ROLE authenticated;
  INSERT INTO ride_requests (pickup, destination, vehicle_type, payment_method, fare, status, user_id, service_type, booking_mode, requested_hours, approved_hours, hourly_rate)
    VALUES ('Akwa, Douala', 'Driver at your disposal', 'Car', 'Cash', 1, 'searching', a, 'standard', 'hourly', 2, 2, 1) RETURNING * INTO r;
  IF r.fare <> round(cab * 2 * 0.95) OR r.hourly_rate <> cab THEN RAISE EXCEPTION 'FAIL: cab 2 h: % at %', r.fare, r.hourly_rate; END IF;
  INSERT INTO ride_requests (pickup, destination, vehicle_type, payment_method, fare, status, user_id, service_type, booking_mode, requested_hours, approved_hours, hourly_rate)
    VALUES ('Akwa, Douala', 'Driver at your disposal', 'Car', 'Cash', 1, 'searching', a, 'private_driver_city', 'hourly', 0, 0, 1) RETURNING * INTO r;
  IF r.fare < car OR r.approved_hours < 1 THEN RAISE EXCEPTION 'FAIL: less than an hour: % for % h', r.fare, r.approved_hours; END IF;
  RESET ROLE; PERFORM t_as('');
END $$;

\echo '84. Shared taxi: price per person, two fares on long trips, four seats, nobody made late, nobody learns who the others are'
DO $$ DECLARE d uuid := 'b9840000-0000-0000-0000-000000000000'; d2 uuid := 'b9840000-0000-0000-0000-00000000000d'; u uuid[] := ARRAY['b9840000-0000-0000-0000-000000000001','b9840000-0000-0000-0000-000000000002','b9840000-0000-0000-0000-000000000003','b9840000-0000-0000-0000-000000000004','b9840000-0000-0000-0000-000000000005']::uuid[];
  r uuid[]; q record; x uuid; j jsonb; n int; was text; day int; pin text; e text;
  -- pickup and drop-off: along the road from Akwa to Bonamoussadi, then one far off it.
  pts float8[][] := ARRAY[[4.0511,9.7043,4.0900,9.7400],[4.0540,9.7070,4.0880,9.7380],[4.0580,9.7100,4.0850,9.7360],[4.0100,9.7700,4.0061,9.7195],[4.0600,9.7110,4.0870,9.7370]];
BEGIN
  SELECT status INTO was FROM country_services WHERE country_code = 'CM' AND service = 'coride';
  UPDATE country_services SET status = 'on' WHERE country_code = 'CM' AND service = 'coride';
  INSERT INTO auth.users (id, email) SELECT i, i || '@t.cm' FROM unnest(u || d || d2) i ON CONFLICT DO NOTHING;
  INSERT INTO profiles (id, full_name, role, country_code) SELECT i, 'Seat ' || right(i::text, 1), 'customer', 'CM' FROM unnest(u) i ON CONFLICT (id) DO UPDATE SET role = 'customer', full_name = EXCLUDED.full_name;
  INSERT INTO profiles (id, full_name, role, country_code, vehicle_type, vehicle_plate, provider_status, is_online) SELECT i, 'Taxi', 'driver', 'CM', 'Car', 'LT 840 TX', 'active', true FROM unnest(ARRAY[d, d2]) i
    ON CONFLICT (id) DO UPDATE SET role = 'driver', vehicle_type = 'Car', provider_status = 'active', is_online = true;
  INSERT INTO user_locations (user_id, latitude, longitude) VALUES (d, 4.0505, 9.7035) ON CONFLICT (user_id) DO UPDATE SET latitude = 4.0505, longitude = 9.7035, updated_at = now();
  UPDATE app_settings SET value = value || '{"day": 350, "night": 350}' WHERE key = 'shared_taxi'; day := 350;

  UPDATE app_settings SET value = value || '{"transport_from": "2099-01-01"}' WHERE key = 'verification' AND value ? 'transport_from';

  -- 1. The price.
  PERFORM t_as(u[1]::text);
  SELECT * INTO q FROM quote_trip('CM', 4.0511, 9.7043, 4.0900, 9.7400, 1) WHERE service_type = 'coride'; IF q.total <> day * 2 THEN PERFORM t_fail('Akwa - Bonamoussadi: ' || q.total); END IF;
  SELECT * INTO q FROM quote_trip('CM', 4.0511, 9.7043, 4.0900, 9.7400, 3) WHERE service_type = 'coride'; IF q.total <> day * 2 * 3 THEN PERFORM t_fail('three people: ' || q.total); END IF;
  SELECT * INTO q FROM quote_trip('CM', 4.0511, 9.7043, 4.0300, 9.6950, 1) WHERE service_type = 'coride'; IF q.total <> day THEN PERFORM t_fail('Akwa - Bonapriso: ' || q.total); END IF;
  IF (shared_taxi_around(4.0511, 9.7043, 4.0900, 9.7400) ->> 'fares')::int <> 2 THEN PERFORM t_fail('fares shown'); END IF;

  -- 2. Five people book.
  FOR n IN 1..5 LOOP
    PERFORM t_as(u[n]::text);
    SELECT * INTO q FROM quote_trip('CM', pts[n][1], pts[n][2], pts[n][3], pts[n][4], 1) WHERE service_type = 'coride';
    x := book_ride_from_quote(q.quote_id, 'P' || n || ', Douala', 'D' || n || ', Douala', 'Cash', 1);
    UPDATE ride_requests SET pickup_lat = pts[n][1], pickup_lng = pts[n][2], destination_lat = pts[n][3], destination_lng = pts[n][4] WHERE id = x;
    r := r || x;
  END LOOP;

  -- 3. The driver takes those on his way; not the one who would make the others late.
  PERFORM t_as(d::text);
  IF jsonb_array_length(my_shared_taxi() -> 'near') < 3 THEN PERFORM t_fail('people near: ' || (my_shared_taxi() ->> 'near')); END IF;
  PERFORM accept_ride(r[1]); PERFORM accept_ride(r[2]);
  BEGIN PERFORM accept_ride(r[4]); PERFORM t_fail('a detour through the airport was taken'); EXCEPTION WHEN raise_exception THEN GET STACKED DIAGNOSTICS e = MESSAGE_TEXT; IF e NOT LIKE 'DETOUR%' THEN PERFORM t_fail(e); END IF; END;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(my_shared_taxi() -> 'near') y WHERE y ->> 'id' = r[4]::text) THEN PERFORM t_fail('the detour is offered'); END IF;
  -- Two got in from the street: the taxi is full.
  PERFORM taxi_street(1); IF taxi_street(1) <> 2 THEN PERFORM t_fail('street'); END IF;
  BEGIN PERFORM taxi_street(1); PERFORM t_fail('five in the taxi'); EXCEPTION WHEN raise_exception THEN GET STACKED DIAGNOSTICS e = MESSAGE_TEXT; IF e NOT LIKE 'SEATS_FULL%' THEN PERFORM t_fail(e); END IF; END;
  BEGIN PERFORM accept_ride(r[3]); PERFORM t_fail('accepted without a seat'); EXCEPTION WHEN raise_exception THEN GET STACKED DIAGNOSTICS e = MESSAGE_TEXT; IF e NOT LIKE 'SEATS_FULL%' THEN PERFORM t_fail(e); END IF; END;
  PERFORM taxi_street(-1);
  PERFORM accept_ride(r[3]);
  IF (my_shared_taxi() ->> 'free')::int <> 0 OR jsonb_array_length(my_shared_taxi() -> 'stops') <> 6 THEN PERFORM t_fail('run: ' || my_shared_taxi()::text); END IF;

  -- 4. The passenger: seats and times, no name, no address, not somebody else's ride.
  PERFORM t_as(u[1]::text); j := shared_taxi_ride(r[1]);
  IF (j ->> 'free')::int <> 0 OR (j ->> 'others')::int <> 3 OR j ->> 'latest' IS NULL THEN PERFORM t_fail('passenger: ' || j::text); END IF;
  IF j::text ~ 'Seat|Douala|P2|D2' THEN PERFORM t_fail('the others are shown: ' || j::text); END IF;
  IF shared_taxi_ride(r[2]) IS NOT NULL THEN PERFORM t_fail('somebody else''s ride'); END IF;
  BEGIN PERFORM my_shared_taxi(); PERFORM t_fail('a passenger reads the run'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM taxi_street(1); PERFORM t_fail('a passenger counts seats'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM admin_set_shared_taxi('{"day": 5000}'); PERFORM t_fail('a passenger sets the price'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  -- 5. One cancels: the seat is free again. One arrives: paid to the driver, 10% for us.
  PERFORM t_as(u[2]::text); PERFORM cancel_ride(r[2], 'changed my mind');
  PERFORM t_as(''); SELECT p.pin INTO pin FROM ride_pins p WHERE p.ride_id = r[1];
  PERFORM t_as(d::text);
  IF (my_shared_taxi() ->> 'free')::int <> 1 THEN PERFORM t_fail('seat not given back'); END IF;
  UPDATE ride_requests SET status = 'arrived' WHERE id = r[1];
  IF NOT (start_trip_with_pin(r[1], pin) ->> 'ok')::boolean THEN PERFORM t_fail('PIN'); END IF;
  IF (SELECT y ->> 'kind' FROM jsonb_array_elements(my_shared_taxi() -> 'stops') y WHERE y ->> 'id' = r[1]::text) <> 'drop' THEN PERFORM t_fail('on board, but still to pick up'); END IF;
  -- The car is at the first drop-off.
  UPDATE user_locations l SET latitude = zz.destination_lat, longitude = zz.destination_lng, updated_at = now() FROM ride_requests zz WHERE zz.id = r[1] AND l.user_id = d;
  UPDATE ride_requests SET status = 'completed' WHERE id = r[1];
  IF (SELECT amount FROM driver_earnings WHERE ride_id = r[1]) NOT BETWEEN 600 AND 630 THEN PERFORM t_fail('earned: ' || coalesce((SELECT amount FROM driver_earnings WHERE ride_id = r[1])::text, 'nothing')); END IF;
  IF jsonb_array_length(my_shared_taxi() -> 'collect') <> 1 THEN PERFORM t_fail('cash to collect'); END IF;

  -- 6. A hired car is not shared, and a shared taxi is not hired.
  PERFORM t_as(''); INSERT INTO ride_requests (pickup, destination, vehicle_type, payment_method, fare, status, user_id, service_type) VALUES ('A', 'B', 'Car', 'Cash', 1500, 'searching', u[2], 'standard') RETURNING id INTO x;
  PERFORM t_as(d::text);
  BEGIN PERFORM accept_ride(x); PERFORM t_fail('hired with people on board'); EXCEPTION WHEN raise_exception THEN GET STACKED DIAGNOSTICS e = MESSAGE_TEXT; IF e NOT LIKE 'BUSY%' THEN PERFORM t_fail(e); END IF; END;
  PERFORM t_as(d2::text); PERFORM accept_ride(x);
  BEGIN PERFORM accept_ride(r[5]); PERFORM t_fail('shared while hired'); EXCEPTION WHEN raise_exception THEN GET STACKED DIAGNOSTICS e = MESSAGE_TEXT; IF e NOT LIKE 'BUSY%' THEN PERFORM t_fail(e); END IF; END;

  -- 7. For now only, with a price of ours, and closed when the country has not agreed.
  PERFORM t_as(u[2]::text); SELECT * INTO q FROM quote_trip('CM', 4.0511, 9.7043, 4.0300, 9.6950, 1) WHERE service_type = 'coride';
  BEGIN PERFORM book_ride_from_quote(q.quote_id, 'a', 'b', 'Cash', 1, now() + interval '3 hours'); PERFORM t_fail('booked for later'); EXCEPTION WHEN raise_exception THEN NULL; END;
  PERFORM t_as(''); UPDATE country_services SET status = 'preparing' WHERE country_code = 'CM' AND service = 'coride';
  PERFORM t_as(u[2]::text);
  BEGIN PERFORM book_ride_from_quote(q.quote_id, 'a', 'b', 'Cash', 1); PERFORM t_fail('booked while closed'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM t_as('');
  UPDATE country_services SET status = was WHERE country_code = 'CM' AND service = 'coride'; UPDATE app_settings SET value = value || '{"day": 350, "night": 400}' WHERE key = 'shared_taxi';
  UPDATE ride_requests SET status = 'cancelled' WHERE user_id = ANY (u) AND status IN ('searching', 'accepted', 'arrived');
  IF has_table_privilege('authenticated', 'taxi_seats', 'SELECT') OR has_table_privilege('authenticated', 'taxi_runs', 'SELECT') OR has_function_privilege('authenticated', 'public.taxi_items(uuid)', 'EXECUTE') OR has_function_privilege('anon', 'public.shared_taxi_ride(uuid)', 'EXECUTE') THEN PERFORM t_fail('open to read'); END IF;
END $$;
SELECT t_as('b9840000-0000-0000-0000-000000000003'); SET ROLE authenticated;
DO $$ DECLARE x uuid; BEGIN
  BEGIN INSERT INTO ride_requests (pickup, destination, vehicle_type, payment_method, fare, status, user_id, service_type) VALUES ('A', 'B', 'coride', 'Cash', 1, 'searching', auth.uid(), 'coride'); RAISE EXCEPTION 'FAIL: a seat at my own price';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$; RESET ROLE; SELECT t_as('');

\echo '85. Another city: a car with its driver or a driver for my car, back the same day or nights there; every market has its prices'
DO $$ DECLARE d uuid := 'b9850000-0000-0000-0000-00000000000d'; u uuid := 'b9850000-0000-0000-0000-000000000001'; o uuid := 'b9850000-0000-0000-0000-000000000002'; adm uuid := '00000000-0000-0000-0000-00000000000a';
  q record; one int; same int; stay int; mine int; host int; x uuid; j jsonb; r ride_requests%ROWTYPE; e text; bal int; cc text;
BEGIN
  INSERT INTO auth.users (id, email) SELECT i, i || '@t.cm' FROM unnest(ARRAY[d, u, o]) i ON CONFLICT DO NOTHING;
  INSERT INTO profiles (id, full_name, role, country_code, wallet_balance) VALUES (u, 'Trip U', 'customer', 'CM', 200000), (o, 'Trip O', 'customer', 'CM', 0) ON CONFLICT (id) DO UPDATE SET role = 'customer', wallet_balance = EXCLUDED.wallet_balance;
  UPDATE profiles SET wallet_balance = 200000 WHERE id = u;
  INSERT INTO profiles (id, full_name, role, country_code, vehicle_type, vehicle_plate, provider_status, is_online) VALUES (d, 'Driver L', 'driver', 'CM', 'Car', 'LT 850 LG', 'active', true) ON CONFLICT (id) DO UPDATE SET role = 'driver', vehicle_type = 'Car', provider_status = 'active', is_online = true;
  INSERT INTO own_car_drivers (user_id, licence_since, status) VALUES (d, '2015-01-01', 'verified') ON CONFLICT DO NOTHING;
  PERFORM t_as(u::text);
  PERFORM declare_my_car('LT 123 AB', 'Activa', current_date + 200, 'The car is mine and its insurance covers another driver than me.', true);
  -- Douala - Kribi.
  SELECT total INTO one FROM quote_long_trip('CM', 4.0511, 9.7043, 2.9406, 9.9102, 2) WHERE service_type = 'intercity';
  SELECT total INTO same FROM quote_long_trip('CM', 4.0511, 9.7043, 2.9406, 9.9102, 2, 'same_day') WHERE service_type = 'intercity';
  SELECT total INTO stay FROM quote_long_trip('CM', 4.0511, 9.7043, 2.9406, 9.9102, 2, 'stay', 2) WHERE service_type = 'intercity';
  SELECT total INTO host FROM quote_long_trip('CM', 4.0511, 9.7043, 2.9406, 9.9102, 2, 'stay', 2, true) WHERE service_type = 'intercity';
  SELECT total INTO mine FROM quote_long_trip('CM', 4.0511, 9.7043, 2.9406, 9.9102, 2, 'stay', 2) WHERE service_type = 'own_car';
  IF NOT (one < same AND same < host AND host < stay AND mine < stay) THEN PERFORM t_fail(format('prices %s %s %s %s %s', one, same, host, stay, mine)); END IF;
  IF (SELECT count(*) FROM quote_long_trip('CM', 4.0511, 9.7043, 2.9406, 9.9102, 6)) <> 2 THEN PERFORM t_fail('six people: a van, or their own car'); END IF;
  BEGIN PERFORM quote_long_trip('CM', 4.0511, 9.7043, 4.03, 9.695, 1); PERFORM t_fail('inside one town'); EXCEPTION WHEN raise_exception THEN NULL; END;
  BEGIN PERFORM quote_long_trip('CM', 4.0511, 9.7043, 9.30, 13.39, 1, 'same_day'); PERFORM t_fail('Garoua and back in a day'); EXCEPTION WHEN raise_exception THEN GET STACKED DIAGNOSTICS e = MESSAGE_TEXT; IF e NOT LIKE 'TOO_FAR_FOR_ONE_DAY%' THEN PERFORM t_fail(e); END IF; END;
  BEGIN PERFORM quote_long_trip('CM', 4.0511, 9.7043, 2.9406, 9.9102, 1, 'stay', 40); PERFORM t_fail('forty nights'); EXCEPTION WHEN raise_exception THEN NULL; END;
  IF EXISTS (SELECT 1 FROM quote_trip('CM', 4.0511, 9.7043, 4.03, 9.695, 1) WHERE service_type = 'own_car') THEN PERFORM t_fail('own car among the town cars'); END IF;

  -- A driver for my car, one night, paid from the wallet; then one night more.
  SELECT * INTO q FROM quote_long_trip('CM', 4.0511, 9.7043, 2.9406, 9.9102, 6, 'stay', 1) WHERE service_type = 'own_car';
  BEGIN PERFORM book_long_trip(q.quote_id, 'Akwa', 'Kribi', 4.0511, 9.7043, 2.9406, 9.9102, 'MboaExpress Wallet', 6); PERFORM t_fail('no time'); EXCEPTION WHEN raise_exception THEN NULL; END;
  BEGIN PERFORM book_long_trip(q.quote_id, 'Akwa', 'Yaoundé', 4.0511, 9.7043, 3.848, 11.5021, 'MboaExpress Wallet', 6, now() + interval '30 minutes'); PERFORM t_fail('another road at this price'); EXCEPTION WHEN raise_exception THEN NULL; END;
  x := book_long_trip(q.quote_id, 'Akwa, Douala', 'Kribi', 4.0511, 9.7043, 2.9406, 9.9102, 'MboaExpress Wallet', 6, now() + interval '30 minutes');
  SELECT * INTO r FROM ride_requests WHERE id = x;
  IF r.fare <> q.total OR r.driver_service_option <> 'driver_only' OR r.long_trip ->> 'nights' <> '1' OR r.payment_status <> 'paid' THEN PERFORM t_fail('booked: ' || to_jsonb(r)::text); END IF;
  BEGIN PERFORM ask_stay(x, 1); PERFORM t_fail('asked nobody'); EXCEPTION WHEN raise_exception THEN NULL; END;
  PERFORM t_as(d::text); PERFORM accept_ride(x);
  IF trip_stay(x) ->> 'nights' <> '1' OR trip_stay(x) ->> 'own_car' <> 'true' THEN PERFORM t_fail('the driver does not see the night'); END IF;
  PERFORM t_as(o::text);
  BEGIN PERFORM trip_stay(x); PERFORM t_fail('a stranger reads the trip'); EXCEPTION WHEN raise_exception THEN NULL; END;
  BEGIN PERFORM ask_stay(x, 1); PERFORM t_fail('a stranger asks'); EXCEPTION WHEN raise_exception THEN NULL; END;
  PERFORM t_as(u::text); SELECT wallet_balance INTO bal FROM profiles WHERE id = u;
  j := trip_stay(x, 1); PERFORM ask_stay(x, 1);
  BEGIN PERFORM ask_stay(x, 1); PERFORM t_fail('asked twice'); EXCEPTION WHEN raise_exception THEN NULL; END;
  BEGIN PERFORM answer_stay((trip_stay(x) #>> '{asked,id}')::uuid, true); PERFORM t_fail('answered for the driver'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF (SELECT wallet_balance FROM profiles WHERE id = u) <> bal THEN PERFORM t_fail('charged before the answer'); END IF;
  PERFORM t_as(d::text); PERFORM answer_stay((trip_stay(x) #>> '{asked,id}')::uuid, true);
  SELECT * INTO r FROM ride_requests WHERE id = x;
  IF r.long_trip ->> 'nights' <> '2' OR r.fare <> q.total + (j ->> 'amount')::int OR (SELECT wallet_balance FROM profiles WHERE id = u) <> bal - (j ->> 'amount')::int OR (j ->> 'amount')::int <= 0 THEN PERFORM t_fail('second night: ' || r.fare || ' ' || (j ->> 'amount')); END IF;
  -- Arriving in Kribi is not the end when he stays.
  PERFORM t_as(''); UPDATE ride_requests SET status = 'in_progress', started_at = now() - interval '3 hours' WHERE id = x;
  INSERT INTO user_locations (user_id, latitude, longitude) VALUES (d, 2.9406, 9.9102) ON CONFLICT (user_id) DO UPDATE SET latitude = 2.9406, longitude = 9.9102, updated_at = now();
  IF (SELECT status FROM ride_requests WHERE id = x) <> 'in_progress' THEN PERFORM t_fail('ended on arrival'); END IF;
  UPDATE ride_requests SET status = 'completed' WHERE id = x;

  -- Prices of each market.
  PERFORM t_as(adm::text);
  FOREACH cc IN ARRAY ARRAY['GA','CG','CI','SN','BF','GD','BB','FR','BE','DE','IT','ES','PT','US','BR','CO','CL'] LOOP
    j := admin_trip_prices(cc) -> 'prices'; IF j IS NULL OR (SELECT bool_or(v::numeric <= 0) FROM jsonb_each_text(j) z(k, v)) THEN PERFORM t_fail('no price in ' || cc); END IF;
  END LOOP;
  IF (admin_trip_prices('CM') #>> '{prices,hour_taxi}')::numeric <> (SELECT hourly_rate_taxi FROM countries WHERE code = 'CM') THEN PERFORM t_fail('Cameroon shows other prices than those asked'); END IF;
  UPDATE app_settings SET value = 'false' WHERE key = 'demo_wallet_topups';
  BEGIN PERFORM admin_set_country_service('GA', 'intercity', '{"status": "on", "authority": "Ministère", "reference": "1"}'); PERFORM t_fail('opened with prices nobody checked'); EXCEPTION WHEN raise_exception THEN GET STACKED DIAGNOSTICS e = MESSAGE_TEXT; IF e NOT LIKE 'PRICES_FIRST%' THEN PERFORM t_fail(e); END IF; END;
  PERFORM admin_set_trip_prices('GA', admin_trip_prices('GA') -> 'prices', true);
  PERFORM admin_set_country_service('GA', 'intercity', '{"status": "on", "authority": "Ministère", "reference": "1"}'); PERFORM admin_set_country_service('GA', 'intercity', '{"status": "preparing"}');
  BEGIN PERFORM admin_set_trip_prices('GA', '{"seat_day": 1}'); PERFORM t_fail('half a price list'); EXCEPTION WHEN raise_exception THEN NULL; END;
  PERFORM t_as(u::text);
  BEGIN PERFORM admin_trip_prices('GA'); PERFORM t_fail('a passenger reads the price list'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM t_as('');
  IF has_table_privilege('authenticated', 'trip_stays', 'SELECT') OR has_table_privilege('authenticated', 'trip_prices', 'SELECT') OR has_function_privilege('anon', 'public.quote_long_trip(text, double precision, double precision, double precision, double precision, integer, text, integer, boolean)', 'EXECUTE') THEN PERFORM t_fail('open to read'); END IF;
END $$;
SELECT t_as('b9850000-0000-0000-0000-000000000001'); SET ROLE authenticated;
DO $$ DECLARE x uuid; BEGIN
  BEGIN INSERT INTO ride_requests (pickup, destination, vehicle_type, payment_method, fare, status, user_id, service_type) VALUES ('A', 'B', 'Car', 'Cash', 1, 'searching', auth.uid(), 'own_car'); RAISE EXCEPTION 'FAIL: a driver at my price'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  INSERT INTO ride_requests (pickup, destination, vehicle_type, payment_method, fare, status, user_id, service_type, booking_mode, requested_hours, approved_hours, long_trip) VALUES ('A', 'B', 'Car', 'Cash', 1, 'searching', auth.uid(), 'own_car', 'hourly', 1, 1, '{"back":"stay","nights":9}') RETURNING id INTO x;
  IF (SELECT long_trip FROM ride_requests WHERE id = x) IS NOT NULL THEN RAISE EXCEPTION 'FAIL: nights written by the phone'; END IF;
  IF (SELECT fare FROM ride_requests WHERE id = x) <> 2000 THEN RAISE EXCEPTION 'FAIL: a driver by the hour: %', (SELECT fare FROM ride_requests WHERE id = x); END IF;
END $$; RESET ROLE; SELECT t_as('');

\echo '86. My car, your driver: three years of licence checked by the team, insurance declared by the owner and seen by the driver'
DO $$ DECLARE d uuid := 'b9860000-0000-0000-0000-00000000000d'; u uuid := 'b9860000-0000-0000-0000-000000000001'; o uuid := 'b9860000-0000-0000-0000-000000000002'; adm uuid := '00000000-0000-0000-0000-00000000000a';
  q record; x uuid; r jsonb; pin text; say text := 'The car is mine and its insurance covers another driver than me.';
BEGIN
  INSERT INTO auth.users (id, email) SELECT i, i || '@t.cm' FROM unnest(ARRAY[d, u, o]) i ON CONFLICT DO NOTHING;
  INSERT INTO profiles (id, full_name, role, country_code) VALUES (u, 'Own U', 'customer', 'CM'), (o, 'Own O', 'customer', 'CM') ON CONFLICT (id) DO UPDATE SET role = 'customer';
  INSERT INTO profiles (id, full_name, role, country_code, vehicle_type, vehicle_plate, provider_status, is_online) VALUES (d, 'Driver O', 'driver', 'CM', 'Car', 'LT 860 OC', 'active', true) ON CONFLICT (id) DO UPDATE SET role = 'driver', vehicle_type = 'Car', provider_status = 'active';
  -- The owner: no trip without a declaration, nor with an insurance that ends on the way.
  PERFORM t_as(u::text);
  SELECT * INTO q FROM quote_long_trip('CM', 4.0511, 9.7043, 2.9406, 9.9102, 2, 'stay', 3) WHERE service_type = 'own_car';
  BEGIN PERFORM book_long_trip(q.quote_id, 'Akwa', 'Kribi', 4.0511, 9.7043, 2.9406, 9.9102, 'Cash', 2, now() + interval '30 minutes'); PERFORM t_fail('booked without a declaration'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'DECLARATION%' THEN RAISE; END IF; END;
  BEGIN PERFORM declare_my_car('LT 1 A', 'Activa', current_date + 1, say, false); PERFORM t_fail('declared without agreeing'); EXCEPTION WHEN raise_exception THEN NULL; END;
  BEGIN PERFORM declare_my_car('LT 1 A', 'Activa', current_date - 1, say, true); PERFORM t_fail('insurance over'); EXCEPTION WHEN raise_exception THEN NULL; END;
  PERFORM declare_my_car('lt 777  zz', 'Activa', current_date + 1, say, true);
  BEGIN PERFORM book_long_trip(q.quote_id, 'Akwa', 'Kribi', 4.0511, 9.7043, 2.9406, 9.9102, 'Cash', 2, now() + interval '30 minutes'); PERFORM t_fail('insurance ends during the trip'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'INSURANCE%' THEN RAISE; END IF; END;
  PERFORM declare_my_car('lt 777  zz', 'Activa', current_date + 4, say, true);
  x := book_long_trip(q.quote_id, 'Akwa', 'Kribi', 4.0511, 9.7043, 2.9406, 9.9102, 'Cash', 2, now() + interval '30 minutes');
  IF owner_car(x) ->> 'plate' <> 'LT 777 ZZ' THEN PERFORM t_fail('plate: ' || (owner_car(x))::text); END IF;
  -- The driver: too recent, then waiting, then a file without a licence, then accepted.
  PERFORM t_as(d::text);
  BEGIN PERFORM own_car_apply((current_date - interval '2 years')::date); PERFORM t_fail('two years are enough'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'TOO_RECENT%' THEN RAISE; END IF; END;
  PERFORM own_car_apply((current_date - interval '5 years')::date);
  BEGIN PERFORM accept_ride(x); PERFORM t_fail('accepted before the check'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'NOT_SUITABLE%' THEN RAISE; END IF; END;
  BEGIN PERFORM admin_check_own_car_driver(d, true); PERFORM t_fail('checked himself'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM t_as(adm::text);
  BEGIN PERFORM admin_check_own_car_driver(d, true); PERFORM t_fail('no licence in the file'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'LICENCE_MISSING%' THEN RAISE; END IF; END;
  INSERT INTO provider_documents (provider_id, document_type, document_file_path, verification_status) VALUES (d, 'driving_licence', d || '/papers/l.jpg', 'verified');
  IF jsonb_array_length(admin_own_car_drivers()) < 1 THEN PERFORM t_fail('nobody to check'); END IF;
  PERFORM admin_check_own_car_driver(d, true);
  PERFORM t_as(d::text); PERFORM accept_ride(x);
  -- The PIN does not start the trip until the driver has seen the papers.
  PERFORM t_as(''); SELECT p.pin INTO pin FROM ride_pins p WHERE p.ride_id = x;
  PERFORM t_as(d::text); UPDATE ride_requests SET status = 'arrived' WHERE id = x;
  r := start_trip_with_pin(x, pin); IF r ->> 'reason' IS DISTINCT FROM 'CAR_CHECK' THEN PERFORM t_fail('started without looking: ' || r::text); END IF;
  PERFORM t_as(o::text); IF owner_car(x) IS NOT NULL THEN PERFORM t_fail('a stranger reads the plate'); END IF;
  BEGIN PERFORM confirm_owner_car(x); PERFORM t_fail('a stranger confirms'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM t_as(u::text); BEGIN PERFORM confirm_owner_car(x); PERFORM t_fail('the owner confirms for the driver'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM ask_stay(x, 5); PERFORM t_fail('nights after the insurance'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'INSURANCE%' THEN RAISE; END IF; END;
  PERFORM t_as(d::text); PERFORM confirm_owner_car(x); IF NOT (start_trip_with_pin(x, pin) ->> 'ok')::boolean THEN PERFORM t_fail('PIN after the check'); END IF;
  PERFORM t_as(u::text); IF jsonb_array_length(export_my_data() -> 'my_cars_by_trip') <> 1 THEN PERFORM t_fail('not in the export'); END IF;
  PERFORM t_as(''); UPDATE ride_requests SET status = 'completed' WHERE id = x;
  IF has_table_privilege('authenticated', 'ride_owner_cars', 'SELECT') OR has_table_privilege('authenticated', 'own_car_drivers', 'SELECT') OR has_function_privilege('authenticated', 'public.own_car_driver_ok(uuid)', 'EXECUTE') THEN PERFORM t_fail('open to read'); END IF;
END $$;

\echo '87. Discounts by themselves: who gets them, one at a time, paid by MboaExpress, inside the budget; the weather is written by the server only'
DO $$ DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; d uuid := 'b9870000-0000-0000-0000-00000000000d'; adm uuid := '00000000-0000-0000-0000-00000000000a'; q record; x uuid; n int; j jsonb;
  noon timestamptz := (date_trunc('week', now() AT TIME ZONE 'Africa/Douala') + interval '7 days 12 hours') AT TIME ZONE 'Africa/Douala';
BEGIN
  INSERT INTO auth.users (id, email) SELECT i, i || '@t.cm' FROM unnest(ARRAY[u, d]) i ON CONFLICT DO NOTHING;
  INSERT INTO profiles (id, full_name, role, country_code) VALUES (u, 'Disc U', 'customer', 'CM') ON CONFLICT (id) DO UPDATE SET role = 'customer';
  INSERT INTO profiles (id, full_name, role, country_code) VALUES (d, 'Disc D', 'driver', 'CM') ON CONFLICT (id) DO UPDATE SET role = 'driver';
  PERFORM t_as(u::text);
  BEGIN PERFORM admin_set_discounts(true, 1000000, '{}'); PERFORM t_fail('a passenger sets the discounts'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM t_as(adm::text); PERFORM admin_set_discounts(false, 100000, '{}');
  PERFORM t_as(u::text); SELECT * INTO q FROM quote_trip('CM', 4.0511, 9.7043, 4.0889, 9.7400, 1) z WHERE z.service_type = 'standard'; IF q.discount <> 0 THEN PERFORM t_fail('given while off'); END IF;
  PERFORM t_as(adm::text);
  BEGIN PERFORM admin_set_discounts(true, 100000, '{"first": {"on": true, "pct": 90, "max": 500}}'); PERFORM t_fail('90 percent'); EXCEPTION WHEN raise_exception THEN NULL; END;
  PERFORM admin_set_discounts(true, 100000, '{"first": {"on": true, "pct": 20, "max": 500}, "quiet": {"on": false, "pct": 5, "max": 300}}');
  -- A first trip: 20 percent on the price shown, the driver keeps the full price.
  PERFORM t_as(u::text); SELECT * INTO q FROM quote_trip('CM', 4.0511, 9.7043, 4.0889, 9.7400, 1) z WHERE z.service_type = 'standard';
  IF q.discount_rule <> 'first' OR q.discount <> least(500, round(q.total * 0.2 / 50) * 50) THEN PERFORM t_fail('first trip: ' || q::text); END IF;
  IF EXISTS (SELECT 1 FROM quote_trip('CM', 4.0511, 9.7043, 4.0889, 9.7400, 1) z WHERE z.discount > 0 AND z.service_type NOT IN ('moto', 'standard')) THEN PERFORM t_fail('on another service'); END IF;
  BEGIN PERFORM apply_promo(q.quote_id, 'AUTO-FIRST'); PERFORM t_fail('typed as a code'); EXCEPTION WHEN raise_exception THEN NULL; END;
  x := book_ride_from_quote(q.quote_id, 'Akwa', 'Bonamoussadi', 'Cash');
  IF NOT EXISTS (SELECT 1 FROM ride_requests r WHERE r.id = x AND r.fare = q.total - q.discount AND r.promo_amount = q.discount) THEN PERFORM t_fail('booked price'); END IF;
  -- Not twice at the same time; back after a cancellation.
  SELECT * INTO q FROM quote_trip('CM', 4.0511, 9.7043, 4.0889, 9.7400, 1) z WHERE z.service_type = 'standard'; IF q.discount <> 0 THEN PERFORM t_fail('first trip twice'); END IF;
  UPDATE ride_requests SET status = 'cancelled' WHERE id = x;
  SELECT * INTO q FROM quote_trip('CM', 4.0511, 9.7043, 4.0889, 9.7400, 1) z WHERE z.service_type = 'standard'; IF q.discount = 0 THEN PERFORM t_fail('lost by a cancellation'); END IF;
  -- The budget stops it, also between the price and the booking.
  PERFORM t_as(adm::text); PERFORM admin_set_discounts(true, 0, '{}'); PERFORM t_as(u::text);
  BEGIN PERFORM book_ride_from_quote(q.quote_id, 'Akwa', 'Bonamoussadi', 'Cash'); PERFORM t_fail('over the budget'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'QUOTE_EXPIRED%' THEN RAISE; END IF; END;
  PERFORM t_as(adm::text); PERFORM admin_set_discounts(true, 100000, '{"quiet": {"on": true, "pct": 5, "max": 300}}');
  -- The tenth trip, a month away, a quiet hour on a Monday at noon.
  PERFORM t_as(''); INSERT INTO ride_requests (user_id, driver_id, pickup, destination, fare, status, service_type, payment_method, completed_at) SELECT u, d, 'A', 'B', 1000, 'completed', 'standard', 'Cash', now() FROM generate_series(1, 9);
  SELECT rule INTO j FROM (SELECT to_jsonb(a.rule) AS rule FROM auto_discount(u, 'standard', 2000) a) z; IF j IS DISTINCT FROM '"regular"' THEN PERFORM t_fail('tenth trip: ' || coalesce(j::text, '-')); END IF;
  UPDATE ride_requests SET completed_at = now() - interval '40 days' WHERE user_id = u AND status = 'completed'; DELETE FROM ride_requests WHERE id IN (SELECT id FROM ride_requests WHERE user_id = u AND status = 'completed' LIMIT 1);
  IF (SELECT a.rule FROM auto_discount(u, 'standard', 2000) a) IS DISTINCT FROM 'back' THEN PERFORM t_fail('back after a month'); END IF;
  UPDATE ride_requests SET completed_at = now() WHERE user_id = u AND status = 'completed';
  IF (SELECT a.amount FROM auto_discount(u, 'standard', 2000, noon) a) IS DISTINCT FROM 100 OR EXISTS (SELECT 1 FROM auto_discount(u, 'standard', 2000, noon + interval '6 hours')) THEN PERFORM t_fail('quiet hours'); END IF;
  IF EXISTS (SELECT 1 FROM auto_discount(d, 'standard', 2000, noon)) THEN PERFORM t_fail('a driver gets one'); END IF;
  IF has_function_privilege('authenticated', 'public.auto_discount(uuid,text,integer,timestamptz,text,text)', 'EXECUTE') OR has_function_privilege('authenticated', 'public.keep_weather(uuid,jsonb,timestamptz)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.weather_turn(text,text)', 'EXECUTE') OR has_table_privilege('authenticated', 'city_weather', 'SELECT') THEN PERFORM t_fail('open to all'); END IF;
  -- One call at a time asks the weather service, then the answer is kept three hours.
  IF NOT (weather_turn('CM', 'Douala') ->> 'ask')::boolean OR (weather_turn('CM', 'Douala') ->> 'ask')::boolean THEN PERFORM t_fail('weather turns'); END IF;
  PERFORM keep_weather((weather_turn('CM', 'Douala') ->> 'id')::uuid, '[{"t": "x"}]', now()); IF (SELECT expires_at FROM city_weather LIMIT 1) < now() + interval '2 hours 59 minutes' THEN PERFORM t_fail('kept too short'); END IF;
END $$;

\echo '88. The radar: only the passenger sees how his own search goes'
DO $$ DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; o uuid := 'b9860000-0000-0000-0000-000000000002'; x uuid; j jsonb;
BEGIN
  PERFORM t_as(''); INSERT INTO ride_requests (user_id, pickup, destination, fare, status, service_type, payment_method, pickup_lat, pickup_lng) VALUES (u, 'A', 'B', 1000, 'searching', 'standard', 'Cash', 4.05, 9.7) RETURNING id INTO x;
  PERFORM t_as(u::text); j := ride_search(x); IF (j ->> 'km')::numeric NOT IN (3, 6, 15) THEN PERFORM t_fail('radius: ' || coalesce(j::text, '-')); END IF;
  PERFORM t_as(o::text); IF ride_search(x) IS NOT NULL THEN PERFORM t_fail('a stranger follows the search'); END IF;
  PERFORM t_as(''); UPDATE ride_requests SET status = 'cancelled' WHERE id = x;
  PERFORM t_as(u::text); IF ride_search(x) IS NOT NULL THEN PERFORM t_fail('after the end'); END IF;
  IF has_function_privilege('anon', 'public.ride_search(uuid)', 'EXECUTE') THEN PERFORM t_fail('open to visitors'); END IF;
END $$;

\echo '89. The road of a trip: only its two people, asked with limits, written by the server; no made-up driver outside the test project'
DO $$ DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; d uuid := 'b9870000-0000-0000-0000-00000000000d'; o uuid := 'b9860000-0000-0000-0000-000000000002'; x uuid; j jsonb; r record; flag jsonb := (SELECT value FROM app_settings WHERE key = 'demo_wallet_topups');
BEGIN
  PERFORM t_as(''); UPDATE route_gate SET last_at = '-infinity', n = 0;
  INSERT INTO user_locations (user_id, latitude, longitude, updated_at) VALUES (d, 4.06123456, 9.7, now() - interval '10 minutes') ON CONFLICT (user_id) DO UPDATE SET latitude = 4.06123456, longitude = 9.7, updated_at = now() - interval '10 minutes';
  INSERT INTO ride_requests (user_id, driver_id, pickup, destination, fare, status, service_type, payment_method, pickup_lat, pickup_lng, destination_lat, destination_lng) VALUES (u, d, 'A', 'B', 1000, 'accepted', 'standard', 'Cash', 4.05, 9.7, 4.08, 9.74) RETURNING id INTO x;
  PERFORM t_as(o::text); BEGIN PERFORM trip_route_context(x); PERFORM t_fail('a stranger asks for the road'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF EXISTS (SELECT 1 FROM trip_driver_position(x)) THEN PERFORM t_fail('a stranger sees the driver'); END IF;
  PERFORM t_as(u::text); j := trip_route_context(x);
  IF NOT (j ->> 'ask')::boolean OR j ->> 'leg' <> 'approach' OR j #>> '{from,0}' <> '4.0612' THEN PERFORM t_fail('first question: ' || j::text); END IF;
  PERFORM t_as(d::text); IF (trip_route_context(x) ->> 'ask')::boolean THEN PERFORM t_fail('asked twice at once'); END IF;
  PERFORM t_as(''); PERFORM keep_trip_route(x, 'approach', '[[4.0612, 9.7], [4.055, 9.7], [4.05, 9.7]]', 1.2, 3);
  PERFORM t_as(u::text); j := trip_route_context(x); IF (j ->> 'ask')::boolean OR jsonb_array_length(j -> 'points') <> 3 THEN PERFORM t_fail('kept road: ' || j::text); END IF;
  -- A driver who is no test driver never moves by himself, and nobody does outside the test project.
  PERFORM t_as(''); UPDATE trip_routes SET made_at = now() - interval '30 seconds' WHERE ride_id = x; INSERT INTO app_settings VALUES ('demo_wallet_topups', 'true') ON CONFLICT (key) DO UPDATE SET value = 'true';
  PERFORM t_as(u::text); SELECT * INTO r FROM trip_driver_position(x); IF r.simulated OR r.lat <> 4.06123456 THEN PERFORM t_fail('a real driver is simulated'); END IF;
  PERFORM t_as(''); UPDATE auth.users SET email = 'tester.driver99@mboa.test' WHERE id = d;
  PERFORM t_as(u::text); SELECT * INTO r FROM trip_driver_position(x); IF NOT r.simulated OR r.lat NOT BETWEEN 4.057 AND 4.0595 OR round(r.heading) <> 180 THEN PERFORM t_fail('simulated drive: ' || r::text); END IF;
  PERFORM t_as(''); UPDATE app_settings SET value = 'false' WHERE key = 'demo_wallet_topups';
  PERFORM t_as(u::text); SELECT * INTO r FROM trip_driver_position(x); IF r.simulated THEN PERFORM t_fail('simulated outside the test project'); END IF;
  -- The simulated car arrives by the rules of a real one; a real driver is never moved.
  PERFORM t_as(u::text); PERFORM simulated_step(x); IF (SELECT latitude FROM user_locations WHERE user_id = d) <> 4.06123456 THEN PERFORM t_fail('moved outside the test project'); END IF;
  PERFORM t_as(''); UPDATE app_settings SET value = 'true' WHERE key = 'demo_wallet_topups'; UPDATE trip_routes SET made_at = now() - interval '1 hour' WHERE ride_id = x;
  PERFORM t_as(o::text); PERFORM simulated_step(x); IF (SELECT status FROM ride_requests WHERE id = x) <> 'accepted' THEN PERFORM t_fail('a stranger moves the car'); END IF;
  PERFORM t_as(u::text); PERFORM simulated_step(x); IF (SELECT status FROM ride_requests WHERE id = x) <> 'arrived' THEN PERFORM t_fail('no arrival'); END IF;
  PERFORM t_as(''); UPDATE app_settings SET value = 'false' WHERE key = 'demo_wallet_topups';
  -- The day's limit.
  PERFORM t_as(''); UPDATE route_gate SET last_at = '-infinity', day = current_date, n = 1500; UPDATE ride_requests SET status = 'in_progress' WHERE id = x;
  PERFORM t_as(u::text); IF (trip_route_context(x) ->> 'ask')::boolean THEN PERFORM t_fail('over the daily limit'); END IF;
  PERFORM t_as(''); UPDATE route_gate SET n = 0; UPDATE ride_requests SET status = 'completed' WHERE id = x;
  PERFORM t_as(u::text); IF trip_route_context(x) IS NOT NULL THEN PERFORM t_fail('road after the trip'); END IF;
  PERFORM t_as(''); IF flag IS NULL THEN DELETE FROM app_settings WHERE key = 'demo_wallet_topups'; ELSE UPDATE app_settings SET value = flag WHERE key = 'demo_wallet_topups'; END IF;
  IF has_function_privilege('authenticated', 'public.keep_trip_route(uuid,text,jsonb,numeric,numeric)', 'EXECUTE') OR has_table_privilege('authenticated', 'trip_routes', 'SELECT') OR has_function_privilege('anon', 'public.trip_route_context(uuid,boolean)', 'EXECUTE') THEN PERFORM t_fail('open to all'); END IF;
END $$;

\echo '90. Trips booked ahead: told, reminded and given once; the PIN only when the driver is close; two on a moto only where allowed'
DO $$ DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; d uuid := 'b9870000-0000-0000-0000-00000000000d'; o uuid := 'b9860000-0000-0000-0000-000000000002'; adm uuid; x uuid; y uuid; j jsonb; flag jsonb := (SELECT value FROM app_settings WHERE key = 'demo_wallet_topups');
BEGIN
  SELECT id INTO adm FROM profiles WHERE role = 'admin' LIMIT 1;
  PERFORM t_as(''); UPDATE ride_requests SET status = 'cancelled' WHERE driver_id = d AND status IN ('accepted', 'arrived', 'in_progress'); UPDATE ride_requests SET status = 'cancelled' WHERE user_id = u AND status IN ('searching', 'accepted', 'arrived');
  DELETE FROM push_outbox; INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES (u, 'https://fcm.googleapis.com/t90u', 'k', 'a'), (d, 'https://fcm.googleapis.com/t90d', 'k', 'a') ON CONFLICT DO NOTHING;
  INSERT INTO ride_requests (user_id, driver_id, pickup, destination, fare, status, service_type, payment_method, pickup_lat, pickup_lng, destination_lat, destination_lng, scheduled_time) VALUES (u, NULL, 'Akwa, Douala', 'Bali, Douala', 1000, 'searching', 'standard', 'Cash', 4.05, 9.7, 4.04, 9.69, now() + interval '30 hours') RETURNING id INTO x;
  UPDATE ride_requests SET driver_id = d, status = 'accepted' WHERE id = x;
  IF (SELECT count(*) FROM push_outbox WHERE tag IN ('trip-' || left(x::text, 8), 'plan-' || left(x::text, 8))) < 2 THEN PERFORM t_fail('both sides told: ' || (SELECT count(*) FROM push_outbox)::text); END IF;
  PERFORM t_as(u::text); j := planned_trips(); IF j -> 0 ->> 'id' <> x::text OR j -> 0 #>> '{driver,id}' <> d::text THEN PERFORM t_fail('passenger list: ' || j::text); END IF;
  PERFORM t_as(d::text); j := planned_trips(); IF NOT (j -> 0 ->> 'mine')::boolean OR j::text LIKE '%full_name%' THEN PERFORM t_fail('driver list: ' || j::text); END IF;
  PERFORM t_as(o::text); IF planned_trips()::text LIKE '%' || x || '%' THEN PERFORM t_fail('a stranger sees the trip'); END IF;
  PERFORM t_as(u::text); IF pin_watch() IS NOT NULL THEN PERFORM t_fail('PIN a day early'); END IF;
  -- A second trip at the same hour is refused; an evening trip is not.
  PERFORM t_as(''); INSERT INTO ride_requests (user_id, pickup, destination, fare, status, service_type, payment_method, pickup_lat, pickup_lng, destination_lat, destination_lng, scheduled_time) VALUES (o, 'A', 'B', 1000, 'searching', 'standard', 'Cash', 4.05, 9.7, 4.04, 9.69, now() + interval '30 hours 20 minutes') RETURNING id INTO y;
  PERFORM t_as(d::text); BEGIN UPDATE ride_requests SET driver_id = d, status = 'accepted' WHERE id = y; IF FOUND THEN PERFORM t_fail('two trips at once'); END IF; EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'PLANNED%' THEN RAISE; END IF; END;
  PERFORM t_as(''); UPDATE ride_requests SET status = 'cancelled' WHERE id = y;
  -- The day before, once.
  SET LOCAL session_replication_role = replica; UPDATE ride_requests SET scheduled_time = now() + interval '23 hours', accepted_at = now() - interval '2 days' WHERE id = x; SET LOCAL session_replication_role = origin; DELETE FROM push_outbox;
  PERFORM scheduled_sweep(); PERFORM scheduled_sweep(); IF (SELECT count(*) FROM push_outbox WHERE tag = 'plan-' || left(x::text, 8)) <> 2 THEN PERFORM t_fail('day reminder: ' || (SELECT count(*) FROM push_outbox)::text); END IF;
  -- 20 km away: told to set off more than an hour before; nearby: not yet.
  UPDATE profiles SET is_online = true WHERE id = d; UPDATE ride_requests SET scheduled_time = now() + interval '80 minutes' WHERE id = x; UPDATE user_locations SET latitude = 4.055, longitude = 9.7, updated_at = now() WHERE user_id = d; DELETE FROM push_outbox;
  PERFORM scheduled_sweep(); IF EXISTS (SELECT 1 FROM push_outbox) THEN PERFORM t_fail('too early'); END IF;
  UPDATE user_locations SET latitude = 4.24, updated_at = now() WHERE user_id = d; PERFORM scheduled_sweep(); PERFORM scheduled_sweep(); IF (SELECT count(*) FROM push_outbox WHERE url = '/?open=navigation') <> 1 THEN PERFORM t_fail('set off'); END IF;
  -- Close to the pickup: one message, and the PIN comes out.
  UPDATE ride_requests SET scheduled_time = now() + interval '5 minutes' WHERE id = x; UPDATE user_locations SET latitude = 4.08, updated_at = now() WHERE user_id = d; DELETE FROM push_outbox;
  PERFORM t_as(u::text); j := pin_watch(); IF j ->> 'pin' IS NOT NULL OR (j ->> 'minutes')::int < 5 THEN PERFORM t_fail('PIN too early: ' || j::text); END IF;
  PERFORM t_as(''); UPDATE user_locations SET latitude = 4.0535, updated_at = now() WHERE user_id = d; UPDATE user_locations SET latitude = 4.0534, updated_at = now() WHERE user_id = d;
  IF (SELECT count(*) FROM push_outbox) <> 1 OR EXISTS (SELECT 1 FROM push_outbox b, ride_pins k WHERE k.ride_id = x AND b.body LIKE '%' || k.pin || '%') THEN PERFORM t_fail('near message'); END IF;
  PERFORM t_as(u::text); j := pin_watch(); IF j ->> 'pin' IS NULL OR (j ->> 'minutes')::int > 2 THEN PERFORM t_fail('no PIN: ' || j::text); END IF;
  PERFORM t_as(d::text); IF pin_watch() IS NOT NULL THEN PERFORM t_fail('the driver reads the PIN'); END IF;
  PERFORM t_as(o::text); IF pin_watch() IS NOT NULL THEN PERFORM t_fail('a stranger reads the PIN'); END IF;
  PERFORM t_as(''); UPDATE ride_requests SET status = 'cancelled' WHERE id = x;
  -- Passengers on a moto.
  DELETE FROM app_settings WHERE key = 'moto_people'; INSERT INTO app_settings VALUES ('demo_wallet_topups', 'false') ON CONFLICT (key) DO UPDATE SET value = 'false'; IF moto_people('CM') <> 1 THEN PERFORM t_fail('two on a moto before a decision'); END IF;
  PERFORM t_as(u::text); BEGIN PERFORM admin_set_moto_people('CM', 2); PERFORM t_fail('changed by a passenger'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM t_as(adm::text); PERFORM admin_set_moto_people('CM', 2); BEGIN PERFORM admin_set_moto_people('CM', 3); PERFORM t_fail('three on a moto'); EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'INVALID' THEN RAISE; END IF; END;
  PERFORM t_as(u::text); IF NOT EXISTS (SELECT 1 FROM quote_trip('CM', 4.0511, 9.7043, 4.0889, 9.7400, 2) z WHERE z.service_type = 'moto' AND z.capacity = 2) OR EXISTS (SELECT 1 FROM quote_trip('CM', 4.0511, 9.7043, 4.0889, 9.7400, 3) z WHERE z.service_type = 'moto') THEN PERFORM t_fail('price for two on a moto'); END IF;
  -- The second one pays; a price for one does not carry two.
  IF (SELECT z.total FROM quote_trip('CM', 4.0511, 9.7043, 4.0889, 9.7400, 2, '2027-03-01 11:00+01') z WHERE z.service_type = 'moto') IS DISTINCT FROM (SELECT (round(z.total * 1.5 / 50) * 50)::int FROM quote_trip('CM', 4.0511, 9.7043, 4.0889, 9.7400, 1, '2027-03-01 11:00+01') z WHERE z.service_type = 'moto') THEN PERFORM t_fail('second passenger price'); END IF;
  BEGIN PERFORM book_ride_from_quote((SELECT z.quote_id FROM quote_trip('CM', 4.0511, 9.7043, 4.0889, 9.7400, 1) z WHERE z.service_type = 'moto'), 'Akwa', 'Bonamoussadi', 'Cash', 2); PERFORM t_fail('two for the price of one'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'TOO_MANY%' THEN RAISE; END IF; END;
  BEGIN PERFORM admin_set_moto_second(0); PERFORM t_fail('supplement changed by a passenger'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM t_as(''); DELETE FROM app_settings WHERE key = 'moto_people'; IF flag IS NULL THEN DELETE FROM app_settings WHERE key = 'demo_wallet_topups'; ELSE UPDATE app_settings SET value = flag WHERE key = 'demo_wallet_topups'; END IF;
  IF has_function_privilege('anon', 'public.pin_watch()', 'EXECUTE') OR has_function_privilege('anon', 'public.planned_trips()', 'EXECUTE') OR has_table_privilege('authenticated', 'ride_near', 'SELECT') THEN PERFORM t_fail('open to all'); END IF;
END $$;

\echo '91. Company contracts: signed by the company, then by the team; the code gives access; the statement shows work trips only'
DO $$ DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; o uuid := 'b9860000-0000-0000-0000-000000000002'; d uuid := 'b9870000-0000-0000-0000-00000000000d'; adm uuid; x uuid; y uuid; c uuid; h text; k text; j jsonb; flag jsonb := (SELECT value FROM app_settings WHERE key = 'demo_wallet_topups');
  f jsonb := '{"name":"Brasserie <b>Test</b>","city":"Douala","contact_name":"Awa Ndi","contact_title":"Directrice","email":"a@b.cm","phone":"690000000"}';
BEGIN
  SELECT id INTO adm FROM profiles WHERE role = 'admin' LIMIT 1;
  PERFORM t_as(d::text); BEGIN PERFORM business_save(f); PERFORM t_fail('a driver opens a company'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM t_as(u::text); BEGIN PERFORM business_save(f - 'email'); PERFORM t_fail('incomplete'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'INCOMPLETE%' THEN RAISE; END IF; END;
  j := business_save(f); c := (j #>> '{contract,id}')::uuid; h := j #>> '{contract,body_hash}';
  IF j #>> '{account,name}' LIKE '%<%' OR j #>> '{account,code}' IS NOT NULL OR h <> encode(sha256(convert_to(j #>> '{contract,body}', 'UTF8')), 'hex') THEN PERFORM t_fail('contract: ' || left(j::text, 200)); END IF;
  BEGIN PERFORM business_sign(c, 'x', 'Awa Ndi', 'Directrice', 'Awa Ndi', true); PERFORM t_fail('another text'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'CHANGED%' THEN RAISE; END IF; END;
  BEGIN PERFORM business_sign(c, h, 'Awa Ndi', 'Directrice', 'Awa Ndi', false); PERFORM t_fail('no power to sign'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'AGREE%' THEN RAISE; END IF; END;
  PERFORM t_as(o::text); BEGIN PERFORM business_sign(c, h, 'Awa Ndi', 'Directrice', 'Awa Ndi', true); PERFORM t_fail('signed by a stranger'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM t_as(u::text); PERFORM business_sign(c, h, 'Awa Ndi', 'Directrice', 'awa ndi', true);
  BEGIN PERFORM business_save(f); PERFORM t_fail('changed after the signature'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'SIGNED%' THEN RAISE; END IF; END;
  BEGIN PERFORM admin_answer_business(c, true, 'X Y Z', 'CEO'); PERFORM t_fail('the company answers itself'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM t_as(''); BEGIN UPDATE business_contracts SET body = body || 'x' WHERE id = c; PERFORM t_fail('text changed'); EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'CONTRACT_FIXED' THEN RAISE; END IF; END;
  UPDATE app_settings SET value = jsonb_set(value, '{company,rccm}', '""') WHERE key = 'vendors';
  INSERT INTO app_settings VALUES ('demo_wallet_topups', 'false') ON CONFLICT (key) DO UPDATE SET value = 'false';
  PERFORM t_as(adm::text); BEGIN PERFORM admin_answer_business(c, true, 'Le Gérant', 'CEO'); PERFORM t_fail('signed before MboaExpress is registered'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'NOT_REGISTERED%' THEN RAISE; END IF; END;
  PERFORM t_as(''); UPDATE app_settings SET value = 'true' WHERE key = 'demo_wallet_topups';
  PERFORM t_as(adm::text); IF admin_answer_business(c, true, 'Le Gérant', 'CEO')::text LIKE '%"code"%' THEN PERFORM t_fail('the team reads the code'); END IF;
  PERFORM t_as(u::text); k := my_business() #>> '{account,code}'; IF length(k) <> 10 THEN PERFORM t_fail('code: ' || coalesce(k, '-')); END IF;
  PERFORM t_as(o::text); BEGIN PERFORM business_join('ABCDEFGHJK'); PERFORM t_fail('wrong code'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'WRONG_CODE%' THEN RAISE; END IF; END;
  j := business_join(lower(k)); IF j ->> 'role' <> 'member' OR j::text LIKE '%' || k || '%' THEN PERFORM t_fail('member view: ' || j::text); END IF;
  PERFORM t_as(''); INSERT INTO ride_requests (user_id, driver_id, pickup, destination, fare, status, service_type, payment_method) VALUES (o, d, 'Akwa, Rue 5', 'Bali, Rue 9', 1000, 'accepted', 'standard', 'Cash') RETURNING id INTO x;
  INSERT INTO ride_requests (user_id, driver_id, pickup, destination, fare, status, service_type, payment_method) VALUES (o, d, 'Home', 'Clinic', 1000, 'accepted', 'standard', 'Cash') RETURNING id INTO y;
  PERFORM t_as(o::text); PERFORM set_trip_purpose(x, true, 'Autre nom'); PERFORM t_as(''); UPDATE ride_requests SET status = 'completed', completed_at = now() WHERE id IN (x, y);
  IF business_statement(current_date) <> '[]' THEN PERFORM t_fail('statement for nobody'); END IF;
  PERFORM t_as(o::text); IF business_statement(current_date) <> '[]' THEN PERFORM t_fail('a member reads the statement'); END IF;
  PERFORM t_as(u::text); j := business_statement((now() AT TIME ZONE 'Africa/Douala')::date); IF jsonb_array_length(j) <> 1 OR j::text LIKE '%Rue%' OR j::text LIKE '%Clinic%' THEN PERFORM t_fail('statement: ' || j::text); END IF;
  PERFORM t_as(o::text); PERFORM business_leave(u); IF (SELECT count(*) FROM business_trips WHERE ride_id = x AND company LIKE 'Brasserie%') <> 1 THEN PERFORM t_fail('company of the trip'); END IF;
  PERFORM t_as(''); IF NOT EXISTS (SELECT 1 FROM business_members WHERE user_id = u) THEN PERFORM t_fail('a member removes the owner'); END IF;
  PERFORM t_as(u::text); PERFORM business_leave(o); PERFORM t_as(o::text); IF my_business() IS NOT NULL THEN PERFORM t_fail('still a member'); END IF;
  PERFORM t_as(''); IF flag IS NULL THEN DELETE FROM app_settings WHERE key = 'demo_wallet_topups'; ELSE UPDATE app_settings SET value = flag WHERE key = 'demo_wallet_topups'; END IF;
  IF has_table_privilege('authenticated', 'business_accounts', 'SELECT') OR has_function_privilege('authenticated', 'public.business_new_code(uuid)', 'EXECUTE') OR has_function_privilege('anon', 'public.business_join(text)', 'EXECUTE') THEN PERFORM t_fail('open to all'); END IF;
END $$;

\echo '92. A parcel: the size decides the vehicle, the code of the recipient ends the delivery, each one sees only what is needed'
DO $$ DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; d uuid := 'b9870000-0000-0000-0000-00000000000d'; o uuid := 'b9860000-0000-0000-0000-000000000002'; x uuid; j jsonb; c text; i int; ok jsonb := '{"item":"Cake","l":40,"w":40,"h":25,"kg":3,"n":1,"fragile":true,"to":"Paul","phone":"690 00 00 00"}';
BEGIN
  IF NOT parcel_fits('moto', 30, 50, 40, 10, 1) OR parcel_fits('moto', 60, 20, 20, 2, 1) OR parcel_fits('moto', 30, 30, 30, 21, 1) OR parcel_fits('moto', 45, 45, 50, 5, 1) OR parcel_fits('moto', 20, 20, 20, 5, 3) OR NOT parcel_fits('car', 85, 50, 20, 50, 1) OR parcel_fits('car', 190, 140, 20, 20, 1) THEN PERFORM t_fail('what fits'); END IF;
  PERFORM t_as(''); UPDATE ride_requests SET status = 'cancelled' WHERE driver_id = d AND status IN ('accepted', 'arrived', 'in_progress');
  INSERT INTO ride_requests (user_id, pickup, destination, fare, status, service_type, vehicle_type, delivery_vehicle, payment_method, pickup_lat, pickup_lng, destination_lat, destination_lng) VALUES (u, 'Akwa', 'Bali', 1300, 'searching', 'delivery', 'Moto', 'moto', 'Cash', 4.05, 9.7, 4.04, 9.69) RETURNING id INTO x;
  PERFORM t_as(o::text); BEGIN PERFORM set_parcel_details(x, ok); PERFORM t_fail('a stranger writes the parcel'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM t_as(u::text); BEGIN PERFORM set_parcel_details(x, ok || '{"l":120}'); PERFORM t_fail('too long for a moto'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'TOO_BIG%' THEN RAISE; END IF; END;
  BEGIN PERFORM set_parcel_details(x, ok || '{"l":"abc"}'); PERFORM t_fail('letters as a size'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'SIZE%' THEN RAISE; END IF; END;
  BEGIN PERFORM set_parcel_details(x, ok - 'phone'); PERFORM t_fail('no recipient'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'RECIPIENT%' THEN RAISE; END IF; END;
  PERFORM set_parcel_details(x, ok); c := parcel_of(x) ->> 'code'; IF c !~ '^[0-9]{4}$' THEN PERFORM t_fail('sender without a code'); END IF;
  PERFORM t_as(o::text); IF parcel_of(x) IS NOT NULL THEN PERFORM t_fail('a stranger sees the parcel'); END IF;
  PERFORM t_as(''); UPDATE ride_requests SET driver_id = d, status = 'accepted' WHERE id = x;
  PERFORM t_as(d::text); j := parcel_of(x); IF j ->> 'to' <> 'Paul' OR j ? 'code' THEN PERFORM t_fail('courier view: ' || j::text); END IF;
  PERFORM t_as(''); DELETE FROM channel_outbox; UPDATE ride_requests SET status = 'in_progress', started_at = now() - interval '10 minutes' WHERE id = x;
  IF (SELECT count(*) FROM channel_outbox WHERE body LIKE '%' || c || '%') <> 1 THEN PERFORM t_fail('SMS to the recipient'); END IF;
  -- Being near the address, or saying it is done, does not end it.
  UPDATE user_locations SET latitude = 4.04, longitude = 9.69, updated_at = now() WHERE user_id = d; IF (SELECT status FROM ride_requests WHERE id = x) <> 'in_progress' THEN PERFORM t_fail('ended by the position'); END IF;
  PERFORM t_as(d::text); BEGIN UPDATE ride_requests SET status = 'completed' WHERE id = x; PERFORM t_fail('ended without the code'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'CODE%' THEN RAISE; END IF; END;
  PERFORM t_as(o::text); BEGIN PERFORM finish_delivery(x, c); PERFORM t_fail('ended by a stranger'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM t_as(d::text); FOR i IN 1 .. 5 LOOP j := finish_delivery(x, 'zzzz'); END LOOP; IF finish_delivery(x, c) ->> 'reason' <> 'LOCKED' THEN PERFORM t_fail('codes can be tried for ever'); END IF;
  PERFORM t_as(''); UPDATE parcel_details SET locked_until = NULL WHERE ride_id = x;
  PERFORM t_as(d::text); IF NOT (finish_delivery(x, c) ->> 'ok')::boolean THEN PERFORM t_fail('right code refused'); END IF;
  IF (SELECT status FROM ride_requests WHERE id = x) <> 'completed' OR parcel_of(x) ? 'phone' THEN PERFORM t_fail('after the handover'); END IF;
  PERFORM t_as(''); UPDATE parcel_details SET created_at = now() - interval '31 days' WHERE ride_id = x; PERFORM parcel_forget(); IF (SELECT recipient_phone FROM parcel_details WHERE ride_id = x) <> '' THEN PERFORM t_fail('recipient kept too long'); END IF;
  IF has_table_privilege('authenticated', 'parcel_details', 'SELECT') OR has_function_privilege('authenticated', 'public.parcel_forget()', 'EXECUTE') OR has_function_privilege('anon', 'public.parcel_of(uuid)', 'EXECUTE') THEN PERFORM t_fail('open to all'); END IF;
END $$;

\echo '93. Address search: letters only, with limits, and no trace of who asked'
DO $$ DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; j jsonb;
BEGIN
  PERFORM t_as(''); UPDATE place_gate SET last_at = '-infinity', n = 0;
  PERFORM t_as(u::text); IF (place_question('ab', 'CM') ->> 'ask')::boolean OR (place_question('690 00 00 00', 'CM') ->> 'ask')::boolean THEN PERFORM t_fail('short text or a phone number leaves'); END IF;
  j := place_question('  Rue   Joffre ', 'cm'); IF NOT (j ->> 'ask')::boolean OR j ->> 'q' <> 'rue joffre' THEN PERFORM t_fail('question: ' || j::text); END IF;
  IF (place_question('rue foch', 'CM') ->> 'ask')::boolean THEN PERFORM t_fail('two questions in one second'); END IF;
  PERFORM t_as(''); PERFORM keep_places('rue joffre', 'CM', '[{"name":"Rue Joffre"}]'); UPDATE place_gate SET last_at = '-infinity';
  PERFORM t_as(u::text); j := place_question('rue joffre', 'CM'); IF (j ->> 'ask')::boolean OR jsonb_array_length(j -> 'places') <> 1 THEN PERFORM t_fail('kept answer'); END IF;
  PERFORM t_as(''); UPDATE place_askers SET n = 150 WHERE user_id = u; PERFORM t_as(u::text); IF (place_question('rue pau', 'CM') ->> 'ask')::boolean THEN PERFORM t_fail('no daily limit'); END IF;
  PERFORM t_as(''); IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'place_answers' AND column_name LIKE '%user%') OR has_table_privilege('authenticated', 'place_answers', 'SELECT') OR has_function_privilege('authenticated', 'public.keep_places(text,text,jsonb)', 'EXECUTE') OR has_function_privilege('anon', 'public.place_question(text,text)', 'EXECUTE') THEN PERFORM t_fail('open to all'); END IF;
END $$;

\echo '94. A trip booked ahead: a request until a driver accepts; the day, the time and the price that goes with them change before that only'
DO $$ DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; o uuid := 'b9860000-0000-0000-0000-000000000002'; x uuid; y uuid; j jsonb; day timestamptz := date_trunc('day', now() AT TIME ZONE 'Africa/Douala') AT TIME ZONE 'Africa/Douala' + interval '3 days'; i int; f int; cap fare_caps.id%TYPE;
BEGIN
  PERFORM t_as(''); INSERT INTO fare_caps (country_code, services, max_fare_day, max_fare_night, valid_from, authority, reference, max_increase_pct, decided_on) VALUES ('CM', '{standard}', 3000, 3500, current_date - 1, 'T', 'T94', 0, current_date - 1) RETURNING id INTO cap; INSERT INTO ride_requests (user_id, pickup, destination, fare, status, service_type, vehicle_type, payment_method, payment_status, pickup_lat, pickup_lng, destination_lat, destination_lng, scheduled_time, passenger_count) VALUES (u, 'A', 'B', 3000, 'searching', 'standard', 'Car', 'Cash', 'pay_on_arrival', 4.0511, 9.7043, 4.1400, 9.7900, day + interval '12 hours', 1) RETURNING id INTO x;
  INSERT INTO ride_plans (ride_id, first_time, announced_at) VALUES (x, day, now()) ON CONFLICT (ride_id) DO UPDATE SET announced_at = now();
  PERFORM t_as(o::text); BEGIN PERFORM trip_time_price(x, day); PERFORM t_fail('a stranger asks the price'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM change_trip_time(x, day + interval '14 hours'); PERFORM t_fail('a stranger changes the time'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM t_as(u::text); PERFORM change_trip_time(x, day + interval '2 days 14 hours');
  IF (SELECT scheduled_time FROM ride_requests WHERE id = x) <> day + interval '2 days 14 hours' OR (SELECT announced_at FROM ride_plans WHERE ride_id = x) IS NOT NULL THEN PERFORM t_fail('another day'); END IF;
  BEGIN PERFORM change_trip_time(x, now() - interval '1 hour'); PERFORM t_fail('in the past'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'TIME_NOT%' THEN RAISE; END IF; END;
  -- At night the ceiling is higher: the new price is shown and accepted, or nothing changes.
  j := trip_time_price(x, day + interval '23 hours'); f := (j ->> 'fare')::int; IF f <> 3500 OR NOT (j ->> 'can')::boolean THEN PERFORM t_fail('night price: ' || j::text); END IF;
  BEGIN PERFORM change_trip_time(x, day + interval '23 hours'); PERFORM t_fail('price not accepted'); EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'PRICE_CHANGED' THEN RAISE; END IF; END;
  PERFORM change_trip_time(x, day + interval '23 hours', f); IF (SELECT fare FROM ride_requests WHERE id = x) <> f THEN PERFORM t_fail('night fare'); END IF;
  PERFORM change_trip_time(x, day + interval '12 hours', 3000); IF (SELECT fare FROM ride_requests WHERE id = x) <> 3000 THEN PERFORM t_fail('back to the day fare'); END IF;
  -- Already paid: another price means cancel and book again.
  PERFORM t_as(''); UPDATE ride_requests SET payment_method = 'MboaExpress Wallet' WHERE id = x;
  PERFORM t_as(u::text); BEGIN PERFORM change_trip_time(x, day + interval '23 hours', f); PERFORM t_fail('paid trip at another price'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'PRICE_PAID%' THEN RAISE; END IF; END;
  FOR i IN 1 .. 2 LOOP PERFORM change_trip_time(x, day + interval '12 hours' + i * interval '15 minutes'); END LOOP;
  BEGIN PERFORM change_trip_time(x, day + interval '15 hours'); PERFORM t_fail('changed for ever'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'MOVED%' THEN RAISE; END IF; END;
  PERFORM t_as(''); UPDATE ride_requests SET status = 'cancelled' WHERE id = x; DELETE FROM fare_caps WHERE id = cap;
  IF has_function_privilege('authenticated', 'public.price_at(ride_requests,timestamptz)', 'EXECUTE') OR has_function_privilege('anon', 'public.change_trip_time(uuid,timestamptz,int)', 'EXECUTE') THEN PERFORM t_fail('open to all'); END IF;
END $$;

\echo '95. Carpool: alerts, one booking each, phone numbers only between people who travel together'
DO $$ DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; o uuid := 'b9860000-0000-0000-0000-000000000002'; w uuid := 'b9720004-0000-0000-0000-000000000001'; was text; x uuid; b uuid; n int;
BEGIN
  PERFORM t_as(''); SELECT status INTO was FROM country_services WHERE country_code = 'CM' AND service = 'coride'; UPDATE country_services SET status = 'on' WHERE country_code = 'CM' AND service = 'coride';
  IF city_of('Akwa, Douala') <> 'douala' OR city_of('Yaounde (Mvan)') <> 'yaounde' OR city_of('Nkongsamba') <> 'nkongsamba' THEN PERFORM t_fail('city_of'); END IF;
  PERFORM t_as(u::text); PERFORM coride_alert('Douala', 'Kribi', 2); PERFORM coride_alert('Douala', 'Kribi', 2);
  IF (SELECT count(*) FROM coride_alerts WHERE user_id = u) <> 1 THEN PERFORM t_fail('alert twice'); END IF;
  BEGIN FOR n IN 1 .. 6 LOOP PERFORM coride_alert('Douala', 'Ville ' || n); END LOOP; PERFORM t_fail('alerts without end'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'TOO_MANY%' THEN RAISE; END IF; END;
  PERFORM t_as(''); INSERT INTO corides (owner_id, pickup, destination, departure_time, total_seats, available_seats, price_per_seat) VALUES (w, 'Akwa, Douala', 'Kribi', now() + interval '50 minutes', 3, 3, 3000) RETURNING id INTO x;
  PERFORM t_as(u::text); INSERT INTO coride_bookings (coride_id, passenger_id, seats_booked) VALUES (x, u, 1) RETURNING id INTO b;
  BEGIN INSERT INTO coride_bookings (coride_id, passenger_id, seats_booked) VALUES (x, u, 1); PERFORM t_fail('two bookings in one car'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'ALREADY%' THEN RAISE; END IF; END;
  IF NOT coride_people() @> jsonb_build_array(jsonb_build_object('booking', b)) THEN PERFORM t_fail('passenger without the number'); END IF;
  PERFORM t_as(o::text); IF coride_people() @> jsonb_build_array(jsonb_build_object('booking', b)) THEN PERFORM t_fail('a stranger gets the numbers'); END IF;
  PERFORM t_as(''); IF coride_sweep() <> 2 OR coride_sweep() <> 0 THEN PERFORM t_fail('reminder'); END IF;
  UPDATE corides SET departure_time = now() - interval '7 hours' WHERE id = x; PERFORM t_as(u::text); IF coride_people() @> jsonb_build_array(jsonb_build_object('booking', b)) THEN PERFORM t_fail('numbers kept after the trip'); END IF;
  PERFORM t_as(''); PERFORM coride_sweep(); IF (SELECT status FROM corides WHERE id = x) <> 'departed' THEN PERFORM t_fail('still open after departure'); END IF;
  DELETE FROM corides WHERE id = x; DELETE FROM coride_alerts; UPDATE country_services SET status = was WHERE country_code = 'CM' AND service = 'coride';
END $$;
SET ROLE authenticated; SELECT t_as('b9860000-0000-0000-0000-000000000002');
DO $$ BEGIN BEGIN INSERT INTO coride_alerts (user_id, from_city, to_city) VALUES (auth.uid(), 'a1', 'b1'); PERFORM t_fail('alert written directly'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM count(*) FROM ride_care; PERFORM t_fail('care read directly'); EXCEPTION WHEN insufficient_privilege THEN NULL; END; END $$;
RESET ROLE;

\echo '96. Older people and teenagers: car only, hours, agreement of a parent, experienced driver, nothing told before acceptance'
DO $$ DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; o uuid := 'b9860000-0000-0000-0000-000000000002'; d uuid := 'b9720004-0000-0000-0000-000000000001'; x uuid; y uuid; day timestamptz := date_trunc('day', now() AT TIME ZONE 'Africa/Douala') AT TIME ZONE 'Africa/Douala' + interval '4 days'; demo jsonb;
BEGIN
  PERFORM t_as(u::text);
  BEGIN PERFORM prepare_ride_care('teen'); PERFORM t_fail('teenager without a parent'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'GUARDIAN%' THEN RAISE; END IF; END;
  PERFORM prepare_ride_care('teen', '{door}', true); PERFORM t_as('');
  BEGIN INSERT INTO ride_requests (user_id, pickup, destination, fare, status, service_type, vehicle_type, payment_status, scheduled_time) VALUES (u, 'A', 'B', 900, 'searching', 'moto', 'Moto', 'pay_on_arrival', day + interval '12 hours'); PERFORM t_fail('teenager on a moto'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'CARE_CAR%' THEN RAISE; END IF; END;
  BEGIN INSERT INTO ride_requests (user_id, pickup, destination, fare, status, service_type, vehicle_type, payment_status, scheduled_time) VALUES (u, 'A', 'B', 900, 'searching', 'standard', 'Car', 'pay_on_arrival', day + interval '22 hours'); PERFORM t_fail('teenager at night'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'CARE_HOURS%' THEN RAISE; END IF; END;
  INSERT INTO ride_requests (user_id, pickup, destination, fare, status, service_type, vehicle_type, payment_status, scheduled_time) VALUES (u, 'A', 'B', 900, 'searching', 'standard', 'Car', 'pay_on_arrival', day + interval '12 hours') RETURNING id INTO x;
  IF EXISTS (SELECT 1 FROM care_next WHERE user_id = u) OR (SELECT needs FROM ride_care WHERE ride_id = x) <> '{}' THEN PERFORM t_fail('care not taken'); END IF;
  BEGIN UPDATE ride_requests SET scheduled_time = day + interval '23 hours' WHERE id = x; PERFORM t_fail('moved to the night'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'CARE_HOURS%' THEN RAISE; END IF; END;
  -- The next booking is an ordinary one.
  INSERT INTO ride_requests (user_id, pickup, destination, fare, status, service_type, vehicle_type, payment_status) VALUES (o, 'A', 'B', 900, 'searching', 'standard', 'Car', 'pay_on_arrival') RETURNING id INTO y;
  IF EXISTS (SELECT 1 FROM ride_care WHERE ride_id = y) THEN PERFORM t_fail('care on another trip'); END IF;
  SELECT value INTO demo FROM app_settings WHERE key = 'demo_wallet_topups'; UPDATE app_settings SET value = 'false' WHERE key = 'demo_wallet_topups';
  UPDATE profiles SET rating = 4.9, total_trips = 2 WHERE id = d; IF care_driver_ok(x, d) OR NOT care_driver_ok(y, d) THEN PERFORM t_fail('new driver with a teenager'); END IF;
  UPDATE profiles SET total_trips = 80 WHERE id = d; IF NOT care_driver_ok(x, d) THEN PERFORM t_fail('experienced driver refused'); END IF;
  UPDATE profiles SET rating = 4.1 WHERE id = d; BEGIN UPDATE ride_requests SET driver_id = d WHERE id = x; PERFORM t_fail('badly rated driver with a teenager'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'NOT_SUITABLE%' THEN RAISE; END IF; END;
  IF demo IS NOT NULL THEN UPDATE app_settings SET value = demo WHERE key = 'demo_wallet_topups'; END IF;
  PERFORM t_as(d::text); IF ride_care_of(x) IS NOT NULL THEN PERFORM t_fail('told before acceptance'); END IF;
  PERFORM t_as(u::text); IF ride_care_of(x) ->> 'kind' <> 'teen' THEN PERFORM t_fail('the parent sees it'); END IF;
  PERFORM t_as(''); UPDATE ride_requests SET status = 'cancelled' WHERE id IN (x, y); PERFORM care_forget(); IF EXISTS (SELECT 1 FROM ride_care WHERE ride_id = x) THEN PERFORM t_fail('care kept'); END IF;
END $$;

\echo '97. Cancelled on the way: decided on facts, shown before, paid to the other side, nothing kept by us'
DO $$ DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; o uuid := 'b9860000-0000-0000-0000-000000000002'; d uuid := 'b9720004-0000-0000-0000-000000000001'; was jsonb; x uuid; c jsonb; bu int; bd int; k int;
BEGIN
  PERFORM t_as(''); SELECT value INTO was FROM app_settings WHERE key = 'no_show'; UPDATE app_settings SET value = value || '{"enabled": true}' WHERE key = 'no_show';
  DELETE FROM no_shows WHERE user_id = u; DELETE FROM driver_cancels WHERE driver_id = d; DELETE FROM user_locations WHERE user_id = d;
  UPDATE profiles SET wallet_balance = 5000 WHERE id IN (u, d); UPDATE ride_requests SET status = 'cancelled' WHERE (user_id = u OR driver_id = d) AND status IN ('searching', 'accepted', 'arrived');
  UPDATE profiles SET wallet_balance = 5000 WHERE id IN (u, d);
  SET LOCAL session_replication_role = replica;
  INSERT INTO ride_requests (user_id, driver_id, pickup, destination, fare, status, service_type, vehicle_type, payment_method, payment_status, pickup_lat, pickup_lng, destination_lat, destination_lng, accepted_at)
  VALUES (u, d, 'Akwa, Douala', 'Bali', 2000, 'accepted', 'standard', 'Car', 'MboaExpress Wallet', 'paid', 4.0500, 9.7000, 4.0300, 9.6900, now() - interval '6 minutes') RETURNING id INTO x;
  INSERT INTO ride_approach (ride_id, driver_id, start_m, at) VALUES (x, d, 3000, now() - interval '6 minutes');
  SET LOCAL session_replication_role = origin;
  INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description, ride_id) VALUES (u, 'debit', 'Wallet', 2000, 'completed', 'T97-1', 'Ride', x);
  -- No position of the driver: free.
  PERFORM t_as(u::text); IF cancel_preview(x) ->> 'why' <> 'no_proof' THEN PERFORM t_fail('no position: ' || cancel_preview(x)::text); END IF;
  PERFORM t_as(''); INSERT INTO user_locations (user_id, latitude, longitude) VALUES (d, 4.0770, 9.7000);
  PERFORM t_as(u::text); IF cancel_preview(x) ->> 'why' <> 'driver_not_moving' THEN PERFORM t_fail('driver who stays: ' || cancel_preview(x)::text); END IF;
  PERFORM t_as(''); UPDATE user_locations SET latitude = 4.0590, updated_at = now() WHERE user_id = d;
  PERFORM t_as(u::text); c := cancel_preview(x); IF c ->> 'why' <> 'on_the_way' OR (c ->> 'fee')::int NOT BETWEEN 200 AND 500 THEN PERFORM t_fail('on the way: ' || c::text); END IF;
  IF cancel_preview(x, 'driver_asked') ->> 'why' <> 'driver_asked' THEN PERFORM t_fail('the driver asked'); END IF;
  PERFORM t_as(''); UPDATE ride_approach SET at = now() - interval '50 minutes' WHERE ride_id = x; PERFORM t_as(u::text); IF cancel_preview(x) ->> 'why' <> 'driver_late' THEN PERFORM t_fail('late driver: ' || cancel_preview(x)::text); END IF;
  PERFORM t_as(''); UPDATE ride_approach SET at = now() - interval '6 minutes' WHERE ride_id = x;
  PERFORM t_as(o::text); BEGIN PERFORM cancel_preview(x); PERFORM t_fail('a stranger asks'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  -- The driver: a reason believed twice, then a fee; and the passenger gets it.
  PERFORM t_as(d::text); IF cancel_preview(x, 'Breakdown') ->> 'why' <> 'excused' OR (cancel_preview(x, 'Too far or traffic') ->> 'fee')::int <> 400 THEN PERFORM t_fail('driver preview: ' || cancel_preview(x, 'Too far or traffic')::text); END IF;
  -- The passenger cancels: the driver gets exactly what is kept.
  PERFORM t_as(u::text); PERFORM cancel_ride(x, 'customer_cancelled');
  SELECT wallet_balance INTO bu FROM profiles WHERE id = u; SELECT wallet_balance INTO bd FROM profiles WHERE id = d;
  IF (SELECT kind || fee FROM no_shows WHERE ride_id = x) IS DISTINCT FROM 'on_the_way' || (c ->> 'fee') OR bd <> 5000 + (c ->> 'fee')::int THEN PERFORM t_fail('fee of the passenger: ' || coalesce((SELECT kind || fee FROM no_shows WHERE ride_id = x), '-') || ' driver ' || bd); END IF;
  -- The driver gives a trip back.
  PERFORM t_as(''); UPDATE profiles SET wallet_balance = 5000 WHERE id IN (u, d); SET LOCAL session_replication_role = replica;
  INSERT INTO ride_requests (user_id, driver_id, pickup, destination, fare, status, service_type, vehicle_type, payment_method, payment_status, pickup_lat, pickup_lng, destination_lat, destination_lng, accepted_at)
  VALUES (u, d, 'Akwa, Douala', 'Bali', 2000, 'accepted', 'standard', 'Car', 'Cash', 'pay_on_arrival', 4.0500, 9.7000, 4.0300, 9.6900, now() - interval '6 minutes') RETURNING id INTO x;
  SET LOCAL session_replication_role = origin;
  -- In cash nothing is taken from the passenger, and the page says that it counts.
  PERFORM t_as(''); INSERT INTO ride_approach (ride_id, driver_id, start_m, at) VALUES (x, d, 3000, now() - interval '6 minutes'); UPDATE user_locations SET updated_at = now() WHERE user_id = d;
  PERFORM t_as(u::text); c := cancel_preview(x); IF (c ->> 'fee')::int <> 0 OR NOT (c ->> 'counts')::boolean THEN PERFORM t_fail('cash: ' || c::text); END IF;
  PERFORM t_as(d::text); PERFORM release_ride(x, 'Too far or traffic');
  IF (SELECT wallet_balance FROM profiles WHERE id = d) <> 4600 OR (SELECT wallet_balance FROM profiles WHERE id = u) <> 5400 THEN PERFORM t_fail('fee of the driver'); END IF;
  PERFORM t_as(u::text); BEGIN PERFORM admin_waive_driver_cancel((SELECT id FROM driver_cancels LIMIT 1), 'test'); PERFORM t_fail('waived by anyone'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM t_as(''); UPDATE ride_requests SET status = 'cancelled' WHERE id = x; DELETE FROM user_locations WHERE user_id = d; DELETE FROM no_shows WHERE user_id = u; UPDATE app_settings SET value = was WHERE key = 'no_show';
  -- Switched off, nobody pays.
  IF NOT coalesce((was ->> 'enabled')::boolean, false) AND (SELECT cancel_call(r, 'driver', 'x') ->> 'why' FROM ride_requests r WHERE id = x) <> 'off' THEN PERFORM t_fail('fees while off'); END IF;
END $$;

\echo '98. Full scan: no fee without a proof, no way round by WhatsApp, honest carpool offers, reviews without names, data kept as announced'
DO $$ DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; o uuid := 'b9860000-0000-0000-0000-000000000002'; d uuid := 'b9720004-0000-0000-0000-000000000001'; was jsonb; st text; x uuid; y uuid; n int; r record;
BEGIN
  PERFORM t_as(''); SELECT value INTO was FROM app_settings WHERE key = 'no_show'; UPDATE app_settings SET value = value || '{"enabled": true}' WHERE key = 'no_show';
  DELETE FROM user_locations WHERE user_id = d; UPDATE profiles SET phone = '+237699123987', wallet_balance = 5000 WHERE id = u; UPDATE profiles SET vehicle_plate = 'LT 777 ZZ' WHERE id = d;
  UPDATE ride_requests SET status = 'cancelled' WHERE user_id = u AND status IN ('searching', 'accepted', 'arrived');
  SET LOCAL session_replication_role = replica;
  INSERT INTO ride_requests (user_id, driver_id, pickup, destination, fare, status, service_type, vehicle_type, payment_method, payment_status, pickup_lat, pickup_lng, accepted_at, arrived_at)
  VALUES (u, d, 'Akwa', 'Bali', 2000, 'arrived', 'standard', 'Car', 'MboaExpress Wallet', 'paid', 4.05, 9.70, now() - interval '20 minutes', now() - interval '15 minutes') RETURNING id INTO x;
  SET LOCAL session_replication_role = origin;
  -- "Arrived" with the position switched off: nothing to pay.
  PERFORM t_as(u::text); IF cancel_preview(x) ->> 'why' <> 'no_proof' THEN PERFORM t_fail('waiting fee without a position: ' || cancel_preview(x)::text); END IF;
  PERFORM t_as(''); INSERT INTO ride_near (ride_id) VALUES (x); PERFORM t_as(u::text); IF cancel_preview(x) ->> 'why' <> 'waiting' THEN PERFORM t_fail('driver really there'); END IF;
  -- The same trip cancelled by WhatsApp: the fee is not avoided, nor taken by surprise.
  PERFORM t_as(''); IF channel_user('+237699123987') = u AND ((channel_cancel('+237699123987') ->> 'fee')::int IS DISTINCT FROM 500 OR (SELECT status FROM ride_requests WHERE id = x) <> 'arrived') THEN PERFORM t_fail('fee avoided by WhatsApp'); END IF;
  -- A position that jumps 20 km in a minute proves nothing.
  UPDATE ride_requests SET status = 'cancelled' WHERE id = x; DELETE FROM no_shows WHERE ride_id = x; SET LOCAL session_replication_role = replica;
  INSERT INTO ride_requests (user_id, driver_id, pickup, destination, fare, status, service_type, vehicle_type, payment_method, payment_status, pickup_lat, pickup_lng, accepted_at)
  VALUES (u, d, 'Akwa', 'Bali', 2000, 'accepted', 'standard', 'Car', 'MboaExpress Wallet', 'paid', 4.05, 9.70, now() - interval '5 minutes') RETURNING id INTO x;
  INSERT INTO ride_approach (ride_id, driver_id, start_m, at) VALUES (x, d, 20000, now() - interval '5 minutes'); INSERT INTO user_locations (user_id, latitude, longitude) VALUES (d, 4.051, 9.70);
  SET LOCAL session_replication_role = origin;
  PERFORM t_as(u::text); IF cancel_preview(x) ->> 'why' <> 'no_proof' THEN PERFORM t_fail('invented position: ' || cancel_preview(x)::text); END IF;
  PERFORM t_as(''); UPDATE ride_requests SET status = 'cancelled' WHERE id = x; DELETE FROM user_locations WHERE user_id = d; UPDATE app_settings SET value = was WHERE key = 'no_show';
  -- Carpool.
  SELECT status INTO st FROM country_services WHERE country_code = 'CM' AND service = 'coride'; UPDATE country_services SET status = 'on' WHERE country_code = 'CM' AND service = 'coride';
  UPDATE profiles SET role = 'driver', provider_status = 'active', full_name = 'Paul Essomba' WHERE id = d; DELETE FROM corides WHERE owner_id = d;
  PERFORM t_as(d::text); INSERT INTO corides (owner_id, owner_name, pickup, destination, departure_time, total_seats, available_seats, price_per_seat) VALUES (d, 'Ministre', 'Akwa, Douala', 'Kribi', now() + interval '1 day', 3, 9, 3000) RETURNING id INTO y;
  IF (SELECT owner_name || available_seats FROM corides WHERE id = y) <> 'Paul E.3' THEN PERFORM t_fail('offer lies: ' || (SELECT owner_name || available_seats FROM corides WHERE id = y)); END IF;
  BEGIN INSERT INTO corides (owner_id, pickup, destination, departure_time, total_seats, price_per_seat) VALUES (d, 'Akwa', 'Kribi', now() + interval '1 day', 3, -5); PERFORM t_fail('negative price'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'PRICE%' THEN RAISE; END IF; END;
  DELETE FROM coride_bookings WHERE passenger_id = u;
  PERFORM t_as(u::text); INSERT INTO coride_bookings (coride_id, passenger_id, seats_booked) VALUES (y, u, 1);
  IF coride_people() ->> 0 NOT LIKE '%LT 777 ZZ%' THEN PERFORM t_fail('passenger without the plate'); END IF;
  FOR n IN 1 .. 5 LOOP PERFORM cancel_coride_seat(id) FROM coride_bookings WHERE coride_id = y AND passenger_id = u AND status = 'confirmed'; INSERT INTO coride_bookings (coride_id, passenger_id, seats_booked) VALUES (y, u, 1); END LOOP;
  PERFORM cancel_coride_seat(id) FROM coride_bookings WHERE coride_id = y AND passenger_id = u AND status = 'confirmed';
  BEGIN INSERT INTO coride_bookings (coride_id, passenger_id, seats_booked) VALUES (y, u, 1); PERFORM t_fail('numbers collected'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'TOO_MANY_BOOKINGS%' THEN RAISE; END IF; END;
  PERFORM t_as(''); UPDATE corides SET departure_time = now() - interval '1 day' WHERE id = y; PERFORM set_config('t.y', y::text, true);
  UPDATE country_services SET status = st WHERE country_code = 'CM' AND service = 'coride';
  -- Addresses of a trip booked long ahead are still there the day it takes place.
  SET LOCAL session_replication_role = replica;
  INSERT INTO ride_requests (user_id, pickup, destination, fare, status, service_type, vehicle_type, payment_status, pickup_lat, pickup_lng, created_at, scheduled_time) VALUES (u, 'A', 'B', 900, 'searching', 'standard', 'Car', 'pay_on_arrival', 4.05, 9.7, now() - interval '100 days', now() + interval '1 day') RETURNING id INTO x;
  SET LOCAL session_replication_role = origin; PERFORM purge_expired_personal_data(); IF (SELECT pickup_lat FROM ride_requests WHERE id = x) IS NULL THEN PERFORM t_fail('addresses erased before the trip'); END IF; UPDATE ride_requests SET status = 'cancelled' WHERE id = x;
  SET LOCAL ROLE authenticated; PERFORM t_as(o::text);
  IF EXISTS (SELECT 1 FROM corides WHERE id = current_setting('t.y')::uuid) THEN PERFORM t_fail('past departure public'); END IF;
  IF EXISTS (SELECT 1 FROM ride_reviews WHERE reviewer_id IS DISTINCT FROM auth.uid() AND driver_id IS DISTINCT FROM auth.uid()) THEN PERFORM t_fail('reviews of others with their ids'); END IF;
  IF EXISTS (SELECT 1 FROM public_driver_profiles WHERE full_name ~ ' .*[^.]$') THEN PERFORM t_fail('full names of drivers public'); END IF;
END $$;

\echo '99. Reviews on several points, points for passengers, the parcel code from the first day'
DO $$ DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; o uuid := 'b9860000-0000-0000-0000-000000000002'; d uuid := 'b9720004-0000-0000-0000-000000000001'; x uuid; q uuid; pt uuid; j jsonb; c text; c2 text; was jsonb; wasd jsonb; n int; bal int; v uuid; s uuid; r record;
BEGIN
  PERFORM t_as(''); SELECT value INTO was FROM app_settings WHERE key = 'points'; SELECT value INTO wasd FROM app_settings WHERE key = 'discounts';
  UPDATE app_settings SET value = value || '{"enabled": true}' WHERE key = 'points'; UPDATE app_settings SET value = value || '{"enabled": false}' WHERE key = 'discounts';
  UPDATE profiles SET role = 'customer', full_name = 'Awa Test' WHERE id = u; UPDATE profiles SET role = 'driver', provider_status = 'active' WHERE id = d; DELETE FROM ride_reviews WHERE driver_id = d; DELETE FROM passenger_points WHERE user_id = u;
  IF (SELECT rating_count FROM profiles WHERE id = d) <> 0 THEN PERFORM t_fail('count after deletion'); END IF;
  -- Three reviews: the server works out the averages, whatever the phone sends.
  FOR n IN 1 .. 3 LOOP
    PERFORM t_as(''); SET LOCAL session_replication_role = replica;
    INSERT INTO ride_requests (user_id, driver_id, pickup, destination, fare, status, service_type, vehicle_type, payment_method, payment_status, completed_at) VALUES (u, d, 'Akwa', 'Bali', 2000, 'completed', 'standard', 'Car', 'Cash', 'paid', now()) RETURNING id INTO x;
    SET LOCAL session_replication_role = origin; PERFORM t_as(u::text);
    INSERT INTO ride_reviews (ride_id, reviewer_id, rating, punctual, courtesy, driving, vehicle, score) VALUES (x, u, 1, 5, 4, 5, 4, 1.0);
    IF n = 2 AND (SELECT rating FROM profiles WHERE id = d) <> 5.0 THEN PERFORM t_fail('note shown after two reviews'); END IF;
  END LOOP;
  SELECT * INTO r FROM profiles WHERE id = d; IF r.rating <> 4.5 OR r.rating_count <> 3 OR (r.rating_parts ->> 'courtesy')::numeric <> 4.0 THEN PERFORM t_fail('average: ' || r.rating || ' ' || r.rating_parts::text); END IF;
  PERFORM t_as(''); SET LOCAL session_replication_role = replica; INSERT INTO ride_requests (user_id, driver_id, pickup, destination, fare, status, service_type, vehicle_type, completed_at) VALUES (u, d, 'A', 'B', 900, 'completed', 'standard', 'Car', now()) RETURNING id INTO x; SET LOCAL session_replication_role = origin; PERFORM t_as(u::text);
  BEGIN INSERT INTO ride_reviews (ride_id, reviewer_id, rating, driving) VALUES (x, u, 5, 9); PERFORM t_fail('nine stars'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'INVALID_RATING%' THEN RAISE; END IF; END;
  -- Points: earned once, when the trip is finished and paid.
  PERFORM t_as(''); SET LOCAL session_replication_role = replica; INSERT INTO ride_requests (user_id, driver_id, pickup, destination, fare, status, service_type, vehicle_type, payment_method, payment_status) VALUES (u, d, 'Akwa', 'Bali', 3000, 'completed', 'standard', 'Car', 'Cash', 'pay_on_arrival') RETURNING id INTO x; SET LOCAL session_replication_role = origin;
  IF points_balance(u) <> 0 THEN PERFORM t_fail('points before payment'); END IF;
  UPDATE ride_requests SET payment_status = 'paid' WHERE id = x; UPDATE ride_requests SET payment_status = 'pending' WHERE id = x; UPDATE ride_requests SET payment_status = 'paid' WHERE id = x;
  IF points_balance(u) <> 60 THEN PERFORM t_fail('60 points once, not ' || points_balance(u)); END IF;
  -- Used on a trip: 50 % at most, by steps of 50, and never by somebody else.
  INSERT INTO ride_quotes (user_id, country_code, service_type, total, capacity, distance_km, duration_min, is_intercity, expires_at) VALUES (u, 'CM', 'standard', 1500, 4, 3, 10, false, now() + interval '10 minutes') RETURNING id INTO q;
  PERFORM t_as(u::text); BEGIN PERFORM use_points(q, true); PERFORM t_fail('60 points used'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'POINTS_NONE%' THEN RAISE; END IF; END;
  PERFORM t_as(''); INSERT INTO passenger_points (user_id, points, kind) VALUES (u, 900, 'trip');
  PERFORM t_as(o::text); BEGIN PERFORM use_points(q, true); PERFORM t_fail('points on the quote of another'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'QUOTE_NOT_FOUND%' THEN RAISE; END IF; END;
  PERFORM t_as(u::text); j := use_points(q, true); IF (j ->> 'discount')::int <> 750 THEN PERFORM t_fail('half of the trip: ' || j::text); END IF;
  PERFORM t_as(''); SELECT id INTO pt FROM promotions WHERE auto_rule = 'points'; UPDATE ride_requests SET status = 'cancelled' WHERE user_id = u AND status IN ('searching', 'accepted', 'arrived'); DELETE FROM no_shows WHERE user_id = u;
  PERFORM t_as(u::text); x := book_ride_from_quote(q, 'Akwa', 'Bali', 'Cash');
  IF (SELECT fare FROM ride_requests WHERE id = x) <> 750 OR points_balance(u) <> 210 THEN PERFORM t_fail('booking with points: ' || points_balance(u)); END IF;
  -- The same points cannot pay two trips, and they come back after a cancellation.
  PERFORM t_as(''); INSERT INTO ride_quotes (user_id, country_code, service_type, total, capacity, distance_km, duration_min, is_intercity, expires_at, promo_id, promo_amount) VALUES (u, 'CM', 'standard', 1500, 4, 3, 10, false, now() + interval '10 minutes', pt, 750) RETURNING id INTO q;
  IF promo_discount(pt, u, 'standard', 1500) <> 200 THEN PERFORM t_fail('points spent twice'); END IF;
  -- The driver of a cash trip receives the difference.
  SELECT coalesce(wallet_balance, 0) INTO bal FROM profiles WHERE id = d; SET LOCAL session_replication_role = replica; UPDATE ride_requests SET driver_id = d, status = 'in_progress' WHERE id = x; SET LOCAL session_replication_role = origin;
  UPDATE ride_requests SET status = 'completed' WHERE id = x;
  IF NOT EXISTS (SELECT 1 FROM wallet_transactions WHERE ride_id = x AND user_id = d AND method = 'Discount' AND amount = 750) THEN PERFORM t_fail('driver not paid for the points'); END IF;
  IF discounts_spent() > (SELECT coalesce(sum(u2.amount), 0) FROM promotion_uses u2 WHERE u2.promotion_id <> pt) THEN PERFORM t_fail('points in the budget of the discounts'); END IF;
  UPDATE promotion_uses SET state = 'released' WHERE ride_id = x; IF points_balance(u) <> 960 THEN PERFORM t_fail('points not given back'); END IF;
  UPDATE passenger_points SET created_at = now() - interval '7 months' WHERE user_id = u; PERFORM points_sweep(); PERFORM points_sweep(); IF points_balance(u) <> 0 OR (SELECT count(*) FROM passenger_points WHERE user_id = u AND kind = 'expired') <> 1 THEN PERFORM t_fail('points without end'); END IF;
  -- Parcel: the code is there from the registration, the same at the door, new after a courier gives up.
  SELECT forwarder_id INTO v FROM parcel_shipments LIMIT 1;
  IF v IS NOT NULL THEN
    SET LOCAL session_replication_role = replica; INSERT INTO parcel_shipments (ref, forwarder_id, sender_name, recipient_name, recipient_phone, recipient_user_id, description, weight_kg, status, origin, delivery_mode) VALUES ('P-TEST99', v, 'Paul', 'Awa', '+237699123987', u, 'clothes', 3, 'booked', 'booked', 'home') RETURNING id INTO s; SET LOCAL session_replication_role = origin;
    IF EXISTS (SELECT 1 FROM parcel_codes WHERE shipment_id = s) THEN PERFORM t_fail('code before registration'); END IF;
    UPDATE parcel_shipments SET status = 'received_origin' WHERE id = s; SELECT code INTO c FROM parcel_codes WHERE shipment_id = s; IF c IS NULL THEN PERFORM t_fail('no code at registration'); END IF;
    IF parcel_issue_code(s, 'home') <> c THEN PERFORM t_fail('the code changed at the door'); END IF;
    UPDATE parcel_codes SET attempts = 2 WHERE shipment_id = s; PERFORM parcel_issue_code(s, 'home'); IF (SELECT attempts FROM parcel_codes WHERE shipment_id = s) <> 0 THEN PERFORM t_fail('guessed code kept'); END IF;
    PERFORM set_config('t.s', s::text, true);
  END IF;
  UPDATE app_settings SET value = was WHERE key = 'points'; UPDATE app_settings SET value = wasd WHERE key = 'discounts';
  SET LOCAL ROLE authenticated; PERFORM t_as(u::text);
  IF v IS NOT NULL AND (SELECT count(*) FROM parcel_codes WHERE shipment_id = current_setting('t.s')::uuid) <> 1 THEN PERFORM t_fail('recipient without the code'); END IF;
  BEGIN UPDATE profiles SET rating_count = 900 WHERE id = u; PERFORM t_fail('reviews invented'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM 1 FROM passenger_points; PERFORM t_fail('table of points open'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM points_balance(o); PERFORM t_fail('points of others'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM admin_set_points(true, 5, 100, 10000); PERFORM t_fail('points set by anyone'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM t_as(o::text); IF v IS NOT NULL AND EXISTS (SELECT 1 FROM parcel_codes WHERE shipment_id = current_setting('t.s')::uuid) THEN PERFORM t_fail('code read by another'); END IF;
END $$;

\echo '100. Shops: private figures stay private, honest offers; places and festivities for everybody'
DO $$ DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; o uuid := 'b9860000-0000-0000-0000-000000000002'; v uuid; p uuid; w uuid; j jsonb; today date := (now() AT TIME ZONE 'Africa/Douala')::date;
BEGIN
  PERFORM t_as('');
  INSERT INTO vendors (owner_id, name, category, address, city, phone, contact_name, status, is_open, last_seen_at, balance, niu, lat, lng, min_order) VALUES (o, 'Boutique 100', 'grocery', 'Akwa, Douala', 'Douala', '+237690000100', 'Secret Contact', 'active', true, now(), 77000, 'P0100', 4.05, 9.70, 1000) RETURNING id INTO v;
  INSERT INTO vendor_members (vendor_id, user_id, role) VALUES (v, o, 'owner') ON CONFLICT DO NOTHING;
  INSERT INTO vendor_products (vendor_id, name, price) VALUES (v, 'Riz', 1010) RETURNING id INTO p; INSERT INTO vendor_products (vendor_id, name, price, age_restricted) VALUES (v, 'Vin', 3000, true) RETURNING id INTO w;
  PERFORM set_config('t.v', v::text, true); UPDATE profiles SET role = 'customer' WHERE id = u;
  PERFORM t_as(u::text); BEGIN PERFORM set_vendor_offer(v, 20, today + 5); PERFORM t_fail('offer set by a customer'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM t_as(o::text);
  BEGIN PERFORM set_vendor_offer(v, 90, today + 5); PERFORM t_fail('90 percent'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'PERCENT%' THEN RAISE; END IF; END;
  BEGIN PERFORM set_vendor_offer(v, 20, today - 1); PERFORM t_fail('offer in the past'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'OFFER_DATE%' THEN RAISE; END IF; END;
  PERFORM set_vendor_offer(v, 20, today + 5);
  -- 1010 less 20 % is 810 to the nearest 5; the wine keeps its price; the minimum is counted before the offer.
  j := vendor_quote(jsonb_build_object('vendor_id', v, 'items', jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 1))), u);
  IF (j ->> 'estimate')::int <> 810 OR (j ->> 'before_offer')::int <> 1010 THEN PERFORM t_fail('offer: ' || j::text); END IF;
  j := vendor_quote(jsonb_build_object('vendor_id', v, 'items', jsonb_build_array(jsonb_build_object('product_id', w, 'qty', 1))), u);
  IF (j ->> 'estimate')::int <> 3000 THEN PERFORM t_fail('alcohol discounted'); END IF;
  PERFORM t_as(''); UPDATE vendors SET offer_until = today - 1 WHERE id = v;
  j := vendor_quote(jsonb_build_object('vendor_id', v, 'items', jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 1))), u);
  IF (j ->> 'estimate')::int <> 1010 OR (SELECT offer_pct FROM shops WHERE id = v) <> 0 THEN PERFORM t_fail('offer after its last day'); END IF;
  UPDATE vendors SET offer_until = today + 5, category = 'pharmacy' WHERE id = v; IF (SELECT offer_pct FROM shops WHERE id = v) <> 0 THEN PERFORM t_fail('pharmacy with an offer'); END IF;
  -- Places: published for passengers, whatever the city.
  INSERT INTO content_items (kind, countries, city, role, audience, title_en, title_fr, body_en, body_fr, line_en, line_fr, art, season_from, season_to, status) VALUES ('event', '{CM}', 'Douala', 'customer', 'all', 'Ngondo', 'Le Ngondo', 'Canoes', 'Pirogues', 'December', 'Premier dimanche de décembre', 'canoes', '11-20', '12-10', 'published');
  PERFORM t_as(u::text); j := app_content('CM', 'Garoua', false);
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(j -> 'items') i WHERE i ->> 'kind' = 'event' AND i -> 'line' ->> 'fr' LIKE '%dimanche de décembre%') THEN PERFORM t_fail('no Ngondo'); END IF;
  SET LOCAL ROLE authenticated; PERFORM t_as(u::text);
  IF EXISTS (SELECT 1 FROM vendors WHERE id = current_setting('t.v')::uuid) THEN PERFORM t_fail('balance and tax number of a shop readable'); END IF;
  IF NOT EXISTS (SELECT 1 FROM shops WHERE id = current_setting('t.v')::uuid) OR (SELECT count(*) FROM vendor_products WHERE vendor_id = current_setting('t.v')::uuid) <> 2 THEN PERFORM t_fail('shop or products hidden'); END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'shops' AND column_name IN ('balance', 'niu', 'rccm', 'phone', 'email', 'owner_id', 'contact_name', 'admin_note', 'commission_pct')) THEN PERFORM t_fail('private column in shops'); END IF;
  PERFORM t_as(o::text); IF (SELECT balance FROM vendors WHERE id = current_setting('t.v')::uuid) <> 77000 THEN PERFORM t_fail('the shop cannot see its own balance'); END IF;
END $$;

\echo '101. City to city: one price for the whole city, the drop-off agreed by both, no early end'
DO $$ DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; o uuid := 'b9860000-0000-0000-0000-000000000002'; d uuid := 'b9720004-0000-0000-0000-000000000001'; x uuid := gen_random_uuid(); a int; b int; j jsonb;
BEGIN
  PERFORM t_as(u::text);
  SELECT total INTO a FROM quote_long_trip('CM', 4.0511, 9.7679, 3.848, 11.5021) WHERE service_type = 'intercity';
  SELECT total INTO b FROM quote_long_trip('CM', 4.095, 9.74, 3.89, 11.52) WHERE service_type = 'intercity';
  IF a IS NULL OR a <> b THEN PERFORM t_fail('the district changes the price: ' || coalesce(a::text, '-') || ' / ' || coalesce(b::text, '-')); END IF;
  BEGIN PERFORM quote_long_trip('CM', 4.0511, 9.7679, 4.095, 9.74); PERFORM t_fail('one city as two'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'NOT_INTERCITY%' THEN RAISE; END IF; END;
  PERFORM t_as(''); SET LOCAL session_replication_role = replica;
  INSERT INTO ride_requests (id, user_id, driver_id, pickup, destination, vehicle_type, payment_method, fare, status, service_type, started_at, pickup_lat, pickup_lng, destination_lat, destination_lng, long_trip)
  VALUES (x, u, d, 'Akwa, Douala', 'Yaoundé', 'Car', 'Cash', 53400, 'in_progress', 'intercity', now() - interval '4 hours', 4.0511, 9.7679, 3.848, 11.5021, '{"back":"one_way","nights":0,"lodged":false,"to_city":"Yaoundé","city_drop":true}');
  SET LOCAL session_replication_role = origin;
  INSERT INTO user_locations (user_id, latitude, longitude, updated_at) VALUES (d, 3.848, 11.5021, now()) ON CONFLICT (user_id) DO UPDATE SET latitude = 3.848, longitude = 11.5021, updated_at = now();
  IF (SELECT status FROM ride_requests WHERE id = x) <> 'in_progress' THEN PERFORM t_fail('trip ended in the city centre'); END IF;
  PERFORM t_as(o::text); BEGIN PERFORM set_drop_place(x, 'Bastos'); PERFORM t_fail('a stranger writes the drop-off'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM t_as(u::text); j := set_drop_place(x, 'Bastos <b>ambassade</b>'); IF j ->> 'drop_place' LIKE '%<%' OR (j ->> 'drop_ok')::boolean THEN PERFORM t_fail('drop place: ' || j::text); END IF;
  BEGIN PERFORM set_drop_place(x); PERFORM t_fail('accepts his own place'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'NOTHING_TO_ACCEPT%' THEN RAISE; END IF; END;
  PERFORM t_as(d::text); IF NOT (set_drop_place(x) ->> 'drop_ok')::boolean THEN PERFORM t_fail('driver cannot accept'); END IF;
  IF (SELECT fare FROM ride_requests WHERE id = x) <> 53400 THEN PERFORM t_fail('fare changed with the drop-off'); END IF;
  PERFORM t_as(''); UPDATE ride_requests SET pickup_lat = NULL WHERE id = x; IF (SELECT long_trip ? 'drop_place' FROM ride_requests WHERE id = x) THEN PERFORM t_fail('drop-off kept after erasure'); END IF;
END $$;

\echo '102. Guided visits: licence first, never more people than free seats, refunds, codes, one payment per car'
DO $$ DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; o uuid := 'b9860000-0000-0000-0000-000000000002'; d uuid := 'b9720004-0000-0000-0000-000000000001'; a uuid; v uuid; b uuid; b2 uuid; dep uuid; n int; bal int; j jsonb; k uuid; at timestamptz := ((current_date + 20)::timestamp + interval '9 hours') AT TIME ZONE 'Africa/Douala'; drv uuid[]; c text; x uuid := gen_random_uuid();
BEGIN
  PERFORM t_as('');
  INSERT INTO country_services (country_code, service, status) VALUES ('CM', 'visits', 'on') ON CONFLICT (country_code, service) DO UPDATE SET status = 'on';
  INSERT INTO visit_agencies (name, licence_no, licence_until, insurance_until, guide_name, guide_approval, active) VALUES ('Agence 102', 'L-102', current_date + 5, current_date + 90, 'Guide', 'A-102', true) RETURNING id INTO a;
  INSERT INTO visits (slug, country_code, city, title_en, title_fr, body_en, body_fr, meet, minutes, price, min_people, guide_max, car_pay, agency_id, status) VALUES ('t102', 'CM', 'Douala', 'Test 102', 'Test 102', 'Body', 'Texte', 'Bonanjo', 240, 10000, 4, 60, 12600, a, 'published') RETURNING id INTO v;
  UPDATE profiles SET role = 'driver', provider_status = 'active', vehicle_type = 'Car' WHERE id = d; DELETE FROM visit_cars WHERE driver_id = d;
  -- Five cars only, so that the seats and not the guide set the limit.
  UPDATE profiles SET provider_status = 'pending' WHERE role = 'driver' AND id NOT IN (SELECT driver_id FROM visit_fleet(at, at + interval '4 hours') ORDER BY driver_id LIMIT 5);
  UPDATE profiles SET wallet_balance = 900000, role = 'customer' WHERE id IN (u, o);
  PERFORM t_as(u::text);
  IF visit_room(v, at) <> 0 THEN PERFORM t_fail('sold after the licence ends'); END IF;
  BEGIN PERFORM book_visit(v, 4, 40000, at); PERFORM t_fail('booked without a licence'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'VISIT_FULL%' THEN RAISE; END IF; END;
  PERFORM t_as(''); UPDATE visit_agencies SET licence_until = current_date + 90 WHERE id = a;
  PERFORM t_as(u::text); n := visit_room(v, at);
  PERFORM t_as(''); IF n <> (SELECT greatest(sum(seats) - min(seats) - 1, 0) FROM visit_fleet(at, at + interval '4 hours')) OR n < 5 THEN PERFORM t_fail('largest group: ' || n); END IF;
  PERFORM t_as(u::text);
  BEGIN PERFORM book_visit(v, n + 1, 10000 * (n + 1), at); PERFORM t_fail('more people than seats'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'VISIT_FULL%' THEN RAISE; END IF; END;
  BEGIN PERFORM book_visit(v, 2, 100, at); PERFORM t_fail('own price'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'PRICE_CHANGED%' THEN RAISE; END IF; END;
  BEGIN PERFORM book_visit(v, 4, 40000, at + interval '12 hours'); PERFORM t_fail('visit at night'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'VISIT_HOURS%' THEN RAISE; END IF; END;
  b := book_visit(v, 5, 50000, at); IF (SELECT wallet_balance FROM profiles WHERE id = u) <> 850000 THEN PERFORM t_fail('not paid'); END IF;
  -- The seats of the first group are gone for the others.
  PERFORM t_as(o::text); IF visit_room(v, at) <> n - 6 THEN PERFORM t_fail('seats sold twice: ' || visit_room(v, at) || ' of ' || n); END IF;
  BEGIN PERFORM cancel_visit(b); PERFORM t_fail('cancels the visit of others'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM admin_visits(); PERFORM t_fail('team list open'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM t_as(u::text); PERFORM cancel_visit(b); BEGIN PERFORM cancel_visit(b); PERFORM t_fail('refunded twice'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF (SELECT wallet_balance FROM profiles WHERE id = u) <> 900000 THEN PERFORM t_fail('refund wrong'); END IF;
  b := book_visit(v, 5, 50000, at); PERFORM t_as(''); SELECT departure_id INTO dep FROM visit_bookings WHERE id = b; SELECT array_agg(driver_id ORDER BY driver_id) INTO drv FROM visit_fleet(at, at + interval '4 hours', dep);
  -- A customer is not a driver; two cars are enough for five people and the guide.
  PERFORM t_as(o::text); BEGIN PERFORM visit_accept(dep); PERFORM t_fail('customer drives a visit'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM t_as(drv[1]::text); PERFORM visit_accept(dep); PERFORM t_as(drv[2]::text); PERFORM visit_accept(dep);
  PERFORM t_as(drv[3]::text); BEGIN PERFORM visit_accept(dep); PERFORM t_fail('car too many'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'VISIT_TAKEN%' THEN RAISE; END IF; END;
  -- Promised to the visit: no other ride at that time.
  PERFORM t_as(''); SET LOCAL session_replication_role = replica; INSERT INTO ride_requests (id, user_id, pickup, destination, vehicle_type, payment_method, fare, status, service_type, scheduled_time, pickup_lat, pickup_lng, destination_lat, destination_lng) VALUES (x, o, 'Akwa, Douala', 'Bali, Douala', 'Car', 'Cash', 1000, 'searching', 'standard', at + interval '1 hour', 4.05, 9.70, 4.04, 9.69); SET LOCAL session_replication_role = origin;
  PERFORM t_as(drv[1]::text); BEGIN UPDATE ride_requests SET driver_id = drv[1], status = 'accepted' WHERE id = x; PERFORM t_fail('two jobs at once'); EXCEPTION WHEN raise_exception OR insufficient_privilege THEN IF SQLERRM NOT LIKE 'VISIT_DAY%' THEN RAISE; END IF; END;
  -- 24 hours before: confirmed, codes checked, paid once.
  PERFORM t_as(''); UPDATE visit_departures SET starts_at = now() + interval '20 hours', ends_at = now() + interval '24 hours' WHERE id = dep; PERFORM visit_sweep();
  IF (SELECT status FROM visit_departures WHERE id = dep) <> 'confirmed' THEN PERFORM t_fail('not confirmed: ' || coalesce((SELECT why FROM visit_departures WHERE id = dep), '-')); END IF;
  PERFORM t_as(u::text); BEGIN PERFORM cancel_visit(b); PERFORM t_fail('cancelled after the confirmation'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'VISIT_CONFIRMED%' THEN RAISE; END IF; END;
  PERFORM t_as(''); UPDATE visit_departures SET starts_at = now() - interval '3 hours', ends_at = now() + interval '1 hour' WHERE id = dep; SELECT code INTO c FROM visit_bookings WHERE id = b;
  PERFORM t_as(drv[1]::text); IF (visit_board(dep, 'x') ->> 'ok')::boolean THEN PERFORM t_fail('any code'); END IF;
  IF NOT (visit_board(dep, c) ->> 'ok')::boolean THEN PERFORM t_fail('good code refused'); END IF;
  SELECT wallet_balance INTO bal FROM profiles WHERE id = drv[1]; IF visit_finish(dep) <> 'paid' THEN PERFORM t_fail('not finished'); END IF;
  BEGIN PERFORM visit_finish(dep); PERFORM t_fail('paid twice'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  SELECT id INTO k FROM visit_cars WHERE departure_id = dep AND driver_id = drv[1];
  IF (SELECT wallet_balance FROM profiles WHERE id = drv[1]) <> bal + 12600 - driver_tax_on(12600, 'standard') THEN PERFORM t_fail('driver pay'); END IF;
  IF driver_tax_on(12600, 'standard') > 0 AND NOT EXISTS (SELECT 1 FROM driver_tax WHERE ride_id = k) THEN PERFORM t_fail('tax not recorded'); END IF;
  j := driver_finances(current_date - 1, current_date + 1); IF (j ->> 'visits')::int <> 1 OR (j ->> 'visit_pay')::int <> 12600 THEN PERFORM t_fail('not on the finance page'); END IF;
  PERFORM t_as(drv[2]::text); PERFORM visit_finish(dep);
  PERFORM t_as(''); IF (SELECT agency_due FROM visit_departures WHERE id = dep) <> 45000 - 25200 THEN PERFORM t_fail('share of the agency: ' || (SELECT agency_due FROM visit_departures WHERE id = dep)); END IF;
  -- An open departure without enough people: everybody gets the money back.
  INSERT INTO visit_departures (visit_id, kind, starts_at, ends_at, price, min_people, car_pay) VALUES (v, 'open', at, at + interval '4 hours', 10000, 4, 12600) RETURNING id INTO dep;
  PERFORM t_as(o::text); b2 := book_visit(v, 2, 20000, NULL, dep); BEGIN PERFORM book_visit(v, 1, 10000, NULL, dep); PERFORM t_fail('booked twice'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'ALREADY_BOOKED%' THEN RAISE; END IF; END;
  PERFORM t_as(''); UPDATE visit_departures SET starts_at = now() + interval '20 hours', ends_at = now() + interval '24 hours' WHERE id = dep; PERFORM visit_sweep(); PERFORM visit_sweep();
  IF (SELECT wallet_balance FROM profiles WHERE id = o) <> 900000 OR (SELECT status FROM visit_departures WHERE id = dep) <> 'cancelled' THEN PERFORM t_fail('small group not refunded'); END IF;
  SET LOCAL ROLE authenticated; PERFORM t_as(u::text);
  BEGIN PERFORM 1 FROM visit_bookings; PERFORM t_fail('bookings readable'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM visit_refund(b, false); PERFORM t_fail('refunds himself'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM visit_pay_car(k); PERFORM t_fail('pays himself'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM admin_save_visit('{}'); PERFORM t_fail('visit saved by anyone'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;

\echo '103. Hotels and restaurants: read by all, written by the team only'
DO $$ DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; n int;
BEGIN
  PERFORM t_as(''); IF EXISTS (SELECT 1 FROM unnest(ARRAY['CM','GA','CG','CI','SN','BF','GD','BB']) c WHERE EXISTS (SELECT 1 FROM countries WHERE code = c) AND NOT EXISTS (SELECT 1 FROM fine_places f WHERE f.country_code = c AND kind = 'hotel')) THEN PERFORM t_fail('a country without a hotel'); END IF;
  INSERT INTO fine_places (country_code, city, kind, name, status) VALUES ('CM', 'Douala', 'hotel', 'Brouillon 103', 'draft');
  SET LOCAL ROLE authenticated; PERFORM t_as(u::text);
  IF NOT EXISTS (SELECT 1 FROM fine_places WHERE country_code = 'CM') OR EXISTS (SELECT 1 FROM fine_places WHERE name = 'Brouillon 103') THEN PERFORM t_fail('draft shown, or nothing shown'); END IF;
  BEGIN INSERT INTO fine_places (country_code, city, kind, name) VALUES ('CM', 'Douala', 'hotel', 'Faux hôtel'); PERFORM t_fail('hotel added by a passenger'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  UPDATE fine_places SET name = 'X' || name; GET DIAGNOSTICS n = ROW_COUNT; IF n > 0 THEN PERFORM t_fail('hotels renamed by a passenger'); END IF;
  DELETE FROM fine_places; GET DIAGNOSTICS n = ROW_COUNT; IF n > 0 THEN PERFORM t_fail('hotels deleted by a passenger'); END IF;
END $$;

\echo '104. SOS: the team is called, the family gets a link, and only the team closes'
DO $$ DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; o uuid := 'b9860000-0000-0000-0000-000000000002'; d uuid := 'b9720004-0000-0000-0000-000000000001'; adm uuid; a uuid; r uuid; n int; c jsonb;
BEGIN
  PERFORM t_as('');
  SELECT id INTO adm FROM profiles WHERE role = 'admin' LIMIT 1;
  INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES (adm, 'https://fcm.googleapis.com/fcm/send/sos104', repeat('a', 87), repeat('b', 22)) ON CONFLICT DO NOTHING;
  SET LOCAL session_replication_role = replica;
  UPDATE ride_requests SET status = 'cancelled' WHERE user_id = u AND status IN ('accepted', 'arrived', 'in_progress');
  INSERT INTO ride_requests (id, user_id, driver_id, pickup, destination, status, vehicle_type, fare, payment_method, service_type) VALUES (gen_random_uuid(), u, d, 'Akwa, Douala', 'Bonapriso, Douala', 'in_progress', 'car', 1500, 'Cash', 'standard') RETURNING id INTO r;
  SET LOCAL session_replication_role = origin;
  INSERT INTO police_posts (country_code, city, name, phone, lat, lng, agreed, agreed_ref) VALUES ('CM', 'Douala', 'Poste accord 104', '+237233000104', 4.051, 9.701, true, 'Lettre 104'), ('CM', 'Douala', 'Poste sans accord 104', '+237233000105', 4.0505, 9.7005, false, NULL);
  SET LOCAL ROLE authenticated; PERFORM t_as(u::text);
  INSERT INTO sos_alerts (user_id, user_name, latitude, longitude, status, note) VALUES (u, 'Faux nom', 4.05, 9.70, 'resolved', 'x') RETURNING id INTO a;
  IF (SELECT status FROM sos_alerts WHERE id = a) <> 'active' OR (SELECT note FROM sos_alerts WHERE id = a) IS NOT NULL THEN PERFORM t_fail('the phone chose the status'); END IF;
  BEGIN UPDATE sos_alerts SET status = 'resolved' WHERE id = a; GET DIAGNOSTICS n = ROW_COUNT; IF n > 0 THEN PERFORM t_fail('alert closed from the phone'); END IF; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN DELETE FROM sos_alerts WHERE id = a; GET DIAGNOSTICS n = ROW_COUNT; IF n > 0 THEN PERFORM t_fail('alert erased from the phone'); END IF; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  IF my_sos() ->> 'id' <> a::text OR NOT sos_move(a, 4.06, 9.71) THEN PERFORM t_fail('own alert not followed'); END IF;
  IF EXISTS (SELECT 1 FROM police_posts) THEN PERFORM t_fail('police list open to all'); END IF;
  IF jsonb_array_length(police_near(4.05, 9.70)) < 2 THEN PERFORM t_fail('stations around not found'); END IF;
  BEGIN PERFORM admin_sos(); PERFORM t_fail('passenger opened the team page'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM admin_sos_act(a, 'close', 'tout va bien'); PERFORM t_fail('passenger closed as team'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM sos_link(a); PERFORM t_fail('link made by hand'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM t_as(o::text);
  IF sos_move(a, 1, 1) OR sos_safe(a) OR my_sos() IS NOT NULL OR admin_sos_open() <> 0 THEN PERFORM t_fail('someone else touched the alert'); END IF;
  RESET ROLE; PERFORM t_as('');
  IF (SELECT ride_id FROM sos_alerts WHERE id = a) IS DISTINCT FROM r THEN PERFORM t_fail('trip not found by the server'); END IF;
  IF NOT EXISTS (SELECT 1 FROM push_outbox WHERE tag = 'sos-' || a) THEN PERFORM t_fail('team not called'); END IF;
  c := sos_notify_context(a);
  IF jsonb_array_length(c -> 'police') <> 1 OR c -> 'police' -> 0 ->> 'name' <> 'Poste accord 104' THEN PERFORM t_fail('a station without agreement would be texted'); END IF;
  PERFORM record_sos_police(a, '[{"name":"X","provider":"log","ok":true}]'); IF EXISTS (SELECT 1 FROM sos_notifications WHERE alert_id = a AND status = 'sent') THEN PERFORM t_fail('a text that never left is shown as sent'); END IF;
  IF shared_trip(sos_link(a)) ->> 'status' <> 'in_progress' OR sos_link(a) <> sos_link(a) THEN PERFORM t_fail('live link'); END IF;
  SET LOCAL ROLE authenticated; PERFORM t_as(u::text);
  IF (my_sos() ->> 'trip_over')::boolean THEN PERFORM t_fail('trip said to be over while it runs'); END IF;
  RESET ROLE; PERFORM t_as(''); SET LOCAL session_replication_role = replica; UPDATE ride_requests SET status = 'completed', completed_at = now() WHERE id = r; SET LOCAL session_replication_role = origin; SET LOCAL ROLE authenticated; PERFORM t_as(u::text);
  IF NOT (my_sos() ->> 'trip_over')::boolean THEN PERFORM t_fail('end of the trip not seen: the SOS button would stay'); END IF;
  IF NOT sos_safe(a) THEN PERFORM t_fail('safe'); END IF; IF my_sos() IS NOT NULL THEN PERFORM t_fail('still followed after safe'); END IF;
  PERFORM t_as(adm::text);
  IF admin_sos_open() < 1 THEN PERFORM t_fail('"I am safe" closed the alert for the team'); END IF;
  BEGIN PERFORM admin_sos_act(a, 'close', ''); PERFORM t_fail('closed without a word'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'NOTE_NEEDED%' THEN RAISE; END IF; END;
  PERFORM admin_sos_act(a, 'take'); PERFORM admin_sos_act(a, 'close', 'Appelée, elle va bien');
  IF (SELECT x ->> 'phone' FROM jsonb_array_elements(admin_sos() -> 'alerts') x WHERE x ->> 'id' = a::text) IS NOT NULL THEN PERFORM t_fail('phone kept on a closed alert'); END IF;
END $$;

\echo '105. Taxi en course: the server clock, minute by minute, stops, one total at the end'
DO $$ DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; o uuid := 'b9860000-0000-0000-0000-000000000002'; d uuid := 'b9720004-0000-0000-0000-000000000001'; r uuid; w uuid; s jsonb; st uuid; q ride_requests; bal int;
BEGIN
  PERFORM t_as('');
  SET LOCAL session_replication_role = replica;
  UPDATE ride_requests SET status = 'cancelled' WHERE (user_id = u OR driver_id = d) AND status IN ('searching', 'accepted', 'arrived', 'in_progress');
  INSERT INTO ride_requests (user_id, driver_id, pickup, destination, pickup_lat, pickup_lng, status, vehicle_type, fare, payment_method, payment_status, service_type, booking_mode, requested_hours, approved_hours, hourly_rate) VALUES (u, d, 'Akwa, Douala', 'Driver at your disposal', 4.05, 9.70, 'arrived', 'Car', 3500, 'Cash', 'pay_on_arrival', 'standard', 'hourly', 1, 1, 3500) RETURNING id INTO r;
  SET LOCAL session_replication_role = origin;
  UPDATE ride_requests SET status = 'in_progress' WHERE id = r;
  IF (SELECT half_fare FROM ride_courses WHERE ride_id = r) <> 1750 THEN PERFORM t_fail('half an hour at half the price'); END IF;
  SET LOCAL ROLE authenticated; PERFORM t_as(u::text);
  IF course_state(r) ->> 'total' <> '3500' OR (course_state(r) ->> 'blocks')::int <> 0 THEN PERFORM t_fail('first hour'); END IF;
  s := course_add_stop(r, 'Marché <Central>, Douala', 4.04, 9.71); s := course_add_stop(r, 'Bonapriso, Douala', 4.03, 9.69);
  IF jsonb_array_length(s -> 'stops') <> 2 OR s::text LIKE '%<%' THEN PERFORM t_fail('stops'); END IF;
  BEGIN PERFORM course_add_stop(r, 'Yaoundé', 3.85, 11.5); PERFORM t_fail('stop in another city'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'COURSE_FAR%' THEN RAISE; END IF; END;
  st := (s -> 'stops' -> 0 ->> 'id')::uuid;
  BEGIN PERFORM course_stop(st, 'done'); PERFORM t_fail('stop reached, said by the passenger'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM course_act(r, 'cannot'); PERFORM t_fail('passenger acts as the driver'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN UPDATE ride_courses SET minutes = 0; PERFORM t_fail('clock changed from a phone'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM * FROM ride_stops; PERFORM t_fail('stops read directly'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM t_as(o::text);
  IF course_state(r) IS NOT NULL THEN PERFORM t_fail('a stranger follows the trip'); END IF;
  BEGIN PERFORM course_add_stop(r, 'Chez moi'); PERFORM t_fail('a stranger adds a stop'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM t_as(d::text); PERFORM course_stop(st, 'done');
  BEGIN PERFORM course_act(r, 'end'); PERFORM t_fail('driver acts as the passenger'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  -- 55 min: a word, no money. 60 min 30: nothing yet. 67 min: seven minutes, 291 rounded down to 275.
  RESET ROLE; PERFORM t_as('');
  SET LOCAL session_replication_role = replica; UPDATE ride_requests SET started_at = now() - interval '55 minutes' WHERE id = r; SET LOCAL session_replication_role = origin; PERFORM course_sweep();
  IF (SELECT told FROM ride_courses WHERE ride_id = r) <> 0 OR (SELECT fare FROM ride_requests WHERE id = r) <> 3500 THEN PERFORM t_fail('warning'); END IF;
  SET LOCAL session_replication_role = replica; UPDATE ride_requests SET started_at = now() - interval '60 minutes 30 seconds' WHERE id = r; SET LOCAL session_replication_role = origin; PERFORM course_sweep();
  IF (SELECT fare FROM ride_requests WHERE id = r) <> 3500 THEN PERFORM t_fail('charged before a full minute'); END IF;
  SET LOCAL session_replication_role = replica; UPDATE ride_requests SET started_at = now() - interval '67 minutes' WHERE id = r; SET LOCAL session_replication_role = origin; PERFORM course_sweep(); PERFORM course_sweep();
  IF (SELECT fare FROM ride_requests WHERE id = r) <> 3900 THEN PERFORM t_fail('seven minutes: ' || (SELECT fare FROM ride_requests WHERE id = r)); END IF;
  -- The passenger ends; the driver says no, then the trip goes on to 96 minutes.
  SET LOCAL ROLE authenticated; PERFORM t_as(u::text); PERFORM course_act(r, 'end'); PERFORM t_as(d::text); PERFORM course_act(r, 'still');
  RESET ROLE; PERFORM t_as('');
  SET LOCAL session_replication_role = replica; UPDATE ride_requests SET started_at = now() - interval '96 minutes' WHERE id = r; SET LOCAL session_replication_role = origin; 
  SET LOCAL ROLE authenticated; PERFORM t_as(d::text); UPDATE ride_requests SET status = 'completed' WHERE id = r;
  RESET ROLE; PERFORM t_as(''); SELECT * INTO q FROM ride_requests WHERE id = r;
  -- 36 minutes at 3,500 an hour: 2,100.
  IF q.fare <> 5600 OR q.destination <> 'Marché Central, Douala' THEN PERFORM t_fail('bill: ' || q.fare || ' ' || q.destination); END IF;
  IF (SELECT amount + tax_withheld FROM driver_earnings WHERE ride_id = r) NOT BETWEEN 4760 AND 5320 THEN PERFORM t_fail('driver share not on the whole total'); END IF;
  -- From the wallet, with an end nobody confirmed: the time stops when the passenger said so.
  UPDATE profiles SET wallet_balance = 9000 WHERE id = u;
  SET LOCAL session_replication_role = replica;
  INSERT INTO ride_requests (user_id, driver_id, pickup, destination, pickup_lat, pickup_lng, status, vehicle_type, fare, payment_method, payment_status, service_type, booking_mode, requested_hours, approved_hours, hourly_rate) VALUES (u, d, 'Akwa, Douala', 'Driver at your disposal', 4.05, 9.70, 'arrived', 'Car', 3500, 'MboaExpress Wallet', 'pending', 'standard', 'hourly', 1, 1, 3500) RETURNING id INTO w;
  SET LOCAL session_replication_role = origin;
  UPDATE ride_requests SET status = 'in_progress' WHERE id = w;
  SET LOCAL session_replication_role = replica; UPDATE ride_requests SET started_at = now() - interval '90 minutes' WHERE id = w; SET LOCAL session_replication_role = origin;
  UPDATE ride_courses SET closed_at = now() - interval '11 minutes' WHERE ride_id = w; PERFORM course_sweep();
  SELECT * INTO q FROM ride_requests WHERE id = w; SELECT wallet_balance INTO bal FROM profiles WHERE id = u;
  IF q.status <> 'completed' OR q.fare <> 4600 OR q.payment_status <> 'paid' OR bal <> 4400 THEN PERFORM t_fail(format('wallet: %s %s %s %s', q.status, q.fare, q.payment_status, bal)); END IF;
  IF (SELECT count(*) FROM driver_settlements WHERE ride_id = w) <> 1 THEN PERFORM t_fail('driver not paid once'); END IF;
  -- "I cannot continue": nothing more is added; paid half way: the rest is not free, it stops there.
  SET LOCAL session_replication_role = replica;
  INSERT INTO ride_requests (user_id, driver_id, pickup, destination, status, vehicle_type, fare, payment_method, payment_status, service_type, booking_mode, requested_hours, approved_hours, hourly_rate) VALUES (u, d, 'Akwa, Douala', 'Driver at your disposal', 'arrived', 'Car', 3500, 'Cash', 'pay_on_arrival', 'standard', 'hourly', 1, 1, 3500) RETURNING id INTO r;
  SET LOCAL session_replication_role = origin;
  UPDATE ride_requests SET status = 'in_progress' WHERE id = r;
  SET LOCAL ROLE authenticated; PERFORM t_as(d::text); PERFORM course_act(r, 'cannot'); PERFORM t_as(u::text);
  BEGIN PERFORM course_act(r, 'continue'); PERFORM t_fail('continued against the driver'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'COURSE_CAP%' THEN RAISE; END IF; END;
  RESET ROLE; PERFORM t_as(''); SET LOCAL session_replication_role = replica; UPDATE ride_requests SET started_at = now() - interval '100 minutes' WHERE id = r; SET LOCAL session_replication_role = origin; PERFORM course_sweep();
  UPDATE ride_requests SET status = 'completed' WHERE id = r; IF (SELECT fare FROM ride_requests WHERE id = r) <> 3500 THEN PERFORM t_fail('time added although the driver stopped'); END IF;
  SET LOCAL ROLE authenticated; PERFORM t_as(u::text);
  BEGIN INSERT INTO ride_requests (pickup, destination, service_type, vehicle_type, fare, payment_method, booking_mode, requested_hours, approved_hours, hourly_rate) VALUES ('A', 'B', 'standard', 'Car', 1, 'Bank card', 'hourly', 1, 1, 1); PERFORM t_fail('hour by card'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'COURSE_CARD%' THEN RAISE; END IF; END;
END $$;

\echo '106. One hour in Cameroon: 2,500 for the taxi and the private car, 2,000 for the driver alone'
DO $$ DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; f int; h int; x record; BEGIN
  SET LOCAL session_replication_role = replica; UPDATE ride_requests SET payment_status = 'paid' WHERE user_id = u AND status = 'completed'; SET LOCAL session_replication_role = origin;
  SET LOCAL ROLE authenticated; PERFORM t_as(u::text);
  FOR x IN SELECT * FROM (VALUES ('standard', 2500), ('private_driver_city', 2500)) v(kind, fare) LOOP
    INSERT INTO ride_requests (pickup, destination, service_type, vehicle_type, fare, payment_method, payment_status, booking_mode, requested_hours, approved_hours, hourly_rate) VALUES ('Akwa, Douala', 'Driver at your disposal', x.kind, 'Car', 1, 'Cash', 'pay_on_arrival', 'hourly', 1, 1, 1) RETURNING ride_requests.fare, hourly_rate INTO f, h;
    IF f <> x.fare OR h <> x.fare THEN PERFORM t_fail(format('%s: %s at %s', x.kind, f, h)); END IF;
  END LOOP;
  RESET ROLE; IF (SELECT hourly_rate_driver FROM countries WHERE code = 'CM') <> 2000 THEN PERFORM t_fail('driver alone'); END IF;
END $$;

\echo '107. One private trip is dearer than the taxi, and no longer dearer than an hour for a short way'
DO $$ DECLARE k int; p int; t int; BEGIN
  FOREACH k IN ARRAY ARRAY[2, 3, 5, 10, 15] LOOP p := service_fare('private_driver', k, (k * 2.7)::int); t := service_fare('standard', k, (k * 2.7)::int);
    IF p <= t OR p > t * 2 + 100 THEN PERFORM t_fail(format('%s km: private %s, taxi %s', k, p, t)); END IF; RAISE NOTICE '% km: private %, taxi %', k, p, t; END LOOP;
  IF service_fare('private_driver', 3, 8) > (SELECT hourly_rate_car FROM countries WHERE code = 'CM') THEN PERFORM t_fail('3 km dearer than an hour'); END IF;
END $$;

\echo '108. Evening review: a relative is not shown to every driver, an hour ended early, the receipt'
DO $$ DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; d uuid := 'b9720004-0000-0000-0000-000000000001'; r uuid; q ride_requests; k int; f int;
BEGIN
  PERFORM t_as(''); SET LOCAL session_replication_role = replica;
  UPDATE ride_requests SET status = 'cancelled' WHERE (user_id = u OR driver_id = d) AND status IN ('searching', 'accepted', 'arrived', 'in_progress'); UPDATE ride_requests SET payment_status = 'paid' WHERE user_id = u AND status = 'completed';
  SET LOCAL session_replication_role = origin;
  SET LOCAL ROLE authenticated; PERFORM t_as(u::text);
  INSERT INTO ride_requests (pickup, destination, service_type, vehicle_type, fare, payment_method, payment_status, booking_mode, requested_hours, approved_hours, hourly_rate, pickup_note) VALUES ('Akwa, Douala', 'Driver at your disposal', 'standard', 'Car', 1, 'Cash', 'pay_on_arrival', 'hourly', 1, 1, 1, 'Portail bleu, code 4512') RETURNING id INTO r;
  PERFORM set_ride_rider(r, 'Maman Ngo', '+237677000108');
  RESET ROLE; PERFORM t_as(''); SELECT * INTO q FROM ride_requests WHERE id = r;
  IF coalesce(q.rider_name, q.rider_phone, q.pickup_note) IS NOT NULL THEN PERFORM t_fail('relative shown while looking for a driver'); END IF;
  SET LOCAL ROLE authenticated; PERFORM t_as(d::text);
  BEGIN PERFORM * FROM ride_private; PERFORM t_fail('private part read by a driver'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE; PERFORM t_as(''); UPDATE ride_requests SET driver_id = d, status = 'accepted' WHERE id = r; SELECT * INTO q FROM ride_requests WHERE id = r;
  IF q.rider_name IS DISTINCT FROM 'Maman Ngo' OR q.rider_phone IS NULL OR q.pickup_note NOT LIKE 'Portail%' THEN PERFORM t_fail('the driver who accepted does not know who to fetch'); END IF;
  IF NOT EXISTS (SELECT 1 FROM channel_outbox WHERE ride_id = r AND phone LIKE '%677000108') THEN PERFORM t_fail('relative not told'); END IF;
  UPDATE ride_requests SET driver_id = NULL, status = 'searching' WHERE id = r; IF (SELECT rider_phone FROM ride_requests WHERE id = r) IS NOT NULL THEN PERFORM t_fail('shown again after the driver gave it back'); END IF;
  FOR k IN 1..3 LOOP
    SET LOCAL session_replication_role = replica; UPDATE ride_requests SET driver_id = d, status = 'arrived', payment_status = 'pay_on_arrival', fare = 2500, destination = 'Driver at your disposal' WHERE id = r; DELETE FROM ride_courses WHERE ride_id = r; DELETE FROM trip_receipts WHERE ride_id = r; DELETE FROM driver_earnings WHERE ride_id = r; DELETE FROM driver_tax WHERE ride_id = r; DELETE FROM wallet_transactions WHERE ride_id = r; DELETE FROM cash_dues WHERE job_id = r; SET LOCAL session_replication_role = origin;
    UPDATE ride_requests SET status = 'in_progress' WHERE id = r;
    SET LOCAL session_replication_role = replica; UPDATE ride_requests SET started_at = now() - CASE k WHEN 1 THEN interval '6 minutes' WHEN 2 THEN interval '40 minutes' ELSE interval '96 minutes' END WHERE id = r; SET LOCAL session_replication_role = origin;
    IF k = 2 THEN SET LOCAL ROLE authenticated; PERFORM t_as(u::text); PERFORM course_act(r, 'end'); RESET ROLE; PERFORM t_as(''); END IF;
    SET LOCAL ROLE authenticated; PERFORM t_as(d::text); UPDATE ride_requests SET status = 'completed' WHERE id = r; RESET ROLE; PERFORM t_as('');
    SELECT fare INTO f FROM ride_requests WHERE id = r;
    IF f <> (ARRAY[1250, 2500, 4000])[k] THEN PERFORM t_fail(format('case %s: %s', k, f)); END IF;
  END LOOP;
  PERFORM build_trip_receipt(r);
  IF NOT EXISTS (SELECT 1 FROM trip_receipts WHERE ride_id = r AND base_fare = 2500 AND time_amount = 1500 AND adjustment = 0 AND duration_min = 96 AND fare = 4000) THEN PERFORM t_fail('receipt: ' || coalesce((SELECT to_jsonb(t)::text FROM trip_receipts t WHERE ride_id = r), 'none')); END IF;
END $$;

\echo '109. SOS: an alert is never tied to a trip booked for another day'
BEGIN;
DO $$
DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; d uuid := 'b9720004-0000-0000-0000-000000000001'; r uuid; a uuid;
BEGIN
  SET LOCAL session_replication_role = replica;
  UPDATE sos_alerts SET status = 'resolved' WHERE user_id = u;
  UPDATE ride_requests SET status = 'cancelled' WHERE user_id = u OR driver_id = u;
  INSERT INTO ride_requests (user_id, driver_id, pickup, destination, status, scheduled_time, vehicle_type, fare, payment_method)
    VALUES (u, d, 'Douala', 'Yaoundé', 'accepted', now() + interval '2 days', 'Car', 17250, 'Cash') RETURNING id INTO r;
  SET LOCAL session_replication_role = origin;
  INSERT INTO sos_alerts (user_id) VALUES (u) RETURNING id INTO a;
  IF (SELECT ride_id FROM sos_alerts WHERE id = a) IS NOT NULL THEN PERFORM t_fail('alert tied to a trip booked for another day'); END IF;
  -- Alerts already stored with such a trip.
  SET LOCAL session_replication_role = replica; UPDATE sos_alerts SET ride_id = r WHERE id = a; SET LOCAL session_replication_role = origin;
  PERFORM t_as(u::text);
  IF NOT (my_sos() ->> 'trip_over')::boolean THEN PERFORM t_fail('the SOS button stays because of a booked trip'); END IF;
  PERFORM t_as(''); SET LOCAL session_replication_role = replica;
  INSERT INTO ride_requests (user_id, driver_id, pickup, destination, status, completed_at, vehicle_type, fare, payment_method)
    VALUES (u, d, 'Akwa', 'Bonanjo', 'completed', now(), 'Car', 900, 'Cash') RETURNING id INTO r;
  SET LOCAL session_replication_role = origin; PERFORM t_as(u::text);
  IF pending_feedback() ->> 'id' IS DISTINCT FROM r::text THEN PERFORM t_fail('a trip booked ahead hides the rating of the finished one'); END IF;
END $$;
ROLLBACK;
\echo '110. Rate later: a link by email, for the passenger only, one answer'
BEGIN;
DO $$
DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; d uuid := 'b9720004-0000-0000-0000-000000000001'; r uuid; k text; n int; j jsonb; ok jsonb := '{"punctual":4,"courtesy":5,"driving":2,"vehicle":5}';
BEGIN
  PERFORM t_as(''); SET LOCAL session_replication_role = replica;
  UPDATE auth.users SET email = 'aline.rate@gmail.com' WHERE id = u; UPDATE profiles SET email_summaries = true WHERE id = u;
  INSERT INTO ride_requests (user_id, driver_id, pickup, destination, status, completed_at, vehicle_type, fare, payment_method)
    VALUES (u, d, 'Akwa, Douala', 'Bonanjo, Douala', 'completed', now(), 'Car', 900, 'Cash') RETURNING id INTO r;
  SET LOCAL session_replication_role = origin;
  SET LOCAL ROLE authenticated; PERFORM t_as(d::text);
  BEGIN PERFORM rate_later('ride', r); PERFORM t_fail('the driver got the passenger''s rating link'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM t_as(u::text); j := rate_later('ride', r); PERFORM rate_later('ride', r);
  IF j ->> 'email' <> 'a•••@gmail.com' OR j ? 'token' THEN PERFORM t_fail('rate_later answer ' || j::text); END IF;
  BEGIN PERFORM 1 FROM rating_links; PERFORM t_fail('rating links readable'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE; PERFORM t_as('');
  SELECT count(*) INTO n FROM email_outbox WHERE kind = 'rating' AND user_id = u; IF n <> 1 THEN PERFORM t_fail('emails ' || n); END IF;
  SELECT token INTO k FROM rating_links WHERE ride_id = r;
  SELECT x INTO j FROM jsonb_array_elements(email_outbox_take(100)) x WHERE x ->> 'type' = 'rating';
  IF j ->> 'token' IS DISTINCT FROM k OR j ->> 'to' <> 'aline.rate@gmail.com' THEN PERFORM t_fail('mailer row ' || j::text); END IF;
  SET LOCAL ROLE anon;
  IF rating_page('x') IS NOT NULL OR rating_page(k) ->> 'what' <> 'Akwa → Bonanjo' OR rating_page(k)::text LIKE '%' || u || '%' THEN PERFORM t_fail('rating page'); END IF;
  BEGIN PERFORM rate_by_link(k, '{"punctual":4}'); PERFORM t_fail('a point left out'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'INVALID_RATING%' THEN RAISE; END IF; END;
  BEGIN PERFORM rate_by_link(repeat('a', 64), ok); PERFORM t_fail('invented link'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'LINK_INVALID%' THEN RAISE; END IF; END;
  -- Opened on a phone where the driver is signed in: still the passenger's answer, once.
  RESET ROLE; SET LOCAL ROLE authenticated; PERFORM t_as(d::text);
  IF (rate_by_link(k, ok, 'Bien') ->> 'already')::boolean OR NOT (rate_by_link(k, '{"punctual":1,"courtesy":1,"driving":1,"vehicle":1}') ->> 'already')::boolean THEN PERFORM t_fail('one answer only'); END IF;
  RESET ROLE; PERFORM t_as('');
  IF NOT EXISTS (SELECT 1 FROM ride_reviews WHERE ride_id = r AND reviewer_id = u AND driver_id = d AND score = 4 AND driving = 2 AND comment = 'Bien') THEN PERFORM t_fail('answer not kept'); END IF;
END $$;
ROLLBACK;
\echo '111. Paying the driver directly: numbers, answers, commission, operators that are down'
BEGIN;
DO $$
DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; o uuid := 'b9860000-0000-0000-0000-000000000002'; d uuid := 'b9720004-0000-0000-0000-000000000001'; r uuid; j jsonb; due int; due2 int; n int; adm uuid; i int;
BEGIN
  PERFORM t_as(''); SET LOCAL session_replication_role = replica;
  SELECT id INTO adm FROM profiles WHERE role = 'admin' LIMIT 1;
  UPDATE ride_requests SET status = 'cancelled' WHERE driver_id = d AND status IN ('accepted', 'arrived', 'in_progress');
  UPDATE cash_dues SET forgiven_at = now() WHERE driver_id = d; UPDATE profiles SET wallet_balance = 0 WHERE id = d; DELETE FROM payment_attempts;
  UPDATE app_settings SET value = value || '{"enabled": true}' WHERE key = 'cash_commission';
  INSERT INTO ride_requests (user_id, driver_id, pickup, destination, status, started_at, vehicle_type, service_type, fare, payment_method, payment_status)
    VALUES (u, d, 'Akwa, Douala', 'Bonanjo, Douala', 'in_progress', now(), 'Car', 'standard', 2000, 'MTN MoMo', 'pending') RETURNING id INTO r;
  SET LOCAL session_replication_role = origin;
  SET LOCAL ROLE authenticated;
  PERFORM t_as(u::text);
  BEGIN PERFORM save_pay_number('mtn', '670000001', 'Faux Nom'); PERFORM t_fail('a passenger saved a payment number'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM t_as(d::text);
  BEGIN PERFORM save_pay_number('mtn', '670000001', 'Samuel Ndongo'); PERFORM t_fail('number changed during a trip'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'IN_TRIP%' THEN RAISE; END IF; END;
  RESET ROLE; PERFORM t_as('');
  INSERT INTO driver_pay_numbers VALUES (d, 'mtn', '237670000001', 'Samuel Ndongo');
  SET LOCAL ROLE authenticated; PERFORM t_as(o::text);
  BEGIN PERFORM ride_pay_ways(r); PERFORM t_fail('ways to pay shown to somebody else'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  SELECT count(*) INTO n FROM driver_pay_numbers; IF n <> 0 THEN PERFORM t_fail('payment numbers readable by others'); END IF;
  PERFORM t_as(u::text);
  j := ride_pay_ways(r); IF j #>> '{numbers,0,phone}' <> '237670000001' THEN PERFORM t_fail('number missing ' || j::text); END IF;
  BEGIN PERFORM paid_driver_direct(r, 'mtn'); PERFORM t_fail('paid before arrival'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'NOT_NOW%' THEN RAISE; END IF; END;
  RESET ROLE; PERFORM t_as(''); UPDATE ride_requests SET status = 'completed', completed_at = now() WHERE id = r;
  IF EXISTS (SELECT 1 FROM cash_dues WHERE job_id = r) THEN PERFORM t_fail('commission noted before the way to pay is known'); END IF;
  SET LOCAL ROLE authenticated; PERFORM t_as(u::text);
  BEGIN PERFORM paid_driver_direct(r, 'orange'); PERFORM t_fail('paid on a number the driver does not have'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'NO_NUMBER%' THEN RAISE; END IF; END;
  PERFORM paid_driver_direct(r, 'mtn', 'mp-12 <b>'); PERFORM paid_driver_direct(r, 'mtn');
  IF (SELECT payment_status FROM ride_requests WHERE id = r) = 'paid' THEN PERFORM t_fail('the passenger alone closed the payment'); END IF;
  IF (SELECT ref FROM direct_payments WHERE ride_id = r) <> 'MP-12B' THEN PERFORM t_fail('reference not cleaned'); END IF;
  BEGIN UPDATE direct_payments SET state = 'received' WHERE ride_id = r; PERFORM t_fail('state written by hand'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM answer_direct_payment(r, true); PERFORM t_fail('the passenger answered for the driver'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM t_as(d::text);
  IF answer_direct_payment(r, false) <> 'refused' THEN PERFORM t_fail('first no'); END IF;
  PERFORM t_as(u::text); PERFORM paid_driver_direct(r, 'mtn');
  PERFORM t_as(d::text); IF answer_direct_payment(r, false) <> 'checking' THEN PERFORM t_fail('second no goes to the team'); END IF;
  PERFORM t_as(u::text);
  BEGIN PERFORM paid_driver_direct(r, 'mtn'); PERFORM t_fail('sent again while the team checks'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'CHECKING%' THEN RAISE; END IF; END;
  BEGIN PERFORM admin_settle_direct(r, true); PERFORM t_fail('settled by a passenger'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM admin_pay_ways(); PERFORM t_fail('team page open to all'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM admin_set_channel('mtn', 'closed'); PERFORM t_fail('operator closed by a passenger'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM t_as(d::text); IF answer_direct_payment(r, true) <> 'received' THEN PERFORM t_fail('late yes'); END IF;
  RESET ROLE; PERFORM t_as('');
  IF (SELECT payment_status || payment_method FROM ride_requests WHERE id = r) <> 'paidCash · MTN MoMo' THEN PERFORM t_fail('ride not paid'); END IF;
  -- The driver holds the whole fare: the commission is owed once, the wallet gets nothing.
  SELECT count(*), sum(amount) INTO n, due FROM cash_dues WHERE job_id = r;
  SELECT 2000 - e.amount - e.tax_withheld INTO due2 FROM driver_earnings e WHERE ride_id = r;
  IF n <> 1 OR due <> due2 OR (SELECT wallet_balance FROM profiles WHERE id = d) <> 0 OR EXISTS (SELECT 1 FROM driver_settlements WHERE ride_id = r) THEN PERFORM t_fail('commission ' || n || ' ' || coalesce(due, 0) || ' ' || due2); END IF;
  -- Silence for a day counts as received.
  UPDATE ride_requests SET payment_status = 'pay_on_arrival' WHERE id = r; UPDATE direct_payments SET state = 'sent', sent_at = now() - interval '25 hours' WHERE ride_id = r; PERFORM direct_pay_sweep();
  IF (SELECT payment_status FROM ride_requests WHERE id = r) <> 'paid' OR (SELECT settled_by FROM direct_payments WHERE ride_id = r) <> 'time' THEN PERFORM t_fail('silence'); END IF;
  -- One person alone cannot make an operator look down; three can.
  FOR i IN 1..6 LOOP INSERT INTO payment_attempts (reference, user_id, purpose, amount, operator, phone, status, failure_reason) VALUES ('T111-' || i, u, 'wallet_topup', 500, 'mtn', '237670000009', 'failed', 'NO_PROVIDER_AVAILABLE'); END LOOP;
  IF NOT (SELECT up FROM pay_channel_stats() WHERE operator = 'mtn') THEN PERFORM t_fail('one person closed an operator'); END IF;
  INSERT INTO payment_attempts (reference, user_id, purpose, amount, operator, phone, status, failure_reason) VALUES ('T111-a', o, 'wallet_topup', 500, 'mtn', '237670000009', 'failed', 'NO_ANSWER'), ('T111-b', d, 'wallet_topup', 500, 'mtn', '237670000009', 'failed', 'NO_ANSWER');
  IF (SELECT up FROM pay_channel_stats() WHERE operator = 'mtn') OR NOT (SELECT up FROM pay_channel_stats() WHERE operator = 'orange') THEN PERFORM t_fail('operator down not seen'); END IF;
  UPDATE pay_channels SET mode = 'closed' WHERE operator = 'orange';
  SET LOCAL ROLE authenticated; PERFORM t_as(u::text);
  IF pay_ways_down() <> ARRAY['mtn', 'orange'] THEN PERFORM t_fail('ways down ' || pay_ways_down()::text); END IF;
  BEGIN PERFORM start_payment('wallet_topup', 'orange', '690000001', 500); PERFORM t_fail('payment started on a closed operator'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'CHANNEL_DOWN%' THEN RAISE; END IF; END;
  -- The team: operators, a disagreement, two drivers with one number.
  PERFORM t_as(adm::text); PERFORM admin_set_channel('orange', 'auto');
  RESET ROLE; PERFORM t_as(''); UPDATE direct_payments SET state = 'checking' WHERE ride_id = r; UPDATE cash_dues SET collected = 0, forgiven_at = NULL WHERE job_id = r;
  INSERT INTO driver_pay_numbers VALUES (o, 'mtn', '237670000077', 'Autre Personne');
  SET LOCAL ROLE authenticated; PERFORM t_as(adm::text);
  IF jsonb_array_length(admin_pay_ways() -> 'checks') <> 1 THEN PERFORM t_fail('team list'); END IF;
  PERFORM admin_settle_direct(r, false);
  PERFORM t_as(d::text); PERFORM save_pay_number('mtn', '670 000 077', 'Samuel  Ndongo');
  RESET ROLE; PERFORM t_as('');
  IF (SELECT forgiven_at FROM cash_dues WHERE job_id = r) IS NULL THEN PERFORM t_fail('commission kept on a trip never paid'); END IF;
  IF NOT EXISTS (SELECT 1 FROM siem_events WHERE event_type = 'payment_anomaly' AND user_id = d AND fingerprint LIKE 'pay-number-%') THEN PERFORM t_fail('shared number not seen'); END IF;
END $$;
ROLLBACK;
\echo '112. Who ends a trip: far from the destination, the question, the price, the team'
BEGIN;
DO $$
DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; o uuid := 'b9860000-0000-0000-0000-000000000002'; d uuid := 'b9720004-0000-0000-0000-000000000001'; r uuid; j jsonb; w0 int; w1 int; adm uuid; k int;
BEGIN
  PERFORM t_as(''); SELECT id INTO adm FROM profiles WHERE role = 'admin' LIMIT 1;
  FOR k IN 1..6 LOOP
    RESET ROLE; PERFORM t_as(''); SET LOCAL session_replication_role = replica;
    UPDATE trip_early_ends SET created_at = created_at - interval '3 hours', answered_at = answered_at - interval '3 hours';
    UPDATE ride_requests SET status = 'cancelled' WHERE (driver_id = d OR user_id = u) AND status IN ('searching', 'accepted', 'arrived', 'in_progress');
    INSERT INTO ride_requests (user_id, driver_id, pickup, destination, pickup_lat, pickup_lng, destination_lat, destination_lng, status, started_at, vehicle_type, service_type, fare, payment_method, payment_status)
      VALUES (u, d, 'Akwa, Douala', 'Bonamoussadi, Douala', 4.05, 9.70, 4.09, 9.74, 'in_progress', now() - interval '12 minutes', 'Car', 'standard', 2000, CASE WHEN k = 2 THEN 'MboaExpress Wallet' ELSE 'Cash' END, CASE WHEN k = 2 THEN 'paid' ELSE 'pay_on_arrival' END) RETURNING id INTO r;
    DELETE FROM user_locations WHERE user_id = d;
    -- Halfway, except the fifth: no position at all.
    IF k <> 5 THEN INSERT INTO user_locations (user_id, latitude, longitude) VALUES (d, 4.07, 9.72); END IF;
    SET LOCAL session_replication_role = origin; SET LOCAL ROLE authenticated;
    IF k = 1 THEN
      PERFORM t_as(o::text);
      BEGIN PERFORM trip_end_check(r); PERFORM t_fail('trip read by a stranger'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
      BEGIN PERFORM ask_to_get_out(r); PERFORM t_fail('a stranger stopped the trip'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
      PERFORM t_as(u::text);
      BEGIN PERFORM end_trip_early(r, 'passenger'); PERFORM t_fail('the passenger ended for the driver'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
      PERFORM t_as(d::text);
      BEGIN UPDATE ride_requests SET status = 'completed' WHERE id = r; PERFORM t_fail('ended far away without a reason'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'FAR_FROM%' THEN RAISE; END IF; END;
      BEGIN PERFORM end_trip_early(r, 'bored'); PERFORM t_fail('invented reason'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'REASON%' THEN RAISE; END IF; END;
      -- The driver stops: half the way, half the price, and the passenger is asked.
      j := end_trip_early(r, 'blocked');
      IF (j ->> 'fare')::int NOT BETWEEN 975 AND 1000 THEN PERFORM t_fail('price of the distance ' || j::text); END IF;
      IF trip_end_info(r) ? 'answer' OR my_trip_end() IS NOT NULL THEN PERFORM t_fail('the driver sees the passenger side'); END IF;
      BEGIN PERFORM 1 FROM trip_early_ends; PERFORM t_fail('early ends readable'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
      BEGIN PERFORM answer_trip_end(r, true); PERFORM t_fail('the driver answered for the passenger'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
      PERFORM t_as(u::text); j := my_trip_end();
      IF NOT (j ->> 'ask')::boolean OR NOT (j ->> 'sos')::boolean THEN PERFORM t_fail('question or SOS missing ' || j::text); END IF;
      BEGIN PERFORM admin_trip_ends(); PERFORM t_fail('team list open'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
      PERFORM answer_trip_end(r, false);
      IF NOT (my_trip_end() ->> 'sos')::boolean THEN PERFORM t_fail('SOS gone after no'); END IF;
      PERFORM t_as(adm::text);
      IF jsonb_array_length(admin_trip_ends()) <> 1 THEN PERFORM t_fail('the team does not see it'); END IF;
      PERFORM admin_settle_trip_end(r, true);
      RESET ROLE; PERFORM t_as('');
      IF NOT EXISTS (SELECT 1 FROM driver_drops WHERE job_id = r AND kind = 'ended_early' AND asked) THEN PERFORM t_fail('not in the follow-up of drivers'); END IF;
      IF (SELECT amount + tax_withheld FROM driver_earnings WHERE ride_id = r) > 1000 OR EXISTS (SELECT 1 FROM ride_messages WHERE ride_id = r AND body LIKE '%have arrived%') THEN PERFORM t_fail('earning or message of a full trip'); END IF;
    ELSIF k = 2 THEN
      -- Paid in advance: the part not travelled goes back.
      SELECT wallet_balance INTO w0 FROM profiles WHERE id = u; PERFORM t_as(d::text); j := end_trip_early(r, 'danger');
      RESET ROLE; PERFORM t_as(''); SELECT wallet_balance INTO w1 FROM profiles WHERE id = u;
      IF w1 - w0 <> 2000 - (j ->> 'fare')::int OR (SELECT sum(amount) FROM wallet_transactions WHERE ride_id = r AND method = 'Refund') <> w1 - w0 THEN PERFORM t_fail('refund ' || w1 - w0); END IF;
      -- No answer after three minutes: the team is told once.
      UPDATE trip_early_ends SET created_at = now() - interval '4 minutes' WHERE ride_id = r;
      IF trip_end_sweep() <> 1 OR trip_end_sweep() <> 0 THEN PERFORM t_fail('silence'); END IF;
    ELSIF k = 3 THEN
      -- The passenger asks: full price, nothing to ask again, nothing against the driver.
      PERFORM t_as(u::text); PERFORM ask_to_get_out(r); PERFORM t_as(d::text);
      IF NOT get_out_asked(r) THEN PERFORM t_fail('the driver is not told'); END IF;
      j := end_trip_early(r, 'breakdown');
      IF (j ->> 'fare')::int <> 2000 THEN PERFORM t_fail('full price ' || j::text); END IF;
      PERFORM t_as(u::text); IF my_trip_end() ->> 'ride' = r::text THEN PERFORM t_fail('asked twice'); END IF;
      RESET ROLE; PERFORM t_as(''); IF EXISTS (SELECT 1 FROM driver_drops WHERE job_id = r) THEN PERFORM t_fail('counted against the driver'); END IF;
    ELSIF k = 4 THEN
      -- A breakdown in the first minutes costs nothing.
      RESET ROLE; PERFORM t_as(''); SET LOCAL session_replication_role = replica; UPDATE ride_requests SET started_at = now() - interval '2 minutes' WHERE id = r; SET LOCAL session_replication_role = origin; SET LOCAL ROLE authenticated;
      PERFORM t_as(d::text); PERFORM end_trip_early(r, 'breakdown');
      RESET ROLE; PERFORM t_as('');
      IF (SELECT fare || payment_status FROM ride_requests WHERE id = r) <> '0paid' OR EXISTS (SELECT 1 FROM cash_dues WHERE job_id = r) THEN PERFORM t_fail('early breakdown'); END IF;
    ELSIF k = 5 THEN
      -- No position: the trip ends, the passenger is asked, and the team hears only a no.
      PERFORM t_as(d::text); UPDATE ride_requests SET status = 'completed' WHERE id = r;
      PERFORM t_as(u::text); j := my_trip_end();
      IF j ->> 'reason' <> 'unseen' OR (j ->> 'sos')::boolean OR trip_end_info(r) IS NOT NULL THEN PERFORM t_fail('unseen end ' || j::text); END IF;
    ELSE
      -- Near the destination: nothing changes.
      RESET ROLE; PERFORM t_as(''); SET LOCAL session_replication_role = replica; UPDATE user_locations SET latitude = 4.0880, longitude = 9.7385 WHERE user_id = d; SET LOCAL session_replication_role = origin; SET LOCAL ROLE authenticated;
      PERFORM t_as(d::text); UPDATE ride_requests SET status = 'completed' WHERE id = r;
      RESET ROLE; PERFORM t_as(''); IF EXISTS (SELECT 1 FROM trip_early_ends WHERE ride_id = r) OR (SELECT fare FROM ride_requests WHERE id = r) <> 2000 THEN PERFORM t_fail('normal end changed'); END IF;
    END IF;
  END LOOP;
END $$;
ROLLBACK;
\echo '113. Border relay: who sees a half, two drivers first, the order, a refusal at the border, the way back'
BEGIN;
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('b9f10000-0000-0000-0000-000000000001', 'relay.far@t.cm', '{"full_name":"Obiang Far","phone":"690720091","role":"driver"}'),
  ('b9f10000-0000-0000-0000-000000000002', 'relay.none@t.cm', '{"full_name":"Not Chosen","phone":"690720092","role":"driver"}');
DO $$
DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; o uuid := 'b9860000-0000-0000-0000-000000000002'; a uuid := 'b9720004-0000-0000-0000-000000000001'; z uuid := 'b9f10000-0000-0000-0000-000000000001'; n uuid := 'b9f10000-0000-0000-0000-000000000002';
  adm uuid; q jsonb; j jsonb; rel uuid; x border_relays%ROWTYPE; k int; w int; w2 int; bk uuid; p text; t int;
BEGIN
  PERFORM t_as(''); SELECT id INTO adm FROM profiles WHERE role = 'admin' LIMIT 1;
  SET LOCAL session_replication_role = replica;
  UPDATE profiles SET provider_status = 'active', vehicle_type = 'Car', is_online = true, wallet_balance = 0 WHERE id IN (a, z, n);
  UPDATE profiles SET wallet_balance = 300000 WHERE id = u;
  UPDATE ride_requests SET status = 'cancelled' WHERE (driver_id IN (a, z, n) OR user_id = u) AND status NOT IN ('completed', 'cancelled');
  UPDATE ride_requests SET payment_status = 'paid' WHERE user_id = u AND status = 'completed';
  DELETE FROM cash_dues WHERE driver_id IN (a, z, n); DELETE FROM relay_drivers;
  INSERT INTO app_settings (key, value) VALUES ('demo_wallet_topups', 'false') ON CONFLICT (key) DO UPDATE SET value = 'false';
  UPDATE border_crossings SET relay = 'test', status = 'unknown', checked_at = NULL, partner = NULL, near_meet = NULL, far_meet = NULL WHERE id = 'kye-ossi-bitam';
  SET LOCAL session_replication_role = origin; SET LOCAL ROLE authenticated;

  -- Not a test project: closed, and the team cannot open it before everything is there.
  PERFORM t_as(u::text); IF relay_quote(3.848, 11.502, 2.0837, 11.4834) IS NOT NULL THEN PERFORM t_fail('test relay outside a test project'); END IF;
  BEGIN PERFORM admin_relays(); PERFORM t_fail('relays read by a passenger'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM admin_relay_driver('kye-ossi-bitam', z, 'far'); PERFORM t_fail('a passenger chose a driver'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM 1 FROM border_relays; PERFORM t_fail('table read directly'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM t_as(adm::text);
  FOREACH p IN ARRAY ARRAY['test', 'open'] LOOP BEGIN PERFORM admin_relay_set('kye-ossi-bitam', p, 'A', 'B'); PERFORM t_fail('relay set to ' || p); EXCEPTION WHEN raise_exception THEN IF SQLERRM !~ 'STATUS|POST' THEN RAISE; END IF; END; END LOOP;
  BEGIN PERFORM admin_relay_driver('kye-ossi-bitam', z, 'far'); PERFORM t_fail('a driver of Cameroon chosen for Gabon'); EXCEPTION WHEN raise_exception THEN IF SQLERRM !~ 'COUNTRY' THEN RAISE; END IF; END;
  RESET ROLE; PERFORM t_as(''); UPDATE profiles SET country_code = 'GA' WHERE id = z; SET LOCAL ROLE authenticated; PERFORM t_as(adm::text);
  PERFORM admin_relay_driver('kye-ossi-bitam', a, 'near'); PERFORM admin_relay_driver('kye-ossi-bitam', z, 'far');
  PERFORM admin_check_crossing('kye-ossi-bitam', 'open', 'Border police, by phone');
  BEGIN PERFORM admin_relay_set('kye-ossi-bitam', 'open', 'A', 'B'); PERFORM t_fail('opened without a partner'); EXCEPTION WHEN raise_exception THEN IF SQLERRM !~ 'PARTNER' THEN RAISE; END IF; END;
  PERFORM admin_check_crossing('kye-ossi-bitam', 'open', 'Border police, by phone', NULL, NULL, 'Transport du Nord, Bitam'); PERFORM admin_relay_set('kye-ossi-bitam', 'open', 'Car park', 'Station');

  FOR k IN 1..3 LOOP
    RESET ROLE; PERFORM t_as(''); DELETE FROM cash_dues WHERE driver_id IN (a, z); SET LOCAL ROLE authenticated;
    PERFORM t_as(u::text); q := relay_quote(3.848, 11.502, 2.0837, 11.4834); t := (q ->> 'total')::int;
    IF k = 1 THEN
      IF t <> (q -> 'one' ->> 'fare')::int + (q -> 'two' ->> 'fare')::int OR q ->> 'state' <> 'open' THEN PERFORM t_fail('quote ' || q::text); END IF;
      BEGIN PERFORM relay_book('Bastos, Yaoundé', 3.848, 11.502, 'Bitam, Gabon', 2.0837, 11.4834, now() + interval '8 hours', 1, 0, 'Cash', 100, true); PERFORM t_fail('own price'); EXCEPTION WHEN raise_exception THEN IF SQLERRM !~ 'QUOTE_EXPIRED' THEN RAISE; END IF; END;
      BEGIN PERFORM relay_book('Bastos, Yaoundé', 3.848, 11.502, 'Bitam, Gabon', 2.0837, 11.4834, now() + interval '8 hours', 1, 0, 'Cash', t, false); PERFORM t_fail('without papers'); EXCEPTION WHEN raise_exception THEN IF SQLERRM !~ 'PAPERS_FIRST' THEN RAISE; END IF; END;
      BEGIN PERFORM relay_book('Bastos, Yaoundé', 3.848, 11.502, 'Bitam, Gabon', 2.0837, 11.4834, now() + interval '1 hour', 1, 0, 'Cash', t, true); PERFORM t_fail('too soon'); EXCEPTION WHEN raise_exception THEN IF SQLERRM !~ 'TOO_SOON' THEN RAISE; END IF; END;
    END IF;
    RESET ROLE; PERFORM t_as(''); SELECT wallet_balance INTO w FROM profiles WHERE id = u; SET LOCAL ROLE authenticated; PERFORM t_as(u::text);
    rel := relay_book('Bastos, Yaoundé', 3.848, 11.502, 'Bitam, Gabon', 2.0837, 11.4834, now() + interval '8 hours', 1, 0, 'Cash', t, true);
    IF k = 1 THEN BEGIN PERFORM relay_book('Bastos, Yaoundé', 3.848, 11.502, 'Bitam, Gabon', 2.0837, 11.4834, now() + interval '9 hours', 1, 0, 'Cash', t, true); PERFORM t_fail('two at once'); EXCEPTION WHEN raise_exception THEN IF SQLERRM !~ 'RELAY_ACTIVE' THEN RAISE; END IF; END; END IF;
    RESET ROLE; PERFORM t_as(''); SELECT * INTO x FROM border_relays WHERE id = rel;
    IF w - (SELECT wallet_balance FROM profiles WHERE id = u) <> (q -> 'two' ->> 'fare')::int THEN PERFORM t_fail('second half not kept'); END IF;
    SET LOCAL ROLE authenticated;

    IF k = 1 THEN
      -- Each half is seen and taken only on its own side.
      PERFORM t_as(n::text); IF EXISTS (SELECT 1 FROM ride_requests WHERE id IN (x.leg1, x.leg2)) THEN PERFORM t_fail('seen by a driver who was not chosen'); END IF;
      BEGIN PERFORM accept_ride(x.leg2); PERFORM t_fail('taken by a driver who was not chosen'); EXCEPTION WHEN insufficient_privilege OR raise_exception THEN NULL; END;
      PERFORM t_as(a::text); IF (SELECT array_agg(id) FROM ride_requests WHERE id IN (x.leg1, x.leg2)) IS DISTINCT FROM ARRAY[x.leg1] THEN PERFORM t_fail('sees the wrong half'); END IF;
      BEGIN PERFORM accept_ride(x.leg2); PERFORM t_fail('took the other side'); EXCEPTION WHEN insufficient_privilege OR raise_exception THEN NULL; END;
      PERFORM t_as(o::text); IF my_relay() IS NOT NULL THEN PERFORM t_fail('seen by a stranger'); END IF;
      BEGIN PERFORM relay_crossing(rel); PERFORM t_fail('stranger crossed'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
      BEGIN PERFORM relay_say(rel, 'late'); PERFORM t_fail('stranger wrote'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END IF;
    PERFORM t_as(a::text); PERFORM accept_ride(x.leg1);
    IF k = 1 THEN
      -- Nobody leaves before the other driver is there.
      RESET ROLE; PERFORM t_as(''); UPDATE ride_requests SET status = 'arrived' WHERE id = x.leg1; SELECT pin INTO p FROM ride_pins WHERE ride_id = x.leg1; SET LOCAL ROLE authenticated; PERFORM t_as(a::text);
      BEGIN PERFORM start_trip_with_pin(x.leg1, p); PERFORM t_fail('left without the second driver'); EXCEPTION WHEN raise_exception THEN IF SQLERRM !~ 'RELAY_WAIT' THEN RAISE; END IF; END;
    END IF;
    PERFORM t_as(z::text); PERFORM accept_ride(x.leg2); j := my_relay();
    IF j ->> 'me' <> 'two' OR j ->> 'step' <> 'ready' OR j ? 'total' OR j ? 'pin' THEN PERFORM t_fail('driver two ' || j::text); END IF;
    IF k = 3 THEN
      -- Cancelled before the road: both halves, and everything comes back.
      PERFORM t_as(u::text); PERFORM cancel_ride(x.leg1, 'Plans changed');
      RESET ROLE; PERFORM t_as('');
      IF (SELECT string_agg(status, ',') FROM ride_requests WHERE id IN (x.leg1, x.leg2)) <> 'cancelled,cancelled' OR (SELECT wallet_balance FROM profiles WHERE id = u) <> w THEN PERFORM t_fail('cancel together ' || (SELECT wallet_balance FROM profiles WHERE id = u) || ' / ' || w); END IF;
      CONTINUE;
    END IF;
    RESET ROLE; PERFORM t_as(''); UPDATE ride_requests SET status = 'arrived' WHERE id = x.leg1 AND status = 'accepted'; UPDATE ride_requests SET status = 'in_progress' WHERE id = x.leg1;
    -- Driver 1 is near the post: driver 2 is called, and his hour follows.
    SET LOCAL session_replication_role = replica; DELETE FROM user_locations WHERE user_id IN (a, z); INSERT INTO user_locations (user_id, latitude, longitude) VALUES (a, 2.30, 11.36), (z, 2.1580, 11.3560); SET LOCAL session_replication_role = origin;
    PERFORM relay_sweep();
    IF (SELECT come_at FROM border_relays WHERE id = rel) IS NULL OR (SELECT scheduled_time FROM ride_requests WHERE id = x.leg2) > now() + interval '80 minutes' THEN PERFORM t_fail('second driver not called'); END IF;
    -- Driver 2 is there early: no waiting is counted, no "passenger did not come".
    UPDATE ride_requests SET status = 'arrived' WHERE id = x.leg2; SET LOCAL session_replication_role = replica; UPDATE ride_requests SET arrived_at = now() - interval '3 hours', scheduled_time = now() - interval '3 hours' WHERE id = x.leg2; SET LOCAL session_replication_role = origin;
    SELECT pin INTO p FROM ride_pins WHERE ride_id = x.leg2; SET LOCAL ROLE authenticated; PERFORM t_as(z::text);
    BEGIN PERFORM passenger_no_show(x.leg2); PERFORM t_fail('no-show before the crossing'); EXCEPTION WHEN raise_exception THEN IF SQLERRM !~ 'TOO_EARLY' THEN RAISE; END IF; END;
    BEGIN PERFORM start_trip_with_pin(x.leg2, p); PERFORM t_fail('second half before the first'); EXCEPTION WHEN raise_exception THEN IF SQLERRM !~ 'RELAY_ORDER' THEN RAISE; END IF; END;
    PERFORM t_as(u::text); IF my_relay() ->> 'pin' IS NOT NULL THEN PERFORM t_fail('PIN shown too early'); END IF;
    BEGIN PERFORM relay_crossing(rel); PERFORM t_fail('crossed on the road'); EXCEPTION WHEN raise_exception THEN IF SQLERRM !~ 'RELAY_ORDER' THEN RAISE; END IF; END;
    PERFORM t_as(a::text); PERFORM relay_say(rel, 'control'); PERFORM relay_say(rel, 'control');
    RESET ROLE; PERFORM t_as(''); UPDATE ride_requests SET status = 'completed', payment_status = 'paid' WHERE id = x.leg1; SET LOCAL ROLE authenticated;
    PERFORM t_as(u::text); j := my_relay();
    IF j ->> 'step' <> 'at_post' OR j ->> 'pin' IS DISTINCT FROM p OR jsonb_array_length(j -> 'notes') <> 1 THEN PERFORM t_fail('at the post ' || j::text); END IF;
    PERFORM relay_crossing(rel); IF my_relay() ->> 'step' <> 'crossing' THEN PERFORM t_fail('crossing'); END IF;
    BEGIN PERFORM cancel_ride(x.leg2, NULL); PERFORM t_fail('left the second driver without his travel'); EXCEPTION WHEN raise_exception THEN IF SQLERRM !~ 'RELAY_STOP' THEN RAISE; END IF; END;
    IF k = 1 THEN
      PERFORM t_as(z::text); IF NOT (start_trip_with_pin(x.leg2, p) ->> 'ok')::boolean THEN PERFORM t_fail('PIN at the border'); END IF;
      PERFORM t_as(a::text); IF my_relay() IS NOT NULL THEN PERFORM t_fail('first driver still held'); END IF;
      PERFORM t_as(u::text); IF my_relay() ->> 'step' <> 'riding' THEN PERFORM t_fail('riding'); END IF;
      BEGIN PERFORM relay_refused(rel); PERFORM t_fail('refused after the crossing'); EXCEPTION WHEN raise_exception THEN NULL; END;
      RESET ROLE; PERFORM t_as(''); SET LOCAL session_replication_role = replica; UPDATE ride_requests SET started_at = now() - interval '1 hour' WHERE id = x.leg2; SET LOCAL session_replication_role = origin; UPDATE ride_requests SET status = 'completed' WHERE id = x.leg2;
      SET LOCAL ROLE authenticated; PERFORM t_as(u::text); IF my_relay() IS NOT NULL THEN PERFORM t_fail('still open'); END IF;
      RESET ROLE; PERFORM t_as(''); IF (SELECT count(*) FROM driver_earnings WHERE ride_id IN (x.leg1, x.leg2)) <> 2 THEN PERFORM t_fail('two earnings'); END IF;
      IF (SELECT tax_withheld FROM driver_earnings WHERE ride_id = x.leg2) <> 0 THEN PERFORM t_fail('tax of Cameroon on a driver of Gabon'); END IF;
      SET LOCAL ROLE authenticated;
    ELSE
      -- Refused: driver 2 was seen there, his travel is paid once; driver 1 drives back.
      RESET ROLE; PERFORM t_as(''); SELECT wallet_balance INTO w FROM profiles WHERE id = u; SELECT wallet_balance INTO w2 FROM profiles WHERE id = z; SET LOCAL ROLE authenticated; PERFORM t_as(u::text);
      j := relay_refused(rel); IF (relay_refused(rel) ->> 'fee')::int <> (j ->> 'fee')::int OR (j ->> 'fee')::int <> (q ->> 'travel')::int THEN PERFORM t_fail('travel ' || j::text); END IF;
      RESET ROLE; PERFORM t_as('');
      IF (SELECT wallet_balance FROM profiles WHERE id = u) - w <> (q -> 'two' ->> 'fare')::int - (q ->> 'travel')::int OR (SELECT wallet_balance FROM profiles WHERE id = z) - w2 <> (q ->> 'travel')::int THEN PERFORM t_fail('refusal money'); END IF;
      IF EXISTS (SELECT 1 FROM no_shows WHERE ride_id = x.leg2) THEN PERFORM t_fail('refusal counted as a no-show'); END IF;
      SET LOCAL ROLE authenticated; PERFORM t_as(u::text); IF my_relay() ->> 'step' <> 'refused' THEN PERFORM t_fail('refused step'); END IF;
      bk := relay_back(rel, 'Cash'); IF relay_back(rel, 'Cash') <> bk OR my_relay() IS NOT NULL THEN PERFORM t_fail('two ways back'); END IF;
      RESET ROLE; PERFORM t_as(''); IF (SELECT driver_id || status || fare FROM ride_requests WHERE id = bk) <> a || 'accepted' || (q ->> 'back') THEN PERFORM t_fail('way back'); END IF;
      SET LOCAL session_replication_role = replica; UPDATE ride_requests SET status = 'completed', payment_status = 'paid', completed_at = now() - interval '1 day' WHERE id = bk; SET LOCAL session_replication_role = origin; SET LOCAL ROLE authenticated;
    END IF;
  END LOOP;
END $$;
ROLLBACK;
\echo '114. border relay page: only the roads offered, only to someone signed in'
BEGIN;
DO $$
DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; j jsonb;
BEGIN
  IF has_function_privilege('anon', 'public.relay_roads()', 'EXECUTE') THEN PERFORM t_fail('roads open to visitors'); END IF;
  DELETE FROM app_settings WHERE key = 'demo_wallet_topups';
  UPDATE border_crossings SET relay = 'test' WHERE id = 'kye-ossi-bitam';
  PERFORM t_as(u::text);
  IF relay_roads() <> '[]'::jsonb THEN PERFORM t_fail('test road shown outside a test project'); END IF;
  INSERT INTO app_settings (key, value) VALUES ('demo_wallet_topups', 'true');
  j := relay_roads();
  IF jsonb_array_length(j) <> 1 OR j -> 0 ->> 'id' <> 'kye-ossi-bitam' OR j -> 0 ->> 'state' <> 'test' THEN PERFORM t_fail('road missing: ' || j::text); END IF;
  IF j::text ILIKE '%driver%' OR j::text ILIKE '%partner%' THEN PERFORM t_fail('too much told'); END IF;
END $$;
ROLLBACK;

\echo '115. the right vehicle: people and suitcases decide the size, the size decides the fare'
BEGIN;
DO $$
DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; d uuid := 'b9720004-0000-0000-0000-000000000001'; adm uuid; k record; q record; car int; tx int; x uuid; r ride_requests%ROWTYPE; j jsonb; n int; a jsonb; h int;
BEGIN
  SELECT id INTO adm FROM profiles WHERE role = 'admin' LIMIT 1;
  SET LOCAL session_replication_role = replica;
  UPDATE ride_requests SET status = 'cancelled' WHERE user_id = u AND status NOT IN ('completed', 'cancelled'); UPDATE ride_requests SET payment_status = 'paid' WHERE user_id = u AND status = 'completed';
  UPDATE profiles SET country_code = 'CM' WHERE id = u;
  SET LOCAL session_replication_role = origin;
  FOR k IN SELECT * FROM (VALUES (1,0,'car'),(1,1,'car'),(1,2,'car'),(1,3,'big'),(4,2,'car'),(4,4,'big'),(1,5,'van'),(2,6,'van'),(5,0,'van'),(6,7,'van'),(7,0,'minibus'),(1,8,'minibus'),(8,10,'minibus')) v(p, b, s) LOOP
    IF size_for(k.p, k.b) IS DISTINCT FROM k.s THEN PERFORM t_fail(format('%s people %s bags: %s', k.p, k.b, size_for(k.p, k.b))); END IF;
  END LOOP;
  SET LOCAL ROLE authenticated; PERFORM t_as(u::text);
  SELECT total INTO car FROM quote_trip_for('CM', 4.0511, 9.7043, 4.0889, 9.7400, 1, 0) WHERE service_type = 'private_driver';
  SELECT total INTO tx FROM quote_trip('CM', 4.0511, 9.7043, 4.0889, 9.7400, 1) WHERE service_type = 'private_driver';
  IF car <> tx THEN PERFORM t_fail('a light trip changed price'); END IF;
  -- One suitcase: same price, no moto, no shared taxi.
  IF EXISTS (SELECT 1 FROM quote_trip_for('CM', 4.0511, 9.7043, 4.0889, 9.7400, 1, 1) WHERE service_type IN ('moto', 'coride')) THEN PERFORM t_fail('a suitcase on a moto'); END IF;
  -- Four suitcases: a large boot, not a taxi.
  SELECT * INTO q FROM quote_trip_for('CM', 4.0511, 9.7043, 4.0889, 9.7400, 1, 4) WHERE service_type = 'private_driver';
  IF q.total <= car OR abs(q.total - car * 1.25) > 50 THEN PERFORM t_fail(format('large boot %s for %s', q.total, car)); END IF;
  IF EXISTS (SELECT 1 FROM quote_trip_for('CM', 4.0511, 9.7043, 4.0889, 9.7400, 1, 4) WHERE service_type = 'standard') THEN PERFORM t_fail('a taxi for four suitcases'); END IF;
  x := book_ride_from_quote(q.quote_id, 'Akwa', 'Bonamoussadi', 'Cash', 1);
  SELECT * INTO r FROM ride_requests WHERE id = x;
  IF r.luggage_count <> 4 OR r.vehicle_size <> 'big' OR r.fare <> q.total THEN PERFORM t_fail('booked ' || to_jsonb(r)::text); END IF;
  -- The size is ours: not written from the phone, and not outgrown after the price.
  BEGIN UPDATE ride_requests SET vehicle_size = 'car' WHERE id = x; PERFORM t_fail('size written by the passenger'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN UPDATE ride_requests SET luggage_count = 7 WHERE id = x; PERFORM t_fail('more suitcases at the same price'); EXCEPTION WHEN raise_exception THEN IF SQLERRM !~ 'NEW_PRICE' THEN RAISE; END IF; END;
  SELECT * INTO q FROM quote_trip_for('CM', 4.0511, 9.7043, 4.0889, 9.7400, 1, 0) WHERE service_type = 'standard';
  x := book_ride_from_quote(q.quote_id, 'Akwa', 'Bonamoussadi', 'Cash', 1);
  BEGIN UPDATE ride_requests SET luggage_count = 5 WHERE id = x; PERFORM t_fail('five suitcases at the price of none'); EXCEPTION WHEN raise_exception THEN IF SQLERRM !~ 'NEW_PRICE' THEN RAISE; END IF; END;
  -- By the hour: our rate for the size, whatever the phone sends.
  INSERT INTO ride_requests (pickup, destination, vehicle_type, payment_method, fare, status, user_id, service_type, booking_mode, requested_hours, passenger_count, luggage_count, driver_service_option, private_driver_scope) VALUES ('Akwa', 'x', 'Car', 'Cash', 1, 'searching', u, 'private_driver_city', 'hourly', 1, 6, 0, 'driver_and_vehicle', 'city') RETURNING id INTO x;
  SELECT * INTO r FROM ride_requests WHERE id = x; SELECT hourly_rate_car INTO h FROM countries WHERE code = 'CM';
  IF r.vehicle_size <> 'van' OR abs(r.hourly_rate - h * 1.6) > 50 OR r.fare <> r.hourly_rate THEN PERFORM t_fail(format('van by the hour %s %s', r.hourly_rate, r.fare)); END IF;
  -- Another city.
  SELECT total INTO car FROM quote_long_trip_for('CM', 4.0511, 9.7043, 2.9406, 9.9102, 2, 1) WHERE service_type = 'intercity';
  SELECT * INTO q FROM quote_long_trip_for('CM', 4.0511, 9.7043, 2.9406, 9.9102, 6, 6) WHERE service_type = 'intercity';
  IF q.capacity <> 6 OR abs(q.total - car * 1.6) > 150 THEN PERFORM t_fail(format('van to Kribi %s for %s', q.total, car)); END IF;
  BEGIN PERFORM quote_trip_for('CM', 4.0511, 9.7043, 4.0889, 9.7400, 1, 11); PERFORM t_fail('eleven suitcases'); EXCEPTION WHEN raise_exception THEN NULL; END;
  BEGIN PERFORM quote_trip_for('CM', 4.0511, 9.7043, 4.0889, 9.7400, 9, 0); PERFORM t_fail('nine people'); EXCEPTION WHEN raise_exception THEN NULL; END;
  j := vehicle_advice(1, 0); IF j ->> 'size' <> 'car' OR NOT (j ->> 'moto')::boolean THEN PERFORM t_fail('advice ' || j::text); END IF;
  IF (vehicle_advice(1, 1) ->> 'moto')::boolean THEN PERFORM t_fail('moto advised with a suitcase'); END IF;
  -- The settings belong to the team, and stay in order.
  BEGIN PERFORM admin_vehicle_sizes(); PERFORM t_fail('sizes read by a passenger'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM admin_set_vehicle_sizes('{}'); PERFORM t_fail('sizes set by a passenger'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM t_as(adm::text); a := '{"car":{"seats":4,"bags":2,"pct":0},"big":{"seats":4,"bags":5,"pct":30},"van":{"seats":6,"bags":7,"pct":70},"minibus":{"seats":12,"bags":10,"pct":120}}';
  PERFORM admin_set_vehicle_sizes(a); IF size_fare(1000, 'big') <> 1300 THEN PERFORM t_fail('new supplement not used'); END IF;
  BEGIN PERFORM admin_set_vehicle_sizes(jsonb_set(a, '{van,pct}', '10')); PERFORM t_fail('a van cheaper than a car'); EXCEPTION WHEN raise_exception THEN NULL; END;
  RESET ROLE; PERFORM t_as('');
  IF has_function_privilege('anon', 'public.vehicle_advice(int,int)', 'EXECUTE') OR has_function_privilege('authenticated', 'public.ask_for(int,int)', 'EXECUTE') THEN PERFORM t_fail('open functions'); END IF;
END $$;

\echo '116. Stops on the way: the driver asks, the passenger decides, price and road follow'
DO $$ DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; o uuid := 'b9860000-0000-0000-0000-000000000002'; d uuid := 'b9720004-0000-0000-0000-000000000001'; r uuid; w uuid; s jsonb; p jsonb; st uuid; q ride_requests; bal int; f int; tok text;
BEGIN
  PERFORM t_as(''); SET LOCAL session_replication_role = replica;
  UPDATE ride_requests SET status = 'cancelled' WHERE (user_id = u OR driver_id = d) AND status IN ('searching', 'accepted', 'arrived', 'in_progress');
  DELETE FROM user_locations WHERE user_id = d;
  INSERT INTO ride_requests (user_id, driver_id, pickup, destination, pickup_lat, pickup_lng, destination_lat, destination_lng, status, vehicle_type, fare, payment_method, payment_status, service_type) VALUES (u, d, 'Akwa, Douala', 'Bonamoussadi, Douala', 4.0511, 9.7043, 4.0889, 9.7400, 'accepted', 'Car', 2000, 'Cash', 'pay_on_arrival', 'standard') RETURNING id INTO r;
  SET LOCAL session_replication_role = origin;
  -- The driver writes what they are told: a question, not a price.
  SET LOCAL ROLE authenticated; PERFORM t_as(d::text);
  s := trip_stop_add(r, 'Marché <Deïdo>, Douala', 4.0650, 9.7300);
  IF s::text LIKE '%<%' OR NOT (s #>> '{stops,0,asked}')::boolean OR (s ->> 'fare')::int <> 2000 THEN PERFORM t_fail('asked ' || s::text); END IF;
  st := (s #>> '{stops,0,id}')::uuid; f := (s #>> '{stops,0,extra}')::int;
  IF f < 100 OR f > 1500 THEN PERFORM t_fail('price of a stop ' || f); END IF;
  BEGIN PERFORM trip_stop_act(st, 'yes'); PERFORM t_fail('the driver says yes for the passenger'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM trip_stop_add(r, 'Bali, Douala', 4.04, 9.69); PERFORM t_fail('two questions at once'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'STOP_ASKED%' THEN RAISE; END IF; END;
  PERFORM t_as(o::text);
  IF trip_stops(r) IS NOT NULL THEN PERFORM t_fail('a stranger reads the stops'); END IF;
  BEGIN PERFORM trip_stop_act(st, 'no'); PERFORM t_fail('a stranger answers'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM trip_stop_price(r, 4.04, 9.69); PERFORM t_fail('a stranger asks the price'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM t_as(u::text);
  s := trip_stop_act(st, 'yes'); IF (s ->> 'fare')::int <> 2000 + f OR (s #>> '{stops,0,asked}')::boolean THEN PERFORM t_fail('accepted ' || s::text); END IF;
  BEGIN PERFORM trip_stop_act(st, 'yes'); PERFORM t_fail('accepted twice'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  -- No answer in ten minutes: the question is gone, nothing is paid.
  PERFORM t_as(d::text); s := trip_stop_add(r, 'Akwa Nord, Douala', 4.0800, 9.7350); st := (SELECT (x ->> 'id')::uuid FROM jsonb_array_elements(s -> 'stops') x WHERE (x ->> 'asked')::boolean);
  RESET ROLE; UPDATE ride_stops SET created_at = now() - interval '11 minutes' WHERE id = st; SET LOCAL ROLE authenticated; PERFORM t_as(u::text);
  s := trip_stop_act(st, 'yes'); IF (s ->> 'fare')::int <> 2000 + f THEN PERFORM t_fail('an old question paid'); END IF;
  RESET ROLE; PERFORM t_as('');
END $$;
DO $$ DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; d uuid := 'b9720004-0000-0000-0000-000000000001'; r uuid; w uuid; s jsonb; p jsonb; st uuid; s2 uuid; bal int; f int; x int; tok text; c jsonb;
BEGIN
  PERFORM t_as(''); SET LOCAL session_replication_role = replica;
  UPDATE ride_requests SET status = 'cancelled' WHERE (user_id = u OR driver_id = d) AND status IN ('searching', 'accepted', 'arrived', 'in_progress');
  DELETE FROM user_locations WHERE user_id = d;
  INSERT INTO ride_requests (user_id, driver_id, pickup, destination, pickup_lat, pickup_lng, destination_lat, destination_lng, status, vehicle_type, fare, payment_method, payment_status, service_type, started_at) VALUES (u, d, 'Akwa, Douala', 'Bonamoussadi, Douala', 4.0511, 9.7043, 4.0889, 9.7400, 'in_progress', 'Car', 2000, 'MboaExpress Wallet', 'paid', 'standard', now() - interval '3 minutes') RETURNING id INTO r;
  UPDATE profiles SET wallet_balance = 50 WHERE id = u;
  SET LOCAL session_replication_role = origin;
  SET LOCAL ROLE authenticated; PERFORM t_as(u::text);
  p := trip_stop_price(r, 4.0650, 9.7300); f := (p ->> 'extra')::int;
  IF (p ->> 'total')::int <> 2000 + f OR p ? 'seq' THEN PERFORM t_fail('price ' || p::text); END IF;
  BEGIN PERFORM trip_stop_add(r, 'Deïdo, Douala', 4.0650, 9.7300); PERFORM t_fail('a stop without having seen its price'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'STOP_PRICE%' THEN RAISE; END IF; END;
  BEGIN PERFORM trip_stop_add(r, 'Deïdo, Douala', 4.0650, 9.7300, f); PERFORM t_fail('a paid trip made longer for nothing'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'STOP_BALANCE%' THEN RAISE; END IF; END;
  IF (SELECT fare FROM ride_requests WHERE id = r) <> 2000 THEN PERFORM t_fail('price moved without the money'); END IF;
  BEGIN PERFORM trip_stop_price(r, 3.85, 11.5); PERFORM t_fail('stop in another city'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'STOP_FAR%' THEN RAISE; END IF; END;
  RESET ROLE; PERFORM t_as(''); UPDATE profiles SET wallet_balance = 5000 WHERE id = u; SET LOCAL ROLE authenticated; PERFORM t_as(u::text);
  s := trip_stop_add(r, 'Deïdo, Douala', 4.0650, 9.7300, f); st := (s #>> '{stops,0,id}')::uuid;
  -- On the way to the first one: it comes before it, whatever the order they were added.
  p := trip_stop_price(r, 4.0560, 9.7130); x := (p ->> 'extra')::int; s := trip_stop_add(r, 'Bonanjo, Douala', 4.0560, 9.7130, x); s2 := (s #>> '{stops,0,id}')::uuid;
  IF s2 = st THEN PERFORM t_fail('order of the stops ' || s::text); END IF;
  IF (SELECT wallet_balance FROM profiles WHERE id = u) <> 5000 - f - x THEN PERFORM t_fail('stops not paid'); END IF;
  -- The road goes to the next stop, from where the car is.
  c := trip_route_context(r); IF (c ->> 'ask')::boolean AND round((c #>> '{to,0}')::numeric, 3) <> 4.056 THEN PERFORM t_fail('road ' || c::text); END IF;
  -- Taken back: the money too, once.
  s := trip_stop_act(st, 'remove'); s := trip_stop_act(s2, 'remove'); 
  IF (SELECT wallet_balance FROM profiles WHERE id = u) <> 5000 OR (s ->> 'fare')::int <> 2000 THEN PERFORM t_fail('stop taken back ' || s::text); END IF;
  s := trip_stop_add(r, 'Deïdo, Douala', 4.0650, 9.7300, f); st := (s #>> '{stops,0,id}')::uuid;
  s := trip_stop_add(r, 'Akwa Nord, Douala', 4.0800, 9.7350, 9000); s2 := (s #>> '{stops,1,id}')::uuid; x := (s #>> '{stops,1,extra}')::int;
  tok := create_trip_share(r)::text; 
  RESET ROLE; PERFORM t_as('');
  -- The position tells it: there, then gone. Passing by the destination is not the end.
  INSERT INTO user_locations (user_id, latitude, longitude, updated_at) VALUES (d, 4.0889, 9.7400, now());
  IF (SELECT status FROM ride_requests WHERE id = r) <> 'in_progress' THEN PERFORM t_fail('ended with a stop to make'); END IF;
  UPDATE user_locations SET latitude = 4.0650, longitude = 9.7300, updated_at = now() WHERE user_id = d;
  IF (SELECT arrived_at IS NULL OR done_at IS NOT NULL FROM ride_stops WHERE id = st) THEN PERFORM t_fail('arrival at the stop'); END IF;
  SET LOCAL ROLE authenticated; PERFORM t_as(u::text);
  BEGIN PERFORM trip_stop_act(st, 'remove'); PERFORM t_fail('a stop reached, then not paid'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE; PERFORM t_as('');
  UPDATE user_locations SET latitude = 4.0700, longitude = 9.7320, updated_at = now() WHERE user_id = d;
  IF (SELECT done_at IS NULL FROM ride_stops WHERE id = st) THEN PERFORM t_fail('left the stop'); END IF;
  -- The second one is never made: not paid.
  bal := (SELECT wallet_balance FROM profiles WHERE id = u);
  UPDATE ride_requests SET status = 'completed' WHERE id = r;
  IF (SELECT fare FROM ride_requests WHERE id = r) <> 2000 + f OR (SELECT wallet_balance FROM profiles WHERE id = u) <> bal + x THEN PERFORM t_fail('a stop not made was paid'); END IF;
  IF NOT coalesce((SELECT amount FROM driver_earnings WHERE ride_id = r) BETWEEN (2000 + f) * 0.85 AND (2000 + f) * 0.95, false) THEN PERFORM t_fail('driver earning on the new price'); END IF;
  IF has_function_privilege('anon', 'public.trip_stop_add(uuid,text,float8,float8,int)', 'EXECUTE') OR has_function_privilege('authenticated', 'public.stop_agree(ride_requests,int,text)', 'EXECUTE') OR has_table_privilege('anon', 'ride_stops', 'INSERT') THEN PERFORM t_fail('open functions'); END IF;
END $$;

\echo '117. From the street: yellow taxis only, a place, a stop, and the app passengers see their new time'
DO $$ DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; d uuid := 'b9720004-0000-0000-0000-000000000001'; r uuid; run uuid; j jsonb; w jsonb; a jsonb; st uuid; before numeric; n int; day int := seat_price();
BEGIN
  PERFORM t_as(''); SET LOCAL session_replication_role = replica;
  UPDATE ride_requests SET status = 'cancelled' WHERE (user_id = u OR driver_id = d) AND status IN ('searching', 'accepted', 'arrived', 'in_progress');
  UPDATE taxi_runs SET closed_at = now() WHERE driver_id = d AND closed_at IS NULL; DELETE FROM taxi_street_riders;
  UPDATE profiles SET role = 'driver', provider_status = 'approved', vehicle_type = 'Car', deluxe_approved = false WHERE id = d;
  DELETE FROM user_locations WHERE user_id = d; INSERT INTO user_locations (user_id, latitude, longitude, updated_at) VALUES (d, 4.0511, 9.7043, now());
  UPDATE country_services SET status = 'on' WHERE country_code = 'CM' AND service = 'coride'; SET LOCAL session_replication_role = origin;
  SET LOCAL ROLE authenticated; PERFORM t_as(u::text);
  BEGIN PERFORM taxi_street_add('Deïdo, Douala', 4.0650, 9.7200); PERFORM t_fail('a passenger plays the driver'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM t_as(d::text);
  -- Looking at the price writes nothing.
  w := taxi_street_add('Bonamoussadi, Douala', 4.0889, 9.7400, 1, false, false, true);
  IF (w ->> 'fare')::int <> day * 2 OR (my_shared_taxi() ->> 'street')::int <> 0 THEN PERFORM t_fail('price from the street ' || w::text); END IF;
  -- Alone in the taxi: the tariff of the taxi, and the stops in the order asked.
  w := taxi_street_add('Bonamoussadi, Douala', 4.0889, 9.7400, 1, true); j := my_shared_taxi();
  IF (j ->> 'free')::int <> 0 OR (j #>> '{stops,0,fare}')::int <> (w ->> 'fare')::int OR (w ->> 'fare')::int < 700 THEN PERFORM t_fail('whole taxi ' || j::text); END IF;
  st := (j #>> '{stops,0,id}')::uuid;
  PERFORM taxi_street_via(st, 'Deïdo <b>, Douala', 4.0650, 9.7200); PERFORM taxi_street_via(st, 'Akwa Nord, Douala', 4.0600, 9.7150); j := my_shared_taxi();
  IF jsonb_array_length(j -> 'stops') <> 3 OR j #>> '{stops,0,place}' NOT LIKE 'Deïdo%' OR j::text LIKE '%<b%' OR j #>> '{stops,2,kind}' <> 'drop' OR (j #>> '{stops,2,fare}')::int <= (w ->> 'fare')::int THEN PERFORM t_fail('stops asked ' || j::text); END IF;
  BEGIN PERFORM taxi_street_add('Bali, Douala', 4.0450, 9.6950); PERFORM t_fail('a second person in a hired taxi'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'WHOLE%' THEN RAISE; END IF; END;
  PERFORM taxi_street_act(st, 'via_done'); IF jsonb_array_length(my_shared_taxi() -> 'stops') <> 2 THEN PERFORM t_fail('stop made'); END IF;
  PERFORM taxi_street_act(st, 'out'); PERFORM taxi_street_act(st, 'out'); j := my_shared_taxi();
  IF (j ->> 'free')::int <> 4 OR (j ->> 'street')::int <> 0 THEN PERFORM t_fail('out ' || j::text); END IF;
  -- With somebody of the app on board: their time moves, and they are never made late.
  RESET ROLE; PERFORM t_as(''); SET LOCAL session_replication_role = replica;
  SELECT id INTO run FROM taxi_runs WHERE driver_id = d AND closed_at IS NULL;
  INSERT INTO ride_requests (user_id, driver_id, pickup, destination, pickup_lat, pickup_lng, destination_lat, destination_lng, status, vehicle_type, fare, payment_method, payment_status, service_type, started_at) VALUES (u, d, 'Akwa, Douala', 'Bonamoussadi, Douala', 4.0511, 9.7043, 4.0889, 9.7400, 'in_progress', 'Car', 700, 'Cash', 'pay_on_arrival', 'coride', now()) RETURNING id INTO r;
  INSERT INTO taxi_seats (ride_id, run_id, direct_min, due_at) VALUES (r, run, 21, now() + interval '32 minutes');
  SET LOCAL session_replication_role = origin; SET LOCAL ROLE authenticated; PERFORM t_as(u::text); before := (shared_taxi_ride(r) ->> 'drop_min')::numeric;
  PERFORM t_as(d::text); PERFORM taxi_street(1); PERFORM taxi_street_add('Deïdo, Douala', 4.0680, 9.7230, 1, false, true); j := my_shared_taxi();
  IF (j ->> 'street')::int <> 1 OR (j ->> 'unplaced')::int <> 0 OR (j ->> 'free')::int <> 2 THEN PERFORM t_fail('counted, then placed ' || j::text); END IF;
  SELECT (x ->> 'id')::uuid INTO st FROM jsonb_array_elements(j -> 'stops') x WHERE (x ->> 'street')::boolean;
  BEGIN PERFORM taxi_street_add('Aéroport, Douala', 4.0061, 9.7195); PERFORM t_fail('the street makes the app passenger late'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'DETOUR%' THEN RAISE; END IF; END;
  IF (my_shared_taxi() ->> 'street')::int <> 1 THEN PERFORM t_fail('refused but counted'); END IF;
  PERFORM t_as(u::text); a := shared_taxi_ride(r);
  IF (a ->> 'drop_min')::numeric <= before OR (a ->> 'stops_before')::int <> 1 OR jsonb_array_length(a -> 'via') <> 1 OR a::text ~ 'Deïdo' OR a::text LIKE '%' || st || '%' THEN PERFORM t_fail(format('new time for the app passenger %s: %s', before, a)); END IF;
  BEGIN PERFORM taxi_street_act(st, 'out'); PERFORM t_fail('a passenger puts somebody out'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE; PERFORM t_as('');
  -- Passing by is not getting out; a minute there, then gone, is.
  UPDATE user_locations SET latitude = 4.0680, longitude = 9.7230, updated_at = now() WHERE user_id = d; UPDATE user_locations SET latitude = 4.0710, longitude = 9.7260 WHERE user_id = d;
  IF NOT EXISTS (SELECT 1 FROM taxi_street_riders WHERE id = st) THEN PERFORM t_fail('out while driving past'); END IF;
  UPDATE user_locations SET latitude = 4.0680, longitude = 9.7230 WHERE user_id = d; UPDATE taxi_street_riders SET there_at = now() - interval '2 minutes' WHERE id = st; UPDATE user_locations SET latitude = 4.0710, longitude = 9.7260 WHERE user_id = d;
  IF EXISTS (SELECT 1 FROM taxi_street_riders WHERE id = st) OR (SELECT street FROM taxi_runs WHERE id = run) <> 0 THEN PERFORM t_fail('place kept after getting out'); END IF;
  -- A private car does not pick people up in the street.
  SET LOCAL session_replication_role = replica; UPDATE profiles SET deluxe_approved = true WHERE id = d; SET LOCAL session_replication_role = origin; SET LOCAL ROLE authenticated; PERFORM t_as(d::text);
  BEGIN PERFORM taxi_street_add('Bali, Douala', 4.0450, 9.6950); PERFORM t_fail('a private car in the street'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM taxi_street(1); PERFORM t_fail('a private car counts the street'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE; PERFORM t_as('');
  IF has_table_privilege('authenticated', 'taxi_street_riders', 'SELECT') OR has_function_privilege('anon', 'public.taxi_street_add(text,float8,float8,int,boolean,boolean,boolean)', 'EXECUTE') OR has_function_privilege('authenticated', 'public.street_out(uuid)', 'EXECUTE') THEN PERFORM t_fail('open'); END IF;
END $$;

\echo '118. The car in the street, votes the driver cannot trace, the Deluxe price'
DO $$ DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; o uuid := 'b9860000-0000-0000-0000-000000000002'; d uuid := 'b9720004-0000-0000-0000-000000000001'; r uuid; x uuid; j jsonb; i int; who uuid[]; 
BEGIN
  PERFORM t_as(''); SET LOCAL session_replication_role = replica;
  UPDATE ride_requests SET status = 'cancelled' WHERE (user_id = u OR driver_id = d) AND status IN ('searching', 'accepted', 'arrived', 'in_progress');
  DELETE FROM ride_votes; DELETE FROM provider_vehicles WHERE provider_id = d; DELETE FROM premium_memberships WHERE user_id = u;
  UPDATE profiles SET role = 'driver', provider_status = 'approved', vehicle_type = 'Car', vehicle_plate = 'LT 118 XY', deluxe_vehicle = NULL WHERE id = d;
  INSERT INTO vehicle_models (key, kind, label, seats, bags) VALUES ('car:t118', 'car', 't118', 4, 2) ON CONFLICT DO NOTHING;
  INSERT INTO vehicle_space (driver_id, model_key) VALUES (d, 'car:t118') ON CONFLICT (driver_id) DO UPDATE SET color = NULL, color_plate = NULL;
  INSERT INTO ride_requests (user_id, driver_id, pickup, destination, pickup_lat, pickup_lng, destination_lat, destination_lng, status, vehicle_type, fare, payment_method, payment_status, service_type, started_at) VALUES (u, d, 'Akwa, Douala', 'Bonamoussadi, Douala', 4.0511, 9.7043, 4.0889, 9.7400, 'in_progress', 'Car', 2000, 'Cash', 'pay_on_arrival', 'private_driver', now()) RETURNING id INTO r;
  SET LOCAL session_replication_role = origin; SET LOCAL ROLE authenticated;
  -- The colour goes with the plate.
  PERFORM t_as(d::text); BEGIN PERFORM set_my_vehicle_color('purple'); PERFORM t_fail('any colour'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'COLOR%' THEN RAISE; END IF; END;
  PERFORM set_my_vehicle_color('blue');
  PERFORM t_as(u::text); IF trip_vehicle(r) ->> 'color' <> 'blue' OR trip_vehicle(r) ->> 'plate' <> 'LT 118 XY' THEN PERFORM t_fail('car ' || trip_vehicle(r)::text); END IF;
  BEGIN PERFORM set_my_vehicle_color('red'); PERFORM t_fail('a passenger paints the car'); EXCEPTION WHEN raise_exception THEN NULL; END;
  PERFORM t_as(o::text); IF trip_vehicle(r) IS NOT NULL THEN PERFORM t_fail('a stranger sees the car'); END IF;
  RESET ROLE; UPDATE profiles SET vehicle_plate = 'LT 119 XY' WHERE id = d; SET LOCAL ROLE authenticated; PERFORM t_as(u::text);
  IF trip_vehicle(r) ->> 'color' IS NOT NULL THEN PERFORM t_fail('colour of the former car'); END IF;
  -- Not asked at the start; asked later; once.
  IF (trip_vote_state(r) ->> 'ask')::boolean THEN PERFORM t_fail('asked too early'); END IF;
  RESET ROLE; PERFORM t_as(''); SET LOCAL session_replication_role = replica; UPDATE ride_requests SET started_at = now() - interval '20 minutes' WHERE id = r; SET LOCAL session_replication_role = origin; SET LOCAL ROLE authenticated;
  PERFORM t_as(o::text); BEGIN PERFORM trip_vote(r, true); PERFORM t_fail('a stranger votes'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM t_as(d::text); BEGIN PERFORM trip_vote(r, true); PERFORM t_fail('the driver votes'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM t_as(u::text); IF NOT (trip_vote_state(r) ->> 'ask')::boolean THEN PERFORM t_fail('not asked'); END IF;
  BEGIN PERFORM trip_vote(r); PERFORM t_fail('empty vote'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'VOTE_EMPTY%' THEN RAISE; END IF; END;
  PERFORM trip_vote(r, false, true, NULL, 'Dirty <b>seat'); PERFORM trip_vote(r, true, true, true);
  IF (trip_vote_state(r) ->> 'ask')::boolean THEN PERFORM t_fail('asked twice'); END IF;
  IF deluxe_same_trip(r) IS NOT NULL THEN PERFORM t_fail('Deluxe shown during a ride'); END IF;
  BEGIN PERFORM admin_ride_votes(); PERFORM t_fail('a passenger reads the votes'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE; PERFORM t_as('');
  IF (SELECT clean OR note LIKE '%<%' FROM ride_votes WHERE ride_id = r) THEN PERFORM t_fail('vote changed'); END IF;
  -- The driver: nothing for four votes, nothing for one person alone, nothing of today, nothing one by one.
  SET LOCAL session_replication_role = replica; UPDATE ride_votes SET created_at = now() - interval '3 days';
  FOR i IN 1..3 LOOP INSERT INTO ride_votes (ride_id, user_id, driver_id, clean, created_at) VALUES (gen_random_uuid(), CASE i WHEN 1 THEN o ELSE d END, d, true, now() - interval '2 days'); END LOOP;
  PERFORM t_as(d::text); IF (my_ride_votes() ->> 'count')::int <> 0 THEN PERFORM t_fail('shown from four votes'); END IF;
  INSERT INTO ride_votes (ride_id, user_id, driver_id, clean, created_at) VALUES (gen_random_uuid(), u, d, true, now() - interval '30 hours'); j := my_ride_votes();
  IF (j ->> 'count')::int <> 5 OR (j ->> 'clean')::int <> 80 OR j::text ~ 'seat' THEN PERFORM t_fail('five votes ' || j::text); END IF;
  INSERT INTO ride_votes (ride_id, user_id, driver_id, clean, created_at) VALUES (gen_random_uuid(), u, d, false, now() - interval '29 hours'); IF my_ride_votes() <> j THEN PERFORM t_fail('one vote can be traced'); END IF;
  UPDATE ride_votes SET user_id = u; IF (my_ride_votes() ->> 'count')::int <> 0 THEN PERFORM t_fail('one person alone'); END IF;
  -- The Deluxe price: the tariff, for a finished trip of that kind, not for members.
  UPDATE profiles SET deluxe_approved = true WHERE id = d; UPDATE ride_requests SET status = 'completed', completed_at = now() WHERE id = r; PERFORM t_as(u::text); j := deluxe_same_trip(r);
  IF j IS NULL OR (j ->> 'price')::int < 20000 THEN PERFORM t_fail('Deluxe price ' || coalesce(j::text, 'none')); END IF;
  PERFORM t_as(o::text); IF deluxe_same_trip(r) IS NOT NULL THEN PERFORM t_fail('Deluxe price of a stranger'); END IF;
  UPDATE ride_requests SET service_type = 'standard' WHERE id = r; PERFORM t_as(u::text); IF deluxe_same_trip(r) IS NOT NULL THEN PERFORM t_fail('Deluxe after a taxi'); END IF;
  SET LOCAL session_replication_role = origin; PERFORM t_as('');
  IF has_table_privilege('authenticated', 'ride_votes', 'SELECT') OR has_function_privilege('authenticated', 'public.vehicle_look(uuid)', 'EXECUTE') OR has_function_privilege('anon', 'public.trip_vote(uuid,boolean,boolean,boolean,text)', 'EXECUTE') THEN PERFORM t_fail('open'); END IF;
END $$;

\echo '119. Mboa Club: paid once, credit once, under the limit, taken back with a refund'
DO $$ DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; o uuid := 'b9860000-0000-0000-0000-000000000002'; d uuid := 'b9720004-0000-0000-0000-000000000001'; r uuid; j jsonb; bal int; e timestamptz; n int; adm uuid; f jsonb;
BEGIN
  PERFORM t_as(''); SET LOCAL session_replication_role = replica;
  UPDATE ride_requests SET status = 'cancelled' WHERE (user_id = u OR driver_id = d) AND status IN ('searching', 'accepted', 'arrived', 'in_progress');
  UPDATE ride_requests SET payment_status = 'paid' WHERE user_id = u AND payment_status = 'pay_on_arrival';
  DELETE FROM premium_memberships WHERE user_id = u; DELETE FROM club_memberships WHERE user_id = u; UPDATE profiles SET wallet_balance = 1400, role = 'customer' WHERE id = u;
  UPDATE app_settings SET value = '{"enabled": true, "price": 1500, "pct": 5, "airport_pct": 5, "cap": 4000, "deluxe_pct": 5, "deluxe_airport_pct": 10, "deluxe_cap": 10000}' WHERE key = 'club';
  SET LOCAL session_replication_role = origin; SET LOCAL ROLE authenticated; PERFORM t_as(u::text);
  BEGIN PERFORM join_club(1500); PERFORM t_fail('joined without the money'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'CLUB_BALANCE%' THEN RAISE; END IF; END;
  BEGIN PERFORM join_club(1); PERFORM t_fail('own price'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'CLUB_PRICE%' THEN RAISE; END IF; END;
  RESET ROLE; PERFORM t_as('');
  -- Not a member: nothing comes back, and the true figure is shown.
  SET LOCAL session_replication_role = replica; UPDATE profiles SET wallet_balance = 5000 WHERE id = u;
  INSERT INTO ride_requests (user_id, driver_id, pickup, destination, status, vehicle_type, fare, payment_method, payment_status, service_type, started_at) VALUES (u, d, 'Akwa, Douala', 'Deïdo, Douala', 'in_progress', 'Car', 2000, 'Cash', 'pay_on_arrival', 'standard', now()) RETURNING id INTO r;
  SET LOCAL session_replication_role = origin;
  UPDATE ride_requests SET status = 'completed', payment_status = 'paid' WHERE id = r;
  IF EXISTS (SELECT 1 FROM wallet_transactions WHERE reference = 'CLUB-' || r) THEN PERFORM t_fail('credit without membership'); END IF;
  SET LOCAL ROLE authenticated; PERFORM t_as(u::text); j := trip_club(r); IF (j ->> 'would')::int <> 100 OR (j ->> 'from')::int <> 30000 THEN PERFORM t_fail('would have ' || j::text); END IF;
  PERFORM t_as(o::text); IF trip_club(r) IS NOT NULL THEN PERFORM t_fail('trip of somebody else'); END IF;
  PERFORM t_as(u::text); j := join_club(1500); IF j ->> 'plan' <> 'club' OR (SELECT wallet_balance FROM profiles WHERE id = u) <> 3500 THEN PERFORM t_fail('join ' || j::text); END IF;
  PERFORM join_club(1500); BEGIN PERFORM join_club(1500); PERFORM t_fail('months stored up'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'CLUB_ENOUGH%' THEN RAISE; END IF; END;
  RESET ROLE; PERFORM t_as('');
  -- Finished but not paid: nothing. Paid: once. The driver's share does not move.
  SET LOCAL session_replication_role = replica;
  INSERT INTO ride_requests (user_id, driver_id, pickup, destination, status, vehicle_type, fare, payment_method, payment_status, service_type, started_at) VALUES (u, d, 'Akwa, Douala', 'Deïdo, Douala', 'in_progress', 'Car', 2050, 'Cash', 'pay_on_arrival', 'standard', now()) RETURNING id INTO r;
  SET LOCAL session_replication_role = origin; UPDATE ride_requests SET status = 'completed' WHERE id = r;
  IF EXISTS (SELECT 1 FROM wallet_transactions WHERE reference = 'CLUB-' || r) THEN PERFORM t_fail('credit before payment'); END IF;
  UPDATE ride_requests SET payment_status = 'paid' WHERE id = r; UPDATE ride_requests SET payment_status = 'pay_on_arrival' WHERE id = r; UPDATE ride_requests SET payment_status = 'paid' WHERE id = r;
  IF (SELECT sum(amount) FROM wallet_transactions WHERE reference = 'CLUB-' || r) IS DISTINCT FROM 102 OR (SELECT wallet_balance FROM profiles WHERE id = u) <> 2102 THEN PERFORM t_fail('credit once'); END IF;
  IF NOT (SELECT amount BETWEEN 2050 * 0.85 AND 2050 * 0.95 FROM driver_earnings WHERE ride_id = r) THEN PERFORM t_fail('driver share moved'); END IF;
  UPDATE ride_requests SET payment_status = 'refunded' WHERE id = r; IF (SELECT wallet_balance FROM profiles WHERE id = u) <> 2000 THEN PERFORM t_fail('refund keeps the credit'); END IF;
  -- The limit, over 30 days; not on a trip already reduced, another city, or a company's trip.
  SET LOCAL session_replication_role = replica;
  INSERT INTO ride_requests (user_id, driver_id, pickup, destination, status, vehicle_type, fare, payment_method, payment_status, service_type, promo_amount) VALUES (u, d, 'Akwa, Douala', 'Deïdo, Douala', 'completed', 'Car', 2000, 'Cash', 'pay_on_arrival', 'standard', 200), (u, d, 'Douala', 'Kribi', 'completed', 'Car', 30000, 'Cash', 'pay_on_arrival', 'intercity', 0);
  SET LOCAL session_replication_role = origin; UPDATE ride_requests SET payment_status = 'paid' WHERE user_id = u AND payment_status = 'pay_on_arrival' AND status = 'completed';
  IF (SELECT wallet_balance FROM profiles WHERE id = u) <> 2000 THEN PERFORM t_fail('credit on a trip that has none'); END IF;
  SET LOCAL session_replication_role = replica;
  INSERT INTO ride_requests (user_id, driver_id, pickup, destination, status, vehicle_type, fare, payment_method, payment_status, service_type) VALUES (u, d, 'Akwa, Douala', 'Deïdo, Douala', 'completed', 'Car', 90000, 'Cash', 'pay_on_arrival', 'standard'), (u, d, 'Akwa, Douala', 'Deïdo, Douala', 'completed', 'Car', 9000, 'Cash', 'pay_on_arrival', 'standard');
  SET LOCAL session_replication_role = origin; UPDATE ride_requests SET payment_status = 'paid' WHERE user_id = u AND payment_status = 'pay_on_arrival' AND status = 'completed';
  IF club_back(u) <> 4000 THEN PERFORM t_fail('limit ' || club_back(u)); END IF;
  -- Deluxe: its own share, and the Club days wait.
  SELECT expires_at INTO e FROM club_memberships WHERE user_id = u; UPDATE profiles SET wallet_balance = 20000 WHERE id = u;
  SET LOCAL ROLE authenticated; PERFORM t_as(u::text); PERFORM enroll_premium('monthly'); j := club_state();
  IF j ->> 'plan' <> 'deluxe' OR (j ->> 'left')::int <> 6000 OR NOT (j ->> 'waiting')::boolean THEN PERFORM t_fail('deluxe ' || j::text); END IF;
  BEGIN PERFORM join_club(1500); PERFORM t_fail('paid twice for the same'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'CLUB_INCLUDED%' THEN RAISE; END IF; END;
  BEGIN PERFORM admin_set_club('{}'); PERFORM t_fail('a passenger sets the prices'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RESET ROLE; PERFORM t_as(''); IF (SELECT expires_at FROM club_memberships WHERE user_id = u) <> e + interval '1 month' OR club_share(5000, 'airport', 'deluxe') <> 500 THEN PERFORM t_fail('club days lost'); END IF;
  SELECT id INTO adm FROM profiles WHERE role = 'admin' LIMIT 1;
  IF adm IS NOT NULL THEN
    PERFORM t_as(adm::text); f := (admin_finance(30) #> '{costs,club_credit}'); IF f::text::int < 4000 OR (admin_finance(30) #>> '{income,club}')::int < 3000 THEN PERFORM t_fail('finance page'); END IF;
    BEGIN PERFORM admin_set_club((admin_club() - 'stats') || '{"pct": 40}'); PERFORM t_fail('more than the commission'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'OUT_OF%' THEN RAISE; END IF; END;
    IF (admin_set_club((admin_club() - 'stats') || '{"price": 2000}') ->> 'price')::int <> 2000 THEN PERFORM t_fail('price not saved'); END IF; PERFORM t_as('');
  END IF;
  IF has_table_privilege('authenticated', 'club_memberships', 'SELECT') OR has_function_privilege('anon', 'public.join_club(int)', 'EXECUTE') OR has_function_privilege('authenticated', 'public.club_would(uuid)', 'EXECUTE') THEN PERFORM t_fail('open'); END IF;
END $$;

\echo '120. Birthday gift: own date, once a year, own limit, free ride paid to the driver, points used twice'
DO $$ DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; o uuid := 'b9860000-0000-0000-0000-000000000002'; d uuid := 'b9720004-0000-0000-0000-000000000001'; r uuid; r2 uuid; q uuid; j jsonb; a record; today date := (now() AT TIME ZONE 'Africa/Douala')::date; bal int; adm uuid; i int;
BEGIN
  PERFORM t_as(''); SET LOCAL session_replication_role = replica;
  UPDATE ride_requests SET status = 'cancelled' WHERE user_id = u OR (driver_id = d AND status IN ('searching', 'accepted', 'arrived', 'in_progress'));
  DELETE FROM club_memberships WHERE user_id = u; DELETE FROM premium_memberships WHERE user_id = u; DELETE FROM promotion_uses; DELETE FROM user_devices WHERE user_id IN (u, o); UPDATE profiles SET role = 'customer', wallet_balance = 3000 WHERE id IN (u, o);
  UPDATE app_settings SET value = jsonb_set(value, '{enabled}', 'false') WHERE key = 'discounts';
  UPDATE app_settings SET value = '{"on": true, "pct": 50, "max": 1000, "min_rides": 3, "free_max": 2000, "free_rides": 10, "days": 7, "wait_days": 30, "month_budget": 100000}' WHERE key = 'birthday';
  SET LOCAL session_replication_role = origin;
  IF last_birthday(2, 29, '2027-03-01') <> '2027-03-01' OR last_birthday(2, 29, '2028-03-01') <> '2028-02-29' OR last_birthday(12, 30, '2027-01-03') <> '2026-12-30' THEN PERFORM t_fail('birthdays in the calendar'); END IF;
  SET LOCAL ROLE authenticated; PERFORM t_as(u::text);
  BEGIN PERFORM set_birthday(31, 4); PERFORM t_fail('31 April'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'BIRTHDAY_DATE%' THEN RAISE; END IF; END;
  PERFORM set_birthday(extract(day FROM today)::int, extract(month FROM today)::int);
  BEGIN PERFORM set_birthday(1, 1); PERFORM t_fail('date changed'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'BIRTHDAY_SET%' THEN RAISE; END IF; END;
  j := my_birthday(); IF (j ->> 'gift')::boolean OR (j ->> 'next')::date <= today THEN PERFORM t_fail('gift on the day the date is given ' || j::text); END IF;
  RESET ROLE; PERFORM t_as('');
  UPDATE birthdays SET set_at = now() - interval '40 days' WHERE user_id = u;
  IF EXISTS (SELECT 1 FROM auto_discount(u, 'standard', 2000)) THEN PERFORM t_fail('gift without a ride before'); END IF;
  SET LOCAL session_replication_role = replica;
  FOR i IN 1..3 LOOP INSERT INTO ride_requests (user_id, driver_id, pickup, destination, status, vehicle_type, fare, payment_method, payment_status, service_type, completed_at) VALUES (u, d, 'Akwa', 'Deïdo', 'completed', 'Car', 1000, 'Cash', 'paid', 'standard', now() - interval '20 days'); END LOOP;
  SET LOCAL session_replication_role = origin;
  SELECT * INTO a FROM auto_discount(u, 'standard', 1300); IF a.rule IS DISTINCT FROM 'birthday' OR a.amount <> 650 THEN PERFORM t_fail('half ' || coalesce(a.amount, -1)); END IF;
  IF (SELECT amount FROM auto_discount(u, 'standard', 9000)) <> 1000 OR (SELECT amount FROM auto_discount(u, 'moto', 400)) <> 200 OR EXISTS (SELECT 1 FROM auto_discount(u, 'intercity', 9000)) THEN PERFORM t_fail('limit of the gift'); END IF;
  IF EXISTS (SELECT 1 FROM auto_discount(u, 'standard', 1300, now() + interval '9 days')) OR NOT EXISTS (SELECT 1 FROM auto_discount(u, 'standard', 1300, now() + interval '6 days')) THEN PERFORM t_fail('the seven days'); END IF;
  -- Bought for the gift: a member of today changes nothing. A member of last month travels free.
  INSERT INTO club_memberships (user_id, started_at, expires_at, last_paid) VALUES (u, now() - interval '1 day', now() + interval '20 days', 1500); IF birthday_pct(u) <> 50 THEN PERFORM t_fail('member of one day'); END IF;
  UPDATE club_memberships SET started_at = now() - interval '35 days' WHERE user_id = u; IF birthday_pct(u) <> 100 OR (SELECT amount FROM auto_discount(u, 'standard', 1300)) <> 1300 OR (SELECT amount FROM auto_discount(u, 'standard', 5000)) <> 2000 THEN PERFORM t_fail('free ride'); END IF;
  -- Kept for later, and back.
  SET LOCAL ROLE authenticated; PERFORM t_as(u::text); PERFORM keep_birthday_gift(true); IF my_discount('CM') IS NOT NULL OR NOT (my_birthday() ->> 'kept')::boolean THEN PERFORM t_fail('kept'); END IF; PERFORM keep_birthday_gift(false); IF my_discount('CM') ->> 'pct' <> '100' THEN PERFORM t_fail('not back'); END IF;
  RESET ROLE; PERFORM t_as('');
  -- Booked with the wallet: nothing leaves it, and the driver gets the whole price from us.
  INSERT INTO ride_quotes (user_id, country_code, service_type, total, base_total, capacity, distance_km, duration_min, expires_at, promo_id, promo_amount) SELECT u, 'CM', 'standard', 1300, 1300, 4, 5, 14, now() + interval '5 minutes', id, 1300 FROM promotions WHERE auto_rule = 'birthday' RETURNING id INTO q;
  SET LOCAL ROLE authenticated; PERFORM t_as(u::text); r := book_ride_from_quote(q, 'Akwa, Douala', 'Deïdo, Douala', 'MboaExpress Wallet'); RESET ROLE; PERFORM t_as('');
  IF (SELECT fare <> 0 OR promo_amount <> 1300 OR payment_method <> 'Cash' FROM ride_requests WHERE id = r) OR (SELECT wallet_balance FROM profiles WHERE id = u) <> 3000 THEN PERFORM t_fail('free ride paid'); END IF;
  IF EXISTS (SELECT 1 FROM auto_discount(u, 'standard', 1300)) THEN PERFORM t_fail('second gift'); END IF;
  UPDATE ride_requests SET status = 'cancelled' WHERE id = r; IF NOT EXISTS (SELECT 1 FROM auto_discount(u, 'standard', 1300)) THEN PERFORM t_fail('gift lost with a cancelled ride'); END IF;
  UPDATE ride_quotes SET used_at = NULL WHERE id = q; DELETE FROM ride_requests WHERE id = r;
  SET LOCAL ROLE authenticated; PERFORM t_as(u::text); r := book_ride_from_quote(q, 'Akwa, Douala', 'Deïdo, Douala', 'Cash'); RESET ROLE; PERFORM t_as('');
  SET LOCAL session_replication_role = replica; UPDATE ride_requests SET driver_id = d, status = 'in_progress', started_at = now() - interval '20 minutes' WHERE id = r; SET LOCAL session_replication_role = origin;
  UPDATE ride_requests SET status = 'completed', completed_at = now() WHERE id = r;
  IF NOT EXISTS (SELECT 1 FROM wallet_transactions WHERE user_id = d AND ride_id = r AND method = 'Discount' AND amount = 1300) OR (SELECT amount FROM driver_earnings WHERE ride_id = r) < 1000 THEN PERFORM t_fail('driver not paid for the free ride'); END IF;
  IF (SELECT payment_status FROM ride_requests WHERE id = r) <> 'paid' THEN PERFORM t_fail('free ride still to pay'); END IF;
  IF paid_rides(u) <> 3 THEN PERFORM t_fail('a gift earns the next one'); END IF;
  -- Another account on the same phone.
  INSERT INTO user_devices (user_id, device_hash) VALUES (u, repeat('b', 64)), (o, repeat('b', 64)); IF NOT birthday_used(o) THEN PERFORM t_fail('second account on the phone'); END IF;
  -- The limit of the month, apart from the other discounts.
  IF discounts_spent() <> 0 OR birthday_spent() <> 1300 THEN PERFORM t_fail('budget'); END IF;
  DELETE FROM promotion_uses; UPDATE app_settings SET value = jsonb_set(value, '{month_budget}', '500') WHERE key = 'birthday'; IF EXISTS (SELECT 1 FROM auto_discount(u, 'standard', 1300)) THEN PERFORM t_fail('over the limit'); END IF;
  -- A discount that can come back does; a code and the first trip do not.
  SET LOCAL session_replication_role = replica; INSERT INTO ride_requests (user_id, pickup, destination, status, vehicle_type, fare, payment_method, service_type) VALUES (u, 'a', 'b', 'completed', 'Car', 1000, 'Cash', 'standard') RETURNING id INTO r2; SET LOCAL session_replication_role = origin;
  INSERT INTO promotion_uses (ride_id, promotion_id, user_id, amount, state) SELECT x, id, u, 50, 'used' FROM promotions, unnest(ARRAY[r, r2]) x WHERE auto_rule = 'points';
  DELETE FROM promotion_uses;
  BEGIN INSERT INTO promotion_uses (ride_id, promotion_id, user_id, amount, once) SELECT x, id, u, 50, false FROM promotions, unnest(ARRAY[r, r2]) x WHERE auto_rule = 'first'; PERFORM t_fail('first trip twice'); EXCEPTION WHEN unique_violation THEN NULL; END;
  SET LOCAL ROLE authenticated; PERFORM t_as(o::text); IF my_birthday() ->> 'day' IS NOT NULL THEN PERFORM t_fail('date of somebody else'); END IF;
  BEGIN PERFORM admin_set_birthday('{"pct": 90}'); PERFORM t_fail('a passenger sets the gift'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM t_as(u::text); IF export_my_data() #>> '{birthday,0,day}' IS NULL THEN PERFORM t_fail('not in my data'); END IF; PERFORM remove_birthday(); RESET ROLE; PERFORM t_as('');
  IF EXISTS (SELECT 1 FROM birthdays WHERE user_id = u) THEN PERFORM t_fail('not removed'); END IF;
  SELECT id INTO adm FROM profiles WHERE role = 'admin' LIMIT 1;
  IF adm IS NOT NULL THEN PERFORM t_as(adm::text); BEGIN PERFORM admin_set_birthday('{"pct": 95}'); PERFORM t_fail('out of range'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'OUT_OF%' THEN RAISE; END IF; END; IF (admin_set_birthday('{"max": 1500}') ->> 'max')::int <> 1500 THEN PERFORM t_fail('not saved'); END IF; PERFORM t_as(''); END IF;
  IF has_table_privilege('authenticated', 'birthdays', 'SELECT') OR has_function_privilege('authenticated', 'public.birthday_pct(uuid)', 'EXECUTE') OR has_function_privilege('anon', 'public.set_birthday(int,int)', 'EXECUTE') THEN PERFORM t_fail('open'); END IF;
END $$;

\echo '121. My data: the copy holds what I gave, never what the team wrote; a closed account keeps no phone link'
DO $$ DECLARE d uuid := 'b9720004-0000-0000-0000-000000000001'; j jsonb;
BEGIN
  PERFORM t_as(''); SET LOCAL session_replication_role = replica;
  DELETE FROM push_subscriptions WHERE user_id = d; DELETE FROM driver_payouts WHERE driver_id = d;
  INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES (d, 'https://push.example/' || d, 'k', 'a');
  INSERT INTO driver_payouts (driver_id, amount, operator, phone, status, admin_note) VALUES (d, 5000, 'mtn', '+237670000001', 'requested', 'team only');
  SET LOCAL session_replication_role = origin; SET LOCAL ROLE authenticated; PERFORM t_as(d::text); j := export_my_data();
  IF jsonb_array_length(j -> 'payouts') <> 1 OR j ->> 'payouts' LIKE '%team only%' OR NOT j ?& ARRAY['deluxe', 'messages_sent', 'training', 'survey_answers', 'vehicle_photos'] THEN PERFORM t_fail('copy of my data'); END IF;
  RESET ROLE; PERFORM t_as(''); PERFORM anonymize_user(d);
  IF EXISTS (SELECT 1 FROM push_subscriptions WHERE user_id = d) OR EXISTS (SELECT 1 FROM driver_payouts WHERE driver_id = d AND phone <> 'deleted') THEN PERFORM t_fail('left after closing'); END IF;
END $$;

\echo '122. Faults kept without personal data, a friend brought once, a driver kept after a trip'
DO $$ DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; o uuid := 'b9860000-0000-0000-0000-000000000002'; d uuid := 'b9720004-0000-0000-0000-000000000001'; j jsonb; c text; r uuid; i int; n int;
BEGIN
  PERFORM t_as(''); SET LOCAL session_replication_role = replica;
  UPDATE profiles SET role = 'customer', created_at = now() WHERE id IN (u, o); DELETE FROM ride_requests WHERE user_id = o; DELETE FROM user_devices WHERE user_id IN (u, o, d); DELETE FROM invites; DELETE FROM invite_codes; DELETE FROM favourite_drivers; DELETE FROM passenger_points WHERE user_id IN (u, o); DELETE FROM app_errors;
  UPDATE app_settings SET value = '{"on": true, "inviter": 500, "friend": 500, "min_fare": 1000, "per_month": 10, "month_budget": 50000, "days": 60}' WHERE key = 'invites'; UPDATE app_settings SET value = jsonb_set(value, '{enabled}', 'true') WHERE key = 'points';
  SET LOCAL session_replication_role = origin; SET LOCAL ROLE authenticated; PERFORM t_as(u::text);
  FOR i IN 1..30 LOOP PERFORM report_app_error('Cannot read jean@x.cm +237 690 00 11 02 at ' || i, 'wallet', 'at 9d1db9e1-32fe-417d-80e6-7ecc0eeff0cf', '0.9.0', 'iphone'); END LOOP;
  BEGIN PERFORM admin_app_errors(); PERFORM t_fail('a passenger reads the faults'); EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  c := my_invites() ->> 'code'; IF c !~ '^MB[A-Z0-9]{6}$' OR my_invites() ->> 'code' <> c THEN PERFORM t_fail('code ' || coalesce(c, '-')); END IF;
  BEGIN PERFORM use_invite(c); PERFORM t_fail('own code'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'INVITE_%' THEN RAISE; END IF; END;
  BEGIN PERFORM keep_driver(o, true); PERFORM t_fail('kept without a trip'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'KEEP_AFTER%' THEN RAISE; END IF; END;
  RESET ROLE; PERFORM t_as('');
  SELECT times INTO n FROM app_errors; IF n <> 20 OR (SELECT count(*) FROM app_errors) <> 1 OR EXISTS (SELECT 1 FROM app_errors WHERE message ~ 'jean|690' OR stack ~ '9d1db') THEN PERFORM t_fail('faults ' || n); END IF;
  -- The friend, on the inviter's phone first, then on their own.
  INSERT INTO user_devices (user_id, device_hash) VALUES (u, repeat('c', 64)), (o, repeat('c', 64)); SET LOCAL ROLE authenticated; PERFORM t_as(o::text);
  BEGIN PERFORM use_invite(c); PERFORM t_fail('same phone'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'INVITE_UNKNOWN%' THEN RAISE; END IF; END;
  RESET ROLE; PERFORM t_as(''); DELETE FROM user_devices WHERE user_id = o; SET LOCAL ROLE authenticated; PERFORM t_as(o::text); PERFORM use_invite(lower(c)); RESET ROLE; PERFORM t_as('');
  IF points_balance(o) <> 0 THEN PERFORM t_fail('paid before a ride'); END IF;
  SET LOCAL session_replication_role = replica;
  INSERT INTO ride_requests (user_id, driver_id, pickup, destination, status, vehicle_type, fare, payment_method, payment_status, service_type, started_at) VALUES (o, d, 'Akwa', 'Deïdo', 'in_progress', 'Car', 1500, 'Cash', 'pay_on_arrival', 'standard', now()) RETURNING id INTO r;
  SET LOCAL session_replication_role = origin; UPDATE ride_requests SET status = 'completed' WHERE id = r; IF EXISTS (SELECT 1 FROM invites WHERE state = 'paid') THEN PERFORM t_fail('before the payment'); END IF;
  UPDATE ride_requests SET payment_status = 'paid' WHERE id = r; UPDATE ride_requests SET payment_status = 'pending' WHERE id = r; UPDATE ride_requests SET payment_status = 'paid' WHERE id = r;
  IF (SELECT sum(points) FROM passenger_points WHERE user_id = u AND kind = 'invite') <> 500 OR (SELECT sum(points) FROM passenger_points WHERE user_id = o AND kind = 'invite') <> 500 OR invites_spent() <> 1000 THEN PERFORM t_fail('points once'); END IF;
  -- Kept, asked first, and never named to the driver.
  SET LOCAL ROLE authenticated; PERFORM t_as(o::text); j := keep_driver(d, true); IF jsonb_array_length(j) <> 1 OR j::text ~* 'plate|phone|lat' THEN PERFORM t_fail('kept ' || j::text); END IF;
  PERFORM t_as(d::text); IF my_fans() <> 0 THEN PERFORM t_fail('one person can be guessed'); END IF; PERFORM t_as(o::text); IF jsonb_array_length(keep_driver(d, false)) <> 0 THEN PERFORM t_fail('not removed'); END IF;
  RESET ROLE; PERFORM t_as('');
  IF has_table_privilege('authenticated', 'invites', 'SELECT') OR has_table_privilege('authenticated', 'favourite_drivers', 'SELECT') OR has_table_privilege('authenticated', 'app_errors', 'SELECT') OR has_function_privilege('authenticated', 'public.invite_state(uuid)', 'EXECUTE') OR has_function_privilege('anon', 'public.report_app_error(text,text,text,text,text)', 'EXECUTE') THEN PERFORM t_fail('open'); END IF;
END $$;

\echo '123. The observatory: administrators only, counted figures, no address, no name of a person'
DO $$ DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; d uuid := 'b9720004-0000-0000-0000-000000000001'; adm uuid; s text; j jsonb; k int;
BEGIN
  PERFORM t_as(''); SELECT id INTO adm FROM profiles WHERE role = 'admin' LIMIT 1; SET LOCAL session_replication_role = replica;
  INSERT INTO ride_requests (user_id, driver_id, pickup, destination, status, vehicle_type, fare, payment_method, payment_status, service_type, pickup_lat, pickup_lng, destination_lat, destination_lng, completed_at) VALUES
    (u, d, 'Chez Maman Rose, porte 12, Akwa', 'Rue privee 7', 'completed', 'Car', 1500, 'Cash', 'paid', 'standard', 4.0472, 9.7021, 4.0911, 9.7422, now()), (u, d, 'Portail bleu de Tonton', 'x', 'completed', 'Moto', 700, 'Cash', 'paid', 'moto', NULL, NULL, NULL, NULL, now());
  SET LOCAL session_replication_role = origin; SET LOCAL ROLE authenticated; PERFORM t_as(u::text);
  FOREACH s IN ARRAY ARRAY['SELECT admin_cube(''trips'', 30)', 'SELECT admin_live()', 'SELECT admin_heat(30)'] LOOP BEGIN EXECUTE s; PERFORM t_fail('a passenger reads: ' || s); EXCEPTION WHEN insufficient_privilege THEN NULL; END; END LOOP;
  RESET ROLE; PERFORM t_as('');
  IF district(4.0472, 9.7021) = 'Elsewhere' OR district(NULL, NULL, 'Portail bleu de Tonton') <> 'Elsewhere' OR district(48.85, 2.35, 'Rue privee 7') <> 'Elsewhere' THEN PERFORM t_fail('district'); END IF;
  IF adm IS NOT NULL THEN
    SET LOCAL ROLE authenticated; PERFORM t_as(adm::text);
    FOREACH s IN ARRAY ARRAY['trips', 'money', 'people', 'papers', 'coaches', 'buses', 'payouts', 'training', 'errands', 'shops', 'content', 'offers', 'security', 'surveys', 'reviews', 'complaints'] LOOP
      j := admin_cube(s, 30); k := jsonb_array_length(j -> 'dims') + jsonb_array_length(j -> 'meas');
      IF EXISTS (SELECT 1 FROM jsonb_array_elements(j -> 'rows') x WHERE jsonb_array_length(x) <> k) THEN PERFORM t_fail('columns of ' || s); END IF;
      IF j::text ~* 'Maman Rose|Tonton|Rue privee|[0-9a-f]{8}-[0-9a-f]{4}-|@[a-z]+\.' THEN PERFORM t_fail('personal data in ' || s); END IF;
    END LOOP;
    j := admin_cube('trips', 30); IF (SELECT sum((x ->> 10)::int) FROM jsonb_array_elements(j -> 'rows') x) < 2 THEN PERFORM t_fail('trips not counted'); END IF;
    BEGIN PERFORM admin_cube('profiles; DROP TABLE x', 30); PERFORM t_fail('unknown subject'); EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'UNKNOWN_SET%' THEN RAISE; END IF; END;
    PERFORM admin_live(); PERFORM admin_live(); RESET ROLE; PERFORM t_as('');
    IF (SELECT count(*) FROM siem_events WHERE user_id = adm AND description = 'Live map opened' AND created_at > now() - interval '1 hour') <> 1 THEN PERFORM t_fail('looking at the map is written down once'); END IF;
  END IF;
  IF has_function_privilege('anon', 'public.admin_cube(text,int)', 'EXECUTE') OR has_function_privilege('authenticated', 'public.district(double precision,double precision,text)', 'EXECUTE') THEN PERFORM t_fail('open'); END IF;
END $$;

\echo '124. Case files: administrators only, the right device is suspected, written down once, no words of a message'
DO $$ DECLARE u uuid := 'b9870000-0000-0000-0000-000000000001'; d uuid := 'b9720004-0000-0000-0000-000000000001'; adm uuid; ev uuid; old uuid; new uuid; j jsonb; s text; al uuid; rid uuid; n int;
BEGIN
  PERFORM t_as(''); SELECT id INTO adm FROM profiles WHERE role = 'admin' LIMIT 1; SET LOCAL session_replication_role = replica;
  UPDATE profiles SET created_at = now() - interval '90 days' WHERE id = u; DELETE FROM user_devices WHERE user_id = u;
  INSERT INTO user_devices (user_id, device_hash, label, platform, form_factor, approx_lat, approx_lng, first_seen, last_seen, seen_count) VALUES (u, repeat('a', 64), 'Usual', 'ios', 'phone', 4.1, 9.7, now() - interval '60 days', now(), 90) RETURNING id INTO old;
  INSERT INTO user_devices (user_id, device_hash, label, platform, form_factor, approx_lat, approx_lng, first_seen, last_seen, seen_count) VALUES (u, repeat('b', 64), 'Unknown', 'android', 'phone', 6.5, 3.4, now() - interval '1 hour', now(), 1) RETURNING id INTO new;
  INSERT INTO sos_alerts (user_id, user_name, latitude, longitude, status, note, created_at, handled_by, handled_at, closed_at) VALUES (u, 'x', 4, 9, 'resolved', 'Test, no danger', now() - interval '30 minutes', adm, now() - interval '25 minutes', now() - interval '20 minutes') RETURNING id INTO al;
  SELECT id INTO rid FROM ride_requests WHERE user_id = u LIMIT 1; UPDATE sos_alerts SET status = 'resolved' WHERE user_id = u;
  DELETE FROM ride_requests WHERE false; UPDATE ride_requests SET status = 'completed' WHERE u IN (user_id, driver_id) AND status IN ('accepted', 'arrived', 'in_progress');
  SET LOCAL session_replication_role = origin;
  -- Off by itself: the alarm changes nothing.
  ev := siem_log('account_takeover_risk', 'high', u, 'Account used about 720 km apart', jsonb_build_object('device_id', new), 'detector', 't124', NULL);
  IF (SELECT status FROM user_devices WHERE id = new) <> 'active' THEN PERFORM t_fail('isolated although switched off'); END IF;
  SET LOCAL ROLE authenticated; PERFORM t_as(u::text);
  FOREACH s IN ARRAY ARRAY[format('SELECT admin_case(''event'', %L)', ev), 'SELECT admin_find(''te'')', 'SELECT admin_auto_isolate(true)', 'SELECT admin_fault(''x'')', format('SELECT trail_of(%L, now(), now(), now())', u), format('SELECT devices_at(%L, now())', u), 'SELECT * FROM app_error_moments'] LOOP BEGIN EXECUTE s; PERFORM t_fail('a passenger can: ' || s); EXCEPTION WHEN insufficient_privilege THEN NULL; END; END LOOP;
  PERFORM t_as(adm::text);
  j := admin_case('event', ev::text); PERFORM admin_case('event', ev::text);
  IF j -> 'devices' -> 0 ->> 'id' <> new::text OR (j -> 'devices' -> 0 ->> 'doubt')::int < 80 OR (j -> 'devices' -> 1 ->> 'doubt')::int > 20 THEN PERFORM t_fail('the wrong device is suspected: ' || (j -> 'devices')::text); END IF;
  j := admin_case('sos', al::text); IF j ->> 'closed_at' IS NULL OR NOT (j -> 'trail') @> '[{"k": "sos_closed"}]' OR NOT (j -> 'trail') @> '[{"k": "sos_taken"}]' THEN PERFORM t_fail('story of a closed SOS'); END IF;
  PERFORM admin_case('person', u::text); PERFORM admin_case('driver', d::text); PERFORM admin_find('%'); PERFORM admin_find('a''; DROP TABLE x');
  BEGIN PERFORM admin_case('event', 'x'); PERFORM t_fail('bad id'); EXCEPTION WHEN raise_exception THEN NULL; END;
  PERFORM admin_auto_isolate(true); RESET ROLE; PERFORM t_as('');
  SELECT count(*) INTO n FROM siem_events WHERE user_id = adm AND description LIKE 'Case opened: SEC-%' AND metadata ->> 'about' = u::text; IF n <> 1 THEN PERFORM t_fail('opening a file is written down once: ' || n); END IF;
  -- On: the unknown device goes, the usual one stays.
  PERFORM siem_log('account_takeover_risk', 'high', u, 'Account used about 720 km apart', jsonb_build_object('device_id', new), 'detector', 't124', NULL);
  IF (SELECT status FROM user_devices WHERE id = new) <> 'blocked' OR (SELECT status FROM user_devices WHERE id = old) <> 'active' THEN PERFORM t_fail('automatic isolation'); END IF;
  -- Never during an SOS.
  SET LOCAL session_replication_role = replica; UPDATE user_devices SET status = 'active' WHERE id = new; UPDATE sos_alerts SET status = 'active' WHERE id = al; SET LOCAL session_replication_role = origin;
  PERFORM siem_log('fraud_scam', 'critical', u, 'x', jsonb_build_object('device_id', new), 'detector', NULL, NULL);
  IF (SELECT status FROM user_devices WHERE id = new) = 'blocked' THEN PERFORM t_fail('phone cut during an SOS'); END IF;
  UPDATE app_settings SET value = jsonb_set(value, '{on}', 'false') WHERE key = 'auto_isolate';
  DELETE FROM app_error_people WHERE user_id = u;
  -- The way to a fault: only for a fault this person reported, and cleaned.
  SET LOCAL ROLE authenticated; PERFORM t_as(u::text);
  PERFORM report_app_moment('Fault t124', 'home', '1.0', 'iphone', '3g', '[{"k":"page","v":"home","s":4}]'); PERFORM report_app_error('Fault t124', 'home', '', '1.0', 'iphone');
  PERFORM report_app_moment('Fault t124', 'home', '1.0', 'iphone', '3g', '[{"k":"tap","v":"<b>jean@x.cm +237</b>","s":"x"},{"k":"evil","v":"home","s":4}]');
  RESET ROLE; PERFORM t_as('');
  SELECT count(*) INTO n FROM app_error_moments m JOIN app_errors e ON e.hash = m.hash WHERE e.message LIKE 'Fault t124%'; IF n <> 1 OR EXISTS (SELECT 1 FROM app_error_moments WHERE crumbs::text ~ '[<@+]|evil') THEN PERFORM t_fail('steps of a fault: ' || n); END IF;
  IF siem_scam_phrase(regexp_replace('give me your trip PIN.', '\mtrip PIN\M', '', 'gi')) OR NOT siem_scam_phrase(regexp_replace('send your MoMo PIN', '\mtrip PIN\M', '', 'gi')) THEN PERFORM t_fail('PIN words'); END IF;
END $$;
ROLLBACK;

-- 125. The journal: a line written twice is counted, never refused; nobody writes it from the app.
BEGIN;
DO $$
DECLARE a uuid; b uuid; n int;
BEGIN
  a := siem_log('admin_action', 'low', NULL, 't125', '{}', 'audit', 't125'); b := siem_log('admin_action', 'high', NULL, 't125 again', '{}', 'audit', 't125');
  SELECT occurrences INTO n FROM siem_events WHERE id = a; IF a <> b OR n <> 2 THEN PERFORM t_fail('journal line twice: ' || n); END IF;
  IF has_function_privilege('authenticated', 'public.siem_log(text, text, uuid, text, jsonb, text, text, text)', 'EXECUTE') OR has_function_privilege('anon', 'public.siem_log(text, text, uuid, text, jsonb, text, text, text)', 'EXECUTE') THEN PERFORM t_fail('journal open to the app'); END IF;
END $$;
ROLLBACK;

\echo 'ALL SECURITY TESTS PASSED'
