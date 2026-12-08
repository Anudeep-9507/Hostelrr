CREATE TABLE IF NOT EXISTS public.expense_receipt_cleanup_queue (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  hostel_id UUID NOT NULL,
  expense_id UUID NOT NULL,
  object_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  not_before TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  claimed_at TIMESTAMPTZ,
  claim_token UUID,
  UNIQUE (object_key)
);

ALTER TABLE public.expense_receipt_cleanup_queue ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.expense_receipt_cleanup_queue FROM anon, authenticated;
GRANT ALL ON public.expense_receipt_cleanup_queue TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.expense_receipt_cleanup_queue_id_seq TO service_role;

-- Keep owner-only reads for legacy attachments, while preventing new direct
-- client writes to Supabase Storage. New receipt binaries go to R2.
DROP POLICY IF EXISTS hostel_expense_receipts_insert ON storage.objects;
DROP POLICY IF EXISTS hostel_expense_receipts_update ON storage.objects;
DROP POLICY IF EXISTS hostel_expense_receipts_select ON storage.objects;
CREATE POLICY hostel_expense_receipts_select
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'hostel-expense-receipts'
    AND array_length(storage.foldername(name), 1) = 2
    AND EXISTS (
      SELECT 1 FROM public.hostel_expenses e
      WHERE e.id::TEXT = (storage.foldername(name))[2]
        AND e.hostel_id::TEXT = (storage.foldername(name))[1]
        AND public.user_owns_hostel(e.hostel_id)
    )
  );

CREATE OR REPLACE FUNCTION public.queue_old_expense_receipt()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  old_key TEXT := OLD.receipt_path;
  legacy_prefix TEXT := OLD.hostel_id::TEXT || '/' || OLD.id::TEXT || '/';
  r2_prefix TEXT := 'expense-receipts/' || OLD.hostel_id::TEXT || '/' || OLD.id::TEXT || '/';
