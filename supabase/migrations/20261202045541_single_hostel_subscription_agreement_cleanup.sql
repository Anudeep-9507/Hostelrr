BEGIN;

-- Contract phase: run only after agreement-only frontend and Edge Functions are deployed.
-- This removes shared-plan schema while preserving subscription and Cashfree order rows.

-- Plan names and IDs in older Cashfree JSON snapshots remain untouched. The
-- plan-specific relational columns are retired without deleting order rows.

-- Preserve the deployed hostel deletion guards while removing checks that
-- reference subscription plan tables and columns retired below. CREATE OR
-- REPLACE preserves the existing owner and ACL; the trigger remains attached.
CREATE OR REPLACE FUNCTION public.guard_hostel_delete_with_history()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.beds b
    LEFT JOIN public.rooms r ON r.id = b.room_id
    WHERE b.hostel_id = OLD.id OR r.hostel_id = OLD.id
  ) THEN
    RAISE EXCEPTION 'Cannot delete hostel: bed inventory exists.' USING ERRCODE = '23503';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.rooms r
    LEFT JOIN public.floors f ON f.id = r.floor_id
    WHERE r.hostel_id = OLD.id OR f.hostel_id = OLD.id
  ) THEN
    RAISE EXCEPTION 'Cannot delete hostel: rooms exist.' USING ERRCODE = '23503';
  END IF;
  IF EXISTS (SELECT 1 FROM public.floors WHERE hostel_id = OLD.id) THEN
    RAISE EXCEPTION 'Cannot delete hostel: floors exist.' USING ERRCODE = '23503';
  END IF;
  IF EXISTS (SELECT 1 FROM public.owner_notes WHERE hostel_id = OLD.id) THEN
    RAISE EXCEPTION 'Cannot delete hostel: owner notes exist.' USING ERRCODE = '23503';
  END IF;
  IF EXISTS (SELECT 1 FROM public.hostel_error_reports WHERE hostel_id = OLD.id) THEN
    RAISE EXCEPTION 'Cannot delete hostel: error reports exist.' USING ERRCODE = '23503';
  END IF;
  IF EXISTS (SELECT 1 FROM public.onboarding WHERE hostel_id = OLD.id) THEN
    RAISE EXCEPTION 'Cannot delete hostel: onboarding records exist.' USING ERRCODE = '23503';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.resident_photo_uploads upload
    LEFT JOIN public.residents resident ON resident.id = upload.resident_id
    WHERE upload.hostel_id = OLD.id OR resident.hostel_id = OLD.id
  ) THEN
    RAISE EXCEPTION 'Cannot delete hostel: resident-photo uploads exist.' USING ERRCODE = '23503';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM public.join_photo_upload_intents intent
    LEFT JOIN public.join_requests request ON request.id = intent.request_id
    WHERE intent.hostel_id = OLD.id OR request.hostel_id = OLD.id
  ) THEN
    RAISE EXCEPTION 'Cannot delete hostel: join-photo upload intents exist.' USING ERRCODE = '23503';
  END IF;
  IF EXISTS (SELECT 1 FROM public.bed_layout_templates WHERE hostel_id = OLD.id) THEN
    RAISE EXCEPTION 'Cannot delete hostel: bed-layout templates exist.' USING ERRCODE = '23503';
  END IF;

  IF EXISTS (SELECT 1 FROM public.residents WHERE hostel_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.payment_cycles WHERE hostel_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.payments WHERE hostel_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.activity_logs WHERE hostel_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.subscription_payment_submissions WHERE hostel_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.subscription_cashfree_orders WHERE hostel_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.subscription_reminder_deliveries WHERE hostel_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.join_requests WHERE hostel_id = OLD.id)
     OR EXISTS (
       SELECT 1 FROM public.hostel_subscription_agreements a
       JOIN public.hostel_subscription_agreement_revisions r ON r.agreement_id = a.id
       WHERE a.hostel_id = OLD.id
     )
     OR EXISTS (
       SELECT 1 FROM public.subscription_admin_audit audit_row
       WHERE audit_row.entity_id = OLD.id
          OR audit_row.entity_id IN (
            SELECT s.id FROM public.hostel_subscriptions s WHERE s.hostel_id = OLD.id
          )
     )
     OR EXISTS (
       SELECT 1 FROM public.hostel_subscriptions s
       WHERE s.hostel_id = OLD.id
         AND (
           s.status NOT IN ('trialing', 'expired')
           OR s.current_period_start IS NOT NULL
           OR s.current_period_end IS NOT NULL
           OR s.billing_period IS NOT NULL
           OR s.billing_period_months IS NOT NULL
           OR s.effective_amount_inr IS NOT NULL
           OR s.recurring_amount_inr IS NOT NULL
           OR s.suspended_at IS NOT NULL
           OR s.cancelled_at IS NOT NULL
         )
     ) THEN
    RAISE EXCEPTION 'Hostel has resident, payment, subscription, or audit history and cannot be deleted.'
      USING ERRCODE = '23503';
  END IF;

  -- Only a non-commercial trial row may disappear with an otherwise empty hostel.
  DELETE FROM public.hostel_subscriptions WHERE hostel_id = OLD.id;
  RETURN OLD;
