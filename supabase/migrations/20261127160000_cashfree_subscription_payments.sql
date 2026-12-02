-- Cashfree one-time PG orders for Hostelrr subscriptions.
-- This is additive: subscription plans, subscriptions, trials, entitlements,
-- audit history, and manual UPI submission history are preserved.

CREATE TABLE public.subscription_cashfree_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hostel_id uuid REFERENCES public.hostels(id) ON DELETE SET NULL,
  subscription_id uuid REFERENCES public.hostel_subscriptions(id) ON DELETE SET NULL,
  plan_id uuid NOT NULL REFERENCES public.subscription_plans(id) ON DELETE RESTRICT,
  owner_id uuid NOT NULL,
  hostel_name_snapshot text NOT NULL,
  plan_name_snapshot text NOT NULL,
  request_key uuid NOT NULL,
  cashfree_order_id text NOT NULL UNIQUE,
  cashfree_cf_order_id text,
  payment_session_id text,
  amount_inr integer NOT NULL CHECK (amount_inr > 0),
  currency text NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  billing_days integer NOT NULL CHECK (billing_days BETWEEN 1 AND 366),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'expired', 'cancelled')),
  last_payment_status text CHECK (last_payment_status IS NULL OR last_payment_status IN ('SUCCESS', 'FAILED', 'PENDING', 'USER_DROPPED', 'CANCELLED', 'VOID', 'NOT_ATTEMPTED')),
  cf_payment_id text UNIQUE,
  order_expiry_time timestamptz,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (hostel_id, request_key)
);

CREATE INDEX subscription_cashfree_orders_hostel_created_idx
  ON public.subscription_cashfree_orders(hostel_id, created_at DESC);
CREATE INDEX subscription_cashfree_orders_status_created_idx
  ON public.subscription_cashfree_orders(status, created_at DESC);
CREATE UNIQUE INDEX subscription_cashfree_one_pending_per_hostel_idx
  ON public.subscription_cashfree_orders(hostel_id) WHERE status = 'pending' AND hostel_id IS NOT NULL;

ALTER TABLE public.subscription_cashfree_orders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.subscription_cashfree_orders FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.subscription_cashfree_orders TO service_role;
CREATE POLICY subscription_cashfree_orders_service_role_all
  ON public.subscription_cashfree_orders
  FOR ALL TO service_role
  USING (true)
  WITH CHECK (true);

