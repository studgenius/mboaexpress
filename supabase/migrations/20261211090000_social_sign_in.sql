-- Sign in with Google / Microsoft / Apple / Facebook.
-- Those providers put the person's name under "full_name" or "name" (and
-- never a role, phone or terms acceptance). Accounts they create are
-- passengers; the phone is asked in the app and the terms by ConsentGate.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  requested text := lower(coalesce(NEW.raw_user_meta_data->>'role', 'customer'));
  terms text := NEW.raw_user_meta_data->>'accepted_terms_version';
  display_name text := left(trim(COALESCE(
    NULLIF(trim(NEW.raw_user_meta_data->>'full_name'), ''),
    NULLIF(trim(NEW.raw_user_meta_data->>'name'), ''),
    NULLIF(trim(concat_ws(' ', NEW.raw_user_meta_data->>'given_name', NEW.raw_user_meta_data->>'family_name')), ''),
    'New User')), 120);
BEGIN
  INSERT INTO public.profiles (id, full_name, phone, role)
  VALUES (
    NEW.id,
    display_name,
    COALESCE(NEW.raw_user_meta_data->>'phone', ''),
    CASE WHEN requested IN ('customer', 'driver', 'owner') THEN requested ELSE 'customer' END
  )
  ON CONFLICT (id) DO NOTHING;

  IF coalesce(trim(terms), '') <> '' THEN
    INSERT INTO public.consents (user_id, purpose, version, granted)
    VALUES (NEW.id, 'terms', left(terms, 40), true), (NEW.id, 'privacy_notice', left(terms, 40), true);
  END IF;
  RETURN NEW;
END;
$$;
