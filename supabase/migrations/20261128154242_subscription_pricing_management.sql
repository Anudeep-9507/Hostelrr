-- Centralized subscription pricing and lifecycle controls.
-- Additive: legacy UPI submissions, existing plans, trials, payment history,
-- entitlement checks and Cashfree order history are retained.

ALTER TABLE public.hostels
  ADD COLUMN IF NOT EXISTS property_type text NOT NULL DEFAULT 'hostel';
ALTER TABLE public.hostels
  ADD CONSTRAINT hostels_property_type_nonempty CHECK (length(trim(property_type)) > 0);

ALTER TABLE public.subscription_plans
  ADD COLUMN IF NOT EXISTS description text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS property_type text NOT NULL DEFAULT 'hostel',
  ADD COLUMN IF NOT EXISTS configured_beds integer,
  ADD COLUMN IF NOT EXISTS subscription_plan_type text,
  ADD COLUMN IF NOT EXISTS billing_period_months integer,
  ADD COLUMN IF NOT EXISTS included_features jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS archived_at timestamptz;
ALTER TABLE public.subscription_plans
  ADD CONSTRAINT subscription_plans_features_array_check CHECK (jsonb_typeof(included_features) = 'array'),
  ADD CONSTRAINT subscription_plans_property_type_nonempty CHECK (length(trim(property_type)) > 0),
  ADD CONSTRAINT subscription_plans_configured_beds_positive CHECK (configured_beds IS NULL OR configured_beds BETWEEN 1 AND 100000),
  ADD CONSTRAINT subscription_plans_type_check CHECK (subscription_plan_type IS NULL OR subscription_plan_type IN ('monthly','quarterly','half_yearly','yearly')),
  ADD CONSTRAINT subscription_plans_billing_months_check CHECK (billing_period_months IS NULL OR billing_period_months IN (1,3,6,12)),
  ADD CONSTRAINT subscription_plans_period_duration_consistent CHECK (
    billing_period_months IS NULL OR (subscription_plan_type IS NOT NULL AND billing_period_months=CASE subscription_plan_type
      WHEN 'monthly' THEN 1 WHEN 'quarterly' THEN 3 WHEN 'half_yearly' THEN 6 WHEN 'yearly' THEN 12 ELSE NULL END
    )
  );

ALTER TABLE public.subscription_platform_settings
  ADD COLUMN IF NOT EXISTS default_trial_days integer NOT NULL DEFAULT 14;
ALTER TABLE public.subscription_platform_settings
  ADD CONSTRAINT subscription_platform_settings_trial_days_check CHECK (default_trial_days BETWEEN 0 AND 90);

ALTER TABLE public.hostel_subscriptions
  DROP CONSTRAINT IF EXISTS hostel_subscriptions_status_check;
ALTER TABLE public.hostel_subscriptions
  ADD CONSTRAINT hostel_subscriptions_status_check CHECK (status IN ('trialing', 'active', 'expired', 'cancelled', 'suspended')),
  ADD COLUMN IF NOT EXISTS billing_period text,
  ADD COLUMN IF NOT EXISTS billing_period_months integer,
  ADD COLUMN IF NOT EXISTS effective_amount_inr integer,
  ADD COLUMN IF NOT EXISTS recurring_amount_inr integer,
  ADD COLUMN IF NOT EXISTS pricing_bed_count integer,
  ADD COLUMN IF NOT EXISTS scheduled_plan_id uuid REFERENCES public.subscription_plans(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS admin_assigned_plan_id uuid REFERENCES public.subscription_plans(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS suspended_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz;

CREATE TABLE IF NOT EXISTS public.subscription_plan_prices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES public.subscription_plans(id) ON DELETE CASCADE,
  price_per_bed_inr integer NOT NULL CHECK (price_per_bed_inr BETWEEN 1 AND 1000000),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (plan_id)
);
CREATE INDEX IF NOT EXISTS subscription_plan_prices_active_idx
  ON public.subscription_plan_prices(plan_id, active);
CREATE UNIQUE INDEX IF NOT EXISTS subscription_plans_exact_beds_period_active_idx
  ON public.subscription_plans(property_type, configured_beds, subscription_plan_type)
  WHERE active AND archived_at IS NULL AND configured_beds IS NOT NULL AND subscription_plan_type IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.subscription_discounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 100),
  description text NOT NULL DEFAULT '',
  discount_type text NOT NULL CHECK (discount_type IN ('percentage', 'fixed_inr')),
  discount_value numeric(10,2) NOT NULL CHECK (
    (discount_type = 'percentage' AND discount_value > 0 AND discount_value < 100)
    OR (discount_type = 'fixed_inr' AND discount_value > 0 AND discount_value = trunc(discount_value))
  ),
  starts_at timestamptz NOT NULL DEFAULT now(),
  ends_at timestamptz,
  active boolean NOT NULL DEFAULT true,
  applicable_plan_ids uuid[],
  plan_id uuid REFERENCES public.subscription_plans(id) ON DELETE RESTRICT,
  discount_scope text NOT NULL DEFAULT 'period' CHECK (discount_scope IN ('period','all_time')),
  applicable_property_types text[],
  first_payment_only boolean NOT NULL DEFAULT false,
  hostel_id uuid REFERENCES public.hostels(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at IS NULL OR ends_at > starts_at),
  CHECK (hostel_id IS NOT NULL OR plan_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS subscription_discounts_active_window_idx
  ON public.subscription_discounts(active, starts_at, ends_at);
CREATE UNIQUE INDEX IF NOT EXISTS subscription_discounts_one_per_plan_idx ON public.subscription_discounts(plan_id) WHERE plan_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.hostel_subscription_price_overrides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hostel_id uuid NOT NULL REFERENCES public.hostels(id) ON DELETE CASCADE,
  plan_id uuid NOT NULL REFERENCES public.subscription_plans(id) ON DELETE RESTRICT,
  configured_beds integer NOT NULL CHECK (configured_beds BETWEEN 1 AND 100000),
  custom_price_inr integer CHECK (custom_price_inr IS NULL OR custom_price_inr BETWEEN 1 AND 2147483647),
  active boolean NOT NULL DEFAULT true,
  expires_at timestamptz,
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (hostel_id, plan_id)
);

CREATE TABLE IF NOT EXISTS public.subscription_reminder_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id uuid NOT NULL REFERENCES public.hostel_subscriptions(id) ON DELETE CASCADE,
  hostel_id uuid NOT NULL REFERENCES public.hostels(id) ON DELETE CASCADE,
  expiry_at timestamptz NOT NULL,
  reminder_stage text NOT NULL CHECK (reminder_stage IN ('3_days', '2_days', '1_day', 'expiry_day', 'after_1_day') OR reminder_stage LIKE 'after_%_days'),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (subscription_id, expiry_at, reminder_stage)
);
CREATE INDEX IF NOT EXISTS subscription_reminder_deliveries_hostel_idx
  ON public.subscription_reminder_deliveries(hostel_id, created_at DESC);

