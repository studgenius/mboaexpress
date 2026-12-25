-- Discount codes that really lower the price, and districts closed to motos.
-- Safe to run twice.

-- ---------------------------------------------------------------------------
-- 1. Discount codes. ride_requests.fare is what the passenger pays;
--    promo_amount is what MboaExpress adds. The driver is paid on both.
-- ---------------------------------------------------------------------------
ALTER TABLE promotions ADD COLUMN IF NOT EXISTS first_trip_only boolean NOT NULL DEFAULT false;
ALTER TABLE ride_quotes ADD COLUMN IF NOT EXISTS promo_id uuid REFERENCES promotions(id) ON DELETE SET NULL;
ALTER TABLE ride_quotes ADD COLUMN IF NOT EXISTS promo_amount integer NOT NULL DEFAULT 0;
ALTER TABLE ride_requests ADD COLUMN IF NOT EXISTS promo_amount integer NOT NULL DEFAULT 0;
ALTER TABLE trip_receipts ADD COLUMN IF NOT EXISTS promo_amount integer NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS promotion_uses (
  ride_id uuid PRIMARY KEY REFERENCES ride_requests(id) ON DELETE CASCADE,
  promotion_id uuid NOT NULL REFERENCES promotions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  amount integer NOT NULL CHECK (amount > 0),
  state text NOT NULL DEFAULT 'held' CHECK (state IN ('held', 'used', 'released')),
  driver_credited_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS promotion_uses_once ON promotion_uses (promotion_id, user_id) WHERE state <> 'released';
CREATE INDEX IF NOT EXISTS promotion_uses_user ON promotion_uses (user_id);
ALTER TABLE promotion_uses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON promotion_uses FROM anon, authenticated;
GRANT SELECT ON promotion_uses TO authenticated;
DROP POLICY IF EXISTS promotion_uses_read ON promotion_uses;
CREATE POLICY promotion_uses_read ON promotion_uses FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin());

