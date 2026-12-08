ALTER TABLE public.hostels
  ADD COLUMN IF NOT EXISTS upi_qr_image_path text,
  ADD COLUMN IF NOT EXISTS upi_qr_enabled boolean NOT NULL DEFAULT false;

ALTER TABLE public.hostels
  DROP CONSTRAINT IF EXISTS hostels_upi_qr_image_path_check;

ALTER TABLE public.hostels
  ADD CONSTRAINT hostels_upi_qr_image_path_check
  CHECK (
    (upi_qr_image_path IS NULL OR (
      length(upi_qr_image_path) <= 255
      AND upi_qr_image_path ~ ('^' || id::text || '/upi-qr/[0-9a-f-]{36}\.(png|jpg)$')
    ))
    AND (NOT upi_qr_enabled OR upi_qr_image_path IS NOT NULL)
  );

COMMENT ON COLUMN public.hostels.upi_qr_image_path IS
  'Object key for the hostel static UPI QR image in the private-write/public-read hostel-upi-qr R2 bucket.';
COMMENT ON COLUMN public.hostels.upi_qr_enabled IS
  'When true, include the hostel static UPI QR image in manually prepared rent reminders.';
