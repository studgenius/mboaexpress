-- Two screens that open the same file at the same second wrote the same line of the journal: the second one
-- failed, and took the whole request with it. The second writer now adds to the first line.
CREATE OR REPLACE FUNCTION public.siem_log(
  p_type text, p_severity text, p_user uuid, p_description text, p_metadata jsonb DEFAULT '{}'::jsonb,
  p_source text DEFAULT 'detector', p_fingerprint text DEFAULT NULL, p_action text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  existing siem_events;
  rank_of constant jsonb := '{"low":1,"medium":2,"high":3,"critical":4}';
  new_id uuid;
BEGIN
  FOR try IN 1..3 LOOP
    IF p_fingerprint IS NOT NULL THEN
      SELECT * INTO existing FROM siem_events
       WHERE fingerprint = p_fingerprint AND status IN ('logged', 'investigating') FOR UPDATE;
      IF FOUND THEN
        UPDATE siem_events SET
          occurrences = occurrences + 1,
          last_seen_at = now(),
          description = p_description,
          metadata = COALESCE(metadata, '{}'::jsonb) || COALESCE(p_metadata, '{}'::jsonb),
          severity = CASE WHEN (rank_of ->> p_severity)::int > (rank_of ->> severity)::int THEN p_severity ELSE severity END
        WHERE id = existing.id;
        RETURN existing.id;
      END IF;
    END IF;
    BEGIN
      INSERT INTO siem_events (event_type, severity, user_id, user_email, description, metadata, source, status, fingerprint, recommended_action)
      VALUES (p_type, p_severity, p_user,
              (SELECT public.mask_email(email) FROM auth.users WHERE id = p_user),
              p_description, COALESCE(p_metadata, '{}'::jsonb), p_source, 'logged', p_fingerprint, p_action)
      RETURNING id INTO new_id;
      RETURN new_id;
    EXCEPTION WHEN unique_violation THEN
      -- Somebody wrote this line just now: read it again. Any other duplicate is a real fault.
      IF p_fingerprint IS NULL OR try = 3 THEN RAISE; END IF;
    END;
  END LOOP;
  RETURN NULL;
END $$;
