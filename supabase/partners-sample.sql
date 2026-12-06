-- Sample partner shops for the ONLINE TEST project (never production).
-- Supabase dashboard > SQL Editor > New query > paste this file > Run.
-- Needs the seed accounts paul@ and owner.serge@ (testers.sql keeps them;
-- their passwords are the ones testers.sql printed). Safe to run twice.

DO $$
BEGIN
  IF COALESCE((SELECT value FROM public.app_settings WHERE key = 'demo_wallet_topups'), 'false'::jsonb) <> 'true'::jsonb THEN
    RAISE EXCEPTION 'Not a test project: demo_wallet_topups is off.';
  END IF;
END $$;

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
