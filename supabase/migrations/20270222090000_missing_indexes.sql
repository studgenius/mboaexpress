-- Links between tables without an index: slow once there are many visits and stations.
CREATE INDEX IF NOT EXISTS visit_departures_visit ON public.visit_departures (visit_id);
CREATE INDEX IF NOT EXISTS visit_bookings_user ON public.visit_bookings (user_id);
CREATE INDEX IF NOT EXISTS visits_country ON public.visits (country_code);
CREATE INDEX IF NOT EXISTS visits_agency ON public.visits (agency_id);
CREATE INDEX IF NOT EXISTS police_posts_country ON public.police_posts (country_code);
