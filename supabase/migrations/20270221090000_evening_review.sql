-- Evening review of 27 December 2026.

-- 1. A ride booked for a relative: the name, the phone and the note for the driver (a door code,
--    a floor) are kept apart while drivers are being looked for. Any driver nearby could read them.
CREATE TABLE IF NOT EXISTS public.ride_private (
  -- Written just before the ride itself: checked at the end of the transaction.
  ride_id uuid PRIMARY KEY REFERENCES public.ride_requests(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED, rider_name text, rider_phone text, pickup_note text);
ALTER TABLE public.ride_private ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ride_private FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.ride_private TO service_role;
CREATE OR REPLACE FUNCTION public.ride_private() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE p ride_private%ROWTYPE;
BEGIN
  IF NEW.driver_id IS NULL AND NEW.status IN ('searching', 'pending') THEN
    IF coalesce(NEW.rider_name, NEW.rider_phone, NEW.pickup_note) IS NOT NULL THEN
      INSERT INTO ride_private AS x (ride_id, rider_name, rider_phone, pickup_note) VALUES (NEW.id, NEW.rider_name, NEW.rider_phone, NEW.pickup_note)
      ON CONFLICT (ride_id) DO UPDATE SET rider_name = coalesce(EXCLUDED.rider_name, x.rider_name), rider_phone = coalesce(EXCLUDED.rider_phone, x.rider_phone), pickup_note = coalesce(EXCLUDED.pickup_note, x.pickup_note);
      NEW.rider_name := NULL; NEW.rider_phone := NULL; NEW.pickup_note := NULL;
    END IF;
  ELSIF TG_OP = 'UPDATE' AND (NEW.driver_id IS DISTINCT FROM OLD.driver_id OR NEW.status IS DISTINCT FROM OLD.status) THEN
    DELETE FROM ride_private WHERE ride_id = NEW.id RETURNING * INTO p;
    -- Given to the driver who accepted, and to nobody when the request is cancelled.
    IF p.ride_id IS NOT NULL AND NEW.driver_id IS NOT NULL THEN
      NEW.rider_name := coalesce(NEW.rider_name, p.rider_name); NEW.rider_phone := coalesce(NEW.rider_phone, p.rider_phone); NEW.pickup_note := coalesce(NEW.pickup_note, p.pickup_note);
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.ride_private() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_ride_private ON public.ride_requests;
CREATE TRIGGER zz_ride_private BEFORE INSERT OR UPDATE ON public.ride_requests FOR EACH ROW EXECUTE FUNCTION public.ride_private();
-- What is waiting today is put apart too.
UPDATE public.ride_requests SET pickup_note = pickup_note WHERE status = 'searching' AND driver_id IS NULL AND coalesce(rider_name, rider_phone, pickup_note) IS NOT NULL;

-- 2. By the hour, ended by the driver before the hour and without the passenger: only the minutes
--    used are counted, half an hour at least. Ended by the passenger: the whole hour, as agreed.
ALTER TABLE public.ride_courses ADD COLUMN IF NOT EXISTS early_min int;
CREATE OR REPLACE FUNCTION public.course_bill()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE c ride_courses; n int; last text; used int;
BEGIN
  SELECT * INTO c FROM ride_courses WHERE ride_id = NEW.id FOR UPDATE;
  IF c.ride_id IS NULL THEN RETURN NEW; END IF;
  n := course_minutes(c, coalesce(NEW.started_at, NEW.completed_at), NEW.completed_at, NEW.payment_status = 'paid');
  UPDATE ride_courses SET minutes = n, closed_at = coalesce(closed_at, NEW.completed_at) WHERE ride_id = NEW.id;
  IF NEW.payment_status <> 'paid' THEN
    NEW.fare := course_sum(c, n);
    used := greatest(30, ceil(extract(epoch FROM NEW.completed_at - coalesce(NEW.started_at, NEW.completed_at)) / 60)::int);
    IF c.closed_at IS NULL AND auth.uid() = NEW.driver_id AND used < c.base_min - 5 THEN
      NEW.fare := (floor(c.base_fare * used / c.base_min::numeric / course_step()) * course_step())::int;
      UPDATE ride_courses SET early_min = used WHERE ride_id = NEW.id;
    END IF;
  END IF;
  SELECT label INTO last FROM ride_stops WHERE ride_id = NEW.id ORDER BY (done_at IS NULL), done_at DESC, created_at LIMIT 1;
  NEW.destination := coalesce(last, NEW.destination);
  RETURN NEW;
END $function$;

-- The driver sees the next trip already promised to someone.
CREATE OR REPLACE FUNCTION public.course_state(p_ride uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r ride_requests; c ride_courses; n int; up timestamptz; paid boolean;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND auth.uid() IN (user_id, driver_id);
  IF r.id IS NULL OR r.booking_mode IS DISTINCT FROM 'hourly' THEN RETURN NULL; END IF;
  SELECT * INTO c FROM ride_courses WHERE ride_id = r.id; paid := r.payment_status = 'paid';
  IF c.ride_id IS NOT NULL THEN
    n := CASE WHEN r.status = 'completed' THEN c.minutes ELSE greatest(c.minutes, course_minutes(c, r.started_at, now(), paid)) END;
    up := r.started_at + make_interval(mins => c.base_min);
  END IF;
  RETURN jsonb_build_object('status', r.status, 'now', now(), 'started_at', r.started_at, 'hours', coalesce(r.approved_hours, 1), 'base_fare', coalesce(c.base_fare, r.fare), 'hour_rate', coalesce(c.hour_rate, r.hourly_rate, 0), 'step', course_step(),
    'minutes', coalesce(n, 0), 'until', up, 'total', CASE WHEN c.ride_id IS NULL OR r.status = 'completed' OR paid THEN r.fare ELSE course_sum(c, n) END,
    'going_on', coalesce(c.plan > 0 AND n = 0, false), 'last', c.cap_min IS NOT NULL OR paid OR coalesce(n >= 720 - c.base_min, false), 'driver_stops', c.cap_min IS NOT NULL, 'paid', paid, 'closed_at', c.closed_at,
    'next_at', CASE WHEN auth.uid() = r.driver_id THEN (SELECT min(o.scheduled_time) FROM ride_requests o WHERE o.driver_id = r.driver_id AND o.id <> r.id AND o.status = 'accepted' AND o.scheduled_time BETWEEN now() AND coalesce(up, now()) + interval '90 minutes') END,
    'wallet_short', r.payment_method ILIKE '%wallet%' AND NOT paid AND auth.uid() = r.user_id AND (SELECT wallet_balance FROM profiles WHERE id = r.user_id) < course_sum(c, n + 30),
    'stops', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'label', s.label, 'lat', s.lat, 'lng', s.lng, 'done', s.done_at IS NOT NULL) ORDER BY s.done_at NULLS LAST, s.created_at) FROM ride_stops s WHERE s.ride_id = r.id), '[]'::jsonb));
