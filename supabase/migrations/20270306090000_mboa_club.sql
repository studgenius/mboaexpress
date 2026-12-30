-- Mboa Club: a small prepaid membership. Part of each ordinary ride comes back to the wallet; the fare,
-- the driver's share, the commission and the tax do not move. Deluxe members have it too, with their own shares.
INSERT INTO public.app_settings (key, value) VALUES ('club', '{"enabled": true, "price": 1500, "pct": 5, "airport_pct": 5, "cap": 4000, "deluxe_pct": 5, "deluxe_airport_pct": 10, "deluxe_cap": 10000}') ON CONFLICT (key) DO NOTHING;
CREATE TABLE IF NOT EXISTS public.club_memberships (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL, last_paid int NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.club_memberships ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.club_memberships FROM PUBLIC, anon, authenticated; GRANT ALL ON public.club_memberships TO service_role;

CREATE OR REPLACE FUNCTION public.club_setting(p_key text, p_default numeric) RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT (value ->> p_key)::numeric FROM app_settings WHERE key = 'club'), p_default); $$;
CREATE OR REPLACE FUNCTION public.club_open() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT (value ->> 'enabled')::boolean FROM app_settings WHERE key = 'club'), false) AND home_currency_code() IN ('XAF', 'XOF'); $$;

/* Ordinary rides only: moto, taxi (shared, whole, by the hour), private car, airport. Not a trip already reduced by an
   offer, nor one of a company, nor half of a border trip. */
CREATE OR REPLACE FUNCTION public.club_fits(r ride_requests) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT (coalesce(r.service_type, 'standard') IN ('standard', 'moto', 'coride', 'airport') OR r.service_type IN ('private_driver', 'private_driver_city'))
    AND coalesce(r.fare, 0) > 0 AND coalesce(r.promo_amount, 0) = 0 AND r.user_id IS NOT NULL AND r.driver_id IS NOT NULL AND r.driver_id <> r.user_id
    AND NOT EXISTS (SELECT 1 FROM business_trips b WHERE b.ride_id = r.id AND b.business_id IS NOT NULL) AND NOT EXISTS (SELECT 1 FROM border_relays x WHERE r.id IN (x.leg1, x.leg2)); $$;
CREATE OR REPLACE FUNCTION public.club_share(p_fare int, p_service text, p_plan text) RETURNS int LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT floor(p_fare * CASE WHEN p_plan = 'deluxe' THEN CASE WHEN p_service = 'airport' THEN club_setting('deluxe_airport_pct', 10) ELSE club_setting('deluxe_pct', 5) END
    ELSE CASE WHEN p_service = 'airport' THEN club_setting('airport_pct', 5) ELSE club_setting('pct', 5) END END / 100)::int; $$;
CREATE OR REPLACE FUNCTION public.club_plan(p_user uuid, p_at timestamptz DEFAULT now()) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN EXISTS (SELECT 1 FROM premium_memberships WHERE user_id = p_user AND started_at <= p_at AND expires_at > p_at) THEN 'deluxe'
    WHEN EXISTS (SELECT 1 FROM club_memberships WHERE user_id = p_user AND started_at <= p_at AND expires_at > p_at) THEN 'club' END; $$;
-- What came back in the last 30 days, less what was taken back.
CREATE OR REPLACE FUNCTION public.club_back(p_user uuid) RETURNS int LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT greatest(0, coalesce(sum(CASE direction WHEN 'credit' THEN amount ELSE -amount END), 0))::int FROM wallet_transactions WHERE user_id = p_user AND method = 'Club credit' AND status = 'completed' AND created_at > now() - interval '30 days'; $$;

