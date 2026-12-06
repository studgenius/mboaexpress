-- Sample data for LOCAL DEVELOPMENT ONLY.
-- `supabase db reset` runs this automatically after the migrations.
-- Never run it on the production project: it creates accounts with a
-- known password and turns on demo wallet top-ups.
--
-- Every account's password: MboaTest2026!
--
--   admin@mboa.test       admin      (admin console)
--   amina@mboa.test       customer   (25 000 FCFA in wallet, ride history)
--   paul@mboa.test        customer   (empty wallet, no rides)
--   driver.eric@mboa.test driver     (approved, online, car; Deluxe chauffeur)
--   driver.joel@mboa.test driver     (approved, online, moto)
--   driver.nadia@mboa.test driver    (onboarding: under review)
--   owner.serge@mboa.test owner      (fleet owner)
--   boulangerie.akwa@mboa.test  business (runs the sample bakery)
--   chez.ngono@mboa.test        business (runs the sample restaurant)

-- Demo mode: wallet top-ups are credited instantly, no payment provider needed.
UPDATE public.app_settings SET value = 'true'::jsonb WHERE key = 'demo_wallet_topups';

-- Approximate coordinates so trips between these landmarks can be priced
-- without a Google key. For testing only: verify before launch.
UPDATE public.cameroonian_locations AS l SET latitude = v.lat, longitude = v.lng
FROM (VALUES
  ('Aéroport International de Douala', 'Douala', 4.0061, 9.7195),
  ('Akwa', 'Douala', 4.0511, 9.7043),
  ('Bonanjo', 'Douala', 4.0429, 9.6895),
  ('Bonapriso', 'Douala', 4.0300, 9.6950),
  ('Marché Central', 'Douala', 4.0480, 9.7070),
  ('Rond-point Deïdo', 'Douala', 4.0640, 9.7090),
  ('Aéroport International de Yaoundé-Nsimalen', 'Yaoundé', 3.7226, 11.5533),
  ('Poste Centrale', 'Yaoundé', 3.8667, 11.5167),
  ('Bastos', 'Yaoundé', 3.8890, 11.5100),
  ('Mvog-Mbi', 'Yaoundé', 3.8550, 11.5250),
  ('Carrefour Warda', 'Yaoundé', 3.8700, 11.5130),
  ('Marché Mokolo', 'Yaoundé', 3.8750, 11.5040)
) AS v(name, city, lat, lng)
WHERE l.name = v.name AND l.city = v.city;

INSERT INTO public.cameroonian_locations (name, city, region, category, is_popular, latitude, longitude) VALUES
  ('Bonamoussadi', 'Douala', 'Littoral', 'neighbourhood', true, 4.0900, 9.7400),
  ('Makepe', 'Douala', 'Littoral', 'neighbourhood', true, 4.0780, 9.7550),
  ('Carrefour Ndokoti', 'Douala', 'Littoral', 'landmark', true, 4.0450, 9.7330)
ON CONFLICT (name, city) DO NOTHING;

-- Test accounts. Inserting into auth.users fires handle_new_user, which
-- creates each profile (roles other than admin come from the metadata).
DO $$
DECLARE
  u record;
