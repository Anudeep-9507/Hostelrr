BEGIN;

-- Serialize every count-changing bed write with agreement saves and order
-- reservations by locking the affected hostel before the bed row is changed.
CREATE OR REPLACE FUNCTION public.lock_hostel_bed_inventory()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.hostel_id IS DISTINCT FROM NEW.hostel_id THEN
    PERFORM 1 FROM public.hostels
    WHERE id IN (OLD.hostel_id, NEW.hostel_id)
    ORDER BY id FOR UPDATE;
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM 1 FROM public.hostels WHERE id = OLD.hostel_id FOR UPDATE;
  ELSE
    PERFORM 1 FROM public.hostels WHERE id = NEW.hostel_id FOR UPDATE;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.lock_hostel_bed_inventory() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS lock_hostel_bed_inventory ON public.beds;
CREATE TRIGGER lock_hostel_bed_inventory
BEFORE INSERT OR DELETE OR UPDATE OF hostel_id ON public.beds
FOR EACH ROW EXECUTE FUNCTION public.lock_hostel_bed_inventory();

-- Trial duration is revision data so later edits never rewrite an existing
-- trial or the terms on a paid period.
ALTER TABLE public.hostel_subscription_agreement_revisions
  ADD COLUMN IF NOT EXISTS trial_days smallint NOT NULL DEFAULT 14;
ALTER TABLE public.hostel_subscription_agreement_revisions
  DROP CONSTRAINT IF EXISTS hostel_subscription_agreement_revisions_trial_days_check;
ALTER TABLE public.hostel_subscription_agreement_revisions
  ADD CONSTRAINT hostel_subscription_agreement_revisions_trial_days_check
  CHECK (trial_days BETWEEN 0 AND 90);

-- Agreement amounts are paise-precise; keep the legacy INR columns capable of
-- representing those amounts without rounding while existing rows stay intact.
ALTER TABLE public.subscription_cashfree_orders
  ALTER COLUMN amount_inr TYPE numeric(12,2) USING amount_inr::numeric(12,2),
  ALTER COLUMN discount_amount_inr TYPE numeric(12,2) USING discount_amount_inr::numeric(12,2);
ALTER TABLE public.hostel_subscriptions
  ALTER COLUMN effective_amount_inr TYPE numeric(12,2) USING effective_amount_inr::numeric(12,2),
  ALTER COLUMN recurring_amount_inr TYPE numeric(12,2) USING recurring_amount_inr::numeric(12,2);
ALTER TABLE public.subscription_cashfree_orders ALTER COLUMN plan_id DROP NOT NULL;

CREATE OR REPLACE FUNCTION public.start_hostel_subscription_trial()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
  -- Keep onboarding writes enabled, but defer the trial clock until an admin
  -- saves the first agreement revision.
  INSERT INTO public.hostel_subscription_agreements(hostel_id, enabled)
  VALUES (NEW.id, false)
  ON CONFLICT (hostel_id) DO NOTHING;
  RETURN NEW;
END;
$function$;

-- Permit setup writes only while a new hostel has its disabled placeholder,
-- no agreement revisions, and no initialized trial. Agreement save replaces
-- this temporary condition with the configured trial in the same transaction.
CREATE OR REPLACE FUNCTION public.hostel_subscription_can_write(p_hostel_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.hostel_subscriptions s
    WHERE s.hostel_id = p_hostel_id
      AND (
        (s.status IN ('trialing', 'active') AND s.trial_ends_at > now())
        OR (s.status = 'active'
            AND s.current_period_start <= now()
            AND s.current_period_end > now())
        OR (s.status = 'trialing'
            AND s.trial_started_at IS NULL
            AND s.trial_ends_at IS NULL
            AND EXISTS (
              SELECT 1 FROM public.hostel_subscription_agreements a
              WHERE a.hostel_id = s.hostel_id AND NOT a.enabled
                AND NOT EXISTS (
                  SELECT 1 FROM public.hostel_subscription_agreement_revisions r
                  WHERE r.agreement_id = a.id
                )
            ))
      )
  ) OR EXISTS (
    SELECT 1
    FROM public.hostel_subscription_agreements a
    WHERE a.hostel_id = p_hostel_id AND NOT a.enabled
      AND NOT EXISTS (
        SELECT 1 FROM public.hostel_subscription_agreement_revisions r
        WHERE r.agreement_id = a.id
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.hostel_subscriptions s
        WHERE s.hostel_id = p_hostel_id
      )
  );
