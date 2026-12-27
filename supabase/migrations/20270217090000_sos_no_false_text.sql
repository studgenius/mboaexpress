-- Without an SMS service ("log"), nothing leaves: such a text is never recorded as sent.
CREATE OR REPLACE FUNCTION public.sos_text_truth() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN IF NEW.provider = 'log' THEN NEW.status := 'failed'; NEW.error := 'No SMS service connected'; END IF; RETURN NEW; END $$;
REVOKE ALL ON FUNCTION public.sos_text_truth() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS sos_text_truth ON public.sos_notifications;
CREATE TRIGGER sos_text_truth BEFORE INSERT ON public.sos_notifications FOR EACH ROW EXECUTE FUNCTION public.sos_text_truth();
