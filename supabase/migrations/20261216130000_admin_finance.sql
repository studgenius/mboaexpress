-- Admin › Analytics › Finance: where the money comes from and where it goes,
-- across rides, errands and partner shops, for one period (admins only).
--   income      : MboaExpress's own revenue by stream
--   flows       : how customers' spending is split (drivers, couriers, shops,
--                 goods bought at markets, MboaExpress)
--   lines       : customer spending by line of business
--   payments    : how customers paid (rides and errands)
--   tips        : tips by line and method
--   costs       : money paid out or given back (payouts, refunds, discounts)
--   held        : balances MboaExpress holds for others (not revenue)
--   topups      : wallet and gift top-ups received, by channel
CREATE OR REPLACE FUNCTION public.admin_finance(p_days int DEFAULT 30) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE d int := greatest(1, least(coalesce(p_days, 30), 730)); t0 timestamptz := now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 730)));
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN (
    WITH rc AS (SELECT * FROM trip_receipts WHERE issued_at >= t0),
         er AS (SELECT * FROM errands WHERE status = 'delivered' AND delivered_at >= t0),
         wt AS (SELECT * FROM wallet_transactions WHERE created_at >= t0 AND status = 'completed'),
         rt AS (SELECT * FROM ride_tips WHERE created_at >= t0 AND status <> 'pledged'),
         et AS (SELECT * FROM errand_tips WHERE created_at >= t0 AND status <> 'pledged'),
         inc AS (SELECT
           (SELECT coalesce(sum(commission), 0) FROM rc) AS trips,
           (SELECT coalesce(sum(delivery_fee - coalesce(driver_earning, 0) + service_fee), 0) FROM er) AS errands,
           (SELECT coalesce(sum(coalesce(commission, 0) - (delivery_fee - coalesce(driver_earning, 0)) - service_fee), 0) FROM er WHERE kind = 'vendor') AS shops,
           (SELECT coalesce(sum(amount), 0) FROM wt WHERE reference LIKE 'PLAN-%' AND direction = 'debit') AS passes,
           (SELECT coalesce(sum(amount), 0) FROM wt WHERE reference LIKE 'premium-%' AND direction = 'debit') AS deluxe)
    SELECT jsonb_build_object(
      'days', d,
      'income', (SELECT jsonb_build_object('trips', trips, 'errands', errands, 'shops', shops, 'passes', passes, 'deluxe', deluxe, 'total', trips + errands + shops + passes + deluxe) FROM inc),
      'flows', jsonb_build_object(
        'drivers', (SELECT coalesce(sum(driver_earning), 0) FROM rc),
        'couriers', (SELECT coalesce(sum(driver_earning), 0) FROM er),
        'shops', (SELECT coalesce(sum(vendor_amount), 0) FROM er WHERE kind = 'vendor'),
        'goods', (SELECT coalesce(sum(goods_total), 0) FROM er WHERE kind IN ('market', 'essentials')),
        'mboaexpress', (SELECT trips + errands + shops FROM inc)),
      'lines', jsonb_build_object(
        'rides', (SELECT coalesce(sum(fare), 0) FROM rc),
        'errands', (SELECT coalesce(sum(coalesce(charged_amount, goods_total + delivery_fee + service_fee, estimate)), 0) FROM er WHERE kind <> 'vendor'),
        'shop_orders', (SELECT coalesce(sum(coalesce(charged_amount, estimate + delivery_fee)), 0) FROM er WHERE kind = 'vendor'),
        'rides_count', (SELECT count(*) FROM rc), 'errands_count', (SELECT count(*) FROM er WHERE kind <> 'vendor'), 'shop_orders_count', (SELECT count(*) FROM er WHERE kind = 'vendor')),
      'payments', (SELECT coalesce(jsonb_object_agg(m, v), '{}'::jsonb) FROM (
                     SELECT m, sum(v) v FROM (
                       SELECT CASE WHEN payment_method ILIKE '%cash%' THEN 'Cash' WHEN payment_method ILIKE '%wallet%' THEN 'Wallet'
                                   WHEN payment_method ILIKE '%mtn%' OR payment_method ILIKE '%momo%' THEN 'MTN MoMo' WHEN payment_method ILIKE '%orange%' THEN 'Orange Money'
                                   WHEN payment_method ILIKE '%card%' OR payment_method ILIKE '%visa%' THEN 'Card' ELSE 'Other' END m, fare v FROM rc
                       UNION ALL
                       SELECT CASE WHEN payment_method = 'cash' THEN 'Cash' ELSE 'Wallet' END, coalesce(charged_amount, estimate + delivery_fee + service_fee) FROM er) x
                     GROUP BY m) y),
      'tips', jsonb_build_object(
        'rides_wallet', (SELECT coalesce(sum(amount), 0) FROM rt WHERE method = 'wallet'), 'rides_cash', (SELECT coalesce(sum(amount), 0) FROM rt WHERE method = 'cash'),
        'errands_wallet', (SELECT coalesce(sum(amount), 0) FROM et WHERE method = 'wallet'), 'errands_cash', (SELECT coalesce(sum(amount), 0) FROM et WHERE method = 'cash'),
        'count', (SELECT count(*) FROM rt) + (SELECT count(*) FROM et)),
      'costs', jsonb_build_object(
        'driver_payouts', (SELECT coalesce(sum(amount), 0) FROM driver_payouts WHERE status = 'paid' AND processed_at >= t0),
        'partner_payouts', (SELECT coalesce(sum(amount), 0) FROM vendor_payouts WHERE status = 'paid' AND processed_at >= t0),
        'refunds', (SELECT coalesce(sum(amount), 0) FROM wt WHERE direction = 'credit' AND (reference LIKE 'ERC-%' OR reference LIKE 'GFR-%' OR method = 'Refund')),
        'discounts', (SELECT coalesce(sum(-adjustment), 0) FROM rc WHERE adjustment < 0)),
      'held', jsonb_build_object(
        'customer_wallets', (SELECT coalesce(sum(wallet_balance), 0) FROM profiles WHERE role IN ('customer', 'owner')),
        'driver_wallets', (SELECT coalesce(sum(wallet_balance), 0) FROM profiles WHERE role = 'driver'),
        'partner_balances', (SELECT coalesce(sum(balance), 0) FROM vendors),
        'gifts_waiting', (SELECT coalesce(sum(amount), 0) FROM wallet_gifts WHERE status = 'waiting_signup')),
      'topups', (SELECT coalesce(jsonb_object_agg(op, v), '{}'::jsonb) FROM (
                   SELECT CASE operator WHEN 'mtn' THEN 'MTN MoMo' WHEN 'orange' THEN 'Orange Money' ELSE 'Card' END op, sum(amount) v
                   FROM payment_attempts WHERE status = 'success' AND purpose IN ('wallet_topup', 'gift_topup') AND created_at >= t0 GROUP BY 1) z)
    ));
END $$;
REVOKE ALL ON FUNCTION public.admin_finance(int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_finance(int) TO authenticated;