ALTER TABLE public.subscription_cashfree_orders
  ADD COLUMN IF NOT EXISTS billing_period text,
  ADD COLUMN IF NOT EXISTS billing_months integer,
  ADD COLUMN IF NOT EXISTS discount_amount_inr integer NOT NULL DEFAULT 0 CHECK (discount_amount_inr >= 0),
  ADD COLUMN IF NOT EXISTS pricing_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.subscription_plan_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_discounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hostel_subscription_price_overrides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_reminder_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.subscription_plan_prices, public.subscription_discounts,
  public.hostel_subscription_price_overrides,
  public.subscription_reminder_deliveries FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.subscription_plan_prices,
  public.subscription_discounts, public.hostel_subscription_price_overrides,
  public.subscription_reminder_deliveries TO service_role;
CREATE POLICY subscription_plan_prices_service_role_all ON public.subscription_plan_prices
  FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY subscription_discounts_service_role_all ON public.subscription_discounts
  FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY hostel_subscription_price_overrides_service_role_all ON public.hostel_subscription_price_overrides
  FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY subscription_reminder_deliveries_service_role_all ON public.subscription_reminder_deliveries
  FOR ALL TO service_role USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION public.subscription_period_months(p_period text)
RETURNS integer LANGUAGE sql IMMUTABLE STRICT
SET search_path = public, pg_temp
AS $function$
  SELECT CASE p_period WHEN 'monthly' THEN 1 WHEN 'quarterly' THEN 3
    WHEN 'half_yearly' THEN 6 WHEN 'yearly' THEN 12 ELSE NULL END;
