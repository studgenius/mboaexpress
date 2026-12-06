-- Sample errand data for the ONLINE TEST project (never production).
-- Supabase dashboard > SQL Editor > New query > paste this file > Run.
-- Adds gas/water products, usual market prices and three Douala markets
-- (test figures to adjust in admin > Errands), switches Errands on for the
-- sample and tester drivers, and points SMS tracking links at the app.
-- Safe to run twice.

DO $$
BEGIN
  IF COALESCE((SELECT value FROM public.app_settings WHERE key = 'demo_wallet_topups'), 'false'::jsonb) <> 'true'::jsonb THEN
    RAISE EXCEPTION 'Not a test project: demo_wallet_topups is off.';
  END IF;
END $$;

INSERT INTO public.errand_catalog (kind, name, unit, price, cycle_days, sort)
SELECT * FROM (VALUES
  ('gas', 'Gaz 12,5 kg (recharge)', 'bouteille', 6500, 30, 1),
  ('gas', 'Gaz 6 kg (recharge)', 'bouteille', 3200, 15, 2),
  ('water', 'Eau minérale 1,5 L × 6', 'pack', 2000, 7, 1),
  ('water', 'Eau minérale 10 L', 'bidon', 1500, 5, 2)
) AS v(kind, name, unit, price, cycle_days, sort)
WHERE NOT EXISTS (SELECT 1 FROM public.errand_catalog c WHERE c.name = v.name);

INSERT INTO public.market_prices (name, unit, price, aliases) VALUES
  ('Riz', 'kg', 650, '{rice}'), ('Huile', 'litre', 1500, '{oil,huile vegetale}'), ('Tomates', 'tas', 500, '{tomate,tomato,tomatoes}'),
  ('Oignons', 'kg', 800, '{oignon,onion,onions}'), ('Plantain', 'régime', 3000, '{plantains,plantain mur}'), ('Maquereau', 'kg', 2000, '{poisson,mackerel,fish}'),
  ('Poulet', 'pièce', 3500, '{chicken}'), ('Cube Maggi', 'paquet', 600, '{maggi,cubes}'), ('Pain', 'baguette', 150, '{bread,baguette}'),
  ('Sucre', 'kg', 900, '{sugar}'), ('Savon', 'morceau', 300, '{soap}'), ('Haricots', 'kg', 900, '{beans,haricot}')
ON CONFLICT (name, unit, city) DO NOTHING;

INSERT INTO public.cameroonian_locations (name, city, region, category, is_popular, latitude, longitude) VALUES
  ('Marché Mboppi', 'Douala', 'Littoral', 'market', true, 4.0580, 9.7120),
  ('Marché Sandaga', 'Douala', 'Littoral', 'market', true, 4.0455, 9.7015),
  ('Marché de Ndokoti', 'Douala', 'Littoral', 'market', true, 4.0440, 9.7340)
ON CONFLICT (name, city) DO NOTHING;

UPDATE public.profiles p SET errands_enabled = true
FROM auth.users u
WHERE u.id = p.id AND p.provider_status IN ('approved', 'active')
  AND (u.email IN ('driver.eric@mboa.test', 'driver.joel@mboa.test') OR u.email LIKE 'tester.driver%@mboa.test');

-- Replace with your Vercel link if it differs.
UPDATE public.app_settings SET value = value || '{"app_url": "https://mboaexpress.vercel.app"}'::jsonb WHERE key = 'errands';

SELECT (SELECT count(*) FROM public.errand_catalog) AS products, (SELECT count(*) FROM public.market_prices) AS market_prices,
       (SELECT count(*) FROM public.profiles WHERE errands_enabled) AS drivers_with_errands;
