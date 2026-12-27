-- Hotels and restaurants for business trips, by country (asked on 27 December 2026). Shown in
-- Pro mode, to book the way there. Names taken from public guides: no partnership, no rating.
CREATE TABLE IF NOT EXISTS public.fine_places (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  country_code text NOT NULL REFERENCES public.countries(code) ON DELETE CASCADE,
  city text NOT NULL CHECK (length(btrim(city)) BETWEEN 2 AND 60),
  kind text NOT NULL CHECK (kind IN ('hotel', 'restaurant')),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 90 AND name !~ '[<>]'),
  area text CHECK (length(area) <= 60 AND area !~ '[<>]'),
  lat double precision CHECK (lat BETWEEN -90 AND 90), lng double precision CHECK (lng BETWEEN -180 AND 180),
  source text CHECK (length(source) <= 300 AND source ~ '^https://[^\s<>"]+$'),
  position smallint NOT NULL DEFAULT 10 CHECK (position BETWEEN 1 AND 99),
  status text NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published')),
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (country_code, city, name), CHECK ((lat IS NULL) = (lng IS NULL)));
ALTER TABLE public.fine_places ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fine_places FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.fine_places TO authenticated;
GRANT ALL ON public.fine_places TO service_role;
DROP POLICY IF EXISTS "Published places for all" ON public.fine_places;
CREATE POLICY "Published places for all" ON public.fine_places FOR SELECT TO authenticated USING (status = 'published' OR (SELECT is_admin()));
DROP POLICY IF EXISTS "The team writes places" ON public.fine_places;
CREATE POLICY "The team writes places" ON public.fine_places FOR ALL TO authenticated USING ((SELECT is_admin())) WITH CHECK ((SELECT is_admin()));