BEGIN
  IF old_key IS NULL OR (TG_OP = 'UPDATE' AND old_key IS NOT DISTINCT FROM NEW.receipt_path) THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
  END IF;

  IF (old_key LIKE r2_prefix || '%'
      AND SUBSTRING(old_key FROM LENGTH(r2_prefix) + 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|png|webp|heic|pdf)$')
    OR (old_key LIKE legacy_prefix || '%' AND POSITION('..' IN old_key) = 0 AND POSITION('/' IN SUBSTRING(old_key FROM LENGTH(legacy_prefix) + 1)) = 0) THEN
    INSERT INTO public.expense_receipt_cleanup_queue(hostel_id, expense_id, object_key)
    VALUES (OLD.hostel_id, OLD.id, old_key)
    ON CONFLICT (object_key) DO NOTHING;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END;
$$;

DROP TRIGGER IF EXISTS queue_expense_receipt_update ON public.hostel_expenses;
CREATE TRIGGER queue_expense_receipt_update
AFTER UPDATE OF receipt_path ON public.hostel_expenses
FOR EACH ROW EXECUTE FUNCTION public.queue_old_expense_receipt();

DROP TRIGGER IF EXISTS queue_expense_receipt_delete ON public.hostel_expenses;
CREATE TRIGGER queue_expense_receipt_delete
AFTER DELETE ON public.hostel_expenses
FOR EACH ROW EXECUTE FUNCTION public.queue_old_expense_receipt();

CREATE OR REPLACE FUNCTION public.enqueue_expense_receipt_cleanup(
  p_hostel_id UUID, p_expense_id UUID, p_object_key TEXT, p_not_before TIMESTAMPTZ DEFAULT NOW()
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.hostel_expenses e
    WHERE e.id = p_expense_id AND e.hostel_id = p_hostel_id AND e.receipt_path = p_object_key
  ) THEN
    INSERT INTO public.expense_receipt_cleanup_queue(hostel_id, expense_id, object_key, not_before)
    VALUES (p_hostel_id, p_expense_id, p_object_key, p_not_before)
    ON CONFLICT (object_key) DO NOTHING;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.finalize_expense_receipt(
  p_hostel_id UUID, p_expense_id UUID, p_user_id UUID, p_object_key TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.hostels h WHERE h.id = p_hostel_id AND h.user_id = p_user_id
  ) THEN
    RETURN FALSE;
  END IF;
  UPDATE public.hostel_expenses
  SET receipt_path = p_object_key
  WHERE id = p_expense_id AND hostel_id = p_hostel_id;
  IF NOT FOUND THEN RETURN FALSE; END IF;
  DELETE FROM public.expense_receipt_cleanup_queue WHERE object_key = p_object_key;
  RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION public.remove_expense_receipt(
  p_hostel_id UUID, p_expense_id UUID, p_user_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.hostels h WHERE h.id = p_hostel_id AND h.user_id = p_user_id
  ) THEN
    RETURN FALSE;
  END IF;
  UPDATE public.hostel_expenses SET receipt_path = NULL
  WHERE id = p_expense_id AND hostel_id = p_hostel_id;
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_expense_for_owner(
  p_hostel_id UUID, p_expense_id UUID, p_user_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.hostels h WHERE h.id = p_hostel_id AND h.user_id = p_user_id
  ) THEN
    RETURN FALSE;
  END IF;
  DELETE FROM public.hostel_expenses WHERE id = p_expense_id AND hostel_id = p_hostel_id;
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_expense_receipt_cleanup(p_limit INTEGER DEFAULT 100)
RETURNS SETOF public.expense_receipt_cleanup_queue
LANGUAGE SQL
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH candidates AS (
    SELECT id FROM public.expense_receipt_cleanup_queue
    WHERE not_before <= NOW() AND (claimed_at IS NULL OR claimed_at < NOW() - INTERVAL '5 minutes')
    ORDER BY created_at, id FOR UPDATE SKIP LOCKED LIMIT LEAST(GREATEST(p_limit, 1), 500)
  )
  UPDATE public.expense_receipt_cleanup_queue q
  SET claimed_at = NOW(), claim_token = gen_random_uuid()
  FROM candidates c WHERE q.id = c.id
  RETURNING q.*;
$$;

CREATE OR REPLACE FUNCTION public.finish_expense_receipt_cleanup(
  p_id BIGINT, p_claim_token UUID, p_deleted BOOLEAN, p_error TEXT DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_deleted THEN
    DELETE FROM public.expense_receipt_cleanup_queue WHERE id = p_id AND claim_token = p_claim_token;
    RETURN FOUND;
  END IF;
  UPDATE public.expense_receipt_cleanup_queue
  SET claimed_at = NULL, claim_token = NULL, attempt_count = attempt_count + 1,
      last_error = LEFT(COALESCE(p_error, 'unknown error'), 500)
  WHERE id = p_id AND claim_token = p_claim_token;
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.queue_old_expense_receipt() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enqueue_expense_receipt_cleanup(UUID, UUID, TEXT, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finalize_expense_receipt(UUID, UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.remove_expense_receipt(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.delete_expense_for_owner(UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_expense_receipt_cleanup(INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finish_expense_receipt_cleanup(BIGINT, UUID, BOOLEAN, TEXT) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.enqueue_expense_receipt_cleanup(UUID, UUID, TEXT, TIMESTAMPTZ) TO service_role;
GRANT EXECUTE ON FUNCTION public.finalize_expense_receipt(UUID, UUID, UUID, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.remove_expense_receipt(UUID, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.delete_expense_for_owner(UUID, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_expense_receipt_cleanup(INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.finish_expense_receipt_cleanup(BIGINT, UUID, BOOLEAN, TEXT) TO service_role;

-- Reuse the existing Vault-only cleanup token and five-minute resident-photo
-- cleanup schedule. Keep receipt queue retries active even when owners are idle.
DO $$
DECLARE v_job_id BIGINT;
BEGIN
  FOR v_job_id IN SELECT jobid FROM cron.job WHERE jobname = 'expense-receipt-cleanup-every-5-minutes' LOOP
    PERFORM cron.unschedule(v_job_id);
  END LOOP;
  PERFORM cron.schedule(
    'expense-receipt-cleanup-every-5-minutes',
    '*/5 * * * *',
    $job$
      SELECT net.http_post(
        url := 'https://lfgouwvdwxlkirqqlwmt.supabase.co/functions/v1/expense-receipt',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || (
            SELECT decrypted_secret FROM vault.decrypted_secrets
             WHERE name = 'r2_photo_cleanup_token' LIMIT 1
          )
        ),
        body := '{"action":"cleanup"}'::jsonb
      );
    $job$
  );
END;
$$;
