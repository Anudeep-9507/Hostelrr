BEGIN;

-- Validate persisted agreement charge snapshots. Each amount applies for the
-- agreement's billing period; JSON contains no independent billing-cycle field.
CREATE OR REPLACE FUNCTION public.subscription_agreement_charges_valid(p_charges jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = pg_catalog
AS $function$
DECLARE
  v_charge jsonb;
  v_amount numeric;
  v_name text;
BEGIN
  IF p_charges IS NULL THEN
    RETURN false;
  END IF;

  IF jsonb_typeof(p_charges) IS DISTINCT FROM 'array' THEN
    RETURN false;
  END IF;

  IF jsonb_array_length(p_charges) > 50 THEN
    RETURN false;
  END IF;

  FOR v_charge IN
    SELECT value FROM jsonb_array_elements(p_charges) AS items(value)
  LOOP
    IF jsonb_typeof(v_charge) IS DISTINCT FROM 'object'
       OR NOT (v_charge ?& ARRAY['name', 'amount_paise'])
       OR jsonb_typeof(v_charge->'name') IS DISTINCT FROM 'string'
       OR jsonb_typeof(v_charge->'amount_paise') IS DISTINCT FROM 'number'
       OR ((v_charge ? 'description') AND jsonb_typeof(v_charge->'description') IS DISTINCT FROM 'string')
       OR (v_charge - ARRAY['name', 'amount_paise', 'description']) <> '{}'::jsonb THEN
      RETURN false;
    END IF;

    v_name := trim(v_charge->>'name');
    IF length(v_name) NOT BETWEEN 1 AND 120 THEN
      RETURN false;
    END IF;

    BEGIN
      v_amount := (v_charge->>'amount_paise')::numeric;
    EXCEPTION WHEN OTHERS THEN
      RETURN false;
    END;

    IF v_amount <> trunc(v_amount)
       OR v_amount < 1
       OR v_amount > 214748364700 THEN
      RETURN false;
    END IF;
  END LOOP;

  RETURN true;
END;
$function$;

CREATE TABLE IF NOT EXISTS public.hostel_subscription_agreements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hostel_id uuid NOT NULL UNIQUE
    REFERENCES public.hostels(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS hostel_subscription_agreements_updated_at
  ON public.hostel_subscription_agreements;
CREATE TRIGGER hostel_subscription_agreements_updated_at
  BEFORE UPDATE ON public.hostel_subscription_agreements
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.hostel_subscription_agreement_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agreement_id uuid NOT NULL
    REFERENCES public.hostel_subscription_agreements(id) ON DELETE RESTRICT,
  revision_number integer NOT NULL CHECK (revision_number > 0),
  status text NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled', 'effective', 'superseded', 'cancelled')),
  effective_from timestamptz NOT NULL,

  plan_id uuid REFERENCES public.subscription_plans(id) ON DELETE RESTRICT,
  plan_name_snapshot text NOT NULL
    CHECK (length(trim(plan_name_snapshot)) BETWEEN 1 AND 120),
  property_type text NOT NULL DEFAULT 'hostel'
    CHECK (length(trim(property_type)) BETWEEN 1 AND 80),
  configured_beds integer NOT NULL
    CHECK (configured_beds BETWEEN 1 AND 100000),
  billing_period text NOT NULL
    CHECK (billing_period IN ('monthly', 'quarterly', 'half_yearly', 'yearly')),
  price_per_bed_paise bigint NOT NULL
    CHECK (price_per_bed_paise BETWEEN 1 AND 214748364700),
  additional_charges jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (public.subscription_agreement_charges_valid(additional_charges)),

  discount_enabled boolean NOT NULL DEFAULT false,
  discount_type text,
  discount_percentage numeric(5,2),
  discount_amount_paise bigint,
  discount_all_time boolean NOT NULL DEFAULT false,
  discount_starts_at timestamptz,
  discount_ends_at timestamptz,
  discount_first_payment_only boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT hostel_subscription_agreement_revisions_number_key
    UNIQUE (agreement_id, revision_number),
  CONSTRAINT hostel_subscription_agreement_revisions_discount_check CHECK (
    (
      NOT discount_enabled
      AND discount_type IS NULL
      AND discount_percentage IS NULL
      AND discount_amount_paise IS NULL
      AND NOT discount_all_time
      AND discount_starts_at IS NULL
      AND discount_ends_at IS NULL
      AND NOT discount_first_payment_only
    )
    OR
    (
      discount_enabled
      AND discount_type IS NOT NULL
      AND (
        (
          discount_type = 'percentage'
          AND discount_percentage IS NOT NULL
          AND discount_percentage > 0
          AND discount_percentage <= 100
          AND discount_amount_paise IS NULL
        )
        OR
        (
          discount_type = 'fixed_inr'
          AND discount_amount_paise IS NOT NULL
          AND discount_amount_paise > 0
          AND discount_amount_paise <= 214748364700
          AND discount_percentage IS NULL
        )
      )
      AND (
        (
          discount_all_time
          AND discount_starts_at IS NULL
          AND discount_ends_at IS NULL
        )
        OR
        (
          NOT discount_all_time
          AND discount_starts_at IS NOT NULL
          AND discount_ends_at IS NOT NULL
          AND discount_ends_at >= discount_starts_at
        )
      )
    )
  )
);

CREATE OR REPLACE FUNCTION public.guard_hostel_subscription_agreement_enabled()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.enabled THEN
      RAISE EXCEPTION 'New agreements must start disabled.'
        USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
  END IF;

  -- UPDATE already locks its target row before firing this trigger. Keep the
  -- explicit lock here to document and enforce the lifecycle lock order:
  -- agreement row first, then revision rows, as in the transition RPC.
  PERFORM 1
  FROM public.hostel_subscription_agreements
  WHERE id = OLD.id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Agreement not found.' USING ERRCODE = 'P0002';
  END IF;

  IF NEW.enabled AND NOT EXISTS (
    SELECT 1
    FROM public.hostel_subscription_agreement_revisions r
    WHERE r.agreement_id = NEW.id
      AND r.status = 'effective'
      AND r.effective_from <= transaction_timestamp()
  ) THEN
    RAISE EXCEPTION 'An agreement requires an effective revision before it can be enabled.'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS hostel_subscription_agreements_enabled_guard
  ON public.hostel_subscription_agreements;
CREATE TRIGGER hostel_subscription_agreements_enabled_guard
  BEFORE INSERT OR UPDATE ON public.hostel_subscription_agreements
  FOR EACH ROW EXECUTE FUNCTION public.guard_hostel_subscription_agreement_enabled();

CREATE UNIQUE INDEX IF NOT EXISTS hostel_agreement_one_scheduled_revision
  ON public.hostel_subscription_agreement_revisions(agreement_id)
  WHERE status = 'scheduled';
CREATE UNIQUE INDEX IF NOT EXISTS hostel_agreement_one_effective_revision
  ON public.hostel_subscription_agreement_revisions(agreement_id)
  WHERE status = 'effective';
CREATE INDEX IF NOT EXISTS hostel_agreement_revisions_timeline_idx
  ON public.hostel_subscription_agreement_revisions(agreement_id, effective_from DESC);

-- A revision can only be inserted as scheduled. Its terms cannot be edited or
-- deleted. A due successor must exist before an effective revision is retired.
CREATE OR REPLACE FUNCTION public.guard_hostel_subscription_agreement_revision()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_next_revision_number bigint;
  v_latest_effective_from timestamptz;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Agreement revisions cannot be deleted.'
      USING ERRCODE = '55000';
  END IF;

  IF TG_OP = 'INSERT' THEN
    -- Same agreement-first lock order as lifecycle RPCs. This serializes
    -- revision creation against activation and prevents out-of-order schedules.
    PERFORM 1
    FROM public.hostel_subscription_agreements
    WHERE id = NEW.agreement_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Agreement not found.' USING ERRCODE = 'P0002';
    END IF;

    SELECT coalesce(max(revision_number)::bigint, 0) + 1
      INTO v_next_revision_number
    FROM public.hostel_subscription_agreement_revisions
    WHERE agreement_id = NEW.agreement_id;

    IF NEW.revision_number <> v_next_revision_number THEN
      RAISE EXCEPTION 'Revision number conflict; reload the agreement and retry.'
        USING ERRCODE = '23505';
    END IF;

    IF NEW.status <> 'scheduled' OR NEW.effective_from < transaction_timestamp() THEN
      RAISE EXCEPTION 'New revisions must be scheduled for now or a future date.'
        USING ERRCODE = '23514';
    END IF;

    SELECT max(effective_from)
      INTO v_latest_effective_from
    FROM public.hostel_subscription_agreement_revisions
    WHERE agreement_id = NEW.agreement_id
      AND status IN ('effective', 'superseded');

    IF v_latest_effective_from IS NOT NULL
       AND NEW.effective_from <= v_latest_effective_from THEN
      RAISE EXCEPTION 'A revision must take effect after the current effective revision.'
        USING ERRCODE = '23514';
    END IF;

    IF EXISTS (
      SELECT 1
      FROM public.hostel_subscription_agreement_revisions scheduled_revision
      WHERE scheduled_revision.agreement_id = NEW.agreement_id
        AND scheduled_revision.status = 'scheduled'
        AND NEW.effective_from <= scheduled_revision.effective_from
    ) THEN
      RAISE EXCEPTION 'A revision must be scheduled after any existing scheduled revision.'
        USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
  END IF;

  IF (to_jsonb(NEW) - 'status') IS DISTINCT FROM (to_jsonb(OLD) - 'status') THEN
    RAISE EXCEPTION 'Agreement revision terms are immutable.'
      USING ERRCODE = '55000';
  END IF;

  IF OLD.status = NEW.status THEN
    RETURN NEW;
  ELSIF OLD.status = 'scheduled' AND NEW.status = 'effective' THEN
    IF OLD.effective_from > transaction_timestamp() THEN
      RAISE EXCEPTION 'A scheduled revision cannot activate before its effective date.'
        USING ERRCODE = '23514';
    END IF;
  ELSIF OLD.status = 'scheduled' AND NEW.status = 'cancelled' THEN
    IF OLD.effective_from <= transaction_timestamp() THEN
      RAISE EXCEPTION 'A due revision cannot be cancelled.'
        USING ERRCODE = '23514';
    END IF;
  ELSIF OLD.status = 'effective' AND NEW.status = 'superseded' THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.hostel_subscription_agreement_revisions successor
      WHERE successor.agreement_id = OLD.agreement_id
        AND successor.id <> OLD.id
        AND successor.status = 'scheduled'
        AND successor.effective_from <= transaction_timestamp()
        AND successor.effective_from > OLD.effective_from
    ) THEN
      RAISE EXCEPTION 'An effective revision requires a due successor before superseding.'
        USING ERRCODE = '23514';
    END IF;
  ELSE
    RAISE EXCEPTION 'Invalid agreement revision lifecycle transition: % -> %.',
      OLD.status, NEW.status
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS hostel_agreement_revision_immutable
  ON public.hostel_subscription_agreement_revisions;
