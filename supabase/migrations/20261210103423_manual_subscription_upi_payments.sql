-- Agreement-selected Cashfree or Manual UPI subscription billing.
-- Manual UPI cycles track one obligation and any number of verified instalments.
BEGIN;

CREATE TABLE public.hostel_subscription_agreement_payment_methods (
  revision_id uuid PRIMARY KEY REFERENCES public.hostel_subscription_agreement_revisions(id) ON DELETE CASCADE,
  payment_method text NOT NULL CHECK (payment_method IN ('cashfree','manual_upi')),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.hostel_subscription_agreement_payment_methods ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hostel_subscription_agreement_payment_methods FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.hostel_subscription_agreement_payment_methods TO service_role;
CREATE POLICY subscription_agreement_payment_methods_service_role
  ON public.hostel_subscription_agreement_payment_methods FOR ALL TO service_role
  USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION public.hostel_subscription_agreement_payment_method(p_revision_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT coalesce((SELECT payment_method FROM public.hostel_subscription_agreement_payment_methods
    WHERE revision_id = p_revision_id), 'cashfree');
$$;
REVOKE ALL ON FUNCTION public.hostel_subscription_agreement_payment_method(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hostel_subscription_agreement_payment_method(uuid) TO service_role;

ALTER FUNCTION public.admin_save_hostel_subscription_agreement(uuid,jsonb)
  RENAME TO admin_save_hostel_subscription_agreement_legacy;


CREATE OR REPLACE FUNCTION public.admin_save_hostel_subscription_agreement(p_hostel_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE v_result jsonb; v_method text; v_revision_id uuid;
BEGIN
  v_method := coalesce(nullif(p_payload->>'payment_method',''),'cashfree');
  IF v_method NOT IN ('cashfree','manual_upi') THEN
    RAISE EXCEPTION 'Choose Cashfree or Manual UPI.' USING ERRCODE='22023';
  END IF;
  v_result := public.admin_save_hostel_subscription_agreement_legacy(p_hostel_id,p_payload);
  v_revision_id := (v_result->>'revision_id')::uuid;
  INSERT INTO public.hostel_subscription_agreement_payment_methods(revision_id,payment_method)
  VALUES(v_revision_id,v_method)
  ON CONFLICT(revision_id) DO UPDATE SET payment_method=EXCLUDED.payment_method;
  IF v_method='manual_upi' THEN
    PERFORM public.quote_hostel_subscription_price_internal(p_hostel_id);
  END IF;
  RETURN v_result || jsonb_build_object('payment_method',v_method);
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_save_hostel_subscription_agreement_legacy(uuid,jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.admin_save_hostel_subscription_agreement(uuid,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_save_hostel_subscription_agreement(uuid,jsonb) TO authenticated;

CREATE TABLE public.subscription_manual_dues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hostel_id uuid NOT NULL REFERENCES public.hostels(id) ON DELETE RESTRICT,
  subscription_id uuid NOT NULL REFERENCES public.hostel_subscriptions(id) ON DELETE RESTRICT,
  agreement_revision_id uuid NOT NULL REFERENCES public.hostel_subscription_agreement_revisions(id) ON DELETE RESTRICT,
  period_start timestamptz NOT NULL,
  period_end timestamptz NOT NULL,
  billing_period text NOT NULL CHECK (billing_period IN ('monthly','quarterly','half_yearly','yearly')),
  billing_months integer NOT NULL CHECK (billing_months IN (1,3,6,12)),
  amount_due_paise bigint NOT NULL CHECK (amount_due_paise BETWEEN 1 AND 214748364700),
  amount_received_paise bigint NOT NULL DEFAULT 0 CHECK (amount_received_paise BETWEEN 0 AND amount_due_paise),
  pricing_snapshot jsonb NOT NULL,
  status text GENERATED ALWAYS AS (
    CASE WHEN amount_received_paise=0 THEN 'unpaid'
      WHEN amount_received_paise<amount_due_paise THEN 'partially_paid' ELSE 'paid' END
  ) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(subscription_id,period_start),
  CHECK(period_end>period_start)
);
CREATE INDEX subscription_manual_dues_hostel_status_idx
  ON public.subscription_manual_dues(hostel_id,status,period_start DESC);
ALTER TABLE public.subscription_manual_dues ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.subscription_manual_dues FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.subscription_manual_dues TO service_role;
CREATE POLICY subscription_manual_dues_service_role
  ON public.subscription_manual_dues FOR ALL TO service_role
  USING(true) WITH CHECK(true);

CREATE TABLE public.subscription_manual_payment_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  due_id uuid NOT NULL REFERENCES public.subscription_manual_dues(id) ON DELETE RESTRICT,
  admin_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  amount_paise bigint NOT NULL CHECK(amount_paise BETWEEN 1 AND 214748364700),
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX subscription_manual_payment_transactions_due_idx
  ON public.subscription_manual_payment_transactions(due_id,created_at DESC);
ALTER TABLE public.subscription_manual_payment_transactions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.subscription_manual_payment_transactions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.subscription_manual_payment_transactions TO service_role;
CREATE POLICY subscription_manual_payment_transactions_service_role
  ON public.subscription_manual_payment_transactions FOR ALL TO service_role
  USING(true) WITH CHECK(true);

ALTER FUNCTION public.quote_hostel_subscription_price_internal(uuid)
  RENAME TO quote_hostel_subscription_price_internal_cashfree;
CREATE OR REPLACE FUNCTION public.quote_hostel_subscription_price_internal_cashfree(p_hostel_id uuid)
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
  IF auth.uid() IS NULL OR (NOT public.user_owns_hostel(p_hostel_id) AND NOT public.is_platform_admin()) THEN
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

CREATE OR REPLACE FUNCTION public.quote_hostel_subscription_price_internal(p_hostel_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_quote jsonb;
  v_snapshot jsonb;
  v_method text;
  v_total bigint;
  v_subscription public.hostel_subscriptions%ROWTYPE;
  v_start timestamptz;
  v_end timestamptz;
  v_months integer;
  v_due_id uuid;
BEGIN
  v_quote := public.quote_hostel_subscription_price_internal_cashfree(p_hostel_id);
  v_method := public.hostel_subscription_agreement_payment_method(
    nullif(v_quote->>'agreement_revision_id','')::uuid);
  v_snapshot := coalesce(v_quote->'snapshot','{}'::jsonb) || jsonb_build_object('payment_method',v_method);
  IF v_method='manual_upi' THEN
    v_total := (v_quote->>'total_paise')::bigint;
    v_months := (v_quote->>'billing_months')::integer;
    v_snapshot := v_snapshot || jsonb_build_object(
      'payment_processing_charge_paise',0,'included_processing_cost_paise',0,
      'checkout_total_paise',v_total,'all_inclusive_subscription_amount_paise',v_total,
      'estimated_cashfree_fee_paise',0,'estimated_cashfree_fee_gst_paise',0,
      'estimated_net_settlement_paise',v_total);
    SELECT * INTO v_subscription FROM public.hostel_subscriptions WHERE hostel_id=p_hostel_id FOR UPDATE;
    v_start := CASE
      WHEN v_subscription.status IN ('active','suspended') AND v_subscription.current_period_end>now()
        THEN v_subscription.current_period_end
      WHEN v_subscription.status='trialing' AND v_subscription.trial_ends_at>now()
        THEN v_subscription.trial_ends_at
      ELSE now() END;
    v_end := v_start + make_interval(months=>v_months);
    IF NOT EXISTS (SELECT 1 FROM public.subscription_manual_dues d
      WHERE d.subscription_id=v_subscription.id AND d.status<>'paid')
      AND NOT EXISTS (SELECT 1 FROM public.subscription_cashfree_orders o
        WHERE o.hostel_id=p_hostel_id AND o.status='pending')
      AND (v_subscription.status NOT IN ('active','suspended','trialing')
        OR coalesce(v_subscription.current_period_end,v_subscription.trial_ends_at)<=now()
        OR public.subscription_cashfree_renewal_window_open(
          v_subscription.status,coalesce(v_subscription.current_period_end,v_subscription.trial_ends_at),now())) THEN
      INSERT INTO public.subscription_manual_dues(
        hostel_id,subscription_id,agreement_revision_id,period_start,period_end,
        billing_period,billing_months,amount_due_paise,pricing_snapshot)
      VALUES(p_hostel_id,v_subscription.id,nullif(v_quote->>'agreement_revision_id','')::uuid,
        v_start,v_end,v_quote->>'billing_period',v_months,v_total,v_snapshot)
      ON CONFLICT(subscription_id,period_start) DO NOTHING
      RETURNING id INTO v_due_id;
    END IF;

    -- Extend access for the agreed manual cycle independently of payment collection.
    IF v_due_id IS NOT NULL AND v_subscription.status IN ('active','suspended')
       AND v_subscription.current_period_end>now() THEN
      UPDATE public.hostel_subscriptions SET current_period_end=v_end,
        billing_period=v_quote->>'billing_period',billing_period_months=v_months,
        effective_amount_inr=v_total/100,recurring_amount_inr=
          coalesce((v_quote->>'recurring_amount_paise')::numeric,v_total)/100,
        updated_at=now() WHERE id=v_subscription.id;
    ELSIF v_due_id IS NOT NULL AND v_subscription.status='trialing'
       AND v_subscription.trial_ends_at>now() THEN
      UPDATE public.hostel_subscriptions SET status='active',current_period_start=v_start,
        current_period_end=v_end,billing_period=v_quote->>'billing_period',
        billing_period_months=v_months,effective_amount_inr=v_total/100,
        recurring_amount_inr=coalesce((v_quote->>'recurring_amount_paise')::numeric,v_total)/100,
        updated_at=now() WHERE id=v_subscription.id;
    ELSIF v_subscription.status NOT IN ('active','suspended','trialing')
       OR (v_subscription.current_period_end IS NOT NULL AND v_subscription.current_period_end<=now())
       OR (v_subscription.status='trialing' AND v_subscription.trial_ends_at<=now()) THEN
      UPDATE public.hostel_subscriptions SET status='active',current_period_start=now(),
        current_period_end=v_end,billing_period=v_quote->>'billing_period',
        billing_period_months=v_months,effective_amount_inr=v_total/100,
        recurring_amount_inr=coalesce((v_quote->>'recurring_amount_paise')::numeric,v_total)/100,
        updated_at=now() WHERE id=v_subscription.id;
    END IF;
    RETURN v_quote || jsonb_build_object(
      'payment_method','manual_upi','payment_processing_charge_paise',0,
      'included_processing_cost_paise',0,'checkout_total_paise',v_total,
      'checkout_total_inr',v_total::numeric/100,
      'estimated_cashfree_fee_paise',0,'estimated_cashfree_fee_gst_paise',0,
      'estimated_net_settlement_paise',v_total,'snapshot',v_snapshot);
  END IF;
  RETURN v_quote || jsonb_build_object('payment_method','cashfree','snapshot',v_snapshot);
END;
$function$;
REVOKE ALL ON FUNCTION public.quote_hostel_subscription_price_internal_cashfree(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.quote_hostel_subscription_price_internal(uuid) FROM PUBLIC, anon, authenticated, service_role;

ALTER FUNCTION public.subscription_owner_pricing_breakdown(jsonb,bigint,numeric)
  RENAME TO subscription_owner_pricing_breakdown_legacy;
CREATE OR REPLACE FUNCTION public.subscription_owner_pricing_breakdown(
  p_pricing_snapshot jsonb,p_order_amount_paise bigint,p_order_amount_inr numeric)
RETURNS jsonb LANGUAGE sql IMMUTABLE
SET search_path = pg_catalog
AS $$
  SELECT public.subscription_owner_pricing_breakdown_legacy(
    p_pricing_snapshot,p_order_amount_paise,p_order_amount_inr)
    || jsonb_build_object('payment_method',coalesce(p_pricing_snapshot->>'payment_method','cashfree'));
$$;
REVOKE ALL ON FUNCTION public.subscription_owner_pricing_breakdown_legacy(jsonb,bigint,numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.subscription_owner_pricing_breakdown(jsonb,bigint,numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.subscription_owner_pricing_breakdown(jsonb,bigint,numeric) TO service_role;

ALTER FUNCTION public.reserve_subscription_cashfree_order_priced(uuid,uuid)
  RENAME TO reserve_subscription_cashfree_order_priced_legacy;
CREATE OR REPLACE FUNCTION public.reserve_subscription_cashfree_order_priced(p_hostel_id uuid,p_request_key uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE v_quote jsonb;
BEGIN
  IF EXISTS (SELECT 1 FROM public.subscription_cashfree_orders
    WHERE hostel_id=p_hostel_id AND status='pending') THEN
    RETURN public.reserve_subscription_cashfree_order_priced_legacy(p_hostel_id,p_request_key);
  END IF;
  v_quote := public.quote_hostel_subscription_price_internal(p_hostel_id);
  IF coalesce(v_quote->>'payment_method','cashfree') <> 'cashfree' THEN
    RAISE EXCEPTION 'This agreement uses Manual UPI. Cashfree checkout is disabled.' USING ERRCODE='P0001';
  END IF;
  IF EXISTS (SELECT 1 FROM public.subscription_manual_dues d
    WHERE d.hostel_id=p_hostel_id AND d.status<>'paid') THEN
    RAISE EXCEPTION 'An outstanding Manual UPI balance must be settled before Cashfree checkout.' USING ERRCODE='P0001';
  END IF;
  RETURN public.reserve_subscription_cashfree_order_priced_legacy(p_hostel_id,p_request_key);
END;
$function$;
REVOKE ALL ON FUNCTION public.reserve_subscription_cashfree_order_priced_legacy(uuid,uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.reserve_subscription_cashfree_order_priced(uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reserve_subscription_cashfree_order_priced(uuid,uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_record_hostel_manual_subscription_payment(
  p_due_id uuid,p_amount_paise bigint,p_note text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path=public,pg_temp
AS $function$
DECLARE v_due public.subscription_manual_dues%ROWTYPE; v_payment_id uuid;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'Admin access required.' USING ERRCODE='42501';
  END IF;
  IF p_amount_paise IS NULL OR p_amount_paise<1 OR p_amount_paise>214748364700 THEN
    RAISE EXCEPTION 'Enter a valid positive payment amount.' USING ERRCODE='22023';
  END IF;
  SELECT * INTO v_due FROM public.subscription_manual_dues WHERE id=p_due_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Manual UPI due not found.' USING ERRCODE='P0002'; END IF;
  IF p_amount_paise > v_due.amount_due_paise-v_due.amount_received_paise THEN
    RAISE EXCEPTION 'Payment exceeds the remaining balance.' USING ERRCODE='22023';
  END IF;
  INSERT INTO public.subscription_manual_payment_transactions(due_id,admin_id,amount_paise,note)
  VALUES(p_due_id,auth.uid(),p_amount_paise,nullif(trim(p_note),'')) RETURNING id INTO v_payment_id;
  UPDATE public.subscription_manual_dues
    SET amount_received_paise=amount_received_paise+p_amount_paise
    WHERE id=p_due_id;
  INSERT INTO public.subscription_admin_audit(admin_id,action,entity_type,entity_id,metadata)
  VALUES(auth.uid(),'manual_subscription_instalment_recorded','hostel_subscription',
    v_due.subscription_id,jsonb_build_object('due_id',p_due_id,'payment_id',v_payment_id,
      'amount_paise',p_amount_paise,'period_start',v_due.period_start,
      'period_end',v_due.period_end));
  RETURN v_payment_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_record_hostel_manual_subscription_payment(uuid,bigint,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.admin_record_hostel_manual_subscription_payment(uuid,bigint,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_hostel_manual_subscription_due(p_hostel_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=public,pg_temp
AS $function$
DECLARE v_due jsonb;
BEGIN
  IF NOT public.user_owns_hostel(p_hostel_id) THEN
    RAISE EXCEPTION 'Access denied.' USING ERRCODE='42501';
  END IF;
  SELECT to_jsonb(d) || jsonb_build_object('payments',coalesce((
    SELECT jsonb_agg(to_jsonb(p) ORDER BY p.created_at DESC)
    FROM public.subscription_manual_payment_transactions p WHERE p.due_id=d.id),'[]'::jsonb))
  INTO v_due
  FROM public.subscription_manual_dues d
  WHERE d.hostel_id=p_hostel_id
  ORDER BY d.period_start DESC LIMIT 1;
  RETURN coalesce(v_due,'null'::jsonb);
END;
$function$;
REVOKE ALL ON FUNCTION public.get_hostel_manual_subscription_due(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_hostel_manual_subscription_due(uuid) TO authenticated;

COMMIT;
