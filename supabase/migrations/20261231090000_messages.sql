-- Messages: one place to write to the person of a trip or a delivery.
-- Before: chat never arrived live, either person could change what the other
-- had written, a sender could pretend to be the other one, and a trip stayed
-- open for messages for ever. Safe to run twice.

ALTER TABLE public.ride_messages ALTER COLUMN ride_id DROP NOT NULL;
ALTER TABLE public.ride_messages ADD COLUMN IF NOT EXISTS errand_id uuid REFERENCES public.errands(id) ON DELETE CASCADE;
-- The driver at that moment: another driver who takes the trip later does not read it.
ALTER TABLE public.ride_messages ADD COLUMN IF NOT EXISTS driver_id uuid;
ALTER TABLE public.ride_messages ADD COLUMN IF NOT EXISTS automatic boolean NOT NULL DEFAULT false;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ride_messages_one_job') THEN
    ALTER TABLE public.ride_messages ADD CONSTRAINT ride_messages_one_job CHECK (num_nonnulls(ride_id, errand_id) = 1);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ride_messages_length') THEN
    ALTER TABLE public.ride_messages ADD CONSTRAINT ride_messages_length CHECK (length(body) BETWEEN 1 AND 1000) NOT VALID;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS ride_messages_errand_idx ON public.ride_messages (errand_id, created_at) WHERE errand_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ride_messages_driver_idx ON public.ride_messages (driver_id, created_at DESC);
UPDATE public.ride_messages m SET driver_id = r.driver_id FROM public.ride_requests r WHERE r.id = m.ride_id AND m.driver_id IS NULL AND r.driver_id IS NOT NULL;
UPDATE public.ride_messages SET automatic = true WHERE body LIKE '[Automatic]%' AND sender_role = 'driver' AND NOT automatic;

CREATE OR REPLACE FUNCTION public.message_fill() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.driver_id IS NULL THEN
    NEW.driver_id := CASE WHEN NEW.ride_id IS NOT NULL THEN (SELECT driver_id FROM ride_requests WHERE id = NEW.ride_id)
                          ELSE (SELECT driver_id FROM errands WHERE id = NEW.errand_id) END;
  END IF;
  NEW.automatic := NEW.body LIKE '[Automatic]%';
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.message_fill() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS message_fill ON public.ride_messages;
CREATE TRIGGER message_fill BEFORE INSERT ON public.ride_messages FOR EACH ROW EXECUTE FUNCTION public.message_fill();

-- Reading only; writing goes through send_trip_message().
DROP POLICY IF EXISTS "Participants can send ride messages" ON public.ride_messages;
DROP POLICY IF EXISTS "Participants can mark messages read" ON public.ride_messages;
DROP POLICY IF EXISTS "Participants can view ride messages" ON public.ride_messages;
CREATE POLICY "Participants can view ride messages" ON public.ride_messages FOR SELECT TO authenticated USING (
  driver_id = (SELECT auth.uid())
  OR EXISTS (SELECT 1 FROM ride_requests r WHERE r.id = ride_messages.ride_id AND r.user_id = (SELECT auth.uid()))
  OR EXISTS (SELECT 1 FROM errands e WHERE e.id = ride_messages.errand_id AND e.customer_id = (SELECT auth.uid()))
);
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.ride_messages FROM PUBLIC, anon, authenticated;

