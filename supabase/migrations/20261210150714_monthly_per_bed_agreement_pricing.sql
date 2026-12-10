BEGIN;

-- Keep the negotiated rate explicitly monthly while retaining the existing
-- period-priced column consumed by the subscription quote functions.
ALTER TABLE public.hostel_subscription_agreement_revisions
  ADD COLUMN monthly_price_per_bed_paise bigint
  CHECK (monthly_price_per_bed_paise IS NULL OR monthly_price_per_bed_paise BETWEEN 1 AND 214748364700);

CREATE OR REPLACE FUNCTION public.admin_save_hostel_subscription_agreement(p_hostel_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_result jsonb;
  v_method text;
  v_revision_id uuid;
  v_months integer;
  v_monthly_price numeric;
  v_period_price numeric;
  v_payload jsonb;
BEGIN
  v_method := coalesce(nullif(p_payload->>'payment_method',''),'cashfree');
  IF v_method NOT IN ('cashfree','manual_upi') THEN
    RAISE EXCEPTION 'Choose Cashfree or Manual UPI.' USING ERRCODE='22023';
  END IF;

  v_months := public.subscription_period_months(p_payload->>'billing_period');
  v_monthly_price := nullif(p_payload->>'price_per_bed_paise','')::numeric;
  IF v_months IS NULL OR v_monthly_price IS NULL OR v_monthly_price NOT BETWEEN 1 AND 214748364700 THEN
    RAISE EXCEPTION 'Monthly per-bed price or billing period is invalid.' USING ERRCODE='22023';
  END IF;
  v_period_price := v_monthly_price * v_months;
  IF v_period_price NOT BETWEEN 1 AND 214748364700 OR v_period_price <> trunc(v_period_price) THEN
    RAISE EXCEPTION 'Billing-period per-bed price exceeds supported bounds.' USING ERRCODE='22023';
  END IF;

  -- Existing quote functions use price_per_bed_paise as the whole-period rate.
  v_payload := jsonb_set(p_payload, '{price_per_bed_paise}', to_jsonb(v_period_price::bigint), true);
  v_result := public.admin_save_hostel_subscription_agreement_legacy(p_hostel_id,v_payload);
  v_revision_id := (v_result->>'revision_id')::uuid;

  UPDATE public.hostel_subscription_agreement_revisions
  SET monthly_price_per_bed_paise = v_monthly_price::bigint
  WHERE id = v_revision_id;

  INSERT INTO public.hostel_subscription_agreement_payment_methods(revision_id,payment_method)
  VALUES(v_revision_id,v_method)
  ON CONFLICT(revision_id) DO UPDATE SET payment_method=EXCLUDED.payment_method;

  IF v_method='manual_upi' THEN
    PERFORM public.quote_hostel_subscription_price_internal(p_hostel_id);
  END IF;
  RETURN v_result || jsonb_build_object('payment_method',v_method);
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_save_hostel_subscription_agreement(uuid,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_save_hostel_subscription_agreement(uuid,jsonb) TO authenticated;

COMMIT;