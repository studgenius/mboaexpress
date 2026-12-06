-- Places typed without accents ("deido", "aeroport") still match "Deïdo",
-- "Aéroport…"; hyphens and apostrophes are ignored too.
CREATE OR REPLACE FUNCTION public.fold_place(p text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT regexp_replace(lower(translate(coalesce(p, ''), 'ÀÁÂÄàáâäÈÉÊËèéêëÌÍÎÏìíîïÒÓÔÖòóôöÙÚÛÜùúûüÇç''’-', 'AAAAaaaaEEEEeeeeIIIIiiiiOOOOooooUUUUuuuuCc   ')), '\s+', ' ', 'g');
$$;

CREATE OR REPLACE FUNCTION public.channel_find_place(p_text text, p_city text DEFAULT NULL)
RETURNS TABLE (name text, city text, lat double precision, lng double precision)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH q AS (SELECT btrim(public.fold_place(p_text)) AS t)
  SELECT l.name, l.city, l.latitude, l.longitude
  FROM cameroonian_locations l, q
  WHERE l.latitude IS NOT NULL AND l.longitude IS NOT NULL
    AND length(q.t) >= 3
    AND (public.fold_place(l.name) LIKE '%' || q.t || '%' OR q.t LIKE '%' || public.fold_place(l.name) || '%')
    AND (p_city IS NULL OR public.fold_place(l.city) = public.fold_place(p_city))
  ORDER BY (public.fold_place(l.name) = q.t) DESC, l.is_popular DESC, length(l.name)
  LIMIT 3;
$$;
REVOKE ALL ON FUNCTION public.channel_find_place(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.channel_find_place(text, text) TO service_role;