BEGIN
  FOR u IN SELECT * FROM (VALUES
    ('a0000000-0000-4000-8000-000000000001'::uuid, 'admin@mboa.test',        'Admin MboaExpress', '+237690000001', 'customer'),
    ('a0000000-0000-4000-8000-000000000002'::uuid, 'amina@mboa.test',        'Amina Ngo Bassa',   '+237690000002', 'customer'),
    ('a0000000-0000-4000-8000-000000000003'::uuid, 'paul@mboa.test',         'Paul Fotso',        '+237690000003', 'customer'),
    ('a0000000-0000-4000-8000-000000000004'::uuid, 'driver.eric@mboa.test',  'Eric Mbarga',       '+237690000004', 'driver'),
    ('a0000000-0000-4000-8000-000000000005'::uuid, 'driver.joel@mboa.test',  'Joël Kamga',        '+237690000005', 'driver'),
    ('a0000000-0000-4000-8000-000000000006'::uuid, 'driver.nadia@mboa.test', 'Nadia Essomba',     '+237690000006', 'driver'),
    ('a0000000-0000-4000-8000-000000000007'::uuid, 'owner.serge@mboa.test',  'Serge Tchinda',     '+237690000007', 'owner'),
    ('a0000000-0000-4000-8000-000000000008'::uuid, 'boulangerie.akwa@mboa.test', 'Boulangerie Akwa', '+237690000008', 'partner'),
    ('a0000000-0000-4000-8000-000000000009'::uuid, 'chez.ngono@mboa.test',   'Chez Mama Ngono',   '+237690000009', 'partner')
  ) AS t(id, email, full_name, phone, role)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = u.id) THEN
      INSERT INTO auth.users (
        instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
        raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
        confirmation_token, email_change, email_change_token_new, recovery_token
      ) VALUES (
        '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email,
        extensions.crypt('MboaTest2026!', extensions.gen_salt('bf')), now(),
        '{"provider":"email","providers":["email"]}',
        jsonb_build_object('full_name', u.full_name, 'phone', u.phone, 'role', u.role,
                           'accepted_terms_version', '2026-12-2'),
        now(), now(), '', '', '', ''
      );
      INSERT INTO auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
      VALUES (gen_random_uuid(), u.id, u.id::text,
              jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
              'email', now(), now(), now());
    END IF;
  END LOOP;
END $$;

-- Roles and states the app never lets users set for themselves.
UPDATE public.profiles SET role = 'admin' WHERE id = 'a0000000-0000-4000-8000-000000000001';
UPDATE public.profiles SET wallet_balance = 25000, city = 'Douala', region = 'Littoral'
WHERE id = 'a0000000-0000-4000-8000-000000000002';
UPDATE public.profiles SET provider_status = 'active', provider_quality_tier = 'verified', provider_activated_at = now(),
                           is_online = true, rating = 4.8, total_trips = 132, vehicle_type = 'Car', vehicle_plate = 'LT 482 AB',
                           city = 'Douala', region = 'Littoral',
                           deluxe_approved = true, deluxe_vehicle = 'Mercedes-Benz E-Class (black)'
WHERE id = 'a0000000-0000-4000-8000-000000000004';
UPDATE public.profiles SET provider_status = 'active', provider_quality_tier = 'verified', provider_activated_at = now(),
                           is_online = true, rating = 4.6, total_trips = 87, vehicle_type = 'Moto', vehicle_plate = 'LT 117 MC',
                           city = 'Douala', region = 'Littoral'
WHERE id = 'a0000000-0000-4000-8000-000000000005';
UPDATE public.profiles SET provider_status = 'under_review', vehicle_type = 'Car', city = 'Douala', region = 'Littoral'
WHERE id = 'a0000000-0000-4000-8000-000000000006';

-- Amina's top-up history matching her balance.
INSERT INTO public.wallet_transactions (user_id, direction, method, amount, status, reference, description, created_at)
VALUES ('a0000000-0000-4000-8000-000000000002', 'credit', 'MTN MoMo', 30000, 'completed', 'SEED-TOPUP-1', 'Top-up (demo mode)', now() - interval '10 days'),
       ('a0000000-0000-4000-8000-000000000002', 'debit', 'MboaExpress Wallet', 5000, 'completed', 'SEED-RIDE-1', 'Ride: Akwa → Bonapriso', now() - interval '3 days')
ON CONFLICT (reference) DO NOTHING;