CREATE TRIGGER hostel_agreement_revision_immutable
  BEFORE INSERT OR UPDATE OR DELETE
  ON public.hostel_subscription_agreement_revisions
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_hostel_subscription_agreement_revision();

-- Revisions can only change lifecycle state through this service-role RPC.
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
  IF coalesce(auth.jwt() ->> 'role', '') <> 'service_role' THEN
    RAISE EXCEPTION 'Service role required.' USING ERRCODE = '42501';
  END IF;

  IF p_new_status IS NULL OR p_new_status NOT IN ('effective', 'cancelled') THEN
    RAISE EXCEPTION 'Invalid target revision status.' USING ERRCODE = '23514';
  END IF;

  -- Serialize all transitions for the explicitly requested agreement.
  PERFORM 1
  FROM public.hostel_subscription_agreements
  WHERE id = p_agreement_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Agreement not found.' USING ERRCODE = 'P0002';
  END IF;

  -- Lock order is agreement, then revision rows, matching the INSERT trigger.
  SELECT status, effective_from, revision_number
    INTO v_status, v_effective_from, v_revision_number
  FROM public.hostel_subscription_agreement_revisions
  WHERE id = p_revision_id AND agreement_id = p_agreement_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Revision does not belong to the requested agreement.'
      USING ERRCODE = '23503';
  END IF;

  IF v_status <> 'scheduled' THEN
    RAISE EXCEPTION 'Only a scheduled revision can transition.' USING ERRCODE = '23514';
  END IF;

  IF p_new_status = 'cancelled' THEN
    UPDATE public.hostel_subscription_agreement_revisions
    SET status = 'cancelled'
    WHERE id = p_revision_id;
    RETURN;
  END IF;

  IF v_effective_from > transaction_timestamp() THEN
    RAISE EXCEPTION 'A scheduled revision cannot activate before its effective date.'
      USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.hostel_subscription_agreement_revisions earlier
    WHERE earlier.agreement_id = p_agreement_id
      AND earlier.id <> p_revision_id
      AND earlier.status = 'scheduled'
      AND (
        earlier.revision_number < v_revision_number
        OR earlier.effective_from < v_effective_from
      )
  ) THEN
    RAISE EXCEPTION 'An earlier scheduled revision must be resolved first.'
      USING ERRCODE = '23514';
  END IF;

  SELECT id, effective_from
    INTO v_current_effective_id, v_current_effective_from
  FROM public.hostel_subscription_agreement_revisions
  WHERE agreement_id = p_agreement_id AND status = 'effective'
  FOR UPDATE;

  IF v_current_effective_id IS NOT NULL THEN
    IF v_effective_from <= v_current_effective_from THEN
      RAISE EXCEPTION 'A revision cannot activate before or at the current effective revision.'
        USING ERRCODE = '23514';
    END IF;

    UPDATE public.hostel_subscription_agreement_revisions
    SET status = 'superseded'
    WHERE id = v_current_effective_id;
  END IF;

  UPDATE public.hostel_subscription_agreement_revisions
  SET status = 'effective'
  WHERE id = p_revision_id;
