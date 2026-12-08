ALTER TABLE public.hostel_expenses
  ADD COLUMN receipt_path TEXT;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'hostel-expense-receipts',
  'hostel-expense-receipts',
  FALSE,
  10485760,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf']::TEXT[]
)
ON CONFLICT (id) DO UPDATE
SET public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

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

CREATE POLICY hostel_expense_receipts_insert
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'hostel-expense-receipts'
    AND array_length(storage.foldername(name), 1) = 2
    AND EXISTS (
      SELECT 1 FROM public.hostel_expenses e
      WHERE e.id::TEXT = (storage.foldername(name))[2]
        AND e.hostel_id::TEXT = (storage.foldername(name))[1]
        AND public.user_owns_hostel(e.hostel_id)
    )
  );

CREATE POLICY hostel_expense_receipts_update
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'hostel-expense-receipts'
    AND array_length(storage.foldername(name), 1) = 2
    AND EXISTS (
      SELECT 1 FROM public.hostel_expenses e
      WHERE e.id::TEXT = (storage.foldername(name))[2]
        AND e.hostel_id::TEXT = (storage.foldername(name))[1]
        AND public.user_owns_hostel(e.hostel_id)
    )
  )
  WITH CHECK (
    bucket_id = 'hostel-expense-receipts'
    AND array_length(storage.foldername(name), 1) = 2
    AND EXISTS (
      SELECT 1 FROM public.hostel_expenses e
      WHERE e.id::TEXT = (storage.foldername(name))[2]
        AND e.hostel_id::TEXT = (storage.foldername(name))[1]
        AND public.user_owns_hostel(e.hostel_id)
    )
  );

CREATE POLICY hostel_expense_receipts_delete
  ON storage.objects FOR DELETE TO authenticated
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
