-- Allow multiple active residents in one hostel to share a phone number.
-- Keep the active-bed uniqueness constraint; each resident still needs a valid
-- bed and the same bed cannot be assigned to two active residents.
DROP INDEX IF EXISTS public.idx_unique_resident_phone_per_hostel;

-- Remove the corresponding check from deployed resident creation RPCs while
-- preserving the current RPC definitions and all unrelated validation logic.
DO $allow_duplicate_resident_phones$
DECLARE
  v_function RECORD;
  v_definition TEXT;
  v_rewritten TEXT;
BEGIN
  FOR v_function IN
    SELECT p.oid::regprocedure AS signature, pg_get_functiondef(p.oid) AS definition
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prokind = 'f'
      AND p.prosrc LIKE '%An active resident with phone%'
  LOOP
    v_definition := v_function.definition;
    v_rewritten := regexp_replace(
      v_definition,
      'IF NOT p_is_reserved THEN[[:space:]]*IF EXISTS \([[:space:]]*SELECT 1 FROM public\.residents[[:space:]]*WHERE hostel_id = p_hostel_id AND phone = p_phone AND status = ''active''[[:space:]]*\) THEN[[:space:]]*RAISE EXCEPTION ''An active resident with phone % already exists in this hostel\.'', p_phone[[:space:]]*USING ERRCODE = ''P0005'';[[:space:]]*END IF;[[:space:]]*END IF;?',
      '',
      'i'
    );

    IF v_rewritten = v_definition THEN
      RAISE EXCEPTION 'Could not safely remove duplicate-phone check from %', v_function.signature;
    END IF;

    EXECUTE v_rewritten;
  END LOOP;
END;
$allow_duplicate_resident_phones$;
