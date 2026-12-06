-- Errands: market baskets (a shopper sends photos and prices before buying),
-- gas and drinking water from a catalogue (with reminders before they run
-- out), errands paid by someone else (family abroad pays, a relative in
-- Douala receives) and moving priced from a video.
--
-- Money: the customer's wallet holds the estimate plus a margin when the
-- errand is placed; the real total is charged after the customer approves the
-- basket (or at delivery for gas, water and moving) and the rest is released.
-- The driver advances the goods and is reimbursed in their wallet at delivery,
-- with their share of the delivery fee. Gas and water may be paid in cash.
--
-- Everything that moves money or status goes through SECURITY DEFINER
-- functions; clients only read their own rows.

-- ===========================================================================
-- 0. Settings (admin › Errands; figures are starting points to adjust)
-- ===========================================================================
INSERT INTO public.app_settings (key, value) VALUES ('errands', jsonb_build_object(
  'enabled', true,
  'delivery_base', 1000,          -- FCFA, first 2 km
  'delivery_per_km', 150,         -- FCFA per km after 2 km
  'default_km', 4,                -- when the shop's position is unknown
  'service_pct', 5,               -- % of the goods, market baskets
  'service_min', 300,             -- FCFA
  'hold_margin_pct', 15,          -- extra held above the estimate (prices move)
  'driver_commission_pct', 15,    -- MboaExpress share of the delivery fee
  'unknown_item_estimate', 1000,  -- FCFA when an item has no reference price
  'max_goods', 150000,            -- FCFA per basket
  'cash_kinds', jsonb_build_array('essentials'),
  'price_flag_pct', 25,           -- above the reference price by this much = flagged
  'app_url', 'https://mboaexpress.cm', -- tracking links sent by SMS (set to the live address)
  'moving', jsonb_build_object(
    'small_max_m3', 10, 'small', 25000,
    'medium_max_m3', 20, 'medium', 45000,
    'large', 70000,
    'helper', 5000, 'per_floor', 1500, 'base_km', 10, 'per_km', 500)
)) ON CONFLICT (key) DO NOTHING;

-- ===========================================================================
-- 1. Tables
-- ===========================================================================
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS errands_enabled boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.errand_catalog (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('gas', 'water', 'other')),
  name text NOT NULL,
  unit text NOT NULL DEFAULT '',
  price integer NOT NULL CHECK (price > 0),
  cycle_days integer NOT NULL DEFAULT 30 CHECK (cycle_days BETWEEN 1 AND 365),
  is_active boolean NOT NULL DEFAULT true,
  sort integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.errand_catalog ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Signed-in users read the catalogue" ON public.errand_catalog;
CREATE POLICY "Signed-in users read the catalogue" ON public.errand_catalog FOR SELECT TO authenticated USING (is_active OR public.is_admin());
DROP POLICY IF EXISTS "Admins manage the catalogue" ON public.errand_catalog;
CREATE POLICY "Admins manage the catalogue" ON public.errand_catalog FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Usual market prices, so customers can see when a price is unusually high.
CREATE TABLE IF NOT EXISTS public.market_prices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  unit text NOT NULL DEFAULT '',
  price integer NOT NULL CHECK (price > 0),
  city text NOT NULL DEFAULT 'Douala',
  aliases text[] NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (name, unit, city)
);
ALTER TABLE public.market_prices ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Signed-in users read market prices" ON public.market_prices;
CREATE POLICY "Signed-in users read market prices" ON public.market_prices FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "Admins manage market prices" ON public.market_prices;
CREATE POLICY "Admins manage market prices" ON public.market_prices FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE TABLE IF NOT EXISTS public.errands (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  customer_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('market', 'essentials', 'moving')),
  status text NOT NULL DEFAULT 'searching' CHECK (status IN ('searching', 'accepted', 'shopping', 'awaiting_approval', 'approved', 'delivering', 'delivered', 'cancelled')),
  channel text NOT NULL DEFAULT 'app' CHECK (channel IN ('app', 'whatsapp', 'sms')),
  for_someone_else boolean NOT NULL DEFAULT false,
  recipient_name text NOT NULL,
  recipient_phone text NOT NULL,
  address text NOT NULL,
  lat double precision,
  lng double precision,
  address_note text,
  market_name text,
  market_lat double precision,
  market_lng double precision,
  note text,
  scheduled_for timestamptz,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  driver_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  distance_km numeric(6,1),
  estimate integer NOT NULL DEFAULT 0,
  goods_total integer,
  delivery_fee integer NOT NULL DEFAULT 0,
  service_fee integer NOT NULL DEFAULT 0,
  hold_amount integer NOT NULL DEFAULT 0,
  charged_amount integer,
  driver_earning integer,
  commission integer,
  payment_method text NOT NULL DEFAULT 'wallet' CHECK (payment_method IN ('wallet', 'cash')),
  payment_status text NOT NULL DEFAULT 'held' CHECK (payment_status IN ('held', 'charged', 'released', 'cash_due', 'cash_paid', 'refunded')),
  receipt_path text,
  proof_path text,
  track_token text NOT NULL UNIQUE DEFAULT replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
  accepted_at timestamptz,
  approved_at timestamptz,
  picked_up_at timestamptz,
  delivered_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS errands_customer_idx ON public.errands (customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS errands_driver_idx ON public.errands (driver_id, created_at DESC);
CREATE INDEX IF NOT EXISTS errands_open_idx ON public.errands (created_at) WHERE status = 'searching';
ALTER TABLE public.errands ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.errand_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  errand_id uuid NOT NULL REFERENCES public.errands(id) ON DELETE CASCADE,
  position integer NOT NULL DEFAULT 0,
  name text NOT NULL,
  qty numeric(8,2) NOT NULL DEFAULT 1 CHECK (qty > 0),
  unit text NOT NULL DEFAULT '',
  catalog_id uuid REFERENCES public.errand_catalog(id) ON DELETE SET NULL,
  est_price integer NOT NULL DEFAULT 0,       -- for the whole line
  ref_price integer,                          -- usual price for the whole line
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'found', 'substituted', 'unavailable', 'declined')),
  actual_price integer,                       -- for the whole line, set by the shopper
  substitution text,
  photo_path text,
  price_flag boolean NOT NULL DEFAULT false,
  note text
);
CREATE INDEX IF NOT EXISTS errand_items_errand_idx ON public.errand_items (errand_id, position);
ALTER TABLE public.errand_items ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.errand_events (
  id bigserial PRIMARY KEY,
  errand_id uuid NOT NULL REFERENCES public.errands(id) ON DELETE CASCADE,
  at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL,
  note text
);
CREATE INDEX IF NOT EXISTS errand_events_errand_idx ON public.errand_events (errand_id, at);
ALTER TABLE public.errand_events ENABLE ROW LEVEL SECURITY;

-- The delivery code: only the customer sees it (and the recipient by SMS);
-- the driver types it at the door.
CREATE TABLE IF NOT EXISTS public.errand_codes (
  errand_id uuid PRIMARY KEY REFERENCES public.errands(id) ON DELETE CASCADE,
  code text NOT NULL,
  attempts integer NOT NULL DEFAULT 0
);
ALTER TABLE public.errand_codes ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.household_cycles (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('gas', 'water', 'other')),
  catalog_id uuid REFERENCES public.errand_catalog(id) ON DELETE SET NULL,
  address text, lat double precision, lng double precision,
  last_delivered_at timestamptz,
  avg_days numeric(6,1),
  next_due date,
  remind boolean NOT NULL DEFAULT true,
  last_reminded_at timestamptz,
  PRIMARY KEY (user_id, kind)
);
ALTER TABLE public.household_cycles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users read their household cycles" ON public.household_cycles;
CREATE POLICY "Users read their household cycles" ON public.household_cycles FOR SELECT TO authenticated USING (user_id = auth.uid());

ALTER TABLE public.wallet_transactions ADD COLUMN IF NOT EXISTS errand_id uuid REFERENCES public.errands(id) ON DELETE SET NULL;
ALTER TABLE public.channel_outbox ADD COLUMN IF NOT EXISTS errand_id uuid REFERENCES public.errands(id) ON DELETE CASCADE;