END;
$function$;
REVOKE ALL ON FUNCTION public.guard_hostel_delete_with_history() FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public.subscription_cashfree_orders DROP CONSTRAINT IF EXISTS subscription_cashfree_orders_plan_id_fkey;
ALTER TABLE public.hostel_subscription_agreement_revisions DROP CONSTRAINT IF EXISTS hostel_subscription_agreement_revisions_plan_id_fkey;
ALTER TABLE public.hostel_subscriptions DROP CONSTRAINT IF EXISTS hostel_subscriptions_plan_id_fkey;
ALTER TABLE public.hostel_subscriptions DROP CONSTRAINT IF EXISTS hostel_subscriptions_scheduled_plan_id_fkey;
ALTER TABLE public.hostel_subscriptions DROP CONSTRAINT IF EXISTS hostel_subscriptions_admin_assigned_plan_id_fkey;
ALTER TABLE public.subscription_payment_submissions DROP CONSTRAINT IF EXISTS subscription_payment_submissions_plan_id_fkey;

DROP FUNCTION IF EXISTS public.quote_hostel_subscription_price_legacy(uuid, uuid);
DROP FUNCTION IF EXISTS public.quote_hostel_subscription_price(uuid, uuid);
DROP FUNCTION IF EXISTS public.reserve_subscription_cashfree_order_priced(uuid, uuid, uuid);
DROP FUNCTION IF EXISTS public.get_hostel_subscription_pricing(uuid);
DROP FUNCTION IF EXISTS public.admin_list_subscription_plans();
DROP FUNCTION IF EXISTS public.admin_save_subscription_pricing(text, jsonb);
DROP FUNCTION IF EXISTS public.admin_set_subscription_plan_active(uuid, boolean);
DROP FUNCTION IF EXISTS public.submit_subscription_payment(uuid, text, date);
DROP FUNCTION IF EXISTS public.admin_review_subscription_payment(uuid, boolean, text);
DROP FUNCTION IF EXISTS public.admin_list_subscription_payments();
DROP FUNCTION IF EXISTS public.admin_upsert_subscription_plan(text, integer, integer, integer, integer, uuid);

-- Keep the already-deployed planless reservation RPC working after its
-- temporary NOT NULL plan_name_snapshot column is removed.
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
  v_hostel public.hostels%ROWTYPE;
  v_subscription public.hostel_subscriptions%ROWTYPE;
  v_order public.subscription_cashfree_orders%ROWTYPE;
  v_quote jsonb;
  v_months integer;
  v_amount_paise bigint;
  v_discount_paise bigint;
