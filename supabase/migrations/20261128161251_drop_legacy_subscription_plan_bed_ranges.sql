-- Remove the obsolete range-based plan model after all live pricing paths use
-- configured_beds as the single exact-bed key. Historical UPI submissions,
-- Cashfree orders, and manual admin payment review remain untouched.

-- These legacy functions contain PL/pgSQL references that PostgreSQL does not
-- register as column dependencies. The priced Cashfree reservation remains.
DROP FUNCTION IF EXISTS public.admin_upsert_subscription_plan(text, integer, integer, integer, integer, uuid);
DROP FUNCTION IF EXISTS public.reserve_subscription_cashfree_order(uuid, uuid);
DROP FUNCTION IF EXISTS public.submit_subscription_payment(uuid, text, date);

-- Preserve the current admin plan-list RPC name while returning exact-plan
-- fields only. Its callers use configured_beds and do not depend on ranges.
DROP FUNCTION IF EXISTS public.admin_list_subscription_plans();
CREATE FUNCTION public.admin_list_subscription_plans()
RETURNS TABLE(
  id uuid,
  name text,
  configured_beds integer,
  property_type text,
  subscription_plan_type text,
  billing_period_months integer,
  amount_inr integer,
  billing_days integer,
  active boolean,
  archived_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'Admin access required.' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
    SELECT p.id, p.name, p.configured_beds, p.property_type,
      p.subscription_plan_type, p.billing_period_months,
      p.amount_inr, p.billing_days, p.active, p.archived_at
    FROM public.subscription_plans p
    ORDER BY p.configured_beds, p.property_type, p.subscription_plan_type, p.name;
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_list_subscription_plans() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_subscription_plans() TO authenticated;

-- The live schema has no remaining indexes, triggers, rules, or views using
-- these columns. Drop the known range-only constraints explicitly, then drop
-- the columns without CASCADE so any overlooked dependency aborts safely.
ALTER TABLE public.subscription_plans
  DROP CONSTRAINT IF EXISTS subscription_plans_check,
  DROP CONSTRAINT IF EXISTS subscription_plans_min_beds_check,
  DROP COLUMN IF EXISTS min_beds,
  DROP COLUMN IF EXISTS max_beds;
