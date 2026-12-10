BEGIN;

-- New agreements use the configured hostel capacity (hostels.total_beds), not
-- the number of bed records currently materialized in public.beds.
-- Existing agreement revisions remain immutable: their historical bed-row
-- count is accepted only while their monthly-rate marker is NULL.

DO $migration$
DECLARE
  v_definition text;
  v_updated text;
BEGIN
  SELECT pg_get_functiondef(
    'public.admin_save_hostel_subscription_agreement_legacy(uuid,jsonb)'::regprocedure
  ) INTO v_definition;

  v_updated := replace(
    v_definition,
    'SELECT count(*)::integer INTO v_beds FROM public.beds WHERE hostel_id = p_hostel_id;',
    'v_beds := coalesce(v_hostel.total_beds, 0)::integer;'
  );

  IF v_updated = v_definition THEN
    RAISE EXCEPTION 'Could not locate the agreement-save bed inventory check; migration stopped safely.';
  END IF;

  EXECUTE v_updated;

  SELECT pg_get_functiondef(
    'public.quote_hostel_subscription_price_internal_cashfree(uuid)'::regprocedure
  ) INTO v_definition;

  v_updated := replace(
    v_definition,
    'SELECT count(*)::integer INTO v_beds FROM public.beds WHERE hostel_id = p_hostel_id;',
    'SELECT coalesce(h.total_beds, 0)::integer INTO v_beds FROM public.hostels h WHERE h.id = p_hostel_id;'
  );

  IF v_updated = v_definition THEN
    RAISE EXCEPTION 'Could not locate the subscription quote capacity lookup; migration stopped safely.';
  END IF;

  v_definition := v_updated;
  v_updated := replace(
    v_definition,
    'IF v_beds <> v_revision.configured_beds THEN',
    'IF v_beds <> v_revision.configured_beds'
      || E'\n    AND NOT (v_revision.monthly_price_per_bed_paise IS NULL AND EXISTS ('
      || E'\n      SELECT 1 FROM public.beds b'
      || E'\n      WHERE b.hostel_id = p_hostel_id'
      || E'\n      GROUP BY b.hostel_id'
      || E'\n      HAVING count(*)::integer = v_revision.configured_beds'
      || E'\n    )) THEN'
  );

  IF v_updated = v_definition THEN
    RAISE EXCEPTION 'Could not locate the subscription quote revision validation; migration stopped safely.';
  END IF;

  v_definition := v_updated;
  v_updated := replace(
    v_definition,
    'v_base := v_beds::numeric * v_revision.price_per_bed_paise;',
    'v_base := v_revision.configured_beds::numeric * v_revision.price_per_bed_paise;'
  );

  IF v_updated = v_definition THEN
    RAISE EXCEPTION 'Could not locate the subscription quote base amount calculation; migration stopped safely.';
  END IF;

  v_definition := v_updated;
  v_updated := replace(
    v_definition,
    '''configured_beds'',v_beds',
    '''configured_beds'',v_revision.configured_beds'
  );

  IF v_updated = v_definition THEN
    RAISE EXCEPTION 'Could not locate the subscription quote snapshot capacity; migration stopped safely.';
  END IF;

  EXECUTE v_updated;
END;
$migration$;

COMMIT;