CREATE OR REPLACE FUNCTION public.share_a_device(a uuid, b uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT EXISTS (SELECT 1 FROM user_devices x JOIN user_devices y ON y.device_hash = x.device_hash WHERE x.user_id = a AND y.user_id = b);
$f$;
REVOKE ALL ON FUNCTION public.share_a_device(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- The discount for this person and this fare, or the reason why not.
CREATE OR REPLACE FUNCTION public.promo_discount(p_promo uuid, p_user uuid, p_service text, p_fare integer)
RETURNS integer LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE p promotions%ROWTYPE; d integer;
BEGIN
  SELECT * INTO p FROM promotions WHERE id = p_promo;
  IF p.id IS NULL OR NOT p.is_active OR p.valid_from > now() OR (p.valid_until IS NOT NULL AND p.valid_until < now()) THEN RAISE EXCEPTION 'PROMO_UNKNOWN: this code is not valid'; END IF;
  IF p_service NOT IN ('moto', 'standard', 'coride', 'private_driver') OR (p.service_type IS NOT NULL AND p.service_type <> p_service) THEN RAISE EXCEPTION 'PROMO_SERVICE: this code is for another service'; END IF;
  IF EXISTS (SELECT 1 FROM promotion_uses u WHERE u.promotion_id = p.id AND u.user_id = p_user AND u.state <> 'released')
     OR EXISTS (SELECT 1 FROM promotion_uses u WHERE u.promotion_id = p.id AND u.state <> 'released' AND u.user_id <> p_user AND share_a_device(u.user_id, p_user)) THEN RAISE EXCEPTION 'PROMO_USED: you already used this code'; END IF;
  IF p.first_trip_only AND EXISTS (SELECT 1 FROM ride_requests r WHERE r.user_id = p_user AND r.status = 'completed') THEN RAISE EXCEPTION 'PROMO_FIRST: this code is for a first trip'; END IF;
  IF p.redemptions_count >= p.max_redemptions THEN RAISE EXCEPTION 'PROMO_FULL: this code has been used up'; END IF;
  d := CASE WHEN p.discount_type = 'fixed' THEN p.discount_value ELSE floor(p_fare * least(p.discount_value, 90) / 100.0 / 50) * 50 END;
  -- The passenger always pays at least 100 FCFA.
  d := least(d, p_fare - 100);
  IF d <= 0 THEN RAISE EXCEPTION 'PROMO_SMALL: this trip is too cheap for the code'; END IF;
  RETURN d;
END $f$;
REVOKE ALL ON FUNCTION public.promo_discount(uuid, uuid, text, integer) FROM PUBLIC, anon, authenticated;

-- Puts a code on a price already shown (or takes it off when the code is empty).
CREATE OR REPLACE FUNCTION public.apply_promo(p_quote uuid, p_code text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE q ride_quotes%ROWTYPE; p promotions%ROWTYPE; d integer;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO q FROM ride_quotes WHERE id = p_quote AND user_id = auth.uid() AND used_at IS NULL FOR UPDATE;
  IF q.id IS NULL THEN RAISE EXCEPTION 'QUOTE_NOT_FOUND'; END IF;
  UPDATE ride_quotes SET promo_id = NULL, promo_amount = 0 WHERE id = q.id;
  IF coalesce(btrim(p_code), '') = '' THEN RETURN jsonb_build_object('discount', 0, 'total', q.total); END IF;
  SELECT * INTO p FROM promotions WHERE code = upper(btrim(p_code));
  d := promo_discount(p.id, auth.uid(), q.service_type, q.total);
  UPDATE ride_quotes SET promo_id = p.id, promo_amount = d WHERE id = q.id;
  RETURN jsonb_build_object('discount', d, 'total', q.total - d, 'code', p.code);
END $f$;
REVOKE ALL ON FUNCTION public.apply_promo(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apply_promo(uuid, text) TO authenticated;

-- A cancelled trip gives the code back. After a cash trip, MboaExpress pays the
-- driver the part the passenger did not hand over (other trips: settle_driver_trip).
CREATE OR REPLACE FUNCTION public.promo_on_ride()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE pid uuid;
BEGIN
  IF NEW.promo_amount <= 0 THEN RETURN NULL; END IF;
  IF NEW.status IN ('cancelled', 'expired') THEN
    UPDATE promotion_uses SET state = 'released' WHERE ride_id = NEW.id AND state = 'held' RETURNING promotion_id INTO pid;
    IF pid IS NOT NULL THEN UPDATE promotions SET redemptions_count = greatest(0, redemptions_count - 1) WHERE id = pid; END IF;
  ELSIF NEW.status = 'completed' THEN
    UPDATE promotion_uses SET state = 'used' WHERE ride_id = NEW.id AND state = 'held';
    IF NEW.driver_id IS NOT NULL AND coalesce(NEW.payment_method, 'Cash') ILIKE 'cash%' THEN
      UPDATE promotion_uses SET driver_credited_at = now() WHERE ride_id = NEW.id AND driver_credited_at IS NULL;
      IF FOUND THEN
        UPDATE profiles SET wallet_balance = coalesce(wallet_balance, 0) + NEW.promo_amount WHERE id = NEW.driver_id;
        INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description, ride_id)
        VALUES (NEW.driver_id, 'credit', 'Discount', NEW.promo_amount, 'completed', 'PRM-' || upper(substr(replace(NEW.id::text, '-', ''), 1, 12)), 'Passenger discount, paid to you by MboaExpress', NEW.id);
        PERFORM collect_driver_tax(NEW.driver_id);
      END IF;
    END IF;
  END IF;
  RETURN NULL;
END $f$;
REVOKE ALL ON FUNCTION public.promo_on_ride() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zy_promo_on_ride ON ride_requests;
CREATE TRIGGER zy_promo_on_ride AFTER UPDATE OF status, payment_method ON ride_requests FOR EACH ROW EXECUTE FUNCTION public.promo_on_ride();

CREATE OR REPLACE FUNCTION public.book_ride_from_quote(p_quote_id uuid, p_pickup text, p_destination text, p_payment_method text, p_passenger_count integer DEFAULT 1, p_scheduled_time timestamp with time zone DEFAULT NULL::timestamp with time zone, p_pickup_landmark text DEFAULT NULL::text, p_pickup_note text DEFAULT NULL::text, p_cash_change_for integer DEFAULT NULL::integer, p_driver_service_option text DEFAULT NULL::text, p_private_driver_scope text DEFAULT NULL::text, p_moto_pro boolean DEFAULT false)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
    DECLARE
      v_user uuid := auth.uid();
      v_quote ride_quotes%ROWTYPE;
      v_ride uuid;
      v_wallet boolean := p_payment_method ILIKE '%wallet%';
      v_cash boolean := p_payment_method ILIKE '%cash%';
      v_off integer := 0;
    BEGIN
      IF v_user IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
      IF coalesce(trim(p_pickup), '') = '' OR coalesce(trim(p_destination), '') = '' THEN
        RAISE EXCEPTION 'MISSING_ADDRESS';
      END IF;

      SELECT * INTO v_quote FROM ride_quotes
      WHERE id = p_quote_id AND user_id = v_user FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'QUOTE_NOT_FOUND'; END IF;
      IF v_quote.used_at IS NOT NULL THEN RAISE EXCEPTION 'QUOTE_ALREADY_USED'; END IF;
      IF v_quote.expires_at < now() THEN RAISE EXCEPTION 'QUOTE_EXPIRED'; END IF;
      IF v_quote.for_time IS NOT NULL AND (p_scheduled_time IS NULL OR abs(extract(epoch FROM p_scheduled_time - v_quote.for_time)) > 300) THEN RAISE EXCEPTION 'QUOTE_EXPIRED: the price was for another time'; END IF;
      IF coalesce(p_passenger_count, 1) > v_quote.capacity THEN RAISE EXCEPTION 'TOO_MANY_PASSENGERS'; END IF;

      IF v_quote.promo_id IS NOT NULL THEN
        -- Checked again, one booking at a time for each code.
        PERFORM 1 FROM promotions WHERE id = v_quote.promo_id FOR UPDATE;
        v_off := least(v_quote.promo_amount, promo_discount(v_quote.promo_id, v_user, v_quote.service_type, v_quote.total));
      END IF;

      INSERT INTO ride_requests (
        pickup, destination, vehicle_type, payment_method, fare, status, user_id,
        service_type, payment_status, booking_mode, passenger_count, scheduled_time,
        pickup_landmark, pickup_note, cash_change_for, driver_service_option,
        private_driver_scope, moto_pro, quote_id, promo_amount
      ) VALUES (
        trim(p_pickup), trim(p_destination), v_quote.service_type, p_payment_method,
        v_quote.total - v_off, 'searching', v_user, v_quote.service_type,
        CASE WHEN v_cash THEN 'pay_on_arrival' ELSE 'pending' END, 'single',
        coalesce(p_passenger_count, 1), p_scheduled_time, p_pickup_landmark,
        p_pickup_note, CASE WHEN v_cash THEN p_cash_change_for END,
        p_driver_service_option, p_private_driver_scope, coalesce(p_moto_pro, false),
        v_quote.id, v_off
      ) RETURNING id INTO v_ride;
      IF v_off > 0 THEN
        INSERT INTO promotion_uses (ride_id, promotion_id, user_id, amount) VALUES (v_ride, v_quote.promo_id, v_user, v_off);
        UPDATE promotions SET redemptions_count = redemptions_count + 1 WHERE id = v_quote.promo_id;
      END IF;

      UPDATE ride_quotes SET used_at = now() WHERE id = v_quote.id;

      IF v_wallet THEN
        -- Raises INSUFFICIENT_WALLET_BALANCE and rolls everything back.
        PERFORM public.wallet_charge_ride(v_user, v_ride, v_quote.total - v_off,
          'Ride: ' || trim(p_pickup) || ' → ' || trim(p_destination));
      END IF;

      RETURN v_ride;
    END $function$;

CREATE OR REPLACE FUNCTION public.protect_ride_request()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE uid uuid := auth.uid(); free text[] := ARRAY['status', 'driver_id', 'driver_name', 'cancellation_reason', 'pickup_note', 'pickup_landmark', 'arrived_at', 'started_at', 'completed_at', 'completed_by', 'busy_pct'];
BEGIN
  IF NOT public.is_client_request() OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.user_id := uid;
    NEW.driver_id := NULL;
    NEW.status := 'searching';
    NEW.promo_amount := 0;
    IF NEW.payment_status IS DISTINCT FROM 'pay_on_arrival' THEN
      NEW.payment_status := 'pending';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.fare IS DISTINCT FROM OLD.fare
     OR NEW.payment_status IS DISTINCT FROM OLD.payment_status
     OR NEW.payment_method IS DISTINCT FROM OLD.payment_method
     OR NEW.hourly_rate IS DISTINCT FROM OLD.hourly_rate
     OR NEW.quote_id IS DISTINCT FROM OLD.quote_id THEN
    RAISE EXCEPTION 'PROTECTED_FIELD: fare and payment fields are set by the server'
      USING ERRCODE = '42501';
  END IF;

  -- A driver may only assign themselves to an open ride, or step off their own.
  IF NEW.driver_id IS DISTINCT FROM OLD.driver_id
     AND NOT (OLD.driver_id IS NULL AND NEW.driver_id = uid)
     AND NOT (OLD.driver_id = uid AND NEW.driver_id IS NULL) THEN
    RAISE EXCEPTION 'PROTECTED_FIELD: cannot assign another driver' USING ERRCODE = '42501';
  END IF;

  -- What was agreed stays agreed: the route, the vehicle, the time and the hours
  -- change only through their own functions. Just after booking, the app adds the
  -- exact points once.
  IF OLD.status = 'searching' AND OLD.driver_id IS NULL AND OLD.pickup_lat IS NULL THEN
    free := free || ARRAY['pickup_lat', 'pickup_lng', 'destination_lat', 'destination_lng', 'luggage_count'];
  END IF;
  IF (to_jsonb(NEW) - free) IS DISTINCT FROM (to_jsonb(OLD) - free) THEN
    RAISE EXCEPTION 'PROTECTED_FIELD: a booked trip cannot be changed this way' USING ERRCODE = '42501';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.user_id = uid AND NEW.driver_id IS DISTINCT FROM uid THEN
      -- The passenger may only cancel, and only before the trip starts.
      IF NEW.status <> 'cancelled' THEN RAISE EXCEPTION 'PROTECTED_FIELD: passengers can only cancel a ride' USING ERRCODE = '42501'; END IF;
      IF OLD.status NOT IN ('searching', 'pending', 'accepted', 'arrived') THEN RAISE EXCEPTION 'RIDE_NOT_CANCELLABLE: this trip has started or is over' USING ERRCODE = '42501'; END IF;
    ELSIF (OLD.status, NEW.status) NOT IN (('searching', 'accepted'), ('accepted', 'arrived'), ('in_progress', 'completed')) THEN
      RAISE EXCEPTION 'PROTECTED_FIELD: a trip only moves forward' USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.record_driver_earning()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE rate numeric; tax int; is_cash boolean := coalesce(NEW.payment_method, 'Cash') ILIKE 'cash%';
BEGIN
  IF NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed' AND NEW.driver_id IS NOT NULL THEN
    rate := driver_commission_rate(NEW.driver_id, NEW.service_type);
    tax := CASE WHEN (SELECT country_code FROM profiles WHERE id = NEW.driver_id) = home_country() ->> 'code' THEN driver_tax_on((coalesce(NEW.fare, 0) + NEW.promo_amount), NEW.service_type) ELSE 0 END;
    INSERT INTO driver_earnings (driver_id, amount, payment_method, description, ride_id, tax_withheld)
    VALUES (NEW.driver_id,
            round(coalesce((coalesce(NEW.fare, 0) + NEW.promo_amount), 0) * (100 - coalesce(rate, 15)) / 100)::integer - tax,
            NEW.payment_method,
            left(NEW.pickup || ' → ' || NEW.destination, 300),
            NEW.id, tax)
    ON CONFLICT (ride_id) WHERE ride_id IS NOT NULL DO NOTHING;
    IF FOUND AND tax > 0 THEN
      INSERT INTO driver_tax (ride_id, driver_id, month, fare, amount, cash)
      VALUES (NEW.id, NEW.driver_id, date_trunc('month', now() AT TIME ZONE 'Africa/Douala')::date, (coalesce(NEW.fare, 0) + NEW.promo_amount), tax, is_cash) ON CONFLICT DO NOTHING;
    END IF;
    UPDATE profiles SET total_trips = total_trips + 1 WHERE id = NEW.driver_id;
    IF is_cash THEN PERFORM collect_driver_tax(NEW.driver_id); END IF;
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.build_trip_receipt(p_ride uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  r ride_requests%ROWTYPE; q ride_quotes%ROWTYPE; sc service_config%ROWTYPE;
  dist numeric; dur numeric; est boolean := false; earn int; base_part int; dist_part int; time_part int; computed int; topup int := 0;
  svc text; pct numeric; pass boolean; busy int := 0; tax int := 0;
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
  IF dist IS NULL THEN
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

CREATE OR REPLACE FUNCTION public.driver_finances(p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE me uuid := auth.uid(); f date := least(p_from, p_to); t date := greatest(p_from, p_to);
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF t - f > 731 THEN RAISE EXCEPTION 'PERIOD_TOO_LONG'; END IF;
  RETURN (
    WITH rc AS (SELECT * FROM trip_receipts WHERE driver_id = me AND issued_at >= f AND issued_at < t + 1),
         tp AS (SELECT * FROM ride_tips WHERE driver_id = me AND created_at >= f AND created_at < t + 1 AND status <> 'pledged'),
         er AS (SELECT delivered_at, delivery_fee, driver_earning FROM errands WHERE driver_id = me AND status = 'delivered' AND delivered_at >= f AND delivered_at < t + 1
                UNION ALL
                SELECT delivered_at, delivery_fee, courier_earning FROM parcel_shipments WHERE courier_id = me AND status = 'delivered' AND delivered_at >= f AND delivered_at < t + 1),
         et AS (SELECT * FROM errand_tips WHERE driver_id = me AND created_at >= f AND created_at < t + 1 AND status <> 'pledged'),
         ps AS (SELECT * FROM wallet_transactions WHERE user_id = me AND created_at >= f AND created_at < t + 1 AND status = 'completed' AND reference LIKE 'PLAN-%'),
         mt AS (SELECT to_char(issued_at, 'YYYY-MM') m, count(*) n, sum(fare) g, sum(commission) c, sum(driver_earning) ne, sum(tax_withheld) tx FROM rc GROUP BY 1),
         me_ AS (SELECT to_char(delivered_at, 'YYYY-MM') m, count(*) n, sum(coalesce(driver_earning, 0)) ne FROM er GROUP BY 1)
    SELECT jsonb_build_object(
      'from', f, 'to', t,
      'trips', (SELECT count(*) FROM rc),
      'gross_fares', (SELECT coalesce(sum(fare), 0) FROM rc),
      'commission', (SELECT coalesce(sum(commission), 0) FROM rc),
      'net_earnings', (SELECT coalesce(sum(driver_earning), 0) FROM rc),
      'tips', (SELECT coalesce(sum(amount), 0) FROM tp),
      'errands', (SELECT count(*) FROM er),
      'errand_fees', (SELECT coalesce(sum(delivery_fee), 0) FROM er),
      'errand_commission', (SELECT coalesce(sum(delivery_fee - coalesce(driver_earning, 0)), 0) FROM er),
      'errand_earnings', (SELECT coalesce(sum(driver_earning), 0) FROM er),
      'errand_tips', (SELECT coalesce(sum(amount), 0) FROM et),
      'passes', (SELECT coalesce(sum(amount), 0) FROM ps),
      'discounts', (SELECT coalesce(sum(promo_amount), 0) FROM rc),
      'cash_fares', (SELECT coalesce(sum(fare - promo_amount), 0) FROM rc WHERE coalesce(payment_method, 'Cash') ILIKE 'cash%'),
      'digital_fares', (SELECT coalesce(sum(CASE WHEN coalesce(payment_method, 'Cash') ILIKE 'cash%' THEN promo_amount ELSE fare END), 0) FROM rc),
      'distance_km', (SELECT coalesce(round(sum(distance_km), 1), 0) FROM rc),
      'paid_out', (SELECT coalesce(sum(amount), 0) FROM driver_payouts WHERE driver_id = me AND status = 'paid' AND processed_at >= f AND processed_at < t + 1),
      'tax_withheld', (SELECT coalesce(sum(tax_withheld), 0) FROM rc),
      'taxed_fares', (SELECT coalesce(sum(fare) FILTER (WHERE tax_withheld > 0), 0) FROM rc),
      'other_ride_net', (SELECT coalesce(sum(driver_earning) FILTER (WHERE tax_withheld = 0), 0) FROM rc),
      'tax_rule', (SELECT value - 'not_for' FROM app_settings WHERE key = 'driver_tax'),
      'tax_months', (SELECT coalesce(jsonb_agg(jsonb_build_object('month', to_char(x.month, 'YYYY-MM'), 'fares', x.fr, 'tax', x.a, 'due', x.d, 'paid_on', m.paid_on, 'reference', m.reference, 'attestation', at.number) ORDER BY x.month), '[]'::jsonb)
                       FROM (SELECT month, sum(fare) fr, sum(amount) a, coalesce(sum(amount) FILTER (WHERE status = 'due'), 0) d FROM driver_tax WHERE driver_id = me AND created_at >= f AND created_at < t + 1 GROUP BY 1) x
                       LEFT JOIN tax_remittances m ON m.month = x.month LEFT JOIN tax_attestations at ON at.month = x.month AND at.driver_id = me),
      'monthly', (SELECT coalesce(jsonb_agg(jsonb_build_object('month', coalesce(mt.m, me_.m), 'trips', coalesce(mt.n, 0), 'gross', coalesce(mt.g, 0),
                    'commission', coalesce(mt.c, 0), 'net', coalesce(mt.ne, 0), 'tax', coalesce(mt.tx, 0), 'errands', coalesce(me_.n, 0), 'errand_net', coalesce(me_.ne, 0))
                    ORDER BY coalesce(mt.m, me_.m)), '[]'::jsonb)
                  FROM mt FULL OUTER JOIN me_ ON me_.m = mt.m),
      'by_method', (SELECT coalesce(jsonb_object_agg(pm, g), '{}'::jsonb) FROM (SELECT coalesce(payment_method, 'Cash') pm, sum(fare) g FROM rc GROUP BY 1) x),
      'driver', (SELECT jsonb_build_object('name', full_name, 'phone', phone, 'tax_id', tax_id) FROM profiles WHERE id = me)
    ));
END $function$;

CREATE OR REPLACE FUNCTION public.admin_analytics(p_days integer DEFAULT 30)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  d int := greatest(1, least(coalesce(p_days, 30), 365));
  t0 timestamptz := date_trunc('day', now()) - make_interval(days => d - 1);
  p0 timestamptz := t0 - make_interval(days => d);
  cur jsonb; prev jsonb;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;

  SELECT jsonb_build_object(
      'completed', count(*) FILTER (WHERE r.status = 'completed'),
      'cancelled', count(*) FILTER (WHERE r.status = 'cancelled'),
      'requests', count(*),
      'gross', coalesce(sum(r.fare + r.promo_amount) FILTER (WHERE r.status = 'completed'), 0),
      'commission', coalesce(sum(r.fare + r.promo_amount - coalesce(e.amount, r.fare + r.promo_amount) - coalesce(e.tax_withheld, 0)) FILTER (WHERE r.status = 'completed'), 0),
      'passengers', count(DISTINCT r.user_id),
      'drivers', count(DISTINCT r.driver_id) FILTER (WHERE r.status = 'completed'))
    INTO cur
    FROM ride_requests r LEFT JOIN driver_earnings e ON e.ride_id = r.id
    WHERE r.created_at >= t0;
  SELECT jsonb_build_object(
      'completed', count(*) FILTER (WHERE r.status = 'completed'),
      'cancelled', count(*) FILTER (WHERE r.status = 'cancelled'),
      'requests', count(*),
      'gross', coalesce(sum(r.fare + r.promo_amount) FILTER (WHERE r.status = 'completed'), 0),
      'commission', coalesce(sum(r.fare + r.promo_amount - coalesce(e.amount, r.fare + r.promo_amount) - coalesce(e.tax_withheld, 0)) FILTER (WHERE r.status = 'completed'), 0),
      'passengers', count(DISTINCT r.user_id),
      'drivers', count(DISTINCT r.driver_id) FILTER (WHERE r.status = 'completed'))
    INTO prev
    FROM ride_requests r LEFT JOIN driver_earnings e ON e.ride_id = r.id
    WHERE r.created_at >= p0 AND r.created_at < t0;

  RETURN jsonb_build_object(
    'days', d,
    'from', t0,
    'kpis', cur || jsonb_build_object(
      'new_users', (SELECT count(*) FROM profiles WHERE created_at >= t0),
      'tips', (SELECT coalesce(sum(amount), 0) FROM ride_tips WHERE created_at >= t0 AND status <> 'pledged'),
      'active_drivers_now', (SELECT count(*) FROM profiles WHERE role = 'driver' AND is_online AND provider_status IN ('approved', 'active')),
      'open_sos', (SELECT count(*) FROM sos_alerts WHERE status = 'active'),
      'open_complaints', (SELECT count(*) FROM complaints WHERE status IN ('open', 'investigating'))),
    'previous', prev || jsonb_build_object('new_users', (SELECT count(*) FROM profiles WHERE created_at >= p0 AND created_at < t0)),
    'daily', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('day', g.day::date, 'trips', coalesce(x.trips, 0), 'gross', coalesce(x.gross, 0),
               'commission', coalesce(x.commission, 0), 'cancelled', coalesce(x.cancelled, 0)) ORDER BY g.day), '[]'::jsonb)
      FROM generate_series(t0, date_trunc('day', now()), interval '1 day') AS g(day)
      LEFT JOIN (
        SELECT date_trunc('day', r.created_at) AS day,
               count(*) FILTER (WHERE r.status = 'completed') AS trips,
               sum(r.fare + r.promo_amount) FILTER (WHERE r.status = 'completed') AS gross,
               sum(r.fare + r.promo_amount - coalesce(e.amount, r.fare + r.promo_amount) - coalesce(e.tax_withheld, 0)) FILTER (WHERE r.status = 'completed') AS commission,
               count(*) FILTER (WHERE r.status = 'cancelled') AS cancelled
        FROM ride_requests r LEFT JOIN driver_earnings e ON e.ride_id = r.id
        WHERE r.created_at >= t0 GROUP BY 1) x ON x.day = g.day),
    'by_service', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('service', s.service_type, 'label', coalesce(sc.label, s.service_type), 'trips', s.trips, 'gross', s.gross) ORDER BY s.gross DESC), '[]'::jsonb)
      FROM (SELECT coalesce(service_type, 'standard') AS service_type, count(*) AS trips, sum(fare + promo_amount) AS gross
            FROM ride_requests WHERE status = 'completed' AND created_at >= t0 GROUP BY 1) s
      LEFT JOIN service_config sc ON sc.service_type = s.service_type),
    'by_hour', (
      SELECT jsonb_agg(coalesce(h.trips, 0) ORDER BY g.hour)
      FROM generate_series(0, 23) AS g(hour)
      LEFT JOIN (SELECT extract(hour FROM created_at AT TIME ZONE 'Africa/Douala')::int AS hour, count(*) AS trips
                 FROM ride_requests WHERE created_at >= t0 GROUP BY 1) h ON h.hour = g.hour),
    'by_payment', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('method', m.method, 'trips', m.trips, 'gross', m.gross) ORDER BY m.gross DESC), '[]'::jsonb)
      FROM (SELECT coalesce(nullif(payment_method, ''), 'Unknown') AS method, count(*) AS trips, sum(fare + promo_amount) AS gross
            FROM ride_requests WHERE status = 'completed' AND created_at >= t0 GROUP BY 1) m),
    'top_drivers', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.driver_id, 'name', p.full_name, 'trips', t.trips, 'gross', t.gross, 'rating', p.rating) ORDER BY t.gross DESC), '[]'::jsonb)
      FROM (SELECT driver_id, count(*) AS trips, sum(fare + promo_amount) AS gross FROM ride_requests
            WHERE status = 'completed' AND created_at >= t0 AND driver_id IS NOT NULL GROUP BY 1 ORDER BY 3 DESC LIMIT 5) t
      JOIN profiles p ON p.id = t.driver_id),
    'cancel_reasons', (
      SELECT coalesce(jsonb_agg(jsonb_build_object('reason', c.reason, 'count', c.n) ORDER BY c.n DESC), '[]'::jsonb)
      FROM (SELECT coalesce(nullif(split_part(cancellation_reason, ':', 1), ''), 'not given') AS reason, count(*) AS n
            FROM ride_requests WHERE status = 'cancelled' AND created_at >= t0 GROUP BY 1 ORDER BY 2 DESC LIMIT 5) c));
