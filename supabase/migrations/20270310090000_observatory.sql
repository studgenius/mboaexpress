/* The observatory of the team. admin_cube() gives the figures of a subject already counted by day, hour, place,
   kind...: never a name, a number, an address or an identifier. The page does the rest (filters, charts, export).
   admin_live() gives the map of the moment. */

/* A place becomes the nearest known district, so that no private address leaves the trip. */
CREATE OR REPLACE FUNCTION public.district(p_lat double precision, p_lng double precision, p_text text DEFAULT NULL) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH area(name, city, la, ln) AS (
    SELECT l.name, l.city, l.latitude, l.longitude FROM cameroonian_locations l WHERE l.category IN ('neighbourhood', 'airport', 'border') AND l.latitude IS NOT NULL
    -- Middle of the other districts, to about 500 metres: enough to count, never used for a price.
    UNION ALL VALUES ('Deïdo', 'Douala', 4.064, 9.712), ('Ndokoti', 'Douala', 4.045, 9.741), ('Bonabéri', 'Douala', 4.072, 9.670), ('New Bell', 'Douala', 4.033, 9.713), ('Bépanda', 'Douala', 4.063, 9.730), ('Logbessou', 'Douala', 4.097, 9.790), ('Logpom', 'Douala', 4.088, 9.772), ('Cité des Palmiers', 'Douala', 4.055, 9.763), ('PK 14', 'Douala', 4.083, 9.812))
  SELECT coalesce(
    (SELECT CASE WHEN geo_distance_m(z.la, z.ln, p_lat, p_lng) < 4000 THEN z.name ELSE z.city END FROM area z
      WHERE p_lat IS NOT NULL AND p_lng IS NOT NULL AND z.la BETWEEN p_lat - 0.25 AND p_lat + 0.25 AND z.ln BETWEEN p_lng - 0.25 AND p_lng + 0.25 ORDER BY geo_distance_m(z.la, z.ln, p_lat, p_lng) LIMIT 1),
    (SELECT l.city FROM cameroonian_locations l WHERE p_lat IS NOT NULL AND p_lng IS NOT NULL AND l.latitude BETWEEN p_lat - 0.25 AND p_lat + 0.25 AND l.longitude BETWEEN p_lng - 0.25 AND p_lng + 0.25 ORDER BY geo_distance_m(l.latitude, l.longitude, p_lat, p_lng) LIMIT 1),
    -- Old trips have no position left: the name counts only if it is a public place we know.
    (SELECT z.name FROM area z WHERE lower(z.name) = lower(btrim(split_part(p_text, ',', 1))) LIMIT 1), 'Elsewhere'); $$;

