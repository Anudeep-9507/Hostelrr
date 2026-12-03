ALTER TABLE public.hostels
  ADD COLUMN IF NOT EXISTS reminder_template_is_custom boolean NOT NULL DEFAULT false;

UPDATE public.hostels AS h
SET reminder_template_is_custom = h.reminder_template IS DISTINCT FROM settings.whatsapp_reminder_template
FROM public.subscription_platform_settings AS settings
WHERE settings.singleton;

CREATE OR REPLACE FUNCTION public.apply_default_hostel_reminder_template()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
DECLARE
  platform_default text;
BEGIN
  SELECT whatsapp_reminder_template INTO platform_default
  FROM public.subscription_platform_settings
  WHERE singleton;

  IF NEW.reminder_template IS NULL THEN
    NEW.reminder_template := platform_default;
  END IF;

  NEW.reminder_template_is_custom := NEW.reminder_template IS DISTINCT FROM platform_default;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_default_hostel_reminder_template ON public.hostels;
CREATE TRIGGER trg_default_hostel_reminder_template
BEFORE INSERT OR UPDATE OF reminder_template ON public.hostels
FOR EACH ROW EXECUTE FUNCTION public.apply_default_hostel_reminder_template();

REVOKE ALL ON FUNCTION public.apply_default_hostel_reminder_template() FROM PUBLIC, anon, authenticated;