END $function$;

CREATE OR REPLACE FUNCTION public.admin_finance(p_days integer DEFAULT 30)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE d int := greatest(1, least(coalesce(p_days, 30), 730)); t0 timestamptz := now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 730)));
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN (
    WITH rc AS (SELECT * FROM trip_receipts WHERE issued_at >= t0),
         er AS (SELECT * FROM errands WHERE status = 'delivered' AND delivered_at >= t0),
         wt AS (SELECT * FROM wallet_transactions WHERE created_at >= t0 AND status = 'completed'),
         rt AS (SELECT * FROM ride_tips WHERE created_at >= t0 AND status <> 'pledged'),
         et AS (SELECT * FROM errand_tips WHERE created_at >= t0 AND status <> 'pledged'),
         inc AS (SELECT
           (SELECT coalesce(sum(commission), 0) FROM rc) AS trips,
           (SELECT coalesce(sum(delivery_fee - coalesce(driver_earning, 0) + service_fee), 0) FROM er) AS errands,
           (SELECT coalesce(sum(coalesce(commission, 0) - (delivery_fee - coalesce(driver_earning, 0)) - service_fee), 0) FROM er WHERE kind = 'vendor') AS shops,
           (SELECT coalesce(sum(amount), 0) FROM wt WHERE reference LIKE 'PLAN-%' AND direction = 'debit') AS passes,
           (SELECT coalesce(sum(amount), 0) FROM wt WHERE reference LIKE 'premium-%' AND direction = 'debit') AS deluxe)
    SELECT jsonb_build_object(
      'days', d,
      'income', (SELECT jsonb_build_object('trips', trips, 'errands', errands, 'shops', shops, 'passes', passes, 'deluxe', deluxe, 'total', trips + errands + shops + passes + deluxe) FROM inc),
      'flows', jsonb_build_object(
        'drivers', (SELECT coalesce(sum(driver_earning), 0) FROM rc),
        'couriers', (SELECT coalesce(sum(driver_earning), 0) FROM er),
        'shops', (SELECT coalesce(sum(vendor_amount), 0) FROM er WHERE kind = 'vendor'),
        'goods', (SELECT coalesce(sum(goods_total), 0) FROM er WHERE kind IN ('market', 'essentials')),
        'mboaexpress', (SELECT trips + errands + shops FROM inc)),
      'lines', jsonb_build_object(
        'rides', (SELECT coalesce(sum(fare), 0) FROM rc),
        'errands', (SELECT coalesce(sum(coalesce(charged_amount, goods_total + delivery_fee + service_fee, estimate)), 0) FROM er WHERE kind <> 'vendor'),
        'shop_orders', (SELECT coalesce(sum(coalesce(charged_amount, estimate + delivery_fee)), 0) FROM er WHERE kind = 'vendor'),
        'rides_count', (SELECT count(*) FROM rc), 'errands_count', (SELECT count(*) FROM er WHERE kind <> 'vendor'), 'shop_orders_count', (SELECT count(*) FROM er WHERE kind = 'vendor')),
      'payments', (SELECT coalesce(jsonb_object_agg(m, v), '{}'::jsonb) FROM (
                     SELECT m, sum(v) v FROM (
                       SELECT CASE WHEN payment_method ILIKE '%cash%' THEN 'Cash' WHEN payment_method ILIKE '%wallet%' THEN 'Wallet'
                                   WHEN payment_method ILIKE '%mtn%' OR payment_method ILIKE '%momo%' THEN 'MTN MoMo' WHEN payment_method ILIKE '%orange%' THEN 'Orange Money'
                                   WHEN payment_method ILIKE '%card%' OR payment_method ILIKE '%visa%' THEN 'Card' ELSE 'Other' END m, fare - promo_amount v FROM rc
                       UNION ALL
                       SELECT CASE WHEN payment_method = 'cash' THEN 'Cash' ELSE 'Wallet' END, coalesce(charged_amount, estimate + delivery_fee + service_fee) FROM er) x
                     GROUP BY m) y),
      'tips', jsonb_build_object(
        'rides_wallet', (SELECT coalesce(sum(amount), 0) FROM rt WHERE method = 'wallet'), 'rides_cash', (SELECT coalesce(sum(amount), 0) FROM rt WHERE method = 'cash'),
        'errands_wallet', (SELECT coalesce(sum(amount), 0) FROM et WHERE method = 'wallet'), 'errands_cash', (SELECT coalesce(sum(amount), 0) FROM et WHERE method = 'cash'),
        'count', (SELECT count(*) FROM rt) + (SELECT count(*) FROM et)),
      'costs', jsonb_build_object(
        'driver_payouts', (SELECT coalesce(sum(amount), 0) FROM driver_payouts WHERE status = 'paid' AND processed_at >= t0),
        'partner_payouts', (SELECT coalesce(sum(amount), 0) FROM vendor_payouts WHERE status = 'paid' AND processed_at >= t0),
        'refunds', (SELECT coalesce(sum(amount), 0) FROM wt WHERE direction = 'credit' AND (reference LIKE 'ERC-%' OR reference LIKE 'GFR-%' OR method = 'Refund')),
        'discounts', (SELECT coalesce(sum(greatest(-adjustment, 0) + promo_amount), 0) FROM rc)),
      'held', jsonb_build_object(
        'customer_wallets', (SELECT coalesce(sum(wallet_balance), 0) FROM profiles WHERE role IN ('customer', 'owner')),
        'driver_wallets', (SELECT coalesce(sum(wallet_balance), 0) FROM profiles WHERE role = 'driver'),
        'partner_balances', (SELECT coalesce(sum(balance), 0) FROM vendors),
        'gifts_waiting', (SELECT coalesce(sum(amount), 0) FROM wallet_gifts WHERE status = 'waiting_signup')),
      'topups', (SELECT coalesce(jsonb_object_agg(op, v), '{}'::jsonb) FROM (
                   SELECT CASE operator WHEN 'mtn' THEN 'MTN MoMo' WHEN 'orange' THEN 'Orange Money' ELSE 'Card' END op, sum(amount) v
                   FROM payment_attempts WHERE status = 'success' AND purpose IN ('wallet_topup', 'gift_topup') AND created_at >= t0 GROUP BY 1) z)
    ));
