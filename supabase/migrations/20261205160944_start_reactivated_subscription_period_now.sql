-- A successful new payment after cancellation starts access immediately.
-- Preserve future paid time only when renewing an active subscription.
BEGIN;

CREATE OR REPLACE FUNCTION public.confirm_subscription_cashfree_payment(
  p_payment_id uuid,
  p_cashfree_order_id text,
  p_cf_payment_id text,
  p_order_amount numeric,
  p_order_currency text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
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
  v_start := CASE
    WHEN v_subscription.status='active' AND v_subscription.current_period_end>now()
      THEN greatest(now(),v_subscription.current_period_end)
    ELSE now()
  END;
  v_end := CASE WHEN v_months BETWEEN 1 AND 12
    THEN v_start+make_interval(months=>v_months)
    ELSE v_start+make_interval(days=>v_order.billing_days)
  END;
  v_subscription_paise := coalesce((v_order.pricing_snapshot->>'all_inclusive_subscription_amount_paise')::numeric,v_amount_paise);
  v_recurring_paise := coalesce((v_order.pricing_snapshot->>'recurring_all_inclusive_subscription_amount_paise')::numeric,
    (v_order.pricing_snapshot->>'recurring_amount_paise')::numeric,
    (v_order.pricing_snapshot->>'recurring_amount_inr')::numeric*100,v_subscription_paise);
  UPDATE public.hostel_subscriptions SET
    status='active',
    trial_ends_at=CASE WHEN trial_ends_at>now() THEN now() ELSE trial_ends_at END,
    current_period_start=CASE WHEN v_subscription.status='active' AND v_subscription.current_period_end>now()
      THEN v_subscription.current_period_start ELSE v_start END,
    current_period_end=v_end,
    billing_period=v_order.billing_period,
    billing_period_months=v_months,
    effective_amount_inr=v_subscription_paise/100,
    recurring_amount_inr=v_recurring_paise/100,
    cancelled_at=NULL,
    suspended_at=NULL,
    updated_at=now()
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

COMMIT;
