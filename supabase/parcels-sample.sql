-- Diaspora parcels sample for the ONLINE TEST project (never production).
-- Supabase dashboard > SQL Editor > New query > paste this file > Run.
-- Run testers.sql first (the recipients are tester.rider01 and tester.rider02).
--
-- 1. Creates the forwarder account fret.douala@mboa.test (random password,
--    shown once at the end), running the live sample forwarder
--    "Fret Express Douala (exemple)" at Bonabéri.
-- 2. Registers three sample parcels that "arrived" at its depot:
--      - for tester.rider01: home delivery, duties to pay in the app;
--      - for tester.rider02: home delivery, prepaid by the sender (offered to
--        couriers at once);
--      - for tester.rider01: pick-up at the depot, prepaid (pick-up code sent).
-- 3. Lets senders abroad book with it in the app (Errands › Send a parcel to
--    Cameroon): air 6 €/kg, sea 2.5 €/kg, drop-off in Paris.
-- Running it again gives the account a NEW password and adds no duplicates.

DO $$
BEGIN
  IF COALESCE((SELECT value FROM public.app_settings WHERE key = 'demo_wallet_topups'), 'false'::jsonb) <> 'true'::jsonb THEN
    RAISE EXCEPTION 'Not a test project: demo_wallet_topups is off.';
  END IF;
  IF to_regclass('public.parcel_shipments') IS NULL THEN
    RAISE EXCEPTION 'Parcels are not installed yet: run  npx supabase db push --remote  first.';
  END IF;
END $$;

CREATE TEMP TABLE IF NOT EXISTS parcel_sample_login (email text, password text) ON COMMIT PRESERVE ROWS;
TRUNCATE parcel_sample_login;

DO $$
DECLARE uid uuid; vid uuid; pw text := 'Mboa-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 4)) || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 4));
  r record; s parcel_shipments; f jsonb; ref text;
BEGIN
  SELECT id INTO uid FROM auth.users WHERE lower(email) = 'fret.douala@mboa.test';
  IF uid IS NULL THEN
    uid := gen_random_uuid();
    INSERT INTO auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
      created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token)
    VALUES ('00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', 'fret.douala@mboa.test',
      extensions.crypt(pw, extensions.gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}',
      jsonb_build_object('full_name', 'Fret Express Douala', 'phone', '+237690001321', 'role', 'partner', 'accepted_terms_version', '2026-12-2'),
      now(), now(), '', '', '', '');
    INSERT INTO auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    VALUES (gen_random_uuid(), uid, uid::text, jsonb_build_object('sub', uid::text, 'email', 'fret.douala@mboa.test', 'email_verified', true), 'email', now(), now(), now());
  ELSE
    UPDATE auth.users SET encrypted_password = extensions.crypt(pw, extensions.gen_salt('bf')), updated_at = now() WHERE id = uid;
  END IF;
  UPDATE public.profiles SET role = 'partner', city = 'Douala', region = 'Littoral' WHERE id = uid AND role IN ('customer', 'partner');
  INSERT INTO parcel_sample_login VALUES ('fret.douala@mboa.test', pw);

  SELECT id INTO vid FROM public.vendors WHERE name = 'Fret Express Douala (exemple)';
  IF vid IS NULL THEN
    INSERT INTO public.vendors (owner_id, name, category, description, address, city, lat, lng, phone, contact_name, opening_hours, status, activated_at, profile)
    VALUES (uid, 'Fret Express Douala (exemple)', 'forwarder', 'Air and sea groupage Paris, Brussels → Douala. Sample forwarder for tests.',
      'Bonabéri, Douala', 'Douala', 4.0745, 9.6650, '+237690001321', 'Fret Express Douala', 'Mon–Sat 8:00–18:00', 'active', now(),
      '{"corridors":["France","Belgium"],"modes":["Air groupage","Sea groupage"],"regulated_agent":true,"customs_broker":"Transit Wouri SARL (exemple)","insurance":true}')
    RETURNING id INTO vid;
  END IF;
  -- Bookings from abroad (proof of concept): rates and the drop-off address in Paris.
  UPDATE public.vendors SET profile = coalesce(profile, '{}'::jsonb) || '{"accepts_bookings":true,"dropoff_address":"Fret Express Paris (exemple), 12 rue des Poissonniers, 75018 Paris","rate_air_eur":6,"rate_sea_eur":2.5,"departures":"Air every Thursday, sea monthly"}'
   WHERE id = vid;
  INSERT INTO public.vendor_members (vendor_id, user_id, role) VALUES (vid, uid, 'owner') ON CONFLICT DO NOTHING;

  FOR r IN SELECT * FROM (VALUES
    ('SAMPLE-AWB-001', 'Testeur Passager 1', '+237690001101', 'Tante Rose', 'France', 'Clothes and shoes', 8.0, 60000, 5000, 'home', 'Akwa, Douala', 4.0511, 9.7004, false),
    ('SAMPLE-AWB-002', 'Testeur Passager 2', '+237690001102', 'Paul Mbarga', 'Belgium', 'School books', 4.5, 25000, 0, 'home', 'Bonamoussadi, Douala', 4.0900, 9.7400, true),
    ('SAMPLE-AWB-003', 'Testeur Passager 1', '+237690001101', 'Marc Etoa', 'France', 'Phone accessories', 1.0, 15000, 2000, 'pickup', NULL, NULL, NULL, true)
  ) AS t(fref, rname, rphone, sname, scountry, descr, kg, val, duties, mode, addr, lat, lng, prepaid) LOOP
    CONTINUE WHEN EXISTS (SELECT 1 FROM parcel_shipments WHERE forwarder_id = vid AND forwarder_ref = r.fref);
    f := public.parcel_fees(vid, r.mode, r.lat, r.lng, r.kg);
    ref := 'P-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 7));
    INSERT INTO parcel_shipments (ref, forwarder_id, forwarder_ref, sender_name, sender_country, recipient_name, recipient_phone, recipient_user_id,
      delivery_mode, address, lat, lng, description, weight_kg, declared_value, duties_amount, distance_km, delivery_fee, service_fee,
      payment_status, paid_at, status, created_by)
    VALUES (ref, vid, r.fref, r.sname, r.scountry, r.rname, r.rphone, public.channel_user(r.rphone), r.mode, r.addr, r.lat, r.lng, r.descr, r.kg, r.val, r.duties,
      (f ->> 'distance_km')::numeric, (f ->> 'delivery_fee')::int, (f ->> 'service_fee')::int,
      CASE WHEN r.prepaid THEN 'prepaid' ELSE 'due' END, CASE WHEN r.prepaid THEN now() END, CASE WHEN r.prepaid THEN 'ready' ELSE 'awaiting_payment' END, uid)
    RETURNING * INTO s;
    INSERT INTO parcel_events (shipment_id, kind, note, actor) VALUES (s.id, 'registered', 'Sample parcel at Fret Express Douala depot', uid);
    IF r.prepaid THEN
      INSERT INTO parcel_events (shipment_id, kind, note, actor) VALUES (s.id, 'prepaid', 'Paid by the sender', uid);
      PERFORM public.parcel_forwarder_owes(s);
    END IF;
    IF r.prepaid AND r.mode = 'pickup' THEN
      INSERT INTO parcel_codes (shipment_id, code) VALUES (s.id, public.new_handover_code()) ON CONFLICT DO NOTHING;
    END IF;
  END LOOP;
END $$;

SELECT 'Forwarder (diaspora parcels)' AS "Give to", email AS "Email", password AS "Password", 'Runs Fret Express Douala (exemple)' AS "Business"
FROM parcel_sample_login;
