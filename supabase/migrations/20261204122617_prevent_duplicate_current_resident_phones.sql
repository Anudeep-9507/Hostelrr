-- Prevent new active or reserved residents from reusing a phone number in the
-- same hostel. Historical departed residents remain available for re-adds.
-- The transaction lock keeps simultaneous inserts for the same number safe.
CREATE OR REPLACE FUNCTION public.prevent_duplicate_current_resident_phone()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $function$
DECLARE
  v_phone_digits TEXT;
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.hostel_id IS NOT DISTINCT FROM OLD.hostel_id
     AND NEW.phone IS NOT DISTINCT FROM OLD.phone
     AND NEW.status IS NOT DISTINCT FROM OLD.status
     AND NEW.deleted_at IS NOT DISTINCT FROM OLD.deleted_at THEN
    RETURN NEW;
  END IF;

  IF NEW.status NOT IN ('active', 'reserved') OR NEW.deleted_at IS NOT NULL THEN
    RETURN NEW;
  END IF;

  v_phone_digits := RIGHT(regexp_replace(COALESCE(NEW.phone, ''), '\D', '', 'g'), 10);
  IF LENGTH(v_phone_digits) <> 10 THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.hostel_id::TEXT || ':' || v_phone_digits, 0));

  IF EXISTS (
    SELECT 1
      FROM public.residents existing
     WHERE existing.hostel_id = NEW.hostel_id
       AND RIGHT(regexp_replace(COALESCE(existing.phone, ''), '\D', '', 'g'), 10) = v_phone_digits
       AND existing.status IN ('active', 'reserved')
       AND existing.deleted_at IS NULL
       AND existing.id IS DISTINCT FROM NEW.id
  ) THEN
    RAISE EXCEPTION 'A resident with phone % already exists in this hostel.', NEW.phone
      USING ERRCODE = 'P0005';
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS prevent_duplicate_current_resident_phone ON public.residents;
CREATE TRIGGER prevent_duplicate_current_resident_phone
  BEFORE INSERT OR UPDATE OF hostel_id, phone, status, deleted_at
  ON public.residents
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_duplicate_current_resident_phone();
