-- The partnership offer as a professional document
--
-- 1. Each contract gets a reference (MBX-PART-2026-00001) and, once approved,
--    an offer validity date (30 days by default, app_settings.vendors.offer_days).
-- 2. contract_document(id): everything the document shows (letterhead with
--    MboaExpress's company details, both parties, key terms, the text, the
--    electronic signatures), for the business's members and admins.
-- 3. The business can approve (sign) or decline: either ask for changes (a new
--    version is drafted) or turn the offer down (the application is closed).

ALTER TABLE public.vendor_contracts ADD COLUMN IF NOT EXISTS reference text;
ALTER TABLE public.vendor_contracts ADD COLUMN IF NOT EXISTS offer_expires_at timestamptz;
ALTER TABLE public.vendor_contracts ADD COLUMN IF NOT EXISTS decline_kind text CHECK (decline_kind IN ('changes', 'refuse'));
CREATE SEQUENCE IF NOT EXISTS public.vendor_contract_ref_seq;
CREATE UNIQUE INDEX IF NOT EXISTS vendor_contracts_reference_idx ON public.vendor_contracts (reference) WHERE reference IS NOT NULL;

UPDATE public.app_settings SET value = value || '{"offer_days": 30}'::jsonb WHERE key = 'vendors' AND NOT value ? 'offer_days';

CREATE OR REPLACE FUNCTION public.vendor_contract_reference() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.reference IS NULL THEN
    -- One reference per business; versions are told apart by "v2", "v3"…
    SELECT reference INTO NEW.reference FROM vendor_contracts WHERE vendor_id = NEW.vendor_id AND reference IS NOT NULL ORDER BY version LIMIT 1;
    IF NEW.reference IS NOT NULL THEN NEW.reference := split_part(NEW.reference, '-v', 1) || '-v' || NEW.version; END IF;
    IF NEW.reference IS NULL THEN
      NEW.reference := 'MBX-PART-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('vendor_contract_ref_seq')::text, 5, '0') || CASE WHEN NEW.version > 1 THEN '-v' || NEW.version ELSE '' END;
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS vendor_contract_reference ON public.vendor_contracts;
CREATE TRIGGER vendor_contract_reference BEFORE INSERT ON public.vendor_contracts FOR EACH ROW EXECUTE FUNCTION public.vendor_contract_reference();
-- Existing contracts get one too.
UPDATE public.vendor_contracts c SET reference = 'MBX-PART-' || to_char(c.created_at, 'YYYY') || '-' || lpad(nextval('vendor_contract_ref_seq')::text, 5, '0') || CASE WHEN c.version > 1 THEN '-v' || c.version ELSE '' END
WHERE c.reference IS NULL;