END;
$function$;

-- Existing hostels get disabled placeholders only; no terms are inferred.
INSERT INTO public.hostel_subscription_agreements(hostel_id, enabled)
SELECT h.id, false
FROM public.hostels h
ON CONFLICT (hostel_id) DO NOTHING;

-- Exact paise snapshots; retain legacy INR columns and existing JSON snapshots.
ALTER TABLE public.subscription_cashfree_orders
  ADD COLUMN IF NOT EXISTS agreement_revision_id uuid,
  ADD COLUMN IF NOT EXISTS amount_paise bigint,
  ADD COLUMN IF NOT EXISTS discount_amount_paise bigint;

UPDATE public.subscription_cashfree_orders
SET amount_paise = amount_inr::bigint * 100
WHERE amount_paise IS NULL;
UPDATE public.subscription_cashfree_orders
SET discount_amount_paise = discount_amount_inr::bigint * 100
WHERE discount_amount_paise IS NULL;

DO $constraints$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.subscription_cashfree_orders'::regclass
      AND conname = 'subscription_cashfree_orders_agreement_revision_fkey'
  ) THEN
    ALTER TABLE public.subscription_cashfree_orders
      ADD CONSTRAINT subscription_cashfree_orders_agreement_revision_fkey
      FOREIGN KEY (agreement_revision_id)
      REFERENCES public.hostel_subscription_agreement_revisions(id)
      ON DELETE RESTRICT;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.subscription_cashfree_orders'::regclass
      AND conname = 'subscription_cashfree_orders_amount_paise_check'
  ) THEN
    ALTER TABLE public.subscription_cashfree_orders
      ADD CONSTRAINT subscription_cashfree_orders_amount_paise_check
      CHECK (amount_paise IS NULL OR amount_paise > 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.subscription_cashfree_orders'::regclass
      AND conname = 'subscription_cashfree_orders_discount_amount_paise_check'
  ) THEN
    ALTER TABLE public.subscription_cashfree_orders
      ADD CONSTRAINT subscription_cashfree_orders_discount_amount_paise_check
      CHECK (discount_amount_paise IS NULL OR discount_amount_paise >= 0);
  END IF;
