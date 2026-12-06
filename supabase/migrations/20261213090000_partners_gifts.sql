-- Partner vendors (supermarkets, bakeries, restaurants, bars...) and wallet
-- gifts (top up a loved one's wallet, from your wallet or by card from abroad).
--
-- Vendors: a business applies in the app -> the AI drafts a partnership
-- contract (vendor-contract function) -> an admin reviews/edits and approves
-- -> the vendor accepts it in the app (name, title, typed signature, time, IP,
-- hash of the text) -> the shop goes live automatically. Customers order from
-- its catalogue; MboaExpress drivers deliver (errands of kind 'vendor': the
-- vendor accepts and prepares, a driver picks up when ready, delivery code at
-- the door). The vendor's share (goods minus commission) goes to the vendor's
-- balance, paid out to mobile money.
--
-- Gifts: wallet credit sent to a phone number. Paid from the sender's wallet
-- or by card / mobile money (payment purpose 'gift_topup'). If the number has
-- no account yet, the gift waits (SMS invitation) and is credited when that
-- number signs up; unclaimed gifts go back to the sender after 90 days.
-- Wallet credit is spent on MboaExpress services only (closed loop).

-- ===========================================================================
-- 0. Settings
-- ===========================================================================
INSERT INTO public.app_settings (key, value) VALUES ('vendors', jsonb_build_object(
  'default_commission_pct', 15,
  'payout_frequency', 'weekly',
  'min_payout', 5000,
  'clauses', jsonb_build_array('commission_payouts', 'quality_hygiene', 'data_protection', 'promotions'),
  'company', jsonb_build_object('name', 'MboaExpress', 'city', 'Douala', 'country', 'Cameroun', 'rccm', '', 'niu', '', 'signatory', '', 'signatory_title', '')
)) ON CONFLICT (key) DO NOTHING;
INSERT INTO public.app_settings (key, value) VALUES ('gifts', jsonb_build_object(
  'min', 500, 'max', 200000, 'daily_max', 500000, 'claim_days', 90
)) ON CONFLICT (key) DO NOTHING;

-- ===========================================================================
-- 1. Vendors
-- ===========================================================================
CREATE TABLE IF NOT EXISTS public.vendors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL,
  category text NOT NULL CHECK (category IN ('supermarket', 'bakery', 'restaurant', 'bar', 'pharmacy', 'grocery', 'other')),
  description text,
  address text NOT NULL,
  city text NOT NULL DEFAULT 'Douala',
  lat double precision,
  lng double precision,
  phone text NOT NULL,
  email text,
  contact_name text NOT NULL,
  contact_title text,
  rccm text,                 -- trade register number
  niu text,                  -- tax id
  opening_hours text,        -- e.g. "Mon–Sat 8:00–21:00"
  contract_language text NOT NULL DEFAULT 'fr' CHECK (contract_language IN ('fr', 'en')),
  logo_path text,
  status text NOT NULL DEFAULT 'applied' CHECK (status IN ('applied', 'contract_draft', 'contract_sent', 'active', 'paused', 'rejected')),
  commission_pct numeric(5,2) NOT NULL DEFAULT 15 CHECK (commission_pct BETWEEN 0 AND 50),
  payout_frequency text NOT NULL DEFAULT 'weekly' CHECK (payout_frequency IN ('daily', 'weekly', 'monthly')),
  prep_minutes integer NOT NULL DEFAULT 20 CHECK (prep_minutes BETWEEN 5 AND 180),
  min_order integer NOT NULL DEFAULT 0 CHECK (min_order >= 0),
  is_open boolean NOT NULL DEFAULT false,
  featured boolean NOT NULL DEFAULT false,
  balance integer NOT NULL DEFAULT 0,
  admin_note text,
  activated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vendors_live_idx ON public.vendors (category, featured DESC) WHERE status = 'active';
ALTER TABLE public.vendors ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.vendor_members (
  vendor_id uuid NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'owner' CHECK (role IN ('owner', 'staff')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (vendor_id, user_id)
);
ALTER TABLE public.vendor_members ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.is_vendor_member(p_vendor uuid, p_owner_only boolean DEFAULT false) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM vendor_members m WHERE m.vendor_id = p_vendor AND m.user_id = auth.uid() AND (NOT p_owner_only OR m.role = 'owner'));
$$;
REVOKE ALL ON FUNCTION public.is_vendor_member(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_vendor_member(uuid, boolean) TO authenticated;

DROP POLICY IF EXISTS "Live vendors, members and admins" ON public.vendors;
CREATE POLICY "Live vendors, members and admins" ON public.vendors FOR SELECT TO authenticated
  USING (status = 'active' OR public.is_vendor_member(id) OR public.is_admin());
DROP POLICY IF EXISTS "Members see the team" ON public.vendor_members;
CREATE POLICY "Members see the team" ON public.vendor_members FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_vendor_member(vendor_id) OR public.is_admin());

CREATE TABLE IF NOT EXISTS public.vendor_contracts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id uuid NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
  version integer NOT NULL,
  body text NOT NULL,
  body_hash text NOT NULL,
  terms jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'accepted', 'declined', 'superseded')),
  drafted_by text NOT NULL DEFAULT 'template' CHECK (drafted_by IN ('ai', 'template', 'admin')),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_at timestamptz,
  accepted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  accepted_at timestamptz,
  accept_name text,
  accept_title text,
  accept_signature text,
  accept_ip text,
  accept_user_agent text,
  decline_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (vendor_id, version)
);
ALTER TABLE public.vendor_contracts ENABLE ROW LEVEL SECURITY;
-- The vendor sees a contract once it is approved for them; admins see all.
DROP POLICY IF EXISTS "Vendor sees approved contracts" ON public.vendor_contracts;
CREATE POLICY "Vendor sees approved contracts" ON public.vendor_contracts FOR SELECT TO authenticated
  USING (public.is_admin() OR (status IN ('approved', 'accepted', 'declined') AND public.is_vendor_member(vendor_id)));

CREATE TABLE IF NOT EXISTS public.vendor_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id uuid NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
  section text NOT NULL DEFAULT '',
  name text NOT NULL CHECK (length(name) BETWEEN 2 AND 80),
  description text,
  price integer NOT NULL CHECK (price > 0 AND price <= 1000000),
  unit text NOT NULL DEFAULT '',
  photo_path text,
  is_available boolean NOT NULL DEFAULT true,
  is_daily_special boolean NOT NULL DEFAULT false,
  sort integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vendor_products_vendor_idx ON public.vendor_products (vendor_id, section, sort);
ALTER TABLE public.vendor_products ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Products of live vendors" ON public.vendor_products;
CREATE POLICY "Products of live vendors" ON public.vendor_products FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM vendors v WHERE v.id = vendor_id AND (v.status = 'active' OR public.is_vendor_member(v.id) OR public.is_admin())));
DROP POLICY IF EXISTS "Members manage products" ON public.vendor_products;
CREATE POLICY "Members manage products" ON public.vendor_products FOR INSERT TO authenticated WITH CHECK (public.is_vendor_member(vendor_id));
DROP POLICY IF EXISTS "Members update products" ON public.vendor_products;
CREATE POLICY "Members update products" ON public.vendor_products FOR UPDATE TO authenticated USING (public.is_vendor_member(vendor_id)) WITH CHECK (public.is_vendor_member(vendor_id));
DROP POLICY IF EXISTS "Members delete products" ON public.vendor_products;
CREATE POLICY "Members delete products" ON public.vendor_products FOR DELETE TO authenticated USING (public.is_vendor_member(vendor_id));

CREATE TABLE IF NOT EXISTS public.vendor_payouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id uuid NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
  amount integer NOT NULL CHECK (amount > 0),
  operator text NOT NULL CHECK (operator IN ('mtn', 'orange')),
  phone text NOT NULL,
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'paid', 'rejected', 'cancelled')),
  provider_reference text,
  note text,
  requested_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  processed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);