CREATE OR REPLACE FUNCTION public.admin_cube(p_set text, p_days int DEFAULT 30) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $fn$
DECLARE n int := least(greatest(coalesce(p_days, 30), 1), 1825); tz text := coalesce((SELECT timezone FROM countries WHERE code = home_country() ->> 'code'), 'Africa/Douala'); d0 date; dims text[]; meas text[]; q text; rows jsonb; total bigint;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  -- Twice the period: the first half is only there to compare.
  d0 := (now() AT TIME ZONE tz)::date - (2 * n - 1);
  CASE p_set
  WHEN 'trips' THEN
    dims := ARRAY['day', 'hour', 'service', 'vehicle', 'payment', 'status', 'reason', 'from', 'to', 'channel']; meas := ARRAY['n', 'done', 'lost', 'fare', 'commission', 'discount', 'wait', 'waited', 'km'];
    q := $q$SELECT (r.created_at AT TIME ZONE $1)::date - $2, extract(hour FROM r.created_at AT TIME ZONE $1)::int, coalesce(r.service_type, 'standard'), CASE WHEN r.service_type = 'moto' OR r.vehicle_type ILIKE '%moto%' THEN 'moto' WHEN r.service_type IN ('deluxe', 'private_driver') THEN 'private' ELSE 'car' END,
        CASE WHEN r.payment_method ILIKE '%wallet%' THEN 'Wallet' WHEN r.payment_method ILIKE '%mtn%' THEN 'MTN MoMo' WHEN r.payment_method ILIKE '%orange%' THEN 'Orange Money' WHEN r.payment_method ILIKE '%card%' OR r.payment_method ILIKE '%visa%' THEN 'Card' WHEN r.payment_method ILIKE '%cash%' OR r.payment_method ILIKE '%driver%' THEN 'Cash' ELSE 'Other' END,
        CASE WHEN r.status = 'completed' THEN 'completed' WHEN r.status IN ('cancelled', 'expired') THEN 'cancelled' ELSE 'running' END, CASE WHEN r.status IN ('cancelled', 'expired') THEN CASE WHEN r.cancellation_reason ~* 'no.?driver' THEN 'No driver' WHEN r.cancellation_reason ~* 'passenger did not' THEN 'Passenger absent' WHEN r.driver_id IS NULL THEN 'Before a driver' ELSE 'After a driver' END END,
        district(r.pickup_lat, r.pickup_lng, r.pickup), district(r.destination_lat, r.destination_lng, r.destination), coalesce(r.booking_channel, 'app'),
        count(*), count(*) FILTER (WHERE r.status = 'completed'), count(*) FILTER (WHERE r.status IN ('cancelled', 'expired')), coalesce(sum(coalesce(r.fare, 0) + coalesce(r.promo_amount, 0)) FILTER (WHERE r.status = 'completed'), 0),
        coalesce(sum(greatest(0, coalesce(r.fare, 0) + coalesce(r.promo_amount, 0) - e.amount - coalesce(e.tax_withheld, 0))) FILTER (WHERE r.status = 'completed' AND e.amount IS NOT NULL), 0), coalesce(sum(r.promo_amount) FILTER (WHERE r.status = 'completed'), 0),
        coalesce(round(sum(greatest(0, extract(epoch FROM r.accepted_at - r.created_at)) / 60) FILTER (WHERE r.accepted_at IS NOT NULL AND r.scheduled_time IS NULL)), 0), count(*) FILTER (WHERE r.accepted_at IS NOT NULL AND r.scheduled_time IS NULL),
        coalesce(round(sum(distance_km(r.pickup_lat, r.pickup_lng, r.destination_lat, r.destination_lng) * 1.35)), 0)
      FROM ride_requests r LEFT JOIN driver_earnings e ON e.ride_id = r.id WHERE r.created_at >= $2::timestamp AT TIME ZONE $1 GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9, 10$q$;
  WHEN 'money' THEN
    dims := ARRAY['day', 'hour', 'method', 'purpose', 'status', 'failure']; meas := ARRAY['n', 'amount', 'ok', 'failed'];
    q := $q$SELECT (a.created_at AT TIME ZONE $1)::date - $2, extract(hour FROM a.created_at AT TIME ZONE $1)::int, CASE a.operator WHEN 'mtn' THEN 'MTN MoMo' WHEN 'orange' THEN 'Orange Money' WHEN 'card' THEN 'Card' ELSE coalesce(initcap(a.operator), 'Other') END, a.purpose, CASE WHEN a.status IN ('success', 'successful', 'completed', 'paid') THEN 'paid' WHEN a.status IN ('failed', 'expired', 'cancelled') THEN 'failed' ELSE 'waiting' END,
        CASE WHEN a.status IN ('failed', 'expired', 'cancelled') THEN left(regexp_replace(coalesce(a.failure_reason, a.status), '[0-9+]{6,}', '…', 'g'), 40) END, count(*), sum(a.amount), count(*) FILTER (WHERE a.status IN ('success', 'successful', 'completed', 'paid')), count(*) FILTER (WHERE a.status IN ('failed', 'expired', 'cancelled'))
      FROM payment_attempts a WHERE a.created_at >= $2::timestamp AT TIME ZONE $1 GROUP BY 1, 2, 3, 4, 5, 6
      UNION ALL SELECT (coalesce(r.completed_at, r.created_at) AT TIME ZONE $1)::date - $2, extract(hour FROM coalesce(r.completed_at, r.created_at) AT TIME ZONE $1)::int, CASE WHEN r.payment_method ILIKE '%wallet%' THEN 'Wallet' WHEN r.payment_method ILIKE 'cash%' THEN 'Cash' ELSE 'Direct to the driver' END, 'ride', CASE WHEN r.payment_status = 'paid' THEN 'paid' ELSE 'waiting' END, NULL, count(*), sum(r.fare), count(*) FILTER (WHERE r.payment_status = 'paid'), 0
        FROM ride_requests r WHERE r.status = 'completed' AND r.created_at >= $2::timestamp AT TIME ZONE $1 AND NOT EXISTS (SELECT 1 FROM payment_attempts a WHERE a.ride_id = r.id) GROUP BY 1, 2, 3, 4, 5$q$;
  WHEN 'people' THEN
    dims := ARRAY['day', 'hour', 'country', 'language', 'rides', 'seen', 'plan', 'came']; meas := ARRAY['n', 'trips', 'spent', 'back'];
    q := $q$SELECT (p.created_at AT TIME ZONE $1)::date - $2, extract(hour FROM p.created_at AT TIME ZONE $1)::int, p.country_code, CASE WHEN p.language ILIKE 'en%' THEN 'English' ELSE 'French' END, CASE WHEN coalesce(t.n, 0) = 0 THEN '0' WHEN t.n = 1 THEN '1' WHEN t.n <= 5 THEN '2-5' WHEN t.n <= 20 THEN '6-20' ELSE '20+' END,
        CASE WHEN t.last > now() - interval '7 days' THEN 'This week' WHEN t.last > now() - interval '30 days' THEN 'This month' WHEN t.last IS NOT NULL THEN 'Asleep' ELSE 'Never travelled' END, coalesce(club_plan(p.id), 'none'), CASE WHEN EXISTS (SELECT 1 FROM invites i WHERE i.friend_id = p.id) THEN 'Invited' ELSE 'Alone' END,
        count(*), sum(coalesce(t.n, 0)), sum(coalesce(t.spent, 0)), count(*) FILTER (WHERE t.n > 1)
      FROM profiles p LEFT JOIN LATERAL (SELECT count(*) AS n, max(r.created_at) AS last, sum(r.fare) AS spent FROM ride_requests r WHERE r.user_id = p.id AND r.status = 'completed') t ON true WHERE p.role = 'customer' AND p.created_at >= $2::timestamp AT TIME ZONE $1 GROUP BY 1, 2, 3, 4, 5, 6, 7, 8$q$;
  WHEN 'papers' THEN
    dims := ARRAY['day', 'paper', 'state', 'expiry', 'vehicle', 'country']; meas := ARRAY['n'];
    q := $q$SELECT (o.created_at AT TIME ZONE $1)::date - $2, o.document_type, o.verification_status, CASE WHEN o.expiry_date IS NULL THEN 'No date' WHEN o.expiry_date < current_date THEN 'Expired' WHEN o.expiry_date < current_date + 30 THEN 'Within 30 days' WHEN o.expiry_date < current_date + 90 THEN 'Within 90 days' ELSE 'Later' END, CASE WHEN p.vehicle_type ILIKE '%moto%' THEN 'moto' ELSE 'car' END, p.country_code, count(*)
      FROM provider_documents o JOIN profiles p ON p.id = o.provider_id GROUP BY 1, 2, 3, 4, 5, 6
      UNION ALL SELECT NULL::int, 'No paper yet', 'missing', 'No date', CASE WHEN p.vehicle_type ILIKE '%moto%' THEN 'moto' ELSE 'car' END, p.country_code, count(*) FROM profiles p WHERE p.role = 'driver' AND p.provider_status IN ('approved', 'active') AND NOT EXISTS (SELECT 1 FROM provider_documents o WHERE o.provider_id = p.id) GROUP BY 5, 6$q$;
  WHEN 'coaches' THEN
    dims := ARRAY['hour', 'company', 'from', 'to', 'class', 'country', 'status']; meas := ARRAY['n', 'price', 'minutes'];
    q := $q$SELECT extract(hour FROM x.t)::int, c.name, a.city, b.city, s.class, c.country_code, c.status, count(*), sum(s.price), sum(coalesce(s.duration_min, 0)) FROM coach_services s JOIN coach_companies c ON c.id = s.company_id JOIN coach_stations a ON a.id = s.from_station JOIN coach_stations b ON b.id = s.to_station, LATERAL unnest(s.departures) x(t) WHERE $1 IS NOT NULL AND $2 IS NOT NULL GROUP BY 1, 2, 3, 4, 5, 6, 7$q$;
  WHEN 'buses' THEN
    dims := ARRAY['hour', 'country', 'zone', 'line', 'status', 'every']; meas := ARRAY['lines', 'buses', 'stops', 'live'];
    q := $q$SELECT h, l.country_code, coalesce(l.zone, 'No zone'), l.name, l.status, CASE WHEN l.every_min IS NULL THEN 'Not known' WHEN l.every_min <= 15 THEN 'Up to 15 min' WHEN l.every_min <= 30 THEN 'Up to 30 min' ELSE 'More than 30 min' END, CASE WHEN h IS NULL OR h = extract(hour FROM l.first_bus) THEN 1 ELSE 0 END, coalesce(round(60.0 / nullif(l.every_min, 0)), 0)::int,
        CASE WHEN h IS NULL OR h = extract(hour FROM l.first_bus) THEN (SELECT count(*) FROM bus_line_stops t WHERE t.line_id = l.id) ELSE 0 END, CASE WHEN h IS NULL OR h = extract(hour FROM l.first_bus) THEN (SELECT count(*) FROM bus_runs u WHERE u.line_id = l.id AND u.ended_at IS NULL) ELSE 0 END
      FROM bus_lines l LEFT JOIN LATERAL generate_series(extract(hour FROM l.first_bus)::int, extract(hour FROM l.last_bus)::int) h ON l.first_bus IS NOT NULL AND l.last_bus IS NOT NULL WHERE $1 IS NOT NULL AND $2 IS NOT NULL$q$;
  WHEN 'payouts' THEN
    dims := ARRAY['day', 'hour', 'operator', 'status', 'delay']; meas := ARRAY['n', 'amount', 'hours', 'done'];
    q := $q$SELECT (o.created_at AT TIME ZONE $1)::date - $2, extract(hour FROM o.created_at AT TIME ZONE $1)::int, CASE o.operator WHEN 'mtn' THEN 'MTN MoMo' WHEN 'orange' THEN 'Orange Money' ELSE 'Other' END, o.status, CASE WHEN o.processed_at IS NULL THEN 'Waiting' WHEN o.processed_at - o.created_at < interval '4 hours' THEN 'Under 4 hours' WHEN o.processed_at - o.created_at < interval '1 day' THEN 'Same day' ELSE 'More than a day' END,
        count(*), sum(o.amount), coalesce(round(sum(extract(epoch FROM o.processed_at - o.created_at) / 3600)), 0), count(*) FILTER (WHERE o.processed_at IS NOT NULL) FROM driver_payouts o WHERE o.created_at >= $2::timestamp AT TIME ZONE $1 GROUP BY 1, 2, 3, 4, 5$q$;
  WHEN 'training' THEN
    dims := ARRAY['day', 'module', 'state', 'vehicle']; meas := ARRAY['n', 'attempts', 'score'];
    q := $q$SELECT (g.updated_at AT TIME ZONE $1)::date - $2, m.title, CASE WHEN g.certified_at IS NOT NULL THEN 'Certified' WHEN g.driver_id IS NOT NULL THEN 'Started' ELSE 'Not started' END, CASE WHEN p.vehicle_type ILIKE '%moto%' THEN 'moto' ELSE 'car' END, count(*), sum(coalesce(g.attempts, 0)), sum(coalesce(g.best_score, 0))
      FROM training_modules m CROSS JOIN profiles p LEFT JOIN training_progress g ON g.driver_id = p.id AND g.module_id = m.id WHERE p.role = 'driver' AND p.provider_status IN ('approved', 'active') GROUP BY 1, 2, 3, 4$q$;
  WHEN 'errands' THEN
    dims := ARRAY['day', 'hour', 'kind', 'status', 'payment', 'zone', 'channel']; meas := ARRAY['n', 'done', 'lost', 'spent', 'fees', 'commission', 'minutes', 'timed'];
    q := $q$SELECT (e.created_at AT TIME ZONE $1)::date - $2, extract(hour FROM e.created_at AT TIME ZONE $1)::int, CASE WHEN e.vendor_id IS NOT NULL THEN 'shop' ELSE e.kind END, CASE WHEN e.status = 'delivered' THEN 'delivered' WHEN e.status = 'cancelled' THEN 'cancelled' ELSE 'running' END, CASE WHEN e.payment_method ILIKE '%wallet%' THEN 'Wallet' WHEN e.payment_method ILIKE '%cash%' THEN 'Cash' ELSE 'Other' END, district(e.lat, e.lng, NULL), coalesce(e.channel, 'app'),
        count(*), count(*) FILTER (WHERE e.status = 'delivered'), count(*) FILTER (WHERE e.status = 'cancelled'), coalesce(sum(e.charged_amount) FILTER (WHERE e.status = 'delivered'), 0), coalesce(sum(coalesce(e.delivery_fee, 0) + coalesce(e.service_fee, 0)) FILTER (WHERE e.status = 'delivered'), 0), coalesce(sum(e.commission) FILTER (WHERE e.status = 'delivered'), 0),
        coalesce(round(sum(extract(epoch FROM e.delivered_at - e.created_at) / 60) FILTER (WHERE e.scheduled_for IS NULL)), 0), count(*) FILTER (WHERE e.delivered_at IS NOT NULL AND e.scheduled_for IS NULL) FROM errands e WHERE e.created_at >= $2::timestamp AT TIME ZONE $1 GROUP BY 1, 2, 3, 4, 5, 6, 7$q$;
  WHEN 'shops' THEN
    dims := ARRAY['day', 'hour', 'shop', 'category', 'city', 'status']; meas := ARRAY['orders', 'sales', 'commission', 'lost', 'shops'];
    q := $q$SELECT (e.created_at AT TIME ZONE $1)::date - $2, extract(hour FROM e.created_at AT TIME ZONE $1)::int, v.name, v.category, coalesce(v.city, 'Not known'), v.status, count(*), coalesce(sum(e.vendor_amount) FILTER (WHERE e.status = 'delivered'), 0), coalesce(round(sum(e.vendor_amount * v.commission_pct / 100) FILTER (WHERE e.status = 'delivered')), 0), count(*) FILTER (WHERE e.status = 'cancelled'), 0
        FROM errands e JOIN vendors v ON v.id = e.vendor_id WHERE e.created_at >= $2::timestamp AT TIME ZONE $1 GROUP BY 1, 2, 3, 4, 5, 6
      UNION ALL SELECT NULL, NULL, v.name, v.category, coalesce(v.city, 'Not known'), v.status, 0, 0, 0, 0, 1 FROM vendors v$q$;
  WHEN 'content' THEN
    dims := ARRAY['country', 'kind', 'status', 'words', 'for', 'season']; meas := ARRAY['n'];
    q := $q$SELECT coalesce(x.c, 'Everywhere'), i.kind, i.status, CASE WHEN coalesce(i.title_en, '') <> '' AND coalesce(i.title_fr, '') <> '' THEN 'French and English' WHEN coalesce(i.title_fr, '') <> '' THEN 'French only' ELSE 'English only' END, coalesce(i.role, 'everyone'), CASE WHEN i.season_from IS NOT NULL THEN 'Season' WHEN i.ends_on < current_date THEN 'Ended' ELSE 'All year' END, count(*)
      FROM content_items i LEFT JOIN LATERAL unnest(i.countries) x(c) ON true WHERE $1 IS NOT NULL AND $2 IS NOT NULL GROUP BY 1, 2, 3, 4, 5, 6$q$;
  WHEN 'offers' THEN
    dims := ARRAY['day', 'hour', 'offer', 'service', 'state', 'zone']; meas := ARRAY['n', 'given', 'fare'];
    q := $q$SELECT (u.created_at AT TIME ZONE $1)::date - $2, extract(hour FROM u.created_at AT TIME ZONE $1)::int, CASE WHEN p.auto_rule IS NULL THEN p.code ELSE p.title END, coalesce(r.service_type, 'standard'), u.state, district(r.pickup_lat, r.pickup_lng, r.pickup), count(*), sum(u.amount), sum(coalesce(r.fare, 0) + u.amount)
      FROM promotion_uses u JOIN promotions p ON p.id = u.promotion_id JOIN ride_requests r ON r.id = u.ride_id WHERE u.created_at >= $2::timestamp AT TIME ZONE $1 GROUP BY 1, 2, 3, 4, 5, 6$q$;
  WHEN 'security' THEN
    dims := ARRAY['day', 'hour', 'kind', 'severity', 'source', 'status']; meas := ARRAY['n', 'open'];
    q := $q$SELECT (s.created_at AT TIME ZONE $1)::date - $2, extract(hour FROM s.created_at AT TIME ZONE $1)::int, s.event_type, s.severity, coalesce(s.source, 'app'), s.status, sum(greatest(1, coalesce(s.occurrences, 1))), count(*) FILTER (WHERE s.resolved_at IS NULL) FROM siem_events s WHERE s.created_at >= $2::timestamp AT TIME ZONE $1 GROUP BY 1, 2, 3, 4, 5, 6$q$;
  WHEN 'surveys' THEN
    dims := ARRAY['day', 'survey', 'role', 'group', 'words']; meas := ARRAY['n', 'score', 'fans', 'critics'];
    q := $q$SELECT (s.created_at AT TIME ZONE $1)::date - $2, s.survey_key, s.role, CASE WHEN s.nps >= 9 THEN 'Fans' WHEN s.nps >= 7 THEN 'Neutral' WHEN s.nps IS NULL THEN 'No score' ELSE 'Critics' END, CASE WHEN coalesce(s.comment, '') <> '' THEN 'With a comment' ELSE 'Score only' END, count(*), coalesce(sum(s.nps), 0), count(*) FILTER (WHERE s.nps >= 9), count(*) FILTER (WHERE s.nps <= 6) FROM survey_responses s WHERE s.created_at >= $2::timestamp AT TIME ZONE $1 GROUP BY 1, 2, 3, 4, 5$q$;
  WHEN 'reviews' THEN
    dims := ARRAY['day', 'hour', 'kind', 'stars', 'words']; meas := ARRAY['n', 'stars_sum', 'punctual', 'courtesy', 'driving', 'vehicle_note', 'noted'];
    q := $q$SELECT (v.created_at AT TIME ZONE $1)::date - $2, extract(hour FROM v.created_at AT TIME ZONE $1)::int, CASE WHEN v.errand_id IS NOT NULL THEN 'errand' ELSE 'ride' END, v.rating::text, CASE WHEN coalesce(v.comment, '') <> '' THEN 'With a comment' ELSE 'Score only' END, count(*), sum(v.rating), coalesce(sum(v.punctual), 0), coalesce(sum(v.courtesy), 0), coalesce(sum(v.driving), 0), coalesce(sum(v.vehicle), 0), count(v.punctual) FROM ride_reviews v WHERE v.created_at >= $2::timestamp AT TIME ZONE $1 GROUP BY 1, 2, 3, 4, 5$q$;
  WHEN 'complaints' THEN
    dims := ARRAY['day', 'hour', 'category', 'priority', 'route', 'sentiment', 'status']; meas := ARRAY['n', 'open', 'hours', 'solved'];
    q := $q$SELECT (c.created_at AT TIME ZONE $1)::date - $2, extract(hour FROM c.created_at AT TIME ZONE $1)::int, coalesce(c.ai_category, c.category, 'other'), coalesce(c.ai_priority, 'Not sorted'), coalesce(c.ai_route, 'Not sorted'), coalesce(c.ai_sentiment, 'Not sorted'), c.status, count(*), count(*) FILTER (WHERE c.resolved_at IS NULL), coalesce(round(sum(extract(epoch FROM c.resolved_at - c.created_at) / 3600)), 0), count(c.resolved_at) FROM complaints c WHERE c.created_at >= $2::timestamp AT TIME ZONE $1 GROUP BY 1, 2, 3, 4, 5, 6, 7$q$;
  ELSE RAISE EXCEPTION 'UNKNOWN_SET: this subject does not exist';
  END CASE;
  EXECUTE 'SELECT count(*), jsonb_agg(to_jsonb(ARRAY(SELECT v FROM jsonb_each(to_jsonb(t)) WITH ORDINALITY AS z(k, v, o) ORDER BY substr(k, 2)::int))) FROM (SELECT * FROM (' || q || ') w LIMIT 25000) t(' || (SELECT string_agg('c' || i, ', ' ORDER BY i) FROM generate_series(1, cardinality(dims) + cardinality(meas)) i) || ')' INTO total, rows USING tz, d0;
  RETURN jsonb_build_object('set', p_set, 'days', n, 'start', d0, 'zone', tz, 'dims', to_jsonb(dims), 'meas', to_jsonb(meas), 'rows', coalesce(rows, '[]'), 'cut', total >= 25000);
