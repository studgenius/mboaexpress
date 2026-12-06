-- Tips for errands, like trip tips: optional, from the wallet (instant) or
-- promised in cash, 100 % to the driver, up to 24 hours after delivery.
-- Same limits as trip tips (app_settings.tips: max_amount, max_percent, window_hours).

CREATE TABLE IF NOT EXISTS public.errand_tips (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  errand_id uuid NOT NULL UNIQUE REFERENCES public.errands(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  driver_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  amount integer NOT NULL CHECK (amount > 0),
  method text NOT NULL CHECK (method IN ('wallet', 'cash')),
  status text NOT NULL CHECK (status IN ('paid', 'pledged', 'confirmed')),
  message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz
);
CREATE INDEX IF NOT EXISTS errand_tips_driver_idx ON public.errand_tips (driver_id, created_at DESC);
ALTER TABLE public.errand_tips ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Errand tip parties and admins" ON public.errand_tips;
CREATE POLICY "Errand tip parties and admins" ON public.errand_tips FOR SELECT TO authenticated
  USING (customer_id = auth.uid() OR driver_id = auth.uid() OR public.is_admin());

CREATE OR REPLACE FUNCTION public.add_errand_tip(p_errand uuid, p_amount integer, p_method text, p_message text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e errands%ROWTYPE; me profiles%ROWTYPE; cap integer; base integer; first text; drv text; tid uuid;
BEGIN
  SELECT * INTO e FROM errands WHERE id = p_errand FOR UPDATE;
  IF e.id IS NULL OR e.customer_id IS DISTINCT FROM auth.uid() OR e.driver_id IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF NOT (e.status = 'delivering' OR (e.status = 'delivered' AND e.delivered_at > now() - make_interval(hours => public.tip_setting('window_hours', 24)::int))) THEN
    RAISE EXCEPTION 'TIP_WINDOW_CLOSED';
  END IF;
  IF EXISTS (SELECT 1 FROM errand_tips WHERE errand_id = p_errand) THEN RAISE EXCEPTION 'ALREADY_TIPPED'; END IF;
  IF p_method NOT IN ('wallet', 'cash') THEN RAISE EXCEPTION 'INVALID_METHOD'; END IF;
  -- The percentage applies to what the driver earns from (fee and service), plus the goods for small baskets.
  base := coalesce(e.charged_amount, coalesce(e.goods_total, e.estimate) + e.delivery_fee + e.service_fee);
  cap := least(public.tip_setting('max_amount', 10000), greatest(500, round(base * public.tip_setting('max_percent', 50) / 100)))::int;
  IF p_amount IS NULL OR p_amount < 100 OR p_amount > cap THEN RAISE EXCEPTION 'TIP_RANGE: 100 to % XAF', cap; END IF;

  SELECT * INTO me FROM profiles WHERE id = auth.uid() FOR UPDATE;
  first := split_part(coalesce(me.full_name, 'Customer'), ' ', 1);
  SELECT split_part(coalesce(full_name, 'your driver'), ' ', 1) INTO drv FROM profiles WHERE id = e.driver_id;
  IF p_method = 'wallet' THEN
    PERFORM public.errand_wallet(me.id, e.id, 'debit', p_amount, 'TIP-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)), 'MboaExpress Wallet', 'Tip for ' || drv || ' (errand ' || e.code || ')');
    PERFORM public.errand_wallet(e.driver_id, e.id, 'credit', p_amount, 'TIP-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)), 'MboaExpress Wallet', 'Tip from ' || first || ' (errand ' || e.code || ')');
  END IF;
  INSERT INTO errand_tips (errand_id, customer_id, driver_id, amount, method, status, message)
  VALUES (e.id, me.id, e.driver_id, p_amount, p_method, CASE WHEN p_method = 'wallet' THEN 'paid' ELSE 'pledged' END, left(nullif(trim(p_message), ''), 200))
  RETURNING id INTO tid;
  PERFORM public.errand_log(e.id, 'tip', p_amount || ' FCFA (' || p_method || ')');
  RETURN jsonb_build_object('tip_id', tid, 'amount', p_amount, 'method', p_method, 'cap', cap);
END $$;
REVOKE ALL ON FUNCTION public.add_errand_tip(uuid, integer, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_errand_tip(uuid, integer, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.confirm_errand_cash_tip(p_tip uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE errand_tips SET status = 'confirmed', confirmed_at = now() WHERE id = p_tip AND driver_id = auth.uid() AND status = 'pledged';
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.confirm_errand_cash_tip(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_errand_cash_tip(uuid) TO authenticated;

-- The customer sees the driver's first name on the tip card.
CREATE OR REPLACE FUNCTION public.errand_driver_name(p_errand uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT split_part(p.full_name, ' ', 1) FROM errands e JOIN profiles p ON p.id = e.driver_id
  WHERE e.id = p_errand AND (e.customer_id = auth.uid() OR e.driver_id = auth.uid() OR public.is_admin());
$$;
REVOKE ALL ON FUNCTION public.errand_driver_name(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.errand_driver_name(uuid) TO authenticated;
