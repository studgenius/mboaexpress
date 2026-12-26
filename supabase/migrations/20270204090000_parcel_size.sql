-- A parcel in the city: its size and weight choose the vehicle, the recipient gives a
-- code, and the delivery ends with that code instead of a position on the map.
CREATE TABLE IF NOT EXISTS public.parcel_details (
  ride_id uuid PRIMARY KEY REFERENCES public.ride_requests(id) ON DELETE CASCADE,
  item text NOT NULL DEFAULT '', l int NOT NULL CHECK (l BETWEEN 1 AND 400), w int NOT NULL CHECK (w BETWEEN 1 AND 400), h int NOT NULL CHECK (h BETWEEN 1 AND 400),
  kg numeric NOT NULL CHECK (kg > 0 AND kg <= 1000), n int NOT NULL DEFAULT 1 CHECK (n BETWEEN 1 AND 20), fragile boolean NOT NULL DEFAULT false,
  recipient_name text NOT NULL, recipient_phone text NOT NULL,
  code text NOT NULL CHECK (code ~ '^[0-9]{4}$'), tries int NOT NULL DEFAULT 0, locked_until timestamptz, handed_at timestamptz, created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.parcel_details ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.parcel_details FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.parcel_details TO service_role;
INSERT INTO app_settings (key, value) VALUES ('parcel_fit', '{"moto": {"size": [50, 45, 45], "kg": 20, "n": 2, "litres": 90}, "car": {"size": [110, 80, 50], "kg": 100, "n": 6, "litres": 400}}') ON CONFLICT (key) DO NOTHING;

-- The same rule as web/src/lib/parcel-fit.ts: each piece fits in one position or another,
-- and all of them stay under the weight and the room of the vehicle.
CREATE OR REPLACE FUNCTION public.parcel_fits(p_vehicle text, p_l int, p_w int, p_h int, p_kg numeric, p_n int) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s[1] <= m[1] AND s[2] <= m[2] AND s[3] <= m[3] AND p_kg <= (v ->> 'kg')::numeric AND p_n <= (v ->> 'n')::int AND p_l::numeric * p_w * p_h * p_n / 1000 <= (v ->> 'litres')::numeric
  FROM (SELECT (SELECT value -> p_vehicle FROM app_settings WHERE key = 'parcel_fit') AS v) x,
    LATERAL (SELECT array_agg(e::int ORDER BY e::int DESC) AS m FROM jsonb_array_elements_text(v -> 'size') e) a,
    LATERAL (SELECT array_agg(e ORDER BY e DESC) AS s FROM unnest(ARRAY[p_l, p_w, p_h]) e) b;
$$;

CREATE OR REPLACE FUNCTION public.set_parcel_details(p_ride uuid, p jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests%ROWTYPE; nm text := business_text(p ->> 'to', 60); ph text := regexp_replace(coalesce(p ->> 'phone', ''), '[^0-9+]', '', 'g'); l int; w int; h int; k numeric; c int;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND user_id = auth.uid() FOR UPDATE;
  IF r.id IS NULL OR r.service_type <> 'delivery' THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF r.status NOT IN ('searching', 'accepted') THEN RAISE EXCEPTION 'TOO_LATE: the parcel is already on its way'; END IF;
  BEGIN l := (p ->> 'l')::int; w := (p ->> 'w')::int; h := (p ->> 'h')::int; k := (p ->> 'kg')::numeric; c := coalesce((p ->> 'n')::int, 1);
  EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'SIZE: check the size and the weight of the parcel'; END;
  IF l IS NULL OR w IS NULL OR h IS NULL OR k IS NULL OR least(l, w, h, c) < 1 OR greatest(l, w, h) > 400 OR k <= 0 OR k > 1000 OR c > 20 THEN RAISE EXCEPTION 'SIZE: check the size and the weight of the parcel'; END IF;
  IF length(nm) < 2 OR length(regexp_replace(ph, '\D', '', 'g')) NOT BETWEEN 8 AND 15 THEN RAISE EXCEPTION 'RECIPIENT: enter the name and the phone of the person who receives it'; END IF;
  IF NOT parcel_fits(CASE WHEN coalesce(r.delivery_vehicle, 'moto') = 'moto' THEN 'moto' ELSE 'car' END, l, w, h, k, c) THEN RAISE EXCEPTION 'TOO_BIG: this parcel does not fit in the vehicle you chose'; END IF;
  INSERT INTO parcel_details (ride_id, item, l, w, h, kg, n, fragile, recipient_name, recipient_phone, code)
  VALUES (r.id, business_text(p ->> 'item', 60), l, w, h, k, c, coalesce((p ->> 'fragile')::boolean, false), nm, ph, new_handover_code())
  ON CONFLICT (ride_id) DO UPDATE SET item = EXCLUDED.item, l = EXCLUDED.l, w = EXCLUDED.w, h = EXCLUDED.h, kg = EXCLUDED.kg, n = EXCLUDED.n, fragile = EXCLUDED.fragile, recipient_name = EXCLUDED.recipient_name, recipient_phone = EXCLUDED.recipient_phone;
END $$;

-- The size for a driver who may take it, the recipient for the one who has it, the code for the sender only.
CREATE OR REPLACE FUNCTION public.parcel_of(p_ride uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('item', d.item, 'l', d.l, 'w', d.w, 'h', d.h, 'kg', d.kg, 'n', d.n, 'fragile', d.fragile, 'handed_at', d.handed_at)
    || CASE WHEN r.user_id = auth.uid() OR (r.driver_id = auth.uid() AND r.status IN ('accepted', 'arrived', 'in_progress')) THEN jsonb_build_object('to', d.recipient_name, 'phone', d.recipient_phone) ELSE '{}'::jsonb END
    || CASE WHEN r.user_id = auth.uid() AND r.status IN ('searching', 'accepted', 'arrived', 'in_progress') THEN jsonb_build_object('code', d.code) ELSE '{}'::jsonb END
  FROM parcel_details d JOIN ride_requests r ON r.id = d.ride_id
  WHERE d.ride_id = p_ride AND (auth.uid() IN (r.user_id, r.driver_id) OR is_admin() OR job_driver_ok('ride', r.id, auth.uid()));
$$;

CREATE OR REPLACE FUNCTION public.finish_delivery(p_ride uuid, p_code text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d parcel_details%ROWTYPE; r ride_requests%ROWTYPE;
BEGIN
  SELECT * INTO r FROM ride_requests WHERE id = p_ride AND driver_id = auth.uid() FOR UPDATE;
  IF r.id IS NULL OR r.status <> 'in_progress' THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO d FROM parcel_details WHERE ride_id = p_ride FOR UPDATE;
  IF d.ride_id IS NULL THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF d.locked_until > now() THEN RETURN jsonb_build_object('ok', false, 'reason', 'LOCKED', 'minutes', ceil(extract(epoch FROM d.locked_until - now()) / 60)); END IF;
  IF p_code IS DISTINCT FROM d.code THEN
    UPDATE parcel_details SET tries = CASE WHEN tries >= 4 THEN 0 ELSE tries + 1 END, locked_until = CASE WHEN tries >= 4 THEN now() + interval '10 minutes' END WHERE ride_id = p_ride;
    RETURN jsonb_build_object('ok', false, 'reason', 'WRONG', 'left', 4 - d.tries);
  END IF;
  UPDATE parcel_details SET handed_at = now(), tries = 0 WHERE ride_id = p_ride;
  UPDATE ride_requests SET status = 'completed' WHERE id = p_ride;
  RETURN jsonb_build_object('ok', true);
END $$;

-- Near the address is not in the hands of the person.
CREATE OR REPLACE FUNCTION public.parcel_handover() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed' AND NEW.service_type = 'delivery' AND EXISTS (SELECT 1 FROM parcel_details WHERE ride_id = NEW.id AND handed_at IS NULL) AND NOT is_admin() THEN
    IF NEW.completed_by = 'auto' THEN RETURN NULL; END IF;
    RAISE EXCEPTION 'CODE: ask the recipient for the 4-digit code';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS aa_parcel_handover ON public.ride_requests;
CREATE TRIGGER aa_parcel_handover BEFORE UPDATE OF status ON public.ride_requests FOR EACH ROW EXECUTE FUNCTION public.parcel_handover();

-- On its way: the recipient gets the code by SMS, from the person who sends it.
CREATE OR REPLACE FUNCTION public.parcel_on_its_way() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status = 'in_progress' AND OLD.status IS DISTINCT FROM 'in_progress' AND NEW.service_type = 'delivery' THEN
    BEGIN
      INSERT INTO channel_outbox (channel, phone, body, ride_id)
      SELECT 'sms', channel_phone(d.recipient_phone), format('MboaExpress: %s vous envoie un colis, il est en route. Code à donner au livreur seulement quand vous avez le colis : %s.', coalesce(nullif(split_part(u.full_name, ' ', 1), ''), 'Quelqu''un'), d.code), NEW.id
      FROM parcel_details d JOIN profiles u ON u.id = NEW.user_id WHERE d.ride_id = NEW.id AND d.recipient_phone <> '';
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'parcel sms: %', SQLERRM; END;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS parcel_on_its_way ON public.ride_requests;
CREATE TRIGGER parcel_on_its_way AFTER UPDATE OF status ON public.ride_requests FOR EACH ROW EXECUTE FUNCTION public.parcel_on_its_way();

-- The recipient did not choose to be here: name and phone go after 30 days.
CREATE OR REPLACE FUNCTION public.parcel_forget() RETURNS int
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  WITH x AS (UPDATE parcel_details SET recipient_name = '', recipient_phone = '' WHERE created_at < now() - interval '30 days' AND recipient_phone <> '' RETURNING 1) SELECT count(*)::int FROM x;
$$;
CREATE OR REPLACE FUNCTION public.ensure_timers()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE t record; n int := 0;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN RETURN 0; END IF;
  FOR t IN SELECT * FROM (VALUES
    ('mboa-driver-watch', '*/5 * * * *', 'SELECT public.driver_watch_sweep()'),
    ('mboa-dispatch', '* * * * *', 'SELECT public.dispatch_sweep(); SELECT public.job_sweep()'),
    ('mboa-payments', '*/2 * * * *', 'SELECT public.payments_sweep()'),
    ('mboa-shifts', '* * * * *', 'SELECT public.shift_sweep()'),
    ('mboa-vehicle-scan', '*/10 * * * *', 'SELECT public.vehicle_scan()'),
    ('mboa-send', '* * * * *', 'SELECT public.call_function(''push-send''); SELECT public.call_function(''summary-mailer'')'),
    ('mboa-shelf-hold', '* * * * *', 'SELECT public.shelf_hold_sweep()'),
    ('mboa-resilience-sweep', '*/5 * * * *', 'SELECT public.resilience_sweep()'),
    ('mboa-attack-test', '25 3 * * *', 'SELECT public.attack_test_due()'),
    ('mboa-attack-test', '25 3 * * *', 'SELECT public.attack_test_due()'),
    ('mboa-attack-test', '25 3 * * *', 'SELECT public.attack_test_due()'),
    ('mboa-attack-test', '25 3 * * *', 'SELECT public.attack_test_due()'),
    ('mboa-security-scan', '7 * * * *', 'SELECT public.run_security_scan()'),
    ('mboaexpress-privacy-daily', '30 2 * * *', 'SELECT public.process_due_deletions(); SELECT public.purge_expired_personal_data()'),
    ('mboa-device-retention', '17 3 * * *', 'SELECT public.device_retention()'),
    ('mboa-expire-gifts', '20 3 * * *', 'SELECT public.expire_gifts()'),
    ('mboa-clean-summaries', '40 3 * * *', 'SELECT public.clean_summaries()'),
    ('mboa-loyalty', '45 2 * * *', 'SELECT public.loyalty_sweep()'),
    ('mboa-rules', '10 5 * * *', 'SELECT public.rules_sweep()'),
    ('mboa-scheduled', '* * * * *', 'SELECT public.scheduled_sweep()'),
    ('mboa-buses', '*/10 * * * *', 'SELECT public.bus_sweep()'),
    ('mboa-dispatch-clean', '50 3 * * *', 'SELECT public.dispatch_clean()'),
    ('mboa-parcel-forget', '55 3 * * *', 'SELECT public.parcel_forget()'),
    ('mboa-household-reminders', '0 8 * * *', 'SELECT public.queue_household_reminders()')) x(name, at, cmd) LOOP
    PERFORM cron.schedule(t.name, t.at, t.cmd);
    n := n + 1;
  END LOOP;
  RETURN n;
END $function$;
SELECT public.ensure_timers();
REVOKE ALL ON FUNCTION public.parcel_fits(text, int, int, int, numeric, int), public.set_parcel_details(uuid, jsonb), public.parcel_of(uuid), public.finish_delivery(uuid, text), public.parcel_handover(), public.parcel_on_its_way(), public.parcel_forget(), public.ensure_timers() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_parcel_details(uuid, jsonb), public.parcel_of(uuid), public.finish_delivery(uuid, text) TO authenticated;
