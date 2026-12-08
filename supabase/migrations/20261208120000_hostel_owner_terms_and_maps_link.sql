ALTER TABLE public.hostels
  ADD COLUMN IF NOT EXISTS owner_terms_accepted BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS google_maps_link TEXT;

COMMENT ON COLUMN public.hostels.owner_terms_accepted IS 'Whether the owner accepted the Hostelrr owner terms during onboarding.';
COMMENT ON COLUMN public.hostels.google_maps_link IS 'Google Maps location link submitted for the hostel.';