END;
$constraints$;

CREATE INDEX IF NOT EXISTS subscription_cashfree_orders_agreement_revision_idx
  ON public.subscription_cashfree_orders(agreement_revision_id)
  WHERE agreement_revision_id IS NOT NULL;

-- Restrict direct deletion where hostel-linked history must survive. These
-- names/actions were checked in linked schema. Room/floor/bed FKs stay intact.
ALTER TABLE public.residents DROP CONSTRAINT IF EXISTS residents_hostel_id_fkey;
ALTER TABLE public.residents ADD CONSTRAINT residents_hostel_id_fkey
  FOREIGN KEY (hostel_id) REFERENCES public.hostels(id) ON DELETE RESTRICT;

ALTER TABLE public.payment_cycles DROP CONSTRAINT IF EXISTS payment_cycles_hostel_id_fkey;
ALTER TABLE public.payment_cycles ADD CONSTRAINT payment_cycles_hostel_id_fkey
  FOREIGN KEY (hostel_id) REFERENCES public.hostels(id) ON DELETE RESTRICT;

ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_hostel_id_fkey;
ALTER TABLE public.payments ADD CONSTRAINT payments_hostel_id_fkey
  FOREIGN KEY (hostel_id) REFERENCES public.hostels(id) ON DELETE RESTRICT;

