BEGIN;

-- Expand phase: add agreement-only RPC overloads while retaining every legacy object.
-- Old app and function versions remain compatible until the new frontend is deployed.

-- Agreement-only quote. Bed rows are authoritative and checked under the same
-- hostel-row lock used by agreement saves and inventory mutation triggers.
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
  v_subtotal numeric;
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
  SELECT coalesce(sum((charge->>'amount_paise')::numeric),0) INTO v_charges
    FROM jsonb_array_elements(v_revision.additional_charges) charges(charge);
  v_subtotal := v_base + v_charges;
  IF v_subtotal NOT BETWEEN 1 AND 214748364700 THEN RAISE EXCEPTION 'Agreement total exceeds supported payment bounds.' USING ERRCODE = '22023'; END IF;
  IF v_revision.discount_enabled AND (v_revision.discount_all_time OR (v_revision.discount_starts_at <= now() AND now() < v_revision.discount_ends_at)) THEN
    IF v_revision.discount_type = 'percentage' THEN v_discount := round(v_subtotal * v_revision.discount_percentage / 100);
    ELSE v_discount := v_revision.discount_amount_paise; END IF;
    v_discount := least(v_discount, v_subtotal - 1);
    IF v_revision.discount_all_time THEN v_recurring_discount := v_discount; END IF;
  END IF;
  v_total := v_subtotal - v_discount;
  v_recurring := v_subtotal - v_recurring_discount;
  v_months := public.subscription_period_months(v_revision.billing_period);
  v_snapshot := jsonb_build_object(
    'agreement_revision_id',v_revision.id,'configured_beds',v_beds,'billing_period',v_revision.billing_period,
    'billing_months',v_months,'trial_days',v_revision.trial_days,'price_per_bed_paise',v_revision.price_per_bed_paise,
    'base_amount_paise',v_base,'additional_charges',v_revision.additional_charges,'additional_charges_paise',v_charges,
    'subtotal_paise',v_subtotal,'discount_enabled',v_revision.discount_enabled,'discount_type',v_revision.discount_type,
    'discount_percentage',v_revision.discount_percentage,'discount_amount_paise',v_discount,'total_paise',v_total,
    'recurring_amount_paise',v_recurring,'base_amount_inr',v_base/100,'subtotal_inr',v_subtotal/100,
    'total_inr',v_total/100,'recurring_amount_inr',v_recurring/100);
  RETURN v_snapshot || jsonb_build_object('snapshot',v_snapshot);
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
  SELECT * INTO v_order FROM public.subscription_cashfree_orders WHERE hostel_id=p_hostel_id AND request_key=p_request_key;
  IF FOUND THEN RETURN v_order.id; END IF;
  SELECT * INTO v_order FROM public.subscription_cashfree_orders WHERE hostel_id=p_hostel_id AND status='pending'
    ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  IF FOUND THEN RETURN v_order.id; END IF;
  IF NOT public.subscription_cashfree_renewal_window_open(v_subscription.status,v_subscription.current_period_end,now()) THEN
    RAISE EXCEPTION 'Subscription renewal is not available yet. Renewal opens during the final 3 Asia/Kolkata calendar days.' USING ERRCODE = 'P3R01';
  END IF;
  v_quote := public.quote_hostel_subscription_price(p_hostel_id);
  v_amount_paise := (v_quote->>'total_paise')::bigint;
  v_discount_paise := coalesce((v_quote->>'discount_amount_paise')::bigint,0);
  v_months := (v_quote->>'billing_months')::integer;
  IF v_amount_paise < 1 OR v_amount_paise > 214748364700 OR v_months NOT BETWEEN 1 AND 12 THEN
    RAISE EXCEPTION 'The subscription quote is outside supported payment bounds.' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.subscription_cashfree_orders(hostel_id,subscription_id,agreement_revision_id,owner_id,
    hostel_name_snapshot,plan_name_snapshot,request_key,cashfree_order_id,amount_inr,amount_paise,currency,
    billing_days,billing_period,billing_months,discount_amount_inr,discount_amount_paise,pricing_snapshot)
  VALUES(p_hostel_id,v_subscription.id,(v_quote->>'agreement_revision_id')::uuid,auth.uid(),v_hostel.name,
    'Hostel subscription agreement',
    p_request_key,'hrsub_'||replace(gen_random_uuid()::text,'-',''),
    v_amount_paise::numeric/100,v_amount_paise,'INR',v_months*30,v_quote->>'billing_period',v_months,
    v_discount_paise::numeric/100,v_discount_paise,v_quote->'snapshot') RETURNING id INTO v_order.id;
  RETURN v_order.id;
END;
$function$;
REVOKE ALL ON FUNCTION public.reserve_subscription_cashfree_order_priced(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reserve_subscription_cashfree_order_priced(uuid, uuid) TO authenticated;

COMMIT;