-- Ride history and one open request for drivers to accept.
INSERT INTO public.ride_requests (
  pickup, destination, vehicle_type, payment_method, fare, status, user_id, driver_id, driver_name,
  service_type, payment_status, booking_mode, passenger_count,
  pickup_lat, pickup_lng, destination_lat, destination_lng, created_at
)
SELECT * FROM (VALUES
  ('Akwa, Douala', 'Bonapriso, Douala', 'standard', 'MboaExpress Wallet', 5000, 'completed',
   'a0000000-0000-4000-8000-000000000002'::uuid, 'a0000000-0000-4000-8000-000000000004'::uuid, 'Eric Mbarga',
   'standard', 'paid', 'single', 1, 4.0511, 9.7043, 4.0300, 9.6950, now() - interval '3 days'),
  ('Bonamoussadi, Douala', 'Marché Central, Douala', 'moto', 'Cash', 2400, 'completed',
   'a0000000-0000-4000-8000-000000000002'::uuid, 'a0000000-0000-4000-8000-000000000005'::uuid, 'Joël Kamga',
   'moto', 'pay_on_arrival', 'single', 1, 4.0900, 9.7400, 4.0480, 9.7070, now() - interval '1 day'),
  ('Rond-point Deïdo, Douala', 'Aéroport International de Douala, Douala', 'standard', 'Cash', 4800, 'searching',
   'a0000000-0000-4000-8000-000000000002'::uuid, NULL::uuid, NULL,
   'standard', 'pay_on_arrival', 'single', 2, 4.0640, 9.7090, 4.0061, 9.7195, now() - interval '5 minutes')
) AS r
WHERE NOT EXISTS (SELECT 1 FROM public.ride_requests WHERE user_id = 'a0000000-0000-4000-8000-000000000002');

-- A review on Eric's completed trip.
INSERT INTO public.ride_reviews (ride_id, driver_id, driver_name, reviewer_name, reviewer_id, rating, comment)
SELECT id, driver_id, driver_name, 'Amina Ngo Bassa', user_id, 5, 'Très ponctuel, voiture propre.'
FROM public.ride_requests
WHERE user_id = 'a0000000-0000-4000-8000-000000000002' AND driver_id = 'a0000000-0000-4000-8000-000000000004'
  AND NOT EXISTS (SELECT 1 FROM public.ride_reviews WHERE reviewer_id = 'a0000000-0000-4000-8000-000000000002');

-- Live map demo: Eric (car) waits near Akwa, Joël (moto) near Deïdo.
-- Local only: positions stay "fresh" for a week so the vehicles remain
-- visible without a phone sending GPS updates.
UPDATE public.app_settings SET value = value || '{"stale_minutes": 10080}'::jsonb WHERE key = 'live_map';
INSERT INTO public.user_locations (user_id, latitude, longitude, heading, city, region, updated_at)
VALUES ('a0000000-0000-4000-8000-000000000004', 4.0530, 9.7010, 45, 'Douala', 'Littoral', now()),
       ('a0000000-0000-4000-8000-000000000005', 4.0625, 9.7120, 200, 'Douala', 'Littoral', now())
ON CONFLICT (user_id) DO UPDATE SET latitude = EXCLUDED.latitude, longitude = EXCLUDED.longitude,
  heading = EXCLUDED.heading, updated_at = now();

-- Amina's Ubuntu Circle (texted when she presses SOS; with SMS_PROVIDER=log
-- the text only appears in the functions terminal).
INSERT INTO public.emergency_contacts (user_id, name, relationship, phone, is_primary)
SELECT 'a0000000-0000-4000-8000-000000000002', 'Maman Ngo', 'Mother', '+237690000099', true
WHERE NOT EXISTS (SELECT 1 FROM public.emergency_contacts WHERE user_id = 'a0000000-0000-4000-8000-000000000002');