/* Once the trip is finished AND paid, once per trip. A problem here never stops a payment. */
CREATE OR REPLACE FUNCTION public.club_on_ride() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE plan text; n int; bal int; w wallet_transactions;
BEGIN
  IF NEW.status = 'completed' AND NEW.payment_status = 'paid' AND (OLD.status, OLD.payment_status) IS DISTINCT FROM (NEW.status, NEW.payment_status) THEN
    BEGIN
      -- One at a time, so that two trips paid together do not pass the limit.
      PERFORM pg_advisory_xact_lock(hashtextextended('club:' || NEW.user_id::text, 0));
      plan := club_plan(NEW.user_id, coalesce(NEW.completed_at, now()));
      IF plan IS NULL OR NOT club_open() OR NOT club_fits(NEW) OR is_isolated(NEW.user_id) THEN RETURN NULL; END IF;
      n := least(club_share(NEW.fare, NEW.service_type, plan), club_setting(CASE plan WHEN 'deluxe' THEN 'deluxe_cap' ELSE 'cap' END, 4000)::int - club_back(NEW.user_id));
      IF n <= 0 THEN RETURN NULL; END IF;
      INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description, ride_id) VALUES (NEW.user_id, 'credit', 'Club credit', n, 'completed', 'CLUB-' || NEW.id, 'Mboa Club: back to your wallet', NEW.id) ON CONFLICT (reference) DO NOTHING;
      IF FOUND THEN UPDATE profiles SET wallet_balance = coalesce(wallet_balance, 0) + n WHERE id = NEW.user_id; END IF;
    EXCEPTION WHEN OTHERS THEN PERFORM siem_log('payment_anomaly', 'low', NEW.user_id, 'Club credit not given', jsonb_build_object('ride', NEW.id, 'code', SQLSTATE), 'club'); END;
  ELSIF NEW.payment_status = 'refunded' AND OLD.payment_status IS DISTINCT FROM 'refunded' THEN
    SELECT * INTO w FROM wallet_transactions WHERE reference = 'CLUB-' || NEW.id AND direction = 'credit';
    IF w.id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM wallet_transactions WHERE reference = 'CLUBR-' || NEW.id) THEN
      SELECT least(w.amount, greatest(0, coalesce(wallet_balance, 0))) INTO bal FROM profiles WHERE id = w.user_id FOR UPDATE;
      IF bal > 0 THEN
        INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description) VALUES (w.user_id, 'debit', 'Club credit', bal, 'completed', 'CLUBR-' || NEW.id, 'Mboa Club: trip refunded, credit taken back');
        UPDATE profiles SET wallet_balance = wallet_balance - bal WHERE id = w.user_id;
      END IF;
    END IF;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS zz_club_on_ride ON public.ride_requests;
CREATE TRIGGER zz_club_on_ride AFTER UPDATE OF status, payment_status ON public.ride_requests FOR EACH ROW EXECUTE FUNCTION public.club_on_ride();

-- What a member of the Club would have received for the rides of the last 30 days.
CREATE OR REPLACE FUNCTION public.club_would(p_user uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('spent', coalesce(sum(r.fare), 0), 'back', least(coalesce(sum(club_share(r.fare, r.service_type, 'club')), 0), club_setting('cap', 4000)))
    FROM ride_requests r WHERE r.user_id = p_user AND r.status = 'completed' AND r.payment_status = 'paid' AND r.completed_at > now() - interval '30 days' AND club_fits(r); $$;
CREATE OR REPLACE FUNCTION public.club_state() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE u uuid := auth.uid(); plan text; cap int;
BEGIN
  IF u IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  plan := club_plan(u); cap := club_setting(CASE plan WHEN 'deluxe' THEN 'deluxe_cap' ELSE 'cap' END, 4000);
  RETURN jsonb_build_object('open', club_open(), 'plan', plan, 'until', CASE plan WHEN 'deluxe' THEN (SELECT expires_at FROM premium_memberships WHERE user_id = u) ELSE (SELECT expires_at FROM club_memberships WHERE user_id = u AND expires_at > now()) END,
    'waiting', plan = 'deluxe' AND EXISTS (SELECT 1 FROM club_memberships WHERE user_id = u AND expires_at > (SELECT expires_at FROM premium_memberships WHERE user_id = u)),
    'price', club_setting('price', 1500), 'pct', club_setting('pct', 5), 'airport_pct', club_setting('airport_pct', 5), 'cap', club_setting('cap', 4000),
    'deluxe_pct', club_setting('deluxe_pct', 5), 'deluxe_airport_pct', club_setting('deluxe_airport_pct', 10), 'deluxe_cap', club_setting('deluxe_cap', 10000), 'deluxe_price', premium_setting('monthly_price', 15000),
    'back', club_back(u), 'left', greatest(0, cap - club_back(u)), 'would', club_would(u));
END $$;
CREATE OR REPLACE FUNCTION public.join_club(p_price int) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE u uuid := auth.uid(); price int := club_setting('price', 1500)::int; c club_memberships;
BEGIN
  IF u IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF NOT club_open() THEN RAISE EXCEPTION 'CLUB_CLOSED: Mboa Club is not open here yet.'; END IF;
  IF is_isolated(u) THEN RAISE EXCEPTION 'ACCOUNT_RESTRICTED: Your account is under a security review. Please contact support.' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM profiles WHERE id = u AND role = 'customer') THEN RAISE EXCEPTION 'CLUB_PASSENGERS: Mboa Club is for passengers.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('club:' || u::text, 0));
  IF club_plan(u) = 'deluxe' THEN RAISE EXCEPTION 'CLUB_INCLUDED: Your Deluxe membership already gives you credit.'; END IF;
  SELECT * INTO c FROM club_memberships WHERE user_id = u;
  -- A second tap, or months stored up by mistake.
  IF c.expires_at > now() + interval '35 days' THEN RAISE EXCEPTION 'CLUB_ENOUGH: You already have more than a month ahead.'; END IF;
  IF p_price IS DISTINCT FROM price THEN RAISE EXCEPTION 'CLUB_PRICE: The price has changed. Look at it again.'; END IF;
  UPDATE profiles SET wallet_balance = wallet_balance - price WHERE id = u AND wallet_balance >= price;
  IF NOT FOUND THEN RAISE EXCEPTION 'CLUB_BALANCE: Your wallet balance is too low. Top up your wallet first.'; END IF;
  INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description) VALUES (u, 'debit', 'wallet', price, 'completed', 'clubfee-' || gen_random_uuid(), 'Mboa Club, 1 month');
  INSERT INTO club_memberships (user_id, expires_at, last_paid) VALUES (u, now() + interval '1 month', price)
    ON CONFLICT (user_id) DO UPDATE SET started_at = CASE WHEN club_memberships.expires_at < now() THEN now() ELSE club_memberships.started_at END, expires_at = greatest(club_memberships.expires_at, now()) + interval '1 month', last_paid = price, updated_at = now();
  RETURN club_state();