ALTER TABLE public.vendor_payouts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Vendor payouts" ON public.vendor_payouts;
CREATE POLICY "Vendor payouts" ON public.vendor_payouts FOR SELECT TO authenticated USING (public.is_vendor_member(vendor_id, true) OR public.is_admin());

CREATE TABLE IF NOT EXISTS public.vendor_ledger (
  id bigserial PRIMARY KEY,
  vendor_id uuid NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
  direction text NOT NULL CHECK (direction IN ('credit', 'debit')),
  amount integer NOT NULL CHECK (amount > 0),
  kind text NOT NULL,           -- order, payout, payout_returned, adjustment
  errand_id uuid REFERENCES public.errands(id) ON DELETE SET NULL,
  payout_id uuid REFERENCES public.vendor_payouts(id) ON DELETE SET NULL,
  description text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vendor_ledger_vendor_idx ON public.vendor_ledger (vendor_id, created_at DESC);
ALTER TABLE public.vendor_ledger ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Vendor ledger" ON public.vendor_ledger;
CREATE POLICY "Vendor ledger" ON public.vendor_ledger FOR SELECT TO authenticated USING (public.is_vendor_member(vendor_id, true) OR public.is_admin());

-- Logos and product photos are public (shown in the shop): vendor-media/<vendor id>/...
INSERT INTO storage.buckets (id, name, public) VALUES ('vendor-media', 'vendor-media', true) ON CONFLICT (id) DO NOTHING;
DROP POLICY IF EXISTS "Vendor members upload media" ON storage.objects;
CREATE POLICY "Vendor members upload media" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'vendor-media' AND EXISTS (SELECT 1 FROM public.vendor_members m WHERE m.vendor_id::text = (storage.foldername(name))[1] AND m.user_id = auth.uid()));
DROP POLICY IF EXISTS "Vendor members replace media" ON storage.objects;
CREATE POLICY "Vendor members replace media" ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'vendor-media' AND EXISTS (SELECT 1 FROM public.vendor_members m WHERE m.vendor_id::text = (storage.foldername(name))[1] AND m.user_id = auth.uid()));
DROP POLICY IF EXISTS "Vendor media is public" ON storage.objects;
CREATE POLICY "Vendor media is public" ON storage.objects FOR SELECT TO anon, authenticated USING (bucket_id = 'vendor-media');

-- Vendors never change their own status, commission, balance or flags directly.
CREATE OR REPLACE FUNCTION public.guard_vendor() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF public.is_client_request() AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'PROTECTED: vendors change through the app' USING ERRCODE = '42501';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_vendor ON public.vendors;
CREATE TRIGGER guard_vendor BEFORE INSERT OR UPDATE ON public.vendors FOR EACH ROW EXECUTE FUNCTION public.guard_vendor();
DROP POLICY IF EXISTS "Admins update vendors" ON public.vendors;
CREATE POLICY "Admins update vendors" ON public.vendors FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