-- Filled once: what the team removes later stays removed.
DO $$ BEGIN IF EXISTS (SELECT 1 FROM public.internal_config WHERE key = 'fine_places_filled') THEN RETURN; END IF;
INSERT INTO public.fine_places (country_code, city, kind, name, area, lat, lng, source, position)
SELECT x.* FROM (VALUES
  ('CM', 'Douala', 'hotel', 'Krystal Palace Douala', NULL, NULL::float8, NULL::float8, 'https://www.tripadvisor.fr/Hotels-g293772-zfc5-Cameroon-Hotels.html', 1::smallint),
  ('CM', 'Douala', 'hotel', 'K-Hotel Douala', NULL, NULL, NULL, 'https://www.tripadvisor.fr/Hotels-g293772-Cameroon-Hotels.html', 2),
  ('CM', 'Douala', 'hotel', 'Hôtel Sawa', NULL, NULL, NULL, 'https://luxuryhotel.guru/douala/', 3),
  ('CM', 'Douala', 'restaurant', 'L’Ovalie', 'Bonapriso', NULL, NULL, 'https://www.petitfute.com/v46011-douala/c1165-restaurants/', 4),
  ('CM', 'Douala', 'restaurant', 'The Yard Restaurant', 'Bonapriso', NULL, NULL, 'https://afriqpnb.com/fr/cameroun/douala/restaurants/restaurant', 5),
  ('CM', 'Yaoundé', 'hotel', 'Hilton Yaoundé', 'Boulevard du 20 Mai', NULL, NULL, 'https://www.tripadvisor.fr/Hotels-g293772-zfc5-Cameroon-Hotels.html', 6),
  ('CM', 'Yaoundé', 'restaurant', 'Le Safoutier', 'Boulevard du 20 Mai', NULL, NULL, 'https://www.tripadvisor.com/Restaurants-g293773-zfp58-Yaounde_Centre_Region.html', 7),
  ('CM', 'Yaoundé', 'restaurant', 'La Salsa', 'Bastos', NULL, NULL, 'https://www.tripadvisor.com/Restaurants-g293773-zfp58-Yaounde_Centre_Region.html', 8),
  ('GA', 'Libreville', 'hotel', 'Radisson Blu Okoumé Palace', 'Boulevard de Nice', NULL, NULL, 'https://nosincontournables.com/en/africa/gabon/komo-mondah/libreville/5-star-hotels', 1),
  ('GA', 'Libreville', 'hotel', 'Hôtel Le Cristal', NULL, NULL, NULL, 'https://fr.trip.com/hotels/star5/city/ga/libreville.html', 2),
  ('GA', 'Libreville', 'restaurant', 'Le Phare du Large', NULL, NULL, NULL, 'https://www.tripadvisor.fr/Restaurants-g293793-zfp10954-Libreville_Estuaire_Province.html', 3),
  ('GA', 'Libreville', 'restaurant', 'Roma Restaurant', NULL, NULL, NULL, 'https://www.tripadvisor.fr/Restaurants-g293793-zfp10954-Libreville_Estuaire_Province.html', 4),
  ('CG', 'Brazzaville', 'hotel', 'Kempinski Hotel Brazzaville', NULL, NULL, NULL, 'https://www.tripadvisor.fr/Hotels-g294189-Brazzaville-Hotels.html', 1),
  ('CG', 'Brazzaville', 'hotel', 'Radisson Blu M’Bamou Palace', NULL, NULL, NULL, 'https://www.tripadvisor.fr/Hotels-g294188-zfc5-Republic_of_the_Congo-Hotels.html', 2),
  ('CG', 'Pointe-Noire', 'hotel', 'Atlantic Palace Hotel', NULL, NULL, NULL, 'https://hotelmix.co.uk/hotels/congo', 3),
  ('CG', 'Pointe-Noire', 'hotel', 'DoubleTree by Hilton Pointe-Noire', NULL, NULL, NULL, 'https://www.tripadvisor.fr/Hotels-g294188-zfc5-Republic_of_the_Congo-Hotels.html', 4),
  ('CG', 'Pointe-Noire', 'restaurant', 'Restaurant Villa Madiba', NULL, NULL, NULL, 'https://www.tripadvisor.com/Restaurants-g317073-Pointe_Noire_Pointe_Noire_Department.html', 5),
  ('CI', 'Abidjan', 'hotel', 'Sofitel Abidjan Hôtel Ivoire', 'Cocody', NULL, NULL, 'https://nosincontournables.com/fr/afrique/cote-divoire/abidjan/abidjan/hotels-5-etoiles', 1),
  ('CI', 'Abidjan', 'hotel', 'Mövenpick Hotel Abidjan', 'Plateau', NULL, NULL, 'https://nosincontournables.com/fr/afrique/cote-divoire/abidjan/abidjan/hotels-5-etoiles', 2),
  ('CI', 'Abidjan', 'hotel', 'La Maison Palmier', 'Deux Plateaux', NULL, NULL, 'https://nosincontournables.com/fr/afrique/cote-divoire/abidjan/abidjan/hotels-5-etoiles', 3),
  ('CI', 'Abidjan', 'restaurant', 'Saakan', NULL, NULL, NULL, 'https://www.tripadvisor.fr/Restaurants-g297513-c1-Abidjan_Lagunes_Region.html', 4),
  ('CI', 'Abidjan', 'restaurant', 'Le Montparnasse', 'Zone 4', NULL, NULL, 'https://www.sikaplaces.com/restaurants/les-meilleurs-restaurants/villes/abidjan-cote-divoire/7410', 5),
  ('SN', 'Dakar', 'hotel', 'Pullman Dakar Teranga', 'Rue Colbert', 14.667689, -17.430656, 'https://www.travelmyth.fr/dakar-senegal/hotels/5_etoiles', 1),
  ('SN', 'Dakar', 'hotel', 'Terrou-Bi', 'Boulevard Martin Luther King', 14.677183, -17.466033, 'https://www.travelmyth.fr/dakar-senegal/hotels/5_etoiles', 2),
  ('SN', 'Dakar', 'hotel', 'Noom Hotel Dakar Sea Plaza', 'Corniche Ouest', NULL, NULL, 'https://www.travelmyth.fr/dakar-senegal/hotels/5_etoiles', 3),
  ('SN', 'Dakar', 'restaurant', 'Lagon 1', NULL, NULL, NULL, 'https://www.tripadvisor.com/Restaurants-g293831-zfp10954-Dakar_Dakar_Region.html', 4),
  ('SN', 'Dakar', 'restaurant', 'La Fourchette', NULL, NULL, NULL, 'https://www.tripadvisor.com/Restaurants-g293831-zfp10954-Dakar_Dakar_Region.html', 5),
  ('BF', 'Ouagadougou', 'hotel', 'Lancaster Ouaga 2000', 'Ouaga 2000', NULL, NULL, 'https://in.trip.com/hotels/ouagadougou-hotels-list-5528/', 1),
  ('BF', 'Ouagadougou', 'hotel', 'Bravia Hotel Ouagadougou', NULL, NULL, NULL, 'https://www.tripadvisor.com/Hotels-g293769-Ouagadougou_Centre_Region-Hotels.html', 2),
  ('BF', 'Ouagadougou', 'restaurant', 'Le Gondwana', NULL, NULL, NULL, 'https://www.tripadvisor.com/Restaurants-g293769-zfp58-Ouagadougou_Centre_Region.html', 3),
  ('BF', 'Ouagadougou', 'restaurant', 'Le Bistrot Lyonnais', NULL, NULL, NULL, 'https://www.tripadvisor.com/Restaurants-g293769-zfp58-Ouagadougou_Centre_Region.html', 4),
  ('GD', 'Grand Anse', 'hotel', 'Spice Island Beach Resort', NULL, NULL, NULL, 'https://www.destinology.co.uk/destinations/caribbean/grenada/hotels', 1),
  ('GD', 'Grand Anse', 'hotel', 'Silversands Grand Anse', NULL, NULL, NULL, 'https://theluxuryeditor.com/location/caribbean/grenada/', 2),
  ('GD', 'Grand Anse', 'hotel', 'Calabash Luxury Boutique Hotel', 'L’Anse aux Épines', NULL, NULL, 'https://au.trip.com/toplist/tripbest/grenada-best-luxury-hotels-100200444869', 3),
  ('GD', 'Grand Anse', 'restaurant', 'Oliver’s Restaurant', 'Spice Island Beach Resort', NULL, NULL, 'https://www.destinology.co.uk/destinations/caribbean/grenada/hotels', 4),
  ('BB', 'Holetown', 'hotel', 'Sandy Lane', 'St. James', NULL, NULL, 'https://www.wijet.com/best-luxury-hotels-in-the-caribbean/', 1),
  ('BB', 'Holetown', 'hotel', 'Fairmont Royal Pavilion', 'St. James', NULL, NULL, 'https://www.forbestravelguide.com/destinations/barbados-caribbean', 2),
  ('BB', 'Holetown', 'restaurant', 'The Tides', 'Holetown', NULL, NULL, 'https://www.hammertonbarbados.com/blog/fine-dining-in-barbados--our-top-5-restaurant-recommendations', 3),
  ('BB', 'Holetown', 'restaurant', 'The Lone Star', 'Mount Standfast', NULL, NULL, 'https://www.hammertonbarbados.com/blog/fine-dining-in-barbados--our-top-5-restaurant-recommendations', 4),
  ('BB', 'Bridgetown', 'restaurant', 'Champers', 'Skeetes Hill', NULL, NULL, 'https://opentravelguide.com/barbados/restaurants/', 5)
) x(country_code, city, kind, name, area, lat, lng, source, position) WHERE EXISTS (SELECT 1 FROM public.countries c WHERE c.code = x.country_code) ON CONFLICT DO NOTHING;
INSERT INTO public.internal_config (key, value) VALUES ('fine_places_filled', '1') ON CONFLICT DO NOTHING; END $$;
