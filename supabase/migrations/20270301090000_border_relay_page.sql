-- The border relay has its own page. The page asks which roads are offered today: names only,
-- nothing about the drivers or the trips.
-- The centre of the town on the other side, so that its name alone is enough to have a price.
ALTER TABLE public.border_crossings ADD COLUMN IF NOT EXISTS town_lat float8, ADD COLUMN IF NOT EXISTS town_lng float8;
UPDATE public.border_crossings SET town_lat = 2.0837, town_lng = 11.4834 WHERE id = 'kye-ossi-bitam' AND town_lat IS NULL;
CREATE OR REPLACE FUNCTION public.relay_roads() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'state', relay_state(b), 'near_country', b.near_country, 'far_country', b.far_country, 'far_name', b.far_name, 'far_town', b.far_town, 'near_place', b.place, 'far_place', b.far_place, 'town_lat', b.town_lat, 'town_lng', b.town_lng) ORDER BY b.far_name, b.id), '[]')
    FROM border_crossings b WHERE relay_state(b) <> 'off');
END $$;
REVOKE ALL ON FUNCTION public.relay_roads() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.relay_roads() TO authenticated, service_role;