END $function$;

CREATE OR REPLACE FUNCTION public.course_sweep()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE x record; n int; up timestamptz; done int := 0; last boolean; t text; k int; half text;
BEGIN
  FOR x IN SELECT r.id, r.user_id, r.driver_id, r.started_at, r.fare, r.payment_status = 'paid' AS paid, c FROM ride_courses c JOIN ride_requests r ON r.id = c.ride_id WHERE r.status = 'in_progress' FOR UPDATE OF r SKIP LOCKED LOOP
    BEGIN
      IF (x.c).closed_at < now() - make_interval(mins => course_setting('close_min', 10)::int) THEN
        UPDATE ride_requests SET status = 'completed', completed_by = 'auto' WHERE id = x.id; done := done + 1; CONTINUE;
      END IF;
      IF (x.c).closed_at IS NOT NULL THEN CONTINUE; END IF;
      n := greatest((x.c).minutes, course_minutes(x.c, x.started_at, now(), x.paid)); up := x.started_at + make_interval(mins => (x.c).base_min);
      last := (x.c).cap_min IS NOT NULL OR x.paid OR n >= 720 - (x.c).base_min; half := round((x.c).hour_rate / 2.0) || ' FCFA'; t := course_sum(x.c, n) || ' FCFA';
      IF n > (x.c).minutes THEN
        UPDATE ride_courses SET minutes = n WHERE ride_id = x.id;
        IF x.fare IS DISTINCT FROM course_sum(x.c, n) THEN UPDATE ride_requests SET fare = course_sum(x.c, n) WHERE id = x.id; END IF;
      END IF;
      k := CASE WHEN now() >= up AND NOT last THEN 1 + n / 30 WHEN now() >= up - make_interval(mins => course_setting('warn_min', 10)::int) THEN 0 ELSE -1 END;
      IF k > (x.c).told THEN
        UPDATE ride_courses SET told = k WHERE ride_id = x.id; done := done + 1;
        IF k = 0 AND last THEN
          PERFORM course_tell(x.user_id, x.id, 'Your time ends soon', 'Votre temps se termine bientôt', 'Your driver stops at the time shown in the app.', 'Votre chauffeur s’arrête à l’heure affichée dans l’app.', false);
          PERFORM course_tell(x.driver_id, x.id, 'The time counted ends soon', 'Le temps compté se termine bientôt', 'Go to the last stop: nothing more is added.', 'Allez au dernier arrêt : rien de plus n’est ajouté.', true);
        ELSIF k = 0 THEN
          PERFORM course_tell(x.user_id, x.id, 'Your time ends soon', 'Votre temps se termine bientôt', 'After it, each minute is added: ' || half || ' for 30 minutes.', 'Ensuite, chaque minute est ajoutée : ' || half || ' pour 30 minutes.', false);
          PERFORM course_tell(x.driver_id, x.id, 'The time counted ends soon', 'Le temps compté se termine bientôt', CASE WHEN EXISTS (SELECT 1 FROM ride_requests o WHERE o.driver_id = x.driver_id AND o.id <> x.id AND o.status = 'accepted' AND o.scheduled_time BETWEEN now() AND up + interval '90 minutes') THEN 'You have another trip soon: tap I cannot continue.' ELSE 'After it, each minute is added. Cannot continue? Say it in the app.' END,
            CASE WHEN EXISTS (SELECT 1 FROM ride_requests o WHERE o.driver_id = x.driver_id AND o.id <> x.id AND o.status = 'accepted' AND o.scheduled_time BETWEEN now() AND up + interval '90 minutes') THEN 'Une autre course vous attend bientôt : touchez Je ne peux pas continuer.' ELSE 'Ensuite, chaque minute est ajoutée. Vous ne pouvez pas ? Dites-le dans l’app.' END, true);
        ELSIF k = 1 THEN
          PERFORM course_tell(x.user_id, x.id, 'The time booked is over', 'Le temps réservé est terminé', 'Each minute is now added. Follow the total in the app.', 'Chaque minute est maintenant ajoutée. Suivez le total dans l’app.', false);
          PERFORM course_tell(x.driver_id, x.id, 'The time booked is over', 'Le temps réservé est terminé', 'Each minute is now added. Follow the total in the app.', 'Chaque minute est maintenant ajoutée. Suivez le total dans l’app.', true);
        ELSE
          PERFORM course_tell(x.user_id, x.id, 'Total so far: ' || t, 'Total pour l’instant : ' || t, 'Each minute is added until the last stop.', 'Chaque minute est ajoutée jusqu’au dernier arrêt.', false);
          PERFORM course_tell(x.driver_id, x.id, 'Total so far: ' || t, 'Total pour l’instant : ' || t, 'Each minute is added until the last stop.', 'Chaque minute est ajoutée jusqu’au dernier arrêt.', true);
        END IF;
      END IF;
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'course %: %', x.id, SQLERRM; END;
  END LOOP;
  IF done > 0 THEN BEGIN PERFORM call_function('push-send'); EXCEPTION WHEN OTHERS THEN NULL; END; END IF;
  RETURN done;
