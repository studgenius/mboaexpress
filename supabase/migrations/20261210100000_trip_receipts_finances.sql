-- Trip receipts and driver finances (tax).
-- Every completed trip gets a numbered receipt that shows how the fare was
-- made (base + distance + time, minimum fare, other adjustments) and how the
-- driver's earning follows (commission, pass). Drivers get period statements
-- with a verification link they can give to the tax office (DGI).

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS tax_id text;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profiles_tax_id_check') THEN
    ALTER TABLE public.profiles ADD CONSTRAINT profiles_tax_id_check CHECK (tax_id IS NULL OR tax_id ~ '^[A-Za-z0-9-]{6,30}$');
  END IF;
END $$;

CREATE SEQUENCE IF NOT EXISTS public.trip_receipt_seq;

CREATE TABLE IF NOT EXISTS public.trip_receipts (
  ride_id uuid PRIMARY KEY REFERENCES public.ride_requests(id) ON DELETE CASCADE,
  receipt_no text NOT NULL UNIQUE,
  driver_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  passenger_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  issued_at timestamptz NOT NULL DEFAULT now(),
  country_code text NOT NULL DEFAULT 'CM',
  currency text NOT NULL DEFAULT 'XAF',
  service_type text,
  payment_method text,
  distance_km numeric(8,2),
  duration_min numeric(8,1),
  base_fare integer NOT NULL DEFAULT 0,
  per_km_rate numeric(10,2) NOT NULL DEFAULT 0,
  per_minute_rate numeric(10,2) NOT NULL DEFAULT 0,
  min_fare integer NOT NULL DEFAULT 0,
  distance_amount integer NOT NULL DEFAULT 0,
  time_amount integer NOT NULL DEFAULT 0,
  minimum_topup integer NOT NULL DEFAULT 0,     -- added when the trip was below the minimum fare
  adjustment integer NOT NULL DEFAULT 0,        -- promotions, shared seats, hourly bookings, rounding
  fare integer NOT NULL,
  commission_pct numeric(5,2) NOT NULL,
  commission integer NOT NULL,
  pass_applied boolean NOT NULL DEFAULT false,
  driver_earning integer NOT NULL,
  estimated boolean NOT NULL DEFAULT false      -- distance/time not recorded with the booking: worked out from the map
);
CREATE INDEX IF NOT EXISTS trip_receipts_driver_idx ON public.trip_receipts (driver_id, issued_at DESC);
ALTER TABLE public.trip_receipts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Own trip receipts" ON public.trip_receipts;
CREATE POLICY "Own trip receipts" ON public.trip_receipts FOR SELECT TO authenticated
  USING (driver_id = auth.uid() OR passenger_id = auth.uid() OR public.is_admin());