-- ===========================================================================
-- 2. Who may see what
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.errand_driver_ok(p_kind text, p_user uuid DEFAULT auth.uid()) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM profiles p
    WHERE p.id = p_user AND p.role IN ('driver', 'owner') AND p.provider_status IN ('approved', 'active')
      AND p.errands_enabled AND public.vehicle_kind(p.vehicle_type) IS NOT NULL
      AND (p_kind <> 'moving' OR coalesce(p.vehicle_type, '') ~* '(van|truck|camion|pick|fourgon|lorry)')
  );
$$;
REVOKE ALL ON FUNCTION public.errand_driver_ok(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.errand_driver_ok(text, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.can_see_errand(p_errand uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM errands e WHERE e.id = p_errand AND (
      e.customer_id = auth.uid() OR e.driver_id = auth.uid() OR public.is_admin()
      OR (e.status = 'searching' AND public.errand_driver_ok(e.kind))));
$$;
REVOKE ALL ON FUNCTION public.can_see_errand(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_see_errand(uuid) TO authenticated;

DROP POLICY IF EXISTS "Errand parties read errands" ON public.errands;
CREATE POLICY "Errand parties read errands" ON public.errands FOR SELECT TO authenticated
  USING (customer_id = auth.uid() OR driver_id = auth.uid() OR public.is_admin()
         OR (status = 'searching' AND public.errand_driver_ok(kind)));
DROP POLICY IF EXISTS "Errand parties read items" ON public.errand_items;
CREATE POLICY "Errand parties read items" ON public.errand_items FOR SELECT TO authenticated USING (public.can_see_errand(errand_id));
DROP POLICY IF EXISTS "Errand parties read events" ON public.errand_events;
CREATE POLICY "Errand parties read events" ON public.errand_events FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM errands e WHERE e.id = errand_id AND (e.customer_id = auth.uid() OR e.driver_id = auth.uid() OR public.is_admin())));
DROP POLICY IF EXISTS "Customers read their delivery codes" ON public.errand_codes;
CREATE POLICY "Customers read their delivery codes" ON public.errand_codes FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM errands e WHERE e.id = errand_id AND e.customer_id = auth.uid()));

-- Drivers switch errands on themselves, once approved.
CREATE OR REPLACE FUNCTION public.guard_errands_flag() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF public.is_client_request() AND NOT public.is_admin() AND NEW.errands_enabled AND NOT OLD.errands_enabled
     AND NOT (NEW.role IN ('driver', 'owner') AND NEW.provider_status IN ('approved', 'active')) THEN
    RAISE EXCEPTION 'NOT_APPROVED: errands are for approved drivers' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_errands_flag ON public.profiles;
CREATE TRIGGER guard_errands_flag BEFORE UPDATE OF errands_enabled ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_errands_flag();

-- Photos taken by the shopper (items, receipt, delivery proof): errand-photos/<errand id>/...
INSERT INTO storage.buckets (id, name, public) VALUES ('errand-photos', 'errand-photos', false) ON CONFLICT (id) DO NOTHING;
DROP POLICY IF EXISTS "Errand drivers upload photos" ON storage.objects;
CREATE POLICY "Errand drivers upload photos" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'errand-photos' AND EXISTS (
    SELECT 1 FROM public.errands e WHERE e.id::text = (storage.foldername(name))[1] AND e.driver_id = auth.uid()
      AND e.status IN ('accepted', 'shopping', 'awaiting_approval', 'approved', 'delivering')));
DROP POLICY IF EXISTS "Errand parties view photos" ON storage.objects;
CREATE POLICY "Errand parties view photos" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'errand-photos' AND EXISTS (
    SELECT 1 FROM public.errands e WHERE e.id::text = (storage.foldername(name))[1]
      AND (e.customer_id = auth.uid() OR e.driver_id = auth.uid() OR public.is_admin())));

