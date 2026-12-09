-- Preserve the original joining date's day as the permanent anchor for
-- joining_based billing. A short month clamps only that month's start; the
-- following month returns to the original day (31 Jan -> 28 Feb -> 31 Mar).

CREATE OR REPLACE FUNCTION private.generate_cycles_for_hostel(p_hostel_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, pg_temp
AS $function$
DECLARE
  v_hostel public.hostels%ROWTYPE;
  v_resident RECORD;
  v_cycle_count integer;
  v_last_cycle_start date;
  v_new_cycle_start date;
  v_next_cycle_start date;
  v_new_cycle_end date;
  v_due_date date;
  v_today_ist date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_horizon date := (date_trunc('month', (now() AT TIME ZONE 'Asia/Kolkata')::date)
                      + interval '2 months - 1 day')::date;
  v_created_count integer := 0;
BEGIN
  SELECT * INTO v_hostel
  FROM public.hostels
  WHERE id = p_hostel_id;

  IF NOT FOUND THEN
    RETURN 0;
  END IF;

  FOR v_resident IN
    SELECT r.id, r.monthly_rent, r.join_date, r.vacating_date
    FROM public.residents r
    WHERE r.hostel_id = p_hostel_id
      AND r.status = 'active'
      AND r.deleted_at IS NULL
  LOOP
    SELECT count(*), max(pc.cycle_start)
      INTO v_cycle_count, v_last_cycle_start
    FROM public.payment_cycles pc
    WHERE pc.resident_id = v_resident.id;

    IF v_hostel.rent_cycle_type = 'joining_based' THEN
      IF v_cycle_count = 0 THEN
        IF date_trunc('month', v_resident.join_date)::date < date_trunc('month', v_today_ist)::date THEN
          -- Historical stays begin in the current IST month, retaining their
          -- original joining-day anchor even when this month is shorter.
          v_new_cycle_start := public._clamp_day_to_month(
            extract(year from v_today_ist)::integer,
            extract(month from v_today_ist)::integer,
            extract(day from v_resident.join_date)::integer
          );
        ELSE
          v_new_cycle_start := v_resident.join_date;
        END IF;
      ELSE
        -- Advance one calendar month, always clamping from the original
        -- joining date rather than from a previously clamped cycle start.
        v_next_cycle_start := (date_trunc('month', v_last_cycle_start) + interval '1 month')::date;
        v_new_cycle_start := public._clamp_day_to_month(
          extract(year from v_next_cycle_start)::integer,
          extract(month from v_next_cycle_start)::integer,
          extract(day from v_resident.join_date)::integer
        );
      END IF;

      -- End immediately before the next recurrence calculated from the same
      -- permanent anchor. This also handles a clamped historical first cycle.
      v_next_cycle_start := (date_trunc('month', v_new_cycle_start) + interval '1 month')::date;
      v_next_cycle_start := public._clamp_day_to_month(
        extract(year from v_next_cycle_start)::integer,
        extract(month from v_next_cycle_start)::integer,
        extract(day from v_resident.join_date)::integer
      );
      v_new_cycle_end := v_next_cycle_start - 1;
      v_due_date := v_new_cycle_start;
    ELSE
      -- monthly_fixed remains calendar-month based and is intentionally unchanged.
      IF v_cycle_count = 0 THEN
        v_new_cycle_start := date_trunc('month', v_today_ist)::date;
      ELSE
        v_new_cycle_start := (date_trunc('month', v_last_cycle_start) + interval '1 month')::date;
      END IF;

      v_new_cycle_end := (date_trunc('month', v_new_cycle_start)
                           + interval '1 month - 1 day')::date;
      v_due_date := public._compute_due_date(
        v_new_cycle_start,
        v_hostel.rent_cycle_type,
        v_hostel.rent_due_day
      );
    END IF;

    IF v_new_cycle_start > v_horizon
       OR (v_resident.vacating_date IS NOT NULL AND v_new_cycle_start > v_resident.vacating_date) THEN
      CONTINUE;
    END IF;

    INSERT INTO public.payment_cycles (
      resident_id, hostel_id, cycle_start, cycle_end, due_date, total_amount, status
    ) VALUES (
      v_resident.id, p_hostel_id, v_new_cycle_start, v_new_cycle_end,
      v_due_date, v_resident.monthly_rent, 'pending'
    )
    ON CONFLICT (resident_id, cycle_start) DO NOTHING;

    IF FOUND THEN
      v_created_count := v_created_count + 1;
    END IF;
  END LOOP;

  RETURN v_created_count;
END;
$function$;

-- Keep the existing add_resident RPC contract, including historical onboarding,
-- reserved residents, and monthly_fixed proration. Only joining_based first-cycle
-- end calculation changes: it uses the original p_join_date day as its anchor.
CREATE OR REPLACE FUNCTION public.add_resident(
  p_hostel_id uuid,
  p_room_id uuid,
  p_bed_id uuid,
  p_name text,
  p_phone text,
  p_monthly_rent integer,
  p_join_date date DEFAULT ((now() AT TIME ZONE 'Asia/Kolkata'::text))::date,
  p_security_deposit integer DEFAULT 0,
  p_is_deposit_paid boolean DEFAULT false,
  p_stay_duration_days integer DEFAULT NULL::integer,
  p_emergency_contact text DEFAULT NULL::text,
  p_aadhar_number text DEFAULT NULL::text,
  p_area_and_city text DEFAULT NULL::text,
  p_state text DEFAULT NULL::text,
  p_country text DEFAULT 'India'::text,
  p_is_reserved boolean DEFAULT false,
  p_skip_first_cycle boolean DEFAULT false,
  p_operational_cycle_start date DEFAULT NULL::date
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_new_resident_id uuid;
  v_hostel public.hostels%ROWTYPE;
  v_cycle_start date;
  v_cycle_end date;
  v_next_cycle_start date;
  v_due_date date;
  v_cycle_id uuid;
BEGIN
  IF NOT public.user_can_write_hostel(p_hostel_id) THEN
    RAISE EXCEPTION 'Access denied: you do not own hostel %', p_hostel_id
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_hostel FROM public.hostels WHERE id = p_hostel_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Hostel % not found', p_hostel_id USING ERRCODE = 'P0003';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.beds
    WHERE id = p_bed_id AND room_id = p_room_id AND hostel_id = p_hostel_id
  ) THEN
    RAISE EXCEPTION 'Bed % does not belong to room % in hostel %',
      p_bed_id, p_room_id, p_hostel_id USING ERRCODE = 'P0004';
  END IF;

  INSERT INTO public.residents (
    hostel_id, room_id, bed_id, name, phone,
    monthly_rent, join_date, security_deposit, is_deposit_paid,
    stay_duration_days, emergency_contact, aadhar_number,
    area_and_city, state, country, status
  )
  VALUES (
    p_hostel_id, p_room_id, p_bed_id, p_name, p_phone,
    p_monthly_rent, p_join_date, p_security_deposit, p_is_deposit_paid,
    p_stay_duration_days, p_emergency_contact, p_aadhar_number,
    NULLIF(TRIM(COALESCE(p_area_and_city, '')), ''),
    NULLIF(TRIM(COALESCE(p_state, '')), ''),
    COALESCE(p_country, 'India'),
    CASE WHEN p_is_reserved THEN 'reserved'::public.resident_status ELSE 'active'::public.resident_status END
  )
  RETURNING id INTO v_new_resident_id;

  IF p_is_reserved THEN
    PERFORM public._log_activity(
      p_hostel_id,
      'bed_reserved',
      'resident',
      v_new_resident_id,
      jsonb_build_object(
        'name', p_name,
        'phone', p_phone,
        'bed_id', p_bed_id,
        'reserved_for_future_occupancy', true
      )
    );
    RETURN v_new_resident_id;
  END IF;

  IF NOT p_skip_first_cycle THEN
    v_cycle_start := COALESCE(p_operational_cycle_start, p_join_date);

    IF v_hostel.rent_cycle_type = 'monthly_fixed' THEN
      v_cycle_start := DATE_TRUNC('month', COALESCE(p_operational_cycle_start, p_join_date))::DATE;
      v_cycle_end := (DATE_TRUNC('month', COALESCE(p_operational_cycle_start, p_join_date))
                      + INTERVAL '1 month' - INTERVAL '1 day')::DATE;

      DECLARE
        v_operational_ref DATE := COALESCE(p_operational_cycle_start, p_join_date);
        v_days_in_month INTEGER := EXTRACT(DAY FROM (
          DATE_TRUNC('month', COALESCE(p_operational_cycle_start, p_join_date))
          + INTERVAL '1 month' - INTERVAL '1 day'
        ))::INTEGER;
        v_days_remaining INTEGER;
        v_prorated_rent INTEGER;
      BEGIN
        v_days_remaining := v_days_in_month - EXTRACT(DAY FROM v_operational_ref)::INTEGER + 1;
        v_prorated_rent := ROUND((p_monthly_rent::NUMERIC / v_days_in_month) * v_days_remaining);
        IF EXTRACT(DAY FROM v_operational_ref)::INTEGER <= COALESCE(v_hostel.rent_due_day, 1) THEN
          v_prorated_rent := p_monthly_rent;
        END IF;

        v_due_date := public._compute_due_date(
          v_cycle_start,
          v_hostel.rent_cycle_type,
          v_hostel.rent_due_day
        );

        INSERT INTO public.payment_cycles (
          resident_id, hostel_id, cycle_start, cycle_end, due_date, total_amount, status
        )
        VALUES (
          v_new_resident_id, p_hostel_id, v_cycle_start, v_cycle_end,
          v_due_date, v_prorated_rent, 'pending'
        )
        RETURNING id INTO v_cycle_id;
      END;
    ELSE
      v_next_cycle_start := (DATE_TRUNC('month', v_cycle_start) + INTERVAL '1 month')::DATE;
      v_next_cycle_start := public._clamp_day_to_month(
        EXTRACT(YEAR FROM v_next_cycle_start)::INTEGER,
        EXTRACT(MONTH FROM v_next_cycle_start)::INTEGER,
        EXTRACT(DAY FROM p_join_date)::INTEGER
      );
      v_cycle_end := v_next_cycle_start - 1;
      v_due_date := v_cycle_start;

      INSERT INTO public.payment_cycles (
        resident_id, hostel_id, cycle_start, cycle_end, due_date, total_amount, status
      )
      VALUES (
        v_new_resident_id, p_hostel_id, v_cycle_start, v_cycle_end,
        v_due_date, p_monthly_rent, 'pending'
      )
      RETURNING id INTO v_cycle_id;
    END IF;
  END IF;

  PERFORM public._log_activity(
    p_hostel_id,
    'resident_added',
    'resident',
    v_new_resident_id,
    jsonb_build_object('name', p_name, 'phone', p_phone, 'bed_id', p_bed_id, 'first_cycle_id', v_cycle_id)
  );

  RETURN v_new_resident_id;
END;
$function$;

-- Reserved residents get their first joining-based cycle only on confirmed
-- move-in. Use the confirmed date as the permanent anchor for that stay.
CREATE OR REPLACE FUNCTION public.confirm_move_in(
  p_resident_id uuid,
  p_confirmed_date date DEFAULT ((now() AT TIME ZONE 'Asia/Kolkata'::text))::date
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_resident public.residents%ROWTYPE;
  v_hostel public.hostels%ROWTYPE;
  v_cycle_start date;
  v_cycle_end date;
  v_next_cycle_start date;
  v_due_date date;
  v_cycle_id uuid;
BEGIN
  SELECT * INTO v_resident
  FROM public.residents
  WHERE id = p_resident_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Resident % not found', p_resident_id USING ERRCODE = 'P0009';
  END IF;

  IF NOT public.user_can_write_hostel(v_resident.hostel_id) THEN
    RAISE EXCEPTION 'Access denied: you do not own this hostel' USING ERRCODE = '42501';
  END IF;

  IF v_resident.status <> 'reserved' THEN
    RAISE EXCEPTION 'Resident % is not reserved (current status: %)', p_resident_id, v_resident.status
      USING ERRCODE = 'P0016';
  END IF;

  SELECT * INTO v_hostel
  FROM public.hostels
  WHERE id = v_resident.hostel_id;

  IF EXISTS (
    SELECT 1
    FROM public.residents
    WHERE bed_id = v_resident.bed_id
      AND status = 'active'
      AND id <> v_resident.id
  ) THEN
    RAISE EXCEPTION 'Bed % already has active resident', v_resident.bed_id
      USING ERRCODE = 'P0017';
  END IF;

  UPDATE public.residents
  SET status = 'active',
      confirmed_at = NOW(),
      join_date = p_confirmed_date,
      updated_at = NOW()
  WHERE id = p_resident_id;

  v_cycle_start := p_confirmed_date;
  IF v_hostel.rent_cycle_type = 'joining_based' THEN
    v_next_cycle_start := (DATE_TRUNC('month', v_cycle_start) + INTERVAL '1 month')::DATE;
    v_next_cycle_start := public._clamp_day_to_month(
      EXTRACT(YEAR FROM v_next_cycle_start)::INTEGER,
      EXTRACT(MONTH FROM v_next_cycle_start)::INTEGER,
      EXTRACT(DAY FROM p_confirmed_date)::INTEGER
    );
    v_cycle_end := v_next_cycle_start - 1;
  ELSE
    -- Preserve the existing non-joining-based behavior.
    v_cycle_end := (v_cycle_start + INTERVAL '1 month' - INTERVAL '1 day')::DATE;
  END IF;
  v_due_date := v_cycle_start;

  INSERT INTO public.payment_cycles (
    resident_id, hostel_id, cycle_start, cycle_end, due_date, total_amount, status
  ) VALUES (
    p_resident_id, v_resident.hostel_id, v_cycle_start, v_cycle_end,
    v_due_date, v_resident.monthly_rent, 'pending'
  )
  RETURNING id INTO v_cycle_id;

  PERFORM public._log_activity(
    v_resident.hostel_id,
    'resident_confirmed_move_in',
    'resident',
    p_resident_id,
    jsonb_build_object(
      'name', v_resident.name,
      'confirmed_date', p_confirmed_date,
      'bed_id', v_resident.bed_id,
      'first_cycle_id', v_cycle_id
    )
  );

  RETURN p_resident_id;
END;
$function$;

COMMENT ON FUNCTION public.add_resident(
  uuid, uuid, uuid, text, text, integer, date, integer, boolean,
  integer, text, text, text, text, text, boolean, boolean, date
) IS 'Atomically add a resident and create the first payment cycle. joining_based keeps the original join-date day as the recurring anchor; monthly_fixed retains calendar-month proration.';

COMMENT ON FUNCTION public.confirm_move_in(uuid, date) IS
  'Atomically confirm a reserved resident and create the first payment cycle. joining_based uses the confirmed move-in day as the permanent billing anchor.';

-- Late tagging must agree with _refresh_cycle_status: discounts settle balances too.
-- Also repair an overdue row whose stored status says paid despite an open balance.
CREATE OR REPLACE FUNCTION public.tag_late_cycles()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_updated_count integer;
  v_today_ist date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  UPDATE public.payment_cycles
  SET status = CASE
        WHEN paid_amount + COALESCE(discount_amount, 0) >= total_amount THEN 'paid'::public.payment_status
        ELSE 'late'::public.payment_status
      END,
      updated_at = now()
  WHERE due_date < v_today_ist
    AND (
      status IN ('pending', 'partial', 'late', 'overdue')
      OR paid_amount + COALESCE(discount_amount, 0) < total_amount
    );

  GET DIAGNOSTICS v_updated_count = ROW_COUNT;
  RETURN v_updated_count;
END;
$function$;
