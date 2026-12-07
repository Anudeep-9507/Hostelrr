-- Allow platform admins to initialize trials without an agreement and promote
-- scheduled paid access when the trial period ends.
CREATE OR REPLACE FUNCTION public.admin_update_hostel_trial(
  p_hostel_id uuid,p_trial_ends_at timestamptz,p_end_now boolean DEFAULT false
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_sub public.hostel_subscriptions%ROWTYPE;
  v_new_trial_end timestamptz;
  v_paid_period_start timestamptz;
  v_paid_period_end timestamptz;
  v_paid_period_active boolean;
BEGIN
  IF NOT public.is_platform_admin() THEN RAISE EXCEPTION 'Admin access required.' USING ERRCODE='42501'; END IF;

  -- Serialize with other admin actions for this hostel before checking for a row.
  PERFORM 1 FROM public.hostels WHERE id=p_hostel_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Hostel not found.' USING ERRCODE='P0002'; END IF;

  SELECT * INTO v_sub FROM public.hostel_subscriptions WHERE hostel_id=p_hostel_id FOR UPDATE;
  IF NOT FOUND THEN
    IF p_end_now THEN RAISE EXCEPTION 'No trial exists to end.' USING ERRCODE='22023'; END IF;
    IF p_trial_ends_at IS NULL OR p_trial_ends_at<=now() OR p_trial_ends_at>now()+interval '90 days' THEN
      RAISE EXCEPTION 'Initial trial must end within the next 90 days.' USING ERRCODE='22023';
    END IF;
    IF EXISTS (SELECT 1 FROM public.subscription_cashfree_orders WHERE hostel_id=p_hostel_id AND status='paid')
       OR EXISTS (SELECT 1 FROM public.subscription_payment_submissions WHERE hostel_id=p_hostel_id AND status='approved')
       OR EXISTS (SELECT 1 FROM public.subscription_lifetime_payments WHERE hostel_id=p_hostel_id) THEN
      RAISE EXCEPTION 'Payment history exists; an initial trial cannot be assigned.' USING ERRCODE='22023';
    END IF;

    INSERT INTO public.hostel_subscriptions(hostel_id,status,trial_started_at,trial_ends_at)
    VALUES (p_hostel_id,'trialing',now(),p_trial_ends_at)
    RETURNING * INTO v_sub;

    INSERT INTO public.subscription_admin_audit(admin_id,action,entity_type,entity_id,metadata)
    VALUES (auth.uid(),'trial_assigned','hostel_subscription',v_sub.id,
      jsonb_build_object('trial_started_at',v_sub.trial_started_at,'new_trial_end',v_sub.trial_ends_at,
        'trial_days',ceil(extract(epoch FROM (v_sub.trial_ends_at-v_sub.trial_started_at))/86400)::integer));
    RETURN;
  END IF;

  v_paid_period_active := v_sub.status='trialing'
    AND v_sub.current_period_start<=now() AND v_sub.current_period_end>now();

  IF v_sub.status IN ('active','suspended') AND v_sub.current_period_end>now() THEN
    RAISE EXCEPTION 'Paid access is active; trial controls cannot change it.' USING ERRCODE='22023';
  END IF;
  IF v_paid_period_active AND NOT p_end_now THEN
    RAISE EXCEPTION 'Paid access has started; the trial can only be ended.' USING ERRCODE='22023';
  END IF;
  IF NOT p_end_now THEN
    IF p_trial_ends_at IS NULL OR p_trial_ends_at<=v_sub.trial_started_at THEN RAISE EXCEPTION 'Trial end must follow its original start.' USING ERRCODE='22023'; END IF;
  END IF;
  v_new_trial_end := CASE WHEN p_end_now THEN greatest(now(),v_sub.trial_started_at+interval '1 second') ELSE p_trial_ends_at END;
  IF v_paid_period_active THEN
    UPDATE public.hostel_subscriptions SET trial_ends_at=least(trial_ends_at,now()),
      status='active',updated_at=now() WHERE id=v_sub.id;
  ELSIF v_sub.current_period_start>now() AND v_sub.current_period_end>v_sub.current_period_start THEN
    v_paid_period_start := greatest(now(),v_new_trial_end);
    v_paid_period_end := v_paid_period_start + coalesce(make_interval(months=>v_sub.billing_period_months),
      v_sub.current_period_end-v_sub.current_period_start);
    UPDATE public.hostel_subscriptions SET trial_ends_at=v_new_trial_end,
      current_period_start=v_paid_period_start,current_period_end=v_paid_period_end,
      status=CASE WHEN v_new_trial_end>now() THEN 'trialing' ELSE 'active' END,updated_at=now() WHERE id=v_sub.id;
  ELSE
    UPDATE public.hostel_subscriptions SET trial_ends_at=v_new_trial_end,
      status=CASE WHEN v_new_trial_end>now() THEN 'trialing' ELSE 'expired' END,updated_at=now() WHERE id=v_sub.id;
  END IF;
  INSERT INTO public.subscription_admin_audit(admin_id,action,entity_type,entity_id,metadata)
    VALUES(auth.uid(),CASE WHEN p_end_now THEN 'trial_ended' ELSE 'trial_adjusted' END,'hostel_subscription',v_sub.id,
      jsonb_build_object('old_trial_end',v_sub.trial_ends_at,'new_trial_end',CASE WHEN p_end_now THEN now() ELSE p_trial_ends_at END));
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_update_hostel_trial(uuid,timestamptz,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_hostel_trial(uuid,timestamptz,boolean) TO authenticated;

-- Trialing rows with a scheduled paid period stay entitled through the
-- transition. Promote their stored status promptly after that period begins.
CREATE OR REPLACE FUNCTION public.activate_scheduled_hostel_subscriptions()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE v_count integer;
BEGIN
  UPDATE public.hostel_subscriptions
  SET status='active',updated_at=now()
  WHERE status='trialing'
    AND trial_ends_at<=now()
    AND current_period_start<=now()
    AND current_period_end>now();
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$function$;
REVOKE ALL ON FUNCTION public.activate_scheduled_hostel_subscriptions() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.activate_scheduled_hostel_subscriptions() TO service_role;

DO $schedule_subscription_activation$
DECLARE v_job_exists boolean;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname='pg_cron') OR to_regclass('cron.job') IS NULL THEN
    RAISE EXCEPTION 'pg_cron is required to activate scheduled subscriptions after trials.';
  END IF;
  EXECUTE 'SELECT EXISTS (SELECT 1 FROM cron.job WHERE jobname=$1)'
    INTO v_job_exists USING 'hostelrr-subscription-trial-activation';
  IF NOT v_job_exists THEN
    PERFORM cron.schedule('hostelrr-subscription-trial-activation','* * * * *',
      'select public.activate_scheduled_hostel_subscriptions();');
  END IF;
END;
$schedule_subscription_activation$;