-- Verification demo.
-- Eric: approved by the authority (My vehicle locked, certificate to download).
-- Nadia: waiting for the compliance team (admin > Driver verification).
-- Photo paths point to files that are not in local storage, so thumbnails
-- and "Original" downloads show as unavailable.
INSERT INTO public.provider_applications (user_id, lifecycle_stage, compliance_status, selected_services, legal_name, date_of_birth, address, nationality,
  id_type, id_number, licence_number, licence_category, licence_expiry, safety_training_completed, submitted_at,
  identity_verified, credentials_verified, vehicle_verified, insurance_verified, authorization_verified, eligibility_checked)
VALUES
  ('a0000000-0000-4000-8000-000000000004', 'can_go_online', 'active', ARRAY['standard', 'airport'], 'Eric Mbarga', '1988-03-14', 'Akwa, Douala', 'Cameroonian',
   'National ID', 'CNI 1102345678', 'CM-LT-2015-04412', 'B', '2029-06-30', true, now() - interval '40 days', true, true, true, true, true, true),
  ('a0000000-0000-4000-8000-000000000006', 'admin_approval', 'under_review', ARRAY['standard'], 'Nadia Essomba', '1995-11-02', 'Bonamoussadi, Douala', 'Cameroonian',
   'National ID', 'CNI 1109876543', 'CM-LT-2021-09931', 'B', '2031-02-28', true, now() - interval '1 day', false, false, false, false, false, false);

INSERT INTO public.driver_applications (id, driver_id, full_name, phone, vehicle_type, vehicle_model, license_plate, license_number, license_expiry,
  insurance_provider, background_check_consent, safety_quiz_confirmed, terms_accepted, status, ai_photo_status, government_verification_status, created_at)
VALUES
  ('d0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000004', 'Eric Mbarga', '+237690000004', 'Car', 'Toyota Corolla (grey)', 'LT 482 AB',
   'CM-LT-2015-04412', '2029-06-30', 'Activa Assurances', true, true, true, 'approved', 'passed', 'verified', now() - interval '40 days'),
  ('d0000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000006', 'Nadia Essomba', '+237690000006', 'Car', 'Toyota Yaris (white)', 'LT 555 NE',
   'CM-LT-2021-09931', '2031-02-28', 'Chanas Assurances', true, true, true, 'under_review', 'needs_review', 'queued', now() - interval '1 day');

INSERT INTO public.driver_vehicle_photos (application_id, driver_id, photo_type, storage_path, review_status, ai_notes)
SELECT a.id, a.driver_id, t.photo_type, a.driver_id || '/' || a.id || '/' || t.photo_type || '-seed.jpg',
       CASE WHEN a.status = 'approved' THEN 'passed' ELSE 'needs_review' END,
       CASE WHEN a.status = 'approved' THEN 'AI: looks good.' ELSE 'Received. Condition to be checked by the compliance team (AI review not configured).' END
FROM public.driver_applications a
CROSS JOIN (VALUES ('inside'), ('outside_front'), ('outside_back'), ('outside_side'), ('license_document'), ('insurance_document')) AS t(photo_type)
WHERE a.id IN ('d0000000-0000-4000-8000-000000000004', 'd0000000-0000-4000-8000-000000000006');

INSERT INTO public.verification_cases (id, driver_id, application_id, status, current_step, authority_name, authority_reference, dispatch_channel,
  dossier, ai_report, certificate_number, approved_at, valid_until, created_at, updated_at)
