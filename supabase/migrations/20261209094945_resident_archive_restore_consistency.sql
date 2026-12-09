-- Keep archived residents out of active-bed constraints while preserving
-- the exact lifecycle state needed for a safe restore.
ALTER TABLE public.residents
  ADD COLUMN IF NOT EXISTS archived_from_status public.resident_status;

COMMENT ON COLUMN public.residents.archived_from_status IS
  'Resident lifecycle status immediately before archival; used to restore status and bed occupancy safely.';

CREATE OR REPLACE FUNCTION public.archive_resident(
  p_resident_id uuid,
  p_reason text DEFAULT NULL::text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_resident public.residents%ROWTYPE;
  v_reason   TEXT;
BEGIN
  SELECT *
    INTO v_resident
    FROM public.residents
   WHERE id = p_resident_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Resident % not found.', p_resident_id
      USING ERRCODE = 'P0009';
  END IF;

  IF NOT public.user_can_write_hostel(v_resident.hostel_id) THEN
    RAISE EXCEPTION 'Access denied.' USING ERRCODE = '42501';
  END IF;

  IF v_resident.deleted_at IS NOT NULL OR v_resident.status = 'archived' THEN
    RAISE EXCEPTION 'Resident % is already archived.', p_resident_id
      USING ERRCODE = 'P0009';
  END IF;

  v_reason := COALESCE(p_reason, 'Resident archived by owner');

  -- Status change removes the resident from active-bed uniqueness constraints.
  -- Financial rows are intentionally untouched.
  UPDATE public.residents
     SET status = 'archived'::public.resident_status,
         archived_from_status = v_resident.status,
         deleted_at = NOW()
   WHERE id = p_resident_id;

  -- Archived residents never hold a bed, regardless of their previous state.
  IF v_resident.bed_id IS NOT NULL THEN
    UPDATE public.beds
       SET status = 'vacant'::public.bed_status
     WHERE id = v_resident.bed_id
       AND hostel_id = v_resident.hostel_id;
  END IF;

  PERFORM public._log_activity(
    v_resident.hostel_id,
    'resident_archived',
    'resident',
    p_resident_id,
    jsonb_build_object(
      'reason', v_reason,
      'previous_status', v_resident.status,
      'payment_history_preserved', true
    )
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.restore_resident(p_resident_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_resident public.residents%ROWTYPE;
  v_restore_status public.resident_status;
  v_bed_status public.bed_status;
BEGIN
  SELECT *
    INTO v_resident
    FROM public.residents
   WHERE id = p_resident_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Resident % not found.', p_resident_id
      USING ERRCODE = 'P0009';
  END IF;

  IF NOT public.user_can_write_hostel(v_resident.hostel_id) THEN
    RAISE EXCEPTION 'Access denied.' USING ERRCODE = '42501';
  END IF;

  IF v_resident.deleted_at IS NULL THEN
    RAISE EXCEPTION 'Resident % is not archived.', p_resident_id
      USING ERRCODE = 'P0009';
  END IF;

  -- Older archived records predate archived_from_status. Their stored status
  -- remains the best available source for restoring them.
  v_restore_status := COALESCE(
    v_resident.archived_from_status,
    CASE
      WHEN v_resident.status = 'archived'::public.resident_status
        THEN 'left'::public.resident_status
      ELSE v_resident.status
    END
  );

  IF v_restore_status NOT IN (
    'active'::public.resident_status,
    'reserved'::public.resident_status,
    'left'::public.resident_status
  ) THEN
    RAISE EXCEPTION 'Resident % has an unsupported archived status.', p_resident_id
      USING ERRCODE = '22023';
  END IF;

  -- Active/reserved restores must reacquire their original bed atomically.
  IF v_restore_status IN (
    'active'::public.resident_status,
    'reserved'::public.resident_status
  ) THEN
    IF v_resident.bed_id IS NULL THEN
      RAISE EXCEPTION 'Resident % has no bed assigned and cannot be restored as %.',
        p_resident_id, v_restore_status
        USING ERRCODE = '23514';
    END IF;

    SELECT status
      INTO v_bed_status
      FROM public.beds
     WHERE id = v_resident.bed_id
       AND hostel_id = v_resident.hostel_id
     FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'The resident''s original bed no longer exists.'
        USING ERRCODE = '23503';
    END IF;

    IF v_bed_status <> 'vacant'::public.bed_status
       OR EXISTS (
         SELECT 1
           FROM public.residents current_resident
          WHERE current_resident.bed_id = v_resident.bed_id
            AND current_resident.id <> v_resident.id
            AND current_resident.deleted_at IS NULL
            AND current_resident.status IN (
              'active'::public.resident_status,
              'reserved'::public.resident_status
            )
       ) THEN
      RAISE EXCEPTION 'The original bed is no longer vacant. Choose another bed before restoring this resident.'
        USING ERRCODE = '23505';
    END IF;
  END IF;

  UPDATE public.residents
     SET status = v_restore_status,
         deleted_at = NULL,
         archived_from_status = NULL
   WHERE id = p_resident_id;

  IF v_restore_status = 'active'::public.resident_status THEN
    UPDATE public.beds
       SET status = 'occupied'::public.bed_status
     WHERE id = v_resident.bed_id
       AND hostel_id = v_resident.hostel_id;
  ELSIF v_restore_status = 'reserved'::public.resident_status THEN
    UPDATE public.beds
       SET status = 'reserved'::public.bed_status
     WHERE id = v_resident.bed_id
       AND hostel_id = v_resident.hostel_id;
  END IF;

  PERFORM public._log_activity(
    v_resident.hostel_id,
    'resident_restored',
    'resident',
    p_resident_id,
    jsonb_build_object(
      'reason', 'Resident restored by owner',
      'restored_status', v_restore_status,
      'previous_status', v_resident.status
    )
  );
END;
$function$;
