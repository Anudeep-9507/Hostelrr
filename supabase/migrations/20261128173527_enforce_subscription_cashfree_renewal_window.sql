-- Renewal eligibility uses calendar dates in the same timezone as owner reminders.
CREATE OR REPLACE FUNCTION public.subscription_cashfree_renewal_window_open(
  p_status text,
  p_period_end timestamptz,
  p_now timestamptz
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, pg_temp
AS $function$
  SELECT CASE WHEN p_status = 'active' THEN
    p_period_end IS NOT NULL
      AND ((p_period_end AT TIME ZONE 'Asia/Kolkata')::date
           - (p_now AT TIME ZONE 'Asia/Kolkata')::date) <= 3
    ELSE true
  END;
$function$;
REVOKE ALL ON FUNCTION public.subscription_cashfree_renewal_window_open(text,timestamptz,timestamptz)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.reserve_subscription_cashfree_order_priced(
  p_hostel_id uuid, p_plan_id uuid, p_request_key uuid
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_hostel public.hostels%ROWTYPE;
  v_subscription public.hostel_subscriptions%ROWTYPE;
  v_plan public.subscription_plans%ROWTYPE;
  v_order public.subscription_cashfree_orders%ROWTYPE;
  v_quote jsonb;
  v_renewal_window_open boolean;
BEGIN
  IF auth.uid() IS NULL OR NOT public.user_owns_hostel(p_hostel_id) THEN
    RAISE EXCEPTION 'Access denied.' USING ERRCODE = '42501';
  END IF;
  IF p_request_key IS NULL THEN RAISE EXCEPTION 'A request key is required.' USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_hostel FROM public.hostels WHERE id=p_hostel_id;
  SELECT * INTO v_subscription FROM public.hostel_subscriptions WHERE hostel_id=p_hostel_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Subscription not initialized.'; END IF;

  v_renewal_window_open := public.subscription_cashfree_renewal_window_open(
    v_subscription.status, v_subscription.current_period_end, now()
  );

  SELECT * INTO v_order FROM public.subscription_cashfree_orders
    WHERE hostel_id=p_hostel_id AND request_key=p_request_key;
  IF FOUND THEN
    IF v_order.plan_id IS DISTINCT FROM p_plan_id THEN
      RAISE EXCEPTION 'This request key was already used for a different subscription plan.' USING ERRCODE='22023';
    END IF;
    IF v_order.status='pending' AND NOT v_renewal_window_open THEN
      RAISE EXCEPTION 'Subscription renewal is not available yet. Renewal opens during the final 3 Asia/Kolkata calendar days.'
        USING ERRCODE='P3R01';
    END IF;
    RETURN v_order.id;
  END IF;

  IF NOT v_renewal_window_open THEN
    RAISE EXCEPTION 'Subscription renewal is not available yet. Renewal opens during the final 3 Asia/Kolkata calendar days.'
      USING ERRCODE='P3R01';
  END IF;

  SELECT * INTO v_order FROM public.subscription_cashfree_orders
    WHERE hostel_id=p_hostel_id AND status='pending' ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    IF v_order.plan_id=p_plan_id THEN
      RETURN v_order.id;
    END IF;
    RAISE EXCEPTION 'A subscription payment is already pending. Resume it or wait until it expires before choosing another option.' USING ERRCODE='55P03';
  END IF;

  SELECT * INTO v_plan FROM public.subscription_plans WHERE id=p_plan_id AND active AND archived_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'No active subscription price is configured for this property and bed count.' USING ERRCODE='P0001'; END IF;
  v_quote := public.quote_hostel_subscription_price(p_hostel_id,p_plan_id);
  INSERT INTO public.subscription_cashfree_orders(
    hostel_id,subscription_id,plan_id,owner_id,hostel_name_snapshot,plan_name_snapshot,
    request_key,cashfree_order_id,amount_inr,currency,billing_days,billing_period,billing_months,
    discount_amount_inr,pricing_snapshot
  ) VALUES (
    p_hostel_id,v_subscription.id,p_plan_id,auth.uid(),v_hostel.name,v_plan.name,p_request_key,
    'hrsub_'||replace(gen_random_uuid()::text,'-',''),(v_quote->>'total_inr')::integer,'INR',
    (v_quote->>'billing_months')::integer*30,(v_quote->>'billing_period'),(v_quote->>'billing_months')::integer,
    (v_quote->>'discount_amount_inr')::integer,v_quote->'snapshot'
  ) RETURNING * INTO v_order;
  RETURN v_order.id;
END;
$function$;
REVOKE ALL ON FUNCTION public.reserve_subscription_cashfree_order_priced(uuid,uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reserve_subscription_cashfree_order_priced(uuid,uuid,uuid) TO authenticated;
