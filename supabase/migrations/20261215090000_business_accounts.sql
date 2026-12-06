-- Business accounts (partners)
--
-- 1. A fourth account type chosen at sign-up: 'partner' (supermarkets,
--    bakeries, restaurants, bars, pharmacies…). A business account runs its
--    shop only: it cannot book rides or errands, share seats, or apply to
--    drive (enforced here, not only hidden in the app).
-- 2. A business profile fitted to the kind of business (vendors.profile),
--    shown to customers as badges and used in the contract.
-- 3. Products that need care: age_restricted (alcohol, tobacco: the customer
--    confirms they are 18+, the courier checks ID at the door) and
--    prescription (prescription medicines: shown, never sold in the app).

-- 1. Account type ------------------------------------------------------------
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_role_check CHECK (role IN ('customer', 'driver', 'owner', 'admin', 'partner'));

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  requested text := lower(coalesce(NEW.raw_user_meta_data->>'role', 'customer'));
  terms text := NEW.raw_user_meta_data->>'accepted_terms_version';
  display_name text := left(trim(COALESCE(
    NULLIF(trim(NEW.raw_user_meta_data->>'full_name'), ''),
    NULLIF(trim(NEW.raw_user_meta_data->>'name'), ''),
    NULLIF(trim(concat_ws(' ', NEW.raw_user_meta_data->>'given_name', NEW.raw_user_meta_data->>'family_name')), ''),
    'New User')), 120);
BEGIN
  INSERT INTO public.profiles (id, full_name, phone, role)
  VALUES (
    NEW.id,
    display_name,
    COALESCE(NEW.raw_user_meta_data->>'phone', ''),
    CASE WHEN requested IN ('customer', 'driver', 'owner', 'partner') THEN requested ELSE 'customer' END
  )
  ON CONFLICT (id) DO NOTHING;

  IF coalesce(trim(terms), '') <> '' THEN
    INSERT INTO public.consents (user_id, purpose, version, granted)
    VALUES (NEW.id, 'terms', left(terms, 40), true), (NEW.id, 'privacy_notice', left(terms, 40), true);
  END IF;
  RETURN NEW;
END;
$$;

/** Business accounts run their shop only. */
CREATE OR REPLACE FUNCTION public.block_business_account() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE uid uuid := NULLIF(to_jsonb(NEW) ->> TG_ARGV[0], '')::uuid;
BEGIN
  IF uid IS NOT NULL AND EXISTS (SELECT 1 FROM profiles WHERE id = uid AND role = 'partner') THEN
    RAISE EXCEPTION 'BUSINESS_ACCOUNT: business accounts run their shop only; use a personal account for rides, errands or driving' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.block_business_account() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT * FROM (VALUES
    ('ride_requests', 'user_id'), ('errands', 'customer_id'), ('corides', 'owner_id'), ('coride_bookings', 'passenger_id'),
    ('driver_applications', 'driver_id'), ('provider_applications', 'user_id'), ('verification_cases', 'driver_id')
  ) AS v(tbl, col) LOOP
    IF to_regclass('public.' || t.tbl) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS block_business_account ON public.%I', t.tbl);
      EXECUTE format('CREATE TRIGGER block_business_account BEFORE INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION public.block_business_account(%L)', t.tbl, t.col);
    END IF;
  END LOOP;
END $$;

/**
 * Switch an account between personal and business while it is unused, e.g.
 * someone who signed up with Google and then chose "Business".
 */