-- Reserves the order against the authenticated owner's current, server-selected
-- bed tier. Repeated or concurrent calls return only its internal record ID.
CREATE OR REPLACE FUNCTION public.reserve_subscription_cashfree_order(
  p_hostel_id uuid,
  p_request_key uuid
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_hostel public.hostels%ROWTYPE;
  v_subscription public.hostel_subscriptions%ROWTYPE;
  v_plan public.subscription_plans%ROWTYPE;
  v_order public.subscription_cashfree_orders%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.user_owns_hostel(p_hostel_id) THEN
    RAISE EXCEPTION 'Access denied.' USING ERRCODE = '42501';
  END IF;
  IF p_request_key IS NULL THEN
    RAISE EXCEPTION 'A request key is required.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_hostel FROM public.hostels WHERE id = p_hostel_id;
  SELECT * INTO v_subscription FROM public.hostel_subscriptions
    WHERE hostel_id = p_hostel_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Subscription not initialized.'; END IF;

  SELECT * INTO v_order FROM public.subscription_cashfree_orders
    WHERE hostel_id = p_hostel_id AND request_key = p_request_key;
  IF FOUND THEN RETURN v_order.id; END IF;

  SELECT * INTO v_order FROM public.subscription_cashfree_orders
    WHERE hostel_id = p_hostel_id AND status = 'pending'
    ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  IF FOUND THEN RETURN v_order.id; END IF;

  SELECT * INTO v_plan FROM public.subscription_plans p
    WHERE p.active AND v_hostel.total_beds >= p.min_beds
      AND (p.max_beds IS NULL OR v_hostel.total_beds <= p.max_beds)
    ORDER BY p.min_beds DESC LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No active subscription price is configured for % beds.', v_hostel.total_beds
      USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.subscription_cashfree_orders(
    hostel_id, subscription_id, plan_id, owner_id, hostel_name_snapshot,
    plan_name_snapshot, request_key, cashfree_order_id, amount_inr, billing_days
  ) VALUES (
    p_hostel_id, v_subscription.id, v_plan.id, auth.uid(), v_hostel.name,
    v_plan.name, p_request_key,
    'hrsub_' || replace(gen_random_uuid()::text, '-', ''),
    v_plan.amount_inr, v_plan.billing_days
  ) RETURNING * INTO v_order;
  RETURN v_order.id;
END;
$function$;
REVOKE ALL ON FUNCTION public.reserve_subscription_cashfree_order(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reserve_subscription_cashfree_order(uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.save_subscription_cashfree_order_session(
  p_payment_id uuid,
  p_payment_session_id text,
  p_cashfree_cf_order_id text,
  p_order_expiry_time timestamptz
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
  IF length(trim(coalesce(p_payment_session_id, ''))) < 10
     OR length(trim(coalesce(p_cashfree_cf_order_id, ''))) < 1 THEN
    RAISE EXCEPTION 'Invalid Cashfree order response.' USING ERRCODE = '22023';
  END IF;
  UPDATE public.subscription_cashfree_orders SET
    payment_session_id = p_payment_session_id,
    cashfree_cf_order_id = p_cashfree_cf_order_id,
    order_expiry_time = p_order_expiry_time,
    updated_at = now()
  WHERE id = p_payment_id AND status = 'pending'
    AND (cashfree_cf_order_id IS NULL OR cashfree_cf_order_id = p_cashfree_cf_order_id);
  IF NOT FOUND THEN RAISE EXCEPTION 'Pending Cashfree order not found.'; END IF;
END;
$function$;
REVOKE ALL ON FUNCTION public.save_subscription_cashfree_order_session(uuid, text, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_subscription_cashfree_order_session(uuid, text, text, timestamptz) TO service_role;

CREATE OR REPLACE FUNCTION public.note_subscription_cashfree_payment_attempt(
  p_cashfree_order_id text,
  p_payment_status text
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
  IF p_payment_status NOT IN ('SUCCESS', 'FAILED', 'PENDING', 'USER_DROPPED', 'CANCELLED', 'VOID', 'NOT_ATTEMPTED') THEN
    RAISE EXCEPTION 'Invalid payment status.' USING ERRCODE = '22023';
  END IF;
  UPDATE public.subscription_cashfree_orders SET
    last_payment_status = p_payment_status,
    updated_at = now()
  WHERE cashfree_order_id = p_cashfree_order_id AND status = 'pending';
END;
$function$;
REVOKE ALL ON FUNCTION public.note_subscription_cashfree_payment_attempt(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.note_subscription_cashfree_payment_attempt(text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.set_subscription_cashfree_order_terminal(
  p_cashfree_order_id text,
  p_status text
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
  IF p_status NOT IN ('expired', 'cancelled') THEN
    RAISE EXCEPTION 'Invalid terminal order status.' USING ERRCODE = '22023';
  END IF;
  UPDATE public.subscription_cashfree_orders SET status = p_status, updated_at = now()
  WHERE cashfree_order_id = p_cashfree_order_id AND status = 'pending';
END;
$function$;
REVOKE ALL ON FUNCTION public.set_subscription_cashfree_order_terminal(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_subscription_cashfree_order_terminal(text, text) TO service_role;

-- Idempotent transactional success path. Only the service role may call this
-- after the Edge Function has verified the Cashfree order with Get Order.
CREATE OR REPLACE FUNCTION public.confirm_subscription_cashfree_payment(
  p_payment_id uuid,
  p_cashfree_order_id text,
  p_cf_payment_id text,
  p_order_amount numeric,
  p_order_currency text
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_order public.subscription_cashfree_orders%ROWTYPE;
  v_subscription public.hostel_subscriptions%ROWTYPE;
  v_period_start timestamptz;
BEGIN
  SELECT * INTO v_order FROM public.subscription_cashfree_orders
    WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cashfree payment record not found.'; END IF;
  IF v_order.cashfree_order_id <> p_cashfree_order_id
     OR p_order_currency <> v_order.currency
     OR round(p_order_amount, 2) <> v_order.amount_inr THEN
    RAISE EXCEPTION 'Verified Cashfree order does not match the reserved payment.' USING ERRCODE = '22023';
  END IF;
  IF v_order.status = 'paid' THEN RETURN false; END IF;
  -- A late successful authorization can arrive after an earlier status lookup
  -- marked the order expired. Get Order=PAID remains the authoritative result.
  IF v_order.subscription_id IS NULL OR v_order.hostel_id IS NULL THEN
    RAISE EXCEPTION 'Subscription association is no longer available.' USING ERRCODE = '23503';
  END IF;
  IF v_order.plan_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.subscription_plans WHERE id = v_order.plan_id
  ) THEN
    RAISE EXCEPTION 'The reserved subscription plan is no longer available.' USING ERRCODE = '23503';
  END IF;
  IF p_cf_payment_id IS NOT NULL AND length(trim(p_cf_payment_id)) = 0 THEN
    RAISE EXCEPTION 'Invalid Cashfree payment identifier.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_subscription FROM public.hostel_subscriptions
    WHERE id = v_order.subscription_id AND hostel_id = v_order.hostel_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Subscription not found.'; END IF;

  v_period_start := greatest(now(), coalesce(v_subscription.current_period_end, now()), v_subscription.trial_ends_at);
  UPDATE public.hostel_subscriptions SET
    status = 'active', plan_id = v_order.plan_id,
    current_period_start = v_period_start,
    current_period_end = v_period_start + make_interval(days => v_order.billing_days),
    updated_at = now()
  WHERE id = v_subscription.id;

  UPDATE public.subscription_cashfree_orders SET
    status = 'paid', cf_payment_id = p_cf_payment_id,
    last_payment_status = 'SUCCESS', paid_at = now(), updated_at = now()
  WHERE id = v_order.id;

  RETURN true;
END;
$function$;
REVOKE ALL ON FUNCTION public.confirm_subscription_cashfree_payment(uuid, text, text, numeric, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_subscription_cashfree_payment(uuid, text, text, numeric, text) TO service_role;

-- Keep legacy UPI response fields and RPC privileges during the mixed-version
-- rollout. They can be retired only after the production frontend cutover.
CREATE OR REPLACE FUNCTION public.get_hostel_subscription(p_hostel_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE v_result jsonb;
BEGIN
  IF NOT public.user_owns_hostel(p_hostel_id) THEN
    RAISE EXCEPTION 'Access denied.' USING ERRCODE = '42501';
  END IF;

  SELECT jsonb_build_object(
    'subscription', to_jsonb(s),
    'writable', public.hostel_subscription_can_write(p_hostel_id),
    'bed_count', h.total_beds,
    'matched_plan', (
      SELECT to_jsonb(p) FROM public.subscription_plans p
      WHERE p.active AND h.total_beds >= p.min_beds
        AND (p.max_beds IS NULL OR h.total_beds <= p.max_beds)
      ORDER BY p.min_beds DESC LIMIT 1
    ),
    'pending_submission', (
      SELECT to_jsonb(sp) FROM public.subscription_payment_submissions sp
      WHERE sp.hostel_id = p_hostel_id AND sp.status = 'pending'
      ORDER BY sp.created_at DESC LIMIT 1
    ),
    'payment_settings', (
      SELECT jsonb_build_object('upi_vpa', upi_vpa, 'payee_name', payee_name)
      FROM public.subscription_platform_settings WHERE singleton
    ),
    'latest_payment', (
      SELECT to_jsonb(o) - 'payment_session_id' - 'request_key' - 'owner_id'
      FROM public.subscription_cashfree_orders o
      WHERE o.hostel_id = p_hostel_id
      ORDER BY o.created_at DESC LIMIT 1
    )
  ) INTO v_result
  FROM public.hostels h
  JOIN public.hostel_subscriptions s ON s.hostel_id = h.id
  WHERE h.id = p_hostel_id;
  RETURN v_result;
END;
$function$;
REVOKE ALL ON FUNCTION public.get_hostel_subscription(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_hostel_subscription(uuid) TO authenticated;

GRANT SELECT ON TABLE public.subscription_cashfree_orders TO service_role;

COMMENT ON TABLE public.subscription_cashfree_orders IS
  'Server-created Cashfree PG order records for Hostelrr subscription payments. Rent payments are separate.';
