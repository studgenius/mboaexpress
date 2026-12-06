-- Tester accounts for the ONLINE TEST project (never production).
--
-- How to run: Supabase dashboard > SQL Editor > New query > paste this
-- whole file > Run. The result grid lists every account with its new
-- password: copy it into your private tester list.
--
-- What it does
--   1. Refuses to run unless the project was seeded as a test project
--      (demo wallet top-ups switched on by seed.sql).
--   2. Gives the 7 sample accounts from seed.sql NEW random passwords,
--      because "MboaTest2026!" is written in the repository and anyone
--      who reads it could otherwise sign in to your online admin.
--   3. Creates 10 rider testers (20 000 FCFA in their wallet) and
--      6 driver testers (approved: 4 cars, 2 motos) who can go online.
--
-- Running it again gives every account a fresh password (use this to cut
-- off old testers) and changes nothing else.

DO $$
BEGIN
  IF COALESCE((SELECT value FROM public.app_settings WHERE key = 'demo_wallet_topups'), 'false'::jsonb) <> 'true'::jsonb THEN
    RAISE EXCEPTION 'Not a test project: demo_wallet_topups is off. This script only runs on a project seeded with seed.sql.';
  END IF;
END $$;

CREATE TEMP TABLE tester_accounts (
  email text PRIMARY KEY,
  full_name text,
  phone text,
  signup_role text,       -- role given at signup (admin/owner are set afterwards)
  kind text,              -- rider | driver_car | driver_moto | sample
  give_to text,
  password text
) ON COMMIT PRESERVE ROWS;

-- Readable random password, e.g. Mboa-7F2C-A91D
CREATE OR REPLACE FUNCTION pg_temp.new_password() RETURNS text LANGUAGE sql VOLATILE AS $$
  SELECT 'Mboa-' || upper(substr(h, 1, 4)) || '-' || upper(substr(h, 5, 4))
  FROM (SELECT replace(gen_random_uuid()::text, '-', '') AS h) s;
$$;

INSERT INTO tester_accounts (email, full_name, phone, signup_role, kind, give_to)
SELECT format('tester.rider%s@mboa.test', lpad(n::text, 2, '0')), format('Testeur Passager %s', n),
       format('+2376900011%s', lpad(n::text, 2, '0')), 'customer', 'rider', 'Tester (passenger)'
FROM generate_series(1, 10) AS g(n)
UNION ALL
SELECT format('tester.driver%s@mboa.test', lpad(n::text, 2, '0')), format('Testeur Chauffeur %s', n),
       format('+2376900012%s', lpad(n::text, 2, '0')), 'driver',
       CASE WHEN n <= 4 THEN 'driver_car' ELSE 'driver_moto' END,
       CASE WHEN n <= 4 THEN 'Tester (driver, car)' ELSE 'Tester (driver, moto)' END
FROM generate_series(1, 6) AS g(n)
UNION ALL
SELECT email, NULL, NULL, NULL, 'sample', give_to FROM (VALUES
  ('admin@mboa.test',        'Keep for yourself (admin console)'),
  ('owner.serge@mboa.test',  'Keep for yourself (fleet owner)'),
  ('amina@mboa.test',        'Demo passenger with ride history'),
  ('paul@mboa.test',         'Demo passenger, empty wallet'),
  ('driver.eric@mboa.test',  'Demo driver (car, Deluxe)'),
  ('driver.joel@mboa.test',  'Demo driver (moto)'),
  ('driver.nadia@mboa.test', 'Demo driver awaiting approval')
) AS s(email, give_to);

UPDATE tester_accounts SET password = pg_temp.new_password();

-- Create missing tester logins; reset the password of any that exist.
DO $$
DECLARE
  t record;
  uid uuid;
BEGIN
  FOR t IN SELECT * FROM tester_accounts LOOP
    SELECT id INTO uid FROM auth.users WHERE lower(email) = t.email;
    IF uid IS NOT NULL THEN
      UPDATE auth.users SET encrypted_password = extensions.crypt(t.password, extensions.gen_salt('bf')), updated_at = now()
      WHERE id = uid;
      -- Sign out anyone still using the old password.
      IF to_regclass('auth.sessions') IS NOT NULL THEN
        EXECUTE 'DELETE FROM auth.sessions WHERE user_id = $1' USING uid;
      END IF;
      IF to_regclass('auth.refresh_tokens') IS NOT NULL THEN
        EXECUTE 'DELETE FROM auth.refresh_tokens WHERE user_id = $1' USING uid::text;
      END IF;
    ELSIF t.kind <> 'sample' THEN
      uid := gen_random_uuid();
      INSERT INTO auth.users (
        instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
        raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
        confirmation_token, email_change, email_change_token_new, recovery_token
      ) VALUES (
        '00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', t.email,
        extensions.crypt(t.password, extensions.gen_salt('bf')), now(),
        '{"provider":"email","providers":["email"]}',
        jsonb_build_object('full_name', t.full_name, 'phone', t.phone, 'role', t.signup_role,
                           'accepted_terms_version', '2026-12-2'),
        now(), now(), '', '', '', ''
      );
      INSERT INTO auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
      VALUES (gen_random_uuid(), uid, uid::text,
              jsonb_build_object('sub', uid::text, 'email', t.email, 'email_verified', true),
              'email', now(), now(), now());
    END IF;
  END LOOP;
