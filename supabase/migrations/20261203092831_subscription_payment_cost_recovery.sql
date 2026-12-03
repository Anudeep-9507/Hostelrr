-- All-inclusive subscription pricing includes standard Cashfree processing
-- costs in the service price; no separate payment surcharge is collected.
BEGIN;

CREATE OR REPLACE FUNCTION public.subscription_payment_cost_quote(
  p_base_subscription_paise bigint
)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog
AS $function$
DECLARE
  v_checkout_paise bigint;
  v_included_cost_paise bigint;
  v_fee_paise bigint;
  v_fee_gst_paise bigint;
BEGIN
  IF p_base_subscription_paise IS NULL OR p_base_subscription_paise < 1 THEN
    RAISE EXCEPTION 'Base subscription amount must be positive paise.' USING ERRCODE = '22023';
  END IF;
  -- Rates are represented as exact rational integers: effective rate 2301/100000.
  v_checkout_paise := round(p_base_subscription_paise::numeric * 100000 / 97699)::bigint;
  v_included_cost_paise := v_checkout_paise - p_base_subscription_paise;
  v_fee_paise := round(v_checkout_paise::numeric * 195 / 10000)::bigint;
  v_fee_gst_paise := round(v_fee_paise::numeric * 18 / 100)::bigint;
  RETURN jsonb_build_object(
    'base_subscription_amount_paise', p_base_subscription_paise,
    'effective_processing_fee_rate', 0.02301,
    'included_processing_cost_paise', v_included_cost_paise,
    'payment_processing_charge_paise', v_included_cost_paise,
    'all_inclusive_subscription_amount_paise', v_checkout_paise,
    'checkout_total_paise', v_checkout_paise,
    'estimated_cashfree_fee_paise', v_fee_paise,
    'estimated_cashfree_fee_gst_paise', v_fee_gst_paise,
    'estimated_net_settlement_paise', v_checkout_paise - v_fee_paise - v_fee_gst_paise
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.subscription_payment_cost_quote(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.subscription_payment_cost_quote(bigint) TO service_role;

-- Existing manually configured "additional charges" remain supported, but a
-- tax-named entry must not be represented as Hostelrr GST or other output tax.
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
    IF length(v_name) NOT BETWEEN 1 AND 120
       OR v_name ~* '(^|[^a-z])(gst|cgst|sgst|igst|tax)([^a-z]|$)' THEN
      RETURN false;
    END IF;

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
REVOKE ALL ON FUNCTION public.subscription_agreement_charges_valid(jsonb) FROM PUBLIC, anon, authenticated, service_role;

DO $charge_validation_tests$
BEGIN
  IF NOT public.subscription_agreement_charges_valid('[{"name":"Legacy charge","amount_paise":100}]'::jsonb)
     OR NOT public.subscription_agreement_charges_valid('[{"name":"All-time charge","amount_paise":100,"valid_all_time":true}]'::jsonb)
     OR NOT public.subscription_agreement_charges_valid('[{"name":"Date-limited charge","amount_paise":100,"valid_all_time":false,"valid_starts_at":"2026-01-01T00:00:00Z","valid_ends_at":"2026-02-01T00:00:00Z"}]'::jsonb) THEN
    RAISE EXCEPTION 'Valid legacy, all-time, or date-limited agreement charges were rejected.';
  END IF;
  IF public.subscription_agreement_charges_valid('[{"name":"Bad date","amount_paise":100,"valid_all_time":false,"valid_starts_at":"not-a-date","valid_ends_at":"2026-02-01T00:00:00Z"}]'::jsonb)
     OR public.subscription_agreement_charges_valid('[{"name":"Reversed dates","amount_paise":100,"valid_all_time":false,"valid_starts_at":"2026-02-02T00:00:00Z","valid_ends_at":"2026-02-01T00:00:00Z"}]'::jsonb)
     OR public.subscription_agreement_charges_valid('[{"name":"Malformed validity","amount_paise":100,"valid_all_time":"false","valid_starts_at":null,"valid_ends_at":null}]'::jsonb)
     OR public.subscription_agreement_charges_valid('[{"name":"Tax amount","amount_paise":100,"valid_all_time":true}]'::jsonb) THEN
    RAISE EXCEPTION 'Malformed, reversed, or tax-named agreement charges were accepted.';
  END IF;
END;
$charge_validation_tests$;

CREATE OR REPLACE FUNCTION public.subscription_owner_pricing_breakdown(
  p_pricing_snapshot jsonb,
  p_order_amount_paise bigint,
  p_order_amount_inr numeric
)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog
AS $function$
DECLARE
  v_base_paise bigint;
  v_subtotal_paise bigint;
  v_discount_paise bigint;
  v_agreement_payable_paise bigint;
  v_checkout_paise bigint;
  v_processing_charge_paise bigint;
  v_additional_charges jsonb;
BEGIN
  v_base_paise := coalesce(
    nullif(p_pricing_snapshot->>'base_amount_paise','')::bigint,
    nullif(p_pricing_snapshot->>'base_subscription_amount_paise','')::bigint
  );
  v_subtotal_paise := nullif(p_pricing_snapshot->>'subtotal_paise','')::bigint;
  v_discount_paise := nullif(p_pricing_snapshot->>'discount_amount_paise','')::bigint;
  v_agreement_payable_paise := nullif(p_pricing_snapshot->>'total_paise','')::bigint;
  v_checkout_paise := coalesce(
    p_order_amount_paise,
    round(p_order_amount_inr * 100)::bigint,
    nullif(p_pricing_snapshot->>'checkout_total_paise','')::bigint,
    nullif(p_pricing_snapshot->>'all_inclusive_subscription_amount_paise','')::bigint
  );
  v_processing_charge_paise := CASE
    WHEN v_agreement_payable_paise IS NULL THEN NULL
    ELSE v_checkout_paise - v_agreement_payable_paise
  END;
  SELECT coalesce(jsonb_agg(
      jsonb_strip_nulls(jsonb_build_object(
        'name', charge.value->>'name',
        'amount_paise', charge.value->'amount_paise',
        'description', charge.value->'description'
      )) ORDER BY charge.ordinality
    ), '[]'::jsonb)
    INTO v_additional_charges
    FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof(p_pricing_snapshot->'additional_charges') = 'array'
        THEN p_pricing_snapshot->'additional_charges' ELSE '[]'::jsonb END
    ) WITH ORDINALITY AS charge(value, ordinality);

  RETURN jsonb_build_object(
    'agreement_revision_id', p_pricing_snapshot->'agreement_revision_id',
    'configured_beds', p_pricing_snapshot->'configured_beds',
    'billing_period', p_pricing_snapshot->'billing_period',
    'billing_months', p_pricing_snapshot->'billing_months',
    'price_per_bed_paise', p_pricing_snapshot->'price_per_bed_paise',
    'base_amount_paise', v_base_paise,
    'subtotal_paise', v_subtotal_paise,
    'additional_charges', v_additional_charges,
    'additional_charges_paise', nullif(p_pricing_snapshot->>'additional_charges_paise','')::bigint,
    'discount_amount_paise', v_discount_paise,
    'total_paise', v_agreement_payable_paise,
    'agreement_payable_paise', v_agreement_payable_paise,
    'payment_processing_charge_paise', v_processing_charge_paise,
    'checkout_total_paise', v_checkout_paise,
    'all_inclusive_subscription_amount_paise', v_checkout_paise
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.subscription_owner_pricing_breakdown(jsonb,bigint,numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.subscription_owner_pricing_breakdown(jsonb,bigint,numeric) TO service_role;

CREATE OR REPLACE FUNCTION public.quote_hostel_subscription_price_internal(p_hostel_id uuid)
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
  v_cost_quote jsonb;
  v_recurring_cost_quote jsonb;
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
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_revision.additional_charges) c(value)
    WHERE trim(value->>'name') ~* '(^|[^a-z])(gst|cgst|sgst|igst|tax)([^a-z]|$)') THEN
    RAISE EXCEPTION 'This agreement contains a tax-named additional charge. Update the agreement before checkout.' USING ERRCODE = '22023';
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
      IF v_revision.discount_all_time THEN v_recurring_discount := round(v_recurring_subtotal * v_revision.discount_percentage / 100); END IF;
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
  v_cost_quote := public.subscription_payment_cost_quote(v_total::bigint);
  v_recurring_cost_quote := public.subscription_payment_cost_quote(v_recurring::bigint);
  v_snapshot := jsonb_build_object(
    'agreement_revision_id',v_revision.id,'configured_beds',v_beds,'billing_period',v_revision.billing_period,
    'billing_months',v_months,'trial_days',v_revision.trial_days,'price_per_bed_paise',v_revision.price_per_bed_paise,
    'base_amount_paise',v_base,'additional_charges',v_revision.additional_charges,'additional_charges_paise',v_charges,
    'recurring_additional_charges_paise',v_recurring_charges,'subtotal_paise',v_subtotal,
    'discount_enabled',v_revision.discount_enabled,'discount_type',v_revision.discount_type,
    'discount_percentage',v_revision.discount_percentage,'discount_amount_paise',v_discount,'total_paise',v_total,
    'recurring_amount_paise',v_recurring,'base_amount_inr',v_base/100,'subtotal_inr',v_subtotal/100,
    'total_inr',v_total/100,'recurring_amount_inr',v_recurring/100,
    'contract_price_before_processing_costs_paise',v_total,
    'recurring_contract_price_before_processing_costs_paise',v_recurring,
    'recurring_all_inclusive_subscription_amount_paise',(v_recurring_cost_quote->>'all_inclusive_subscription_amount_paise')::bigint,
    'recurring_estimated_cashfree_fee_paise',(v_recurring_cost_quote->>'estimated_cashfree_fee_paise')::bigint,
    'recurring_estimated_cashfree_fee_gst_paise',(v_recurring_cost_quote->>'estimated_cashfree_fee_gst_paise')::bigint,
    'recurring_estimated_net_settlement_paise',(v_recurring_cost_quote->>'estimated_net_settlement_paise')::bigint,
    'currency','INR',
    'cashfree_fee_rate',0.0195,'cashfree_fee_gst_rate',0.18,
    'calculation_version','cashfree-upi-gross-up-v1','pricing_snapshot_at',clock_timestamp()) || v_cost_quote;
  RETURN v_snapshot || v_cost_quote || jsonb_build_object(
    'snapshot',v_snapshot,
    'checkout_total_paise',(v_cost_quote->>'all_inclusive_subscription_amount_paise')::bigint,
    'checkout_total_inr',((v_cost_quote->>'all_inclusive_subscription_amount_paise')::numeric / 100));
END;
$function$;
REVOKE ALL ON FUNCTION public.quote_hostel_subscription_price_internal(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.quote_hostel_subscription_price(p_hostel_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE v_quote jsonb; v_owner_quote jsonb;
BEGIN
  v_quote := public.quote_hostel_subscription_price_internal(p_hostel_id);
  v_owner_quote := public.subscription_owner_pricing_breakdown(
    v_quote->'snapshot',
    (v_quote->>'checkout_total_paise')::bigint,
    (v_quote->>'checkout_total_inr')::numeric
  );
  RETURN v_owner_quote || jsonb_build_object(
    'snapshot',v_owner_quote,
    'checkout_total_inr',v_quote->'checkout_total_inr'
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.quote_hostel_subscription_price(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.quote_hostel_subscription_price(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.reserve_subscription_cashfree_order_priced(p_hostel_id uuid, p_request_key uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_hostel public.hostels%ROWTYPE;
  v_subscription public.hostel_subscriptions%ROWTYPE;
  v_order public.subscription_cashfree_orders%ROWTYPE;
  v_quote jsonb;
  v_months integer;
  v_amount_paise bigint;
  v_discount_paise bigint;
BEGIN
  IF auth.uid() IS NULL OR NOT public.user_owns_hostel(p_hostel_id) THEN RAISE EXCEPTION 'Access denied.' USING ERRCODE = '42501'; END IF;
  IF p_request_key IS NULL THEN RAISE EXCEPTION 'A request key is required.' USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_hostel FROM public.hostels WHERE id = p_hostel_id FOR UPDATE;
  SELECT * INTO v_subscription FROM public.hostel_subscriptions WHERE hostel_id = p_hostel_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Subscription not initialized.'; END IF;
  SELECT * INTO v_order FROM public.subscription_cashfree_orders WHERE hostel_id = p_hostel_id AND request_key = p_request_key;
  IF FOUND THEN RETURN v_order.id; END IF;
  SELECT * INTO v_order FROM public.subscription_cashfree_orders WHERE hostel_id = p_hostel_id AND status = 'pending'
    ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  IF FOUND THEN RETURN v_order.id; END IF;
  IF NOT public.subscription_cashfree_renewal_window_open(v_subscription.status, v_subscription.current_period_end, now()) THEN
    RAISE EXCEPTION 'Subscription renewal is not available yet. Renewal opens during the final 3 Asia/Kolkata calendar days.' USING ERRCODE = 'P3R01';
  END IF;
  v_quote := public.quote_hostel_subscription_price_internal(p_hostel_id);
  v_amount_paise := (v_quote->>'checkout_total_paise')::bigint;
  v_discount_paise := coalesce((v_quote->>'discount_amount_paise')::bigint, 0);
  v_months := (v_quote->>'billing_months')::integer;
  IF v_amount_paise < 1 OR v_amount_paise > 214748364700 OR v_months NOT BETWEEN 1 AND 12 THEN
    RAISE EXCEPTION 'The subscription quote is outside supported payment bounds.' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.subscription_cashfree_orders(
    hostel_id, subscription_id, agreement_revision_id, owner_id, hostel_name_snapshot,
    request_key, cashfree_order_id, amount_inr, amount_paise, currency, billing_days,
    billing_period, billing_months, discount_amount_inr, discount_amount_paise, pricing_snapshot
  ) VALUES (
    p_hostel_id, v_subscription.id, (v_quote->>'agreement_revision_id')::uuid, auth.uid(), v_hostel.name,
    p_request_key, 'hrsub_' || replace(gen_random_uuid()::text, '-', ''),
    v_amount_paise::numeric / 100, v_amount_paise, 'INR', v_months * 30,
    v_quote->>'billing_period', v_months, v_discount_paise::numeric / 100,
    v_discount_paise, v_quote->'snapshot'
  ) RETURNING id INTO v_order.id;
  RETURN v_order.id;
END;
$function$;
REVOKE ALL ON FUNCTION public.reserve_subscription_cashfree_order_priced(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reserve_subscription_cashfree_order_priced(uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.confirm_subscription_cashfree_payment(
  p_payment_id uuid,p_cashfree_order_id text,p_cf_payment_id text,p_order_amount numeric,p_order_currency text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_order public.subscription_cashfree_orders%ROWTYPE;
  v_subscription public.hostel_subscriptions%ROWTYPE;
  v_start timestamptz;
  v_end timestamptz;
  v_months integer;
  v_amount_paise numeric;
  v_subscription_paise numeric;
  v_recurring_paise numeric;
BEGIN
  SELECT * INTO v_order FROM public.subscription_cashfree_orders WHERE id=p_payment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cashfree payment record not found.'; END IF;
  v_amount_paise := coalesce(v_order.amount_paise,v_order.amount_inr*100);
  IF v_order.cashfree_order_id<>p_cashfree_order_id OR p_order_currency<>v_order.currency
    OR p_order_amount*100<>trunc(p_order_amount*100) OR p_order_amount*100<>v_amount_paise THEN
    RAISE EXCEPTION 'Verified Cashfree order does not exactly match reserved paise.' USING ERRCODE='22023';
  END IF;
  IF v_order.status='paid' THEN RETURN false; END IF;
  IF v_order.subscription_id IS NULL OR v_order.hostel_id IS NULL
    OR (v_order.agreement_revision_id IS NOT NULL AND NOT EXISTS(
      SELECT 1 FROM public.hostel_subscription_agreement_revisions WHERE id=v_order.agreement_revision_id)) THEN
    RAISE EXCEPTION 'The reserved subscription agreement revision is unavailable.' USING ERRCODE='23503';
  END IF;
  SELECT * INTO v_subscription FROM public.hostel_subscriptions
    WHERE id=v_order.subscription_id AND hostel_id=v_order.hostel_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Subscription not found.'; END IF;
  v_months := coalesce(v_order.billing_months,(v_order.pricing_snapshot->>'billing_months')::integer);
  v_start := CASE WHEN v_subscription.status='trialing' THEN now() ELSE greatest(now(),coalesce(v_subscription.current_period_end,now())) END;
  v_end := CASE WHEN v_months BETWEEN 1 AND 12 THEN v_start+make_interval(months=>v_months) ELSE v_start+make_interval(days=>v_order.billing_days) END;
  v_subscription_paise := coalesce((v_order.pricing_snapshot->>'all_inclusive_subscription_amount_paise')::numeric,v_amount_paise);
  v_recurring_paise := coalesce((v_order.pricing_snapshot->>'recurring_all_inclusive_subscription_amount_paise')::numeric,
    (v_order.pricing_snapshot->>'recurring_amount_paise')::numeric,
    (v_order.pricing_snapshot->>'recurring_amount_inr')::numeric*100,v_subscription_paise);
  UPDATE public.hostel_subscriptions SET status='active',
    trial_ends_at=CASE WHEN trial_ends_at>now() THEN now() ELSE trial_ends_at END,
    current_period_start=CASE WHEN v_subscription.status='active' AND v_subscription.current_period_end>now()
      THEN v_subscription.current_period_start ELSE v_start END,
    current_period_end=v_end,billing_period=v_order.billing_period,billing_period_months=v_months,
    effective_amount_inr=v_subscription_paise/100,recurring_amount_inr=v_recurring_paise/100,updated_at=now()
    WHERE id=v_subscription.id;
  UPDATE public.subscription_cashfree_orders SET status='paid',cf_payment_id=p_cf_payment_id,
    last_payment_status='SUCCESS',paid_at=now(),updated_at=now() WHERE id=v_order.id;
  PERFORM 1 FROM public.hostel_subscription_agreement_revisions WHERE id=v_order.agreement_revision_id
    AND status='scheduled' AND effective_from<=now();
  IF FOUND THEN
    PERFORM public.transition_hostel_subscription_agreement_revision(
      (SELECT agreement_id FROM public.hostel_subscription_agreement_revisions WHERE id=v_order.agreement_revision_id),
      v_order.agreement_revision_id,'effective');
    UPDATE public.hostel_subscription_agreements SET enabled=true WHERE id=(
      SELECT agreement_id FROM public.hostel_subscription_agreement_revisions WHERE id=v_order.agreement_revision_id);
  END IF;
  RETURN true;
END;
$function$;
REVOKE ALL ON FUNCTION public.confirm_subscription_cashfree_payment(uuid,text,text,numeric,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_subscription_cashfree_payment(uuid,text,text,numeric,text) TO service_role;

CREATE OR REPLACE FUNCTION public.get_hostel_subscription(p_hostel_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE v_result jsonb; v_agreement public.hostel_subscription_agreements%ROWTYPE;
BEGIN
  IF NOT public.user_owns_hostel(p_hostel_id) THEN RAISE EXCEPTION 'Access denied.' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_agreement FROM public.hostel_subscription_agreements WHERE hostel_id=p_hostel_id;
  SELECT jsonb_build_object('subscription',to_jsonb(s),'writable',coalesce(public.hostel_subscription_can_write(p_hostel_id),false),
    'bed_count',(SELECT count(*) FROM public.beds WHERE hostel_id=p_hostel_id),
    'agreement',to_jsonb(v_agreement),'latest_payment',(SELECT jsonb_build_object(
      'id',o.id,'cashfree_order_id',o.cashfree_order_id,'amount_inr',o.amount_inr,
      'amount_paise',coalesce(o.amount_paise,round(o.amount_inr*100)::bigint),'currency',o.currency,
      'status',o.status,'last_payment_status',o.last_payment_status,'billing_period',o.billing_period,
      'billing_months',o.billing_months,'paid_at',o.paid_at,'created_at',o.created_at,
      'order_expiry_time',o.order_expiry_time,
      'pricing',public.subscription_owner_pricing_breakdown(o.pricing_snapshot,o.amount_paise,o.amount_inr))
      FROM public.subscription_cashfree_orders o WHERE o.hostel_id=p_hostel_id ORDER BY o.created_at DESC LIMIT 1),
    'payment_history',(SELECT coalesce(jsonb_agg(row_value ORDER BY created_at DESC),'[]'::jsonb) FROM (
      SELECT jsonb_build_object('source','cashfree','id',o.id,'amount_inr',o.amount_inr,'status',o.status,
        'cashfree_order_id',o.cashfree_order_id,'billing_period',o.billing_period,'paid_at',o.paid_at,'created_at',o.created_at,
        'pricing',public.subscription_owner_pricing_breakdown(o.pricing_snapshot,o.amount_paise,o.amount_inr)) row_value,o.created_at
      FROM public.subscription_cashfree_orders o WHERE o.hostel_id=p_hostel_id) history)) INTO v_result
  FROM public.hostels h LEFT JOIN public.hostel_subscriptions s ON s.hostel_id=h.id WHERE h.id=p_hostel_id;
  RETURN v_result;
END;
$function$;
REVOKE ALL ON FUNCTION public.get_hostel_subscription(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_hostel_subscription(uuid) TO authenticated;

-- Migration-time arithmetic checks use the authoritative SQL calculation.
DO $test$
DECLARE v_base bigint; v_quote jsonb;
BEGIN
  FOREACH v_base IN ARRAY ARRAY[50000,100000,200000,300000,420000,500000,1000000] LOOP
    v_quote := public.subscription_payment_cost_quote(v_base);
    IF (v_quote->>'all_inclusive_subscription_amount_paise')::bigint <> round(v_base::numeric * 100000 / 97699)::bigint
       OR (v_quote->>'included_processing_cost_paise')::bigint
         <> (v_quote->>'all_inclusive_subscription_amount_paise')::bigint - v_base THEN
      RAISE EXCEPTION 'All-inclusive subscription price calculation failed for base paise %.', v_base;
    END IF;
  END LOOP;
  v_quote := public.subscription_payment_cost_quote(420000);
  IF (v_quote->>'all_inclusive_subscription_amount_paise')::bigint <> 429892
     OR (v_quote->>'included_processing_cost_paise')::bigint <> 9892
     OR (v_quote->>'estimated_cashfree_fee_paise')::bigint <> 8383
     OR (v_quote->>'estimated_cashfree_fee_gst_paise')::bigint <> 1509
     OR (v_quote->>'estimated_net_settlement_paise')::bigint <> 420000 THEN
    RAISE EXCEPTION '₹4,200 all-inclusive subscription price did not match expected paise.';
  END IF;
  -- Promotion eligibility is intentionally not an input to this function.
END;
$test$;

COMMIT;