VALUES
  ('c0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000004', 'd0000000-0000-4000-8000-000000000004', 'approved', 'approved',
   'Délégation Régionale des Transports du Littoral (MINT)', 'DRT-LT/2026/0412', 'manual',
   '{"driver":{"name":"Eric Mbarga","phone":"+237690000004","date_of_birth":"1988-03-14","address":"Akwa, Douala","id_type":"National ID","id_number":"CNI 1102345678"},
     "licence":{"number":"CM-LT-2015-04412","category":"B","expiry":"2029-06-30"},
     "vehicle":{"type":"Car","model":"Toyota Corolla (grey)","plate":"LT 482 AB"},"insurance":{"provider":"Activa Assurances"},"documents":[],"services":["standard","airport"]}',
   '{"overall":"pass","summary":"All six photos are clear; no damage seen; plate LT 482 AB readable.","model":"sample"}',
   'MBX-2026-A00004', now() - interval '30 days', (now() + interval '11 months')::date, now() - interval '40 days', now() - interval '30 days'),
  ('c0000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000006', 'd0000000-0000-4000-8000-000000000006', 'in_progress', 'platform_review',
   'Délégation Régionale des Transports du Littoral (MINT)', NULL, NULL,
   '{"driver":{"name":"Nadia Essomba","phone":"+237690000006","date_of_birth":"1995-11-02","address":"Bonamoussadi, Douala","id_type":"National ID","id_number":"CNI 1109876543"},
     "licence":{"number":"CM-LT-2021-09931","category":"B","expiry":"2031-02-28"},
     "vehicle":{"type":"Car","model":"Toyota Yaris (white)","plate":"LT 555 NE"},"insurance":{"provider":"Chanas Assurances"},"documents":[],"services":["standard"]}',
   '{"overall":"needs_review","summary":"All required photos received. AI review is not configured, so a person will inspect the vehicle condition.","model":"rules"}',
   NULL, NULL, NULL, now() - interval '1 day', now() - interval '20 hours');

INSERT INTO public.verification_steps (case_id, step, position, status, note, started_at, completed_at)
VALUES
  ('c0000000-0000-4000-8000-000000000004', 'submitted', 1, 'done', 'Application, documents and photos received.', now() - interval '40 days', now() - interval '40 days'),
  ('c0000000-0000-4000-8000-000000000004', 'ai_check', 2, 'done', 'All six photos are clear; no damage seen.', now() - interval '40 days', now() - interval '40 days'),
  ('c0000000-0000-4000-8000-000000000004', 'platform_review', 3, 'done', 'Approved by the MboaExpress compliance team.', now() - interval '39 days', now() - interval '38 days'),
  ('c0000000-0000-4000-8000-000000000004', 'sent_to_authority', 4, 'done', 'Delivered to the authority by the compliance team.', now() - interval '38 days', now() - interval '38 days'),
  ('c0000000-0000-4000-8000-000000000004', 'authority_review', 5, 'done', 'Approved by Délégation Régionale des Transports du Littoral (MINT) (ref. DRT-LT/2026/0412).', now() - interval '38 days', now() - interval '30 days'),
  ('c0000000-0000-4000-8000-000000000004', 'approved', 6, 'done', 'Certificate MBX-2026-A00004.', now() - interval '30 days', now() - interval '30 days'),
  ('c0000000-0000-4000-8000-000000000006', 'submitted', 1, 'done', 'Application, documents and photos received.', now() - interval '1 day', now() - interval '1 day'),
  ('c0000000-0000-4000-8000-000000000006', 'ai_check', 2, 'attention', 'All required photos received. AI review is not configured, so a person will inspect the vehicle condition.', now() - interval '1 day', NULL),
  ('c0000000-0000-4000-8000-000000000006', 'platform_review', 3, 'in_progress', 'With the MboaExpress compliance team (AI flagged items to check).', now() - interval '20 hours', NULL),
  ('c0000000-0000-4000-8000-000000000006', 'sent_to_authority', 4, 'pending', NULL, NULL, NULL),
  ('c0000000-0000-4000-8000-000000000006', 'authority_review', 5, 'pending', NULL, NULL, NULL),
  ('c0000000-0000-4000-8000-000000000006', 'approved', 6, 'pending', NULL, NULL, NULL);