ALTER TABLE public.activity_logs DROP CONSTRAINT IF EXISTS activity_logs_hostel_id_fkey;
ALTER TABLE public.activity_logs ADD CONSTRAINT activity_logs_hostel_id_fkey
  FOREIGN KEY (hostel_id) REFERENCES public.hostels(id) ON DELETE RESTRICT;

ALTER TABLE public.hostel_subscriptions DROP CONSTRAINT IF EXISTS hostel_subscriptions_hostel_id_fkey;
ALTER TABLE public.hostel_subscriptions ADD CONSTRAINT hostel_subscriptions_hostel_id_fkey
  FOREIGN KEY (hostel_id) REFERENCES public.hostels(id) ON DELETE RESTRICT;

ALTER TABLE public.subscription_payment_submissions
  DROP CONSTRAINT IF EXISTS subscription_payment_submissions_hostel_id_fkey;
ALTER TABLE public.subscription_payment_submissions
  ADD CONSTRAINT subscription_payment_submissions_hostel_id_fkey
  FOREIGN KEY (hostel_id) REFERENCES public.hostels(id) ON DELETE RESTRICT;

ALTER TABLE public.subscription_cashfree_orders
  DROP CONSTRAINT IF EXISTS subscription_cashfree_orders_hostel_id_fkey;
ALTER TABLE public.subscription_cashfree_orders
  ADD CONSTRAINT subscription_cashfree_orders_hostel_id_fkey
  FOREIGN KEY (hostel_id) REFERENCES public.hostels(id) ON DELETE RESTRICT;