-- Approving sets how long the offer stays open.
CREATE OR REPLACE FUNCTION public.approve_vendor_contract(p_contract uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c vendor_contracts%ROWTYPE; v vendors%ROWTYPE;
  days int := coalesce(((SELECT value FROM app_settings WHERE key = 'vendors') ->> 'offer_days')::int, 30);
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  UPDATE vendor_contracts SET status = 'approved', approved_by = auth.uid(), approved_at = now(), offer_expires_at = now() + make_interval(days => days)
  WHERE id = p_contract AND status = 'draft' RETURNING * INTO c;
  IF c.id IS NULL THEN RAISE EXCEPTION 'NOT_A_DRAFT'; END IF;
  UPDATE vendors SET status = CASE WHEN status IN ('active', 'paused') THEN status ELSE 'contract_sent' END WHERE id = c.vendor_id RETURNING * INTO v;
  INSERT INTO channel_outbox (channel, phone, body)
  SELECT 'sms', public.channel_phone(v.phone), format('MboaExpress: votre offre de partenariat %s (%s) est prête. Ouvrez l''application > Mon commerce pour la lire, puis l''accepter ou la refuser avant le %s.', c.reference, v.name, to_char(c.offer_expires_at, 'DD/MM/YYYY'))
  WHERE length(regexp_replace(coalesce(v.phone, ''), '\D', '', 'g')) >= 8;
  RETURN jsonb_build_object('status', 'approved', 'reference', c.reference, 'offer_expires_at', c.offer_expires_at);
END $$;
REVOKE ALL ON FUNCTION public.approve_vendor_contract(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_vendor_contract(uuid) TO authenticated;

-- Accepting checks the offer is still open.
CREATE OR REPLACE FUNCTION public.accept_vendor_contract(p_contract uuid, p_hash text, p_name text, p_title text, p_signature text, p_ip text DEFAULT NULL, p_user_agent text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c vendor_contracts%ROWTYPE;
BEGIN
  SELECT * INTO c FROM vendor_contracts WHERE id = p_contract FOR UPDATE;
  IF c.id IS NULL OR NOT public.is_vendor_member(c.vendor_id, true) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF c.status <> 'approved' THEN RAISE EXCEPTION 'NOT_AVAILABLE: this contract is not waiting for your acceptance'; END IF;
  IF c.offer_expires_at IS NOT NULL AND c.offer_expires_at < now() THEN RAISE EXCEPTION 'OFFER_EXPIRED: this offer has expired; ask MboaExpress for a new one'; END IF;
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
    prep_minutes = coalesce((c.terms ->> 'prep_minutes')::int, prep_minutes),
    activated_at = coalesce(activated_at, now())
  WHERE id = c.vendor_id;
  RETURN jsonb_build_object('status', 'accepted', 'vendor_status', (SELECT status FROM vendors WHERE id = c.vendor_id));
END $$;
REVOKE ALL ON FUNCTION public.accept_vendor_contract(uuid, text, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_vendor_contract(uuid, text, text, text, text, text, text) TO authenticated;

-- Decline: ask for changes, or turn the offer down.
DROP FUNCTION IF EXISTS public.decline_vendor_contract(uuid, text);
CREATE OR REPLACE FUNCTION public.decline_vendor_contract(p_contract uuid, p_reason text, p_kind text DEFAULT 'changes') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c vendor_contracts%ROWTYPE; why text := left(nullif(trim(coalesce(p_reason, '')), ''), 500);
BEGIN
  SELECT * INTO c FROM vendor_contracts WHERE id = p_contract FOR UPDATE;
  IF c.id IS NULL OR NOT public.is_vendor_member(c.vendor_id, true) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF c.status <> 'approved' THEN RAISE EXCEPTION 'NOT_AVAILABLE'; END IF;
  IF p_kind NOT IN ('changes', 'refuse') THEN RAISE EXCEPTION 'INVALID_KIND'; END IF;
  IF p_kind = 'changes' AND why IS NULL THEN RAISE EXCEPTION 'REASON_REQUIRED: say what you would like changed'; END IF;
  UPDATE vendor_contracts SET status = 'declined', decline_kind = p_kind, decline_reason = why WHERE id = c.id;
  UPDATE vendors SET
    status = CASE WHEN status IN ('active', 'paused') THEN status WHEN p_kind = 'refuse' THEN 'rejected' ELSE 'contract_draft' END,
    is_open = CASE WHEN p_kind = 'refuse' AND status NOT IN ('active', 'paused') THEN false ELSE is_open END,
    admin_note = CASE WHEN p_kind = 'refuse' THEN left('Offer ' || coalesce(c.reference, '') || ' declined by the business' || coalesce(': ' || why, ''), 500) ELSE admin_note END
  WHERE id = c.vendor_id;
  RETURN jsonb_build_object('status', 'declined', 'kind', p_kind);
END $$;
REVOKE ALL ON FUNCTION public.decline_vendor_contract(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.decline_vendor_contract(uuid, text, text) TO authenticated;

/** Everything the contract document shows. */
CREATE OR REPLACE FUNCTION public.contract_document(p_contract uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE c vendor_contracts%ROWTYPE; v vendors%ROWTYPE; s jsonb := (SELECT value FROM app_settings WHERE key = 'vendors');
BEGIN
  SELECT * INTO c FROM vendor_contracts WHERE id = p_contract;
  IF c.id IS NULL THEN RETURN NULL; END IF;
  IF NOT (public.is_admin() OR (public.is_vendor_member(c.vendor_id) AND c.status IN ('approved', 'accepted', 'declined', 'superseded'))) THEN
    RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v FROM vendors WHERE id = c.vendor_id;
  RETURN jsonb_build_object(
    'id', c.id, 'reference', c.reference, 'version', c.version, 'status', c.status, 'language', v.contract_language,
    'created_at', c.created_at, 'approved_at', c.approved_at, 'offer_expires_at', c.offer_expires_at,
    'accepted_at', c.accepted_at, 'accept_name', c.accept_name, 'accept_title', c.accept_title, 'accept_signature', c.accept_signature,
    'decline_kind', c.decline_kind, 'decline_reason', c.decline_reason,
    'body', c.body, 'body_hash', c.body_hash, 'drafted_by', c.drafted_by,
    'terms', c.terms || jsonb_build_object('min_payout', coalesce(c.terms -> 'min_payout', s -> 'min_payout'), 'prep_minutes', coalesce(c.terms -> 'prep_minutes', to_jsonb(v.prep_minutes))),
    'company', coalesce(c.terms -> 'company', s -> 'company'),
    'vendor', jsonb_build_object('name', v.name, 'category', v.category, 'address', v.address, 'city', v.city, 'phone', v.phone, 'email', v.email,
      'contact_name', v.contact_name, 'contact_title', v.contact_title, 'rccm', v.rccm, 'niu', v.niu));
END $$;
REVOKE ALL ON FUNCTION public.contract_document(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.contract_document(uuid) TO authenticated;