END $$;

-- Riders: 20 000 FCFA to pay for test rides (only on first creation).
INSERT INTO public.wallet_transactions (user_id, direction, method, amount, status, reference, description)
SELECT u.id, 'credit', 'MTN MoMo', 20000, 'completed', 'TESTER-TOPUP-' || u.id, 'Test credit (demo mode)'
FROM tester_accounts t JOIN auth.users u ON lower(u.email) = t.email
WHERE t.kind = 'rider'
ON CONFLICT (reference) DO NOTHING;

UPDATE public.profiles p SET wallet_balance = 20000, city = 'Douala', region = 'Littoral'
FROM tester_accounts t JOIN auth.users u ON lower(u.email) = t.email
WHERE p.id = u.id AND t.kind = 'rider' AND p.city IS DISTINCT FROM 'Douala';

-- Drivers: approved and allowed to go online.
UPDATE public.profiles p SET
  provider_status = 'active', provider_quality_tier = 'verified', provider_activated_at = COALESCE(p.provider_activated_at, now()),
  vehicle_type = CASE WHEN t.kind = 'driver_car' THEN 'Car' ELSE 'Moto' END,
  vehicle_plate = COALESCE(p.vehicle_plate, 'LT ' || (900 + right(split_part(t.email, '@', 1), 2)::int) || CASE WHEN t.kind = 'driver_car' THEN ' TC' ELSE ' TM' END),
  city = 'Douala', region = 'Littoral'
FROM tester_accounts t JOIN auth.users u ON lower(u.email) = t.email
WHERE p.id = u.id AND t.kind IN ('driver_car', 'driver_moto');

INSERT INTO public.provider_applications (user_id, lifecycle_stage, compliance_status, selected_services, legal_name, address, nationality,
  id_type, safety_training_completed, submitted_at,
  identity_verified, credentials_verified, vehicle_verified, insurance_verified, authorization_verified, eligibility_checked)
SELECT u.id, 'can_go_online', 'active',
       CASE WHEN t.kind = 'driver_car' THEN ARRAY['standard', 'airport'] ELSE ARRAY['moto'] END,
       t.full_name, 'Douala', 'Cameroonian', 'National ID', true, now(), true, true, true, true, true, true
FROM tester_accounts t JOIN auth.users u ON lower(u.email) = t.email
WHERE t.kind IN ('driver_car', 'driver_moto')
  AND NOT EXISTS (SELECT 1 FROM public.provider_applications a WHERE a.user_id = u.id);

INSERT INTO public.driver_applications (driver_id, full_name, phone, vehicle_type, vehicle_model, license_plate,
  license_number, license_expiry, insurance_provider, background_check_consent, safety_quiz_confirmed, terms_accepted, status, ai_photo_status, government_verification_status)
SELECT u.id, t.full_name, t.phone, p.vehicle_type,
       CASE WHEN t.kind = 'driver_car' THEN 'Toyota Corolla (test)' ELSE 'Moto Haojue (test)' END,
       p.vehicle_plate, 'TEST-' || upper(substr(md5(t.email), 1, 8)), (now() + interval '3 years')::date, 'Assurance test',
       true, true, true, 'approved', 'passed', 'verified'
FROM tester_accounts t JOIN auth.users u ON lower(u.email) = t.email JOIN public.profiles p ON p.id = u.id
WHERE t.kind IN ('driver_car', 'driver_moto')
  AND NOT EXISTS (SELECT 1 FROM public.driver_applications d WHERE d.driver_id = u.id);

-- The list to copy (accounts that do not exist on this project are left out).
SELECT t.give_to AS "Give to", t.email AS "Email", t.password AS "Password"
FROM tester_accounts t JOIN auth.users u ON lower(u.email) = t.email
ORDER BY CASE t.kind WHEN 'sample' THEN 0 WHEN 'rider' THEN 1 ELSE 2 END, t.email;