END $fn$;

/* The map of the moment: vehicles, trips under way, alerts, shops, buses, and where people asked, hour by hour. */
CREATE OR REPLACE FUNCTION public.admin_live() RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  -- Positions of people are looked at: it is written down, once an hour for each administrator.
  IF NOT EXISTS (SELECT 1 FROM siem_events WHERE user_id = auth.uid() AND description = 'Live map opened' AND created_at > now() - interval '1 hour') THEN PERFORM siem_log('admin_action', 'low', auth.uid(), 'Live map opened', '{}', 'audit'); END IF;
  RETURN jsonb_build_object('at', now(),
    'drivers', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', split_part(p.full_name, ' ', 1), 'plate', p.vehicle_plate, 'kind', CASE WHEN p.vehicle_type ILIKE '%moto%' THEN 'moto' WHEN p.deluxe_approved THEN 'private' ELSE 'car' END, 'lat', l.latitude, 'lng', l.longitude, 'heading', l.heading, 'old', round(extract(epoch FROM now() - l.updated_at) / 60),
        'state', CASE WHEN r.id IS NOT NULL THEN r.status WHEN courier_busy(p.id) THEN 'errand' ELSE 'free' END, 'rating', p.rating)), '[]')
      FROM profiles p JOIN user_locations l ON l.user_id = p.id LEFT JOIN LATERAL (SELECT id, status FROM ride_requests q WHERE q.driver_id = p.id AND q.status IN ('accepted', 'arrived', 'in_progress') ORDER BY created_at DESC LIMIT 1) r ON true
      WHERE p.role = 'driver' AND (p.is_online OR r.id IS NOT NULL) AND l.latitude IS NOT NULL AND l.updated_at > now() - interval '12 hours'),
    'trips', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'service', coalesce(r.service_type, 'standard'), 'status', r.status, 'from', district(r.pickup_lat, r.pickup_lng, r.pickup), 'to', district(r.destination_lat, r.destination_lng, r.destination), 'a', jsonb_build_array(r.pickup_lat, r.pickup_lng), 'b', jsonb_build_array(r.destination_lat, r.destination_lng), 'driver', r.driver_id, 'fare', r.fare + coalesce(r.promo_amount, 0), 'min', round(extract(epoch FROM now() - r.created_at) / 60)) ORDER BY r.created_at DESC), '[]')
      FROM (SELECT * FROM ride_requests WHERE status IN ('searching', 'accepted', 'arrived', 'in_progress') AND pickup_lat IS NOT NULL AND (scheduled_time IS NULL OR scheduled_time < now() + interval '1 hour') ORDER BY created_at DESC LIMIT 300) r),
    'shops', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', v.name, 'category', v.category, 'lat', v.lat, 'lng', v.lng, 'open', v.is_open)), '[]') FROM vendors v WHERE v.status = 'active' AND v.lat IS NOT NULL),
    'buses', (SELECT coalesce(jsonb_agg(jsonb_build_object('name', l.name, 'lat', u.lat, 'lng', u.lng, 'seats', u.seats)), '[]') FROM bus_runs u JOIN bus_lines l ON l.id = u.line_id WHERE u.ended_at IS NULL AND u.lat IS NOT NULL),
    'sos', (SELECT count(*) FROM sos_alerts s WHERE s.status NOT IN ('resolved', 'closed', 'cancelled')),
    'errands', (SELECT count(*) FROM errands WHERE status NOT IN ('delivered', 'cancelled')), 'complaints', (SELECT count(*) FROM complaints WHERE status = 'open'),
    'today', (SELECT jsonb_build_object('asked', count(*), 'done', count(*) FILTER (WHERE status = 'completed'), 'lost', count(*) FILTER (WHERE status IN ('cancelled', 'expired')), 'fare', coalesce(sum(fare + coalesce(promo_amount, 0)) FILTER (WHERE status = 'completed'), 0)) FROM ride_requests WHERE created_at >= date_trunc('day', now() AT TIME ZONE 'Africa/Douala') AT TIME ZONE 'Africa/Douala'));