BEGIN
  IF auth.uid() IS NULL OR NOT public.user_owns_hostel(p_hostel_id) THEN
    RAISE EXCEPTION 'Access denied.' USING ERRCODE = '42501';
  END IF;
  IF p_request_key IS NULL THEN RAISE EXCEPTION 'A request key is required.' USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_hostel FROM public.hostels WHERE id = p_hostel_id FOR UPDATE;
  SELECT * INTO v_subscription FROM public.hostel_subscriptions WHERE hostel_id = p_hostel_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Subscription not initialized.'; END IF;

  SELECT * INTO v_order FROM public.subscription_cashfree_orders
    WHERE hostel_id = p_hostel_id AND request_key = p_request_key;
  IF FOUND THEN RETURN v_order.id; END IF;
  SELECT * INTO v_order FROM public.subscription_cashfree_orders
    WHERE hostel_id = p_hostel_id AND status = 'pending'
    ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  IF FOUND THEN RETURN v_order.id; END IF;

  IF NOT public.subscription_cashfree_renewal_window_open(
    v_subscription.status, v_subscription.current_period_end, now()
  ) THEN
    RAISE EXCEPTION 'Subscription renewal is not available yet. Renewal opens during the final 3 Asia/Kolkata calendar days.'
      USING ERRCODE = 'P3R01';
  END IF;
  v_quote := public.quote_hostel_subscription_price(p_hostel_id);
  v_amount_paise := (v_quote->>'total_paise')::bigint;
  v_discount_paise := coalesce((v_quote->>'discount_amount_paise')::bigint, 0);
  v_months := (v_quote->>'billing_months')::integer;
  IF v_amount_paise < 1 OR v_amount_paise > 214748364700 OR v_months NOT BETWEEN 1 AND 12 THEN
    RAISE EXCEPTION 'The subscription quote is outside supported payment bounds.' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.subscription_cashfree_orders(
    hostel_id, subscription_id, agreement_revision_id, owner_id,
    hostel_name_snapshot, request_key, cashfree_order_id, amount_inr, amount_paise,
    currency, billing_days, billing_period, billing_months,
    discount_amount_inr, discount_amount_paise, pricing_snapshot
  ) VALUES (
    p_hostel_id, v_subscription.id, (v_quote->>'agreement_revision_id')::uuid, auth.uid(),
    v_hostel.name, p_request_key, 'hrsub_' || replace(gen_random_uuid()::text, '-', ''),
    v_amount_paise::numeric / 100, v_amount_paise, 'INR', v_months * 30,
    v_quote->>'billing_period', v_months, v_discount_paise::numeric / 100,
    v_discount_paise, v_quote->'snapshot'
  ) RETURNING id INTO v_order.id;
  RETURN v_order.id;