-- A tip from Amina on her completed trip with Eric (Tips & savings demo).
INSERT INTO public.ride_tips (ride_id, passenger_id, driver_id, amount, method, status, message, created_at)
SELECT r.id, r.user_id, r.driver_id, 500, 'wallet', 'paid', 'Merci, trajet très agréable !', r.created_at + interval '30 minutes'
FROM public.ride_requests r
WHERE r.status = 'completed' AND r.driver_id = 'a0000000-0000-4000-8000-000000000004' AND r.user_id = 'a0000000-0000-4000-8000-000000000002'
ORDER BY r.created_at DESC LIMIT 1;

-- Survey answers for the admin "Surveys & feedback" page (Amina has not
-- answered yet, so she can try the survey from Help & support).
INSERT INTO public.survey_responses (user_id, survey_key, nps, scores, comment, created_at) VALUES
  ('a0000000-0000-4000-8000-000000000003', 'pulse-2026-q4', 5, '{"ease":4,"safety":4,"price":2,"drivers":4}', 'Trop cher le soir, surtout pour Akwa – Bonamoussadi.', now() - interval '6 days'),
  ('a0000000-0000-4000-8000-000000000004', 'pulse-2026-q4', 9, '{"earnings":4,"passengers":5,"payments":4,"support":4}', 'The Deluxe requests are great. Payouts could be faster.', now() - interval '4 days'),
  ('a0000000-0000-4000-8000-000000000005', 'pulse-2026-q4', 7, '{"earnings":3,"passengers":4,"payments":3,"support":3}', 'La commission est lourde sans le pass; long wait for passengers at Ndokoti.', now() - interval '2 days'),
  ('a0000000-0000-4000-8000-000000000007', 'pulse-2026-q4', 10, '{"ease":5,"safety":5,"price":4,"drivers":5}', 'Very safe, the PIN check reassures me.', now() - interval '1 day')
ON CONFLICT (user_id, survey_key) DO NOTHING;

-- Countries being prepared (admin › Countries & rollout). Planned countries
-- are hidden from users and get the standard launch checklist.
INSERT INTO public.countries (code, name, dial_code, currency_code, currency_symbol, currency_locale, primary_language, languages, flag_emoji, timezone, cities, launch_status, is_active, is_default)
VALUES
  ('GA', 'Gabon', '+241', 'XAF', 'FCFA', 'fr-FR', 'fr', '{fr}', '🇬🇦', 'Africa/Libreville', '{Libreville}', 'preparing', false, false),
  ('CI', 'Côte d''Ivoire', '+225', 'XOF', 'FCFA', 'fr-FR', 'fr', '{fr}', '🇨🇮', 'Africa/Abidjan', '{Abidjan}', 'planned', false, false),
  ('SN', 'Senegal', '+221', 'XOF', 'FCFA', 'fr-FR', 'fr', '{fr,wo}', '🇸🇳', 'Africa/Dakar', '{Dakar}', 'planned', false, false)
ON CONFLICT (code) DO NOTHING;
-- Gabon is further along: legal and payments partly done.
UPDATE public.country_launch_tasks SET done = true
WHERE country_code = 'GA' AND (area = 'legal' AND sort <= 20 OR area = 'payments' AND sort = 10);

-- Earnings (and so receipts) for the sample trips completed above.
INSERT INTO public.driver_earnings (driver_id, amount, payment_method, description, ride_id, created_at)
SELECT r.driver_id, round(r.fare * (100 - public.driver_commission_rate(r.driver_id, r.service_type)) / 100)::int, coalesce(r.payment_method, 'Cash'),
       left(r.pickup || ' → ' || r.destination, 300), r.id, coalesce(r.completed_at, r.created_at)
FROM public.ride_requests r
WHERE r.status = 'completed' AND r.driver_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM public.driver_earnings e WHERE e.ride_id = r.id)
ON CONFLICT DO NOTHING;

