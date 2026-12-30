/* A gift on the passenger's birthday: half price, or a free ride for loyal passengers and members.
   Day and month only: the year, so the age, is never asked. Its own monthly limit, apart from the other discounts. */
INSERT INTO public.app_settings (key, value) VALUES ('birthday', '{"on": true, "pct": 50, "max": 1000, "min_rides": 3, "free_max": 2000, "free_rides": 10, "days": 7, "wait_days": 30, "month_budget": 100000}') ON CONFLICT (key) DO NOTHING;
CREATE TABLE IF NOT EXISTS public.birthdays (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  day smallint NOT NULL CHECK (day BETWEEN 1 AND 31), month smallint NOT NULL CHECK (month BETWEEN 1 AND 12),
  set_at timestamptz NOT NULL DEFAULT now(), kept_until timestamptz, told_on date);
ALTER TABLE public.birthdays ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.birthdays FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.birthdays TO service_role;

/* A discount of the app can come back (points, quiet hours, tenth trip): the "once per person" rule is for codes and
   the first trip only. Before, a second use stopped the booking. */
ALTER TABLE public.promotion_uses ADD COLUMN IF NOT EXISTS once boolean NOT NULL DEFAULT true;
CREATE OR REPLACE FUNCTION public.promotion_use_once() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  NEW.once := coalesce((SELECT auto_rule IS NULL OR auto_rule = 'first' FROM promotions WHERE id = NEW.promotion_id), true);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS promotion_use_once ON public.promotion_uses;
CREATE TRIGGER promotion_use_once BEFORE INSERT ON public.promotion_uses FOR EACH ROW EXECUTE FUNCTION public.promotion_use_once();
UPDATE public.promotion_uses u SET once = false FROM public.promotions p WHERE p.id = u.promotion_id AND p.auto_rule IS NOT NULL AND p.auto_rule <> 'first' AND u.once;
DROP INDEX IF EXISTS public.promotion_uses_once;
CREATE UNIQUE INDEX promotion_uses_once ON public.promotion_uses (promotion_id, user_id) WHERE state <> 'released' AND once;

ALTER TABLE public.promotions DROP CONSTRAINT IF EXISTS promotions_auto_rule_check;
ALTER TABLE public.promotions ADD CONSTRAINT promotions_auto_rule_check CHECK (auto_rule = ANY (ARRAY['first', 'back', 'regular', 'quiet', 'points', 'birthday']));
INSERT INTO public.promotions (code, title, discount_type, discount_value, max_redemptions, is_active, auto_rule)
SELECT 'AUTO-BIRTHDAY', 'Birthday gift', 'percentage', 0, 2000000000, false, 'birthday' WHERE NOT EXISTS (SELECT 1 FROM public.promotions WHERE auto_rule = 'birthday');