END;
$function$;
REVOKE ALL ON FUNCTION public.reserve_subscription_cashfree_order_priced(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reserve_subscription_cashfree_order_priced(uuid, uuid) TO authenticated;

ALTER TABLE public.hostel_subscriptions
  DROP COLUMN IF EXISTS plan_id,
  DROP COLUMN IF EXISTS scheduled_plan_id,
  DROP COLUMN IF EXISTS admin_assigned_plan_id,
  DROP COLUMN IF EXISTS pricing_bed_count;
ALTER TABLE public.hostel_subscription_agreement_revisions
  DROP COLUMN IF EXISTS plan_id,
  DROP COLUMN IF EXISTS plan_name_snapshot;
ALTER TABLE public.subscription_cashfree_orders
  DROP COLUMN IF EXISTS plan_id,
  DROP COLUMN IF EXISTS plan_name_snapshot;
ALTER TABLE public.subscription_payment_submissions DROP COLUMN IF EXISTS plan_id;

DROP TABLE IF EXISTS public.hostel_subscription_price_overrides;
DROP TABLE IF EXISTS public.subscription_discounts;
DROP TABLE IF EXISTS public.subscription_plan_prices;
DROP TABLE IF EXISTS public.subscription_plans;

-- Replace agreement save before plan columns are removed; agreement terms stay unchanged.
CREATE OR REPLACE FUNCTION public.admin_save_hostel_subscription_agreement(
  p_hostel_id uuid,
  p_payload jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_hostel public.hostels%ROWTYPE;
  v_subscription public.hostel_subscriptions%ROWTYPE;
  v_agreement public.hostel_subscription_agreements%ROWTYPE;
  v_existing_scheduled public.hostel_subscription_agreement_revisions%ROWTYPE;
  v_revision_id uuid;
  v_revision_number integer;
  v_beds integer;
  v_expected_beds integer;
  v_effective_from timestamptz;
  v_billing_period text;
  v_trial_days integer;
  v_discount_enabled boolean;
  v_discount_type text;
  v_discount_percentage numeric;
  v_discount_amount_paise bigint;
  v_discount_all_time boolean;
  v_discount_starts_at timestamptz;
  v_discount_ends_at timestamptz;
  v_has_subscription boolean;
BEGIN
  IF NOT public.is_platform_admin() THEN
    RAISE EXCEPTION 'Admin access required.' USING ERRCODE = '42501';
  END IF;
  IF p_hostel_id IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'A hostel and agreement payload are required.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_hostel FROM public.hostels WHERE id = p_hostel_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Hostel not found.' USING ERRCODE = 'P0002'; END IF;
  SELECT count(*)::integer INTO v_beds FROM public.beds WHERE hostel_id = p_hostel_id;
  v_expected_beds := nullif(p_payload->>'configured_beds', '')::integer;
  IF v_beds NOT BETWEEN 1 AND 100000 OR v_expected_beds IS DISTINCT FROM v_beds THEN
    RAISE EXCEPTION 'Bed inventory changed or is empty; reload the hostel before saving the agreement.' USING ERRCODE = '22023';
  END IF;

  v_billing_period := p_payload->>'billing_period';
  v_trial_days := (p_payload->>'trial_days')::integer;
  IF v_billing_period NOT IN ('monthly','quarterly','half_yearly','yearly')
     OR v_trial_days NOT BETWEEN 0 AND 90 THEN
    RAISE EXCEPTION 'Billing period or trial duration is invalid.' USING ERRCODE = '22023';
  END IF;
  IF coalesce(p_payload->>'price_per_bed_paise','') !~ '^[0-9]+$'
     OR (p_payload->>'price_per_bed_paise')::numeric NOT BETWEEN 1 AND 214748364700 THEN
    RAISE EXCEPTION 'Per-bed price must be a positive paise amount.' USING ERRCODE = '22023';
  END IF;
  IF NOT public.subscription_agreement_charges_valid(coalesce(p_payload->'additional_charges','[]'::jsonb)) THEN
    RAISE EXCEPTION 'Additional charges are invalid.' USING ERRCODE = '22023';
  END IF;

  v_discount_enabled := coalesce((p_payload->>'discount_enabled')::boolean, false);
  v_discount_type := nullif(p_payload->>'discount_type','');
  v_discount_percentage := nullif(p_payload->>'discount_percentage','')::numeric;
  IF nullif(p_payload->>'discount_amount_paise','') IS NOT NULL
     AND (p_payload->>'discount_amount_paise') !~ '^[0-9]+$' THEN
    RAISE EXCEPTION 'Fixed discounts must be specified in whole paise.' USING ERRCODE = '22023';
  END IF;
  v_discount_amount_paise := nullif(p_payload->>'discount_amount_paise','')::bigint;
  v_discount_all_time := coalesce((p_payload->>'discount_all_time')::boolean, false);
  v_discount_starts_at := nullif(p_payload->>'discount_starts_at','')::timestamptz;
  v_discount_ends_at := nullif(p_payload->>'discount_ends_at','')::timestamptz;
  IF v_discount_enabled AND (
    (v_discount_type = 'percentage' AND (v_discount_percentage IS NULL OR v_discount_percentage NOT BETWEEN 0.01 AND 100 OR v_discount_percentage <> trunc(v_discount_percentage,2) OR v_discount_amount_paise IS NOT NULL))
    OR (v_discount_type = 'fixed_inr' AND (v_discount_amount_paise IS NULL OR v_discount_amount_paise <= 0 OR v_discount_percentage IS NOT NULL))
    OR v_discount_type NOT IN ('percentage','fixed_inr')
    OR (v_discount_all_time AND (v_discount_starts_at IS NOT NULL OR v_discount_ends_at IS NOT NULL))
    OR (NOT v_discount_all_time AND (v_discount_starts_at IS NULL OR v_discount_ends_at IS NULL OR v_discount_ends_at < v_discount_starts_at))
  ) THEN
    RAISE EXCEPTION 'Discount configuration is invalid.' USING ERRCODE = '22023';
  END IF;
  IF NOT v_discount_enabled THEN
    v_discount_type := NULL; v_discount_percentage := NULL; v_discount_amount_paise := NULL;
    v_discount_all_time := false; v_discount_starts_at := NULL; v_discount_ends_at := NULL;
  END IF;

  SELECT * INTO v_subscription FROM public.hostel_subscriptions
  WHERE hostel_id = p_hostel_id FOR UPDATE;
  v_has_subscription := FOUND;
  v_effective_from := CASE
    WHEN v_subscription.status IN ('active','suspended') AND v_subscription.current_period_end > now()
      THEN v_subscription.current_period_end
    ELSE now()
  END;

  INSERT INTO public.hostel_subscription_agreements(hostel_id, enabled)
    VALUES (p_hostel_id, false)
    ON CONFLICT (hostel_id) DO NOTHING;
  SELECT * INTO v_agreement FROM public.hostel_subscription_agreements
    WHERE hostel_id = p_hostel_id FOR UPDATE;

  SELECT * INTO v_existing_scheduled FROM public.hostel_subscription_agreement_revisions
    WHERE agreement_id = v_agreement.id AND status = 'scheduled' FOR UPDATE;
  IF FOUND THEN
    IF v_existing_scheduled.effective_from <= now() THEN
      PERFORM public.transition_hostel_subscription_agreement_revision(
        v_agreement.id, v_existing_scheduled.id, 'effective');
      UPDATE public.hostel_subscription_agreements SET enabled = true WHERE id = v_agreement.id;
    ELSE
      PERFORM public.transition_hostel_subscription_agreement_revision(
        v_agreement.id, v_existing_scheduled.id, 'cancelled');
    END IF;
  END IF;

  SELECT coalesce(max(revision_number),0) + 1 INTO v_revision_number
    FROM public.hostel_subscription_agreement_revisions WHERE agreement_id = v_agreement.id;
  INSERT INTO public.hostel_subscription_agreement_revisions(
    agreement_id, revision_number, status, effective_from,
    property_type, configured_beds, billing_period,
    price_per_bed_paise, additional_charges, trial_days,
    discount_enabled, discount_type, discount_percentage, discount_amount_paise,
    discount_all_time, discount_starts_at, discount_ends_at
  ) VALUES (
    v_agreement.id, v_revision_number, 'scheduled', v_effective_from,
    coalesce(nullif(v_hostel.property_type,''),'hostel'), v_beds, v_billing_period,
    (p_payload->>'price_per_bed_paise')::bigint, coalesce(p_payload->'additional_charges','[]'::jsonb), v_trial_days,
    v_discount_enabled, v_discount_type, v_discount_percentage, v_discount_amount_paise,
    v_discount_all_time, v_discount_starts_at, v_discount_ends_at
  ) RETURNING id INTO v_revision_id;

  IF v_effective_from <= now() THEN
    PERFORM public.transition_hostel_subscription_agreement_revision(v_agreement.id, v_revision_id, 'effective');
    UPDATE public.hostel_subscription_agreements SET enabled = true WHERE id = v_agreement.id;
  END IF;
  IF NOT v_has_subscription
     AND NOT EXISTS (
       SELECT 1 FROM public.subscription_cashfree_orders o
       WHERE o.hostel_id = p_hostel_id AND o.status = 'paid'
       UNION ALL
       SELECT 1 FROM public.subscription_payment_submissions s
       WHERE s.hostel_id = p_hostel_id AND s.status = 'approved'
     ) THEN
    INSERT INTO public.hostel_subscriptions(hostel_id,status,trial_started_at,trial_ends_at)
    VALUES (
      p_hostel_id,
      CASE WHEN v_trial_days = 0 THEN 'expired' ELSE 'trialing' END,
      CASE WHEN v_trial_days = 0 THEN now() - interval '1 microsecond' ELSE now() END,
      now() + make_interval(days => v_trial_days)
    )
    ON CONFLICT (hostel_id) DO NOTHING;
  ELSIF v_subscription.status = 'trialing'
     AND v_subscription.trial_started_at IS NULL
     AND v_subscription.trial_ends_at IS NULL
     AND v_subscription.current_period_start IS NULL
     AND v_subscription.current_period_end IS NULL THEN
    UPDATE public.hostel_subscriptions
    SET trial_started_at = now(),
        trial_ends_at = now() + make_interval(days => v_trial_days),
        updated_at = now()
    WHERE id = v_subscription.id
      AND status = 'trialing'
      AND trial_started_at IS NULL
      AND current_period_start IS NULL
      AND current_period_end IS NULL;
  END IF;

  INSERT INTO public.subscription_admin_audit(admin_id, action, entity_type, entity_id, metadata)
  VALUES (auth.uid(), 'hostel_subscription_agreement_revision_scheduled',
    'hostel_subscription_agreement', v_agreement.id,
    jsonb_build_object('revision_id',v_revision_id,'revision_number',v_revision_number,
      'configured_beds',v_beds,'effective_from',v_effective_from,'billing_period',v_billing_period));

  RETURN jsonb_build_object('agreement_id',v_agreement.id,'revision_id',v_revision_id,
    'revision_number',v_revision_number,'configured_beds',v_beds,'effective_from',v_effective_from,
    'status',CASE WHEN v_effective_from <= now() THEN 'effective' ELSE 'scheduled' END);
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_save_hostel_subscription_agreement(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_save_hostel_subscription_agreement(uuid, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.confirm_subscription_cashfree_payment(
  p_payment_id uuid,p_cashfree_order_id text,p_cf_payment_id text,p_order_amount numeric,p_order_currency text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_order public.subscription_cashfree_orders%ROWTYPE;
  v_subscription public.hostel_subscriptions%ROWTYPE;
  v_start timestamptz;
  v_end timestamptz;
  v_months integer;
  v_amount_paise numeric;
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
  SELECT * INTO v_subscription FROM public.hostel_subscriptions WHERE id=v_order.subscription_id AND hostel_id=v_order.hostel_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Subscription not found.'; END IF;
  v_months := coalesce(v_order.billing_months,(v_order.pricing_snapshot->>'billing_months')::integer);
  v_start := CASE WHEN v_subscription.status='trialing' THEN now() ELSE greatest(now(),coalesce(v_subscription.current_period_end,now())) END;
  v_end := CASE WHEN v_months BETWEEN 1 AND 12 THEN v_start+make_interval(months=>v_months) ELSE v_start+make_interval(days=>v_order.billing_days) END;
  v_recurring_paise := coalesce((v_order.pricing_snapshot->>'recurring_amount_paise')::numeric,
    (v_order.pricing_snapshot->>'recurring_amount_inr')::numeric*100,v_amount_paise);
  UPDATE public.hostel_subscriptions SET status='active',
    trial_ends_at=CASE WHEN trial_ends_at>now() THEN now() ELSE trial_ends_at END,
    current_period_start=CASE WHEN v_subscription.status='active' AND v_subscription.current_period_end>now()
      THEN v_subscription.current_period_start ELSE v_start END,
    current_period_end=v_end,billing_period=v_order.billing_period,billing_period_months=v_months,
    effective_amount_inr=v_amount_paise/100,recurring_amount_inr=v_recurring_paise/100,updated_at=now()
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

-- Owner view returns a stable shape even before onboarding has created a
-- subscription row. No pricing is fabricated; quote RPC requires an agreement.
CREATE OR REPLACE FUNCTION public.get_hostel_subscription(p_hostel_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE v_result jsonb; v_agreement public.hostel_subscription_agreements%ROWTYPE;
BEGIN
  IF NOT public.user_owns_hostel(p_hostel_id) THEN RAISE EXCEPTION 'Access denied.' USING ERRCODE='42501'; END IF;
  SELECT * INTO v_agreement FROM public.hostel_subscription_agreements WHERE hostel_id=p_hostel_id;
  SELECT jsonb_build_object('subscription',to_jsonb(s),'writable',coalesce(public.hostel_subscription_can_write(p_hostel_id),false),
    'bed_count',(SELECT count(*) FROM public.beds WHERE hostel_id=p_hostel_id),
    'agreement',to_jsonb(v_agreement),'latest_payment',(SELECT to_jsonb(o)-'payment_session_id'-'request_key'-'owner_id'
      FROM public.subscription_cashfree_orders o WHERE o.hostel_id=p_hostel_id ORDER BY o.created_at DESC LIMIT 1),
    'payment_history',(SELECT coalesce(jsonb_agg(row_value ORDER BY created_at DESC),'[]'::jsonb) FROM (
      SELECT jsonb_build_object('source','cashfree','id',o.id,'amount_inr',o.amount_inr,'status',o.status,
        'billing_period',o.billing_period,'paid_at',o.paid_at,'created_at',o.created_at) row_value,o.created_at
      FROM public.subscription_cashfree_orders o WHERE o.hostel_id=p_hostel_id) history)) INTO v_result
  FROM public.hostels h LEFT JOIN public.hostel_subscriptions s ON s.hostel_id=h.id WHERE h.id=p_hostel_id;
  RETURN v_result;
END;
$function$;
REVOKE ALL ON FUNCTION public.get_hostel_subscription(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_hostel_subscription(uuid) TO authenticated;

-- Retain reminder timing and exclusions with agreement-era wording.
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
      AND NOT (s.status='expired' AND s.current_period_end IS NULL
        AND s.trial_ends_at - s.trial_started_at = interval '1 microsecond')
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
      'message',d.hostel_name||' '||d.expiry_kind||' expires '||to_char(i.expiry_at AT TIME ZONE 'Asia/Kolkata','DD Mon YYYY')||'. Open your subscription page to renew.',
      'path','/subscription')
  FROM inserted i JOIN staged d ON d.subscription_id=i.subscription_id AND d.expiry_at=i.expiry_at;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$function$;
REVOKE ALL ON FUNCTION public.create_subscription_expiry_reminders() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_subscription_expiry_reminders() TO service_role;

COMMIT;