END $$;
/* Where and when people ask, in squares of about one kilometre. A square with fewer than three requests is left out of the detail. */
CREATE OR REPLACE FUNCTION public.admin_heat(p_days int DEFAULT 30) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN (WITH x AS (
    SELECT round(r.pickup_lat::numeric, 2) AS la, round(r.pickup_lng::numeric, 2) AS ln, extract(isodow FROM r.created_at AT TIME ZONE 'Africa/Douala')::int AS dow, extract(hour FROM r.created_at AT TIME ZONE 'Africa/Douala')::int AS h, count(*) AS n, count(*) FILTER (WHERE r.status IN ('cancelled', 'expired') AND r.driver_id IS NULL) AS lost, count(*) FILTER (WHERE r.service_type = 'moto') AS moto, sum(count(*)) OVER (PARTITION BY round(r.pickup_lat::numeric, 2), round(r.pickup_lng::numeric, 2)) AS cell
      FROM ride_requests r WHERE r.pickup_lat IS NOT NULL AND r.created_at > now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 90)) GROUP BY 1, 2, 3, 4), z AS (SELECT DISTINCT la, ln, district(la::double precision, ln::double precision) AS name FROM x)
    SELECT coalesce(jsonb_agg(jsonb_build_array(x.la, x.ln, x.dow, x.h, x.n, x.lost, x.moto, z.name)), '[]') FROM x JOIN z USING (la, ln) WHERE x.cell >= 3);
END $$;
DO $$ DECLARE f text;
BEGIN
  REVOKE ALL ON FUNCTION public.district(double precision, double precision, text) FROM PUBLIC, anon, authenticated; GRANT EXECUTE ON FUNCTION public.district(double precision, double precision, text) TO service_role;
  FOREACH f IN ARRAY ARRAY['admin_cube(text,int)', 'admin_live()', 'admin_heat(int)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f); EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f);
  END LOOP;
END $$;