CREATE OR REPLACE FUNCTION public.birthday_setting(p_key text, p_default numeric) RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT (value ->> p_key)::numeric FROM app_settings WHERE key = 'birthday'), p_default); $$;
CREATE OR REPLACE FUNCTION public.birthday_open() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT (value ->> 'on')::boolean FROM app_settings WHERE key = 'birthday'), false) AND home_currency_code() IN ('XAF', 'XOF'); $$;
/* The last birthday on or before a day. Born on 29 February: 1 March in the other years. */
CREATE OR REPLACE FUNCTION public.last_birthday(p_month int, p_day int, p_on date) RETURNS date LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT max(b) FROM (SELECT (make_date(y, p_month, 1) + p_day - 1) AS b FROM (VALUES (extract(year FROM p_on)::int), (extract(year FROM p_on)::int - 1)) v(y)) x WHERE b <= p_on; $$;
CREATE OR REPLACE FUNCTION public.birthday_spent() RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(sum(u.amount), 0) FROM promotion_uses u JOIN promotions p ON p.id = u.promotion_id WHERE p.auto_rule = 'birthday' AND u.state <> 'released' AND u.created_at >= date_trunc('month', now()); $$;
/* Rides really paid: a gift does not earn the next one. */
CREATE OR REPLACE FUNCTION public.paid_rides(p_user uuid, p_since timestamptz DEFAULT NULL) RETURNS int LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT count(*)::int FROM ride_requests q WHERE q.user_id = p_user AND q.status = 'completed' AND q.driver_id IS NOT NULL AND coalesce(q.fare, 0) >= 100 AND (p_since IS NULL OR coalesce(q.completed_at, q.created_at) >= p_since); $$;
/* What this person would get, whatever the day: 0, half, or free. A member counts after a month, so that nobody joins for the gift alone. */
CREATE OR REPLACE FUNCTION public.birthday_pct(p_user uuid) RETURNS int LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN paid_rides(p_user) < birthday_setting('min_rides', 3) THEN 0
    WHEN paid_rides(p_user, now() - interval '1 year') >= birthday_setting('free_rides', 10) OR (club_plan(p_user) IS NOT NULL AND club_plan(p_user, now() - interval '30 days') IS NOT NULL) THEN 100
    ELSE birthday_setting('pct', 50)::int END; $$;
/* The gift for a ride at that time. p_again: the price was given a moment ago, only the limits are looked at again. */
CREATE OR REPLACE FUNCTION public.birthday_off(p_user uuid, p_service text, p_fare int, p_when timestamptz, p_country text, p_again boolean DEFAULT false)
RETURNS TABLE (amount int, pct int, most int) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE b birthdays%ROWTYPE; day date; last date; n int; m int; a int;
BEGIN
  IF NOT birthday_open() OR p_service NOT IN ('moto', 'standard') OR coalesce(p_fare, 0) <= 0 THEN RETURN; END IF;
  SELECT * INTO b FROM birthdays WHERE user_id = p_user;
  IF b.user_id IS NULL OR (b.kept_until > now() AND NOT p_again) OR NOT EXISTS (SELECT 1 FROM profiles WHERE id = p_user AND role = 'customer') THEN RETURN; END IF;
  day := (coalesce(p_when, now()) AT TIME ZONE coalesce((SELECT timezone FROM countries WHERE code = upper(p_country)), 'Africa/Douala'))::date;
  last := last_birthday(b.month, b.day, day);
  IF NOT p_again AND (day - last > birthday_setting('days', 7) OR last < b.set_at::date + birthday_setting('wait_days', 30)::int) THEN RETURN; END IF;
  n := birthday_pct(p_user); IF n = 0 THEN RETURN; END IF;
  IF birthday_used(p_user) THEN RETURN; END IF;
  m := CASE WHEN n = 100 THEN birthday_setting('free_max', 2000) ELSE birthday_setting('max', 1000) END;
  a := least(p_fare, m, CASE WHEN n = 100 THEN p_fare ELSE greatest(50, round(p_fare * n / 100.0 / 50)::int * 50) END);
  IF birthday_spent() + a > birthday_setting('month_budget', 100000) THEN RETURN; END IF;
  amount := a; pct := n; most := m; RETURN NEXT;
END $$;
/* One gift a year, for a person and for a phone. */
CREATE OR REPLACE FUNCTION public.birthday_used(p_user uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM promotion_uses u JOIN promotions p ON p.id = u.promotion_id WHERE p.auto_rule = 'birthday' AND u.state <> 'released' AND u.created_at > now() - interval '300 days' AND (u.user_id = p_user OR share_a_device(u.user_id, p_user))); $$;