$function$;
REVOKE ALL ON FUNCTION public.subscription_period_months(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.subscription_period_months(text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.quote_hostel_subscription_price(
  p_hostel_id uuid, p_plan_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_hostel public.hostels%ROWTYPE;
  v_plan public.subscription_plans%ROWTYPE;
  v_price public.subscription_plan_prices%ROWTYPE;
  v_override public.hostel_subscription_price_overrides%ROWTYPE;
  v_beds integer;
  v_bed_amount integer;
  v_bed_amount_big bigint;
  v_discount_amount integer := 0;
  v_subtotal integer;
  v_total integer;
  v_recurring_discount integer := 0;
  v_recurring_total integer;
  v_discount public.subscription_discounts%ROWTYPE;
  v_discount_id uuid;
  v_first_payment boolean;
  v_snapshot jsonb;
  v_plan_period text;
  v_assigned_plan_id uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT public.user_owns_hostel(p_hostel_id) THEN
    RAISE EXCEPTION 'Access denied.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_hostel FROM public.hostels WHERE id = p_hostel_id;
  SELECT coalesce(admin_assigned_plan_id,scheduled_plan_id) INTO v_assigned_plan_id
    FROM public.hostel_subscriptions WHERE hostel_id=p_hostel_id;
  IF v_assigned_plan_id IS NOT NULL AND v_assigned_plan_id<>p_plan_id THEN
    RAISE EXCEPTION 'This hostel is assigned to a different subscription plan.' USING ERRCODE='22023';
  END IF;
  SELECT * INTO v_override FROM public.hostel_subscription_price_overrides
  WHERE hostel_id=p_hostel_id AND plan_id=p_plan_id AND active AND (expires_at IS NULL OR expires_at>now());
  v_beds := coalesce(v_override.configured_beds,(SELECT s.pricing_bed_count FROM public.hostel_subscriptions s WHERE s.hostel_id=p_hostel_id),v_hostel.total_beds);
  SELECT * INTO v_plan FROM public.subscription_plans p
  WHERE p.id=p_plan_id AND p.active AND p.archived_at IS NULL
    AND p.property_type=v_hostel.property_type AND p.configured_beds=v_beds
    AND p.subscription_plan_type IN ('monthly','quarterly','half_yearly','yearly')
    AND p.billing_period_months=public.subscription_period_months(p.subscription_plan_type);
  IF NOT FOUND THEN RAISE EXCEPTION 'No plan is configured for this exact bed count.' USING ERRCODE='22023'; END IF;
  v_plan_period := v_plan.subscription_plan_type;
  SELECT * INTO v_price FROM public.subscription_plan_prices
  WHERE plan_id=p_plan_id AND active;
  IF NOT FOUND THEN RAISE EXCEPTION 'Selected billing period is not configured.' USING ERRCODE = '22023'; END IF;
  IF v_beds NOT BETWEEN 1 AND 100000 OR v_price.price_per_bed_inr NOT BETWEEN 1 AND 1000000 THEN
    RAISE EXCEPTION 'Configured beds or per-bed price is outside the supported range.' USING ERRCODE = '22023';
  END IF;
  v_bed_amount_big := coalesce(v_override.custom_price_inr::bigint,v_beds::bigint*v_price.price_per_bed_inr::bigint);
  IF v_bed_amount_big NOT BETWEEN 1 AND 2147483647 THEN
    RAISE EXCEPTION 'Calculated subscription price exceeds the supported maximum.' USING ERRCODE = '22023';
  END IF;
  v_bed_amount := v_bed_amount_big::integer;
  IF v_bed_amount IS NULL OR v_bed_amount < 1 THEN
    RAISE EXCEPTION 'Configured plan price must be at least ₹1.' USING ERRCODE = '22023';
  END IF;

  v_first_payment := NOT EXISTS (
    SELECT 1 FROM public.subscription_cashfree_orders o WHERE o.hostel_id=p_hostel_id AND o.status='paid'
    UNION ALL
    SELECT 1 FROM public.subscription_payment_submissions s WHERE s.hostel_id=p_hostel_id AND s.status='approved'
  );
  -- Eligible hostel discounts override eligible plan discounts.
  SELECT d.id INTO v_discount_id FROM public.subscription_discounts d
    WHERE d.hostel_id=p_hostel_id AND d.active AND d.starts_at<=now()
      AND (d.ends_at IS NULL OR d.ends_at>now())
      AND (d.applicable_plan_ids IS NULL OR cardinality(d.applicable_plan_ids)=0 OR p_plan_id=ANY(d.applicable_plan_ids))
      AND (d.applicable_property_types IS NULL OR cardinality(d.applicable_property_types)=0 OR v_hostel.property_type=ANY(d.applicable_property_types))
      AND (NOT d.first_payment_only OR v_first_payment)
    ORDER BY d.created_at DESC LIMIT 1;
  v_discount_id := coalesce(v_discount_id,(SELECT d.id FROM public.subscription_discounts d
    WHERE d.plan_id=p_plan_id AND d.active AND d.starts_at<=now() AND (d.ends_at IS NULL OR d.ends_at>now())
      AND (NOT d.first_payment_only OR v_first_payment) LIMIT 1));

  v_subtotal := v_bed_amount;
  v_recurring_total := v_subtotal;
  IF v_discount_id IS NOT NULL THEN
    SELECT * INTO v_discount FROM public.subscription_discounts d
    WHERE d.id = v_discount_id AND d.active AND d.starts_at <= now()
      AND (d.ends_at IS NULL OR d.ends_at > now())
      AND (d.hostel_id IS NULL OR d.hostel_id = p_hostel_id)
      AND (d.applicable_plan_ids IS NULL OR cardinality(d.applicable_plan_ids)=0 OR p_plan_id = ANY(d.applicable_plan_ids))
      AND (d.applicable_property_types IS NULL OR cardinality(d.applicable_property_types)=0 OR v_hostel.property_type = ANY(d.applicable_property_types));
    IF NOT FOUND THEN RAISE EXCEPTION 'Discount is not applicable.' USING ERRCODE = '22023'; END IF;
    IF v_discount.discount_type = 'percentage' THEN
      v_discount_amount := round(v_subtotal * v_discount.discount_value / 100)::integer;
    ELSE
      v_discount_amount := v_discount.discount_value::integer;
    END IF;
    v_discount_amount := least(v_discount_amount, greatest(v_subtotal - 1, 0));
    IF NOT v_discount.first_payment_only AND v_discount.discount_scope='all_time' THEN
      v_recurring_discount := v_discount_amount;
    END IF;
  END IF;
  v_total := v_subtotal - v_discount_amount;
  v_recurring_total := v_subtotal - v_recurring_discount;
  IF v_total < 1 THEN RAISE EXCEPTION 'The discount must leave at least ₹1 payable.' USING ERRCODE = '22023'; END IF;
  v_snapshot := jsonb_build_object(
    'plan_id', v_plan.id, 'plan_name', v_plan.name, 'property_type', v_hostel.property_type,
    'configured_beds', v_beds,
    'billing_period', v_plan_period, 'billing_months', v_plan.billing_period_months,
    'base_amount_inr', v_bed_amount, 'subtotal_inr', v_subtotal,
    'discount_id', v_discount.id, 'discount_name', v_discount.name,
    'discount_amount_inr', v_discount_amount, 'total_inr', v_total,
    'recurring_amount_inr',v_recurring_total
  );
  RETURN jsonb_build_object('plan_id', v_plan.id, 'plan_name', v_plan.name,
    'billing_period', v_plan_period, 'billing_months', v_plan.billing_period_months,
    'base_amount_inr', v_bed_amount,
    'subtotal_inr', v_subtotal, 'discount_amount_inr', v_discount_amount,
    'total_inr', v_total, 'recurring_amount_inr',v_recurring_total,'snapshot', v_snapshot);
END;
$function$;
REVOKE ALL ON FUNCTION public.quote_hostel_subscription_price(uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.quote_hostel_subscription_price(uuid,uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_hostel_subscription_pricing(p_hostel_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE v_result jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.user_owns_hostel(p_hostel_id) THEN
    RAISE EXCEPTION 'Access denied.' USING ERRCODE = '42501';
  END IF;
  SELECT jsonb_build_object(
    'property_type',h.property_type,
    'bed_count',coalesce(s.pricing_bed_count,h.total_beds),
    'assigned_plan_id',coalesce(s.admin_assigned_plan_id,s.scheduled_plan_id),
    'plans',coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id',p.id,'name',p.name,'description',p.description,
      'included_features',p.included_features,'configured_beds',p.configured_beds,
      'subscription_plan_type',p.subscription_plan_type,'billing_period_months',p.billing_period_months,
      'price_per_bed_inr',pr.price_per_bed_inr,
      'discount',(SELECT to_jsonb(d)-'plan_id' FROM public.subscription_discounts d WHERE d.plan_id=p.id AND d.active LIMIT 1)
    ) ORDER BY p.subscription_plan_type,p.name)
      FROM public.subscription_plans p JOIN public.subscription_plan_prices pr ON pr.plan_id=p.id AND pr.active
      WHERE p.active AND p.archived_at IS NULL AND p.property_type=h.property_type
        AND p.configured_beds=coalesce(s.pricing_bed_count,h.total_beds)
        AND (coalesce(s.admin_assigned_plan_id,s.scheduled_plan_id) IS NULL
          OR p.id=coalesce(s.admin_assigned_plan_id,s.scheduled_plan_id))), '[]'::jsonb),
    'discounts',coalesce((SELECT jsonb_agg(to_jsonb(d)-'hostel_id') FROM public.subscription_discounts d
      WHERE d.hostel_id=p_hostel_id AND d.active AND d.starts_at<=now() AND (d.ends_at IS NULL OR d.ends_at>now())), '[]'::jsonb)
  ) INTO v_result FROM public.hostels h LEFT JOIN public.hostel_subscriptions s ON s.hostel_id=h.id WHERE h.id=p_hostel_id;
  RETURN v_result;
END;
$function$;
REVOKE ALL ON FUNCTION public.get_hostel_subscription_pricing(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_hostel_subscription_pricing(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_save_subscription_pricing(p_action text,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_plan_id uuid;
  v_discount_id uuid;
  v_plan_discount jsonb;
  v_plan_period text;
  v_beds integer;
  v_beds_numeric numeric;
  v_hostel_id uuid;
  v_id uuid;
  v_name text;
  v_type text;
  v_monthly jsonb;
  v_price jsonb;
  v_amount integer;
  v_amount_big bigint;
  v_price_numeric numeric;
  v_active boolean;
  v_old jsonb;
  v_trial_days integer;
  v_period text;
  v_months integer;
  v_per_bed integer;
  v_custom_price numeric;
  v_custom_price_text text;
BEGIN
  IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Admin access required.' USING ERRCODE='42501'; END IF;
  IF p_action='archive_plan' THEN
    v_plan_id := (p_payload->>'id')::uuid;
    IF EXISTS(SELECT 1 FROM public.hostel_subscriptions WHERE admin_assigned_plan_id=v_plan_id OR scheduled_plan_id=v_plan_id) THEN
      RAISE EXCEPTION 'Reassign hostels before archiving this plan.' USING ERRCODE='23503';
    END IF;
    UPDATE public.subscription_plans SET active=false,archived_at=coalesce(archived_at,now()),updated_at=now() WHERE id=v_plan_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Plan not found.'; END IF;
    INSERT INTO public.subscription_admin_audit(admin_id,action,entity_type,entity_id,metadata)
      VALUES(auth.uid(),'plan_archived','subscription_plan',v_plan_id,jsonb_build_object('name',p_payload->>'name'));
    RETURN jsonb_build_object('id',v_plan_id);
  ELSIF p_action='set_plan_active' THEN
    v_plan_id := (p_payload->>'id')::uuid; v_active := (p_payload->>'active')::boolean;
    IF NOT v_active AND EXISTS(SELECT 1 FROM public.hostel_subscriptions WHERE admin_assigned_plan_id=v_plan_id OR scheduled_plan_id=v_plan_id) THEN
      RAISE EXCEPTION 'Reassign hostels before deactivating this plan.' USING ERRCODE='23503';
    END IF;
    IF v_active AND EXISTS(SELECT 1 FROM public.subscription_plans p JOIN public.subscription_plans current_plan ON current_plan.id=v_plan_id
      WHERE p.active AND p.archived_at IS NULL AND p.id<>v_plan_id AND p.property_type=current_plan.property_type
        AND p.configured_beds=current_plan.configured_beds AND p.subscription_plan_type=current_plan.subscription_plan_type) THEN
      RAISE EXCEPTION 'An active plan already exists for this bed count and billing period.' USING ERRCODE='23505';
    END IF;
    UPDATE public.subscription_plans SET active=v_active,archived_at=CASE WHEN v_active THEN NULL ELSE archived_at END,updated_at=now() WHERE id=v_plan_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Plan not found.'; END IF;
    INSERT INTO public.subscription_admin_audit(admin_id,action,entity_type,entity_id,metadata)
      VALUES(auth.uid(),CASE WHEN v_active THEN 'plan_activated' ELSE 'plan_deactivated' END,'subscription_plan',v_plan_id,'{}');
    RETURN jsonb_build_object('id',v_plan_id,'active',v_active);
  ELSIF p_action='set_trial_days' THEN
    v_trial_days := (p_payload->>'days')::integer;
    IF v_trial_days NOT BETWEEN 0 AND 90 THEN RAISE EXCEPTION 'Trial duration must be between 0 and 90 days.' USING ERRCODE='22023'; END IF;
    UPDATE public.subscription_platform_settings SET default_trial_days=v_trial_days,updated_by=auth.uid(),updated_at=now() WHERE singleton;
    INSERT INTO public.subscription_admin_audit(admin_id,action,entity_type,metadata)
      VALUES(auth.uid(),'default_trial_days_updated','platform',jsonb_build_object('days',v_trial_days));
    RETURN jsonb_build_object('days',v_trial_days);
  ELSIF p_action IN ('save_plan','duplicate_plan') THEN
    v_plan_id := nullif(p_payload->>'id','')::uuid;
    IF p_action='duplicate_plan' THEN v_plan_id := NULL; END IF;
    v_name := trim(coalesce(p_payload->>'name',''));
    v_type := trim(coalesce(p_payload->>'property_type','hostel'));
    v_beds_numeric := nullif(p_payload->>'configured_beds','')::numeric;
    v_plan_period := p_payload->>'subscription_plan_type';
    v_active := coalesce((p_payload->>'active')::boolean,false);
    IF length(v_name) NOT BETWEEN 1 AND 80 OR length(coalesce(v_type,''))=0
      OR v_beds_numeric NOT BETWEEN 1 AND 100000 OR public.subscription_period_months(v_plan_period) IS NULL THEN
      RAISE EXCEPTION 'Plan name, property type, or configured bed count is invalid (beds must be 1–100,000).' USING ERRCODE='22023'; END IF;
    v_beds := v_beds_numeric::integer;
    IF v_active AND EXISTS(SELECT 1 FROM public.subscription_plans p WHERE p.active AND p.archived_at IS NULL
      AND p.property_type=v_type AND p.id IS DISTINCT FROM v_plan_id
      AND p.configured_beds=v_beds AND p.subscription_plan_type=v_plan_period) THEN
      RAISE EXCEPTION 'An active plan already exists for this bed count and billing period.' USING ERRCODE='23505';
    END IF;
    v_monthly := (SELECT value FROM jsonb_array_elements(coalesce(p_payload->'prices','[]'::jsonb)) WHERE value->>'billing_period'=v_plan_period LIMIT 1);
    IF v_monthly IS NULL OR jsonb_array_length(coalesce(p_payload->'prices','[]'::jsonb))<>1 THEN RAISE EXCEPTION 'Each plan must have one price for its selected billing period.' USING ERRCODE='22023'; END IF;
    IF coalesce(v_monthly->>'price_per_bed_inr','') !~ '^[0-9]+$' THEN
      RAISE EXCEPTION 'Per-bed price must be a whole INR amount.' USING ERRCODE='22023';
    END IF;
    v_price_numeric := (v_monthly->>'price_per_bed_inr')::numeric;
    IF v_price_numeric NOT BETWEEN 1 AND 1000000 THEN
      RAISE EXCEPTION 'Per-bed price must be between ₹1 and ₹10,00,000.' USING ERRCODE='22023';
    END IF;
    v_per_bed := v_price_numeric::integer;
    v_amount_big := v_beds::bigint*v_per_bed::bigint;
    IF v_amount_big>2147483647 THEN
      RAISE EXCEPTION 'Plan total exceeds the maximum supported amount of ₹2,14,74,83,647.' USING ERRCODE='22023';
    END IF;
    v_amount := v_amount_big::integer;
    IF v_plan_id IS NULL THEN
      INSERT INTO public.subscription_plans(name,configured_beds,subscription_plan_type,billing_period_months,amount_inr,billing_days,active,description,property_type,included_features)
      VALUES(v_name,v_beds,v_plan_period,public.subscription_period_months(v_plan_period),v_amount,public.subscription_period_months(v_plan_period)*30,v_active,coalesce(p_payload->>'description',''),v_type,
        coalesce(p_payload->'included_features','[]'::jsonb)) RETURNING id INTO v_plan_id;
    ELSE
      SELECT to_jsonb(p) INTO v_old FROM public.subscription_plans p WHERE id=v_plan_id;
      IF v_old IS NULL THEN RAISE EXCEPTION 'Plan not found.'; END IF;
      IF NOT v_active AND EXISTS(SELECT 1 FROM public.hostel_subscriptions WHERE admin_assigned_plan_id=v_plan_id OR scheduled_plan_id=v_plan_id) THEN
        RAISE EXCEPTION 'Reassign hostels before deactivating this plan.' USING ERRCODE='23503';
      END IF;
      IF EXISTS(SELECT 1 FROM public.hostel_subscriptions s JOIN public.hostels h ON h.id=s.hostel_id
        WHERE s.admin_assigned_plan_id=v_plan_id AND (h.property_type<>v_type OR coalesce(s.pricing_bed_count,h.total_beds)<>v_beds)) THEN
        RAISE EXCEPTION 'Reassign hostels before changing this plan’s property type or bed count.' USING ERRCODE='22023';
      END IF;
      UPDATE public.subscription_plans SET name=v_name,configured_beds=v_beds,
        subscription_plan_type=v_plan_period,billing_period_months=public.subscription_period_months(v_plan_period),
        amount_inr=v_amount,billing_days=public.subscription_period_months(v_plan_period)*30,
        active=v_active,description=coalesce(p_payload->>'description',''),property_type=v_type,
        included_features=coalesce(p_payload->'included_features','[]'::jsonb),archived_at=NULL,updated_at=now()
      WHERE id=v_plan_id;
    END IF;
    UPDATE public.subscription_plan_prices SET active=false,updated_at=now() WHERE plan_id=v_plan_id;
    FOR v_price IN SELECT value FROM jsonb_array_elements(coalesce(p_payload->'prices','[]'::jsonb)) LOOP
      v_period := v_price->>'billing_period'; v_months := public.subscription_period_months(v_period);
      v_per_bed := nullif(v_price->>'price_per_bed_inr','')::integer;
      IF v_months IS NULL OR v_period<>v_plan_period OR v_per_bed IS NULL OR v_per_bed NOT BETWEEN 1 AND 1000000 THEN
        RAISE EXCEPTION 'Invalid per-bed price or subscription plan type.' USING ERRCODE='22023';
      END IF;
      INSERT INTO public.subscription_plan_prices(plan_id,price_per_bed_inr,active,updated_at)
      VALUES(v_plan_id,v_per_bed,true,now())
      ON CONFLICT(plan_id) DO UPDATE SET price_per_bed_inr=excluded.price_per_bed_inr,active=true,updated_at=now();
    END LOOP;
    IF jsonb_typeof(coalesce(p_payload->'included_features','[]'::jsonb))<>'array' THEN
      RAISE EXCEPTION 'Included features must be an array.' USING ERRCODE='22023';
    END IF;
    v_plan_discount := coalesce(p_payload->'discount','{}'::jsonb);
    IF coalesce((v_plan_discount->>'enabled')::boolean,false) THEN
      IF coalesce((v_plan_discount->>'value')::numeric,0)<=0
        OR (v_plan_discount->>'type'='percentage' AND (v_plan_discount->>'value')::numeric>=100)
        OR v_plan_discount->>'type' NOT IN ('percentage','fixed_inr')
        OR (v_plan_discount->>'duration'='period' AND (nullif(v_plan_discount->>'ends_at','')::timestamptz IS NULL
          OR nullif(v_plan_discount->>'ends_at','')::timestamptz<=nullif(v_plan_discount->>'starts_at','')::timestamptz)) THEN
        RAISE EXCEPTION 'Invalid plan discount.' USING ERRCODE='22023';
      END IF;
      INSERT INTO public.subscription_discounts(plan_id,name,description,discount_type,discount_value,starts_at,ends_at,active,applicable_plan_ids,discount_scope)
      VALUES(v_plan_id,v_name||' plan discount','',v_plan_discount->>'type',(v_plan_discount->>'value')::numeric,
        coalesce(nullif(v_plan_discount->>'starts_at','')::timestamptz,now()),
        CASE WHEN v_plan_discount->>'duration'='period' THEN nullif(v_plan_discount->>'ends_at','')::timestamptz ELSE NULL END,
        true,ARRAY[v_plan_id],coalesce(v_plan_discount->>'duration','all_time'))
      ON CONFLICT(plan_id) WHERE plan_id IS NOT NULL DO UPDATE SET name=excluded.name,discount_type=excluded.discount_type,
        discount_value=excluded.discount_value,starts_at=excluded.starts_at,ends_at=excluded.ends_at,
        active=true,discount_scope=excluded.discount_scope,updated_at=now();
    ELSE
      UPDATE public.subscription_discounts SET active=false,updated_at=now() WHERE plan_id=v_plan_id;
    END IF;
    INSERT INTO public.subscription_admin_audit(admin_id,action,entity_type,entity_id,metadata)
      VALUES(auth.uid(),CASE WHEN p_action='duplicate_plan' THEN 'plan_duplicated' ELSE 'plan_saved' END,'subscription_plan',v_plan_id,
        jsonb_build_object('before',v_old,'name',v_name,'property_type',v_type,'configured_beds',v_beds,'subscription_plan_type',v_plan_period));
    RETURN jsonb_build_object('id',v_plan_id);
  ELSIF p_action='set_discount_active' THEN
    v_discount_id := (p_payload->>'id')::uuid;
    v_active := (p_payload->>'active')::boolean;
    UPDATE public.subscription_discounts SET active=v_active,updated_at=now() WHERE id=v_discount_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Discount not found.'; END IF;
    INSERT INTO public.subscription_admin_audit(admin_id,action,entity_type,entity_id,metadata)
      VALUES(auth.uid(),CASE WHEN v_active THEN 'discount_activated' ELSE 'discount_deactivated' END,
        'subscription_discount',v_discount_id,jsonb_build_object('active',v_active));
    RETURN jsonb_build_object('id',v_discount_id,'active',v_active);
  ELSIF p_action IN ('save_discount','archive_discount') THEN
    v_discount_id := nullif(p_payload->>'id','')::uuid;
    IF p_action='archive_discount' THEN
      UPDATE public.subscription_discounts SET active=false,updated_at=now() WHERE id=v_discount_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'Discount not found.'; END IF;
    ELSE
      IF length(trim(coalesce(p_payload->>'name','')))=0 THEN RAISE EXCEPTION 'Discount name is required.' USING ERRCODE='22023'; END IF;
      v_hostel_id := nullif(p_payload->>'hostel_id','')::uuid;
      IF v_hostel_id IS NULL THEN RAISE EXCEPTION 'Discounts must be attached to a plan or an individual hostel.' USING ERRCODE='22023'; END IF;
      IF v_discount_id IS NULL THEN
        INSERT INTO public.subscription_discounts(name,description,discount_type,discount_value,starts_at,ends_at,active,
          applicable_plan_ids,applicable_property_types,first_payment_only,hostel_id,discount_scope)
        VALUES(trim(p_payload->>'name'),coalesce(p_payload->>'description',''),p_payload->>'discount_type',
          (p_payload->>'discount_value')::numeric,coalesce((p_payload->>'starts_at')::timestamptz,now()),
          nullif(p_payload->>'ends_at','')::timestamptz,coalesce((p_payload->>'active')::boolean,true),
          CASE WHEN jsonb_array_length(coalesce(p_payload->'applicable_plan_ids','[]'::jsonb))=0 THEN NULL ELSE
            ARRAY(SELECT value#>>'{}' FROM jsonb_array_elements(p_payload->'applicable_plan_ids'))::uuid[] END,
          CASE WHEN jsonb_array_length(coalesce(p_payload->'applicable_property_types','[]'::jsonb))=0 THEN NULL ELSE
            ARRAY(SELECT value#>>'{}' FROM jsonb_array_elements(p_payload->'applicable_property_types')) END,
          coalesce((p_payload->>'first_payment_only')::boolean,false),v_hostel_id,
          CASE WHEN nullif(p_payload->>'ends_at','') IS NULL THEN 'all_time' ELSE 'period' END)
        RETURNING id INTO v_discount_id;
      ELSE
        UPDATE public.subscription_discounts SET name=trim(p_payload->>'name'),description=coalesce(p_payload->>'description',''),
          discount_type=p_payload->>'discount_type',discount_value=(p_payload->>'discount_value')::numeric,
          starts_at=coalesce((p_payload->>'starts_at')::timestamptz,now()),ends_at=nullif(p_payload->>'ends_at','')::timestamptz,
          active=coalesce((p_payload->>'active')::boolean,true),
          applicable_plan_ids=CASE WHEN jsonb_array_length(coalesce(p_payload->'applicable_plan_ids','[]'::jsonb))=0 THEN NULL ELSE
            ARRAY(SELECT value#>>'{}' FROM jsonb_array_elements(p_payload->'applicable_plan_ids'))::uuid[] END,
          applicable_property_types=CASE WHEN jsonb_array_length(coalesce(p_payload->'applicable_property_types','[]'::jsonb))=0 THEN NULL ELSE
            ARRAY(SELECT value#>>'{}' FROM jsonb_array_elements(p_payload->'applicable_property_types')) END,
          first_payment_only=coalesce((p_payload->>'first_payment_only')::boolean,false),
          hostel_id=v_hostel_id,discount_scope=CASE WHEN nullif(p_payload->>'ends_at','') IS NULL THEN 'all_time' ELSE 'period' END,
          updated_at=now() WHERE id=v_discount_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'Discount not found.'; END IF;
      END IF;
    END IF;
    INSERT INTO public.subscription_admin_audit(admin_id,action,entity_type,entity_id,metadata)
      VALUES(auth.uid(),'discount_saved','subscription_discount',v_discount_id,p_payload-'id');
    RETURN jsonb_build_object('id',v_discount_id);
  ELSIF p_action='set_hostel_plan' THEN
    v_hostel_id := (p_payload->>'hostel_id')::uuid; v_plan_id := (p_payload->>'plan_id')::uuid;
    IF coalesce(length(trim(p_payload->>'reason')),0)<3 THEN RAISE EXCEPTION 'A reason is required.' USING ERRCODE='22023'; END IF;
    IF NOT EXISTS(SELECT 1 FROM public.subscription_plans p JOIN public.hostels h ON h.id=v_hostel_id
      WHERE p.id=v_plan_id AND p.active AND p.archived_at IS NULL AND p.property_type=h.property_type
        AND coalesce((SELECT s.pricing_bed_count FROM public.hostel_subscriptions s WHERE s.hostel_id=h.id),h.total_beds)=p.configured_beds) THEN
      RAISE EXCEPTION 'Active plan does not match this hostel.';
    END IF;
    UPDATE public.hostel_subscriptions SET admin_assigned_plan_id=v_plan_id,
      scheduled_plan_id=CASE WHEN coalesce((p_payload->>'immediate')::boolean,false) THEN NULL ELSE v_plan_id END,
      updated_at=now() WHERE hostel_id=v_hostel_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Subscription not found.'; END IF;
    INSERT INTO public.subscription_admin_audit(admin_id,action,entity_type,entity_id,metadata)
      VALUES(auth.uid(),'hostel_plan_assigned','hostel_subscription',v_hostel_id,p_payload);
    RETURN jsonb_build_object('ok',true);
  ELSIF p_action='set_hostel_price_override' THEN
    IF length(trim(coalesce(p_payload->>'reason','')))<3 THEN RAISE EXCEPTION 'A reason is required.' USING ERRCODE='22023'; END IF;
    v_hostel_id := (p_payload->>'hostel_id')::uuid;
    v_plan_id := (p_payload->>'plan_id')::uuid;
    v_beds := (p_payload->>'configured_beds')::integer;
    IF v_beds<1 OR NOT EXISTS(SELECT 1 FROM public.hostels h JOIN public.subscription_plans p
      ON p.id=v_plan_id AND p.property_type=h.property_type AND p.configured_beds=v_beds
      WHERE h.id=v_hostel_id AND p.active AND p.archived_at IS NULL) THEN
      RAISE EXCEPTION 'Custom bed count must match an active plan.' USING ERRCODE='22023';
    END IF;
    v_custom_price_text := nullif(p_payload->>'custom_price_inr','');
    IF v_custom_price_text IS NOT NULL AND v_custom_price_text !~ '^[0-9]{1,10}$' THEN
      RAISE EXCEPTION 'Custom price must be a whole INR amount between ₹1 and ₹2,14,74,83,647.' USING ERRCODE='22023';
    END IF;
    v_custom_price := v_custom_price_text::numeric;
    IF v_custom_price IS NOT NULL AND (v_custom_price NOT BETWEEN 1 AND 2147483647 OR v_custom_price<>trunc(v_custom_price)) THEN
      RAISE EXCEPTION 'Custom price must be a whole INR amount between ₹1 and ₹2,14,74,83,647.' USING ERRCODE='22023';
    END IF;
    INSERT INTO public.hostel_subscription_price_overrides(hostel_id,plan_id,configured_beds,
      custom_price_inr,active,expires_at,created_by,updated_at)
    VALUES(v_hostel_id,v_plan_id,v_beds,v_custom_price::integer,true,
      nullif(p_payload->>'expires_at','')::timestamptz,auth.uid(),now())
    ON CONFLICT(hostel_id,plan_id) DO UPDATE SET configured_beds=excluded.configured_beds,
      custom_price_inr=excluded.custom_price_inr,active=true,expires_at=excluded.expires_at,created_by=auth.uid(),updated_at=now()
    RETURNING id INTO v_id;
    UPDATE public.hostel_subscriptions SET pricing_bed_count=v_beds,updated_at=now() WHERE hostel_id=v_hostel_id;
    INSERT INTO public.subscription_admin_audit(admin_id,action,entity_type,entity_id,metadata)
      VALUES(auth.uid(),'hostel_price_override_saved','hostel',nullif(p_payload->>'hostel_id','')::uuid,p_payload);
    RETURN jsonb_build_object('id',v_id);
  ELSE
    RAISE EXCEPTION 'Unsupported subscription pricing action.' USING ERRCODE='22023';
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_save_subscription_pricing(text,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_save_subscription_pricing(text,jsonb) TO authenticated;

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
BEGIN
  IF auth.uid() IS NULL OR NOT public.user_owns_hostel(p_hostel_id) THEN
    RAISE EXCEPTION 'Access denied.' USING ERRCODE = '42501';
  END IF;
  IF p_request_key IS NULL THEN RAISE EXCEPTION 'A request key is required.' USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_hostel FROM public.hostels WHERE id=p_hostel_id;
  SELECT * INTO v_subscription FROM public.hostel_subscriptions WHERE hostel_id=p_hostel_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Subscription not initialized.'; END IF;
  SELECT * INTO v_order FROM public.subscription_cashfree_orders WHERE hostel_id=p_hostel_id AND request_key=p_request_key;
  IF FOUND THEN
    IF v_order.plan_id IS DISTINCT FROM p_plan_id THEN
      RAISE EXCEPTION 'This request key was already used for a different subscription plan.' USING ERRCODE='22023';
    END IF;
    RETURN v_order.id;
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

CREATE OR REPLACE FUNCTION public.start_hostel_subscription_trial()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE v_trial_days integer;
BEGIN
  SELECT coalesce(default_trial_days,14) INTO v_trial_days
  FROM public.subscription_platform_settings WHERE singleton=true;
  INSERT INTO public.hostel_subscriptions(hostel_id,status,trial_started_at,trial_ends_at)
  VALUES (NEW.id,'trialing',now(),now()+make_interval(days=>coalesce(v_trial_days,14)))
  ON CONFLICT(hostel_id) DO NOTHING;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.hostel_subscription_can_write(p_hostel_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT EXISTS(SELECT 1 FROM public.hostel_subscriptions s WHERE s.hostel_id=p_hostel_id
    AND ((s.status IN ('trialing','active') AND s.trial_ends_at>now())
      OR (s.status IN ('active','trialing') AND s.current_period_start<=now() AND s.current_period_end>now())));
$function$;

CREATE OR REPLACE FUNCTION public.get_hostel_subscription(p_hostel_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE v_result jsonb;
BEGIN
  IF NOT public.user_owns_hostel(p_hostel_id) THEN RAISE EXCEPTION 'Access denied.' USING ERRCODE='42501'; END IF;
  SELECT jsonb_build_object(
    'subscription', to_jsonb(s), 'writable', public.hostel_subscription_can_write(p_hostel_id),
    'bed_count', coalesce(s.pricing_bed_count,h.total_beds),
    'matched_plan', (SELECT (to_jsonb(p) || jsonb_build_object('amount_inr',
      coalesce(ov.custom_price_inr,coalesce(s.pricing_bed_count,h.total_beds)*pr.price_per_bed_inr),
      'billing_period',p.subscription_plan_type))
      FROM public.subscription_plans p LEFT JOIN public.subscription_plan_prices pr
        ON pr.plan_id=p.id AND pr.active
      LEFT JOIN public.hostel_subscription_price_overrides ov ON ov.hostel_id=h.id AND ov.plan_id=p.id
        AND ov.active AND (ov.expires_at IS NULL OR ov.expires_at>now())
      WHERE ((s.admin_assigned_plan_id IS NOT NULL AND p.id=s.admin_assigned_plan_id)
        OR (s.admin_assigned_plan_id IS NULL AND s.scheduled_plan_id IS NOT NULL AND p.id=s.scheduled_plan_id)
        OR (s.admin_assigned_plan_id IS NULL AND s.scheduled_plan_id IS NULL AND s.plan_id IS NOT NULL AND p.id=s.plan_id)
        OR (s.admin_assigned_plan_id IS NULL AND s.scheduled_plan_id IS NULL AND s.plan_id IS NULL))
        AND p.active AND p.archived_at IS NULL AND p.property_type=h.property_type
        AND coalesce(ov.configured_beds,s.pricing_bed_count,h.total_beds)=p.configured_beds
        AND p.subscription_plan_type IS NOT NULL ORDER BY p.subscription_plan_type LIMIT 1),
    'pending_submission', (SELECT to_jsonb(sp) FROM public.subscription_payment_submissions sp
      WHERE sp.hostel_id=p_hostel_id AND sp.status='pending' ORDER BY sp.created_at DESC LIMIT 1),
    'payment_settings', (SELECT jsonb_build_object('upi_vpa',upi_vpa,'payee_name',payee_name)
      FROM public.subscription_platform_settings WHERE singleton),
    'latest_payment', (SELECT to_jsonb(o)-'payment_session_id'-'request_key'-'owner_id'
      FROM public.subscription_cashfree_orders o WHERE o.hostel_id=p_hostel_id ORDER BY o.created_at DESC LIMIT 1),
    'payment_history', (SELECT coalesce(jsonb_agg(row_value ORDER BY created_at DESC),'[]'::jsonb) FROM (
      SELECT jsonb_build_object('source','cashfree','id',o.id,'plan_name',o.plan_name_snapshot,'amount_inr',o.amount_inr,
        'status',o.status,'billing_period',o.billing_period,'paid_at',o.paid_at,'created_at',o.created_at) row_value,o.created_at
      FROM public.subscription_cashfree_orders o WHERE o.hostel_id=p_hostel_id
      UNION ALL
      SELECT jsonb_build_object('source','upi','id',u.id,'plan_name',p.name,'amount_inr',u.claimed_amount_inr,
        'status',u.status,'billing_period','manual','paid_at',u.claimed_paid_on,'created_at',u.created_at) row_value,u.created_at
      FROM public.subscription_payment_submissions u LEFT JOIN public.subscription_plans p ON p.id=u.plan_id
      WHERE u.hostel_id=p_hostel_id
    ) history)
  ) INTO v_result FROM public.hostels h JOIN public.hostel_subscriptions s ON s.hostel_id=h.id WHERE h.id=p_hostel_id;
  RETURN v_result;
END;
$function$;
REVOKE ALL ON FUNCTION public.get_hostel_subscription(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_hostel_subscription(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.confirm_subscription_cashfree_payment(
  p_payment_id uuid,p_cashfree_order_id text,p_cf_payment_id text,p_order_amount numeric,p_order_currency text
)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_order public.subscription_cashfree_orders%ROWTYPE;
  v_subscription public.hostel_subscriptions%ROWTYPE;
  v_period_start timestamptz;
  v_period_end timestamptz;
  v_months integer;
  v_plan_id uuid;
BEGIN
  SELECT * INTO v_order FROM public.subscription_cashfree_orders WHERE id=p_payment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cashfree payment record not found.'; END IF;
  IF v_order.cashfree_order_id<>p_cashfree_order_id OR p_order_currency<>v_order.currency
     OR round(p_order_amount,2)<>v_order.amount_inr THEN
    RAISE EXCEPTION 'Verified Cashfree order does not match the reserved payment.' USING ERRCODE='22023';
  END IF;
  IF v_order.status='paid' THEN RETURN false; END IF;
  IF v_order.subscription_id IS NULL OR v_order.hostel_id IS NULL OR v_order.plan_id IS NULL
     OR NOT EXISTS(SELECT 1 FROM public.subscription_plans WHERE id=v_order.plan_id) THEN
    RAISE EXCEPTION 'The reserved subscription or plan is no longer available.' USING ERRCODE='23503';
  END IF;
  SELECT * INTO v_subscription FROM public.hostel_subscriptions
    WHERE id=v_order.subscription_id AND hostel_id=v_order.hostel_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Subscription not found.'; END IF;
  v_months := coalesce(v_order.billing_months,(v_order.pricing_snapshot->>'billing_months')::integer);
  -- A verified purchase during trial ends the trial immediately. For a paid
  -- renewal, preserve any already-paid time by starting at current_period_end.
  v_period_start := CASE WHEN v_subscription.status='trialing' THEN now()
    ELSE greatest(now(),coalesce(v_subscription.current_period_end,now())) END;
  v_period_end := CASE WHEN v_months BETWEEN 1 AND 12
    THEN v_period_start+make_interval(months=>v_months)
    ELSE v_period_start+make_interval(days=>v_order.billing_days) END;
  v_plan_id := coalesce((v_order.pricing_snapshot->>'plan_id')::uuid,v_order.plan_id);
  UPDATE public.hostel_subscriptions SET
    status='active',trial_ends_at=CASE WHEN trial_ends_at>now() THEN now() ELSE trial_ends_at END,
    plan_id=v_plan_id,scheduled_plan_id=NULL,
    current_period_start=CASE WHEN v_subscription.status='active' AND v_subscription.trial_ends_at<=now()
        AND current_period_start<=now() AND current_period_end>now()
      THEN current_period_start ELSE v_period_start END,
    current_period_end=v_period_end,billing_period=v_order.billing_period,
    billing_period_months=v_months,effective_amount_inr=v_order.amount_inr,
    recurring_amount_inr=coalesce((v_order.pricing_snapshot->>'recurring_amount_inr')::integer,v_order.amount_inr),
    updated_at=now()
  WHERE id=v_subscription.id;
  UPDATE public.subscription_cashfree_orders SET status='paid',cf_payment_id=p_cf_payment_id,
    last_payment_status='SUCCESS',paid_at=now(),updated_at=now() WHERE id=v_order.id;
  RETURN true;
END;
$function$;
REVOKE ALL ON FUNCTION public.confirm_subscription_cashfree_payment(uuid,text,text,numeric,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_subscription_cashfree_payment(uuid,text,text,numeric,text) TO service_role;

CREATE OR REPLACE FUNCTION public.admin_update_hostel_trial(
  p_hostel_id uuid,p_trial_ends_at timestamptz,p_end_now boolean DEFAULT false
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_sub public.hostel_subscriptions%ROWTYPE;
  v_new_trial_end timestamptz;
  v_paid_period_start timestamptz;
  v_paid_period_end timestamptz;
BEGIN
  IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Admin access required.' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_sub FROM public.hostel_subscriptions WHERE hostel_id=p_hostel_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Subscription not found.'; END IF;
  IF v_sub.status IN ('active','suspended') AND v_sub.current_period_end>now() THEN
    RAISE EXCEPTION 'Paid access is active; trial controls cannot change it.' USING ERRCODE='22023';
  END IF;
  IF NOT p_end_now THEN
    IF p_trial_ends_at IS NULL OR p_trial_ends_at<=v_sub.trial_started_at THEN RAISE EXCEPTION 'Trial end must follow its original start.' USING ERRCODE='22023'; END IF;
  END IF;
  v_new_trial_end := CASE WHEN p_end_now THEN greatest(now(),v_sub.trial_started_at+interval '1 second') ELSE p_trial_ends_at END;
  IF v_sub.current_period_start>now() AND v_sub.current_period_end>v_sub.current_period_start THEN
    v_paid_period_start := greatest(now(),v_new_trial_end);
    v_paid_period_end := v_paid_period_start + coalesce(make_interval(months=>v_sub.billing_period_months),
      v_sub.current_period_end-v_sub.current_period_start);
    UPDATE public.hostel_subscriptions SET trial_ends_at=v_new_trial_end,
      current_period_start=v_paid_period_start,current_period_end=v_paid_period_end,
      status=CASE WHEN v_new_trial_end>now() THEN 'trialing' ELSE 'active' END,updated_at=now() WHERE id=v_sub.id;
  ELSE
    UPDATE public.hostel_subscriptions SET trial_ends_at=v_new_trial_end,
      status=CASE WHEN v_new_trial_end>now() THEN 'trialing' ELSE 'expired' END,updated_at=now() WHERE id=v_sub.id;
  END IF;
  INSERT INTO public.subscription_admin_audit(admin_id,action,entity_type,entity_id,metadata)
    VALUES(auth.uid(),CASE WHEN p_end_now THEN 'trial_ended' ELSE 'trial_adjusted' END,'hostel_subscription',v_sub.id,
      jsonb_build_object('old_trial_end',v_sub.trial_ends_at,'new_trial_end',CASE WHEN p_end_now THEN now() ELSE p_trial_ends_at END));
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_update_hostel_trial(uuid,timestamptz,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_hostel_trial(uuid,timestamptz,boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_set_hostel_subscription_status(p_hostel_id uuid,p_action text,p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE v_sub public.hostel_subscriptions%ROWTYPE; v_next text;
BEGIN
  IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Admin access required.' USING ERRCODE='42501'; END IF;
  IF length(trim(coalesce(p_reason,'')))<3 OR p_action NOT IN ('suspend','reactivate','cancel') THEN RAISE EXCEPTION 'Provide a valid action and reason.' USING ERRCODE='22023'; END IF;
  SELECT * INTO v_sub FROM public.hostel_subscriptions WHERE hostel_id=p_hostel_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Subscription not found.'; END IF;
  v_next := CASE p_action WHEN 'suspend' THEN 'suspended' WHEN 'cancel' THEN 'cancelled'
    WHEN 'reactivate' THEN CASE WHEN v_sub.current_period_end>now() THEN 'active' WHEN v_sub.trial_ends_at>now() THEN 'trialing' ELSE 'expired' END END;
  UPDATE public.hostel_subscriptions SET status=v_next,
    suspended_at=CASE WHEN p_action='suspend' THEN now() WHEN p_action='reactivate' THEN NULL ELSE suspended_at END,
    cancelled_at=CASE WHEN p_action='cancel' THEN now() WHEN p_action='reactivate' THEN NULL ELSE cancelled_at END,
    updated_at=now() WHERE id=v_sub.id;
  INSERT INTO public.subscription_admin_audit(admin_id,action,entity_type,entity_id,metadata)
    VALUES(auth.uid(),'subscription_'||p_action,'hostel_subscription',v_sub.id,
      jsonb_build_object('old_status',v_sub.status,'new_status',v_next,'reason',trim(p_reason)));
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_set_hostel_subscription_status(uuid,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_hostel_subscription_status(uuid,text,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_subscription_expiry_reminders()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE v_count integer;
BEGIN
  WITH due AS (
    SELECT s.id subscription_id,s.hostel_id,s.status,h.name hostel_name,h.user_id owner_id,
      CASE WHEN s.status='trialing' AND s.current_period_end IS NULL THEN s.trial_ends_at
        ELSE coalesce(s.current_period_end,s.trial_ends_at) END expiry_at,
      CASE WHEN s.status='trialing' AND s.current_period_end IS NULL THEN 'trial' ELSE 'paid subscription' END expiry_kind,
      ((CASE WHEN s.status='trialing' AND s.current_period_end IS NULL THEN s.trial_ends_at
        ELSE coalesce(s.current_period_end,s.trial_ends_at) END AT TIME ZONE 'Asia/Kolkata')::date
        - (now() AT TIME ZONE 'Asia/Kolkata')::date) days_left
    FROM public.hostel_subscriptions s JOIN public.hostels h ON h.id=s.hostel_id
    WHERE s.status IN ('trialing','active','expired')
      AND (s.status<>'active' OR s.current_period_end IS NOT NULL)
      AND (s.status<>'expired' OR s.current_period_end IS NULL OR s.current_period_end<=now())
  ), staged AS (
    SELECT *,CASE days_left WHEN 3 THEN '3_days' WHEN 2 THEN '2_days' WHEN 1 THEN '1_day' WHEN 0 THEN 'expiry_day'
      ELSE CASE WHEN days_left < 0 AND (abs(days_left)=1 OR abs(days_left)%7=0)
        THEN 'after_'||abs(days_left)||'_days' ELSE NULL END END reminder_stage FROM due
  ), inserted AS (
    INSERT INTO public.subscription_reminder_deliveries(subscription_id,hostel_id,expiry_at,reminder_stage)
    SELECT subscription_id,hostel_id,expiry_at,reminder_stage FROM staged WHERE reminder_stage IS NOT NULL
    ON CONFLICT(subscription_id,expiry_at,reminder_stage) DO NOTHING
    RETURNING id,subscription_id,hostel_id,expiry_at,reminder_stage
  )
  INSERT INTO public.activity_logs(hostel_id,performed_by,action,entity_type,entity_id,metadata)
  SELECT i.hostel_id,NULL,'subscription_expiry_reminder','hostel_subscription',i.subscription_id,
    jsonb_build_object('expiry_kind',d.expiry_kind,'expiry_at',i.expiry_at,'stage',i.reminder_stage,
      'message',d.hostel_name||' '||d.expiry_kind||' expires '||to_char(i.expiry_at AT TIME ZONE 'Asia/Kolkata','DD Mon YYYY')||'. View plans to renew.',
      'path','/subscription')
  FROM inserted i JOIN staged d ON d.subscription_id=i.subscription_id AND d.expiry_at=i.expiry_at;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$function$;
REVOKE ALL ON FUNCTION public.create_subscription_expiry_reminders() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_subscription_expiry_reminders() TO service_role;

DO $schedule_subscription_reminders$
DECLARE v_job_ids bigint[]; v_job_id bigint;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname='pg_cron') AND to_regclass('cron.job') IS NOT NULL THEN
    EXECUTE 'SELECT array_agg(jobid ORDER BY jobid) FROM cron.job WHERE jobname=$1'
      INTO v_job_ids USING 'hostelrr-subscription-expiry-reminders';
    IF coalesce(cardinality(v_job_ids),0)=0 THEN
      PERFORM cron.schedule('hostelrr-subscription-expiry-reminders','30 2 * * *',
        'select public.create_subscription_expiry_reminders();');
    ELSIF cardinality(v_job_ids)>1 THEN
      FOREACH v_job_id IN ARRAY v_job_ids[2:cardinality(v_job_ids)] LOOP
        PERFORM cron.unschedule(v_job_id);
      END LOOP;
    END IF;
  END IF;
END;
$schedule_subscription_reminders$;

COMMENT ON TABLE public.subscription_plan_prices IS 'Calendar-month billing options for one legacy-compatible plan tier.';
COMMENT ON TABLE public.subscription_reminder_deliveries IS 'Unique delivery keys for in-app subscription expiry reminders.';
