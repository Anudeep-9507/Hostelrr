-- Read-only structural checks for the subscription pricing migration.
-- Run only after the migration has been applied to a test database.
DO $test$
DECLARE
  v_definition text;
  v_early_guard_position integer;
  v_pending_lookup_position integer;
BEGIN
  IF to_regclass('public.subscription_plan_prices') IS NULL
     OR to_regclass('public.subscription_discounts') IS NULL
     OR to_regclass('public.subscription_reminder_deliveries') IS NULL THEN
    RAISE EXCEPTION 'Subscription pricing tables are missing.';
  END IF;

  IF to_regprocedure('public.subscription_cashfree_renewal_window_open(text,timestamptz,timestamptz)') IS NULL THEN
    RAISE EXCEPTION 'Cashfree renewal eligibility helper is missing.';
  END IF;
  IF public.subscription_cashfree_renewal_window_open(
    'active','2026-12-02 00:00:00+05:30','2026-11-28 12:00:00+05:30'
  ) THEN
    RAISE EXCEPTION 'An active paid subscription more than 3 IST calendar days from expiry must be rejected.';
  END IF;
  IF NOT public.subscription_cashfree_renewal_window_open(
    'active','2026-12-01 00:00:00+05:30','2026-11-28 12:00:00+05:30'
  ) OR NOT public.subscription_cashfree_renewal_window_open(
    'active','2026-11-30 00:00:00+05:30','2026-11-28 12:00:00+05:30'
  ) THEN
    RAISE EXCEPTION 'Active paid renewal must be allowed exactly 3 days and 2 days before expiry in IST.';
  END IF;
  IF public.subscription_cashfree_renewal_window_open('active',NULL,'2026-11-28 12:00:00+05:30') THEN
    RAISE EXCEPTION 'An active paid subscription without an expiry date must not bypass renewal eligibility.';
  END IF;
  IF NOT public.subscription_cashfree_renewal_window_open(
    'expired','2026-11-27 00:00:00+05:30','2026-11-28 12:00:00+05:30'
  ) OR NOT public.subscription_cashfree_renewal_window_open(
    'trialing',NULL,'2026-11-28 12:00:00+05:30'
  ) THEN
    RAISE EXCEPTION 'Expired subscription renewal and trial purchase must remain available.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='subscription_plans'
      AND column_name IN ('min_beds','max_beds')
  ) THEN
    RAISE EXCEPTION 'Range-based subscription plan columns must be removed.';
  END IF;
  IF to_regprocedure('public.admin_upsert_subscription_plan(text,integer,integer,integer,integer,uuid)') IS NOT NULL
     OR to_regprocedure('public.reserve_subscription_cashfree_order(uuid,uuid)') IS NOT NULL
     OR to_regprocedure('public.submit_subscription_payment(uuid,text,date)') IS NOT NULL THEN
    RAISE EXCEPTION 'Legacy range-based plan or owner payment RPCs must be retired.';
  END IF;
  IF pg_get_function_result('public.admin_list_subscription_plans()'::regprocedure) NOT ILIKE '%configured_beds%'
     OR pg_get_function_result('public.admin_list_subscription_plans()'::regprocedure) ILIKE '%min_beds%'
     OR pg_get_function_result('public.admin_list_subscription_plans()'::regprocedure) ILIKE '%max_beds%' THEN
    RAISE EXCEPTION 'Admin plan list must return exact-bed plan fields only.';
  END IF;
  IF to_regclass('public.subscription_addons') IS NOT NULL
     OR to_regclass('public.subscription_plan_addons') IS NOT NULL
     OR to_regclass('public.hostel_subscription_addons') IS NOT NULL THEN
    RAISE EXCEPTION 'Paid add-on tables must not be part of this pricing model.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    WHERE c.conrelid='public.subscription_reminder_deliveries'::regclass
      AND c.contype='u'
      AND lower(pg_get_constraintdef(c.oid)) LIKE '%unique (subscription_id, expiry_at, reminder_stage)%'
  ) THEN
    RAISE EXCEPTION 'Reminder delivery deduplication constraint is missing.';
  END IF;

  v_definition := regexp_replace(lower(pg_get_functiondef(
    'public.create_subscription_expiry_reminders()'::regprocedure)), '\s+', '', 'g');
  IF position('onconflict(subscription_id,expiry_at,reminder_stage)donothing' IN v_definition)=0 THEN
    RAISE EXCEPTION 'Reminder creation does not use the idempotency constraint.';
  END IF;

  v_definition := regexp_replace(lower(pg_get_functiondef(
    'public.confirm_subscription_cashfree_payment(uuid,text,text,numeric,text)'::regprocedure)), '\s+', '', 'g');
  IF position('frompublic.subscription_cashfree_orderswhereid=p_payment_idforupdate' IN v_definition)=0
     OR position('ifv_order.status=''paid''thenreturnfalse;endif' IN v_definition)=0 THEN
    RAISE EXCEPTION 'Cashfree payment confirmation is missing its row lock or duplicate-paid guard.';
  END IF;
  IF position('v_subscription.status=''trialing''thennow()' IN v_definition)=0
     OR position('greatest(now(),coalesce(v_subscription.current_period_end,now()))' IN v_definition)=0
     OR position('trial_ends_at=casewhentrial_ends_at>now()thennow()elsetrial_ends_atend' IN v_definition)=0 THEN
    RAISE EXCEPTION 'Cashfree confirmation does not end trials immediately and extend paid periods correctly.';
  END IF;

  v_definition := regexp_replace(lower(pg_get_functiondef(
    'public.quote_hostel_subscription_price(uuid,uuid)'::regprocedure)), '\s+', '', 'g');
  IF position('p.configured_beds=v_beds' IN v_definition)=0
     OR position('p.subscription_plan_type' IN v_definition)=0
     OR position('v_override.custom_price_inr' IN v_definition)=0 THEN
    RAISE EXCEPTION 'Price quote is missing exact-bed, plan-period, or hostel override behavior.';
  END IF;
  v_definition := regexp_replace(lower(pg_get_functiondef(
    'public.get_hostel_subscription_pricing(uuid)'::regprocedure)), '\s+', '', 'g');
  IF position('p.configured_beds=coalesce(s.pricing_bed_count,h.total_beds)' IN v_definition)=0 THEN
    RAISE EXCEPTION 'Owner catalog is missing exact configured-bed matching.';
  END IF;

  IF to_regprocedure('public.reserve_subscription_cashfree_order_priced(uuid,uuid,uuid)') IS NULL
     OR has_function_privilege('anon','public.reserve_subscription_cashfree_order_priced(uuid,uuid,uuid)','execute')
     OR NOT has_function_privilege('authenticated','public.reserve_subscription_cashfree_order_priced(uuid,uuid,uuid)','execute') THEN
    RAISE EXCEPTION 'Owner order reservation function or grants are incorrect.';
  END IF;
  v_definition := regexp_replace(lower(pg_get_functiondef(
    'public.reserve_subscription_cashfree_order_priced(uuid,uuid,uuid)'::regprocedure)), '\s+', '', 'g');
  v_early_guard_position := position('ifnotv_renewal_window_open' IN v_definition);
  v_pending_lookup_position := position(
    'select*intov_orderfrompublic.subscription_cashfree_orderswherehostel_id=p_hostel_idandstatus=''pending''' IN v_definition
  );
  IF position('v_order.status=''pending''andnotv_renewal_window_open' IN v_definition)=0
     OR v_early_guard_position=0
     OR v_pending_lookup_position=0
     OR v_early_guard_position>v_pending_lookup_position
     OR position('usingerrcode=''p3r01''' IN v_definition)=0
     OR position('asia/kolkata' IN regexp_replace(lower(pg_get_functiondef(
       'public.subscription_cashfree_renewal_window_open(text,timestamptz,timestamptz)'::regprocedure)), '\s+', '', 'g'))=0 THEN
    RAISE EXCEPTION 'Order reservation must enforce IST eligibility before pending-order lookup and return the stable early-renewal SQLSTATE.';
  END IF;
  IF position('ifv_order.plan_id=p_plan_idthenreturnv_order.id' IN v_definition)=0
     OR position('ifv_order.status=''pending''andnotv_renewal_window_open' IN v_definition)=0 THEN
    RAISE EXCEPTION 'Eligible same-plan pending orders and same-key pending retries must remain reusable only after eligibility checks.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes WHERE schemaname='public' AND indexname='subscription_plans_exact_beds_period_active_idx'
      AND indexdef ILIKE '%configured_beds%subscription_plan_type%'
  ) THEN
    RAISE EXCEPTION 'Active-plan uniqueness does not include exact beds and subscription period.';
  END IF;

  IF has_table_privilege('authenticated','public.subscription_plan_prices','SELECT')
     OR NOT has_table_privilege('service_role','public.subscription_plan_prices','SELECT') THEN
    RAISE EXCEPTION 'Subscription pricing table grants do not match the service-role-only model.';
  END IF;
END;
$test$;