-- ===========================================================================
-- 3. Prices
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.errand_setting(p_key text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT (SELECT value FROM app_settings WHERE key = 'errands') -> p_key;
$$;
REVOKE ALL ON FUNCTION public.errand_setting(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.round50(x numeric) RETURNS integer LANGUAGE sql IMMUTABLE AS $$
  SELECT (ceil(greatest(x, 0) / 50.0) * 50)::int;
$$;

-- Usual price of one unit of an item ("Riz", "tomates"), matched on name or aliases.
CREATE OR REPLACE FUNCTION public.market_ref(p_name text, p_city text DEFAULT 'Douala')
RETURNS TABLE (price integer, unit text, name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT m.price, m.unit, m.name FROM market_prices m
  WHERE m.city = coalesce(p_city, 'Douala')
    AND (public.fold_place(p_name) LIKE '%' || public.fold_place(m.name) || '%'
         OR EXISTS (SELECT 1 FROM unnest(m.aliases) a WHERE length(a) > 2 AND public.fold_place(p_name) LIKE '%' || public.fold_place(a) || '%'))
  ORDER BY length(m.name) DESC LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.market_ref(text, text) FROM PUBLIC, anon, authenticated;

/** Prices a list: catalogue price, else the usual market price, else the
 *  customer's or AI's guess (capped), else a default. */
CREATE OR REPLACE FUNCTION public.errand_price_items(p_kind text, p_items jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  it jsonb; out jsonb := '[]'::jsonb; nm text; q numeric; cat errand_catalog%ROWTYPE; ref record;
  est int; refp int; unknown int := coalesce((public.errand_setting('unknown_item_estimate'))::int, 1000); src text; n int := 0;
BEGIN
  IF jsonb_typeof(p_items) <> 'array' THEN RAISE EXCEPTION 'ITEMS_REQUIRED'; END IF;
  FOR it IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    n := n + 1;
    IF n > 40 THEN RAISE EXCEPTION 'TOO_MANY_ITEMS: 40 at most'; END IF;
    nm := left(trim(coalesce(it ->> 'name', '')), 80);
    q := least(greatest(coalesce(NULLIF(it ->> 'qty', '')::numeric, 1), 0.1), 999);
    cat := NULL; refp := NULL; src := 'guess';
    IF nullif(it ->> 'catalog_id', '') IS NOT NULL THEN
      SELECT * INTO cat FROM errand_catalog WHERE id = (it ->> 'catalog_id')::uuid AND is_active;
      IF cat.id IS NULL THEN RAISE EXCEPTION 'CATALOG_ITEM_UNAVAILABLE'; END IF;
      nm := cat.name;
    ELSIF p_kind = 'essentials' THEN
      RAISE EXCEPTION 'CATALOG_ONLY: gas and water come from the catalogue';
    END IF;
    IF nm = '' THEN CONTINUE; END IF;
    IF cat.id IS NOT NULL THEN
      est := round(cat.price * q)::int; refp := est; src := 'catalog';
    ELSE
      SELECT * INTO ref FROM public.market_ref(nm);
      IF ref.price IS NOT NULL THEN
        refp := round(ref.price * q)::int; est := refp; src := 'market';
      ELSE
        est := least(greatest(coalesce(NULLIF(it ->> 'est_price', '')::numeric, 0), 0), 100000)::int;
        IF est = 0 THEN est := round(unknown * q)::int; src := 'default'; END IF;
      END IF;
    END IF;
    out := out || jsonb_build_object('name', nm, 'qty', q, 'unit', left(coalesce(it ->> 'unit', cat.unit, ''), 20),
      'catalog_id', cat.id, 'est_price', est, 'ref_price', refp, 'source', src, 'note', left(nullif(trim(coalesce(it ->> 'note', '')), ''), 200));
  END LOOP;
  IF jsonb_array_length(out) = 0 THEN RAISE EXCEPTION 'ITEMS_REQUIRED: add at least one item'; END IF;
  RETURN out;
END $$;
REVOKE ALL ON FUNCTION public.errand_price_items(text, jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.moving_price(p_details jsonb, p_km numeric) RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE m jsonb := public.errand_setting('moving'); vol numeric; truck int; helpers int; floors int;
BEGIN
  vol := least(greatest(coalesce(NULLIF(p_details ->> 'volume_m3', '')::numeric, 0), 0.5), 80);
  truck := CASE WHEN vol <= (m ->> 'small_max_m3')::numeric THEN (m ->> 'small')::int
                WHEN vol <= (m ->> 'medium_max_m3')::numeric THEN (m ->> 'medium')::int
                ELSE (m ->> 'large')::int END;
  helpers := least(greatest(coalesce(NULLIF(p_details ->> 'helpers', '')::int, 2), 0), 8);
  floors := least(greatest(coalesce(NULLIF(p_details ->> 'floors_from', '')::int, 0), 0), 20)
          + least(greatest(coalesce(NULLIF(p_details ->> 'floors_to', '')::int, 0), 0), 20);
  RETURN public.round50(truck + helpers * (m ->> 'helper')::int + floors * (m ->> 'per_floor')::int
    + greatest(coalesce(p_km, 0) - (m ->> 'base_km')::numeric, 0) * (m ->> 'per_km')::int);
END $$;
REVOKE ALL ON FUNCTION public.moving_price(jsonb, numeric) FROM PUBLIC, anon, authenticated;

/** Everything the customer sees before confirming. */
CREATE OR REPLACE FUNCTION public.errand_compute(p jsonb, p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  k text := coalesce(p ->> 'kind', 'market'); items jsonb := '[]'::jsonb; goods int := 0; km numeric;
  dfee int; sfee int; hold int; margin int := coalesce((public.errand_setting('hold_margin_pct'))::int, 15);
  la double precision := NULLIF(p ->> 'lat', '')::double precision; ln double precision := NULLIF(p ->> 'lng', '')::double precision;
  mla double precision := NULLIF(p ->> 'market_lat', '')::double precision; mln double precision := NULLIF(p ->> 'market_lng', '')::double precision;
  d jsonb := coalesce(p -> 'details', '{}'::jsonb); bal int; cash jsonb := public.errand_setting('cash_kinds');
BEGIN
  IF k NOT IN ('market', 'essentials', 'moving') THEN RAISE EXCEPTION 'INVALID_KIND'; END IF;
  IF k = 'moving' THEN
    mla := NULLIF(d ->> 'from_lat', '')::double precision; mln := NULLIF(d ->> 'from_lng', '')::double precision;
  ELSE
    items := public.errand_price_items(k, coalesce(p -> 'items', '[]'::jsonb));
    SELECT coalesce(sum((x ->> 'est_price')::int), 0) INTO goods FROM jsonb_array_elements(items) x;
    IF goods > coalesce((public.errand_setting('max_goods'))::int, 150000) THEN RAISE EXCEPTION 'BASKET_TOO_LARGE'; END IF;
  END IF;
  km := CASE WHEN la IS NOT NULL AND ln IS NOT NULL AND mla IS NOT NULL AND mln IS NOT NULL
             THEN round(public.distance_km(mla, mln, la, ln)::numeric * 1.3, 1)  -- road ≈ 1.3 × straight line
             ELSE coalesce((public.errand_setting('default_km'))::numeric, 4) END;
  IF k = 'moving' THEN
    IF km > 300 THEN RAISE EXCEPTION 'TOO_FAR'; END IF;
    dfee := public.moving_price(d, km); sfee := 0; hold := dfee;
  ELSE
    IF km > 40 THEN RAISE EXCEPTION 'TOO_FAR: errands are delivered within the city'; END IF;
    dfee := public.round50((public.errand_setting('delivery_base'))::int + greatest(km - 2, 0) * (public.errand_setting('delivery_per_km'))::int);
    sfee := CASE WHEN k = 'market' THEN greatest((public.errand_setting('service_min'))::int, public.round50(goods * (public.errand_setting('service_pct'))::numeric / 100)) ELSE 0 END;
    hold := CASE WHEN k = 'market' THEN public.round50(goods * (100 + margin) / 100.0) ELSE goods END + dfee + sfee;
  END IF;
  SELECT coalesce(wallet_balance, 0)::int INTO bal FROM profiles WHERE id = p_user;
  RETURN jsonb_build_object('kind', k, 'items', items, 'estimate', goods, 'distance_km', km, 'delivery_fee', dfee, 'service_fee', sfee,
    'total_estimate', goods + dfee + sfee, 'hold', hold, 'wallet_balance', coalesce(bal, 0),
    'cash_allowed', coalesce(cash ? k, false), 'margin_pct', CASE WHEN k = 'market' THEN margin ELSE 0 END);
END $$;
REVOKE ALL ON FUNCTION public.errand_compute(jsonb, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.errand_quote(p jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  RETURN public.errand_compute(p, auth.uid());
END $$;
REVOKE ALL ON FUNCTION public.errand_quote(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.errand_quote(jsonb) TO authenticated;

-- ===========================================================================
-- 4. Money helpers (server only)
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.errand_ref(p_prefix text, p_id uuid) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT p_prefix || '-' || upper(substr(replace(p_id::text, '-', ''), 1, 12));
$$;

CREATE OR REPLACE FUNCTION public.errand_wallet(p_user uuid, p_errand uuid, p_direction text, p_amount int, p_ref text, p_method text, p_desc text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN RETURN; END IF;
  IF p_direction = 'debit' THEN
    UPDATE profiles SET wallet_balance = wallet_balance - p_amount WHERE id = p_user AND wallet_balance >= p_amount;
    IF NOT FOUND THEN RAISE EXCEPTION 'INSUFFICIENT_WALLET_BALANCE'; END IF;
  ELSE
    UPDATE profiles SET wallet_balance = coalesce(wallet_balance, 0) + p_amount WHERE id = p_user;
  END IF;
  INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description, errand_id)
  VALUES (p_user, p_direction, p_method, p_amount, 'completed', p_ref, left(p_desc, 300), p_errand);
END $$;
REVOKE ALL ON FUNCTION public.errand_wallet(uuid, uuid, text, int, text, text, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.errand_log(p_errand uuid, p_kind text, p_note text DEFAULT NULL) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO errand_events (errand_id, kind, note) VALUES (p_errand, p_kind, left(p_note, 300));
$$;
REVOKE ALL ON FUNCTION public.errand_log(uuid, text, text) FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- 5. Placing and cancelling (customer)
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.errand_create_for(p_user uuid, p jsonb, p_channel text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  q jsonb; e errands%ROWTYPE; pr profiles%ROWTYPE; it jsonb; pos int := 0; v_code text; pay text;
  other boolean := coalesce((p ->> 'for_someone_else')::boolean, false);
  rname text; rphone text; addr text := left(trim(coalesce(p ->> 'address', '')), 200); sched timestamptz;
BEGIN
  IF coalesce((public.errand_setting('enabled'))::boolean, true) IS NOT TRUE THEN RAISE EXCEPTION 'ERRANDS_PAUSED'; END IF;
  SELECT * INTO pr FROM profiles WHERE id = p_user;
  IF pr.id IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF public.is_isolated(p_user) THEN RAISE EXCEPTION 'RESTRICTED: account restricted' USING ERRCODE = '42501'; END IF;
  IF addr = '' THEN RAISE EXCEPTION 'ADDRESS_REQUIRED'; END IF;
  IF (SELECT count(*) FROM errands WHERE customer_id = p_user AND status NOT IN ('delivered', 'cancelled')) >= 3 THEN
    RAISE EXCEPTION 'TOO_MANY_ACTIVE: finish or cancel an errand first';
  END IF;
  rname := left(trim(coalesce(CASE WHEN other THEN p ->> 'recipient_name' END, pr.full_name, '')), 80);
  rphone := left(regexp_replace(coalesce(CASE WHEN other THEN p ->> 'recipient_phone' END, pr.phone, ''), '[^\d+]', '', 'g'), 20);
  IF other AND (rname = '' OR length(regexp_replace(rphone, '\D', '', 'g')) < 8) THEN RAISE EXCEPTION 'RECIPIENT_REQUIRED: name and phone of the person receiving'; END IF;
  IF length(regexp_replace(rphone, '\D', '', 'g')) < 8 THEN RAISE EXCEPTION 'PHONE_REQUIRED: add your phone number in your profile'; END IF;
  sched := NULLIF(p ->> 'scheduled_for', '')::timestamptz;
  IF sched IS NOT NULL AND (sched < now() - interval '5 minutes' OR sched > now() + interval '60 days') THEN RAISE EXCEPTION 'INVALID_DATE'; END IF;

  q := public.errand_compute(p, p_user);
  pay := CASE WHEN p ->> 'payment_method' = 'cash' THEN 'cash' ELSE 'wallet' END;
  IF pay = 'cash' AND NOT (q ->> 'cash_allowed')::boolean THEN RAISE EXCEPTION 'CASH_NOT_ALLOWED: this errand is paid from the wallet'; END IF;
  IF pay = 'cash' AND other THEN RAISE EXCEPTION 'CASH_NOT_ALLOWED: an errand paid for someone else is paid from the wallet'; END IF;

  LOOP
    v_code := 'E-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
    EXIT WHEN NOT EXISTS (SELECT 1 FROM errands x WHERE x.code = v_code);
  END LOOP;

  INSERT INTO errands (code, customer_id, kind, channel, for_someone_else, recipient_name, recipient_phone, address, lat, lng, address_note,
    market_name, market_lat, market_lng, note, scheduled_for, details, distance_km, estimate, delivery_fee, service_fee, hold_amount,
    payment_method, payment_status)
  VALUES (v_code, p_user, q ->> 'kind', p_channel, other, rname, rphone, addr,
    NULLIF(p ->> 'lat', '')::double precision, NULLIF(p ->> 'lng', '')::double precision, left(nullif(trim(coalesce(p ->> 'address_note', '')), ''), 200),
    left(nullif(trim(coalesce(CASE WHEN q ->> 'kind' = 'moving' THEN p -> 'details' ->> 'from_address' ELSE p ->> 'market_name' END, '')), ''), 120),
    NULLIF(CASE WHEN q ->> 'kind' = 'moving' THEN p -> 'details' ->> 'from_lat' ELSE p ->> 'market_lat' END, '')::double precision,
    NULLIF(CASE WHEN q ->> 'kind' = 'moving' THEN p -> 'details' ->> 'from_lng' ELSE p ->> 'market_lng' END, '')::double precision,
    left(nullif(trim(coalesce(p ->> 'note', '')), ''), 500), sched,
    CASE WHEN q ->> 'kind' = 'moving' THEN jsonb_strip_nulls(jsonb_build_object(
      'volume_m3', least(greatest(coalesce(NULLIF(p -> 'details' ->> 'volume_m3', '')::numeric, 0.5), 0.5), 80),
      'helpers', least(greatest(coalesce(NULLIF(p -> 'details' ->> 'helpers', '')::int, 2), 0), 8),
      'floors_from', NULLIF(p -> 'details' ->> 'floors_from', '')::int, 'floors_to', NULLIF(p -> 'details' ->> 'floors_to', '')::int,
      'inventory', CASE WHEN jsonb_typeof(p -> 'details' -> 'inventory') = 'array' THEN (SELECT jsonb_agg(x) FROM (SELECT x FROM jsonb_array_elements(p -> 'details' -> 'inventory') x LIMIT 60) s) END,
      'ai_summary', left(p -> 'details' ->> 'ai_summary', 500))) ELSE '{}'::jsonb END,
    (q ->> 'distance_km')::numeric, (q ->> 'estimate')::int, (q ->> 'delivery_fee')::int, (q ->> 'service_fee')::int,
    CASE WHEN pay = 'cash' THEN 0 ELSE (q ->> 'hold')::int END, pay, CASE WHEN pay = 'cash' THEN 'cash_due' ELSE 'held' END)
  RETURNING * INTO e;

  FOR it IN SELECT * FROM jsonb_array_elements(q -> 'items') LOOP
    pos := pos + 1;
    INSERT INTO errand_items (errand_id, position, name, qty, unit, catalog_id, est_price, ref_price, note)
    VALUES (e.id, pos, it ->> 'name', (it ->> 'qty')::numeric, coalesce(it ->> 'unit', ''), NULLIF(it ->> 'catalog_id', '')::uuid,
            (it ->> 'est_price')::int, NULLIF(it ->> 'ref_price', '')::int, it ->> 'note');
  END LOOP;

  IF pay = 'wallet' THEN
    PERFORM public.errand_wallet(p_user, e.id, 'debit', e.hold_amount, public.errand_ref('ERH', e.id), 'MboaExpress Wallet',
      'Errand ' || e.code || ': amount held (' || CASE e.kind WHEN 'market' THEN 'market basket' WHEN 'essentials' THEN 'gas / water' ELSE 'moving' END || ')');
  END IF;
  INSERT INTO errand_codes (errand_id, code) VALUES (e.id, lpad((floor(random() * 10000))::int::text, 4, '0'));
  PERFORM public.errand_log(e.id, 'created', CASE WHEN other THEN 'For ' || rname ELSE NULL END);
  RETURN jsonb_build_object('id', e.id, 'code', e.code, 'hold', e.hold_amount, 'track_token', e.track_token, 'payment_status', e.payment_status);
END $$;
REVOKE ALL ON FUNCTION public.errand_create_for(uuid, jsonb, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.create_errand(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  RETURN public.errand_create_for(auth.uid(), p, 'app');
END $$;
REVOKE ALL ON FUNCTION public.create_errand(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_errand(jsonb) TO authenticated;

/** Refunds whatever the customer paid for an errand that will not happen. */
CREATE OR REPLACE FUNCTION public.errand_refund(p_errand uuid, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e errands%ROWTYPE; paid int;
BEGIN
  SELECT * INTO e FROM errands WHERE id = p_errand FOR UPDATE;
  SELECT coalesce(sum(CASE WHEN direction = 'debit' THEN amount ELSE -amount END), 0) INTO paid
    FROM wallet_transactions WHERE errand_id = p_errand AND user_id = e.customer_id AND status = 'completed';
  IF paid > 0 THEN
    PERFORM public.errand_wallet(e.customer_id, e.id, 'credit', paid, public.errand_ref('ERC', e.id), 'Refund', 'Errand ' || e.code || ' cancelled: refund');
  END IF;
  UPDATE errands SET status = 'cancelled', cancelled_at = now(), cancel_reason = left(p_reason, 200),
    payment_status = CASE WHEN payment_method = 'cash' THEN payment_status WHEN paid > 0 THEN 'refunded' ELSE 'released' END, updated_at = now()
  WHERE id = p_errand;
END $$;
REVOKE ALL ON FUNCTION public.errand_refund(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.cancel_errand(p_errand uuid, p_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e errands%ROWTYPE;
BEGIN
  SELECT * INTO e FROM errands WHERE id = p_errand AND customer_id = auth.uid() FOR UPDATE;
  IF e.id IS NULL THEN RAISE EXCEPTION 'ERRAND_NOT_FOUND'; END IF;
  -- Once the basket is approved the shopper has paid for the goods.
  IF e.status NOT IN ('searching', 'accepted', 'shopping', 'awaiting_approval') OR (e.kind <> 'market' AND e.status <> 'searching' AND e.picked_up_at IS NOT NULL) THEN
    RAISE EXCEPTION 'TOO_LATE: the goods are already bought; contact support';
  END IF;
  PERFORM public.errand_refund(e.id, coalesce(p_reason, 'Cancelled by the customer'));
  PERFORM public.errand_log(e.id, 'cancelled', 'By the customer');
  RETURN jsonb_build_object('status', 'cancelled');
END $$;
REVOKE ALL ON FUNCTION public.cancel_errand(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_errand(uuid, text) TO authenticated;

-- ===========================================================================
-- 6. Shopper (driver) flow
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.accept_errand(p_errand uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e errands%ROWTYPE;
BEGIN
  SELECT * INTO e FROM errands WHERE id = p_errand FOR UPDATE;
  IF e.id IS NULL OR e.status <> 'searching' THEN RAISE EXCEPTION 'ERRAND_TAKEN: someone else took it'; END IF;
  IF e.customer_id = auth.uid() THEN RAISE EXCEPTION 'OWN_ERRAND'; END IF;
  IF NOT public.errand_driver_ok(e.kind) THEN RAISE EXCEPTION 'NOT_ALLOWED: switch on Errands (approved drivers)' USING ERRCODE = '42501'; END IF;
  IF EXISTS (SELECT 1 FROM errands WHERE driver_id = auth.uid() AND status NOT IN ('delivered', 'cancelled')) THEN
    RAISE EXCEPTION 'ACTIVE_ERRAND: finish your current errand first';
  END IF;
  UPDATE errands SET driver_id = auth.uid(), status = 'accepted', accepted_at = now(), updated_at = now() WHERE id = e.id;
  PERFORM public.errand_log(e.id, 'accepted', (SELECT split_part(full_name, ' ', 1) FROM profiles WHERE id = auth.uid()));
  RETURN jsonb_build_object('status', 'accepted');
END $$;
REVOKE ALL ON FUNCTION public.accept_errand(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_errand(uuid) TO authenticated;

/** The driver gives an errand back before buying anything. */
CREATE OR REPLACE FUNCTION public.release_errand(p_errand uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e errands%ROWTYPE;
BEGIN
  SELECT * INTO e FROM errands WHERE id = p_errand AND driver_id = auth.uid() FOR UPDATE;
  IF e.id IS NULL THEN RAISE EXCEPTION 'ERRAND_NOT_FOUND'; END IF;
  IF e.status NOT IN ('accepted', 'shopping', 'awaiting_approval') THEN RAISE EXCEPTION 'TOO_LATE: the goods are bought; deliver them or call support'; END IF;
  UPDATE errand_items SET status = 'pending', actual_price = NULL, photo_path = NULL, substitution = NULL, price_flag = false
   WHERE errand_id = e.id AND status <> 'declined';
  UPDATE errands SET driver_id = NULL, status = 'searching', accepted_at = NULL, goods_total = NULL, updated_at = now() WHERE id = e.id;
  PERFORM public.errand_log(e.id, 'released', 'Back to the queue');
  RETURN jsonb_build_object('status', 'searching');
END $$;
REVOKE ALL ON FUNCTION public.release_errand(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.release_errand(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.start_errand_shopping(p_errand uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e errands%ROWTYPE;
BEGIN
  SELECT * INTO e FROM errands WHERE id = p_errand AND driver_id = auth.uid() FOR UPDATE;
  IF e.id IS NULL THEN RAISE EXCEPTION 'ERRAND_NOT_FOUND'; END IF;
  IF e.kind <> 'market' OR e.status <> 'accepted' THEN RAISE EXCEPTION 'INVALID_STEP'; END IF;
  UPDATE errands SET status = 'shopping', updated_at = now() WHERE id = e.id;
  PERFORM public.errand_log(e.id, 'shopping', e.market_name);
  RETURN jsonb_build_object('status', 'shopping');
END $$;
REVOKE ALL ON FUNCTION public.start_errand_shopping(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_errand_shopping(uuid) TO authenticated;

/** One line of the basket: found (price for the line, photo), replaced, or unavailable. */
CREATE OR REPLACE FUNCTION public.update_errand_item(p_item uuid, p_status text, p_price integer DEFAULT NULL, p_photo text DEFAULT NULL, p_substitution text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE i errand_items%ROWTYPE; e errands%ROWTYPE; flag int := coalesce((public.errand_setting('price_flag_pct'))::int, 25);
BEGIN
  SELECT * INTO i FROM errand_items WHERE id = p_item FOR UPDATE;
  SELECT * INTO e FROM errands WHERE id = i.errand_id AND driver_id = auth.uid() FOR UPDATE;
  IF e.id IS NULL THEN RAISE EXCEPTION 'ERRAND_NOT_FOUND'; END IF;
  IF e.status NOT IN ('shopping', 'awaiting_approval') THEN RAISE EXCEPTION 'INVALID_STEP: prices are set while shopping'; END IF;
  IF i.status = 'declined' THEN RAISE EXCEPTION 'DECLINED: the customer removed this item'; END IF;
  IF p_status NOT IN ('found', 'substituted', 'unavailable', 'pending') THEN RAISE EXCEPTION 'INVALID_STATUS'; END IF;
  IF p_status IN ('found', 'substituted') AND (p_price IS NULL OR p_price <= 0 OR p_price > 200000) THEN RAISE EXCEPTION 'PRICE_REQUIRED'; END IF;
  IF p_status = 'substituted' AND coalesce(trim(p_substitution), '') = '' THEN RAISE EXCEPTION 'SUBSTITUTION_REQUIRED: say what you found instead'; END IF;
  IF p_photo IS NOT NULL AND p_photo NOT LIKE e.id::text || '/%' THEN RAISE EXCEPTION 'INVALID_PHOTO'; END IF;
  UPDATE errand_items SET status = p_status,
    actual_price = CASE WHEN p_status IN ('found', 'substituted') THEN p_price END,
    photo_path = coalesce(p_photo, photo_path),
    substitution = CASE WHEN p_status = 'substituted' THEN left(trim(p_substitution), 120) END,
    price_flag = p_status IN ('found', 'substituted') AND ref_price IS NOT NULL AND p_price > ref_price * (100 + flag) / 100.0
  WHERE id = p_item;
  -- A change after sending the basket asks the customer again.
  IF e.status = 'awaiting_approval' THEN UPDATE errands SET status = 'shopping', updated_at = now() WHERE id = e.id; END IF;
  RETURN jsonb_build_object('ok', true);
END $$;
REVOKE ALL ON FUNCTION public.update_errand_item(uuid, text, integer, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_errand_item(uuid, text, integer, text, text) TO authenticated;

/** Sends the priced basket to the customer for approval, before paying the sellers. */
CREATE OR REPLACE FUNCTION public.submit_errand_basket(p_errand uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e errands%ROWTYPE; total int; open_items int; found_items int;
BEGIN
  SELECT * INTO e FROM errands WHERE id = p_errand AND driver_id = auth.uid() FOR UPDATE;
  IF e.id IS NULL THEN RAISE EXCEPTION 'ERRAND_NOT_FOUND'; END IF;
  IF e.status <> 'shopping' THEN RAISE EXCEPTION 'INVALID_STEP'; END IF;
  SELECT count(*) FILTER (WHERE status = 'pending'), count(*) FILTER (WHERE status IN ('found', 'substituted')),
         coalesce(sum(actual_price) FILTER (WHERE status IN ('found', 'substituted')), 0)
    INTO open_items, found_items, total FROM errand_items WHERE errand_id = e.id;
  IF open_items > 0 THEN RAISE EXCEPTION 'ITEMS_PENDING: mark every item found, replaced or unavailable'; END IF;
  IF found_items = 0 THEN RAISE EXCEPTION 'NOTHING_FOUND: cancel the errand with support if nothing is available'; END IF;
  UPDATE errands SET status = 'awaiting_approval', goods_total = total, updated_at = now() WHERE id = e.id;
  PERFORM public.errand_log(e.id, 'basket_sent', total || ' FCFA');
  RETURN jsonb_build_object('status', 'awaiting_approval', 'goods_total', total);
END $$;
REVOKE ALL ON FUNCTION public.submit_errand_basket(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_errand_basket(uuid) TO authenticated;

/** The customer removes an item from the sent basket (too expensive, wrong one). */
CREATE OR REPLACE FUNCTION public.decline_errand_item(p_item uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE i errand_items%ROWTYPE; e errands%ROWTYPE;
BEGIN
  SELECT * INTO i FROM errand_items WHERE id = p_item FOR UPDATE;
  SELECT * INTO e FROM errands WHERE id = i.errand_id AND customer_id = auth.uid() FOR UPDATE;
  IF e.id IS NULL THEN RAISE EXCEPTION 'ERRAND_NOT_FOUND'; END IF;
  IF e.status NOT IN ('searching', 'accepted', 'shopping', 'awaiting_approval') THEN RAISE EXCEPTION 'TOO_LATE'; END IF;
  UPDATE errand_items SET status = 'declined', actual_price = NULL, price_flag = false WHERE id = p_item;
  IF e.status = 'awaiting_approval' THEN
    UPDATE errands SET goods_total = (SELECT coalesce(sum(actual_price), 0) FROM errand_items WHERE errand_id = e.id AND status IN ('found', 'substituted')), updated_at = now()
     WHERE id = e.id;
  END IF;
  PERFORM public.errand_log(e.id, 'item_declined', i.name);
  RETURN jsonb_build_object('ok', true);
END $$;
REVOKE ALL ON FUNCTION public.decline_errand_item(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.decline_errand_item(uuid) TO authenticated;

/** Captures the real total: releases what was held too much, or charges the difference. */
CREATE OR REPLACE FUNCTION public.errand_capture(p_errand uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e errands%ROWTYPE; final int;
BEGIN
  SELECT * INTO e FROM errands WHERE id = p_errand FOR UPDATE;
  final := coalesce(e.goods_total, e.estimate) + e.delivery_fee + e.service_fee;
  IF e.payment_method = 'cash' THEN
    UPDATE errands SET charged_amount = final WHERE id = e.id;
    RETURN final;
  END IF;
  IF e.payment_status <> 'held' THEN RETURN coalesce(e.charged_amount, final); END IF;
  IF final > e.hold_amount THEN
    PERFORM public.errand_wallet(e.customer_id, e.id, 'debit', final - e.hold_amount, public.errand_ref('ERX', e.id), 'MboaExpress Wallet',
      'Errand ' || e.code || ': difference above the amount held');
  ELSIF final < e.hold_amount THEN
    PERFORM public.errand_wallet(e.customer_id, e.id, 'credit', e.hold_amount - final, public.errand_ref('ERR', e.id), 'Release',
      'Errand ' || e.code || ': unused part of the amount held');
  END IF;
  UPDATE errands SET charged_amount = final, payment_status = 'charged', updated_at = now() WHERE id = e.id;
  RETURN final;
END $$;
REVOKE ALL ON FUNCTION public.errand_capture(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.approve_errand(p_errand uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e errands%ROWTYPE;
BEGIN
  SELECT * INTO e FROM errands WHERE id = p_errand AND customer_id = auth.uid() FOR UPDATE;
  IF e.id IS NULL THEN RAISE EXCEPTION 'ERRAND_NOT_FOUND'; END IF;
  RETURN public.errand_approve_for(e.id);
END $$;

CREATE OR REPLACE FUNCTION public.errand_approve_for(p_errand uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e errands%ROWTYPE; final int;
BEGIN
  SELECT * INTO e FROM errands WHERE id = p_errand FOR UPDATE;
  IF e.status <> 'awaiting_approval' THEN RAISE EXCEPTION 'INVALID_STEP: nothing to approve'; END IF;
  IF NOT EXISTS (SELECT 1 FROM errand_items WHERE errand_id = e.id AND status IN ('found', 'substituted')) THEN RAISE EXCEPTION 'NOTHING_TO_BUY'; END IF;
  UPDATE errands SET goods_total = (SELECT coalesce(sum(actual_price), 0) FROM errand_items WHERE errand_id = e.id AND status IN ('found', 'substituted')),
    service_fee = CASE WHEN kind = 'market' THEN greatest((public.errand_setting('service_min'))::int,
      public.round50((SELECT coalesce(sum(actual_price), 0) FROM errand_items WHERE errand_id = e.id AND status IN ('found', 'substituted')) * (public.errand_setting('service_pct'))::numeric / 100)) ELSE service_fee END
  WHERE id = e.id;
  final := public.errand_capture(e.id);
  UPDATE errands SET status = 'approved', approved_at = now(), updated_at = now() WHERE id = e.id;
  PERFORM public.errand_log(e.id, 'approved', final || ' FCFA');
  RETURN jsonb_build_object('status', 'approved', 'charged', final);
END $$;
REVOKE ALL ON FUNCTION public.errand_approve_for(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.approve_errand(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_errand(uuid) TO authenticated;

/** Bought (market) or picked up (gas, water, moving): on the way. */
CREATE OR REPLACE FUNCTION public.start_errand_delivery(p_errand uuid, p_receipt text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e errands%ROWTYPE;
BEGIN
  SELECT * INTO e FROM errands WHERE id = p_errand AND driver_id = auth.uid() FOR UPDATE;
  IF e.id IS NULL THEN RAISE EXCEPTION 'ERRAND_NOT_FOUND'; END IF;
  IF NOT ((e.kind = 'market' AND e.status = 'approved') OR (e.kind <> 'market' AND e.status = 'accepted')) THEN RAISE EXCEPTION 'INVALID_STEP'; END IF;
  IF p_receipt IS NOT NULL AND p_receipt NOT LIKE e.id::text || '/%' THEN RAISE EXCEPTION 'INVALID_PHOTO'; END IF;
  UPDATE errands SET status = 'delivering', picked_up_at = now(), receipt_path = coalesce(p_receipt, receipt_path), updated_at = now() WHERE id = e.id;
  PERFORM public.errand_log(e.id, 'delivering', NULL);
  RETURN jsonb_build_object('status', 'delivering');
END $$;
REVOKE ALL ON FUNCTION public.start_errand_delivery(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_errand_delivery(uuid, text) TO authenticated;

/** At the door: the recipient's 4-digit code, a photo, then the driver is paid. */
CREATE OR REPLACE FUNCTION public.complete_errand(p_errand uuid, p_code text, p_proof text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e errands%ROWTYPE; c errand_codes%ROWTYPE; final int; share int; pct int := coalesce((public.errand_setting('driver_commission_pct'))::int, 15);
  cat errand_catalog%ROWTYPE; cyc household_cycles%ROWTYPE; gap numeric;
BEGIN
  SELECT * INTO e FROM errands WHERE id = p_errand AND driver_id = auth.uid() FOR UPDATE;
  IF e.id IS NULL THEN RAISE EXCEPTION 'ERRAND_NOT_FOUND'; END IF;
  IF e.status <> 'delivering' THEN RAISE EXCEPTION 'INVALID_STEP'; END IF;
  SELECT * INTO c FROM errand_codes WHERE errand_id = e.id FOR UPDATE;
  IF c.attempts >= 5 THEN RAISE EXCEPTION 'CODE_LOCKED: call support to confirm the delivery'; END IF;
  IF c.code IS DISTINCT FROM regexp_replace(coalesce(p_code, ''), '\D', '', 'g') THEN
    UPDATE errand_codes SET attempts = attempts + 1 WHERE errand_id = e.id;
    RAISE EXCEPTION 'WRONG_CODE: ask the recipient for the 4-digit delivery code';
  END IF;
  IF p_proof IS NOT NULL AND p_proof NOT LIKE e.id::text || '/%' THEN RAISE EXCEPTION 'INVALID_PHOTO'; END IF;

  IF e.kind <> 'market' THEN UPDATE errands SET goods_total = estimate WHERE id = e.id; END IF;
  final := public.errand_capture(e.id);
  SELECT * INTO e FROM errands WHERE id = e.id;
  share := e.delivery_fee - round(e.delivery_fee * pct / 100.0)::int;
  UPDATE errands SET status = 'delivered', delivered_at = now(), proof_path = coalesce(p_proof, proof_path),
    driver_earning = share, commission = (e.delivery_fee - share) + e.service_fee,
    payment_status = CASE WHEN payment_method = 'cash' THEN 'cash_paid' ELSE payment_status END, updated_at = now()
  WHERE id = e.id;
  IF e.payment_method = 'wallet' THEN
    -- Reimburse the goods the driver paid for, plus their share of the fee.
    PERFORM public.errand_wallet(e.driver_id, e.id, 'credit', coalesce(e.goods_total, 0) + share, public.errand_ref('ERP', e.id), 'Errand earning',
      'Errand ' || e.code || CASE WHEN e.kind = 'market' THEN ': goods ' || coalesce(e.goods_total, 0) || ' + delivery ' || share ELSE ': ' || share END || ' FCFA');
  END IF;
  PERFORM public.errand_log(e.id, 'delivered', NULL);

  -- Gas and water: learn the household's rhythm for reminders.
  IF e.kind = 'essentials' THEN
    FOR cat IN SELECT c2.* FROM errand_items i JOIN errand_catalog c2 ON c2.id = i.catalog_id WHERE i.errand_id = e.id AND c2.kind IN ('gas', 'water') LOOP
      SELECT * INTO cyc FROM household_cycles WHERE user_id = e.customer_id AND kind = cat.kind;
      gap := CASE WHEN cyc.last_delivered_at IS NOT NULL THEN extract(epoch FROM now() - cyc.last_delivered_at) / 86400 END;
      INSERT INTO household_cycles (user_id, kind, catalog_id, address, lat, lng, last_delivered_at, avg_days, next_due)
      VALUES (e.customer_id, cat.kind, cat.id, e.address, e.lat, e.lng, now(), cat.cycle_days, (now() + make_interval(days => cat.cycle_days))::date)
      ON CONFLICT (user_id, kind) DO UPDATE SET catalog_id = EXCLUDED.catalog_id, address = EXCLUDED.address, lat = EXCLUDED.lat, lng = EXCLUDED.lng,
        last_delivered_at = now(),
        avg_days = CASE WHEN gap BETWEEN 2 AND 180 THEN round(coalesce(household_cycles.avg_days, cat.cycle_days) * 0.6 + gap * 0.4, 1) ELSE coalesce(household_cycles.avg_days, cat.cycle_days) END,
        next_due = (now() + make_interval(days => (CASE WHEN gap BETWEEN 2 AND 180 THEN round(coalesce(household_cycles.avg_days, cat.cycle_days) * 0.6 + gap * 0.4) ELSE coalesce(household_cycles.avg_days, cat.cycle_days) END)::int))::date;
    END LOOP;
  END IF;
  RETURN jsonb_build_object('status', 'delivered', 'charged', final, 'earning', share + CASE WHEN e.payment_method = 'wallet' THEN coalesce(e.goods_total, 0) ELSE 0 END);
END $$;
REVOKE ALL ON FUNCTION public.complete_errand(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_errand(uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.errand_driver_location(p_errand uuid)
RETURNS TABLE (lat double precision, lng double precision, heading double precision, kind text, updated_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN QUERY
    SELECT l.latitude, l.longitude, l.heading, public.vehicle_kind(p.vehicle_type), l.updated_at
      FROM errands e JOIN profiles p ON p.id = e.driver_id JOIN user_locations l ON l.user_id = e.driver_id
     WHERE e.id = p_errand AND (e.customer_id = auth.uid() OR public.is_admin()) AND e.status NOT IN ('searching', 'delivered', 'cancelled');
END $$;
REVOKE ALL ON FUNCTION public.errand_driver_location(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.errand_driver_location(uuid) TO authenticated;

-- ===========================================================================
-- 7. Admin
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.admin_cancel_errand(p_errand uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e errands%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO e FROM errands WHERE id = p_errand FOR UPDATE;
  IF e.id IS NULL OR e.status IN ('delivered', 'cancelled') THEN RAISE EXCEPTION 'ERRAND_NOT_FOUND'; END IF;
  IF coalesce(trim(p_reason), '') = '' THEN RAISE EXCEPTION 'REASON_REQUIRED'; END IF;
  PERFORM public.errand_refund(e.id, p_reason);
  PERFORM public.errand_log(e.id, 'cancelled', 'By MboaExpress: ' || p_reason);
  RETURN jsonb_build_object('status', 'cancelled');
END $$;
REVOKE ALL ON FUNCTION public.admin_cancel_errand(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_cancel_errand(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_errand_settings(p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE cur jsonb := (SELECT value FROM app_settings WHERE key = 'errands'); k text; v jsonb;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  FOR k, v IN SELECT * FROM jsonb_each(coalesce(p_value, '{}'::jsonb)) LOOP
    IF NOT cur ? k THEN RAISE EXCEPTION 'UNKNOWN_SETTING %', k; END IF;
    IF k = 'enabled' AND jsonb_typeof(v) <> 'boolean' THEN RAISE EXCEPTION 'INVALID_SETTING %', k; END IF;
    IF k IN ('delivery_base', 'delivery_per_km', 'default_km', 'service_pct', 'service_min', 'hold_margin_pct', 'driver_commission_pct', 'unknown_item_estimate', 'max_goods', 'price_flag_pct')
       AND (jsonb_typeof(v) <> 'number' OR v::numeric < 0 OR v::numeric > 1000000
            OR (k IN ('service_pct', 'hold_margin_pct', 'driver_commission_pct', 'price_flag_pct') AND v::numeric > 100)) THEN
      RAISE EXCEPTION 'INVALID_SETTING %', k;
    END IF;
    IF k = 'moving' AND jsonb_typeof(v) <> 'object' THEN RAISE EXCEPTION 'INVALID_SETTING %', k; END IF;
    IF k = 'app_url' AND (jsonb_typeof(v) <> 'string' OR v #>> '{}' !~ '^https://[^\s/]+') THEN RAISE EXCEPTION 'INVALID_SETTING %', k; END IF;
    IF k = 'cash_kinds' AND jsonb_typeof(v) <> 'array' THEN RAISE EXCEPTION 'INVALID_SETTING %', k; END IF;
  END LOOP;
  UPDATE app_settings SET value = cur || p_value, updated_at = now() WHERE key = 'errands';
  RETURN cur || p_value;
END $$;
REVOKE ALL ON FUNCTION public.admin_errand_settings(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_errand_settings(jsonb) TO authenticated;

/** The parts of the settings customers and drivers need on screen. */
CREATE OR REPLACE FUNCTION public.errand_public_settings() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN public.is_admin() THEN value ELSE jsonb_build_object(
    'enabled', value -> 'enabled', 'hold_margin_pct', value -> 'hold_margin_pct', 'service_pct', value -> 'service_pct',
    'cash_kinds', value -> 'cash_kinds', 'price_flag_pct', value -> 'price_flag_pct', 'moving', value -> 'moving') END
  FROM app_settings WHERE key = 'errands';
$$;
REVOKE ALL ON FUNCTION public.errand_public_settings() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.errand_public_settings() TO authenticated;

-- ===========================================================================
-- 8. Recipient's page (?errand=<token>) and messages
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.errand_public(p_token text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'code', e.code, 'kind', e.kind, 'status', e.status, 'recipient', split_part(e.recipient_name, ' ', 1),
    'from', split_part(p.full_name, ' ', 1), 'address', split_part(e.address, ',', 1), 'scheduled_for', e.scheduled_for,
    'driver', CASE WHEN e.driver_id IS NOT NULL THEN split_part(d.full_name, ' ', 1) END,
    'items', (SELECT jsonb_agg(jsonb_build_object('name', coalesce(i.substitution, i.name), 'qty', i.qty, 'unit', i.unit, 'status', i.status) ORDER BY i.position)
              FROM errand_items i WHERE i.errand_id = e.id AND i.status <> 'declined'),
    'updated_at', e.updated_at, 'delivered_at', e.delivered_at)
  FROM errands e JOIN profiles p ON p.id = e.customer_id LEFT JOIN profiles d ON d.id = e.driver_id
  WHERE length(coalesce(p_token, '')) = 64 AND e.track_token = p_token AND e.created_at > now() - interval '30 days';
$$;
REVOKE ALL ON FUNCTION public.errand_public(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.errand_public(text) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.errand_notify() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  base text := rtrim(coalesce(public.errand_setting('app_url') #>> '{}', 'https://mboaexpress.cm'), '/');
  payer text; v_code text; msg text; to_phone text; drv text;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NULL; END IF;
  SELECT split_part(full_name, ' ', 1) INTO payer FROM profiles WHERE id = NEW.customer_id;
  SELECT split_part(full_name, ' ', 1) INTO drv FROM profiles WHERE id = NEW.driver_id;
  SELECT c.code INTO v_code FROM errand_codes c WHERE c.errand_id = NEW.id;

  -- The person receiving, when someone else paid (e.g. family abroad).
  IF NEW.for_someone_else THEN
    msg := CASE NEW.status
      WHEN 'accepted' THEN format('MboaExpress: %s a commandé des courses pour vous (%s). %s s''en occupe. Code de livraison : %s (à donner au livreur seulement). Suivi : %s/?errand=%s',
                                  payer, NEW.code, coalesce(drv, 'Un livreur'), v_code, base, NEW.track_token)
      WHEN 'delivering' THEN format('MboaExpress: vos courses (%s) sont en route. Code de livraison : %s.', NEW.code, v_code)
      WHEN 'delivered' THEN format('MboaExpress: courses %s livrées. Merci !', NEW.code)
      WHEN 'cancelled' THEN format('MboaExpress: la commande %s a été annulée.', NEW.code)
      ELSE NULL END;
    IF msg IS NOT NULL THEN
      INSERT INTO channel_outbox (channel, phone, body, errand_id) VALUES ('sms', public.channel_phone(NEW.recipient_phone), msg, NEW.id);
    END IF;
  END IF;

  -- Customers who ordered by WhatsApp or SMS hear back on the same channel.
  IF NEW.channel IN ('whatsapp', 'sms') THEN
    SELECT phone INTO to_phone FROM profiles WHERE id = NEW.customer_id;
    msg := CASE NEW.status
      WHEN 'accepted' THEN format('MboaExpress: %s accepted errand %s.', coalesce(drv, 'A shopper'), NEW.code)
      WHEN 'awaiting_approval' THEN format('MboaExpress: basket for %s is ready: %s FCFA of goods (+ %s delivery and service). Reply OK to approve, or open the app to see the photos.',
                                           NEW.code, NEW.goods_total, NEW.delivery_fee + NEW.service_fee)
      WHEN 'delivering' THEN format('MboaExpress: errand %s is on its way. Delivery code: %s.', NEW.code, v_code)
      WHEN 'delivered' THEN format('MboaExpress: errand %s delivered. Charged %s FCFA. Thank you!', NEW.code, coalesce(NEW.charged_amount, 0))
      WHEN 'cancelled' THEN format('MboaExpress: errand %s cancelled. Any amount held is back in your wallet.', NEW.code)
      ELSE NULL END;
    IF msg IS NOT NULL AND coalesce(to_phone, '') <> '' THEN
      INSERT INTO channel_outbox (channel, phone, body, errand_id) VALUES (NEW.channel, public.channel_phone(to_phone), msg, NEW.id);
    END IF;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS errand_notify ON public.errands;
CREATE TRIGGER errand_notify AFTER UPDATE OF status ON public.errands FOR EACH ROW EXECUTE FUNCTION public.errand_notify();

-- ===========================================================================
-- 9. Gas and water reminders (daily, 9:00 in Douala)
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.set_household_reminder(p_kind text, p_remind boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  UPDATE household_cycles SET remind = p_remind WHERE user_id = auth.uid() AND kind = p_kind;
  RETURN jsonb_build_object('ok', FOUND);
END $$;
REVOKE ALL ON FUNCTION public.set_household_reminder(text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_household_reminder(text, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.queue_household_reminders() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r record; n int := 0; chan text;
BEGIN
  FOR r IN
    SELECT h.*, p.phone, p.full_name, c.name AS item
      FROM household_cycles h JOIN profiles p ON p.id = h.user_id LEFT JOIN errand_catalog c ON c.id = h.catalog_id
     WHERE h.remind AND h.next_due IS NOT NULL AND h.next_due <= current_date + 2
       AND (h.last_reminded_at IS NULL OR h.last_reminded_at < h.next_due - 3)
       AND coalesce(p.phone, '') <> ''
       AND NOT EXISTS (SELECT 1 FROM errands e WHERE e.customer_id = h.user_id AND e.kind = 'essentials' AND e.status NOT IN ('delivered', 'cancelled'))
  LOOP
    chan := CASE WHEN EXISTS (SELECT 1 FROM channel_sessions s WHERE s.channel = 'whatsapp' AND s.phone = public.channel_phone(r.phone)) THEN 'whatsapp' ELSE 'sms' END;
    INSERT INTO channel_outbox (channel, phone, body) VALUES (chan, public.channel_phone(r.phone),
      format('MboaExpress: %s, votre %s arrive bientôt à sa fin (vers le %s). Livraison chez vous ? Répondez %s, ou commandez dans l''app.',
             split_part(r.full_name, ' ', 1), CASE r.kind WHEN 'gas' THEN 'bouteille de gaz' WHEN 'water' THEN 'eau' ELSE coalesce(r.item, 'commande') END,
             to_char(r.next_due, 'DD/MM'), CASE r.kind WHEN 'gas' THEN 'GAZ' WHEN 'water' THEN 'EAU' ELSE 'COURSES' END));
    UPDATE household_cycles SET last_reminded_at = now() WHERE user_id = r.user_id AND kind = r.kind;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.queue_household_reminders() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.queue_household_reminders() TO service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('mboa-household-reminders', '0 8 * * *', 'SELECT public.queue_household_reminders()');
  END IF;
END $$;

-- ===========================================================================
-- 10. Ordering by WhatsApp / SMS (service role only)
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.channel_errand_quote(p_phone text, p jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.channel_user(p_phone);
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'NOT_REGISTERED'; END IF;
  RETURN public.errand_compute(p, uid);
END $$;
CREATE OR REPLACE FUNCTION public.channel_errand_create(p_phone text, p_channel text, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := public.channel_user(p_phone); r jsonb;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'NOT_REGISTERED'; END IF;
  IF p_channel NOT IN ('whatsapp', 'sms') THEN RAISE EXCEPTION 'INVALID_CHANNEL'; END IF;
  r := public.errand_create_for(uid, p - 'for_someone_else', p_channel);
  RETURN r || jsonb_build_object('delivery_code', (SELECT code FROM errand_codes WHERE errand_id = (r ->> 'id')::uuid));
END $$;
CREATE OR REPLACE FUNCTION public.channel_errand_status(p_phone text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('code', e.code, 'kind', e.kind, 'status', e.status, 'goods_total', e.goods_total, 'estimate', e.estimate,
           'fees', e.delivery_fee + e.service_fee, 'driver', split_part(d.full_name, ' ', 1), 'delivery_code', c.code,
           'items', (SELECT string_agg(coalesce(i.substitution, i.name) || CASE WHEN i.actual_price IS NOT NULL THEN ' ' || i.actual_price ELSE '' END
                                       || CASE i.status WHEN 'unavailable' THEN ' (—)' ELSE '' END, ', ' ORDER BY i.position)
                     FROM errand_items i WHERE i.errand_id = e.id AND i.status <> 'declined'))
  FROM errands e LEFT JOIN profiles d ON d.id = e.driver_id LEFT JOIN errand_codes c ON c.errand_id = e.id
  WHERE e.customer_id = public.channel_user(p_phone) AND e.status NOT IN ('delivered', 'cancelled')
  ORDER BY e.created_at DESC LIMIT 1;
$$;
CREATE OR REPLACE FUNCTION public.channel_errand_approve(p_phone text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE eid uuid;
BEGIN
  SELECT id INTO eid FROM errands WHERE customer_id = public.channel_user(p_phone) AND status = 'awaiting_approval' ORDER BY created_at DESC LIMIT 1;
  IF eid IS NULL THEN RETURN NULL; END IF;
  RETURN public.errand_approve_for(eid);
END $$;
CREATE OR REPLACE FUNCTION public.channel_catalog(p_kind text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'unit', unit, 'price', price) ORDER BY sort, name), '[]'::jsonb)
  FROM errand_catalog WHERE is_active AND kind = p_kind;
$$;
REVOKE ALL ON FUNCTION public.channel_errand_quote(text, jsonb), public.channel_errand_create(text, text, jsonb), public.channel_errand_status(text),
  public.channel_errand_approve(text), public.channel_catalog(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.channel_errand_quote(text, jsonb), public.channel_errand_create(text, text, jsonb), public.channel_errand_status(text),
  public.channel_errand_approve(text), public.channel_catalog(text) TO service_role;

-- Live updates in the app.
DO $$ DECLARE t text; BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH t IN ARRAY ARRAY['errands', 'errand_items'] LOOP
      IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
      END IF;
    END LOOP;
  END IF;
END $$;
