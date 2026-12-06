/*
  Mobile-money payments through several providers (Campay, Notch Pay, MTN
  MoMo direct, Orange Money direct, CamooPay), with failover.

  Flow
    1. App -> Edge Function payment-collect -> start_payment() (as the user):
       validates, prices from the database, records a payment_attempt.
    2. The function asks a provider to collect, then records which provider
       took it (payment_attempt_set_provider, server only).
    3. Provider callback (payment-webhook) or app polling (payment-status)
       -> the function asks the PROVIDER'S STATUS API for the truth
       -> settle_payment() (server only) credits the wallet / marks the ride
          paid exactly once, and only if the amount matches.
  Clients can read their own attempts but never write or settle them.
*/

BEGIN;

CREATE TABLE IF NOT EXISTS public.payment_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference text NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('wallet_topup', 'ride')),
  ride_id uuid REFERENCES public.ride_requests(id) ON DELETE SET NULL,
  amount integer NOT NULL CHECK (amount > 0),
  currency text NOT NULL DEFAULT 'XAF',
  operator text NOT NULL CHECK (operator IN ('mtn', 'orange')),
  phone text NOT NULL,
  provider text,
  provider_reference text,
  provider_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'initiated'
    CHECK (status IN ('initiated', 'pending', 'success', 'failed')),
  failure_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS payment_attempts_provider_ref_key
  ON public.payment_attempts (provider, provider_reference) WHERE provider_reference IS NOT NULL;
CREATE INDEX IF NOT EXISTS payment_attempts_user_idx ON public.payment_attempts (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS payment_attempts_ride_idx ON public.payment_attempts (ride_id) WHERE ride_id IS NOT NULL;

ALTER TABLE public.payment_attempts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users read own payment attempts" ON public.payment_attempts;
CREATE POLICY "Users read own payment attempts" ON public.payment_attempts
  FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin());

-- Cameroon numbers: 237 + 9 digits. Accepts "+237 6xx xx xx xx", "6xxxxxxxx".
CREATE OR REPLACE FUNCTION public.normalize_cm_phone(p_phone text) RETURNS text
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE d text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
BEGIN
  IF length(d) = 9 THEN d := '237' || d; END IF;
  IF d !~ '^2376[0-9]{8}$' THEN RAISE EXCEPTION 'INVALID_PHONE'; END IF;
  RETURN d;
END;
$$;

-- Client (via the payment-collect function, with the user's token).
CREATE OR REPLACE FUNCTION public.start_payment(
  p_purpose text, p_operator text, p_phone text,
  p_amount integer DEFAULT NULL, p_ride_id uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user uuid := auth.uid();
  v_phone text := normalize_cm_phone(p_phone);
  v_ref text := 'MBX' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 17));
  v_amount integer;
  v_ride ride_requests%ROWTYPE;
  v_demo boolean := coalesce(
    (SELECT (value)::text::boolean FROM app_settings WHERE key = 'demo_wallet_topups'), false);
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF p_operator NOT IN ('mtn', 'orange') THEN RAISE EXCEPTION 'INVALID_OPERATOR'; END IF;

  IF p_purpose = 'wallet_topup' THEN
    IF p_amount IS NULL OR p_amount < 100 OR p_amount > 1000000 THEN RAISE EXCEPTION 'INVALID_AMOUNT'; END IF;
    v_amount := p_amount;
    INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description)
    VALUES (v_user, 'credit', CASE p_operator WHEN 'mtn' THEN 'MTN MoMo' ELSE 'Orange Money' END,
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
  ELSE
    RAISE EXCEPTION 'INVALID_PURPOSE';
  END IF;

  INSERT INTO payment_attempts (reference, user_id, purpose, ride_id, amount, operator, phone, status, provider)
  VALUES (v_ref, v_user, p_purpose, CASE WHEN p_purpose = 'ride' THEN p_ride_id END, v_amount,
          p_operator, v_phone, CASE WHEN v_demo THEN 'success' ELSE 'initiated' END,
          CASE WHEN v_demo THEN 'demo' END);

  RETURN jsonb_build_object('reference', v_ref, 'amount', v_amount, 'currency', 'XAF',
                            'phone', v_phone, 'demo', v_demo);
END;
$$;

-- Server only: remember which provider accepted the collection.
CREATE OR REPLACE FUNCTION public.payment_attempt_set_provider(
  p_reference text, p_provider text, p_provider_reference text, p_provider_data jsonb DEFAULT '{}'::jsonb
) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE payment_attempts
  SET provider = p_provider, provider_reference = p_provider_reference,
      provider_data = coalesce(p_provider_data, '{}'::jsonb), status = 'pending', updated_at = now()
  WHERE reference = p_reference AND status = 'initiated';
$$;

-- Server only: settle once, after the provider's status API confirmed it.
CREATE OR REPLACE FUNCTION public.settle_payment(
  p_reference text, p_success boolean, p_amount integer DEFAULT NULL, p_reason text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a payment_attempts%ROWTYPE;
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
    UPDATE ride_requests SET payment_status = 'paid'
    WHERE id = a.ride_id AND payment_status <> 'paid';
  END IF;

  RETURN jsonb_build_object('reference', p_reference, 'changed', true,
                            'status', CASE WHEN p_success THEN 'success' ELSE 'failed' END);
END;
$$;

REVOKE ALL ON FUNCTION public.start_payment(text, text, text, integer, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_payment(text, text, text, integer, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.payment_attempt_set_provider(text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.settle_payment(text, boolean, integer, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.payment_attempt_set_provider(text, text, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.settle_payment(text, boolean, integer, text) TO service_role;

COMMIT;