END $$;

/* The end of a trip: what came back, or what would have. */
CREATE OR REPLACE FUNCTION public.trip_club(p_ride uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests; n int; w jsonb;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND user_id = auth.uid() AND status = 'completed';
  IF r.id IS NULL OR NOT club_open() THEN RETURN NULL; END IF;
  SELECT amount INTO n FROM wallet_transactions WHERE reference = 'CLUB-' || r.id;
  IF n IS NOT NULL THEN RETURN jsonb_build_object('got', n); END IF;
  IF club_plan(r.user_id) IS NOT NULL OR NOT club_fits(r) THEN RETURN NULL; END IF;
  n := club_share(r.fare, r.service_type, 'club'); w := club_would(r.user_id);
  IF n <= 0 THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('would', n, 'month', w -> 'back', 'price', club_setting('price', 1500), 'from', ceil(club_setting('price', 1500) * 100 / nullif(club_setting('pct', 5), 0) / 1000) * 1000);
END $$;

CREATE OR REPLACE FUNCTION public.admin_club() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT value FROM app_settings WHERE key = 'club') || jsonb_build_object('stats', jsonb_build_object(
    'members', (SELECT count(*) FROM club_memberships WHERE expires_at > now()), 'deluxe', (SELECT count(*) FROM premium_memberships WHERE expires_at > now()),
    'fees', (SELECT coalesce(sum(amount), 0) FROM wallet_transactions WHERE reference LIKE 'clubfee-%' AND created_at > now() - interval '30 days'),
    'credit', (SELECT coalesce(sum(CASE direction WHEN 'credit' THEN amount ELSE -amount END), 0) FROM wallet_transactions WHERE method = 'Club credit' AND created_at > now() - interval '30 days'),
    'commission', (SELECT coalesce(sum(t.commission), 0) FROM trip_receipts t JOIN wallet_transactions w ON w.reference = 'CLUB-' || t.ride_id WHERE w.created_at > now() - interval '30 days')));
