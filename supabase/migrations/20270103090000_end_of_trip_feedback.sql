-- End of trip: the rating and the tip are offered on any page, once the trip
-- is over, and again later if the passenger was busy. One honest review per trip.

-- 1. One review per ride, only after the trip, always about its real driver.
DELETE FROM public.ride_reviews a USING public.ride_reviews b
WHERE a.ride_id = b.ride_id AND (a.created_at, a.id) > (b.created_at, b.id);
CREATE UNIQUE INDEX IF NOT EXISTS ride_reviews_one_per_ride ON public.ride_reviews (ride_id) WHERE ride_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.guard_ride_review() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NEW.ride_id IS NULL THEN RETURN NEW; END IF; -- errands go through save_errand_review()
  SELECT * INTO r FROM ride_requests WHERE id = NEW.ride_id AND user_id = auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF r.status <> 'completed' OR r.driver_id IS NULL THEN RAISE EXCEPTION 'TRIP_NOT_FINISHED'; END IF;
  IF coalesce(r.completed_at, r.created_at) < now() - interval '14 days' THEN RAISE EXCEPTION 'TOO_LATE: this trip can no longer be rated'; END IF;
  NEW.errand_id := NULL;
  NEW.driver_id := r.driver_id;
  NEW.reviewer_id := auth.uid();
  NEW.created_at := now();
  SELECT coalesce(nullif(split_part(full_name, ' ', 1), ''), 'Driver') INTO NEW.driver_name FROM profiles WHERE id = r.driver_id;
  SELECT coalesce(nullif(split_part(full_name, ' ', 1), ''), 'Passenger') INTO NEW.reviewer_name FROM profiles WHERE id = auth.uid();
  NEW.driver_name := coalesce(NEW.driver_name, 'Driver'); NEW.reviewer_name := coalesce(NEW.reviewer_name, 'Passenger');
  NEW.comment := left(nullif(btrim(coalesce(NEW.comment, '')), ''), 500);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_ride_review() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS guard_ride_review ON public.ride_reviews;
CREATE TRIGGER guard_ride_review BEFORE INSERT ON public.ride_reviews FOR EACH ROW EXECUTE FUNCTION public.guard_ride_review();

