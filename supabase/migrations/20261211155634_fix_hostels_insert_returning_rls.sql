-- Avoid self-querying the newly inserted hostel from its SELECT policy.
-- PostgREST INSERT ... RETURNING evaluates SELECT visibility in the same statement.
DROP POLICY IF EXISTS hostels_select_own ON public.hostels;
CREATE POLICY hostels_select_own ON public.hostels
FOR SELECT TO authenticated
USING (
  user_id = auth.uid()
  AND public.user_has_active_session()
);