-- Builds (once) the receipt of a completed trip from its booking and prices.
CREATE OR REPLACE FUNCTION public.build_trip_receipt(p_ride uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  r ride_requests%ROWTYPE; q ride_quotes%ROWTYPE; sc service_config%ROWTYPE;
  dist numeric; dur numeric; est boolean := false; earn int; base_part int; dist_part int; time_part int; computed int; topup int := 0;
  svc text; pct numeric; pass boolean;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride;
  IF r.id IS NULL OR r.status <> 'completed' OR EXISTS (SELECT 1 FROM trip_receipts WHERE ride_id = p_ride) THEN RETURN; END IF;
  SELECT amount INTO earn FROM driver_earnings WHERE ride_id = p_ride;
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
  base_part := coalesce(sc.base_fare, 0);
  dist_part := round(coalesce(sc.per_km_rate, 0) * coalesce(dist, 0));
  time_part := round(coalesce(sc.per_minute_rate, 0) * coalesce(dur, 0));
  computed := base_part + dist_part + time_part;
  IF dist IS NULL THEN
    -- Nothing to rebuild the fare from: show it as one line.
    base_part := 0; dist_part := 0; time_part := 0; computed := 0;
  ELSIF computed < coalesce(sc.min_fare, 0) THEN
    topup := sc.min_fare - computed;
  END IF;
  pct := CASE WHEN coalesce(r.fare, 0) > 0 THEN round(100.0 * (r.fare - earn) / r.fare, 2) ELSE 0 END;
  pass := EXISTS (SELECT 1 FROM driver_plans WHERE driver_id = r.driver_id AND started_at <= coalesce(r.completed_at, now()) AND expires_at > coalesce(r.completed_at, now()) - interval '1 minute');
  INSERT INTO trip_receipts (ride_id, receipt_no, driver_id, passenger_id, issued_at, service_type, payment_method, distance_km, duration_min,
                             base_fare, per_km_rate, per_minute_rate, min_fare, distance_amount, time_amount, minimum_topup, adjustment,
                             fare, commission_pct, commission, pass_applied, driver_earning, estimated)
  VALUES (p_ride, 'MBX-' || to_char(coalesce(r.completed_at, now()), 'YYYY') || '-' || lpad(nextval('trip_receipt_seq')::text, 6, '0'),
          r.driver_id, r.user_id, coalesce(r.completed_at, now()), r.service_type, r.payment_method, round(dist, 2), round(dur, 1),
          base_part, coalesce(sc.per_km_rate, 0), coalesce(sc.per_minute_rate, 0), coalesce(sc.min_fare, 0), dist_part, time_part, topup,
          coalesce(r.fare, 0) - (computed + topup), coalesce(r.fare, 0), pct, coalesce(r.fare, 0) - earn, pass, earn, est)
  ON CONFLICT (ride_id) DO NOTHING;
END $$;
REVOKE ALL ON FUNCTION public.build_trip_receipt(uuid) FROM PUBLIC, anon, authenticated;

-- On every new earning (the trip has just been completed).
CREATE OR REPLACE FUNCTION public.trip_receipt_trigger() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.ride_id IS NOT NULL THEN PERFORM public.build_trip_receipt(NEW.ride_id); END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trip_receipt ON public.driver_earnings;
CREATE TRIGGER trip_receipt AFTER INSERT ON public.driver_earnings FOR EACH ROW EXECUTE FUNCTION public.trip_receipt_trigger();

-- Receipts for trips already completed.
DO $$ DECLARE x uuid; BEGIN
  FOR x IN SELECT r.id FROM ride_requests r JOIN driver_earnings e ON e.ride_id = r.id WHERE r.status = 'completed' ORDER BY coalesce(r.completed_at, r.created_at)
  LOOP PERFORM public.build_trip_receipt(x); END LOOP;
END $$;

-- Driver finances for a period: totals, months, payment methods.
CREATE OR REPLACE FUNCTION public.driver_finances(p_from date, p_to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid := auth.uid(); f date := least(p_from, p_to); t date := greatest(p_from, p_to);
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF t - f > 731 THEN RAISE EXCEPTION 'PERIOD_TOO_LONG'; END IF;
  RETURN (
    WITH rc AS (SELECT * FROM trip_receipts WHERE driver_id = me AND issued_at >= f AND issued_at < t + 1),
         tp AS (SELECT * FROM ride_tips WHERE driver_id = me AND created_at >= f AND created_at < t + 1 AND status <> 'pledged'),
         ps AS (SELECT * FROM wallet_transactions WHERE user_id = me AND created_at >= f AND created_at < t + 1 AND status = 'completed' AND reference LIKE 'PLAN-%')
    SELECT jsonb_build_object(
      'from', f, 'to', t,
      'trips', (SELECT count(*) FROM rc),
      'gross_fares', (SELECT coalesce(sum(fare), 0) FROM rc),
      'commission', (SELECT coalesce(sum(commission), 0) FROM rc),
      'net_earnings', (SELECT coalesce(sum(driver_earning), 0) FROM rc),
      'tips', (SELECT coalesce(sum(amount), 0) FROM tp),
      'passes', (SELECT coalesce(sum(amount), 0) FROM ps),
      'cash_fares', (SELECT coalesce(sum(fare), 0) FROM rc WHERE coalesce(payment_method, 'Cash') ILIKE 'cash%'),
      'digital_fares', (SELECT coalesce(sum(fare), 0) FROM rc WHERE coalesce(payment_method, 'Cash') NOT ILIKE 'cash%'),
      'distance_km', (SELECT coalesce(round(sum(distance_km), 1), 0) FROM rc),
      'paid_out', (SELECT coalesce(sum(amount), 0) FROM driver_payouts WHERE driver_id = me AND status = 'paid' AND processed_at >= f AND processed_at < t + 1),
      'tax_withheld', 0,
      'monthly', (SELECT coalesce(jsonb_agg(jsonb_build_object('month', m, 'trips', n, 'gross', g, 'commission', c, 'net', ne) ORDER BY m), '[]'::jsonb) FROM (
                    SELECT to_char(issued_at, 'YYYY-MM') m, count(*) n, sum(fare) g, sum(commission) c, sum(driver_earning) ne FROM rc GROUP BY 1) x),
      'by_method', (SELECT coalesce(jsonb_object_agg(pm, g), '{}'::jsonb) FROM (SELECT coalesce(payment_method, 'Cash') pm, sum(fare) g FROM rc GROUP BY 1) x),
      'driver', (SELECT jsonb_build_object('name', full_name, 'phone', phone, 'tax_id', tax_id) FROM profiles WHERE id = me)
    ));
END $$;
REVOKE ALL ON FUNCTION public.driver_finances(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_finances(date, date) TO authenticated;

-- Statements: a frozen copy of the figures with a code anyone can verify.
CREATE TABLE IF NOT EXISTS public.tax_statements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  period_from date NOT NULL,
  period_to date NOT NULL,
  figures jsonb NOT NULL,
  verify_code text NOT NULL UNIQUE DEFAULT upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)),
  token text NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.tax_statements ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Own tax statements" ON public.tax_statements;
CREATE POLICY "Own tax statements" ON public.tax_statements FOR SELECT TO authenticated USING (driver_id = auth.uid() OR public.is_admin());

CREATE OR REPLACE FUNCTION public.create_tax_statement(p_from date, p_to date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE fig jsonb; s tax_statements%ROWTYPE;
BEGIN
  fig := public.driver_finances(p_from, p_to);
  IF NOT EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role IN ('driver', 'owner')) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  INSERT INTO tax_statements (driver_id, period_from, period_to, figures)
  VALUES (auth.uid(), least(p_from, p_to), greatest(p_from, p_to), fig - 'monthly' - 'by_method' || jsonb_build_object('monthly', fig -> 'monthly'))
  RETURNING * INTO s;
  RETURN jsonb_build_object('id', s.id, 'verify_code', s.verify_code, 'token', s.token, 'created_at', s.created_at);
END $$;
REVOKE ALL ON FUNCTION public.create_tax_statement(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_tax_statement(date, date) TO authenticated;

-- The verification page (no sign-in): the frozen figures for a code or link.
CREATE OR REPLACE FUNCTION public.verify_tax_statement(p_token text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('verify_code', s.verify_code, 'issued_at', s.created_at, 'from', s.period_from, 'to', s.period_to, 'figures', s.figures)
  FROM tax_statements s
  WHERE (length(coalesce(p_token, '')) >= 32 AND s.token = p_token) OR (length(coalesce(p_token, '')) = 12 AND s.verify_code = upper(p_token));
$$;
REVOKE ALL ON FUNCTION public.verify_tax_statement(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.verify_tax_statement(text) TO anon, authenticated;