$function$;

CREATE OR REPLACE FUNCTION public.transition_hostel_subscription_agreement_revision(
  p_agreement_id uuid,
  p_revision_id uuid,
  p_new_status text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_status text;
  v_effective_from timestamptz;
  v_revision_number integer;
  v_current_effective_id uuid;
  v_current_effective_from timestamptz;
BEGIN
  IF coalesce(auth.jwt() ->> 'role', '') <> 'service_role'
     AND NOT public.is_platform_admin()
     AND NOT (
       p_new_status = 'effective'
       AND EXISTS (
         SELECT 1 FROM public.hostel_subscription_agreements a
         JOIN public.hostels h ON h.id = a.hostel_id
         WHERE a.id = p_agreement_id AND h.user_id = auth.uid()
       )
     ) THEN
    RAISE EXCEPTION 'Administrator or service role required.' USING ERRCODE = '42501';
  END IF;
  IF p_new_status IS NULL OR p_new_status NOT IN ('effective', 'cancelled') THEN
    RAISE EXCEPTION 'Invalid target revision status.' USING ERRCODE = '23514';
  END IF;

  PERFORM 1 FROM public.hostel_subscription_agreements
  WHERE id = p_agreement_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Agreement not found.' USING ERRCODE = 'P0002'; END IF;

  SELECT status, effective_from, revision_number
    INTO v_status, v_effective_from, v_revision_number
  FROM public.hostel_subscription_agreement_revisions
  WHERE id = p_revision_id AND agreement_id = p_agreement_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Revision does not belong to the requested agreement.' USING ERRCODE = '23503';
  END IF;
  IF v_status <> 'scheduled' THEN
    RAISE EXCEPTION 'Only a scheduled revision can transition.' USING ERRCODE = '23514';
  END IF;
  IF p_new_status = 'cancelled' THEN
    UPDATE public.hostel_subscription_agreement_revisions
      SET status = 'cancelled' WHERE id = p_revision_id;
    RETURN;
  END IF;
  IF v_effective_from > transaction_timestamp() THEN
    RAISE EXCEPTION 'A scheduled revision cannot activate before its effective date.' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.hostel_subscription_agreement_revisions earlier
    WHERE earlier.agreement_id = p_agreement_id AND earlier.id <> p_revision_id
      AND earlier.status = 'scheduled'
      AND (earlier.revision_number < v_revision_number OR earlier.effective_from < v_effective_from)
  ) THEN
    RAISE EXCEPTION 'An earlier scheduled revision must be resolved first.' USING ERRCODE = '23514';
  END IF;
  SELECT id, effective_from INTO v_current_effective_id, v_current_effective_from
  FROM public.hostel_subscription_agreement_revisions
  WHERE agreement_id = p_agreement_id AND status = 'effective' FOR UPDATE;
  IF v_current_effective_id IS NOT NULL THEN
    IF v_effective_from <= v_current_effective_from THEN
      RAISE EXCEPTION 'A revision cannot activate before or at the current effective revision.' USING ERRCODE = '23514';
    END IF;
    UPDATE public.hostel_subscription_agreement_revisions
      SET status = 'superseded' WHERE id = v_current_effective_id;
  END IF;
  UPDATE public.hostel_subscription_agreement_revisions
    SET status = 'effective' WHERE id = p_revision_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.transition_hostel_subscription_agreement_revision(uuid, uuid, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transition_hostel_subscription_agreement_revision(uuid, uuid, text)
  TO authenticated, service_role;
COMMENT ON FUNCTION public.transition_hostel_subscription_agreement_revision(uuid, uuid, text)
  IS 'Lifecycle operation; authenticated callers must be platform admins. Backend callers may use service_role.';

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
    agreement_id, revision_number, status, effective_from, plan_id,
    plan_name_snapshot, property_type, configured_beds, billing_period,
    price_per_bed_paise, additional_charges, trial_days,
    discount_enabled, discount_type, discount_percentage, discount_amount_paise,
    discount_all_time, discount_starts_at, discount_ends_at
  ) VALUES (
    v_agreement.id, v_revision_number, 'scheduled', v_effective_from, NULL,
    'Hostel subscription agreement', coalesce(nullif(v_hostel.property_type,''),'hostel'), v_beds, v_billing_period,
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

-- For hostels with an enabled agreement, quote only that hostel's immutable
-- revision. The old catalog quote remains as a migration fallback for hostels
-- whose agreement has not yet been configured.
ALTER FUNCTION public.quote_hostel_subscription_price(uuid, uuid)
  RENAME TO quote_hostel_subscription_price_legacy;
REVOKE ALL ON FUNCTION public.quote_hostel_subscription_price_legacy(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE FUNCTION public.quote_hostel_subscription_price(
  p_hostel_id uuid, p_plan_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_hostel public.hostels%ROWTYPE;
  v_subscription public.hostel_subscriptions%ROWTYPE;
  v_revision public.hostel_subscription_agreement_revisions%ROWTYPE;
  v_beds integer;
  v_cycle_start timestamptz;
  v_first_payment boolean;
  v_base_paise numeric;
  v_charges_paise numeric;
  v_subtotal_paise numeric;
  v_discount_paise numeric := 0;
  v_recurring_discount_paise numeric := 0;
  v_total_paise numeric;
  v_recurring_paise numeric;
  v_amount_inr numeric;
  v_discount_inr numeric;
  v_snapshot jsonb;
  v_months integer;
  v_plan_id uuid;
  v_has_subscription boolean;
BEGIN
  IF auth.uid() IS NULL OR NOT public.user_owns_hostel(p_hostel_id) THEN
    RAISE EXCEPTION 'Access denied.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_hostel FROM public.hostels WHERE id = p_hostel_id FOR UPDATE;
  SELECT * INTO v_subscription FROM public.hostel_subscriptions WHERE hostel_id = p_hostel_id;
  v_has_subscription := FOUND;
  IF NOT v_has_subscription AND EXISTS (
       SELECT 1 FROM public.hostel_subscription_agreements a
       WHERE a.hostel_id = p_hostel_id AND NOT a.enabled
         AND NOT EXISTS (
           SELECT 1 FROM public.hostel_subscription_agreement_revisions r
           WHERE r.agreement_id = a.id
         )
     ) THEN
    RAISE EXCEPTION 'The initial subscription agreement has not been configured.' USING ERRCODE = 'P0001';
  END IF;
  v_cycle_start := CASE WHEN v_subscription.status IN ('active','suspended')
    AND v_subscription.current_period_end > now() THEN v_subscription.current_period_end ELSE now() END;

  SELECT r.* INTO v_revision
  FROM public.hostel_subscription_agreements a
  JOIN public.hostel_subscription_agreement_revisions r ON r.agreement_id = a.id
  WHERE a.hostel_id = p_hostel_id
    AND (r.status = 'effective' OR r.status = 'scheduled')
    AND r.effective_from <= v_cycle_start
  ORDER BY r.effective_from DESC, r.revision_number DESC
  LIMIT 1;

  IF FOUND THEN
    IF v_revision.status = 'scheduled' AND v_revision.effective_from <= now() THEN
      PERFORM public.transition_hostel_subscription_agreement_revision(
        v_revision.agreement_id, v_revision.id, 'effective');
      UPDATE public.hostel_subscription_agreements SET enabled = true
      WHERE id = v_revision.agreement_id;
      v_revision.status := 'effective';
    END IF;
    SELECT count(*)::integer INTO v_beds FROM public.beds WHERE hostel_id = p_hostel_id;
    IF v_beds <> v_revision.configured_beds THEN
      RAISE EXCEPTION 'Bed inventory changed after this agreement revision; an updated agreement is required.' USING ERRCODE = '22023';
    END IF;
    v_base_paise := v_beds::numeric * v_revision.price_per_bed_paise::numeric;
    SELECT coalesce(sum((charge->>'amount_paise')::numeric),0) INTO v_charges_paise
      FROM jsonb_array_elements(v_revision.additional_charges) charges(charge);
    v_subtotal_paise := v_base_paise + v_charges_paise;
    IF v_subtotal_paise NOT BETWEEN 1 AND 214748364700 THEN
      RAISE EXCEPTION 'Agreement total exceeds the supported payment amount.' USING ERRCODE = '22023';
    END IF;
    v_first_payment := NOT EXISTS (
      SELECT 1 FROM public.subscription_cashfree_orders o WHERE o.hostel_id = p_hostel_id AND o.status = 'paid'
      UNION ALL
      SELECT 1 FROM public.subscription_payment_submissions s WHERE s.hostel_id = p_hostel_id AND s.status = 'approved'
    );
    IF v_revision.discount_enabled
       AND (v_revision.discount_all_time OR (v_revision.discount_starts_at <= now() AND now() < v_revision.discount_ends_at)) THEN
      IF v_revision.discount_type = 'percentage' THEN
        v_discount_paise := round(v_subtotal_paise * v_revision.discount_percentage / 100);
      ELSE
        v_discount_paise := v_revision.discount_amount_paise;
      END IF;
      v_discount_paise := least(v_discount_paise, v_subtotal_paise - 1);
      IF v_revision.discount_all_time THEN v_recurring_discount_paise := v_discount_paise; END IF;
    END IF;
    v_total_paise := v_subtotal_paise - v_discount_paise;
    v_recurring_paise := v_subtotal_paise - v_recurring_discount_paise;
    v_months := public.subscription_period_months(v_revision.billing_period);
    v_amount_inr := v_total_paise / 100;
    v_discount_inr := v_discount_paise / 100;
    v_plan_id := v_revision.plan_id;
    v_snapshot := jsonb_build_object(
      'agreement_revision_id',v_revision.id,'plan_id',v_plan_id,
      'plan_name',v_revision.plan_name_snapshot,'property_type',v_revision.property_type,
      'configured_beds',v_beds,'billing_period',v_revision.billing_period,'billing_months',v_months,
      'trial_days',v_revision.trial_days,'price_per_bed_paise',v_revision.price_per_bed_paise,
      'base_amount_paise',v_base_paise,'additional_charges',v_revision.additional_charges,
      'additional_charges_paise',v_charges_paise,'subtotal_paise',v_subtotal_paise,
      'discount_enabled',v_revision.discount_enabled,'discount_type',v_revision.discount_type,
      'discount_percentage',v_revision.discount_percentage,'discount_amount_paise',v_discount_paise,
      'total_paise',v_total_paise,'recurring_amount_paise',v_recurring_paise,
      'base_amount_inr',v_base_paise/100,'subtotal_inr',v_subtotal_paise/100,
      'discount_amount_inr',v_discount_inr,'total_inr',v_amount_inr,
      'recurring_amount_inr',v_recurring_paise/100
    );
    RETURN jsonb_build_object('plan_id',v_plan_id,'plan_name',v_revision.plan_name_snapshot,
      'agreement_revision_id',v_revision.id,'billing_period',v_revision.billing_period,
      'billing_months',v_months,'base_amount_paise',v_base_paise,'additional_charges_paise',v_charges_paise,
      'subtotal_paise',v_subtotal_paise,'discount_amount_paise',v_discount_paise,'total_paise',v_total_paise,
      'recurring_amount_paise',v_recurring_paise,'base_amount_inr',v_base_paise/100,
      'subtotal_inr',v_subtotal_paise/100,'discount_amount_inr',v_discount_inr,
      'total_inr',v_amount_inr,'recurring_amount_inr',v_recurring_paise/100,'snapshot',v_snapshot);
  END IF;

  -- Existing catalog-only hostels retain their original quote until an admin
  -- configures an agreement.
  RETURN public.quote_hostel_subscription_price_legacy(p_hostel_id, p_plan_id);
END;
$function$;
REVOKE ALL ON FUNCTION public.quote_hostel_subscription_price(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.quote_hostel_subscription_price(uuid, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.reserve_subscription_cashfree_order_priced(
  p_hostel_id uuid, p_plan_id uuid, p_request_key uuid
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
  v_renewal_window_open boolean;
  v_plan_id uuid;
  v_plan_name text;
  v_amount_paise bigint;
  v_discount_paise bigint;
  v_months integer;
BEGIN
  IF auth.uid() IS NULL OR NOT public.user_owns_hostel(p_hostel_id) THEN
    RAISE EXCEPTION 'Access denied.' USING ERRCODE = '42501';
  END IF;
  IF p_request_key IS NULL THEN RAISE EXCEPTION 'A request key is required.' USING ERRCODE = '22023'; END IF;
  -- Match the inventory trigger and agreement save lock before the quote counts beds.
  SELECT * INTO v_hostel FROM public.hostels WHERE id = p_hostel_id FOR UPDATE;
  SELECT * INTO v_subscription FROM public.hostel_subscriptions WHERE hostel_id = p_hostel_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Subscription not initialized.'; END IF;

  SELECT * INTO v_order FROM public.subscription_cashfree_orders
  WHERE hostel_id = p_hostel_id AND request_key = p_request_key;
  IF FOUND THEN
    IF v_order.agreement_revision_id IS NULL AND v_order.plan_id IS DISTINCT FROM p_plan_id THEN
      RAISE EXCEPTION 'This request key was already used for a different subscription plan.' USING ERRCODE = '22023';
    END IF;
    RETURN v_order.id;
  END IF;

  SELECT * INTO v_order FROM public.subscription_cashfree_orders
  WHERE hostel_id = p_hostel_id AND status = 'pending'
  ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    -- A pending order always resumes on its original amount and snapshot.
    RETURN v_order.id;
  END IF;

  v_renewal_window_open := public.subscription_cashfree_renewal_window_open(
    v_subscription.status, v_subscription.current_period_end, now());
  IF NOT v_renewal_window_open THEN
    RAISE EXCEPTION 'Subscription renewal is not available yet. Renewal opens during the final 3 Asia/Kolkata calendar days.' USING ERRCODE = 'P3R01';
  END IF;

  v_quote := public.quote_hostel_subscription_price(p_hostel_id, p_plan_id);
  v_amount_paise := coalesce((v_quote->>'total_paise')::bigint,
    ((v_quote->>'total_inr')::numeric * 100)::bigint);
  v_discount_paise := coalesce((v_quote->>'discount_amount_paise')::bigint,
    ((v_quote->>'discount_amount_inr')::numeric * 100)::bigint, 0);
  v_plan_id := nullif(v_quote->>'plan_id','')::uuid;
  v_plan_name := coalesce(v_quote->>'plan_name','Hostel subscription agreement');
  v_months := (v_quote->>'billing_months')::integer;
  IF v_amount_paise < 1 OR v_amount_paise > 214748364700 OR v_months NOT BETWEEN 1 AND 12 THEN
    RAISE EXCEPTION 'The subscription quote is outside supported payment bounds.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.subscription_cashfree_orders(
    hostel_id, subscription_id, plan_id, agreement_revision_id, owner_id,
    hostel_name_snapshot, plan_name_snapshot, request_key, cashfree_order_id,
    amount_inr, amount_paise, currency, billing_days, billing_period, billing_months,
    discount_amount_inr, discount_amount_paise, pricing_snapshot
  ) VALUES (
    p_hostel_id, v_subscription.id, v_plan_id,
    nullif(v_quote->>'agreement_revision_id','')::uuid,
    auth.uid(), v_hostel.name, v_plan_name, p_request_key,
    'hrsub_' || replace(gen_random_uuid()::text, '-', ''),
    v_amount_paise::numeric / 100, v_amount_paise, 'INR', v_months * 30,
    v_quote->>'billing_period', v_months, v_discount_paise::numeric / 100,
    v_discount_paise, v_quote->'snapshot'
  ) RETURNING id INTO v_order.id;
  RETURN v_order.id;
END;
$function$;
REVOKE ALL ON FUNCTION public.reserve_subscription_cashfree_order_priced(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reserve_subscription_cashfree_order_priced(uuid, uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.confirm_subscription_cashfree_payment(
  p_payment_id uuid, p_cashfree_order_id text, p_cf_payment_id text,
  p_order_amount numeric, p_order_currency text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_order public.subscription_cashfree_orders%ROWTYPE;
  v_subscription public.hostel_subscriptions%ROWTYPE;
  v_period_start timestamptz;
  v_period_end timestamptz;
  v_months integer;
  v_plan_id uuid;
  v_amount_paise numeric;
  v_recurring_paise numeric;
BEGIN
  SELECT * INTO v_order FROM public.subscription_cashfree_orders WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cashfree payment record not found.'; END IF;
  v_amount_paise := coalesce(v_order.amount_paise, v_order.amount_inr * 100);
  IF v_order.cashfree_order_id <> p_cashfree_order_id OR p_order_currency <> v_order.currency
     OR p_order_amount * 100 <> trunc(p_order_amount * 100)
     OR p_order_amount * 100 <> v_amount_paise THEN
    RAISE EXCEPTION 'Verified Cashfree order does not exactly match the reserved paise amount.' USING ERRCODE = '22023';
  END IF;
  IF v_order.status = 'paid' THEN RETURN false; END IF;
  IF v_order.subscription_id IS NULL OR v_order.hostel_id IS NULL
     OR (v_order.agreement_revision_id IS NULL AND (v_order.plan_id IS NULL OR NOT EXISTS(
       SELECT 1 FROM public.subscription_plans WHERE id = v_order.plan_id))) THEN
    RAISE EXCEPTION 'The reserved subscription or pricing revision is no longer available.' USING ERRCODE = '23503';
  END IF;
  IF v_order.agreement_revision_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.hostel_subscription_agreement_revisions WHERE id = v_order.agreement_revision_id
  ) THEN RAISE EXCEPTION 'The reserved agreement revision is no longer available.' USING ERRCODE = '23503'; END IF;

  SELECT * INTO v_subscription FROM public.hostel_subscriptions
  WHERE id = v_order.subscription_id AND hostel_id = v_order.hostel_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Subscription not found.'; END IF;
  v_months := coalesce(v_order.billing_months, (v_order.pricing_snapshot->>'billing_months')::integer);
  v_period_start := CASE WHEN v_subscription.status = 'trialing' THEN now()
    ELSE greatest(now(), coalesce(v_subscription.current_period_end, now())) END;
  v_period_end := CASE WHEN v_months BETWEEN 1 AND 12
    THEN v_period_start + make_interval(months => v_months)
    ELSE v_period_start + make_interval(days => v_order.billing_days) END;
  v_plan_id := coalesce(nullif(v_order.pricing_snapshot->>'plan_id','')::uuid,
    v_order.plan_id, v_subscription.plan_id);
  v_recurring_paise := coalesce((v_order.pricing_snapshot->>'recurring_amount_paise')::numeric,
    (v_order.pricing_snapshot->>'recurring_amount_inr')::numeric * 100, v_amount_paise);

  UPDATE public.hostel_subscriptions SET
    status = 'active',
    trial_ends_at = CASE WHEN trial_ends_at > now() THEN now() ELSE trial_ends_at END,
    plan_id = v_plan_id, scheduled_plan_id = NULL,
    current_period_start = CASE WHEN v_subscription.status = 'active'
        AND v_subscription.trial_ends_at <= now()
        AND current_period_start <= now() AND current_period_end > now()
      THEN current_period_start ELSE v_period_start END,
    current_period_end = v_period_end, billing_period = v_order.billing_period,
    billing_period_months = v_months,
    effective_amount_inr = v_amount_paise / 100,
    recurring_amount_inr = v_recurring_paise / 100,
    updated_at = now()
  WHERE id = v_subscription.id;
  UPDATE public.subscription_cashfree_orders SET status = 'paid', cf_payment_id = p_cf_payment_id,
    last_payment_status = 'SUCCESS', paid_at = now(), updated_at = now()
  WHERE id = v_order.id;

  IF v_order.agreement_revision_id IS NOT NULL THEN
    PERFORM 1 FROM public.hostel_subscription_agreement_revisions r
    WHERE r.id = v_order.agreement_revision_id AND r.status = 'scheduled' AND r.effective_from <= now();
    IF FOUND THEN
      PERFORM public.transition_hostel_subscription_agreement_revision(
        (SELECT agreement_id FROM public.hostel_subscription_agreement_revisions WHERE id = v_order.agreement_revision_id),
        v_order.agreement_revision_id, 'effective');
      UPDATE public.hostel_subscription_agreements SET enabled = true
      WHERE id = (SELECT agreement_id FROM public.hostel_subscription_agreement_revisions WHERE id = v_order.agreement_revision_id);
    END IF;
  END IF;
  RETURN true;
END;
$function$;
REVOKE ALL ON FUNCTION public.confirm_subscription_cashfree_payment(uuid, text, text, numeric, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_subscription_cashfree_payment(uuid, text, text, numeric, text) TO service_role;

-- A zero-day agreement uses a one-microsecond expired marker to satisfy the
-- existing strict trial timestamp constraint. It is not an expiring trial or
-- paid period, so it must not enter the expiry reminder schedule.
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
      'message',d.hostel_name||' '||d.expiry_kind||' expires '||to_char(i.expiry_at AT TIME ZONE 'Asia/Kolkata','DD Mon YYYY')||'. View plans to renew.',
      'path','/subscription')
  FROM inserted i JOIN staged d ON d.subscription_id=i.subscription_id AND d.expiry_at=i.expiry_at;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$function$;
REVOKE ALL ON FUNCTION public.create_subscription_expiry_reminders() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_subscription_expiry_reminders() TO service_role;

COMMIT;