-- Errands (test figures: check and set real prices in admin › Errands).
-- Eric (car) and Joël (moto) take errands; markets have approximate positions.
UPDATE public.profiles SET errands_enabled = true
WHERE id IN ('a0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000005');
INSERT INTO public.cameroonian_locations (name, city, region, category, is_popular, latitude, longitude) VALUES
  ('Marché Mboppi', 'Douala', 'Littoral', 'market', true, 4.0580, 9.7120),
  ('Marché Sandaga', 'Douala', 'Littoral', 'market', true, 4.0455, 9.7015),
  ('Marché de Ndokoti', 'Douala', 'Littoral', 'market', true, 4.0440, 9.7340)
ON CONFLICT (name, city) DO NOTHING;
INSERT INTO public.errand_catalog (kind, name, unit, price, cycle_days, sort) VALUES
  ('gas', 'Gaz 12,5 kg (recharge)', 'bouteille', 6500, 30, 1),
  ('gas', 'Gaz 6 kg (recharge)', 'bouteille', 3200, 15, 2),
  ('water', 'Eau minérale 1,5 L × 6', 'pack', 2000, 7, 1),
  ('water', 'Eau minérale 10 L', 'bidon', 1500, 5, 2)
ON CONFLICT DO NOTHING;
INSERT INTO public.market_prices (name, unit, price, aliases) VALUES
  ('Riz', 'kg', 650, '{rice}'),
  ('Huile', 'litre', 1500, '{oil,huile vegetale}'),
  ('Tomates', 'tas', 500, '{tomate,tomato,tomatoes}'),
  ('Oignons', 'kg', 800, '{oignon,onion,onions}'),
  ('Plantain', 'régime', 3000, '{plantains,plantain mur}'),
  ('Maquereau', 'kg', 2000, '{poisson,mackerel,fish}'),
  ('Poulet', 'pièce', 3500, '{chicken}'),
  ('Cube Maggi', 'paquet', 600, '{maggi,cubes}'),
  ('Pain', 'baguette', 150, '{bread,baguette}'),
  ('Sucre', 'kg', 900, '{sugar}'),
  ('Savon', 'morceau', 300, '{soap}'),
  ('Haricots', 'kg', 900, '{beans,haricot}')
ON CONFLICT DO NOTHING;
UPDATE public.app_settings SET value = value || '{"app_url": "http://localhost:5173"}'::jsonb WHERE key = 'errands';

-- ---------------------------------------------------------------------------
-- Partner shops (local development)
-- ---------------------------------------------------------------------------
-- Two live sample shops (test figures; delete or edit in admin > Partners):
--   Boulangerie Akwa  (bakery, run by boulangerie.akwa@mboa.test, or paul@ on older setups)
--   Chez Mama Ngono   (restaurant, run by chez.ngono@mboa.test, or owner.serge@)
-- Their contracts are marked accepted so they are live straight away. Real
-- partners go through the normal flow: apply > assistant drafts > admin
-- approves > the business accepts in the app.
DO $$
DECLARE
  -- Business accounts run the shops (business-testers.sql creates them online);
  -- older setups fall back to Paul and Serge.
  paul uuid := coalesce((SELECT id FROM auth.users WHERE email = 'boulangerie.akwa@mboa.test'), (SELECT id FROM auth.users WHERE email = 'paul@mboa.test'));
  serge uuid := coalesce((SELECT id FROM auth.users WHERE email = 'chez.ngono@mboa.test'), (SELECT id FROM auth.users WHERE email = 'owner.serge@mboa.test'));
  shop record; vid uuid; body text;
