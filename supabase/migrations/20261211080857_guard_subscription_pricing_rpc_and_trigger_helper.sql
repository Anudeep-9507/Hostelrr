CREATE OR REPLACE FUNCTION public.quote_hostel_subscription_price(p_hostel_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_quote jsonb;
  v_owner_quote jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.user_owns_hostel(p_hostel_id) THEN
    RAISE EXCEPTION 'Access denied.' USING ERRCODE = '42501';
  END IF;

  v_quote := public.quote_hostel_subscription_price_internal(p_hostel_id);
  v_owner_quote := public.subscription_owner_pricing_breakdown(
    v_quote->'snapshot',
    (v_quote->>'checkout_total_paise')::bigint,
    (v_quote->>'checkout_total_inr')::numeric
  );
  RETURN v_owner_quote || jsonb_build_object(
    'snapshot', v_owner_quote,
    'checkout_total_inr', v_quote->'checkout_total_inr'
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.reserve_subscription_cashfree_order_priced(
  p_hostel_id uuid,
  p_request_key uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_quote jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.user_owns_hostel(p_hostel_id) THEN
    RAISE EXCEPTION 'Access denied.' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.subscription_cashfree_orders
    WHERE hostel_id = p_hostel_id AND status = 'pending'
  ) THEN
    RETURN public.reserve_subscription_cashfree_order_priced_legacy(p_hostel_id, p_request_key);
  END IF;

  v_quote := public.quote_hostel_subscription_price_internal(p_hostel_id);
  IF coalesce(v_quote->>'payment_method', 'cashfree') <> 'cashfree' THEN
    RAISE EXCEPTION 'This agreement uses Manual UPI. Cashfree checkout is disabled.' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.subscription_manual_dues d
    WHERE d.hostel_id = p_hostel_id AND d.status <> 'paid'
  ) THEN
    RAISE EXCEPTION 'An outstanding Manual UPI balance must be settled before Cashfree checkout.' USING ERRCODE = 'P0001';
  END IF;

  RETURN public.reserve_subscription_cashfree_order_priced_legacy(p_hostel_id, p_request_key);
END;
$function$;

REVOKE ALL ON FUNCTION public.seed_new_hostel_expense_categories() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.seed_new_hostel_expense_categories() FROM anon;
REVOKE ALL ON FUNCTION public.seed_new_hostel_expense_categories() FROM authenticated;
