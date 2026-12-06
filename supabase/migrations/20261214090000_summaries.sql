-- Summaries of trips and errands
--
-- 1. A summary page per trip or errand (/?summary=<token>): live progress
--    while it is under way, then the full receipt. The link belongs to the
--    customer, who can open, print or share it; it lasts a year by default.
-- 2. A backup email of that summary to the customer when a trip is completed
--    or an errand delivered (and on request). Customers can switch the
--    automatic emails off. Sent by the summary-mailer function via Resend.

INSERT INTO public.app_settings (key, value) VALUES ('summaries', jsonb_build_object(
  'email_enabled', true,
  'link_days', 365,
  'keep_email_log_days', 90
)) ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS email_summaries boolean NOT NULL DEFAULT true;

-- ---------------------------------------------------------------------------
-- Links
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.summary_links (
  token text PRIMARY KEY DEFAULT replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  kind text NOT NULL CHECK (kind IN ('trip', 'errand')),
  ride_id uuid REFERENCES public.ride_requests(id) ON DELETE CASCADE,
  errand_id uuid REFERENCES public.errands(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  CHECK ((kind = 'trip' AND ride_id IS NOT NULL AND errand_id IS NULL) OR (kind = 'errand' AND errand_id IS NOT NULL AND ride_id IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS summary_links_ride_idx ON public.summary_links (ride_id) WHERE ride_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS summary_links_errand_idx ON public.summary_links (errand_id) WHERE errand_id IS NOT NULL;
ALTER TABLE public.summary_links ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Own summary links" ON public.summary_links;
CREATE POLICY "Own summary links" ON public.summary_links FOR SELECT TO authenticated USING (user_id = auth.uid());

/** Who the trip or errand belongs to (NULL if it does not exist). */
CREATE OR REPLACE FUNCTION public.summary_owner(p_kind text, p_id uuid) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE p_kind WHEN 'trip' THEN (SELECT user_id FROM ride_requests WHERE id = p_id)
                     WHEN 'errand' THEN (SELECT customer_id FROM errands WHERE id = p_id) END;
$$;
REVOKE ALL ON FUNCTION public.summary_owner(text, uuid) FROM PUBLIC, anon, authenticated;

/** Existing valid token, or a new one (server use). */
CREATE OR REPLACE FUNCTION public.summary_token(p_kind text, p_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE t text; owner uuid := public.summary_owner(p_kind, p_id);
  days int := coalesce(((SELECT value FROM app_settings WHERE key = 'summaries') ->> 'link_days')::int, 365);
BEGIN
  IF owner IS NULL THEN RETURN NULL; END IF;
  SELECT token INTO t FROM summary_links
   WHERE (p_kind = 'trip' AND ride_id = p_id) OR (p_kind = 'errand' AND errand_id = p_id);
  IF t IS NOT NULL THEN
    UPDATE summary_links SET expires_at = greatest(expires_at, now() + make_interval(days => days)) WHERE token = t;
    RETURN t;
  END IF;
  INSERT INTO summary_links (kind, ride_id, errand_id, user_id, expires_at)
  VALUES (p_kind, CASE WHEN p_kind = 'trip' THEN p_id END, CASE WHEN p_kind = 'errand' THEN p_id END, owner, now() + make_interval(days => days))
  RETURNING token INTO t;
  RETURN t;
END $$;
REVOKE ALL ON FUNCTION public.summary_token(text, uuid) FROM PUBLIC, anon, authenticated;

/** The customer's link to the summary of their trip or errand. */
CREATE OR REPLACE FUNCTION public.summary_link(p_kind text, p_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE owner uuid;
BEGIN
  IF p_kind NOT IN ('trip', 'errand') THEN RAISE EXCEPTION 'INVALID_KIND'; END IF;
  owner := public.summary_owner(p_kind, p_id);
  IF owner IS NULL OR (owner <> auth.uid() AND NOT public.is_admin()) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN public.summary_token(p_kind, p_id);
END $$;
REVOKE ALL ON FUNCTION public.summary_link(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.summary_link(text, uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- What a summary contains. First names only for people; no phone numbers,
-- no driver earnings or commission, no delivery code.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.summary_data(p_kind text, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE r ride_requests%ROWTYPE; e errands%ROWTYPE; d profiles%ROWTYPE; c profiles%ROWTYPE; loc user_locations%ROWTYPE;
  rc trip_receipts%ROWTYPE; live boolean; tip jsonb; shop text;
BEGIN
  IF p_kind = 'trip' THEN
    SELECT * INTO r FROM ride_requests WHERE id = p_id;
    IF r.id IS NULL THEN RETURN NULL; END IF;
    SELECT * INTO d FROM profiles WHERE id = r.driver_id;
    SELECT * INTO c FROM profiles WHERE id = r.user_id;
    SELECT * INTO rc FROM trip_receipts WHERE ride_id = r.id;
    live := r.status IN ('accepted', 'arrived', 'in_progress');
    IF live THEN SELECT * INTO loc FROM user_locations WHERE user_id = r.driver_id; END IF;
    SELECT jsonb_build_object('amount', amount, 'method', method, 'status', status) INTO tip FROM ride_tips WHERE ride_id = r.id AND status <> 'pledged';
    RETURN jsonb_build_object(
      'kind', 'trip', 'ref', coalesce(rc.receipt_no, upper(left(replace(r.id::text, '-', ''), 8))), 'status', r.status, 'live', live,
      'service', coalesce(r.service_type, 'ride'), 'vehicle_type', r.vehicle_type, 'booking_mode', r.booking_mode,
      'customer', split_part(coalesce(c.full_name, ''), ' ', 1),
      'pickup', r.pickup, 'destination', r.destination,
      'pickup_lat', r.pickup_lat, 'pickup_lng', r.pickup_lng, 'destination_lat', r.destination_lat, 'destination_lng', r.destination_lng,
      'scheduled_time', r.scheduled_time, 'created_at', r.created_at, 'arrived_at', r.arrived_at, 'started_at', r.started_at,
      'completed_at', r.completed_at, 'cancel_reason', r.cancellation_reason,
      'driver', CASE WHEN d.id IS NULL THEN NULL ELSE split_part(coalesce(d.full_name, ''), ' ', 1) END,
      'vehicle', CASE WHEN d.id IS NULL THEN NULL ELSE coalesce(d.deluxe_vehicle, d.vehicle_type) END,
      'plate', d.vehicle_plate,
      'fare', r.fare, 'payment_method', r.payment_method, 'payment_status', r.payment_status, 'tip', tip,
      'receipt', CASE WHEN rc.ride_id IS NULL THEN NULL ELSE jsonb_build_object(
        'receipt_no', rc.receipt_no, 'issued_at', rc.issued_at, 'distance_km', rc.distance_km, 'duration_min', rc.duration_min,
        'base_fare', rc.base_fare, 'distance_amount', rc.distance_amount, 'time_amount', rc.time_amount,
        'minimum_topup', rc.minimum_topup, 'adjustment', rc.adjustment, 'fare', rc.fare, 'estimated', rc.estimated) END,
      'driver_lat', CASE WHEN live THEN loc.latitude END, 'driver_lng', CASE WHEN live THEN loc.longitude END,
      'position_at', CASE WHEN live THEN loc.updated_at END);
  ELSIF p_kind = 'errand' THEN
    SELECT * INTO e FROM errands WHERE id = p_id;
    IF e.id IS NULL THEN RETURN NULL; END IF;
    SELECT * INTO d FROM profiles WHERE id = e.driver_id;
    SELECT * INTO c FROM profiles WHERE id = e.customer_id;
    SELECT name INTO shop FROM vendors WHERE id = e.vendor_id;
    live := e.status NOT IN ('searching', 'delivered', 'cancelled');
    IF live THEN SELECT * INTO loc FROM user_locations WHERE user_id = e.driver_id; END IF;
    SELECT jsonb_build_object('amount', amount, 'method', method, 'status', status) INTO tip FROM errand_tips WHERE errand_id = e.id AND status <> 'pledged';
    RETURN jsonb_build_object(
      'kind', 'errand', 'ref', e.code, 'errand_kind', e.kind, 'status', e.status, 'live', live,
      'vendor_status', e.vendor_status, 'shop', shop, 'market', e.market_name,
      'customer', split_part(coalesce(c.full_name, ''), ' ', 1),
      'recipient', CASE WHEN e.for_someone_else THEN split_part(coalesce(e.recipient_name, ''), ' ', 1) END,
      'address', e.address, 'lat', e.lat, 'lng', e.lng, 'scheduled_for', e.scheduled_for,
      'created_at', e.created_at, 'accepted_at', e.accepted_at, 'approved_at', e.approved_at, 'picked_up_at', e.picked_up_at,
      'delivered_at', e.delivered_at, 'cancelled_at', e.cancelled_at, 'cancel_reason', e.cancel_reason,
      'driver', CASE WHEN d.id IS NULL THEN NULL ELSE split_part(coalesce(d.full_name, ''), ' ', 1) END,
      'vehicle', CASE WHEN d.id IS NULL THEN NULL ELSE d.vehicle_type END,
      'details', CASE WHEN e.kind = 'moving' THEN jsonb_build_object('volume_m3', e.details -> 'volume_m3', 'helpers', e.details -> 'helpers') END,
      'items', coalesce((SELECT jsonb_agg(jsonb_build_object('name', i.name, 'substitution', i.substitution, 'qty', i.qty, 'unit', i.unit, 'status', i.status,
                                                    'estimate', i.est_price, 'price', i.actual_price) ORDER BY i.position)
                         FROM errand_items i WHERE i.errand_id = e.id), '[]'::jsonb),
      'estimate', e.estimate, 'goods_total', e.goods_total, 'delivery_fee', e.delivery_fee, 'service_fee', e.service_fee,
      'charged', e.charged_amount, 'payment_method', e.payment_method, 'payment_status', e.payment_status, 'tip', tip,
      'events', coalesce((SELECT jsonb_agg(jsonb_build_object('at', ev.at, 'kind', ev.kind) ORDER BY ev.at)
                          FROM errand_events ev WHERE ev.errand_id = e.id), '[]'::jsonb),
      'driver_lat', CASE WHEN live THEN loc.latitude END, 'driver_lng', CASE WHEN live THEN loc.longitude END,
      'position_at', CASE WHEN live THEN loc.updated_at END);
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.summary_data(text, uuid) FROM PUBLIC, anon, authenticated;

/** The public summary page (anyone holding the link). */
CREATE OR REPLACE FUNCTION public.public_summary(p_token text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE l summary_links%ROWTYPE;
BEGIN
  IF p_token IS NULL OR length(p_token) <> 64 THEN RETURN NULL; END IF;
  SELECT * INTO l FROM summary_links WHERE token = p_token AND expires_at > now();
  IF l.token IS NULL THEN RETURN NULL; END IF;
  RETURN public.summary_data(l.kind, coalesce(l.ride_id, l.errand_id)) || jsonb_build_object('expires_at', l.expires_at);
END $$;
REVOKE ALL ON FUNCTION public.public_summary(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.public_summary(text) TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- Email backup
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.email_outbox (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  to_email text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('trip', 'errand')),
  ride_id uuid REFERENCES public.ride_requests(id) ON DELETE CASCADE,
  errand_id uuid REFERENCES public.errands(id) ON DELETE CASCADE,
  reason text NOT NULL DEFAULT 'auto' CHECK (reason IN ('auto', 'request')),
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  provider_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  requested_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS email_outbox_ride_idx ON public.email_outbox (ride_id) WHERE ride_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS email_outbox_errand_idx ON public.email_outbox (errand_id) WHERE errand_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS email_outbox_queue_idx ON public.email_outbox (next_attempt_at) WHERE status IN ('queued', 'sending');
ALTER TABLE public.email_outbox ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Own summary emails" ON public.email_outbox;
CREATE POLICY "Own summary emails" ON public.email_outbox FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_admin());

/** A real mailbox (accounts made from a phone number have a placeholder address). */
CREATE OR REPLACE FUNCTION public.summary_email_of(p_user uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT lower(u.email) FROM auth.users u
   WHERE u.id = p_user AND u.email ~* '^[^@\s]+@[^@\s]+\.[a-z]{2,}$'
     AND u.email !~* '\.(invalid|test|example|localhost|local)$';
$$;
REVOKE ALL ON FUNCTION public.summary_email_of(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.queue_summary_email(p_kind text, p_id uuid, p_reason text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE owner uuid := public.summary_owner(p_kind, p_id); mail text;
BEGIN
  IF owner IS NULL THEN RETURN false; END IF;
  mail := public.summary_email_of(owner);
  IF mail IS NULL THEN RETURN false; END IF;
  UPDATE email_outbox SET to_email = mail, reason = p_reason, status = 'queued', attempts = 0, next_attempt_at = now(), last_error = NULL, requested_at = now()
   WHERE (p_kind = 'trip' AND ride_id = p_id) OR (p_kind = 'errand' AND errand_id = p_id);
  IF NOT FOUND THEN
    INSERT INTO email_outbox (user_id, to_email, kind, ride_id, errand_id, reason)
    VALUES (owner, mail, p_kind, CASE WHEN p_kind = 'trip' THEN p_id END, CASE WHEN p_kind = 'errand' THEN p_id END, p_reason);
  END IF;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.queue_summary_email(text, uuid, text) FROM PUBLIC, anon, authenticated;

-- Automatic emails when a trip is completed or an errand delivered.
CREATE OR REPLACE FUNCTION public.summary_email_on_finish() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE owner uuid; on_off boolean;
BEGIN
  IF NOT coalesce(((SELECT value FROM app_settings WHERE key = 'summaries') ->> 'email_enabled')::boolean, true) THEN RETURN NULL; END IF;
  IF TG_TABLE_NAME = 'ride_requests' THEN
    IF NEW.status <> 'completed' OR OLD.status = 'completed' OR NEW.user_id IS NULL THEN RETURN NULL; END IF;
    owner := NEW.user_id;
  ELSE
    IF NEW.status <> 'delivered' OR OLD.status = 'delivered' THEN RETURN NULL; END IF;
    owner := NEW.customer_id;
  END IF;
  SELECT email_summaries INTO on_off FROM profiles WHERE id = owner;
  IF NOT coalesce(on_off, true) THEN RETURN NULL; END IF;
  IF TG_TABLE_NAME = 'ride_requests' THEN
    IF NOT EXISTS (SELECT 1 FROM email_outbox WHERE ride_id = NEW.id) THEN PERFORM public.queue_summary_email('trip', NEW.id, 'auto'); END IF;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM email_outbox WHERE errand_id = NEW.id) THEN PERFORM public.queue_summary_email('errand', NEW.id, 'auto'); END IF;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS summary_email_on_finish ON public.ride_requests;
CREATE TRIGGER summary_email_on_finish AFTER UPDATE OF status ON public.ride_requests FOR EACH ROW EXECUTE FUNCTION public.summary_email_on_finish();
DROP TRIGGER IF EXISTS summary_email_on_finish ON public.errands;
CREATE TRIGGER summary_email_on_finish AFTER UPDATE OF status ON public.errands FOR EACH ROW EXECUTE FUNCTION public.summary_email_on_finish();

/** "Email it to me": the customer asks for (another) copy. */
CREATE OR REPLACE FUNCTION public.request_summary_email(p_kind text, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE owner uuid; mail text;
BEGIN
  IF p_kind NOT IN ('trip', 'errand') THEN RAISE EXCEPTION 'INVALID_KIND'; END IF;
  owner := public.summary_owner(p_kind, p_id);
  IF owner IS NULL OR owner <> auth.uid() THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  mail := public.summary_email_of(owner);
  IF mail IS NULL THEN RAISE EXCEPTION 'NO_EMAIL: add an email address to your account first'; END IF;
  IF (SELECT count(*) FROM email_outbox WHERE user_id = owner AND reason = 'request' AND requested_at > now() - interval '1 hour') >= 10 THEN
    RAISE EXCEPTION 'RATE_LIMITED: try again in a while';
  END IF;
  IF EXISTS (SELECT 1 FROM email_outbox WHERE ((p_kind = 'trip' AND ride_id = p_id) OR (p_kind = 'errand' AND errand_id = p_id))
              AND status IN ('queued', 'sending')) THEN
    RETURN jsonb_build_object('queued', true, 'email', regexp_replace(mail, '^(.).*(@.*)$', '\1•••\2'));
  END IF;
  PERFORM public.queue_summary_email(p_kind, p_id, 'request');
  RETURN jsonb_build_object('queued', true, 'email', regexp_replace(mail, '^(.).*(@.*)$', '\1•••\2'));
END $$;
REVOKE ALL ON FUNCTION public.request_summary_email(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_summary_email(text, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_email_summaries(p_on boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  UPDATE profiles SET email_summaries = coalesce(p_on, true) WHERE id = auth.uid();
  RETURN coalesce(p_on, true);
END $$;
REVOKE ALL ON FUNCTION public.set_email_summaries(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_email_summaries(boolean) TO authenticated;

/** The account's email for the settings screen (masked) and whether emails are on. */
CREATE OR REPLACE FUNCTION public.my_summary_email() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('email', public.summary_email_of(auth.uid()),
                            'on', coalesce((SELECT email_summaries FROM profiles WHERE id = auth.uid()), true),
                            'enabled', coalesce(((SELECT value FROM app_settings WHERE key = 'summaries') ->> 'email_enabled')::boolean, true));
$$;
REVOKE ALL ON FUNCTION public.my_summary_email() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_summary_email() TO authenticated;

-- Server side (summary-mailer function, service role only).
CREATE OR REPLACE FUNCTION public.email_outbox_take(p_limit int DEFAULT 20) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE out jsonb := '[]'::jsonb; m email_outbox%ROWTYPE; data jsonb; tok text; lang text; name text;
  app text := coalesce((SELECT value ->> 'app_url' FROM app_settings WHERE key = 'summaries'), (SELECT value ->> 'app_url' FROM app_settings WHERE key = 'errands'));
BEGIN
  -- a send that never reported back (function crashed) is tried again
  UPDATE email_outbox SET status = 'queued' WHERE status = 'sending' AND next_attempt_at < now() - interval '10 minutes';
  FOR m IN SELECT * FROM email_outbox WHERE status = 'queued' AND next_attempt_at <= now()
           ORDER BY next_attempt_at LIMIT least(greatest(p_limit, 1), 100) FOR UPDATE SKIP LOCKED LOOP
    data := public.summary_data(m.kind, coalesce(m.ride_id, m.errand_id));
    IF data IS NULL THEN
      UPDATE email_outbox SET status = 'failed', last_error = 'gone' WHERE id = m.id;
      CONTINUE;
    END IF;
    tok := public.summary_token(m.kind, coalesce(m.ride_id, m.errand_id));
    SELECT CASE WHEN lower(coalesce(language, 'fr')) LIKE 'en%' THEN 'en' ELSE 'fr' END, split_part(coalesce(full_name, ''), ' ', 1)
      INTO lang, name FROM profiles WHERE id = m.user_id;
    UPDATE email_outbox SET status = 'sending', attempts = attempts + 1, next_attempt_at = now() WHERE id = m.id;
    out := out || jsonb_build_object('id', m.id, 'to', m.to_email, 'name', name, 'lang', coalesce(lang, 'fr'), 'token', tok, 'app_url', app, 'summary', data);
  END LOOP;
  RETURN out;
END $$;
REVOKE ALL ON FUNCTION public.email_outbox_take(int) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.email_outbox_done(p_id bigint, p_ok boolean, p_error text DEFAULT NULL, p_provider_id text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_ok THEN
    UPDATE email_outbox SET status = 'sent', sent_at = now(), last_error = NULL, provider_id = left(p_provider_id, 100) WHERE id = p_id;
  ELSE
    UPDATE email_outbox SET status = CASE WHEN attempts >= 5 THEN 'failed' ELSE 'queued' END,
      next_attempt_at = now() + make_interval(mins => 5 * attempts * attempts), last_error = left(p_error, 300) WHERE id = p_id;
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.email_outbox_done(bigint, boolean, text, text) FROM PUBLIC, anon, authenticated;

-- Retention: the email log is kept 90 days; expired links are removed.
CREATE OR REPLACE FUNCTION public.clean_summaries() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n int; m int;
  keep int := coalesce(((SELECT value FROM app_settings WHERE key = 'summaries') ->> 'keep_email_log_days')::int, 90);
BEGIN
  DELETE FROM email_outbox WHERE created_at < now() - make_interval(days => keep) AND status IN ('sent', 'failed');
  GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM summary_links WHERE expires_at < now();
  GET DIAGNOSTICS m = ROW_COUNT;
  RETURN n + m;
END $$;
REVOKE ALL ON FUNCTION public.clean_summaries() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule('mboa-clean-summaries', '40 3 * * *', 'SELECT public.clean_summaries()');
  END IF;
END $$;