END $function$;

CREATE OR REPLACE FUNCTION public.summary_data(p_kind text, p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r ride_requests%ROWTYPE; e errands%ROWTYPE; d profiles%ROWTYPE; c profiles%ROWTYPE; loc user_locations%ROWTYPE;
  rc trip_receipts%ROWTYPE; live boolean; tip jsonb; shop text;
BEGIN
  IF p_kind = 'trip' THEN
    SELECT * INTO r FROM ride_requests WHERE id = p_id;
    IF r.id IS NULL THEN RETURN NULL; END IF;
    SELECT * INTO d FROM profiles WHERE id = r.driver_id;
    SELECT * INTO c FROM profiles WHERE id = r.user_id;
    SELECT * INTO rc FROM trip_receipts WHERE ride_id = r.id;
    live := r.status IN ('accepted', 'arrived', 'in_progress');
    IF live THEN SELECT * INTO loc FROM user_locations WHERE user_id = r.driver_id; END IF;
    SELECT jsonb_build_object('amount', amount, 'method', method, 'status', status) INTO tip FROM ride_tips WHERE ride_id = r.id AND status <> 'pledged';
    RETURN jsonb_build_object(
      'kind', 'trip', 'ref', coalesce(rc.receipt_no, upper(left(replace(r.id::text, '-', ''), 8))), 'status', r.status, 'live', live,
      'service', coalesce(r.service_type, 'ride'), 'vehicle_type', r.vehicle_type, 'booking_mode', r.booking_mode,
      'customer', split_part(coalesce(c.full_name, ''), ' ', 1),
      'pickup', r.pickup, 'destination', r.destination,
      'pickup_lat', r.pickup_lat, 'pickup_lng', r.pickup_lng, 'destination_lat', r.destination_lat, 'destination_lng', r.destination_lng,
      'scheduled_time', r.scheduled_time, 'created_at', r.created_at, 'arrived_at', r.arrived_at, 'started_at', r.started_at,
      'completed_at', r.completed_at, 'cancel_reason', r.cancellation_reason,
      'driver', CASE WHEN d.id IS NULL THEN NULL ELSE split_part(coalesce(d.full_name, ''), ' ', 1) END,
      'vehicle', CASE WHEN d.id IS NULL THEN NULL ELSE coalesce(d.deluxe_vehicle, d.vehicle_type) END,
      'plate', d.vehicle_plate,
      'fare', r.fare, 'payment_method', r.payment_method, 'payment_status', r.payment_status, 'tip', tip,
      'receipt', CASE WHEN rc.ride_id IS NULL THEN NULL ELSE jsonb_build_object(
        'receipt_no', rc.receipt_no, 'issued_at', rc.issued_at, 'distance_km', rc.distance_km, 'duration_min', rc.duration_min,
        'base_fare', rc.base_fare, 'distance_amount', rc.distance_amount, 'time_amount', rc.time_amount,
        'minimum_topup', rc.minimum_topup, 'adjustment', rc.adjustment, 'discount', rc.promo_amount, 'fare', rc.fare - rc.promo_amount, 'estimated', rc.estimated) END,
      'driver_lat', CASE WHEN live THEN loc.latitude END, 'driver_lng', CASE WHEN live THEN loc.longitude END,
      'position_at', CASE WHEN live THEN loc.updated_at END);
  ELSIF p_kind = 'errand' THEN
    SELECT * INTO e FROM errands WHERE id = p_id;
    IF e.id IS NULL THEN RETURN NULL; END IF;
    SELECT * INTO d FROM profiles WHERE id = e.driver_id;
    SELECT * INTO c FROM profiles WHERE id = e.customer_id;
    SELECT name INTO shop FROM vendors WHERE id = e.vendor_id;
    live := e.status NOT IN ('searching', 'delivered', 'cancelled');
    IF live THEN SELECT * INTO loc FROM user_locations WHERE user_id = e.driver_id; END IF;
    SELECT jsonb_build_object('amount', amount, 'method', method, 'status', status) INTO tip FROM errand_tips WHERE errand_id = e.id AND status <> 'pledged';
    RETURN jsonb_build_object(
      'kind', 'errand', 'ref', e.code, 'errand_kind', e.kind, 'status', e.status, 'live', live,
      'vendor_status', e.vendor_status, 'shop', shop, 'market', e.market_name,
      'customer', split_part(coalesce(c.full_name, ''), ' ', 1),
      'recipient', CASE WHEN e.for_someone_else THEN split_part(coalesce(e.recipient_name, ''), ' ', 1) END,
      'address', e.address, 'lat', e.lat, 'lng', e.lng, 'scheduled_for', e.scheduled_for,
      'created_at', e.created_at, 'accepted_at', e.accepted_at, 'approved_at', e.approved_at, 'picked_up_at', e.picked_up_at,
      'delivered_at', e.delivered_at, 'cancelled_at', e.cancelled_at, 'cancel_reason', e.cancel_reason,
      'driver', CASE WHEN d.id IS NULL THEN NULL ELSE split_part(coalesce(d.full_name, ''), ' ', 1) END,
      'vehicle', CASE WHEN d.id IS NULL THEN NULL ELSE d.vehicle_type END,
      'details', CASE WHEN e.kind = 'moving' THEN jsonb_build_object('volume_m3', e.details -> 'volume_m3', 'helpers', e.details -> 'helpers') END,
      'items', coalesce((SELECT jsonb_agg(jsonb_build_object('name', i.name, 'substitution', i.substitution, 'qty', i.qty, 'unit', i.unit, 'status', i.status,
                                                    'estimate', i.est_price, 'price', i.actual_price) ORDER BY i.position)
                         FROM errand_items i WHERE i.errand_id = e.id), '[]'::jsonb),
      'estimate', e.estimate, 'goods_total', e.goods_total, 'delivery_fee', e.delivery_fee, 'service_fee', e.service_fee,
      'charged', e.charged_amount, 'payment_method', e.payment_method, 'payment_status', e.payment_status, 'tip', tip,
      'events', coalesce((SELECT jsonb_agg(jsonb_build_object('at', ev.at, 'kind', ev.kind) ORDER BY ev.at)
                          FROM errand_events ev WHERE ev.errand_id = e.id), '[]'::jsonb),
      'driver_lat', CASE WHEN live THEN loc.latitude END, 'driver_lng', CASE WHEN live THEN loc.longitude END,
      'position_at', CASE WHEN live THEN loc.updated_at END);
  END IF;
  RETURN NULL;
END $function$;

CREATE OR REPLACE FUNCTION public.driver_plan_summary()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  me uuid := auth.uid();
  fares numeric; commission numeric; days int; trips int;
  pass_rate numeric := driver_plan_setting('pass_commission', 5);
  day_price numeric := driver_plan_setting('day_price', 2000);
  week_price numeric := driver_plan_setting('week_price', 10000);
  p driver_plans;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  SELECT coalesce(sum(r.fare + r.promo_amount), 0), coalesce(sum(r.fare + r.promo_amount - e.amount - e.tax_withheld), 0), count(DISTINCT date_trunc('day', r.created_at)), count(*)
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
END $function$;

CREATE OR REPLACE FUNCTION public.accept_ride(p_ride uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE r ride_requests%ROWTYPE; p profiles%ROWTYPE;
BEGIN
  SELECT * INTO p FROM profiles WHERE id = auth.uid();
  IF p.id IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF p.provider_status NOT IN ('approved', 'active') OR p.provider_status IS NULL THEN RAISE EXCEPTION 'NOT_APPROVED: your driver account must be approved first' USING ERRCODE = '42501'; END IF;
  IF p.role = 'driver' AND public.driver_papers_block(p.id) THEN RAISE EXCEPTION 'PAPERS: a transport paper is missing or out of date, open My file' USING ERRCODE = '42501'; END IF;
  SELECT * INTO r FROM ride_requests WHERE id = p_ride FOR UPDATE;
  IF r.id IS NULL OR r.status <> 'searching' OR r.driver_id IS NOT NULL THEN RAISE EXCEPTION 'TAKEN: another driver already took this ride, or it was cancelled'; END IF;
  IF public.waits_for_card(r.payment_method, r.payment_status) THEN RAISE EXCEPTION 'NOT_PAID: the card payment is not confirmed yet'; END IF;
  IF r.user_id = p.id THEN RAISE EXCEPTION 'OWN_RIDE: you cannot drive your own booking'; END IF;
  IF r.promo_amount > 0 AND share_a_device(r.user_id, p.id) THEN RAISE EXCEPTION 'OWN_RIDE: you cannot drive a discounted ride booked on your own phone'; END IF;
  IF NOT public.job_driver_ok('ride', r.id, p.id) THEN RAISE EXCEPTION 'NOT_SUITABLE: your vehicle or approved services do not match this ride'; END IF;
  UPDATE ride_requests SET driver_id = p.id, driver_name = p.full_name, status = 'accepted' WHERE id = r.id;
  RETURN jsonb_build_object('status', 'accepted');
END $function$;

-- ---------------------------------------------------------------------------
-- 2. Districts closed to motorcycle taxis
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS moto_zones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE CHECK (length(name) BETWEEN 2 AND 60),
  lat double precision NOT NULL CHECK (abs(lat) <= 90), lng double precision NOT NULL CHECK (abs(lng) <= 180),
  radius_m integer NOT NULL CHECK (radius_m BETWEEN 100 AND 5000),
  from_time time, to_time time, -- both empty: all day
  reference text CHECK (length(reference) <= 200),
  is_active boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((from_time IS NULL) = (to_time IS NULL))
);
ALTER TABLE moto_zones ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON moto_zones FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON moto_zones TO authenticated;
DROP POLICY IF EXISTS moto_zones_read ON moto_zones;
CREATE POLICY moto_zones_read ON moto_zones FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS moto_zones_admin ON moto_zones;
CREATE POLICY moto_zones_admin ON moto_zones FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
-- Circles drawn from public maps: to be checked on site.
INSERT INTO moto_zones (name, lat, lng, radius_m, from_time, to_time, reference) VALUES
  ('Bonanjo', 4.0425, 9.6868, 900, NULL, NULL, 'Prefect of Wouri, order of 13 August 2024'),
  ('Deïdo', 4.0645, 9.7095, 700, NULL, NULL, 'Prefect of Wouri, order of January 2012'),
  ('Bonapriso', 4.0247, 9.6967, 900, '18:00', '06:00', 'Prefect of Wouri, order of 13 August 2024'),
  ('Bali', 4.0385, 9.7000, 550, '18:00', '06:00', 'Prefect of Wouri, order of 13 August 2024')
ON CONFLICT (name) DO NOTHING;

-- The closed district at this place, now or in the next half hour (a trip takes time).
CREATE OR REPLACE FUNCTION public.moto_closed(p_lat double precision, p_lng double precision, p_at timestamptz DEFAULT NULL)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT z.name FROM moto_zones z,
    (SELECT (coalesce(p_at, now()) AT TIME ZONE 'Africa/Douala')::time a, ((coalesce(p_at, now()) + interval '30 minutes') AT TIME ZONE 'Africa/Douala')::time b) t
   WHERE z.is_active AND p_lat IS NOT NULL AND p_lng IS NOT NULL AND geo_distance_m(z.lat, z.lng, p_lat, p_lng) <= z.radius_m
     AND (z.from_time IS NULL OR CASE WHEN z.from_time <= z.to_time THEN (t.a >= z.from_time AND t.a < z.to_time) OR (t.b >= z.from_time AND t.b < z.to_time)
                                      ELSE t.a >= z.from_time OR t.a < z.to_time OR t.b >= z.from_time OR t.b < z.to_time END)
   ORDER BY geo_distance_m(z.lat, z.lng, p_lat, p_lng) LIMIT 1;
$f$;
REVOKE ALL ON FUNCTION public.moto_closed(double precision, double precision, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.moto_closed(double precision, double precision, timestamptz) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.courier_zone(p_driver uuid, p_lat1 double precision, p_lng1 double precision, p_lat2 double precision, p_lng2 double precision)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT CASE WHEN vehicle_kind((SELECT vehicle_type FROM profiles WHERE id = p_driver)) = 'moto' THEN coalesce(moto_closed(p_lat1, p_lng1), moto_closed(p_lat2, p_lng2)) END;
$f$;
REVOKE ALL ON FUNCTION public.courier_zone(uuid, double precision, double precision, double precision, double precision) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.guard_moto_zone()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $f$
DECLARE z text;
BEGIN
  IF ride_needs_moto(NEW.service_type, NEW.vehicle_type, NEW.delivery_vehicle, NEW.moto_pro) THEN
    z := coalesce(moto_closed(NEW.pickup_lat, NEW.pickup_lng, NEW.scheduled_time), moto_closed(NEW.destination_lat, NEW.destination_lng, NEW.scheduled_time));
    IF z IS NOT NULL THEN RAISE EXCEPTION 'MOTO_ZONE: motos are not allowed in %', z; END IF;
  END IF;
  RETURN NEW;
END $f$;
REVOKE ALL ON FUNCTION public.guard_moto_zone() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS guard_moto_zone ON ride_requests;
CREATE TRIGGER guard_moto_zone BEFORE INSERT ON ride_requests FOR EACH ROW EXECUTE FUNCTION public.guard_moto_zone();

CREATE OR REPLACE FUNCTION public.quote_trip(p_country_code text, p_pickup_lat double precision, p_pickup_lng double precision, p_dest_lat double precision, p_dest_lng double precision, p_passengers integer DEFAULT 1, p_when timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE(quote_id uuid, service_type text, total integer, capacity integer, expires_at timestamp with time zone, distance_km numeric, duration_min integer, is_intercity boolean, base_total integer, busy_pct numeric, busy_reason text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE est record; closed text := coalesce(moto_closed(p_pickup_lat, p_pickup_lng, p_when), moto_closed(p_dest_lat, p_dest_lng, p_when));
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF crosses_border(p_pickup_lat, p_pickup_lng, p_dest_lat, p_dest_lng) THEN RAISE EXCEPTION 'CROSS_BORDER: this trip crosses a border, book the ride to the border post'; END IF;
  SELECT * INTO est FROM trip_estimate(p_pickup_lat, p_pickup_lng, p_dest_lat, p_dest_lng);
  RETURN QUERY
  SELECT q.quote_id, q.service_type, q.total, q.capacity, q.expires_at, est.distance_km, est.duration_min, est.is_intercity, q.base_total, q.busy_pct, q.busy_reason
  FROM quote_rides(p_country_code, est.distance_km, est.duration_min, p_passengers, est.is_intercity, p_when) q
  WHERE NOT (q.service_type = 'moto' AND closed IS NOT NULL);
  IF closed IS NOT NULL THEN DELETE FROM ride_quotes d WHERE d.user_id = auth.uid() AND d.service_type = 'moto' AND d.created_at = now(); END IF;
END $function$;

CREATE OR REPLACE FUNCTION public.delivery_price(p_from_lat double precision, p_from_lng double precision, p_to_lat double precision, p_to_lng double precision, p_vehicle text DEFAULT 'moto'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE e record; z text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF crosses_border(p_from_lat, p_from_lng, p_to_lat, p_to_lng) THEN RAISE EXCEPTION 'CROSS_BORDER: this trip crosses a border'; END IF;
  SELECT * INTO e FROM trip_estimate(p_from_lat, p_from_lng, p_to_lat, p_to_lng);
  IF e.is_intercity THEN RAISE EXCEPTION 'TOO_FAR: small deliveries stay in the city'; END IF;
  IF p_vehicle = 'moto' THEN
    z := coalesce(moto_closed(p_from_lat, p_from_lng), moto_closed(p_to_lat, p_to_lng));
    IF z IS NOT NULL THEN RAISE EXCEPTION 'MOTO_ZONE: motos are not allowed in %', z; END IF;
  END IF;
  RETURN jsonb_build_object('total', service_fare(CASE WHEN p_vehicle = 'moto' THEN 'delivery' ELSE 'standard' END, e.distance_km, e.duration_min), 'distance_km', e.distance_km, 'duration_min', e.duration_min);
END $function$;

CREATE OR REPLACE FUNCTION public.channel_quote(p_from_lat double precision, p_from_lng double precision, p_to_lat double precision, p_to_lng double precision)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE est record;
BEGIN
  IF crosses_border(p_from_lat, p_from_lng, p_to_lat, p_to_lng) THEN RAISE EXCEPTION 'INTERCITY_USE_APP'; END IF;
  SELECT * INTO est FROM trip_estimate(p_from_lat, p_from_lng, p_to_lat, p_to_lng);
  IF est.is_intercity THEN RAISE EXCEPTION 'INTERCITY_USE_APP'; END IF;
  RETURN (
    SELECT jsonb_build_object('distance_km', est.distance_km, 'duration_min', est.duration_min, 'busy_pct', coalesce(max(b.pct), 0),
      'prices', coalesce(jsonb_object_agg(sc.service_type, b.total), '{}'::jsonb), 'busy', coalesce(jsonb_object_agg(sc.service_type, b.pct), '{}'::jsonb))
    FROM service_config sc, busy_fare(service_fare(sc.service_type, est.distance_km, est.duration_min), 'CM', sc.service_type, false, p_km => est.distance_km) b
    WHERE sc.is_active AND (sc.service_type = 'standard' OR (sc.service_type = 'moto' AND moto_closed(p_from_lat, p_from_lng) IS NULL AND moto_closed(p_to_lat, p_to_lng) IS NULL)));
END $function$;

CREATE OR REPLACE FUNCTION public.accept_errand(p_errand uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE e errands%ROWTYPE;
BEGIN
  SELECT * INTO e FROM errands WHERE id = p_errand FOR UPDATE;
  IF e.id IS NULL OR e.status <> 'searching' THEN RAISE EXCEPTION 'ERRAND_TAKEN: someone else took it'; END IF;
  IF e.kind = 'vendor' AND e.vendor_status NOT IN ('accepted', 'ready') THEN RAISE EXCEPTION 'NOT_READY: the shop has not accepted this order yet'; END IF;
  IF e.customer_id = auth.uid() THEN RAISE EXCEPTION 'OWN_ERRAND'; END IF;
  IF NOT public.errand_driver_ok(e.kind) THEN RAISE EXCEPTION 'NOT_ALLOWED: switch on Errands (approved drivers)' USING ERRCODE = '42501'; END IF;
  IF courier_zone(auth.uid(), e.market_lat, e.market_lng, e.lat, e.lng) IS NOT NULL THEN RAISE EXCEPTION 'MOTO_ZONE: motos are not allowed in %', courier_zone(auth.uid(), e.market_lat, e.market_lng, e.lat, e.lng); END IF;
  IF EXISTS (SELECT 1 FROM errands WHERE driver_id = auth.uid() AND status NOT IN ('delivered', 'cancelled')) THEN
    RAISE EXCEPTION 'ACTIVE_ERRAND: finish your current errand first';
  END IF;
  UPDATE errands SET driver_id = auth.uid(), status = 'accepted', accepted_at = now(), updated_at = now() WHERE id = e.id;
  PERFORM public.errand_log(e.id, 'accepted', (SELECT split_part(full_name, ' ', 1) FROM profiles WHERE id = auth.uid()));
  RETURN jsonb_build_object('status', 'accepted');
END $function$;

CREATE OR REPLACE FUNCTION public.dispatch_errand(p_errand uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE e errands%ROWTYPE; d errand_dispatch%ROWTYPE; r record; w int; n int := 0; mins numeric; bonus int; raised boolean;
  la double precision; ln double precision; radius double precision; lim int; fr boolean;
  hour int := extract(hour FROM now() AT TIME ZONE 'Africa/Douala');
BEGIN
  IF public.dispatch_setting('enabled', 1) <= 0 THEN RETURN 0; END IF;
  SELECT * INTO e FROM errands WHERE id = p_errand FOR UPDATE;
  SELECT * INTO d FROM errand_dispatch WHERE errand_id = p_errand;
  IF e.id IS NULL OR d.errand_id IS NULL OR NOT public.errand_needs_courier(e) OR d.from_at > now() THEN RETURN 0; END IF;
  la := coalesce(e.market_lat, e.lat); ln := coalesce(e.market_lng, e.lng);
  mins := extract(epoch FROM now() - d.from_at) / 60;

  bonus := greatest(e.courier_bonus, least(public.dispatch_setting('bonus_max', 300),
    public.dispatch_setting('bonus_step', 150) * floor(mins / greatest(public.dispatch_setting('bonus_after_min', 4), 1)))::int);
  raised := bonus > e.courier_bonus;
  IF raised THEN
    UPDATE errands SET courier_bonus = bonus WHERE id = e.id;
    PERFORM public.errand_log(e.id, 'courier_bonus', bonus || ' FCFA');
  END IF;

  w := d.wave;
  LOOP
    w := least(w + 1, 3);
    radius := 1000 * CASE w WHEN 1 THEN public.dispatch_setting('near_km', 3) WHEN 2 THEN public.dispatch_setting('wide_km', 6) ELSE public.dispatch_setting('max_km', 15) END;
    lim := CASE w WHEN 1 THEN public.dispatch_setting('near_couriers', 5) WHEN 2 THEN public.dispatch_setting('wide_couriers', 15) ELSE 100 END;
    INSERT INTO courier_offers (errand_id, driver_id, wave, distance_m)
    SELECT e.id, c.id, w, round(c.dist)::int FROM (
      SELECT p.id, CASE WHEN l.updated_at > now() - interval '30 minutes' THEN public.geo_distance_m(l.latitude, l.longitude, la, ln) END AS dist, public.on_shift(p.id, la, ln) AS shift
        FROM profiles p LEFT JOIN user_locations l ON l.user_id = p.id
       WHERE p.errands_enabled AND p.id <> e.customer_id AND public.errand_driver_ok(e.kind, p.id) AND public.courier_zone(p.id, e.market_lat, e.market_lng, e.lat, e.lng) IS NULL
         AND (p.is_online OR (w = 3 AND NOT p.offline_by_choice AND hour BETWEEN 6 AND 21 AND EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id = p.id)))
         AND NOT EXISTS (SELECT 1 FROM courier_offers o WHERE o.errand_id = e.id AND o.driver_id = p.id)
         AND NOT public.courier_busy(p.id) AND NOT public.is_isolated(p.id)) c
     WHERE c.shift OR (c.dist <= radius) OR (w = 3 AND c.dist IS NULL)
     ORDER BY c.shift DESC, c.dist NULLS LAST LIMIT lim
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    EXIT WHEN n > 0 OR w = 3;
  END LOOP;

  FOR r IN SELECT o.driver_id, o.distance_m, o.created_at = now() AS fresh, lower(coalesce(p.language, 'fr')) LIKE 'en%' AS en
             FROM courier_offers o JOIN profiles p ON p.id = o.driver_id
            WHERE o.errand_id = e.id AND o.declined_at IS NULL AND (raised OR o.created_at = now()) AND NOT public.courier_busy(o.driver_id) LOOP
    PERFORM public.push_notify(r.driver_id,
      CASE WHEN r.en THEN 'Delivery: earn ' ELSE 'Livraison : gagnez ' END || public.courier_pay(e.delivery_fee, bonus) || ' FCFA',
      concat_ws(' · ', CASE WHEN r.distance_m < 50000 THEN CASE WHEN r.en THEN 'Pick-up ' ELSE 'Retrait à ' END || round(r.distance_m / 1000.0, 1) || CASE WHEN r.en THEN ' km away' ELSE ' km' END END,
        CASE WHEN bonus > 0 THEN CASE WHEN r.en THEN 'includes a ' || bonus || ' FCFA bonus' ELSE 'dont ' || bonus || ' FCFA de bonus' END END,
        CASE WHEN r.en THEN 'Open to accept' ELSE 'Ouvrez pour accepter' END),
      '/?open=derrands', 'errand-' || left(e.id::text, 8), 5);
  END LOOP;

  IF d.team_alerted_at IS NULL AND mins >= public.dispatch_setting('team_alert_min', 10) THEN
    UPDATE errand_dispatch SET team_alerted_at = now() WHERE errand_id = e.id;
    PERFORM public.errand_log(e.id, 'team_alerted', 'No courier after ' || floor(mins) || ' min');
    FOR r IN SELECT DISTINCT p.id FROM profiles p JOIN push_subscriptions s ON s.user_id = p.id WHERE p.role = 'admin' LOOP
      PERFORM public.push_notify(r.id, 'Order without a courier', e.code || ' has waited ' || floor(mins) || ' min. Call a courier or the customer.', '/?open=aerrands', 'team-' || left(e.id::text, 8), 15);
    END LOOP;
  END IF;
  UPDATE errand_dispatch SET wave = w, last_run_at = now() WHERE errand_id = e.id;
  RETURN n;
END $function$;

CREATE OR REPLACE FUNCTION public.my_courier_offers()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'code', e.code, 'kind', e.kind, 'from', split_part(e.market_name, ',', 1), 'to', split_part(e.address, ',', 1),
      'distance_m', CASE WHEN o.distance_m < 50000 THEN o.distance_m END, 'trip_km', e.distance_km, 'pay', public.courier_pay(e.delivery_fee, e.courier_bonus), 'bonus', e.courier_bonus,
      'cash', e.payment_method = 'cash', 'goods', CASE WHEN e.kind = 'market' THEN e.estimate END, 'ready', e.vendor_status = 'ready', 'hold_until', e.vendor_hold_until, 'offered_at', o.created_at)
      ORDER BY o.created_at DESC), '[]'::jsonb)
  FROM courier_offers o JOIN errands e ON e.id = o.errand_id
  WHERE o.driver_id = auth.uid() AND o.declined_at IS NULL AND public.errand_needs_courier(e) AND public.errand_driver_ok(e.kind) AND public.courier_zone(auth.uid(), e.market_lat, e.market_lng, e.lat, e.lng) IS NULL AND NOT public.courier_busy(auth.uid());
$function$;

CREATE OR REPLACE FUNCTION public.job_driver_ok(p_kind text, p_job uuid, p_driver uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT CASE p_kind
    WHEN 'ride' THEN EXISTS (SELECT 1 FROM ride_requests r JOIN profiles p ON p.id = p_driver LEFT JOIN airports a ON a.id = r.airport_id
      WHERE r.id = p_job AND r.status = 'searching' AND r.driver_id IS NULL AND r.user_id IS DISTINCT FROM p_driver
        AND public.driver_takes(p_driver, r.service_type, r.vehicle_type, r.delivery_vehicle, r.moto_pro, r.luggage_count, r.passenger_count)
        AND (a.region IS NULL OR p.region IS NULL OR a.region = p.region)
        AND NOT EXISTS (SELECT 1 FROM provider_services s WHERE s.provider_id = p_driver AND s.service_type = coalesce(r.service_type, 'standard') AND NOT (s.is_active AND s.eligibility_status = 'eligible')))
    ELSE EXISTS (SELECT 1 FROM parcel_shipments s JOIN profiles p ON p.id = p_driver
      WHERE s.id = p_job AND s.status = 'ready' AND s.delivery_mode = 'home' AND s.courier_id IS NULL
        AND s.recipient_user_id IS DISTINCT FROM p_driver AND public.errand_driver_ok('vendor', p_driver)
        AND public.courier_zone(p_driver, NULL, NULL, s.lat, s.lng) IS NULL
        -- A moto takes two pieces and 20 kg at most.
        AND (public.vehicle_kind(p.vehicle_type) = 'car' OR (coalesce(s.weight_kg, 1) <= 20 AND coalesce(s.pieces, 1) <= 2))) END;
$function$;

CREATE OR REPLACE FUNCTION public.waitlist_guard()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE today date := (now() AT TIME ZONE 'UTC')::date; salt text; ip text; c int;
BEGIN
  DELETE FROM waitlist_limits WHERE day < today;
  -- One secret a day: a second one would start the counts again.
  INSERT INTO waitlist_limits (day, key) SELECT today, 'salt:' || gen_random_uuid() WHERE NOT EXISTS (SELECT 1 FROM waitlist_limits WHERE day = today AND key LIKE 'salt:%');
  SELECT min(key) INTO salt FROM waitlist_limits WHERE day = today AND key LIKE 'salt:%';
  DELETE FROM waitlist_limits WHERE day = today AND key LIKE 'salt:%' AND key <> salt;
  ip := btrim(split_part(coalesce(nullif(current_setting('request.headers', true), '')::json ->> 'x-forwarded-for', ''), ',', 1));
  INSERT INTO waitlist_limits AS w (day, key, n) VALUES (today, encode(sha256(convert_to(salt || ip, 'UTF8')), 'hex'), 1) ON CONFLICT (day, key) DO UPDATE SET n = w.n + 1 RETURNING n INTO c;
  -- Many phones share one address on mobile networks: a wide limit.
  IF c > 100 THEN RAISE EXCEPTION 'BUSY'; END IF;
  INSERT INTO waitlist_limits AS w (day, key, n) VALUES (today, 'minute:' || to_char(now(), 'HH24MI'), 1) ON CONFLICT (day, key) DO UPDATE SET n = w.n + 1 RETURNING n INTO c;
  IF c > 120 THEN RAISE EXCEPTION 'BUSY'; END IF;
END $function$;

CREATE OR REPLACE FUNCTION public.my_job_offers()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(jsonb_agg(x.j ORDER BY x.at DESC), '[]'::jsonb) FROM (
    SELECT o.created_at AS at, jsonb_build_object('job', 'ride', 'id', r.id, 'from', split_part(r.pickup, ',', 1), 'to', split_part(r.destination, ',', 1), 'distance_m', CASE WHEN o.distance_m < 50000 THEN o.distance_m END,
        'trip_km', round((public.distance_km(r.pickup_lat, r.pickup_lng, r.destination_lat, r.destination_lng) * 1.35)::numeric, 1), 'pay', r.fare + r.promo_amount, 'payment', r.payment_method, 'service', r.service_type,
        'luggage', r.luggage_count, 'passengers', r.passenger_count, 'scheduled', r.scheduled_time, 'offered_at', o.created_at) AS j
      FROM job_offers o JOIN ride_requests r ON r.id = o.job_id
     WHERE o.kind = 'ride' AND o.driver_id = auth.uid() AND o.declined_at IS NULL AND r.status = 'searching' AND public.job_driver_ok('ride', r.id, auth.uid())
    UNION ALL
    SELECT o.created_at, jsonb_build_object('job', 'parcel', 'id', s.id, 'from', v.name, 'to', split_part(s.address, ',', 1), 'distance_m', CASE WHEN o.distance_m < 50000 THEN o.distance_m END, 'trip_km', s.distance_km,
        'pay', (s.delivery_fee - round(s.delivery_fee * public.parcel_setting('courier_commission_pct', 15) / 100.0))::int, 'weight', s.weight_kg, 'pieces', s.pieces, 'offered_at', o.created_at)
      FROM job_offers o JOIN parcel_shipments s ON s.id = o.job_id JOIN vendors v ON v.id = s.forwarder_id
     WHERE o.kind = 'parcel' AND o.driver_id = auth.uid() AND o.declined_at IS NULL AND s.status = 'ready' AND public.job_driver_ok('parcel', s.id, auth.uid())
  ) x WHERE NOT public.courier_busy(auth.uid());
$function$;

CREATE OR REPLACE FUNCTION public.accept_parcel(p_shipment uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE s parcel_shipments;
BEGIN
  IF NOT public.errand_driver_ok('vendor') THEN RAISE EXCEPTION 'NOT_APPROVED: deliveries are for approved drivers with Errands switched on' USING ERRCODE = '42501'; END IF;
  IF public.is_isolated(auth.uid()) THEN RAISE EXCEPTION 'RESTRICTED: account restricted' USING ERRCODE = '42501'; END IF;
  IF EXISTS (SELECT 1 FROM parcel_shipments WHERE courier_id = auth.uid() AND status IN ('assigned', 'out_for_delivery'))
     OR EXISTS (SELECT 1 FROM errands WHERE driver_id = auth.uid() AND status NOT IN ('delivered', 'cancelled')) THEN
    RAISE EXCEPTION 'BUSY: finish your current delivery first';
  END IF;
  SELECT * INTO s FROM parcel_shipments WHERE id = p_shipment FOR UPDATE;
  IF s.id IS NULL OR s.status <> 'ready' OR s.delivery_mode <> 'home' OR s.courier_id IS NOT NULL THEN RAISE EXCEPTION 'TAKEN: someone else took it'; END IF;
  IF courier_zone(auth.uid(), NULL, NULL, s.lat, s.lng) IS NOT NULL THEN RAISE EXCEPTION 'MOTO_ZONE: motos are not allowed in %', courier_zone(auth.uid(), NULL, NULL, s.lat, s.lng); END IF;
  UPDATE parcel_shipments SET courier_id = auth.uid(), status = 'assigned', assigned_at = now(), updated_at = now() WHERE id = s.id;
  PERFORM public.parcel_log(s.id, 'assigned', coalesce((SELECT full_name FROM profiles WHERE id = auth.uid()), 'Courier'));
  PERFORM public.parcel_issue_code(s.id, 'home');
  RETURN jsonb_build_object('status', 'assigned');
END $function$;

