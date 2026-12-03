-- Allow owners to synchronize only the amount on future, untouched rent cycles.
-- Other financial changes continue to go through the trusted payment RPCs.
REVOKE UPDATE ON TABLE public.payment_cycles FROM PUBLIC, anon, authenticated;
GRANT UPDATE (total_amount) ON TABLE public.payment_cycles TO authenticated;

DROP POLICY IF EXISTS "payment_cycles_update_own_hostel" ON public.payment_cycles;
CREATE POLICY "payment_cycles_update_own_future_unpaid_hostel"
  ON public.payment_cycles FOR UPDATE
  TO authenticated
  USING (
    public.user_owns_hostel(hostel_id)
    AND cycle_start > (now() AT TIME ZONE 'Asia/Kolkata')::date
    AND status = 'pending'
    AND paid_amount = 0
  )
  WITH CHECK (
    public.user_owns_hostel(hostel_id)
    AND cycle_start > (now() AT TIME ZONE 'Asia/Kolkata')::date
    AND status = 'pending'
    AND paid_amount = 0
  );
