-- Keep photo-upload maintenance independent of future public traffic.
-- The five-minute resident-photo cleanup worker invokes this RPC already.
CREATE OR REPLACE FUNCTION public.cleanup_abandoned_photo_uploads()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_deleted_count INTEGER := 0;
  v_rows INTEGER := 0;
  r RECORD;
BEGIN
  FOR r IN
    SELECT id, object_key, final_object_key
      FROM public.join_photo_upload_intents
     WHERE consumed_at IS NULL
       AND expires_at < NOW() - INTERVAL '24 hours'
     ORDER BY expires_at
     LIMIT 200
     FOR UPDATE SKIP LOCKED
  LOOP
    DELETE FROM public.join_photo_upload_intents WHERE id = r.id;
    PERFORM public.enqueue_r2_photo_delete(r.object_key, 'abandoned_join_upload');
    IF r.final_object_key IS NOT NULL THEN
      PERFORM public.enqueue_r2_photo_delete(r.final_object_key, 'abandoned_join_upload');
    END IF;
    v_deleted_count := v_deleted_count + 1;
  END LOOP;

  FOR r IN
    SELECT id, object_key, final_object_key
      FROM public.resident_photo_uploads
     WHERE consumed_at IS NULL
       AND expires_at < NOW() - INTERVAL '24 hours'
     ORDER BY expires_at
     LIMIT 200
     FOR UPDATE SKIP LOCKED
  LOOP
    DELETE FROM public.resident_photo_uploads WHERE id = r.id;
    PERFORM public.enqueue_r2_photo_delete(r.object_key, 'abandoned_resident_upload');
    IF r.final_object_key IS NOT NULL THEN
      PERFORM public.enqueue_r2_photo_delete(r.final_object_key, 'abandoned_resident_upload');
    END IF;
    v_deleted_count := v_deleted_count + 1;
  END LOOP;

  -- Keep consumed intents briefly for diagnostics/idempotency, then discard.
  DELETE FROM public.join_photo_upload_intents
   WHERE consumed_at IS NOT NULL AND consumed_at < NOW() - INTERVAL '30 days';
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_deleted_count := v_deleted_count + v_rows;

  DELETE FROM public.resident_photo_uploads
   WHERE consumed_at IS NOT NULL AND consumed_at < NOW() - INTERVAL '30 days';
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_deleted_count := v_deleted_count + v_rows;

  -- Turnstile tokens are single-use and valid for only five minutes.
  -- Retain a short diagnostic grace, but do not rely on a later upload
  -- to trigger deletion of replay-protection hashes.
  DELETE FROM public.join_photo_turnstile_claims
   WHERE claimed_at < NOW() - INTERVAL '15 minutes';
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  v_deleted_count := v_deleted_count + v_rows;

  RETURN v_deleted_count;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_abandoned_photo_uploads() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_abandoned_photo_uploads() TO service_role;