BEGIN
  FOR shop IN SELECT * FROM (VALUES
    ('Boulangerie Akwa (exemple)', 'bakery', 'Pain, viennoiseries et gâteaux du jour.', 'Boulevard de la Liberté, Akwa, Douala', 4.0490, 9.6990, '+237690000003', 'Paul Fotso', 'Gérant', 'Lun–Sam 6:00–20:00', 15, paul),
    ('Chez Mama Ngono (exemple)', 'restaurant', 'Cuisine camerounaise : ndolé, poulet DG, poisson braisé.', 'Rue Joss, Bonanjo, Douala', 4.0420, 9.6900, '+237690000007', 'Serge Tchinda', 'Propriétaire', 'Tous les jours 11:00–22:00', 30, serge)
  ) AS t(name, category, description, address, lat, lng, phone, contact, title, hours, prep, owner)
  LOOP
    CONTINUE WHEN shop.owner IS NULL OR EXISTS (SELECT 1 FROM public.vendors WHERE name = shop.name);
    INSERT INTO public.vendors (owner_id, name, category, description, address, lat, lng, phone, contact_name, contact_title, opening_hours, prep_minutes, status, is_open, activated_at)
    VALUES (shop.owner, shop.name, shop.category, shop.description, shop.address, shop.lat, shop.lng, shop.phone, shop.contact, shop.title, shop.hours, shop.prep, 'active', true, now())
    RETURNING id INTO vid;
    UPDATE public.vendors SET profile = CASE shop.category
      WHEN 'bakery' THEN '{"specialties":["Bread","Viennoiseries","Cakes"],"custom_cakes":true,"order_notice_hours":24,"allergens":"Gluten, eggs, milk"}'::jsonb
      ELSE '{"cuisines":["Cameroonian","Grill & braised"],"services":["Dine-in","Takeaway"],"price_range":"2,000–5,000 FCFA","menu_of_the_day":true,"allergens":"Peanuts in ndolé"}'::jsonb END
    WHERE id = vid AND to_regclass('public.vendors') IS NOT NULL AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'vendors' AND column_name = 'profile');
    INSERT INTO public.vendor_members (vendor_id, user_id, role) VALUES (vid, shop.owner, 'owner') ON CONFLICT DO NOTHING;
    body := '# CONTRAT DE PARTENARIAT (EXEMPLE DE TEST)' || E'\n\n' || 'Contrat fictif pour les tests : ' || shop.name || ', commission de **15 %** sur les produits vendus, paiements hebdomadaires. Sans valeur juridique.';
    INSERT INTO public.vendor_contracts (vendor_id, version, body, body_hash, terms, status, drafted_by, approved_at, accepted_by, accepted_at, accept_name, accept_title, accept_signature)
    VALUES (vid, 1, body, encode(sha256(convert_to(body, 'UTF8')), 'hex'), '{"commission_pct": 15, "payout_frequency": "weekly"}', 'accepted', 'template', now(), shop.owner, now(), shop.contact, shop.title, shop.contact);
    IF shop.category = 'bakery' THEN
      INSERT INTO public.vendor_products (vendor_id, section, name, price, unit, is_daily_special, sort) VALUES
        (vid, 'Pains', 'Baguette', 150, 'pièce', false, 1), (vid, 'Pains', 'Pain complet', 500, 'pièce', false, 2),
        (vid, 'Viennoiseries', 'Croissant', 300, 'pièce', false, 3), (vid, 'Viennoiseries', 'Pain au chocolat', 350, 'pièce', false, 4),
        (vid, 'Gâteaux', 'Gâteau au chocolat', 6000, 'entier', true, 5), (vid, 'Boissons', 'Jus de bissap', 500, '50 cl', false, 6);
    ELSE
      INSERT INTO public.vendor_products (vendor_id, section, name, price, unit, is_daily_special, sort) VALUES
        (vid, 'Plats', 'Ndolé + plantain', 2500, 'assiette', true, 1), (vid, 'Plats', 'Poulet DG', 3500, 'assiette', false, 2),
        (vid, 'Plats', 'Poisson braisé + bâton de manioc', 4000, 'assiette', false, 3), (vid, 'Plats', 'Eru + water fufu', 2500, 'assiette', false, 4),
        (vid, 'Boissons', 'Eau minérale', 500, '1,5 L', false, 5), (vid, 'Boissons', 'Jus de gingembre', 700, '50 cl', false, 6);
    END IF;
  END LOOP;
END $$;