-- One discount at a time, the best one: the gift is compared with the others.
CREATE OR REPLACE FUNCTION public.auto_discount(p_user uuid, p_service text, p_fare integer, p_when timestamp with time zone DEFAULT NULL::timestamp with time zone, p_country text DEFAULT NULL::text, p_only text DEFAULT NULL::text)
 RETURNS TABLE(promo uuid, rule text, amount integer, pct integer, most integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE s jsonb := (SELECT value FROM app_settings WHERE key = 'discounts'); r jsonb := s -> 'rules'; done int; last timestamptz; loc timestamp; ok text[] := '{}'; g record; gift uuid := (SELECT id FROM promotions WHERE auto_rule = 'birthday');
BEGIN
  -- The birthday gift has its own switch and its own limit.
  IF p_only IS NULL OR p_only = 'birthday' THEN SELECT * INTO g FROM birthday_off(p_user, p_service, p_fare, p_when, p_country, p_only IS NOT NULL); ELSE SELECT NULL::int AS amount, NULL::int AS pct, NULL::int AS most INTO g; END IF;
  IF p_only = 'birthday' OR NOT coalesce((s ->> 'enabled')::boolean, false) OR p_service NOT IN ('moto', 'standard') OR p_fare < 600 THEN
    RETURN QUERY SELECT gift, 'birthday'::text, g.amount, g.pct, g.most WHERE g.amount > 0; RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM profiles WHERE id = p_user AND role = 'customer') THEN RETURN; END IF;
  SELECT count(*), max(coalesce(q.completed_at, q.created_at)) INTO done, last FROM ride_requests q WHERE q.user_id = p_user AND q.status = 'completed';
  loc := coalesce(p_when, now()) AT TIME ZONE coalesce((SELECT timezone FROM countries WHERE code = upper(p_country)), 'Africa/Douala');
  IF done = 0 AND NOT EXISTS (SELECT 1 FROM promotion_uses u JOIN promotions p ON p.id = u.promotion_id WHERE p.auto_rule = 'first' AND u.state <> 'released' AND (u.user_id = p_user OR share_a_device(u.user_id, p_user))) THEN ok := ok || 'first'::text; END IF;
  IF done > 0 AND last < now() - make_interval(days => (r #>> '{back,days}')::int)
     AND NOT EXISTS (SELECT 1 FROM promotion_uses u JOIN promotions p ON p.id = u.promotion_id WHERE p.auto_rule = 'back' AND u.state <> 'released' AND u.user_id = p_user AND u.created_at > last) THEN ok := ok || 'back'::text; END IF;
  IF done > 0 AND done % (r #>> '{regular,every}')::int = (r #>> '{regular,every}')::int - 1
     AND NOT EXISTS (SELECT 1 FROM promotion_uses u JOIN promotions p ON p.id = u.promotion_id WHERE p.auto_rule = 'regular' AND u.state = 'held' AND u.user_id = p_user) THEN ok := ok || 'regular'::text; END IF;
  IF (p_only = 'quiet' OR ((r #> '{quiet,days}') @> to_jsonb(extract(isodow FROM loc)::int) AND loc::time >= (r #>> '{quiet,from}')::time AND loc::time < (r #>> '{quiet,to}')::time))
     AND NOT EXISTS (SELECT 1 FROM promotion_uses u JOIN promotions p ON p.id = u.promotion_id WHERE p.auto_rule = 'quiet' AND u.state <> 'released' AND u.user_id = p_user AND u.created_at > now() - interval '20 hours') THEN ok := ok || 'quiet'::text; END IF;
  -- To the nearest 50 FCFA, 50 at least.
  RETURN QUERY SELECT * FROM (SELECT p.id, p.auto_rule, x.n AS off, (r -> p.auto_rule ->> 'pct')::int AS share, (r -> p.auto_rule ->> 'max')::int
    FROM promotions p, LATERAL (SELECT least(greatest(50, round(p_fare * (r -> p.auto_rule ->> 'pct')::numeric / 100 / 50)::int * 50), (r -> p.auto_rule ->> 'max')::int) AS n) x
   WHERE p.auto_rule = ANY (ok) AND (p_only IS NULL OR p.auto_rule = p_only) AND coalesce((r -> p.auto_rule ->> 'on')::boolean, false)
     AND discounts_spent() + x.n <= (s ->> 'month_budget')::bigint
    UNION ALL SELECT gift, 'birthday', g.amount, g.pct, g.most WHERE g.amount > 0) z
   ORDER BY z.off DESC, z.share DESC LIMIT 1;
END $function$;

-- The gift does not eat the budget of the other discounts.
CREATE OR REPLACE FUNCTION public.discounts_spent()
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT coalesce(sum(u.amount), 0) FROM promotion_uses u JOIN promotions p ON p.id = u.promotion_id WHERE p.auto_rule NOT IN ('points', 'birthday') AND u.state <> 'released' AND u.created_at >= date_trunc('month', now());
$function$;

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

      -- A free ride has nothing to pay: the driver receives everything from MboaExpress, as with a discount on a cash trip.
      IF v_off >= v_quote.total THEN v_wallet := false; v_cash := true; END IF;

      INSERT INTO ride_requests (
        pickup, destination, vehicle_type, payment_method, fare, status, user_id,
        service_type, payment_status, booking_mode, passenger_count, scheduled_time,
        pickup_landmark, pickup_note, cash_change_for, driver_service_option,
        private_driver_scope, moto_pro, quote_id, promo_amount
      ) VALUES (
        trim(p_pickup), trim(p_destination), v_quote.service_type, CASE WHEN v_off >= v_quote.total THEN 'Cash' ELSE p_payment_method END,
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

/* My birthday: the day and month I gave, and where the gift stands. */
CREATE OR REPLACE FUNCTION public.my_birthday() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE b birthdays%ROWTYPE; today date := (now() AT TIME ZONE 'Africa/Douala')::date; last date; nxt date; free boolean; used boolean; days int := birthday_setting('days', 7);
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO b FROM birthdays WHERE user_id = auth.uid();
  IF b.user_id IS NOT NULL THEN
    last := last_birthday(b.month, b.day, today); used := birthday_used(auth.uid());
    free := today - last <= days AND last >= b.set_at::date + birthday_setting('wait_days', 30)::int AND NOT used;
    -- The first birthday from tomorrow on that is late enough after the date was given.
    nxt := (SELECT min(x.d) FROM (SELECT last_birthday(b.month, b.day, make_date(y, 12, 31)) AS d FROM generate_series(extract(year FROM today)::int, extract(year FROM today)::int + 2) y) x WHERE x.d > today AND x.d >= b.set_at::date + birthday_setting('wait_days', 30)::int);
  END IF;
  RETURN jsonb_build_object('on', birthday_open(), 'day', b.day, 'month', b.month, 'today', b.user_id IS NOT NULL AND last = today, 'gift', coalesce(free, false) AND birthday_pct(auth.uid()) > 0 AND birthday_spent() < birthday_setting('month_budget', 100000),
    'until', CASE WHEN free THEN last + days END, 'used', coalesce(used, false), 'kept', coalesce(b.kept_until > now(), false), 'next', nxt, 'share', birthday_pct(auth.uid()),
    'rides', paid_rides(auth.uid()), 'min_rides', birthday_setting('min_rides', 3), 'free_rides', birthday_setting('free_rides', 10), 'pct', birthday_setting('pct', 50), 'max', birthday_setting('max', 1000), 'free_max', birthday_setting('free_max', 2000), 'days', days, 'wait_days', birthday_setting('wait_days', 30));
END $$;
/* Given once. To change it: remove it and give it again, the 30 days start again. */
CREATE OR REPLACE FUNCTION public.set_birthday(p_day int, p_month int) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF p_day IS NULL OR p_month IS NULL OR p_month NOT BETWEEN 1 AND 12 OR p_day < 1 OR p_day > extract(day FROM make_date(2028, p_month, 1) + interval '1 month' - interval '1 day') THEN RAISE EXCEPTION 'BIRTHDAY_DATE: this day does not exist'; END IF;
  IF NOT EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'customer') THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  INSERT INTO birthdays (user_id, day, month) VALUES (auth.uid(), p_day, p_month) ON CONFLICT (user_id) DO NOTHING;
  IF NOT FOUND THEN RAISE EXCEPTION 'BIRTHDAY_SET: the date is already saved'; END IF;
  RETURN my_birthday();
END $$;
CREATE OR REPLACE FUNCTION public.remove_birthday() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  DELETE FROM birthdays WHERE user_id = auth.uid();
  RETURN my_birthday();
END $$;
/* One gift, one ride: the passenger can keep it for a longer trip. */
CREATE OR REPLACE FUNCTION public.keep_birthday_gift(p_keep boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  UPDATE birthdays SET kept_until = CASE WHEN p_keep THEN now() + interval '3 hours' END WHERE user_id = auth.uid();
END $$;
/* The morning of the birthday, for those who have a gift and accept offers. */
CREATE OR REPLACE FUNCTION public.wish_birthdays() RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE b record; n int := 0; today date := (now() AT TIME ZONE 'Africa/Douala')::date; free boolean;
BEGIN
  IF NOT birthday_open() THEN RETURN 0; END IF;
  FOR b IN SELECT x.*, p.language FROM birthdays x JOIN profiles p ON p.id = x.user_id AND p.role = 'customer' LEFT JOIN notification_preferences np ON np.user_id = x.user_id
    WHERE last_birthday(x.month, x.day, today) = today AND x.told_on IS DISTINCT FROM today AND today >= x.set_at::date + birthday_setting('wait_days', 30)::int AND coalesce(np.promotions, true) AND birthday_pct(x.user_id) > 0 AND NOT birthday_used(x.user_id) LOOP
    free := birthday_pct(b.user_id) = 100;
    PERFORM push_notify(b.user_id, CASE WHEN b.language = 'fr' THEN 'Joyeux anniversaire !' ELSE 'Happy birthday!' END,
      CASE WHEN b.language = 'fr' THEN CASE WHEN free THEN 'Une course vous est offerte cette semaine.' ELSE 'Une course à moitié prix vous attend cette semaine.' END
        ELSE CASE WHEN free THEN 'A ride is on us this week.' ELSE 'A half-price ride is waiting for you this week.' END END, '/', 'birthday', 720);
    UPDATE birthdays SET told_on = today WHERE user_id = b.user_id; n := n + 1;
  END LOOP;
  RETURN n;
END $$;
/* The team: the settings, what it costs, and how many gifts are coming. Counts only, never a name. */
CREATE OR REPLACE FUNCTION public.admin_birthday() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE today date := (now() AT TIME ZONE 'Africa/Douala')::date;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN (SELECT value FROM app_settings WHERE key = 'birthday') || jsonb_build_object('stats', (SELECT jsonb_build_object('dates', (SELECT count(*) FROM birthdays), 'spent', birthday_spent(),
      'used', (SELECT count(*) FROM promotion_uses u JOIN promotions p ON p.id = u.promotion_id WHERE p.auto_rule = 'birthday' AND u.state <> 'released' AND u.created_at >= date_trunc('month', now())),
      'coming', count(*), 'most', coalesce(sum(CASE WHEN share = 100 THEN birthday_setting('free_max', 2000) ELSE birthday_setting('max', 1000) END), 0))
    FROM (SELECT birthday_pct(b.user_id) AS share FROM birthdays b WHERE last_birthday(b.month, b.day, today + 30) > today AND last_birthday(b.month, b.day, today + 30) >= b.set_at::date + birthday_setting('wait_days', 30)::int) z WHERE share > 0));
END $$;
CREATE OR REPLACE FUNCTION public.admin_set_birthday(p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c jsonb := (SELECT value FROM app_settings WHERE key = 'birthday'); x record; v numeric;
BEGIN
  IF NOT is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  FOR x IN SELECT * FROM (VALUES ('pct', 10, 90), ('max', 100, 5000), ('min_rides', 1, 50), ('free_max', 100, 5000), ('free_rides', 3, 200), ('days', 0, 14), ('wait_days', 14, 90), ('month_budget', 0, 20000000)) t(k, lo, hi) LOOP
    CONTINUE WHEN p -> x.k IS NULL; v := (p ->> x.k)::numeric;
    IF v IS NULL OR v <> trunc(v) OR v NOT BETWEEN x.lo AND x.hi THEN RAISE EXCEPTION 'OUT_OF_RANGE: % is between % and %', x.k, x.lo, x.hi; END IF;
    IF x.k IN ('max', 'free_max') AND v % 50 <> 0 THEN RAISE EXCEPTION 'MAXIMUM: by steps of 50 FCFA'; END IF;
    c := jsonb_set(c, ARRAY[x.k], to_jsonb(v::int));
  END LOOP;
  IF p ? 'on' THEN c := jsonb_set(c, '{on}', to_jsonb(coalesce((p ->> 'on')::boolean, false))); END IF;
  UPDATE app_settings SET value = c, updated_at = now() WHERE key = 'birthday';
  PERFORM siem_log('admin_action', 'medium', auth.uid(), 'Birthday gift changed', c, 'audit');
  RETURN admin_birthday();
END $$;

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
      ('driver_earnings', 'driver_id', 'driver_earnings'), ('ride_reviews', 'reviewer_id', 'ride_reviews'), ('ride_votes', 'user_id', 'ride_votes'), ('club_memberships', 'user_id', 'mboa_club'), ('birthdays', 'user_id', 'birthday'), ('passenger_points', 'user_id', 'points'), ('corides', 'owner_id', 'corides'),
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

CREATE OR REPLACE FUNCTION public.anonymize_user(p_user uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE t text;
BEGIN
  DELETE FROM driver_pay_numbers WHERE driver_id = p_user;
  UPDATE direct_payments SET phone = '0', ref = NULL WHERE driver_id = p_user OR user_id = p_user;
  UPDATE profiles SET full_name = 'Deleted user', phone = '', vehicle_type = NULL, vehicle_plate = NULL,
                      city = NULL, region = NULL, is_online = false
  WHERE id = p_user;

  DELETE FROM driver_photos WHERE driver_id = p_user;
  DELETE FROM driver_loyalty WHERE driver_id = p_user; DELETE FROM passenger_points WHERE user_id = p_user; DELETE FROM birthdays WHERE user_id = p_user;
  DELETE FROM bus_runs WHERE driver_id = p_user;
  DELETE FROM bus_drivers WHERE driver_id = p_user;
  DELETE FROM owner_files WHERE owner_id = p_user;
  -- Carpool: people who counted on this person are told, and the names go.
  UPDATE corides SET status = 'cancelled' WHERE owner_id = p_user AND status IN ('open', 'full') AND departure_time > now() AND NOT EXISTS (SELECT 1 FROM coride_bookings b WHERE b.coride_id = corides.id AND b.status = 'confirmed');
  UPDATE corides SET owner_name = 'Deleted user', vehicle_info = '' WHERE owner_id = p_user;
  UPDATE coride_bookings SET passenger_name = 'Deleted user' WHERE passenger_id = p_user;
  DELETE FROM coride_alerts WHERE user_id = p_user; DELETE FROM care_next WHERE user_id = p_user;
  DELETE FROM ride_care c USING ride_requests r WHERE r.id = c.ride_id AND r.user_id = p_user;
  UPDATE driver_cancels SET reason = NULL WHERE driver_id = p_user;
  DELETE FROM ride_pay_requests WHERE requester_id = p_user;
  -- Data with no retention duty: deleted.
  FOREACH t IN ARRAY ARRAY['saved_places', 'user_locations', 'emergency_contacts',
                           'notification_preferences', 'user_languages', 'ride_quotes', 'business_trips', 'owner_cars', 'ride_owner_cars', 'own_car_drivers'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('DELETE FROM public.%I WHERE user_id = $1', t) USING p_user;
    END IF;
  END LOOP;

  -- Records kept for legal / accounting reasons: identity stripped.
  UPDATE ride_requests SET rider_name = NULL, rider_phone = NULL, pickup_note = NULL, pickup_landmark = NULL,
                           pickup_lat = NULL, pickup_lng = NULL, destination_lat = NULL, destination_lng = NULL
  WHERE user_id = p_user;
  UPDATE ride_requests SET driver_name = 'Deleted driver' WHERE driver_id = p_user;
  UPDATE payment_attempts SET phone = 'deleted' WHERE user_id = p_user;
  UPDATE sos_alerts SET user_name = 'Deleted user' WHERE user_id = p_user;
  UPDATE ride_reviews SET reviewer_name = 'Deleted user' WHERE reviewer_id = p_user;
  IF to_regclass('public.driver_applications') IS NOT NULL THEN
    UPDATE driver_applications SET full_name = 'Deleted user', phone = '' WHERE driver_id = p_user;
  END IF;
END;
$function$;

DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['promotion_use_once()', 'birthday_setting(text,numeric)', 'birthday_open()', 'last_birthday(int,int,date)', 'birthday_spent()', 'paid_rides(uuid,timestamptz)', 'birthday_pct(uuid)', 'birthday_off(uuid,text,int,timestamptz,text,boolean)', 'birthday_used(uuid)', 'wish_birthdays()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f); EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['my_birthday()', 'set_birthday(int,int)', 'remove_birthday()', 'keep_birthday_gift(boolean)', 'admin_birthday()', 'admin_set_birthday(jsonb)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f); EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated, service_role', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('mboa-birthdays', '5 8 * * *', 'SELECT public.wish_birthdays()');
  END IF;
END $$;

/* No right to write on a table without a rule that uses it (left on sos_alerts since its rules changed; nothing could be written with it). */
DO $$ DECLARE t record;
BEGIN
  FOR t IN SELECT c.relname, k FROM pg_class c, unnest(ARRAY['INSERT', 'UPDATE', 'DELETE']) k WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relrowsecurity AND has_table_privilege('authenticated', c.oid, k)
    AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname AND p.cmd IN (k, 'ALL')) LOOP
    EXECUTE format('REVOKE %s ON public.%I FROM authenticated', t.k, t.relname);
  END LOOP;
END $$;

-- A free ride is settled when it ends: the driver has nothing to collect and nothing to confirm.
CREATE OR REPLACE FUNCTION public.zz_free_ride_settled() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed' AND NEW.fare = 0 AND NEW.promo_amount > 0 THEN NEW.payment_status := 'paid'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.zz_free_ride_settled() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS zz_free_ride_settled ON public.ride_requests;
CREATE TRIGGER zz_free_ride_settled BEFORE UPDATE ON public.ride_requests FOR EACH ROW EXECUTE FUNCTION public.zz_free_ride_settled();

-- After several missed rides, cash is closed: a free ride has nothing to pay, so nothing to block.
CREATE OR REPLACE FUNCTION public.guard_cash_after_no_shows() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  -- Once the trip is over, any way to pay the driver is good.
  IF NEW.status <> 'completed' AND NEW.payment_method ILIKE 'cash%' AND NEW.booking_channel = 'app' AND NEW.user_id IS NOT NULL AND NOT (NEW.fare = 0 AND NEW.promo_amount > 0) AND cash_blocked_until(NEW.user_id) IS NOT NULL THEN
    RAISE EXCEPTION 'PREPAY_ONLY: after several missed rides, pay in advance with your wallet or a card';
  END IF;
  RETURN NEW;
END $$;
