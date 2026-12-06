-- Include manually recorded lifetime payments in the owner subscription history.
-- Lifetime payments remain separate from Cashfree orders and their fee reporting.
BEGIN;

CREATE OR REPLACE FUNCTION public.get_hostel_subscription(p_hostel_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_result jsonb;
  v_agreement public.hostel_subscription_agreements%ROWTYPE;
BEGIN
  IF NOT public.user_owns_hostel(p_hostel_id) THEN
    RAISE EXCEPTION 'Access denied.' USING ERRCODE='42501';
  END IF;

  SELECT * INTO v_agreement
  FROM public.hostel_subscription_agreements
  WHERE hostel_id=p_hostel_id;

  SELECT jsonb_build_object(
    'subscription',to_jsonb(s),
    'writable',coalesce(public.hostel_subscription_can_write(p_hostel_id),false),
    'bed_count',(SELECT count(*) FROM public.beds WHERE hostel_id=p_hostel_id),
    'agreement',to_jsonb(v_agreement),
    'latest_payment',(
      SELECT row_value
      FROM (
        SELECT jsonb_build_object(
          'source','cashfree','id',o.id,'cashfree_order_id',o.cashfree_order_id,
          'amount_inr',o.amount_inr,'amount_paise',coalesce(o.amount_paise,round(o.amount_inr*100)::bigint),
          'currency',o.currency,'status',o.status,'last_payment_status',o.last_payment_status,
          'billing_period',o.billing_period,'billing_months',o.billing_months,
          'paid_at',o.paid_at,'created_at',o.created_at,'order_expiry_time',o.order_expiry_time,
          'pricing',public.subscription_owner_pricing_breakdown(o.pricing_snapshot,o.amount_paise,o.amount_inr)
        ) AS row_value, o.created_at AS occurred_at
        FROM public.subscription_cashfree_orders o
        WHERE o.hostel_id=p_hostel_id
        UNION ALL
        SELECT jsonb_build_object(
          'source','lifetime','id',lp.id,'amount_inr',lp.amount_paise::numeric/100,
          'amount_paise',lp.amount_paise,'currency','INR','status','paid',
          'billing_period','lifetime','paid_at',lp.started_at,'created_at',lp.created_at,
          'valid_until',lp.ends_at
        ), lp.created_at
        FROM public.subscription_lifetime_payments lp
        WHERE lp.hostel_id=p_hostel_id
      ) latest_rows
      ORDER BY occurred_at DESC
      LIMIT 1
    ),
    'payment_history',(
      SELECT coalesce(jsonb_agg(row_value ORDER BY occurred_at DESC),'[]'::jsonb)
      FROM (
        SELECT jsonb_build_object(
          'source','cashfree','id',o.id,'amount_inr',o.amount_inr,'status',o.status,
          'cashfree_order_id',o.cashfree_order_id,'billing_period',o.billing_period,
          'paid_at',o.paid_at,'created_at',o.created_at,
          'pricing',public.subscription_owner_pricing_breakdown(o.pricing_snapshot,o.amount_paise,o.amount_inr)
        ) AS row_value, o.created_at AS occurred_at
        FROM public.subscription_cashfree_orders o
        WHERE o.hostel_id=p_hostel_id
        UNION ALL
        SELECT jsonb_build_object(
          'source','lifetime','id',lp.id,'amount_inr',lp.amount_paise::numeric/100,
          'amount_paise',lp.amount_paise,'status','paid','billing_period','lifetime',
          'paid_at',lp.started_at,'created_at',lp.created_at,'valid_until',lp.ends_at
        ), lp.created_at
        FROM public.subscription_lifetime_payments lp
        WHERE lp.hostel_id=p_hostel_id
      ) history
    )
  ) INTO v_result
  FROM public.hostels h
  LEFT JOIN public.hostel_subscriptions s ON s.hostel_id=h.id
  WHERE h.id=p_hostel_id;

  RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.get_hostel_subscription(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_hostel_subscription(uuid) TO authenticated;

COMMIT;