CREATE OR REPLACE FUNCTION public.set_account_type(p_type text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE me profiles%ROWTYPE;
BEGIN
  SELECT * INTO me FROM profiles WHERE id = auth.uid();
  IF me.id IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF p_type NOT IN ('customer', 'partner') THEN RAISE EXCEPTION 'INVALID_TYPE'; END IF;
  IF me.role = p_type THEN RETURN p_type; END IF;
  IF me.role NOT IN ('customer', 'partner') THEN RAISE EXCEPTION 'NOT_ALLOWED: drivers, owners and admins keep their account type' USING ERRCODE = '42501'; END IF;
  IF p_type = 'partner' AND (
       coalesce(me.wallet_balance, 0) <> 0
    OR EXISTS (SELECT 1 FROM ride_requests WHERE user_id = me.id)
    OR EXISTS (SELECT 1 FROM errands WHERE customer_id = me.id)
    OR EXISTS (SELECT 1 FROM wallet_transactions WHERE user_id = me.id)
    OR (to_regclass('public.driver_applications') IS NOT NULL AND EXISTS (SELECT 1 FROM driver_applications WHERE driver_id = me.id))) THEN
    RAISE EXCEPTION 'ACCOUNT_IN_USE: this account already has rides, errands or wallet activity; create a separate business account';
  END IF;
  IF p_type = 'customer' AND EXISTS (SELECT 1 FROM vendor_members WHERE user_id = me.id) THEN
    RAISE EXCEPTION 'ACCOUNT_IN_USE: this account runs a shop';
  END IF;
  UPDATE profiles SET role = p_type WHERE id = me.id;
  RETURN p_type;
END $$;
REVOKE ALL ON FUNCTION public.set_account_type(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_account_type(text) TO authenticated;

-- 2. Business profile ----------------------------------------------------------
ALTER TABLE public.vendors ADD COLUMN IF NOT EXISTS profile jsonb NOT NULL DEFAULT '{}'::jsonb;

/** Keeps a profile small and flat: text, numbers, yes/no and short lists. */
CREATE OR REPLACE FUNCTION public.clean_vendor_profile(p jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT coalesce(jsonb_object_agg(k, CASE jsonb_typeof(v)
           WHEN 'string' THEN to_jsonb(left(v #>> '{}', 300))
           WHEN 'array' THEN (SELECT coalesce(jsonb_agg(to_jsonb(left(x #>> '{}', 60))), '[]'::jsonb)
                              FROM (SELECT x FROM jsonb_array_elements(v) x WHERE jsonb_typeof(x) = 'string' LIMIT 20) s)
           ELSE v END), '{}'::jsonb)
  FROM (SELECT k, v FROM jsonb_each(CASE WHEN jsonb_typeof(p) = 'object' THEN p ELSE '{}'::jsonb END) AS e(k, v)
        WHERE k ~ '^[a-z_]{1,40}$' AND jsonb_typeof(v) IN ('string', 'number', 'boolean', 'array') LIMIT 40) f;
$$;

CREATE OR REPLACE FUNCTION public.update_vendor_profile(p_vendor uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_vendor_member(p_vendor, true) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  UPDATE vendors SET
    description = CASE WHEN p ? 'description' THEN left(nullif(trim(p ->> 'description'), ''), 500) ELSE description END,
    opening_hours = CASE WHEN p ? 'opening_hours' THEN left(nullif(trim(p ->> 'opening_hours'), ''), 120) ELSE opening_hours END,
    phone = CASE WHEN length(regexp_replace(coalesce(p ->> 'phone', ''), '\D', '', 'g')) >= 8 THEN left(regexp_replace(p ->> 'phone', '[^\d+]', '', 'g'), 20) ELSE phone END,
    prep_minutes = CASE WHEN p ? 'prep_minutes' THEN least(greatest((p ->> 'prep_minutes')::int, 5), 180) ELSE prep_minutes END,
    min_order = CASE WHEN p ? 'min_order' THEN least(greatest((p ->> 'min_order')::int, 0), 500000) ELSE min_order END,
    logo_path = CASE WHEN p ? 'logo_path' AND (p ->> 'logo_path') LIKE p_vendor::text || '/%' THEN p ->> 'logo_path' ELSE logo_path END,
    is_open = CASE WHEN p ? 'is_open' THEN (p ->> 'is_open')::boolean AND status = 'active' ELSE is_open END,
    profile = CASE WHEN p ? 'profile' THEN public.clean_vendor_profile(p -> 'profile') ELSE profile END,
    -- Before the contract is signed the business may still correct its identity.
    name = CASE WHEN p ? 'name' AND status IN ('applied', 'contract_draft') AND length(trim(p ->> 'name')) >= 2 THEN left(trim(p ->> 'name'), 80) ELSE name END,
    address = CASE WHEN p ? 'address' AND status IN ('applied', 'contract_draft') AND length(trim(p ->> 'address')) >= 3 THEN left(trim(p ->> 'address'), 200) ELSE address END,
    rccm = CASE WHEN p ? 'rccm' AND status IN ('applied', 'contract_draft') THEN left(nullif(trim(p ->> 'rccm'), ''), 60) ELSE rccm END,
    niu = CASE WHEN p ? 'niu' AND status IN ('applied', 'contract_draft') THEN left(nullif(trim(p ->> 'niu'), ''), 30) ELSE niu END,
    updated_at = now()
  WHERE id = p_vendor;
  RETURN jsonb_build_object('ok', true);
END $$;
REVOKE ALL ON FUNCTION public.update_vendor_profile(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_vendor_profile(uuid, jsonb) TO authenticated;

-- The contract assistant also reads the business profile.
CREATE OR REPLACE FUNCTION public.vendor_contract_context(p_vendor uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v vendors%ROWTYPE; s jsonb := (SELECT value FROM app_settings WHERE key = 'vendors');
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v FROM vendors WHERE id = p_vendor;
  IF v.id IS NULL THEN RAISE EXCEPTION 'VENDOR_NOT_FOUND'; END IF;
  RETURN jsonb_build_object(
    'vendor', jsonb_build_object('name', v.name, 'category', v.category, 'address', v.address, 'city', v.city, 'phone', v.phone, 'email', v.email,
      'contact_name', v.contact_name, 'contact_title', v.contact_title, 'rccm', v.rccm, 'niu', v.niu, 'opening_hours', v.opening_hours),
    'profile', v.profile,
    'terms', jsonb_build_object('commission_pct', v.commission_pct, 'payout_frequency', v.payout_frequency, 'min_payout', s -> 'min_payout',
      'prep_minutes', v.prep_minutes, 'clauses', s -> 'clauses'),
    'company', s -> 'company', 'language', v.contract_language,
    'next_version', coalesce((SELECT max(version) FROM vendor_contracts WHERE vendor_id = v.id), 0) + 1);
END $$;
REVOKE ALL ON FUNCTION public.vendor_contract_context(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vendor_contract_context(uuid) TO authenticated;

-- 3. Products that need care ----------------------------------------------------
ALTER TABLE public.vendor_products ADD COLUMN IF NOT EXISTS age_restricted boolean NOT NULL DEFAULT false;
ALTER TABLE public.vendor_products ADD COLUMN IF NOT EXISTS prescription boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.vendor_quote(p jsonb, p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v vendors%ROWTYPE; it jsonb; pr vendor_products%ROWTYPE; items jsonb := '[]'::jsonb; goods int := 0; q numeric; km numeric; dfee int; n int := 0;
  la double precision := NULLIF(p ->> 'lat', '')::double precision; ln double precision := NULLIF(p ->> 'lng', '')::double precision; bal int;
  adults boolean := false;
BEGIN
  IF EXISTS (SELECT 1 FROM profiles WHERE id = p_user AND role = 'partner') THEN
    RAISE EXCEPTION 'BUSINESS_ACCOUNT: business accounts cannot place orders; use a personal account' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v FROM vendors WHERE id = NULLIF(p ->> 'vendor_id', '')::uuid;
  IF v.id IS NULL OR v.status <> 'active' THEN RAISE EXCEPTION 'VENDOR_UNAVAILABLE'; END IF;
  IF NOT v.is_open THEN RAISE EXCEPTION 'VENDOR_CLOSED: this shop is closed right now'; END IF;
  FOR it IN SELECT * FROM jsonb_array_elements(coalesce(p -> 'items', '[]'::jsonb)) LOOP
    n := n + 1;
    IF n > 50 THEN RAISE EXCEPTION 'TOO_MANY_ITEMS'; END IF;
    SELECT * INTO pr FROM vendor_products WHERE id = NULLIF(it ->> 'product_id', '')::uuid AND vendor_id = v.id;
    IF pr.id IS NULL OR NOT pr.is_available THEN RAISE EXCEPTION 'PRODUCT_UNAVAILABLE: %', coalesce(pr.name, 'an item'); END IF;
    IF pr.prescription THEN RAISE EXCEPTION 'PRESCRIPTION_ONLY: % is sold at the pharmacy with a prescription only', pr.name; END IF;
    IF pr.age_restricted THEN adults := true; END IF;
    q := least(greatest(round(coalesce(NULLIF(it ->> 'qty', '')::numeric, 1)), 1), 99);
    goods := goods + (pr.price * q)::int;
    items := items || jsonb_build_object('product_id', pr.id, 'name', pr.name, 'qty', q, 'unit', pr.unit, 'est_price', (pr.price * q)::int, 'note', left(nullif(trim(coalesce(it ->> 'note', '')), ''), 200));
  END LOOP;
  IF n = 0 THEN RAISE EXCEPTION 'ITEMS_REQUIRED'; END IF;
  IF goods < v.min_order THEN RAISE EXCEPTION 'MIN_ORDER: minimum order % FCFA', v.min_order; END IF;
  IF goods > coalesce((public.errand_setting('max_goods'))::int, 150000) THEN RAISE EXCEPTION 'BASKET_TOO_LARGE'; END IF;
  km := CASE WHEN la IS NOT NULL AND ln IS NOT NULL AND v.lat IS NOT NULL AND v.lng IS NOT NULL THEN round(public.distance_km(v.lat, v.lng, la, ln)::numeric * 1.3, 1)
             ELSE coalesce((public.errand_setting('default_km'))::numeric, 4) END;
  IF km > 40 THEN RAISE EXCEPTION 'TOO_FAR: this shop does not deliver that far'; END IF;
  dfee := public.round50((public.errand_setting('delivery_base'))::int + greatest(km - 2, 0) * (public.errand_setting('delivery_per_km'))::int);
  SELECT coalesce(wallet_balance, 0)::int INTO bal FROM profiles WHERE id = p_user;
  RETURN jsonb_build_object('kind', 'vendor', 'vendor', jsonb_build_object('id', v.id, 'name', v.name, 'address', v.address, 'lat', v.lat, 'lng', v.lng, 'prep_minutes', v.prep_minutes),
    'items', items, 'estimate', goods, 'distance_km', km, 'delivery_fee', dfee, 'service_fee', 0, 'total_estimate', goods + dfee, 'hold', goods + dfee,
    'wallet_balance', coalesce(bal, 0), 'cash_allowed', false, 'margin_pct', 0, 'age_restricted', adults);
END $$;
REVOKE ALL ON FUNCTION public.vendor_quote(jsonb, uuid) FROM PUBLIC, anon, authenticated;

-- Placing an order with 18+ items needs the customer's confirmation; the
-- errand is then marked so the courier checks ID at the door.
CREATE OR REPLACE FUNCTION public.vendor_order_age_check() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e errands%ROWTYPE;
BEGIN
  IF NEW.product_id IS NULL OR NOT EXISTS (SELECT 1 FROM vendor_products WHERE id = NEW.product_id AND age_restricted) THEN RETURN NEW; END IF;
  SELECT * INTO e FROM errands WHERE id = NEW.errand_id;
  IF coalesce((e.details ->> 'age_check')::boolean, false) THEN RETURN NEW; END IF;
  IF NOT coalesce(current_setting('mboa.age_confirmed', true), '') = 'on' THEN
    RAISE EXCEPTION 'AGE_CONFIRMATION_REQUIRED: confirm you are 18 or older for this order';
  END IF;
  UPDATE errands SET details = coalesce(details, '{}'::jsonb) || '{"age_check": true}'::jsonb WHERE id = NEW.errand_id;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS vendor_order_age_check ON public.errand_items;
CREATE TRIGGER vendor_order_age_check BEFORE INSERT ON public.errand_items FOR EACH ROW EXECUTE FUNCTION public.vendor_order_age_check();

/** Order with the customer's 18+ confirmation (wraps place_vendor_order). */
CREATE OR REPLACE FUNCTION public.place_vendor_order_checked(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM set_config('mboa.age_confirmed', CASE WHEN coalesce((p ->> 'confirm_age')::boolean, false) THEN 'on' ELSE 'off' END, true);
  RETURN public.place_vendor_order(p);
END $$;
REVOKE ALL ON FUNCTION public.place_vendor_order_checked(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.place_vendor_order_checked(jsonb) TO authenticated;
