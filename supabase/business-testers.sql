-- Business (partner) test accounts for the ONLINE TEST project (never production).
-- Supabase dashboard > SQL Editor > New query > paste this file > Run.
--
-- 1. Creates business accounts with random passwords (shown once, at the end):
--      boulangerie.akwa@mboa.test   runs the sample bakery "Boulangerie Akwa"
--      chez.ngono@mboa.test         runs the sample restaurant "Chez Mama Ngono"
--      tester.business01-03@mboa.test  new businesses, to try the whole
--                                   sign-up > contract > shop journey
-- 2. Hands the two sample shops (partners-sample.sql) over to these business
--    accounts: Paul and Serge go back to being a passenger and an owner only.
-- 3. Fills in the sample shops' business profiles.
-- Running it again gives these accounts NEW passwords and signs them out.

DO $$
BEGIN
  IF COALESCE((SELECT value FROM public.app_settings WHERE key = 'demo_wallet_topups'), 'false'::jsonb) <> 'true'::jsonb THEN
    RAISE EXCEPTION 'Not a test project: demo_wallet_topups is off.';
  END IF;
  IF to_regprocedure('public.set_account_type(text)') IS NULL THEN
    RAISE EXCEPTION 'Business accounts are not installed yet: run  npx supabase db push --remote  first.';
  END IF;
END $$;

CREATE TEMP TABLE business_accounts (
  email text PRIMARY KEY, full_name text, phone text, shop text, give_to text, password text
) ON COMMIT PRESERVE ROWS;

INSERT INTO business_accounts (email, full_name, phone, shop, give_to) VALUES
  ('boulangerie.akwa@mboa.test', 'Boulangerie Akwa', '+237690001301', 'Boulangerie Akwa (exemple)', 'Sample bakery (live shop with products)'),
  ('chez.ngono@mboa.test', 'Chez Mama Ngono', '+237690001302', 'Chez Mama Ngono (exemple)', 'Sample restaurant (live shop with products)'),
  ('tester.business01@mboa.test', 'Testeur Commerce 1', '+237690001311', NULL, 'Tester (new business: set up, contract, shop)'),
  ('tester.business02@mboa.test', 'Testeur Commerce 2', '+237690001312', NULL, 'Tester (new business: set up, contract, shop)'),
  ('tester.business03@mboa.test', 'Testeur Commerce 3', '+237690001313', NULL, 'Tester (new business: set up, contract, shop)');

UPDATE business_accounts SET password = 'Mboa-' || upper(substr(h, 1, 4)) || '-' || upper(substr(h, 5, 4))
FROM (SELECT email AS e, replace(gen_random_uuid()::text, '-', '') AS h FROM business_accounts) r WHERE r.e = email;

DO $$
DECLARE t record; uid uuid;
BEGIN
  FOR t IN SELECT * FROM business_accounts LOOP
    SELECT id INTO uid FROM auth.users WHERE lower(email) = t.email;
    IF uid IS NOT NULL THEN
      UPDATE auth.users SET encrypted_password = extensions.crypt(t.password, extensions.gen_salt('bf')), updated_at = now() WHERE id = uid;
      IF to_regclass('auth.sessions') IS NOT NULL THEN EXECUTE 'DELETE FROM auth.sessions WHERE user_id = $1' USING uid; END IF;
      IF to_regclass('auth.refresh_tokens') IS NOT NULL THEN EXECUTE 'DELETE FROM auth.refresh_tokens WHERE user_id = $1' USING uid::text; END IF;
    ELSE
      uid := gen_random_uuid();
      INSERT INTO auth.users (
        instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
        raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
        confirmation_token, email_change, email_change_token_new, recovery_token
      ) VALUES (
        '00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', t.email,
        extensions.crypt(t.password, extensions.gen_salt('bf')), now(),
        '{"provider":"email","providers":["email"]}',
        jsonb_build_object('full_name', t.full_name, 'phone', t.phone, 'role', 'partner', 'accepted_terms_version', '2026-12-2'),
        now(), now(), '', '', '', ''
      );
      INSERT INTO auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
      VALUES (gen_random_uuid(), uid, uid::text, jsonb_build_object('sub', uid::text, 'email', t.email, 'email_verified', true), 'email', now(), now(), now());
    END IF;
    UPDATE public.profiles SET role = 'partner', city = 'Douala', region = 'Littoral' WHERE id = uid AND role IN ('customer', 'partner');
  END LOOP;
END $$;

-- Hand the sample shops to their business accounts.
DO $$
DECLARE t record; uid uuid; vid uuid;
BEGIN
  FOR t IN SELECT * FROM business_accounts WHERE shop IS NOT NULL LOOP
    SELECT id INTO uid FROM auth.users WHERE lower(email) = t.email;
    SELECT id INTO vid FROM public.vendors WHERE name = t.shop;
    CONTINUE WHEN vid IS NULL;
    DELETE FROM public.vendor_members WHERE vendor_id = vid AND user_id <> uid;
    INSERT INTO public.vendor_members (vendor_id, user_id, role) VALUES (vid, uid, 'owner') ON CONFLICT DO NOTHING;
    UPDATE public.vendors SET owner_id = uid, contact_name = t.full_name, phone = t.phone,
      profile = CASE WHEN profile = '{}'::jsonb THEN CASE category
        WHEN 'bakery' THEN '{"specialties":["Bread","Viennoiseries","Cakes"],"custom_cakes":true,"order_notice_hours":24,"allergens":"Gluten, eggs, milk"}'::jsonb
        WHEN 'restaurant' THEN '{"cuisines":["Cameroonian","Grill & braised"],"services":["Dine-in","Takeaway"],"price_range":"2,000–5,000 FCFA","menu_of_the_day":true,"allergens":"Peanuts in ndolé"}'::jsonb
        ELSE profile END ELSE profile END
    WHERE id = vid;
  END LOOP;
END $$;

SELECT b.give_to AS "Give to", b.email AS "Email", b.password AS "Password",
       coalesce((SELECT 'Runs ' || v.name FROM public.vendors v JOIN public.vendor_members m ON m.vendor_id = v.id JOIN auth.users u ON u.id = m.user_id WHERE lower(u.email) = b.email LIMIT 1), 'No shop yet') AS "Shop"
FROM business_accounts b ORDER BY b.shop NULLS LAST, b.email;
