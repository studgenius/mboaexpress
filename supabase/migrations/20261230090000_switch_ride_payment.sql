-- A ride booked by card waits until the bank confirms. If the payment does not
-- go through, the passenger can now choose the wallet or cash instead of
-- waiting for nothing. Safe to run twice.

CREATE OR REPLACE FUNCTION public.switch_ride_payment(p_ride uuid, p_method text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND user_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'RIDE_NOT_FOUND'; END IF;
  IF r.payment_status = 'paid' THEN RAISE EXCEPTION 'ALREADY_PAID: this ride is paid'; END IF;
  IF r.status <> 'searching' OR r.driver_id IS NOT NULL OR r.payment_status NOT IN ('pending', 'failed') THEN RAISE EXCEPTION 'NOT_NOW: this payment can no longer be changed'; END IF;
  IF p_method = 'wallet' THEN
    PERFORM wallet_charge_ride(r.user_id, r.id, r.fare::int, 'Ride: ' || r.pickup || ' → ' || r.destination);
    UPDATE ride_requests SET payment_method = 'MboaExpress Wallet' WHERE id = r.id;
  ELSIF p_method = 'cash' THEN
    UPDATE ride_requests SET payment_method = 'Cash', payment_status = 'pay_on_arrival' WHERE id = r.id;
  ELSE RAISE EXCEPTION 'INVALID_METHOD';
  END IF;
  -- Call drivers now, not at the next minute, and search for the full time.
  UPDATE job_dispatch SET from_at = now() WHERE kind = 'ride' AND job_id = r.id;
  BEGIN PERFORM dispatch_job('ride', r.id); EXCEPTION WHEN OTHERS THEN RAISE WARNING 'dispatch after switch %: %', r.id, SQLERRM; END;
  RETURN p_method;
END $$;
REVOKE ALL ON FUNCTION public.switch_ride_payment(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.switch_ride_payment(uuid, text) TO authenticated;

-- The bank may still confirm later: that money must not be lost. A ride that is
-- already paid, or now paid in cash, turns it into credit in the wallet.
DO $$
DECLARE d text := (SELECT pg_get_functiondef(oid) FROM pg_proc WHERE proname = 'settle_payment' AND pronamespace = 'public'::regnamespace);
  a text := $p$    UPDATE ride_requests SET payment_status = 'paid' WHERE id = a.ride_id AND payment_status <> 'paid';$p$;
BEGIN
  IF position('LATE-' IN d) > 0 THEN RETURN; END IF;
  IF position(a IN d) = 0 THEN RAISE EXCEPTION 'settle_payment has changed'; END IF;
  EXECUTE replace(d, a, $p$    IF EXISTS (SELECT 1 FROM ride_requests WHERE id = a.ride_id AND (payment_status = 'paid' OR (status <> 'cancelled' AND payment_method ~* '(cash|wallet)'))) THEN
      UPDATE profiles SET wallet_balance = coalesce(wallet_balance, 0) + a.amount WHERE id = a.user_id;
      INSERT INTO wallet_transactions (user_id, direction, method, amount, status, reference, description, ride_id)
      VALUES (a.user_id, 'credit', 'Refund', a.amount, 'completed', 'LATE-' || a.reference, 'Payment confirmed late: kept as a wallet top-up', a.ride_id);
    ELSE
      UPDATE ride_requests SET payment_status = 'paid' WHERE id = a.ride_id;
    END IF;$p$);
END $$;
