-- Persist optional stay length and applicant question on the request.
ALTER TABLE public.join_requests
  ADD COLUMN IF NOT EXISTS stay_duration_days INTEGER
    CHECK (stay_duration_days IS NULL OR stay_duration_days BETWEEN 1 AND 36500),
  ADD COLUMN IF NOT EXISTS additional_question TEXT
    CHECK (additional_question IS NULL OR length(additional_question) <= 1000);

-- Version the RPC so deployed older Edge Functions keep using their original signature.
CREATE OR REPLACE FUNCTION public.create_join_request_with_photo_intent_v2(
  p_upload_id UUID,
  p_token_hash TEXT,
  p_request_id UUID,
  p_hostel_id UUID,
  p_name TEXT,
  p_phone TEXT,
  p_emergency_contact TEXT DEFAULT NULL,
  p_occupation TEXT DEFAULT NULL,
  p_preferred_room TEXT DEFAULT NULL,
  p_aadhar_number TEXT DEFAULT NULL,
  p_photo_path TEXT DEFAULT NULL,
  p_area_and_city TEXT DEFAULT NULL,
  p_state TEXT DEFAULT NULL,
  p_country TEXT DEFAULT 'India',
  p_preferred_sharing TEXT DEFAULT NULL,
  p_stay_duration_days INTEGER DEFAULT NULL,
  p_additional_question TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  u public.join_photo_upload_intents%ROWTYPE;
BEGIN
  IF NOT public.hostel_accepts_public_join(p_hostel_id) THEN
    RAISE EXCEPTION 'Hostel not found or not accepting join requests.' USING ERRCODE = 'P0003';
  END IF;
  IF p_stay_duration_days IS NOT NULL AND p_stay_duration_days NOT BETWEEN 1 AND 36500 THEN
    RAISE EXCEPTION 'Stay duration must be between 1 and 36500 days.' USING ERRCODE = '22023';
  END IF;
  IF length(COALESCE(p_additional_question, '')) > 1000 THEN
    RAISE EXCEPTION 'Additional question must be 1000 characters or fewer.' USING ERRCODE = '22023';
  END IF;

  IF p_upload_id IS NOT NULL THEN
    SELECT * INTO u FROM public.join_photo_upload_intents WHERE id = p_upload_id FOR UPDATE;
    IF NOT FOUND OR u.consumed_at IS NOT NULL OR u.aborted_at IS NOT NULL OR u.expires_at <= NOW()
      OR u.token_hash IS DISTINCT FROM p_token_hash OR u.hostel_id <> p_hostel_id
      OR u.request_id <> p_request_id OR u.final_object_key IS DISTINCT FROM p_photo_path THEN
      RAISE EXCEPTION 'Upload intent expired or invalid.' USING ERRCODE = '42501';
    END IF;
  ELSIF p_photo_path IS NOT NULL THEN
    RAISE EXCEPTION 'Photo requires a valid upload intent.' USING ERRCODE = '42501';
  END IF;

  IF p_photo_path IS NOT NULL AND p_photo_path !~ ('^join-requests/' || p_hostel_id::TEXT || '/' || p_request_id::TEXT || '/[0-9a-f-]+\.(jpg|png|webp)$') THEN
    RAISE EXCEPTION 'Invalid join photo key.' USING ERRCODE = '22023';
  END IF;

  -- The DB trigger permits verified photo keys only within this transaction.
  PERFORM set_config('app.approve_join_request_photo', 'on', true);

  INSERT INTO public.join_requests (
    id, hostel_id, name, phone, emergency_contact, occupation, preferred_room,
    aadhar_number, photo_path, area_and_city, state, country, preferred_sharing,
    stay_duration_days, additional_question
  ) VALUES (
    p_request_id, p_hostel_id, TRIM(p_name), TRIM(p_phone),
    NULLIF(TRIM(COALESCE(p_emergency_contact, '')), ''),
    NULLIF(TRIM(COALESCE(p_occupation, '')), ''),
    NULLIF(TRIM(COALESCE(p_preferred_room, '')), ''),
    NULLIF(TRIM(COALESCE(p_aadhar_number, '')), ''), p_photo_path,
    NULLIF(TRIM(COALESCE(p_area_and_city, '')), ''),
    NULLIF(TRIM(COALESCE(p_state, '')), ''), COALESCE(p_country, 'India'),
    NULLIF(TRIM(COALESCE(p_preferred_sharing, '')), ''), p_stay_duration_days,
    NULLIF(TRIM(COALESCE(p_additional_question, '')), '')
  );

  IF p_upload_id IS NOT NULL THEN
    UPDATE public.join_photo_upload_intents SET consumed_at = NOW() WHERE id = p_upload_id;
    PERFORM public.enqueue_r2_photo_delete(u.object_key, 'join_staging_promoted');
  END IF;
  PERFORM public._log_activity(p_hostel_id, 'join_request_submitted', 'join_request', p_request_id,
    jsonb_build_object('preferred_sharing', p_preferred_sharing, 'stay_duration_days', p_stay_duration_days));
  RETURN p_request_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_join_request_with_photo_intent_v2(
  UUID, TEXT, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_join_request_with_photo_intent_v2(
  UUID, TEXT, UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, INTEGER, TEXT
) TO service_role;

NOTIFY pgrst, 'reload schema';
