-- Driver plans: a practical choice between paying commission per trip and a
-- short pass that lowers it.
--   Pay as you go (default, free): the service's commission on every trip.
--   Day pass / Week pass: paid upfront from the MboaExpress Wallet; while it
--   runs, every trip is charged the pass commission (5 % by default) instead.
-- Passes start at once (or extend the running one), never renew by
-- themselves, and are available only to active drivers. The earnings trigger
-- applies the lower rate, so the driver sees the saving on every trip.
-- (The old basic/pro/fleet choice on driver_applications is no longer used;
-- fleets have the owner account.)

INSERT INTO public.app_settings (key, value)
VALUES ('driver_plans', '{"day_price": 2000, "week_price": 10000, "pass_commission": 5}'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.driver_plans (
  driver_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  plan text NOT NULL CHECK (plan IN ('day', 'week')),
  started_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  last_paid integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.driver_plans ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Own or admin plan" ON public.driver_plans;
CREATE POLICY "Own or admin plan" ON public.driver_plans FOR SELECT TO authenticated USING (driver_id = auth.uid() OR public.is_admin());

CREATE OR REPLACE FUNCTION public.driver_plan_setting(p_key text, p_default numeric)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT (value ->> p_key)::numeric FROM app_settings WHERE key = 'driver_plans'), p_default);
$$;
GRANT EXECUTE ON FUNCTION public.driver_plan_setting(text, numeric) TO authenticated;

-- Commission for one trip: the pass rate while a pass runs, else the service's.
CREATE OR REPLACE FUNCTION public.driver_commission_rate(p_driver uuid, p_service text, p_at timestamptz DEFAULT now())
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM driver_plans WHERE driver_id = p_driver AND started_at <= p_at AND expires_at > p_at)
      THEN least(driver_plan_setting('pass_commission', 5),
                 coalesce((SELECT commission_rate FROM service_config WHERE service_type = CASE WHEN p_service LIKE 'private_driver%' THEN 'private_driver' ELSE p_service END), 15))
    ELSE coalesce((SELECT commission_rate FROM service_config WHERE service_type = CASE WHEN p_service LIKE 'private_driver%' THEN 'private_driver' ELSE p_service END), 15)
  END;
$$;
REVOKE ALL ON FUNCTION public.driver_commission_rate(uuid, text, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_commission_rate(uuid, text, timestamptz) TO authenticated;

-- Earnings on completion now use that rate (same behaviour otherwise).
CREATE OR REPLACE FUNCTION public.record_driver_earning() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE rate numeric;
BEGIN
  IF NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed' AND NEW.driver_id IS NOT NULL THEN
    rate := driver_commission_rate(NEW.driver_id, NEW.service_type);
    INSERT INTO driver_earnings (driver_id, amount, payment_method, description, ride_id)
    VALUES (NEW.driver_id,
            round(coalesce(NEW.fare, 0) * (100 - coalesce(rate, 15)) / 100)::integer,
            NEW.payment_method,
            left(NEW.pickup || ' → ' || NEW.destination, 300),
            NEW.id)
    ON CONFLICT (ride_id) WHERE ride_id IS NOT NULL DO NOTHING;
    UPDATE profiles SET total_trips = total_trips + 1 WHERE id = NEW.driver_id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.buy_driver_plan(p_plan text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  me profiles;
  price integer;
  plen interval;
  cur driver_plans;
  new_start timestamptz;
  new_end timestamptz;
BEGIN
  SELECT * INTO me FROM profiles WHERE id = auth.uid() FOR UPDATE;
  IF NOT FOUND OR me.role NOT IN ('driver', 'owner') THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF me.provider_status NOT IN ('approved', 'active') THEN RAISE EXCEPTION 'NOT_ACTIVE'; END IF;
  IF p_plan = 'day' THEN price := driver_plan_setting('day_price', 2000); plen := interval '1 day';
  ELSIF p_plan = 'week' THEN price := driver_plan_setting('week_price', 10000); plen := interval '7 days';
  ELSE RAISE EXCEPTION 'INVALID_PLAN'; END IF;
  IF coalesce(me.wallet_balance, 0) < price THEN RAISE EXCEPTION 'INSUFFICIENT_WALLET_BALANCE'; END IF;

  SELECT * INTO cur FROM driver_plans WHERE driver_id = me.id FOR UPDATE;
  new_start := CASE WHEN cur.expires_at > now() THEN cur.started_at ELSE now() END;
  new_end := greatest(coalesce(cur.expires_at, now()), now()) + plen;

  UPDATE profiles SET wallet_balance = wallet_balance - price WHERE id = me.id;
  INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description)
  VALUES (me.id, 'debit', 'MboaExpress Wallet', price, 'completed', 'PLAN-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)),
          CASE WHEN p_plan = 'day' THEN 'Driver day pass' ELSE 'Driver week pass' END);
  INSERT INTO driver_plans (driver_id, plan, started_at, expires_at, last_paid, updated_at)
  VALUES (me.id, p_plan, new_start, new_end, price, now())
  ON CONFLICT (driver_id) DO UPDATE SET plan = EXCLUDED.plan, started_at = EXCLUDED.started_at, expires_at = EXCLUDED.expires_at,
    last_paid = EXCLUDED.last_paid, updated_at = now();
  RETURN jsonb_build_object('plan', p_plan, 'expires_at', new_end, 'paid', price);
END $$;
REVOKE ALL ON FUNCTION public.buy_driver_plan(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.buy_driver_plan(text) TO authenticated;

-- What helps a driver choose: prices, last 7 days of fares and commission,
-- and what each pass would have cost over the same trips.
CREATE OR REPLACE FUNCTION public.driver_plan_summary()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  me uuid := auth.uid();
  fares numeric; commission numeric; days int; trips int;
  pass_rate numeric := driver_plan_setting('pass_commission', 5);
  day_price numeric := driver_plan_setting('day_price', 2000);
  week_price numeric := driver_plan_setting('week_price', 10000);
  p driver_plans;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  SELECT coalesce(sum(r.fare), 0), coalesce(sum(r.fare - e.amount), 0), count(DISTINCT date_trunc('day', r.created_at)), count(*)
    INTO fares, commission, days, trips
  FROM ride_requests r JOIN driver_earnings e ON e.ride_id = r.id
  WHERE r.driver_id = me AND r.status = 'completed' AND r.created_at > now() - interval '7 days';
  SELECT * INTO p FROM driver_plans WHERE driver_id = me;
  RETURN jsonb_build_object(
    'day_price', day_price, 'week_price', week_price, 'pass_commission', pass_rate,
    'plan', CASE WHEN p.expires_at > now() THEN p.plan END,
    'expires_at', CASE WHEN p.expires_at > now() THEN p.expires_at END,
    'fares_7d', fares, 'commission_7d', commission, 'trips_7d', trips, 'days_driven_7d', days,
    'with_day_passes_7d', round(days * day_price + fares * pass_rate / 100),
    'with_week_pass_7d', round(week_price + fares * pass_rate / 100),
    'wallet_balance', (SELECT wallet_balance FROM profiles WHERE id = me));
END $$;
REVOKE ALL ON FUNCTION public.driver_plan_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_plan_summary() TO authenticated;