END $function$;

-- 3. The receipt of a trip by the hour says the hour and the minutes, not "other charges".
CREATE OR REPLACE FUNCTION public.build_trip_receipt(p_ride uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  r ride_requests%ROWTYPE; q ride_quotes%ROWTYPE; sc service_config%ROWTYPE;
  dist numeric; dur numeric; est boolean := false; earn int; base_part int; dist_part int; time_part int; computed int; topup int := 0;
  crs ride_courses%ROWTYPE; svc text; pct numeric; pass boolean; busy int := 0; tax int := 0;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride;
  IF r.id IS NULL OR r.status <> 'completed' OR EXISTS (SELECT 1 FROM trip_receipts WHERE ride_id = p_ride) THEN RETURN; END IF;
  -- The fare of the trip: what the passenger paid and the discount we added.
  r.fare := coalesce(r.fare, 0) + r.promo_amount;
  SELECT amount, tax_withheld INTO earn, tax FROM driver_earnings WHERE ride_id = p_ride;
  IF earn IS NULL THEN RETURN; END IF;
  IF r.quote_id IS NOT NULL THEN SELECT * INTO q FROM ride_quotes WHERE id = r.quote_id; END IF;
  IF q.id IS NOT NULL THEN
    dist := q.distance_km; dur := q.duration_min;
  ELSIF r.pickup_lat IS NOT NULL AND r.destination_lat IS NOT NULL THEN
    SELECT distance_km, duration_min INTO dist, dur FROM trip_estimate(r.pickup_lat, r.pickup_lng, r.destination_lat, r.destination_lng);
    est := true;
  ELSE
    est := true;
  END IF;
  svc := CASE WHEN coalesce(r.service_type, '') LIKE 'private_driver%' THEN 'private_driver' ELSE coalesce(r.service_type, 'standard') END;
  SELECT * INTO sc FROM service_config WHERE service_type = svc;
  -- The prices of the day it was booked, not of the day it ended.
  IF r.price_rates IS NOT NULL THEN
    sc.base_fare := (r.price_rates ->> 'base')::int; sc.per_km_rate := (r.price_rates ->> 'km')::int;
    sc.per_minute_rate := (r.price_rates ->> 'min')::int; sc.min_fare := (r.price_rates ->> 'least')::int;
  END IF;
  base_part := coalesce(sc.base_fare, 0);
  dist_part := round(coalesce(sc.per_km_rate, 0) * coalesce(dist, 0));
  time_part := round(coalesce(sc.per_minute_rate, 0) * coalesce(dur, 0));
  computed := base_part + dist_part + time_part;
  SELECT * INTO crs FROM ride_courses WHERE ride_id = p_ride;
  IF crs.ride_id IS NOT NULL THEN
    -- By the hour: the time booked, then the minutes added.
    base_part := least(crs.base_fare, r.fare); time_part := greatest(0, r.fare - crs.base_fare); dist_part := 0; dist := NULL; computed := base_part + time_part; est := false;
    dur := coalesce(crs.early_min, crs.base_min + crs.minutes); sc.per_km_rate := 0; sc.per_minute_rate := round(crs.hour_rate / 60.0); sc.min_fare := 0;
  ELSIF dist IS NULL THEN
    -- Nothing to rebuild the fare from: show it as one line.
    base_part := 0; dist_part := 0; time_part := 0; computed := 0;
  ELSIF computed < coalesce(sc.min_fare, 0) THEN
    topup := sc.min_fare - computed;
  END IF;
  busy := CASE WHEN r.busy_pct > 0 THEN round(r.fare - r.fare / (1 + r.busy_pct / 100)) ELSE 0 END;
  pct := CASE WHEN coalesce(r.fare, 0) > 0 THEN round(100.0 * (r.fare - earn - tax) / r.fare, 2) ELSE 0 END;
  pass := EXISTS (SELECT 1 FROM driver_plans WHERE driver_id = r.driver_id AND started_at <= coalesce(r.completed_at, now()) AND expires_at > coalesce(r.completed_at, now()) - interval '1 minute');
  INSERT INTO trip_receipts (ride_id, receipt_no, driver_id, passenger_id, issued_at, service_type, payment_method, distance_km, duration_min,
                             base_fare, per_km_rate, per_minute_rate, min_fare, distance_amount, time_amount, minimum_topup, adjustment,
                             fare, commission_pct, commission, pass_applied, driver_earning, estimated, busy_pct, busy_amount, loyalty_tier, tax_withheld, promo_amount)
  VALUES (p_ride, 'MBX-' || to_char(coalesce(r.completed_at, now()), 'YYYY') || '-' || lpad(nextval('trip_receipt_seq')::text, 6, '0'),
          r.driver_id, r.user_id, coalesce(r.completed_at, now()), r.service_type, r.payment_method, round(dist, 2), round(dur, 1),
          base_part, coalesce(sc.per_km_rate, 0), coalesce(sc.per_minute_rate, 0), coalesce(sc.min_fare, 0), dist_part, time_part, topup,
          coalesce(r.fare, 0) - (computed + topup) - busy, coalesce(r.fare, 0), pct, coalesce(r.fare, 0) - earn - tax, pass, earn, est, r.busy_pct, busy,
          CASE WHEN NOT pass AND public.loyalty_points(r.driver_id, coalesce(r.completed_at, now())) > 0 THEN (SELECT tier FROM driver_loyalty WHERE driver_id = r.driver_id) END, tax, r.promo_amount)
  ON CONFLICT (ride_id) DO NOTHING;
END $function$;