/** The state of one conversation; the single place that says who may write and until when. */
CREATE OR REPLACE FUNCTION public.trip_conversation(p_kind text, p_id uuid, p_me uuid)
RETURNS TABLE (customer_id uuid, driver_id uuid, open boolean, closes_at timestamptz, by_phone boolean, status text, title text, traveller text, phone text, started timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH c AS (
    SELECT r.user_id AS cust, r.driver_id AS drv, r.status AS st, r.completed_at AS ended, r.booking_channel <> 'app' AS phone_only,
           split_part(r.pickup, ',', 1) || ' → ' || split_part(r.destination, ',', 1) AS ttl, r.rider_name AS trav, NULL::text AS tel, r.created_at AS at
    FROM ride_requests r WHERE p_kind = 'ride' AND r.id = p_id
    UNION ALL
    SELECT e.customer_id, e.driver_id, e.status, e.delivered_at, e.channel <> 'app',
           e.code || ' → ' || split_part(e.address, ',', 1), CASE WHEN e.for_someone_else THEN e.recipient_name END, e.recipient_phone, e.created_at
    FROM errands e WHERE p_kind = 'errand' AND e.id = p_id
  )
  SELECT c.cust, c.drv,
    (c.st IN ('accepted', 'arrived', 'in_progress', 'shopping', 'awaiting_approval', 'approved', 'delivering')
      OR (c.st IN ('completed', 'delivered') AND c.ended > now() - interval '24 hours'))
      -- Booked by WhatsApp or SMS: the customer would not see it, unless they wrote first.
      AND NOT (p_me = c.drv AND c.phone_only AND NOT EXISTS (SELECT 1 FROM ride_messages m WHERE (m.ride_id = p_id OR m.errand_id = p_id) AND m.sender_role = 'customer')),
    CASE WHEN c.st IN ('completed', 'delivered') THEN c.ended + interval '24 hours' END,
    c.phone_only AND p_me = c.drv, c.st, c.ttl, c.trav,
    CASE WHEN p_me = c.drv AND c.st IN ('accepted', 'shopping', 'awaiting_approval', 'approved', 'delivering') THEN c.tel END, c.at
  FROM c WHERE c.drv IS NOT NULL AND p_me IN (c.cust, c.drv);
$$;
REVOKE ALL ON FUNCTION public.trip_conversation(text, uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.send_trip_message(p_kind text, p_id uuid, p_body text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c record; me uuid := auth.uid(); other uuid; b text := btrim(regexp_replace(coalesce(p_body, ''), '^\s*(\[automatic\]\s*)+', '', 'i')); nid uuid; en boolean; nm text;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501'; END IF;
  SELECT * INTO c FROM trip_conversation(p_kind, p_id, me);
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_ALLOWED' USING ERRCODE = '42501'; END IF;
  IF NOT coalesce(c.open, false) THEN RAISE EXCEPTION 'CHAT_CLOSED: this conversation is closed'; END IF;
  IF length(b) = 0 THEN RAISE EXCEPTION 'EMPTY_MESSAGE'; END IF;
  IF length(b) > 1000 THEN RAISE EXCEPTION 'TOO_LONG: 1000 characters at most'; END IF;
  IF (SELECT count(*) FROM ride_messages WHERE sender_id = me AND NOT automatic AND created_at > now() - interval '1 minute') >= 15 THEN
    RAISE EXCEPTION 'TOO_MANY: wait a minute before writing again';
  END IF;
  INSERT INTO ride_messages (ride_id, errand_id, sender_id, sender_role, body)
  VALUES (CASE WHEN p_kind = 'ride' THEN p_id END, CASE WHEN p_kind = 'errand' THEN p_id END, me, CASE WHEN me = c.driver_id THEN 'driver' ELSE 'customer' END, b)
  RETURNING id INTO nid;
  -- The phone says who wrote, not what: others may see a locked screen.
  other := CASE WHEN me = c.driver_id THEN c.customer_id ELSE c.driver_id END;
  IF other IS NOT NULL THEN
    BEGIN
      SELECT lower(coalesce(language, 'fr')) LIKE 'en%' INTO en FROM profiles WHERE id = other;
      SELECT nullif(split_part(coalesce(full_name, ''), ' ', 1), '') INTO nm FROM profiles WHERE id = me;
      PERFORM push_notify(other, CASE WHEN en THEN 'Message from ' ELSE 'Message de ' END || coalesce(nm, 'MboaExpress'),
        CASE WHEN en THEN 'Open the app to read it and answer.' ELSE 'Ouvrez l’application pour le lire et répondre.' END, '/?open=messages', 'msg-' || left(p_id::text, 8), 30);
    EXCEPTION WHEN OTHERS THEN RAISE WARNING 'message push: %', SQLERRM; END;
  END IF;
  RETURN nid;
END $$;
REVOKE ALL ON FUNCTION public.send_trip_message(text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_trip_message(text, uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.read_trip_messages(p_kind text, p_id uuid) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c record; n int;
BEGIN
  SELECT * INTO c FROM trip_conversation(p_kind, p_id, auth.uid());
  IF NOT FOUND THEN RETURN 0; END IF;
  UPDATE ride_messages SET read_at = now()
  WHERE (CASE WHEN p_kind = 'ride' THEN ride_id ELSE errand_id END) = p_id AND read_at IS NULL AND sender_id <> auth.uid()
    AND (auth.uid() <> c.driver_id OR driver_id = c.driver_id);
  GET DIAGNOSTICS n = ROW_COUNT; RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.read_trip_messages(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.read_trip_messages(text, uuid) TO authenticated;

/** My conversations: the trips and deliveries still open, and older ones where somebody wrote. */
CREATE OR REPLACE FUNCTION public.my_conversations() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH me AS (SELECT auth.uid() AS id),
  jobs AS (
    SELECT 'ride' AS kind, r.id FROM ride_requests r, me WHERE me.id IN (r.user_id, r.driver_id) AND r.driver_id IS NOT NULL
      AND (r.status IN ('accepted', 'arrived', 'in_progress') OR (r.status = 'completed' AND r.completed_at > now() - interval '24 hours')
           OR EXISTS (SELECT 1 FROM ride_messages m WHERE m.ride_id = r.id AND NOT m.automatic AND (m.driver_id = me.id OR r.user_id = me.id)))
    UNION ALL
    SELECT 'errand', e.id FROM errands e, me WHERE me.id IN (e.customer_id, e.driver_id) AND e.driver_id IS NOT NULL
      AND (e.status IN ('accepted', 'shopping', 'awaiting_approval', 'approved', 'delivering') OR (e.status = 'delivered' AND e.delivered_at > now() - interval '24 hours')
           OR EXISTS (SELECT 1 FROM ride_messages m WHERE m.errand_id = e.id AND NOT m.automatic AND (m.driver_id = me.id OR e.customer_id = me.id)))
  ),
  x AS (
    SELECT j.kind, j.id, c.*, me.id = c.driver_id AS i_drive,
      (SELECT split_part(coalesce(p.full_name, ''), ' ', 1) FROM profiles p WHERE p.id = CASE WHEN me.id = c.driver_id THEN c.customer_id ELSE c.driver_id END) AS name,
      l.body AS last, l.created_at AS last_at, l.sender_id = me.id AS last_mine, coalesce(l.automatic, false) AS last_auto,
      (SELECT count(*) FROM ride_messages m WHERE (m.ride_id = j.id OR m.errand_id = j.id) AND m.read_at IS NULL AND NOT m.automatic AND m.sender_id <> me.id
         AND (me.id <> c.driver_id OR m.driver_id = me.id)) AS unread
    FROM jobs j CROSS JOIN me CROSS JOIN LATERAL trip_conversation(j.kind, j.id, me.id) c
    LEFT JOIN LATERAL (SELECT m.* FROM ride_messages m WHERE (m.ride_id = j.id OR m.errand_id = j.id) AND (me.id <> c.driver_id OR m.driver_id = me.id)
                       ORDER BY m.created_at DESC LIMIT 1) l ON true
    ORDER BY (c.closes_at IS NULL AND c.status <> 'cancelled') DESC, coalesce(l.created_at, c.started) DESC LIMIT 60
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'id', id, 'name', nullif(name, ''), 'i_drive', i_drive, 'title', title, 'status', status, 'open', open,
    'closes_at', closes_at, 'by_phone', by_phone, 'traveller', traveller, 'phone', phone, 'last', last, 'last_at', coalesce(last_at, started),
    'last_mine', coalesce(last_mine, false), 'last_auto', last_auto, 'unread', unread)), '[]'::jsonb) FROM x;
$$;
REVOKE ALL ON FUNCTION public.my_conversations() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_conversations() TO authenticated;

CREATE OR REPLACE FUNCTION public.my_unread_messages() RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT count(*)::int FROM ride_messages m
  LEFT JOIN ride_requests r ON r.id = m.ride_id LEFT JOIN errands e ON e.id = m.errand_id
  WHERE m.read_at IS NULL AND NOT m.automatic AND m.sender_id <> auth.uid() AND m.created_at > now() - interval '30 days'
    AND ((m.driver_id = auth.uid() AND auth.uid() = coalesce(r.driver_id, e.driver_id)) OR (auth.uid() = coalesce(r.user_id, e.customer_id) AND coalesce(r.driver_id, e.driver_id) IS NOT NULL));
$$;
REVOKE ALL ON FUNCTION public.my_unread_messages() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_unread_messages() TO authenticated;

-- The security log says which delivery a flagged message belongs to.
DO $$
DECLARE d text := (SELECT pg_get_functiondef(oid) FROM pg_proc WHERE proname = 'siem_on_message' AND pronamespace = 'public'::regnamespace);
BEGIN
  IF position('errand_id' IN d) = 0 THEN EXECUTE replace(d, $p$jsonb_build_object('ride_id', NEW.ride_id$p$, $p$jsonb_build_object('errand_id', NEW.errand_id, 'ride_id', NEW.ride_id$p$); END IF;
END $$;

-- Live delivery: the table was never published, so answers only showed after reopening the chat.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'ride_messages') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.ride_messages;
  END IF;
END $$;
