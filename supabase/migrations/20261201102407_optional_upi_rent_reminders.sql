ALTER TABLE public.hostels
  ADD COLUMN IF NOT EXISTS upi_payment_links_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS upi_accounts jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.hostels
  ADD CONSTRAINT hostels_upi_accounts_array_check
  CHECK (jsonb_typeof(upi_accounts) = 'array');

COMMENT ON COLUMN public.hostels.upi_payment_links_enabled IS
  'When true, append one primary owner UPI payment link to manually prepared rent reminders.';
COMMENT ON COLUMN public.hostels.upi_accounts IS
  'Owner-managed UPI account options; only the selected primary account is used per reminder.';
