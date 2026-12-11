CREATE OR REPLACE FUNCTION public.user_has_active_session()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
  SELECT auth.uid() IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM auth.users u
      JOIN auth.sessions s ON s.user_id = u.id
      WHERE u.id = auth.uid()
        AND (u.banned_until IS NULL OR u.banned_until <= now())
        AND s.id = NULLIF(auth.jwt() ->> 'session_id', '')::uuid
    );
$function$;

REVOKE ALL ON FUNCTION public.user_has_active_session() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.user_has_active_session() TO authenticated;

DROP POLICY IF EXISTS hostels_select_own ON public.hostels;
CREATE POLICY hostels_select_own ON public.hostels
FOR SELECT TO authenticated
USING (public.user_owns_hostel(id));

DROP POLICY IF EXISTS hostels_insert_own ON public.hostels;
CREATE POLICY hostels_insert_own ON public.hostels
FOR INSERT TO authenticated
WITH CHECK (user_id = auth.uid() AND public.user_has_active_session());

DROP POLICY IF EXISTS hostels_delete_own ON public.hostels;
CREATE POLICY hostels_delete_own ON public.hostels
FOR DELETE TO authenticated
USING (
  user_id = auth.uid()
  AND public.user_owns_hostel(id)
  AND public.hostel_subscription_can_write(id)
);

DROP POLICY IF EXISTS hostels_update_own ON public.hostels;
CREATE POLICY hostels_update_own ON public.hostels
FOR UPDATE TO authenticated
USING (
  user_id = auth.uid()
  AND public.user_owns_hostel(id)
  AND public.hostel_subscription_can_write(id)
)
WITH CHECK (
  user_id = auth.uid()
  AND public.user_owns_hostel(id)
  AND public.hostel_subscription_can_write(id)
);

DROP POLICY IF EXISTS onboarding_select_own ON public.onboarding;
CREATE POLICY onboarding_select_own ON public.onboarding
FOR SELECT TO authenticated
USING (user_id = auth.uid() AND public.user_owns_hostel(hostel_id));

DROP POLICY IF EXISTS users_select_own ON public.users;
CREATE POLICY users_select_own ON public.users
FOR SELECT TO authenticated
USING (id = auth.uid() AND public.user_has_active_session());

DROP POLICY IF EXISTS users_insert_own ON public.users;
CREATE POLICY users_insert_own ON public.users
FOR INSERT TO authenticated
WITH CHECK (id = auth.uid() AND public.user_has_active_session());

DROP POLICY IF EXISTS users_update_own ON public.users;
CREATE POLICY users_update_own ON public.users
FOR UPDATE TO authenticated
USING (id = auth.uid() AND public.user_has_active_session())
WITH CHECK (id = auth.uid() AND public.user_has_active_session());