END $$;
CREATE OR REPLACE FUNCTION public.admin_set_club(p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c jsonb; k text; v numeric; low numeric; high numeric; base numeric; air numeric;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  -- Never more than our normal commission on the same trip.
  SELECT min(commission_rate) INTO base FROM service_config WHERE service_type IN ('moto', 'standard', 'coride', 'private_driver'); SELECT commission_rate INTO air FROM service_config WHERE service_type = 'airport';
  c := jsonb_build_object('enabled', coalesce((p ->> 'enabled')::boolean, false));
  FOR k, low, high IN VALUES ('price', 100, 50000), ('cap', 100, 100000), ('deluxe_cap', 100, 100000), ('pct', 1, base), ('deluxe_pct', 1, base), ('airport_pct', 1, air), ('deluxe_airport_pct', 1, air) LOOP
    v := (p ->> k)::numeric;
    IF v IS NULL OR v < low OR v > high THEN RAISE EXCEPTION 'OUT_OF_RANGE: The share given back stays under our commission (% percent, airport % percent), and amounts between 100 and 100 000.', base, air; END IF;
    c := c || jsonb_build_object(k, v);
  END LOOP;
  UPDATE app_settings SET value = c, updated_at = now() WHERE key = 'club';
  PERFORM siem_log('admin_action', 'low', auth.uid(), 'Mboa Club prices changed', c, 'audit');
  RETURN admin_club();
END $$;
CREATE OR REPLACE FUNCTION public.enroll_premium(p_plan text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  price integer;
  length interval;
  cur premium_memberships;
  new_end timestamptz;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF p_plan NOT IN ('monthly', 'yearly') THEN RAISE EXCEPTION 'INVALID_PLAN'; END IF;
  IF public.is_isolated(uid) THEN RAISE EXCEPTION 'ACCOUNT_RESTRICTED' USING ERRCODE = '42501'; END IF;
  price := CASE WHEN p_plan = 'monthly' THEN public.premium_setting('monthly_price', 15000) ELSE public.premium_setting('yearly_price', 150000) END;
  length := CASE WHEN p_plan = 'monthly' THEN interval '1 month' ELSE interval '1 year' END;

  UPDATE profiles SET wallet_balance = wallet_balance - price WHERE id = uid AND wallet_balance >= price;
  IF NOT FOUND THEN RAISE EXCEPTION 'INSUFFICIENT_WALLET_BALANCE'; END IF;
  INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description)
  VALUES (uid, 'debit', 'wallet', price, 'completed', 'premium-' || uid || '-' || extract(epoch FROM now())::bigint,
          'MboaExpress Deluxe membership (' || p_plan || ')');

  SELECT * INTO cur FROM premium_memberships WHERE user_id = uid FOR UPDATE;
  new_end := greatest(coalesce(cur.expires_at, now()), now()) + length;
  INSERT INTO premium_memberships (user_id, plan, started_at, expires_at, last_paid)
  VALUES (uid, p_plan, now(), new_end, price)
  ON CONFLICT (user_id) DO UPDATE SET plan = EXCLUDED.plan, expires_at = new_end, last_paid = price, updated_at = now(),
    started_at = CASE WHEN premium_memberships.expires_at < now() THEN now() ELSE premium_memberships.started_at END;
  -- Days of Mboa Club already paid wait until Deluxe ends.
  UPDATE club_memberships SET expires_at = expires_at + length, updated_at = now() WHERE user_id = uid AND expires_at > now();
  RETURN jsonb_build_object('plan', p_plan, 'expires_at', new_end, 'paid', price);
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
           (SELECT coalesce(sum(amount), 0) FROM wt WHERE reference LIKE 'premium-%' AND direction = 'debit') AS deluxe,
           (SELECT coalesce(sum(amount), 0) FROM wt WHERE reference LIKE 'clubfee-%' AND direction = 'debit') AS club)
    SELECT jsonb_build_object(
      'days', d,
      'income', (SELECT jsonb_build_object('trips', trips, 'errands', errands, 'shops', shops, 'passes', passes, 'deluxe', deluxe, 'club', club, 'total', trips + errands + shops + passes + deluxe + club) FROM inc),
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
        'club_credit', (SELECT greatest(0, coalesce(sum(CASE direction WHEN 'credit' THEN amount ELSE -amount END), 0)) FROM wt WHERE method = 'Club credit'),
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
CREATE OR REPLACE FUNCTION public.export_my_data()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user uuid := auth.uid();
  result jsonb := jsonb_build_object('generated_at', now(), 'user_id', v_user);
  src record;
  rows jsonb;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;

  -- Every table that holds rows about a person, the column that links them,
  -- and the name used in the file.
  FOR src IN SELECT * FROM (VALUES
      ('profiles', 'id', 'profiles'), ('ride_requests', 'user_id', 'ride_requests'), ('ride_requests', 'driver_id', 'ride_requests_as_driver'),
      ('saved_places', 'user_id', 'saved_places'), ('wallet_transactions', 'user_id', 'wallet_transactions'), ('payment_attempts', 'user_id', 'payment_attempts'), ('direct_payments', 'user_id', 'paid_to_drivers'), ('border_relays', 'user_id', 'border_trips'), ('relay_drivers', 'driver_id', 'border_posts_as_driver'), ('trip_early_ends', 'user_id', 'trips_ended_early'), ('direct_payments', 'driver_id', 'paid_to_me'), ('driver_pay_numbers', 'driver_id', 'my_payment_numbers'),
      ('sos_alerts', 'user_id', 'sos_alerts'), ('ride_stops', 'added_by', 'ride_stops'), ('emergency_contacts', 'user_id', 'emergency_contacts'), ('complaints', 'user_id', 'complaints'),
      ('notification_preferences', 'user_id', 'notification_preferences'), ('user_languages', 'user_id', 'user_languages'), ('user_locations', 'user_id', 'user_locations'),
      ('provider_applications', 'user_id', 'provider_applications'), ('driver_applications', 'driver_id', 'driver_applications'),
      ('provider_documents', 'provider_id', 'provider_documents'), ('provider_vehicles', 'provider_id', 'provider_vehicles'),
      ('driver_earnings', 'driver_id', 'driver_earnings'), ('ride_reviews', 'reviewer_id', 'ride_reviews'), ('ride_votes', 'user_id', 'ride_votes'), ('club_memberships', 'user_id', 'mboa_club'), ('passenger_points', 'user_id', 'points'), ('corides', 'owner_id', 'corides'),
      ('coride_bookings', 'passenger_id', 'coride_bookings'),
      ('incident_reports', 'reporter_id', 'incident_reports'), ('consents', 'user_id', 'consents'), ('data_requests', 'user_id', 'data_requests'),
      ('ride_tips', 'passenger_id', 'ride_tips_given'), ('ride_tips', 'driver_id', 'ride_tips_received'),
      ('errands', 'customer_id', 'errands'), ('errands', 'driver_id', 'errands_as_courier'),
      ('errand_tips', 'customer_id', 'errand_tips_given'), ('errand_tips', 'driver_id', 'errand_tips_received'),
      ('bus_drivers', 'driver_id', 'bus_lines_allowed'), ('bus_runs', 'driver_id', 'bus_runs'),
      ('household_cycles', 'user_id', 'household_reminders'),
      ('wallet_gifts', 'sender_id', 'gifts_sent'), ('wallet_gifts', 'recipient_id', 'gifts_received'),
      ('summary_links', 'user_id', 'summary_links'), ('email_outbox', 'user_id', 'summary_emails'),
      ('vendor_members', 'user_id', 'business_memberships'), ('vendors', 'owner_id', 'businesses'),
      ('vendor_contracts', 'accepted_by', 'contracts_accepted'),
      ('shift_bookings', 'driver_id', 'courier_shifts'), ('owner_cars', 'user_id', 'my_cars'), ('ride_owner_cars', 'user_id', 'my_cars_by_trip'), ('own_car_drivers', 'user_id', 'licence_since'), ('business_accounts', 'owner_id', 'my_company'), ('business_contracts', 'signed_by', 'my_company_contracts'), ('business_members', 'user_id', 'company_i_travel_for'), ('cash_dues', 'driver_id', 'cash_commission'), ('driver_drops', 'driver_id', 'trips_not_done'), ('driver_pay_months', 'driver_id', 'minimum_income'), ('passenger_ratings', 'driver_id', 'passenger_ratings_given'), ('vehicle_space', 'driver_id', 'vehicle_space'), ('driver_photos', 'driver_id', 'profile_photo'), ('driver_loyalty', 'driver_id', 'loyalty'), ('driver_tax', 'driver_id', 'tax_withheld'), ('tax_attestations', 'driver_id', 'tax_attestations'), ('owner_files', 'owner_id', 'owner_file'), ('ride_pay_requests', 'requester_id', 'ride_payment_requests'), ('business_trips', 'user_id', 'business_trips'), ('coride_alerts', 'user_id', 'carpool_alerts'), ('driver_cancels', 'driver_id', 'trips_given_back'), ('no_shows', 'user_id', 'missed_or_cancelled_late'), ('visit_bookings', 'user_id', 'guided_visits'), ('visit_cars', 'driver_id', 'visits_driven')
    ) AS t(tbl, col, label)
  LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = src.tbl AND column_name = src.col) THEN
      EXECUTE format('SELECT coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) FROM public.%I t WHERE t.%I = $1',
                     src.tbl, src.col) INTO rows USING v_user;
      result := result || jsonb_build_object(src.label, rows);
    END IF;
  END LOOP;
  -- What a passenger said stays with the team: the driver could recognise them.
  result := jsonb_set(result, '{trips_not_done}', (SELECT coalesce(jsonb_agg(
      CASE WHEN x->>'kind' LIKE 'cancelled%' THEN x - 'asked' - 'reason' ELSE x - 'asked' END), '[]'::jsonb)
    FROM jsonb_array_elements(coalesce(result->'trips_not_done', '[]'::jsonb)) x));
  RETURN result;
END;
$function$;
DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['club_setting(text,numeric)', 'club_open()', 'club_fits(ride_requests)', 'club_share(int,text,text)', 'club_plan(uuid,timestamptz)', 'club_back(uuid)', 'club_on_ride()', 'club_would(uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f); EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['club_state()', 'join_club(int)', 'trip_club(uuid)', 'admin_club()', 'admin_set_club(jsonb)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f); EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f);
  END LOOP;
END $$;
