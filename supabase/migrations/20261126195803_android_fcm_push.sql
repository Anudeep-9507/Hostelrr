-- Android FCM device tokens and idempotency records for activity-log pushes.
-- Apply only after reviewing the Android push setup notes.
CREATE TABLE public.push_devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  device_id UUID NOT NULL,
  platform TEXT NOT NULL DEFAULT 'android',
  token TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deactivated_at TIMESTAMPTZ,
  CONSTRAINT push_devices_platform_android_check
    CHECK (platform = 'android'),
  CONSTRAINT push_devices_token_length_check
    CHECK (char_length(token) BETWEEN 20 AND 4096),
  CONSTRAINT push_devices_active_state_check
    CHECK ((is_active AND deactivated_at IS NULL) OR (NOT is_active AND deactivated_at IS NOT NULL)),
  CONSTRAINT push_devices_token_unique UNIQUE (token),
  CONSTRAINT push_devices_user_device_unique UNIQUE (user_id, device_id)
);

CREATE INDEX push_devices_active_user_idx
  ON public.push_devices (user_id)
  WHERE is_active = TRUE;

ALTER TABLE public.push_devices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.push_devices FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.push_devices TO service_role;
COMMENT ON TABLE public.push_devices IS
  'Android FCM tokens. No client RLS policies by design; only authenticated Edge Functions using service_role access rows.';

CREATE TABLE public.push_deliveries (
  activity_id UUID PRIMARY KEY REFERENCES public.activity_logs(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('processing', 'sent', 'partial', 'failed', 'skipped')),
  attempted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  sent_count INTEGER NOT NULL DEFAULT 0 CHECK (sent_count >= 0),
  failure_count INTEGER NOT NULL DEFAULT 0 CHECK (failure_count >= 0),
  CONSTRAINT push_deliveries_completion_state_check
    CHECK ((status = 'processing' AND completed_at IS NULL) OR
           (status <> 'processing' AND completed_at IS NOT NULL))
);

ALTER TABLE public.push_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.push_deliveries FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.push_deliveries TO service_role;
COMMENT ON TABLE public.push_deliveries IS
  'Idempotency and delivery status for Android pushes tied to activity_logs. No client access.';