ALTER TABLE public.subscription_reminder_deliveries
  DROP CONSTRAINT IF EXISTS subscription_reminder_deliveries_hostel_id_fkey;
ALTER TABLE public.subscription_reminder_deliveries
  ADD CONSTRAINT subscription_reminder_deliveries_hostel_id_fkey
  FOREIGN KEY (hostel_id) REFERENCES public.hostels(id) ON DELETE RESTRICT;

ALTER TABLE public.subscription_discounts
  DROP CONSTRAINT IF EXISTS subscription_discounts_hostel_id_fkey;
ALTER TABLE public.subscription_discounts
  ADD CONSTRAINT subscription_discounts_hostel_id_fkey
  FOREIGN KEY (hostel_id) REFERENCES public.hostels(id) ON DELETE RESTRICT;

ALTER TABLE public.hostel_subscription_price_overrides
  DROP CONSTRAINT IF EXISTS hostel_subscription_price_overrides_hostel_id_fkey;
ALTER TABLE public.hostel_subscription_price_overrides
  ADD CONSTRAINT hostel_subscription_price_overrides_hostel_id_fkey
  FOREIGN KEY (hostel_id) REFERENCES public.hostels(id) ON DELETE RESTRICT;

ALTER TABLE public.join_requests
  DROP CONSTRAINT IF EXISTS join_requests_hostel_id_fkey;
