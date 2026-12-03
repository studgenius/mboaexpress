/*
  Security hardening for the web platform (Supabase).

  Fixes found in the technical assessment and confirmed by applying all
  migrations to a test database (tests/supabase/run.sh):

  1. Anyone could sign up as 'admin': the signup trigger copied `role` from
     user-supplied metadata. Now only customer / driver / owner can be chosen.
  2. Anyone could make themselves admin later, or change their own rating,
     trip count, provider status or wallet balance, through the
     "update own profile" policy. A trigger now protects those columns.
  3. The wallet could be topped up from the browser with any amount and no
     payment. Top-ups are now 'pending' until the payment provider confirms
     them (wallet_confirm_topup, server-only), unless the explicit demo switch
     app_settings.demo_wallet_topups is turned on.
  4. A customer could mark their own ride 'paid' or change its fare. Ride
     money fields can now only be changed by server functions; wallet_pay
     charges the ride's own fare and marks it paid in one transaction.
  5. Drivers could not accept rides at all (the update policy only allowed an
     already-assigned driver). A claim policy now lets a driver take an
     unassigned 'searching' ride, atomically.
  6. Every signed-in user could read every ride request and every SOS alert
     (with locations), and delete or forge any review.

  Re-runnable. Apply after 20261203100000_reconstruct_missing_objects.sql.
  On the LIVE project, also list policies with
    select tablename, policyname, cmd, qual from pg_policies where schemaname='public';
  because permissive policies with other names would still OR in access.
*/

BEGIN;

-- ---------------------------------------------------------------------------
-- Helpers (SECURITY DEFINER so they can read profiles without RLS recursion)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin');
$$;

CREATE OR REPLACE FUNCTION public.is_driver() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role IN ('driver', 'owner'));
$$;

-- True when the statement comes straight from a client (PostgREST runs those
-- as anon/authenticated). Inside SECURITY DEFINER functions, current_user is
-- the function owner, so server functions are not restricted by the triggers.
CREATE OR REPLACE FUNCTION public.is_client_request() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT current_user IN ('anon', 'authenticated');
$$;

-- ---------------------------------------------------------------------------
-- 1. Signup: never trust the requested role beyond the self-service ones
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  requested text := lower(coalesce(NEW.raw_user_meta_data->>'role', 'customer'));
BEGIN
  INSERT INTO public.profiles (id, full_name, phone, role)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', 'New User'),
    COALESCE(NEW.raw_user_meta_data->>'phone', ''),
    CASE WHEN requested IN ('customer', 'driver', 'owner') THEN requested ELSE 'customer' END
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. Profiles: protected columns
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.protect_profile_columns()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT public.is_client_request() OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    -- Direct inserts (normally the signup trigger does this) get safe values.
    NEW.role := CASE WHEN NEW.role IN ('customer', 'driver', 'owner') THEN NEW.role ELSE 'customer' END;
    NEW.wallet_balance := 0;
    NEW.rating := 5.0;
    NEW.total_trips := 0;
    NEW.provider_status := 'pending';
    NEW.provider_activated_at := NULL;
    NEW.provider_quality_tier := 'pending';
    RETURN NEW;
  END IF;

  IF NEW.role IS DISTINCT FROM OLD.role
     OR NEW.wallet_balance IS DISTINCT FROM OLD.wallet_balance
     OR NEW.rating IS DISTINCT FROM OLD.rating
     OR NEW.total_trips IS DISTINCT FROM OLD.total_trips
     OR NEW.provider_activated_at IS DISTINCT FROM OLD.provider_activated_at
     OR NEW.provider_quality_tier IS DISTINCT FROM OLD.provider_quality_tier THEN
    RAISE EXCEPTION 'PROTECTED_FIELD: this profile field can only be changed by an administrator'
      USING ERRCODE = '42501';
  END IF;

  -- Providers may move themselves forward in onboarding, never to approved.
  IF NEW.provider_status IS DISTINCT FROM OLD.provider_status
     AND NEW.provider_status NOT IN ('documents_required', 'under_review') THEN
    RAISE EXCEPTION 'PROTECTED_FIELD: provider status % requires an administrator', NEW.provider_status
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS protect_profile_columns ON public.profiles;
CREATE TRIGGER protect_profile_columns
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_profile_columns();

