-- Allow a manually recorded lifetime payment when no subscription row exists.
-- The temporary trial window is immediately closed by the activation update
-- below, all within this transaction; no free trial is granted.
BEGIN;

CREATE OR REPLACE FUNCTION public.admin_record_hostel_lifetime_payment(
  p_hostel_id uuid,
  p_amount_paise bigint
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_hostel public.hostels%ROWTYPE;
  v_subscription public.hostel_subscriptions%ROWTYPE;
  v_started_at timestamptz := now();
  v_ends_at timestamptz;
  v_payment_id uuid;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'Admin access required.' USING ERRCODE = '42501';
  END IF;
  IF p_hostel_id IS NULL OR p_amount_paise IS NULL
     OR p_amount_paise NOT BETWEEN 1 AND 214748364700 THEN
    RAISE EXCEPTION 'A valid one-time payment amount is required.' USING ERRCODE = '22023';
  END IF;

  -- Match Cashfree order reservation's lock order. The admin action works for
  -- older hostels that have no subscription row, without requiring an agreement.
  SELECT * INTO v_hostel FROM public.hostels WHERE id = p_hostel_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Hostel not found.' USING ERRCODE = 'P0002'; END IF;

  INSERT INTO public.hostel_subscriptions(hostel_id, status, trial_started_at, trial_ends_at)
  VALUES (p_hostel_id, 'trialing', v_started_at - interval '1 microsecond', v_started_at)
  ON CONFLICT (hostel_id) DO NOTHING;

  SELECT * INTO v_subscription FROM public.hostel_subscriptions
    WHERE hostel_id = p_hostel_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Subscription could not be initialized.' USING ERRCODE = 'P0001'; END IF;

  IF EXISTS (SELECT 1 FROM public.subscription_cashfree_orders
      WHERE hostel_id = p_hostel_id AND status = 'pending') THEN
    RAISE EXCEPTION 'Resolve the pending Cashfree order before recording a lifetime payment.' USING ERRCODE = 'P0001';
  END IF;
  IF v_subscription.status = 'active' AND v_subscription.billing_period = 'lifetime'
     AND v_subscription.current_period_end > v_started_at THEN
    RAISE EXCEPTION 'This hostel already has an active lifetime subscription.' USING ERRCODE = 'P0001';
  END IF;

  v_ends_at := v_started_at + interval '10 years';
  INSERT INTO public.subscription_lifetime_payments(
    hostel_id, hostel_name_snapshot, subscription_id, admin_id,
    amount_paise, started_at, ends_at
  ) VALUES (
    p_hostel_id, v_hostel.name, v_subscription.id, auth.uid(),
    p_amount_paise, v_started_at, v_ends_at
  ) RETURNING id INTO v_payment_id;

  UPDATE public.hostel_subscriptions SET
    status = 'active',
    trial_ends_at = least(trial_ends_at, v_started_at),
    current_period_start = v_started_at,
    current_period_end = v_ends_at,
    billing_period = 'lifetime',
    billing_period_months = NULL,
    effective_amount_inr = p_amount_paise::numeric / 100,
    recurring_amount_inr = NULL,
    updated_at = v_started_at
  WHERE id = v_subscription.id;

  INSERT INTO public.subscription_admin_audit(admin_id, action, entity_type, entity_id, metadata)
  VALUES (auth.uid(), 'lifetime_payment_recorded', 'hostel_subscription', v_subscription.id,
    jsonb_build_object(
      'payment_id', v_payment_id,
      'amount_paise', p_amount_paise,
      'payment_type', 'manual_one_time_lifetime',
      'started_at', v_started_at,
      'ends_at', v_ends_at
    ));

  RETURN v_payment_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_record_hostel_lifetime_payment(uuid, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_record_hostel_lifetime_payment(uuid, bigint) TO authenticated;

COMMIT;