ALTER TABLE public.join_requests
  ADD CONSTRAINT join_requests_hostel_id_fkey
  FOREIGN KEY (hostel_id) REFERENCES public.hostels(id) ON DELETE RESTRICT;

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
    RAISE EXCEPTION 'Cannot delete hostel: bed inventory exists.'
      USING ERRCODE = '23503';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.rooms r
    LEFT JOIN public.floors f ON f.id = r.floor_id
    WHERE r.hostel_id = OLD.id OR f.hostel_id = OLD.id
  ) THEN
    RAISE EXCEPTION 'Cannot delete hostel: rooms exist.'
      USING ERRCODE = '23503';
  END IF;

  IF EXISTS (SELECT 1 FROM public.floors WHERE hostel_id = OLD.id) THEN
    RAISE EXCEPTION 'Cannot delete hostel: floors exist.'
      USING ERRCODE = '23503';
  END IF;

  IF EXISTS (SELECT 1 FROM public.owner_notes WHERE hostel_id = OLD.id) THEN
    RAISE EXCEPTION 'Cannot delete hostel: owner notes exist.'
      USING ERRCODE = '23503';
  END IF;

  IF EXISTS (SELECT 1 FROM public.hostel_error_reports WHERE hostel_id = OLD.id) THEN
    RAISE EXCEPTION 'Cannot delete hostel: error reports exist.'
      USING ERRCODE = '23503';
  END IF;

  IF EXISTS (SELECT 1 FROM public.onboarding WHERE hostel_id = OLD.id) THEN
    RAISE EXCEPTION 'Cannot delete hostel: onboarding records exist.'
      USING ERRCODE = '23503';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.resident_photo_uploads upload
    LEFT JOIN public.residents resident ON resident.id = upload.resident_id
    WHERE upload.hostel_id = OLD.id OR resident.hostel_id = OLD.id
  ) THEN
    RAISE EXCEPTION 'Cannot delete hostel: resident-photo uploads exist.'
      USING ERRCODE = '23503';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.join_photo_upload_intents intent
    LEFT JOIN public.join_requests request ON request.id = intent.request_id
    WHERE intent.hostel_id = OLD.id OR request.hostel_id = OLD.id
  ) THEN
    RAISE EXCEPTION 'Cannot delete hostel: join-photo upload intents exist.'
      USING ERRCODE = '23503';
  END IF;

  IF EXISTS (SELECT 1 FROM public.bed_layout_templates WHERE hostel_id = OLD.id) THEN
    RAISE EXCEPTION 'Cannot delete hostel: bed-layout templates exist.'
      USING ERRCODE = '23503';
  END IF;

  IF EXISTS (SELECT 1 FROM public.residents WHERE hostel_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.payment_cycles WHERE hostel_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.payments WHERE hostel_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.activity_logs WHERE hostel_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.subscription_payment_submissions WHERE hostel_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.subscription_cashfree_orders WHERE hostel_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.subscription_reminder_deliveries WHERE hostel_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.subscription_discounts WHERE hostel_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.hostel_subscription_price_overrides WHERE hostel_id = OLD.id)
     OR EXISTS (SELECT 1 FROM public.join_requests WHERE hostel_id = OLD.id)
     OR EXISTS (
       SELECT 1
       FROM public.hostel_subscription_agreements a
       JOIN public.hostel_subscription_agreement_revisions r ON r.agreement_id = a.id
       WHERE a.hostel_id = OLD.id
     )
     OR EXISTS (
       SELECT 1
       FROM public.subscription_admin_audit audit_row
       WHERE audit_row.entity_id = OLD.id
          OR audit_row.entity_id IN (
            SELECT s.id FROM public.hostel_subscriptions s WHERE s.hostel_id = OLD.id
          )
     )
     OR EXISTS (
       SELECT 1
       FROM public.hostel_subscriptions s
       WHERE s.hostel_id = OLD.id
         AND (
           s.status NOT IN ('trialing', 'expired')
           OR s.plan_id IS NOT NULL
           OR s.current_period_start IS NOT NULL
           OR s.current_period_end IS NOT NULL
           OR s.billing_period IS NOT NULL
           OR s.billing_period_months IS NOT NULL
           OR s.effective_amount_inr IS NOT NULL
           OR s.recurring_amount_inr IS NOT NULL
           OR s.pricing_bed_count IS NOT NULL
           OR s.scheduled_plan_id IS NOT NULL
           OR s.admin_assigned_plan_id IS NOT NULL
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

DROP TRIGGER IF EXISTS hostels_guard_delete_with_history ON public.hostels;
CREATE TRIGGER hostels_guard_delete_with_history
  BEFORE DELETE ON public.hostels
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_hostel_delete_with_history();

-- Service-role-only table access. Lifecycle updates go through the RPC above.
ALTER TABLE public.hostel_subscription_agreements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hostel_subscription_agreement_revisions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.hostel_subscription_agreements,
  public.hostel_subscription_agreement_revisions
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.hostel_subscription_agreements TO service_role;
GRANT UPDATE (enabled) ON public.hostel_subscription_agreements TO service_role;
GRANT SELECT, INSERT ON public.hostel_subscription_agreement_revisions TO service_role;

DROP POLICY IF EXISTS hostel_agreements_service_role_all
  ON public.hostel_subscription_agreements;
CREATE POLICY hostel_agreements_service_role_all
  ON public.hostel_subscription_agreements
  FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS hostel_agreement_revisions_service_role_all
  ON public.hostel_subscription_agreement_revisions;
CREATE POLICY hostel_agreement_revisions_service_role_all
  ON public.hostel_subscription_agreement_revisions
  FOR ALL TO service_role USING (true) WITH CHECK (true);

REVOKE ALL ON FUNCTION public.subscription_agreement_charges_valid(jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.subscription_agreement_charges_valid(jsonb)
  TO service_role;

REVOKE ALL ON FUNCTION public.guard_hostel_subscription_agreement_revision()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.guard_hostel_subscription_agreement_enabled()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.transition_hostel_subscription_agreement_revision(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.transition_hostel_subscription_agreement_revision(uuid, uuid, text)
  TO service_role;
COMMENT ON FUNCTION public.transition_hostel_subscription_agreement_revision(uuid, uuid, text)
  IS 'Service-role-only lifecycle operation. Calling backend must authorize the admin; never expose service-role credentials to clients.';

REVOKE ALL ON FUNCTION public.guard_hostel_delete_with_history()
  FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
