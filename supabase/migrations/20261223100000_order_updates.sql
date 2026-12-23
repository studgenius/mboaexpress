-- What the customer sees and receives from order to delivery
--
--   1. Delivery slot: worked out on the server at every step and shown in the
--      app, on the tracking page and in the messages.
--   2. Messages to customers who order in the app: confirmation with a tracking
--      link (email, or SMS without a mailbox), "on the way" with the slot and
--      the code, a refund notice, and an invitation to rate the courier.
--   3. Rating the courier of an errand, in the app or from a private link.
-- Rides already have their own messages (driver found, driver arrived).
-- Settings: app_settings.order_updates (each message can be switched off).

INSERT INTO public.app_settings (key, value) VALUES ('order_updates', jsonb_build_object(
  'confirm_email', true, 'confirm_sms', true, 'on_the_way_sms', true, 'cancelled_sms', true, 'review_sms', true
)) ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.order_update_on(p_key text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce((SELECT CASE WHEN jsonb_typeof(value -> p_key) = 'boolean' THEN (value ->> p_key)::boolean END FROM app_settings WHERE key = 'order_updates'), true);
$$;
REVOKE ALL ON FUNCTION public.order_update_on(text) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 1. Delivery slot
-- ---------------------------------------------------------------------------
ALTER TABLE public.errands ADD COLUMN IF NOT EXISTS slot_from timestamptz;
ALTER TABLE public.errands ADD COLUMN IF NOT EXISTS slot_to timestamptz;

/** Expected delivery window, from what is left to do and about 20 km/h in town. */
CREATE OR REPLACE FUNCTION public.order_slot() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE travel int := greatest(5, round(coalesce(NEW.distance_km, 4) * 3 + 3))::int; left_min int; at timestamptz; prep int;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status IS NOT DISTINCT FROM OLD.status AND NEW.vendor_status IS NOT DISTINCT FROM OLD.vendor_status THEN RETURN NEW; END IF;
  IF NEW.status IN ('delivered', 'cancelled') THEN RETURN NEW; END IF;
  IF NEW.status = 'delivering' THEN
    at := now() + make_interval(mins => travel);
    NEW.slot_from := date_bin('5 minutes', at, 'epoch');
    NEW.slot_to := NEW.slot_from + interval '15 minutes';
    RETURN NEW;
  END IF;
  IF NEW.scheduled_for IS NOT NULL AND NEW.scheduled_for > now() + make_interval(mins => travel) THEN
    NEW.slot_from := NEW.scheduled_for; NEW.slot_to := NEW.scheduled_for + interval '30 minutes';
    RETURN NEW;
  END IF;
  IF NEW.kind = 'vendor' THEN
    -- A courier found while the shop prepares does not change the time left.
    IF NEW.status = 'accepted' AND NEW.vendor_status = 'accepted' AND NEW.slot_to IS NOT NULL THEN RETURN NEW; END IF;
    SELECT prep_minutes INTO prep FROM vendors WHERE id = NEW.vendor_id;
    left_min := CASE WHEN NEW.vendor_status = 'ready' THEN CASE WHEN NEW.status = 'accepted' THEN 10 ELSE 15 END ELSE coalesce(prep, 20) + 15 END;
  ELSIF NEW.kind = 'market' THEN
    left_min := CASE NEW.status WHEN 'searching' THEN 65 WHEN 'accepted' THEN 50 WHEN 'shopping' THEN 30 WHEN 'awaiting_approval' THEN 10 ELSE 5 END;
  ELSIF NEW.kind = 'moving' THEN
    left_min := CASE WHEN NEW.status = 'searching' THEN 90 ELSE 60 END;
  ELSE
    left_min := CASE WHEN NEW.status = 'searching' THEN 30 ELSE 20 END;
  END IF;
  NEW.slot_from := date_bin('5 minutes', now() + make_interval(mins => left_min + travel), 'epoch');
  NEW.slot_to := NEW.slot_from + interval '30 minutes';
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.order_slot() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS order_slot ON public.errands;
CREATE TRIGGER order_slot BEFORE INSERT OR UPDATE OF status, vendor_status ON public.errands
  FOR EACH ROW EXECUTE FUNCTION public.order_slot();

/** "aujourd'hui entre 12h30 et 13h00" (Douala time). */
CREATE OR REPLACE FUNCTION public.slot_text(p_from timestamptz, p_to timestamptz) RETURNS text
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT CASE (p_from AT TIME ZONE 'Africa/Douala')::date - (now() AT TIME ZONE 'Africa/Douala')::date
           WHEN 0 THEN 'aujourd''hui' WHEN 1 THEN 'demain' ELSE 'le ' || to_char(p_from AT TIME ZONE 'Africa/Douala', 'DD/MM') END
         || ' entre ' || to_char(p_from AT TIME ZONE 'Africa/Douala', 'HH24"h"MI') || ' et ' || to_char(p_to AT TIME ZONE 'Africa/Douala', 'HH24"h"MI');
$$;
REVOKE ALL ON FUNCTION public.slot_text(timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;

-- Short tracking links (?o=, 16 characters): a full one takes most of an SMS.
CREATE INDEX IF NOT EXISTS errands_short_track_idx ON public.errands (left(track_token, 16));
CREATE OR REPLACE FUNCTION public.order_link(p_param text, p_token text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT rtrim(coalesce(public.errand_setting('app_url') #>> '{}', 'https://mboaexpress.cm'), '/') || '/?' || p_param || '=' || p_token;
$$;
REVOKE ALL ON FUNCTION public.order_link(text, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.errand_public(p_token text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object(
    'code', e.code, 'kind', e.kind, 'status', e.status, 'recipient', split_part(e.recipient_name, ' ', 1),
    'from', split_part(p.full_name, ' ', 1), 'address', split_part(e.address, ',', 1), 'scheduled_for', e.scheduled_for,
    'driver', CASE WHEN e.driver_id IS NOT NULL THEN split_part(d.full_name, ' ', 1) END,
    'items', (SELECT jsonb_agg(jsonb_build_object('name', coalesce(i.substitution, i.name), 'qty', i.qty, 'unit', i.unit, 'status', i.status) ORDER BY i.position)
              FROM errand_items i WHERE i.errand_id = e.id AND i.status <> 'declined'),
    'at_door', e.status = 'delivering' AND e.arrived_at IS NOT NULL,
    'shop', CASE WHEN e.kind = 'vendor' THEN split_part(e.market_name, ',', 1) END, 'shop_status', e.vendor_status,
    'hold_until', CASE WHEN e.status IN ('searching', 'accepted') AND e.vendor_status = 'ready' THEN e.vendor_hold_until END,
    'slot_from', CASE WHEN e.status NOT IN ('delivered', 'cancelled') THEN e.slot_from END, 'slot_to', CASE WHEN e.status NOT IN ('delivered', 'cancelled') THEN e.slot_to END,
    'updated_at', e.updated_at, 'delivered_at', e.delivered_at)
  FROM errands e JOIN profiles p ON p.id = e.customer_id LEFT JOIN profiles d ON d.id = e.driver_id
  WHERE CASE length(coalesce(p_token, '')) WHEN 64 THEN e.track_token = p_token
                                              WHEN 16 THEN left(e.track_token, 16) = p_token ELSE false END AND e.created_at > now() - interval '30 days';
$$;

-- ---------------------------------------------------------------------------
-- 2. Rating the courier
-- ---------------------------------------------------------------------------
ALTER TABLE public.ride_reviews ADD COLUMN IF NOT EXISTS errand_id uuid REFERENCES public.errands(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ride_reviews_errand_idx ON public.ride_reviews (errand_id) WHERE errand_id IS NOT NULL;

-- The courier can read the order and its tracking link, so a rating needs a
-- secret of its own: nobody can read this table.
CREATE TABLE IF NOT EXISTS public.errand_review_links (
  errand_id uuid PRIMARY KEY REFERENCES public.errands(id) ON DELETE CASCADE,
  token text NOT NULL UNIQUE DEFAULT left(replace(gen_random_uuid()::text, '-', ''), 12) || right(replace(gen_random_uuid()::text, '-', ''), 8),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.errand_review_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.errand_review_links FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.save_errand_review(p_errand uuid, p_reviewer uuid, p_name text, p_rating int, p_comment text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e errands%ROWTYPE;
BEGIN
  SELECT * INTO e FROM errands WHERE id = p_errand;
  IF e.id IS NULL OR e.status <> 'delivered' OR e.driver_id IS NULL OR e.delivered_at < now() - interval '14 days' THEN RAISE EXCEPTION 'TOO_LATE: this order can no longer be rated'; END IF;
  IF p_rating IS NULL OR p_rating NOT BETWEEN 1 AND 5 THEN RAISE EXCEPTION 'INVALID_RATING: choose 1 to 5 stars'; END IF;
  INSERT INTO ride_reviews (errand_id, driver_id, driver_name, reviewer_id, reviewer_name, rating, comment)
  VALUES (e.id, e.driver_id, coalesce((SELECT split_part(full_name, ' ', 1) FROM profiles WHERE id = e.driver_id), ''), p_reviewer,
          left(split_part(coalesce(p_name, ''), ' ', 1), 40), p_rating, left(nullif(trim(coalesce(p_comment, '')), ''), 500))
  ON CONFLICT (errand_id) WHERE errand_id IS NOT NULL DO NOTHING;
  RETURN jsonb_build_object('ok', true, 'already', NOT FOUND);
END $$;
REVOKE ALL ON FUNCTION public.save_errand_review(uuid, uuid, text, int, text) FROM PUBLIC, anon, authenticated;

/** The customer rates from the app. */
CREATE OR REPLACE FUNCTION public.rate_errand(p_errand uuid, p_rating int, p_comment text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM errands WHERE id = p_errand AND customer_id = auth.uid()) THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  RETURN public.save_errand_review(p_errand, auth.uid(), (SELECT full_name FROM profiles WHERE id = auth.uid()), p_rating, p_comment);
END $$;
REVOKE ALL ON FUNCTION public.rate_errand(uuid, int, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rate_errand(uuid, int, text) TO authenticated;

/** The page behind the link in the SMS (no sign-in). */
CREATE OR REPLACE FUNCTION public.errand_review_page(p_token text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('code', e.code, 'courier', split_part(d.full_name, ' ', 1), 'done', EXISTS (SELECT 1 FROM ride_reviews r WHERE r.errand_id = e.id))
  FROM errand_review_links l JOIN errands e ON e.id = l.errand_id JOIN profiles d ON d.id = e.driver_id
  WHERE length(coalesce(p_token, '')) = 20 AND l.token = p_token AND e.status = 'delivered' AND e.delivered_at > now() - interval '14 days';
$$;
REVOKE ALL ON FUNCTION public.errand_review_page(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.errand_review_page(text) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.rate_errand_link(p_token text, p_rating int, p_comment text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE e errands%ROWTYPE;
BEGIN
  SELECT x.* INTO e FROM errand_review_links l JOIN errands x ON x.id = l.errand_id WHERE length(coalesce(p_token, '')) = 20 AND l.token = p_token;
  IF e.id IS NULL THEN RAISE EXCEPTION 'LINK_INVALID: this link is no longer valid'; END IF;
  RETURN public.save_errand_review(e.id, NULL, e.recipient_name, p_rating, p_comment);
END $$;
REVOKE ALL ON FUNCTION public.rate_errand_link(text, int, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rate_errand_link(text, int, text) TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Confirmation by email
-- ---------------------------------------------------------------------------
-- A column of its own: errand_id stays reserved for the final receipt.
ALTER TABLE public.email_outbox ADD COLUMN IF NOT EXISTS order_id uuid REFERENCES public.errands(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX IF NOT EXISTS email_outbox_order_idx ON public.email_outbox (order_id) WHERE order_id IS NOT NULL;
ALTER TABLE public.email_outbox DROP CONSTRAINT IF EXISTS email_outbox_kind_check;
ALTER TABLE public.email_outbox ADD CONSTRAINT email_outbox_kind_check CHECK (kind IN ('trip', 'errand', 'confirmation'));

/** What the confirmation email says. Null once the order is over (nothing to send). */
CREATE OR REPLACE FUNCTION public.order_confirmation(p_errand uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT jsonb_build_object('ref', e.code, 'errand_kind', e.kind, 'shop', CASE WHEN e.kind = 'vendor' THEN split_part(e.market_name, ',', 1) END,
    'slot_from', e.slot_from, 'slot_to', e.slot_to, 'address', split_part(e.address, ',', 1),
    'recipient', CASE WHEN e.for_someone_else THEN split_part(e.recipient_name, ' ', 1) END,
    'total', e.estimate + e.delivery_fee + e.service_fee, 'cash', e.payment_method = 'cash', 'track', left(e.track_token, 16),
    'items', (SELECT jsonb_agg(jsonb_build_object('name', i.name, 'qty', i.qty, 'unit', i.unit) ORDER BY i.position) FROM errand_items i WHERE i.errand_id = e.id))
  FROM errands e WHERE e.id = p_errand AND e.status NOT IN ('delivered', 'cancelled');
$$;
REVOKE ALL ON FUNCTION public.order_confirmation(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.email_outbox_take(p_limit int DEFAULT 20) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE out jsonb := '[]'::jsonb; m email_outbox%ROWTYPE; data jsonb; tok text; lang text; name text;
  app text := coalesce((SELECT value ->> 'app_url' FROM app_settings WHERE key = 'summaries'), (SELECT value ->> 'app_url' FROM app_settings WHERE key = 'errands'));
BEGIN
  -- a send that never reported back (function crashed) is tried again
  UPDATE email_outbox SET status = 'queued' WHERE status = 'sending' AND next_attempt_at < now() - interval '10 minutes';
  FOR m IN SELECT * FROM email_outbox WHERE status = 'queued' AND next_attempt_at <= now()
           ORDER BY next_attempt_at LIMIT least(greatest(p_limit, 1), 100) FOR UPDATE SKIP LOCKED LOOP
    data := CASE WHEN m.kind = 'confirmation' THEN public.order_confirmation(m.order_id) ELSE public.summary_data(m.kind, coalesce(m.ride_id, m.errand_id)) END;
    IF data IS NULL THEN
      UPDATE email_outbox SET status = 'failed', last_error = 'gone' WHERE id = m.id;
      CONTINUE;
    END IF;
    tok := CASE WHEN m.kind = 'confirmation' THEN data ->> 'track' ELSE public.summary_token(m.kind, coalesce(m.ride_id, m.errand_id)) END;
    SELECT CASE WHEN lower(coalesce(language, 'fr')) LIKE 'en%' THEN 'en' ELSE 'fr' END, split_part(coalesce(full_name, ''), ' ', 1)
      INTO lang, name FROM profiles WHERE id = m.user_id;
    UPDATE email_outbox SET status = 'sending', attempts = attempts + 1, next_attempt_at = now() WHERE id = m.id;
    out := out || jsonb_build_object('id', m.id, 'type', CASE WHEN m.kind = 'confirmation' THEN 'confirmation' ELSE 'summary' END, 'to', m.to_email, 'name', name, 'lang', coalesce(lang, 'fr'), 'token', tok, 'app_url', app, 'summary', data);
  END LOOP;
  RETURN out;
END $$;
REVOKE ALL ON FUNCTION public.email_outbox_take(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.email_outbox_take(int) TO service_role;

-- ---------------------------------------------------------------------------
-- 4. Messages
-- ---------------------------------------------------------------------------
/** Orders by WhatsApp or SMS keep their own messages (errand_notify). */
CREATE OR REPLACE FUNCTION public.order_updates() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ph text; mail text; mails_on boolean; body text; to_phone text; drv text; tok text; link text := public.order_link('o', left(NEW.track_token, 16));
BEGIN
  IF NEW.channel <> 'app' THEN RETURN NULL; END IF;
  SELECT phone, coalesce(email_summaries, true) INTO ph, mails_on FROM profiles WHERE id = NEW.customer_id;
  to_phone := ph;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'searching' THEN RETURN NULL; END IF;
    mail := public.summary_email_of(NEW.customer_id);
    IF mail IS NOT NULL AND mails_on AND public.order_update_on('confirm_email') THEN
      INSERT INTO email_outbox (user_id, to_email, kind, order_id, reason) VALUES (NEW.customer_id, mail, 'confirmation', NEW.id, 'auto') ON CONFLICT DO NOTHING;
    ELSIF public.order_update_on('confirm_sms') THEN
      body := format('MboaExpress: commande %s enregistrée. Livraison prévue %s. Suivi : %s', NEW.code, public.slot_text(NEW.slot_from, NEW.slot_to), link);
    END IF;
  ELSIF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NULL;
  ELSIF NEW.status = 'delivering' AND public.order_update_on('on_the_way_sms') THEN
    SELECT split_part(full_name, ' ', 1) INTO drv FROM profiles WHERE id = NEW.driver_id;
    -- When someone else receives, they get the code themselves.
    body := format('MboaExpress: %s est en route avec la commande %s. Livraison %s.%s Suivi : %s', coalesce(nullif(drv, ''), 'votre livreur'), NEW.code,
      public.slot_text(NEW.slot_from, NEW.slot_to),
      CASE WHEN NEW.for_someone_else THEN '' ELSE coalesce(' Code à donner à la porte : ' || (SELECT c.code FROM errand_codes c WHERE c.errand_id = NEW.id) || '.', '') END, link);
  ELSIF NEW.status = 'cancelled' AND public.order_update_on('cancelled_sms')
        AND auth.uid() IS DISTINCT FROM NEW.customer_id AND NEW.vendor_status IS DISTINCT FROM 'returned' THEN
    body := format('MboaExpress: désolé, la commande %s a été annulée (boutique ou livreur indisponible).%s', NEW.code,
      CASE WHEN NEW.payment_status IN ('refunded', 'released') THEN ' Toute somme retenue est de retour dans votre portefeuille.' ELSE '' END);
  ELSIF NEW.status = 'delivered' AND NEW.driver_id IS NOT NULL AND public.order_update_on('review_sms') THEN
    INSERT INTO errand_review_links (errand_id) VALUES (NEW.id) ON CONFLICT (errand_id) DO UPDATE SET created_at = now() RETURNING token INTO tok;
    SELECT split_part(full_name, ' ', 1) INTO drv FROM profiles WHERE id = NEW.driver_id;
    IF NEW.for_someone_else THEN to_phone := NEW.recipient_phone; END IF;
    body := format('MboaExpress: commande %s livrée. Qu''avez-vous pensé de %s ? Votre avis en 10 secondes : %s', NEW.code, coalesce(nullif(drv, ''), 'votre livreur'), public.order_link('review', tok));
  END IF;
  IF body IS NOT NULL AND length(regexp_replace(coalesce(to_phone, ''), '\D', '', 'g')) >= 8 THEN
    INSERT INTO channel_outbox (channel, phone, body, errand_id) VALUES ('sms', public.channel_phone(to_phone), body, NEW.id);
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.order_updates() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS order_updates ON public.errands;
CREATE TRIGGER order_updates AFTER INSERT OR UPDATE OF status ON public.errands
  FOR EACH ROW EXECUTE FUNCTION public.order_updates();
