-- Apply one-time discounts to a single open billing cycle while keeping rent
-- payments and future cycle amounts unchanged.
-- Rollback: only after confirming no cycle discounts were recorded, restore the
-- six-argument RPC from migration 050 and _refresh_cycle_status from migration 048, then drop
-- payment_recording_requests.discount_cycle_id, payment_recording_requests.discount_amount,
-- and payment_cycles.discount_amount.

ALTER TABLE public.payment_cycles
  ADD COLUMN IF NOT EXISTS discount_amount integer NOT NULL DEFAULT 0
  CHECK (discount_amount >= 0 AND discount_amount <= total_amount);

ALTER TABLE public.payment_recording_requests
  ADD COLUMN IF NOT EXISTS discount_cycle_id uuid REFERENCES public.payment_cycles(id),
  ADD COLUMN IF NOT EXISTS discount_amount integer NOT NULL DEFAULT 0
  CHECK (discount_amount >= 0);

CREATE OR REPLACE FUNCTION public._refresh_cycle_status(p_cycle_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_paid integer;
  v_discount integer;
  v_total integer;
  v_due_date date;
  v_today_ist date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  SELECT paid_amount, discount_amount, total_amount, due_date
    INTO v_paid, v_discount, v_total, v_due_date
  FROM public.payment_cycles
  WHERE id = p_cycle_id;

  UPDATE public.payment_cycles
  SET status = CASE
    WHEN v_paid + v_discount >= v_total THEN 'paid'::public.payment_status
    WHEN v_due_date < v_today_ist THEN 'late'::public.payment_status
    WHEN v_paid > 0 THEN 'partial'::public.payment_status
    ELSE 'pending'::public.payment_status
  END,
  updated_at = now()
  WHERE id = p_cycle_id;
END;
$function$;

-- Avoid an ambiguous PostgREST call between the old and new defaulted signatures.
DROP FUNCTION public.record_resident_payment(uuid, uuid, integer, public.payment_method, date, text);

CREATE FUNCTION public.record_resident_payment(
  p_request_id uuid,
  p_resident_id uuid,
  p_amount integer,
  p_method public.payment_method,
  p_paid_on date DEFAULT ((now() AT TIME ZONE 'Asia/Kolkata')::date),
  p_notes text DEFAULT NULL,
  p_discount_cycle_id uuid DEFAULT NULL,
  p_discount_amount integer DEFAULT 0
)
RETURNS uuid[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_owner_id uuid := auth.uid();
  v_hostel_id uuid;
  v_request public.payment_recording_requests%ROWTYPE;
  v_cycle public.payment_cycles%ROWTYPE;
  v_cycle_ids uuid[] := ARRAY[]::uuid[];
  v_payment_ids uuid[] := ARRAY[]::uuid[];
  v_outstanding integer := 0;
  v_remaining integer;
  v_allocated integer;
  v_payment_id uuid;
  v_target_balance integer;
  v_today_ist date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  IF v_owner_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL OR p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'A request ID and positive payment amount are required.' USING ERRCODE = '22023';
  END IF;
  IF p_discount_amount IS NULL OR p_discount_amount < 0
     OR (p_discount_amount > 0 AND p_discount_cycle_id IS NULL)
     OR (p_discount_cycle_id IS NOT NULL AND p_discount_amount = 0) THEN
    RAISE EXCEPTION 'A cycle discount requires a target cycle and a positive amount.' USING ERRCODE = '22023';
  END IF;

  SELECT r.hostel_id INTO v_hostel_id
  FROM public.residents r
  WHERE r.id = p_resident_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Resident not found.' USING ERRCODE = 'P0009';
  END IF;
  IF NOT public.user_can_write_hostel(v_hostel_id) THEN
    RAISE EXCEPTION 'Access denied.' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.payment_recording_requests (
    owner_id, request_id, resident_id, hostel_id, amount, method, paid_on, notes,
    discount_cycle_id, discount_amount
  ) VALUES (
    v_owner_id, p_request_id, p_resident_id, v_hostel_id, p_amount, p_method,
    COALESCE(p_paid_on, v_today_ist), p_notes, p_discount_cycle_id, p_discount_amount
  ) ON CONFLICT (owner_id, request_id) DO NOTHING;

  SELECT * INTO v_request
  FROM public.payment_recording_requests
  WHERE owner_id = v_owner_id AND request_id = p_request_id
  FOR UPDATE;

  IF v_request.resident_id IS DISTINCT FROM p_resident_id
     OR v_request.hostel_id IS DISTINCT FROM v_hostel_id
     OR v_request.amount IS DISTINCT FROM p_amount
     OR v_request.method IS DISTINCT FROM p_method
     OR v_request.paid_on IS DISTINCT FROM COALESCE(p_paid_on, v_today_ist)
     OR v_request.notes IS DISTINCT FROM p_notes
     OR v_request.discount_cycle_id IS DISTINCT FROM p_discount_cycle_id
     OR v_request.discount_amount IS DISTINCT FROM p_discount_amount THEN
    RAISE EXCEPTION 'Request ID was already used with different payment details.' USING ERRCODE = '22023';
  END IF;

  IF v_request.payment_ids IS NOT NULL THEN
    RETURN v_request.payment_ids;
  END IF;

  -- Lock open cycles before calculating balances or allocating payments.
  FOR v_cycle IN
    SELECT pc.*
    FROM public.payment_cycles pc
    WHERE pc.resident_id = p_resident_id
      AND pc.status IN ('pending', 'partial', 'late', 'overdue')
      AND pc.paid_amount + pc.discount_amount < pc.total_amount
    ORDER BY pc.due_date, pc.cycle_start, pc.id
    FOR UPDATE
  LOOP
    v_cycle_ids := array_append(v_cycle_ids, v_cycle.id);
    v_outstanding := v_outstanding + (v_cycle.total_amount - v_cycle.paid_amount - v_cycle.discount_amount);
  END LOOP;

  IF cardinality(v_cycle_ids) = 0 OR v_outstanding = 0 THEN
    RAISE EXCEPTION 'No outstanding rent balance for this resident.' USING ERRCODE = 'P0008';
  END IF;

  IF p_discount_cycle_id IS NOT NULL THEN
    SELECT pc.* INTO v_cycle
    FROM public.payment_cycles pc
    WHERE pc.id = p_discount_cycle_id
      AND pc.id = ANY(v_cycle_ids);
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Selected cycle has no outstanding balance.' USING ERRCODE = 'P0008';
    END IF;
    IF v_cycle.cycle_start > v_today_ist OR v_cycle.cycle_end < v_today_ist THEN
      RAISE EXCEPTION 'Discount can only be applied to the current billing cycle.' USING ERRCODE = '22023';
    END IF;

    v_target_balance := v_cycle.total_amount - v_cycle.paid_amount - v_cycle.discount_amount;
    IF p_amount + p_discount_amount <> v_target_balance THEN
      RAISE EXCEPTION 'Payment plus discount must clear the selected cycle balance.' USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.payments (
      cycle_id, resident_id, hostel_id, amount, method, paid_on, recorded_by, notes
    ) VALUES (
      v_cycle.id, p_resident_id, v_hostel_id, p_amount, p_method,
      COALESCE(p_paid_on, v_today_ist), v_owner_id,
      CASE WHEN p_discount_amount > 0
        THEN concat_ws(' · ', NULLIF(p_notes, ''), 'Cycle discount ₹' || p_discount_amount)
        ELSE p_notes
      END
    ) RETURNING id INTO v_payment_id;
    v_payment_ids := array_append(v_payment_ids, v_payment_id);

    UPDATE public.payment_cycles
    SET discount_amount = discount_amount + p_discount_amount
    WHERE id = v_cycle.id;
    PERFORM public._refresh_cycle_status(v_cycle.id);
  ELSE
    IF p_amount > v_outstanding THEN
      RAISE EXCEPTION 'Payment exceeds the outstanding rent balance.' USING ERRCODE = '22023';
    END IF;

    v_remaining := p_amount;
    FOR v_cycle IN
      SELECT pc.*
      FROM public.payment_cycles pc
      WHERE pc.id = ANY(v_cycle_ids)
      ORDER BY pc.due_date, pc.cycle_start, pc.id
      FOR UPDATE
    LOOP
      EXIT WHEN v_remaining = 0;
      v_allocated := LEAST(v_remaining, v_cycle.total_amount - v_cycle.paid_amount - v_cycle.discount_amount);
      IF v_allocated <= 0 THEN CONTINUE; END IF;

      INSERT INTO public.payments (
        cycle_id, resident_id, hostel_id, amount, method, paid_on, recorded_by, notes
      ) VALUES (
        v_cycle.id, p_resident_id, v_hostel_id, v_allocated, p_method,
        COALESCE(p_paid_on, v_today_ist), v_owner_id, p_notes
      ) RETURNING id INTO v_payment_id;

      v_payment_ids := array_append(v_payment_ids, v_payment_id);
      v_remaining := v_remaining - v_allocated;
    END LOOP;

    IF v_remaining <> 0 THEN
      RAISE EXCEPTION 'Payment allocation did not settle the requested amount.';
    END IF;
  END IF;

  UPDATE public.payment_recording_requests
  SET payment_ids = v_payment_ids
  WHERE owner_id = v_owner_id AND request_id = p_request_id;

  PERFORM public._log_activity(
    v_hostel_id,
    'payment_recorded',
    'resident',
    p_resident_id,
    jsonb_build_object(
      'amount', p_amount,
      'method', p_method,
      'paid_on', COALESCE(p_paid_on, v_today_ist),
      'discount_amount', p_discount_amount,
      'discount_cycle_id', p_discount_cycle_id,
      'payment_ids', v_payment_ids
    )
  );

  RETURN v_payment_ids;
END;
$function$;

REVOKE ALL ON FUNCTION public.record_resident_payment(
  uuid, uuid, integer, public.payment_method, date, text, uuid, integer
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_resident_payment(
  uuid, uuid, integer, public.payment_method, date, text, uuid, integer
) TO authenticated;

-- Include cycle discounts in dashboard outstanding-balance KPIs.
DO $dashboard_discount$
DECLARE
  v_definition text;
  v_old text := 'SUM(total_amount - paid_amount)';
BEGIN
  v_definition := pg_get_functiondef('public.get_dashboard_stats(uuid)'::regprocedure);
  IF position(v_old IN v_definition) = 0 THEN
    RAISE EXCEPTION 'get_dashboard_stats balance expression changed; review before applying discount support';
  END IF;
  EXECUTE replace(v_definition, v_old, 'SUM(total_amount - paid_amount - discount_amount)');
END;
$dashboard_discount$;

NOTIFY pgrst, 'reload schema';
