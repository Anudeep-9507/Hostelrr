-- Do not accept a public join request from someone already living in the
-- same hostel. Compare normalized Indian mobile digits to match the app form.
CREATE OR REPLACE FUNCTION public.prevent_join_request_from_current_resident()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_phone_digits TEXT;
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.hostel_id IS NOT DISTINCT FROM OLD.hostel_id
     AND NEW.phone IS NOT DISTINCT FROM OLD.phone THEN
    RETURN NEW;
  END IF;

  v_phone_digits := RIGHT(regexp_replace(COALESCE(NEW.phone, ''), '[^0-9]', '', 'g'), 10);
  IF LENGTH(v_phone_digits) <> 10 THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.hostel_id::TEXT || ':' || v_phone_digits, 0));

  IF EXISTS (
    SELECT 1
      FROM public.residents resident
     WHERE resident.hostel_id = NEW.hostel_id
       AND RIGHT(regexp_replace(COALESCE(resident.phone, ''), '[^0-9]', '', 'g'), 10) = v_phone_digits
       AND resident.status IN ('active', 'reserved')
       AND resident.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'This phone number is already registered with this hostel. Please contact the hostel owner if you need help.'
      USING ERRCODE = 'P0005';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.prevent_join_request_from_current_resident() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS prevent_join_request_from_current_resident ON public.join_requests;
CREATE TRIGGER prevent_join_request_from_current_resident
  BEFORE INSERT OR UPDATE OF hostel_id, phone
  ON public.join_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_join_request_from_current_resident();
