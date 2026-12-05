-- Driver-side insights and complaint categories.
-- 1. driver_quality(): a live, explainable quality score for the signed-in
--    driver (rating, reliability, compliance, safety) with tips.
-- 2. Complaint categories drivers need: passenger, rating, account.

DO $$ DECLARE c text; BEGIN
  SELECT conname INTO c FROM pg_constraint
  WHERE conrelid = 'public.complaints'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%category%';
  IF c IS NOT NULL THEN EXECUTE format('ALTER TABLE public.complaints DROP CONSTRAINT %I', c); END IF;
END $$;
ALTER TABLE public.complaints ADD CONSTRAINT complaints_category_check
  CHECK (category IN ('general', 'driver', 'trip', 'payment', 'safety', 'vehicle', 'passenger', 'rating', 'account'));

CREATE OR REPLACE FUNCTION public.driver_quality()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  me uuid := auth.uid();
  avg_rating numeric; n_reviews int;
  n_completed int; driver_cancels int;
  verified boolean; valid_until date; training boolean;
  incidents int;
  s_rating numeric; s_reliability numeric; s_compliance numeric; s_safety numeric; total int; tier text;
  tips jsonb := '[]'::jsonb;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  SELECT avg(rating), count(*) INTO avg_rating, n_reviews
    FROM (SELECT rating FROM ride_reviews WHERE driver_id = me ORDER BY created_at DESC LIMIT 50) r;
  SELECT count(*) FILTER (WHERE status = 'completed'),
         count(*) FILTER (WHERE status = 'cancelled' AND coalesce(cancellation_reason, '') ILIKE 'driver%')
    INTO n_completed, driver_cancels
    FROM ride_requests WHERE driver_id = me AND created_at > now() - interval '30 days';
  SELECT c.status = 'approved' AND (c.valid_until IS NULL OR c.valid_until >= current_date), c.valid_until
    INTO verified, valid_until
    FROM verification_cases c WHERE c.driver_id = me ORDER BY c.created_at DESC LIMIT 1;
  SELECT coalesce(bool_or(t.completed), false) INTO training FROM safety_trainings t WHERE t.provider_id = me;
  SELECT count(*) INTO incidents FROM incident_reports
    WHERE provider_id = me AND risk_level IN ('high', 'critical') AND created_at > now() - interval '90 days';

  -- 40 rating (new drivers start at 4.5/5), 25 reliability, 20 compliance, 15 safety.
  s_rating := round(40 * coalesce(avg_rating, 4.5) / 5, 1);
  s_reliability := round(25 * CASE WHEN n_completed + driver_cancels = 0 THEN 0.9 ELSE n_completed::numeric / (n_completed + driver_cancels) END, 1);
  s_compliance := (CASE WHEN coalesce(verified, false) THEN 15 ELSE 0 END) + (CASE WHEN training THEN 5 ELSE 0 END);
  s_safety := greatest(0, 15 - 5 * incidents);
  total := least(100, round(s_rating + s_reliability + s_compliance + s_safety))::int;
  tier := CASE WHEN total >= 85 THEN 'trusted' WHEN total >= 70 THEN 'active' WHEN total >= 50 THEN 'verified' ELSE 'restricted' END;

  IF coalesce(avg_rating, 5) < 4.6 THEN tips := tips || to_jsonb('Ratings below 4.6: greet by name, confirm the route, keep the car clean and cool.'::text); END IF;
  IF driver_cancels > 0 THEN tips := tips || to_jsonb(format('%s trip%s cancelled by you this month: accept only trips you can reach.', driver_cancels, CASE WHEN driver_cancels > 1 THEN 's' ELSE '' END)); END IF;
  IF NOT coalesce(verified, false) THEN tips := tips || to_jsonb('Finish your verification: it is worth 15 points.'::text); END IF;
  IF valid_until IS NOT NULL AND valid_until < current_date + 30 THEN tips := tips || to_jsonb(format('Your certificate ends on %s: renew your documents before then.', to_char(valid_until, 'DD/MM/YYYY'))); END IF;
  IF NOT training THEN tips := tips || to_jsonb('Complete the road safety training (5 points).'::text); END IF;
  IF incidents > 0 THEN tips := tips || to_jsonb('Serious incidents lower the score for 90 days.'::text); END IF;
  IF jsonb_array_length(tips) = 0 THEN tips := to_jsonb(ARRAY['Great work. Keep the same standard to stay Trusted.']); END IF;

  RETURN jsonb_build_object(
    'score', total, 'tier', tier,
    'parts', jsonb_build_array(
      jsonb_build_object('key', 'rating', 'label', 'Passenger rating', 'points', s_rating, 'max', 40,
        'detail', CASE WHEN n_reviews = 0 THEN 'No reviews yet (counted as 4.5)' ELSE format('%s / 5 over %s review%s', round(avg_rating, 2), n_reviews, CASE WHEN n_reviews > 1 THEN 's' ELSE '' END) END),
      jsonb_build_object('key', 'reliability', 'label', 'Reliability', 'points', s_reliability, 'max', 25,
        'detail', format('%s completed, %s cancelled by you (30 days)', n_completed, driver_cancels)),
      jsonb_build_object('key', 'compliance', 'label', 'Documents & training', 'points', s_compliance, 'max', 20,
        'detail', concat_ws(' · ', CASE WHEN coalesce(verified, false) THEN 'verified' ELSE 'not verified' END, CASE WHEN training THEN 'training done' ELSE 'training missing' END)),
      jsonb_build_object('key', 'safety', 'label', 'Safety', 'points', s_safety, 'max', 15,
        'detail', CASE WHEN incidents = 0 THEN 'No serious incidents (90 days)' ELSE format('%s serious incident%s (90 days)', incidents, CASE WHEN incidents > 1 THEN 's' ELSE '' END) END)),
    'tips', tips);
END $$;
REVOKE ALL ON FUNCTION public.driver_quality() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_quality() TO authenticated;
