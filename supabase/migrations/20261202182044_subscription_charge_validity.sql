BEGIN;

-- Preserve legacy charge rows: when validity fields are absent, a charge is
-- valid all time. Date-limited charges use an inclusive start and exclusive end.
CREATE OR REPLACE FUNCTION public.subscription_agreement_charges_valid(p_charges jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog
AS $function$
DECLARE
  v_charge jsonb;
  v_amount numeric;
  v_name text;
  v_valid_all_time boolean;
  v_valid_starts_at timestamptz;
  v_valid_ends_at timestamptz;
BEGIN
  IF p_charges IS NULL OR jsonb_typeof(p_charges) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_charges) > 50 THEN
    RETURN false;
  END IF;

  FOR v_charge IN SELECT value FROM jsonb_array_elements(p_charges) AS items(value)
  LOOP
    IF jsonb_typeof(v_charge) IS DISTINCT FROM 'object'
       OR NOT (v_charge ?& ARRAY['name', 'amount_paise'])
       OR jsonb_typeof(v_charge->'name') IS DISTINCT FROM 'string'
       OR jsonb_typeof(v_charge->'amount_paise') IS DISTINCT FROM 'number'
       OR ((v_charge ? 'description') AND jsonb_typeof(v_charge->'description') IS DISTINCT FROM 'string')
       OR ((v_charge ? 'valid_all_time') AND jsonb_typeof(v_charge->'valid_all_time') IS DISTINCT FROM 'boolean')
       OR ((v_charge ? 'valid_starts_at') AND jsonb_typeof(v_charge->'valid_starts_at') NOT IN ('string','null'))
       OR ((v_charge ? 'valid_ends_at') AND jsonb_typeof(v_charge->'valid_ends_at') NOT IN ('string','null'))
       OR (v_charge - ARRAY['name','amount_paise','description','valid_all_time','valid_starts_at','valid_ends_at']) <> '{}'::jsonb THEN
      RETURN false;
    END IF;

    v_name := trim(v_charge->>'name');
    IF length(v_name) NOT BETWEEN 1 AND 120 THEN RETURN false; END IF;

    BEGIN
      v_amount := (v_charge->>'amount_paise')::numeric;
    EXCEPTION WHEN OTHERS THEN
      RETURN false;
    END;
    IF v_amount <> trunc(v_amount) OR v_amount < 1 OR v_amount > 214748364700 THEN
      RETURN false;
    END IF;

    v_valid_all_time := coalesce((v_charge->>'valid_all_time')::boolean, true);
    v_valid_starts_at := NULL;
    v_valid_ends_at := NULL;
    IF v_valid_all_time THEN
      IF nullif(v_charge->>'valid_starts_at','') IS NOT NULL
         OR nullif(v_charge->>'valid_ends_at','') IS NOT NULL THEN
        RETURN false;
      END IF;
    ELSE
      IF jsonb_typeof(v_charge->'valid_starts_at') IS DISTINCT FROM 'string'
         OR jsonb_typeof(v_charge->'valid_ends_at') IS DISTINCT FROM 'string' THEN
        RETURN false;
      END IF;
      BEGIN
        v_valid_starts_at := (v_charge->>'valid_starts_at')::timestamptz;
        v_valid_ends_at := (v_charge->>'valid_ends_at')::timestamptz;
      EXCEPTION WHEN OTHERS THEN
        RETURN false;
      END;
      IF v_valid_starts_at IS NULL OR v_valid_ends_at IS NULL OR v_valid_ends_at <= v_valid_starts_at THEN
        RETURN false;
      END IF;
    END IF;
  END LOOP;

  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION public.quote_hostel_subscription_price(p_hostel_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_subscription public.hostel_subscriptions%ROWTYPE;
  v_revision public.hostel_subscription_agreement_revisions%ROWTYPE;
  v_beds integer;
  v_cycle_start timestamptz;
  v_base numeric;
  v_charges numeric;
  v_recurring_charges numeric;
  v_subtotal numeric;
  v_recurring_subtotal numeric;
  v_discount numeric := 0;
  v_recurring_discount numeric := 0;
  v_total numeric;
  v_recurring numeric;
  v_months integer;
  v_snapshot jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.user_owns_hostel(p_hostel_id) THEN
    RAISE EXCEPTION 'Access denied.' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.hostels WHERE id = p_hostel_id FOR UPDATE;
  SELECT * INTO v_subscription FROM public.hostel_subscriptions WHERE hostel_id = p_hostel_id;
  v_cycle_start := CASE WHEN v_subscription.status IN ('active','suspended')
    AND v_subscription.current_period_end > now() THEN v_subscription.current_period_end ELSE now() END;
  SELECT r.* INTO v_revision
  FROM public.hostel_subscription_agreements a
  JOIN public.hostel_subscription_agreement_revisions r ON r.agreement_id = a.id
  WHERE a.hostel_id = p_hostel_id AND a.enabled AND (r.status = 'effective' OR r.status = 'scheduled')
    AND r.effective_from <= v_cycle_start
  ORDER BY r.effective_from DESC, r.revision_number DESC LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'The hostel subscription agreement is not configured.' USING ERRCODE = 'P0001'; END IF;
  IF v_revision.status = 'scheduled' AND v_revision.effective_from <= now() THEN
    PERFORM public.transition_hostel_subscription_agreement_revision(v_revision.agreement_id, v_revision.id, 'effective');
    UPDATE public.hostel_subscription_agreements SET enabled = true WHERE id = v_revision.agreement_id;
  END IF;
  SELECT count(*)::integer INTO v_beds FROM public.beds WHERE hostel_id = p_hostel_id;
  IF v_beds <> v_revision.configured_beds THEN
    RAISE EXCEPTION 'Bed inventory changed after this agreement revision; an updated agreement is required.' USING ERRCODE = '22023';
  END IF;

  v_base := v_beds::numeric * v_revision.price_per_bed_paise;
  SELECT coalesce(sum(CASE WHEN coalesce((charge->>'valid_all_time')::boolean,true)
      OR ((charge->>'valid_starts_at')::timestamptz <= now() AND now() < (charge->>'valid_ends_at')::timestamptz)
      THEN (charge->>'amount_paise')::numeric ELSE 0 END),0),
    coalesce(sum(CASE WHEN coalesce((charge->>'valid_all_time')::boolean,true)
      THEN (charge->>'amount_paise')::numeric ELSE 0 END),0)
    INTO v_charges, v_recurring_charges
    FROM jsonb_array_elements(v_revision.additional_charges) charges(charge);
  v_subtotal := v_base + v_charges;
  v_recurring_subtotal := v_base + v_recurring_charges;
  IF v_subtotal NOT BETWEEN 1 AND 214748364700 THEN RAISE EXCEPTION 'Agreement total exceeds supported payment bounds.' USING ERRCODE = '22023'; END IF;

  IF v_revision.discount_enabled AND (v_revision.discount_all_time OR (v_revision.discount_starts_at <= now() AND now() < v_revision.discount_ends_at)) THEN
    IF v_revision.discount_type = 'percentage' THEN
      v_discount := round(v_subtotal * v_revision.discount_percentage / 100);
      IF v_revision.discount_all_time THEN
        v_recurring_discount := round(v_recurring_subtotal * v_revision.discount_percentage / 100);
      END IF;
    ELSE
      v_discount := v_revision.discount_amount_paise;
      IF v_revision.discount_all_time THEN v_recurring_discount := v_discount; END IF;
    END IF;
    v_discount := least(v_discount, v_subtotal - 1);
    IF v_revision.discount_all_time THEN v_recurring_discount := least(v_recurring_discount, v_recurring_subtotal - 1); END IF;
  END IF;

  v_total := v_subtotal - v_discount;
  v_recurring := v_recurring_subtotal - v_recurring_discount;
  v_months := public.subscription_period_months(v_revision.billing_period);
  v_snapshot := jsonb_build_object(
    'agreement_revision_id',v_revision.id,'configured_beds',v_beds,'billing_period',v_revision.billing_period,
    'billing_months',v_months,'trial_days',v_revision.trial_days,'price_per_bed_paise',v_revision.price_per_bed_paise,
    'base_amount_paise',v_base,'additional_charges',v_revision.additional_charges,'additional_charges_paise',v_charges,
    'recurring_additional_charges_paise',v_recurring_charges,'subtotal_paise',v_subtotal,
    'discount_enabled',v_revision.discount_enabled,'discount_type',v_revision.discount_type,
    'discount_percentage',v_revision.discount_percentage,'discount_amount_paise',v_discount,'total_paise',v_total,
    'recurring_amount_paise',v_recurring,'base_amount_inr',v_base/100,'subtotal_inr',v_subtotal/100,
    'total_inr',v_total/100,'recurring_amount_inr',v_recurring/100);
  RETURN v_snapshot || jsonb_build_object('snapshot',v_snapshot);
END;
$function$;
REVOKE ALL ON FUNCTION public.quote_hostel_subscription_price(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.quote_hostel_subscription_price(uuid) TO authenticated, service_role;

COMMIT;
