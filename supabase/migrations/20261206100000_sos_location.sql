/*
  SOS alerts: record the real position, or none.
  Alerts used to default to Yaoundé coordinates when the phone gave no
  position, which would send help to the wrong city. Safe to run again.
*/
ALTER TABLE public.sos_alerts ALTER COLUMN latitude DROP NOT NULL;
ALTER TABLE public.sos_alerts ALTER COLUMN latitude DROP DEFAULT;
ALTER TABLE public.sos_alerts ALTER COLUMN longitude DROP NOT NULL;
ALTER TABLE public.sos_alerts ALTER COLUMN longitude DROP DEFAULT;
ALTER TABLE public.sos_alerts ALTER COLUMN location_name SET DEFAULT 'Location not shared';