-- Admins manage other users' profiles (role changes, approvals).
DROP POLICY IF EXISTS "Admins can update any profile" ON public.profiles;
CREATE POLICY "Admins can update any profile" ON public.profiles
  FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

-- ---------------------------------------------------------------------------
-- 3 + 4. Wallet: ledger-backed, server-controlled
-- ---------------------------------------------------------------------------
-- Replace any existing wallet_pay / wallet_topup (unknown signatures in the
-- live project) so no permissive overload survives.
DO $$
DECLARE f regprocedure;
BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p
           WHERE p.pronamespace = 'public'::regnamespace
             AND p.proname IN ('wallet_pay', 'wallet_topup')
  LOOP
    EXECUTE format('DROP FUNCTION %s', f);
  END LOOP;
END $$;

-- Internal: debit a user for a ride and mark it paid. Not callable by clients.
CREATE OR REPLACE FUNCTION public.wallet_charge_ride(
  p_user uuid, p_ride uuid, p_amount integer, p_description text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'INVALID_AMOUNT'; END IF;

  UPDATE profiles SET wallet_balance = wallet_balance - p_amount
  WHERE id = p_user AND wallet_balance >= p_amount;
  IF NOT FOUND THEN RAISE EXCEPTION 'INSUFFICIENT_WALLET_BALANCE'; END IF;

  INSERT INTO wallet_transactions (user_id, direction, method, amount, status, description, ride_id)
  VALUES (p_user, 'debit', 'MboaExpress Wallet', p_amount, 'completed', left(p_description, 300), p_ride);

  UPDATE ride_requests SET payment_status = 'paid' WHERE id = p_ride;
END;
$$;

CREATE OR REPLACE FUNCTION public.wallet_refund_ride(p_user uuid, p_ride uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_amount integer;
BEGIN
  SELECT sum(amount) INTO v_amount FROM wallet_transactions
  WHERE user_id = p_user AND ride_id = p_ride AND direction = 'debit' AND status = 'completed';
  IF coalesce(v_amount, 0) <= 0 THEN RETURN; END IF;

  UPDATE profiles SET wallet_balance = wallet_balance + v_amount WHERE id = p_user;
  INSERT INTO wallet_transactions (user_id, direction, method, amount, status, description, ride_id)
  VALUES (p_user, 'credit', 'Refund', v_amount, 'completed', 'Ride cancelled: refund', p_ride);
  UPDATE ride_requests SET payment_status = 'refunded' WHERE id = p_ride;
END;
$$;

-- Client: pay a ride from the wallet. Charges the ride's stored fare (p_amount
-- must match it) and marks the ride paid atomically.
CREATE FUNCTION public.wallet_pay(
  p_amount integer, p_description text DEFAULT NULL, p_ride_id uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user uuid := auth.uid();
  v_ride ride_requests%ROWTYPE;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF p_ride_id IS NULL THEN
    RAISE EXCEPTION 'RIDE_REQUIRED: wallet payments must reference a ride';
  END IF;

  SELECT * INTO v_ride FROM ride_requests WHERE id = p_ride_id AND user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'RIDE_NOT_FOUND'; END IF;
  IF v_ride.payment_status = 'paid' THEN RAISE EXCEPTION 'RIDE_ALREADY_PAID'; END IF;
  IF v_ride.fare IS NULL OR p_amount IS DISTINCT FROM v_ride.fare::integer THEN
    RAISE EXCEPTION 'AMOUNT_MISMATCH';
  END IF;

  PERFORM public.wallet_charge_ride(v_user, p_ride_id, v_ride.fare::integer,
    coalesce(p_description, 'Ride payment'));

  RETURN jsonb_build_object('ride_id', p_ride_id, 'payment_status', 'paid');
END;
$$;

-- Client: start a top-up. Credits nothing until the payment provider confirms
-- (wallet_confirm_topup), unless demo mode is explicitly on.
CREATE FUNCTION public.wallet_topup(
  p_amount integer, p_method text, p_reference text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user uuid := auth.uid();
  v_demo boolean := coalesce(
    (SELECT (value)::text::boolean FROM app_settings WHERE key = 'demo_wallet_topups'), false);
  v_tx wallet_transactions%ROWTYPE;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF p_amount IS NULL OR p_amount < 100 OR p_amount > 1000000 THEN RAISE EXCEPTION 'INVALID_AMOUNT'; END IF;
  IF coalesce(trim(p_method), '') = '' OR coalesce(trim(p_reference), '') = '' THEN
    RAISE EXCEPTION 'MISSING_FIELDS';
  END IF;

  INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description)
  VALUES (v_user, 'credit', left(p_method, 50), p_amount,
          CASE WHEN v_demo THEN 'completed' ELSE 'pending' END,
          left(p_reference, 100), CASE WHEN v_demo THEN 'Top-up (demo mode)' ELSE 'Top-up' END)
  RETURNING * INTO v_tx;

  IF v_demo THEN
    UPDATE profiles SET wallet_balance = wallet_balance + p_amount WHERE id = v_user;
  END IF;

  RETURN jsonb_build_object('id', v_tx.id, 'status', v_tx.status, 'reference', v_tx.reference);
END;
$$;

-- Server only (payment-provider webhook / Edge Function with the service key):
-- settle a pending top-up exactly once.
CREATE OR REPLACE FUNCTION public.wallet_confirm_topup(p_reference text, p_success boolean DEFAULT true)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_tx wallet_transactions%ROWTYPE;
BEGIN
  UPDATE wallet_transactions
  SET status = CASE WHEN p_success THEN 'completed' ELSE 'failed' END
  WHERE reference = p_reference AND direction = 'credit' AND status = 'pending'
  RETURNING * INTO v_tx;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('reference', p_reference, 'changed', false);
  END IF;

  IF p_success THEN
    UPDATE profiles SET wallet_balance = wallet_balance + v_tx.amount WHERE id = v_tx.user_id;
  END IF;

  RETURN jsonb_build_object('reference', p_reference, 'changed', true, 'status', v_tx.status);
END;
$$;

REVOKE ALL ON FUNCTION public.wallet_charge_ride(uuid, uuid, integer, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.wallet_refund_ride(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.wallet_confirm_topup(text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.wallet_confirm_topup(text, boolean) TO service_role;
REVOKE ALL ON FUNCTION public.wallet_pay(integer, text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.wallet_topup(integer, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.wallet_pay(integer, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.wallet_topup(integer, text, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 4 + 5 + 6. Ride requests
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.protect_ride_request()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE uid uuid := auth.uid();
BEGIN
  IF NOT public.is_client_request() OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.user_id := uid;
    NEW.driver_id := NULL;
    NEW.status := 'searching';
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

  -- The passenger (when not also the driver) may only cancel.
  IF NEW.status IS DISTINCT FROM OLD.status
     AND OLD.user_id = uid AND NEW.driver_id IS DISTINCT FROM uid
     AND NEW.status <> 'cancelled' THEN
    RAISE EXCEPTION 'PROTECTED_FIELD: passengers can only cancel a ride' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS protect_ride_request ON public.ride_requests;
CREATE TRIGGER protect_ride_request
  BEFORE INSERT OR UPDATE ON public.ride_requests
  FOR EACH ROW EXECUTE FUNCTION public.protect_ride_request();

DROP POLICY IF EXISTS "Authenticated can view ride requests" ON public.ride_requests;
DROP POLICY IF EXISTS "Participants and drivers can view ride requests" ON public.ride_requests;
CREATE POLICY "Participants and drivers can view ride requests" ON public.ride_requests
  FOR SELECT TO authenticated USING (
    user_id = auth.uid()
    OR driver_id = auth.uid()
    OR public.is_admin()
    OR (status = 'searching' AND driver_id IS NULL AND public.is_driver())
  );

DROP POLICY IF EXISTS "Drivers can claim open ride requests" ON public.ride_requests;
CREATE POLICY "Drivers can claim open ride requests" ON public.ride_requests
  FOR UPDATE TO authenticated
  USING (status = 'searching' AND driver_id IS NULL AND public.is_driver())
  WITH CHECK (driver_id = auth.uid());

DROP POLICY IF EXISTS "Admins can update ride requests" ON public.ride_requests;
CREATE POLICY "Admins can update ride requests" ON public.ride_requests
  FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

-- ---------------------------------------------------------------------------
-- 6. SOS alerts: only the person and administrators
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Authenticated can view SOS alerts" ON public.sos_alerts;
DROP POLICY IF EXISTS "Owners and admins can view SOS alerts" ON public.sos_alerts;
CREATE POLICY "Owners and admins can view SOS alerts" ON public.sos_alerts
  FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin());

-- ---------------------------------------------------------------------------
-- 6. Reviews: only the ride's passenger can review it; only they or admins delete
-- ---------------------------------------------------------------------------
ALTER TABLE public.ride_reviews
  ADD COLUMN IF NOT EXISTS reviewer_id uuid DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE SET NULL;

DROP POLICY IF EXISTS "Authenticated can create reviews" ON public.ride_reviews;
DROP POLICY IF EXISTS "Reviewers can delete reviews" ON public.ride_reviews;
DROP POLICY IF EXISTS "Passengers can review their rides" ON public.ride_reviews;
DROP POLICY IF EXISTS "Reviewers and admins can delete reviews" ON public.ride_reviews;

CREATE POLICY "Passengers can review their rides" ON public.ride_reviews
  FOR INSERT TO authenticated WITH CHECK (
    reviewer_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.ride_requests r
                WHERE r.id = ride_id AND r.user_id = auth.uid())
  );
CREATE POLICY "Reviewers and admins can delete reviews" ON public.ride_reviews
  FOR DELETE TO authenticated USING (reviewer_id = auth.uid() OR public.is_admin());

-- ---------------------------------------------------------------------------
-- Policies for the reconstructed tables
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Anyone can read active countries" ON public.countries;
CREATE POLICY "Anyone can read active countries" ON public.countries
  FOR SELECT TO anon, authenticated USING (is_active OR public.is_admin());
DROP POLICY IF EXISTS "Admins manage countries" ON public.countries;
CREATE POLICY "Admins manage countries" ON public.countries
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Anyone can read locations" ON public.cameroonian_locations;
CREATE POLICY "Anyone can read locations" ON public.cameroonian_locations
  FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "Admins manage locations" ON public.cameroonian_locations;
CREATE POLICY "Admins manage locations" ON public.cameroonian_locations
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Users manage own saved places" ON public.saved_places;
CREATE POLICY "Users manage own saved places" ON public.saved_places
  FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Users read own wallet transactions" ON public.wallet_transactions;
CREATE POLICY "Users read own wallet transactions" ON public.wallet_transactions
  FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS "Users read own quotes" ON public.ride_quotes;
CREATE POLICY "Users read own quotes" ON public.ride_quotes
  FOR SELECT TO authenticated USING (user_id = auth.uid());

DROP POLICY IF EXISTS "Admins manage app settings" ON public.app_settings;
CREATE POLICY "Admins manage app settings" ON public.app_settings
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

COMMIT;
