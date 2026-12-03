-- Persist payment-attempt webhook identities so Cashfree retries and duplicate
-- deliveries do not repeat provider reads or subscription activation.
-- Rollback is additive: dropping this table/functions preserves payment orders
-- and subscriptions, but removes replay history; core payment confirmation stays
-- idempotent and duplicate callbacks may again cause provider lookups.

CREATE TABLE public.subscription_cashfree_webhook_events (
  event_key text PRIMARY KEY CHECK (event_key ~ '^[0-9a-f]{64}$'),
  cashfree_order_id text NOT NULL,
  cf_payment_id text,
  event_type text NOT NULL CHECK (event_type IN (
    'PAYMENT_SUCCESS_WEBHOOK', 'PAYMENT_FAILED_WEBHOOK', 'PAYMENT_USER_DROPPED_WEBHOOK'
  )),
  payment_status text NOT NULL CHECK (payment_status IN (
    'SUCCESS', 'FAILED', 'PENDING', 'USER_DROPPED', 'CANCELLED', 'VOID', 'NOT_ATTEMPTED'
  )),
  processing_status text NOT NULL DEFAULT 'processing'
    CHECK (processing_status IN ('processing', 'processed', 'retryable')),
  claim_token text NOT NULL,
  attempt_count integer NOT NULL DEFAULT 1 CHECK (attempt_count > 0),
  lease_until timestamptz NOT NULL DEFAULT (now() + interval '2 minutes'),
  received_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);

ALTER TABLE public.subscription_cashfree_webhook_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.subscription_cashfree_webhook_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.subscription_cashfree_webhook_events TO service_role;
CREATE POLICY subscription_cashfree_webhook_events_service_role_all
  ON public.subscription_cashfree_webhook_events FOR ALL TO service_role
  USING (true) WITH CHECK (true);

CREATE INDEX subscription_cashfree_webhook_events_order_received_idx
  ON public.subscription_cashfree_webhook_events(cashfree_order_id, received_at DESC);

CREATE OR REPLACE FUNCTION public.claim_subscription_cashfree_webhook_event(
  p_event_key text,
  p_cashfree_order_id text,
  p_cf_payment_id text,
  p_event_type text,
  p_payment_status text,
  p_claim_token text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_claimed boolean := false;
  v_status text;
BEGIN
  IF p_event_key IS NULL OR p_event_key !~ '^[0-9a-f]{64}$'
     OR length(trim(coalesce(p_cashfree_order_id, ''))) = 0
     OR p_event_type IS NULL
     OR p_event_type NOT IN ('PAYMENT_SUCCESS_WEBHOOK', 'PAYMENT_FAILED_WEBHOOK', 'PAYMENT_USER_DROPPED_WEBHOOK')
     OR p_payment_status IS NULL
     OR p_payment_status NOT IN ('SUCCESS', 'FAILED', 'PENDING', 'USER_DROPPED', 'CANCELLED', 'VOID', 'NOT_ATTEMPTED')
     OR nullif(trim(p_claim_token), '') IS NULL
     OR (p_event_type = 'PAYMENT_SUCCESS_WEBHOOK' AND (p_payment_status <> 'SUCCESS' OR nullif(trim(p_cf_payment_id), '') IS NULL)) THEN
    RAISE EXCEPTION 'Invalid Cashfree webhook event identity.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.subscription_cashfree_webhook_events(
    event_key, cashfree_order_id, cf_payment_id, event_type, payment_status, claim_token
  ) VALUES (
    p_event_key, p_cashfree_order_id, nullif(trim(p_cf_payment_id), ''), p_event_type, p_payment_status, p_claim_token
  )
  ON CONFLICT (event_key) DO UPDATE SET
    processing_status = 'processing',
    claim_token = excluded.claim_token,
    attempt_count = public.subscription_cashfree_webhook_events.attempt_count + 1,
    lease_until = now() + interval '2 minutes',
    updated_at = now()
  WHERE public.subscription_cashfree_webhook_events.processing_status = 'retryable'
     OR (public.subscription_cashfree_webhook_events.processing_status = 'processing'
         AND public.subscription_cashfree_webhook_events.lease_until <= now())
  RETURNING true INTO v_claimed;

  IF coalesce(v_claimed, false) THEN RETURN 'claimed'; END IF;

  SELECT CASE WHEN e.processing_status = 'processed' THEN 'processed' ELSE 'busy' END
    INTO v_status
    FROM public.subscription_cashfree_webhook_events e
    WHERE e.event_key = p_event_key;
  RETURN coalesce(v_status, 'busy');
END;
$function$;
REVOKE ALL ON FUNCTION public.claim_subscription_cashfree_webhook_event(text, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_subscription_cashfree_webhook_event(text, text, text, text, text, text) TO service_role;

CREATE OR REPLACE FUNCTION public.finish_subscription_cashfree_webhook_event(
  p_event_key text,
  p_claim_token text,
  p_processed boolean
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
BEGIN
  UPDATE public.subscription_cashfree_webhook_events
    SET processing_status = CASE WHEN p_processed THEN 'processed' ELSE 'retryable' END,
        processed_at = CASE WHEN p_processed THEN now() ELSE NULL END,
        lease_until = now(),
        updated_at = now()
    WHERE event_key = p_event_key AND claim_token = p_claim_token AND processing_status = 'processing';
  IF NOT FOUND THEN RAISE EXCEPTION 'Claimed Cashfree webhook event not found.'; END IF;
END;
$function$;
REVOKE ALL ON FUNCTION public.finish_subscription_cashfree_webhook_event(text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finish_subscription_cashfree_webhook_event(text, text, boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.confirm_subscription_cashfree_payment_from_webhook(
  p_event_key text,
  p_claim_token text,
  p_payment_id uuid,
  p_cashfree_order_id text,
  p_cf_payment_id text,
  p_order_amount numeric,
  p_order_currency text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $function$
DECLARE
  v_event public.subscription_cashfree_webhook_events%ROWTYPE;
  v_confirmed boolean;
BEGIN
  SELECT * INTO v_event
    FROM public.subscription_cashfree_webhook_events
    WHERE event_key = p_event_key
    FOR UPDATE;
  IF NOT FOUND OR v_event.processing_status <> 'processing'
     OR v_event.claim_token IS DISTINCT FROM p_claim_token
     OR v_event.event_type <> 'PAYMENT_SUCCESS_WEBHOOK'
     OR v_event.payment_status <> 'SUCCESS'
     OR v_event.cashfree_order_id IS DISTINCT FROM p_cashfree_order_id
     OR v_event.cf_payment_id IS DISTINCT FROM p_cf_payment_id
     OR p_cf_payment_id IS NULL OR p_order_amount IS NULL OR p_order_currency IS NULL THEN
    RAISE EXCEPTION 'Cashfree webhook event does not match the successful payment.' USING ERRCODE = '22023';
  END IF;

  v_confirmed := public.confirm_subscription_cashfree_payment(
    p_payment_id, p_cashfree_order_id, p_cf_payment_id, p_order_amount, p_order_currency
  );
  UPDATE public.subscription_cashfree_webhook_events
    SET processing_status = 'processed', processed_at = now(), lease_until = now(), updated_at = now()
    WHERE event_key = p_event_key;
  RETURN v_confirmed;
END;
$function$;
REVOKE ALL ON FUNCTION public.confirm_subscription_cashfree_payment_from_webhook(text, text, uuid, text, text, numeric, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_subscription_cashfree_payment_from_webhook(text, text, uuid, text, text, numeric, text) TO service_role;
