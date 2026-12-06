-- Errand income in a driver's finances and income statements. Errand pay (the
-- driver's share of the delivery fee) is credited to the wallet at delivery
-- and was missing from Finances & tax, so statements under-reported income.
-- Trip figures keep their names; errand figures are added beside them and in
-- each month.
CREATE OR REPLACE FUNCTION public.driver_finances(p_from date, p_to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE me uuid := auth.uid(); f date := least(p_from, p_to); t date := greatest(p_from, p_to);
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  IF t - f > 731 THEN RAISE EXCEPTION 'PERIOD_TOO_LONG'; END IF;
  RETURN (
    WITH rc AS (SELECT * FROM trip_receipts WHERE driver_id = me AND issued_at >= f AND issued_at < t + 1),
         tp AS (SELECT * FROM ride_tips WHERE driver_id = me AND created_at >= f AND created_at < t + 1 AND status <> 'pledged'),
         er AS (SELECT * FROM errands WHERE driver_id = me AND status = 'delivered' AND delivered_at >= f AND delivered_at < t + 1),
         et AS (SELECT * FROM errand_tips WHERE driver_id = me AND created_at >= f AND created_at < t + 1 AND status <> 'pledged'),
         ps AS (SELECT * FROM wallet_transactions WHERE user_id = me AND created_at >= f AND created_at < t + 1 AND status = 'completed' AND reference LIKE 'PLAN-%'),
         mt AS (SELECT to_char(issued_at, 'YYYY-MM') m, count(*) n, sum(fare) g, sum(commission) c, sum(driver_earning) ne FROM rc GROUP BY 1),
         me_ AS (SELECT to_char(delivered_at, 'YYYY-MM') m, count(*) n, sum(coalesce(driver_earning, 0)) ne FROM er GROUP BY 1)
    SELECT jsonb_build_object(
      'from', f, 'to', t,
      'trips', (SELECT count(*) FROM rc),
      'gross_fares', (SELECT coalesce(sum(fare), 0) FROM rc),
      'commission', (SELECT coalesce(sum(commission), 0) FROM rc),
      'net_earnings', (SELECT coalesce(sum(driver_earning), 0) FROM rc),
      'tips', (SELECT coalesce(sum(amount), 0) FROM tp),
      'errands', (SELECT count(*) FROM er),
      'errand_fees', (SELECT coalesce(sum(delivery_fee), 0) FROM er),
      'errand_commission', (SELECT coalesce(sum(delivery_fee - coalesce(driver_earning, 0)), 0) FROM er),
      'errand_earnings', (SELECT coalesce(sum(driver_earning), 0) FROM er),
      'errand_tips', (SELECT coalesce(sum(amount), 0) FROM et),
      'passes', (SELECT coalesce(sum(amount), 0) FROM ps),
      'cash_fares', (SELECT coalesce(sum(fare), 0) FROM rc WHERE coalesce(payment_method, 'Cash') ILIKE 'cash%'),
      'digital_fares', (SELECT coalesce(sum(fare), 0) FROM rc WHERE coalesce(payment_method, 'Cash') NOT ILIKE 'cash%'),
      'distance_km', (SELECT coalesce(round(sum(distance_km), 1), 0) FROM rc),
      'paid_out', (SELECT coalesce(sum(amount), 0) FROM driver_payouts WHERE driver_id = me AND status = 'paid' AND processed_at >= f AND processed_at < t + 1),
      'tax_withheld', 0,
      'monthly', (SELECT coalesce(jsonb_agg(jsonb_build_object('month', coalesce(mt.m, me_.m), 'trips', coalesce(mt.n, 0), 'gross', coalesce(mt.g, 0),
                    'commission', coalesce(mt.c, 0), 'net', coalesce(mt.ne, 0), 'errands', coalesce(me_.n, 0), 'errand_net', coalesce(me_.ne, 0))
                    ORDER BY coalesce(mt.m, me_.m)), '[]'::jsonb)
                  FROM mt FULL OUTER JOIN me_ ON me_.m = mt.m),
      'by_method', (SELECT coalesce(jsonb_object_agg(pm, g), '{}'::jsonb) FROM (SELECT coalesce(payment_method, 'Cash') pm, sum(fare) g FROM rc GROUP BY 1) x),
      'driver', (SELECT jsonb_build_object('name', full_name, 'phone', phone, 'tax_id', tax_id) FROM profiles WHERE id = me)
    ));
END $$;
REVOKE ALL ON FUNCTION public.driver_finances(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.driver_finances(date, date) TO authenticated;
