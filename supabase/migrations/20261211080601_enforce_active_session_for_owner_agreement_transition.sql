DO $migration$
DECLARE
  v_definition text;
  v_updated text;
BEGIN
  SELECT pg_get_functiondef(
    'public.transition_hostel_subscription_agreement_revision(uuid,uuid,text)'::regprocedure
  ) INTO v_definition;

  v_updated := replace(
    v_definition,
    'AND h.user_id = auth.uid()',
    'AND public.user_owns_hostel(h.id)'
  );

  IF v_updated = v_definition THEN
    RAISE EXCEPTION 'Expected owner authorization clause was not found; migration stopped.';
  END IF;

  EXECUTE v_updated;
END;
$migration$;
