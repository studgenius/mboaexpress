-- Credit received from a relative, and money put in by top-up, pays for
-- services in the app and never leaves it as cash. Only earnings and tips can
-- be withdrawn. Before this, a gift sent to a driver could be withdrawn, which
-- made the wallet a money transfer. Safe to run twice.

CREATE OR REPLACE FUNCTION pg_temp.patch(p_fn text, p_old text, p_new text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE d text := (SELECT pg_get_functiondef(oid) FROM pg_proc WHERE proname = p_fn AND pronamespace = 'public'::regnamespace);
BEGIN
  IF position(p_new IN d) > 0 THEN RETURN; END IF;
  IF position(p_old IN d) = 0 THEN RAISE EXCEPTION 'patch: % has changed, "%" not found', p_fn, left(p_old, 60); END IF;
  EXECUTE replace(d, p_old, p_new);
END $$;

-- What is left of gifts and top-ups. Payments in the app use this part first.
CREATE OR REPLACE FUNCTION public.wallet_locked(p_user uuid) RETURNS int
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE t record; n int := 0;
BEGIN
  FOR t IN SELECT direction, method, amount, coalesce(reference, '') AS ref, coalesce(description, '') AS about FROM wallet_transactions
            WHERE user_id = p_user AND status = 'completed' ORDER BY created_at, (direction = 'debit') LOOP
    IF t.direction = 'credit' AND (t.method = 'Gift' OR t.ref LIKE 'GFR-%' OR t.about ILIKE '%top-up%' OR t.method ~* '(mtn|momo|orange|card|visa)') THEN n := n + t.amount;
    ELSIF t.direction = 'debit' AND t.method NOT IN ('Payout', 'Tax') THEN n := greatest(0, n - t.amount);
    END IF;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.wallet_locked(uuid) FROM PUBLIC, anon, authenticated;

SELECT pg_temp.patch('request_payout', $p$  IF EXISTS (SELECT 1 FROM driver_payouts WHERE driver_id = me.id AND status = 'requested')$p$,
$p$  IF p_amount > coalesce(me.wallet_balance, 0) - wallet_locked(me.id) THEN RAISE EXCEPTION 'CREDIT_ONLY: gifts and top-ups are used in the app, only earnings can be withdrawn'; END IF;
  IF EXISTS (SELECT 1 FROM driver_payouts WHERE driver_id = me.id AND status = 'requested')$p$);
SELECT pg_temp.patch('driver_wallet_summary', $p$    'pending_payout',$p$, $p$    'withdrawable', (SELECT greatest(0, coalesce(wallet_balance, 0) - wallet_locked(me)) FROM profiles WHERE id = me),
    'pending_payout',$p$);
