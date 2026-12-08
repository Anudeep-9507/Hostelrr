-- Keep the private legacy bucket and its owner-scoped policies while existing
-- attachments migrate safely to Cloudflare R2 through the expense-receipt function.
UPDATE storage.buckets
SET file_size_limit = 5242880,
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf']::TEXT[]
WHERE id = 'hostel-expense-receipts';