-- 2. What to propose as a tip: the usual amounts, or a share of the price for
--    long trips. Same limits as add_tip() and add_errand_tip().
CREATE OR REPLACE FUNCTION public.tip_options(p_ride uuid DEFAULT NULL, p_errand uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE base int; ended timestamptz; is_open boolean; cap int; given jsonb; amounts int[]; s jsonb := coalesce((SELECT value FROM app_settings WHERE key = 'tips'), '{}');
  span interval := make_interval(hours => tip_setting('window_hours', 24)::int);
BEGIN
  IF p_ride IS NOT NULL THEN
    SELECT coalesce(r.fare, 0), r.status = 'in_progress' OR (r.status = 'completed' AND coalesce(r.completed_at, r.created_at) > now() - span)
      INTO base, is_open FROM ride_requests r WHERE r.id = p_ride AND r.user_id = auth.uid() AND r.driver_id IS NOT NULL;
    SELECT jsonb_build_object('amount', amount, 'method', method) INTO given FROM ride_tips WHERE ride_id = p_ride AND passenger_id = auth.uid();
  ELSE
    SELECT coalesce(e.charged_amount, coalesce(e.goods_total, e.estimate) + e.delivery_fee + e.service_fee), e.status = 'delivering' OR (e.status = 'delivered' AND e.delivered_at > now() - span)
      INTO base, is_open FROM errands e WHERE e.id = p_errand AND e.customer_id = auth.uid() AND e.driver_id IS NOT NULL;
    SELECT jsonb_build_object('amount', amount, 'method', method) INTO given FROM errand_tips WHERE errand_id = p_errand AND customer_id = auth.uid();
  END IF;
  IF base IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  cap := least(tip_setting('max_amount', 10000), greatest(500, round(base * tip_setting('max_percent', 50) / 100)))::int;
  IF base >= 15000 THEN
    SELECT array_agg(DISTINCT v) INTO amounts FROM (SELECT (round(base * x::numeric / 100 / 100) * 100)::int AS v FROM jsonb_array_elements_text(coalesce(s -> 'percent_presets', '[5,10,15]')) x) q WHERE v BETWEEN 100 AND cap;
  ELSE
    SELECT array_agg(DISTINCT x::int) INTO amounts FROM jsonb_array_elements_text(coalesce(s -> 'presets', '[200,500,1000]')) x WHERE x::int BETWEEN 100 AND cap;
  END IF;
  RETURN jsonb_build_object('amounts', to_jsonb(coalesce(amounts[1:3], '{}'::int[])), 'min', 100, 'max', cap, 'open', coalesce(is_open, false), 'given', given);
END $$;

-- 3. The trip or errand of the last 24 hours still waiting for a rating.
--    Nothing while another trip is running: never in the way.
CREATE OR REPLACE FUNCTION public.pending_feedback() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN EXISTS (SELECT 1 FROM ride_requests WHERE user_id = auth.uid() AND status IN ('searching', 'accepted', 'arrived', 'in_progress') AND created_at > now() - interval '1 day') THEN NULL ELSE
    (SELECT f.item FROM (
      (SELECT r.completed_at AS at, jsonb_build_object('kind', 'ride', 'id', r.id, 'at', r.completed_at) AS item
       FROM ride_requests r WHERE r.user_id = auth.uid() AND r.status = 'completed' AND r.driver_id IS NOT NULL AND r.completed_at > now() - interval '24 hours'
         AND NOT EXISTS (SELECT 1 FROM ride_reviews v WHERE v.ride_id = r.id) ORDER BY r.completed_at DESC LIMIT 1)
      UNION ALL
      (SELECT e.delivered_at, jsonb_build_object('kind', 'errand', 'id', e.id, 'at', e.delivered_at, 'code', e.code, 'driver', (SELECT split_part(full_name, ' ', 1) FROM profiles WHERE id = e.driver_id))
       FROM errands e WHERE e.customer_id = auth.uid() AND e.status = 'delivered' AND e.driver_id IS NOT NULL AND e.delivered_at > now() - interval '24 hours'
         AND NOT EXISTS (SELECT 1 FROM ride_reviews v WHERE v.errand_id = e.id) ORDER BY e.delivered_at DESC LIMIT 1)) f
     ORDER BY f.at DESC LIMIT 1) END;
$$;
REVOKE ALL ON FUNCTION public.tip_options(uuid, uuid), public.pending_feedback() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tip_options(uuid, uuid), public.pending_feedback() TO authenticated;

-- 4. Notifications: the passenger at the end of the trip, the driver for a tip.
CREATE OR REPLACE FUNCTION public.end_of_trip_push() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE en boolean; nm text;
BEGIN
  IF NEW.status <> 'completed' OR OLD.status = 'completed' OR NEW.user_id IS NULL OR NEW.driver_id IS NULL THEN RETURN NULL; END IF;
  BEGIN
    SELECT lower(coalesce(language, 'fr')) LIKE 'en%' INTO en FROM profiles WHERE id = NEW.user_id;
    SELECT coalesce(nullif(split_part(full_name, ' ', 1), ''), CASE WHEN en THEN 'your driver' ELSE 'votre chauffeur' END) INTO nm FROM profiles WHERE id = NEW.driver_id;
    PERFORM push_notify(NEW.user_id, CASE WHEN en THEN 'You have arrived' ELSE 'Vous êtes arrivé' END,
      CASE WHEN en THEN 'Rate ' || nm || ', and add a tip if you wish.' ELSE 'Notez ' || nm || ', et laissez un pourboire si vous le souhaitez.' END, '/?open=home', 'trip-' || left(NEW.id::text, 8), 180);
    PERFORM call_function('push-send');
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'end of trip push: %', SQLERRM; END;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS end_of_trip_push ON public.ride_requests;
CREATE TRIGGER end_of_trip_push AFTER UPDATE OF status ON public.ride_requests FOR EACH ROW EXECUTE FUNCTION public.end_of_trip_push();

CREATE OR REPLACE FUNCTION public.tip_push() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE en boolean;
BEGIN
  BEGIN
    SELECT lower(coalesce(language, 'fr')) LIKE 'en%' INTO en FROM profiles WHERE id = NEW.driver_id;
    PERFORM push_notify(NEW.driver_id, CASE WHEN en THEN 'Tip: ' ELSE 'Pourboire : ' END || NEW.amount || ' FCFA',
      CASE WHEN NEW.method = 'wallet' THEN CASE WHEN en THEN 'It is in your wallet. All of it is yours.' ELSE 'Il est dans votre portefeuille, en totalité pour vous.' END
           ELSE CASE WHEN en THEN 'The customer gives it to you in cash. Confirm it once received.' ELSE 'Le client vous le donne en espèces. Confirmez-le une fois reçu.' END END, '/?open=tips', 'tip-' || left(NEW.id::text, 8), 180);
    PERFORM call_function('push-send');
  EXCEPTION WHEN OTHERS THEN RAISE WARNING 'tip push: %', SQLERRM; END;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS tip_push ON public.ride_tips;
CREATE TRIGGER tip_push AFTER INSERT ON public.ride_tips FOR EACH ROW EXECUTE FUNCTION public.tip_push();
DROP TRIGGER IF EXISTS tip_push ON public.errand_tips;
CREATE TRIGGER tip_push AFTER INSERT ON public.errand_tips FOR EACH ROW EXECUTE FUNCTION public.tip_push();
REVOKE ALL ON FUNCTION public.end_of_trip_push(), public.tip_push() FROM PUBLIC, anon, authenticated;