-- ---------------------------------------------------------------------------
-- Applying, profile, opening
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.apply_vendor(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v vendors%ROWTYPE; cat text := coalesce(p ->> 'category', 'other');
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF EXISTS (SELECT 1 FROM vendor_members m JOIN vendors x ON x.id = m.vendor_id WHERE m.user_id = auth.uid() AND x.status NOT IN ('rejected')) THEN
    RAISE EXCEPTION 'ALREADY_APPLIED: you already have a partner business';
  END IF;
  IF length(trim(coalesce(p ->> 'name', ''))) < 2 OR length(trim(coalesce(p ->> 'address', ''))) < 3 OR length(trim(coalesce(p ->> 'contact_name', ''))) < 2 THEN
    RAISE EXCEPTION 'MISSING_DETAILS: business name, address and contact person are required';
  END IF;
  IF length(regexp_replace(coalesce(p ->> 'phone', ''), '\D', '', 'g')) < 8 THEN RAISE EXCEPTION 'PHONE_REQUIRED'; END IF;
  IF cat NOT IN ('supermarket', 'bakery', 'restaurant', 'bar', 'pharmacy', 'grocery', 'other') THEN cat := 'other'; END IF;
  INSERT INTO vendors (owner_id, name, category, description, address, city, lat, lng, phone, email, contact_name, contact_title, rccm, niu, opening_hours, contract_language, commission_pct, payout_frequency)
  VALUES (auth.uid(), left(trim(p ->> 'name'), 80), cat, left(nullif(trim(coalesce(p ->> 'description', '')), ''), 500), left(trim(p ->> 'address'), 200),
          left(coalesce(nullif(trim(p ->> 'city'), ''), 'Douala'), 60), NULLIF(p ->> 'lat', '')::double precision, NULLIF(p ->> 'lng', '')::double precision,
          left(regexp_replace(p ->> 'phone', '[^\d+]', '', 'g'), 20), left(nullif(trim(coalesce(p ->> 'email', '')), ''), 120),
          left(trim(p ->> 'contact_name'), 80), left(nullif(trim(coalesce(p ->> 'contact_title', '')), ''), 80),
          left(nullif(trim(coalesce(p ->> 'rccm', '')), ''), 60), left(nullif(trim(coalesce(p ->> 'niu', '')), ''), 30),
          left(nullif(trim(coalesce(p ->> 'opening_hours', '')), ''), 120), CASE WHEN p ->> 'contract_language' = 'en' THEN 'en' ELSE 'fr' END,
          coalesce(((SELECT value FROM app_settings WHERE key = 'vendors') ->> 'default_commission_pct')::numeric, 15),
          coalesce((SELECT value FROM app_settings WHERE key = 'vendors') ->> 'payout_frequency', 'weekly'))
  RETURNING * INTO v;
  INSERT INTO vendor_members (vendor_id, user_id, role) VALUES (v.id, auth.uid(), 'owner');
  RETURN jsonb_build_object('id', v.id, 'status', v.status);
END $$;
REVOKE ALL ON FUNCTION public.apply_vendor(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.apply_vendor(jsonb) TO authenticated;

/** What the vendor may change itself (not status, commission or balance). */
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
    is_open = CASE WHEN p ? 'is_open' THEN (p ->> 'is_open')::boolean AND status = 'active' ELSE is_open END
  WHERE id = p_vendor;
  RETURN jsonb_build_object('ok', true);
END $$;
REVOKE ALL ON FUNCTION public.update_vendor_profile(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_vendor_profile(uuid, jsonb) TO authenticated;

-- ---------------------------------------------------------------------------
-- Contracts
-- ---------------------------------------------------------------------------
/** Everything the drafting assistant needs (admins only). */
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
    'terms', jsonb_build_object('commission_pct', v.commission_pct, 'payout_frequency', v.payout_frequency, 'min_payout', s -> 'min_payout',
      'prep_minutes', v.prep_minutes, 'clauses', s -> 'clauses'),
    'company', s -> 'company', 'language', v.contract_language,
    'next_version', coalesce((SELECT max(version) FROM vendor_contracts WHERE vendor_id = v.id), 0) + 1);
END $$;
REVOKE ALL ON FUNCTION public.vendor_contract_context(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vendor_contract_context(uuid) TO authenticated;

/** Saves a new draft (from the assistant, the template or an admin). */
CREATE OR REPLACE FUNCTION public.save_vendor_contract(p_vendor uuid, p_body text, p_terms jsonb, p_drafted_by text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c vendor_contracts%ROWTYPE; ver int;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF length(coalesce(p_body, '')) < 200 OR length(p_body) > 60000 THEN RAISE EXCEPTION 'INVALID_CONTRACT: too short or too long'; END IF;
  IF NOT EXISTS (SELECT 1 FROM vendors WHERE id = p_vendor AND status NOT IN ('rejected')) THEN RAISE EXCEPTION 'VENDOR_NOT_FOUND'; END IF;
  UPDATE vendor_contracts SET status = 'superseded' WHERE vendor_id = p_vendor AND status IN ('draft', 'approved');
  SELECT coalesce(max(version), 0) + 1 INTO ver FROM vendor_contracts WHERE vendor_id = p_vendor;
  INSERT INTO vendor_contracts (vendor_id, version, body, body_hash, terms, drafted_by, created_by)
  VALUES (p_vendor, ver, p_body, encode(sha256(convert_to(p_body, 'UTF8')), 'hex'), coalesce(p_terms, '{}'::jsonb),
          CASE WHEN p_drafted_by IN ('ai', 'template', 'admin') THEN p_drafted_by ELSE 'admin' END, auth.uid())
  RETURNING * INTO c;
  UPDATE vendors SET status = CASE WHEN status IN ('active', 'paused') THEN status ELSE 'contract_draft' END WHERE id = p_vendor;
  RETURN jsonb_build_object('id', c.id, 'version', c.version);
END $$;
REVOKE ALL ON FUNCTION public.save_vendor_contract(uuid, text, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_vendor_contract(uuid, text, jsonb, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_vendor_contract(p_contract uuid, p_body text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF length(coalesce(p_body, '')) < 200 OR length(p_body) > 60000 THEN RAISE EXCEPTION 'INVALID_CONTRACT'; END IF;
  UPDATE vendor_contracts SET body = p_body, body_hash = encode(sha256(convert_to(p_body, 'UTF8')), 'hex'), drafted_by = CASE WHEN drafted_by = 'admin' THEN 'admin' ELSE drafted_by END
  WHERE id = p_contract AND status = 'draft';
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_A_DRAFT: approved contracts cannot change; draft a new version'; END IF;
  RETURN jsonb_build_object('ok', true);
END $$;
REVOKE ALL ON FUNCTION public.update_vendor_contract(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_vendor_contract(uuid, text) TO authenticated;

/** Approves a draft: the vendor can now read and accept it. */
CREATE OR REPLACE FUNCTION public.approve_vendor_contract(p_contract uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c vendor_contracts%ROWTYPE; v vendors%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  UPDATE vendor_contracts SET status = 'approved', approved_by = auth.uid(), approved_at = now() WHERE id = p_contract AND status = 'draft' RETURNING * INTO c;
  IF c.id IS NULL THEN RAISE EXCEPTION 'NOT_A_DRAFT'; END IF;
  UPDATE vendors SET status = CASE WHEN status IN ('active', 'paused') THEN status ELSE 'contract_sent' END WHERE id = c.vendor_id RETURNING * INTO v;
  INSERT INTO channel_outbox (channel, phone, body)
  SELECT 'sms', public.channel_phone(v.phone), format('MboaExpress: votre contrat de partenariat (%s, v%s) est prêt. Ouvrez l''application > Partenaire pour le lire et l''accepter.', v.name, c.version)
  WHERE length(regexp_replace(coalesce(v.phone, ''), '\D', '', 'g')) >= 8;
  RETURN jsonb_build_object('status', 'approved');
END $$;
REVOKE ALL ON FUNCTION public.approve_vendor_contract(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_vendor_contract(uuid) TO authenticated;

/** The vendor's owner accepts the approved contract; the shop goes live. */
CREATE OR REPLACE FUNCTION public.accept_vendor_contract(p_contract uuid, p_hash text, p_name text, p_title text, p_signature text, p_ip text DEFAULT NULL, p_user_agent text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c vendor_contracts%ROWTYPE;
BEGIN
  SELECT * INTO c FROM vendor_contracts WHERE id = p_contract FOR UPDATE;
  IF c.id IS NULL OR NOT public.is_vendor_member(c.vendor_id, true) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF c.status <> 'approved' THEN RAISE EXCEPTION 'NOT_AVAILABLE: this contract is not waiting for your acceptance'; END IF;
  IF p_hash IS DISTINCT FROM c.body_hash THEN RAISE EXCEPTION 'CHANGED: the text changed; reload and read it again'; END IF;
  IF length(trim(coalesce(p_name, ''))) < 3 OR length(trim(coalesce(p_signature, ''))) < 3 THEN RAISE EXCEPTION 'SIGNATURE_REQUIRED: full name and signature'; END IF;
  UPDATE vendor_contracts SET status = 'superseded' WHERE vendor_id = c.vendor_id AND status = 'accepted';
  UPDATE vendor_contracts SET status = 'accepted', accepted_by = auth.uid(), accepted_at = now(), accept_name = left(trim(p_name), 80),
    accept_title = left(nullif(trim(coalesce(p_title, '')), ''), 80), accept_signature = left(trim(p_signature), 80),
    accept_ip = left(p_ip, 60), accept_user_agent = left(p_user_agent, 300)
  WHERE id = c.id;
  UPDATE vendors SET status = CASE WHEN status = 'paused' THEN 'paused' ELSE 'active' END,
    commission_pct = coalesce((c.terms ->> 'commission_pct')::numeric, commission_pct),
    payout_frequency = coalesce(c.terms ->> 'payout_frequency', payout_frequency),
    activated_at = coalesce(activated_at, now())
  WHERE id = c.vendor_id;
  RETURN jsonb_build_object('status', 'accepted', 'vendor_status', (SELECT status FROM vendors WHERE id = c.vendor_id));
END $$;
REVOKE ALL ON FUNCTION public.accept_vendor_contract(uuid, text, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_vendor_contract(uuid, text, text, text, text, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.decline_vendor_contract(p_contract uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c vendor_contracts%ROWTYPE;
BEGIN
  SELECT * INTO c FROM vendor_contracts WHERE id = p_contract FOR UPDATE;
  IF c.id IS NULL OR NOT public.is_vendor_member(c.vendor_id, true) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF c.status <> 'approved' THEN RAISE EXCEPTION 'NOT_AVAILABLE'; END IF;
  UPDATE vendor_contracts SET status = 'declined', decline_reason = left(nullif(trim(coalesce(p_reason, '')), ''), 500) WHERE id = c.id;
  UPDATE vendors SET status = CASE WHEN status IN ('active', 'paused') THEN status ELSE 'contract_draft' END WHERE id = c.vendor_id;
  RETURN jsonb_build_object('status', 'declined');
END $$;
REVOKE ALL ON FUNCTION public.decline_vendor_contract(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.decline_vendor_contract(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_set_vendor(p_vendor uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE st text := p ->> 'status';
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF st IS NOT NULL AND st NOT IN ('active', 'paused', 'rejected') THEN RAISE EXCEPTION 'INVALID_STATUS'; END IF;
  IF st = 'active' AND NOT EXISTS (SELECT 1 FROM vendor_contracts WHERE vendor_id = p_vendor AND status = 'accepted') THEN
    RAISE EXCEPTION 'CONTRACT_REQUIRED: the vendor must accept a contract first';
  END IF;
  UPDATE vendors SET
    status = coalesce(st, status),
    is_open = CASE WHEN st IN ('paused', 'rejected') THEN false ELSE is_open END,
    commission_pct = CASE WHEN p ? 'commission_pct' THEN least(greatest((p ->> 'commission_pct')::numeric, 0), 50) ELSE commission_pct END,
    payout_frequency = CASE WHEN p ->> 'payout_frequency' IN ('daily', 'weekly', 'monthly') THEN p ->> 'payout_frequency' ELSE payout_frequency END,
    featured = CASE WHEN p ? 'featured' THEN (p ->> 'featured')::boolean ELSE featured END,
    admin_note = CASE WHEN p ? 'admin_note' THEN left(p ->> 'admin_note', 500) ELSE admin_note END
  WHERE id = p_vendor;
  IF NOT FOUND THEN RAISE EXCEPTION 'VENDOR_NOT_FOUND'; END IF;
  RETURN jsonb_build_object('ok', true);
END $$;
REVOKE ALL ON FUNCTION public.admin_set_vendor(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_vendor(uuid, jsonb) TO authenticated;

-- ===========================================================================
-- 2. Vendor orders (errands of kind 'vendor')
-- ===========================================================================
ALTER TABLE public.errands DROP CONSTRAINT IF EXISTS errands_kind_check;
ALTER TABLE public.errands ADD CONSTRAINT errands_kind_check CHECK (kind IN ('market', 'essentials', 'moving', 'vendor'));
ALTER TABLE public.errands ADD COLUMN IF NOT EXISTS vendor_id uuid REFERENCES public.vendors(id) ON DELETE SET NULL;
ALTER TABLE public.errands ADD COLUMN IF NOT EXISTS vendor_status text CHECK (vendor_status IN ('pending', 'accepted', 'ready', 'rejected'));
ALTER TABLE public.errands ADD COLUMN IF NOT EXISTS vendor_amount integer;
ALTER TABLE public.errands ADD COLUMN IF NOT EXISTS vendor_ready_at timestamptz;
ALTER TABLE public.errand_items ADD COLUMN IF NOT EXISTS product_id uuid REFERENCES public.vendor_products(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS errands_vendor_idx ON public.errands (vendor_id, created_at DESC) WHERE vendor_id IS NOT NULL;

-- Drivers see a vendor order once the vendor has accepted it; vendors see their orders.
CREATE OR REPLACE FUNCTION public.can_see_errand(p_errand uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM errands e WHERE e.id = p_errand AND (
      e.customer_id = auth.uid() OR e.driver_id = auth.uid() OR public.is_admin()
      OR (e.vendor_id IS NOT NULL AND public.is_vendor_member(e.vendor_id))
      OR (e.status = 'searching' AND public.errand_driver_ok(e.kind) AND (e.kind <> 'vendor' OR e.vendor_status IN ('accepted', 'ready')))));
$$;
DROP POLICY IF EXISTS "Errand parties read errands" ON public.errands;
CREATE POLICY "Errand parties read errands" ON public.errands FOR SELECT TO authenticated
  USING (customer_id = auth.uid() OR driver_id = auth.uid() OR public.is_admin()
         OR (vendor_id IS NOT NULL AND public.is_vendor_member(vendor_id))
         OR (status = 'searching' AND public.errand_driver_ok(kind) AND (kind <> 'vendor' OR vendor_status IN ('accepted', 'ready'))));

CREATE OR REPLACE FUNCTION public.vendor_quote(p jsonb, p_user uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v vendors%ROWTYPE; it jsonb; pr vendor_products%ROWTYPE; items jsonb := '[]'::jsonb; goods int := 0; q numeric; km numeric; dfee int; n int := 0;
  la double precision := NULLIF(p ->> 'lat', '')::double precision; ln double precision := NULLIF(p ->> 'lng', '')::double precision; bal int;
BEGIN
  SELECT * INTO v FROM vendors WHERE id = NULLIF(p ->> 'vendor_id', '')::uuid;
  IF v.id IS NULL OR v.status <> 'active' THEN RAISE EXCEPTION 'VENDOR_UNAVAILABLE'; END IF;
  IF NOT v.is_open THEN RAISE EXCEPTION 'VENDOR_CLOSED: this shop is closed right now'; END IF;
  FOR it IN SELECT * FROM jsonb_array_elements(coalesce(p -> 'items', '[]'::jsonb)) LOOP
    n := n + 1;
    IF n > 50 THEN RAISE EXCEPTION 'TOO_MANY_ITEMS'; END IF;
    SELECT * INTO pr FROM vendor_products WHERE id = NULLIF(it ->> 'product_id', '')::uuid AND vendor_id = v.id;
    IF pr.id IS NULL OR NOT pr.is_available THEN RAISE EXCEPTION 'PRODUCT_UNAVAILABLE: %', coalesce(pr.name, 'an item'); END IF;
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
    'wallet_balance', coalesce(bal, 0), 'cash_allowed', false, 'margin_pct', 0);
END $$;
REVOKE ALL ON FUNCTION public.vendor_quote(jsonb, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.vendor_order_quote(p jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  RETURN public.vendor_quote(p, auth.uid());
END $$;
REVOKE ALL ON FUNCTION public.vendor_order_quote(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vendor_order_quote(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.place_vendor_order(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE q jsonb; e errands%ROWTYPE; pr profiles%ROWTYPE; it jsonb; pos int := 0; v_code text; v vendors%ROWTYPE;
  other boolean := coalesce((p ->> 'for_someone_else')::boolean, false); rname text; rphone text; addr text := left(trim(coalesce(p ->> 'address', '')), 200);
BEGIN
  SELECT * INTO pr FROM profiles WHERE id = auth.uid();
  IF pr.id IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF public.is_isolated(pr.id) THEN RAISE EXCEPTION 'RESTRICTED' USING ERRCODE = '42501'; END IF;
  IF addr = '' THEN RAISE EXCEPTION 'ADDRESS_REQUIRED'; END IF;
  IF (SELECT count(*) FROM errands WHERE customer_id = pr.id AND status NOT IN ('delivered', 'cancelled')) >= 3 THEN RAISE EXCEPTION 'TOO_MANY_ACTIVE: finish or cancel an order first'; END IF;
  q := public.vendor_quote(p, pr.id);
  SELECT * INTO v FROM vendors WHERE id = (q -> 'vendor' ->> 'id')::uuid;
  IF public.is_vendor_member(v.id) THEN RAISE EXCEPTION 'OWN_SHOP'; END IF;
  rname := left(trim(coalesce(CASE WHEN other THEN p ->> 'recipient_name' END, pr.full_name, '')), 80);
  rphone := left(regexp_replace(coalesce(CASE WHEN other THEN p ->> 'recipient_phone' END, pr.phone, ''), '[^\d+]', '', 'g'), 20);
  IF length(regexp_replace(rphone, '\D', '', 'g')) < 8 OR rname = '' THEN RAISE EXCEPTION 'RECIPIENT_REQUIRED: name and phone of the person receiving'; END IF;
  LOOP
    v_code := 'V-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
    EXIT WHEN NOT EXISTS (SELECT 1 FROM errands x WHERE x.code = v_code);
  END LOOP;
  INSERT INTO errands (code, customer_id, kind, channel, for_someone_else, recipient_name, recipient_phone, address, lat, lng, address_note,
    market_name, market_lat, market_lng, note, distance_km, estimate, delivery_fee, service_fee, hold_amount, payment_method, payment_status, vendor_id, vendor_status)
  VALUES (v_code, pr.id, 'vendor', 'app', other, rname, rphone, addr, NULLIF(p ->> 'lat', '')::double precision, NULLIF(p ->> 'lng', '')::double precision,
    left(nullif(trim(coalesce(p ->> 'address_note', '')), ''), 200), v.name || ', ' || split_part(v.address, ',', 1), v.lat, v.lng,
    left(nullif(trim(coalesce(p ->> 'note', '')), ''), 500), (q ->> 'distance_km')::numeric, (q ->> 'estimate')::int, (q ->> 'delivery_fee')::int, 0,
    (q ->> 'hold')::int, 'wallet', 'held', v.id, 'pending')
  RETURNING * INTO e;
  FOR it IN SELECT * FROM jsonb_array_elements(q -> 'items') LOOP
    pos := pos + 1;
    INSERT INTO errand_items (errand_id, position, name, qty, unit, est_price, ref_price, status, actual_price, note, product_id)
    VALUES (e.id, pos, it ->> 'name', (it ->> 'qty')::numeric, coalesce(it ->> 'unit', ''), (it ->> 'est_price')::int, (it ->> 'est_price')::int, 'found', (it ->> 'est_price')::int, it ->> 'note', (it ->> 'product_id')::uuid);
  END LOOP;
  PERFORM public.errand_wallet(pr.id, e.id, 'debit', e.hold_amount, public.errand_ref('ERH', e.id), 'MboaExpress Wallet', 'Order ' || e.code || ' at ' || v.name);
  INSERT INTO errand_codes (errand_id, code) VALUES (e.id, lpad((floor(random() * 10000))::int::text, 4, '0'));
  PERFORM public.errand_log(e.id, 'created', v.name);
  INSERT INTO channel_outbox (channel, phone, body, errand_id)
  SELECT 'sms', public.channel_phone(v.phone), format('MboaExpress: nouvelle commande %s (%s FCFA). Ouvrez Partenaire > Commandes pour l''accepter.', e.code, e.estimate), e.id
  WHERE length(regexp_replace(coalesce(v.phone, ''), '\D', '', 'g')) >= 8;
  RETURN jsonb_build_object('id', e.id, 'code', e.code, 'hold', e.hold_amount, 'track_token', e.track_token);
END $$;
REVOKE ALL ON FUNCTION public.place_vendor_order(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.place_vendor_order(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.vendor_order_action(p_errand uuid, p_action text, p_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e errands%ROWTYPE;
BEGIN
  SELECT * INTO e FROM errands WHERE id = p_errand AND kind = 'vendor' FOR UPDATE;
  IF e.id IS NULL OR NOT public.is_vendor_member(e.vendor_id) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF e.status IN ('delivered', 'cancelled') THEN RAISE EXCEPTION 'TOO_LATE'; END IF;
  IF p_action = 'accept' AND e.vendor_status = 'pending' THEN
    UPDATE errands SET vendor_status = 'accepted', updated_at = now() WHERE id = e.id;
    PERFORM public.errand_log(e.id, 'vendor_accepted', NULL);
  ELSIF p_action = 'ready' AND e.vendor_status IN ('pending', 'accepted') THEN
    UPDATE errands SET vendor_status = 'ready', vendor_ready_at = now(), updated_at = now() WHERE id = e.id;
    PERFORM public.errand_log(e.id, 'vendor_ready', NULL);
  ELSIF p_action = 'reject' AND e.vendor_status IN ('pending', 'accepted') AND e.picked_up_at IS NULL THEN
    UPDATE errands SET vendor_status = 'rejected' WHERE id = e.id;
    PERFORM public.errand_refund(e.id, coalesce(nullif(trim(p_reason), ''), 'The shop could not prepare the order'));
    PERFORM public.errand_log(e.id, 'cancelled', 'By the shop' || coalesce(': ' || nullif(trim(p_reason), ''), ''));
  ELSE
    RAISE EXCEPTION 'INVALID_STEP';
  END IF;
  RETURN jsonb_build_object('vendor_status', (SELECT vendor_status FROM errands WHERE id = e.id));
END $$;
REVOKE ALL ON FUNCTION public.vendor_order_action(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vendor_order_action(uuid, text, text) TO authenticated;

-- Drivers take a vendor order only once the shop has accepted it.
CREATE OR REPLACE FUNCTION public.accept_errand(p_errand uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e errands%ROWTYPE;
BEGIN
  SELECT * INTO e FROM errands WHERE id = p_errand FOR UPDATE;
  IF e.id IS NULL OR e.status <> 'searching' THEN RAISE EXCEPTION 'ERRAND_TAKEN: someone else took it'; END IF;
  IF e.kind = 'vendor' AND e.vendor_status NOT IN ('accepted', 'ready') THEN RAISE EXCEPTION 'NOT_READY: the shop has not accepted this order yet'; END IF;
  IF e.customer_id = auth.uid() THEN RAISE EXCEPTION 'OWN_ERRAND'; END IF;
  IF NOT public.errand_driver_ok(e.kind) THEN RAISE EXCEPTION 'NOT_ALLOWED: switch on Errands (approved drivers)' USING ERRCODE = '42501'; END IF;
  IF EXISTS (SELECT 1 FROM errands WHERE driver_id = auth.uid() AND status NOT IN ('delivered', 'cancelled')) THEN
    RAISE EXCEPTION 'ACTIVE_ERRAND: finish your current errand first';
  END IF;
  UPDATE errands SET driver_id = auth.uid(), status = 'accepted', accepted_at = now(), updated_at = now() WHERE id = e.id;
  PERFORM public.errand_log(e.id, 'accepted', (SELECT split_part(full_name, ' ', 1) FROM profiles WHERE id = auth.uid()));
  RETURN jsonb_build_object('status', 'accepted');
END $$;

-- Customers cancel a vendor order only before the shop accepts it.
CREATE OR REPLACE FUNCTION public.cancel_errand(p_errand uuid, p_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e errands%ROWTYPE;
BEGIN
  SELECT * INTO e FROM errands WHERE id = p_errand AND customer_id = auth.uid() FOR UPDATE;
  IF e.id IS NULL THEN RAISE EXCEPTION 'ERRAND_NOT_FOUND'; END IF;
  IF e.kind = 'vendor' AND e.vendor_status IS DISTINCT FROM 'pending' THEN RAISE EXCEPTION 'TOO_LATE: the shop is already preparing your order; contact support'; END IF;
  IF e.status NOT IN ('searching', 'accepted', 'shopping', 'awaiting_approval') OR (e.kind <> 'market' AND e.status <> 'searching' AND e.picked_up_at IS NOT NULL) THEN
    RAISE EXCEPTION 'TOO_LATE: the goods are already bought; contact support';
  END IF;
  PERFORM public.errand_refund(e.id, coalesce(p_reason, 'Cancelled by the customer'));
  PERFORM public.errand_log(e.id, 'cancelled', 'By the customer');
  RETURN jsonb_build_object('status', 'cancelled');
END $$;

/** Picked up: for a vendor order the shop must have marked it ready. */
CREATE OR REPLACE FUNCTION public.start_errand_delivery(p_errand uuid, p_receipt text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e errands%ROWTYPE;
BEGIN
  SELECT * INTO e FROM errands WHERE id = p_errand AND driver_id = auth.uid() FOR UPDATE;
  IF e.id IS NULL THEN RAISE EXCEPTION 'ERRAND_NOT_FOUND'; END IF;
  IF e.kind = 'vendor' AND e.vendor_status IS DISTINCT FROM 'ready' THEN RAISE EXCEPTION 'NOT_READY: the shop has not marked the order ready yet'; END IF;
  IF NOT ((e.kind = 'market' AND e.status = 'approved') OR (e.kind <> 'market' AND e.status = 'accepted')) THEN RAISE EXCEPTION 'INVALID_STEP'; END IF;
  IF p_receipt IS NOT NULL AND p_receipt NOT LIKE e.id::text || '/%' THEN RAISE EXCEPTION 'INVALID_PHOTO'; END IF;
  UPDATE errands SET status = 'delivering', picked_up_at = now(), receipt_path = coalesce(p_receipt, receipt_path), updated_at = now() WHERE id = e.id;
  PERFORM public.errand_log(e.id, 'delivering', NULL);
  RETURN jsonb_build_object('status', 'delivering');
END $$;

/** At the door. Vendor orders: the driver earns the fee share, the shop the goods minus commission. */
CREATE OR REPLACE FUNCTION public.complete_errand(p_errand uuid, p_code text, p_proof text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e errands%ROWTYPE; c errand_codes%ROWTYPE; final int; share int; pct int := coalesce((public.errand_setting('driver_commission_pct'))::int, 15);
  cat errand_catalog%ROWTYPE; cyc household_cycles%ROWTYPE; gap numeric; vnet int; vcom int; v vendors%ROWTYPE;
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
  IF e.kind = 'vendor' THEN
    SELECT * INTO v FROM vendors WHERE id = e.vendor_id FOR UPDATE;
    vcom := round(coalesce(e.goods_total, 0) * coalesce(v.commission_pct, 15) / 100.0)::int;
    vnet := coalesce(e.goods_total, 0) - vcom;
  END IF;
  UPDATE errands SET status = 'delivered', delivered_at = now(), proof_path = coalesce(p_proof, proof_path),
    driver_earning = share, commission = (e.delivery_fee - share) + e.service_fee + coalesce(vcom, 0), vendor_amount = vnet,
    payment_status = CASE WHEN payment_method = 'cash' THEN 'cash_paid' ELSE payment_status END, updated_at = now()
  WHERE id = e.id;
  IF e.payment_method = 'wallet' THEN
    -- Market and gas/water: the driver advanced the goods. Vendor orders: the shop is paid instead.
    PERFORM public.errand_wallet(e.driver_id, e.id, 'credit', CASE WHEN e.kind IN ('market', 'essentials') THEN coalesce(e.goods_total, 0) ELSE 0 END + share,
      public.errand_ref('ERP', e.id), 'Errand earning',
      'Errand ' || e.code || CASE WHEN e.kind = 'market' THEN ': goods ' || coalesce(e.goods_total, 0) || ' + delivery ' || share ELSE ': ' || share END || ' FCFA');
    IF e.kind = 'vendor' AND vnet > 0 THEN
      UPDATE vendors SET balance = balance + vnet WHERE id = e.vendor_id;
      INSERT INTO vendor_ledger (vendor_id, direction, amount, kind, errand_id, description)
      VALUES (e.vendor_id, 'credit', vnet, 'order', e.id, format('Order %s: %s FCFA - %s%% commission (%s)', e.code, e.goods_total, v.commission_pct, vcom));
    END IF;
  END IF;
  PERFORM public.errand_log(e.id, 'delivered', NULL);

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
  RETURN jsonb_build_object('status', 'delivered', 'charged', final, 'earning', share + CASE WHEN e.payment_method = 'wallet' AND e.kind IN ('market', 'essentials') THEN coalesce(e.goods_total, 0) ELSE 0 END);
END $$;

-- Vendor payouts to mobile money (processed by an admin, like driver payouts).
CREATE OR REPLACE FUNCTION public.request_vendor_payout(p_vendor uuid, p_amount int, p_operator text, p_phone text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v vendors%ROWTYPE; pid uuid; ph text := public.normalize_cm_phone(p_phone);
  minp int := coalesce(((SELECT value FROM app_settings WHERE key = 'vendors') ->> 'min_payout')::int, 5000);
BEGIN
  IF NOT public.is_vendor_member(p_vendor, true) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v FROM vendors WHERE id = p_vendor FOR UPDATE;
  IF p_operator NOT IN ('mtn', 'orange') THEN RAISE EXCEPTION 'INVALID_OPERATOR'; END IF;
  IF p_amount IS NULL OR p_amount < minp THEN RAISE EXCEPTION 'MIN_PAYOUT: % FCFA minimum', minp; END IF;
  IF p_amount > v.balance THEN RAISE EXCEPTION 'INSUFFICIENT_BALANCE'; END IF;
  IF EXISTS (SELECT 1 FROM vendor_payouts WHERE vendor_id = p_vendor AND status = 'requested') THEN RAISE EXCEPTION 'PAYOUT_ALREADY_REQUESTED'; END IF;
  UPDATE vendors SET balance = balance - p_amount WHERE id = p_vendor;
  INSERT INTO vendor_payouts (vendor_id, amount, operator, phone, requested_by) VALUES (p_vendor, p_amount, p_operator, ph, auth.uid()) RETURNING id INTO pid;
  INSERT INTO vendor_ledger (vendor_id, direction, amount, kind, payout_id, description) VALUES (p_vendor, 'debit', p_amount, 'payout', pid, 'Payout requested to ••' || right(ph, 4));
  RETURN pid;
END $$;
REVOKE ALL ON FUNCTION public.request_vendor_payout(uuid, int, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_vendor_payout(uuid, int, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_process_vendor_payout(p_payout uuid, p_paid boolean, p_reference text DEFAULT NULL, p_note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE po vendor_payouts%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO po FROM vendor_payouts WHERE id = p_payout FOR UPDATE;
  IF po.id IS NULL OR po.status <> 'requested' THEN RAISE EXCEPTION 'NOT_PENDING'; END IF;
  IF p_paid AND coalesce(trim(p_reference), '') = '' THEN RAISE EXCEPTION 'REFERENCE_REQUIRED: the mobile money transaction id'; END IF;
  UPDATE vendor_payouts SET status = CASE WHEN p_paid THEN 'paid' ELSE 'rejected' END, provider_reference = left(p_reference, 80), note = left(p_note, 300),
    processed_by = auth.uid(), processed_at = now() WHERE id = po.id;
  IF NOT p_paid THEN
    UPDATE vendors SET balance = balance + po.amount WHERE id = po.vendor_id;
    INSERT INTO vendor_ledger (vendor_id, direction, amount, kind, payout_id, description) VALUES (po.vendor_id, 'credit', po.amount, 'payout_returned', po.id, 'Payout not sent: back to balance');
  END IF;
  RETURN jsonb_build_object('status', CASE WHEN p_paid THEN 'paid' ELSE 'rejected' END);
END $$;
REVOKE ALL ON FUNCTION public.admin_process_vendor_payout(uuid, boolean, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_process_vendor_payout(uuid, boolean, text, text) TO authenticated;

-- ===========================================================================
-- 3. Gifts: top up a loved one's wallet
-- ===========================================================================
CREATE TABLE IF NOT EXISTS public.wallet_gifts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  recipient_phone text NOT NULL,          -- 2376XXXXXXXX
  recipient_name text,
  recipient_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  amount integer NOT NULL CHECK (amount > 0),
  message text,
  funding text NOT NULL CHECK (funding IN ('wallet', 'payment')),
  payment_reference text UNIQUE,
  status text NOT NULL DEFAULT 'awaiting_payment' CHECK (status IN ('awaiting_payment', 'waiting_signup', 'delivered', 'refunded', 'failed', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz,
  expires_at timestamptz
);
CREATE INDEX IF NOT EXISTS wallet_gifts_phone_idx ON public.wallet_gifts (recipient_phone) WHERE status = 'waiting_signup';
ALTER TABLE public.wallet_gifts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Gift sender and recipient" ON public.wallet_gifts;
CREATE POLICY "Gift sender and recipient" ON public.wallet_gifts FOR SELECT TO authenticated
  USING (sender_id = auth.uid() OR recipient_id = auth.uid() OR public.is_admin());

/** Credits the gift now if the number has an account, else waits for sign-up. */
CREATE OR REPLACE FUNCTION public.deliver_gift(p_gift uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE g wallet_gifts%ROWTYPE; rid uuid; sender text; base text := rtrim(coalesce(public.errand_setting('app_url') #>> '{}', 'https://mboaexpress.cm'), '/');
  days int := coalesce(((SELECT value FROM app_settings WHERE key = 'gifts') ->> 'claim_days')::int, 90);
BEGIN
  SELECT * INTO g FROM wallet_gifts WHERE id = p_gift FOR UPDATE;
  IF g.status NOT IN ('awaiting_payment', 'waiting_signup') THEN RETURN g.status; END IF;
  SELECT split_part(full_name, ' ', 1) INTO sender FROM profiles WHERE id = g.sender_id;
  rid := public.channel_user(g.recipient_phone);
  IF rid IS NOT NULL AND rid <> g.sender_id THEN
    UPDATE profiles SET wallet_balance = coalesce(wallet_balance, 0) + g.amount WHERE id = rid;
    INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description)
    VALUES (rid, 'credit', 'Gift', g.amount, 'completed', 'GFT-' || upper(substr(replace(g.id::text, '-', ''), 1, 12)),
            left('Gift from ' || coalesce(sender, 'a loved one') || coalesce(': ' || g.message, ''), 300));
    UPDATE wallet_gifts SET status = 'delivered', recipient_id = rid, delivered_at = now() WHERE id = g.id;
    INSERT INTO channel_outbox (channel, phone, body) VALUES ('sms', g.recipient_phone,
      format('MboaExpress: %s vous offre %s FCFA sur votre portefeuille MboaExpress.%s', coalesce(sender, 'Un proche'), g.amount, coalesce(' « ' || g.message || ' »', '')));
    RETURN 'delivered';
  END IF;
  UPDATE wallet_gifts SET status = 'waiting_signup', expires_at = now() + make_interval(days => days) WHERE id = g.id;
  INSERT INTO channel_outbox (channel, phone, body) VALUES ('sms', g.recipient_phone,
    format('MboaExpress: %s vous offre %s FCFA (courses, gaz, trajets...). Créez votre compte avec ce numéro pour les recevoir : %s (valable %s jours).',
           coalesce(sender, 'Un proche'), g.amount, base, days));
  RETURN 'waiting_signup';
END $$;
REVOKE ALL ON FUNCTION public.deliver_gift(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.gift_checks(p_sender uuid, p_phone text, p_amount int) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE s jsonb := (SELECT value FROM app_settings WHERE key = 'gifts'); ph text := public.normalize_cm_phone(p_phone); me text;
BEGIN
  IF p_amount IS NULL OR p_amount < (s ->> 'min')::int OR p_amount > (s ->> 'max')::int THEN RAISE EXCEPTION 'GIFT_RANGE: % to % FCFA', s ->> 'min', s ->> 'max'; END IF;
  SELECT phone INTO me FROM profiles WHERE id = p_sender;
  IF public.channel_phone(me) = ph THEN RAISE EXCEPTION 'OWN_NUMBER: use Top up for your own wallet'; END IF;
  IF (SELECT coalesce(sum(amount), 0) FROM wallet_gifts WHERE sender_id = p_sender AND created_at > now() - interval '24 hours' AND status NOT IN ('failed', 'cancelled')) + p_amount > (s ->> 'daily_max')::int THEN
    RAISE EXCEPTION 'GIFT_DAILY_LIMIT: % FCFA a day', s ->> 'daily_max';
  END IF;
  IF public.is_isolated(p_sender) THEN RAISE EXCEPTION 'RESTRICTED' USING ERRCODE = '42501'; END IF;
  RETURN ph;
END $$;
REVOKE ALL ON FUNCTION public.gift_checks(uuid, text, int) FROM PUBLIC, anon, authenticated;

/** Gift from your own wallet: instant. */
CREATE OR REPLACE FUNCTION public.send_wallet_gift(p_phone text, p_amount int, p_name text DEFAULT NULL, p_message text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ph text; gid uuid; st text;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  ph := public.gift_checks(auth.uid(), p_phone, p_amount);
  UPDATE profiles SET wallet_balance = wallet_balance - p_amount WHERE id = auth.uid() AND wallet_balance >= p_amount;
  IF NOT FOUND THEN RAISE EXCEPTION 'INSUFFICIENT_WALLET_BALANCE'; END IF;
  INSERT INTO wallet_gifts (sender_id, recipient_phone, recipient_name, amount, message, funding)
  VALUES (auth.uid(), ph, left(nullif(trim(coalesce(p_name, '')), ''), 80), p_amount, left(nullif(trim(coalesce(p_message, '')), ''), 140), 'wallet')
  RETURNING id INTO gid;
  INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description)
  VALUES (auth.uid(), 'debit', 'MboaExpress Wallet', p_amount, 'completed', 'GFS-' || upper(substr(replace(gid::text, '-', ''), 1, 12)),
          left('Gift to ' || coalesce(nullif(trim(p_name), ''), '••' || right(ph, 4)), 300));
  st := public.deliver_gift(gid);
  RETURN jsonb_build_object('id', gid, 'status', st);
END $$;
REVOKE ALL ON FUNCTION public.send_wallet_gift(text, int, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_wallet_gift(text, int, text, text) TO authenticated;

/** Gift paid by card / mobile money (e.g. from abroad): prepare it, then pay with purpose 'gift_topup'. */
CREATE OR REPLACE FUNCTION public.prepare_gift(p_phone text, p_amount int, p_name text DEFAULT NULL, p_message text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ph text; gid uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  ph := public.gift_checks(auth.uid(), p_phone, p_amount);
  INSERT INTO wallet_gifts (sender_id, recipient_phone, recipient_name, amount, message, funding)
  VALUES (auth.uid(), ph, left(nullif(trim(coalesce(p_name, '')), ''), 80), p_amount, left(nullif(trim(coalesce(p_message, '')), ''), 140), 'payment')
  RETURNING id INTO gid;
  RETURN jsonb_build_object('id', gid, 'amount', p_amount);
END $$;
REVOKE ALL ON FUNCTION public.prepare_gift(text, int, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.prepare_gift(text, int, text, text) TO authenticated;

-- A number that signs up (or adds its phone) receives the gifts waiting for it.
CREATE OR REPLACE FUNCTION public.claim_waiting_gifts() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE g record;
BEGIN
  IF coalesce(NEW.phone, '') = '' OR (TG_OP = 'UPDATE' AND public.channel_phone(NEW.phone) = public.channel_phone(coalesce(OLD.phone, ''))) THEN RETURN NULL; END IF;
  FOR g IN SELECT id FROM wallet_gifts WHERE status = 'waiting_signup' AND recipient_phone = public.channel_phone(NEW.phone) AND sender_id <> NEW.id LOOP
    PERFORM public.deliver_gift(g.id);
  END LOOP;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS claim_waiting_gifts ON public.profiles;
CREATE TRIGGER claim_waiting_gifts AFTER INSERT OR UPDATE OF phone ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.claim_waiting_gifts();

/** Unclaimed gifts go back to the sender (daily). */
CREATE OR REPLACE FUNCTION public.expire_gifts() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE g wallet_gifts%ROWTYPE; n int := 0;
BEGIN
  FOR g IN SELECT * FROM wallet_gifts WHERE status = 'waiting_signup' AND expires_at < now() FOR UPDATE LOOP
    UPDATE profiles SET wallet_balance = coalesce(wallet_balance, 0) + g.amount WHERE id = g.sender_id;
    INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description)
    VALUES (g.sender_id, 'credit', 'Refund', g.amount, 'completed', 'GFR-' || upper(substr(replace(g.id::text, '-', ''), 1, 12)), 'Gift not claimed: back to your wallet');
    UPDATE wallet_gifts SET status = 'refunded' WHERE id = g.id;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.expire_gifts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.expire_gifts() TO service_role;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('mboa-expire-gifts', '20 3 * * *', 'SELECT public.expire_gifts()');
  END IF;
END $$;

-- Payments: a new purpose for gifts paid by card or mobile money.
ALTER TABLE public.payment_attempts DROP CONSTRAINT IF EXISTS payment_attempts_purpose_check;
ALTER TABLE public.payment_attempts ADD CONSTRAINT payment_attempts_purpose_check CHECK (purpose IN ('wallet_topup', 'ride', 'gift_topup'));

DROP FUNCTION IF EXISTS public.start_payment(text, text, text, integer, uuid);
CREATE OR REPLACE FUNCTION public.start_payment(
  p_purpose text, p_operator text, p_phone text,
  p_amount integer DEFAULT NULL, p_ride_id uuid DEFAULT NULL, p_gift_id uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user uuid := auth.uid();
  v_phone text;
  v_ref text := 'MBX' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 17));
  v_amount integer;
  v_ride ride_requests%ROWTYPE;
  v_gift wallet_gifts%ROWTYPE;
  v_demo boolean := coalesce((SELECT (value)::text::boolean FROM app_settings WHERE key = 'demo_wallet_topups'), false);
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF p_operator NOT IN ('mtn', 'orange', 'card') THEN RAISE EXCEPTION 'INVALID_OPERATOR'; END IF;
  -- Card payers may be abroad: any number; mobile money needs a Cameroonian number.
  IF p_operator = 'card' THEN
    BEGIN v_phone := normalize_cm_phone(p_phone); EXCEPTION WHEN raise_exception THEN v_phone := left(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 20); END;
  ELSE
    v_phone := normalize_cm_phone(p_phone);
  END IF;

  IF p_purpose = 'wallet_topup' THEN
    IF p_amount IS NULL OR p_amount < 100 OR p_amount > 1000000 THEN RAISE EXCEPTION 'INVALID_AMOUNT'; END IF;
    v_amount := p_amount;
    INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description)
    VALUES (v_user, 'credit', CASE p_operator WHEN 'mtn' THEN 'MTN MoMo' WHEN 'card' THEN 'Card' ELSE 'Orange Money' END,
            v_amount, CASE WHEN v_demo THEN 'completed' ELSE 'pending' END, v_ref,
            CASE WHEN v_demo THEN 'Top-up (demo mode)' ELSE 'Top-up' END);
    IF v_demo THEN
      UPDATE profiles SET wallet_balance = wallet_balance + v_amount WHERE id = v_user;
    END IF;
  ELSIF p_purpose = 'ride' THEN
    SELECT * INTO v_ride FROM ride_requests WHERE id = p_ride_id AND user_id = v_user FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'RIDE_NOT_FOUND'; END IF;
    IF v_ride.payment_status <> 'pending' THEN RAISE EXCEPTION 'RIDE_NOT_PAYABLE'; END IF;
    IF v_ride.status = 'cancelled' THEN RAISE EXCEPTION 'RIDE_NOT_PAYABLE'; END IF;
    v_amount := v_ride.fare::integer;
    IF v_amount IS NULL OR v_amount <= 0 THEN RAISE EXCEPTION 'RIDE_NOT_PAYABLE'; END IF;
    v_demo := false; -- ride payments always go through a provider
  ELSIF p_purpose = 'gift_topup' THEN
    SELECT * INTO v_gift FROM wallet_gifts WHERE id = p_gift_id AND sender_id = v_user FOR UPDATE;
    IF v_gift.id IS NULL OR v_gift.funding <> 'payment' OR v_gift.status <> 'awaiting_payment' OR v_gift.payment_reference IS NOT NULL THEN RAISE EXCEPTION 'GIFT_NOT_PAYABLE'; END IF;
    v_amount := v_gift.amount;
    UPDATE wallet_gifts SET payment_reference = v_ref WHERE id = v_gift.id;
  ELSE
    RAISE EXCEPTION 'INVALID_PURPOSE';
  END IF;

  INSERT INTO payment_attempts (reference, user_id, purpose, ride_id, amount, operator, phone, status, provider)
  VALUES (v_ref, v_user, p_purpose, CASE WHEN p_purpose = 'ride' THEN p_ride_id END, v_amount,
          p_operator, coalesce(nullif(v_phone, ''), '0'), CASE WHEN v_demo THEN 'success' ELSE 'initiated' END,
          CASE WHEN v_demo THEN 'demo' END);
  IF p_purpose = 'gift_topup' AND v_demo THEN PERFORM public.deliver_gift(v_gift.id); END IF;

  RETURN jsonb_build_object('reference', v_ref, 'amount', v_amount, 'currency', 'XAF', 'phone', v_phone, 'demo', v_demo);
END;
$$;
REVOKE ALL ON FUNCTION public.start_payment(text, text, text, integer, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_payment(text, text, text, integer, uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.settle_payment(
  p_reference text, p_success boolean, p_amount integer DEFAULT NULL, p_reason text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a payment_attempts%ROWTYPE; gid uuid;
BEGIN
  SELECT * INTO a FROM payment_attempts WHERE reference = p_reference FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('reference', p_reference, 'changed', false, 'error', 'NOT_FOUND'); END IF;
  IF a.status IN ('success', 'failed') THEN
    RETURN jsonb_build_object('reference', p_reference, 'changed', false, 'status', a.status);
  END IF;
  IF p_success AND p_amount IS NOT NULL AND p_amount <> a.amount THEN
    p_success := false;
    p_reason := 'AMOUNT_MISMATCH';
  END IF;
  UPDATE payment_attempts
  SET status = CASE WHEN p_success THEN 'success' ELSE 'failed' END,
      failure_reason = CASE WHEN p_success THEN NULL ELSE left(coalesce(p_reason, 'FAILED'), 200) END,
      updated_at = now()
  WHERE id = a.id;

  IF a.purpose = 'wallet_topup' THEN
    PERFORM wallet_confirm_topup(a.reference, p_success);
  ELSIF a.purpose = 'ride' AND p_success THEN
    UPDATE ride_requests SET payment_status = 'paid' WHERE id = a.ride_id AND payment_status <> 'paid';
  ELSIF a.purpose = 'gift_topup' THEN
    SELECT id INTO gid FROM wallet_gifts WHERE payment_reference = a.reference;
    IF gid IS NOT NULL THEN
      IF p_success THEN PERFORM public.deliver_gift(gid); ELSE UPDATE wallet_gifts SET status = 'failed' WHERE id = gid AND status = 'awaiting_payment'; END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object('reference', p_reference, 'changed', true, 'status', CASE WHEN p_success THEN 'success' ELSE 'failed' END);
END;
$$;
REVOKE ALL ON FUNCTION public.settle_payment(text, boolean, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_payment(text, boolean, integer, text) TO service_role;

DO $$ DECLARE t text; BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH t IN ARRAY ARRAY['vendors', 'wallet_gifts'] LOOP
      IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
      END IF;
    END LOOP;
  END IF;
END $$;

-- ===========================================================================
-- 4. Admin settings for partners (company details printed on contracts, defaults)
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.admin_vendor_settings(p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE cur jsonb := (SELECT value FROM app_settings WHERE key = 'vendors'); k text; v jsonb;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF p_value IS NULL THEN RETURN cur; END IF;
  FOR k, v IN SELECT * FROM jsonb_each(p_value) LOOP
    IF k = 'default_commission_pct' THEN
      IF jsonb_typeof(v) <> 'number' OR v::numeric < 0 OR v::numeric > 50 THEN RAISE EXCEPTION 'INVALID_SETTING %', k; END IF;
    ELSIF k = 'min_payout' THEN
      IF jsonb_typeof(v) <> 'number' OR v::numeric < 0 OR v::numeric > 1000000 THEN RAISE EXCEPTION 'INVALID_SETTING %', k; END IF;
    ELSIF k = 'payout_frequency' THEN
      IF v #>> '{}' NOT IN ('daily', 'weekly', 'monthly') THEN RAISE EXCEPTION 'INVALID_SETTING %', k; END IF;
    ELSIF k = 'company' THEN
      IF jsonb_typeof(v) <> 'object' THEN RAISE EXCEPTION 'INVALID_SETTING %', k; END IF;
      v := (cur -> 'company') || (SELECT coalesce(jsonb_object_agg(ck, left(cv #>> '{}', 120)), '{}'::jsonb) FROM jsonb_each(v) AS c(ck, cv)
                                  WHERE ck IN ('name', 'city', 'country', 'rccm', 'niu', 'signatory', 'signatory_title', 'address'));
    ELSE
      RAISE EXCEPTION 'UNKNOWN_SETTING %', k;
    END IF;
    cur := jsonb_set(cur, ARRAY[k], v);
  END LOOP;
  UPDATE app_settings SET value = cur WHERE key = 'vendors';
  RETURN cur;
END $$;
REVOKE ALL ON FUNCTION public.admin_vendor_settings(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_vendor_settings(jsonb) TO authenticated;
